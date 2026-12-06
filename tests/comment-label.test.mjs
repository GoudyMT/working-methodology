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

// why: catches comment-label-check scanning non-JS/TS files, failing on non-ASCII paths, missing added labels across five lexer edge cases, or pre-commit failing when the label script is absent
test('comment-label-check filters JS/TS extensions, disables quotepath, fixes five lexer cases, and pre-commit guards missing script', () => {
	const dir = repo();
	const faults = [];
	// Non-JS/TS files must be skipped even when they carry comment-shaped markers.
	for (const ext of ['md', 'json', 'sh', 'txt']) {
		const r = staged(dir, { [`note.${ext}`]: '// Phase 2: docs or data\n' });
		if (r.status !== 0) faults.push(`non-JS .${ext} was held: status=${r.status} out=${JSON.stringify(r.out)}`);
	}
	// Every JS/TS extension is scanned and rejects added build markers.
	for (const ext of ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx']) {
		const r = staged(dir, { [`bad.${ext}`]: '// Phase 2: marker\nconst x = 1;\n' });
		if (r.status !== 1 || !/Phase 2/.test(r.out) || !r.out.includes(`bad.${ext}`)) {
			faults.push(`JS/TS .${ext} missed: status=${r.status} out=${JSON.stringify(r.out)}`);
		}
	}
	// Non-ASCII path must be checked cleanly via -c core.quotepath=false (not fail with exit 2).
	const nonAscii = staged(dir, { 'caf\u00e9.js': '// Phase 2: non-ascii\nconst a = 1;\n' });
	if (nonAscii.status !== 1 || !/Phase 2/.test(nonAscii.out)) {
		faults.push(`non-ASCII path failed: status=${nonAscii.status} out=${JSON.stringify(nonAscii.out)}`);
	}
	const nonAsciiClean = staged(dir, { 'caf\u00e9-ok.js': '// plain note\nconst a = 1;\n' });
	if (nonAsciiClean.status !== 0) {
		faults.push(`clean non-ASCII path failed: status=${nonAsciiClean.status} out=${JSON.stringify(nonAsciiClean.out)}`);
	}
	const source = read('scripts/comment-label-check.mjs');
	if (!/core\.quotepath=false/.test(source)) faults.push('comment-label-check.mjs missing -c core.quotepath=false');
	// Five lexer edge cases: block-comment */ preserving state.last, newline division without unconditional op reset,
	// block vs expression closing brace, dotted keyword property names, and non-for vs for-of.
	const denyCases = [
		['block-last.js', "return /* ok */ /'/; // Phase 2: leak\n"],
		['block-assign.js', "const r = /* ok */ /'/; // Phase 2: leak\n"],
		['nl-div.js', "const x = a\n  / b + \"'\"; // Phase 2: leak\n"],
		['nl-comment-div.js', "const x = a // ok\n  / b + \"'\"; // Phase 2: leak\n"],
		['block-brace.js', "if (x) { foo(); } /'/; // Phase 2: leak\n"],
		['fn-brace.js', "function f() { return 1; } /'/; // Phase 2: leak\n"],
		['expr-brace.js', "const n = ({ a: 1 } / 2) + \"'\"; // Phase 2: leak\n"],
		['dot-kw.js', "const x = obj.return / 2 + \"'\"; // Phase 2: leak\n"],
		['dot-if.js', "const x = obj.if(a) / 2 + \"'\"; // Phase 2: leak\n"],
		['nonfor-of.js', "const n = of / 2 + \"'\"; // Phase 2: leak\n"],
		['for-of-re.js', "for (const x of /'/g) {} // Phase 2: leak\n"],
	];
	for (const [name, src] of denyCases) {
		const r = staged(dir, { [name]: src });
		if (r.status !== 1 || !/Phase 2/.test(r.out) || !r.out.includes(name)) {
			faults.push(`deny ${name} missed: status=${r.status} out=${JSON.stringify(r.out)}`);
		}
	}
	// Template literal backslash-newline continuation must keep the line counter accurate on later added lines.
	const tplRepo = repo();
	fs.writeFileSync(path.join(tplRepo, 'tpl-cont.js'), 'const s = `hello \\\nworld`;\nconst ok = 1;\n');
	git(tplRepo, 'add', 'tpl-cont.js');
	git(tplRepo, 'commit', '-q', '-m', 'chore: tpl base');
	const tplDeny = staged(tplRepo, { 'tpl-cont.js': 'const s = `hello \\\nworld`;\nconst ok = 1;\n// Phase 2: after tpl\n' });
	if (tplDeny.status !== 1 || !/tpl-cont\.js:4:/.test(tplDeny.out) || !/Phase 2/.test(tplDeny.out)) {
		faults.push(`template continuation line count missed: status=${tplDeny.status} out=${JSON.stringify(tplDeny.out)}`);
	}
	const tplClean = staged(tplRepo, { 'tpl-cont.js': 'const s = `hello \\\nworld`;\nconst ok = 1;\n// plain note\n' });
	if (tplClean.status !== 0) {
		faults.push(`template continuation clean control failed: status=${tplClean.status} out=${JSON.stringify(tplClean.out)}`);
	}
	// Benign allow controls for all five lexer cases.
	const allowCases = [
		['ok-block-div.js', 'const d = a /* ok */ / b; // plain note\n'],
		['ok-block-re.js', 'return /* ok */ /\\/\\/ Phase 2: inside regex/;\n'],
		['ok-nl-div.js', "const x = a\n  / b + \"'\"; // plain note\n"],
		['ok-block-brace-re.js', 'if (x) { foo(); } /\\/\\/ Phase 2: inside regex/;\n'],
		['ok-expr-brace.js', "const n = ({ a: 1 } / 2) + \"'\"; // plain note\n"],
		['ok-dot-kw.js', "const x = obj.return / 2 + \"'\"; // plain note\n"],
		['ok-nonfor-of.js', "const n = of / 2 + \"'\"; // plain note\n"],
		['ok-for-of-re.js', 'for (const x of /\\/\\/ Phase 2: inside regex/g) {}\n'],
	];
	for (const [name, src] of allowCases) {
		const r = staged(dir, { [name]: src });
		if (r.status !== 0) faults.push(`benign ${name} held: status=${r.status} out=${JSON.stringify(r.out)}`);
	}
	// .githooks/pre-commit guards scripts/comment-label-check.mjs with [ -f scripts/comment-label-check.mjs ] and stays 100755.
	const hook = read('.githooks/pre-commit');
	if (!hook.includes('[ -f scripts/comment-label-check.mjs ]')) {
		faults.push('.githooks/pre-commit missing [ -f scripts/comment-label-check.mjs ] guard');
	}
	if (!/^100755 /.test(spawnSync('git', ['ls-files', '-s', '.githooks/pre-commit'], { encoding: 'utf8' }).stdout)) {
		faults.push('.githooks/pre-commit lost 100755 executable mode');
	}
	const minRepo = repo();
	fs.mkdirSync(path.join(minRepo, '.githooks'), { recursive: true });
	fs.mkdirSync(path.join(minRepo, 'project', '.claude'), { recursive: true });
	fs.copyFileSync(path.resolve('.githooks/pre-commit'), path.join(minRepo, '.githooks', 'pre-commit'));
	for (const f of ['secret-shapes.mjs', 'secret-patterns.mjs', 'safe-spawn.cjs']) {
		fs.copyFileSync(path.resolve('project/.claude', f), path.join(minRepo, 'project', '.claude', f));
	}
	fs.writeFileSync(path.join(minRepo, 'clean.js'), 'const ok = 1;\n');
	git(minRepo, 'add', 'clean.js');
	const hookRun = spawnSync('sh', [path.join(minRepo, '.githooks', 'pre-commit')], { cwd: minRepo, encoding: 'utf8' });
	if (hookRun.status !== 0) {
		faults.push(`pre-commit failed when scripts/comment-label-check.mjs is absent: status=${hookRun.status} err=${hookRun.stderr}`);
	}
	assert.deepEqual(faults, []);
});
