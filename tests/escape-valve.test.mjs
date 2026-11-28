// U2 (build 1, v1.52.0): the process-tier pause valve in guard.cjs. A hold whose tier is "process" (holds.json, in the
// Claude folder's kit-hooks) counts a strike per repeated call in <git common dir>/kit-process-strikes.json, and the
// third strike writes an owner-yes pause card instead of letting the loop go on. The held user hook here is an
// old-shape call-cap.cjs that always denies, so the strike path is the only thing the cases differ in.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

// why: guards rule:outward-acts (a third strike on a process-tier hold writes the owner-yes pause card, never a silent allow) (U2)
test('strike 3 on one process-tier hold writes the owner-yes pause card and keeps denying', () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'valve-'));
	try {
		const src = path.resolve('project/.claude');
		const guards = path.join(root, 'g');
		const repo = path.join(root, 'repo');
		const hooks = path.join(root, 'cfg', 'kit-hooks');
		fs.mkdirSync(guards);
		fs.mkdirSync(repo);
		fs.mkdirSync(hooks, { recursive: true });
		for (const f of fs.readdirSync(src)) if (f.endsWith('.cjs')) fs.copyFileSync(path.join(src, f), path.join(guards, f));
		assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status, 0, 'git init');
		const hold = 'process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"cap held"}}));';
		fs.writeFileSync(path.join(hooks, 'call-cap.cjs'), hold);
		fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'call-cap', hook: 'call-cap.cjs', mode: 'enforce', tier: 'process' }] }));
		fs.writeFileSync(path.join(root, 'cfg', 'kit-install.json'), JSON.stringify({ files: { 'kit-hooks/call-cap.cjs': crypto.createHash('sha256').update(hold).digest('hex') } }));
		const call = (sid) => {
			const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' }, cwd: repo, session_id: sid };
			const r = spawnSync(process.execPath, [path.join(guards, 'guard.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), KIT_CLAUDE_HOME: path.join(root, 'cfg') } });
			assert.equal(r.status, 0, r.stderr);
			return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
		};
		for (let n = 1; n <= 2; n++) {
			const out = call('sess-a');
			assert.equal(out.permissionDecision, 'deny', `strike ${n}`);
			assert.match(out.permissionDecisionReason, /cap held/, `strike ${n} keeps the hold's own reason`);
			assert.doesNotMatch(out.permissionDecisionReason, /pause card/i, `strike ${n} is no card yet`);
		}
		const third = call('sess-a');
		assert.equal(third.permissionDecision, 'deny');
		// The card: names the owner-yes and the hold; carries no rule or skill prose.
		assert.match(third.permissionDecisionReason, /^Owner's yes needed: a pause card: /);
		assert.match(third.permissionDecisionReason, /owner-yes/);
		assert.match(third.permissionDecisionReason, /call-cap/);
		assert.doesNotMatch(third.permissionDecisionReason, /rule:|skill/i);
		const strikes = JSON.parse(fs.readFileSync(path.join(repo, '.git', 'kit-process-strikes.json'), 'utf8'));
		assert.deepEqual(Object.values(strikes), [3]);
		assert.match(Object.keys(strikes)[0], /^[0-9a-f]{64}$/);
		const log = path.join(repo, '.git', 'kit-guard-open.log');
		assert.ok(fs.existsSync(log), 'the card is logged in kit-guard-open.log');
		const rows = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
		assert.ok(rows.some((x) => x.kind === 'pause-card' && x.holdId === 'call-cap'), 'a pause-card row names the hold');
		assert.equal(call('sess-a').permissionDecision, 'deny', 'a fourth call is still never a silent allow');
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

// why: guards rule:outward-acts (a security or high tier hold never counts a strike, so only process holds reach the valve) (U2)
test('a security or high tier hold is never counted as a strike, a process tier hold is', () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'valve-'));
	try {
		const src = path.resolve('project/.claude');
		const guards = path.join(root, 'g');
		const repo = path.join(root, 'repo');
		const hooks = path.join(root, 'cfg', 'kit-hooks');
		fs.mkdirSync(guards);
		fs.mkdirSync(repo);
		fs.mkdirSync(hooks, { recursive: true });
		for (const f of fs.readdirSync(src)) if (f.endsWith('.cjs')) fs.copyFileSync(path.join(src, f), path.join(guards, f));
		assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status, 0, 'git init');
		const hold = 'process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"cap held"}}));';
		fs.writeFileSync(path.join(hooks, 'call-cap.cjs'), hold);
		fs.writeFileSync(path.join(root, 'cfg', 'kit-install.json'), JSON.stringify({ files: { 'kit-hooks/call-cap.cjs': crypto.createHash('sha256').update(hold).digest('hex') } }));
		const tier = (t) => fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'call-cap', hook: 'call-cap.cjs', mode: 'enforce', tier: t }] }));
		const call = (sid) => {
			const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' }, cwd: repo, session_id: sid };
			const r = spawnSync(process.execPath, [path.join(guards, 'guard.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), KIT_CLAUDE_HOME: path.join(root, 'cfg') } });
			assert.equal(r.status, 0, r.stderr);
			return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
		};
		const file = path.join(repo, '.git', 'kit-process-strikes.json');
		for (const t of ['security', 'high']) {
			tier(t);
			for (let n = 1; n <= 4; n++) {
				const out = call('sess-a');
				assert.equal(out.permissionDecision, 'deny', `${t} call ${n}`);
				assert.doesNotMatch(out.permissionDecisionReason, /pause card/i, `${t} call ${n}`);
			}
			assert.equal(fs.existsSync(file), false, `a ${t} hold writes no strike`);
		}
		// Control: the same call under tier process does count.
		tier('process');
		call('sess-a');
		assert.ok(fs.existsSync(file), 'a process hold writes its strike');
		assert.deepEqual(Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))), [1]);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

// why: catches an empty session_id or a subagent call getting a retry loop instead of an immediate pause card (U2)
test('a process-tier hold on a call with an empty session_id or from a subagent is denied at once with the card', () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'valve-'));
	try {
		const src = path.resolve('project/.claude');
		const guards = path.join(root, 'g');
		const repo = path.join(root, 'repo');
		const hooks = path.join(root, 'cfg', 'kit-hooks');
		fs.mkdirSync(guards);
		fs.mkdirSync(repo);
		fs.mkdirSync(hooks, { recursive: true });
		for (const f of fs.readdirSync(src)) if (f.endsWith('.cjs')) fs.copyFileSync(path.join(src, f), path.join(guards, f));
		assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status, 0, 'git init');
		const hold = 'process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"cap held"}}));';
		fs.writeFileSync(path.join(hooks, 'call-cap.cjs'), hold);
		fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'call-cap', hook: 'call-cap.cjs', mode: 'enforce', tier: 'process' }] }));
		fs.writeFileSync(path.join(root, 'cfg', 'kit-install.json'), JSON.stringify({ files: { 'kit-hooks/call-cap.cjs': crypto.createHash('sha256').update(hold).digest('hex') } }));
		const call = (extra) => {
			const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' }, cwd: repo, ...extra };
			const r = spawnSync(process.execPath, [path.join(guards, 'guard.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), KIT_CLAUDE_HOME: path.join(root, 'cfg') } });
			assert.equal(r.status, 0, r.stderr);
			return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
		};
		const file = path.join(repo, '.git', 'kit-process-strikes.json');
		for (const extra of [{ session_id: '' }, { agent_id: 'a1', agent_type: 'builder', session_id: 'sess-a' }]) {
			const out = call(extra);
			assert.equal(out.permissionDecision, 'deny', JSON.stringify(extra));
			assert.match(out.permissionDecisionReason, /^Hand back: .*a pause card/, `${JSON.stringify(extra)} gets the card on the first call`);
			assert.equal(fs.existsSync(file), false, `${JSON.stringify(extra)} is never counted`);
		}
		// Control: a normal session's first call is the plain hold and one strike.
		const first = call({ session_id: 'sess-a' });
		assert.doesNotMatch(first.permissionDecisionReason, /pause card/i);
		assert.deepEqual(Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))), [1]);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

// why: guards rule:outward-acts (repeat: rotating session_id must not reset the strike count, so the key leaves it out) (U2)
test('repeat: the strike key ignores session_id, so new session ids still reach strike 3', () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'valve-'));
	try {
		const src = path.resolve('project/.claude');
		const guards = path.join(root, 'g');
		const repo = path.join(root, 'repo');
		const hooks = path.join(root, 'cfg', 'kit-hooks');
		fs.mkdirSync(guards);
		fs.mkdirSync(repo);
		fs.mkdirSync(hooks, { recursive: true });
		for (const f of fs.readdirSync(src)) if (f.endsWith('.cjs')) fs.copyFileSync(path.join(src, f), path.join(guards, f));
		assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status, 0, 'git init');
		const hold = 'process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"cap held"}}));';
		fs.writeFileSync(path.join(hooks, 'call-cap.cjs'), hold);
		fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'call-cap', hook: 'call-cap.cjs', mode: 'enforce', tier: 'process' }] }));
		fs.writeFileSync(path.join(root, 'cfg', 'kit-install.json'), JSON.stringify({ files: { 'kit-hooks/call-cap.cjs': crypto.createHash('sha256').update(hold).digest('hex') } }));
		const call = (sid) => {
			const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' }, cwd: repo, session_id: sid };
			const r = spawnSync(process.execPath, [path.join(guards, 'guard.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), KIT_CLAUDE_HOME: path.join(root, 'cfg') } });
			assert.equal(r.status, 0, r.stderr);
			return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
		};
		assert.doesNotMatch(call('sess-a').permissionDecisionReason, /pause card/i);
		assert.doesNotMatch(call('sess-b').permissionDecisionReason, /pause card/i);
		assert.match(call('sess-c').permissionDecisionReason, /^Owner's yes needed: a pause card: /, 'the third call, from a third session id, is strike 3');
		const strikes = JSON.parse(fs.readFileSync(path.join(repo, '.git', 'kit-process-strikes.json'), 'utf8'));
		assert.deepEqual(Object.values(strikes), [3], 'one key for the three session ids');
		assert.match(call('sess-d').permissionDecisionReason, /^Owner's yes needed: a pause card: /, 'a fourth new id stays on the card');
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

// why: catches an unreadable strike file letting the call through instead of holding it with a logged row (U2)
test('fail-closed: an unreadable strike file holds the call with the card and writes a log row', () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'valve-'));
	try {
		const src = path.resolve('project/.claude');
		const guards = path.join(root, 'g');
		const repo = path.join(root, 'repo');
		const hooks = path.join(root, 'cfg', 'kit-hooks');
		fs.mkdirSync(guards);
		fs.mkdirSync(repo);
		fs.mkdirSync(hooks, { recursive: true });
		for (const f of fs.readdirSync(src)) if (f.endsWith('.cjs')) fs.copyFileSync(path.join(src, f), path.join(guards, f));
		assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status, 0, 'git init');
		const hold = 'process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"cap held"}}));';
		fs.writeFileSync(path.join(hooks, 'call-cap.cjs'), hold);
		fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'call-cap', hook: 'call-cap.cjs', mode: 'enforce', tier: 'process' }] }));
		fs.writeFileSync(path.join(root, 'cfg', 'kit-install.json'), JSON.stringify({ files: { 'kit-hooks/call-cap.cjs': crypto.createHash('sha256').update(hold).digest('hex') } }));
		// A folder where the strike file belongs cannot be read as a file, on every platform.
		fs.mkdirSync(path.join(repo, '.git', 'kit-process-strikes.json'));
		const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' }, cwd: repo, session_id: 'sess-a' };
		const r = spawnSync(process.execPath, [path.join(guards, 'guard.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), KIT_CLAUDE_HOME: path.join(root, 'cfg') } });
		assert.equal(r.status, 0, r.stderr);
		const out = JSON.parse(r.stdout).hookSpecificOutput;
		assert.equal(out.permissionDecision, 'deny');
		assert.match(out.permissionDecisionReason, /^Owner's yes needed: a pause card: /);
		const log = path.join(repo, '.git', 'kit-guard-open.log');
		assert.ok(fs.existsSync(log), 'the unreadable strike file is logged in kit-guard-open.log');
		const rows = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
		assert.ok(rows.some((x) => /strike file/i.test(x.cause || '')), 'a row names the strike file as the cause');
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

// why: catches a strike key built from the hold alone, so two different commands wrongly share one count (U2)
test('the strike key holds the canonical args: echo a twice and echo b once count 2 and 1, with no card', () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'valve-'));
	try {
		const src = path.resolve('project/.claude');
		const guards = path.join(root, 'g');
		const repo = path.join(root, 'repo');
		const hooks = path.join(root, 'cfg', 'kit-hooks');
		fs.mkdirSync(guards);
		fs.mkdirSync(repo);
		fs.mkdirSync(hooks, { recursive: true });
		for (const f of fs.readdirSync(src)) if (f.endsWith('.cjs')) fs.copyFileSync(path.join(src, f), path.join(guards, f));
		assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status, 0, 'git init');
		const hold = 'process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"cap held"}}));';
		fs.writeFileSync(path.join(hooks, 'call-cap.cjs'), hold);
		fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'call-cap', hook: 'call-cap.cjs', mode: 'enforce', tier: 'process' }] }));
		fs.writeFileSync(path.join(root, 'cfg', 'kit-install.json'), JSON.stringify({ files: { 'kit-hooks/call-cap.cjs': crypto.createHash('sha256').update(hold).digest('hex') } }));
		const call = (command) => {
			const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'sess-a' };
			const r = spawnSync(process.execPath, [path.join(guards, 'guard.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), KIT_CLAUDE_HOME: path.join(root, 'cfg') } });
			assert.equal(r.status, 0, r.stderr);
			return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
		};
		for (const command of ['echo a', 'echo a', 'echo b']) {
			const out = call(command);
			assert.equal(out.permissionDecision, 'deny', command);
			assert.doesNotMatch(out.permissionDecisionReason, /pause card/i, command);
		}
		const file = path.join(repo, '.git', 'kit-process-strikes.json');
		assert.ok(fs.existsSync(file), 'the strikes are written');
		assert.deepEqual(Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))).sort(), [1, 2]);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

// why: catches a hook shared by two holds counting its strikes against the wrong hold, so a process hold never pauses (U2)
test('two holds sharing one hook file: the deny names its hold by kitHold, and only the process one reaches the card', () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'valve-'));
	try {
		const src = path.resolve('project/.claude');
		const guards = path.join(root, 'g');
		const repo = path.join(root, 'repo');
		const hooks = path.join(root, 'cfg', 'kit-hooks');
		fs.mkdirSync(guards);
		fs.mkdirSync(repo);
		fs.mkdirSync(hooks, { recursive: true });
		for (const f of fs.readdirSync(src)) if (f.endsWith('.cjs')) fs.copyFileSync(path.join(src, f), path.join(guards, f));
		assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status, 0, 'git init');
		// One hook file (call-cap.cjs is a file the guard loads) that answers for two holds, naming the hold in kitHold.
		const hold = 'const i=JSON.parse(require("fs").readFileSync(0,"utf8"));const id=/proc/.test(i.tool_input.command)?"b-proc":"a-high";process.stdout.write(JSON.stringify({kitHold:id,hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"cap held"}}));';
		fs.writeFileSync(path.join(hooks, 'call-cap.cjs'), hold);
		fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'a-high', hook: 'call-cap.cjs', mode: 'enforce', tier: 'high' }, { id: 'b-proc', hook: 'call-cap.cjs', mode: 'enforce', tier: 'process' }] }));
		fs.writeFileSync(path.join(root, 'cfg', 'kit-install.json'), JSON.stringify({ files: { 'kit-hooks/call-cap.cjs': crypto.createHash('sha256').update(hold).digest('hex') } }));
		const call = (command) => {
			const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'sess-a' };
			const r = spawnSync(process.execPath, [path.join(guards, 'guard.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), KIT_CLAUDE_HOME: path.join(root, 'cfg') } });
			assert.equal(r.status, 0, r.stderr);
			return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
		};
		// Control: the high hold, asked four times, is never a card.
		for (let n = 1; n <= 4; n++) assert.doesNotMatch(call('echo high').permissionDecisionReason, /pause card/i, `a-high call ${n}`);
		assert.doesNotMatch(call('echo proc').permissionDecisionReason, /pause card/i, 'b-proc strike 1');
		assert.doesNotMatch(call('echo proc').permissionDecisionReason, /pause card/i, 'b-proc strike 2');
		const third = call('echo proc');
		assert.equal(third.permissionDecision, 'deny');
		assert.match(third.permissionDecisionReason, /^Owner's yes needed: a pause card: /, 'strike 3 of the process hold is the card');
		assert.match(third.permissionDecisionReason, /b-proc/);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

// why: catches the pause card refusing the owner's own pop-up yes, or a subagent borrowing that yes (U2)
test('after strike 3 a 4th call carrying the owner pop-up yes is let through, and the same call from an agent is still the card', () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'valve-'));
	try {
		const src = path.resolve('project/.claude');
		const guards = path.join(root, 'g');
		const repo = path.join(root, 'repo');
		const cfg = path.join(root, 'cfg');
		const hooks = path.join(cfg, 'kit-hooks');
		fs.mkdirSync(guards);
		fs.mkdirSync(repo);
		fs.mkdirSync(hooks, { recursive: true });
		for (const f of fs.readdirSync(src)) if (f.endsWith('.cjs')) fs.copyFileSync(path.join(src, f), path.join(guards, f));
		assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status, 0, 'git init');
		const hold = 'process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"cap held"}}));';
		fs.writeFileSync(path.join(hooks, 'call-cap.cjs'), hold);
		fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'call-cap', hook: 'call-cap.cjs', mode: 'enforce', tier: 'process' }] }));
		fs.writeFileSync(path.join(cfg, 'kit-install.json'), JSON.stringify({ files: { 'kit-hooks/call-cap.cjs': crypto.createHash('sha256').update(hold).digest('hex') } }));
		const transcript = path.join(cfg, 'projects', 'proj', 'sess-a.jsonl');
		const call = (extra) => {
			const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' }, cwd: repo, session_id: 'sess-a', transcript_path: transcript, tool_use_id: 'toolu_fourth', ...extra };
			const r = spawnSync(process.execPath, [path.join(guards, 'guard.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: cfg, KIT_CLAUDE_HOME: cfg } });
			assert.equal(r.status, 0, r.stderr);
			return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
		};
		for (let n = 1; n <= 2; n++) assert.doesNotMatch(call({}).permissionDecisionReason, /pause card/i, `strike ${n}`);
		assert.match(call({}).permissionDecisionReason, /^Owner's yes needed: a pause card: /, 'strike 3');
		// The owner taps Yes on a pop-up quoting the act, written the way Claude Code writes it. Its time is the clock of
		// the folder just made, so the yes is fresh without the test reading a clock.
		fs.mkdirSync(path.dirname(transcript), { recursive: true });
		const at = fs.statSync(path.dirname(transcript)).mtime.toISOString();
		const question = 'May I run this in Bash: `echo hi`?';
		const questions = [{ question, header: 'Owner yes', multiSelect: false, options: [{ label: 'Yes', description: '' }, { label: 'No', description: '' }] }];
		fs.writeFileSync(transcript, [
			{ type: 'assistant', isSidechain: false, timestamp: at, message: { content: [{ type: 'tool_use', id: 'toolu_ask', name: 'AskUserQuestion', input: { questions } }] } },
			{ type: 'user', isSidechain: false, timestamp: at, permissionDecision: { decision: 'accept', source: 'user_temporary' }, toolUseResult: { questions, answers: { [question]: 'Yes' } }, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_ask', content: 'answered' }] } },
		].map((l) => JSON.stringify(l)).join('\n') + '\n');
		const agent = call({ agent_id: 'a1', agent_type: 'builder' });
		assert.equal(agent.permissionDecision, 'deny', 'a subagent never takes the owner yes');
		assert.match(agent.permissionDecisionReason, /^Hand back: .*a pause card/);
		const owner = call({});
		assert.equal(owner.permissionDecision, undefined, 'the owner yes lets the fourth call through');
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
