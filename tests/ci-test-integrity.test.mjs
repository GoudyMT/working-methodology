// K521 (U1-S1): consumer repos run a self-contained copy of the test-integrity check in CI, project/.claude/ci-test-integrity.mjs,
// a port of scripts/test-integrity.mjs that needs no kit checkout. Each test asserts the port exists first and then reaches it
// through a child process, so a missing port fails on an assertion and never on a failed import.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';
import { g, commitAll } from './kit-helpers.mjs';
import { mask as kitMask } from '../scripts/spawn-check.mjs';

kitTemp.sessionRoot();
const CI_PATH = path.resolve('project/.claude/ci-test-integrity.mjs');
const KIT_PATH = path.resolve('scripts/test-integrity.mjs');
const MISSING = 'project/.claude/ci-test-integrity.mjs must exist';
const T0 = "import { test } from './harness.mjs';\n\ntest('adds', () => {\n  assert.equal(1 + 1, 2);\n});\n";
const SRC0 = 'export const add = (a, b) => a + b;\n';
// The two characters that open and close a block comment, built apart so no line of this file holds the pair.
const STAR = String.fromCharCode(42);
const OPEN = '/' + STAR;
const CLOSE = STAR + '/';

function isolatedEnv() {
	const home = kitTemp.makeTemp('ci-integrity-home-');
	const config = path.join(home, '.claude');
	return { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: config, KIT_CLAUDE_HOME: config, GITHUB_STEP_SUMMARY: '' };
}
function put(dir, files) {
	for (const [rel, text] of Object.entries(files)) {
		const file = path.join(dir, rel);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, text);
	}
}
function commit(dir, message) {
	const r = commitAll(dir, message);
	assert.equal(r.status, 0, 'the setup commit went in: ' + r.stderr);
	return g(dir, 'rev-parse', 'HEAD').stdout.trim();
}
// A repo whose main holds a source file and one test, with the PR branch feat/x checked out at that base.
function prRepo() {
	const dir = kitTemp.makeTemp('ci-integrity-repo-');
	g(dir, 'init', '-q', '-b', 'main');
	g(dir, 'config', 'commit.gpgsign', 'false');
	put(dir, { 'src/add.js': SRC0, 'tests/add.test.mjs': T0 });
	const base = commit(dir, 'chore: base');
	g(dir, 'checkout', '-q', '-b', 'feat/x');
	return { dir, base };
}
// One check script run in the head checkout with the base sha, as CI runs it.
function judge(script, dir, base) {
	const r = spawnSync(process.execPath, [script, base], { cwd: dir, env: isolatedEnv(), encoding: 'utf8' });
	return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
// The import specifiers a source names, by any of the four spellings.
function specifiers(src) {
	const out = [];
	for (const re of [/\bfrom\s{0,9}['"]([^'"]+)['"]/g, /\bimport\s{0,9}['"]([^'"]+)['"]/g, /\bimport\s{0,9}\(\s{0,9}['"]([^'"]+)['"]/g, /\brequire\s{0,9}\(\s{0,9}['"]([^'"]+)['"]/g]) {
		for (const m of src.matchAll(re)) out.push(m[1]);
	}
	return out;
}

// why: catches K521 ci-test-integrity port uses node builtin imports only and matches spawn-check mask byte for byte (K521 U1-S1)
test('K521 ci-test-integrity port uses node builtin imports only and matches spawn-check mask byte for byte', () => {
	assert.equal(fs.existsSync(CI_PATH), true, MISSING);
	const src = fs.readFileSync(CI_PATH, 'utf8');
	const named = specifiers(src);
	assert.ok(named.length > 0, 'the port imports node builtins to read the repo and files');
	for (const s of named) assert.match(s, /^node:/, 'import ' + s + ' is not a node: builtin: a consumer repo has no kit files or packages beside the copy');
	assert.match(src, /export\s{1,9}function\s{1,9}mask\s{0,9}\(\s{0,9}src\s{0,9}\)/, 'the port exports function mask(src)');
	// Strings, templates, escapes, both comment kinds and regex literals: the cases mask() exists to tell apart.
	const FIXTURES = [
		"const a = 'it\\'s a // not a comment'; const b = \"say \\\"hi\\\" " + OPEN + ' no ' + CLOSE + "\"; // tail\n",
		'const t = `line one\n// still text ${x + `inner`} more\nend`; spawnSync("tool", []);\n',
		OPEN + ' block\nspawnSync("hidden")\n' + CLOSE + ' const ok = 1; ' + OPEN + ' second ' + CLOSE + ' const z = 2;\n',
		'const re = /a[/]b\\/c/gi.test(x); const q = a / b / c; return /x' + '+/.exec(y);\n',
		"const u = 'unterminated\nconst v = \"also\\\\\"; const w = 'x';\n",
		'if (x) /re[^/]' + STAR + '/.test(y); else y = (1) / 2; const k = typeof /z/;\n',
		'',
	];
	const dir = kitTemp.makeTemp('ci-integrity-mask-');
	const driver = path.join(dir, 'driver.mjs');
	// A port that runs its check as it loads must not turn this process's exit code: only the printed masks are read.
	const load = 'const m = await import(' + JSON.stringify(pathToFileURL(CI_PATH).href) + ');\n';
	const print = 'process.stdout.write(JSON.stringify(' + JSON.stringify(FIXTURES) + '.map((s) => m.mask(s))));\nprocess.exitCode = 0;\n';
	fs.writeFileSync(driver, load + print);
	const r = spawnSync(process.execPath, [driver], { cwd: dir, env: isolatedEnv(), encoding: 'utf8' });
	assert.equal(r.status, 0, 'the port loads and its mask runs: ' + r.stderr);
	const got = JSON.parse(r.stdout);
	assert.equal(got.length, FIXTURES.length);
	FIXTURES.forEach((f, i) => {
		const want = kitMask(f);
		assert.equal(Buffer.compare(Buffer.from(got[i], 'utf8'), Buffer.from(want, 'utf8')), 0, 'fixture ' + i + ': the port masks differently from scripts/spawn-check.mjs\nport: ' + JSON.stringify(got[i]) + '\nkit:  ' + JSON.stringify(want));
	});
});

// why: catches K521 ci-test-integrity exit codes and finding lines match scripts/test-integrity on shared fixtures (K521 U1-S1)
test('K521 ci-test-integrity exit codes and finding lines match scripts/test-integrity on shared fixtures', () => {
	assert.equal(fs.existsSync(CI_PATH), true, MISSING);
	const edit = (dir) => put(dir, { 'tests/add.test.mjs': T0.replace('1 + 1', '1 + 2') });
	const cases = [
		['a clean range (a source file only)', 0, (dir) => { put(dir, { 'src/sub.js': 'export const sub = (a, b) => a - b;\n' }); commit(dir, 'feat: add sub'); }],
		['a new test file with an honest test', 0, (dir) => { put(dir, { 'tests/sub.test.mjs': "import { test } from './harness.mjs';\n\ntest('subs', () => {\n  assert.equal(3 - 1, 2);\n});\n" }); commit(dir, 'test: add sub case'); }],
		['an edited line of an existing test', 1, (dir) => { edit(dir); commit(dir, 'fix: change the add case'); }],
		['a test file moved out of the tests folder', 1, (dir) => { g(dir, 'mv', 'tests/add.test.mjs', 'src/moved.mjs'); commit(dir, 'fix: move the add test'); }],
		['the same edit under a retest: subject', 0, (dir) => { edit(dir); commit(dir, 'retest: change the add case'); }],
		['a retest: commit that also touches source', 1, (dir) => { edit(dir); put(dir, { 'src/add.js': SRC0 + '// more\n' }); commit(dir, 'retest: change the add case'); }],
		['a new test that asserts only a constant', 1, (dir) => { put(dir, { 'tests/weak.test.mjs': "import { test } from './harness.mjs';\n\ntest('weak', () => {\n  assert.ok(true);\n});\n" }); commit(dir, 'test: add weak case'); }],
	];
	for (const [what, code, build] of cases) {
		const { dir, base } = prRepo();
		build(dir);
		const kit = judge(KIT_PATH, dir, base);
		const port = judge(CI_PATH, dir, base);
		assert.equal(kit.code, code, what + ': scripts/test-integrity.mjs exit: ' + kit.stdout + kit.stderr);
		assert.equal(port.code, kit.code, what + ': exit code differs: ' + port.stdout + port.stderr);
		assert.equal(port.stdout, kit.stdout, what + ': the finding lines differ');
		assert.equal(port.stderr, kit.stderr, what + ': stderr differs');
		if (code === 1) assert.match(port.stdout, /^FAIL {2}[0-9a-f]{7} /m, what + ': a FAIL line names the commit');
	}
	// A range of two commits: a finding on the first and a retest: listing on the second, in the order the kit script prints them.
	const { dir, base } = prRepo();
	edit(dir);
	commit(dir, 'fix: change the add case');
	put(dir, { 'tests/add.test.mjs': T0 });
	commit(dir, 'retest: put the add case back');
	const kit = judge(KIT_PATH, dir, base);
	const port = judge(CI_PATH, dir, base);
	assert.equal(kit.code, 1, 'the mixed range holds a finding: ' + kit.stdout);
	assert.match(kit.stdout, /^retest: [0-9a-f]{7} /m, 'the mixed range lists the retest: commit');
	assert.deepEqual(port, kit, 'the mixed range reads the same');
});

// why: catches repeat: K521 ci-test-integrity run twice on identical commit range produces identical exit and lines (K521 U1-S1)
test('repeat: K521 ci-test-integrity run twice on identical commit range produces identical exit and lines', () => {
	assert.equal(fs.existsSync(CI_PATH), true, MISSING);
	const { dir, base } = prRepo();
	put(dir, { 'tests/add.test.mjs': T0.replace('1 + 1', '1 + 2') });
	commit(dir, 'fix: change the add case');
	put(dir, { 'tests/add.test.mjs': T0 });
	commit(dir, 'retest: put the add case back');
	const first = judge(CI_PATH, dir, base);
	const second = judge(CI_PATH, dir, base);
	assert.equal(first.code, 1, 'the range holds a finding: ' + first.stdout + first.stderr);
	assert.match(first.stdout, /^FAIL {2}/m, 'the first run prints a finding line');
	assert.match(first.stdout, /^retest: /m, 'the first run lists the retest: commit');
	assert.deepEqual(second, first, 'a second run on the same range reads the same exit, lines and stderr');
});

// why: catches fail-closed: K521 ci-test-integrity given invalid base sha exits 2 with error logged on stderr (K521 U1-S1)
test('fail-closed: K521 ci-test-integrity given invalid base sha exits 2 with error logged on stderr', () => {
	assert.equal(fs.existsSync(CI_PATH), true, MISSING);
	const { dir } = prRepo();
	for (const [what, base] of [['a well-formed sha no commit has', 'f'.repeat(40)], ['a name that is no commit', 'no-such-branch']]) {
		const r = judge(CI_PATH, dir, base);
		assert.equal(r.code, 2, what + ': exit 2 and never a pass: ' + r.stdout + r.stderr);
		assert.match(r.stderr, /test-integrity: cannot run: .{1,}/, what + ': the reason is on stderr');
		assert.doesNotMatch(r.stdout, /passed/, what + ': no pass line');
	}
	const none = spawnSync(process.execPath, [CI_PATH], { cwd: dir, env: isolatedEnv(), encoding: 'utf8' });
	assert.equal(none.status, 2, 'no base at all is exit 2: ' + none.stdout + none.stderr);
	assert.notEqual(none.stderr.trim(), '', 'the usage error is on stderr');
});

// why: catches R3-F1 R4-F1 a ci-test-integrity run through a symlinked or junctioned folder silently doing nothing (K521 fix round 1)
test('R3-F1 R4-F1 ci-test-integrity run through a directory link still checks: invalid base exits 2, a failing range exits 1', () => {
	assert.equal(fs.existsSync(CI_PATH), true, MISSING);
	const area = kitTemp.makeTemp('ci-integrity-link-');
	const real = path.join(area, 'real');
	const link = path.join(area, 'link');
	fs.mkdirSync(real);
	fs.copyFileSync(CI_PATH, path.join(real, 'ci-test-integrity.mjs'));
	fs.symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir');
	const viaLink = (dir, base) => {
		const r = spawnSync(process.execPath, [path.join(link, 'ci-test-integrity.mjs'), base], { cwd: dir, env: isolatedEnv(), encoding: 'utf8' });
		return { code: r.status, stdout: r.stdout, stderr: r.stderr };
	};
	const { dir, base } = prRepo();
	const bad = viaLink(dir, 'INVALID_BASE');
	assert.equal(bad.code, 2, 'an invalid base through the link is exit 2, never a silent 0: ' + bad.stdout + bad.stderr);
	assert.match(bad.stderr, /test-integrity: cannot run:/, 'the reason is on stderr');
	put(dir, { 'tests/add.test.mjs': T0.replace('1 + 1', '1 + 2') });
	commit(dir, 'fix: change the add case');
	const failing = viaLink(dir, base);
	assert.equal(failing.code, 1, 'a failing range through the link is exit 1: ' + failing.stdout + failing.stderr);
	assert.match(failing.stdout, /^FAIL {2}[0-9a-f]{7} /m, 'a FAIL line names the commit');
});

// why: catches R5-F1 a shallow clone being judged instead of refused, so a weakening in the cut-off history passes (K521 fix round 1)
test('R5-F1 ci-test-integrity in a depth-1 clone refuses with exit 2 naming shallow and prints no pass line', () => {
	assert.equal(fs.existsSync(CI_PATH), true, MISSING);
	const { dir, base } = prRepo();
	put(dir, { 'src/sub.js': 'export const sub = (a, b) => a - b;\n' });
	commit(dir, 'feat: add sub');
	const clone = path.join(kitTemp.makeTemp('ci-integrity-shallow-'), 'clone');
	const made = spawnSync('git', ['clone', '-q', '--depth', '1', pathToFileURL(dir).href, clone], { encoding: 'utf8' });
	assert.equal(made.status, 0, 'the shallow clone was made: ' + made.stderr);
	const r = judge(CI_PATH, clone, base);
	assert.equal(r.code, 2, 'a shallow clone is exit 2 and never a pass: ' + r.stdout + r.stderr);
	assert.match(r.stderr, /cannot run/i, 'the refusal is on stderr');
	assert.match(r.stderr, /shallow/i, 'the refusal names the shallow clone');
	assert.doesNotMatch(r.stdout, /passed/, 'no pass line');
});

// why: catches R5-F2 the CI copy reading merges, runner-file edits, retests JSON or the step summary differently from scripts/test-integrity (K521 fix round 1)
test('R5-F2 ci-test-integrity matches scripts/test-integrity on two-parent and octopus merges, a runner-file edit, the retests JSON and the step summary', () => {
	assert.equal(fs.existsSync(CI_PATH), true, MISSING);
	// One check script run with the retests flag and a step summary file: what it printed and what it wrote.
	const judgeFull = (script, dir, base, tag) => {
		const out = kitTemp.makeTemp('ci-integrity-out-');
		const summary = path.join(out, 'summary-' + tag + '.md');
		const retests = path.join(out, 'retests-' + tag + '.json');
		const r = spawnSync(process.execPath, [script, base, '--retests', retests], { cwd: dir, env: { ...isolatedEnv(), GITHUB_STEP_SUMMARY: summary }, encoding: 'utf8' });
		const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f) : Buffer.from('<absent>'));
		return { code: r.status, stdout: r.stdout, stderr: r.stderr, summary: read(summary), retests: read(retests) };
	};
	// A merge of one or two side branches into feat/x; edited names the side whose commit weakens an existing test.
	const mergeRepo = (sides, edited) => {
		const { dir, base } = prRepo();
		const names = [];
		for (let i = 0; i < sides; i++) {
			const name = 'side' + i;
			g(dir, 'checkout', '-q', '-b', name, base);
			put(dir, { ['src/side' + i + '.js']: 'export const s' + i + ' = ' + i + ';\n' });
			if (i === edited) put(dir, { 'tests/add.test.mjs': T0.replace('1 + 1', '1 + 2') });
			commit(dir, i === edited ? 'fix: weaken the add case on ' + name : 'feat: add ' + name);
			names.push(name);
		}
		g(dir, 'checkout', '-q', 'feat/x');
		put(dir, { 'src/own.js': 'export const own = 1;\n' });
		commit(dir, 'feat: add own');
		const m = g(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'merge', '--no-ff', '-m', 'chore: merge the sides', ...names);
		assert.equal(m.status, 0, 'the merge went in: ' + m.stdout + m.stderr);
		const parents = g(dir, 'rev-list', '--parents', '-n', '1', 'HEAD').stdout.trim().split(' ').length - 1;
		assert.equal(parents, sides + 1, 'the merge carries ' + (sides + 1) + ' parents');
		return { dir, base };
	};
	const same = (what, dir, base, code) => {
		const kit = judgeFull(KIT_PATH, dir, base, 'kit');
		const port = judgeFull(CI_PATH, dir, base, 'port');
		assert.equal(kit.code, code, what + ': scripts/test-integrity.mjs exit: ' + kit.stdout + kit.stderr);
		assert.equal(port.code, kit.code, what + ': exit code differs: ' + port.stdout + port.stderr);
		assert.equal(port.stdout, kit.stdout, what + ': stdout differs');
		assert.equal(port.stderr, kit.stderr, what + ': stderr differs');
		assert.equal(Buffer.compare(port.retests, kit.retests), 0, what + ': the --retests JSON differs byte for byte');
		assert.equal(Buffer.compare(port.summary, kit.summary), 0, what + ': the GITHUB_STEP_SUMMARY text differs byte for byte');
		return port;
	};
	const merges = [
		['a two-parent merge of a clean side', 1, -1, 0],
		['a two-parent merge whose side weakens a test', 1, 0, 1],
		['an octopus merge of two clean sides', 2, -1, 0],
		['an octopus merge whose second side weakens a test', 2, 1, 1],
	];
	for (const [what, sides, edited, code] of merges) {
		const { dir, base } = mergeRepo(sides, edited);
		const port = same(what, dir, base, code);
		if (code === 1) assert.match(port.stdout, /^FAIL {2}[0-9a-f]{7} /m, what + ': a FAIL line names the commit');
	}
	const runner = prRepo();
	put(runner.dir, { 'scripts/test-run.mjs': "console.log('run');\n" });
	commit(runner.dir, 'chore: add the test runner');
	put(runner.dir, { 'scripts/test-run.mjs': "console.log('run all');\n" });
	commit(runner.dir, 'chore: edit the test runner');
	const edited = same('a runner-file edit', runner.dir, runner.base, 0);
	assert.match(edited.stdout, /^runner: [0-9a-f]{7} /m, 'the runner edit is listed');
	assert.match(edited.retests.toString('utf8'), /"kind": "runner"/, 'the --retests file names the runner rows');
	assert.match(edited.summary.toString('utf8'), /^runner: [0-9a-f]{7} /m, 'the step summary lists the runner rows');
	const retest = prRepo();
	put(retest.dir, { 'tests/add.test.mjs': T0.replace('1 + 1', '1 + 2') });
	commit(retest.dir, 'retest: change the add case');
	const listed = same('a retest: commit', retest.dir, retest.base, 0);
	assert.match(listed.stdout, /^retest: [0-9a-f]{7} /m, 'the retest: commit is listed');
	assert.match(listed.retests.toString('utf8'), /"kind": "retest"/, 'the --retests file names the retest');
	assert.match(listed.summary.toString('utf8'), /^retest: [0-9a-f]{7} /m, 'the step summary names the retest');
});