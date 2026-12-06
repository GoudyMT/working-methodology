// lead-state.mjs: a script-written JSON lead state record (K374 U4). The script is spawned, never imported, so a missing
// script fails an assertion, not the loader.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'user', 'kit-tools', 'lead-state.mjs');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

const PLAN_TEXT = '# Plan\n\n| Id | Title |\n| --- | --- |\n| U1 | first |\n| U2 | second |\n';
const FIELDS = ['plan', 'planSha', 'locksSha', 'phase', 'head', 'merged', 'next', 'owed', 'questions', 'hookErrors', 'closeout', 'sources'];

// A small git repo holding every source the record reads, as the kit writes them.
function fixture() {
	const root = kitTemp.makeTemp('lead-state-');
	const git = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...a], { cwd: root, encoding: 'utf8' });
	git('init', '-q', '-b', 'main');
	const dir = path.join(root, 'plans', 'p');
	fs.mkdirSync(dir, { recursive: true });
	fs.mkdirSync(path.join(root, 'docs', 'builds'), { recursive: true });
	const plan = path.join(dir, 'PLAN.md');
	fs.writeFileSync(plan, PLAN_TEXT);
	fs.writeFileSync(`${plan}.locks.json`, JSON.stringify({ U1: 'aaa' }));
	fs.writeFileSync(path.join(root, 'VERSION'), '1.0.0\n');
	fs.writeFileSync(path.join(root, 'docs', 'builds', '1.0.0.closeout.json'), JSON.stringify({ version: '1.0.0', findings: [] }));
	fs.writeFileSync(
		path.join(dir, 'flow.jsonl'),
		jsonl([
			{ unit: 'U1', step: 'tests', at: '2026-01-01T00:00:00Z', by: 'lead' },
			{ unit: 'U1', step: 'merged', at: '2026-01-01T01:00:00Z', by: 'lead' },
			{ kind: 'hook-report', error: 'E2', cause: 'a stale lock', fix: 'cleared it' },
		]),
	);
	fs.writeFileSync(
		path.join(dir, 'lead-checklist.jsonl'),
		jsonl([
			{ phase: 'build', item: 'merge unit U1', done: true, proof: 'abc' },
			{ phase: 'check', item: 'run the opus check on lane D', done: false, proof: '' },
			{ phase: 'check', item: 'ask Max about the release name', done: false, proof: '', question: true },
			{ phase: 'close', item: 'write the closeout', done: false, proof: '' },
		]),
	);
	fs.writeFileSync(
		path.join(root, '.git', 'kit-guard-open.log'),
		jsonl([
			{ at: '2026-01-01T00:30:00Z', kind: 'hook-error', id: 'E1', hook: 'merge-gate', cause: 'crash in merge-gate' },
			{ at: '2026-01-01T00:40:00Z', kind: 'hook-error', id: 'E2', hook: 'kit-gate', cause: 'crash in kit-gate' },
		]),
	);
	git('add', '-A');
	git('commit', '-q', '-m', 'init');
	return { root, dir, plan, git, record: path.join(dir, 'lead-state.json'), hookLog: path.join(root, '.git', 'kit-guard-open.log') };
}

function run(fx, ...args) {
	const r = spawnSync(process.execPath, [SCRIPT, ...args, fx.plan], { cwd: fx.root, encoding: 'utf8' });
	return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}
const readRecord = (fx) => JSON.parse(fs.readFileSync(fx.record, 'utf8'));
const has = (v, text) => JSON.stringify(v).includes(text);
const lineFor = (out, field) => out.split(/\r?\n/).find((l) => new RegExp(`^\\s*${field}\\b`).test(l)) || '';

// why: catches one non-JSON line in kit-guard-open.log making every write and check return full-read for good
test('one non-JSON line in the hook log is skipped, so write and check still pass', () => {
	const fx = fixture();
	fs.appendFileSync(fx.hookLog, 'a torn half line {"at":\n');
	const w = run(fx, 'write');
	assert.equal(w.code, 0, `write skips the bad line: ${w.out}`);
	assert.doesNotMatch(w.out, /full-read/);
	const c = run(fx, 'check');
	assert.equal(c.code, 0, `check skips the bad line: ${c.out}`);
	assert.match(c.out, /VERDICT: ok/);
});

// why: catches write builds the record from the plan, its locks, the flow log, the lead checklist, the closeout file and git, with no typed field (K374 S1)
test('write builds the record from the plan, its locks, the flow log, the lead checklist, the closeout file and git, with no typed field', () => {
	const fx = fixture();
	const w = run(fx, 'write');
	assert.equal(w.code, 0, w.out);
	const rec = readRecord(fx);
	assert.equal(rec.planSha, sha256(PLAN_TEXT));
	assert.equal(rec.locksSha, sha256(fs.readFileSync(`${fx.plan}.locks.json`)));
	assert.equal(rec.closeout, sha256(fs.readFileSync(path.join(fx.root, 'docs', 'builds', '1.0.0.closeout.json'))));
	assert.equal(rec.head, fx.git('rev-parse', 'HEAD').trim());
	assert.deepEqual(rec.merged, ['U1']);
	assert.equal(rec.phase, 'check');
	assert.ok(has(rec.next, 'run the opus check on lane D'), 'next is the first undone item');
	assert.ok(Array.isArray(rec.sources) && rec.sources.length >= 4, 'sources lists the files read');
	assert.ok(rec.sources.every((s) => typeof s.file === 'string' && /^[0-9a-f]{64}$/.test(s.sha)), 'each source has a file and a sha');
	assert.ok(rec.version !== undefined && typeof rec.sha === 'string' && rec.sha !== '', 'version and sha are set');
	// control: nothing is typed, so a changed source changes the field on the next write
	fs.appendFileSync(path.join(fx.dir, 'flow.jsonl'), jsonl([{ unit: 'U2', step: 'merged', at: '2026-01-02T00:00:00Z', by: 'lead' }]));
	assert.equal(run(fx, 'write').code, 0);
	assert.deepEqual(readRecord(fx).merged, ['U1', 'U2']);
	// second fixture: no locks file and no closeout file are null fields, not a full-read
	const bare = fixture();
	fs.rmSync(`${bare.plan}.locks.json`);
	fs.rmSync(path.join(bare.root, 'docs', 'builds', '1.0.0.closeout.json'));
	const bw = run(bare, 'write');
	assert.equal(bw.code, 0, bw.out);
	const brec = readRecord(bare);
	assert.equal(brec.locksSha, null);
	assert.equal(brec.closeout, null);
	const bc = run(bare, 'check');
	assert.equal(bc.code, 0, bc.out);
	assert.match(bc.out, /^VERDICT: ok$/m, bc.out);
	assert.doesNotMatch(bc.out, /full-read/);
	// U4-1: a checklist line that carries a kind (warm reset, note, defer) is not a step, so write skips it as checklist.mjs does
	const kinded = fixture();
	fs.appendFileSync(path.join(kinded.dir, 'lead-checklist.jsonl'), jsonl([{ kind: 'reset', agent: 'x', role: 'builder', tokens: 1, reason: 'r', at: '2026-01-02T00:00:00Z' }]));
	const kw = run(kinded, 'write');
	assert.doesNotMatch(kw.out, /VERDICT: full-read/, kw.out);
	assert.equal(kw.code, 0, kw.out);
	assert.deepEqual(readRecord(kinded).owed, rec.owed, 'the kind line adds no owed step');
	// U4-2: a defer line carries a kind but is an owed step; only a kind line with no item (a reset) stays out
	fs.appendFileSync(path.join(kinded.dir, 'lead-checklist.jsonl'), jsonl([{ kind: 'defer', phase: 'P3', item: 'carry the retest to the next patch', done: 'false' }]));
	assert.equal(run(kinded, 'write').code, 0);
	const owedNow = readRecord(kinded).owed;
	assert.ok(owedNow.includes('carry the retest to the next patch'), `a defer line is an owed step, got ${JSON.stringify(owedNow)}`);
	assert.equal(owedNow.length, rec.owed.length + 1, 'the reset line with no item stays out');
});

// why: catches check rebuilds the record from the live sources and prints same or CHANGED per field and one VERDICT line (K374 S2)
test('check rebuilds the record from the live sources and prints same or CHANGED per field and one VERDICT line', () => {
	const fx = fixture();
	assert.equal(run(fx, 'write').code, 0);
	const c = run(fx, 'check');
	assert.equal(c.code, 0, c.out);
	for (const f of FIELDS) {
		const l = lineFor(c.out, f);
		assert.match(l, /same/i, `field ${f}: ${c.out}`);
		assert.doesNotMatch(l, /CHANGED/, `field ${f}`);
	}
	assert.equal(c.out.split(/\r?\n/).filter((l) => l.startsWith('VERDICT')).length, 1);
	assert.match(c.out, /^VERDICT: ok$/m);
	// control: a changed source prints CHANGED on that field and not on an untouched one
	fs.appendFileSync(path.join(fx.dir, 'lead-checklist.jsonl'), jsonl([{ phase: 'close', item: 'tag it', done: false, proof: '' }]));
	const d = run(fx, 'check');
	assert.match(lineFor(d.out, 'owed'), /CHANGED/);
	assert.match(lineFor(d.out, 'planSha'), /same/i);
});

// why: catches a unit merged since write gives VERDICT stale and exit 1 (K374 S2)
test('a unit merged since write gives VERDICT stale and exit 1', () => {
	const fx = fixture();
	assert.equal(run(fx, 'write').code, 0);
	fs.appendFileSync(path.join(fx.dir, 'flow.jsonl'), jsonl([{ unit: 'U2', step: 'merged', at: '2026-01-02T00:00:00Z', by: 'lead' }]));
	const c = run(fx, 'check');
	assert.equal(c.code, 1, c.out);
	assert.match(c.out, /^VERDICT: stale \(.*merged.*\)$/m);
	assert.match(lineFor(c.out, 'merged'), /CHANGED/);
});

// why: catches the record names owed steps: undone checklist items, open questions and hook errors with no report (K374 S3)
test('the record names owed steps: undone checklist items, open questions and hook errors with no report', () => {
	const fx = fixture();
	assert.equal(run(fx, 'write').code, 0);
	const rec = readRecord(fx);
	assert.ok(has(rec.owed, 'run the opus check on lane D'), 'owed names an undone item by text');
	assert.ok(has(rec.owed, 'write the closeout'), 'owed names every undone item');
	assert.ok(!has(rec.owed, 'merge unit U1'), 'a done item is not owed');
	assert.ok(has(rec.questions, 'ask Max about the release name'), 'the open question is listed by text');
	assert.ok(has(rec.hookErrors, 'E1'), 'a hook error with no report is listed');
	assert.ok(has(rec.hookErrors, 'merge-gate'), 'the entry carries its text, the hook name');
	assert.ok(!has(rec.hookErrors, 'E2'), 'a hook error the flow log reports is not listed');
});

// why: catches bypass: a record edited by hand fails its own hash and is refused (K374 S4)
test('bypass: a record edited by hand fails its own hash and is refused', () => {
	const fx = fixture();
	assert.equal(run(fx, 'write').code, 0);
	assert.equal(run(fx, 'check').code, 0, 'control: an untouched record passes');
	const orig = fs.readFileSync(fx.record, 'utf8');
	// each edit differs from the live sources, so a stale verdict would also fit: the test proves refused is checked before stale
	for (const field of ['version', ...FIELDS]) {
		const copy = JSON.parse(orig);
		assert.ok(field in copy, `the record holds ${field}`);
		copy[field] = 'HAND-EDIT';
		fs.writeFileSync(fx.record, JSON.stringify(copy, null, 2));
		const c = run(fx, 'check');
		assert.notEqual(c.code, 0, `${field}: ${c.out}`);
		assert.match(c.out, /^VERDICT: refused \(record edited by hand\)$/m, `${field}: ${c.out}`);
	}
});

// why: catches repeat: write twice on the same state gives the same bytes (K374 S1)
test('repeat: write twice on the same state gives the same bytes', () => {
	const fx = fixture();
	assert.equal(run(fx, 'write').code, 0);
	const first = fs.readFileSync(fx.record);
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);
	assert.equal(run(fx, 'write').code, 0);
	assert.ok(first.equals(fs.readFileSync(fx.record)), 'the record holds no time or random value');
});

// why: catches fail-closed: a missing or unreadable source gives VERDICT full-read and exit 1, logged (K374 S5)
test('fail-closed: a missing or unreadable source gives VERDICT full-read and exit 1, logged', () => {
	const fx = fixture();
	assert.equal(run(fx, 'write').code, 0);
	const flow = path.join(fx.dir, 'flow.jsonl');
	const lines = () => fs.readFileSync(fx.hookLog, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
	const before = lines().length;
	fs.rmSync(flow);
	const c = run(fx, 'check');
	assert.equal(c.code, 1, c.out);
	assert.match(c.out, /^VERDICT: full-read \(.*flow\.jsonl.*\)$/m, c.out);
	const added = lines().slice(before);
	assert.equal(added.length, 1, 'one log line');
	assert.equal(added[0].hook, 'lead-state');
	assert.ok(typeof added[0].at === 'string' && added[0].at && typeof added[0].cause === 'string' && added[0].cause, 'at and cause are set');
	// unreadable: the checklist is a directory, so it cannot be read as a file
	fs.writeFileSync(flow, jsonl([{ unit: 'U1', step: 'merged', at: '2026-01-01T01:00:00Z', by: 'lead' }]));
	const cl = path.join(fx.dir, 'lead-checklist.jsonl');
	fs.rmSync(cl);
	fs.mkdirSync(cl);
	const u = run(fx, 'check');
	assert.equal(u.code, 1, u.out);
	assert.match(u.out, /^VERDICT: full-read \(.*lead-checklist\.jsonl.*\)$/m, u.out);
	assert.equal(lines().slice(before).length, 2, 'a second log line for the second failure');
	// U4-1 control: a checklist line that is not JSON at all is still a full-read
	fs.rmSync(cl, { recursive: true });
	fs.writeFileSync(cl, `${JSON.stringify({ phase: 'build', item: 'x', done: false, proof: '' })}\nthis is not json\n`);
	const bad = run(fx, 'write');
	assert.equal(bad.code, 1, bad.out);
	assert.match(bad.out, /^VERDICT: full-read \(.*lead-checklist\.jsonl.*\)$/m, bad.out);
});

// why: catches a phase-ack accepted with no handoff written, a stale second ack, or a stored canaryHash skipped when --phrase is omitted (K406 U2-S2)
test('K406 handoff phase-write and phase-ack verify index ordering and stored canaryHash', () => {
	const HANDOFF = path.join(path.dirname(SCRIPT), 'handoff.mjs');
	const repo = kitTemp.makeTemp('phase-order-');
	execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
	const run = (...args) => spawnSync(process.execPath, [HANDOFF, ...args], { cwd: repo, encoding: 'utf8' });
	const events = () => {
		const f = path.join(repo, '.git', 'kit-events.jsonl');
		return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
	};
	const kinds = () => events().map((e) => e.kind);
	const phrase = 'Tango Lima Seven Delta';
	const hash = sha256(phrase);
	// Contract: phase-write --unit <id> --canary-hash <64 hex> appends a phase-handoff event holding unit and canaryHash to
	// <git common dir>/kit-events.jsonl. phase-ack --unit <id> [--phrase <p> | --canary-hash <h>] appends a phase-ack event only
	// when the last phase-handoff index is greater than the last phase-ack index, and only when the stored canaryHash matches the
	// sha256 of --phrase (or the given --canary-hash); an ack that names neither is refused whenever a canaryHash was stored.
	const early = run('phase-ack', '--unit', 'U1', '--phrase', phrase);
	assert.equal(early.status, 1, `an ack with no handoff written is refused: ${early.stdout}${early.stderr}`);
	assert.match(early.stderr, /phase-write|handoff/i, early.stderr);
	assert.deepEqual(kinds(), [], 'a refused ack writes no row');
	const wrote = run('phase-write', '--unit', 'U1', '--canary-hash', hash);
	assert.equal(wrote.status, 0, `phase-write: ${wrote.stderr}`);
	assert.equal(events()[0].kind, 'phase-handoff');
	assert.equal(events()[0].unit, 'U1');
	assert.equal(events()[0].canaryHash, hash);
	const bare = run('phase-ack', '--unit', 'U1');
	assert.equal(bare.status, 1, `a stored canaryHash is verified even without --phrase: ${bare.stdout}${bare.stderr}`);
	assert.match(bare.stderr, /canary/i, bare.stderr);
	const wrong = run('phase-ack', '--unit', 'U1', '--phrase', 'a phrase the lead never wrote');
	assert.equal(wrong.status, 1, `a wrong phrase is refused: ${wrong.stdout}${wrong.stderr}`);
	assert.deepEqual(kinds(), ['phase-handoff'], 'refused acks write no row');
	const ok = run('phase-ack', '--unit', 'U1', '--phrase', phrase);
	assert.equal(ok.status, 0, `the matching phrase acks: ${ok.stderr}`);
	assert.deepEqual(kinds(), ['phase-handoff', 'phase-ack']);
	const again = run('phase-ack', '--unit', 'U1', '--phrase', phrase);
	assert.equal(again.status, 1, `a second ack with no new handoff (last handoff index not above last ack index) is refused: ${again.stdout}${again.stderr}`);
	assert.deepEqual(kinds(), ['phase-handoff', 'phase-ack'], 'a refused repeat ack writes no row');
	const next = sha256('a second phase phrase');
	assert.equal(run('phase-write', '--unit', 'U1', '--canary-hash', next).status, 0);
	assert.equal(run('phase-ack', '--unit', 'U1', '--canary-hash', next).status, 0, 'an ack by the stored hash itself is accepted');
	assert.deepEqual(kinds(), ['phase-handoff', 'phase-ack', 'phase-handoff', 'phase-ack']);
});

// why: catches K406 phase-write and phase-ack failing to enforce unit isolation, superseded canaryHash, invalid hex hashes, missing flags, or non-git refusal
test('K406 handoff phase-write and phase-ack enforce unit isolation, superseded hash, flag validation, and non-git refusal', () => {
	const HANDOFF = path.join(path.dirname(SCRIPT), 'handoff.mjs');
	const nonGit = kitTemp.makeTemp('phase-nongit-');
	const ngWrite = spawnSync(process.execPath, [HANDOFF, 'phase-write', '--unit', 'U1', '--canary-hash', sha256('p')], { cwd: nonGit, encoding: 'utf8' });
	assert.equal(ngWrite.status, 2, `non-git phase-write must exit 2: ${ngWrite.stdout}${ngWrite.stderr}`);

	const repo = kitTemp.makeTemp('phase-edge-');
	execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
	const runH = (...args) => spawnSync(process.execPath, [HANDOFF, ...args], { cwd: repo, encoding: 'utf8' });
	const events = () => {
		const f = path.join(repo, '.git', 'kit-events.jsonl');
		return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
	};

	// Missing --unit, missing/bad --canary-hash, or dangling flag value exit 2 and write nothing.
	assert.equal(runH('phase-write', '--canary-hash', sha256('a')).status, 2, 'missing --unit exits 2');
	assert.equal(runH('phase-ack', '--phrase', 'a').status, 2, 'ack missing --unit exits 2');
	assert.equal(runH('phase-write', '--unit', 'U1', '--canary-hash', 'not-64-hex').status, 2, 'bad canary-hash exits 2');
	assert.equal(runH('phase-write', '--unit', 'U1').status, 2, 'missing canary-hash exits 2');
	assert.equal(runH('phase-write', '--unit').status, 2, 'dangling flag exits 2');
	assert.equal(events().length, 0, 'invalid calls write no event');

	// Unit isolation: handoff for U1 does not allow phase-ack for U2.
	const h1 = sha256('first phrase');
	const h2 = sha256('second phrase');
	assert.equal(runH('phase-write', '--unit', 'U1', '--canary-hash', h1).status, 0);
	const wrongUnit = runH('phase-ack', '--unit', 'U2', '--canary-hash', h1);
	assert.equal(wrongUnit.status, 1, `ack for another unit must fail: ${wrongUnit.stdout}${wrongUnit.stderr}`);
	assert.match(wrongUnit.stderr, /handoff|phase-write/i);

	// Superseded phase-write: second handoff for U1 replaces the active hash; old hash is refused, new hash succeeds.
	assert.equal(runH('phase-write', '--unit', 'U1', '--canary-hash', h2).status, 0);
	const staleHash = runH('phase-ack', '--unit', 'U1', '--canary-hash', h1);
	assert.equal(staleHash.status, 1, `superseded hash must be refused: ${staleHash.stdout}${staleHash.stderr}`);
	assert.match(staleHash.stderr, /canaryHash/i);
	const freshHash = runH('phase-ack', '--unit', 'U1', '--canary-hash', h2);
	assert.equal(freshHash.status, 0, `latest hash must succeed: ${freshHash.stderr}`);
	assert.equal(events().filter((e) => e.kind === 'phase-ack').length, 1);
});
