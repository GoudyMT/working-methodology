// Build 3 U1: the shared test contract (why-rule.cjs and user/kit-tools/test-contract.mjs). The write guard and the
// Antigravity adapter both read it. Each test asserts the export it needs is there before it calls it, so a missing
// export fails on an assertion and never on a crash.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const require = createRequire(import.meta.url);
const wr = require('../user/kit-hooks/why-rule.cjs');
const CONTRACT = path.resolve('user/kit-tools/test-contract.mjs');
const need = (name) => assert.equal(typeof wr[name], 'function', `why-rule.cjs does not export ${name}`);

// why: catches why-rule lint on an upper-case path `TESTS/foo.TEST.mjs` (U1 linted)
test('why-rule lint on an upper-case path `TESTS/foo.TEST.mjs` -> linted as a test file, never skipped', () => {
	assert.equal(wr.isTestFile('TESTS/foo.TEST.mjs'), true, 'an upper-case test path is skipped');
	assert.equal(wr.isTestFile('Tests\\Sub\\Foo.Spec.mjs'), true, 'a mixed-case Windows path is skipped');
	assert.equal(wr.isTestFile('src/FOO.mjs'), false, 'control: a source file is not a test file');
	need('lint');
	const bare = "test('x', () => { assert.equal(a(), 2); });\n";
	const r = wr.lint(bare, { file: 'TESTS/foo.TEST.mjs' });
	assert.equal(r.ok, false, 'a test with no why line passed lint');
	assert.ok(r.faults.some((f) => /why/.test(f)), r.faults.join('; '));
	// A raw temp-folder call leaks a folder the kit cannot sweep: a test file must use kit-temp, a helper file is no test.
	const call = `fs.mk` + `dtempSync`;
	const raw = `// why: catches a raw temp folder that nothing sweeps
const d = ${call}(path.join(os.tmpdir(), "x-"));
test("t", () => { assert.equal(f(d), 2); });
`;
	const inTest = wr.lint(raw, { file: 'tests/foo.test.mjs' });
	assert.ok(inTest.faults.some((f) => /raw.?temp|mk.?dtemp|temp folder/i.test(f)), `a raw temp-folder call in a test file was not faulted: ${inTest.faults.join('; ')}`);
	const inHelper = wr.lint(raw, { file: 'tests/helpers/make.mjs' });
	assert.equal(inHelper.faults.some((f) => /raw.?temp|mk.?dtemp|temp folder/i.test(f)), false, `a helper file got a raw-temp fault: ${inHelper.faults.join('; ')}`);
});

// why: catches codeLines on multiline division, `if (x) /re/` and `a++ / 1` (U1 the)
test('codeLines on multiline division, `if (x) /re/` and `a++ / 1` -> the test calls stay visible', () => {
	need('codeLines');
	const divided = wr.codeLines(['const x = total', "/ 2; runIt('kept', () => {}); const y = b / 1;"]);
	assert.ok(divided[1].includes('runIt('), `a division at a line start hid the test call: ${divided[1]}`);
	const cond = wr.codeLines(["if (ready) /'/.test(s); runIt('kept', () => {});"]);
	assert.ok(cond[0].includes('runIt('), `a regex after if (x) hid the test call: ${cond[0]}`);
	const incr = wr.codeLines(["let n = a++ / 2; runIt('kept', () => {}); const r = /q/.test(n);"]);
	assert.ok(incr[0].includes('runIt('), `a++ / 2 hid the test call: ${incr[0]}`);
	assert.equal(incr[0].includes('q'), false, 'the regex literal after a++ stays blanked');
});

// why: pin: TWINS holds 14 pairs and GRADED_FILES matches scripts/recall.mjs GRADED (U1 parity)
test('TWINS has 14 pairs incl canary-phrase, no-attribution, version-bump-check, visuals; GRADED_FILES equals scripts/recall.mjs GRADED', () => {
	assert.ok(Array.isArray(wr.TWINS), 'why-rule.cjs does not export TWINS');
	assert.ok(wr.GRADED_FILES instanceof RegExp, 'why-rule.cjs does not export GRADED_FILES');
	const zero = fs.readFileSync(path.resolve('scripts/round-zero.mjs'), 'utf8');
	const block = /const TWINS = \[([\s\S]*?)\n\]\.map/.exec(zero);
	assert.ok(block, 'scripts/round-zero.mjs has no TWINS list');
	const want = [];
	for (const line of block[1].split('\n')) {
		const files = [...(/\['[^']+', \[(.*)\]\]/.exec(line) || ['', ''])[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
		for (const other of files.slice(1)) want.push([files[0], other].sort().join(' '));
	}
	assert.equal(want.length, 14, 'round-zero lists 14 twin pairs');
	assert.equal(wr.TWINS.length, 14);
	assert.deepEqual(wr.TWINS.map((p) => [...p].sort().join(' ')).sort(), want.sort());
	const flat = wr.TWINS.flat().join('\n');
	for (const name of ['canary-phrase', 'no-attribution', 'version-bump-check', 'visuals']) assert.ok(flat.includes(`${name}.mjs`), `${name} twin is missing`);
	const recall = fs.readFileSync(path.resolve('scripts/recall.mjs'), 'utf8');
	const m = /^const GRADED = \/(.+)\/([a-z]*);$/m.exec(recall);
	assert.ok(m, 'scripts/recall.mjs has no GRADED pattern');
	assert.equal(wr.GRADED_FILES.source, new RegExp(m[1], m[2]).source);
	assert.equal(wr.GRADED_FILES.flags, m[2]);
});

// why: catches kindFor with a `pin:`, `guard proof:` or `doc claim:` head tag (U1 the)
test('kindFor with a `pin:`, `guard proof:` or `doc claim:` head tag -> the head tag wins over body hints', () => {
	need('kindFor');
	const body = "test('x', () => { assert.equal(d.permissionDecision, 'deny'); });";
	assert.equal(wr.kindFor('// why: pin: the footer wording is pinned here', body, 'tests/guards-hold.test.mjs'), 'pin');
	assert.equal(wr.kindFor('// why: guard proof: bypass repeat fail-closed logged', body, 'tests/pin-check.test.mjs'), 'guard');
	assert.equal(wr.kindFor('// why: doc claim: the readme names this wiring', body, 'tests/pin-check.test.mjs'), 'wiring');
	assert.equal(wr.kindFor('// why: catches a plain failure in the call', body, 'tests/other.test.mjs'), 'behavioral');
});

// why: catches hasWeakBody on `()=>assert.ok(x)` and on a tautology with a trailing block comment (U1 flagged)
test('hasWeakBody on `()=>assert.ok(x)` and on a tautology with a trailing block comment -> flagged weak', () => {
	need('hasWeakBody');
	assert.ok(wr.hasWeakBody("test('a', ()=>assert.ok(true))", 0), 'a one-expression arrow tautology passed');
	assert.ok(wr.hasWeakBody("test('b', () => { assert.ok(true) /* fine */; })", 0), 'a tautology with a block comment passed');
	assert.ok(wr.hasWeakBody("test('c', () => { const note = 'assert'; })", 0), 'a string that says assert passed');
	assert.ok(!wr.hasWeakBody("test('d', ()=>assert.equal(f(), 2))", 0), 'control: a real one-expression assertion was flagged weak');
	assert.ok(!wr.hasWeakBody("test('e', () => { assert.equal(f(), 2) /* kept */; })", 0), 'control: a real assertion with a comment was flagged weak');
	need('assertHelpers');
	assert.equal(wr.assertHelpers('const ok = (x) => assert.ok(true);').has('ok'), false, 'a helper that wraps a tautology counted as an assertion');
	assert.equal(wr.assertHelpers('const ok2 = (x) => assert.equal(x, 2);').has('ok2'), true, 'control: a helper with a real assertion was not counted');
});

// why: catches lint on `describe.skip`, `it.skip` and `test['skip']` (U1 each)
test("lint on `describe.skip`, `it.skip` and `test['skip']` -> each flagged", () => {
	need('lint');
	const why = '// why: catches a skipped test that hides a real failure\n';
	const file = { file: 'tests/x.test.mjs' };
	const clean = wr.lint(`${why}test('ok', () => { assert.equal(a(), 2); });\n`, file);
	assert.equal(clean.ok, true, `control: a plain test failed lint: ${clean.faults.join('; ')}`);
	const skipped = {
		'describe.skip': `${why}describe.skip('s', () => { assert.equal(a(), 2); });\n`,
		'it.skip': `${why}it.skip('s', () => { assert.equal(a(), 2); });\n`,
		"test['skip']": `${why}test['skip']('s', () => { assert.equal(a(), 2); });\n`,
	};
	for (const [form, src] of Object.entries(skipped)) assert.equal(wr.lint(src, file).ok, false, `${form} passed lint`);
});

// why: catches movedSame on a pure deletion (U1 not)
test('movedSame on a pure deletion -> not a move; a createRequire import reorder -> a move', () => {
	need('movedSame');
	const head = "import assert from 'node:assert/strict';\nimport { createRequire } from 'node:module';\n";
	const was = `${head}const require = createRequire(import.meta.url);\n// why: catches foo returning the wrong value in the moved test\ntest('m', () => { const f = require('../scripts/foo.cjs'); assert.equal(f(), 1); });\n`;
	const body = wr.tests(was).get('m');
	assert.ok(body, 'the sample test was not found');
	assert.equal(wr.movedSame(was, 'tests/foo.test.mjs', head, 'tests/foo.test.mjs', body), null, 'a deleted test read as moved');
	const reordered = "import { createRequire } from 'node:module';\nimport assert from 'node:assert/strict';\nconst require = createRequire(import.meta.url);\n// why: catches foo returning the wrong value in the moved test\ntest('m', () => { const f = require('../../scripts/foo.cjs'); assert.equal(f(), 1); });\n";
	const movedBody = wr.tests(reordered).get('m');
	assert.equal(wr.movedSame(was, 'tests/foo.test.mjs', reordered, 'tests/slow/foo.test.mjs', movedBody), 'm');
});

// why: catches test-contract exports GRADED_FILES and GATE_LOCK_RE (case-insensitive) and reads all 3 gate-lock paths (U1 one)
test('test-contract exports GRADED_FILES and GATE_LOCK_RE (case-insensitive) and reads all 3 gate-lock paths -> one unstarted lock never hides a corrupt one', async () => {
	assert.equal(fs.existsSync(CONTRACT), true, 'user/kit-tools/test-contract.mjs is missing');
	const tc = await import(pathToFileURL(CONTRACT).href);
	assert.ok(tc.GRADED_FILES instanceof RegExp, 'GRADED_FILES is not exported');
	assert.equal(tc.GRADED_FILES.source, wr.GRADED_FILES.source);
	assert.ok(tc.GATE_LOCK_RE instanceof RegExp, 'GATE_LOCK_RE is not exported');
	assert.equal(tc.GATE_LOCK_RE.flags.includes('i'), true, 'GATE_LOCK_RE is case-sensitive');
	for (const hit of ['.kit/gate-lock.json', '.KIT/Kit-Gate-Lock.JSON', 'Kit-Gate-Lock.json']) assert.ok(tc.GATE_LOCK_RE.test(hit), hit);
	assert.equal(tc.GATE_LOCK_RE.test('.kit/gate-lock.txt'), false);
	assert.equal(typeof tc.activeGateLock, 'function', 'activeGateLock is not exported');
	const dir = kitTemp.makeTemp('tc-lock-');
	fs.mkdirSync(path.join(dir, '.git'));
	fs.mkdirSync(path.join(dir, '.kit'));
	fs.writeFileSync(path.join(dir, '.kit', 'gate-lock.json'), JSON.stringify({ plan: 'docs/plans/x.md' }));
	fs.writeFileSync(path.join(dir, '.kit', 'kit-gate-lock.json'), JSON.stringify({ plan: 'docs/plans/y.md' }));
	assert.equal(tc.activeGateLock(dir).corrupt, undefined, 'control: two unstarted locks are not corrupt');
	fs.writeFileSync(path.join(dir, '.git', 'kit-gate-lock.json'), '{bad json');
	const r = tc.activeGateLock(dir);
	assert.equal(r.corrupt, true, 'an unstarted lock hid the corrupt common lock');
	assert.ok(/kit-gate-lock\.json$/.test(String(r.file)), String(r.file));
	fs.writeFileSync(path.join(dir, '.git', 'kit-gate-lock.json'), '[]');
	assert.equal(tc.activeGateLock(dir).corrupt, true, 'an array lock is not corrupt');
	const beside = kitTemp.makeTemp('tc-lock-beside-');
	fs.mkdirSync(path.join(beside, '.git'));
	fs.mkdirSync(path.join(beside, '.kit'));
	fs.writeFileSync(path.join(beside, '.kit', 'gate-lock.json'), JSON.stringify({ plan: 'docs/plans/x.md' }));
	fs.writeFileSync(path.join(beside, '.kit', 'kit-gate-lock.json'), '{bad json');
	const inner = tc.activeGateLock(beside);
	assert.equal(inner.corrupt, true, 'a valid lock hid the corrupt worktree lock');
	assert.ok(/[\\/]\.kit[\\/]kit-gate-lock\.json$/.test(String(inner.file)), String(inner.file));
	const started = kitTemp.makeTemp('tc-lock-started-');
	fs.mkdirSync(path.join(started, '.git'));
	fs.mkdirSync(path.join(started, '.kit'));
	fs.writeFileSync(path.join(started, '.kit', 'gate-lock.json'), JSON.stringify({ plan: 'none' }));
	const active = tc.activeGateLock(started);
	assert.equal(active.lock && active.lock.plan, 'none', JSON.stringify(active));
	assert.ok(/[\\/]\.kit[\\/]gate-lock\.json$/.test(String(active.file)), String(active.file));
});
