// U1 (Build 1): scripts/round-zero.mjs judges the kit's own code before work starts. Interface the tests fix:
//   node scripts/round-zero.mjs --root <dir>
// reads the tree under <dir> (never the live repo), runs every gate without stopping at the first failure, prints one
// line per finding naming the file, and exits 0 (clean) or 1 (any finding). The gates read here:
//   clock oracles: Date.now, new Date, performance.now ... in any .mjs/.cjs/.js file; a file that cannot be read as
//     JavaScript (unterminated string or template) is a finding too (fail closed)
//   hooks: every settings*.json under the root; a hook "command" holding a shell token (||, &&, |, ;) is a finding
//   twins: <root>/.kit/twin-manifest.json = { "groups": [ { "name": "...", "files": ["rel/a", "rel/b"] } ] }; the files
//     of one group must be byte for byte the same; a group with a file it cannot read is a finding
// A gate whose input the root does not hold is skipped, never a finding. Each test spawns node on the script, so this
// file loads on a tree that has no round-zero.mjs yet.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = path.resolve('scripts/round-zero.mjs');
const TWIN = 'function twin() { return 1; }\n';
const GOOD_SETTINGS = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: ['.claude/kit-hook.cjs', 'session-start'] }] }] } };

function write(root, rel, text) {
	const file = path.join(root, rel);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, text);
}
// A tree every gate passes: a test that only names Date.now in a comment and a string, a hook with no shell token, and
// one twin group of two identical files.
function cleanTree(root) {
	write(root, 'tests/ok.test.mjs', "// Date.now() is banned here\nconst note = 'new Date() in a string';\nexport const two = 1 + 1;\n");
	write(root, '.claude/settings.json', JSON.stringify(GOOD_SETTINGS));
	write(root, 'user/a/twin.cjs', TWIN);
	write(root, 'project/b/twin.cjs', TWIN);
	write(root, '.kit/twin-manifest.json', JSON.stringify({ groups: [{ name: 'twin-group', files: ['user/a/twin.cjs', 'project/b/twin.cjs'] }] }));
}
function withTree(fn) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'round-zero-'));
	try { cleanTree(root); return fn(root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
function roundZero(root) {
	assert.ok(fs.existsSync(SCRIPT), 'scripts/round-zero.mjs exists');
	const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
	return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

// why: catches round-zero on a malformed JS file (U1 exit)
test('round-zero fails closed on a JS file it cannot read, and names the file', () => {
	withTree((root) => {
		const clean = roundZero(root);
		assert.equal(clean.code, 0, `a clean tree passes: ${clean.out}`);
		write(root, 'tests/broken.test.mjs', "const open = `never closed;\nexport const x = 1;\n");
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /broken\.test\.mjs/);
		assert.doesNotMatch(r.out, /ok\.test\.mjs/, 'the clean file is not named');
	});
});

// why: catches round-zero on a regex literal holding a quote then Date.now() (U1 flags)
test('round-zero flags Date.now after a regex literal that holds a quote, and ignores one in a comment or string', () => {
	withTree((root) => {
		write(root, 'tests/clock.test.mjs', "const quote = /['\"]/;\nconst stamp = Date.now();\nexport { quote, stamp };\n");
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /clock\.test\.mjs/);
		assert.match(r.out, /Date\.now/);
		assert.doesNotMatch(r.out, /ok\.test\.mjs/, 'a name in a comment or a string is no clock read');
	});
});

// why: catches round-zero on a hook command holding a PS 5.1 || token (U1 exit)
test('round-zero fails a hook command that holds the PowerShell 5.1 || token', () => {
	withTree((root) => {
		write(root, '.claude/settings.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node .claude/a.cjs || node .claude/b.cjs' }] }] } }));
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /settings\.json/);
		assert.match(r.out, /\|\|/);
	});
});

// why: catches round-zero with one twin copy changed by one byte (U1 exit)
test('round-zero names a twin group whose copy differs by one byte, and lists every failing gate in the same run', () => {
	withTree((root) => {
		write(root, 'project/b/twin.cjs', TWIN.replace('1', '2'));
		write(root, 'tests/broken.test.mjs', "const open = 'never closed;\n");
		write(root, '.claude/settings.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node a.cjs && node b.cjs' }] }] } }));
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /twin-group/, 'the twin group is named');
		assert.match(r.out, /broken\.test\.mjs/, 'the JS gate is listed in the same run');
		assert.match(r.out, /settings\.json/, 'the hook gate is listed in the same run');
	});
});

// why: catches repeat: round-zero run twice on one tree (U1 same)
test('repeat: round-zero run twice on one tree prints the same report and exits the same', () => {
	withTree((root) => {
		write(root, 'tests/clock.test.mjs', 'export const t = Date.now();\n');
		write(root, 'project/b/twin.cjs', TWIN.replace('1', '2'));
		const first = roundZero(root);
		const second = roundZero(root);
		assert.equal(first.code, 1, first.out);
		assert.equal(second.code, first.code);
		assert.equal(second.out, first.out);
	});
});

// why: catches fail-closed: round-zero given an unreadable twin file (U1 exit)
test('fail-closed: round-zero given a twin file it cannot read exits 1 and logs the file', () => {
	withTree((root) => {
		fs.rmSync(path.join(root, 'project/b/twin.cjs'));
		fs.mkdirSync(path.join(root, 'project/b/twin.cjs'));
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /project[\\/]b[\\/]twin\.cjs/, 'the unreadable file is named');
	});
});

// why: catches round-zero letting a POSIX or cmd shell wrapper through the hook gate (C4)
test('round-zero fails a hook command run through a shell wrapper', () => {
	withTree((root) => {
		const commands = ['bash -c "node a.cjs"', 'sh -c "node b.cjs"', 'cmd /c node c.cjs'];
		write(root, '.claude/settings.json', JSON.stringify({ hooks: { Stop: [{ hooks: commands.map((command) => ({ type: 'command', command })) }] } }));
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		for (const file of ['a.cjs', 'b.cjs', 'c.cjs']) assert.ok(r.out.includes(file), `${file} is named: ${r.out}`);
	});
});

// why: catches round-zero judging ignored files that no commit holds (C7)
test('round-zero skips a gitignored file in a git root', () => {
	withTree((root) => {
		const init = spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: root, encoding: 'utf8' });
		assert.equal(init.status, 0, init.stderr);
		write(root, '.gitignore', 'ignored/\n');
		write(root, 'ignored/x.test.mjs', 'export const stamp = Date.now();\n');
		const r = roundZero(root);
		assert.equal(r.code, 0, `an ignored file is not judged: ${r.out}`);
		assert.doesNotMatch(r.out, /x\.test\.mjs/, 'the ignored file is not named');
		write(root, 'kept/x.test.mjs', 'export const stamp = Date.now();\n');
		const control = roundZero(root);
		assert.equal(control.code, 1, control.out);
		assert.match(control.out, /kept[\\/]x\.test\.mjs/, 'the same file outside the ignored folder is named');
	});
});

// why: catches round-zero letting a shell through when env or NAME=value comes first (R2-2)
test('round-zero fails a shell wrapper behind env or a variable assignment', () => {
	withTree((root) => {
		const commands = ['env bash -c "node b.cjs"', 'FOO=1 bash -c "node c.cjs"', '/usr/bin/env sh -c "node d.cjs"'];
		write(root, '.claude/settings.json', JSON.stringify({ hooks: { Stop: [{ hooks: commands.map((command) => ({ type: 'command', command })) }] } }));
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		for (const file of ['b.cjs', 'c.cjs', 'd.cjs']) assert.ok(r.out.includes(file), `${file} is named: ${r.out}`);
	});
});
