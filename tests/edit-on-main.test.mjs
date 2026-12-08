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

// why: catches a spawn or spend hold left in log mode, so a refused spawn still runs
// planted: {"file":"user/kit-hooks/holds.json","was":"{ \"id\": \"agent-model\", \"hook\": \"agent-model.cjs\", \"mode\": \"enforce\", \"tier\": \"high\" }","to":"{ \"id\": \"agent-model\", \"hook\": \"agent-model.cjs\", \"mode\": \"log\", \"tier\": \"high\" }"}
test('U1 holds.json promotes agent-model and spend-breaker holds to enforce', () => {
	const { holds } = JSON.parse(fs.readFileSync(path.join(HOOKS, 'holds.json'), 'utf8'));
	for (const id of ['agent-model', 'spend-breaker']) {
		const found = holds.filter((h) => h.id === id);
		assert.equal(found.length, 1, `holds.json needs exactly one ${id} row`);
		assert.equal(found[0].mode, 'enforce', id);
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
