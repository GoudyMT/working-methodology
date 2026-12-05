// The task gate (E30, option B, the owner 2026-11-08): a step's rules stay out of the start load and are read at the
// step. PreToolUse on the shells and the agent tools: a PR, a commit, a tag or release, and an agent fan-out wait until
// the session has read the rule module the step needs, since it started or last compacted; the refusal names the
// file, so the session reads it and runs the step again. Nothing waits on the owner: it is a refusal, never an ask.
// It reads only the transcript Claude Code names, writes nothing, and passes when it cannot read (the commit-msg
// hook, the push guard and the PR-body audit still check the output). A subagent's steps are its brief's.
// Limits: a step spelled at run time (a variable holding "commit") is not read, as with the guards; a session can
// read a file only to pass, which is the point.
const fs = require('fs');
const path = require('path');
const { plainText, joinContinuations, tokenize } = require('./guard-read.cjs');

const RELEASE = '.claude/rules/git-and-release.md';
const FINDINGS = 'standards/reviews-and-findings.md';
const TEAMS = 'standards/agent-teams.md';
// gh options that take a value before the subcommand (gh -R owner/repo pr create).
const GH_VALUE = new Set(['-R', '--repo', '--hostname']);
// A shell command that reads a file: its first program is a plain reader.
const READERS = /^(cat|head|tail|less|more|type|gc|get-content|sed\s+-n|select-string|sls|grep|rg)(\.exe)?\s/i;
const GIT_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--super-prefix', '--shallow-file']);

// git tag options that only list (F13); a git tag with no word after it lists too.
// These put git tag in list mode whatever follows; --sort, --format and --column list only with no tag name after them
// (the 1.25.0 sweep: git tag --sort=refname v9 makes v9).
const TAG_LISTS = /^(-l|--list|-n\d*|--contains|--no-contains|--points-at|--merged|--no-merged)(=|$)/;
const TAG_SHAPES = /^(--sort|--column|--no-column|--format)(=|$)/;
// gh pr edit options that write the body or title (F13): an edit of labels, reviewers or a milestone waits for none.
const PR_TEXT = /^(-b|--body|-F|--body-file|-t|--title)(=|$)/;
const MAX_DEPTH = 3;
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd', 'eval', 'wsl', 'git-bash']);

// What a shell command's step needs read: [file, why] pairs. git or gh is found at any word of a segment, so an env
// prefix or a wrapper before it (X=1 git commit, env, command) is read, and quoted text is read as a command another
// shell may run (bash -c "git commit") (F14).
function needs(command, tool, depth = 0) {
	const out = [];
	const text = plainText(joinContinuations(String(command || '')), tool);
	for (const segment of tokenize(text)) {
		const w = segment.filter((x) => !x.redirect).map((x) => x.value);
		for (let at = 0; at < w.length; at++) {
			const name = String(w[at] || '').split(/[\\/]/).pop().replace(/\.exe$/i, '').toLowerCase();
			if (name !== 'git' && name !== 'gh') continue;
			// A word printed by echo and its kind is text, not a command (the 1.25.0 sweep, R3.6).
			// A substitution inside it ($( ), a backtick) still runs, so then it is read as a command.
			if (/^(echo|printf|write-output|write-host|print)$/i.test(String(w[0] || '')) && !/\$\(|`/.test(String(command || ''))) break;
			const after = w.slice(at + 1);
			const rest = (values) => { const a = []; for (let i = 0; i < after.length; i++) { if (values.has(after[i])) { i++; continue; } if (!after[i].startsWith('-')) a.push(after[i]); } return a; };
			// Help reads a manual (F13), but only as the first word after the subcommand: anywhere else it may be another
			// option's value (git tag -m -h v9, git commit -m --help make a tag and a commit; the 1.25.0 sweep).
			const help = (i) => i >= 0 && (after[i + 1] === '--help' || after[i + 1] === '-h');
			if (name === 'git') {
				const sub = rest(GIT_VALUE)[0];
				if (help(after.indexOf(sub))) continue;
				const args = after.slice(after.indexOf(sub) + 1);
				const named = args.some((x) => !x.startsWith('-'));
				const lists = sub === 'tag' && (args.length === 0 || args.some((x) => TAG_LISTS.test(x)) || (!named && args.every((x) => TAG_SHAPES.test(x))));
				if (sub === 'commit' || (sub === 'tag' && !lists)) out.push([RELEASE, `git ${sub}`]);
			} else {
				const [group, sub] = rest(GH_VALUE);
				if (help(after.indexOf(sub, after.indexOf(group) + 1))) continue;
				// gh pr new is gh pr create.
				const create = sub === 'create' || sub === 'new';
				const writes = create || after.some((x) => PR_TEXT.test(x));
				if (group === 'pr' && (create || sub === 'edit') && writes) out.push([RELEASE, 'a PR body'], [FINDINGS, 'the sweep summary in a PR body']);
				if (group === 'release' && sub === 'create') out.push([RELEASE, 'a release']);
			}
		}
		// Quoted text is read as a command only where a shell runs it (bash -c "...", eval '...'); echo "git commit" is text.
		const shells = w.some((x) => SHELLS.has(String(x).split(/[\\/]/).pop().replace(/\.exe$/i, '').toLowerCase()));
		if (shells && depth < MAX_DEPTH) for (const word of segment) if (word.quoted) out.push(...needs(word.value, tool, depth + 1));
	}
	return out;
}

const TAIL_BYTES = 512 * 1024;
const TRANSCRIPT_MEMO = new Map();
const OPEN_TOOLS = new Set(['Read', 'Grep', 'Glob', 'View', 'SubagentHandback']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'Monitor', 'mcp__terminal__run_in_terminal']);
const SAFE_COMPACT_READERS = new Set(['cat', 'head', 'tail', 'wc', 'ls', 'dir', 'grep', 'egrep', 'fgrep', 'rg', 'get-content', 'gc', 'select-string', 'sls', 'get-childitem', 'gci', 'pwd', 'test-path']);
const UNSAFE_SHELL_CHARS = new RegExp(`[\\r\\n;|&<>\\x00-\\x1f${['2018-201F', '0085', '2028', '2029'].map((h) => h.split('-').map((x) => String.fromCharCode(parseInt(x, 16))).join('-')).join('')}]|\\$\\(|\\$\\{|\`|<<|<\\(|>\\(`);

function gitCommonDir(startDir) {
	for (let dir = path.resolve(String(startDir || process.cwd())); ; dir = path.dirname(dir)) {
		const dotGit = path.join(dir, '.git');
		try {
			const st = fs.statSync(dotGit);
			if (st.isDirectory()) return dotGit;
			if (st.isFile()) {
				const m = /^gitdir:\s*(.+)$/mi.exec(fs.readFileSync(dotGit, 'utf8'));
				if (m) {
					const gitDir = path.resolve(dir, m[1].trim());
					try {
						const c = fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim();
						if (c) return path.resolve(gitDir, c);
					} catch { /* single checkout */ }
					return gitDir;
				}
			}
		} catch { /* walk up */ }
		if (path.dirname(dir) === dir) return null;
	}
}

function logOpen(root, cause) {
	try {
		const common = gitCommonDir(root);
		if (!common) return;
		const cleanCause = String((cause && cause.code) || (cause && cause.message) || cause).replace(/[\r\n]+/g, ' ').slice(0, 160);
		fs.appendFileSync(path.join(common, 'kit-guard-open.log'), `${JSON.stringify({ at: new Date().toISOString(), hook: 'task-gate', cause: cleanCause })}\n`, 'utf8');
	} catch { /* best effort */ }
}

const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const cmdBase = (w) => String(w || '').split(/[\\/]/).pop().replace(/\.exe$/i, '').toLowerCase();

function singleSafeWords(command, tool) {
	const raw = String(command || '');
	if (!raw.trim() || UNSAFE_SHELL_CHARS.test(raw)) return null;
	const segs = tokenize(plainText(joinContinuations(raw), tool));
	if (segs.length !== 1 || !segs[0].length || segs[0].some((x) => x.redirect)) return null;
	return segs[0].map((x) => x.value);
}

function isPinnedResumeCheck(command, tool, root) {
	const w = singleSafeWords(command, tool);
	if (!w || w.length !== 3 || cmdBase(w[0]) !== 'node' || w[2] !== 'check') return false;
	if (w.some((tok) => /[*?[\]]/.test(tok))) return false;
	const norm = String(w[1]).replace(/\\/g, '/');
	if (norm.split('/').includes('..')) return false;
	return same(path.resolve(root, w[1]), path.resolve(root, '.claude', 'resume-packet.mjs'));
}

function isSafeGitRead(words) {
	if (cmdBase(words[0]) !== 'git') return false;
	const rest = words.slice(1);
	if (rest.some((w) => /[*?[\]\\{}~$`,@()]/.test(w))) return false;
	let k = 0;
	while (k < rest.length && /^-/.test(rest[k])) {
		if (rest[k] === '-C' && k + 1 < rest.length) k += 2;
		else if (rest[k] === '--no-pager') k += 1;
		else return false;
	}
	// git status runs the repo's clean filter, so it waits; git diff needs both --no-ext-diff and --no-textconv and git
	// log needs --no-textconv, before any -- (after it an option is a path), so no repo-set program runs.
	const sub = rest[k];
	if (sub !== 'diff' && sub !== 'log') return false;
	const badFlag = (w) => {
		if (/^--./.test(w)) {
			const flag = w.slice(2).split('=')[0].toLowerCase();
			if (['output', 'output-directory', 'ext-diff', 'textconv', 'open-files-in-pager', 'exec', 'upload-pack'].some((o) => o.startsWith(flag))) return true;
		}
		return /^-[^-]*[oO]/.test(w);
	};
	const args = rest.slice(k + 1);
	if (args.some(badFlag)) return false;
	const opts = args.includes('--') ? args.slice(0, args.indexOf('--')) : args;
	if (!opts.includes('--no-textconv')) return false;
	return sub === 'log' || opts.includes('--no-ext-diff');
}

// rg runs a program with these: a preprocessor (--pre, --pre-glob), a decompressor (-z, --search-zip, alone or in a
// bundle of short flags) or a hostname program (--hostname-bin).
const RG_RUNS = (arg) => /^--(pre|pre-glob|search-zip|hostname-bin)(=|$)/i.test(arg) || /^-[^-]*z/.test(arg);

function shellAllowedWhileCompactHeld(command, tool, root) {
	if (isPinnedResumeCheck(command, tool, root)) return true;
	const w = singleSafeWords(command, tool);
	if (!w) return false;
	if (isSafeGitRead(w)) return true;
	const bin = cmdBase(w[0]);
	if (!SAFE_COMPACT_READERS.has(bin)) return false;
	if (bin === 'rg' && w.slice(1).some(RG_RUNS)) return false;
	return true;
}

// The check's answer lifts the hold only when it ran to a read verdict (resume-packet.mjs prints "VERDICT: read <files>"
// on its own line). The full reading, or an answer with no verdict (a crash, a stub, a check that never ran), keeps the
// hold until the session reads _Active Plan.md itself.
function readVerdict(content) {
	const text = typeof content === 'string' ? content
		: Array.isArray(content) ? content.map((x) => (x && x.type === 'text' && typeof x.text === 'string' ? x.text : '')).join('\n') : '';
	return /^VERDICT:\s+read\b/m.test(text) && !/^VERDICT:\s+full reading\b/im.test(text);
}

const BOUNDARY_MARK = Buffer.from('compact_boundary');

// The files read since the session started or last compacted: by the Read tool (its path), or by a shell reader (each
// word of its command), read from the project root, plus compact_boundary hold state (memoized per size/mtimeMs).
function parseTranscript(text, root) {
	const resolvedRoot = path.resolve(root);
	const activePlan = path.resolve(resolvedRoot, '_Active Plan.md');
	let seen = [];
	let compactHeld = false;
	let sawBoundary = false;
	let failCause = null;
	const pendingTools = new Map();
	for (const line of text.split('\n')) {
		if (!line.trim()) continue;
		let e;
		try { e = JSON.parse(line); }
		catch {
			if (line.includes('compact_boundary') && !failCause) failCause = 'corrupt compact_boundary line in transcript';
			continue;
		}
		if (!e || typeof e !== 'object') continue;
		if (e.type === 'system' && e.subtype === 'compact_boundary') {
			seen = [];
			compactHeld = true;
			sawBoundary = true;
			pendingTools.clear();
			continue;
		}
		const m = e.message;
		if (!m || typeof m !== 'object' || !Array.isArray(m.content)) continue;
		if (m.role === 'assistant') {
			for (const b of m.content) {
				if (!b || typeof b !== 'object' || b.type !== 'tool_use' || !b.input) continue;
				if (b.id) pendingTools.set(b.id, { name: b.name, input: b.input });
				if (b.name === 'Read') seen.push(path.resolve(resolvedRoot, String(b.input.file_path || '')));
				// A shell read counts only by a reader program, never a command that merely names the file (a commit message
				// citing it, Test-Path), the gated step itself included (the 1.24.0 sweep).
				else if ((b.name === 'Bash' || b.name === 'PowerShell') && READERS.test(String(b.input.command || '').trim())) {
					for (const segment of tokenize(plainText(String(b.input.command || ''), b.name))) for (const word of segment) seen.push(path.resolve(resolvedRoot, word.value));
				}
			}
		} else if (m.role === 'user') {
			for (const b of m.content) {
				if (!b || typeof b !== 'object' || b.type !== 'tool_result' || !b.tool_use_id) continue;
				const call = pendingTools.get(b.tool_use_id);
				pendingTools.delete(b.tool_use_id);
				// Only an answer that is plainly no error lifts the hold: is_error false or absent, never "true" or 1.
				if (call && compactHeld && (b.is_error === false || b.is_error === undefined)) {
					if (call.name === 'Read' && same(path.resolve(resolvedRoot, String(call.input.file_path || '')), activePlan)) {
						compactHeld = false;
					} else if ((call.name === 'Bash' || call.name === 'PowerShell') && isPinnedResumeCheck(call.input.command, call.name, resolvedRoot) && readVerdict(b.content)) {
						compactHeld = false;
					}
				}
			}
		}
	}
	return { seen, compactHeld, sawBoundary, failCause };
}

function chunksMightHaveBoundary(chunks) {
	for (let i = 0; i < chunks.length; i++) {
		if (chunks[i].includes(BOUNDARY_MARK)) return true;
		if (i + 1 < chunks.length) {
			const edge = Buffer.concat([
				chunks[i].subarray(Math.max(0, chunks[i].length - 32)),
				chunks[i + 1].subarray(0, Math.min(32, chunks[i + 1].length)),
			]);
			if (edge.includes(BOUNDARY_MARK)) return true;
		}
	}
	return false;
}

// Read the last 512 KB chunk first; when a compact hold scan is needed and no boundary appears in that chunk, scan
// backward in 512 KB chunks until compact_boundary (or corrupt boundary) or byte 0 so long allowed reads cannot erase a hold.
function readTailState(resolvedTranscript, size, resolvedRoot, scanToBoundary) {
	const chunks = [];
	let end = size;
	let fd;
	try {
		fd = fs.openSync(resolvedTranscript, 'r');
		while (end > 0) {
			const from = Math.max(0, end - TAIL_BYTES);
			const buf = Buffer.alloc(end - from);
			fs.readSync(fd, buf, 0, buf.length, from);
			chunks.unshift(buf);
			if (from === 0) {
				const text = (chunks.length === 1 ? buf : Buffer.concat(chunks)).toString('utf8');
				return parseTranscript(text, resolvedRoot);
			}
			if (!scanToBoundary) {
				const raw = buf.toString('utf8');
				const nl = raw.indexOf('\n');
				return parseTranscript(nl >= 0 ? raw.slice(nl + 1) : '', resolvedRoot);
			}
			if (chunksMightHaveBoundary(chunks)) {
				const combined = chunks.length === 1 ? buf : Buffer.concat(chunks);
				const nlIdx = combined.indexOf(0x0a);
				if (nlIdx >= 0) {
					const st = parseTranscript(combined.subarray(nlIdx + 1).toString('utf8'), resolvedRoot);
					if (st.sawBoundary || st.failCause) return st;
				}
			}
			end = from;
		}
		return parseTranscript('', resolvedRoot);
	} finally {
		if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ }
	}
}

function readTranscriptState(transcript, root, scanToBoundary = false) {
	if (!transcript) return { seen: [], compactHeld: false, sawBoundary: false, failCause: 'missing transcript_path' };
	const resolvedTranscript = path.resolve(String(transcript));
	const resolvedRoot = path.resolve(root);
	let st;
	try { st = fs.statSync(resolvedTranscript); }
	catch (e) { return { seen: [], compactHeld: false, sawBoundary: false, failCause: (e && (e.code || e.message)) || 'transcript unreadable' }; }
	if (!st.isFile()) return { seen: [], compactHeld: false, sawBoundary: false, failCause: 'transcript is not a regular file' };
	const key = `${resolvedTranscript}\0${resolvedRoot}`;
	const hit = TRANSCRIPT_MEMO.get(key);
	if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs && (!scanToBoundary || hit.compactScanned)) return hit.state;
	let state;
	try {
		state = readTailState(resolvedTranscript, st.size, resolvedRoot, scanToBoundary);
	} catch (e) {
		return { seen: [], compactHeld: false, sawBoundary: false, failCause: (e && (e.code || e.message)) || 'transcript read failed' };
	}
	const compactScanned = Boolean(scanToBoundary || state.sawBoundary || st.size <= TAIL_BYTES);
	TRANSCRIPT_MEMO.set(key, { size: st.size, mtimeMs: st.mtimeMs, compactScanned, state });
	return state;
}

const deny = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

// The gate's answer for one tool call: a refusal, or null. The dispatcher (guard.cjs) calls this.
function check(input) {
	if (input.agent_id) return null;
	const t = input.tool_input || {};
	const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
	const hasPacket = fs.existsSync(path.join(root, '.kit', 'resume-packet.md'));
	let state = null;
	if (hasPacket) {
		state = readTranscriptState(input.transcript_path ? String(input.transcript_path) : '', root, true);
		if (state.compactHeld || state.failCause) {
			const allowed = OPEN_TOOLS.has(input.tool_name) || (input.tool_name !== 'Monitor' && SHELL_TOOLS.has(input.tool_name) && shellAllowedWhileCompactHeld(t.command, input.tool_name, root));
			if (!allowed) {
				if (state.failCause) logOpen(root, state.failCause);
				const detail = state.failCause ? ` (${state.failCause})` : '';
				return deny(`Held after compaction${detail}: run \`node .claude/resume-packet.mjs check\` and read \`_Active Plan.md\` first, then retry.`);
			}
		}
	}
	let want = [];
	const fanBare = String(input.tool_name || '').replace(/^mcp__t3-code__/, '').replace(/^mcp_t3-code_/, '');
	const FANOUT = new Set(['Agent', 'Task', 'create_threads', 't3_thread_launch', 't3_thread_send', 't3_thread_transfer', 'schedule_task', 'run_scheduled_task_now']);
	if (FANOUT.has(fanBare)) want = [[TEAMS, 'an agent fan-out']];
	else if (SHELL_TOOLS.has(input.tool_name)) want = needs(t.command, input.tool_name);
	// A project without the module (the kit not installed here) has nothing to read: the step goes on.
	want = want.filter(([file]) => fs.existsSync(path.join(root, file)));
	if (want.length === 0) return null;
	if (!state) state = readTranscriptState(input.transcript_path ? String(input.transcript_path) : '', root, false);
	if (state.failCause) return null;
	const missing = want.filter(([file]) => !state.seen.some((s) => same(s, path.resolve(root, file))));
	if (missing.length === 0) return null;
	const files = [...new Set(missing.map(([f]) => f))];
	return deny(`Held: before ${missing[0][1]}, read ${files.join(' and ')} (the step's rules, kept out of the start load), then run this again.`);
}

// A gate that cannot read the transcript passes: the output checks behind it still hold.
const safeCheck = (input) => { try { return check(input); } catch { return null; } };
if (require.main === module) {
	let out = null;
	try { out = safeCheck(JSON.parse(fs.readFileSync(0, 'utf8') || '{}')); } catch { /* passes */ }
	if (out) process.stdout.write(JSON.stringify(out));
}

module.exports = { check: safeCheck };
