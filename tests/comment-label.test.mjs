// K349: the comment label check (scripts/comment-label-check.mjs). A comment says why code is the way it is; a build
// marker in it (a phase, task, session or decision number) goes stale the day the build ends. The
// check reads only the lines a commit ADDS, with a real lexer for strings, templates (including ${ } nesting), regex
// literals and block comments, so label-like text inside a literal is code and never a comment. A why: tag, a planted:
// tag, a label-free comment and every line already in the file stay allowed.
// The calls these tests pin (the script does not exist when they are written, so each case first proves it is there):
//   node scripts/comment-label-check.mjs --staged     run in a git folder; exit 0 clean, 1 with file:line and the label named
//   a path argument that starts with a dash is refused (exit 2), so a file named -x can never be read as an option
//   every git call carries --end-of-options and --no-ext-diff
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const CHECK = path.resolve('scripts/comment-label-check.mjs');
const git = (dir, ...a) => spawnSync('git', ['-C', dir, '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
const read = (rel) => fs.readFileSync(path.resolve(rel), 'utf8');

// A folder with one commit: a legacy file that already carries a label line, which the check must never read again.
function repo() {
	const dir = kitTemp.makeTemp('label-');
	git(dir, 'init', '-q', '-b', 'main');
	git(dir, 'config', 'user.email', 't@example.invalid');
	git(dir, 'config', 'user.name', 't');
	fs.writeFileSync(path.join(dir, 'legacy.js'), '// Phase 1: a legacy line the check never reads again\nconst legacy = 1;\n');
	git(dir, 'add', '-A');
	git(dir, 'commit', '-q', '-m', 'chore: base');
	return dir;
}
// Stages the given files (name -> text) and runs the check on them; the index and the files are cleared after, so one
// folder serves every case.
function staged(dir, files, args = ['--staged']) {
	assert.ok(fs.existsSync(CHECK), 'scripts/comment-label-check.mjs does not exist yet');
	for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
	git(dir, 'add', '-A');
	const r = spawnSync(process.execPath, [CHECK, ...args], { cwd: dir, encoding: 'utf8' });
	git(dir, 'reset', '-q', '--hard');
	git(dir, 'clean', '-fdq');
	return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

// why: catches a build marker label such as U17 ADR-3 or Phase 2 passing a commit as a comment, or a why tag, a planted tag or label text inside a string, template or regex being refused
test('K349 comment-label-check lexer rejects added phase ADR comments allowing why and planted', () => {
	const dir = repo();
	const deny = [
		['// U17 ADR-3: foo\nconst a = 1;\n', /U17/],
		['// Phase 2: bar\nconst a = 1;\n', /Phase 2/],
		['// Task 4: baz\nconst a = 1;\n', /Task 4/],
		['// Session 3: qux\nconst a = 1;\n', /Session 3/],
		['const a = 1; // Phase 2: a trailing one\n', /Phase 2/],
		['/* Task 9: a one line block */\nconst a = 1;\n', /Task 9/],
	];
	deny.forEach(([text, says], i) => {
		const r = staged(dir, { [`deny${i}.js`]: text });
		assert.equal(r.status, 1, `case ${i} (${JSON.stringify(text)}) must be refused: ${r.out}`);
		assert.match(r.out, says, `case ${i} names the label it found`);
		assert.match(r.out, new RegExp(`deny${i}\\.js`), `case ${i} names its file`);
	});
	const allow = [
		'// why: guards rule:tdd (U4 U4-S6)\nconst a = 1;\n',
		'// planted: {"id":"x","was":"a"}\nconst a = 1;\n',
		'// a plain comment with no marker at all\nconst a = 1;\n',
		'const s = `// U17 ADR-3: ${x}`;\n',
		'const r = /\\/\\/ U17 ADR-3:/;\n',
		'const q = "// Phase 2: only text in a string";\n',
		"const w = '// Task 4: only text in a string';\n",
		'const d = a / b; // a division, then a plain comment\n',
	];
	allow.forEach((text, i) => {
		const r = staged(dir, { [`allow${i}.js`]: text });
		assert.equal(r.status, 0, `case ${i} (${JSON.stringify(text)}) must pass: ${r.out}`);
	});
	// A legacy label line that the commit does not touch is never read: only the added line counts.
	const legacy = staged(dir, { 'legacy.js': '// Phase 1: a legacy line the check never reads again\nconst legacy = 1;\nconst more = 2;\n' });
	assert.equal(legacy.status, 0, `an untouched legacy label line must pass: ${legacy.out}`);
	// The root hook runs the check right after the secret scan; the hook installed into a project does not.
	const hook = read('.githooks/pre-commit');
	const secret = hook.indexOf('secret-shapes.mjs');
	const label = hook.indexOf('comment-label-check.mjs');
	assert.ok(secret >= 0, 'the root hook still runs the secret scan');
	assert.ok(label > secret, 'the root hook chains comment-label-check.mjs after the secret scan');
	assert.match(hook.slice(label), /--staged/, 'the label check runs on what is staged');
	assert.doesNotMatch(read('project/.githooks/pre-commit'), /comment-label-check\.mjs/, 'the project hook stays as it was');
	assert.match(spawnSync('git', ['ls-files', '-s', '.githooks/pre-commit'], { encoding: 'utf8' }).stdout, /^100755 /, 'the root hook stays executable');
});

// why: guards rule:outward-acts (a label hidden in a block comment, or a dash path read as a git option, must not get past the check)
test('bypass: comment-label-check with multiline block ADR label or leading dash flag fails', () => {
	const dir = repo();
	const block = staged(dir, { 'block.js': '/*\n * U17 ADR-3: bad\n */\nconst a = 1;\n' });
	assert.equal(block.status, 1, `a label on a middle line of a block comment must be refused: ${block.out}`);
	assert.match(block.out, /U17/);
	const nested = staged(dir, { 'nested.js': 'const t = `${a /* fine */}`;\n/**\n * plain words\n * Phase 2: hidden deeper\n */\n' });
	assert.equal(nested.status, 1, `a label deeper in a block comment, after a template, must be refused: ${nested.out}`);
	// A path that starts with a dash is refused outright, in either spelling, and the refusal says why.
	for (const arg of ['-evil.js', '--file=-evil.js']) {
		const r = staged(dir, {}, [arg]);
		assert.notEqual(r.status, 0, `${arg} must be refused: ${r.out}`);
		assert.match(r.out, /-evil\.js|dash|option/i, `${arg} is refused by name`);
	}
	const source = read('scripts/comment-label-check.mjs');
	assert.match(source, /--end-of-options/, 'every git call ends its options');
	assert.match(source, /--no-ext-diff/, 'every git call turns the external diff off');
});

// why: catches comment-label-check missing added build markers after nested template braces, postfix increment division, or control header regexes
test('R1: comment-label-check handles nested template braces, postfix ops, and control-header regex', () => {
	const dir = repo();
	const bypasses = [
		['tpl-brace.js', 'const s = `${fn({}) + \'`\'}`; // U17 ADR-3: leak\n'],
		['postfix-div.js', 'const n = a++ / b;\n// U17 ADR-3: leak\n'],
		['ctrl-regex.js', "if (x) /'/; // U17 ADR-3: leak\n"],
	];
	const faults = [];
	for (const [name, src] of bypasses) {
		const r = staged(dir, { [name]: src });
		if (r.status !== 1 || !/ADR-3/.test(r.out) || !r.out.includes(name)) {
			faults.push(`${name}: status=${r.status} out=${JSON.stringify(r.out)}`);
		}
	}
	const clean = staged(dir, {
		'clean.js': 'const s = `${fn({}) + \'`\'}`; // plain note\nconst n = a++ / b;\n// second plain note\nif (x) /\'/; // third plain note\n',
	});
	if (clean.status !== 0) faults.push(`clean control failed: status=${clean.status} out=${JSON.stringify(clean.out)}`);
	assert.deepEqual(faults, []);
});
