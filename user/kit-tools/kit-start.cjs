'use strict';
// Starts the kit's guard launcher for every hook call without a shell (the shell-free successor of kit-start.sh).
// Not wired in Build 1: install writes the sh entry (kit-start.sh), which clears NODE_OPTIONS before node loads, and
// launcherWired does not count this node entry. It is accepted only when Build 5 retires kit-start.sh.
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

// Why the user hooks cannot be trusted, or '': an install record that is missing, unreadable, unparsable or lists no
// kit-hooks file fails closed; so does a hook that no longer matches it (a missing one counts), named.
function hookProblem() {
	let files = null;
	try { files = JSON.parse(fs.readFileSync(path.join(HOME, 'kit-install.json'), 'utf8')).files; } catch { /* below */ }
	const keys = files && typeof files === 'object' ? Object.keys(files).filter((k) => k.startsWith('kit-hooks/')) : [];
	if (!keys.length) return 'install record missing or unreadable';
	const bad = [];
	for (const key of keys) {
		let now = null;
		try { now = sha(fs.readFileSync(path.join(HOME, key))); } catch { /* gone */ }
		if (now !== files[key]) bad.push(key.slice('kit-hooks/'.length));
	}
	return bad.length ? `the protected file ${bad.join(', ')} in the Claude folder no longer matches what install wrote` : '';
}

// The child's PATH: fixed system folders, node's own folder and Git for Windows' cmd folder when present, never the
// session's PATH, so a planted program cannot answer for the launcher (as kit-start.sh pinned it).
function safePath() {
	const dirs = [path.dirname(process.execPath)];
	if (process.platform === 'win32') {
		// Fixed folders, not SystemRoot, windir or ProgramFiles: those are environment values a session can point at a
		// planted folder, and a pinned PATH must not take its folders from the environment it exists to ignore.
		dirs.push('C:\\Windows\\System32', 'C:\\Windows');
		const git = 'C:\\Program Files\\Git\\cmd';
		if (fs.existsSync(path.join(git, 'git.exe'))) dirs.push(git);
	} else {
		dirs.push('/usr/bin', '/bin', '/usr/local/bin', '/opt/homebrew/bin');
	}
	return dirs.join(path.delimiter);
}

function normalize(input) {
	if (!input || typeof input !== 'object') return input;
	const out = { ...input };
	if (out.cwd === undefined || out.cwd === null || out.cwd === '') out.cwd = process.cwd();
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
		const cause = hookProblem();
		if (cause) {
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
	const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !SCRUB.test(k) && !/^path$/i.test(k)));
	env[process.platform === 'win32' ? 'Path' : 'PATH'] = safePath();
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
