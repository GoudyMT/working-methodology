// ci-measure joins the per-test verdict and time files that CI's shards write into one whole-branch measure, so no
// whole-branch rerun is needed on the owner's machine. A part is { sha, tests: { "<file>::<name>": { ms, pass } } }.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const CI_MEASURE = path.resolve('user/kit-tools/ci-measure.mjs');
const KIT_TOOLS = path.resolve('user/kit-tools');
const SHA = 'a'.repeat(40);
const MISSING = 'user/kit-tools/ci-measure.mjs is missing';

// A temp folder with each given part written as <name>.json (a string is written as it is).
function folder(parts) {
	const dir = kitTemp.makeTemp('ci-measure-');
	for (const [name, part] of Object.entries(parts)) fs.writeFileSync(path.join(dir, `${name}.json`), typeof part === 'string' ? part : JSON.stringify(part));
	return dir;
}
const part = (tests, sha = SHA) => ({ sha, tests });
const measure = (dir, args, tool = CI_MEASURE) => spawnSync(process.execPath, [tool, ...args], { cwd: dir, encoding: 'utf8' });

// why: guards the owner's pick of CI as the one place a whole branch is measured, from its shard files (K356).
test('K356: ci-measure merges the shard files into one, keeping every verdict and time', () => {
	assert.equal(fs.existsSync(CI_MEASURE), true, MISSING);
	const green = { ms: 40, pass: 1 };
	const red = { ms: 60, pass: 0 };
	const shared = { ms: 5, pass: 1 };
	const dir = folder({
		'part-0': part({ 'tests/a.test.mjs::one': green, 'tests/x.test.mjs::both': shared }),
		'part-1': part({ 'tests/b.test.mjs::two': red, 'tests/x.test.mjs::both': shared }),
		'part-2': part({}),
	});
	const want = { 'tests/a.test.mjs::one': green, 'tests/b.test.mjs::two': red, 'tests/x.test.mjs::both': shared };
	// The installed copy: the kit tools folder alone, with no scripts/ folder beside it.
	const installed = path.join(kitTemp.makeTemp('ci-measure-home-'), 'kit-tools');
	fs.cpSync(KIT_TOOLS, installed, { recursive: true });
	for (const [out, tool, files] of [
		['first.json', CI_MEASURE, ['part-0.json', 'part-1.json', 'part-2.json']],
		['again.json', CI_MEASURE, ['part-2.json', 'part-1.json', 'part-0.json']],
		['installed.json', path.join(installed, 'ci-measure.mjs'), ['part-0.json', 'part-1.json', 'part-2.json']],
		['remerged.json', CI_MEASURE, ['first.json', 'part-1.json']],
	]) {
		const r = measure(dir, [...files, '--out', out], tool);
		assert.equal(r.status, 0, `${out}: exit ${r.status}, ${r.stdout}${r.stderr}`);
		const merged = JSON.parse(fs.readFileSync(path.join(dir, out), 'utf8'));
		assert.equal(merged.sha, SHA, out);
		assert.deepEqual(merged.tests, want, out);
	}
});

// why: guards the owner's merge yes: a measure with a mixed, split or lost verdict is never written (K356).
test('K356 fail-closed: ci-measure writes nothing for mixed commits, a split verdict, a broken part or no part', () => {
	assert.equal(fs.existsSync(CI_MEASURE), true, MISSING);
	const dir = folder({
		good: part({ 'tests/a.test.mjs::one': { ms: 40, pass: 1 } }),
		other: part({ 'tests/b.test.mjs::two': { ms: 60, pass: 1 } }, 'b'.repeat(40)),
		split: part({ 'tests/a.test.mjs::one': { ms: 40, pass: 0 } }),
		broken: '{ "sha": ',
		shapeless: { tests: {} },
	});
	const cases = [
		['mixed commits', ['good.json', 'other.json', '--out', 'out.json'], 1, /other\.json/],
		['one test passing in one part and failing in another', ['good.json', 'split.json', '--out', 'out.json'], 1, /tests\/a\.test\.mjs::one/],
		['a part that is not JSON', ['good.json', 'broken.json', '--out', 'out.json'], 2, /broken\.json/],
		['a part with no commit', ['good.json', 'shapeless.json', '--out', 'out.json'], 2, /shapeless\.json/],
		['a part that is not there', ['good.json', 'lost.json', '--out', 'out.json'], 2, /lost\.json/],
		['no part', ['--out', 'out.json'], 2, /usage/i],
		['--out with no file', ['good.json', '--out'], 2, /usage/i],
	];
	const out = path.join(dir, 'out.json');
	for (const [name, args, status, shown] of cases) {
		fs.writeFileSync(out, 'kept');
		const r = measure(dir, args);
		assert.equal(r.status, status, `${name}: exit ${r.status}, ${r.stdout}${r.stderr}`);
		assert.match(r.stderr, shown, name);
		assert.equal(fs.readFileSync(out, 'utf8'), 'kept', `${name}: the output file was written`);
	}
});

// why: guards rule:test-and-review-cadence (ci-measure --sha/--shards mismatch and LOAD_GUARD_GPU_MAX on test-run)
test('ci-measure validates --sha and --shards counts, and test-run honors LOAD_GUARD_GPU_MAX', () => {
	const dir = folder({
		'part-0': part({ 'tests/a.test.mjs::one': { ms: 10, pass: 1 } }),
		'part-1': part({ 'tests/b.test.mjs::two': { ms: 20, pass: 1 } }),
	});
	const out = path.join(dir, 'merged.json');
	const ok = measure(dir, ['part-0.json', 'part-1.json', '--sha', SHA, '--shards', '2', '--out', 'merged.json']);
	assert.equal(ok.status, 0, ok.stdout + ok.stderr);
	assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).sha, SHA);

	for (const [name, args, expectCode] of [
		['--sha mismatch', ['part-0.json', 'part-1.json', '--sha', 'b'.repeat(40), '--shards', '2', '--out', 'merged.json'], 1],
		['--shards count mismatch', ['part-0.json', 'part-1.json', '--sha', SHA, '--shards', '3', '--out', 'merged.json'], 1],
		['duplicate part path with --shards', ['part-0.json', 'part-0.json', '--sha', SHA, '--shards', '2', '--out', 'merged.json'], 1],
		['bad --sha usage', ['part-0.json', '--sha', 'not-a-sha', '--out', 'merged.json'], 2],
		['bad --shards usage', ['part-0.json', '--shards', '0', '--out', 'merged.json'], 2],
	]) {
		fs.writeFileSync(out, 'kept');
		const r = measure(dir, args);
		assert.equal(r.status, expectCode, `${name}: exit ${r.status}, ${r.stdout}${r.stderr}`);
		assert.equal(fs.readFileSync(out, 'utf8'), 'kept', `${name}: output should not be written`);
	}

	const loadDir = fs.realpathSync.native(kitTemp.makeTemp('tr-gpu-'));
	const fake = path.join(loadDir, 'fake-gpu.cjs');
	const fakeLog = path.join(loadDir, 'gpu.log');
	const mark = path.join(loadDir, 'ran.txt');
	const slash = (p) => p.split(path.sep).join('/');
	fs.writeFileSync(fake, [
		"const os = require('os');",
		"const cp = require('child_process');",
		"const cpus = os.cpus();",
		"os.cpus = () => cpus.map(() => ({ model: 'x', speed: 1, times: { user: 50, nice: 0, sys: 0, idle: 950, irq: 0 } }));",
		"os.loadavg = () => [0, 0, 0];",
		"const wait = global.setTimeout; global.setTimeout = (fn, ms, ...r) => wait(fn, ms === 3000 ? 10 : ms, ...r);",
		"const spawnSync = cp.spawnSync;",
		"cp.spawnSync = (file, args, opts) => {",
		"  if (String(file).toLowerCase().includes('nvidia-smi')) return { status: 0, signal: null, stdout: Buffer.from(process.env.FAKE_GPU + '\\n'), stderr: Buffer.from('') };",
		"  return spawnSync(file, args, opts);",
		"};",
	].join('\n'));
	spawnSync('git', ['-C', loadDir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'init', '-q', '-b', 'main'], { encoding: 'utf8' });
	fs.mkdirSync(path.join(loadDir, 'tests'));
	fs.writeFileSync(path.join(loadDir, 'tests', 'mark.test.mjs'), `import { test } from 'node:test';\nimport fs from 'node:fs';\ntest('mark', () => fs.writeFileSync(${JSON.stringify(mark)}, 'x'));\n`);
	const testRun = path.resolve('scripts/test-run.mjs');
	const runLoad = (gpuMax) => {
		fs.rmSync(mark, { force: true });
		const env = { ...process.env, CI: '', FAKE_GPU: '30', FAKE_LOG: fakeLog, LOAD_GUARD_GPU_MAX: String(gpuMax), NODE_OPTIONS: `--require "${slash(fake)}"` };
		delete env.KIT_LOAD_GUARD_OFF;
		delete env.NODE_TEST_CONTEXT;
		const r = spawnSync(process.execPath, [testRun, '--shards', '1', 'tests/mark.test.mjs'], { cwd: loadDir, encoding: 'utf8', env, timeout: 30000 });
		return { status: r.status, text: `${r.stdout}${r.stderr}`, ran: fs.existsSync(mark) };
	};
	const blocked = runLoad(20);
	assert.notEqual(blocked.status, 0, `expected GPU limit 20% to hold 30% GPU: ${blocked.text}`);
	assert.equal(blocked.ran, false, 'test should not run when GPU exceeds LOAD_GUARD_GPU_MAX');
	assert.match(blocked.text, /GPU is 30% busy \(limit 20%\)/);
	const allowed = runLoad(40);
	assert.equal(allowed.status, 0, allowed.text);
	assert.equal(allowed.ran, true, 'test should run when GPU is below LOAD_GUARD_GPU_MAX');
});
