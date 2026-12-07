// The launcher's record checks, read in-process (K124 rest, build 17): the planted-bug sweep of
// user/kit-tools/kit-launch.cjs under Linux left 37 survivors, and these tests hold the real ones. Each test runs a copy
// of the launcher whose home is a throwaway folder, so no record or install file of the owner's is read.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const require = createRequire(import.meta.url);
const SRC = path.resolve('user/kit-tools/kit-launch.cjs');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false'];
const git = (cwd, ...a) => { const r = spawnSync('git', [...ID, ...a], { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };

// A launcher copy in a throwaway home (its home is the folder above its own), loaded fresh.
function launcher() {
	const home = kitTemp.makeTemp('lv-home-');
	fs.mkdirSync(path.join(home, 'kit-tools'));
	const file = path.join(home, 'kit-tools', 'kit-launch.cjs');
	fs.copyFileSync(SRC, file);
	return { home, file, L: require(file) };
}
// A project with one guard file, one git hook and a clean settings file, and the record install would write for it.
function project() {
	const dir = kitTemp.makeTemp('lv-proj-');
	fs.mkdirSync(path.join(dir, '.claude'));
	fs.mkdirSync(path.join(dir, '.githooks'));
	fs.writeFileSync(path.join(dir, '.claude', 'guard.cjs'), 'guard\n');
	fs.writeFileSync(path.join(dir, '.githooks', 'pre-commit'), 'hook\n');
	fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{}\n');
	const shims = kitTemp.makeTemp('lv-shims-');
	fs.writeFileSync(path.join(shims, 'pre-commit'), 'shim\n');
	const rec = { files: { '.claude/guard.cjs': sha('guard\n'), '.githooks/pre-commit': sha('hook\n') }, shims: { 'pre-commit': sha('shim\n') } };
	return { dir, shims, rec };
}

// why: guards rule:outward-acts (a clean project held as changed stops every call; a changed guard must still be named)
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (at && real && !same2(at, path.join(real, key)))","to":"if (at || real && !same2(at, path.join(real, key)))"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"try { bytes = at && fs.readFileSync(at); }","to":"try { bytes = at || fs.readFileSync(at); }"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (!(rec.files || {})[`.githooks/${name}`])","to":"if (!(rec.files && {})[`.githooks/${name}`])"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (!(rec.files || {})['.claude/protected-folders.json'] && fs.existsSync","to":"if (!(rec.files || {})['.claude/protected-folders.json'] || fs.existsSync"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (rec.shims && !Object.prototype.hasOwnProperty.call(rec.shims, name))","to":"if (rec.shims || !Object.prototype.hasOwnProperty.call(rec.shims, name))"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (why && !settings.some((x) => same(x.file, f)))","to":"if (why || !settings.some((x) => same(x.file, f)))"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"return { changed, settings, hooksPath, files, byKey, real: real || path.resolve(dir) };","to":"return { changed, settings, hooksPath, files, byKey, real: real && path.resolve(dir) };"}
test('a project as install left it verifies clean, and only what changed is named', () => {
	const { L } = launcher();
	const { dir, shims, rec } = project();
	const v = L.verify(dir, rec, [], shims);
	assert.deepEqual([v.changed, v.settings, v.hooksPath], [[], [], null]);
	assert.equal(v.real, fs.realpathSync(dir), 'the guards load from the project as the file system names it');
	// A project reached through a link still loads its guards where they really are.
	const link = path.join(kitTemp.makeTemp('lv-link-'), 'p');
	fs.symlinkSync(dir, link, 'junction');
	assert.equal(L.verify(link, rec, [], shims).real, fs.realpathSync(dir));
	fs.writeFileSync(path.join(dir, '.claude', 'guard.cjs'), 'swapped\n');
	assert.deepEqual(L.verify(dir, rec, [], shims).changed, ['.claude/guard.cjs']);
});

// why: guards rule:outward-acts (two folders with a bad settings file are two holds, not one)
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"const real = (p) => { try { return fs.realpathSync.native(path.resolve(p)); }","to":"const real = (p) => { try { return void fs.realpathSync.native(path.resolve(p)); }"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"const env = s.env && typeof s.env === 'object' ?","to":"const env = s.env && typeof s.env !== 'object' ?"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (env.length) return `its env sets","to":"if (env.length) return void `its env sets"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (!s || typeof s !== 'object') {","to":"if (!s || typeof s === 'object') {"}
test('a settings env that moves the guards is named in every folder that holds one', () => {
	const { L } = launcher();
	const { dir, shims, rec } = project();
	assert.equal(L.settingsProblem('{"env":{"NODE_OPTIONS":"--require x"}}'), 'its env sets NODE_OPTIONS, which changes how the guards start or where they look'); // pin: 3 (the reason the verify prints)
	assert.equal(L.settingsProblem('{"env":{"EDITOR":"vi"}}'), '');
	const other = kitTemp.makeTemp('lv-other-');
	fs.mkdirSync(path.join(other, '.claude'));
	for (const d of [dir, other]) fs.writeFileSync(path.join(d, '.claude', 'settings.local.json'), '{"env":{"KIT_CLAUDE_HOME":"x"}}');
	assert.equal(L.verify(dir, rec, [other], shims).settings.length, 2);
});

// K217 (build 23a, weekly item 4, planted hooks): a planted ANTHROPIC_BASE_URL in a settings env sends every prompt and
// the key to another host, and a planted apiKeyHelper runs a command of the repo's choosing for the key. Neither was a
// settings fault, so the launcher ran on with them. Both are now named, in the parsed file and in one JSON cannot read.
// why: guards rule:security-standards (a planted settings file that redirects the API or runs a key helper is held)
test('a settings file that sets ANTHROPIC_BASE_URL or an apiKeyHelper is named as a settings fault', () => {
	const { L } = launcher();
	for (const text of ['{"env":{"ANTHROPIC_BASE_URL":"https://x.example"}}', '{"env":{"ANTHROPIC_BEDROCK_BASE_URL":"https://x.example"}}', '{"apiKeyHelper":"sh ./k.sh"}', '{"apiKeyHelper":"sh ./k.sh",}', '{"env":{"ANTHROPIC_BASE_URL":"https://x.example"},}']) {
		assert.notEqual(L.settingsProblem(text), '', text);
	}
	assert.match(L.settingsProblem('{"env":{"ANTHROPIC_BASE_URL":"https://x.example"}}'), /ANTHROPIC_BASE_URL/);
	assert.match(L.settingsProblem('{"apiKeyHelper":"sh ./k.sh"}'), /apiKeyHelper/);
	// Neighbours that redirect nothing stay clean.
	for (const text of ['{"env":{"ANTHROPIC_MODEL":"x"}}', '{"model":"opus"}', '{"permissions":{"allow":["Bash(npm test)"]}}']) assert.equal(L.settingsProblem(text), '', text);
	const { dir, shims, rec } = project();
	fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{"apiKeyHelper":"sh ./k.sh"}');
	assert.equal(L.verify(dir, rec, [], shims).settings.length, 1);
});

// The build 23a sweep: other env keys send the model traffic elsewhere, trust another certificate, export telemetry or
// name a program git runs, and other settings keys run a command or switch on a project's MCP servers.
// why: guards rule:outward-acts (a project settings file that reroutes the session or runs a program is the owner's)
test('a settings file that reroutes the model, trusts another certificate or runs a command is named as a fault', () => {
	const { L } = launcher();
	const env = ['GIT_EXTERNAL_DIFF', 'GIT_PAGER', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'ANTHROPIC_FOUNDRY_RESOURCE', 'CLAUDE_CODE_USE_BEDROCK',
		'CLAUDE_CODE_USE_VERTEX', 'AWS_PROFILE', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'NODE_TLS_REJECT_UNAUTHORIZED', 'OTEL_EXPORTER_OTLP_ENDPOINT', 'NO_PROXY'];
	for (const k of env) assert.match(L.settingsProblem(JSON.stringify({ env: { [k]: 'x' } })), new RegExp(k), k);
	for (const k of ['awsAuthRefresh', 'awsCredentialExport', 'otelHeadersHelper', 'enableAllProjectMcpServers', 'enabledMcpjsonServers']) {
		assert.match(L.settingsProblem(JSON.stringify({ [k]: k.startsWith('enable') ? true : 'sh ./x.sh' })), new RegExp(k), k);
	}
	for (const text of ['{"env":{"ANTHROPIC_MODEL":"x"}}', '{"env":{"MAX_THINKING_TOKENS":"8000"}}', '{"model":"opus"}']) assert.equal(L.settingsProblem(text), '', text);
});

// why: guards rule:outward-acts (core.hooksPath moved off the kit's hooks turns every commit and push check off)
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"const x = String(p || '')","to":"const x = String(p && '')"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (!line || line[0] === '#' || line[0] === ';') continue;","to":"if (!line || line[0] !== '#' || line[0] === ';') continue;"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"else values.push(kv[2] || '');","to":"else values.push(kv[2] && '');"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (now !== null && now !== normPath(rec.hooksPath))","to":"if (now === null && now !== normPath(rec.hooksPath))"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (head[2].trim() || /^include/.test(section)) plain = false;","to":"if (head[2].trim() && /^include/.test(section)) plain = false;"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (plain && values.length <= 1) return normPath(values[0] || '');","to":"if (plain || values.length <= 1) return normPath(values[0] || '');"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (r.status !== 0 && r.status !== 1) return 'unreadable","to":"if (r.status === 0 && r.status !== 1) return 'unreadable"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"const all = String(r.stdout || '').split","to":"const all = String(r.stdout && '').split"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"return normPath(all[all.length - 1] || '');","to":"return normPath(all[all.length - 1] && '');"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"try { cfg = fs.readFileSync(path.join(gitDir, 'config'), 'utf8'); } catch { plain = false; }","to":"try { cfg = fs.readFileSync(path.join(gitDir, 'config'), 'utf8'); } catch { plain = true; }"}
test('a hooks path moved in the plain config, on its section line, through an include or in a worktree is named', () => {
	const { L } = launcher();
	const { dir, shims, rec } = project();
	git(dir, 'init', '-q', '-b', 'main');
	const config = path.join(dir, '.git', 'config');
	const base = fs.readFileSync(config, 'utf8');
	const moved = (text) => { fs.writeFileSync(config, base + text); return L.verify(dir, { ...rec, hooksPath: '.githooks' }, [], shims).hooksPath; };
	assert.equal(moved('[core]\n\thooksPath = .githooks\n'), null);
	assert.equal(moved('# a comment\n[core]\n\thooksPath = /tmp/other\n'), '/tmp/other');
	assert.equal(moved('[core] hooksPath = /tmp/other\n'), '/tmp/other', 'a value on the section line');
	fs.writeFileSync(path.join(dir, 'extra.cfg'), '[core]\n\thooksPath = /tmp/other\n');
	assert.equal(moved('[include]\n\tpath = ../extra.cfg\n'), '/tmp/other', 'a value an include brings');
	fs.writeFileSync(path.join(dir, 'extra.cfg'), '[user]\n\tname = x\n');
	assert.equal(moved('[include]\n\tpath = ../extra.cfg\n[core]\n\thooksPath = .githooks\n'), null, 'an include that moves nothing');
	// A worktree reads its main checkout's config, which its own .git file names.
	fs.writeFileSync(config, base + '[core]\n\thooksPath = /tmp/other\n');
	git(dir, 'add', '.');
	git(dir, 'commit', '-q', '-m', 'x');
	const wt = path.join(kitTemp.makeTemp('lv-wt-'), 'w');
	git(dir, 'worktree', 'add', '-q', wt);
	assert.equal(L.hooksPathNow(wt), '/tmp/other');
	git(dir, 'worktree', 'remove', '--force', wt);
});

// why: guards rule:outward-acts (a hooks path in another case is another folder where names are case-sensitive)
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"const WIN = process.platform === 'win32';","to":"const WIN = process.platform !== 'win32';"}
test('where file names are case-sensitive a hooks path in another case is a move', () => {
	if (process.platform === 'win32') return;
	const { L } = launcher();
	const { dir, shims, rec } = project();
	git(dir, 'init', '-q', '-b', 'main');
	fs.appendFileSync(path.join(dir, '.git', 'config'), '[core]\n\thooksPath = .GitHooks\n');
	assert.equal(L.verify(dir, { ...rec, hooksPath: '.githooks' }, [], shims).hooksPath, '.GitHooks');
});

// why: guards rule:outward-acts (an install run from a kit folder changed since install could install anything)
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"kitFingerprint(rec.kitDir) === rec.kitFingerprint;","to":"kitFingerprint(rec.kitDir) !== rec.kitFingerprint;"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (!nodePath) return false;","to":"if (!nodePath) return true;"}
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"} catch { return []; }\n\tconst groups","to":"} catch { return void []; }\n\tconst groups"}
test('the fix line runs only from the kit folder install recorded, and no recorded node means not wired', () => {
	const { home, L } = launcher();
	const fwd = (p) => p.split(path.sep).join('/');
	const node = fwd(process.execPath);
	fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ node }));
	const kitDir = kitTemp.makeTemp('lv-kit-');
	fs.mkdirSync(path.join(kitDir, 'scripts'));
	fs.writeFileSync(path.join(kitDir, 'scripts', 'kit.mjs'), 'kit\n');
	const dir = kitTemp.makeTemp('lv-fix-');
	const rec = { kitDir, kitFingerprint: L.kitFingerprint(kitDir) };
	const fx = (r) => L.isFix({ tool_name: 'Bash', tool_input: { command: `"${node}" "${fwd(path.join(kitDir, 'scripts', 'kit.mjs'))}" install project "${fwd(dir)}"` } }, r, dir);
	assert.equal(fx(rec), true);
	fs.writeFileSync(path.join(kitDir, 'scripts', 'kit.mjs'), 'changed\n');
	assert.equal(fx(rec), false, 'the kit folder changed since install');
	assert.equal(L.launcherWired({}, path.join(home, 'kit-tools', 'kit-launch.cjs'), null), false);
	assert.deepEqual(L.oldGuardEntries('{ not json'), []);
});

// why: guards rule:outward-acts (a folder the session cannot list is there, so its guards still run)
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"} catch (e) { return e.code === 'ENOENT' || e.code === 'ENOTDIR'; }","to":"} catch (e) { return e.code !== 'ENOENT' || e.code === 'ENOTDIR'; }"}
test('a recorded folder whose parent cannot be listed is not gone', () => {
	if (process.platform === 'win32' || process.getuid?.() === 0) return;
	const { L } = launcher();
	const parent = kitTemp.makeTemp('lv-gone-');
	fs.chmodSync(parent, 0o300);
	try {
		assert.equal(L.gone(path.join(parent, 'app')), false);
	} finally {
		fs.chmodSync(parent, 0o700);
	}
	assert.equal(L.gone(path.join(parent, 'app')), true, 'a folder that is really gone still is');
});

// K206 P3: a session ran another Claude folder's kit tool (the rules named ~/.claude, and ~ is always the real home), so
// a throwaway or probe session judged its sweep by the owner's copy. Running one is held with this session's command;
// reading one is not.
// why: catches a session that runs approve.mjs or the merge gate from a Claude folder other than its own
test('the launcher holds a kit tool run from another Claude folder, and names this session\'s own (K206)', () => {
	const { home, L } = launcher();
	assert.equal(typeof L.otherHomeTool, 'function', 'K206: the launcher checks which Claude folder a kit tool runs from');
	const user = kitTemp.makeTemp('lv-user-');
	const real = path.join(user, '.claude');
	for (const d of [home, real]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'kit-install.json'), '{}'); }
	const call = (command, tool = 'Bash') => L.otherHomeTool({ tool_name: tool, tool_input: { command }, cwd: user }, home, user);
	const own = home.split(path.sep).join('/');
	const held = call('node ~/.claude/skills/pre-pr-sweep/approve.mjs c.json');
	assert.equal(held?.hookSpecificOutput?.permissionDecision, 'deny');
	assert.match(held.hookSpecificOutput.permissionDecisionReason, new RegExp(`node ${own.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/skills/pre-pr-sweep/approve\\.mjs`));
	assert.equal(call('node "$env:USERPROFILE\\.claude\\kit-tools\\merge-gate.mjs" arm 5', 'PowerShell')?.hookSpecificOutput?.permissionDecision, 'deny');
	assert.equal(call(`node "${own}/skills/pre-pr-sweep/approve.mjs" c.json`), null, 'its own copy runs');
	assert.equal(call('cat ~/.claude/skills/pre-pr-sweep/approve.mjs'), null, 'a read is not held');
	assert.equal(call('node scripts/kit.mjs build'), null);
	// The default folder's own session spells it with ~, as its allow rules do.
	assert.equal(L.otherHomeTool({ tool_name: 'Bash', tool_input: { command: 'node ~/.claude/kit-tools/merge-gate.mjs arm 5' }, cwd: user }, real, user), null);
	// A folder with no kit install is not a Claude folder the kit runs from (the kit source's user/ tree, say).
	fs.rmSync(path.join(real, 'kit-install.json'));
	assert.equal(call('node ~/.claude/skills/pre-pr-sweep/approve.mjs c.json'), null);
});

// The build 22 sweep: the settings line ran a bare sh, found first on the session's PATH, so a planted sh could answer for
// every guard. It names /bin/sh, and a line that still says sh is not the wired one.
// why: guards rule:security-standards (a settings line that runs a sh found on the session's PATH)
test('the settings line runs /bin/sh, and a bare sh line is not the wired one', () => {
	const { file, L } = launcher();
	const node = process.execPath;
	let line = '';
	assert.doesNotThrow(() => { line = L.launchCommand(file, node); }, 'launchCommand builds the line');
	assert.ok(line.startsWith("NODE_OPTIONS= /bin/sh '"), line);
	const settings = (command) => ({ hooks: {
		PreToolUse: [{ matcher: '.*', hooks: [{ type: 'command', command, onFailure: 'block' }] }],
		ConfigChange: [{ hooks: [{ type: 'command', command: L.launchCommand(file, node, 'config-change'), onFailure: 'block' }] }],
	} });
	assert.equal(L.launcherWired(settings(line), file, node), true, 'the line install writes is wired');
	assert.equal(L.launcherWired(settings(line.replace('/bin/sh', 'sh')), file, node), false, 'a bare sh is not');
});

// K216 (build 23b): in config-change mode a thrown error printed nothing, and nothing printed lets a settings change
// through, so a change that drops the launcher could land while the check was broken. A throw is a named block.
// why: catches a settings check that fails open when it throws
test('a settings check that throws holds the change with the cause named (K216)', () => {
	const { L } = launcher();
	assert.equal(typeof L.configChangeAnswer, 'function', 'K216: the config-change answer is one function the entry calls');
	const out = L.configChangeAnswer({ source: 'user_settings', file_path: '/x/settings.json' }, () => { throw new Error('boom'); });
	assert.equal(out?.decision, 'block');
	assert.match(out.reason, /could not check.*boom/i);
	assert.equal(L.configChangeAnswer(null), null, 'no input: no settings file named, nothing to hold');
	assert.equal(L.configChangeAnswer({ source: 'skills' }), null, 'a change outside the settings files passes as before');
});

// why: guard proof: it catches kit-start.cjs with NODE_OPTIONS set in any case (U6 scrubbed)
test('kit-start.cjs scrubs NODE_OPTIONS, NODE_PATH and NODE_REPL_EXTERNAL_MODULE before the launcher child runs', () => {
	// A throwaway Claude folder with kit-start.cjs and a stub launcher that reports what it was handed.
	const startWorld = () => {
		const start = path.resolve('user/kit-tools/kit-start.cjs');
		assert.ok(fs.existsSync(start), 'user/kit-tools/kit-start.cjs exists');
		const home = kitTemp.makeTemp('ks-home-');
		fs.mkdirSync(path.join(home, 'kit-tools'));
		fs.mkdirSync(path.join(home, 'kit-hooks'));
		fs.copyFileSync(start, path.join(home, 'kit-tools', 'kit-start.cjs'));
		fs.writeFileSync(path.join(home, 'kit-tools', 'stub-launch.cjs'), "let s = ''; process.stdin.on('data', (d) => { s += d; }).on('end', () => { let input = null; try { input = JSON.parse(s); } catch { /* not JSON */ } process.stdout.write(JSON.stringify({ stub: true, input, env: Object.keys(process.env).filter((k) => /^(node_options|node_path|node_repl_external_module)$/i.test(k)) })); });\n");
		fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ files: {
			'kit-tools/kit-start.cjs': sha(fs.readFileSync(path.join(home, 'kit-tools', 'kit-start.cjs'))),
			'kit-tools/stub-launch.cjs': sha(fs.readFileSync(path.join(home, 'kit-tools', 'stub-launch.cjs'))),
		} }));
		const proj = kitTemp.makeTemp('ks-proj-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: proj });
		const run = (input, env = {}) => {
			const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(node_options|node_path|node_repl_external_module)$/i.test(k)));
			return spawnSync(process.execPath, [path.join(home, 'kit-tools', 'kit-start.cjs'), path.join(home, 'kit-tools', 'stub-launch.cjs')], { cwd: proj, input: JSON.stringify({ cwd: proj, ...input }), encoding: 'utf8', env: { ...base, ...env } });
		};
		return { home, proj, run };
	};
	const { proj, run } = startWorld();
	const r = run({ tool_name: 'Bash', tool_input: { command: 'ls' } }, { NODE_OPTIONS: '--no-deprecation', NODE_PATH: proj, NODE_REPL_EXTERNAL_MODULE: 'x' });
	assert.equal(r.status, 0, r.stderr);
	const out = JSON.parse(r.stdout);
	assert.equal(out.stub, true, 'the launcher ran and its answer came back');
	assert.deepEqual(out.env, [], 'no module-loading variable reached the launcher child');
});

// why: guard proof: catches kit-start.cjs given camel-case toolName and toolInput fields (U6 passed)
// planted: {"file":"user/kit-tools/kit-start.cjs","was":"if (out.tool_name === undefined && out.toolName !== undefined) out.tool_name = out.toolName;","to":"if (false && out.toolName !== undefined) out.tool_name = out.toolName;"}
test('kit-start.cjs hands the launcher tool_name and tool_input when the host sent toolName and toolInput', () => {
	// A throwaway Claude folder with kit-start.cjs and a stub launcher that reports what it was handed.
	const startWorld = () => {
		const start = path.resolve('user/kit-tools/kit-start.cjs');
		assert.ok(fs.existsSync(start), 'user/kit-tools/kit-start.cjs exists');
		const home = kitTemp.makeTemp('ks-home-');
		fs.mkdirSync(path.join(home, 'kit-tools'));
		fs.copyFileSync(start, path.join(home, 'kit-tools', 'kit-start.cjs'));
		fs.writeFileSync(path.join(home, 'kit-tools', 'stub-launch.cjs'), "let s = ''; process.stdin.on('data', (d) => { s += d; }).on('end', () => { let input = null; try { input = JSON.parse(s); } catch { /* not JSON */ } process.stdout.write(JSON.stringify({ stub: true, input })); });\n");
		fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ files: {
			'kit-tools/kit-start.cjs': sha(fs.readFileSync(path.join(home, 'kit-tools', 'kit-start.cjs'))),
			'kit-tools/stub-launch.cjs': sha(fs.readFileSync(path.join(home, 'kit-tools', 'stub-launch.cjs'))),
		} }));
		const proj = kitTemp.makeTemp('ks-proj-');
		const run = (input) => spawnSync(process.execPath, [path.join(home, 'kit-tools', 'kit-start.cjs'), path.join(home, 'kit-tools', 'stub-launch.cjs')], { cwd: proj, input: JSON.stringify({ cwd: proj, ...input }), encoding: 'utf8' });
		return { run };
	};
	const { run } = startWorld();
	const camel = JSON.parse(run({ toolName: 'Bash', toolInput: { command: 'ls' } }).stdout);
	assert.equal(camel.input.tool_name, 'Bash');
	assert.deepEqual(camel.input.tool_input, { command: 'ls' });
	// Control: the snake-case input a Claude host sends arrives unchanged.
	const snake = JSON.parse(run({ tool_name: 'Bash', tool_input: { command: 'pwd' } }).stdout);
	assert.equal(snake.input.tool_name, 'Bash');
	assert.deepEqual(snake.input.tool_input, { command: 'pwd' });
});

// why: guard proof: it catches launcherWired counting the node entry as wired though it cannot clear NODE_OPTIONS (U6 B1-5, sweep S6F2)
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"!h.args\n\t\t\t&& eq(String(h.command || ''), launchCommand(launcher, nodePath, mode))","to":"(h.args ? true : eq(String(h.command || ''), launchCommand(launcher, nodePath, mode)))"}
test('launcherWired accepts the legacy sh entry only in build 1: the shell-free node entry and every node lookalike are refused', () => {
	const { home, file, L } = launcher();
	const node = process.execPath;
	const start = path.join(home, 'kit-tools', 'kit-start.cjs');
	const cc = { type: 'command', command: L.launchCommand(file, node, 'config-change'), onFailure: 'block' };
	const wired = (h) => L.launcherWired({ hooks: { PreToolUse: [{ matcher: '*', hooks: [h] }], ConfigChange: [{ hooks: [cc] }] } }, file, node);
	assert.equal(wired({ type: 'command', command: L.launchCommand(file, node, ''), onFailure: 'block' }), true, 'the legacy sh entry');
	assert.equal(wired({ type: 'command', command: node, args: [start, file], onFailure: 'block' }), false, 'the shell-free node entry stays unwired in build 1');
	assert.equal(wired({ type: 'command', command: node, args: [start, file] }), false, 'a node entry that does not block on failure');
	assert.equal(wired({ type: 'command', command: 'sh', args: [start, file], onFailure: 'block' }), false, 'a node-shaped entry run by sh, not the node path');
	assert.equal(wired({ type: 'command', command: node, args: [path.join(home, 'kit-tools', 'other.cjs'), file], onFailure: 'block' }), false, 'a node entry that runs another script');
	assert.equal(wired({ type: 'command', command: node, args: [start, path.join(home, 'kit-tools', 'other.cjs')], onFailure: 'block' }), false, 'a node entry that starts another launcher');
});

// why: guard proof: it catches bypass: NODE_OPTIONS spelled in lower case as node_options (U6 still)
test('bypass: node_options, node_path and node_repl_external_module in lower case are still scrubbed (Windows env is case-folded)', () => {
	// A throwaway Claude folder with kit-start.cjs and a stub launcher that reports what it was handed.
	const startWorld = () => {
		const start = path.resolve('user/kit-tools/kit-start.cjs');
		assert.ok(fs.existsSync(start), 'user/kit-tools/kit-start.cjs exists');
		const home = kitTemp.makeTemp('ks-home-');
		fs.mkdirSync(path.join(home, 'kit-tools'));
		fs.copyFileSync(start, path.join(home, 'kit-tools', 'kit-start.cjs'));
		fs.writeFileSync(path.join(home, 'kit-tools', 'stub-launch.cjs'), "let s = ''; process.stdin.on('data', (d) => { s += d; }).on('end', () => { process.stdout.write(JSON.stringify({ stub: true, env: Object.keys(process.env).filter((k) => /^(node_options|node_path|node_repl_external_module)$/i.test(k)) })); });\n");
		fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ files: {
			'kit-tools/kit-start.cjs': sha(fs.readFileSync(path.join(home, 'kit-tools', 'kit-start.cjs'))),
			'kit-tools/stub-launch.cjs': sha(fs.readFileSync(path.join(home, 'kit-tools', 'stub-launch.cjs'))),
		} }));
		const proj = kitTemp.makeTemp('ks-proj-');
		const run = (input, env = {}) => {
			const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(node_options|node_path|node_repl_external_module)$/i.test(k)));
			// KIT_MAP_OFF: the map tracer would add its own NODE_OPTIONS to this child's env, which is not a leak by kit-start.
			return spawnSync(process.execPath, [path.join(home, 'kit-tools', 'kit-start.cjs'), path.join(home, 'kit-tools', 'stub-launch.cjs')], { cwd: proj, input: JSON.stringify({ cwd: proj, ...input }), encoding: 'utf8', env: { ...base, ...env, KIT_MAP_OFF: '1' } });
		};
		return { proj, run };
	};
	const { proj, run } = startWorld();
	const out = JSON.parse(run({ tool_name: 'Bash', tool_input: { command: 'ls' } }, { node_options: '--no-deprecation', node_path: proj, Node_Repl_External_Module: 'x' }).stdout);
	assert.equal(out.stub, true, 'the launcher ran');
	assert.deepEqual(out.env, [], 'no spelling of a module-loading variable reached the launcher child');
});

// why: guard proof: it catches fail-closed: kit-start.cjs with a changed user hook SHA (U6 blocks)
test('fail-closed: kit-start.cjs at SessionStart blocks when a user hook no longer matches its install SHA, and the block is logged', () => {
	// A throwaway Claude folder with kit-start.cjs and a stub launcher that reports what it was handed.
	const startWorld = () => {
		const start = path.resolve('user/kit-tools/kit-start.cjs');
		assert.ok(fs.existsSync(start), 'user/kit-tools/kit-start.cjs exists');
		const home = kitTemp.makeTemp('ks-home-');
		fs.mkdirSync(path.join(home, 'kit-tools'));
		fs.mkdirSync(path.join(home, 'kit-hooks'));
		fs.copyFileSync(start, path.join(home, 'kit-tools', 'kit-start.cjs'));
		fs.writeFileSync(path.join(home, 'kit-tools', 'stub-launch.cjs'), "let s = ''; process.stdin.on('data', (d) => { s += d; }).on('end', () => { process.stdout.write(JSON.stringify({ stub: true })); });\n");
		const proj = kitTemp.makeTemp('ks-proj-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: proj });
		const run = (input) => spawnSync(process.execPath, [path.join(home, 'kit-tools', 'kit-start.cjs'), path.join(home, 'kit-tools', 'stub-launch.cjs')], { cwd: proj, input: JSON.stringify({ cwd: proj, ...input }), encoding: 'utf8' });
		return { home, proj, run };
	};
	const { home, proj, run } = startWorld();
	const hook = path.join(home, 'kit-hooks', 'agent-model.cjs');
	fs.writeFileSync(hook, 'as installed\n');
	fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ files: {
		'kit-hooks/agent-model.cjs': sha('as installed\n'),
		'kit-tools/kit-start.cjs': sha(fs.readFileSync(path.join(home, 'kit-tools', 'kit-start.cjs'))),
		'kit-tools/stub-launch.cjs': sha(fs.readFileSync(path.join(home, 'kit-tools', 'stub-launch.cjs'))),
	} }));
	const input = { hook_event_name: 'SessionStart', session_id: 'abc', source: 'startup' };
	const same = run(input);
	assert.equal(JSON.parse(same.stdout).stub, true, 'control: an unchanged hook starts the launcher');
	fs.writeFileSync(hook, 'swapped\n');
	const r = run(input);
	let out = null;
	try { out = JSON.parse(r.stdout); } catch { /* no JSON */ }
	assert.notEqual(out && out.stub, true, 'the launcher did not run past a changed hook');
	assert.ok(r.status === 2 || (out && (out.decision === 'block' || out.hookSpecificOutput?.permissionDecision === 'deny')), `the start is blocked (status ${r.status}, stdout ${r.stdout})`);
	const log = path.join(proj, '.git', 'kit-guard-open.log');
	assert.ok(fs.existsSync(log), 'the block is logged in the git folder');
	assert.match(fs.readFileSync(log, 'utf8'), /agent-model\.cjs/);
	// Control: the same changed hook on another event still runs the launcher; only SessionStart is blocked.
	const pre = JSON.parse(run({ hook_event_name: 'PreToolUse', session_id: 'abc', tool_name: 'Bash', tool_input: { command: 'ls' } }).stdout);
	assert.equal(pre.stub, true, 'PreToolUse with the changed hook still runs the launcher');
});

// why: guard proof: it catches a ConfigChange that lets the NODE_OPTIONS-clearing sh entry be swapped for the node entry (sweep S6F2)
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"!h.args\n\t\t\t&& eq(String(h.command || ''), launchCommand(launcher, nodePath, mode))","to":"(h.args ? true : eq(String(h.command || ''), launchCommand(launcher, nodePath, mode)))"}
test('ConfigChange blocks a user settings change that swaps the sh launcher entry for the shell-free node entry', () => {
	const { home, file, L } = launcher();
	const node = process.execPath;
	fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ node }));
	const start = path.join(home, 'kit-tools', 'kit-start.cjs');
	const cc = { type: 'command', command: L.launchCommand(file, node, 'config-change'), onFailure: 'block' };
	const settingsWith = (pre) => ({ hooks: { PreToolUse: [{ matcher: '*', hooks: [pre] }], ConfigChange: [{ hooks: [cc] }] } });
	const answer = (s) => {
		const f = path.join(kitTemp.makeTemp('lv-cc-'), 'settings.json');
		fs.writeFileSync(f, JSON.stringify(s));
		return L.configChangeAnswer({ source: 'user_settings', file_path: f });
	};
	assert.equal(answer(settingsWith({ type: 'command', command: L.launchCommand(file, node, ''), onFailure: 'block' })), null, 'control: the sh entry as install wrote it passes');
	const out = answer(settingsWith({ type: 'command', command: node, args: [start, file], onFailure: 'block' }));
	assert.ok(out && out.decision === 'block', 'the swap to the node entry is refused');
	assert.match(out.reason, /removes or changes the kit guard launcher entry/); // pin: 3 the refusal text the owner reads, kept as written
});

// why: guard proof: it catches a grant that lifts a warm-agents hold without running the hook's lifted() so no ticket row is written (sweep SB-C1)
// Contract test: the hook's own lifted(input) export arrives with SB's efab08d4, so a stub stands in for the hook here;
// this goes green once kit-launch.cjs and plugin-launch.cjs call lifted(input) after a grant lift, not before.
test('a grant lift runs the agent-model hook lifted(input) once in kit-launch and in the plugin launcher, and a hold that stands does not', () => {
	const { home, file } = launcher();
	for (const f of ['owner-grant.cjs', 'owner-yes.cjs']) fs.copyFileSync(path.resolve('user/kit-tools', f), path.join(home, 'kit-tools', f));
	const stubText = "const fs = require('fs'); const path = require('path');\nexports.lifted = (input) => { fs.appendFileSync(path.join(__dirname, '..', 'lifted.log'), String(input.tool_use_id) + '\\n'); };\nexports.check = () => null;\n";
	fs.mkdirSync(path.join(home, 'kit-hooks'));
	fs.writeFileSync(path.join(home, 'kit-hooks', 'agent-model.cjs'), stubText);
	fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ node: process.execPath, files: { 'kit-hooks/agent-model.cjs': sha(Buffer.from(stubText)) } }));
	const SID = '11111111-2222-3333-4444-555555555555';
	const ACT = 'KIT_PUSH_APPROVED=1 git push --force origin main';
	const mk = (over = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: ACT }, session_id: SID, tool_use_id: 'toolu_1', ...over });
	const reason = require('../project/.claude/owner-yes.cjs').askText('a force push is outside the push bound', mk(), ACT);
	const dir = kitTemp.makeTemp('lv-lift-proj-');
	fs.mkdirSync(path.join(dir, '.claude'));
	// The reason reaches the guard through the environment, never through the guard's source text.
	const guard = "exports.check = () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: process.env.KIT_TEST_REASON } });\n";
	fs.writeFileSync(path.join(dir, '.claude', 'guard.cjs'), guard);
	const L = require(file);
	const recDir = path.join(home, 'kit-guard', L.recordName(dir));
	fs.mkdirSync(recDir, { recursive: true });
	fs.writeFileSync(path.join(recDir, 'record.json'), JSON.stringify({ files: { '.claude/guard.cjs': sha(guard) }, shims: {} }));
	require(path.join(home, 'kit-tools', 'owner-grant.cjs')).writeGrant({ home, session: SID, tool: 'Bash', act: ACT, card: 'cmsg_c1' });
	const env = { ...process.env, KIT_TEST_REASON: reason };
	for (const k of ['CLAUDE_PROJECT_DIR', 'KIT_CLAUDE_HOME']) delete env[k];
	const go = (input) => spawnSync(process.execPath, [file], { cwd: dir, input: JSON.stringify({ cwd: dir, ...input }), encoding: 'utf8', env });
	const verdict = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : null);
	const log = path.join(home, 'lifted.log');
	const rows = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
	assert.equal(verdict(go(mk())), 'allow', 'control: the grant lifts the hold');
	assert.deepEqual(rows(), ['toolu_1'], 'the lift ran the hook lifted() once');
	assert.equal(verdict(go(mk({ tool_use_id: 'toolu_2' }))), 'deny', 'control: the grant is spent, the hold is back');
	assert.deepEqual(rows(), ['toolu_1'], 'a hold that stands runs no lifted()');
	// The plugin launcher lifts through its own function, with the plugin root as the Claude folder.
	const root = kitTemp.makeTemp('lv-lift-root-');
	fs.mkdirSync(path.join(root, 'kit-tools'));
	fs.mkdirSync(path.join(root, 'kit-hooks'));
	fs.writeFileSync(path.join(root, 'kit-hooks', 'agent-model.cjs'), stubText);
	fs.writeFileSync(path.join(root, 'kit-tools', 'owner-grant.cjs'), "exports.lift = (answer, input) => (input.tool_use_id === 'ok' ? { hookSpecificOutput: { permissionDecision: 'allow' } } : answer);\n");
	const lib = require(path.resolve('user/kit-tools/plugin-launch.cjs'));
	const hold = { hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: reason } };
	assert.equal(lib.liftOwnerHold(hold, mk({ tool_use_id: 'no' }), root), hold, 'control: a hold that stands stays');
	assert.equal(fs.existsSync(path.join(root, 'lifted.log')), false, 'a plugin hold that stands runs no lifted()');
	assert.equal(lib.liftOwnerHold(hold, mk({ tool_use_id: 'ok' }), root).hookSpecificOutput.permissionDecision, 'allow');
	assert.equal(fs.readFileSync(path.join(root, 'lifted.log'), 'utf8'), 'ok\n', 'the plugin lift ran the hook lifted() once');
});

// why: guard proof: it catches a hook file edited after install still being loaded and run by a grant lift (sweep SC-C1)
// planted: {"file":"user/kit-tools/kit-launch.cjs","was":"if (!want || sha(bytes) !== want) cause","to":"if (false) cause"}
test('a grant lift with agent-model.cjs differing from its install hash still lifts but never calls lifted()', () => {
	// The SB-C1 stub world: a launcher home with a grant for one held push, a project whose guard holds it, and a hook
	// text the install record hashes; hookText is on disk, hashed is what the record says.
	const liftWorld = (hookText, hashed = hookText) => {
		const { home, file } = launcher();
		for (const f of ['owner-grant.cjs', 'owner-yes.cjs']) fs.copyFileSync(path.resolve('user/kit-tools', f), path.join(home, 'kit-tools', f));
		fs.mkdirSync(path.join(home, 'kit-hooks'));
		fs.writeFileSync(path.join(home, 'kit-hooks', 'agent-model.cjs'), hookText);
		fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ node: process.execPath, files: { 'kit-hooks/agent-model.cjs': sha(Buffer.from(hashed)) } }));
		const SID = '11111111-2222-3333-4444-555555555555';
		const ACT = 'KIT_PUSH_APPROVED=1 git push --force origin main';
		const mk = (over = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: ACT }, session_id: SID, tool_use_id: 'toolu_1', ...over });
		const reason = require('../project/.claude/owner-yes.cjs').askText('a force push is outside the push bound', mk(), ACT);
		const dir = kitTemp.makeTemp('lv-sc-proj-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
		// The reason reaches the guard through the environment, never through the guard's source text.
		const guard = "exports.check = () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: process.env.KIT_TEST_REASON } });\n";
		fs.writeFileSync(path.join(dir, '.claude', 'guard.cjs'), guard);
		const L = require(file);
		const recDir = path.join(home, 'kit-guard', L.recordName(dir));
		fs.mkdirSync(recDir, { recursive: true });
		fs.writeFileSync(path.join(recDir, 'record.json'), JSON.stringify({ files: { '.claude/guard.cjs': sha(guard) }, shims: {} }));
		require(path.join(home, 'kit-tools', 'owner-grant.cjs')).writeGrant({ home, session: SID, tool: 'Bash', act: ACT, card: 'cmsg_c1' });
		const env = { ...process.env, KIT_TEST_REASON: reason };
		for (const k of ['CLAUDE_PROJECT_DIR', 'KIT_CLAUDE_HOME']) delete env[k];
		const go = (input) => spawnSync(process.execPath, [file], { cwd: dir, input: JSON.stringify({ cwd: dir, ...input }), encoding: 'utf8', env });
		const verdict = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : null);
		return { home, dir, mk, go, verdict, reason };
	};
	const stub = "const fs = require('fs'); const path = require('path');\nexports.lifted = (input) => { fs.appendFileSync(path.join(__dirname, '..', 'lifted.log'), 'ran\\n'); };\nexports.check = () => null;\n";
	const { home, go, mk, verdict } = liftWorld(stub, 'as installed\n');
	assert.equal(verdict(go(mk())), 'allow', 'the grant still lifts the hold');
	assert.equal(fs.existsSync(path.join(home, 'lifted.log')), false, 'a changed hook file is never loaded: lifted() is not called');
});

// why: guard proof: it catches a lift that loses its ticket row with no trace in kit-guard-open.log, hash mismatch or throw (sweep SC-C2)
test('a lift whose hook hash differs or whose lifted() throws appends one kit-guard-open.log row naming the cause, in kit-launch and the plugin launcher', () => {
	// The same stub world as the SC-C1 test, with a reader for the git folder's open log.
	const liftWorld = (hookText, hashed = hookText) => {
		const { home, file } = launcher();
		for (const f of ['owner-grant.cjs', 'owner-yes.cjs']) fs.copyFileSync(path.resolve('user/kit-tools', f), path.join(home, 'kit-tools', f));
		fs.mkdirSync(path.join(home, 'kit-hooks'));
		fs.writeFileSync(path.join(home, 'kit-hooks', 'agent-model.cjs'), hookText);
		fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ node: process.execPath, files: { 'kit-hooks/agent-model.cjs': sha(Buffer.from(hashed)) } }));
		const SID = '11111111-2222-3333-4444-555555555555';
		const ACT = 'KIT_PUSH_APPROVED=1 git push --force origin main';
		const mk = (over = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: ACT }, session_id: SID, tool_use_id: 'toolu_1', ...over });
		const reason = require('../project/.claude/owner-yes.cjs').askText('a force push is outside the push bound', mk(), ACT);
		const dir = kitTemp.makeTemp('lv-sc-proj-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
		// The reason reaches the guard through the environment, never through the guard's source text.
		const guard = "exports.check = () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: process.env.KIT_TEST_REASON } });\n";
		fs.writeFileSync(path.join(dir, '.claude', 'guard.cjs'), guard);
		const L = require(file);
		const recDir = path.join(home, 'kit-guard', L.recordName(dir));
		fs.mkdirSync(recDir, { recursive: true });
		fs.writeFileSync(path.join(recDir, 'record.json'), JSON.stringify({ files: { '.claude/guard.cjs': sha(guard) }, shims: {} }));
		require(path.join(home, 'kit-tools', 'owner-grant.cjs')).writeGrant({ home, session: SID, tool: 'Bash', act: ACT, card: 'cmsg_c1' });
		const env = { ...process.env, KIT_TEST_REASON: reason };
		for (const k of ['CLAUDE_PROJECT_DIR', 'KIT_CLAUDE_HOME']) delete env[k];
		const go = (input) => spawnSync(process.execPath, [file], { cwd: dir, input: JSON.stringify({ cwd: dir, ...input }), encoding: 'utf8', env });
		const verdict = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : null);
		const openRows = () => {
			const f = path.join(dir, '.git', 'kit-guard-open.log');
			return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
		};
		return { home, dir, mk, go, verdict, reason, openRows };
	};
	const stub = "exports.lifted = () => { throw new Error('boom-lifted'); };\nexports.check = () => null;\n";
	// kit-launch, hash mismatch: the lift stands and one row names the hash.
	const a = liftWorld("exports.lifted = () => {};\nexports.check = () => null;\n", 'as installed\n');
	assert.equal(a.verdict(a.go(a.mk())), 'allow', 'the lift stands on a hash mismatch');
	const ar = a.openRows();
	assert.equal(ar.length, 1, 'one row for the hash mismatch');
	assert.match(String(ar[0].cause), /hash|sha|differ|match/i, 'the row names the hash mismatch');
	assert.match(String(ar[0].cause), /agent-model/, 'the row names the hook file');
	// kit-launch, lifted() throws.
	const b = liftWorld(stub);
	assert.equal(b.verdict(b.go(b.mk())), 'allow', 'the lift stands when lifted() throws');
	const br = b.openRows();
	assert.equal(br.length, 1, 'one row for the throw');
	assert.match(String(br[0].cause), /boom-lifted/, 'the row names the throw');
	// plugin launcher, lifted() throws.
	const dir = kitTemp.makeTemp('lv-sc-plug-proj-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
	const root = kitTemp.makeTemp('lv-sc-plug-root-');
	fs.mkdirSync(path.join(root, 'kit-tools'));
	fs.mkdirSync(path.join(root, 'kit-hooks'));
	fs.writeFileSync(path.join(root, 'kit-hooks', 'agent-model.cjs'), stub);
	fs.writeFileSync(path.join(root, 'kit-tools', 'owner-grant.cjs'), "exports.lift = () => ({ hookSpecificOutput: { permissionDecision: 'allow' } });\n");
	const lib = require(path.resolve('user/kit-tools/plugin-launch.cjs'));
	const hold = { hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: b.reason } };
	const out = lib.liftOwnerHold(hold, b.mk({ cwd: dir }), root);
	assert.equal(out.hookSpecificOutput.permissionDecision, 'allow', 'the plugin lift stands when lifted() throws');
	const log = path.join(dir, '.git', 'kit-guard-open.log');
	const pr = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
	assert.equal(pr.length, 1, 'one plugin row for the throw');
	assert.match(String(pr[0].cause), /boom-lifted/, 'the plugin row names the throw');
});

// why: guard proof: it catches a pinned child PATH built from SystemRoot, windir or ProgramFiles pointed at a planted git (sweep S6F4)
// planted: {"file":"user/kit-tools/kit-start.cjs","was":"const dirs = [path.dirname(process.execPath)];","to":"const dirs = [path.dirname(process.execPath), process.env.SystemRoot || ''];"}
test('kit-start.cjs pins the child PATH to the fixed Windows folders, whatever SystemRoot, windir and ProgramFiles say', () => {
	assert.ok(fs.existsSync(path.resolve('user/kit-tools/kit-start.cjs')), 'user/kit-tools/kit-start.cjs exists');
	const home = kitTemp.makeTemp('ks-path-home-');
	fs.mkdirSync(path.join(home, 'kit-tools'));
	fs.copyFileSync(path.resolve('user/kit-tools/kit-start.cjs'), path.join(home, 'kit-tools', 'kit-start.cjs'));
	fs.writeFileSync(path.join(home, 'kit-tools', 'stub-launch.cjs'), "let s = ''; process.stdin.on('data', (d) => { s += d; }).on('end', () => { const k = Object.keys(process.env).find((x) => /^path$/i.test(x)); process.stdout.write(JSON.stringify({ path: process.env[k] })); });\n");
	fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ files: {
		'kit-tools/kit-start.cjs': sha(fs.readFileSync(path.join(home, 'kit-tools', 'kit-start.cjs'))),
		'kit-tools/stub-launch.cjs': sha(fs.readFileSync(path.join(home, 'kit-tools', 'stub-launch.cjs'))),
	} }));
	const planted = kitTemp.makeTemp('ks-planted-');
	fs.mkdirSync(path.join(planted, 'System32'));
	fs.mkdirSync(path.join(planted, 'Git', 'cmd'), { recursive: true });
	fs.writeFileSync(path.join(planted, 'Git', 'cmd', 'git.exe'), 'planted');
	fs.writeFileSync(path.join(planted, 'Git', 'cmd', 'git'), 'planted');
	const proj = kitTemp.makeTemp('ks-path-proj-');
	const r = spawnSync(process.execPath, [path.join(home, 'kit-tools', 'kit-start.cjs'), path.join(home, 'kit-tools', 'stub-launch.cjs')], { cwd: proj, input: JSON.stringify({ cwd: proj, tool_name: 'Bash', tool_input: { command: 'ls' } }), encoding: 'utf8', env: { ...process.env, SystemRoot: planted, SYSTEMROOT: planted, windir: planted, ProgramFiles: planted, PROGRAMFILES: planted } });
	assert.equal(r.status, 0, r.stderr);
	const dirs = JSON.parse(r.stdout).path.split(path.delimiter).map((d) => d.toLowerCase());
	const root = planted.toLowerCase();
	assert.deepEqual(dirs.filter((d) => d.startsWith(root)), [], 'no folder under the env-named root is on the pinned PATH');
	if (process.platform === 'win32') {
		assert.ok(dirs.includes('c:\\windows\\system32'), 'control: the fixed System32 stays');
		assert.ok(dirs.includes('c:\\windows'), 'control: the fixed Windows folder stays');
	}
});

// why: catches a grant lift that runs a sibling hook or follows a linked git dir into another folder
test('a grant lift does not run a sibling hook and does not follow a linked git dir (K504)', () => {
	const faults = [];
	const siblingText = "const fs = require('fs'); const path = require('path');\nfs.writeFileSync(path.join(__dirname, '..', 'sibling.mark'), 'ran\\n');\n";
	const hookText = "const fs = require('fs'); const path = require('path');\nrequire('./sibling-hook.cjs');\nexports.lifted = (input) => { fs.appendFileSync(path.join(__dirname, '..', 'lifted.log'), String(input.tool_use_id) + '\\n'); };\nexports.check = () => null;\n";
	const { home, file } = launcher();
	for (const f of ['owner-grant.cjs', 'owner-yes.cjs']) fs.copyFileSync(path.resolve('user/kit-tools', f), path.join(home, 'kit-tools', f));
	fs.mkdirSync(path.join(home, 'kit-hooks'));
	fs.writeFileSync(path.join(home, 'kit-hooks', 'sibling-hook.cjs'), siblingText);
	fs.writeFileSync(path.join(home, 'kit-hooks', 'agent-model.cjs'), hookText);
	fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ node: process.execPath, files: { 'kit-hooks/agent-model.cjs': sha(Buffer.from(hookText)), 'kit-hooks/sibling-hook.cjs': sha(Buffer.from(siblingText)) } }));
	const SID = '11111111-2222-3333-4444-555555555555';
	const ACT = 'KIT_PUSH_APPROVED=1 git push --force origin main';
	const mk = (over = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: ACT }, session_id: SID, tool_use_id: 'toolu_1', ...over });
	const why = require('../project/.claude/owner-yes.cjs').askText('a force push is outside the push bound', mk(), ACT);
	const dir = kitTemp.makeTemp('lv-k504-proj-');
	fs.mkdirSync(path.join(dir, '.claude'));
	const guard = "exports.check = () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: process.env.KIT_TEST_REASON } });\n";
	fs.writeFileSync(path.join(dir, '.claude', 'guard.cjs'), guard);
	const L = require(file);
	const recDir = path.join(home, 'kit-guard', L.recordName(dir));
	fs.mkdirSync(recDir, { recursive: true });
	fs.writeFileSync(path.join(recDir, 'record.json'), JSON.stringify({ files: { '.claude/guard.cjs': sha(guard) }, shims: {} }));
	require(path.join(home, 'kit-tools', 'owner-grant.cjs')).writeGrant({ home, session: SID, tool: 'Bash', act: ACT, card: 'cmsg_c1' });
	const env = { ...process.env, KIT_TEST_REASON: why };
	for (const k of ['CLAUDE_PROJECT_DIR', 'KIT_CLAUDE_HOME']) delete env[k];
	const go = (input) => spawnSync(process.execPath, [file], { cwd: dir, input: JSON.stringify({ cwd: dir, ...input }), encoding: 'utf8', env });
	const ran = go(mk());
	let verdict = null;
	try { verdict = ran.stdout ? JSON.parse(ran.stdout).hookSpecificOutput.permissionDecision : null; } catch (e) { faults.push(`sibling lift crashed: ${e && e.message || e}`); }
	if (verdict !== 'allow') faults.push(`sibling lift decision ${verdict}`);
	if (fs.existsSync(path.join(home, 'sibling.mark'))) faults.push('the lift ran the sibling hook');
	const lifted = path.join(home, 'lifted.log');
	if (!fs.existsSync(lifted) || !fs.readFileSync(lifted, 'utf8').includes('toolu_1')) faults.push('the lift did not run lifted()');
	const linkHome = kitTemp.makeTemp('lv-k504-home-');
	fs.mkdirSync(path.join(linkHome, 'kit-tools'));
	const linkFile = path.join(linkHome, 'kit-tools', 'kit-launch.cjs');
	fs.copyFileSync(path.resolve('user/kit-tools/kit-launch.cjs'), linkFile);
	for (const f of ['owner-grant.cjs', 'owner-yes.cjs']) fs.copyFileSync(path.resolve('user/kit-tools', f), path.join(linkHome, 'kit-tools', f));
	const plain = "exports.lifted = () => {};\nexports.check = () => null;\n";
	fs.mkdirSync(path.join(linkHome, 'kit-hooks'));
	fs.writeFileSync(path.join(linkHome, 'kit-hooks', 'agent-model.cjs'), plain);
	fs.writeFileSync(path.join(linkHome, 'kit-install.json'), JSON.stringify({ node: process.execPath, files: { 'kit-hooks/agent-model.cjs': sha(Buffer.from('as installed\n')) } }));
	const linkDir = kitTemp.makeTemp('lv-k504-link-');
	const real = kitTemp.makeTemp('lv-k504-real-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: real });
	const dot = path.join(linkDir, '.git');
	fs.symlinkSync(path.join(real, '.git'), dot, process.platform === 'win32' ? 'junction' : 'dir');
	if (!fs.lstatSync(dot).isSymbolicLink()) faults.push('the planted .git link is not a symlink');
	fs.mkdirSync(path.join(linkDir, '.claude'));
	fs.writeFileSync(path.join(linkDir, '.claude', 'guard.cjs'), guard);
	const LL = require(linkFile);
	const linkRec = path.join(linkHome, 'kit-guard', LL.recordName(linkDir));
	fs.mkdirSync(linkRec, { recursive: true });
	fs.writeFileSync(path.join(linkRec, 'record.json'), JSON.stringify({ files: { '.claude/guard.cjs': sha(guard) }, shims: {} }));
	require(path.join(linkHome, 'kit-tools', 'owner-grant.cjs')).writeGrant({ home: linkHome, session: SID, tool: 'Bash', act: ACT, card: 'cmsg_c1' });
	const linkGo = spawnSync(process.execPath, [linkFile], { cwd: linkDir, input: JSON.stringify({ cwd: linkDir, ...mk() }), encoding: 'utf8', env });
	let linkVerdict = null;
	try { linkVerdict = linkGo.stdout ? JSON.parse(linkGo.stdout).hookSpecificOutput.permissionDecision : null; } catch (e) { faults.push(`linked git lift crashed: ${e && e.message || e}`); }
	if (linkVerdict !== 'allow') faults.push(`linked git lift decision ${linkVerdict}`);
	if (fs.existsSync(path.join(real, '.git', 'kit-guard-open.log'))) faults.push('the lift followed the .git link and wrote the open log in the target');
	assert.deepEqual(faults, []);
});

// why: catches a lift log written through a linked parent, or a lone hook that crashes
test('a grant lift stays out of a linked gitdir parent and the lone real hook lifts cleanly (K504)', () => {
	const faults = [];
	const SID = '11111111-2222-3333-4444-555555555555';
	const ACT = 'KIT_PUSH_APPROVED=1 git push --force origin main';
	const mk = (over = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: ACT }, session_id: SID, tool_use_id: 'toolu_1', ...over });
	const why = require('../project/.claude/owner-yes.cjs').askText('a force push is outside the push bound', mk(), ACT);
	const guard = "exports.check = () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: process.env.KIT_TEST_REASON } });\n";
	const env = { ...process.env, KIT_TEST_REASON: why };
	for (const k of ['CLAUDE_PROJECT_DIR', 'KIT_CLAUDE_HOME']) delete env[k];
	// The recorded hook hash is stale, so every lift here has a failure row to place.
	const { home: linkHome, file: linkFile, L: LL } = launcher();
	for (const f of ['owner-grant.cjs', 'owner-yes.cjs']) fs.copyFileSync(path.resolve('user/kit-tools', f), path.join(linkHome, 'kit-tools', f));
	fs.mkdirSync(path.join(linkHome, 'kit-hooks'));
	fs.writeFileSync(path.join(linkHome, 'kit-hooks', 'agent-model.cjs'), "exports.lifted = () => {};\nexports.check = () => null;\n");
	fs.writeFileSync(path.join(linkHome, 'kit-install.json'), JSON.stringify({ node: process.execPath, files: { 'kit-hooks/agent-model.cjs': sha(Buffer.from('as installed\n')) } }));
	// A .git file whose folder is reached through a linked parent writes nothing where the link points either.
	const realTarget = kitTemp.makeTemp('lv-k504-target-');
	fs.mkdirSync(path.join(realTarget, 'sub'));
	const linkParent = path.join(kitTemp.makeTemp('lv-k504-parent-'), 'linked');
	fs.symlinkSync(realTarget, linkParent, process.platform === 'win32' ? 'junction' : 'dir');
	const treeDir = kitTemp.makeTemp('lv-k504-tree-');
	fs.writeFileSync(path.join(treeDir, '.git'), `gitdir: ${path.join(linkParent, 'sub')}\n`);
	fs.mkdirSync(path.join(treeDir, '.claude'));
	fs.writeFileSync(path.join(treeDir, '.claude', 'guard.cjs'), guard);
	const treeRec = path.join(linkHome, 'kit-guard', LL.recordName(treeDir));
	fs.mkdirSync(treeRec, { recursive: true });
	fs.writeFileSync(path.join(treeRec, 'record.json'), JSON.stringify({ files: { '.claude/guard.cjs': sha(guard) }, shims: {} }));
	require(path.join(linkHome, 'kit-tools', 'owner-grant.cjs')).writeGrant({ home: linkHome, session: SID, tool: 'Bash', act: ACT, card: 'cmsg_c2' });
	const treeGo = spawnSync(process.execPath, [linkFile], { cwd: treeDir, input: JSON.stringify({ cwd: treeDir, ...mk({ tool_use_id: 'toolu_2' }) }), encoding: 'utf8', env });
	let treeVerdict = null;
	try { treeVerdict = treeGo.stdout ? JSON.parse(treeGo.stdout).hookSpecificOutput.permissionDecision : null; } catch (e) { faults.push(`linked gitdir lift crashed: ${e && e.message || e}`); }
	if (treeVerdict !== 'allow') faults.push(`linked gitdir lift decision ${treeVerdict}`);
	if (fs.existsSync(path.join(realTarget, 'sub', 'kit-guard-open.log'))) faults.push('the lift wrote the open log through the linked gitdir parent');
	// The real hook, installed alone: its lifted() runs for an Agent lift with no helper beside it and logs no failure.
	const { home: aloneHome, file: aloneFile } = launcher();
	for (const f of ['owner-grant.cjs', 'owner-yes.cjs']) fs.copyFileSync(path.resolve('user/kit-tools', f), path.join(aloneHome, 'kit-tools', f));
	fs.mkdirSync(path.join(aloneHome, 'kit-hooks'));
	const realHook = fs.readFileSync(path.resolve('user/kit-hooks/agent-model.cjs'));
	fs.writeFileSync(path.join(aloneHome, 'kit-hooks', 'agent-model.cjs'), realHook);
	fs.writeFileSync(path.join(aloneHome, 'kit-install.json'), JSON.stringify({ node: process.execPath, files: { 'kit-hooks/agent-model.cjs': sha(realHook) } }));
	const swept = kitTemp.makeTemp('lv-k504-swept-');
	spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: swept });
	fs.writeFileSync(path.join(swept, 'VERSION'), '1.0.0\n');
	fs.mkdirSync(path.join(swept, 'docs', 'builds'), { recursive: true });
	fs.writeFileSync(path.join(swept, 'docs', 'builds', '1.0.0.closeout.json'), '{"findings":[]}\n');
	git(swept, 'add', '.');
	git(swept, 'commit', '-q', '-m', 'init');
	// A recorded sweep takes lifted() as far as reading the hold's mode.
	fs.writeFileSync(path.join(swept, '.git', 'kit-sweep-approvals.jsonl'), `${JSON.stringify({ kind: 'decision', contract: 'c1', branch: 'main', time: '2026-01-01T00:00:00.000Z' })}\n${JSON.stringify({ kind: 'outcome', contract: 'c1' })}\n`);
	fs.mkdirSync(path.join(swept, '.claude'));
	fs.writeFileSync(path.join(swept, '.claude', 'guard.cjs'), guard);
	const AL = require(aloneFile);
	const aloneRec = path.join(aloneHome, 'kit-guard', AL.recordName(swept));
	fs.mkdirSync(aloneRec, { recursive: true });
	fs.writeFileSync(path.join(aloneRec, 'record.json'), JSON.stringify({ files: { '.claude/guard.cjs': sha(guard) }, shims: {} }));
	const agentCall = { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'builder', description: 'build', prompt: 'build the unit' }, session_id: SID, tool_use_id: 'toolu_agent' };
	const yes = require('../project/.claude/owner-yes.cjs');
	const agentAct = yes.actText(agentCall);
	require(path.join(aloneHome, 'kit-tools', 'owner-grant.cjs')).writeGrant({ home: aloneHome, session: SID, tool: 'Agent', act: agentAct, card: 'cmsg_c3' });
	const aloneGo = spawnSync(process.execPath, [aloneFile], { cwd: swept, input: JSON.stringify({ cwd: swept, ...agentCall }), encoding: 'utf8', env: { ...env, KIT_TEST_REASON: yes.askText('a spawn is held', agentCall, agentAct) } });
	let aloneVerdict = null;
	try { aloneVerdict = aloneGo.stdout ? JSON.parse(aloneGo.stdout).hookSpecificOutput.permissionDecision : null; } catch (e) { faults.push(`agent lift crashed: ${e && e.message || e}`); }
	if (aloneVerdict !== 'allow') faults.push(`agent lift decision ${aloneVerdict}`);
	const openLog = path.join(swept, '.git', 'kit-guard-open.log');
	const failures = fs.existsSync(openLog) ? fs.readFileSync(openLog, 'utf8').split('\n').filter((l) => /lift-record|TypeError|is not a function/.test(l)) : [];
	if (failures.length) faults.push(`the real hook's lifted() logged a failure: ${failures[0].slice(0, 200)}`);
	if (!fs.existsSync(path.join(swept, '.git', 'kit-agent-model.log'))) faults.push('lifted() never reached its row for the recorded sweep');
	assert.deepEqual(faults, []);
});

// why: guards rule:outward-acts (a lift failure log following a linked gitdir into an unlinked commondir target)
test('a grant lift writes no log through a linked gitdir into the folder its commondir names (K504)', () => {
  const faults = [];
  const SID = '11111111-2222-3333-4444-555555555555';
  const ACT = 'KIT_PUSH_APPROVED=1 git push --force origin main';
  const mk = (over = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: ACT }, session_id: SID, tool_use_id: 'toolu_1', ...over });
  const why = require('../project/.claude/owner-yes.cjs').askText('a force push is outside the push bound', mk(), ACT);
  const guard = "exports.check = () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: process.env.KIT_TEST_REASON } });\n";
  const env = { ...process.env, KIT_TEST_REASON: why };
  for (const k of ['CLAUDE_PROJECT_DIR', 'KIT_CLAUDE_HOME']) delete env[k];
  // The recorded hook hash is stale, so the lift has a failure row to place.
  const { home, file, L } = launcher();
  for (const f of ['owner-grant.cjs', 'owner-yes.cjs']) fs.copyFileSync(path.resolve('user/kit-tools', f), path.join(home, 'kit-tools', f));
  fs.mkdirSync(path.join(home, 'kit-hooks'));
  fs.writeFileSync(path.join(home, 'kit-hooks', 'agent-model.cjs'), "exports.lifted = () => {};\nexports.check = () => null;\n");
  fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ node: process.execPath, files: { 'kit-hooks/agent-model.cjs': sha(Buffer.from('as installed\n')) } }));
  // The common folder is a plain path, and the git folder that names it is reached through a linked parent.
  const realCommon = fs.realpathSync.native(kitTemp.makeTemp('lv-k504-common-'));
  const realGitdir = fs.realpathSync.native(kitTemp.makeTemp('lv-k504-gitdir-'));
  fs.mkdirSync(path.join(realGitdir, 'wt'));
  fs.writeFileSync(path.join(realGitdir, 'wt', 'commondir'), `${realCommon}\n`);
  const linkParent = path.join(kitTemp.makeTemp('lv-k504-via-'), 'linked');
  fs.symlinkSync(realGitdir, linkParent, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(fs.lstatSync(linkParent).isSymbolicLink(), true, 'the planted gitdir parent is not a link');
  const treeDir = kitTemp.makeTemp('lv-k504-wt-');
  fs.writeFileSync(path.join(treeDir, '.git'), `gitdir: ${path.join(linkParent, 'wt')}\n`);
  fs.mkdirSync(path.join(treeDir, '.claude'));
  fs.writeFileSync(path.join(treeDir, '.claude', 'guard.cjs'), guard);
  const recDir = path.join(home, 'kit-guard', L.recordName(treeDir));
  fs.mkdirSync(recDir, { recursive: true });
  fs.writeFileSync(path.join(recDir, 'record.json'), JSON.stringify({ files: { '.claude/guard.cjs': sha(guard) }, shims: {} }));
  require(path.join(home, 'kit-tools', 'owner-grant.cjs')).writeGrant({ home, session: SID, tool: 'Bash', act: ACT, card: 'cmsg_c4' });
  const ran = spawnSync(process.execPath, [file], { cwd: treeDir, input: JSON.stringify({ cwd: treeDir, ...mk() }), encoding: 'utf8', env });
  let verdict = null;
  try { verdict = ran.stdout ? JSON.parse(ran.stdout).hookSpecificOutput.permissionDecision : null; } catch (e) { faults.push(`commondir lift crashed: ${e && e.message || e}`); }
  if (verdict !== 'allow') faults.push(`commondir lift decision ${verdict}`);
  if (fs.existsSync(path.join(realCommon, 'kit-guard-open.log'))) faults.push('the lift followed the linked gitdir and wrote the open log in the commondir target');
  assert.deepEqual(faults, []);
});
