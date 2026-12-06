// U18 (lane B): the overwatch lead is the build lead. It keeps a JSONL checklist of each unit's steps, and flow-check
// reads that checklist against the plan. This file tests the checklist subcommand, the skill section that names the
// lead's job, and the agent-teams rule file's pointer to it. rules/agent-teams.md is the source; project/standards is built from it.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';
import { GUARD_PATHS } from '../user/kit-tools/tester-model.mjs';

kitTemp.sessionRoot();
const FLOW = fileURLToPath(new URL('../user/kit-tools/flow-check.mjs', import.meta.url));
const SKILL = fileURLToPath(new URL('../user/skills/agent-team-build/SKILL.md', import.meta.url));
const RULE = fileURLToPath(new URL('../rules/agent-teams.md', import.meta.url));
// The 14,000-byte cap on rules/agent-teams.md is stated in docs/plans/build-24-handoff-test-method-model-table.md (the rule text room note).
const MAX_RULE_BYTES = 14000;

// A plan's Units table, with the template's columns. Each unit gives its files in backticks.
const planText = (units) => {
	const head = '| Id | Title | Files (exact; mark new files) | Tests to write first, and the failure each must show | Done when | Risk | Tester | Runs | Built by |';
	const rows = units.map(([id, files]) => `| ${id} | t | ${files} | x | x | low | | alone | builder |`);
	return ['# Batch plan - x', '', '## Units', '', head, '|---|---|---|---|---|---|---|---|---|', ...rows, '', '## Collision list', ''].join('\n');
};
// One JSON line per step, as the overwatch lead writes it.
const step = (at, unit, name, by = 'lead') => JSON.stringify({ at, unit, step: name, by });
const T = (n) => `2026-11-22T10:${String(n).padStart(2, '0')}:00Z`;
// Writes a plan and a log into a temp folder and runs flow-check's checklist subcommand on them.
const checklist = (units, lines) => {
	assert.ok(fs.existsSync(FLOW), 'user/kit-tools/flow-check.mjs is missing');
	const dir = kitTemp.makeTemp('overwatch-');
	const plan = path.join(dir, 'plan.md');
	const log = path.join(dir, 'checklist.jsonl');
	fs.writeFileSync(plan, planText(units));
	fs.writeFileSync(log, lines.join('\n') + '\n');
	return spawnSync(process.execPath, [FLOW, 'checklist', log, '--plan', plan], { cwd: dir, encoding: 'utf8' });
};
// Runs the subcommand on a plan path and a log path as given, for the unreadable-input cases.
const checklistPaths = (planPath, logPath) => {
	assert.ok(fs.existsSync(FLOW), 'user/kit-tools/flow-check.mjs is missing');
	return spawnSync(process.execPath, [FLOW, 'checklist', logPath, '--plan', planPath], { encoding: 'utf8' });
};
const out = (res) => res.stdout + res.stderr;
const CLEAN = [['U1', '`src/a.mjs`'], ['U2', '`src/b.mjs`']];
// The file a risky unit touches, built from each GUARD_PATHS entry: a folder, a glob or a plain file name.
const fileFor = (entry) => {
	if (entry.endsWith('/')) return `user/${entry}plain.mjs`;
	if (entry.includes('*')) return `user/${entry.replaceAll('*', 'one')}`;
	return `user/${entry}`;
};
// The section from its heading to the next level-two heading; shared by the section tests.
const overwatchSection = () => {
	const text = fs.readFileSync(SKILL, 'utf8');
	const start = text.indexOf('## The overwatch lead');
	assert.ok(start >= 0, 'no "## The overwatch lead" section');
	const rest = text.slice(start + 1);
	const end = rest.search(/\n## /);
	return end === -1 ? text.slice(start) : text.slice(start, start + 1 + end);
};

// why: catches a clean run of a unit through tests, review and build to merged passing a checklist with no gap.
test('C1 spec 1: a unit merged after tests, review and build, in time order, is ok and prints one line per unit', () => {
	const res = checklist(CLEAN, [
		step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'), step(T(4), 'U1', 'merged'),
		step(T(5), 'U2', 'build'),
	]);
	assert.equal(res.status, 0, out(res));
	assert.equal(res.stdout.trim().split('\n').length, CLEAN.length, res.stdout);
	assert.match(res.stdout, /^U1\b.*\bmerged\b/m);
	assert.match(res.stdout, /^U2\b.*\bbuild\b/m);
});

// why: catches a unit with no log lines being left off the report, so a unit never started looks like it was never planned.
test('C2 spec 1: a plan unit with no log lines prints "not started" and exits 0', () => {
	const res = checklist(CLEAN, [step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'), step(T(4), 'U1', 'merged')]);
	assert.equal(res.status, 0, out(res));
	assert.match(res.stdout, /^U2: not started$/m);
	assert.doesNotMatch(res.stdout, /^U1\b.*\bbuild\b/m, 'U1 shows build, not merged');
});

// why: catches a unit merged without its tests step passing, so a change reaches main with no test written first.
test('C3 spec 1: a unit merged with no tests step is an error that names the unit and tests', () => {
	const res = checklist(CLEAN, [step(T(1), 'U1', 'review'), step(T(2), 'U1', 'build'), step(T(3), 'U1', 'merged')]);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
	assert.match(out(res), /tests/);
});

// why: catches a unit merged without its review step passing, so a change reaches main with no review of it.
test('C4 spec 1: a unit merged with no review step is an error that names the unit and review', () => {
	const res = checklist(CLEAN, [step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'build'), step(T(3), 'U1', 'merged')]);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
	assert.match(out(res), /review/);
});

// why: catches a unit merged with no build step passing, so a change reaches main without a builder ever writing it.
test('C5 spec 1: a unit merged with no build step is an error that names the unit and build', () => {
	const res = checklist(CLEAN, [step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'merged')]);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
	assert.match(out(res), /build/);
});

// why: catches a missing step being reported alongside the steps that are present, which hides which one is the gap.
test('C6 spec 1: a unit missing only its tests step names only tests, not review or build', () => {
	const res = checklist(CLEAN, [step(T(1), 'U1', 'review'), step(T(2), 'U1', 'build'), step(T(3), 'U1', 'merged')]);
	assert.equal(res.status, 1, out(res));
	assert.match(res.stderr, /tests/);
	assert.doesNotMatch(res.stderr, /\breview\b|\bbuild\b/);
});

// why: catches a unit merged before its build step, which is a merge that came before the work it claims, passing.
test('C7 spec 1: a unit whose build step comes after its merged step is an error that names the unit', () => {
	const res = checklist(CLEAN, [
		step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'merged'), step(T(4), 'U1', 'build'),
	]);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
});

// why: catches a risky unit merged with no check step passing, so a guard, hook or gate change ships unchecked.
test('C8 spec 1: a risky unit merged without a check step is an error that names the unit and check', () => {
	const risky = [['U1', '`user/kit-hooks/guard.cjs`']];
	const res = checklist(risky, [
		step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'), step(T(4), 'U1', 'merged'),
	]);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
	assert.match(out(res), /check/);
});

// why: catches a check step logged after merged counting as the check, which would let a guard change merge before it was checked.
test('C9 spec 1: a risky unit whose check step comes after merged is still an error that names check', () => {
	const risky = [['U1', '`user/kit-hooks/guard.cjs`']];
	const res = checklist(risky, [
		step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'), step(T(4), 'U1', 'merged'),
		step(T(5), 'U1', 'check'),
	]);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /check/);
});

// why: catches a risky unit that did get its check before merged being refused, which would block every guarded change that passed its check.
test('C10 spec 1: a risky unit merged after a check step is ok', () => {
	const risky = [['U1', '`user/kit-hooks/guard.cjs`']];
	const res = checklist(risky, [
		step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'), step(T(4), 'U1', 'check'),
		step(T(5), 'U1', 'merged'),
	]);
	assert.equal(res.status, 0, out(res));
});

// why: catches any GUARD_PATHS entry being missed as risky, so a unit that hits one of the guard, hook or gate paths merges unchecked.
for (const entry of GUARD_PATHS) {
	test(`C11 spec 1: a unit whose files hit the guard entry ${entry} is risky, so merged without check is an error`, () => {
		const risky = [['U1', `\`${fileFor(entry)}\``]];
		const res = checklist(risky, [
			step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'), step(T(4), 'U1', 'merged'),
		]);
		assert.equal(res.status, 1, out(res));
		assert.match(out(res), /check/);
	});
}

// why: catches a step naming a unit the plan does not hold passing, so work done outside the plan goes unseen.
test('C12 spec 1: a step that names a unit not in the plan is an error that names that unit', () => {
	const res = checklist(CLEAN, [step(T(1), 'U9', 'tests')]);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U9/);
});

// why: catches a unit's steps going backwards in time passing, so a log edited after the fact hides the real order of work.
test('C13 spec 1: a unit with a later line that has an earlier at is an error that names the unit', () => {
	const res = checklist(CLEAN, [step(T(5), 'U1', 'tests'), step(T(2), 'U1', 'review')]);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
});

// why: catches interleaved lines of two units being read as one timeline, which would flag a clean run as backwards.
test('C14 spec 1: units whose lines interleave in the log, each in time order for its own unit, are ok', () => {
	const res = checklist(CLEAN, [
		step(T(5), 'U1', 'tests'), step(T(2), 'U2', 'tests'), step(T(6), 'U1', 'review'), step(T(7), 'U1', 'build'),
		step(T(8), 'U1', 'merged'), step(T(3), 'U2', 'review'), step(T(4), 'U2', 'build'), step(T(9), 'U2', 'merged'),
	]);
	assert.equal(res.status, 0, out(res));
});

// why: catches two lines for one unit at the same time being refused, when equal times are a tie and not a backward step.
test('C15 spec 1: two lines for one unit with equal at are ok', () => {
	const res = checklist(CLEAN, [
		step(T(1), 'U1', 'tests'), step(T(1), 'U1', 'review'), step(T(1), 'U1', 'build'), step(T(1), 'U1', 'merged'),
	]);
	assert.equal(res.status, 0, out(res));
});

// why: catches an unknown step name passing, so a typo in a step hides a gap the checklist should have shown.
test('C16 spec 1: an unknown step name is an error that names that step', () => {
	const res = checklist(CLEAN, [step(T(1), 'U1', 'deploy')]);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /deploy/);
});

// why: catches an optional fix step being refused in the middle of a clean run, when the lead logs it for a real fix.
test('C17 spec 1: a fix step in the middle of a clean unit run is ok', () => {
	const res = checklist(CLEAN, [
		step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'), step(T(4), 'U1', 'fix'),
		step(T(5), 'U1', 'merged'),
	]);
	assert.equal(res.status, 0, out(res));
});

// why: catches a record field on a step line being refused, when the lead logs the hand-back that the step came from.
test('C18 spec 1: a step line with a record field is accepted and the run is ok', () => {
	const res = checklist(CLEAN, [
		step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'),
		JSON.stringify({ at: T(4), unit: 'U1', step: 'merged', by: 'lead', record: 'handoff.jsonl#3' }),
	]);
	assert.equal(res.status, 0, out(res));
});

// why: catches invalid JSON in the log being skipped, which would drop a step and hide a gap behind a broken line.
test('C19 spec 1: a log line that is not valid JSON exits 2', () => {
	const res = checklist(CLEAN, ['this is not json']);
	assert.equal(res.status, 2, out(res));
});

// why: catches a step with an at that is not a time being read as a valid step, which would put it in the wrong order silently.
test('C20 spec 1: a step with an at that is not a time exits 2', () => {
	const res = checklist(CLEAN, [JSON.stringify({ at: 'yesterday', unit: 'U1', step: 'tests', by: 'lead' })]);
	assert.equal(res.status, 2, out(res));
});

// why: catches a plan file that cannot be read being reported as a checklist fault, which hides the real cause from the lead.
test('C21 spec 1: an unreadable plan exits 2', () => {
	const dir = kitTemp.makeTemp('overwatch-');
	const log = path.join(dir, 'checklist.jsonl');
	fs.writeFileSync(log, step(T(1), 'U1', 'tests') + '\n');
	const res = checklistPaths(path.join(dir, 'no-such-plan.md'), log);
	assert.equal(res.status, 2, out(res));
});

// why: catches a log file that cannot be read being reported as a clean checklist, which would show a pass over no record at all.
test('C22 spec 1: an unreadable log exits 2', () => {
	const dir = kitTemp.makeTemp('overwatch-');
	const plan = path.join(dir, 'plan.md');
	fs.writeFileSync(plan, planText(CLEAN));
	const res = checklistPaths(plan, path.join(dir, 'no-such-log.jsonl'));
	assert.equal(res.status, 2, out(res));
});


// why: guards rule:agent-team-adapter (overwatch jobs listed out of order)
test('S2 spec 2: the overwatch section names its jobs in order, from plan and split to the owner yes', () => {
	const section = overwatchSection();
	const jobs = [
		/plan and split/i,
		/start the teams/i,
		/answer lane questions/i,
		/flow-check\.mjs checklist/,
		/spin .*down/i,
		/merge the lanes/i,
		/one sweep/i,
		/fixes? in lanes/i,
		/\bCI\b.*\bgate\b.*owner.s yes/,
	].map((job) => new RegExp(`^\\s*(?:[-*]|\\d+\\.)\\s.*${job.source}`, job.flags.includes('i') ? 'mi' : 'm'));
	let at = -1;
	for (const job of jobs) {
		const found = section.search(job);
		assert.ok(found >= 0, `overwatch section has no list item for ${job}`);
		assert.ok(found > at, `${job} comes before the job above it`);
		at = found;
	}
});

// why: guards rule:agent-role-table (overwatch lead cast as an extra role)
test('S3 spec 2: one sentence of the overwatch section says the build lead is not an extra role', () => {
	const sentences = overwatchSection().split(/[.!?]\s/);
	assert.ok(sentences.some((s) => /build lead/i.test(s) && /not an extra role|not a new role|not a separate role/i.test(s)), 'no sentence joins build lead with not an extra role');
});


// why: guards rule:agent-team-adapter (pointer line does not name agent-team-build)
test('S5 spec 3: one line of rules/agent-teams.md holds "The overwatch lead" and agent-team-build', () => {
	const lines = fs.readFileSync(RULE, 'utf8').split(/\r?\n/);
	assert.ok(lines.some((l) => l.includes('The overwatch lead') && l.includes('agent-team-build')), 'no line names both');
});

// why: guards rule:size-budgets (agent-teams rule file grows past 14000 bytes)
test('S6 spec 3: rules/agent-teams.md stays under 14000 bytes', () => {
	const bytes = fs.statSync(RULE).size;
	assert.ok(bytes < MAX_RULE_BYTES, `rules/agent-teams.md is ${bytes} bytes, cap is ${MAX_RULE_BYTES}`);
});

// A one-unit plan whose Risk and Category cells are given. Its file is not a guard path, so only the cells can make it a guard unit.
const cellPlan = (risk, category) => ['# Batch plan - x', '', '## Units', '', '| Id | Files | Runs | Risk | Category |', '|---|---|---|---|---|', `| U1 | \`src/a.mjs\` | alone | ${risk} | ${category} |`, '', '## Collision list', ''].join('\n');
// The checklist subcommand on the cellPlan plan and a log of the given lines.
const cellChecklist = (risk, category, lines) => {
	assert.ok(fs.existsSync(FLOW), 'user/kit-tools/flow-check.mjs is missing');
	const dir = kitTemp.makeTemp('overwatch-');
	const plan = path.join(dir, 'plan.md');
	const log = path.join(dir, 'checklist.jsonl');
	fs.writeFileSync(plan, cellPlan(risk, category));
	fs.writeFileSync(log, lines.join('\n') + '\n');
	return spawnSync(process.execPath, [FLOW, 'checklist', log, '--plan', plan], { cwd: dir, encoding: 'utf8' });
};
const MERGED_NO_CHECK = [step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'), step(T(4), 'U1', 'merged')];
const MERGED_AFTER_CHECK = [step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'), step(T(4), 'U1', 'check'), step(T(5), 'U1', 'merged')];

// why: catches a Risk high unit on a non-guard file merged with no check step passing, so a high-risk change ships unchecked.
test('C23 spec 1: a unit with Risk high and no guard file is an error when merged with no check step, and clean with one', () => {
	const res = cellChecklist('high', '', MERGED_NO_CHECK);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
	assert.match(out(res), /check/);
	// Control: the same unit with a check step before merged is ok.
	const ok = cellChecklist('high', '', MERGED_AFTER_CHECK);
	assert.equal(ok.status, 0, out(ok));
});

// why: catches a Category guard unit on a non-guard file merged with no check step passing, so a guard change marked by its category ships unchecked.
test('C24 spec 1: a unit with Category guard and no guard file is an error when merged with no check step, and clean with one', () => {
	const res = cellChecklist('low', 'guard', MERGED_NO_CHECK);
	assert.equal(res.status, 1, out(res));
	assert.match(out(res), /U1/);
	assert.match(out(res), /check/);
	// Control: the same unit with a check step before merged is ok.
	const ok = cellChecklist('low', 'guard', MERGED_AFTER_CHECK);
	assert.equal(ok.status, 0, out(ok));
});

// why: catches flow-check.mjs red, close --reexec, next --order --build-base, checklist requireClose, and legacy KIT_MANUAL enforce exact 8-key HMAC proofs (U2 B4-5)
test('flow-check.mjs red, close --reexec, next --order --build-base, checklist requireClose, and legacy KIT_MANUAL enforce exact 8-key HMAC proofs', async () => {
	const crypto = await import('node:crypto');
	const { createRequire } = await import('node:module');
	const { recordName } = createRequire(import.meta.url)('../user/kit-tools/kit-launch.cjs');
	assert.equal(typeof recordName, 'function', 'recordName exists');
	const git = (cwd, ...args) => {
		const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
		assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
		return r.stdout.trim();
	};
	const SRC_BAD = 'export function add(a, b) {\n\treturn a;\n}\n';
	const SRC_GOOD = 'export function add(a, b) {\n\treturn a + b;\n}\n';
	const head = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.mjs';\n";
	const CASE_ONE = "test('add case one', () => { assert.equal(add(4, 0), 4); });\n";
	const CASE_SUM = "test('adds two numbers', () => { assert.equal(add(1, 2), 3); });\n";
	const home = path.join(kitTemp.makeTemp('overwatch-home-'), '.claude');
	const key = crypto.randomBytes(32);
	// A repo with a base commit, a test: commit and a feat: commit. A green base starts with the code already right, so the
	// test: commit's test passes before the code and is no red claim.
	const build = (greenBase) => {
		const dir = kitTemp.makeTemp('overwatch-close-');
		git(dir, 'init', '-q', '-b', 'main');
		const save = (msg, files) => {
			for (const [rel, body] of Object.entries(files)) {
				fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
				fs.writeFileSync(path.join(dir, rel), body);
			}
			git(dir, 'add', '-A');
			git(dir, 'commit', '-q', '-m', msg);
			return git(dir, 'rev-parse', 'HEAD');
		};
		const base = save('chore: base', { 'src/add.mjs': greenBase ? SRC_GOOD : SRC_BAD, 'tests/add.test.mjs': head + CASE_ONE });
		const red = save('test: add the sum case', { 'tests/add.test.mjs': head + CASE_ONE + CASE_SUM });
		const feat = save('feat: add two numbers', { 'src/add.mjs': greenBase ? `${SRC_GOOD}// noop\n` : SRC_GOOD });
		const keyDir = path.join(home, 'kit-guard', recordName(dir));
		fs.mkdirSync(keyDir, { recursive: true });
		fs.writeFileSync(path.join(keyDir, 'red-run.key'), key, { mode: 0o600 });
		return { dir, base, red, feat, common: path.join(dir, '.git') };
	};
	const run = (fx, args, env = {}) => spawnSync(process.execPath, [FLOW, ...args], { cwd: fx.dir, encoding: 'utf8', env: { ...process.env, KIT_CLAUDE_HOME: home, CLAUDE_CONFIG_DIR: home, ...env } });
	const rowsOf = (fx, name) => {
		const file = path.join(fx.common, name);
		return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
	};
	const sign = (row, k) => {
		const body = {};
		for (const f of Object.keys(row).filter((x) => x !== 'hmac').sort()) body[f] = row[f];
		return { ...row, hmac: crypto.createHmac('sha256', k).update(JSON.stringify(body)).digest('hex') };
	};
	const fx = build(false);
	// red: runs the red commit's tests and appends signed rows to kit-red-runs.jsonl and kit-handback-reds.jsonl.
	const red = run(fx, ['red', fx.red]);
	assert.equal(red.status, 0, `flow-check red: ${red.stdout}${red.stderr}`);
	const redRows = rowsOf(fx, 'kit-red-runs.jsonl');
	assert.equal(redRows.length, 1, 'one red-run row');
	assert.deepEqual(Object.keys(redRows[0]).sort(), ['alg', 'at', 'commit', 'hmac', 'short', 'source', 'tests']);
	assert.equal(redRows[0].alg, 'hmac-sha256');
	assert.match(redRows[0].hmac, /^[0-9a-f]{64}$/);
	assert.ok(fx.red.startsWith(redRows[0].commit) && redRows[0].commit.length >= 7, 'the row names the red commit');
	assert.deepEqual(redRows[0].tests.map((t) => [t.name, t.redState]), [['adds two numbers', 'assertion-fail']]);
	assert.equal(rowsOf(fx, 'kit-handback-reds.jsonl').length, 1, 'one handback-red row');
	// close --reexec: the base re-run shows the red claim red, so the unit closes with one signed row of exactly 8 keys.
	const close = run(fx, ['close', 'U1', '--base', fx.base, '--reexec']);
	assert.equal(close.status, 0, `flow-check close --reexec: ${close.stdout}${close.stderr}`);
	const closeRows = rowsOf(fx, 'kit-unit-close.jsonl');
	assert.equal(closeRows.length, 1, 'one close row');
	assert.deepEqual(Object.keys(closeRows[0]).sort(), ['alg', 'at', 'base', 'head', 'hmac', 'testIntegrity', 'unit', 'unitCheck']);
	assert.deepEqual(closeRows[0], sign({ ...closeRows[0], hmac: undefined }, key), 'the row carries the canonical sorted-key HMAC-SHA256');
	assert.deepEqual([closeRows[0].unit, closeRows[0].base, closeRows[0].head, closeRows[0].testIntegrity, closeRows[0].unitCheck], ['U1', fx.base, fx.feat, 0, 0]);
	// close --reexec on a claim that is green at the base is rejected and writes no row.
	const green = build(true);
	const rejected = run(green, ['close', 'U1', '--base', green.base, '--reexec']);
	assert.equal(rejected.status, 1, `a green red claim is rejected: ${rejected.stdout}${rejected.stderr}`);
	assert.match(rejected.stdout + rejected.stderr, /reject/i);
	assert.equal(rowsOf(green, 'kit-unit-close.jsonl').length, 0, 'a rejected close writes no row');
	// next --order --build-base: the genuine row passes; unsigned, tampered, wrong-key and extra-key rows are refused,
	// also with the legacy KIT_MANUAL stamp set, which is no way round the proof.
	const next = (env) => run(fx, ['next', 'U1', '--order', '--build-base', fx.base], env);
	const genuine = closeRows[0];
	const put = (r) => fs.writeFileSync(path.join(fx.common, 'kit-unit-close.jsonl'), `${JSON.stringify(r)}\n`);
	const accepted = next({});
	assert.equal(accepted.status, 0, `next accepts the genuine row: ${accepted.stdout}${accepted.stderr}`);
	const unsigned = { ...genuine };
	delete unsigned.hmac;
	const forged = {
		tampered: { ...genuine, at: '2026-12-03T00:00:00.000Z' },
		unsigned,
		'wrong key': sign({ ...unsigned }, crypto.randomBytes(32)),
		'extra key': sign({ ...unsigned, note: 'x' }, key),
	};
	for (const [name, r] of Object.entries(forged)) {
		for (const env of [{}, { KIT_MANUAL: '1' }]) {
			put(r);
			const res = next(env);
			assert.equal(res.status, 1, `next refuses a ${name} row${env.KIT_MANUAL ? ' under KIT_MANUAL' : ''}: ${res.stdout}${res.stderr}`);
		}
	}
	// checklist takes --require-close; a merged unit without a prior close step fails with exit 1.
	const dir = kitTemp.makeTemp('overwatch-require-');
	const plan = path.join(dir, 'plan.md');
	const log = path.join(dir, 'checklist.jsonl');
	fs.writeFileSync(plan, planText(CLEAN));
	fs.writeFileSync(log, [step(T(1), 'U1', 'tests'), step(T(2), 'U1', 'review'), step(T(3), 'U1', 'build'), step(T(4), 'U1', 'merged'), step(T(5), 'U2', 'build')].join('\n') + '\n');
	const required = spawnSync(process.execPath, [FLOW, 'checklist', log, '--plan', plan, '--require-close'], { cwd: dir, encoding: 'utf8' });
	assert.equal(required.status, 1, `checklist --require-close: ${out(required)}`);
	assert.match(out(required), /close/);
	// The legacy manual subcommands keep their KIT_MANUAL stamp.
	assert.match(fs.readFileSync(FLOW, 'utf8'), /KIT_MANUAL/);
});

// why: catches T-C4 flow-check planted walks prior test commits runs verifyPlantedForTest inside withTree and signs kit-planted-runs.jsonl row on assertion state (U5 U5-S1)
test('T-C4 flow-check planted walks prior test commits runs verifyPlantedForTest inside withTree and signs kit-planted-runs.jsonl row on assertion state', async () => {
	const crypto = await import('node:crypto');
	const { createRequire } = await import('node:module');
	const { recordName } = createRequire(import.meta.url)('../user/kit-tools/kit-launch.cjs');
	const git = (cwd, ...args) => {
		const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
		assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
		return r.stdout.trim();
	};
	const TAG = ['//', 'planted:'].join(' ');
	const SRC = 'export function add(a, b) {\n\treturn a + b;\n}\n';
	const head = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.mjs';\n";
	const CASE_ONE = "test('add case one', () => { assert.equal(add(4, 0), 4); });\n";
	const plantedCase = (to) => `// why: catches add returning the wrong sum\n${TAG} ${JSON.stringify({ file: 'src/add.mjs', was: 'return a + b;', to })}\ntest('adds two numbers', () => { assert.equal(add(1, 2), 3); });\n`;
	const home = path.join(kitTemp.makeTemp('overwatch-planted-home-'), '.claude');
	const key = crypto.randomBytes(32);
	// A repo with a base commit, a test: commit that adds the planted test, then feat: and fix: commits that touch no test file.
	const build = () => {
		const dir = kitTemp.makeTemp('overwatch-planted-');
		git(dir, 'init', '-q', '-b', 'main');
		git(dir, 'config', 'core.autocrlf', 'false');
		const save = (msg, files) => {
			for (const [rel, body] of Object.entries(files)) {
				fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
				fs.writeFileSync(path.join(dir, rel), body);
			}
			git(dir, 'add', '-A');
			git(dir, 'commit', '-q', '-m', msg);
			return git(dir, 'rev-parse', 'HEAD');
		};
		save('chore: base', { 'src/add.mjs': SRC, 'tests/add.test.mjs': head + CASE_ONE });
		const test = save('test: add the sum case', { 'tests/add.test.mjs': head + CASE_ONE + plantedCase('return a - b;') });
		save('feat: note the sum', { 'src/add.mjs': `${SRC}// noop\n` });
		const fix = save('fix: note the sum again', { 'src/add.mjs': `${SRC}// noop\n// noop again\n` });
		const keyDir = path.join(home, 'kit-guard', recordName(dir));
		fs.mkdirSync(keyDir, { recursive: true });
		fs.writeFileSync(path.join(keyDir, 'red-run.key'), key, { mode: 0o600 });
		return { dir, test, fix, common: path.join(dir, '.git') };
	};
	const rowsOf = (fx, name) => {
		const file = path.join(fx.common, name);
		return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
	};
	const sign = (row, k) => {
		const body = {};
		for (const f of Object.keys(row).filter((x) => x !== 'hmac').sort()) body[f] = row[f];
		return { ...row, hmac: crypto.createHmac('sha256', k).update(JSON.stringify(body)).digest('hex') };
	};
	const fx = build();
	// The green commit is the fix: commit, which touches no test file: the prior test: commit still gives the unit's planted tags.
	const res = spawnSync(process.execPath, [FLOW, 'planted', fx.fix], { cwd: fx.dir, encoding: 'utf8', env: { ...process.env, KIT_CLAUDE_HOME: home, CLAUDE_CONFIG_DIR: home } });
	assert.equal(res.status, 0, `flow-check planted: ${res.stdout}${res.stderr}`);
	const rows = rowsOf(fx, 'kit-planted-runs.jsonl');
	assert.equal(rows.length, 1, 'one planted-run row');
	assert.deepEqual(Object.keys(rows[0]).sort(), ['alg', 'at', 'commit', 'hmac', 'short', 'source', 'tests']);
	assert.equal(rows[0].source, 'flow-check planted');
	assert.equal(rows[0].alg, 'hmac-sha256');
	assert.match(rows[0].hmac, /^[0-9a-f]{64}$/);
	assert.ok(fx.fix.startsWith(rows[0].commit) && rows[0].commit.length >= 7, 'the row names the green commit');
	assert.deepEqual(rows[0].tests.map((t) => [t.name, t.plantState]), [['adds two numbers', 'assertion-fail']]);
	assert.deepEqual(Object.keys(rows[0].tests[0]).sort(), ['name', 'plantState', 'plants']);
	assert.deepEqual(rows[0], sign({ ...rows[0], hmac: undefined }, key), 'the row carries the canonical sorted-key HMAC-SHA256');
	assert.equal(rowsOf(fx, 'kit-red-runs.jsonl').length, 0, 'planted writes no red-run row');
});

// why: catches T-C4 flow-check planted accepting a planted test that passes, crashes or never reports with its planted bug, or refusing it with no stated reason, or writing a row for it (U5 U5-S1)
// renamed from: T-C4 flow-check planted rejects passing crashing or timing-out planted tests and writes no row
test('T-C4 flow-check planted rejects passing, crashing or never-reporting planted tests with the reason on stderr and writes no row', async () => {
	const crypto = await import('node:crypto');
	const { createRequire } = await import('node:module');
	const { recordName } = createRequire(import.meta.url)('../user/kit-tools/kit-launch.cjs');
	const git = (cwd, ...args) => {
		const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
		assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
		return r.stdout.trim();
	};
	const TAG = ['//', 'planted:'].join(' ');
	const SRC = 'export function add(a, b) {\n\treturn a + b;\n}\n';
	const head = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.mjs';\n";
	const plantedCase = (to) => `// why: catches add returning the wrong sum\n${TAG} ${JSON.stringify({ file: 'src/add.mjs', was: 'return a + b;', to })}\ntest('adds two numbers', () => { assert.equal(add(1, 2), 3); });\n`;
	const home = path.join(kitTemp.makeTemp('overwatch-planted-home-'), '.claude');
	const key = crypto.randomBytes(32);
	const build = (to) => {
		const dir = kitTemp.makeTemp('overwatch-planted-');
		git(dir, 'init', '-q', '-b', 'main');
		git(dir, 'config', 'core.autocrlf', 'false');
		const save = (msg, files) => {
			for (const [rel, body] of Object.entries(files)) {
				fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
				fs.writeFileSync(path.join(dir, rel), body);
			}
			git(dir, 'add', '-A');
			git(dir, 'commit', '-q', '-m', msg);
			return git(dir, 'rev-parse', 'HEAD');
		};
		save('chore: base', { 'src/add.mjs': SRC });
		save('test: add the sum case', { 'tests/add.test.mjs': head + plantedCase(to) });
		const feat = save('feat: note the sum', { 'src/add.mjs': `${SRC}// noop\n` });
		const keyDir = path.join(home, 'kit-guard', recordName(dir));
		fs.mkdirSync(keyDir, { recursive: true });
		fs.writeFileSync(path.join(keyDir, 'red-run.key'), key, { mode: 0o600 });
		return { dir, feat, common: path.join(dir, '.git') };
	};
	const planted = (fx) => spawnSync(process.execPath, [FLOW, 'planted', fx.feat], { cwd: fx.dir, encoding: 'utf8', env: { ...process.env, KIT_CLAUDE_HOME: home, CLAUDE_CONFIG_DIR: home } });
	const rowFile = (fx) => path.join(fx.common, 'kit-planted-runs.jsonl');
	// Control: a planted bug that turns the test red on an assertion is signed, so the refusals below are the subcommand's own.
	const good = build('return a - b;');
	const accepted = planted(good);
	assert.equal(accepted.status, 0, `control: a planted bug the test catches is accepted: ${accepted.stdout}${accepted.stderr}`);
	assert.equal(fs.readFileSync(rowFile(good), 'utf8').split('\n').filter(Boolean).length, 1, 'control: one signed row');
	// A planted bug the test survives (passes), one that crashes the test with a TypeError, and one that breaks the source file so the
	// test never reports (a syntax error: the run produces no result for it): each is refused with a non-zero exit, says its own reason
	// on stderr (and no other case's reason), signs nothing and writes no row.
	const reasons = {
		passes: /adds two numbers: passes with its planted bug in src\/add\.mjs/,
		crashes: /adds two numbers: fails with its planted bug in src\/add\.mjs only by a crash/,
		'never reports': /adds two numbers: it did not run with its planted bug in src\/add\.mjs/,
	};
	for (const [label, to] of [['passes', 'return b + a;'], ['crashes', 'return a.nope.x;'], ['never reports', 'return a +;']]) {
		const fx = build(to);
		const res = planted(fx);
		assert.notEqual(res.status, 0, `a planted test that ${label} was accepted: ${res.stdout}${res.stderr}`);
		assert.match(res.stderr, /has no proven planted tests/, `a planted test that ${label} was refused for another reason: ${res.stderr}`);
		assert.doesNotMatch(res.stdout, /signed/, `a planted test that ${label} was signed: ${res.stdout}`);
		for (const [name, pattern] of Object.entries(reasons)) {
			if (name === label) assert.match(res.stderr, pattern, `a planted test that ${label} did not name its reason: ${res.stderr}`);
			else assert.doesNotMatch(res.stderr, pattern, `a planted test that ${label} was refused as one that ${name}: ${res.stderr}`);
		}
		assert.equal(fs.existsSync(rowFile(fx)), false, `a planted test that ${label} wrote a row`);
	}
});

// why: catches T-C4 flow-check planted refuses when red-run.key is missing so no unsigned row is written (U5 U5-S1)
test('T-C4 flow-check planted refuses when red-run.key is missing so no unsigned row is written', async () => {
	const crypto = await import('node:crypto');
	const { createRequire } = await import('node:module');
	const { recordName } = createRequire(import.meta.url)('../user/kit-tools/kit-launch.cjs');
	const git = (cwd, ...args) => {
		const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
		assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
		return r.stdout.trim();
	};
	const TAG = ['//', 'planted:'].join(' ');
	const SRC = 'export function add(a, b) {\n\treturn a + b;\n}\n';
	const head = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.mjs';\n";
	const plantedCase = `// why: catches add returning the wrong sum\n${TAG} ${JSON.stringify({ file: 'src/add.mjs', was: 'return a + b;', to: 'return a - b;' })}\ntest('adds two numbers', () => { assert.equal(add(1, 2), 3); });\n`;
	const home = path.join(kitTemp.makeTemp('overwatch-planted-home-'), '.claude');
	const build = (withKey) => {
		const dir = kitTemp.makeTemp('overwatch-planted-');
		git(dir, 'init', '-q', '-b', 'main');
		git(dir, 'config', 'core.autocrlf', 'false');
		const save = (msg, files) => {
			for (const [rel, body] of Object.entries(files)) {
				fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
				fs.writeFileSync(path.join(dir, rel), body);
			}
			git(dir, 'add', '-A');
			git(dir, 'commit', '-q', '-m', msg);
			return git(dir, 'rev-parse', 'HEAD');
		};
		save('chore: base', { 'src/add.mjs': SRC });
		save('test: add the sum case', { 'tests/add.test.mjs': head + plantedCase });
		const feat = save('feat: note the sum', { 'src/add.mjs': `${SRC}// noop\n` });
		if (withKey) {
			const keyDir = path.join(home, 'kit-guard', recordName(dir));
			fs.mkdirSync(keyDir, { recursive: true });
			fs.writeFileSync(path.join(keyDir, 'red-run.key'), crypto.randomBytes(32), { mode: 0o600 });
		}
		return { dir, feat, common: path.join(dir, '.git') };
	};
	const planted = (fx) => spawnSync(process.execPath, [FLOW, 'planted', fx.feat], { cwd: fx.dir, encoding: 'utf8', env: { ...process.env, KIT_CLAUDE_HOME: home, CLAUDE_CONFIG_DIR: home } });
	// Control: with the key present the same repo is signed.
	const keyed = build(true);
	const signed = planted(keyed);
	assert.equal(signed.status, 0, `control: planted with a key: ${signed.stdout}${signed.stderr}`);
	assert.equal(fs.existsSync(path.join(keyed.common, 'kit-planted-runs.jsonl')), true, 'control: the keyed run wrote its row');
	// Without red-run.key the subcommand refuses, names the key, and writes no row, signed or not.
	const bare = build(false);
	const refused = planted(bare);
	assert.notEqual(refused.status, 0, `planted with no red-run.key was accepted: ${refused.stdout}${refused.stderr}`);
	assert.match(refused.stdout + refused.stderr, /red-run\.key/);
	assert.equal(fs.existsSync(path.join(bare.common, 'kit-planted-runs.jsonl')), false, 'an unsigned row was written with no key');
});

// why: catches H4 flow-check.mjs break runs clean baseline pre-flight exiting 2 on BASELINE_FAILED and strips NODE_TEST_CONTEXT from child TAP runs (U2 B4-5)
test('H4 flow-check.mjs break runs clean baseline pre-flight exiting 2 on BASELINE_FAILED and strips NODE_TEST_CONTEXT from child TAP runs', () => {
	const SUITE = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.mjs';\ntest('adds two numbers', () => { assert.equal(add(1, 2), 3); });\ntest('adds five and five', () => { assert.equal(add(5, 5), 10); });\n";
	const srcWith = (op) => `export function add(a, b) {\n\treturn a ${op} b;\n}\n`;
	const fixture = (op) => {
		const dir = kitTemp.makeTemp('overwatch-break-');
		fs.mkdirSync(path.join(dir, 'src'));
		fs.mkdirSync(path.join(dir, 'tests'));
		fs.writeFileSync(path.join(dir, 'src/add.mjs'), srcWith(op));
		fs.writeFileSync(path.join(dir, 'tests/add.test.mjs'), SUITE);
		return dir;
	};
	const parse = (s) => {
		try { return JSON.parse(s); } catch { return null; }
	};
	// The child runs inherit a leaked NODE_TEST_CONTEXT unless break strips it, so the run sets one on purpose.
	const run = (dir, faults) => {
		const file = path.join(kitTemp.makeTemp('overwatch-faults-'), 'faults.json');
		fs.writeFileSync(file, JSON.stringify(faults));
		return spawnSync(process.execPath, [FLOW, 'break', file, '--repo', dir, '--json'], { encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: 'child-v8' } });
	};
	const fault = { id: 'F1', file: 'src/add.mjs', was: 'return a + b;', to: 'return a - b;', testFile: 'tests/add.test.mjs' };
	const good = fixture('+');
	const caught = run(good, [fault]);
	assert.equal(caught.status, 0, `break on a clean baseline: ${caught.stdout}${caught.stderr}`);
	const json = parse(caught.stdout);
	assert.ok(json, `break --json prints JSON: ${caught.stdout}`);
	assert.equal(json.ok, true);
	assert.deepEqual(json.results.map((r) => [r.id, r.status]), [['F1', 'CAUGHT']], 'the planted fault fails an assertion even with NODE_TEST_CONTEXT leaked into the parent');
	assert.equal(fs.readFileSync(path.join(good, 'src/add.mjs'), 'utf8'), srcWith('+'), 'the live checkout is never edited');
	// A baseline that already fails stops before any mutation: exit 2, BASELINE_FAILED, nothing classified.
	const broken = fixture('-');
	const stopped = run(broken, [{ ...fault, was: 'return a - b;', to: 'return a * b;' }]);
	assert.equal(stopped.status, 2, `break on a failing baseline: ${stopped.stdout}${stopped.stderr}`);
	assert.match(stopped.stderr, /BASELINE_FAILED/);
	const stoppedJson = parse(stopped.stdout);
	assert.ok(stoppedJson, `the failing baseline prints JSON: ${stopped.stdout}`);
	assert.equal(stoppedJson.ok, false);
	assert.equal(stoppedJson.status, 'BASELINE_FAILED');
});

// why: catches flow-check.mjs break validates --concurrency, isolates TAP CRASHED from CAUGHT with exit 1, and reports rmSafe tempLeaks (U2 B4-5)
test('flow-check.mjs break validates --concurrency, isolates TAP CRASHED from CAUGHT with exit 1, and reports rmSafe tempLeaks', () => {
	const SUITE = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.mjs';\ntest('adds two numbers', () => { assert.equal(add(1, 2), 3); });\n";
	const dir = kitTemp.makeTemp('overwatch-break-');
	fs.mkdirSync(path.join(dir, 'src'));
	fs.mkdirSync(path.join(dir, 'tests'));
	fs.writeFileSync(path.join(dir, 'src/add.mjs'), 'export function add(a, b) {\n\treturn a + b;\n}\n');
	fs.writeFileSync(path.join(dir, 'tests/add.test.mjs'), SUITE);
	const parse = (s) => {
		try { return JSON.parse(s); } catch { return null; }
	};
	const run = (faults, ...extra) => {
		const file = path.join(kitTemp.makeTemp('overwatch-faults-'), 'faults.json');
		fs.writeFileSync(file, JSON.stringify(faults));
		return spawnSync(process.execPath, [FLOW, 'break', file, '--repo', dir, '--json', ...extra], { encoding: 'utf8' });
	};
	const CAUGHT = { id: 'F1', file: 'src/add.mjs', was: 'return a + b;', to: 'return a - b;', testFile: 'tests/add.test.mjs' };
	const CRASH = { id: 'F2', file: 'src/add.mjs', was: 'return a + b;', to: 'return a + ;', testFile: 'tests/add.test.mjs' };
	// A valid --concurrency is echoed back, and a clean run reports no temp leaks.
	const two = run([CAUGHT], '--concurrency', '2');
	assert.equal(two.status, 0, `--concurrency 2 on a caught fault: ${two.stdout}${two.stderr}`);
	const twoJson = parse(two.stdout);
	assert.ok(twoJson, `--json prints JSON: ${two.stdout}`);
	assert.equal(twoJson.concurrency, 2);
	assert.deepEqual(twoJson.tempLeaks, [], 'every temp copy was removed');
	// Only a whole number from 1 to min(cpus, 8) is taken; anything else is bad use before any run starts.
	for (const bad of ['0', 'abc', '1.5', '-1', '99']) {
		const r = run([CAUGHT], '--concurrency', bad);
		assert.equal(r.status, 2, `--concurrency ${bad} is bad use: ${r.stdout}${r.stderr}`);
		assert.match(r.stderr, /concurrency/i);
		assert.doesNotMatch(r.stdout, /CAUGHT/, `--concurrency ${bad} ran nothing`);
	}
	// A planted bug that breaks the file's syntax is a crash, never a catch: it is named CRASHED and exits 1.
	const mixed = run([CAUGHT, CRASH]);
	assert.equal(mixed.status, 1, `a CRASHED fault exits 1: ${mixed.stdout}${mixed.stderr}`);
	const mixedJson = parse(mixed.stdout);
	assert.ok(mixedJson, `--json prints JSON: ${mixed.stdout}`);
	assert.equal(mixedJson.ok, false);
	assert.deepEqual(Object.fromEntries(mixedJson.results.map((r) => [r.id, r.status])), { F1: 'CAUGHT', F2: 'CRASHED' });
	assert.ok(Array.isArray(mixedJson.tempLeaks), 'tempLeaks is always reported');
});

// why: catches flow-check planted proving a repo with core.autocrlf=true in a CRLF checkout whose carriage returns hide every planted tag, so no row is ever signed (R4-F2)
test('R4-F2 flow-check planted signs a row for a planted test in a repo with core.autocrlf=true, proved in an LF checkout', async () => {
	const crypto = await import('node:crypto');
	const { createRequire } = await import('node:module');
	const { recordName } = createRequire(import.meta.url)('../user/kit-tools/kit-launch.cjs');
	const git = (cwd, ...args) => {
		const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
		assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
		return r.stdout.trim();
	};
	const TAG = ['//', 'planted:'].join(' ');
	const SRC = 'export function add(a, b) {\n\treturn a + b;\n}\n';
	const head = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.mjs';\n";
	const plantedCase = `// why: catches add returning the wrong sum\n${TAG} ${JSON.stringify({ file: 'src/add.mjs', was: 'return a + b;', to: 'return a - b;' })}\ntest('adds two numbers', () => { assert.equal(add(1, 2), 3); });\n`;
	const home = path.join(kitTemp.makeTemp('overwatch-planted-home-'), '.claude');
	const dir = kitTemp.makeTemp('overwatch-planted-');
	git(dir, 'init', '-q', '-b', 'main');
	git(dir, 'config', 'core.autocrlf', 'true');
	const save = (msg, files) => {
		for (const [rel, body] of Object.entries(files)) {
			fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
			fs.writeFileSync(path.join(dir, rel), body);
		}
		git(dir, 'add', '-A');
		git(dir, 'commit', '-q', '-m', msg);
		return git(dir, 'rev-parse', 'HEAD');
	};
	save('chore: base', { 'src/add.mjs': SRC });
	save('test: add the sum case', { 'tests/add.test.mjs': head + plantedCase });
	const feat = save('feat: note the sum', { 'src/add.mjs': `${SRC}// noop\n` });
	const keyDir = path.join(home, 'kit-guard', recordName(dir));
	fs.mkdirSync(keyDir, { recursive: true });
	fs.writeFileSync(path.join(keyDir, 'red-run.key'), crypto.randomBytes(32), { mode: 0o600 });
	const res = spawnSync(process.execPath, [FLOW, 'planted', feat], { cwd: dir, encoding: 'utf8', env: { ...process.env, KIT_CLAUDE_HOME: home, CLAUDE_CONFIG_DIR: home } });
	assert.equal(res.status, 0, `flow-check planted in a core.autocrlf=true repo: ${res.stdout}${res.stderr}`);
	const rowFile = path.join(dir, '.git', 'kit-planted-runs.jsonl');
	assert.equal(fs.existsSync(rowFile), true, 'no planted-run row was written');
	const rows = fs.readFileSync(rowFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
	assert.equal(rows.length, 1, 'one planted-run row');
	assert.deepEqual(rows[0].tests.map((t) => [t.name, t.plantState]), [['adds two numbers', 'assertion-fail']]);
});

// why: catches flow-check planted missing a planted tag added as comment lines alone to an existing test, which touchedTests never counts as a changed test (R4-F3)
test('R4-F3 flow-check planted signs a row for an existing test a test: commit gave a planted tag by comment lines alone', async () => {
	const crypto = await import('node:crypto');
	const { createRequire } = await import('node:module');
	const { recordName } = createRequire(import.meta.url)('../user/kit-tools/kit-launch.cjs');
	const git = (cwd, ...args) => {
		const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
		assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
		return r.stdout.trim();
	};
	const TAG = ['//', 'planted:'].join(' ');
	const SRC = 'export function add(a, b) {\n\treturn a + b;\n}\n';
	const head = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.mjs';\n";
	const body = "test('adds two numbers', () => { assert.equal(add(1, 2), 3); });\n";
	const tags = `// why: catches add returning the wrong sum\n${TAG} ${JSON.stringify({ file: 'src/add.mjs', was: 'return a + b;', to: 'return a - b;' })}\n`;
	const home = path.join(kitTemp.makeTemp('overwatch-planted-home-'), '.claude');
	const dir = kitTemp.makeTemp('overwatch-planted-');
	git(dir, 'init', '-q', '-b', 'main');
	git(dir, 'config', 'core.autocrlf', 'false');
	const save = (msg, files) => {
		for (const [rel, text] of Object.entries(files)) {
			fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
			fs.writeFileSync(path.join(dir, rel), text);
		}
		git(dir, 'add', '-A');
		git(dir, 'commit', '-q', '-m', msg);
		return git(dir, 'rev-parse', 'HEAD');
	};
	// The test exists, untagged, in the base; the test: commit adds only comment lines above it.
	save('chore: base', { 'src/add.mjs': SRC, 'tests/add.test.mjs': head + body });
	save('test: tag the sum case with a planted bug', { 'tests/add.test.mjs': head + tags + body });
	const feat = save('feat: note the sum', { 'src/add.mjs': `${SRC}// noop\n` });
	const keyDir = path.join(home, 'kit-guard', recordName(dir));
	fs.mkdirSync(keyDir, { recursive: true });
	fs.writeFileSync(path.join(keyDir, 'red-run.key'), crypto.randomBytes(32), { mode: 0o600 });
	const res = spawnSync(process.execPath, [FLOW, 'planted', feat], { cwd: dir, encoding: 'utf8', env: { ...process.env, KIT_CLAUDE_HOME: home, CLAUDE_CONFIG_DIR: home } });
	assert.equal(res.status, 0, `flow-check planted for a comment-only planted tag: ${res.stdout}${res.stderr}`);
	const rowFile = path.join(dir, '.git', 'kit-planted-runs.jsonl');
	assert.equal(fs.existsSync(rowFile), true, 'no planted-run row was written');
	const rows = fs.readFileSync(rowFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
	assert.equal(rows.length, 1, 'one planted-run row');
	assert.deepEqual(rows[0].tests.map((t) => [t.name, t.plantState]), [['adds two numbers', 'assertion-fail']]);
});

// why: catches flow-check planted leaving CRLF in the temp checkout so frozen unit-check verifyPlantedForTest finds zero planted tags and falsely signs a weak test (R4-F2)
test('R4-F2 flow-check planted refuses a weak planted test in a CRLF-stored test file and signs a strong one', async () => {
	const crypto = await import('node:crypto');
	const { createRequire } = await import('node:module');
	const { recordName } = createRequire(import.meta.url)('../user/kit-tools/kit-launch.cjs');
	const git = (cwd, ...args) => {
		const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
		assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
		return r.stdout.trim();
	};
	const TAG = ['//', 'planted:'].join(' ');
	const SRC = 'export function add(a, b) {\r\n\treturn a + b;\r\n}\r\n';
	const runCase = (testName, testLine) => {
		const home = path.join(kitTemp.makeTemp('overwatch-crlf-home-'), '.claude');
		const dir = kitTemp.makeTemp('overwatch-crlf-');
		git(dir, 'init', '-q', '-b', 'main');
		git(dir, 'config', 'core.autocrlf', 'false');
		const save = (msg, files) => {
			for (const [rel, text] of Object.entries(files)) {
				fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
				fs.writeFileSync(path.join(dir, rel), text);
			}
			git(dir, 'add', '-A');
			git(dir, 'commit', '-q', '-m', msg);
			return git(dir, 'rev-parse', 'HEAD');
		};
		const testFile = [
			"import { test } from 'node:test';",
			"import assert from 'node:assert/strict';",
			"import { add } from '../src/add.mjs';",
			'// why: catches add returning the wrong sum',
			`${TAG} ${JSON.stringify({ file: 'src/add.mjs', was: 'return a + b;', to: 'return a - b;' })}`,
			testLine,
			''
		].join('\r\n');
		save('chore: base', { 'src/add.mjs': SRC });
		save(`test: add ${testName}`, { 'tests/add.test.mjs': testFile });
		const feat = save('feat: note sum', { 'src/add.mjs': `${SRC}// noop\r\n` });
		assert.ok(git(dir, 'show', `${feat}:tests/add.test.mjs`).includes('\r\n'), 'test file must stay stored as CRLF in git');
		const keyDir = path.join(home, 'kit-guard', recordName(dir));
		fs.mkdirSync(keyDir, { recursive: true });
		fs.writeFileSync(path.join(keyDir, 'red-run.key'), crypto.randomBytes(32), { mode: 0o600 });
		const res = spawnSync(process.execPath, [FLOW, 'planted', feat], { cwd: dir, encoding: 'utf8', env: { ...process.env, KIT_CLAUDE_HOME: home, CLAUDE_CONFIG_DIR: home } });
		const rowFile = path.join(dir, '.git', 'kit-planted-runs.jsonl');
		return { res, rowFile };
	};
	const weak = runCase('weak crlf sum', "test('weak crlf sum', () => { assert.equal(typeof add, 'function'); });");
	assert.notEqual(weak.res.status, 0, `weak CRLF test must be refused: ${weak.res.stdout}${weak.res.stderr}`);
	assert.match(`${weak.res.stdout}${weak.res.stderr}`, /passes with its planted bug/);
	assert.equal(fs.existsSync(weak.rowFile), false, 'weak CRLF test must not write a planted-run row');

	const strong = runCase('strong crlf sum', "test('strong crlf sum', () => { assert.equal(add(1, 2), 3); });");
	assert.equal(strong.res.status, 0, `strong CRLF test must sign cleanly: ${strong.res.stdout}${strong.res.stderr}`);
	assert.equal(fs.existsSync(strong.rowFile), true, 'strong CRLF test must write a planted-run row');
	const rows = fs.readFileSync(strong.rowFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
	assert.equal(rows.length, 1, 'one planted-run row');
	assert.deepEqual(rows[0].tests.map((t) => [t.name, t.plantState]), [['strong crlf sum', 'assertion-fail']]);
});
