#!/usr/bin/env node
'use strict';
// Build 6 U1: a PreToolUse hold on file writes. A tracked or new file whose OWN worktree sits on main is not edited by a
// tool: the work belongs on a feature branch. The target's worktree decides, not the folder the call came from, so a main
// checkout, a linked worktree and an edit across worktrees are all read the same way. A gitignored file, a file outside
// every repository and any branch but main pass. It loads alone (node builtins only): the launcher and the plugin run it
// from checked bytes.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const WRITES = /^(Write|Edit|MultiEdit|NotebookEdit)$/;

// git started from node's own folder with the lookup off, with no variable that points it at another repo or runs one of
// the project's programs.
function git(dir, args) {
	const env = { ...process.env, NoDefaultCurrentDirectoryInExePath: '1', GIT_OPTIONAL_LOCKS: '0' };
	for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|NAMESPACE|CONFIG)/i.test(k)) delete env[k];
	return spawnSync('git', ['-C', dir, '-c', 'core.fsmonitor=false', ...args], {
		encoding: 'utf8', timeout: 5000, windowsHide: true, cwd: path.dirname(process.execPath), env,
	});
}

// The folder holding the nearest .git at or above dir, or null: read with fs calls, so a call outside a repo starts no git.
function worktreeTop(dir) {
	let at = dir;
	for (;;) {
		if (fs.existsSync(path.join(at, '.git'))) return at;
		const up = path.dirname(at);
		if (up === at) return null;
		at = up;
	}
}

// The file as the disk names it: a link is followed, and a file that is not there yet keeps its own name under its nearest
// real folder.
function realTarget(file) {
	const rest = [];
	let at = file;
	for (;;) {
		try { return path.join(fs.realpathSync.native(at), ...rest); } catch { /* not there: go up */ }
		const up = path.dirname(at);
		if (up === at) return file;
		rest.unshift(path.basename(at));
		at = up;
	}
}

const deny = (reason) => ({
	hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
});

function judge(file) {
	let dir = path.dirname(file);
	while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
	const top = worktreeTop(dir);
	if (!top) return null;
	const head = git(top, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
	// Status 1 is a detached HEAD; any other failure means the branch cannot be told, so the edit is held.
	if (head.status === 1) return null;
	if (head.status !== 0) return deny(`edit-on-main: cannot read the branch of ${path.basename(top)}; check: git status`);
	const branch = head.stdout.trim();
	if (branch !== 'main') return null;
	// check-ignore answers 0 only for an untracked ignored path, so a tracked file under an ignore rule stays held.
	const rel = path.relative(top, file).replace(/\\/g, '/');
	if (rel === '' || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return null;
	if (!/^\.git(\/|$)/i.test(rel) && git(top, ['check-ignore', '--quiet', '--', rel]).status === 0) return null;
	return deny(`edit-on-main: ${rel.slice(-48)} is on main; first run: git switch -c feat/<name>`);
}

/**
 * The answer to one tool call.
 *
 * Args:
 *     input: the PreToolUse payload (tool_name, tool_input, cwd)
 *
 * Returns:
 *     A deny object for a write into a worktree on main, else null
 */
function check(input) {
	if (!input || typeof input !== 'object' || !WRITES.test(String(input.tool_name || ''))) return null;
	const t = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
	const named = t.file_path || t.notebook_path || t.path;
	if (typeof named !== 'string' || named === '' || /^[\\/]{2}/.test(named)) return null;
	const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd();
	const full = path.resolve(cwd, named);
	// Both the name and what it links to are read, so a link into a main worktree is held too.
	const real = realTarget(full);
	return judge(real) || (real === full ? null : judge(full));
}

function main() {
	let input = null;
	try { input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '')); } catch { input = null; }
	let out;
	try {
		out = input ? check(input) : deny('edit-on-main: the hook input could not be read');
	} catch (err) {
		out = deny(`edit-on-main: hook error: ${String((err && err.message) || err).split('\n')[0].slice(0, 60)}`);
	}
	if (out) process.stdout.write(JSON.stringify(out));
}

if (require.main === module) main();

module.exports = { check };
