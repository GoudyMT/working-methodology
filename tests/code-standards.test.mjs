// K402: the kit's code standards, held where the commit happens. The comment label check and the design audit are the
// two tools this build adds; this file proves they are in the kit, that the root commit hook runs the label check on
// what is staged, and that the check tells a clean commit from one that adds a build marker to a comment.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const CHECK = path.resolve('scripts/comment-label-check.mjs');
const git = (dir, ...a) => spawnSync('git', ['-C', dir, '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
const label = (dir) => spawnSync(process.execPath, [CHECK, '--staged'], { cwd: dir, encoding: 'utf8' });

// why: catches a kit with the label check or the design audit missing, the root hook not running the check, or a check that passes a staged build marker comment
test('K402 code-standards verifies comment-label-check and kit standards compliance', () => {
	assert.ok(fs.existsSync(CHECK), 'scripts/comment-label-check.mjs is in the kit');
	assert.ok(fs.existsSync(path.resolve('user/kit-tools/design-audit.mjs')), 'user/kit-tools/design-audit.mjs is in the kit');
	const hook = fs.readFileSync(path.resolve('.githooks/pre-commit'), 'utf8');
	assert.match(hook, /comment-label-check\.mjs/, 'the root commit hook names the label check');
	assert.match(hook.slice(hook.indexOf('comment-label-check.mjs')), /--staged/, 'and runs it on what is staged');
	// A clean folder with a clean staged file passes.
	const dir = kitTemp.makeTemp('standards-');
	git(dir, 'init', '-q', '-b', 'main');
	git(dir, 'config', 'user.email', 't@example.invalid');
	git(dir, 'config', 'user.name', 't');
	fs.writeFileSync(path.join(dir, 'base.js'), 'const base = 1;\n');
	git(dir, 'add', '-A');
	git(dir, 'commit', '-q', '-m', 'chore: base');
	const none = label(dir);
	assert.equal(none.status, 0, `nothing staged is clean: ${none.stdout}${none.stderr}`);
	fs.writeFileSync(path.join(dir, 'ok.js'), '// a plain comment\nconst ok = 1;\n');
	git(dir, 'add', 'ok.js');
	const ok = label(dir);
	assert.equal(ok.status, 0, `a label-free file is clean: ${ok.stdout}${ok.stderr}`);
	// A staged comment that carries a phase marker is refused, and the refusal names the file and the marker.
	fs.writeFileSync(path.join(dir, 'bad.js'), '// Phase 3: hack\nconst bad = 1;\n');
	git(dir, 'add', 'bad.js');
	const bad = label(dir);
	assert.equal(bad.status, 1, `a staged phase marker is refused: ${bad.stdout}${bad.stderr}`);
	assert.match(`${bad.stdout}${bad.stderr}`, /bad\.js/);
	assert.match(`${bad.stdout}${bad.stderr}`, /Phase 3/);
});
