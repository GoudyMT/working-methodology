// K402: user/kit-tools/design-audit.mjs, the design audit's telemetry. A design that is audited alone, or inside a loop
// run as the plan step the bounds file names (b.shadow.step), leaves one telemetry row, so the owner can count audited
// designs. The module does not exist when this test is written, so it proves the file is there before it runs it.
// The call this test pins:
//   node design-audit.mjs log --mode solo|loop --item <id> --step <name> --outcome done|skipped|refused [--run <id>]
//     run in a git folder; appends one line to <git common folder>/kit-design-audit.jsonl and exits 0.
//     The row holds exactly at, kind, mode, item, step, outcome and run, in that order: kind is "design-audit", run is
//     null for a solo audit and the run id for a loop audit (--run is required with --mode loop).
//     The row is ASCII, one line, 512 bytes at most.
//     A missing or invalid flag exits 2 with a usage line, and writes nothing.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const TOOL = path.resolve('user/kit-tools/design-audit.mjs');
const KEYS = ['at', 'kind', 'mode', 'item', 'step', 'outcome', 'run'];

function repo() {
	const dir = kitTemp.makeTemp('design-audit-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	return dir;
}
const audit = (dir, args) => spawnSync(process.execPath, [TOOL, ...args], { cwd: dir, encoding: 'utf8' });
const rowsOf = (dir) => {
	const file = path.join(dir, '.git', 'kit-design-audit.jsonl');
	return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
};

// why: catches a design audit that logs no telemetry row, a row that is long or not ASCII or has other fields, or a bad flag that is taken and written anyway
test('K402 design-audit logs telemetry cleanly on solo and loop runs', () => {
	assert.ok(fs.existsSync(TOOL), 'user/kit-tools/design-audit.mjs does not exist yet');
	const dir = repo();
	// A solo audit: no loop run is open, so run is null.
	const solo = audit(dir, ['log', '--mode', 'solo', '--item', 'K402', '--step', 'design', '--outcome', 'done']);
	assert.equal(solo.status, 0, `${solo.stdout}${solo.stderr}`);
	// A loop audit: the plan step of the run (b.shadow.step) is done, and the row names the run.
	const run = audit(dir, ['log', '--mode', 'loop', '--item', 'K402', '--step', 'design', '--outcome', 'done', '--run', 'run-7']);
	assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
	const rows = rowsOf(dir);
	assert.equal(rows.length, 2, 'one row for each audit');
	for (const line of rows) {
		assert.ok(Buffer.byteLength(line) <= 512, `a row is 512 bytes at most: ${line.length}`);
		assert.match(line, /^[\x20-\x7e]+$/, 'a row is printable ASCII on one line');
	}
	const [a, b] = rows.map((l) => JSON.parse(l));
	assert.deepEqual(Object.keys(a), KEYS, 'the fixed fields, in order');
	assert.deepEqual(Object.keys(b), KEYS);
	assert.equal(a.kind, 'design-audit');
	assert.match(a.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/, 'at is an ISO time');
	assert.deepEqual([a.mode, a.item, a.step, a.outcome, a.run], ['solo', 'K402', 'design', 'done', null]);
	assert.deepEqual([b.mode, b.item, b.step, b.outcome, b.run], ['loop', 'K402', 'design', 'done', 'run-7']);
	// A bad or missing flag is refused cleanly, and nothing more is written.
	const bad = [
		['log'],
		['log', '--mode', 'solo', '--step', 'design', '--outcome', 'done'],
		['log', '--mode', 'both', '--item', 'K402', '--step', 'design', '--outcome', 'done'],
		['log', '--mode', 'solo', '--item', 'K402', '--step', 'design', '--outcome', 'maybe'],
		['log', '--mode', 'loop', '--item', 'K402', '--step', 'design', '--outcome', 'done'],
		['log', '--mode', 'solo', '--item', 'caf\u00e9', '--step', 'design', '--outcome', 'done'],
		['log', '--mode', 'solo', '--item', 'x'.repeat(200), '--step', 'design', '--outcome', 'done'],
		['frobnicate'],
	];
	for (const args of bad) {
		const r = audit(dir, args);
		assert.equal(r.status, 2, `${JSON.stringify(args).slice(0, 80)} must be refused as a usage error: ${r.stdout}${r.stderr}`);
		assert.match(`${r.stdout}${r.stderr}`, /usage/i, 'the refusal says how to call it');
	}
	assert.equal(rowsOf(dir).length, 2, 'a refused call writes no row');
});

// why: catches design-audit accepting bad flags, oversize fields, non-git folders, or corrupt telemetry rows on summary
test('K402 design-audit enforces boundary caps, all outcomes, non-git refusal, and fail-closed summary', () => {
	// Non-git folder: both log and summary exit 2 and write nothing.
	const nonGit = kitTemp.makeTemp('design-audit-nongit-');
	const ngLog = audit(nonGit, ['log', '--mode', 'solo', '--item', 'K402', '--step', 'design', '--outcome', 'done']);
	assert.equal(ngLog.status, 2, `non-git log must fail: ${ngLog.stdout}${ngLog.stderr}`);
	const ngSum = audit(nonGit, ['summary']);
	assert.equal(ngSum.status, 2, `non-git summary must fail: ${ngSum.stdout}${ngSum.stderr}`);

	const dir = repo();
	// Summary on a repo with no log file yet returns zero counts cleanly.
	const emptySum = audit(dir, ['summary']);
	assert.equal(emptySum.status, 0, `summary with no log yet: ${emptySum.stdout}${emptySum.stderr}`);
	assert.deepEqual(JSON.parse(emptySum.stdout.trim()), { total: 0, solo: 0, loop: 0, done: 0, skipped: 0, refused: 0 });

	// Boundary: 64-char field passes, 65-char field is refused; solo + --run, unknown flag, duplicate flag, extra summary arg refused.
	const ok64 = 'a'.repeat(64);
	const bad65 = 'a'.repeat(65);
	const r64 = audit(dir, ['log', '--mode', 'solo', '--item', ok64, '--step', ok64, '--outcome', 'skipped']);
	assert.equal(r64.status, 0, `64-char fields must pass: ${r64.stdout}${r64.stderr}`);
	const rRefused = audit(dir, ['log', '--mode', 'loop', '--item', 'K402', '--step', 'design', '--outcome', 'refused', '--run', ok64]);
	assert.equal(rRefused.status, 0, `refused outcome with 64-char run must pass: ${rRefused.stdout}${rRefused.stderr}`);
	const rDone = audit(dir, ['log', '--mode', 'solo', '--item', 'K402', '--step', 'design', '--outcome', 'done']);
	assert.equal(rDone.status, 0, rDone.stderr);

	const badCalls = [
		['log', '--mode', 'solo', '--item', bad65, '--step', 'design', '--outcome', 'done'],
		['log', '--mode', 'solo', '--item', 'K402', '--step', bad65, '--outcome', 'done'],
		['log', '--mode', 'loop', '--item', 'K402', '--step', 'design', '--outcome', 'done', '--run', bad65],
		['log', '--mode', 'solo', '--item', 'K402', '--step', 'design', '--outcome', 'done', '--run', 'r1'],
		['log', '--mode', 'solo', '--item', 'K402', '--step', 'design', '--outcome', 'done', '--extra', 'x'],
		['log', '--mode', 'solo', '--mode', 'solo', '--item', 'K402', '--step', 'design', '--outcome', 'done'],
		['log', '--mode', 'solo', '--item', '   ', '--step', 'design', '--outcome', 'done'],
		['summary', '--extra'],
	];
	for (const args of badCalls) {
		const r = audit(dir, args);
		assert.equal(r.status, 2, `${JSON.stringify(args).slice(0, 80)} must exit 2: ${r.stdout}${r.stderr}`);
	}
	assert.equal(rowsOf(dir).length, 3, 'refused calls wrote no rows');

	// Summary tallies all modes and outcomes from kit-design-audit.jsonl.
	const sum = audit(dir, ['summary']);
	assert.equal(sum.status, 0, `summary after 3 rows: ${sum.stdout}${sum.stderr}`);
	assert.deepEqual(JSON.parse(sum.stdout.trim()), { total: 3, solo: 2, loop: 1, done: 1, skipped: 1, refused: 1 });

	// Corrupt line in kit-design-audit.jsonl fails closed on summary.
	const logPath = path.join(dir, '.git', 'kit-design-audit.jsonl');
	fs.appendFileSync(logPath, '{not valid json\n');
	const corrupt = audit(dir, ['summary']);
	assert.equal(corrupt.status, 1, `corrupt JSON line must fail closed: ${corrupt.stdout}${corrupt.stderr}`);
	assert.equal(corrupt.stdout.trim(), '', 'corrupt summary prints no misleading stdout');
	assert.match(corrupt.stderr, /corrupt|line/i);

	// Wrong-schema JSON line also fails closed on summary.
	fs.writeFileSync(logPath, `${JSON.stringify({ kind: 'other', mode: 'solo', outcome: 'done' })}\n`);
	const badRow = audit(dir, ['summary']);
	assert.equal(badRow.status, 1, `bad-schema row must fail closed: ${badRow.stdout}${badRow.stderr}`);
	assert.equal(badRow.stdout.trim(), '');
});
