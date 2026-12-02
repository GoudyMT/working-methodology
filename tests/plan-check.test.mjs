// U17 (lane B): every build has a written plan file, and plan-check reads it before any unit runs, and reads the saved
// hand-back records against it.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const CHECK = fileURLToPath(new URL('../user/kit-tools/plan-check.mjs', import.meta.url));
const TEMPLATE = fileURLToPath(new URL('../user/skills/agent-team-build/templates/batch-plan.md', import.meta.url));
const SKILL = fileURLToPath(new URL('../user/skills/agent-team-build/SKILL.md', import.meta.url));

// The template's Units columns, in its order. `key` names the cell in a test; `head` is the header the template writes.
const COLS = [
	{ key: 'Id', head: 'Id' },
	{ key: 'Title', head: 'Title' },
	{ key: 'Files', head: 'Files (exact; mark new files)' },
	{ key: 'Tests', head: 'Tests to write first, and the failure each must show' },
	{ key: 'Done', head: 'Done when' },
	{ key: 'Risk', head: 'Risk' },
	{ key: 'Category', head: 'Category' },
	{ key: 'Tester', head: 'Tester' },
	{ key: 'Runs', head: 'Runs' },
	{ key: 'Built', head: 'Built by' },
];
const DEFAULTS = { Title: 't', Files: '`src/a.mjs`', Tests: 'x -> spec-1', Done: 'x', Risk: 'low', Category: 'logic', Tester: '', Runs: 'alone', Built: 'builder' };
const unit = (id, over = {}) => ({ Id: id, ...DEFAULTS, ...over });
// Builds a Units table from the given columns and rows; the separator row matches the header's width.
const planText = (rows, cols = COLS) => {
	const head = `| ${cols.map((c) => c.head).join(' | ')} |`;
	const sep = `|${cols.map(() => '---').join('|')}|`;
	const body = rows.map((r) => `| ${cols.map((c) => r[c.key]).join(' | ')} |`);
	return ['# Batch plan - x', '', '## Units', '', head, sep, ...body, '', '## Collision list', ''].join('\n');
};
// Runs plan-check on a plan text written to a temp git repo. A missing script fails here, with its name, not as a crash.
const run = (text) => {
	assert.ok(fs.existsSync(CHECK), 'user/kit-tools/plan-check.mjs is missing');
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, text);
	return spawnSync(process.execPath, [CHECK, file], { cwd: dir, encoding: 'utf8' });
};
const out = (res) => res.stdout + res.stderr;

// why: catches a plan with no Units table passing, so a build starts with no written list of units to check.
test('P1 spec 1: a plan with no Units table is an error that names the Units table', () => {
	const res = run('# Batch plan - x\n\n## Collision list\n');
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /Units/);
});

// why: catches a Units table with a column missing passing, so a unit's files, runs, risk or tester goes unread.
for (const key of ['Id', 'Files', 'Runs', 'Risk', 'Tester']) {
	test(`P2 spec 1: a Units table without a ${key} column is an error that names the ${key} column`, () => {
		const res = run(planText([unit('U1')], COLS.filter((c) => c.key !== key)));
		assert.equal(res.status, 1, out(res));
		assert.match(out(res), new RegExp(`\\b${key}\\b`));
		assert.match(out(res), /column/i);
	});
}

// why: catches a unit with a blank Files cell passing, so a unit that names no file is built blind.
test('P3 spec 1: a unit row with an empty Files cell is an error that names the unit and Files', () => {
	const res = run(planText([unit('U1', { Files: '' })]));
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
	assert.match(out(res), /Files/);
});

// why: catches a unit with a blank Runs cell passing, so its place among the parallel units is never decided.
test('P4 spec 1: a unit row with an empty Runs cell is an error that names the unit and Runs', () => {
	const res = run(planText([unit('U1', { Runs: '' })]));
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
	assert.match(out(res), /Runs/);
});

// why: catches a Units table with no unit rows passing, so an empty plan starts a build with nothing in it.
test('P5 spec 1: a Units table with zero rows is an error that says no units', () => {
	const res = run(planText([]));
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /no units/i);
});

// why: catches a clean plan with two units kept apart by order and by running alone failing, which would block every correct plan.
test('P6 spec 1: a plan whose units all hold their cells and keep their files apart is ok', () => {
	const res = run(planText([
		unit('U1', { Files: '`src/a.mjs`', Runs: 'parallel' }),
		unit('U2', { Files: '`src/b.mjs`', Runs: 'parallel' }),
		unit('U3', { Files: '`src/a.mjs`', Runs: 'after U1' }),
	]));
	assert.equal(res.status, 0, out(res));
});

// why: catches two parallel units that share a file passing the plan, so the two builders collide on one file.
test('P7 spec 1: two parallel units that touch the same file are a fault that names both units and the file', () => {
	const res = run(planText([
		unit('U1', { Files: '`src/a.mjs`', Runs: 'parallel' }),
		unit('U2', { Files: '`src/a.mjs`', Runs: 'parallel' }),
	]));
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1 and U2/);
	assert.match(out(res), /src\/a\.mjs/);
});

// why: catches a unit that runs after a unit the plan does not hold passing, so its order points at nothing.
test('P8 spec 1: a unit that runs after an unknown unit is a fault that names it', () => {
	const res = run(planText([unit('U1', { Runs: 'after U9' })]));
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U9/);
});

// why: catches a plan path that cannot be read being reported as a plan fault, which hides the real cause from the lead.
test('P9 spec 1: a plan file that cannot be read exits 2', () => {
	assert.ok(fs.existsSync(CHECK), 'user/kit-tools/plan-check.mjs is missing');
	const dir = kitTemp.makeTemp('plan-check-');
	const res = spawnSync(process.execPath, [CHECK, path.join(dir, 'no-such-plan.md')], { cwd: dir, encoding: 'utf8' });
	assert.equal(res.status, 2, out(res));
});

// why: catches the unfilled template passing, which would let a plan with blank Files cells start a build.
test('P10 spec 2: the batch-plan template as written is refused for its blank Files example row', () => {
	const res = run(fs.readFileSync(TEMPLATE, 'utf8'));
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /Files/);
});

// why: catches the template's own column layout drifting from what plan-check reads, which would refuse every plan built from it.
test('P11 spec 2: the batch-plan template with its example row filled passes plan-check', () => {
	const filled = fs.readFileSync(TEMPLATE, 'utf8').split('\n').map((l) => (l.startsWith('| U1 |')
		? '| U1 | t | `src/a.mjs` | x -> spec-2 | x | low | logic | | alone | builder |'
		: l)).join('\n');
	const res = run(filled);
	assert.equal(res.status, 0, out(res));
});


// why: guards rule:agent-team-adapter (SKILL.md drops the every-build-has-a-plan rule)
test('P13 spec 3: SKILL.md has one paragraph that says every build has a written plan file every agent reads', () => {
	const paragraphs = fs.readFileSync(SKILL, 'utf8').split(/\r?\n\s*\r?\n/);
	const hit = paragraphs.some((p) => /every build/i.test(p) && /plan file/i.test(p) && /every agent/i.test(p) && /\bread/i.test(p));
	assert.ok(hit, 'no paragraph says every build has a written plan file every agent reads');
});

// The records part (lead rulings): each record file is a whole hand-back, prose then RECORD: then JSONL. A record names
// its unit only by unit on its role line, compared exactly after trimming. A record with no unit is skipped with a
// warning line, not an error. An empty records folder passes; an unreadable one exits 2.
const RECORD_FIELDS = { id: 'K1', severity: 'low', status: 'red', where: '-', claim: 'c', proof: 'p', fix: '-' };
const handBack = (role, unit, clarity, extra = {}) => {
	const roleLine = { role, commit: '158ec54' };
	if (unit !== undefined) roleLine.unit = unit;
	if (clarity !== undefined) roleLine.clarity = clarity;
	return ['Prose the hand-back holds.', 'RECORD:', JSON.stringify(roleLine), JSON.stringify({ ...RECORD_FIELDS, ...extra })].join('\n');
};
// Runs plan-check with --records on a folder of .jsonl hand-backs, each written under its name. `folder` overrides the path.
const runWithRecords = (text, records, folder) => {
	assert.ok(fs.existsSync(CHECK), 'user/kit-tools/plan-check.mjs is missing');
	const dir = kitTemp.makeTemp('plan-check-rec-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, text);
	const recDir = folder ?? path.join(dir, 'records');
	if (folder === undefined) {
		fs.mkdirSync(recDir);
		for (const [name, body] of Object.entries(records)) fs.writeFileSync(path.join(recDir, name), body);
	}
	return spawnSync(process.execPath, [CHECK, file, '--records', recDir], { cwd: dir, encoding: 'utf8' });
};

// why: catches a builder hand-back naming a unit the plan does not hold passing, so work outside the plan goes unseen.
test('R1 spec 1: a builder record naming a unit the plan does not hold is an error that names that unit', () => {
	const res = runWithRecords(planText([unit('U1')]), { 'rec1.jsonl': handBack('builder', 'U9') });
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U9/);
});

// why: catches a tester hand-back naming a unit the plan does not hold passing, so a review of a missing unit goes unseen.
test('R2 spec 1: a tester record naming a unit the plan does not hold is an error that names that unit', () => {
	const res = runWithRecords(planText([unit('U1')]), { 'rec1.jsonl': handBack('tester', 'U9', 'clear') });
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U9/);
});

// why: catches a checker hand-back naming a unit the plan does not hold passing, so a check of a missing unit goes unseen.
test('R3 spec 1: a checker record naming a unit the plan does not hold is an error that names that unit', () => {
	const res = runWithRecords(planText([unit('U1')]), { 'rec1.jsonl': handBack('checker', 'U9') });
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U9/);
});

// why: catches a test-reviewer hand-back naming a unit the plan does not hold passing, so a review of a missing unit goes unseen.
test('R4 spec 1: a test-reviewer record naming a unit the plan does not hold is an error that names that unit', () => {
	const res = runWithRecords(planText([unit('U1')]), { 'rec1.jsonl': handBack('test-reviewer', 'U9', 'clear', { status: 'open' }) });
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U9/);
});

// why: catches a builder that built U1 with no tester record for U1 passing, so an unreviewed unit ships untested.
test('R5 spec 1: a builder record for a unit with no tester record is an error that names the unit and the tester', () => {
	const res = runWithRecords(planText([unit('U1')]), { 'rec1.jsonl': handBack('builder', 'U1') });
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
	assert.match(out(res), /tester/i);
});

// why: catches a complete set of builder and tester records for every unit being refused, which would block every good build.
test('R6 spec 1: a builder and a tester record for each unit in the plan is ok', () => {
	const res = runWithRecords(planText([unit('U1'), unit('U2')]), {
		'rec1.jsonl': handBack('builder', 'U1'),
		'rec2.jsonl': handBack('tester', 'U1', 'clear'),
		'rec3.jsonl': handBack('builder', 'U2'),
		'rec4.jsonl': handBack('tester', 'U2', 'clear'),
	});
	assert.equal(res.status, 0, out(res));
});

// why: catches a tester record alone for a unit being refused, when the rule only asks for a tester where a builder built it.
test('R7 spec 1: a tester record alone for U1 is ok', () => {
	const res = runWithRecords(planText([unit('U1')]), { 'rec1.jsonl': handBack('tester', 'U1', 'clear') });
	assert.equal(res.status, 0, out(res));
});

// why: catches two builders for one unit with one tester refused, which is a valid build with a rebuilt unit.
test('R8 spec 1: two builder records and one tester record for U1 are ok', () => {
	const res = runWithRecords(planText([unit('U1')]), {
		'rec1.jsonl': handBack('builder', 'U1'),
		'rec2.jsonl': handBack('builder', 'U1'),
		'rec3.jsonl': handBack('tester', 'U1', 'clear'),
	});
	assert.equal(res.status, 0, out(res));
});

// why: catches a unit id compared case-insensitively, which would let u1 pass as U1 and hide a record that names no unit in the plan.
test('R9 spec 1: a builder record naming u1 when the plan holds U1 is an error that names u1', () => {
	const res = runWithRecords(planText([unit('U1')]), { 'rec1.jsonl': handBack('builder', 'u1') });
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /u1/);
});

// why: catches a unit id with spaces around it being refused, when the rule trims the id before it compares.
test('R10 spec 1: a tester record whose unit has spaces around the id is ok when the id matches after trimming', () => {
	const res = runWithRecords(planText([unit('U1')]), { 'rec1.jsonl': handBack('tester', ' U1 ', 'clear') });
	assert.equal(res.status, 0, out(res));
});

// why: catches a hand-back with no unit on its role line being refused as a fault, when the lead ruled it is skipped.
test('R11 spec 1: a builder record with no unit is skipped with a warning line that names the file, and exits 0', () => {
	const res = runWithRecords(planText([unit('U1')]), { 'builder-u9.jsonl': handBack('builder', undefined) });
	assert.equal(res.status, 0, out(res));
	assert.match(out(res), /record without unit: builder-u9\.jsonl/);
});

// why: catches a file name that spells a unit being trusted over its role line, which would bind a record to the wrong unit.
test('R12 spec 1: a file named u9 whose tester role line says U1 is read as U1 and is ok', () => {
	const res = runWithRecords(planText([unit('U1')]), { 'u9.jsonl': handBack('tester', 'U1', 'clear') });
	assert.equal(res.status, 0, out(res));
});

// why: catches a unit named only in a finding line or in prose being read as the record's unit, which binds it to a unit the role line never named.
test('R13 spec 1: a record whose role line has no unit, but whose finding holds unit U9 and prose says U9, is skipped and exits 0', () => {
	const body = ['Prose that says Unit: U9 for this hand-back.', 'RECORD:', JSON.stringify({ role: 'builder', commit: '158ec54' }), JSON.stringify({ ...RECORD_FIELDS, unit: 'U9' })].join('\n');
	const res = runWithRecords(planText([unit('U1')]), { 'rec1.jsonl': body });
	assert.equal(res.status, 0, out(res));
	assert.match(out(res), /record without unit: rec1\.jsonl/);
});

// why: catches an empty records folder being refused, when a build with no records yet has nothing to check against.
test('R14 spec 1: an empty --records folder exits 0', () => {
	const res = runWithRecords(planText([unit('U1')]), {});
	assert.equal(res.status, 0, out(res));
});

// why: catches a records folder that cannot be read passing silently, which would show a clean check over records it never read.
test('R15 spec 1: an unreadable --records folder exits 2', () => {
	const dir = kitTemp.makeTemp('plan-check-rec-');
	const res = runWithRecords(planText([unit('U1')]), {}, path.join(dir, 'no-such-folder'));
	assert.equal(res.status, 2, out(res));
});

// why: guards the owner's pick of CI as the one source of any whole-branch measure, so no plan reruns it all (K356).
test('K356: a unit that measures the whole branch must name CI as its source, and is not locked without it', () => {
	const local = [
		['a local map run', { Done: 'whole-branch timings measured with node scripts/test-run.mjs --map' }],
		['a measure with no source', { Done: 'a whole-branch measure of every test is recorded' }],
		['a local map run in the test lines', { Tests: 'node scripts/test-run.mjs --map gives the whole-branch timings -> spec-1' }],
	];
	for (const [name, cells] of local) {
		const res = run(planText([unit('U1'), unit('U2', { ...cells, Files: '`src/b.mjs`', Runs: 'after U1' })]));
		assert.equal(res.status, 1, `${name}: ${out(res)}`);
		assert.match(out(res), /^fault: .*\bU2\b.*(\bCI\b|ci-measure)/m, name);
		assert.doesNotMatch(out(res), /^fault: .*\bU1\b/m, `${name}: the unit with no measure is faulted`);
	}
	// A CI source passes, and so do a run of named tests and a whole-branch step that measures nothing.
	for (const done of ['whole-branch timings measured in CI and merged by ci-measure.mjs', 'node --test tests/a.test.mjs passes', 'the whole-branch sweep report is filed']) {
		const res = run(planText([unit('U1', { Done: done })]));
		assert.equal(res.status, 0, `${done}: ${out(res)}`);
	}
	const dir = kitTemp.makeTemp('plan-check-measure-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, planText([unit('U1', local[0][1])]));
	const locked = spawnSync(process.execPath, [CHECK, file, '--lock', 'U1'], { cwd: dir, encoding: 'utf8' });
	assert.equal(locked.status, 1, out(locked));
	assert.match(out(locked), /not locked: U1/);
	assert.equal(fs.existsSync(`${file}.locks.json`), false, 'a faulted plan wrote a lock');
});

// why: catches the bare word CI passing a local measure that says CI is not its source.
test('F10: a local map run that only mentions CI is not locked', () => {
	const lock = (done) => {
		const dir = kitTemp.makeTemp('plan-check-measure-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		const file = path.join(dir, 'plan.md');
		fs.writeFileSync(file, planText([unit('U1', { Done: done })]));
		const res = spawnSync(process.execPath, [CHECK, file, '--lock', 'U1'], { cwd: dir, encoding: 'utf8' });
		return { res, wrote: fs.existsSync(`${file}.locks.json`) };
	};
	for (const done of ['whole-branch timings from node user/kit-tools/ci-measure.mjs', 'whole-branch timings measured in CI']) {
		const control = lock(done);
		assert.equal(control.res.status, 0, `${done}: ${out(control.res)}`);
	}
	for (const done of [
		'node scripts/test-run.mjs --map locally, CI is not the source',
		'node scripts/test-run.mjs --map locally, ci-measure.mjs is not the source',
		'whole-branch timings measured locally, CI is not the source',
	]) {
		const { res, wrote } = lock(done);
		assert.equal(res.status, 1, `${done}: ${out(res)}`);
		assert.equal(wrote, false, `${done}: a faulted plan wrote a lock`);
	}
});

// why: catches a line break in a cell hiding a local whole-branch measure from the check.
test('F11: a whole-branch measure split by a line break in its cell is not locked', () => {
	const lock = (done) => {
		const dir = kitTemp.makeTemp('plan-check-measure-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		const file = path.join(dir, 'plan.md');
		fs.writeFileSync(file, planText([unit('U1', { Done: done })]));
		const res = spawnSync(process.execPath, [CHECK, file, '--lock', 'U1'], { cwd: dir, encoding: 'utf8' });
		return { res, wrote: fs.existsSync(`${file}.locks.json`) };
	};
	const split = lock('whole-branch<br>timings measured on this PC');
	assert.equal(split.res.status, 1, out(split.res));
	assert.equal(split.wrote, false, 'a faulted plan wrote a lock');
	// A line break between two clean clauses joins no measure out of them.
	for (const done of ['per-test timings recorded<br>the whole-branch sweep report is filed', 'the whole-branch sweep report is filed<br>per-test timings recorded']) {
		const clean = lock(done);
		assert.equal(clean.res.status, 0, `${done}: ${out(clean.res)}`);
	}
});

// why: catches plan-check run from another folder (U4 budgetFaults)
test('plan-check run from another folder', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	fs.mkdirSync(path.join(dir, 'src'));
	fs.writeFileSync(path.join(dir, 'src', 'dup.mjs'), 'aa\naa\nzz\n');
	const elsewhere = kitTemp.makeTemp('plan-check-cwd-');
	const at = (was) => {
		const file = path.join(dir, `plan-${was}.md`);
		fs.writeFileSync(file, planText([unit('U1', { Tests: `pin: x -> spec-1 [planted: src/dup.mjs \\| ${was} \\| bb]` })]));
		return spawnSync(process.execPath, [CHECK, file], { cwd: elsewhere, encoding: 'utf8' });
	};
	const twice = at('aa');
	assert.equal(twice.status, 1, out(twice));
	assert.match(out(twice), /fault: unit U1 planted text in src\/dup\.mjs occurs 2 times, not once/);
	// Control: a was text that occurs once is no fault, from the same folder.
	const once = at('zz');
	assert.equal(once.status, 0, out(once));
	assert.doesNotMatch(out(once), /planted/);
});

// why: catches plan-check testOf on Pin, Guard, Doc and Behavioral lines and `bypass+repeat:` (U4 each)
test('plan-check testOf on Pin, Guard, Doc and Behavioral lines and `bypass+repeat:`', async () => {
	assert.ok(fs.existsSync(CHECK), 'user/kit-tools/plan-check.mjs is missing');
	const { pathToFileURL } = await import('node:url');
	const { testOf } = await import(pathToFileURL(CHECK).href);
	const plain = (name, rule, kind) => ({ name, rule, kind, tag: null, planted: null });
	assert.deepEqual(testOf('pin: a thing stays -> S1'), plain('pin: a thing stays', 'S1', 'pin'));
	assert.deepEqual(testOf('Guard proof: a refused call -> S2'), plain('Guard proof: a refused call', 'S2', 'guard'));
	assert.deepEqual(testOf('bypass: another shell -> S3'), plain('bypass: another shell', 'S3', 'guard'));
	assert.deepEqual(testOf('repeat: twice the same -> S4'), plain('repeat: twice the same', 'S4', 'guard'));
	assert.deepEqual(testOf('bypass+repeat: both in one -> S5'), plain('bypass+repeat: both in one', 'S5', 'guard'));
	assert.deepEqual(testOf('fail-closed: logged -> S6'), plain('fail-closed: logged', 'S6', 'guard'));
	assert.deepEqual(testOf('fail-open: logged -> S7'), plain('fail-open: logged', 'S7', 'guard'));
	assert.deepEqual(testOf('doc claim: the doc says it -> S8'), plain('doc claim: the doc says it', 'S8', 'wiring'));
	assert.deepEqual(testOf('a plain behaviour -> S9'), plain('a plain behaviour', 'S9', 'behavioral'));
	assert.deepEqual(
		testOf('[kind:guard] bypass: a case that still holds -> S1 [planted: src/x.mjs | old text | new text]'),
		{ name: 'bypass: a case that still holds', rule: 'S1', kind: 'guard', tag: 'guard', planted: { file: 'src/x.mjs', was: 'old text', to: 'new text' } },
	);
});

// why: catches plan-check `[kind:pin]` on a guard line (U4 mismatch)
test('plan-check `[kind:pin]` on a guard line', () => {
	const res = run(planText([unit('U1', { Tests: '[kind:pin] bypass: a case that holds -> spec-1' })]));
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /fault: unit U1 test line "bypass: a case that holds" is tagged \[kind:pin\] but reads as guard/);
	// Control: the matching tag is no fault.
	const same = run(planText([unit('U1', { Tests: '[kind:guard] bypass: a case that holds -> spec-1' })]));
	assert.doesNotMatch(out(same), /is tagged/);
});

// why: catches plan-check with a missing to.planted file (U4 fault)
test('plan-check with a missing to.planted file', () => {
	const res = run(planText([unit('U1', { Tests: 'pin: x -> spec-1 [planted: src/nope.mjs \\| aa \\| bb]' })]));
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /fault: unit U1 planted file src\/nope\.mjs does not exist/);
});

// why: catches plan-check run with the --lock-rows flag (U4 writes)
test('plan-check run with the --lock-rows flag', () => {
	const make = (extra) => {
		const dir = kitTemp.makeTemp('plan-check-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'x'], { cwd: dir });
		const file = path.join(dir, 'plan.md');
		fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows: R1**\n${extra}`);
		const res = spawnSync(process.execPath, [CHECK, file, '--lock-rows'], { cwd: dir, encoding: 'utf8' });
		return { dir, file, res, gate: path.join(dir, '.git', 'kit-gate-lock.json') };
	};
	const none = make('\nScore gate: none\n');
	assert.equal(none.res.status, 0, out(none.res));
	assert.ok(fs.existsSync(`${none.file}.locks.json`), 'the rows lock is still written');
	assert.ok(fs.existsSync(none.gate), `the gate lock is written: ${out(none.res)}`);
	assert.deepEqual(JSON.parse(fs.readFileSync(none.gate, 'utf8')), { plan: 'none', branch: 'main' });
	// Control: a plan with no such line locks its rows and writes no gate lock.
	const absent = make('');
	assert.equal(absent.res.status, 0, out(absent.res));
	assert.equal(fs.existsSync(absent.gate), false, 'no Score gate: none line, no gate lock');
});

// why: catches plan-check run with the --unlock-gate flag (U4 removes)
test('plan-check run with the --unlock-gate flag', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, planText([unit('U1')]));
	fs.mkdirSync(path.join(dir, '.kit'));
	const repoLock = path.join(dir, '.kit', 'gate-lock.json');
	const commonLock = path.join(dir, '.git', 'kit-gate-lock.json');
	fs.writeFileSync(repoLock, '{"plan":"none"}\n');
	fs.writeFileSync(commonLock, '{"plan":"none"}\n');
	const first = spawnSync(process.execPath, [CHECK, file, '--unlock-gate'], { cwd: dir, encoding: 'utf8' });
	assert.equal(first.status, 0, out(first));
	assert.match(first.stdout, /unlocked: .*gate-lock\.json/);
	assert.equal(first.stdout.match(/^unlocked: /gm).length, 2, first.stdout);
	assert.equal(fs.existsSync(repoLock) || fs.existsSync(commonLock), false, 'both gate lock files are removed');
	// Control: a second run finds none and still exits 0.
	const second = spawnSync(process.execPath, [CHECK, file, '--unlock-gate'], { cwd: dir, encoding: 'utf8' });
	assert.equal(second.status, 0, out(second));
	assert.match(second.stdout, /no gate lock/);
	// --predict-retests: one stdout line per retest line, nothing written, and a plan with none prints nothing.
	const retestFile = path.join(dir, 'retest-plan.md');
	fs.writeFileSync(retestFile, planText([
		unit('U7n'),
		unit('U2r', { Files: '`tests/a.test.mjs`', Tests: 'retest: ci-fix reruns clean -> spec-1' }),
	]));
	const listed = fs.readdirSync(dir).sort();
	const predicted = spawnSync(process.execPath, [CHECK, retestFile, '--predict-retests'], { cwd: dir, encoding: 'utf8' });
	assert.equal(predicted.status, 0, out(predicted));
	assert.match(predicted.stdout, /^retest: U2r: .*ci-fix.*$/m);
	assert.equal(predicted.stdout.match(/^retest: /gm).length, 1, predicted.stdout);
	assert.doesNotMatch(predicted.stdout, /U7n/);
	assert.deepEqual(fs.readdirSync(dir).sort(), listed, 'the prediction wrote a file');
	// Control: a plan with no retest line prints nothing and exits 0.
	const none = spawnSync(process.execPath, [CHECK, file, '--predict-retests'], { cwd: dir, encoding: 'utf8' });
	assert.equal(none.status, 0, out(none));
	assert.equal(none.stdout.trim(), '', 'no retest line, no output');
});

// why: catches repeat: plan-check --lock-rows run twice in a row (U4 same)
test('repeat: plan-check --lock-rows run twice in a row', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'x'], { cwd: dir });
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows: R1**\n\nScore gate: none\n`);
	const gate = path.join(dir, '.git', 'kit-gate-lock.json');
	const lock = () => spawnSync(process.execPath, [CHECK, file, '--lock-rows'], { cwd: dir, encoding: 'utf8' });
	const first = lock();
	assert.equal(first.status, 0, out(first));
	assert.ok(fs.existsSync(gate), `the gate lock is written: ${out(first)}`);
	const before = [fs.readFileSync(gate), fs.readFileSync(`${file}.locks.json`)];
	const second = lock();
	assert.equal(second.status, 0, out(second));
	assert.ok(fs.readFileSync(gate).equals(before[0]), 'the gate lock changed on the second run');
	assert.ok(fs.readFileSync(`${file}.locks.json`).equals(before[1]), 'the rows lock changed on the second run');
});

// why: catches fail-closed: plan-check given an unreadable gate lock refuses and it is logged (U4 B3-5)
test('fail-closed: plan-check given an unreadable gate lock refuses and it is logged', () => {
	const bad = {
		'bad JSON': (p) => fs.writeFileSync(p, '{not json'),
		'an array': (p) => fs.writeFileSync(p, '[]'),
		'a folder': (p) => fs.mkdirSync(p),
	};
	for (const [what, plant] of Object.entries(bad)) {
		const dir = kitTemp.makeTemp('plan-check-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'x'], { cwd: dir });
		const file = path.join(dir, 'plan.md');
		fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows: R1**\n\nScore gate: none\n`);
		fs.mkdirSync(path.join(dir, '.kit'));
		plant(path.join(dir, '.kit', 'gate-lock.json'));
		const res = spawnSync(process.execPath, [CHECK, file, '--lock-rows'], { cwd: dir, encoding: 'utf8' });
		assert.equal(res.status, 1, `${what}: ${out(res)}`);
		assert.match(res.stdout, /fault: the gate lock .*gate-lock\.json is corrupt or unreadable/, what);
		assert.equal(fs.existsSync(`${file}.locks.json`), false, `${what}: a refused run wrote the rows lock`);
		assert.equal(fs.existsSync(path.join(dir, '.git', 'kit-gate-lock.json')), false, `${what}: a refused run wrote the gate lock`);
	}
});

// why: catches plan-check --lock-rows beside a gate lock that does not read plan none (U4c the)
// planted: {"file":"user/kit-tools/plan-check.mjs","was":"if (!isPlainGateLock(held)) return","to":"if (false) return"}
test('plan-check --lock-rows beside a gate lock that does not read plan none', () => {
	const make = (heldText) => {
		const dir = kitTemp.makeTemp('plan-check-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'x'], { cwd: dir });
		const file = path.join(dir, 'plan.md');
		fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows: R1**\n\nScore gate: none\n`);
		const gate = path.join(dir, '.git', 'kit-gate-lock.json');
		if (heldText !== null) fs.writeFileSync(gate, heldText);
		const res = spawnSync(process.execPath, [CHECK, file, '--lock-rows'], { cwd: dir, encoding: 'utf8' });
		return { res, gate };
	};
	const HELD = '{"plan":"x","startedCommit":"abc"}';
	const held = make(HELD);
	assert.equal(held.res.status, 0, out(held.res));
	assert.match(held.res.stdout, /not locked/);
	assert.equal(fs.readFileSync(held.gate, 'utf8'), HELD, 'the other plan\'s gate lock was changed');
	// Control: with no lock file, the plan none lock is written.
	const fresh = make(null);
	assert.equal(fresh.res.status, 0, out(fresh.res));
	assert.equal(JSON.parse(fs.readFileSync(fresh.gate, 'utf8')).plan, 'none');
});

// why: catches plan-check --unlock-gate with a lock of another plan or a corrupt lock beside a plan none lock (U4c the)
// planted: {"file":"user/kit-tools/plan-check.mjs","was":"held.plan === 'none' &&","to":"true &&"}
test('plan-check --unlock-gate with a lock of another plan or a corrupt lock beside a plan none lock', () => {
	const make = () => {
		const dir = kitTemp.makeTemp('plan-check-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		const file = path.join(dir, 'plan.md');
		fs.writeFileSync(file, planText([unit('U1')]));
		fs.mkdirSync(path.join(dir, '.kit'));
		return { dir, file };
	};
	const run = (r) => spawnSync(process.execPath, [CHECK, r.file, '--unlock-gate'], { cwd: r.dir, encoding: 'utf8' });
	const r = make();
	const plain = path.join(r.dir, '.kit', 'gate-lock.json');
	const other = path.join(r.dir, '.git', 'kit-gate-lock.json');
	const corrupt = path.join(r.dir, '.kit', 'kit-gate-lock.json');
	fs.writeFileSync(plain, '{"plan":"none"}\n');
	fs.writeFileSync(other, '{"plan":"x","startedCommit":"abc"}');
	fs.writeFileSync(corrupt, '{not json');
	const before = [fs.readFileSync(other), fs.readFileSync(corrupt)];
	const res = run(r);
	assert.equal(fs.existsSync(plain), false, `the plain lock stays: ${out(res)}`);
	assert.match(res.stdout, /^unlocked: .*[\\/]\.kit[\\/]gate-lock\.json$/m);
	assert.ok(fs.existsSync(other) && fs.readFileSync(other).equals(before[0]), 'the other plan\'s lock was changed or removed');
	assert.ok(fs.existsSync(corrupt) && fs.readFileSync(corrupt).equals(before[1]), 'the corrupt lock was changed or removed');
	assert.equal(res.stdout.match(/^not unlocked: /gm)?.length, 2, out(res));
	assert.match(res.stdout, /^not unlocked: .*[\\/]\.git[\\/]kit-gate-lock\.json$/m);
	assert.match(res.stdout, /^not unlocked: .*[\\/]\.kit[\\/]kit-gate-lock\.json$/m);
	assert.equal(res.status, 1, out(res));
	// Control: a repo with only the plain lock exits 0 and removes it.
	const solo = make();
	const soloLock = path.join(solo.dir, '.kit', 'gate-lock.json');
	fs.writeFileSync(soloLock, '{"plan":"none"}\n');
	const done = run(solo);
	assert.equal(done.status, 0, out(done));
	assert.equal(fs.existsSync(soloLock), false);
	// Foreign locks that must be kept: another plan with no startedCommit, and a plan none lock whose gate has started.
	for (const [what, text] of [['another plan', '{"plan":"x"}'], ['a started gate', '{"plan":"none","startedCommit":"abc"}']]) {
		const f = make();
		const keep = path.join(f.dir, '.git', 'kit-gate-lock.json');
		const plainOne = path.join(f.dir, '.kit', 'gate-lock.json');
		fs.writeFileSync(keep, text);
		fs.writeFileSync(plainOne, '{"plan":"none","branch":"main"}\n');
		const got = run(f);
		assert.ok(fs.existsSync(keep) && fs.readFileSync(keep, 'utf8') === text, `${what}: the lock was changed or removed: ${out(got)}`);
		assert.match(got.stdout, /^not unlocked: .*[\\/]\.git[\\/]kit-gate-lock\.json$/m, what);
		assert.equal(got.status, 1, `${what}: ${out(got)}`);
		assert.equal(fs.existsSync(plainOne), false, `${what}: the plain lock stays`);
		assert.match(got.stdout, /^unlocked: .*[\\/]\.kit[\\/]gate-lock\.json$/m, what);
	}
});

// why: catches --unlock-gate or --lock-rows removing or overwriting another branch's plain plan none lock
test('plan-check leaves another branch\'s plain plan none lock alone under --unlock-gate and --lock-rows', () => {
	const repo = (branch) => {
		const dir = kitTemp.makeTemp('plan-check-');
		spawnSync('git', ['init', '-q', '-b', branch], { cwd: dir });
		spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'x'], { cwd: dir });
		fs.mkdirSync(path.join(dir, '.kit'));
		const file = path.join(dir, 'plan.md');
		fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows: R1**\n\nScore gate: none\n`);
		return { dir, file };
	};
	const unlock = (r) => spawnSync(process.execPath, [CHECK, r.file, '--unlock-gate'], { cwd: r.dir, encoding: 'utf8' });
	// a: HEAD is on main, the lock names other-branch: it stays, and the run says so and exits non-zero.
	const a = repo('main');
	const aLock = path.join(a.dir, '.kit', 'gate-lock.json');
	fs.writeFileSync(aLock, '{"plan":"none","branch":"other-branch"}\n');
	const resA = unlock(a);
	assert.ok(fs.existsSync(aLock), `another branch's plain lock was removed: ${out(resA)}`);
	assert.match(resA.stdout, /^not unlocked: .*[\\/]\.kit[\\/]gate-lock\.json$/m, out(resA));
	assert.notEqual(resA.status, 0, out(resA));
	// b: controls, a lock of the current branch and a lock with no branch field, are removed and say unlocked.
	for (const [what, text] of [['the current branch', '{"plan":"none","branch":"main"}\n'], ['no branch field', '{"plan":"none"}\n']]) {
		const r = repo('main');
		const lock = path.join(r.dir, '.kit', 'gate-lock.json');
		fs.writeFileSync(lock, text);
		const res = unlock(r);
		assert.equal(fs.existsSync(lock), false, `control, ${what}: the lock stays: ${out(res)}`);
		assert.match(res.stdout, /^unlocked: .*[\\/]\.kit[\\/]gate-lock\.json$/m, `control, ${what}: ${out(res)}`);
	}
	// c: --lock-rows on a plan that says Score gate: none leaves another branch's plain lock as its bytes are.
	const c = repo('main');
	const cLock = path.join(c.dir, '.git', 'kit-gate-lock.json');
	const OTHER = '{"plan":"none","branch":"other-branch"}\n';
	fs.writeFileSync(cLock, OTHER);
	const resC = spawnSync(process.execPath, [CHECK, c.file, '--lock-rows'], { cwd: c.dir, encoding: 'utf8' });
	assert.equal(fs.readFileSync(cLock, 'utf8'), OTHER, `--lock-rows overwrote another branch's plain lock: ${out(resC)}`);
	assert.match(resC.stdout, /not locked: gate/, out(resC));
});

// why: catches fail-closed: plan-check --lock-rows beside a plan none lock that carries a startedCommit (U4d the)
test('fail-closed: plan-check --lock-rows beside a plan none lock that carries a startedCommit', () => {
	const make = (heldText) => {
		const dir = kitTemp.makeTemp('plan-check-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'x'], { cwd: dir });
		const file = path.join(dir, 'plan.md');
		fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows: R1**\n\nScore gate: none\n`);
		const gate = path.join(dir, '.git', 'kit-gate-lock.json');
		if (heldText !== null) fs.writeFileSync(gate, heldText);
		const res = spawnSync(process.execPath, [CHECK, file, '--lock-rows'], { cwd: dir, encoding: 'utf8' });
		return { res, gate };
	};
	const HELD = '{"plan":"none","startedCommit":"abc"}';
	const held = make(HELD);
	assert.equal(fs.readFileSync(held.gate, 'utf8'), HELD, 'a started plan none lock was rewritten');
	assert.match(held.res.stdout, /^not locked/m, out(held.res));
	// Control: with no lock file, the plan none lock is written.
	const fresh = make(null);
	assert.equal(JSON.parse(fs.readFileSync(fresh.gate, 'utf8')).plan, 'none');
});

// why: catches repeat: plan-check --lock-rows run twice beside a started plan none lock (U4d the)
// planted: {"file":"user/kit-tools/plan-check.mjs","was":"if (!isPlainGateLock(held)) return","to":"if (false) return"}
test('repeat: plan-check --lock-rows run twice beside a started plan none lock', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'x'], { cwd: dir });
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows: R1**\n\nScore gate: none\n`);
	const gate = path.join(dir, '.git', 'kit-gate-lock.json');
	const HELD = '{"plan":"none","startedCommit":"abc"}';
	fs.writeFileSync(gate, HELD);
	for (const round of ['first', 'second']) {
		const res = spawnSync(process.execPath, [CHECK, file, '--lock-rows'], { cwd: dir, encoding: 'utf8' });
		assert.equal(fs.readFileSync(gate, 'utf8'), HELD, `the started lock changed on the ${round} run`);
		assert.match(res.stdout, /^not locked: gate, .*kit-gate-lock\.json is another lock$/m, `${round} run: ${out(res)}`);
	}
});

// why: catches plan-check on a plan whose units change a graded file and that has no "Score gate:" line (U4b fault)
test('plan-check on a plan whose units change a graded file and that has no "Score gate:" line', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	fs.mkdirSync(path.join(dir, 'scripts'));
	fs.writeFileSync(path.join(dir, 'scripts', 'recall.mjs'), 'const GRADED = /^scripts\\//;\n');
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, planText([unit('U1', { Files: '`scripts/a.mjs`' })]));
	const res = spawnSync(process.execPath, [CHECK, file], { cwd: dir, encoding: 'utf8' });
	assert.equal(res.status, 1, out(res));
	assert.match(res.stdout, /^fault: .*Score gate: fires for U1/m, out(res));
});

// why: catches plan-check on a plan with "Score gate: none" and no graded file in its units (U4b no)
test('plan-check on a plan with "Score gate: none" and no graded file in its units', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	fs.mkdirSync(path.join(dir, 'scripts'));
	fs.writeFileSync(path.join(dir, 'scripts', 'recall.mjs'), 'const GRADED = /^scripts\\//;\n');
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, `${planText([unit('U1', { Files: '`src/a.mjs`' })])}\nScore gate: none\n`);
	const res = spawnSync(process.execPath, [CHECK, file], { cwd: dir, encoding: 'utf8' });
	assert.equal(res.status, 0, out(res));
	assert.doesNotMatch(out(res), /score gate/i, out(res));
	// A none line beside a graded file disagrees with the units.
	const graded = path.join(dir, 'graded.md');
	fs.writeFileSync(graded, `${planText([unit('U1', { Files: '`scripts/a.mjs`' })])}\nScore gate: none\n`);
	const bad = spawnSync(process.execPath, [CHECK, graded], { cwd: dir, encoding: 'utf8' });
	assert.equal(bad.status, 1, out(bad));
	assert.match(bad.stdout, /^fault: .*Score gate: fires for U1/m, out(bad));
});

// why: catches plan-check --list on a list where a Rows id repeats a closed idea under another id (U4b fault)
test('plan-check --list on a list where a Rows id repeats a closed idea under another id', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	fs.mkdirSync(path.join(dir, 'docs', 'evals'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'docs', 'evals', 'rejected-ideas.jsonl'), `${JSON.stringify({ id: 'R9', title: 'Cap every build at one sweep', reason: 'x', source: 'x' })}\n`);
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows**: K1, K2\n`);
	const list = path.join(dir, 'list.jsonl');
	fs.writeFileSync(list, `${JSON.stringify({ id: 'K1', title: 'Something new' })}\n${JSON.stringify({ id: 'K2', title: 'cap every build at one sweep' })}\n`);
	const res = spawnSync(process.execPath, [CHECK, file, '--list', list], { cwd: dir, encoding: 'utf8' });
	assert.equal(res.status, 1, out(res));
	const faults = res.stdout.split('\n').filter((l) => l.startsWith('fault:'));
	assert.ok(faults.some((l) => /K2/.test(l) && /R9/.test(l)), `no fault names K2 and R9: ${out(res)}`);
	assert.ok(!faults.some((l) => /K1/.test(l)), `a fault names K1: ${out(res)}`);
});

// why: catches a hyphen or dotted Rows id such as K-12 or K12.1 escaping the --list repeat check, so its repeat passes
test('plan-check --list reports a hyphen or dotted Rows id that repeats a closed idea, as a plain id does', () => {
	const run = (rowId, title) => {
		const dir = kitTemp.makeTemp('plan-check-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		fs.mkdirSync(path.join(dir, 'docs', 'evals'), { recursive: true });
		fs.writeFileSync(path.join(dir, 'docs', 'evals', 'rejected-ideas.jsonl'), `${JSON.stringify({ id: 'R9', title: 'Cap every build at one sweep', reason: 'x', source: 'x' })}\n`);
		const file = path.join(dir, 'plan.md');
		fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows**: ${rowId}\n`);
		const list = path.join(dir, 'list.jsonl');
		fs.writeFileSync(list, `${JSON.stringify({ id: rowId, title })}\n`);
		return spawnSync(process.execPath, [CHECK, file, '--list', list], { cwd: dir, encoding: 'utf8' });
	};
	const reports = (res, rowId) => res.status === 1 && res.stdout.split('\n').some((l) => l.startsWith('fault:') && l.includes(`row ${rowId} repeats a closed idea`) && l.includes('R9'));
	const repeated = 'cap every build at one sweep';
	const plain = run('K12', repeated);
	assert.ok(reports(plain, 'K12'), `the plain id K12 with a closed title was not reported: ${out(plain)}`);
	const hyphen = run('K-12', repeated);
	assert.ok(reports(hyphen, 'K-12'), `the hyphen id K-12 with a closed title was not reported: ${out(hyphen)}`);
	const dotted = run('K12.1', repeated);
	assert.ok(reports(dotted, 'K12.1'), `the dotted id K12.1 with a closed title was not reported: ${out(dotted)}`);
	const control = run('K-13', 'Something new');
	assert.equal(control.status, 0, `control: a new hyphen id with a new title was refused: ${out(control)}`);
	assert.doesNotMatch(control.stdout, /^fault:/m, `control: a new hyphen id with a new title was reported: ${out(control)}`);
});

// why: catches plan-check --list on a list where no Rows id repeats a closed idea (U4b no)
test('plan-check --list on a list where no Rows id repeats a closed idea', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	fs.mkdirSync(path.join(dir, 'docs', 'evals'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'docs', 'evals', 'rejected-ideas.jsonl'), `${JSON.stringify({ id: 'R9', title: 'Cap every build at one sweep', reason: 'x', source: 'x' })}\n`);
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows**: K1, K2\n`);
	const list = path.join(dir, 'list.jsonl');
	// K3 repeats the closed idea but is not in the Rows line, so it is not this build's row.
	fs.writeFileSync(list, [{ id: 'K1', title: 'Something new' }, { id: 'K2', title: 'Another new thing' }, { id: 'K3', title: 'cap every build at one sweep' }].map((r) => `${JSON.stringify(r)}\n`).join(''));
	const res = spawnSync(process.execPath, [CHECK, file, '--list', list], { cwd: dir, encoding: 'utf8' });
	assert.equal(res.status, 0, out(res));
	assert.doesNotMatch(res.stdout, /^fault:/m, out(res));
});

// why: catches plan-check --list on a list row that has the ledger row's own id (U4b no)
test('plan-check --list on a list row that has the ledger row\'s own id', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	fs.mkdirSync(path.join(dir, 'docs', 'evals'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'docs', 'evals', 'rejected-ideas.jsonl'), `${JSON.stringify({ id: 'R9', title: 'Cap every build at one sweep', reason: 'x', source: 'x' })}\n`);
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows**: R9, K1\n`);
	const list = path.join(dir, 'list.jsonl');
	fs.writeFileSync(list, `${JSON.stringify({ id: 'R9', title: 'Cap every build at one sweep' })}\n${JSON.stringify({ id: 'K1', title: 'Something new' })}\n`);
	const res = spawnSync(process.execPath, [CHECK, file, '--list', list], { cwd: dir, encoding: 'utf8' });
	assert.equal(res.status, 0, out(res));
	assert.doesNotMatch(res.stdout, /^fault:/m, out(res));
});

// why: catches plan-check --list on a list with a line that is not JSON (U4b unreadable)
test('plan-check --list on a list with a line that is not JSON', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	fs.mkdirSync(path.join(dir, 'docs', 'evals'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'docs', 'evals', 'rejected-ideas.jsonl'), `${JSON.stringify({ id: 'R9', title: 'Cap every build at one sweep', reason: 'x', source: 'x' })}\n`);
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, `${planText([unit('U1')])}\n- **Rows**: K1, K2\n`);
	const list = path.join(dir, 'list.jsonl');
	fs.writeFileSync(list, `${JSON.stringify({ id: 'K1', title: 'Something new' })}\nnot json\n`);
	const res = spawnSync(process.execPath, [CHECK, file, '--list', list], { cwd: dir, encoding: 'utf8' });
	assert.equal(res.status, 2, out(res));
	assert.match(res.stderr, /line 2/, out(res));
	assert.match(res.stderr, /not a JSON object/, out(res));
});

// why: catches plan-check on a repo whose scripts/recall.mjs holds no GRADED line (U4b fault)
test('plan-check on a repo whose scripts/recall.mjs holds no GRADED line', () => {
	const dir = kitTemp.makeTemp('plan-check-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	fs.mkdirSync(path.join(dir, 'scripts'));
	fs.writeFileSync(path.join(dir, 'scripts', 'recall.mjs'), 'const OTHER = 1;\n');
	const file = path.join(dir, 'plan.md');
	fs.writeFileSync(file, planText([unit('U1')]));
	const res = spawnSync(process.execPath, [CHECK, file], { cwd: dir, encoding: 'utf8' });
	assert.equal(res.status, 1, out(res));
	assert.match(res.stdout, /^fault: .*score gate lines cannot be checked/m, out(res));
});
