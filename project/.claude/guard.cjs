'use strict';
// The one guard process (T2, the owner 2026-11-10: "One process, every tool"). Claude Code runs this once per tool
// call; it reads the hook input once and asks each guard in the same process, where 1.24.0 started five node processes
// for a Bash call (209 ms summed on Windows, workbench results/v2-prep B0).
//   project guards (this folder): owner-proof, task-gate, guard-outward, guard-delete. One missing or broken refuses
//     the call, with the fix: they hold the owner's acts, so they fail closed.
//   user-layer checks (the Claude folder's kit-hooks): call-cap, canary, sweep-guard, agent-model, test-scope, grounding. One missing is
//     skipped (teardown, "brick mode"); one that throws answers by its tier through hook-error.cjs (K375).
// The answers are merged the way Claude Code merges several hooks: a refusal wins, then an ask, then an allow (only an
// owner's pop-up yes allows); the added context of each is kept.
// Usage: the launcher in the Claude config folder (kit-tools/kit-launch.cjs, V3 in 1.25.1) loads this file after it has
// checked every guard file against the record outside the project; the project's own settings no longer run it.
// What the guards cannot see (K30 and K33, the owner's call 2026-11-13: named, not held): a command a program builds
// at run time (a script that clears the AI shell's markers and then pushes; a check of the push's parent processes
// was probed, and a child started apart from its parent leaves no chain to read), a shell option set in the owner's
// own profile (dot globbing), a link that git itself checks out or pulls in, and a cloud session, where no hook runs. The guards catch slips; they are not a sandbox.
const fs = require('fs');
const path = require('path');

// install project fills this in: where the user layer's kit-hooks sit.
const INSTALLED_HOME = "{{CLAUDE_HOME}}";
const SHELLS = ['Bash', 'PowerShell', 'Monitor', 'mcp__terminal__run_in_terminal'];
const WRITES = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
const AGENTS = ['Agent', 'Task'];

// K284: other hosts start and message agents through tools of their own. A host names a T3 Code tool bare or with the
// server's prefix; each of these is read as Claude Code's Agent, and send_message as its SendMessage.
const MCP_PREFIX = /^(?:mcp__(?:plugin_[\w-]+_)?t3-code__|mcp_t3-code_)/;
const AGENT_CALLS = new Set(['invoke_subagent', 'swarm', 'create_threads', 't3_thread_launch', 't3_thread_send', 't3_thread_transfer', 'schedule_task', 'run_scheduled_task_now', 'delegate_task']);
const OPTIONAL_TEXT = new Set(['run_scheduled_task_now', 't3_thread_transfer']);
// delegate_task names a role where Agent names its agent type.
const DELEGATE_ROLES = new Map([['review', 'reviewer'], ['implementation', 'builder'], ['test', 'tester'], ['research', 'researcher']]);
const kindOf = (name) => {
	const bare = name.replace(MCP_PREFIX, '');
	if (AGENT_CALLS.has(bare)) return 'Agent';
	return bare === 'send_message' ? 'SendMessage' : name;
};
// The fields that carry words to an agent, at any depth (a list of threads or tasks holds one in each).
const TEXT_FIELD = /^(prompt|task|tasks|message|messages|instructions|brief|content|text)$/i;
function sentText(value, field = '', depth = 0) {
	if (typeof value === 'string') return TEXT_FIELD.test(field) && value.trim() ? [value] : [];
	if (!value || typeof value !== 'object' || depth > 8) return [];
	return Object.entries(value).flatMap(([key, v]) => sentText(v, Array.isArray(value) ? field : key, depth + 1));
}

/**
 * The call as the guards read it: another host's agent or message tool written as Agent or SendMessage, its text on
 * the field the hooks read.
 *
 * Args:
 *     input: the hook input
 *
 * Returns:
 *     { input, empty }: input unchanged for any other tool; empty when such a call sends no text
 */
function asRead(input) {
	const name = String(input.tool_name || '');
	const kind = kindOf(name);
	if (kind === name) return { input, empty: false };
	const given = input.tool_input || {};
	const target = given.target || {};
	const text = sentText(given).join('\n');
	const read = { ...given, [kind === 'Agent' ? 'prompt' : 'message']: text, ...(kind === 'SendMessage' ? { to: String(given.Recipient ?? given.recipient ?? given.to ?? '') } : {}) };
	const bare = name.replace(MCP_PREFIX, '');
	const needsText = !OPTIONAL_TEXT.has(bare) && !(bare === 'swarm' && given.action && String(given.action).toLowerCase() !== 'add');
	const role = DELEGATE_ROLES.get(given.role || target.role);
	if (bare === 'delegate_task' && role) read.subagent_type = role;
	if (bare === 'invoke_subagent' && !read.subagent_type) {
		const namedType = given.TypeName && !/^(self|general|general-purpose)$/i.test(String(given.TypeName)) ? String(given.TypeName) : '';
		const sub = namedType || (given.Role ? String(given.Role) : '');
		if (sub) read.subagent_type = DELEGATE_ROLES.get(sub.toLowerCase()) || sub;
	}
	const model = given.model || given.Model || target.model || (given.modelSelection && given.modelSelection.model);
	if (model) read.model = model;
	return { input: { ...input, tool_name: kind, tool_input: read }, empty: needsText && !text };
}

// Which guard reads which tool, as the separate hook entries did before.
const PROJECT = [
	['owner-proof.cjs', (t) => WRITES.includes(t) || SHELLS.includes(t)],
	['task-gate.cjs', (t) => SHELLS.includes(t) || AGENTS.includes(t)],
	['guard-outward.cjs', (t) => SHELLS.includes(t)],
	['guard-delete.cjs', (t) => SHELLS.includes(t)],
];
const USER = [
	// An agent is held to its call cap; the main session's own calls run the context watch (K374 S5), which only writes a note.
	['call-cap.cjs', () => true],
	['canary.cjs', (t) => AGENTS.includes(t) || t === 'SendMessage'],
	['sweep-guard.cjs', (t) => AGENTS.includes(t) || t === 'SendMessage'],
	// E36 (build 24): follows its hold's mode (log or enforce); under log, a subagent whose model differs from its role file is written to the repo's log.
	// K364 (U18): a SendMessage to a warm agent over the limit is held here too.
	['agent-model.cjs', (t) => AGENTS.includes(t) || t === 'SendMessage'],
	// K150 (build 20): a local test run reaches only the tests the branch changed, unless the owner's pop-up says yes.
	['test-scope.cjs', (t) => SHELLS.includes(t)],
	// K399 (U22): a red CI run holds the edits to its failing items' files, the test-adding and gate-loosening edits, and the
	// lead's source edits after a sweep; a Bash write form gets the same rules.
	['ci-fix.cjs', (t) => WRITES.includes(t) || SHELLS.includes(t)],
	// E18 (build 20): a choice pop-up opens with a plain overview, never item codes alone.
	['grounding.cjs', (t) => t === 'AskUserQuestion'],
];

const STARTED = Date.now();
const USER_BUDGET_MS = 4000;
const refuse = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

function userHooks() {
	const home = INSTALLED_HOME.startsWith('{' + '{') ? process.env.KIT_CLAUDE_HOME || process.env.CLAUDE_CONFIG_DIR || path.join(require('os').homedir(), '.claude') : INSTALLED_HOME;
	return path.join(home, 'kit-hooks');
}

// A user hook that fails answers through hook-error.cjs, so its tier decides: a deny for high or security, nothing for small,
// and one row in the open log either way. A helper that will not load holds the call with its own row, so a missing helper
// never lets a failed hook through.
function hookFailed(file, err, cwd) {
	const id = file.replace(/\.cjs$/, '');
	try {
		return require(path.join(userHooks(), 'hook-error.cjs')).onError(id, err, cwd);
	} catch (e) {
		logMissingHelper(cwd, String((e && e.message) || e).split('\n')[0].slice(0, 120));
		return refuse('hook error: lead review: hook-error.cjs is missing');
	}
}

// The git common dir of a folder, read from its .git with no child process: a git.exe planted in a project would run inside
// a spawn on Windows. Walks up to the first .git: a folder is the common dir; a file "gitdir: <path>" names a worktree's
// git folder, whose commondir file (when present) names the common dir. Null when the folder is in no repo.
function gitCommonDir(cwd) {
	if (typeof cwd !== 'string' || cwd === '' || !path.isAbsolute(cwd)) return null;
	let dir = path.resolve(cwd);
	for (;;) {
		const dotGit = path.join(dir, '.git');
		let st = null;
		try { st = fs.statSync(dotGit); } catch { /* no .git here: go up */ }
		if (st && st.isDirectory()) return dotGit;
		if (st && st.isFile()) {
			const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
			if (!m) return null;
			const gitdir = path.resolve(dir, m[1].trim());
			try { return path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()); } catch { return gitdir; }
		}
		const up = path.dirname(dir);
		if (up === dir) return null;
		dir = up;
	}
}

// The helper's own row, written here because the helper is what would write it. Nothing is written outside a repo.
function logMissingHelper(cwd, cause) {
	try {
		const common = gitCommonDir(cwd);
		if (!common) return;
		const row = { kind: 'hook-error', id: 'hook-error', hook: 'guard.cjs', error: `hook-error.cjs did not load (${cause})`, at: new Date().toISOString() };
		fs.appendFileSync(path.join(common, 'kit-guard-open.log'), `${JSON.stringify(row)}\n`);
	} catch {
		/* the row did not write: the refusal still stands */
	}
}

// A gate hold the hook marks "Owner's yes needed: " is lifted by the owner's accepted pop-up quoting this edit (owner-yes.cjs
// ownerYes, the same read test-scope's hold uses); a subagent hands it back, so it is never lifted for one.
function ownerYesHold(answer, input) {
	const h = answer && answer.hookSpecificOutput;
	if (!h || h.permissionDecision !== 'deny' || !/^Owner's yes needed: /.test(h.permissionDecisionReason || '')) return answer;
	if (input.agent_id) return answer;
	return require(path.join(__dirname, 'owner-yes.cjs')).ownerYes(input) ? null : answer;
}

// The tier of the hold a user hook stands for (holds.json in the kit-hooks folder: the hold's id is the hook's file name
// without .cjs). A hook that answers for several holds names the one in the deny's kitHold field, and that hold is used
// first, when it is one of this hook's. Null when none names it or the file cannot be read.
function holdOf(file, answer) {
	const id = file.replace(/\.cjs$/, '');
	try {
		const holds = JSON.parse(fs.readFileSync(path.join(userHooks(), 'holds.json'), 'utf8')).holds;
		const named = answer && typeof answer.kitHold === 'string' ? holds.find((h) => h && h.id === answer.kitHold && (h.hook === file || h.id === id)) : null;
		if (named) return { id: named.id, tier: named.tier };
		// With no named hold the strictest row of the hook decides, so a high row listed after a process row is never a strike loop.
		const order = ['security', 'high', 'process', 'small'];
		const rows = holds.filter((h) => h && (h.id === id || h.hook === file));
		const hit = rows.sort((a, b) => (order.indexOf(a.tier) + 1 || 99) - (order.indexOf(b.tier) + 1 || 99))[0];
		return hit ? { id, tier: hit.tier } : null;
	} catch {
		return null;
	}
}

// One row per project guard asked on this call, appended to the git common dir's kit-guard-latency.log.
function recordLatency(cwd, rows) {
	if (!rows.length) return;
	try {
		const common = gitCommonDir(cwd);
		if (common) fs.appendFileSync(path.join(common, 'kit-guard-latency.log'), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
	} catch {
		/* a row that does not write costs the call nothing */
	}
}

function writeOpenLog(cwd, row) {
	try {
		const common = gitCommonDir(cwd);
		if (common) fs.appendFileSync(path.join(common, 'kit-guard-open.log'), `${JSON.stringify({ ...row, at: new Date().toISOString() })}\n`);
	} catch {
		/* the row did not write: the card still holds the call */
	}
}

// The args of a call as one text that does not depend on key order, unicode form or the session: the same call from
// another session id is the same call (a loop that rotates its session id keeps its count).
function canonicalArgs(value) {
	if (typeof value === 'string') return JSON.stringify(value.normalize('NFC'));
	if (Array.isArray(value)) return `[${value.map(canonicalArgs).join(',')}]`;
	if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k.normalize('NFC'))}:${canonicalArgs(value[k])}`).join(',')}}`;
	return JSON.stringify(value === undefined ? null : value);
}

function strikeKey(holdId, input) {
	const len = (bytes) => { const b = Buffer.alloc(4); b.writeUInt32BE(bytes.length, 0); return b; };
	const id = Buffer.from(holdId);
	const args = Buffer.from(canonicalArgs({ tool_name: input.tool_name, tool_input: input.tool_input }));
	return require('crypto').createHash('sha256').update(Buffer.concat([len(id), id, len(args), args])).digest('hex');
}

// The pause card carries the hold's own reason, so the owner reads why it stopped; the owner's pop-up yes is what lets
// the call go on. The way to ask is owner-yes's own wording (a subagent is told to hand it back).
function pauseCard(holdId, why, input, reason = '') {
	const said = reason ? `; the hold said: ${String(reason).replace(/\s+/g, ' ').slice(0, 300)}` : '';
	// A call with no act (a pop-up with answers filled in) quotes nothing, so the card shows the start of its question.
	const qs = input && input.tool_input && Array.isArray(input.tool_input.questions) ? input.tool_input.questions : [];
	const first = qs[0] && typeof qs[0].question === 'string' ? qs[0].question : '';
	let act = '';
	try { act = require(path.join(__dirname, 'owner-yes.cjs')).actText(input); } catch { /* the card below falls back to its plain text */ }
	const shown = !first || act ? '' : `; the call: ${first.replace(/[\s`]+/g, ' ').slice(0, 120)}`;
	const what = `a pause card: the hold ${holdId} stopped this call again and again (${why}${said}${shown}); the owner reads the hold in the open log, then gives an owner-yes in the pop-up to go on, or changes the call`;
	try {
		const yes = require(path.join(__dirname, 'owner-yes.cjs'));
		return refuse(yes.askText(what, input, yes.actText(input), 'To go on'));
	} catch {
		return refuse(`Owner's yes needed: ${what}.`);
	}
}

// The process-tier pause valve. A deny from a hold whose tier is process counts one strike for this hold and call; the
// third and every later one is the pause card. A call with no session id, or from a subagent, gets the card at once and
// no count. A strike file that cannot be read or written holds the call with the card too: never a silent allow.
// Written whole under another name, then renamed onto the file, so a reader never meets a half-written count.
function writeStrikes(where, strikes) {
	const temp = `${where}.${process.pid}.tmp`;
	fs.writeFileSync(temp, JSON.stringify(strikes));
	fs.renameSync(temp, where);
}

function valve(file, answer, input, mod = null) {
	const h = answer && answer.hookSpecificOutput;
	if (!h || h.permissionDecision !== 'deny') return answer;
	const hold = holdOf(file, answer);
	if (!hold || hold.tier !== 'process') return answer;
	const reason = h.permissionDecisionReason || '';
	if (input.agent_id) {
		writeOpenLog(input.cwd, { kind: 'pause-card', holdId: hold.id, cause: 'a subagent call', reason });
		return pauseCard(hold.id, 'a subagent call is not counted', input, reason);
	}
	// A lead with no session id has no count to keep: it gets the hold's own deny, never the subagent's hand back.
	if (!input.session_id) {
		writeOpenLog(input.cwd, { kind: 'pause-card', holdId: hold.id, cause: 'no session id', reason });
		return answer;
	}
	const common = gitCommonDir(input.cwd);
	if (!common) return pauseCard(hold.id, 'no strike file to count in', input, reason);
	const where = path.join(common, 'kit-process-strikes.json');
	try {
		let strikes = {};
		try { strikes = JSON.parse(fs.readFileSync(where, 'utf8')); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; }
		if (!strikes || typeof strikes !== 'object' || Array.isArray(strikes)) throw new Error('not an object');
		const key = strikeKey(hold.id, input);
		const count = (Number.isInteger(strikes[key]) && strikes[key] > 0 ? strikes[key] : 0) + 1;
		strikes[key] = count;
		writeStrikes(where, strikes);
		if (count < 3) return answer;
		// The owner's own pop-up yes for this call goes on and starts the count over; a subagent never reaches here.
		if (require(path.join(__dirname, 'owner-yes.cjs')).ownerYes(input)) {
			delete strikes[key];
			writeStrikes(where, strikes);
			// The hook's own bookkeeping for a call it let through (the sweep ticket row) runs for the lifted call too.
			try {
				if (mod && typeof mod.lifted === 'function') mod.lifted(input);
			} catch { /* the lift stands; a hook that cannot record it logs its own row */ }
			return null;
		}
		writeOpenLog(input.cwd, { kind: 'pause-card', holdId: hold.id, strikes: count, reason });
		return pauseCard(hold.id, `strike ${count}`, input, reason);
	} catch (e) {
		writeOpenLog(input.cwd, { kind: 'pause-card', holdId: hold.id, cause: `strike file unreadable or unwritable (${String((e && e.code) || (e && e.message) || e).slice(0, 60)})`, reason });
		return pauseCard(hold.id, 'its strike file cannot be used', input, reason);
	}
}

// The shared test contract, from the user layer's why-rule.cjs with the bytes install user recorded, as every user
// hook is. A missing, changed or pre-contract copy cannot run the contract: the caller holds the call while a gate lock
// is in force, and otherwise passes it with this note.
function contractRule() {
	const where = path.join(userHooks(), 'why-rule.cjs');
	if (!fs.existsSync(where)) return { rule: null, note: 'Kit: the kit hook why-rule.cjs is not installed, so the test contract did not run; the owner runs install user.' };
	let stamp = {};
	try { stamp = JSON.parse(fs.readFileSync(path.join(path.dirname(userHooks()), 'kit-install.json'), 'utf8')).files || {}; } catch { /* none */ }
	const bytes = fs.readFileSync(where);
	if (require('crypto').createHash('sha256').update(bytes).digest('hex') !== stamp['kit-hooks/why-rule.cjs']) return { rule: null, note: 'Kit: the kit hook why-rule.cjs differs from what install user recorded, so the test contract did not run; the owner runs install user to put it back.' };
	const rule = require(where);
	if (typeof rule.contractCheck !== 'function') return { rule: null, note: 'Kit: the kit hook why-rule.cjs is from before the test contract, so it did not run; the owner runs install user.' };
	return { rule, note: null };
}

// Whether a gate-lock file is at any of the places a lock is written: the common dir, and the call's worktree .kit
// folder. Read with no child process, so it runs even when the contract cannot load.
function gateLockPresent(cwd) {
	if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return false;
	const common = gitCommonDir(cwd);
	const files = common ? [path.join(common, 'kit-gate-lock.json')] : [];
	for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
		if (fs.existsSync(path.join(dir, '.git'))) { files.push(path.join(dir, '.kit', 'gate-lock.json'), path.join(dir, '.kit', 'kit-gate-lock.json')); break; }
		if (path.dirname(dir) === dir) break;
	}
	return files.some((f) => { try { fs.lstatSync(f); return true; } catch { return false; } });
}

// The contract's answer in the hook shape; each hold writes its row to the open log, naming the held file.
function contractAnswer(rule, input) {
	const r = rule.contractCheck(input);
	if (!r) return null;
	if (r.held) {
		writeOpenLog(input.cwd, { kind: 'contract-hold', hook: 'test-contract', file: r.held.file, reason: r.held.reason });
		return refuse(r.held.reason);
	}
	return { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: r.note } };
}

// Every answer for this call, in order: [name, output or null].
function answers(called) {
	const { input, empty } = asRead(called);
	const tool = String(input.tool_name || '');
	const out = [];
	const timed = [];
	if (empty) out.push(['guard.cjs', refuse('Held: this agent call or message sends no text, so the kit cannot check what it hands on. Put the words in its prompt or message.')]);
	// K284: a tool that acts outside this machine waits for the owner's yes, as an outward shell command does. Each such
	// name holds an underscore, so no other call loads the reader for it.
	if (tool.includes('_')) {
		try {
			const yes = require(path.join(__dirname, 'owner-yes.cjs'));
			const bare = tool.replace(MCP_PREFIX, '');
			if (yes.OUTWARD_TOOLS.includes(bare)) {
				const what = `${bare} is an outward act (rule:outward-acts)`;
				out.push(['guard.cjs', !input.agent_id && yes.ownerYes(input)
					? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: yes.yesText(what) } }
					: refuse(yes.askText(what, input, yes.actText(input)))]);
			}
		} catch (e) {
			out.push(['owner-yes.cjs', refuse(`Held: the kit guard owner-yes.cjs could not run (${String(e && e.message).slice(0, 120)}). The owner reinstalls the kit with install project.`)]);
		}
	}
	// The shared reader's second reading (T16b, design B2): the command with each spelling written one way. Every guard
	// reads it beside the text as written (the push guard does so itself); it only adds a hold, and one that is not a
	// bypass gives way to the owner's yes for the command as written, which is what the owner was shown.
	let second = null;
	if (SHELLS.includes(tool) && input.tool_input && typeof input.tool_input.command === 'string') {
		try {
			const canon = require(path.join(__dirname, 'guard-read.cjs')).canonical(input.tool_input.command, tool);
			if (canon !== input.tool_input.command) second = { ...input, tool_input: { ...input.tool_input, command: canon } };
		} catch (e) {
			return [['guard-read.cjs', refuse(`Held: the kit guard guard-read.cjs could not run (${String(e && e.message).slice(0, 120)}). The owner reinstalls the kit with install project.`)]];
		}
	}
	for (const [file, reads] of PROJECT) {
		if (!reads(tool, input)) continue;
		const began = process.hrtime.bigint();
		try {
			const guard = require(path.join(__dirname, file));
			let first = guard.check(input);
			// F10: a hold that goes away when the marker's name is taken out of a search term came from that term alone, so
			// the push guard's answer for the rest of the command stands.
			if (file === 'guard-outward.cjs' && first && SHELLS.includes(tool) && input.tool_input && typeof input.tool_input.command === 'string') {
				const rest = require(path.join(__dirname, 'guard-read.cjs')).searchBlanked(input.tool_input.command, tool);
				if (rest !== null) first = guard.check({ ...input, tool_input: { ...input.tool_input, command: rest } });
			}
			out.push([file, first]);
			if (second && file !== 'guard-outward.cjs') {
				const h = (guard.check(second) || {}).hookSpecificOutput;
				const firstDecision = first && first.hookSpecificOutput && first.hookSpecificOutput.permissionDecision;
				const never = h && /^Never by a tool/.test(h.permissionDecisionReason || '');
				const held = h && (h.permissionDecision === 'deny' || h.permissionDecision === 'ask');
				if (held && (never || (firstDecision !== 'allow' && !require(path.join(__dirname, 'owner-yes.cjs')).ownerYes(input)))) out.push([file, { hookSpecificOutput: h }]);
			}
		} catch (e) {
			out.push([file, refuse(`Held: the kit guard ${file} could not run (${String(e && e.message).slice(0, 120)}). The owner reinstalls the kit with install project.`)]);
		}
		timed.push({ hook: file, tool, ms: Math.round(Number(process.hrtime.bigint() - began) / 1e4) / 100 });
	}
	recordLatency(input.cwd, timed);
	// The test contract reads the call as written and the shared reader's second reading, as the project guards do.
	if (WRITES.includes(tool) || SHELLS.includes(tool)) {
		try {
			const { rule, note } = contractRule();
			// A gate lock in force with no contract to read it holds the call (fail closed); with no lock the note is enough.
			if (!rule && gateLockPresent(input.cwd)) {
				writeOpenLog(input.cwd, { kind: 'contract-hold', hook: 'test-contract', reason: 'a gate lock is in force and the test contract cannot run' });
				out.push(['test-contract', refuse(`Held: a gate lock is in force and the test contract cannot run (${note}). The owner runs install user.`)]);
			} else if (note) out.push(['why-rule.cjs', { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: note } }]);
			if (rule) {
				out.push(['test-contract', contractAnswer(rule, input)]);
				if (second) out.push(['test-contract', contractAnswer(rule, second)]);
			}
		} catch (e) {
			out.push(['test-contract', refuse(`Held: the test contract could not run (${String(e && e.message).slice(0, 120)}). The owner reinstalls the kit with install user.`)]);
		}
	}
	// The kit hooks run only with the bytes install user recorded (B23, and the 1.26.0 sweep: one in the old shape ran
	// as its own process, past the loader's check). A changed or unrecorded one is skipped, never run.
	let stamp = {};
	try { stamp = JSON.parse(fs.readFileSync(path.join(path.dirname(userHooks()), 'kit-install.json'), 'utf8')).files || {}; } catch { /* none */ }
	// A call a project guard has refused never runs, so the sweep guard must not claim a role's one slot for it (K48,
	// a project on the kit: a start the task gate held spent its slot, and the start after the read was refused).
	// Read again before the sweep guard, so a refusal from a user hook that runs before it (the canary) counts too (the
	// 1.31.0 sweep).
	const refused = () => out.some(([, o]) => o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecision === 'deny');
	for (const [file, reads] of USER) {
		if (!reads(tool, input)) continue;
		if (file === 'sweep-guard.cjs' && refused()) continue;
		const where = path.join(userHooks(), file);
		if (!fs.existsSync(where)) continue;
		try {
			const bytes = fs.readFileSync(where);
			// A kit hook kept or merged by hand no longer matches what install user recorded: it is skipped, and the session
			// is told so, never left to lose it in silence (the 1.26.0 sweep, C12).
			if (require('crypto').createHash('sha256').update(bytes).digest('hex') !== stamp[`kit-hooks/${file}`]) {
				out.push([file, { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: `Kit: the kit hook ${file} differs from what install user recorded, so it did not run; the owner runs install user to put it back.` } }]);
				continue;
			}
			const text = bytes.toString('utf8');
			// A user layer from before the one process (1.24.0) has hooks that read stdin and export no check: loading one
			// would run it here with no input, so it runs as its own process, from the checked bytes (the 1.25.0 sweep).
			if (file === 'test-scope.cjs') {
				// Its hold is the owner's to lift: the pop-up yes for this exact command lets it run; a subagent hands it back.
				const a = require(where).check(input);
				if (a && a.kitWhat) {
					const yes = require(path.join(__dirname, 'owner-yes.cjs'));
					out.push([file, input.agent_id || !yes.ownerYes(input) ? refuse(yes.askText(a.kitWhat, input)) : null]);
				}
			} else if (/\bexports\.check\b|module\.exports\s*=\s*\{[^}]*\bcheck\b/.test(text)) {
				const mod = require(where);
				out.push([file, valve(file, file === 'ci-fix.cjs' ? ownerYesHold(mod.check(input), input) : mod.check(input), input, mod)]);
			}
			else {
				// The old-shape hooks share one budget well inside the launcher's 10 s, so a slow one is skipped rather than
				// timing out the whole guard, which blocks the call (the 1.25.0 sweep, R4.2).
				const left = USER_BUDGET_MS - (Date.now() - STARTED);
				const skipped = { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: `Kit: the kit hook ${file} ran out of its time and did not finish; the owner runs install user to bring it up to date.` } };
				if (left < 100) { out.push([file, skipped]); continue; }
				const r = require('child_process').spawnSync(process.execPath, ['-e', text], { input: JSON.stringify(input), encoding: 'utf8', timeout: Math.min(2000, left) });
				// A child that times out, is killed or exits non-zero is that hook's error, as a throw in its own code is.
					if (r.error || r.signal || r.status !== 0) throw new Error(r.error ? r.error.message : r.signal ? `killed by ${r.signal}` : `exit ${r.status}: ${String(r.stderr || '').split('\n')[0]}`);
				out.push([file, valve(file, r.stdout && r.stdout.trim() ? JSON.parse(r.stdout) : null, input)]);
			}
		} catch (e) {
				// A user hook that fails is that hook's error: its tier decides the answer, and the open log gets its row.
				out.push([file, hookFailed(file, e, input.cwd)]);
			}
	}
	return out;
}

// The merged answer: the strictest decision, with every reason that holds it and every note.
function merge(list) {
	const outs = list.map(([, o]) => o && o.hookSpecificOutput).filter(Boolean);
	const rank = { deny: 3, ask: 2, allow: 1 };
	let decision = '';
	for (const o of outs) if (o.permissionDecision && (rank[o.permissionDecision] || 0) > (rank[decision] || 0)) decision = o.permissionDecision;
	const notes = outs.map((o) => o.additionalContext).filter(Boolean);
	if (!decision && notes.length === 0) return null;
	const h = { hookEventName: 'PreToolUse' };
	if (decision) {
		h.permissionDecision = decision;
		h.permissionDecisionReason = outs.filter((o) => o.permissionDecision === decision).map((o) => o.permissionDecisionReason).join(' | ');
	}
	if (notes.length) h.additionalContext = notes.join(' ');
	return { hookSpecificOutput: h };
}

function check(input) {
	if (!input || typeof input !== 'object') return refuse('Held: the kit guard could not read this call.');
	return merge(answers(input));
}

if (require.main === module) {
	let input = null;
	try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { /* held below */ }
	const out = check(input);
	if (out) process.stdout.write(JSON.stringify(out));
}

// The guard files that read a tool call, by name, for the wiring tests.
const routes = (tool, input = {}) => [...PROJECT, ...USER].filter(([, reads]) => reads(kindOf(String(tool)), input)).map(([file]) => file);

module.exports = { check, merge, routes };
