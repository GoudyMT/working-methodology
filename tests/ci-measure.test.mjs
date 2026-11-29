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
