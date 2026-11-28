'use strict';
// Starts the kit's guard launcher for every hook call without a shell (the shell-free successor of kit-start.sh).
// Usage (settings.json, written by install user):
//   { "type": "command", "command": "<node>", "args": ["<home>/kit-tools/kit-start.cjs", "<launcher>"], "onFailure": "block" }
// The hook input is read once from stdin. The launcher runs with process.execPath from node's own folder, so a program
// planted in a project folder cannot answer for it, and with the module-loading variables removed (Windows folds the
// case of an environment name, so every spelling goes). A host that sends toolName and toolInput gets tool_name and
// tool_input handed on. At SessionStart each user hook is hashed against the install record first: a changed protected
// file blocks the start, and the block is logged in the git folder. A launcher that cannot start or does not answer in
// 4 seconds gets one fresh try, then the call is denied with the cause named.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const HOME = path.dirname(__dirname);
const LAUNCHER = process.argv[2];
const SCRUB = /^(node_options|node_path|node_repl_external_module)$/i;

function readStdin() {
	try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

// The git common folder of a folder, read from the files alone (no git program is started).
function commonDir(start) {
	let dir = path.resolve(String(start || process.cwd()));
	for (let i = 0; i < 64; i += 1) {
		const dot = path.join(dir, '.git');
		let st = null;
		try { st = fs.statSync(dot); } catch { /* none here */ }
		if (st && st.isDirectory()) return dot;
		if (st && st.isFile()) {
			try {
				const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dot, 'utf8'));
				if (!m) return null;
				const gd = path.resolve(dir, m[1].trim());
				try { return path.resolve(gd, fs.readFileSync(path.join(gd, 'commondir'), 'utf8').trim()); } catch { return gd; }
			} catch { return null; }
		}
		const up = path.dirname(dir);
		if (up === dir) return null;
		dir = up;
	}
	return null;
}

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// The user hooks that no longer match the install record (a missing one counts), by name.
function changedHooks() {
	let files = null;
	try { files = JSON.parse(fs.readFileSync(path.join(HOME, 'kit-install.json'), 'utf8')).files; } catch { return []; }
	if (!files || typeof files !== 'object') return [];
	const bad = [];
	for (const key of Object.keys(files)) {
		if (!key.startsWith('kit-hooks/')) continue;
		let now = null;
		try { now = sha(fs.readFileSync(path.join(HOME, key))); } catch { /* gone */ }
		if (now !== files[key]) bad.push(key.slice('kit-hooks/'.length));
	}
	return bad;
}

function normalize(input) {
	if (!input || typeof input !== 'object') return input;
	const out = { ...input };
	if (out.tool_name === undefined && out.toolName !== undefined) out.tool_name = out.toolName;
	if (out.tool_input === undefined && out.toolInput !== undefined) out.tool_input = out.toolInput;
	return out;
}

function deny(event, cause) {
	const next = 'Stop retrying and ask the owner to run kit.mjs status in the kit folder, then kit.mjs install user from the release copy.';
	process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event || 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Held: ${cause}, so no guard could check this call. ${next}` } }));
}

function main() {
	const raw = readStdin();
	let input = null;
	try { input = JSON.parse(raw); } catch { /* the launcher answers for input it cannot read */ }
	const event = input && typeof input === 'object' ? input.hook_event_name : null;
	if (event === 'SessionStart') {
		const bad = changedHooks();
		if (bad.length) {
			const cause = `the protected file ${bad.join(', ')} in the Claude folder no longer matches what install wrote`;
			try {
				const dir = commonDir(input.cwd);
				if (dir) fs.appendFileSync(path.join(dir, 'kit-guard-open.log'), `${JSON.stringify({ at: new Date().toISOString(), hook: 'kit-start', cause })}\n`);
			} catch { /* the open log failed: the block still stands */ }
			const reason = `Blocked: ${cause}. Ask the owner to run kit.mjs install user from the release copy.`;
			process.stdout.write(JSON.stringify({ continue: false, stopReason: reason, decision: 'block', reason }));
			return;
		}
	}
	const body = input && typeof input === 'object' ? JSON.stringify(normalize(input)) : raw;
	const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !SCRUB.test(k)));
	const run = () => spawnSync(process.execPath, [LAUNCHER], { input: body, encoding: 'utf8', env, cwd: path.dirname(process.execPath), windowsHide: true, timeout: 4000 });
	let r = run();
	if (r.status !== 0 && !(r.error && r.error.code === 'ENOENT')) r = run();
	if (r.status === 0) { process.stdout.write(r.stdout || ''); return; }
	const cause = r.error && r.error.code === 'ETIMEDOUT' ? 'the kit guard launcher did not answer within 4 seconds, twice'
		: r.error ? 'node could not be started for the kit guard launcher (missing or not runnable)'
		: `the kit guard launcher stopped with exit ${r.status}, twice`;
	deny(event, cause);
}

try { main(); } catch (e) { deny(null, `the kit guard start script failed (${String((e && e.message) || e)})`); }
process.exitCode = 0;
