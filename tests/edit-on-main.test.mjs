// Build 6 U1: three U0a enforcers move from advice to a hold. The holds file enforces the spawn and spend holds, the
// edit-on-main hook refuses a tracked edit in any worktree that sits on main, and the design audit blocks a design with
// no edge checklist or an oversized format contract.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOKS = path.join(SRC, 'user', 'kit-hooks');
const HOOK = path.join(HOOKS, 'edit-on-main.cjs');
const AUDIT = path.join(SRC, 'user', 'kit-tools', 'design-audit.mjs');

const git = (dir, ...a) => {
	const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8' });
	assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
	return r.stdout;
};

// A repo whose main checkout is on main, with one tracked file and one ignore rule.
function repo() {
	const dir = path.join(kitTemp.makeTemp('on-main-'), 'app');
	fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
	git(dir, 'init', '-q', '-b', 'main');
	fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'export const a = 1;\n');
	fs.writeFileSync(path.join(dir, '.gitignore'), '*.log\n');
	git(dir, 'add', '.');
	git(dir, 'commit', '-qm', 'init');
	return dir;
}

function edit(cwd, file, tool = 'Edit') {
	const input = { tool_name: tool, tool_input: { file_path: file }, cwd, session_id: 's1', hook_event_name: 'PreToolUse' };
	const r = spawnSync(process.execPath, [HOOK], { cwd, input: JSON.stringify(input), encoding: 'utf8', timeout: 30000 });
	let decision = '';
	try { decision = JSON.parse(r.stdout).hookSpecificOutput.permissionDecision; } catch { /* no JSON answer */ }
	return { status: r.status, denied: r.status === 2 || decision === 'deny', out: `${r.stdout}${r.stderr}` };
}

// why: catches spend-breaker left in log mode or agent-model drifting from Owner #113 C4 log hold
// planted: {"file":"user/kit-hooks/holds.json","was":"{ \"id\": \"spend-breaker\", \"hook\": \"agent-model.cjs\", \"mode\": \"enforce\", \"tier\": \"high\" }","to":"{ \"id\": \"spend-breaker\", \"hook\": \"agent-model.cjs\", \"mode\": \"log\", \"tier\": \"high\" }"}
test('U1 holds.json promotes agent-model and spend-breaker holds to enforce', () => {
	const { holds } = JSON.parse(fs.readFileSync(path.join(HOOKS, 'holds.json'), 'utf8'));
	for (const [id, wantMode] of [['spend-breaker', 'enforce'], ['agent-model', 'log']]) {
		const found = holds.filter((h) => h.id === id);
		assert.equal(found.length, 1, `holds.json needs exactly one ${id} row`);
		assert.equal(found[0].mode, wantMode, id);
		assert.equal(found[0].hook, 'agent-model.cjs', id);
		assert.ok(['security', 'high', 'small'].includes(found[0].tier), `${id} tier ${found[0].tier}`);
	}
});

// why: catches an agent editing tracked files while a worktree sits on main
// planted: {"file":"user/kit-hooks/edit-on-main.cjs","was":"if (branch !== 'main') return null;","to":"if (branch !== 'mainx') return null;"}
test('U1 edit-on-main blocks tracked edits on main worktrees across all worktree types', () => {
	assert.ok(fs.existsSync(HOOK), 'user/kit-hooks/edit-on-main.cjs is missing');

	// The main checkout on main, and a linked worktree of it on a feature branch.
	const onMain = repo();
	for (const tool of ['Edit', 'Write']) {
		const r = edit(onMain, path.join(onMain, 'src', 'app.js'), tool);
		assert.equal(r.denied, true, `${tool} in the main checkout on main: ${r.out}`);
	}
	const ignored = path.join(onMain, 'debug.log');
	fs.writeFileSync(ignored, 'x\n');
	const logged = edit(onMain, ignored);
	assert.equal(logged.denied, false, `a gitignored file on main: ${logged.out}`);
	assert.equal(logged.status, 0, logged.out);
	const outside = edit(onMain, path.join(kitTemp.makeTemp('on-main-out-'), 'note.md'), 'Write');
	assert.equal(outside.denied, false, `a file outside every repo: ${outside.out}`);
	const featTree = path.join(path.dirname(onMain), 'feat-tree');
	git(onMain, 'worktree', 'add', '-q', '-b', 'feat/thing', featTree);
	const linkedFeat = edit(featTree, path.join(featTree, 'src', 'app.js'));
	assert.equal(linkedFeat.denied, false, `a linked worktree on a feature branch: ${linkedFeat.out}`);
	assert.equal(linkedFeat.status, 0, linkedFeat.out);

	// The reverse layout: the main checkout on a feature branch, a linked worktree on main.
	const other = repo();
	git(other, 'checkout', '-q', '-b', 'feat/work');
	const mainTree = path.join(path.dirname(other), 'main-tree');
	git(other, 'worktree', 'add', '-q', mainTree, 'main');
	const feat = edit(other, path.join(other, 'src', 'app.js'));
	assert.equal(feat.denied, false, `the main checkout on a feature branch: ${feat.out}`);
	assert.equal(feat.status, 0, feat.out);
	const linked = edit(mainTree, path.join(mainTree, 'src', 'app.js'));
	assert.equal(linked.denied, true, `a linked worktree on main: ${linked.out}`);
	// The target's worktree decides, not the folder the call came from.
	const across = edit(other, path.join(mainTree, 'src', 'app.js'));
	assert.equal(across.denied, true, `an edit into the main worktree from a feature folder: ${across.out}`);
});

// why: catches a design that reaches code with no edge checklist or a sprawling contract
// planted: {"file":"user/kit-tools/design-audit.mjs","was":"const MODE = 'block';","to":"const MODE = 'warn';"}
test('U1 design-audit blocks missing checklist and >100-line contracts with CRLF safety', () => {
	const dir = kitTemp.makeTemp('design-check-');
	const checklist = (n) => ['## Pre-Code Edge Checklist', '', ...['The empty and missing input, and what the user sees.',
		'The failure of each dependency, and that it fails closed.', 'The boundary the design must not cross.'].slice(0, n).map((t, i) => `${i + 1}. ${t}`), ''];
	const contract = (lines) => ['## Format contract', '', ...Array.from({ length: lines }, (_, i) => `allow: key-${i}`), ''];
	const check = (name, lines, eol = '\n') => {
		const file = path.join(dir, name);
		fs.writeFileSync(file, ['# Design', '', ...lines, '## Plan', '', 'Build it.', ''].join(eol));
		return spawnSync(process.execPath, [AUDIT, 'check', file], { cwd: dir, encoding: 'utf8', timeout: 30000 });
	};
	for (const eol of ['\n', '\r\n']) {
		const how = eol === '\n' ? 'LF' : 'CRLF';
		const good = check(`good-${how}.md`, [...checklist(3), ...contract(90)], eol);
		assert.equal(good.status, 0, `${how}: a full checklist and a 90-line contract pass: ${good.stdout}${good.stderr}`);
		const none = check(`none-${how}.md`, contract(5), eol);
		assert.notEqual(none.status, 0, `${how}: no checklist is blocked`);
		const two = check(`two-${how}.md`, checklist(2), eol);
		assert.notEqual(two.status, 0, `${how}: a two-item checklist is blocked`);
		const long = check(`long-${how}.md`, [...checklist(3), ...contract(120)], eol);
		assert.notEqual(long.status, 0, `${how}: a 120-line contract is blocked`);
	}
});

// why: catches edit-on-main missing from holds.json or left in log mode or wrong tier
// planted: {"file":"user/kit-hooks/holds.json","was":"{ \"id\": \"edit-on-main\", \"hook\": \"edit-on-main.cjs\", \"mode\": \"enforce\", \"tier\": \"high\" }","to":"{ \"id\": \"edit-on-main\", \"hook\": \"edit-on-main.cjs\", \"mode\": \"log\", \"tier\": \"high\" }"}
test('U1 holds.json lists edit-on-main as an enforcing high-tier hold', () => {
	const { holds } = JSON.parse(fs.readFileSync(path.join(HOOKS, 'holds.json'), 'utf8'));
	const found = holds.filter((h) => h.id === 'edit-on-main');
	assert.equal(found.length, 1, 'holds.json needs exactly one edit-on-main row');
	assert.equal(found[0].hook, 'edit-on-main.cjs', 'edit-on-main hook');
	assert.equal(found[0].mode, 'enforce', 'edit-on-main mode');
	assert.equal(found[0].tier, 'high', 'edit-on-main tier');
});

// why: catches Windows extended/UNC/admin-share paths, shell writes, malformed hook input, broken HEAD, tracked-ignored files, NotebookEdit, and junctions bypassing edit-on-main
// planted: {"file":"user/kit-hooks/edit-on-main.cjs","was":"if (SHELL_TOOLS.test(tool)) {","to":"if (false && SHELL_TOOLS.test(tool)) {"}
test('U1 sweep: edit-on-main blocks UNC/long/admin paths, shell writes, broken input/HEAD, tracked-ignored, NotebookEdit, and junctions', async () => {
	const { hostname } = await import('node:os');
	const onMain = repo();
	const featTree = path.join(path.dirname(onMain), 'feat-sweep');
	git(onMain, 'worktree', 'add', '-q', '-b', 'feat/u1-sweep', featTree);
	const appFile = path.join(onMain, 'src', 'app.js');
	const featAppFile = path.join(featTree, 'src', 'app.js');

	const runHook = (cwd, payload) => {
		const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
		const r = spawnSync(process.execPath, [HOOK], { cwd, input: raw, encoding: 'utf8', timeout: 30000 });
		let decision = '';
		try { decision = JSON.parse(r.stdout).hookSpecificOutput.permissionDecision; } catch { /* no JSON answer */ }
		return { status: r.status, denied: r.status === 2 || decision === 'deny', out: `${r.stdout}${r.stderr}` };
	};

	if (process.platform === 'win32') {
		const drive = appFile[0];
		const rest = appFile.slice(2);
		const restPosix = rest.replace(/\\/g, '/');
		const appPosix = appFile.replace(/\\/g, '/');
		for (const p of [
			`\\\\?\\${appFile}`,
			`//?/${appPosix}`,
			`\\\\.\\${appFile}`,
			`\\\\localhost\\${drive}$${rest}`,
			`\\\\?\\UNC\\localhost\\${drive}$${rest}`,
			`//127.0.0.1/${drive}$${restPosix}`,
			`\\\\${hostname()}\\${drive}$${rest}`,
		]) {
			assert.equal(edit(onMain, p).denied, true, `prefixed/admin path on main must be denied: ${p}`);
		}
		for (const p of [`\\\\?\\${featAppFile}`, `//?/${featAppFile.replace(/\\/g, '/')}`]) {
			assert.equal(edit(featTree, p).denied, false, `prefixed path on feature branch must pass: ${p}`);
		}
	}
	for (const unc of ['\\\\other-host\\share\\file.js', '//other-host/share/file.js']) {
		assert.equal(edit(onMain, unc).denied, true, `unmapped UNC path must fail closed: ${unc}`);
	}

	// Shell writes on main or across worktrees into main are held; gitignored and read-only calls pass.
	const shellCall = (cwd, tool_name, command) => runHook(cwd, { tool_name, tool_input: { command }, cwd, session_id: 's1', hook_event_name: 'PreToolUse' });
	assert.equal(shellCall(onMain, 'Bash', 'echo x > src/app.js').denied, true, 'Bash redirect on main');
	assert.equal(shellCall(onMain, 'Bash', 'echo x > debug.log').denied, false, 'Bash redirect to untracked gitignored on main');
	assert.equal(shellCall(onMain, 'Bash', 'git status').denied, false, 'Bash read-only on main');
	assert.equal(shellCall(featTree, 'Bash', `echo x > "${onMain.replace(/\\/g, '/')}/src/app.js"`).denied, true, 'Bash across worktree into main');
	assert.equal(shellCall(onMain, 'PowerShell', 'Set-Content src/app.js x').denied, true, 'PowerShell Set-Content on main');

	// Non-JSON stdin and broken HEAD fail closed.
	assert.equal(runHook(onMain, '{not json').denied, true, 'non-JSON hook stdin must fail closed');
	const brokenRepo = repo();
	fs.writeFileSync(path.join(brokenRepo, '.git', 'HEAD'), 'broken\n');
	assert.equal(edit(brokenRepo, path.join(brokenRepo, 'src', 'app.js')).denied, true, 'broken HEAD must fail closed');

	// Tracked file under .gitignore, NotebookEdit, and directory junction/symlink into main are all held.
	fs.writeFileSync(path.join(onMain, 'tracked.log'), '1\n');
	git(onMain, 'add', '-f', 'tracked.log');
	git(onMain, 'commit', '-qm', 'track ignored log');
	assert.equal(edit(onMain, path.join(onMain, 'tracked.log')).denied, true, 'tracked file matching gitignore');
	assert.equal(runHook(onMain, { tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(onMain, 'nb.ipynb') }, cwd: onMain, session_id: 's1', hook_event_name: 'PreToolUse' }).denied, true, 'NotebookEdit on main');
	const linkDir = path.join(kitTemp.makeTemp('on-main-link-'), 'jt');
	fs.symlinkSync(onMain, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
	assert.equal(edit(linkDir, path.join(linkDir, 'src', 'app.js')).denied, true, 'junction into main');
});

// why: catches design-audit allowing 100-line contracts or level-1 Format contract headings over the cap
// planted: {"file":"user/kit-tools/design-audit.mjs","was":"if (head && head[1].length >= 1) {","to":"if (head && head[1].length >= 2) {"}
test('U1 sweep: design-audit pins 99 pass / 100 block boundary and enforces level-1 Format contract', () => {
	const dir = kitTemp.makeTemp('design-bound-');
	const checklist = [
		'## Pre-Code Edge Checklist',
		'',
		'1. Empty input.',
		'2. Missing dependency.',
		'3. Path boundary.',
		'',
	];
	const runDesign = (name, heading, count) => {
		const file = path.join(dir, name);
		const body = Array.from({ length: count }, (_, i) => `allow: k-${i}`);
		fs.writeFileSync(file, ['# Design', '', ...checklist, heading, '', ...body, ''].join('\n'));
		return spawnSync(process.execPath, [AUDIT, 'check', file], { cwd: dir, encoding: 'utf8', timeout: 30000 });
	};
	assert.equal(runDesign('h2-99.md', '## Format contract', 99).status, 0, '99-line ## Format contract passes');
	assert.notEqual(runDesign('h2-100.md', '## Format contract', 100).status, 0, '100-line ## Format contract blocks');
	assert.equal(runDesign('h1-99.md', '# Format contract', 99).status, 0, '99-line # Format contract passes');
	assert.notEqual(runDesign('h1-100.md', '# Format contract', 100).status, 0, '100-line # Format contract blocks');
});

// why: guards rule:git-and-release (K543: the closeout records and a Step-6 result are written on main, code, guard and config files stay held)
// planted: {"file":"user/kit-hooks/edit-on-main.cjs","was":"if (TRACKING_RECORD.test(rel)) return null;","to":"if (rel === '') return null;"}
test('K543: edit-on-main allows the closeout tracking files and a Step-6 result on main and holds code, guard, config and look-alike paths', () => {
	const dir = repo();
	for (const rel of ['project/_Session Log.md', 'project/_List.jsonl', '_List.jsonl', '_Session Log.md', 'user/kit-hooks/guard.cjs', 'kit.config.json', 'project/_Templates/_Session Log Template.md', 'nested/_List.jsonl', 'results/v1581-step6/NOTES.md']) {
		fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		fs.writeFileSync(path.join(dir, rel), 'x\n');
	}
	git(dir, 'add', '.');
	git(dir, 'commit', '-qm', 'tracking files');
	for (const rel of ['project/_Session Log.md', 'project/_List.jsonl', '_List.jsonl', '_Session Log.md']) {
		for (const tool of ['Edit', 'Write']) {
			const r = edit(dir, path.join(dir, rel), tool);
			assert.equal(r.denied, false, `${tool} ${rel} on main: ${r.out}`);
			assert.equal(r.out, '', `a clean allow prints nothing for ${rel}`);
		}
	}
	// A new Step-6 result file in a folder that does not exist yet.
	const result = edit(dir, path.join(dir, 'results', 'v1582-step6', 'RESULT.md'), 'Write');
	assert.equal(result.denied, false, `a new results/v*-step6/RESULT.md on main: ${result.out}`);
	// A shell append to a tracking file passes the same way.
	const shell = spawnSync(process.execPath, [HOOK], { cwd: dir, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'echo {} >> project/_List.jsonl' }, cwd: dir }), encoding: 'utf8', timeout: 30000 });
	assert.equal(shell.stdout, '', `a shell append to project/_List.jsonl: ${shell.stdout}`);
	// Everything else on main stays held, look-alikes included.
	for (const rel of ['src/app.js', 'user/kit-hooks/guard.cjs', 'kit.config.json', 'project/_Templates/_Session Log Template.md', 'nested/_List.jsonl', 'project/nested/_Session Log.md', 'results/v1581-step6/NOTES.md', 'results/v1581/RESULT.md', 'results/vx-step6/RESULT.md', 'docs/results/v1581-step6/RESULT.md']) {
		const r = edit(dir, path.join(dir, rel));
		assert.equal(r.denied, true, `${rel} on main must stay held: ${r.out}`);
	}
	const shellCode = spawnSync(process.execPath, [HOOK], { cwd: dir, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'echo x >> src/app.js' }, cwd: dir }), encoding: 'utf8', timeout: 30000 });
	assert.ok(shellCode.stdout.includes('"deny"'), `a shell write to code on main stays held: ${shellCode.stdout}`);
	// A feature-branch tree is untouched by the exemption.
	const featTree = path.join(path.dirname(dir), 'feat-k543');
	git(dir, 'worktree', 'add', '-q', '-b', 'feat/k543', featTree);
	assert.equal(edit(featTree, path.join(featTree, 'src', 'app.js')).denied, false, 'control: a feature branch edits code');
});

// why: catches R2-F5 a shell write on main whose target the guard cannot read (a variable, a substitution, an unknown git subcommand) passing as a tracking-record write, or a clean allow printing more than 0 B
// planted: {"file":"user/kit-hooks/edit-on-main.cjs","was":"if (unreadable && judge(","to":"if (false && unreadable && judge("}
test('R2-F5: edit-on-main holds a shell write with an unreadable target on a main worktree, passes it on a feature branch, and keeps the 0 B allow and the 128 B ASCII deny', () => {
	const dir = repo();
	const run = (cwd, command, tool = 'Bash') => spawnSync(process.execPath, [HOOK], { cwd, input: JSON.stringify({ tool_name: tool, tool_input: { command }, cwd }), encoding: 'utf8', timeout: 30000 });
	const isDeny = (r) => r.stdout.includes('"deny"');
	for (const command of ['echo x > $OUT', 'echo x > "$(pwd)/src/app.js"', 'git foo-bar', 'echo x >> project/_List.jsonl && echo y > $OTHER']) {
		const r = run(dir, command);
		assert.equal(isDeny(r), true, `an unreadable write on main must be held: ${command}: ${r.stdout}`);
		const reason = JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
		assert.ok(Buffer.byteLength(reason.trim()) <= 128 && /^[\x20-\x7e]*$/.test(reason), `the deny is ASCII within 128 bytes (${Buffer.byteLength(reason)}): ${reason}`);
	}
	// Controls: reads, a plain gitignored write and a tracking-record append keep their 0 B allow.
	for (const command of ['git status', 'echo x > debug.log', 'cat src/app.js', 'echo {} >> project/_List.jsonl']) {
		const r = run(dir, command);
		assert.equal(r.stdout, '', `control: ${command} prints nothing on main: ${r.stdout}`);
	}
	// A feature branch is untouched by the hold.
	const featTree = path.join(path.dirname(dir), 'feat-r2f5');
	git(dir, 'worktree', 'add', '-q', '-b', 'feat/r2f5', featTree);
	assert.equal(run(featTree, 'echo x > $OUT').stdout, '', 'control: an unreadable write on a feature branch passes with 0 B');
	assert.equal(run(featTree, 'git foo-bar').stdout, '', 'control: a dynamic command on a feature branch passes with 0 B');
});

// why: catches R2-F8/R5 a path-traversal spelling or a compound shell command writing code on main through the tracking-record exemption, or a hard-linked tracking record keeping the exemption
// planted: {"file":"user/kit-hooks/edit-on-main.cjs","was":"if (TRACKING_RECORD.test(rel)) return null;","to":"if (rel === '') return null;"}
test('R2-F8: edit-on-main holds path traversal out of a tracking record, a compound shell write and a hard-linked tracking record on main, and still allows the plain record', () => {
	const dir = repo();
	for (const rel of ['project/_List.jsonl', '_Session Log.md']) {
		fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		fs.writeFileSync(path.join(dir, rel), 'x\n');
	}
	git(dir, 'add', '.');
	git(dir, 'commit', '-qm', 'tracking files');
	const shell = (command) => spawnSync(process.execPath, [HOOK], { cwd: dir, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }), encoding: 'utf8', timeout: 30000 });
	assert.equal(shell('echo {} >> project/_List.jsonl').stdout, '', 'control: the plain record append passes with 0 B');
	assert.equal(shell('echo {} >> project/./_List.jsonl').stdout, '', 'control: a dot segment that stays on the record passes');
	for (const command of [
		'echo x >> project/_List.jsonl/../../src/app.js',
		'echo x >> project/../src/app.js',
		'echo x >> ./project/_List.jsonl/../../src/app.js',
		'echo {} >> project/_List.jsonl && echo x > src/app.js',
		'echo {} >> project/_List.jsonl; echo x >> src/app.js',
	]) {
		const r = shell(command);
		assert.equal(r.stdout.includes('"deny"'), true, `must be held: ${command}: ${r.stdout}`);
	}
	for (const tool of ['Edit', 'Write']) {
		assert.equal(edit(dir, path.join(dir, 'project', '..', 'src', 'app.js'), tool).denied, true, `${tool} through a .. segment reaches code and is held`);
	}
	// A record with a second hard link shares its inode with a path anywhere: it gets no exemption.
	const linked = path.join(dir, '_Session Log.md');
	const alias = path.join(path.dirname(dir), 'alias-of-log.md');
	fs.linkSync(linked, alias);
	for (const tool of ['Edit', 'Write']) {
		const r = edit(dir, linked, tool);
		assert.equal(r.denied, true, `${tool} on a hard-linked tracking record must be held: ${r.out}`);
		const reason = JSON.parse(r.out.slice(0, r.out.indexOf('}}') + 2)).hookSpecificOutput.permissionDecisionReason;
		assert.ok(Buffer.byteLength(reason) <= 128 && /^[\x20-\x7e]*$/.test(reason), `the deny is ASCII within 128 bytes: ${reason}`);
	}
	assert.equal(shell('echo {} >> "_Session Log.md"').stdout.includes('"deny"'), true, 'a shell append to a hard-linked record is held');
	fs.unlinkSync(alias);
	assert.equal(edit(dir, linked).denied, false, 'control: with the link gone the record passes again');
	assert.equal(edit(dir, linked).out, '', 'control: and prints 0 B');
});
