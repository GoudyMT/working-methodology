// Build 6 U4: planned-versus-done drift, read from one git diff --numstat and the fence-expand event rows.
//
// Contract pinned here (user/kit-tools/plan-drift.mjs):
//   numstatSummary(root, baseRef, headRef = 'HEAD') -> { addedLines, deletedLines, codeAdded, testAdded, docAdded, files }
//     files is the list of changed paths; a binary file counts no lines.
//   fenceExpandSummary(commonDir) -> { plannedCount, expandedCount, expandedFiles, driftClean }, from the
//     fence-expand rows of <commonDir>/kit-events.jsonl; expandedCount counts distinct files.
//   measurePlanDrift({ root, baseRef, headRef, commonDir, plannedFiles }) -> both of the above in one object,
//     plannedCount being the number of plannedFiles.
//   CLI: <baseRef> [--root <dir>] [--json]; exit 2 with no base ref or one that starts with a dash.
// Lines written verbatim in plan-drift.mjs (planted bugs target them):
//   const driftClean = expandedCount === 0;
//   if (typeof ref !== 'string' || ref === '' || ref.startsWith('-')) throw new Error('plan-drift: a ref is a non-empty name that does not start with a dash');
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRIFT = path.join(SRC, 'user', 'kit-tools', 'plan-drift.mjs');

const load = async (file) => {
	assert.ok(fs.existsSync(file), `${path.relative(SRC, file)} is missing`);
	return import(pathToFileURL(file).href);
};
const git = (dir, ...a) => {
	const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8' });
	assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
	return r.stdout.trim();
};
const write = (root, rel, text) => {
	fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
	fs.writeFileSync(path.join(root, rel), text);
};
const expand = (file) => JSON.stringify({ kind: 'fence-expand', at: '2026-12-08T00:00:00Z', unit: 'U4', role: 'builder', file, reason: 'needed by the unit' });

// why: catches drift reported clean after a unit widened its own file list mid build
// planted: {"file":"user/kit-tools/plan-drift.mjs","was":"const driftClean = expandedCount === 0;","to":"const driftClean = true;"}
test('U4 K391 Weekly #10 plan-drift reads single git diff --numstat and fence-expand rows with CLI guard -> U4-S2', async () => {
	const mod = await load(DRIFT);
	for (const name of ['numstatSummary', 'fenceExpandSummary', 'measurePlanDrift']) assert.equal(typeof mod[name], 'function', `plan-drift.mjs exports ${name}`);

	const root = kitTemp.makeTemp('plan-drift-');
	git(root, 'init', '-q', '-b', 'main');
	write(root, 'src/a.mjs', 'export const a = 1;\nexport const gone = 2;\n');
	write(root, 'tests/a.test.mjs', '// one\n');
	write(root, 'docs/a.md', '# a\n');
	git(root, 'add', '.');
	git(root, 'commit', '-qm', 'base');
	const base = git(root, 'rev-parse', 'HEAD');
	write(root, 'src/a.mjs', 'export const a = 1;\n');
	write(root, 'src/b.mjs', 'one\ntwo\nthree\n');
	write(root, 'tests/a.test.mjs', '// one\n// two\n// three\n');
	write(root, 'docs/a.md', '# a\nmore\n');
	fs.writeFileSync(path.join(root, 'logo.bin'), Buffer.from([0, 1, 2, 0, 3]));
	git(root, 'add', '.');
	git(root, 'commit', '-qm', 'work');

	const sum = mod.numstatSummary(root, base);
	assert.deepEqual([sum.addedLines, sum.deletedLines, sum.codeAdded, sum.testAdded, sum.docAdded], [6, 1, 3, 2, 1]);
	const changed = ['docs/a.md', 'logo.bin', 'src/a.mjs', 'src/b.mjs', 'tests/a.test.mjs'];
	assert.deepEqual([...sum.files].sort(), changed);

	const common = path.join(root, '.git');
	const none = mod.fenceExpandSummary(common);
	assert.equal(none.expandedCount, 0);
	assert.equal(none.driftClean, true);
	const planned = { root, baseRef: base, headRef: 'HEAD', commonDir: common, plannedFiles: changed };
	assert.equal(mod.measurePlanDrift(planned).driftClean, true);

	const other = JSON.stringify({ kind: 'lease', at: '2026-12-08T00:00:00Z', file: 'src/lease.mjs' });
	fs.writeFileSync(path.join(common, 'kit-events.jsonl'), `${[expand('src/c.mjs'), other, expand('src/c.mjs'), expand('src/d.mjs')].join('\n')}\n`);
	const widened = mod.fenceExpandSummary(common);
	assert.equal(widened.expandedCount, 2);
	assert.deepEqual([...widened.expandedFiles].sort(), ['src/c.mjs', 'src/d.mjs']);
	assert.equal(widened.driftClean, false);
	const drift = mod.measurePlanDrift(planned);
	assert.deepEqual([drift.addedLines, drift.deletedLines, drift.plannedCount, drift.expandedCount, drift.driftClean], [6, 1, 5, 2, false]);

	const cli = (...args) => spawnSync(process.execPath, [DRIFT, ...args], { cwd: root, encoding: 'utf8', timeout: 60000, windowsHide: true });
	const ok = cli(base, '--root', root, '--json');
	assert.equal(ok.status, 0, ok.stderr);
	const out = JSON.parse(ok.stdout);
	assert.deepEqual([out.codeAdded, out.testAdded, out.expandedCount, out.driftClean], [3, 2, 2, false]);
	for (const args of [[], ['--json'], ['--root', root], ['-x', '--root', root]]) assert.equal(cli(...args).status, 2, `plan-drift ${args.join(' ')}`);
});
