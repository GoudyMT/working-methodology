// NEW-6 (build 4, unit U5): horizon-trigger.mjs reads a branch's diff against a base and names which of six triggers it
// meets (a new source module, a public export or CLI, a contract or state file, a UI or visual file, a tier-0 guard or hook
// file, or three or more source files), so the plan check can require a Dual-Horizon section when one is met. The tool
// prints one JSON line { triggers, labelIgnored }; a bugfix label never switches a trigger off, it is only reported as
// ignored. loop.mjs horizon runs the same tool. Every case builds a throwaway git repo; nothing here touches this repo's
// history.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const TOOL_REL = 'user/kit-tools/horizon-trigger.mjs';
const LOOP = path.resolve('project/.claude/loop.mjs');
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };

function git(cwd, ...args) {
	const r = spawnSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' });
	assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
	return r.stdout.trim();
}
function write(root, rel, text) {
	fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
	fs.writeFileSync(path.join(root, rel), text);
}

// One base commit that holds an ordinary file in each place a trigger looks at, none of them exporting anything.
const BASE_FILES = {
	'scripts/old.mjs': '// old\nconst a = 1;\n',
	'project/.claude/state.mjs': '// state\nconst d = 1;\n',
	'site/page.css': 'body { color: black; }\n',
	'user/kit-hooks/guard-thing.cjs': '// guard\nconst c = 1;\n',
	'project/.claude/a.mjs': '// a\nconst v = 1;\n',
	'project/.claude/b.mjs': '// b\nconst v = 1;\n',
	'project/.claude/c.mjs': '// c\nconst v = 1;\n',
	'docs/note.md': '# note\n',
	'tests/x.test.mjs': '// x\n',
};
function baseRepo() {
	const dir = kitTemp.makeTemp('horizon-');
	git(dir, 'init', '-q', '-b', 'main');
	for (const [rel, text] of Object.entries(BASE_FILES)) write(dir, rel, text);
	git(dir, 'add', '-A');
	git(dir, 'commit', '-q', '-m', 'base');
	return { dir, base: git(dir, 'rev-parse', 'HEAD') };
}
// A branch off the base holding one commit of the given file writes.
function branch(repo, name, edits) {
	git(repo.dir, 'checkout', '-q', '-b', name, repo.base);
	for (const [rel, text] of Object.entries(edits)) write(repo.dir, rel, text);
	git(repo.dir, 'add', '-A');
	git(repo.dir, 'commit', '-q', '-m', `change ${name}`);
}
const safeJson = (text) => {
	try {
		return JSON.parse(String(text).trim().split('\n').pop());
	} catch {
		return null;
	}
};
const horizon = (repo, ...args) => spawnSync(process.execPath, [path.resolve(TOOL_REL), '--base', repo.base, ...args], { cwd: repo.dir, encoding: 'utf8', env: GIT_ENV });

// why: catches a horizon tool that misses one of the six triggers, skips the label flag, takes a flag as its base, or is not the one loop.mjs horizon runs
test('NEW-6 horizon-trigger.mjs evaluates all 6 triggers, sets labelIgnored on bugfix overlap, rejects leading-dash --base, and wires loop.mjs horizon', () => {
	// The tool must exist before anything runs it, so a missing file fails here as an assertion, never as a load error.
	assert.ok(fs.existsSync(path.resolve(TOOL_REL)), `${TOOL_REL} is not built yet`);
	const repo = baseRepo();
	const cases = [
		['new-source-module', { 'scripts/newthing.mjs': '// new\nconst n = 1;\n' }],
		['public-export-or-cli', { 'scripts/old.mjs': '// old\nexport const A = 2;\n' }],
		['contract-or-state', { 'project/.claude/state.mjs': '// state, changed\nconst d = 2;\n' }],
		['ui-or-visual', { 'site/page.css': 'body { color: white; }\n' }],
		['tier0-guard-or-hook', { 'user/kit-hooks/guard-thing.cjs': '// guard, changed\nconst c = 2;\n' }],
		['multi-file-or-component', { 'project/.claude/a.mjs': '// a\nconst v = 2;\n', 'project/.claude/b.mjs': '// b\nconst v = 2;\n', 'project/.claude/c.mjs': '// c\nconst v = 2;\n' }],
	];
	for (const [id, edits] of cases) {
		branch(repo, `t-${id}`, edits);
		const r = horizon(repo);
		const out = safeJson(r.stdout);
		assert.equal(r.status, 0, `${id}: ${r.stderr}`);
		assert.ok(out, `${id}: no JSON line on stdout: ${r.stdout}`);
		assert.deepEqual(out.triggers, [id], `${id}: the one trigger the change meets`);
		assert.equal(out.labelIgnored, false, `${id}: no label was given`);
	}
	// Controls: two source files, or a note and a test, meet no trigger.
	branch(repo, 't-two', { 'project/.claude/a.mjs': '// a\nconst v = 3;\n', 'project/.claude/b.mjs': '// b\nconst v = 3;\n' });
	assert.deepEqual(safeJson(horizon(repo).stdout)?.triggers, [], 'two source files are no component change');
	branch(repo, 't-none', { 'docs/note.md': '# note, changed\n', 'tests/x.test.mjs': '// x, changed\n' });
	assert.deepEqual(safeJson(horizon(repo).stdout)?.triggers, [], 'a note and a test meet no trigger');

	// A bugfix label beside a met trigger is reported as ignored and the trigger still stands; beside no trigger, or with
	// another label, nothing is ignored.
	branch(repo, 't-label', { 'scripts/newthing.mjs': '// new\nconst n = 1;\n' });
	for (const label of ['bugfix', 'fix:']) {
		const out = safeJson(horizon(repo, '--label', label).stdout);
		assert.ok(out, `--label ${label} printed no JSON`);
		assert.deepEqual(out.triggers, ['new-source-module'], `--label ${label} does not switch a trigger off`);
		assert.equal(out.labelIgnored, true, `--label ${label} beside a met trigger`);
	}
	assert.equal(safeJson(horizon(repo, '--label', 'feature').stdout)?.labelIgnored, false, 'a feature label ignores nothing');
	git(repo.dir, 'checkout', '-q', 't-none');
	assert.equal(safeJson(horizon(repo, '--label', 'bugfix').stdout)?.labelIgnored, false, 'a bugfix label beside no trigger ignores nothing');

	// A base that starts with a dash is a git option, never a ref: refused, and the option it carries is never run.
	const evil = path.join(repo.dir, 'injected.txt');
	for (const bad of ['-x', `--output=${evil}`]) {
		const r = spawnSync(process.execPath, [path.resolve(TOOL_REL), '--base', bad], { cwd: repo.dir, encoding: 'utf8', env: GIT_ENV });
		assert.notEqual(r.status, 0, `--base ${bad} was accepted`);
		assert.match(r.stderr, /--base/, `the refusal of ${bad} does not name --base`);
		assert.ok(!fs.existsSync(evil), `--base ${bad} ran as a git option`);
	}

	// loop.mjs horizon is the same tool: an empty diff (HEAD against HEAD) meets nothing, and a dash base is refused there too.
	const wired = spawnSync(process.execPath, [LOOP, 'horizon', '--base', 'HEAD'], { cwd: path.resolve('.'), encoding: 'utf8', env: GIT_ENV });
	const wiredOut = safeJson(wired.stdout);
	assert.ok(wiredOut, `loop.mjs horizon printed no JSON line: ${wired.stdout}${wired.stderr}`);
	assert.deepEqual(wiredOut.triggers, [], 'HEAD against HEAD meets no trigger');
	const wiredBad = spawnSync(process.execPath, [LOOP, 'horizon', '--base', `--output=${evil}`], { cwd: path.resolve('.'), encoding: 'utf8', env: GIT_ENV });
	assert.notEqual(wiredBad.status, 0, 'loop.mjs horizon took a dash base');
	assert.ok(!fs.existsSync(evil), 'loop.mjs horizon ran a dash base as a git option');
});
