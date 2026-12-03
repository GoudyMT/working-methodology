// U5 (build 4, 1.55.0): the parking lot as data. Ideas parked mid-build were lines in a plan file that a sweep had to
// read by eye; now state.mjs writes them to .kit/parking-lot.jsonl and tracking-check.mjs reads that file, and both stop
// on a line they cannot read instead of passing over it. Each case builds a project from the kit's own templates, the
// way install leaves one.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const KIT = path.resolve('.');
const STATE = path.join(KIT, 'project', '.claude', 'state.mjs');
const TRACKING = path.join(KIT, 'project', '.claude', 'tracking-check.mjs');
const PLAN_CHECK = path.join(KIT, 'user', 'kit-tools', 'plan-check.mjs');
const CI_FIX = path.join(KIT, 'user', 'kit-tools', 'ci-fix.mjs');
const FILES = ['_Start Here.md', '_Active Plan.md', '_Working Memory.md', '_Loop Learnings.md', '_Session Log.md', '_Master Roadmap.md', '_State.json', '_Decisions.jsonl'];
const LOT = path.join('.kit', 'parking-lot.jsonl');

function project() {
	const dir = kitTemp.makeTemp('parking-');
	for (const f of FILES) fs.copyFileSync(path.join(KIT, 'project', f), path.join(dir, f));
	fs.mkdirSync(path.join(dir, '.kit'));
	fs.writeFileSync(path.join(dir, 'plan.md'), '# Plan\n\n## Parking Lot\n\n## Progress\n');
	return dir;
}
const env = { ...process.env, CLAUDE_CODE_SESSION_ID: '' };
const state = (dir, ...a) => spawnSync(process.execPath, [STATE, ...a], { cwd: dir, encoding: 'utf8', env });
const tracking = (dir, ...a) => spawnSync(process.execPath, [TRACKING, ...a], { cwd: dir, encoding: 'utf8', env });
const rowsOf = (dir) => fs.readFileSync(path.join(dir, LOT), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const out = (r) => r.stdout + r.stderr;

// why: catches a parked idea that is lost, double-numbered or half-written, or a triage that takes no reason, so the sweep trusts a wrong list.
test('state.mjs park add, triage, list, and check write atomic .kit/parking-lot.jsonl and tracking-check.mjs fails closed on corrupt lines', () => {
	const dir = project();
	let r = state(dir, 'park', 'add', 'try the nightly sweep');
	assert.equal(r.status, 0, out(r));
	assert.ok(fs.existsSync(path.join(dir, LOT)), `park add wrote ${LOT}: ${out(r)}`);
	assert.match(r.stdout, /P-1/);
	assert.equal(state(dir, 'park', 'add', 'cache the plan graph').status, 0);
	let rows = rowsOf(dir);
	assert.deepEqual(rows.map((x) => x.id), ['P-1', 'P-2']);
	assert.equal(rows[0].text, 'try the nightly sweep');
	assert.equal(rows[0].status, 'open');
	assert.equal(typeof rows[0].at, 'string');
	r = state(dir, 'park', 'list');
	assert.equal(r.status, 0, out(r));
	assert.match(r.stdout, /P-1/);
	assert.match(r.stdout, /cache the plan graph/);
	// Empty text, a triage with no --why and an unknown disposition are all refused and leave the rows as they were.
	const before = fs.readFileSync(path.join(dir, LOT), 'utf8');
	assert.equal(state(dir, 'park', 'add', '').status, 1, 'empty text is refused');
	assert.equal(state(dir, 'park', 'triage', 'P-2', 'next').status, 1, 'a triage with no --why is refused');
	assert.equal(state(dir, 'park', 'triage', 'P-2', 'later', '--why', 'not a disposition').status, 1, 'an unknown disposition is refused');
	assert.equal(fs.readFileSync(path.join(dir, LOT), 'utf8'), before, 'a refused change wrote nothing');
	// A triage records the disposition, the reason and the time on the one row.
	assert.equal(state(dir, 'park', 'triage', 'P-1', 'now', '--why', 'the sweep needs it').status, 0);
	assert.equal(state(dir, 'park', 'triage', 'P-2', 'drop', '--why', 'out of scope').status, 0);
	rows = rowsOf(dir);
	assert.equal(rows[0].status, 'triaged');
	assert.equal(rows[0].disp, 'now');
	assert.equal(rows[0].why, 'the sweep needs it');
	assert.equal(typeof rows[0].triagedAt, 'string');
	assert.equal(rows[1].disp, 'drop');
	// tmp+rename: no half-written file is left beside the log.
	assert.deepEqual(fs.readdirSync(path.join(dir, '.kit')).filter((n) => /tmp/i.test(n)), []);
	assert.deepEqual(fs.readdirSync(path.join(dir, '.kit')), ['parking-lot.jsonl'], 'the lot is the only file in .kit after four writes');
	const whole = fs.readFileSync(path.join(dir, LOT), 'utf8');
	assert.ok(whole.endsWith('\n'), 'the lot ends on a whole line');
	assert.deepEqual(whole.split('\n').filter(Boolean).map((l) => JSON.parse(l).id), ['P-1', 'P-2'], 'every line of the lot parses, one row per idea');
	assert.equal(state(dir, 'park', 'check').status, 0, 'every idea is triaged');
	assert.equal(tracking(dir, 'parking', 'plan.md').status, 0, 'a lot of triaged rows passes the plan check');
	// A line the check cannot read stops it, where before it was passed over.
	fs.appendFileSync(path.join(dir, LOT), '{not json\n');
	r = tracking(dir, 'parking', 'plan.md');
	assert.equal(r.status, 1, `a corrupt line fails closed: ${out(r)}`);
	assert.match(out(r), /parking-lot\.jsonl/);
});

// why: catches a corrupt parking lot, a batch plan with no plan lock, or a bad retry row passing, so a broken record reads as a clean one.
test('fail-closed: corrupt parking-lot.jsonl, missing kit-plan-lock.json on Project --lock-rows, or invalid kit-fix-rounds row fails and is logged', () => {
	// 1. Each unreadable lot stops both readers, and the writer leaves the file alone.
	const BAD = [
		'{not json\n',
		'{"id":"P-1","text":"","status":"open","at":"2026-12-03T00:00:00Z"}\n',
		'{"id":"X1","text":"a","status":"open","at":"2026-12-03T00:00:00Z"}\n',
	];
	for (const bad of BAD) {
		const dir = project();
		fs.writeFileSync(path.join(dir, LOT), bad);
		const read = tracking(dir, 'parking', 'plan.md');
		assert.equal(read.status, 1, `tracking-check passed ${JSON.stringify(bad)}: ${out(read)}`);
		assert.match(out(read), /parking-lot\.jsonl/);
		assert.equal(state(dir, 'park', 'list').status, 1, `park list passed ${JSON.stringify(bad)}`);
		assert.equal(state(dir, 'park', 'add', 'one more idea').status, 1, `park add wrote past ${JSON.stringify(bad)}`);
		assert.equal(fs.readFileSync(path.join(dir, LOT), 'utf8'), bad, 'the unreadable lot was left as it was');
	}
	// 2. A batch plan (two units) cannot lock its rows with no plan lock beside it.
	const heads = ['Id', 'Title', 'Files (exact; mark new files)', 'Tests to write first, and the failure each must show', 'Done when', 'Risk', 'Category', 'Tester', 'Runs', 'Built by'];
	const row = (id, file) => `| ${id} | t | \`${file}\` | x -> spec-1 | x | low | logic | | parallel | builder |`;
	const plan = ['# Batch plan - x', '', '## Units', '', `| ${heads.join(' | ')} |`, `|${heads.map(() => '---').join('|')}|`, row('U1', 'src/a.mjs'), row('U2', 'src/b.mjs'), '', '## Collision list', '', '- **Rows: R1**', ''].join('\n');
	const repo = kitTemp.makeTemp('parking-lock-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
	spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'x'], { cwd: repo });
	fs.writeFileSync(path.join(repo, 'plan.md'), plan);
	const locked = spawnSync(process.execPath, [PLAN_CHECK, 'plan.md', '--lock-rows'], { cwd: repo, encoding: 'utf8' });
	assert.equal(locked.status, 1, `--lock-rows with no plan lock: ${out(locked)}`);
	assert.match(out(locked), /kit-plan-lock\.json/);
	assert.equal(fs.existsSync(path.join(repo, 'plan.md.locks.json')), false, 'a refused run wrote the rows lock');
	// 3. ci-fix.mjs reads the retry ledger: one bad row stops a diagnosis, writes nothing and is logged by name.
	const AT = '2026-12-03T00:00:00.000Z';
	const ITEM = { n: 1, key: 'unit-tests (0)::fails thing', shape: 'test', job: 'unit-tests (0)', step: 'Run tests', file: 'tests/foo.test.mjs', line: 12, name: 'fails thing', message: 'expected 2 got 3', kind: 'diagnose' };
	const ROW = { at: AT, runId: '199', logicalId: 'other::item', kind: 'ciFix', attempt: 1, limit: 2, source: 'ci-fix' };
	const diagnose = (rows, { folder = false } = {}) => {
		const root = kitTemp.makeTemp('fix-rounds-');
		const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: root, encoding: 'utf8' });
		git('init', '-q', '-b', 'main');
		fs.mkdirSync(path.join(root, 'src'));
		fs.mkdirSync(path.join(root, 'docs', 'builds'), { recursive: true });
		fs.writeFileSync(path.join(root, 'VERSION'), '1.51.4\n');
		fs.writeFileSync(path.join(root, 'src', 'a.mjs'), '// a\n');
		fs.writeFileSync(path.join(root, 'docs', 'builds', '1.51.4.json'), '{}\n');
		git('add', '-A');
		assert.equal(git('commit', '-q', '-m', 'base').status, 0);
		const head = git('rev-parse', 'HEAD').stdout.trim();
		fs.writeFileSync(path.join(root, '.git', 'kit-ci-state.json'), JSON.stringify({ sha: head, run: 200, verdict: 'red', settled: true, failed: [ITEM], at: AT }));
		if (folder) fs.mkdirSync(path.join(root, '.git', 'kit-fix-rounds.jsonl'));
		else fs.writeFileSync(path.join(root, '.git', 'kit-fix-rounds.jsonl'), rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
		// watch-off in a Claude folder of its own keeps any alert off the machine that runs the tests.
		const home = kitTemp.makeTemp('fix-rounds-home-');
		fs.mkdirSync(path.join(home, 'kit-watch'));
		fs.writeFileSync(path.join(home, 'kit-watch', 'watch-off'), '');
		const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_SESSION_ID: '' };
		delete env.KIT_RECORD_ROOT;
		const r = spawnSync(process.execPath, [CI_FIX, 'diagnose', '1', '--cause', 'code', '--fix', 'repair the parser so the edge passes', '--files', 'src/a.mjs'], { cwd: root, encoding: 'utf8', env });
		const logFile = path.join(root, '.git', 'kit-guard-open.log');
		const logged = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
		return { r, logged, wrote: fs.existsSync(path.join(root, 'docs', 'builds', '1.51.4.cifix.jsonl')), root, env };
	};
	const control = diagnose([ROW]);
	assert.equal(control.r.status, 0, `a diagnosis beside a valid ledger row is taken: ${out(control.r)}`);
	assert.equal(control.wrote, true, 'the control diagnosis is written');
	const INVALID = {
		'a line that is not JSON': '{not json',
		'a limit of 3': { ...ROW, limit: 3 },
		'a bakeoff with limit 2': { ...ROW, kind: 'bakeoff', limit: 2 },
		'an empty logicalId': { ...ROW, logicalId: '' },
		'an unknown kind': { ...ROW, kind: 'bogus' },
		'a row over 512 B': { ...ROW, logicalId: 'x'.repeat(600) },
		'an attempt of 0': { ...ROW, attempt: 0 },
		'an attempt of 1.5': { ...ROW, attempt: 1.5 },
		'a missing key': (({ source: _s, ...rest }) => rest)(ROW),
		'an extra key': { ...ROW, note: 'x' },
		'an empty at': { ...ROW, at: '' },
		'an empty runId': { ...ROW, runId: ' ' },
		'an empty source': { ...ROW, source: '' },
		'a line that is a list': '[]',
		'a line that is a string': '"x"',
	};
	for (const [what, bad] of Object.entries(INVALID)) {
		const got = diagnose([ROW, bad]);
		assert.equal(got.r.status, 1, `${what} passed: ${out(got.r)}`);
		assert.match(got.r.stderr, /kit-fix-rounds/, what);
		assert.equal(got.wrote, false, `${what}: a refused diagnosis wrote the build record`);
		const row = got.logged.find((l) => l.hook === 'ci-fix' && /kit-fix-rounds/.test(JSON.stringify(l)));
		assert.ok(row, `${what}: the refusal is logged with the ledger named: ${JSON.stringify(got.logged)}`);
		assert.equal(typeof row.cause, 'string', what);
	}
	// A folder at the ledger is no empty ledger: the diagnosis is refused and writes nothing.
	const folderLedger = diagnose([], { folder: true });
	assert.equal(folderLedger.r.status, 1, `a folder at kit-fix-rounds.jsonl passed: ${out(folderLedger.r)}`);
	assert.match(folderLedger.r.stderr, /kit-fix-rounds/);
	assert.equal(folderLedger.wrote, false, 'a folder at the ledger still wrote the build record');
	// The edit hook reads the same ledger: in the diagnosed red repo an edit is allowed beside the good ledger and held beside a bad one.
	const HOOK = path.join(KIT, 'user', 'kit-hooks', 'ci-fix.cjs');
	const hookEdit = () => {
		const script = "const m = require(process.env.KIT_TEST_HOOK); const i = JSON.parse(require('fs').readFileSync(0, 'utf8')); const o = m.check(i); process.stdout.write(JSON.stringify(o === undefined ? null : o));";
		const input = { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: `${control.root}/src/a.mjs`, old_string: 'x', new_string: 'y' }, cwd: control.root };
		const h = spawnSync(process.execPath, ['-e', script], { input: JSON.stringify(input), cwd: control.root, encoding: 'utf8', env: { ...control.env, KIT_TEST_HOOK: HOOK } });
		assert.equal(h.status, 0, `ci-fix.cjs check ran: ${h.stderr}`);
		const d = JSON.parse(h.stdout);
		return { deny: !!d && !!d.hookSpecificOutput && d.hookSpecificOutput.permissionDecision === 'deny', why: (d && d.hookSpecificOutput && d.hookSpecificOutput.permissionDecisionReason) || '' };
	};
	assert.equal(hookEdit().deny, false, 'an edit of the diagnosed file beside a good ledger is allowed');
	fs.writeFileSync(path.join(control.root, '.git', 'kit-fix-rounds.jsonl'), `${JSON.stringify({ ...ROW, attempt: 0 })}\n`);
	const held = hookEdit();
	assert.equal(held.deny, true, 'an edit beside a bad ledger is held');
	assert.match(held.why, /kit-fix-rounds|retry count cannot be trusted/, `the hold names the ledger: ${held.why}`);
});

// why: catches a triaged idea with no disposition or reason, or a lot that is a folder or sits behind a linked .kit, read as an empty lot.
test('parking lot triaged rows need disp and why in both gates, and a folder at the lot or a junction for .kit fails every reader closed', async () => {
	const { pathToFileURL } = await import('node:url');
	const { preSweepGateFaults } = await import(pathToFileURL(path.join(KIT, 'user', 'skills', 'pre-pr-sweep', 'approve.mjs')).href);
	assert.equal(typeof preSweepGateFaults, 'function', 'approve.mjs exports preSweepGateFaults');
	const AT = '2026-12-03T00:00:00.000Z';
	const GOOD = { id: 'P-1', text: 'cache the plan graph', status: 'triaged', at: AT, disp: 'next', why: 'after the sweep', triagedAt: AT };
	const lines = (rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;
	// 1. A well-formed triaged row is the control: both gates take it.
	const control = project();
	fs.writeFileSync(path.join(control, LOT), lines([GOOD]));
	assert.equal(tracking(control, 'parking', 'plan.md').status, 0, `a whole triaged row passes the plan check: ${out(tracking(control, 'parking', 'plan.md'))}`);
	assert.deepEqual(preSweepGateFaults(control), [], 'a whole triaged row passes the sweep gate');
	assert.equal(state(control, 'park', 'check').status, 0, 'park check passes a lot of triaged rows');
	// An idea still open beside the triaged one stops every gate, each naming it.
	const opened = project();
	fs.writeFileSync(path.join(opened, LOT), lines([GOOD, { id: 'P-2', text: 'shard the sweep', status: 'open', at: AT }]));
	const parkCheck = state(opened, 'park', 'check');
	assert.equal(parkCheck.status, 1, `park check passed an open idea: ${out(parkCheck)}`);
	assert.match(out(parkCheck), /P-2 is still open/);
	const trackOpen = tracking(opened, 'parking', 'plan.md');
	assert.equal(trackOpen.status, 1, `tracking-check passed an open idea: ${out(trackOpen)}`);
	assert.match(out(trackOpen), /P-2 is still open/);
	const openFaults = preSweepGateFaults(opened);
	assert.equal(openFaults.length, 1, `the sweep gate gives one fault for one open idea: ${openFaults.join(' | ')}`);
	assert.match(openFaults[0], /parking lot still holds P-2 open/);
	// 2. A triaged row missing its disposition, its reason, its time or holding an unknown disposition stops both gates.
	const { disp: _d, ...noDisp } = GOOD;
	const { why: _w, ...noWhy } = GOOD;
	const { triagedAt: _t, ...noTime } = GOOD;
	const BAD = { 'no disp': noDisp, 'no why': noWhy, 'no triagedAt': noTime, 'a disp of later': { ...GOOD, disp: 'later' }, 'a blank why': { ...GOOD, why: '  ' } };
	for (const [what, row] of Object.entries(BAD)) {
		const dir = project();
		fs.writeFileSync(path.join(dir, LOT), lines([row]));
		const read = tracking(dir, 'parking', 'plan.md');
		assert.equal(read.status, 1, `tracking-check passed a triaged row with ${what}: ${out(read)}`);
		assert.match(out(read), /parking-lot\.jsonl/, what);
		const faults = preSweepGateFaults(dir);
		assert.ok(faults.length > 0, `the sweep gate passed a triaged row with ${what}`);
		assert.match(faults.join(' | '), /parking lot/, what);
	}
	// 3. A folder where the lot file sits is not "no lot": every reader refuses.
	const folder = project();
	fs.mkdirSync(path.join(folder, LOT));
	const listed = state(folder, 'park', 'list');
	assert.equal(listed.status, 1, `park list read a folder as an empty lot: ${out(listed)}`);
	assert.match(out(listed), /parking-lot\.jsonl/);
	const checkedFolder = tracking(folder, 'parking', 'plan.md');
	assert.equal(checkedFolder.status, 1, `tracking-check read a folder as an empty lot: ${out(checkedFolder)}`);
	assert.ok(preSweepGateFaults(folder).length > 0, 'the sweep gate read a folder as an empty lot');
	assert.equal(state(folder, 'park', 'add', 'one more idea').status, 1, 'park add wrote past a folder at the lot');
	// 4. A .kit that is a directory junction to a folder holding a good lot is refused, as the moves log refuses it.
	const linked = project();
	const elsewhere = kitTemp.makeTemp('parking-elsewhere-');
	fs.writeFileSync(path.join(elsewhere, 'parking-lot.jsonl'), lines([GOOD]));
	fs.rmSync(path.join(linked, '.kit'), { recursive: true, force: true });
	fs.symlinkSync(elsewhere, path.join(linked, '.kit'), 'junction');
	try {
		const listedLink = state(linked, 'park', 'list');
		assert.equal(listedLink.status, 1, `park list read the lot through a linked .kit: ${out(listedLink)}`);
		assert.match(out(listedLink), /\.kit/);
		const checkedLink = tracking(linked, 'parking', 'plan.md');
		assert.equal(checkedLink.status, 1, `tracking-check read the lot through a linked .kit: ${out(checkedLink)}`);
		assert.ok(preSweepGateFaults(linked).length > 0, 'the sweep gate read the lot through a linked .kit');
		assert.equal(state(linked, 'park', 'add', 'one more idea').status, 1, 'park add wrote through a linked .kit');
		assert.equal(fs.readFileSync(path.join(elsewhere, 'parking-lot.jsonl'), 'utf8'), lines([GOOD]), 'the linked lot was left as it was');
	} finally {
		fs.rmSync(path.join(linked, '.kit'), { recursive: true, force: true });
	}
});

// why: catches F3.7 a parking check run from a subfolder reading no lot, prose between two HTML comments passing as no idea, or an unreadable project adapter read as none
test('F3.7 tracking-check parking reads the plan repo lot from any folder and prose between HTML comments, and preSweepGateFaults fails closed on an unreadable project adapter', async () => {
	const { pathToFileURL } = await import('node:url');
	const { preSweepGateFaults } = await import(pathToFileURL(path.join(KIT, 'user', 'skills', 'pre-pr-sweep', 'approve.mjs')).href);
	const AT = '2026-12-03T00:00:00.000Z';
	const OPEN = { id: 'P-1', text: 'cache the plan graph', status: 'open', at: AT };
	const TRIAGED = { ...OPEN, status: 'triaged', disp: 'next', why: 'after the sweep', triagedAt: AT };
	// 1. A git repo whose lot sits at its top, with the plan in docs/: the check run from docs/ reads the top's lot.
	const repo = kitTemp.makeTemp('parking-root-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
	fs.mkdirSync(path.join(repo, '.kit'));
	fs.mkdirSync(path.join(repo, 'docs'));
	fs.writeFileSync(path.join(repo, 'docs', 'plan.md'), '# Plan\n\n## Parking Lot\n\n## Progress\n');
	fs.writeFileSync(path.join(repo, LOT), `${JSON.stringify(OPEN)}\n`);
	const fromDocs = tracking(path.join(repo, 'docs'), 'parking', 'plan.md');
	assert.equal(fromDocs.status, 1, `an open idea in the repo's lot passed from docs/: ${out(fromDocs)}`);
	assert.match(out(fromDocs), /P-1 is still open/);
	fs.writeFileSync(path.join(repo, LOT), `${JSON.stringify(TRIAGED)}\n`);
	assert.equal(tracking(path.join(repo, 'docs'), 'parking', 'plan.md').status, 0, 'control: a triaged lot passes from docs/');
	// 2. Outside git, the nearest folder above the plan that holds .kit is the root.
	const loose = project();
	fs.mkdirSync(path.join(loose, 'docs'));
	fs.writeFileSync(path.join(loose, 'docs', 'plan.md'), '# Plan\n\n## Parking Lot\n\n## Progress\n');
	fs.writeFileSync(path.join(loose, LOT), `${JSON.stringify(OPEN)}\n`);
	const looseRun = tracking(path.join(loose, 'docs'), 'parking', 'plan.md');
	assert.equal(looseRun.status, 1, `an open idea above a plan outside git passed: ${out(looseRun)}`);
	assert.match(out(looseRun), /still open/);
	// 3. Prose between two comments on one line is a parked idea; comments alone, one line or many, are not.
	const between = project();
	fs.writeFileSync(path.join(between, 'plan.md'), '# Plan\n\n## Parking Lot\n\n<!-- a --> real parked idea <!-- b -->\n\n## Progress\n');
	const hidden = tracking(between, 'parking', 'plan.md');
	assert.equal(hidden.status, 1, `prose between two comments passed as no idea: ${out(hidden)}`);
	assert.match(out(hidden), /1 idea\(s\) in the Parking Lot/);
	fs.writeFileSync(path.join(between, 'plan.md'), '# Plan\n\n## Parking Lot\n\n<!-- a --><!-- b -->\n<!-- one\ncomment over lines -->\n<placeholder>\n\n## Progress\n');
	assert.equal(tracking(between, 'parking', 'plan.md').status, 0, 'control: comments and the template placeholder hold no idea');
	// 4. The project adapter: a standards file, an adapter folder or a linked standards folder is a fault; none is no adapter.
	const gate = (setup) => {
		const dir = project();
		setup(dir);
		return preSweepGateFaults(dir);
	};
	assert.deepEqual(gate(() => {}), [], 'control: no standards folder is no adapter');
	assert.deepEqual(gate((dir) => { fs.mkdirSync(path.join(dir, 'standards')); fs.writeFileSync(path.join(dir, 'standards', 'project-adapter.md'), '| Field | Value |\n| --- | --- |\n| Scanner | gitleaks |\n'); }), [], 'control: a filled adapter passes');
	assert.match(gate((dir) => fs.writeFileSync(path.join(dir, 'standards'), 'a file')).join(' | '), /project adapter cannot be read: standards/);
	assert.match(gate((dir) => fs.mkdirSync(path.join(dir, 'standards', 'project-adapter.md'), { recursive: true })).join(' | '), /project adapter cannot be read: standards\/project-adapter\.md/);
	const elsewhere = kitTemp.makeTemp('parking-standards-');
	fs.writeFileSync(path.join(elsewhere, 'project-adapter.md'), '| Field | Value |\n| --- | --- |\n| Scanner | gitleaks |\n');
	const linked = project();
	fs.symlinkSync(elsewhere, path.join(linked, 'standards'), 'junction');
	try {
		assert.match(preSweepGateFaults(linked).join(' | '), /project adapter cannot be read: standards is a link/);
	} finally {
		fs.rmSync(path.join(linked, 'standards'), { recursive: true, force: true });
	}
});
