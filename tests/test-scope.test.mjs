// The test-scope hook and the load guard: a local test run reaches only the test files of the current fix, a run in a
// folder outside the repo needs no yes only when nothing it runs is inside the repo, and a busy machine starts no run.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const require = createRequire(import.meta.url);
const HOOK = path.resolve('user/kit-hooks/test-scope.cjs');
const LOAD_GUARD = path.resolve('project/.claude/load-guard.cjs');
const SAFE_SPAWN = path.resolve('project/.claude/safe-spawn.cjs');
const TEST_RUN = path.resolve('scripts/test-run.mjs');
const hook = require(HOOK);

// A temp folder by its real name, so no short name or link sits in a path a command spells.
const tempDir = (prefix) => fs.realpathSync.native(kitTemp.makeTemp(prefix));
const slash = (p) => p.split(path.sep).join('/');
const write = (dir, rel, text) => {
	fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
	fs.writeFileSync(path.join(dir, rel), text);
};
const gitIn = (dir) => (...a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
const commit = (g, message) => { g('add', '.'); g('commit', '-qm', message); };

// A feature branch with each kind of test file: unchanged (old), changed by an earlier commit and clean (first, second),
// changed earlier and edited again without a commit (third), changed by the last commit (last), and new (dirty1 to 3).
function fixRepo(baseFiles = {}) {
	const repo = tempDir('fix-scope-');
	const g = gitIn(repo);
	g('init', '-q', '-b', 'main');
	write(repo, 'tests/old.test.mjs', 'old\n');
	for (const [rel, text] of Object.entries(baseFiles)) write(repo, rel, text);
	commit(g, 'base');
	g('switch', '-qc', 'feat/x');
	for (const name of ['first', 'second', 'third']) write(repo, `tests/${name}.test.mjs`, `${name}\n`);
	commit(g, 'earlier');
	write(repo, 'tests/last.test.mjs', 'last\n');
	commit(g, 'last');
	write(repo, 'tests/third.test.mjs', 'third, edited\n');
	for (const name of ['dirty1', 'dirty2', 'dirty3']) write(repo, `tests/${name}.test.mjs`, `${name}\n`);
	return repo;
}

// The hook's answer as on the owner's machine (no CI), with the load guard off so a busy test machine changes nothing.
function ask(cwd, command, tool = 'Bash') {
	const saved = { CI: process.env.CI, KIT_LOAD_GUARD_OFF: process.env.KIT_LOAD_GUARD_OFF };
	process.env.CI = '';
	process.env.KIT_LOAD_GUARD_OFF = '1';
	try {
		return hook.check({ tool_name: tool, tool_input: { command }, cwd });
	} finally {
		for (const [k, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	}
}
// "deny" only for the shape guard.cjs acts on: a deny that names what it holds (kitWhat).
function verdict(answer) {
	if (answer === null) return 'allow';
	return answer.kitWhat && answer.hookSpecificOutput?.permissionDecision === 'deny' ? 'deny' : `unread answer ${JSON.stringify(answer)}`;
}
// The verdict of every command, as one object, so a failure shows each wrong command at once.
const verdicts = (cwd, commands) => Object.fromEntries(commands.map((c) => [c, verdict(ask(cwd, c, /^(pwsh|powershell|cmd|\$node|Set-Location)\b/.test(c) ? 'PowerShell' : 'Bash'))]));
const all = (commands, value) => Object.fromEntries(commands.map((c) => [c, value]));

// A stand-in for the machine's load, preloaded into a child: os.cpus() counts the given busy percent whatever the wait,
// nvidia-smi answers the given readings (one line per GPU) and logs the folder it was started from, and the 3 s sample
// wait is cut short. Every other program starts as usual.
const FAKE_LOAD = `
const os = require('os');
const fs = require('fs');
const cp = require('child_process');
const cpus = os.cpus();
let samples = 0;
os.cpus = () => {
	samples++;
	const busy = Number(process.env.FAKE_CPU);
	return cpus.map(() => ({ model: 'x', speed: 1, times: { user: samples * busy * 10, nice: 0, sys: 0, idle: samples * (100 - busy) * 10, irq: 0 } }));
};
os.loadavg = () => [0, 0, 0];
const wait = global.setTimeout;
global.setTimeout = (fn, ms, ...rest) => wait(fn, ms === 3000 ? 10 : ms, ...rest);
function faked(file, args, opts) {
	const name = String(file).split(/[\\\\/]/).pop().toLowerCase().replace(/\\.exe$/, '');
	if (name === 'powershell' || name === 'ps') return { status: 0, text: 'busyproc\\n' };
	if (name !== 'nvidia-smi') return null;
	fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ cwd: (opts && opts.cwd) || '' }) + '\\n');
	const gpu = process.env.FAKE_GPU;
	if (gpu === 'absent') return { status: null, text: '', error: Object.assign(new Error('spawn nvidia-smi ENOENT'), { code: 'ENOENT' }) };
	if (gpu === 'broken') return { status: 9, text: 'NVIDIA-SMI has failed because it could not communicate with the driver 99\\n' };
	const line = (Array.isArray(args) ? args : []).join(' ');
	const rows = gpu.split(',').map((n) => (line.includes('nounits') ? n : n + ' %'));
	if (!line.includes('noheader')) rows.unshift('utilization.gpu [%]');
	return { status: 0, text: rows.join('\\n') + '\\n' };
}
const shaped = (text, opts) => (opts && opts.encoding ? text : Buffer.from(text));
const spawnSync = cp.spawnSync;
cp.spawnSync = (file, args, opts) => {
	const f = faked(file, args, opts);
	return f ? { status: f.status, signal: null, error: f.error, stdout: shaped(f.text, opts), stderr: shaped('', opts) } : spawnSync(file, args, opts);
};
const execFileSync = cp.execFileSync;
cp.execFileSync = (file, args, opts) => {
	const f = faked(file, args, opts);
	if (!f) return execFileSync(file, args, opts);
	if (f.error) throw f.error;
	if (f.status !== 0) throw Object.assign(new Error('nvidia-smi failed'), { status: f.status });
	return shaped(f.text, opts);
};
require('module').syncBuiltinESMExports();
`;

// A machine with the given load: run(args, extra) starts node with the stand-in, off CI and with the load guard on.
function machine() {
	const dir = tempDir('fake-load-');
	const fake = path.join(dir, 'fake-load.cjs');
	const log = path.join(dir, 'nvidia.log');
	fs.writeFileSync(fake, FAKE_LOAD);
	const run = (args, { cpu = 0, gpu = '0', env = {}, cwd = dir } = {}) => {
		fs.rmSync(log, { force: true });
		const full = { ...process.env, CI: '', FAKE_CPU: String(cpu), FAKE_GPU: gpu, FAKE_LOG: log, NODE_OPTIONS: `--require "${slash(fake)}"` };
		delete full.KIT_LOAD_GUARD_OFF;
		delete full.LOAD_GUARD_MAX;
		delete full.NODE_TEST_CONTEXT;
		const r = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: { ...full, ...env }, timeout: 60000 });
		const asked = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
		return { status: r.status, stdout: r.stdout, text: `${r.stdout}${r.stderr}`, asked };
	};
	return { dir, run };
}

// why: guards the owner's rule that CI runs the whole suite: ten spellings ran a wide set locally with no yes (K355).
test('K355 bypass: ten spellings of a whole-suite or over-cap run wait for the owner', () => {
	const repo = fixRepo();
	const bypasses = [
		'eval "node --test"',
		'echo "$(node --test)"',
		'echo `node --test`',
		'timeout 600 node --test',
		'cmd /c "node --test"',
		'pwsh -c "npm test"',
		'if true; then node --test; fi',
		'find tests -name "*.test.mjs" -exec node --test {} +',
		'pnpm dlx vitest run',
		'node --test tests/dirty1.test.mjs && node --test tests/dirty2.test.mjs && node --test tests/dirty3.test.mjs',
	];
	assert.deepEqual(verdicts(repo, bypasses), all(bypasses, 'deny'));
	// Text that names a run, and a wrapped run of one file of the fix, are no wide run.
	const harmless = ['git status', 'echo "run node --test after the push"', "echo '$(node --test)'", 'git commit -m "node --test spelling"',
		'grep -n "npm test" README.md', 'find tests -name "*.test.mjs"', 'cmd /c dir', 'pwsh -c "Get-ChildItem tests"', 'pnpm dlx prettier --check .',
		'if true; then git status; fi', 'timeout 600 node --test tests/dirty1.test.mjs'];
	assert.deepEqual(verdicts(repo, harmless), all(harmless, 'allow'));
});

// why: guards the owner's rule to run only the changed test per fix: a long branch let 22 files through (K355).
test('K355 repeat: per-fix scope holds at most 2 test files of the current fix, the same on every call', () => {
	const repo = fixRepo();
	const allowed = [
		'node --test tests/dirty1.test.mjs',
		'node --test tests/dirty1.test.mjs tests/dirty2.test.mjs',
		'node --test tests/last.test.mjs',
		'node --test tests/third.test.mjs',
		'node --test --test-name-pattern="one row" tests/first.test.mjs',
		// A file outside the fix runs as one named test, so a red in CI is reproduced with no ask.
		'node --test --test-name-pattern=one tests/old.test.mjs',
	];
	const held = [
		'node --test tests/dirty1.test.mjs tests/dirty2.test.mjs tests/dirty3.test.mjs',
		'node --test tests/first.test.mjs',
		'node --test tests/dirty1.test.mjs tests/first.test.mjs',
		'node --test --test-name-pattern=one tests/first.test.mjs tests/second.test.mjs',
		'node --test tests/old.test.mjs',
		'node --test tests/dirty*.test.mjs',
		'node --test --test-name-pattern=one',
	];
	const expected = { ...all(allowed, 'allow'), ...all(held, 'deny') };
	assert.deepEqual(verdicts(repo, [...allowed, ...held]), expected, 'first call');
	assert.deepEqual(verdicts(repo, [...allowed, ...held]), expected, 'second call');
	const three = held[0];
	assert.deepEqual(ask(repo, three), ask(repo, three), 'the same held call gets the same answer');
});

// why: guards the owner's cost guard: a run the hook cannot resolve gets no pass as harmless or outside (K355).
test('K355 fail-closed: a run through a variable program or a path that cannot be resolved is held', () => {
	const repo = fixRepo();
	const outside = tempDir('fix-outside-');
	write(outside, 'probe.test.mjs', 'p\n');
	const gone = tempDir('fix-gone-');
	fs.symlinkSync(gone, path.join(outside, 'dangling'), 'junction');
	fs.rmSync(gone, { recursive: true, force: true });
	const held = [
		'N=node; $N --test',
		'${NODE:-node} --test',
		'$node = "node"; & $node --test',
		`cd "${slash(outside)}" && node --test missing.test.mjs`,
		`cd "${slash(outside)}" && node --test dangling/x.test.mjs`,
		'cd "$SCRATCH" && node --test probe.test.mjs',
	];
	assert.deepEqual(verdicts(repo, held), all(held, 'deny'));
	const harmless = ['N=git; $N status', '$HOME/bin/tool --help', '$EDITOR notes.txt'];
	assert.deepEqual(verdicts(repo, harmless), all(harmless, 'allow'));
});

// why: guards the owner's pick to fold the scratch-folder hold into this build, with no door into the repo (K414).
test('K414: a run is outside scratch only when its folder and every target resolve outside the repo', () => {
	const repo = fixRepo();
	const outside = tempDir('scratch-');
	write(outside, 'probe.test.mjs', 'p\n');
	write(outside, 'more.test.mjs', 'm\n');
	// A link outside that points into the repo (a junction on Windows).
	fs.symlinkSync(path.join(repo, 'tests'), path.join(outside, 'into'), 'junction');
	const o = slash(outside);
	const r = slash(repo);
	const scratch = [
		`cd "${o}" && node --test probe.test.mjs`,
		`cd "${o}" && node --test probe.test.mjs more.test.mjs`,
		`Set-Location "${o}"; node --test probe.test.mjs`,
	];
	assert.deepEqual(verdicts(repo, scratch), all(scratch, 'allow'));
	const held = [
		`cd "${o}" && node --test "${r}/tests/old.test.mjs"`,
		`cd "${o}" && node --test into/old.test.mjs`,
		`cd "${o}/into" && node --test old.test.mjs`,
		`cd "${o}" && node --test probe.test.mjs into/old.test.mjs`,
		`cd "${o}" && node --test into/`,
		`node --test "${o}/probe.test.mjs"`,
		`cd "${o}" && node --test`,
		`cd "${o}" && node --test probe.test.mjs && cd "${r}" && node --test tests/old.test.mjs`,
	];
	assert.deepEqual(verdicts(repo, held), all(held, 'deny'));
});

// why: guards the owner's approved list add: a verify run in a release-tag clone asked three times (K264).
test('K264: a verify run in a clone at a release tag needs no yes, from the project or from the clone', () => {
	const release = tempDir('release-src-');
	const s = gitIn(release);
	s('init', '-q', '-b', 'main');
	for (const name of ['a', 'b', 'c']) write(release, `tests/${name}.test.mjs`, `${name}\n`);
	commit(s, 'release');
	s('tag', 'v1.0.0');
	const clone = path.join(tempDir('release-copy-'), 'clone');
	spawnSync('git', ['clone', '-q', release, clone], { encoding: 'utf8' });
	gitIn(clone)('checkout', '-q', '--detach', 'v1.0.0');
	const project = fixRepo();
	const run = 'node --test --test-concurrency=4 --test-reporter=spec --test-reporter-destination=../named-tests.txt tests/a.test.mjs tests/b.test.mjs tests/c.test.mjs';
	const fromProject = [`cd "${slash(clone)}" && ${run}`, `Set-Location "${slash(clone)}"; ${run}`];
	assert.deepEqual(verdicts(project, fromProject), all(fromProject, 'allow'), 'the folder change is in the same command');
	// The 2-file cap is for a fix on a branch, not for a verify run on the tag.
	assert.deepEqual(verdicts(clone, [run]), all([run], 'allow'), 'from inside the clone');
	const reachingBack = `cd "${slash(clone)}" && node --test "${slash(project)}/tests/old.test.mjs"`;
	assert.deepEqual(verdicts(project, [reachingBack]), all([reachingBack], 'deny'), 'a target back in the project');
});

// why: guards the owner's machine load rule: hold above 40% CPU or at 50% GPU or more (K291).
test('K291: the load guard holds above 40% CPU or at 50% GPU or more, and passes a machine with no GPU', () => {
	const m = machine();
	const cases = {
		'cpu 10, gpu 49': { cpu: 10, gpu: '49', held: null },
		'cpu 40, gpu 0': { cpu: 40, gpu: '0', held: null },
		'cpu 41, gpu 0': { cpu: 41, gpu: '0', held: /CPU/ },
		'cpu 10, gpu 50': { cpu: 10, gpu: '50', held: /GPU/ },
		'the second of two GPUs busy': { cpu: 10, gpu: '10,80', held: /GPU/ },
		'no nvidia-smi': { cpu: 10, gpu: 'absent', held: null },
		'nvidia-smi fails': { cpu: 10, gpu: 'broken', held: null },
		'no GPU does not hide a busy CPU': { cpu: 90, gpu: 'absent', held: /CPU/ },
		'KIT_LOAD_GUARD_OFF=1': { cpu: 90, gpu: '90', env: { KIT_LOAD_GUARD_OFF: '1' }, held: null },
	};
	for (const [name, c] of Object.entries(cases)) {
		const r = m.run([LOAD_GUARD], c);
		assert.equal(r.status, c.held ? 1 : 0, `${name}: exit ${r.status}, ${r.text}`);
		if (c.held) assert.match(r.text, c.held, name);
	}
	const forced = m.run([LOAD_GUARD, '--force'], { cpu: 90, gpu: '90' });
	assert.equal(forced.status, 0, `--force: ${forced.text}`);
	const asked = m.run([LOAD_GUARD], { cpu: 10, gpu: '0' }).asked;
	assert.ok(asked.length > 0, 'the guard never asked nvidia-smi');
	// The safe launch: from the folder node is in, so no program left in a project runs in its place.
	assert.deepEqual([...new Set(asked.map((a) => a.cwd))], [path.dirname(process.execPath)]);
});

// why: guards the owner's machine load rule on the guarded test runner, which a hook cannot see inside (K291).
test('K291: test-run starts no test on a busy machine, unless the guard is off, in CI or only picking', () => {
	const m = machine();
	const dir = tempDir('run-load-');
	gitIn(dir)('init', '-q', '-b', 'main');
	const mark = path.join(dir, 'ran.txt');
	write(dir, 'tests/mark.test.mjs', `import { test } from 'node:test';\nimport fs from 'node:fs';\ntest('mark', () => fs.writeFileSync(${JSON.stringify(mark)}, 'x'));\n`);
	const go = (load, args = ['tests/mark.test.mjs']) => {
		fs.rmSync(mark, { force: true });
		const r = m.run([TEST_RUN, '--shards', '1', ...args], { cwd: dir, ...load });
		return { ...r, ran: fs.existsSync(mark) };
	};
	for (const [name, load, shown] of [['GPU busy', { cpu: 5, gpu: '90' }, /GPU/], ['CPU busy', { cpu: 90, gpu: '0' }, /CPU/]]) {
		const r = go(load);
		assert.notEqual(r.status, 0, `${name}: ${r.text}`);
		assert.equal(r.ran, false, `${name}: the test ran`);
		assert.match(r.text, shown, name);
	}
	for (const [name, load] of [['quiet', { cpu: 5, gpu: '0' }], ['guard off', { cpu: 90, gpu: '90', env: { KIT_LOAD_GUARD_OFF: '1' } }], ['CI', { cpu: 90, gpu: '90', env: { CI: 'true' } }]]) {
		const r = go(load);
		assert.equal(r.status, 0, `${name}: ${r.text}`);
		assert.equal(r.ran, true, `${name}: the test did not run`);
	}
	const pick = go({ cpu: 90, gpu: '90' }, ['--changed', '--pick']);
	assert.equal(pick.status, 0, `--pick runs no test, so it is never held: ${pick.text}`);
	assert.deepEqual(pick.asked, [], '--pick samples no load');
});

// why: guards the owner's machine load rule on every local test run the hook reads (K291).
test('K291: the test-scope hook holds an allowed local run while the machine is busy', () => {
	const m = machine();
	// The load guard sits where an installed project has it.
	const repo = fixRepo({ '.claude/load-guard.cjs': fs.readFileSync(LOAD_GUARD, 'utf8'), '.claude/safe-spawn.cjs': fs.readFileSync(SAFE_SPAWN, 'utf8') });
	const caller = path.join(m.dir, 'call-hook.cjs');
	fs.writeFileSync(caller, 'process.stdout.write(JSON.stringify(require(process.argv[2]).check(JSON.parse(process.argv[3]))));\n');
	const go = (command, load) => {
		const input = { tool_name: 'Bash', tool_input: { command }, cwd: repo };
		const r = m.run([caller, HOOK, JSON.stringify(input)], { cwd: repo, ...load, env: { CLAUDE_PROJECT_DIR: repo, ...load.env } });
		assert.equal(r.status, 0, `the hook call failed: ${r.text}`);
		return { answer: JSON.parse(r.stdout), asked: r.asked };
	};
	const one = 'node --test tests/dirty1.test.mjs';
	for (const [name, load, shown] of [['GPU busy', { cpu: 5, gpu: '90' }, /GPU/], ['CPU busy', { cpu: 90, gpu: '0' }, /CPU/]]) {
		const { answer } = go(one, load);
		assert.equal(verdict(answer), 'deny', name);
		assert.match(answer.hookSpecificOutput.permissionDecisionReason, shown, name);
	}
	for (const [name, load] of [['quiet', { cpu: 5, gpu: '0' }], ['guard off', { cpu: 90, gpu: '90', env: { KIT_LOAD_GUARD_OFF: '1' } }], ['CI', { cpu: 90, gpu: '90', env: { CI: 'true' } }]]) {
		assert.equal(go(one, load).answer, null, name);
	}
	for (const command of ['git status', 'node scripts/test-run.mjs --changed --pick']) {
		const r = go(command, { cpu: 90, gpu: '90' });
		assert.equal(r.answer, null, command);
		assert.deepEqual(r.asked, [], `${command}: no load is sampled for a call that runs no test`);
	}
});

// why: catches a whole-suite run hidden in an encoded PowerShell command passing with no yes.
test('F1: an encoded PowerShell command that runs the whole suite is held', () => {
	const repo = fixRepo();
	const encoded = Buffer.from('node --test', 'utf16le').toString('base64');
	const held = [
		`powershell -NoProfile -EncodedCommand ${encoded}`,
		`pwsh -enc ${encoded}`,
		`powershell -ec ${encoded}`,
		`powershell -NoProfile -en ${encoded}`,
		`powershell -NoProfile -enco ${encoded}`,
		`pwsh /enc ${encoded}`,
	];
	assert.deepEqual(verdicts(repo, held), all(held, 'deny'));
});

// why: catches a whole-suite run passing because the cmd switch is glued to its quoted command.
test('F2: a cmd switch glued to its quoted command is still read', () => {
	const repo = fixRepo();
	const held = ['cmd /c"node --test"', 'cmd /k"node --test"'];
	const harmless = ['cmd /c"echo ok"'];
	assert.deepEqual(verdicts(repo, [...held, ...harmless]), { ...all(held, 'deny'), ...all(harmless, 'allow') });
});

// why: catches a whole-suite run passing because a package manager's exec verb starts node.
test('F3: node --test started through a package manager exec verb is held', () => {
	const repo = fixRepo();
	const held = [
		'pnpm dlx node --test',
		'pnpm exec node --test',
		'npm exec node --test',
		'yarn exec node --test',
		'npm exec node -- --test',
		'bun x node --test',
	];
	const harmless = ['npm exec node -- -e "console.log(1)"'];
	assert.deepEqual(verdicts(repo, [...held, ...harmless]), { ...all(held, 'deny'), ...all(harmless, 'allow') });
});

// why: catches a whole-suite run passing because an exported variable holds it for eval.
test('F4: eval of an exported variable that holds a test run is held', () => {
	const repo = fixRepo();
	const held = ['export CMD="node --test"; eval "$CMD"'];
	const harmless = ['$EDITOR notes.txt', 'N=git; $N status'];
	assert.deepEqual(verdicts(repo, [...held, ...harmless]), { ...all(held, 'deny'), ...all(harmless, 'allow') });
});

// why: catches a shell running text a substitution prints, which the hook cannot read.
test('F5: eval or a shell -c of an unresolved substitution is held', () => {
	const repo = fixRepo();
	const held = ['eval "$(echo node --test)"', 'bash -c "$(echo node --test)"', 'eval "`echo node --test`"'];
	assert.deepEqual(verdicts(repo, held), all(held, 'deny'));
});

// why: catches a whole-suite run passing because a Windows cmd variable spells the program.
test('F6: a run through a cmd variable, expanded or unresolved, is held', () => {
	const repo = fixRepo();
	const held = [
		'set CMD=node --test&& cmd /c %CMD%',
		'cmd /v:on /c "set CMD=node --test&& !CMD!"',
		'cmd /c "set CMD=node --test&& call %CMD%"',
		'cmd /c %UNSET_RUNNER%',
	];
	assert.deepEqual(verdicts(repo, held), all(held, 'deny'));
});

// why: catches a whole-suite run passing because inline node code starts the test runner.
test('F7: inline node code that starts a test runner is held', () => {
	const repo = fixRepo();
	const held = [
		'node -e "require(\'node:child_process\').spawnSync(process.execPath,[\'--test\'],{stdio:\'inherit\'})"',
		'node --eval "require(\'child_process\').execSync(\'node --test\')"',
		'node -e "require(\'child_process\').execSync(\'npm test\')"',
		'node -e "require(\'child_process\').execSync(\'pnpm test\')"',
	];
	const harmless = ['node -e "console.log(1)"'];
	assert.deepEqual(verdicts(repo, [...held, ...harmless]), { ...all(held, 'deny'), ...all(harmless, 'allow') });
});

// why: catches test files run as plain node scripts slipping past the per-fix scope and cap.
test('F8: a test file run by node without --test counts against the fix scope and cap', () => {
	const repo = fixRepo();
	const held = [
		'node tests/old.test.mjs',
		'node tests/dirty1.test.mjs; node tests/dirty2.test.mjs; node tests/dirty3.test.mjs',
		'node --test-reporter spec tests/old.test.mjs',
		'node --redirect-warnings nul tests/old.test.mjs',
		'node -r tests/old.test.mjs',
	];
	const harmless = ['node tests/dirty1.test.mjs', 'node scripts/helper.js', 'node -r tests/dirty1.test.mjs'];
	assert.deepEqual(verdicts(repo, [...held, ...harmless]), { ...all(held, 'deny'), ...all(harmless, 'allow') });
});

// why: catches any tag made locally opening the whole suite as if it were a release.
test('F9: a detached HEAD on a tag no remote holds is no verify run', () => {
	const detached = (dir, tag) => {
		const g = gitIn(dir);
		g('tag', tag);
		g('checkout', '-q', '--detach', tag);
		assert.notEqual(g('symbolic-ref', '-q', 'HEAD').status, 0, `${tag}: HEAD is not detached`);
		assert.equal(g('describe', '--exact-match', '--tags', 'HEAD').stdout.trim(), tag, `${tag}: HEAD is not on the tag`);
		return dir;
	};
	const source = () => {
		const dir = tempDir('local-tag-');
		const g = gitIn(dir);
		g('init', '-q', '-b', 'main');
		write(dir, 'tests/a.test.mjs', 'a\n');
		commit(g, 'base');
		return dir;
	};
	// A clone whose origin never had the tag: it is made only after the clone.
	const clone = path.join(tempDir('local-tag-copy-'), 'clone');
	spawnSync('git', ['clone', '-q', source(), clone], { encoding: 'utf8' });
	const cases = {
		'no remote, a version tag': detached(source(), 'v1.0.0'),
		'no remote, another tag': detached(source(), 'not-a-release'),
		'a tag origin does not hold': detached(clone, 'v9.9.9'),
	};
	const got = Object.fromEntries(Object.entries(cases).map(([name, dir]) => [name, verdict(ask(dir, 'node --test'))]));
	assert.deepEqual(got, {
		'no remote, a version tag': 'allow',
		'no remote, another tag': 'deny',
		'a tag origin does not hold': 'deny',
	});
});

// why: catches an output file after a redirection being counted as a second test file.
test('F13: a redirection target is not read as a test file', () => {
	const repo = fixRepo();
	const harmless = ['node --test tests/dirty1.test.mjs > out.txt'];
	assert.deepEqual(verdicts(repo, harmless), all(harmless, 'allow'));
});

// why: guards rule:test-and-review-cadence (trailing flags, subshell cd, escaped quotes, variable flags, node --run, npm it, and outside cwd escapes)
test('test-scope blocks trailing -p, subshell cd, escaped quotes, variable flags, node --run test, npm it, and outside cwd reaching the repo', () => {
	const repo = fixRepo();
	const outside = tempDir('s15-out-');
	write(outside, 'probe.test.mjs', 'probe\n');
	const r = slash(repo);
	const o = slash(outside);
	const held = [
		'node tests/old.test.mjs -p x',
		'node scripts/test-run.mjs -p',
		`(cd "${o}"); node --test "${o}/probe.test.mjs"`,
		`(cd "${o}" && echo ok) && node --test "${o}/probe.test.mjs"`,
		'echo \\" && node --test',
		'echo "a\\\\" && node --test',
		'F=--test; node $F',
		'node $UNSET_FLAG',
		'node --run test',
		'node --run=test:unit',
		'npm it',
		'npm cit',
		'npm install-test',
	];
	assert.deepEqual(verdicts(repo, held), all(held, 'deny'));
	const harmless = ['node scripts/helper.js -p out', 'node scripts/helper.js "$MSG"'];
	assert.deepEqual(verdicts(repo, harmless), all(harmless, 'allow'));
	assert.equal(verdict(ask(outside, `cd "${r}" && npm test`)), 'deny', 'outside cwd cd into repo npm test');
	assert.equal(verdict(ask(outside, `node --test "${r}/tests/old.test.mjs"`)), 'deny', 'outside cwd targeting repo test');
});

// why: guards rule:test-and-review-cadence (outside scratch imports and hard links, moved or partial release tags, and nested branch repos)
test('test-scope blocks outside scratch importing or hard-linking repo tests, moved tags, and nested branch repos inside a tag clone', () => {
	const repo = fixRepo();
	const r = slash(repo);
	const outDir = tempDir('s16-out-');
	const o = slash(outDir);
	write(outDir, 'abs-imp.test.mjs', `import '${r}/tests/old.test.mjs';\n`);
	const relToRepo = slash(path.relative(outDir, path.join(repo, 'tests', 'old.test.mjs')));
	write(outDir, 'rel-imp.test.mjs', `const t = require('${relToRepo}');\n`);
	fs.linkSync(path.join(repo, 'tests', 'old.test.mjs'), path.join(outDir, 'hard.test.mjs'));
	write(outDir, 'clean.test.mjs', 'import { test } from "node:test";\ntest("c", () => {});\n');
	assert.equal(verdict(ask(repo, `cd "${o}" && node --test clean.test.mjs`)), 'allow', 'control: clean outside scratch test passes');
	for (const f of ['abs-imp.test.mjs', 'rel-imp.test.mjs', 'hard.test.mjs']) {
		assert.equal(verdict(ask(repo, `cd "${o}" && node --test ${f}`)), 'deny', `outside scratch ${f} reaches repo test`);
	}

	// Moved tag & partial remote tag: annotated tag moved past origin/remote or second remote lacking tag.
	const origin = tempDir('s16-origin-');
	const go = gitIn(origin);
	go('init', '-q', '-b', 'main');
	write(origin, 'tests/a.test.mjs', 'a\n');
	commit(go, 'v1');
	go('tag', '-a', 'v1.0.0', '-m', 'release');
	const localUp = path.join(tempDir('s16-up-'), 'up');
	assert.equal(spawnSync('git', ['clone', '-q', origin, localUp], { encoding: 'utf8' }).status, 0);
	const gl = gitIn(localUp);
	write(localUp, 'tests/b.test.mjs', 'b\n');
	commit(gl, 'unpushed');
	gl('tag', '-af', 'v1.0.0', '-m', 'moved');
	const movedClone = path.join(tempDir('s16-moved-'), 'clone');
	assert.equal(spawnSync('git', ['clone', '-q', localUp, movedClone], { encoding: 'utf8' }).status, 0);
	gitIn(movedClone)('checkout', '-q', '--detach', 'v1.0.0');
	assert.equal(verdict(ask(movedClone, 'node --test')), 'deny', 'locally moved tag must not verify as release');

	const partial = path.join(tempDir('s16-partial-'), 'clone');
	assert.equal(spawnSync('git', ['clone', '-q', origin, partial], { encoding: 'utf8' }).status, 0);
	const mirror = tempDir('s16-extra-');
	const gm = gitIn(mirror);
	gm('init', '-q', '--bare', '-b', 'main');
	const gp = gitIn(partial);
	gp('remote', 'add', 'second', mirror);
	gp('checkout', '-q', '--detach', 'v1.0.0');
	assert.equal(verdict(ask(partial, 'node --test')), 'deny', 'release tag absent from second remote must fail');

	// Clean tag clone works; adding a nested branch repo inside it must deny.
	const cleanTag = path.join(tempDir('s16-clean-'), 'clone');
	assert.equal(spawnSync('git', ['clone', '-q', origin, cleanTag], { encoding: 'utf8' }).status, 0);
	gitIn(cleanTag)('checkout', '-q', '--detach', 'v1.0.0');
	assert.equal(verdict(ask(cleanTag, 'node --test')), 'allow', 'control: clean release-tag clone allows verify run');
	const nested = path.join(cleanTag, 'nested');
	const gn = gitIn(nested);
	fs.mkdirSync(nested, { recursive: true });
	gn('init', '-q', '-b', 'main');
	write(nested, 'tests/n.test.mjs', 'n\n');
	commit(gn, 'branch');
	assert.equal(verdict(ask(cleanTag, 'node --test nested/tests/n.test.mjs')), 'deny', 'nested branch repo inside tag clone denied');
});

// why: catches test-run with KIT_ONLY set and a failing map pass, or a leaked temp folder (U4 exit)
test('test-run with KIT_ONLY set and a failing map pass, or a leaked temp folder', () => {
	const dir = tempDir('run-map-fail-');
	const g = gitIn(dir);
	g('init', '-q', '-b', 'main');
	write(dir, 'tests/bad.test.mjs', "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('bad', () => { assert.equal(1, 2); });\n");
	commit(g, 'base');
	write(dir, 'only.json', '[]');
	const r = spawnSync(process.execPath, [TEST_RUN, '--map', '--shards', '1', 'tests/bad.test.mjs'], { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '1', KIT_LOAD_GUARD_OFF: '1', KIT_ONLY: path.join(dir, 'only.json') } });
	assert.equal(r.status, 1, r.stdout + r.stderr);
	assert.match(r.stdout, /test-run: map not written: a shard failed/);
	assert.doesNotMatch(r.stdout, /test-run: map of /);
	assert.equal(fs.existsSync(path.join(dir, 'tests', '.map.json')), false, 'a failed pass leaves no map');
});

// why: catches test-run on a Node 22 multi-file shard failure (U4 the)
test('test-run on a Node 22 multi-file shard failure', async () => {
	const { pathToFileURL } = await import('node:url');
	const mod = await import(pathToFileURL(TEST_RUN).href);
	assert.equal(typeof mod.failedFilesOf, 'function', 'test-run exports failedFilesOf');
	const tap = (base) => [
		'TAP version 13',
		'not ok 1 - fails in b',
		'  ---',
		'  duration_ms: 1.5',
		"  failureType: 'testCodeFailure'",
		"  code: 'ERR_ASSERTION'",
		'  stack: |-',
		`    TestContext.<anonymous> (${base}/tests/b.test.mjs:12:5)`,
		'    Test.runInAsyncScope (node:internal/test_runner/test:1:1)',
		'  ...',
		'ok 2 - passes in c',
		'  ---',
		'  duration_ms: 0.4',
		'  ...',
		'not ok 3 - fails in a',
		'  ---',
		'  duration_ms: 2.5',
		"  failureType: 'testCodeFailure'",
		'  stack: |-',
		`    TestContext.<anonymous> (${base}/tests/a.test.mjs:3:1)`,
		`    Module._load (${base}/node_modules/dep/index.js:9:9)`,
		'  ...',
		'1..3',
	].join('\n');
	assert.deepEqual(mod.failedFilesOf(tap('file:///C:/repo'), 'C:/repo'), ['tests/a.test.mjs', 'tests/b.test.mjs']);
	assert.deepEqual(mod.failedFilesOf(tap('file:///home/x/repo'), '/home/x/repo'), ['tests/a.test.mjs', 'tests/b.test.mjs']);
	assert.deepEqual(mod.failedFilesOf('TAP version 13\nok 1 - fine\n  ---\n  duration_ms: 1\n  ...\n1..1\n', 'C:/repo'), []);
});

// why: catches test-scope measure mode with 2 files and budget 300 (U4 allowed)
test('test-scope measure mode with 2 files and budget 300', () => {
	const repo = fixRepo();
	const m = 'node scripts/test-run.mjs --measure';
	assert.equal(verdict(ask(repo, 'node --test tests/old.test.mjs')), 'deny', 'control: an ordinary run of an unchanged file is held');
	assert.deepEqual(verdicts(repo, [
		`${m} --files tests/old.test.mjs tests/first.test.mjs --budget 300`,
		`${m} --files tests/first.test.mjs --budget 300`,
		`${m} --budget 300 --files tests/first.test.mjs tests/old.test.mjs`,
	]), all([
		`${m} --files tests/old.test.mjs tests/first.test.mjs --budget 300`,
		`${m} --files tests/first.test.mjs --budget 300`,
		`${m} --budget 300 --files tests/first.test.mjs tests/old.test.mjs`,
	], 'allow'));
	const denied = [
		`${m} --files tests/old.test.mjs tests/first.test.mjs tests/second.test.mjs --budget 300`,
		`${m} --files tests/old.test.mjs tests/first.test.mjs --budget 301`,
	];
	assert.deepEqual(verdicts(repo, denied), all(denied, 'deny'));
});

// why: catches test-scope on win32 given `/c/Users/x` (U4 read)
test('test-scope on win32 given `/c/Users/x`', () => {
	assert.equal(typeof hook.gitBashPath, 'function', 'the hook exports gitBashPath');
	const win = (p) => hook.gitBashPath(p, 'win32');
	assert.deepEqual(['/c/Users/x', '/C/Users/x', '/c', '/c/'].map(win), ['C:/Users/x', 'C:/Users/x', 'C:/', 'C:/']);
	assert.deepEqual(['C:/Users/x', '/cc/x', '/tmp/x', 'src/a.mjs', ''].map(win), ['C:/Users/x', '/cc/x', '/tmp/x', 'src/a.mjs', '']);
	for (const platform of ['linux', 'darwin']) assert.equal(hook.gitBashPath('/c/Users/x', platform), '/c/Users/x', platform);
});

// why: catches bypass: test-scope measure mode with `--budget=301` and a third file through a glob (U4 still)
test('bypass: test-scope measure mode with `--budget=301` and a third file through a glob', () => {
	const repo = fixRepo();
	const m = 'node scripts/test-run.mjs --measure';
	const bypasses = [
		`${m} --files tests/old.test.mjs tests/first.test.mjs --budget=301`,
		`${m} --files tests/old.test.mjs tests/first.test.mjs tests/*.test.mjs --budget 300`,
		`${m} --files tests/{old,first,second}.test.mjs --budget 300`,
	];
	assert.deepEqual(verdicts(repo, bypasses), all(bypasses, 'deny'));
	const controls = [
		`${m} --files tests/old.test.mjs tests/first.test.mjs --budget=300`,
		`${m} --files=tests/old.test.mjs --budget 300`,
	];
	assert.deepEqual(verdicts(repo, controls), all(controls, 'allow'));
});

// why: catches test-run --measure with 3 files, with --budget 301 or with no --files (U4 exit)
test('test-run --measure with 3 files, with --budget 301 or with no --files', () => {
	const dir = tempDir('run-measure-');
	const g = gitIn(dir);
	g('init', '-q', '-b', 'main');
	for (const n of ['a', 'b', 'c']) write(dir, `tests/${n}.test.mjs`, "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('ok', () => { assert.equal(true, true); });\n");
	commit(g, 'base');
	const go = (...args) => spawnSync(process.execPath, [TEST_RUN, '--measure', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '1', KIT_LOAD_GUARD_OFF: '1' } });
	const refused = {
		'3 files': go('--files', 'tests/a.test.mjs', 'tests/b.test.mjs', 'tests/c.test.mjs', '--budget', '300'),
		'budget 301': go('--files', 'tests/a.test.mjs', 'tests/b.test.mjs', '--budget', '301'),
		'no --files': go('--budget', '300'),
	};
	for (const [what, r] of Object.entries(refused)) {
		assert.equal(r.status, 2, `${what}: ${r.stdout}${r.stderr}`);
		assert.doesNotMatch(r.stdout, /measure/, `${what}: nothing ran`);
	}
	const ok = go('--files', 'tests/a.test.mjs', 'tests/b.test.mjs', '--budget', '300');
	assert.equal(ok.status, 0, ok.stdout + ok.stderr);
	assert.match(ok.stdout, /test-run: measure tests\/a\.test\.mjs: [\d.]+ s/);
	assert.match(ok.stdout, /test-run: measure tests\/b\.test\.mjs: [\d.]+ s/);
	assert.doesNotMatch(ok.stdout, /c\.test\.mjs/, 'the third file in the folder is not run');
});

// why: catches failedFilesOf given a failing frame in a test file under node_modules (U4c not)
// planted: {"file":"scripts/test-run.mjs","was":"rel.split('/').includes('node_modules')","to":"false"}
test('failedFilesOf given a failing frame in a test file under node_modules', async () => {
	const { pathToFileURL } = await import('node:url');
	const mod = await import(pathToFileURL(TEST_RUN).href);
	assert.equal(typeof mod.failedFilesOf, 'function', 'failedFilesOf exists');
	const tap = (...frames) => [
		'TAP version 13',
		'not ok 1 - fails',
		'  ---',
		'  duration_ms: 1.5',
		'  stack: |-',
		...frames.map((f) => `    Fn (${f})`),
		'  ...',
		'1..1',
	].join('\n');
	const DEP = 'file:///C:/repo/node_modules/dep/x.test.js:3:3';
	assert.deepEqual(mod.failedFilesOf(tap(DEP, 'file:///C:/repo/tests/a.test.mjs:1:1'), 'C:/repo'), ['tests/a.test.mjs']);
	// Control: a frame in another test file of the repo is named too.
	assert.deepEqual(mod.failedFilesOf(tap(DEP, 'file:///C:/repo/tests/a.test.mjs:1:1', 'file:///C:/repo/tests/b.test.mjs:2:2'), 'C:/repo'), ['tests/a.test.mjs', 'tests/b.test.mjs']);
});

// why: catches test-run --measure runs its file with KIT_MAP_OFF 1 and the outer KIT_ONLY, KIT_SHARD and NODE_TEST_CONTEXT removed (U4c B3-5)
// planted: {"file":"scripts/test-run.mjs","was":"{ ...base, KIT_MAP_OFF: '1'","to":"{ ...base"}
test('test-run --measure runs its file with KIT_MAP_OFF 1 and the outer KIT_ONLY, KIT_SHARD and NODE_TEST_CONTEXT removed', () => {
	const dir = tempDir('run-measure-env-');
	const g = gitIn(dir);
	g('init', '-q', '-b', 'main');
	write(dir, 'tests/env.test.mjs', "import { test } from 'node:test';\nimport fs from 'node:fs';\ntest('env', () => {\n\tconst keys = ['KIT_MAP_OFF', 'KIT_ONLY', 'KIT_SHARD', 'NODE_TEST_CONTEXT', 'KIT_MAP_DIR'];\n\tfs.writeFileSync(process.env.ENV_OUT, JSON.stringify(Object.fromEntries(keys.map((k) => [k, process.env[k]]))));\n});\n");
	commit(g, 'base');
	const ENV_OUT = path.join(tempDir('run-measure-out-'), 'env.json');
	const r = spawnSync(process.execPath, [TEST_RUN, '--measure', '--files', 'tests/env.test.mjs', '--budget', '60'], {
		cwd: dir, encoding: 'utf8',
		env: { ...process.env, CI: '1', KIT_LOAD_GUARD_OFF: '1', ENV_OUT, KIT_ONLY: 'x.json', KIT_SHARD: '1/2', KIT_MAP_DIR: '/nowhere' },
	});
	assert.equal(r.status, 0, r.stdout + r.stderr);
	const seen = JSON.parse(fs.readFileSync(ENV_OUT, 'utf8'));
	assert.equal(seen.KIT_MAP_OFF, '1');
	// NODE_TEST_CONTEXT is not asserted: node --test sets it on its own child, so the file always sees it.
	for (const k of ['KIT_ONLY', 'KIT_SHARD', 'KIT_MAP_DIR']) assert.equal(seen[k], undefined, `${k} leaked into the measured file`);
});

// why: catches test-scope with the platform set to win32, given a Git Bash test path in node --test (U4c the)
// planted: {"file":"user/kit-hooks/test-scope.cjs","was":".map((a) => gitBashPath(a, process.platform))","to":""}
test('test-scope with the platform set to win32, given a Git Bash test path in node --test', () => {
	const real = Object.getOwnPropertyDescriptor(process, 'platform');
	const as = (value) => Object.defineProperty(process, 'platform', { ...real, value });
	try {
		as('win32');
		assert.deepEqual(hook.testRun(['node', '--test', '/c/repo/tests/a.test.mjs']).files, ['C:/repo/tests/a.test.mjs']);
		// Control: on linux the path stays as written.
		as('linux');
		assert.deepEqual(hook.testRun(['node', '--test', '/c/repo/tests/a.test.mjs']).files, ['/c/repo/tests/a.test.mjs']);
	} finally {
		Object.defineProperty(process, 'platform', real);
	}
});

// why: catches bypass: test-scope measure mode with an extglob such as @(a|b|c) or !(x) in --files (U4d refused)
test('bypass: test-scope measure mode with an extglob such as @(a|b|c) or !(x) in --files', () => {
	const repo = fixRepo();
	const m = 'node scripts/test-run.mjs --measure';
	const bypasses = [
		`${m} --files "tests/@(old|first|second).test.mjs" --budget 20`,
		`${m} --files "tests/!(old).test.mjs" --budget 20`,
		`${m} --files "tests/+(old|first).test.mjs" --budget 20`,
		`${m} --files "tests/*(old).test.mjs" --budget 20`,
		`${m} --files "tests/?(old).test.mjs" --budget 20`,
	];
	assert.deepEqual(verdicts(repo, bypasses), all(bypasses, 'deny'));
	// Control: the plain two-file measure command is allowed.
	const plain = [`${m} --files tests/old.test.mjs tests/first.test.mjs --budget 20`];
	assert.deepEqual(verdicts(repo, plain), all(plain, 'allow'));
});

// why: catches test-run --measure with an extglob in --files (U4d exit)
test('test-run --measure with an extglob in --files', () => {
	const dir = tempDir('run-measure-glob-');
	const g = gitIn(dir);
	g('init', '-q', '-b', 'main');
	for (const n of ['a', 'b', 'c']) write(dir, `tests/${n}.test.mjs`, "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('ok', () => { assert.equal(true, true); });\n");
	commit(g, 'base');
	const go = (...args) => spawnSync(process.execPath, [TEST_RUN, '--measure', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '1', KIT_LOAD_GUARD_OFF: '1' } });
	for (const glob of ['tests/@(a|b|c).test.mjs', 'tests/!(a).test.mjs']) {
		const r = go('--files', glob, '--budget', '20');
		assert.equal(r.status, 2, `${glob}: ${r.stdout}${r.stderr}`);
		assert.doesNotMatch(r.stdout, /measure/, `${glob}: nothing ran`);
	}
	// Control: the plain two-file run exits 0.
	const ok = go('--files', 'tests/a.test.mjs', 'tests/b.test.mjs', '--budget', '20');
	assert.equal(ok.status, 0, ok.stdout + ok.stderr);
});
