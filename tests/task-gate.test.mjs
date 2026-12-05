// The task gate (E30, option B, the owner 2026-11-08): the rules for a PR, a commit, a tag or release and an agent
// fan-out stay out of the start load, and the step waits until the session has read them since it started or last
// compacted. Each case runs the shipped hook as Claude Code does, over a transcript written the way it writes one.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const HOOK = path.resolve('project/.claude/task-gate.cjs');
let seq = 0;
const read = (file) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${++seq}`, name: 'Read', input: { file_path: file } }] } });
const shell = (command) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${++seq}`, name: 'Bash', input: { command } }] } });
const compact = { type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted' };
function gate(lines, tool_name, tool_input, extra = {}, modules = true) {
	const dir = kitTemp.makeTemp('gate-');
	if (modules) for (const f of ['.claude/rules/git-and-release.md', 'standards/reviews-and-findings.md', 'standards/agent-teams.md']) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), '# rules\n'); }
	const t = path.join(dir, 's.jsonl');
	// A row may build its reads from the project folder: the Read tool always sends an absolute path.
	if (typeof lines === 'function') lines = lines(dir);
	fs.writeFileSync(t, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
	const { CLAUDE_PROJECT_DIR: _p, ...env } = process.env;
	const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, transcript_path: t, cwd: dir, ...extra }), encoding: 'utf8', env });
	assert.equal(r.status, 0, `the gate crashed: ${r.stderr}`);
	if (!r.stdout) return { decision: 'pass', reason: '' };
	const o = JSON.parse(r.stdout).hookSpecificOutput;
	return { decision: o.permissionDecision, reason: o.permissionDecisionReason };
}
const RELEASE = '.claude/rules/git-and-release.md';

// why: guards rule:context-engineering
test('a PR, commit, tag or release waits until the session has read its rules, in any spelling', () => {
	for (const command of ['gh pr create --title x --body-file b.md', 'gh -R o/r pr edit 3 --body x', 'git commit -m "feat: x"', 'git -C . commit -qm x', 'git tag v1.2.0', 'gh release create v1.2.0', 'cd sub && git commit -m x']) {
		const held = gate([], 'Bash', { command });
		assert.equal(held.decision, 'deny', command);
		// The refusal names the file to read, so the session can go on by itself.
		assert.ok(held.reason.includes(RELEASE), command);
		assert.equal(gate([read(RELEASE), read('standards/reviews-and-findings.md')], 'Bash', { command }).decision, 'pass', `${command} after the read`);
		// As the Read tool sends it: the absolute path inside this project (the 1.25.0 sweep: no row read one).
		assert.equal(gate((dir) => [read(path.join(dir, RELEASE)), read(path.join(dir, 'standards', 'reviews-and-findings.md'))], 'Bash', { command }).decision, 'pass', `${command} after an absolute read`);
		// F12: another folder's copy of the rules (the kit source, another project) is not this project's read.
		assert.equal(gate([read(`/elsewhere/${RELEASE}`), read('/elsewhere/standards/reviews-and-findings.md'), shell(`cat ../other/${RELEASE}`)], 'Bash', { command }).decision, 'deny', `${command} after another copy's read`);
	}
	// F14: an env prefix, a wrapper or a shell handed the command still waits. The 1.25.0 sweep: a git option that takes
	// a value hid the subcommand behind it, and gh pr new is gh pr create.
	for (const command of ['X=1 git commit -m x', 'env X=1 git commit -m x', 'command git tag v1', 'bash -c "git commit -m x"', 'powershell -Command "git commit -m x"', 'sh -c \'cd a && gh pr create -t x -b y\'', 'git --attr-source HEAD commit -m x', 'gh pr new -t x -b y']) {
		assert.equal(gate([], 'Bash', { command }).decision, 'deny', command);
	}
	// F13: a list, a manual or a label-only edit writes no commit, tag or body, so it never waits.
	for (const command of ['git tag', 'git tag -l', 'git tag --list "v1*"', 'git tag -n --sort=-v:refname', 'git commit --help', 'git tag -h', 'gh pr create --help', 'gh pr edit 3 --add-label bug']) {
		assert.equal(gate([], 'Bash', { command }).decision, 'pass', command);
	}
	// The 1.25.0 sweep: --sort or --format with a tag name makes the tag, and -h as a message's value is no help.
	for (const command of ['git tag -d v1', 'git tag -a v1 -m x', 'gh pr edit 3 --add-label bug --body x', 'gh pr edit 3 --title=y', 'git tag --sort=refname v9.9', 'git tag --format=x v9.8', 'git tag -m -h v9.7', 'git commit -m --help', 'git tag v9.6 -m -h', 'gh pr create -t x -b --help'])assert.equal(gate([], 'Bash', { command }).decision, 'deny', command);
	// A PR also needs the findings rule (the sweep summary in its body).
	assert.ok(gate([read(RELEASE)], 'Bash', { command: 'gh pr create -t x -b y' }).reason.includes('standards/reviews-and-findings.md'));
	assert.equal(gate([read(RELEASE), read('standards/reviews-and-findings.md')], 'Bash', { command: 'gh pr create -t x -b y' }).decision, 'pass');
	assert.equal(gate([], 'PowerShell', { command: 'git commit -m x' }).decision, 'deny');
});

// why: guards rule:context-engineering
test('a read before the last compact does not count, a shell read does, and other commands never wait', () => {
	assert.equal(gate([read(RELEASE), compact], 'Bash', { command: 'git commit -m x' }).decision, 'deny', 'read before the compact');
	// A transcript line with no message (a summary, a snapshot) is read past: the gate still holds (the mutation check).
	assert.equal(gate([{ type: 'summary', summary: 'x' }], 'Bash', { command: 'git commit -m x' }).decision, 'deny', 'a line with no message');
	assert.equal(gate([compact, read(RELEASE)], 'Bash', { command: 'git commit -m x' }).decision, 'pass');
	assert.equal(gate([shell(`cat ${RELEASE}`)], 'Bash', { command: 'git commit -m x' }).decision, 'pass', 'read in a shell');
	// The 1.24.0 sweep: a command that only names the file is no read, the gated step's own text included.
	assert.equal(gate([shell(`git commit -m "per ${RELEASE}"`)], 'Bash', { command: `git commit -m "per ${RELEASE}"` }).decision, 'deny');
	assert.equal(gate([shell(`Test-Path ${RELEASE}`)], 'Bash', { command: 'git commit -m x' }).decision, 'deny');
	for (const command of ['git status', 'git log --oneline -3', 'gh pr view 3', 'echo "git commit" > notes.md', 'npm test']) assert.equal(gate([], 'Bash', { command }).decision, 'pass', command);
});

// why: guards rule:context-engineering
test('an agent fan-out waits for the agent-teams rules', () => {
	const fan = gate([], 'Agent', { subagent_type: 'builder', prompt: 'build unit 1' });
	assert.equal(fan.decision, 'deny');
	assert.ok(fan.reason.includes('standards/agent-teams.md'));
	assert.equal(gate([read('standards/agent-teams.md')], 'Agent', { subagent_type: 'builder', prompt: 'x' }).decision, 'pass');
	// An agent's own steps are its brief's: the gate holds the lead, not a subagent.
	assert.equal(gate([], 'Bash', { command: 'git commit -m x' }, { agent_id: 'a1' }).decision, 'pass');
	// A project without the kit's modules has nothing to read, so nothing waits.
	assert.equal(gate([], 'Bash', { command: 'git commit -m x' }, {}, false).decision, 'pass');
});

// why: guards rule:context-engineering
test('the gate passes when it cannot read the transcript, and the shipped settings wire it', () => {
	const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, transcript_path: path.join(kitTemp.makeTemp('none-'), 'missing.jsonl') }), encoding: 'utf8' });
	assert.equal(r.status, 0);
	assert.equal(r.stdout, '', 'a gate that cannot read never blocks a commit');
	const { routes } = require(path.resolve('project/.claude/guard.cjs'));
	for (const tool of ['Bash', 'PowerShell', 'Agent', 'Task']) assert.ok(routes(tool).includes('task-gate.cjs'), tool);
});

// why: catches an over-hold (the 1.25.0 carry-over R3.6): echo git commit prints words and makes no commit, yet the
// gate held it until the release rules were read; the commit itself still waits.
test('a command that only prints git commit does not wait; the commit itself does', () => {
	for (const command of ['echo git commit', 'printf "%s" git commit', 'Write-Output git commit']) assert.equal(gate([], 'Bash', { command }).decision, 'pass', command);
	assert.equal(gate([], 'Bash', { command: 'echo x; git commit -m x' }).decision, 'deny');
});
// why: guards rule:context-engineering
test('a substitution inside a printed line still runs, so a commit there waits', () => {
	for (const command of ['echo $(git commit -m x)', 'echo ' + String.fromCharCode(96) + 'git commit -m x' + String.fromCharCode(96)]) assert.equal(gate([], 'Bash', { command }).decision, 'deny', command);
});

// why: guards rule:context-engineering. K38 (a flip the 1.28.0 measure run left alive): a read of the module counts
// in the spelling the platform takes as the same file, and only there.
test('a read in another letter case counts on Windows, where it is the same file, and nowhere else', () => {
	const upper = (dir) => [read(path.join(dir, RELEASE).toUpperCase())];
	assert.equal(gate(upper, 'Bash', { command: 'git commit -m x' }).decision, process.platform === 'win32' ? 'pass' : 'deny');
});

// Build 4 (U4, I1b): the compact hold. After a compact, with a resume packet written, the lead's writes, agent spawns,
// mutating shell commands and REPL wait until the session reads _Active Plan.md or runs the pinned resume-packet check.
// New exports are loaded by dynamic import and asserted before use. This file reads no clock. Each test below holds its
// own helpers: a new test block may add no line outside itself (scripts/test-integrity.mjs).

// why: catches a compact that leaves writes, agents, mutating shells and REPL open until the session is oriented, or a gate that re-reads a whole long transcript on every call
test('I1b task-gate.cjs tail-caps and memoizes transcript reads and holds writes, agents, mutating shells, and REPL after compact_boundary', () => {
	const WRITE = { file_path: 'src/a.txt', content: 'x' };
	const CHECK_CMD = 'node .claude/resume-packet.mjs check';
	// What a compact hold stops, and what it lets a session do to recover.
	const HELD_CALLS = [['Write', WRITE], ['Edit', { file_path: 'src/a.txt', old_string: 'x', new_string: 'y' }], ['MultiEdit', { file_path: 'src/a.txt', edits: [] }], ['NotebookEdit', { notebook_path: 'n.ipynb', new_source: 'x' }],
		['Agent', { subagent_type: 'builder', prompt: 'build unit 1' }], ['Task', { subagent_type: 'builder', prompt: 'build unit 1' }], ['REPL', { code: '1 + 1' }],
		['Bash', { command: 'rm -rf build' }], ['Bash', { command: 'git commit -m x' }], ['Bash', { command: 'git push origin feat' }], ['Bash', { command: 'echo x > out.txt' }], ['PowerShell', { command: 'git push origin feat' }],
		// git status runs the clean filter; a git diff or log without the guards runs a repo-set program.
		['Bash', { command: 'git status' }], ['Bash', { command: 'git diff' }], ['Bash', { command: 'git diff --stat' }], ['Bash', { command: 'git log --oneline -3' }],
		// rg with a preprocessor or a decompressor runs a program (F9.1).
		['Bash', { command: 'rg --pre ./w.sh x' }], ['Bash', { command: 'rg --pre=./w.sh x' }], ['Bash', { command: 'rg -z foo x' }],
		// A monitor never reads, whatever it runs; another shell tool's mutating command waits like Bash's (F9.2).
		['Monitor', { command: 'git status' }], ['Monitor', { command: 'cat "_Active Plan.md"' }], ['mcp__terminal__run_in_terminal', { command: 'rm -rf build' }]];
	const OPEN_CALLS = [['Read', { file_path: 'src/a.txt' }], ['Grep', { pattern: 'x' }], ['Glob', { pattern: '*.md' }], ['Bash', { command: 'git log --no-textconv -1' }],
		['Bash', { command: 'git diff --no-ext-diff --no-textconv --stat' }], ['Bash', { command: CHECK_CMD }], ['Bash', { command: 'cat "_Active Plan.md"' }], ['Bash', { command: 'rg x src' }],
		['View', { file_path: 'src/a.txt' }], ['SubagentHandback', { report: 'done' }], ['mcp__terminal__run_in_terminal', { command: 'cat "_Active Plan.md"' }]];
	// A project with a plan and a written resume packet; the transcript is the rows given.
	const plan = (dir) => {
		fs.writeFileSync(path.join(dir, '_Active Plan.md'), '# plan\n');
		fs.mkdirSync(path.join(dir, '.kit'));
		fs.writeFileSync(path.join(dir, '.kit', 'resume-packet.md'), '# Resume packet\n');
	};
	const held = (rows, tool, input, extra) => gate((dir) => { plan(dir); return rows; }, tool, input, extra, false);
	for (const [tool, input] of HELD_CALLS) {
		const out = held([compact], tool, input);
		assert.equal(out.decision, 'deny', `${tool} ${JSON.stringify(input)} waits after a compact`);
		assert.match(out.reason, /resume-packet\.mjs check/, 'the refusal names the check');
		assert.match(out.reason, /_Active Plan\.md/, 'and the plan');
	}
	for (const [tool, input] of OPEN_CALLS) assert.equal(held([compact], tool, input).decision, 'pass', `${tool} ${JSON.stringify(input)} is how a session gets oriented`);
	assert.equal(held([], 'Write', WRITE).decision, 'pass', 'no compact: nothing waits');
	assert.equal(gate([compact], 'Write', WRITE, {}, false).decision, 'pass', 'no resume packet: nothing waits');
	assert.equal(held([compact], 'Write', WRITE, { agent_id: 'a1' }).decision, 'pass', 'the hold is the lead\'s, a subagent is not held by it');
	// The transcript of a long session is read from its tail, and an unchanged one is answered from memory.
	const dir = kitTemp.makeTemp('hold-long-');
	plan(dir);
	const t = path.join(dir, 'long.jsonl');
	const filler = `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(900) }] } })}\n`;
	fs.writeFileSync(t, `${filler.repeat(12000)}${JSON.stringify(compact)}\n`);
	const size = fs.statSync(t).size;
	const input = { tool_name: 'Write', tool_input: WRITE, transcript_path: t, cwd: dir };
	// Counts the bytes of the transcript this process reads, through readFileSync or openSync + readSync.
	const meterReads = (fn) => {
		const real = { readFileSync: fs.readFileSync, openSync: fs.openSync, readSync: fs.readSync };
		const fds = new Set();
		const mine = (p) => typeof p === 'string' && path.resolve(p) === path.resolve(t);
		let bytes = 0;
		fs.readFileSync = function patched(p, ...rest) {
			const out = real.readFileSync.call(this, p, ...rest);
			if (mine(p)) bytes += typeof out === 'string' ? Buffer.byteLength(out) : out.length;
			return out;
		};
		fs.openSync = function patched(p, ...rest) {
			const fd = real.openSync.call(this, p, ...rest);
			if (mine(p)) fds.add(fd);
			return fd;
		};
		fs.readSync = function patched(fd, ...rest) {
			const n = real.readSync.call(this, fd, ...rest);
			if (fds.has(fd)) bytes += n;
			return n;
		};
		try { fn(); } finally { Object.assign(fs, real); }
		return bytes;
	};
	// An in-process call, with the project folder taken from the call as the hook does with no CLAUDE_PROJECT_DIR.
	const inProcess = (call) => {
		const saved = process.env.CLAUDE_PROJECT_DIR;
		delete process.env.CLAUDE_PROJECT_DIR;
		try { return require(HOOK).check(call); } finally { if (saved !== undefined) process.env.CLAUDE_PROJECT_DIR = saved; }
	};
	let first = null;
	const readFirst = meterReads(() => { first = inProcess(input); });
	assert.equal(first && first.hookSpecificOutput.permissionDecision, 'deny', 'the compact at the end of a long transcript holds');
	assert.ok(readFirst > 0 && readFirst < size / 2, `a 12 MB transcript is read from its tail, not whole: read ${readFirst} of ${size} bytes`);
	let second = null;
	const readSecond = meterReads(() => { second = inProcess(input); });
	assert.equal(readSecond, 0, 'an unchanged transcript is answered from memory');
	assert.deepEqual(second, first);
	// The memory follows the file: once the session reads the plan, the next call goes through.
	const reads = [{ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'p1', name: 'Read', input: { file_path: path.join(dir, '_Active Plan.md') } }] } }, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'p1', content: 'done', is_error: false }] } }];
	fs.appendFileSync(t, `${reads.map((l) => JSON.stringify(l)).join('\n')}\n`);
	assert.equal(inProcess(input), null, 'a changed transcript is read again');
});

// why: catches a compact hold that a lookalike lifts (another file's read, an errored read, a command that only names the check), or one that never lifts
test('task-gate.cjs clears compact hold only on verified Read _Active Plan.md or non-error tool_result from pinned resume-packet.mjs check', () => {
	const WRITE = { file_path: 'src/a.txt', content: 'x' };
	const CHECK_CMD = 'node .claude/resume-packet.mjs check';
	const used = (id, name, input) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
	// A finished check prints a read verdict; the hold lifts on that line, never on an answer alone.
	const answered = (id, isError = false) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'VERDICT: read _Active Plan.md\n', is_error: isError }] } });
	const planRead = (dir, id = 'p1', isError = false) => [used(id, 'Read', { file_path: path.join(dir, '_Active Plan.md') }), answered(id, isError)];
	const held = (rows, tool = 'Write', input = WRITE) => gate((dir) => {
		fs.writeFileSync(path.join(dir, '_Active Plan.md'), '# plan\n');
		fs.mkdirSync(path.join(dir, '.kit'));
		fs.writeFileSync(path.join(dir, '.kit', 'resume-packet.md'), '# Resume packet\n');
		return typeof rows === 'function' ? rows(dir) : rows;
	}, tool, input, {}, false).decision;
	assert.equal(held([compact]), 'deny', 'held with nothing read');
	// Lifts: the plan read since the compact, or the pinned check answered without an error.
	assert.equal(held((dir) => [compact, ...planRead(dir)]), 'pass', 'a read of this project\'s _Active Plan.md');
	assert.equal(held([compact, used('c1', 'Bash', { command: CHECK_CMD }), answered('c1')]), 'pass', 'the pinned check, answered');
	for (const [tool, input] of [['Edit', { file_path: 'a', old_string: 'x', new_string: 'y' }], ['Agent', { subagent_type: 'builder', prompt: 'x' }], ['REPL', { code: '1 + 1' }], ['Bash', { command: 'rm -rf build' }]]) {
		assert.equal(held((dir) => [compact, ...planRead(dir)], tool, input), 'pass', `${tool} goes once the hold is lifted`);
	}
	// A new compact holds again: a read before the last boundary counts for nothing.
	assert.equal(held((dir) => [compact, ...planRead(dir), compact]), 'deny', 'a second compact');
	assert.equal(held((dir) => [...planRead(dir), compact]), 'deny', 'a read before the compact');
	// Not lifts.
	assert.equal(held((dir) => [compact, used('r1', 'Read', { file_path: path.join(dir, '_Working Memory.md') }), answered('r1')]), 'deny', 'another file');
	assert.equal(held([compact, used('r1', 'Read', { file_path: '/elsewhere/_Active Plan.md' }), answered('r1')]), 'deny', 'another folder\'s plan');
	assert.equal(held((dir) => [compact, ...planRead(dir, 'r1', true)]), 'deny', 'a read that returned an error');
	assert.equal(held((dir) => [compact, used('r1', 'Read', { file_path: path.join(dir, '_Active Plan.md') })]), 'deny', 'a read with no answer yet');
	assert.equal(held([compact, used('s1', 'Bash', { command: 'cat "_Active Plan.md"' }), answered('s1')]), 'deny', 'a shell cat is no Read');
	assert.equal(held([compact, used('c1', 'Bash', { command: CHECK_CMD }), answered('c1', true)]), 'deny', 'a check that returned an error');
	assert.equal(held([compact, used('c1', 'Bash', { command: CHECK_CMD })]), 'deny', 'a check with no answer yet');
	for (const command of [`echo ${CHECK_CMD}`, 'node .claude/resume-packet.mjs write', 'node other/resume-packet.mjs check', 'node .claude/resume-packet.mjs']) {
		assert.equal(held([compact, used('c1', 'Bash', { command }), answered('c1')]), 'deny', `${command} is not the pinned check`);
	}
});

// why: catches a git read told to write a file or run a program getting through the knee fence at 100 percent or the compact hold
test('bypass: git status --output or --ext-diff at 100% knee fence or during compact hold is still refused', async () => {
	const warm = await import((await import('node:url')).pathToFileURL(path.resolve('user/kit-tools/warm.mjs')).href);
	assert.equal(typeof warm.evaluateKneeFence, 'function', 'warm.mjs exports evaluateKneeFence');
	const held = (tool, command) => gate((dir) => {
		fs.mkdirSync(path.join(dir, '.kit'));
		fs.writeFileSync(path.join(dir, '.kit', 'resume-packet.md'), '# Resume packet\n');
		return [compact];
	}, tool, { command }, {}, false).decision;
	const atLimit = (command) => warm.evaluateKneeFence({ tokens: 10000, limit: 10000, tool_name: 'Bash', tool_input: { command } }).decision;
	const bypass = ['git status --output=out.txt', 'git status --out=out.txt', 'git status --ext-diff', 'git diff --ext-diff', 'git diff --textconv', 'git diff --output out.txt', 'git log -o out.txt'];
	for (const command of bypass) {
		assert.equal(atLimit(command), 'deny', `${command} at 100%`);
		assert.equal(held('Bash', command), 'deny', `${command} during the compact hold`);
	}
	assert.equal(held('PowerShell', 'git status --output=out.txt'), 'deny', 'PowerShell is held the same way');
	for (const command of ['git diff --no-ext-diff --no-textconv --stat', 'git log --no-textconv --oneline -3']) {
		assert.notEqual(atLimit(command), 'deny', `${command} at 100%`);
		assert.equal(held('Bash', command), 'pass', `${command} during the compact hold`);
	}
	// The guarded reads with a write or a program option on top are refused all the same.
	for (const command of ['git diff --no-ext-diff --no-textconv --output=out.txt', 'git log --no-textconv --ext-diff -p -1', 'git diff --no-ext-diff --no-textconv --textconv']) {
		assert.equal(atLimit(command), 'deny', `${command} at 100%`);
		assert.equal(held('Bash', command), 'deny', `${command} during the compact hold`);
	}
});

// why: guard proof: task-gate compactHeld and warm.evaluateKneeFence keep identical verdicts and re-read a transcript whose mtime changes
// planted: {"file":"project/.claude/task-gate.cjs","was":"hit.size === st.size && hit.mtimeMs === st.mtimeMs","to":"hit.size === st.size"}
test('repeat: warm.evaluateKneeFence and task-gate compactHeld run twice on the same transcript return identical verdicts', async () => {
	const warm = await import((await import('node:url')).pathToFileURL(path.resolve('user/kit-tools/warm.mjs')).href);
	assert.equal(typeof warm.evaluateKneeFence, 'function', 'warm.mjs exports evaluateKneeFence');
	const WRITE = { file_path: 'src/a.txt', content: 'x' };
	for (const [tokens, tool, input, want] of [[8500, 'Write', WRITE, 'warn'], [10000, 'Write', WRITE, 'deny'], [10000, 'Bash', { command: 'git status --output=x' }, 'deny'], [10000, 'Read', { file_path: 'a' }, null]]) {
		const call = { tokens, limit: 10000, tool_name: tool, tool_input: input };
		const one = warm.evaluateKneeFence(call);
		assert.deepEqual(warm.evaluateKneeFence(call), one, `${tool} at ${tokens}`);
		if (want) assert.equal(one.decision, want);
	}
	// The gate over a held and a lifted transcript: a fresh process each time, then one process twice (its memory).
	const planRows = (dir) => [{ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'p1', name: 'Read', input: { file_path: path.join(dir, '_Active Plan.md') } }] } }, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'p1', content: 'done', is_error: false }] } }];
	const verdictOf = (out) => (out ? out.hookSpecificOutput.permissionDecision : 'pass');
	for (const [name, rows, want] of [['held', () => [compact], 'deny'], ['lifted', (dir) => [compact, ...planRows(dir)], 'pass']]) {
		const files = (dir) => {
			fs.writeFileSync(path.join(dir, '_Active Plan.md'), '# plan\n');
			fs.mkdirSync(path.join(dir, '.kit'));
			fs.writeFileSync(path.join(dir, '.kit', 'resume-packet.md'), '# Resume packet\n');
			return rows(dir);
		};
		const first = gate(files, 'Write', WRITE, {}, false);
		assert.equal(first.decision, want, `${name}: the transcript gives its verdict`);
		assert.deepEqual(gate(files, 'Write', WRITE, {}, false), first, `${name}: a second process agrees`);
		const dir = kitTemp.makeTemp('hold-twice-');
		const t = path.join(dir, 's.jsonl');
		fs.writeFileSync(t, `${files(dir).map((l) => JSON.stringify(l)).join('\n')}\n`);
		const call = { tool_name: 'Write', tool_input: WRITE, transcript_path: t, cwd: dir };
		const saved = process.env.CLAUDE_PROJECT_DIR;
		delete process.env.CLAUDE_PROJECT_DIR;
		try {
			const one = require(HOOK).check(call);
			assert.deepEqual(require(HOOK).check(call), one, `${name}: one process, twice`);
			assert.equal(verdictOf(one), want, `${name}: and the same verdict as the fresh process`);
		} finally { if (saved !== undefined) process.env.CLAUDE_PROJECT_DIR = saved; }
	}
	// One process, one memory, three ways it could answer from a stale entry (R9-F6, R9-F8).
	const inProcess = (call) => {
		const saved = process.env.CLAUDE_PROJECT_DIR;
		delete process.env.CLAUDE_PROJECT_DIR;
		try { return verdictOf(require(HOOK).check(call)); } finally { if (saved !== undefined) process.env.CLAUDE_PROJECT_DIR = saved; }
	};
	const project = (prefix) => {
		const dir = kitTemp.makeTemp(prefix);
		fs.writeFileSync(path.join(dir, '_Active Plan.md'), '# plan\n');
		fs.mkdirSync(path.join(dir, '.kit'));
		fs.writeFileSync(path.join(dir, '.kit', 'resume-packet.md'), '# Resume packet\n');
		return dir;
	};
	const jsonl = (rows) => `${rows.map((l) => JSON.stringify(l)).join('\n')}\n`;
	const readOf = (file) => [{ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'p1', name: 'Read', input: { file_path: file } }] } }, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'p1', content: 'done', is_error: false }] } }];
	// A: a rewrite to the same size with a new mtime is read again: a read of another file (held) becomes the plan's (lifted).
	const a = project('hold-rewrite-');
	const ta = path.join(a, 's.jsonl');
	const heldText = jsonl([compact, ...readOf(path.join(a, '_Active Plaz.md'))]);
	const liftedText = jsonl([compact, ...readOf(path.join(a, '_Active Plan.md'))]);
	assert.equal(Buffer.byteLength(heldText), Buffer.byteLength(liftedText), 'the two transcripts are the same size');
	fs.writeFileSync(ta, heldText);
	fs.utimesSync(ta, 1767225600, 1767225600);
	const callA = { tool_name: 'Write', tool_input: WRITE, transcript_path: ta, cwd: a };
	assert.equal(inProcess(callA), 'deny', 'held: another file was read');
	assert.equal(inProcess(callA), 'deny', 'held again, from memory');
	fs.writeFileSync(ta, liftedText);
	fs.utimesSync(ta, 1767312000, 1767312000);
	assert.equal(inProcess(callA), 'pass', 'the same-size rewrite with a new mtime is read again and lifts the hold');
	// B: the same transcript path for another project root is that root's answer, never the first root's memory.
	const b = project('hold-root-');
	assert.equal(inProcess({ ...callA, cwd: b }), 'deny', 'the plan read was project a\'s, so project b stays held');
	assert.equal(inProcess(callA), 'pass', 'and project a still reads as lifted');
	// C: held, then the plan read is appended, in one process: the verdict flips to lifted and stays there.
	const c = project('hold-flip-');
	const tc = path.join(c, 's.jsonl');
	fs.writeFileSync(tc, jsonl([compact]));
	const callC = { tool_name: 'Write', tool_input: WRITE, transcript_path: tc, cwd: c };
	assert.equal(inProcess(callC), 'deny', 'held before the read');
	assert.equal(inProcess(callC), 'deny', 'held again, from memory');
	fs.appendFileSync(tc, jsonl(readOf(path.join(c, '_Active Plan.md'))));
	assert.equal(inProcess(callC), 'pass', 'lifted once the read is appended');
	assert.equal(inProcess(callC), 'pass', 'and lifted again, from memory');
});

// why: catches a gate that lets writes through when it cannot tell whether the session compacted, or says nothing about it
test('fail-closed: unreadable transcript or corrupt compact boundary under active resume-packet holds mutating calls and is logged', () => {
	const WRITE = { file_path: 'src/a.txt', content: 'x' };
	const CHECK_CMD = 'node .claude/resume-packet.mjs check';
	const OPEN_CALLS = [['Read', { file_path: 'src/a.txt' }], ['Grep', { pattern: 'x' }], ['Bash', { command: 'git diff --no-ext-diff --no-textconv --stat' }], ['Bash', { command: CHECK_CMD }], ['Bash', { command: 'cat "_Active Plan.md"' }]];
	// A project in its own git repo (the log lands in its .git), with a packet unless told not to.
	const project = (packet = true) => {
		const dir = kitTemp.makeTemp('hold-fail-');
		fs.writeFileSync(path.join(dir, '_Active Plan.md'), '# plan\n');
		if (packet) {
			fs.mkdirSync(path.join(dir, '.kit'));
			fs.writeFileSync(path.join(dir, '.kit', 'resume-packet.md'), '# Resume packet\n');
		}
		const r = spawnSync('git', ['init', '-q', '-b', 'main', dir], { encoding: 'utf8' });
		assert.equal(r.status, 0, r.stderr);
		return dir;
	};
	// The shipped hook on one call over this transcript path (a file, a missing file or a folder).
	const at = (dir, transcript, tool_name, tool_input) => {
		const { CLAUDE_PROJECT_DIR: _p, ...env } = process.env;
		const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, transcript_path: transcript, cwd: dir }), encoding: 'utf8', env });
		assert.equal(r.status, 0, `the gate crashed: ${r.stderr}`);
		return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'pass';
	};
	const withText = (dir, text, tool_name, tool_input) => {
		const t = path.join(dir, `s-${++seq}.jsonl`);
		fs.writeFileSync(t, text);
		return at(dir, t, tool_name, tool_input);
	};
	const rows = (dir) => {
		const file = path.join(dir, '.git', 'kit-guard-open.log');
		const all = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
		return all.filter((r) => /task-gate/.test(JSON.stringify(r)));
	};
	// A transcript that is not there, and one that is a folder.
	const gone = project();
	assert.equal(at(gone, path.join(gone, 'none.jsonl'), 'Write', WRITE), 'deny', 'a missing transcript holds the write');
	assert.ok(rows(gone).some((r) => r.at && Object.keys(r).length > 1), `the hold is logged in kit-guard-open.log, got ${JSON.stringify(rows(gone))}`);
	// Each row says why the gate could not read: here, the transcript is not there.
	assert.ok(rows(gone).some((r) => r.hook === 'task-gate' && r.cause === 'ENOENT'), `the cause is ENOENT, got ${JSON.stringify(rows(gone))}`);
	const folder = project();
	fs.mkdirSync(path.join(folder, 'as-folder.jsonl'));
	assert.equal(at(folder, path.join(folder, 'as-folder.jsonl'), 'Write', WRITE), 'deny', 'a folder where the transcript should be holds it');
	assert.ok(rows(folder).length >= 1, 'and is logged');
	assert.ok(rows(folder).some((r) => r.cause === 'transcript is not a regular file'), `the cause names the folder, got ${JSON.stringify(rows(folder))}`);
	// A transcript that is there but cannot be opened (a lock, a permission): the read error itself holds and is logged.
	const locked = project();
	const lockedFile = path.join(locked, 's-locked.jsonl');
	fs.writeFileSync(lockedFile, `${JSON.stringify({ type: 'summary', summary: 'x' })}\n`);
	const realOpen = fs.openSync;
	const savedDir = process.env.CLAUDE_PROJECT_DIR;
	delete process.env.CLAUDE_PROJECT_DIR;
	let lockedOut;
	try {
		fs.openSync = function patched(p, ...rest) {
			if (typeof p === 'string' && path.resolve(p) === path.resolve(lockedFile)) throw Object.assign(new Error(`EACCES: permission denied, open '${p}'`), { code: 'EACCES' });
			return realOpen.call(this, p, ...rest);
		};
		lockedOut = require(HOOK).check({ tool_name: 'Write', tool_input: WRITE, transcript_path: lockedFile, cwd: locked });
	} finally {
		fs.openSync = realOpen;
		if (savedDir !== undefined) process.env.CLAUDE_PROJECT_DIR = savedDir;
	}
	assert.equal(lockedOut && lockedOut.hookSpecificOutput.permissionDecision, 'deny', 'a transcript that cannot be opened holds the write');
	assert.match(lockedOut.hookSpecificOutput.permissionDecisionReason, /EACCES/, 'and the refusal says why');
	assert.ok(rows(locked).some((r) => r.cause === 'EACCES'), `the open error is logged as its cause, got ${JSON.stringify(rows(locked))}`);
	for (const [tool, input] of OPEN_CALLS) assert.equal(at(gone, path.join(gone, 'none.jsonl'), tool, input), 'pass', `${tool} ${JSON.stringify(input)} still goes: the session must be able to orient`);
	// A boundary line cut off mid-write: whether the session compacted is unknown.
	const cut = '{"type":"system","subtype":"compact_boundary","content":"Conversation comp';
	for (const text of [`${cut}\n`, `${JSON.stringify(compact)}\n${cut}`]) {
		const dir = project();
		assert.equal(withText(dir, text, 'Write', WRITE), 'deny', `a corrupt boundary holds: ${text.length} bytes`);
		assert.ok(rows(dir).length >= 1, 'and is logged');
		assert.ok(rows(dir).some((r) => /corrupt compact_boundary/.test(r.cause)), `the cause names the corrupt boundary, got ${JSON.stringify(rows(dir))}`);
		assert.equal(withText(dir, text, 'Bash', { command: CHECK_CMD }), 'pass', 'the check still runs');
	}
	// Without a packet nothing is active: the gate passes as it always did, and says nothing.
	const idle = project(false);
	assert.equal(at(idle, path.join(idle, 'none.jsonl'), 'Write', WRITE), 'pass');
	assert.equal(withText(idle, `${cut}\n`, 'Write', WRITE), 'pass');
	assert.deepEqual(rows(idle), []);
	// A garbage line that is no boundary is read past, as it always was.
	const noisy = project();
	assert.equal(withText(noisy, 'not json at all\n{"type":"assistant"\n', 'Write', WRITE), 'pass', 'noise is no compact');
	assert.deepEqual(rows(noisy), []);
});

// why: catches a compact hold lost when a long allowed read pushes the boundary out of the tail window, or lifted by a tool_use that no assistant message made
test('compact hold survives a 600 KB allowed read past the tail cap and ignores a spoofed user-role tool_use', () => {
	const WRITE = { file_path: 'src/a.txt', content: 'x' };
	const used = (id, name, input) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
	const answered = (id, content = 'done', isError = false) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
	const held = (rows) => gate((dir) => {
		fs.writeFileSync(path.join(dir, '_Active Plan.md'), '# plan\n');
		fs.mkdirSync(path.join(dir, '.kit'));
		fs.writeFileSync(path.join(dir, '.kit', 'resume-packet.md'), '# Resume packet\n');
		return rows(dir);
	}, 'Write', WRITE, {}, false).decision;
	const planRead = (dir, id) => [used(id, 'Read', { file_path: path.join(dir, '_Active Plan.md') }), answered(id)];
	// A: a read of another file answers with 650,000 characters, more than the 512 KB the gate reads from the end of the transcript.
	const bigRead = [used('big1', 'Read', { file_path: 'src/big.txt' }), answered('big1', 'x'.repeat(650000))];
	assert.equal(held(() => [compact, ...bigRead]), 'deny', 'a long read after the compact does not lift the hold');
	assert.equal(held((dir) => [compact, ...bigRead, ...planRead(dir, 'p1')]), 'pass', 'reading the plan after it does');
	// B: a tool_use counts only as an assistant message's own block.
	const spoofUser = (dir) => [compact, { type: 'user', message: { role: 'user', content: [{ type: 'tool_use', id: 'sp1', name: 'Read', input: { file_path: path.join(dir, '_Active Plan.md') } }] } }, answered('sp1')];
	assert.equal(held(spoofUser), 'deny', 'a tool_use in a user message lifts nothing');
	const spoofTop = (dir) => [compact, { type: 'assistant', content: [{ type: 'tool_use', id: 'sp2', name: 'Read', input: { file_path: path.join(dir, '_Active Plan.md') } }] }, answered('sp2')];
	assert.equal(held(spoofTop), 'deny', 'a tool_use outside any message lifts nothing');
	// C (F9.4): over 1.5 MB of allowed reads after the compact, three 512 KB chunks and more: the hold still holds.
	const hugeReads = [1, 2, 3].flatMap((i) => [used(`h${i}`, 'Read', { file_path: `src/big${i}.txt` }), answered(`h${i}`, 'y'.repeat(560000))]);
	assert.equal(held(() => [compact, ...hugeReads]), 'deny', '1.6 MB of reads after the compact do not lift the hold');
	assert.equal(held((dir) => [compact, ...hugeReads, ...planRead(dir, 'p2')]), 'pass', 'reading the plan after them does');
	// D (F9.4): the boundary line cut by a 512 KB chunk edge, three chunks from the end, behind a plan read the compact voids.
	const TAIL = 512 * 1024;
	const straddle = (dir, after) => {
		const before = [...planRead(dir, 'p0'), used('f0', 'Read', { file_path: 'src/f.txt' }), answered('f0', 'z'.repeat(600000))];
		const text = (rows) => `${rows.map((l) => JSON.stringify(l)).join('\n')}\n`;
		const head = Buffer.byteLength(text(before));
		const at = head + JSON.stringify(compact).indexOf('compact_boundary');
		// The tail after the boundary line is padded so the edge (size - 3 chunks) falls 5 bytes into "compact_boundary".
		const pad = (n) => [...after, used('pad', 'Read', { file_path: 'src/pad.txt' }), answered('pad', 'q'.repeat(n))];
		const tailWant = 3 * TAIL - (Buffer.byteLength(text([compact])) - (at - head) - 5);
		const rows = [...before, compact, ...pad(tailWant - Buffer.byteLength(text(pad(0))))];
		const size = Buffer.byteLength(text(rows));
		assert.equal(size - 3 * TAIL, at + 5, 'the chunk edge cuts the boundary line inside its mark');
		return rows;
	};
	assert.equal(held((dir) => straddle(dir, [])), 'deny', 'a boundary cut by a chunk edge still holds');
	assert.equal(held((dir) => straddle(dir, planRead(dir, 'p3'))), 'pass', 'and the plan read after it lifts the hold');
});

// why: catches git status, an unguarded git diff or log, or an rg preprocessor running a repo program at the knee or in the hold
test('F2.3 knee fence and compact hold refuse git status, git diff or log without no-textconv guards, and rg preprocessors', async () => {
	const warm = await import((await import('node:url')).pathToFileURL(path.resolve('user/kit-tools/warm.mjs')).href);
	assert.equal(typeof warm.evaluateKneeFence, 'function', 'warm.mjs exports evaluateKneeFence');
	const held = (tool, command) => gate((dir) => {
		fs.mkdirSync(path.join(dir, '.kit'));
		fs.writeFileSync(path.join(dir, '.kit', 'resume-packet.md'), '# Resume packet\n');
		return [compact];
	}, tool, { command }, {}, false).decision;
	const atLimit = (command) => warm.evaluateKneeFence({ tokens: 10000, limit: 10000, tool_name: 'Bash', tool_input: { command } }).decision;
	// git status runs the repo's clean filter; git diff runs an external diff or textconv program unless both are off;
	// git log runs textconv unless it is off. A guard written after -- is a path, not an option.
	const GIT_REFUSED = ['git status', 'git status --short', 'git -C . status', 'git diff --stat', 'git diff --no-ext-diff --stat', 'git diff --no-textconv --stat',
		'git diff -- --no-ext-diff --no-textconv', 'git log --oneline -3', 'git log -p -1', 'git log -- --no-textconv'];
	for (const command of GIT_REFUSED) {
		assert.equal(atLimit(command), 'deny', `${command} at 100%`);
		assert.equal(held('Bash', command), 'deny', `${command} during the compact hold`);
	}
	// rg runs a preprocessor or a decompressor program with these flags, in any spelling.
	for (const command of ['rg --pre ./w.sh x', 'rg --pre=./w.sh x', 'rg --pre-glob x.txt foo', 'rg -z foo x', 'rg -iz foo x', 'rg --search-zip foo x', 'rg --hostname-bin ./h.sh x']) {
		assert.equal(held('Bash', command), 'deny', `${command} during the compact hold`);
	}
	// Controls: the guarded reads and a plain rg still go, so a session can orient.
	for (const command of ['git diff --no-ext-diff --no-textconv --stat', 'git log --no-textconv --oneline -3', 'git --no-pager log --no-textconv -1']) {
		assert.notEqual(atLimit(command), 'deny', `${command} at 100%`);
		assert.equal(held('Bash', command), 'pass', `${command} during the compact hold`);
	}
	assert.equal(held('Bash', 'rg x src'), 'pass', 'a plain rg during the compact hold');
	assert.equal(held('PowerShell', 'git status'), 'deny', 'PowerShell is held the same way');
});

// why: catches a compact hold lifted by an is_error string or by a resume check whose answer gave no read verdict
test('F2.4 compact hold lifts on the pinned check only when its answer has a VERDICT read line and is_error is false or absent', () => {
	const WRITE = { file_path: 'src/a.txt', content: 'x' };
	const CHECK_CMD = 'node .claude/resume-packet.mjs check';
	const used = (id, name, input) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
	// A tool answer; isError undefined leaves the key out, as some transcripts write it.
	const answered = (id, content, isError) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(isError === undefined ? {} : { is_error: isError }) }] } });
	const held = (rows) => gate((dir) => {
		fs.writeFileSync(path.join(dir, '_Active Plan.md'), '# plan\n');
		fs.mkdirSync(path.join(dir, '.kit'));
		fs.writeFileSync(path.join(dir, '.kit', 'resume-packet.md'), '# Resume packet\n');
		return typeof rows === 'function' ? rows(dir) : rows;
	}, 'Write', WRITE, {}, false).decision;
	const check = (content, isError) => [compact, used('c1', 'Bash', { command: CHECK_CMD }), answered('c1', content, isError)];
	const READ_VERDICT = 'Rebuilt now from the files\n\nVERDICT: read _Active Plan.md\n';
	// Lifts: the check printed a read verdict, and its answer is no error.
	assert.equal(held(check(READ_VERDICT, false)), 'pass', 'a read verdict, is_error false');
	assert.equal(held(check(READ_VERDICT, undefined)), 'pass', 'a read verdict, no is_error key');
	assert.equal(held(check([{ type: 'text', text: 'x\nVERDICT: read nothing more' }], false)), 'pass', 'a read verdict in a text block');
	// Not lifts: no verdict, the full reading, a verdict not at a line start, or an error spelled any way.
	assert.equal(held(check('done', false)), 'deny', 'an answer with no verdict');
	assert.equal(held(check('', false)), 'deny', 'an empty answer');
	assert.equal(held(check('x\nVERDICT: full reading: _Start Here.md, _Active Plan.md\n', false)), 'deny', 'the full reading');
	assert.equal(held(check('VERDICT: read _Active Plan.md\nVERDICT: full reading: _Active Plan.md\n', false)), 'deny', 'a read line beside a full-reading line');
	assert.equal(held(check('echo VERDICT: read x\n', false)), 'deny', 'a verdict that does not start its line');
	for (const isError of ['true', 1, 'false', null]) {
		assert.equal(held(check(READ_VERDICT, isError)), 'deny', `a check answered with is_error ${JSON.stringify(isError)}`);
		assert.equal(held((dir) => [compact, used('p1', 'Read', { file_path: path.join(dir, '_Active Plan.md') }), answered('p1', '# plan', isError)]), 'deny', `a plan read answered with is_error ${JSON.stringify(isError)}`);
	}
	// Control: the plan read with no error still lifts it, with or without the key.
	assert.equal(held((dir) => [compact, used('p1', 'Read', { file_path: path.join(dir, '_Active Plan.md') }), answered('p1', '# plan', false)]), 'pass');
	assert.equal(held((dir) => [compact, used('p1', 'Read', { file_path: path.join(dir, '_Active Plan.md') }), answered('p1', '# plan', undefined)]), 'pass');
});
