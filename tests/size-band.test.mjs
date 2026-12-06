// Kit 2.0 size band red tests: the size band gets path and number checks and a raise flag, the agent
// access lists deny Workflow (and Agent off the orchestrator), and six role files carry the weekly and intake prose.
// project/.claude/size-band.mjs sets process.exitCode at import, so this file never imports it: exports are probed
// in a child node process, and the command line is run as a child. Each test then fails on an assertion, not a crash.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO = path.resolve('.');
const SIZE_BAND = path.join(REPO, 'project', '.claude', 'size-band.mjs');
const AGENTS_DIR = path.join(REPO, 'user', 'agents');
const CONFIG = JSON.parse(fs.readFileSync(path.join(REPO, 'kit.config.json'), 'utf8'));
const ROLE_NAMES = ['builder', 'checker', 'drafter', 'orchestrator', 'researcher', 'reviewer', 'scanner', 'test-reviewer', 'tester', 'writer'];
const SOFT_CAP = 22528; // 22 KB
const HARD_CAP = 24576; // 24 KB

// A scratch repo root: a real folder with a git repo in it, so "the repo root" is the same folder whether a script
// reads it from the working folder or from git. Removed by the caller.
function makeRoot() {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'size-band-u1-')));
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
	return root;
}
const rm = (...dirs) => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); };
const put = (root, name, value) => { fs.writeFileSync(path.join(root, name), typeof value === 'string' ? value : JSON.stringify(value)); return name; };

// One band whose page line may be raised, plus a count line. The limits in force are the limits at approval.
const BAND = { base: { page: 19000, lazy: 16000, files: 80 }, limit: { page: 20000, lazy: 16000, files: 80 }, raise: {}, counts: ['files'] };
const fixture = (root, measured, opts = {}) => {
	put(root, 'band.json', opts.band ?? BAND);
	put(root, 'measured.json', opts.measured ?? measured);
	put(root, 'limits.json', opts.limits ?? BAND.limit);
};

// The command line as the project runs it, from the scratch root.
function cli(root, mode, extra = [], over = {}) {
	const files = { band: 'band.json', measured: 'measured.json', limits: 'limits.json', ...over };
	const args = [SIZE_BAND, mode, '--band', files.band, '--measured', files.measured, '--limits', files.limits, ...extra];
	const r = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
	const lastJson = (r.stdout || '').trim().split('\n').pop();
	let limits = null;
	try { limits = JSON.parse(lastJson).limits; } catch { /* a refusal prints no JSON line */ }
	return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', all: `${r.stdout || ''}${r.stderr || ''}`, limits };
}

// Export probe: runs the size band's exports inside a child node process, so the import-time exit code lands on the
// child. calls = [[exportName, ...args]]; each answer is { ok, value } | { ok: false, error } | { missing: true }.
function probe(calls, cwd) {
	const code = `
import { pathToFileURL } from 'node:url';
const mod = await import(pathToFileURL(${JSON.stringify(SIZE_BAND)}).href);
process.exitCode = 0;
const names = ['isBandContained', 'parseRaiseFlags'];
const types = Object.fromEntries(names.map((n) => [n, typeof mod[n]]));
const run = ([fn, ...a]) => {
	if (typeof mod[fn] !== 'function') return { missing: true };
	try { const v = mod[fn](...a); return { ok: true, value: v === undefined ? null : v }; } catch (e) { return { ok: false, error: String(e && e.message) }; }
};
const results = ${JSON.stringify(calls)}.map(run);
console.log('@@PROBE@@' + JSON.stringify({ types, results }));
`;
	const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd, encoding: 'utf8' });
	const line = (r.stdout || '').split('\n').find((l) => l.startsWith('@@PROBE@@'));
	assert.ok(line, `the export probe printed no result; child status ${r.status}: ${(r.stderr || '').slice(0, 300)}`);
	return JSON.parse(line.slice('@@PROBE@@'.length));
}

// ---- role files ----------------------------------------------------------------------------------------------------
const agentText = (name) => fs.readFileSync(path.join(AGENTS_DIR, `${name}.md`), 'utf8').replace(/\r\n/g, '\n');
const bodyOf = (name) => agentText(name).replace(/^---\n[\s\S]*?\n---\n/, '');
const frontOf = (name) => (agentText(name).match(/^---\n([\s\S]*?)\n---\n/) || [, ''])[1];
const disallowedOf = (name) => {
	const m = frontOf(name).match(/^disallowedTools:[ \t]*(.*)$/m);
	return new Set(m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : []);
};
const sorted = (set) => [...set].sort();

// why: guards rule:size-budgets (a band path outside the repo, and a baseline that is not a whole number, are refused)
test('NEW-7 size-band isBandContained rejects bad band string and non-integer baseline', () => {
	const root = makeRoot();
	const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'size-band-out-')));
	try {
		fixture(root, { page: 19900, lazy: 16000, files: 80 });
		put(outside, 'outside.json', BAND);
		const outAbs = path.join(outside, 'outside.json');
		const calls = [
			['isBandContained', path.join(root, 'band.json'), root],
			['isBandContained', 'band.json', root],
			['isBandContained', '../outside.json', root],
			['isBandContained', outAbs, root],
			['isBandContained', '', root],
			['isBandContained', null, root],
			['isBandContained', 42, root],
			['isBandContained', {}, root],
		];
		const { types, results } = probe(calls, root);
		assert.equal(types.isBandContained, 'function', 'size-band.mjs exports isBandContained');
		const verdicts = results.map((x) => (x.ok ? x.value : `threw: ${x.error}`));
		assert.deepEqual(verdicts, [true, true, false, false, false, false, false, false],
			'inside the root is true; traversal, an outside absolute path, empty and non-string input are false (not a throw)');

		// The command line refuses the same band strings before it reads them, with its usage exit code.
		fs.copyFileSync(outAbs, path.join(path.dirname(root), 'size-band-escape.json'));
		const traversal = cli(root, 'apply', [], { band: '../size-band-escape.json' });
		assert.equal(traversal.status, 2, `a band named by a traversal path: ${traversal.all}`);
		assert.equal(cli(root, 'apply', [], { band: outAbs }).status, 2, 'a band named by an outside absolute path');
		assert.equal(cli(root, 'apply', [], { band: '' }).status, 2, 'an empty band string');

		// A whole-number baseline is read and changes the margin; anything else is refused with nothing written.
		fixture(root, { page: 20500, lazy: 16000, files: 80 });
		const baseDefault = cli(root, 'apply', ['--raise', 'page=1500']);
		const baseLowered = cli(root, 'apply', ['--baseline', 'page=15000', '--raise', 'page=1500']);
		assert.equal(baseDefault.status, 0, baseDefault.all);
		assert.equal(baseLowered.status, 0, baseLowered.all);
		assert.equal(baseDefault.limits.page, 20650, 'default base 19000 gives 150 B margin on 20500');
		assert.equal(baseLowered.limits.page, 21050, '--baseline page=15000 raises margin to 550 B on 20500');
		fixture(root, { page: 19900, lazy: 16000, files: 80 });
		assert.equal(cli(root, 'apply', ['--baseline', 'page=19000']).status, 0, 'a whole baseline override is accepted');
		for (const bad of ['12.5', '-3', 'abc', 'NaN', '', '19000.0']) {
			const r = cli(root, 'apply', ['--baseline', `page=${bad}`]);
			assert.equal(r.status, 2, `--baseline page=${bad}: ${r.all}`);
			assert.equal(r.limits, null, 'nothing is written on a refused baseline');
		}
		// The band file itself must hold whole-number bases (this part is the old behaviour and stays).
		fixture(root, { page: 19900, lazy: 16000, files: 80 }, { band: { ...BAND, base: { ...BAND.base, page: 12.5 } } });
		const frac = cli(root, 'apply');
		assert.equal(frac.status, 2, frac.all);
		assert.match(frac.all, /whole numbers/);
	} finally {
		rm(root, outside, path.join(path.dirname(root), 'size-band-escape.json'));
	}
});

// why: guards rule:size-budgets (repeated --raise flags add up, and no total passes the 24 KB hard cap)
test('NEW-7 size-band parseRaiseFlags applies sequential raises within 22KB and 24KB caps', () => {
	const root = makeRoot();
	try {
		const { types, results } = probe([
			['parseRaiseFlags', ['--raise', 'page=1500', '--raise', 'page=1000']],
		], root);
		assert.equal(types.parseRaiseFlags, 'function', 'size-band.mjs exports parseRaiseFlags');
		assert.equal(results[0].ok, true, `parseRaiseFlags on two flags: ${JSON.stringify(results[0])}`);
		const parsed = results[0].value;
		const pageRaise = parsed && typeof parsed === 'object' ? (parsed.page ?? parsed.raises?.page) : undefined;
		assert.equal(pageRaise, 2500, 'two raises on one line add up to 2500');

		// Page limit at approval is 20,000. Two raises 1500 + 1000 allow 22,500: a size of 22,400 fits. If only the
		// last flag counted, the allowance would be 21,000 and this size would be refused.
		fixture(root, { page: 22400, lazy: 16000, files: 80 });
		const sum = cli(root, 'apply', ['--raise', 'page=1500', '--raise', 'page=1000']);
		assert.equal(sum.status, 0, `accumulated raises: ${sum.all}`);
		assert.equal(sum.limits.page, 22500, 'limit = size + margin, held at the accumulated allowance 22500');

		// Two-sided 22 KB soft cap: 22,528 passes quietly; 22,529 warns on the 22 KB cap while staying under 24 KB.
		fixture(root, { page: SOFT_CAP, lazy: 16000, files: 80 });
		const atSoft = cli(root, 'apply', ['--raise', 'page=1000', '--raise', 'page=1528']);
		assert.equal(atSoft.status, 0, `raises that land on ${SOFT_CAP}: ${atSoft.all}`);
		assert.equal(atSoft.limits.page, SOFT_CAP);
		assert.doesNotMatch(atSoft.all, /22KB|soft[- ]?cap/i, 'exact 22 KB cap emits no soft-cap warning');

		fixture(root, { page: SOFT_CAP + 1, lazy: 16000, files: 80 });
		const overSoft = cli(root, 'apply', ['--raise', 'page=1000', '--raise', 'page=1529']);
		assert.equal(overSoft.status, 0, `one byte past ${SOFT_CAP} still fits under ${HARD_CAP}: ${overSoft.all}`);
		assert.equal(overSoft.limits.page, SOFT_CAP + 1);
		assert.match(overSoft.all, /22KB|22,?528|soft/i, 'one byte past 22 KB emits a soft-cap warning');

		// Two-sided 24 KB hard cap: exact 24,576 is accepted (with soft-cap warning); 24,577 is refused.
		fixture(root, { page: HARD_CAP, lazy: 16000, files: 80 });
		const atHard = cli(root, 'apply', ['--raise', 'page=2000', '--raise', `page=${HARD_CAP - 22000}`]);
		assert.equal(atHard.status, 0, `raises that land on ${HARD_CAP}: ${atHard.all}`);
		assert.equal(atHard.limits.page, HARD_CAP);

		// Past the 24 KB hard cap (20,000 + 3000 + 2000 = 25,000) is refused as a total even when measured is under limit.
		fixture(root, { page: 19900, lazy: 16000, files: 80 });
		const over = cli(root, 'apply', ['--raise', 'page=3000', '--raise', 'page=2000']);
		assert.notEqual(over.status, 0, `a total past ${HARD_CAP}: ${over.all}`);
		assert.equal(over.limits, null, 'no new limits are printed on a refused raise');
		assert.match(over.all, /24KB|24,?576/i, 'the refusal names the 24 KB hard cap');
		const single = cli(root, 'apply', ['--raise', `page=${HARD_CAP - 20000 + 1}`]);
		assert.notEqual(single.status, 0, `a single raise one byte past ${HARD_CAP}: ${single.all}`);
		assert.equal(single.limits, null, 'one byte past 24 KB writes nothing');
		assert.match(single.all, /24KB|24,?576/i, 'one byte past 24 KB names the hard cap');

		// Combined band.raise + --raise honors the 22 KB soft cap and 24 KB hard cap on the total ceiling.
		const preRaised = { ...BAND, raise: { page: 2000 } };
		fixture(root, { page: SOFT_CAP, lazy: 16000, files: 80 }, { band: preRaised });
		const comboSoftAt = cli(root, 'apply', ['--raise', 'page=528']);
		assert.equal(comboSoftAt.status, 0, `band.raise 2000 + --raise 528 at soft cap: ${comboSoftAt.all}`);
		assert.doesNotMatch(comboSoftAt.all, /22KB|soft[- ]?cap/i, 'combined raise landing on 22 KB emits no soft-cap warning');
		fixture(root, { page: SOFT_CAP + 1, lazy: 16000, files: 80 }, { band: preRaised });
		const comboSoftOver = cli(root, 'apply', ['--raise', 'page=529']);
		assert.equal(comboSoftOver.status, 0, `band.raise 2000 + --raise 529 over soft cap: ${comboSoftOver.all}`);
		assert.match(comboSoftOver.all, /22KB|22,?528|soft/i, 'combined raise 1 B over 22 KB warns');
		const preHard = { ...BAND, raise: { page: 3000 } };
		fixture(root, { page: HARD_CAP, lazy: 16000, files: 80 }, { band: preHard });
		const comboHardAt = cli(root, 'apply', ['--raise', `page=${HARD_CAP - 23000}`]);
		assert.equal(comboHardAt.status, 0, `band.raise 3000 + --raise at 24 KB hard cap: ${comboHardAt.all}`);
		const comboHardOver = cli(root, 'apply', ['--raise', `page=${HARD_CAP - 23000 + 1}`]);
		assert.notEqual(comboHardOver.status, 0, `band.raise 3000 + --raise 1 B over 24 KB hard cap: ${comboHardOver.all}`);
		assert.equal(comboHardOver.limits, null, 'combined raise past 24 KB writes nothing');
		assert.match(comboHardOver.all, /24KB|24,?576/i, 'combined raise past 24 KB names the hard cap');
		// A --raise for a line not in limits is refused with exit 2.
		fixture(root, { page: 19900, lazy: 16000, files: 80 });
		const unknownRaise = cli(root, 'apply', ['--raise', 'unknown=100']);
		assert.equal(unknownRaise.status, 2, `unknown --raise line must exit 2: ${unknownRaise.all}`);
		assert.equal(unknownRaise.limits, null, 'unknown --raise line writes nothing');

		// A raise that is not a whole number is refused with exit 2.
		const badRaise = cli(root, 'apply', ['--raise', 'page=12.5']);
		assert.equal(badRaise.status, 2, `a fractional raise: ${badRaise.all}`);
		assert.equal(badRaise.limits, null, 'a fractional raise writes nothing');
	} finally {
		rm(root);
	}
});

// why: guards rule:agent-role-table (Workflow is denied on every role, Agent on every role but the orchestrator)
test('kit.config.json denied lists add Workflow globally and Agent on non-orchestrators', () => {
	const roles = CONFIG.roles;
	assert.deepEqual(Object.keys(roles).sort(), ROLE_NAMES, 'the ten roles');
	for (const name of ROLE_NAMES) {
		assert.ok(roles[name].denied.includes('Workflow'), `${name} denies Workflow`);
		if (name === 'orchestrator') assert.ok(!roles[name].denied.includes('Agent'), 'the orchestrator keeps Agent');
		else assert.ok(roles[name].denied.includes('Agent'), `${name} denies Agent`);
	}
	assert.deepEqual(roles['test-reviewer'].tools, ['Read', 'Grep', 'Glob'], 'test-reviewer tools are unchanged');
	// A denied tool is never also a granted one.
	for (const name of ROLE_NAMES) for (const t of roles[name].denied) assert.ok(!roles[name].tools.includes(t), `${name}: ${t} is both granted and denied`);
});

// why: guards rule:agent-role-table (the role files and kit.config.json change together, so no role drifts)
test('all ten user/agents/*.md disallowedTools sync atomically with kit.config.json roles.denied', () => {
	const files = fs.readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).sort();
	assert.deepEqual(files, ROLE_NAMES, 'ten role files');
	for (const name of ROLE_NAMES) {
		const fromFile = disallowedOf(name);
		const fromConfig = new Set(CONFIG.roles[name].denied);
		assert.deepEqual(sorted(fromFile), sorted(fromConfig), `${name}.md disallowedTools equals roles.${name}.denied`);
		assert.ok(fromFile.has('Workflow'), `${name}.md disallows Workflow`);
		assert.equal(fromFile.has('Agent'), name !== 'orchestrator', `${name}.md Agent denial`);
	}
});

// why: guards rule:agent-role-table (what each role file tells its role to do, per the weekly and intake specs)
test('builder checker tester and test-reviewer prose include Intake 37 47 and Weekly 5 10 19', () => {
	const sizeOf = (name) => Buffer.byteLength(agentText(name), 'utf8');
	const turn0 = /Turn[- ]0/i;

	// Pure ASCII and no vendor name, in all six files.
	const vendorRe = new RegExp('\\b(Anthro' + 'pic|Open' + 'AI|Clau' + 'de|Son' + 'net|Op' + 'us|Hai' + 'ku|Gem' + 'ini|Gr' + 'ok|Cod' + 'ex|Copi' + 'lot|Deep' + 'Seek|Ki' + 'mi|Goo' + 'gle)\\b');
	for (const name of ['builder', 'checker', 'reviewer', 'tester', 'test-reviewer', 'writer']) {
		assert.match(agentText(name), /^[\x00-\x7f]*$/, `${name}.md is pure ASCII`);
		assert.doesNotMatch(bodyOf(name), vendorRe, `${name}.md body names no vendor`);
	}

	// Weekly #5: a same-turn refutation step before "No findings", and the sweep tiers rule kept.
	const reviewer = agentText('reviewer');
	assert.match(reviewer, /rule:sweep-tiers/, 'reviewer keeps rule:sweep-tiers');
	assert.match(reviewer, /same[- ]turn/i, 'reviewer: the refutation runs in the same turn');
	assert.match(reviewer, /dropped leads?/i, 'reviewer: revisit dropped leads');
	assert.match(reviewer, /refut/i, 'reviewer: try to refute the top dismissal');
	assert.match(reviewer, /skimmed/i, 'reviewer: read skimmed lines in full');
	assert.match(reviewer, /(>= ?5|5 or more|at least 5)[\s\S]{0,60}calls?|\b5 calls?/i, 'reviewer: only with 5 or more calls left');
	assert.match(reviewer, /No findings/i, 'reviewer keeps No findings as a valid outcome');

	// Weekly #10, Intake #37 M3, Intake #47: the checker.
	const checker = agentText('checker');
	const planFit = (checker.match(/\*\*Plan fit\.\*\*([\s\S]*?)\*\*Goal and rules\.\*\*/) || [, ''])[1];
	assert.match(planFit, /hunks?/i, 'checker Plan fit reads intra-file hunks');
	assert.match(planFit, /\bFIX\b/, 'checker Plan fit: an unneeded hunk is a FIX');
	assert.match(planFit, /failing[- ]first|failing test|RED/i, 'checker Plan fit: a hunk is kept only with a failing-first test');
	assert.match(checker, /R1/, 'checker: round 1');
	assert.match(checker, /full audit/i, 'checker: round 1 is the full audit');
	assert.match(checker, /R2\+/, 'checker: round 2 and later');
	assert.match(checker, /verify-only/i, 'checker: round 2 and later only verify');
	assert.match(checker, /non-P0/, 'checker: net-new non-P0 findings');
	assert.match(checker, /sweep\.deferred/, 'checker: net-new non-P0 goes to sweep.deferred');
	assert.doesNotMatch(checker, new RegExp('Son' + 'net builders'), 'checker hardcodes no model tier name');
	assert.match(checker, /base[- ]cop(y|ies)/i, 'checker: round 1 checks the base copy');
	assert.match(checker, /\bOTHER_GUARD\b/, 'checker: round 1 names OTHER_GUARD explicitly');
	assert.match(checker, /\bci-install-check\b/, 'checker: round 1 names ci-install-check explicitly');

	// Weekly #19, T3_FOREGROUND_FENCE part 1, Intake #37 M2: the builder.
	const builder = agentText('builder');
	const builderBody = bodyOf('builder');
	assert.match(frontOf('builder'), /^isolation: worktree$/m, 'builder keeps isolation: worktree');
	assert.match(builderBody, /\bRead\b[\s\S]{0,80}setup (scripts?|commands?)[\s\S]{0,80}before[\s\S]{0,20}run/i, 'builder reads the setup scripts before running them');
	assert.match(builderBody, /<= ?2\b[\s\S]{0,40}test files?|(at most|no more than|max(imum)?) 2\b[\s\S]{0,20}test files?/i, 'builder runs at most 2 unit test files');
	assert.doesNotMatch(builder, /the related suite/, 'builder no longer runs the related suite');
	assert.match(builderBody, /unit-lock/, 'builder body names unit-lock');
	assert.match(builderBody, /edit-fence/, 'builder body names the edit fence');
	assert.match(builderBody, turn0, 'builder body names Turn-0');
	assert.match(builderBody, /sign-?off/i, 'builder signs off before its commit');
	assert.match(builderBody, /smoke/i, 'builder runs the hook smoke');

	// T3_FOREGROUND_FENCE part 1 and Intake #37 M2: the tester.
	const tester = agentText('tester');
	const testerBody = bodyOf('tester');
	assert.match(testerBody, /unit-lock/, 'tester body names unit-lock');
	assert.match(testerBody, /edit-fence/, 'tester body names the edit fence');
	assert.match(testerBody, turn0, 'tester body names Turn-0');
	assert.match(testerBody, /test-integrity/, 'tester body names test-integrity');
	assert.match(testerBody, /pre-commit/i, 'tester runs test-integrity before the commit');
	assert.match(tester, /stop and ask the lead/, 'tester keeps stop and ask the lead');
	assert.match(tester, /never guess/, 'tester keeps never guess');
	assert.match(tester, /clarity/, 'tester keeps clarity');

	// T3_FOREGROUND_FENCE part 1: the writer.
	const writerBody = bodyOf('writer');
	assert.match(writerBody, /unit-lock/, 'writer body names unit-lock');
	assert.match(writerBody, /edit-fence/, 'writer body names the edit fence');
	assert.match(writerBody, turn0, 'writer body names Turn-0');

	// Intake #47 P2: a 4-bullet mutation checklist inside the byte budget (3382 B + 413 B = 3795 B).
	const tr = agentText('test-reviewer');
	assert.ok(sizeOf('test-reviewer') <= 3795, `test-reviewer.md is ${sizeOf('test-reviewer')} B, over 3795 B`);
	const section = (tr.match(/Mutation Checklist[^\n]*\n([\s\S]*?)(?=\n## |\n[A-Z]{3,}:|$)/) || [, null])[1];
	assert.ok(section, 'test-reviewer has a Mutation Checklist section');
	const bullets = section.split('\n').filter((l) => /^\s*(?:[-*]|\d+\.)\s/.test(l));
	assert.equal(bullets.length, 4, `the checklist has 4 bullets, found ${bullets.length}`);
	assert.match(section, /wrong[- ]reason/i, 'bullet: wrong-reason fail');
	assert.match(section, /boundary/i, 'bullet: boundary');
	assert.match(section, /<=[\s\S]{0,12}<|<[\s\S]{0,12}<=/, 'bullet: boundary names <= against <');
	assert.match(section, /symlink/i, 'bullet: symlink fault');
	assert.match(section, /worktree/i, 'bullet: worktree fault');
	assert.match(section, /exact[- ]guard/i, 'bullet: exact guard');
	assert.match(section, /substring/i, 'bullet: against a substring');
	for (const token of ['wrong-test', 'uncovered', 'passes-on-base', 'vague', 'open']) assert.ok(tr.includes(token), `test-reviewer keeps status ${token}`);
	assert.match(tr, /\{"note":"intent:[^}]*"writer":"test-reviewer"\}/, 'test-reviewer keeps its intent note line');
});

// why: guards rule:size-budgets (a band path that escapes the root through a link, and a fractional baseline, are refused)
test('bypass: size-band rejects mixed symlinked path and fractional baseline override flag', () => {
	const root = makeRoot();
	const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'size-band-link-')));
	const siblingPrefix = `${root}-wt`;
	fs.mkdirSync(siblingPrefix, { recursive: true });
	try {
		fixture(root, { page: 19900, lazy: 16000, files: 80 });
		put(outside, 'band.json', BAND);
		put(siblingPrefix, 'band.json', BAND);
		fs.mkdirSync(path.join(root, 'sub'));
		put(root, 'sub/band.json', BAND);
		// A directory link inside the root that leads out of it; a junction when a plain link is not allowed.
		const link = path.join(root, 'link');
		try { fs.symlinkSync(outside, link, 'dir'); } catch { fs.symlinkSync(outside, link, 'junction'); }
		const spellings = [
			path.join('link', 'band.json'),
			'link/band.json',
			`${root}${path.sep}link/band.json`,
			'sub/../link/band.json',
			'./link/./band.json',
			path.join(siblingPrefix, 'band.json'),
		];
		const { types, results } = probe([
			['isBandContained', 'band.json', root],
			['isBandContained', 'sub/band.json', root],
			...spellings.map((s) => ['isBandContained', s, root]),
		], root);
		assert.equal(types.isBandContained, 'function', 'size-band.mjs exports isBandContained');
		assert.deepEqual(results.map((x) => (x.ok ? x.value : `threw: ${x.error}`)), [true, true, false, false, false, false, false, false],
			'plain and nested in-root bands are contained; symlink and sibling-prefix paths are not');
		for (const s of spellings) {
			const r = cli(root, 'apply', [], { band: s });
			assert.equal(r.status, 2, `--band ${s}: ${r.all}`);
			assert.equal(r.limits, null, 'nothing is written through the link or sibling root');
		}
		// Plain and nested in-root bands are read cleanly; so the refusals above are the link/prefix, not the fixture.
		assert.equal(cli(root, 'apply').status, 0, 'the plain band file is accepted');
		assert.equal(cli(root, 'apply', [], { band: 'sub/band.json' }).status, 0, 'a nested in-root band file is accepted');

		// A fractional or non-decimal baseline override is refused with exit 2, in every spelling.
		for (const bad of ['12.5', '100.5', '1e2', '0x10', '19000.', ' 19000']) {
			const r = cli(root, 'apply', ['--baseline', `page=${bad}`]);
			assert.equal(r.status, 2, `--baseline page=${bad} must exit 2: ${r.all}`);
			assert.equal(r.limits, null, `--baseline page=${bad} writes nothing`);
		}
		// Both faults together are still refused.
		const both = cli(root, 'apply', ['--baseline', 'page=12.5'], { band: 'link/band.json' });
		assert.equal(both.status, 2, both.all);
	} finally {
		// A junction is removed as a link, so the target folder is not walked into.
		try { fs.unlinkSync(path.join(root, 'link')); } catch { try { fs.rmdirSync(path.join(root, 'link')); } catch { /* none */ } }
		rm(root, outside, siblingPrefix);
	}
});

// why: guards rule:size-budgets (the same raise flags give the same verdict every run, and change nothing they were given)
test('repeat: size-band parseRaiseFlags run twice with sequential raises returns identical band verdict', () => {
	const root = makeRoot();
	try {
		const argv = ['--raise', 'page=1500', '--raise', 'page=1000'];
		const code = `
import { pathToFileURL } from 'node:url';
const mod = await import(pathToFileURL(${JSON.stringify(SIZE_BAND)}).href);
process.exitCode = 0;
const argv = Object.freeze(${JSON.stringify(argv)});
const run = () => {
	if (typeof mod.parseRaiseFlags !== 'function') return { missing: true };
	try { const v = mod.parseRaiseFlags(argv); return { ok: true, value: v === undefined ? null : v }; } catch (e) { return { ok: false, error: String(e && e.message) }; }
};
const first = run();
const second = run();
console.log('@@PROBE@@' + JSON.stringify({ first, second, argvAfter: [...argv] }));
`;
		const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' });
		const line = (r.stdout || '').split('\n').find((l) => l.startsWith('@@PROBE@@'));
		assert.ok(line, `the export probe printed no result; child status ${r.status}: ${(r.stderr || '').slice(0, 300)}`);
		const { first, second, argvAfter } = JSON.parse(line.slice('@@PROBE@@'.length));
		assert.ok(!first.missing, 'size-band.mjs exports parseRaiseFlags');
		assert.equal(first.ok, true, `parseRaiseFlags: ${JSON.stringify(first)}`);
		assert.deepEqual(second, first, 'the second call gives the first call\'s answer');
		assert.deepEqual(argvAfter, argv, 'the flags it was given are unchanged');

		// The command line twice: the same status and output, and no input file is touched.
		fixture(root, { page: 22400, lazy: 16000, files: 80 });
		const before = ['band.json', 'measured.json', 'limits.json'].map((f) => fs.readFileSync(path.join(root, f), 'utf8'));
		const one = cli(root, 'apply', argv);
		const two = cli(root, 'apply', argv);
		assert.equal(one.status, 0, one.all);
		assert.deepEqual(two, one, 'the second run equals the first');
		assert.equal(one.limits.page, 22500, 'both raises counted, both runs');
		const after = ['band.json', 'measured.json', 'limits.json'].map((f) => fs.readFileSync(path.join(root, f), 'utf8'));
		assert.deepEqual(after, before, 'no input file changed');
	} finally {
		rm(root);
	}
});

// why: guards rule:size-budgets (a band, measured or limits file that cannot be read refuses, says why, and writes nothing)
test('fail-closed: size-band given corrupt baseline fails closed and error is logged', () => {
	const root = makeRoot();
	try {
		const ok = { page: 19900, lazy: 16000, files: 80 };
		const corrupt = [
			['band', '{"base": {"page": 19000'],
			['band', ''],
			['band', 'not json at all'],
			['band', 'null'],
			['band', '[1, 2, 3]'],
			['measured', '{"page": '],
			['limits', '{"page": 20000,, }'],
		];
		for (const [which, text] of corrupt) {
			fixture(root, ok);
			put(root, `${which}.json`, text);
			const r = cli(root, 'apply');
			const label = `${which} file holding ${JSON.stringify(text)}`;
			assert.equal(r.status, 2, `${label}: ${r.all.slice(0, 300)}`);
			assert.equal(r.limits, null, `${label}: no new limits are printed`);
			assert.match(r.all, /SIZE BAND/, `${label}: the refusal is logged in the tool's own words`);
			assert.match(r.all, /JSON|corrupt|malformed|cannot (be )?read|unreadable|whole numbers/i, `${label}: the log says the file could not be read`);
			assert.match(r.all, new RegExp(`${which}\\.json`, 'i'), `${label}: the log names ${which}.json explicitly`);
			assert.doesNotMatch(r.all, /Node\.js v\d|^\s+at \S/m, `${label}: no uncaught stack trace`);
		}
		// A file that is not there is refused the same way, and the final check too.
		fixture(root, ok);
		fs.rmSync(path.join(root, 'band.json'));
		const missing = cli(root, 'final');
		assert.equal(missing.status, 2, missing.all);
		assert.match(missing.all, /SIZE BAND/);
		assert.equal(missing.limits, null);
	} finally {
		rm(root);
	}
});

// why: guards rule:size-budgets (co-locating --limits beside an escaped --band never bypasses cwd containment)
test('bypass: size-band rejects co-located symlinked or outside limits and band paths', () => {
	const root = makeRoot();
	const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'size-band-lim-')));
	try {
		fixture(root, { page: 19900, lazy: 16000, files: 80 });
		put(outside, 'band.json', BAND);
		put(outside, 'limits.json', BAND.limit);
		const link = path.join(root, 'link');
		try { fs.symlinkSync(outside, link, 'dir'); } catch { fs.symlinkSync(outside, link, 'junction'); }
		const linkedLimits = cli(root, 'apply', [], { band: 'link/band.json', limits: 'link/limits.json' });
		assert.equal(linkedLimits.status, 2, `--limits link/limits.json --band link/band.json: ${linkedLimits.all}`);
		assert.equal(linkedLimits.limits, null, 'co-located symlinked limits and band write nothing');
		const outsideLimits = cli(root, 'apply', [], { band: path.join(outside, 'band.json'), limits: path.join(outside, 'limits.json') });
		assert.equal(outsideLimits.status, 2, `outside --limits/--band: ${outsideLimits.all}`);
		assert.equal(outsideLimits.limits, null, 'outside co-located limits and band write nothing');
	} finally {
		try { fs.unlinkSync(path.join(root, 'link')); } catch { try { fs.rmdirSync(path.join(root, 'link')); } catch { /* none */ } }
		rm(root, outside);
	}
});
