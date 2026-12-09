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
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();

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
	const root = kitTemp.makeTemp('round-zero-');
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

// why: catches a newline joining two commands in one hook command passing the shell-token gate (sweep S1F2)
test('round-zero fails a hook command that joins two commands with a newline', () => {
	const hookSettings = (commands) => JSON.stringify({ hooks: { Stop: [{ hooks: commands.map((command) => ({ type: 'command', command })) }] } });
	withTree((root) => {
		write(root, '.claude/settings.json', hookSettings(['node a.js\nnode b.js']));
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		// pin: 3 the finding line is the report's frozen text, read in the CI log
		assert.match(r.out, /settings\.json: hook command 1 holds the shell token/, 'the shell-token gate names it, not only the parser');
		write(root, '.claude/settings.json', hookSettings(['node a.js']));
		assert.equal(roundZero(root).code, 0, 'one command on one line still passes');
	});
});

// why: catches a shell word behind a prefix command or a less common shell passing the wrapper gate (sweep S1F3)
test('round-zero fails a shell behind a nice, timeout, nohup, xargs or busybox prefix and the fish, tcsh, mksh or wsl shells', () => {
	const hookSettings = (commands) => JSON.stringify({ hooks: { Stop: [{ hooks: commands.map((command) => ({ type: 'command', command })) }] } });
	withTree((root) => {
		const names = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9'];
		const commands = [
			'nice sh -c "node n1.cjs"', 'timeout 5 bash -c "node n2.cjs"', 'nohup zsh -c "node n3.cjs"', 'xargs dash -c "node n4.cjs"',
			'busybox ash -c "node n5.cjs"', 'fish -c "node n6.cjs"', 'tcsh -c "node n7.cjs"', 'mksh -c "node n8.cjs"', 'wsl node n9.cjs',
		];
		write(root, '.claude/settings.json', hookSettings(commands));
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		for (const n of names) assert.ok(r.out.includes(`${n}.cjs`), `${n}.cjs is named: ${r.out}`);
		write(root, '.claude/settings.json', hookSettings(['node .claude/not-a-shell.cjs', 'nice node .claude/plain.cjs']));
		assert.equal(roundZero(root).code, 0, 'a prefix with no shell behind it passes');
	});
});

// why: catches a computed Date key, a bare Date call and a computed performance key passing the clock gate (sweep S1F4)
test('round-zero flags Date["now"](), a bare Date() call and performance["now"]()', () => {
	withTree((root) => {
		write(root, 'tests/computed-now.test.mjs', 'export const a = Date["now"]();\n');
		write(root, 'tests/bare-date.test.mjs', 'export const b = Date();\n');
		write(root, 'tests/computed-perf.test.mjs', "export const c = performance['now']();\n");
		write(root, 'tests/lookalike.test.mjs', 'const myDate = (x) => x;\nexport const d = myDate(1);\n');
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		for (const f of ['computed-now', 'bare-date', 'computed-perf']) assert.match(r.out, new RegExp(`${f}\\.test\\.mjs`), `${f} is named: ${r.out}`);
		assert.doesNotMatch(r.out, /lookalike\.test\.mjs/, 'a name that only ends in Date is no clock read');
	});
});

// why: catches the lexer reading a slash after a closing brace or after ++ as a regex and blanking a clock read (sweep S1F5)
test('round-zero flags Date.now after a division that follows a closing brace or a ++', () => {
	withTree((root) => {
		write(root, 'tests/after-brace.test.mjs', 'let t = {} /1; t = Date.now(); let z = 1/ 1;\nexport { t, z };\n');
		write(root, 'tests/after-incr.test.mjs', 'let i = 0; i++ /2; const s = Date.now(); let y = 3/ 1;\nexport { i, s, y };\n');
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /after-brace\.test\.mjs:1 clock read Date\.now/);
		assert.match(r.out, /after-incr\.test\.mjs:1 clock read Date\.now/);
		assert.doesNotMatch(r.out, /ok\.test\.mjs/);
	});
});

// why: catches process substitution <( and >( passing as no shell token (sweep S1F6)
test('round-zero names <( and >( as shell tokens in a hook command', () => {
	const hookSettings = (commands) => JSON.stringify({ hooks: { Stop: [{ hooks: commands.map((command) => ({ type: 'command', command })) }] } });
	withTree((root) => {
		write(root, '.claude/settings.json', hookSettings(['node a.cjs <(node b.cjs)', 'node c.cjs >(cat)']));
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /hook command 1 holds the shell token "<\("/);
		assert.match(r.out, /hook command 2 holds the shell token ">\("/);
	});
});

// why: catches a gitignored .claude/settings.json never being judged by the hook gate (sweep S1F7)
test('round-zero judges a gitignored .claude/settings.json while still skipping other ignored files', () => {
	const hookSettings = (commands) => JSON.stringify({ hooks: { Stop: [{ hooks: commands.map((command) => ({ type: 'command', command })) }] } });
	withTree((root) => {
		const init = spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: root, encoding: 'utf8' });
		assert.equal(init.status, 0, init.stderr);
		write(root, '.gitignore', '.claude/settings*.json\nignored/\n');
		write(root, '.claude/settings.local.json', hookSettings(['node a.cjs && node b.cjs']));
		write(root, 'ignored/x.test.mjs', 'export const stamp = Date.now();\n');
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		// pin: 3 the finding line is the report's frozen text, read in the CI log
		assert.match(r.out, /settings\.local\.json: hook command 1 holds the shell token "&&"/);
		assert.doesNotMatch(r.out, /x\.test\.mjs/, 'an ignored code file is still not judged');
	});
});

// why: catches new Date() and performance.now() in a test file going unflagged (sweep S10F2)
test('round-zero names new Date() and performance.now() planted in a test file', () => {
	withTree((root) => {
		write(root, 'tests/plant-date.test.mjs', 'export const a = new Date();\n');
		write(root, 'tests/plant-perf.test.mjs', 'export const b = performance.now();\n');
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /plant-date\.test\.mjs:1 clock read new Date/);
		assert.match(r.out, /plant-perf\.test\.mjs:1 clock read performance\.now/);
	});
});

// why: catches a semicolon or a pipe in a hook command, and a tree with no manifest and no settings, judged wrongly (sweep S10F3)
test('round-zero names a ; and a | hook command, and passes a tree with no twin manifest and no settings', () => {
	const hookSettings = (commands) => JSON.stringify({ hooks: { Stop: [{ hooks: commands.map((command) => ({ type: 'command', command })) }] } });
	withTree((root) => {
		write(root, '.claude/settings.json', hookSettings(['node a.cjs ; node b.cjs', 'node c.cjs | node d.cjs']));
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /hook command 1 holds the shell token ";"/);
		assert.match(r.out, /hook command 2 holds the shell token "\|"/);
	});
	const bare = kitTemp.makeTemp('round-zero-bare-');
	try {
		write(bare, 'tests/ok.test.mjs', 'export const two = 1 + 1;\n');
		const r = roundZero(bare);
		assert.equal(r.code, 0, `no manifest and no settings is clean: ${r.out}`);
		assert.match(r.out, /round-zero: clean/);
	} finally { fs.rmSync(bare, { recursive: true, force: true }); }
});

// why: catches an unlisted file basename copied across user/, project/ and scripts/ passing the twin gate (U1 brief line 124)
test('round-zero bans an unlisted basename that appears twice across user, project and scripts', () => {
	withTree((root) => {
		write(root, 'user/kit-tools/helper.cjs', 'module.exports = 1;\n');
		write(root, 'project/.claude/helper.cjs', 'module.exports = 2;\n');
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /helper\.cjs/, 'the duplicated basename is named');
		assert.doesNotMatch(r.out, /twin\.cjs/, 'a basename the manifest lists as a twin group is no finding');
		fs.rmSync(path.join(root, 'project/.claude/helper.cjs'));
		assert.equal(roundZero(root).code, 0, 'one copy of the name passes');
	});
});

// why: catches a day-0 plan writing a row key beyond the close tag and the note through state.mjs (U1 brief line 125)
test('round-zero --day0 --apply refuses a plan entry that sets any key but the close tag and the note, and writes nothing', () => {
	const dir = kitTemp.makeTemp('round-zero-day0-');
	try {
		const list = path.join(dir, '_List.jsonl');
		const seed = '{"id":"A-1","note":"old"}\n';
		fs.writeFileSync(list, seed);
		write(dir, '.claude/state.mjs', "import fs from 'node:fs';\nconst a = process.argv.slice(2);\nif (a[0] === 'item') fs.appendFileSync(new URL('../_List.jsonl', import.meta.url), `${JSON.stringify(a)}\\n`);\nelse console.log('open: 1');\n");
		const run = (plan) => {
			const planFile = path.join(dir, 'plan.json');
			fs.writeFileSync(planFile, JSON.stringify(plan));
			const r = spawnSync(process.execPath, [SCRIPT, '--day0', '--list', list, '--plan', planFile, '--apply'], { encoding: 'utf8' });
			return { code: r.status, out: `${r.stdout}${r.stderr}` };
		};
		const bad = run({ close: [{ id: 'A-1', reason: 'done', severity: 'low' }], fold: [{ id: 'A-2', into: 'A-1', status: 'open' }] });
		assert.equal(bad.code, 1, bad.out);
		assert.match(bad.out, /severity/, 'the first stray key is named');
		assert.match(bad.out, /status/, 'the second stray key is named');
		assert.equal(fs.readFileSync(list, 'utf8'), seed, 'nothing is written to the list');
		const ok = run({ close: [{ id: 'A-1', reason: 'done' }], fold: [{ id: 'A-2', into: 'A-1' }] });
		assert.equal(ok.code, 0, ok.out);
		assert.match(fs.readFileSync(list, 'utf8'), /"A-2"/, 'a plan of close and fold entries only still applies');
	} finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// why: catches a labelled or case block read as an object so a slash after it hides a clock read or reports an unclosed brace (sweep SD-C1)
test('round-zero reads a slash after a labelled or case block as a regex and after an object value as a division', () => {
	withTree((root) => {
		write(root, 'tests/label.test.mjs', "L: { } /'/.test(s); const t = Date.now(); const u = /'/;\nexport { t, u };\n");
		write(root, 'tests/case.test.mjs', "export function f(k, s) { switch (k) { case 1: { } /'/.test(s); const t = Date.now(); break; } }\n");
		write(root, 'tests/object.test.mjs', 'const o = { a: 1 } / 2; const t = Date.now(); let z = 4/ 2;\nexport { o, t, z };\n');
		write(root, 'tests/case-clean.test.mjs', 'export function g(k) { switch (k) { case 1: { x(); } break; } }\n');
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /label\.test\.mjs:1 clock read Date\.now/);
		assert.match(r.out, /case\.test\.mjs:1 clock read Date\.now/);
		assert.match(r.out, /object\.test\.mjs:1 clock read Date\.now/);
		assert.doesNotMatch(r.out, /case-clean\.test\.mjs/, 'a case block with a plain call is clean');
		assert.doesNotMatch(r.out, /cannot be read as JavaScript/);
	});
});

// why: catches a function or class expression body read as a block so a slash after it starts a regex and hides a clock read (sweep SD-C2)
test('round-zero reads a slash after a function or class expression body as a division, and after a declaration as a regex', () => {
	withTree((root) => {
		write(root, 'tests/fn-expr.test.mjs', 'const f = function () { return 1; } / 2; const t = Date.now(); let z = 4/ 2;\nexport { f, t, z };\n');
		write(root, 'tests/class-expr.test.mjs', 'const C = class { } / 2; const t = Date.now(); let z = 4/ 2;\nexport { C, t, z };\n');
		write(root, 'tests/arg-expr.test.mjs', 'run(1, function () { } / 2, 3); const t = Date.now(); let z = 4/ 2;\nexport { t, z };\n');
		write(root, 'tests/decl.test.mjs', "function g() { }\n/'/.test(s); const t = Date.now(); const u = /'/;\nexport { g, t, u };\n");
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		for (const f of ['fn-expr', 'class-expr', 'arg-expr']) assert.match(r.out, new RegExp(`${f}\\.test\\.mjs:1 clock read Date\\.now`), `${f} is named: ${r.out}`);
		assert.match(r.out, /decl\.test\.mjs:2 clock read Date\.now/, 'a declaration body then a regex still reads the clock');
		assert.doesNotMatch(r.out, /cannot be read as JavaScript/);
	});
});

// why: catches optional-chain, globalThis, computed-member, destructured and aliased clock reads passing the clock gate (sweep SD-C3)
test('round-zero flags Date?.now(), globalThis.Date(), Date[k](), { now } = Date, an alias of Date, process.uptime() and performance.timeOrigin', () => {
	withTree((root) => {
		const planted = {
			optional: 'export const a = Date?.now();\n',
			'global-call': 'export const b = globalThis.Date();\n',
			'global-new': 'export const c = new globalThis.Date();\n',
			'computed-var': "const k = 'now';\nexport const d = Date[k]();\n",
			'computed-tpl': 'export const e = Date[`now`]();\n',
			destructure: 'const { now } = Date;\nexport const f = now();\n',
			alias: 'const D = Date;\nexport const g = D.now();\n',
			uptime: 'export const h = process.uptime();\n',
			origin: 'export const i = performance.timeOrigin;\n',
		};
		for (const [name, text] of Object.entries(planted)) write(root, `tests/${name}.test.mjs`, text);
		write(root, 'tests/lookalike.test.mjs', "// Date, performance and process.uptime are only named here\nconst myDate = 1;\nconst note = 'Date and performance';\nexport const j = { Date: 1, myDate }.myDate;\n");
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		for (const name of Object.keys(planted)) assert.match(r.out, new RegExp(`tests/${name}\\.test\\.mjs:\\d+ clock read`), `${name} is named: ${r.out}`);
		assert.doesNotMatch(r.out, /lookalike\.test\.mjs/, 'a name, a string and a comment are no clock read');
	});
});

// why: catches a shell behind env -S after a prefix, and watch or flock -c running its argument through a shell (sweep SD-C4)
test('round-zero fails env -S behind a prefix, watch and flock -c, and passes nice node and flock with no -c', () => {
	const hookSettings = (commands) => JSON.stringify({ hooks: { Stop: [{ hooks: commands.map((command) => ({ type: 'command', command })) }] } });
	withTree((root) => {
		write(root, '.claude/settings.json', hookSettings([
			'nice env -S "sh -c \'node s1.cjs\'"', 'FOO=1 nice env -S "bash -c \'node s2.cjs\'"', 'watch -n 5 "node s3.cjs"', 'flock /tmp/rz.lock -c "node s4.cjs"',
		]));
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		for (const n of ['s1', 's2', 's3', 's4']) assert.ok(r.out.includes(`${n}.cjs`), `${n}.cjs is named: ${r.out}`);
		write(root, '.claude/settings.json', hookSettings(['nice node a.js', 'flock /tmp/rz.lock node b.cjs']));
		assert.equal(roundZero(root).code, 0, 'a prefix or a lock with no shell behind it passes');
	});
});

// why: catches a duplicate basename passing because two twin groups each list a copy, or because case or .mjs/.cjs hides it (sweep SD-C5)
test('round-zero covers a duplicate name only when one twin group lists every copy, comparing case-folded stems of .mjs/.cjs/.js', () => {
	withTree((root) => {
		write(root, 'user/a/shared.cjs', TWIN);
		write(root, 'project/b/shared.cjs', TWIN);
		write(root, 'user/c/shared.cjs', TWIN);
		write(root, 'project/d/shared.cjs', TWIN);
		const twinGroup = { name: 'twin-group', files: ['user/a/twin.cjs', 'project/b/twin.cjs'] };
		write(root, '.kit/twin-manifest.json', JSON.stringify({ groups: [
			twinGroup,
			{ name: 'shared-1', files: ['user/a/shared.cjs', 'project/b/shared.cjs'] },
			{ name: 'shared-2', files: ['user/c/shared.cjs', 'project/d/shared.cjs'] },
		] }));
		const split = roundZero(root);
		assert.equal(split.code, 1, split.out);
		assert.match(split.out, /duplicate basename shared\.cjs/, 'four copies split across two groups are unwatched');
		write(root, '.kit/twin-manifest.json', JSON.stringify({ groups: [
			twinGroup,
			{ name: 'shared-all', files: ['user/a/shared.cjs', 'project/b/shared.cjs', 'user/c/shared.cjs', 'project/d/shared.cjs'] },
		] }));
		assert.equal(roundZero(root).code, 0, 'one group listing every copy passes');
		write(root, 'user/e/Helper.cjs', TWIN);
		write(root, 'project/f/helper.mjs', TWIN);
		const folded = roundZero(root);
		assert.equal(folded.code, 1, folded.out);
		assert.match(folded.out, /duplicate basename/i, 'Helper.cjs and helper.mjs are one name');
	});
});

// why: catches a clock read hidden behind a misread slash and a guard hook that can never block
test('U3a K500 Intake #3 round-zero lexJs closes all 10 escape families and hookGate audits channels -> U3a-S3', async () => {
	const { lexJs } = await import('../scripts/round-zero.mjs');
	const CLOCK = 'Date.' + 'now()';
	const tick = '`';
	const afterHead = (head) => `${head} /${tick}/.test(s);\nconst t = ${CLOCK};\n// ${tick}\n`;
	const divided = (name) => `const a = ${name} / 2; const t = ${CLOCK}; const b = a / 2;\n`;
	const families = {
		'a variable named async': `let async = 4;\n${divided('async')}`,
		'async as a call argument': `f(async / 2, ${CLOCK} / 1);\n`,
		'an object inside a template hole': `const s = ${tick}\${ { a: {} / 1, t: ${CLOCK} / 1 } }${tick};\n`,
		'an object after a spread': `const o = { ...{ a: {} / 1, t: ${CLOCK} / 1 } };\n`,
		'a regex after if': afterHead('if (a)'),
		'a regex after while': afterHead('while (0)'),
		'a regex after for': afterHead('for (;0;)'),
		'a regex after for-of': afterHead('for (const x of [])'),
		'a regex after for await': afterHead('for await (const x of [])'),
		'a variable named of': `const of = 4;\n${divided('of')}`,
	};
	const hidden = Object.entries(families).filter(([, src]) => !(lexJs(src).code || '').includes(CLOCK)).map(([name]) => name);
	assert.deepEqual(hidden, [], 'no family hides a clock read');
	assert.equal((lexJs(`if (a) /${CLOCK}/.test(s);\n`).code || '').includes(CLOCK), false, 'a clock name inside a regex is no read');
	assert.ok((lexJs(`const m = (a + b) / 2; const t = ${CLOCK}; const n = m / 2;\n`).code || '').includes(CLOCK), 'a plain bracket still divides');
	assert.equal(lexJs(`for (const c of /${tick}/.source) {}\n`).error, undefined, 'a regex may follow of in a for head');
	assert.equal(lexJs(`const f = async () => /${tick}/;\n`).error, undefined, 'async before an arrow is a modifier');

	const wired = (event, extra, source = '') => withTree((root) => {
		write(root, '.claude/note.cjs', `${source}\n`);
		const hook = { type: 'command', command: 'node', args: ['.claude/note.cjs'], ...extra };
		write(root, '.claude/settings.json', JSON.stringify({ hooks: { [event]: [{ hooks: [hook] }] } }));
		return roundZero(root);
	});
	const guarded = wired('PreToolUse', { onFailure: 'block' });
	assert.equal(guarded.code, 0, guarded.out);
	const bare = "process.stdout.write(JSON.stringify({ systemMessage: 'run the tests' }));";
	const other = "process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'x' } }));";
	for (const [what, r, word] of [
		['a guard with no onFailure', wired('PreToolUse', {}), /onFailure/],
		['a background guard', wired('PreToolUse', { onFailure: 'block', async: true }), /async/],
		['a rewake guard', wired('PreToolUse', { onFailure: 'block', asyncRewake: true }), /asyncRewake/],
		['a bare systemMessage', wired('PostToolUse', {}, bare), /systemMessage/],
		['a mismatched event name', wired('PostToolUse', {}, other), /hookEventName/],
	]) {
		assert.equal(r.code, 1, `${what} is a finding: ${r.out}`);
		assert.match(r.out, word, what);
	}
	withTree((root) => {
		for (const f of ['coherence-audit', 'test-contract', 'other-clock']) write(root, `tests/${f}.test.mjs`, `export const t = ${CLOCK};\n`);
		const r = roundZero(root);
		assert.match(r.out, /other-clock\.test\.mjs/);
		assert.doesNotMatch(r.out, /coherence-audit\.test\.mjs|test-contract\.test\.mjs/, 'both timing suites are allowed a clock');
	});
});

// why: catches the tracked skill mirror failing round zero, and a drifted or stray copy hiding behind it
// planted: {"file":"scripts/round-zero.mjs","was":"groups.some((g) => open.every((f) => g.has(f)))","to":"true"}
test('U3a EVT-0041 round-zero duplicateGate allows tracked .agents/skills mirrors without hiding accidental duplicates -> U3a-S3', () => {
	withTree((root) => {
		const git = (...args) => assert.equal(spawnSync('git', ['-C', root, '-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null', ...args]).status, 0, `git ${args[0]}`);
		for (const dir of ['user/skills', 'project/.agents/skills']) {
			write(root, `${dir}/adr/audit.mjs`, 'export const adr = 1;\n');
			write(root, `${dir}/pr-body/audit.mjs`, 'export const body = 2;\n');
			write(root, `${dir}/adr/slots.mjs`, 'export const slots = 3;\n');
		}
		git('init', '-q', '-b', 'main');
		git('add', '-A');
		const mirrored = roundZero(root);
		assert.equal(mirrored.code, 0, `an exact tracked mirror is no duplicate: ${mirrored.out}`);
		write(root, 'project/.agents/skills/adr/slots.mjs', 'export const slots = 4;\n');
		const drifted = roundZero(root);
		assert.equal(drifted.code, 1, drifted.out);
		assert.match(drifted.out, /slots\.mjs/, 'a mirror copy that drifted is named');
		write(root, 'project/.agents/skills/adr/slots.mjs', 'export const slots = 3;\n');
		write(root, 'scripts/slots.mjs', 'export const slots = 3;\n');
		const stray = roundZero(root);
		assert.equal(stray.code, 1, stray.out);
		assert.match(stray.out, /scripts\/slots\.mjs/, 'a third copy outside the mirror is named');
	});
});

// why: catches a second run that reports the same tree differently or drops what the first one named
test('U3a repeat: round-zero lexJs and test-integrity run twice emit deterministic byte-identical diagnostics -> U3a-S3', async () => {
	const { lexJs } = await import('../scripts/round-zero.mjs');
	const src = `const of = 4;\nconst a = of / 2; const t = ${'Date.' + 'now()'}; const b = a / 2;\n`;
	assert.deepEqual(lexJs(src), lexJs(src));
	withTree((root) => {
		write(root, 'tests/clock.test.mjs', src);
		const first = roundZero(root);
		assert.equal(first.code, 1, `the read behind the divide is named: ${first.out}`);
		assert.equal(roundZero(root).out, first.out);
	});
	const dir = kitTemp.makeTemp('round-zero-repeat-');
	const git = (...args) => {
		const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
		assert.equal(r.status, 0, `git ${args[0]}: ${r.stderr}`);
		return r.stdout.trim();
	};
	const added = "test('adds', () => {\n  assert.equal(1 + 1, 2);\n});\n";
	git('init', '-q', '-b', 'main');
	write(dir, 'tests/add.test.mjs', added);
	git('add', '-A');
	git('commit', '-q', '-m', 'base');
	const base = git('rev-parse', 'HEAD');
	write(dir, 'tests/add.test.mjs', added.replace('assert.equal(1 + 1, 2)', 'assert.ok(1 + 1)'));
	git('commit', '-q', '-a', '-m', 'retest: loosen the case');
	const rows = path.join(kitTemp.makeTemp('round-zero-rows-'), 'rows.json');
	const judge = () => spawnSync(process.execPath, [path.resolve('scripts/test-integrity.mjs'), base, '--retests', rows], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' } });
	const one = judge();
	assert.equal(one.status, 1, `the loosened retest is a finding: ${one.stdout}`);
	const written = fs.readFileSync(rows, 'utf8');
	assert.equal(judge().stdout, one.stdout);
	assert.equal(fs.readFileSync(rows, 'utf8'), written);
});

// why: catches $( or a backtick hidden in single quotes inside double quotes, and a shell wrapper split by adjacent quotes, passing the hook gate (sweep R2-F2)
// planted: {"file":"scripts/round-zero.mjs","was":".map((m) => m[0].replace(/\"([^\"]*)\"|'([^']*)'/g, '$1$2'));","to":".map((m) => m[0]);"}
test('B6 R2-F2 round-zero hookGate flags $( and backticks in double-quoted single quotes, a quote-split shell wrapper and a PS nested sub-expression', () => {
	const hookSettings = (commands) => JSON.stringify({ hooks: { Stop: [{ hooks: commands.map((command) => ({ type: 'command', command })) }] } });
	const planted = { f2a: `node "'$(echo f2a)'"`, f2b: 'node "\'`echo f2b`\'"', f2c: `s''h -c "node f2c.cjs"`, f2d: `node "$(echo f2d)"` };
	withTree((root) => {
		for (const [name, command] of Object.entries(planted)) {
			write(root, '.claude/settings.json', hookSettings([command]));
			const r = roundZero(root);
			assert.equal(r.code, 1, `${name} is a finding: ${r.out}`);
		}
		write(root, '.claude/settings.json', hookSettings([`node "a b.cjs" 'x $(y)'`, 'node s.cjs']));
		const ok = roundZero(root);
		assert.equal(ok.code, 0, `single-quoted text and a plain node hook pass: ${ok.out}`);
	});
});

// why: catches a clock read through { Date: D } destructuring, a backtick computed key on globalThis or process, and an escaped key passing the clock gate (sweep R2-F6)
// planted: {"file":"scripts/round-zero.mjs","was":" && !inPattern(lexed.code, m.index);","to":";"}
test('B6 R2-F6 round-zero jsGate flags { Date: D } = globalThis, globalThis[`Date`], process[`hrtime`] and an escaped key, and passes { Date: 1 }', () => {
	withTree((root) => {
		const planted = {
			'f6-destructure': 'const { Date: D } = globalThis;\nexport const a = D.now();\n',
			'f6-global-tpl': 'export const b = globalThis[`Date`].now();\n',
			'f6-hrtime-tpl': 'export const c = process[`hrtime`]();\n',
			'f6-escaped': "export const d = globalThis['\\x44ate'].now();\n",
		};
		for (const [name, text] of Object.entries(planted)) write(root, `tests/${name}.test.mjs`, text);
		write(root, 'tests/f6-literal.test.mjs', 'export const e = { Date: 1, performance: 2 };\nconst f = (x) => ({ Date: x });\nexport const g = f(1);\n');
		const r = roundZero(root);
		assert.equal(r.code, 1, r.out);
		for (const name of Object.keys(planted)) assert.match(r.out, new RegExp(`tests/${name}\\.test\\.mjs:\\d+ clock read`), `${name} is named: ${r.out}`);
		assert.doesNotMatch(r.out, /f6-literal\.test\.mjs/, 'an object literal key is no clock read');
	});
});
