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
