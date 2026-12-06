// The canary's shape check on a reviewer's hand-back (T6, build 11). A reviewer's findings may come as a RECORD: block
// (the K300 record, one JSON object per line) instead of pipe rows, so the canary must read that block as the report.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { FAKE_PHRASE, canary, canaryRepo, commitAll, g, makeTemp, runHook } from './kit-helpers.mjs';

const ROLE = '{"role":"reviewer","commit":"abc1234"}';
const FINDING = '{"id":"R1","severity":"medium","status":"CONFIRMED","where":"src/x.ts:4","claim":"a claim","proof":"the run","fix":"-"}';
const NOTE_CHECKED = '{"notChecked":"the scan of tests"}';
// The desktop app's hand-back: the canary sees the message on the tool call, before it reaches the transcript.
const handBack = (dir, agent, message) => canary({ cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', agent_type: 'reviewer', agent_id: agent, tool_input: { message } });
const refusal = (r) => (r.stdout || '').trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;

// why: catches a RECORD block with finding lines refused for having no pipe rows, which blocks every JSON hand-back; also canary.cjs growing past its 14000 byte cap.
test('the canary reads a RECORD block with finding lines as the report, with no finding-shape fault', () => {
	const dir = canaryRepo();
	const message = [`${FAKE_PHRASE}`, 'Prose the reviewer wrote.', 'RECORD:', ROLE, FINDING];
	const r = handBack(dir, 'rec1', message.join('\n'));
	// Unconditional: no refusal at all, or a refusal whose reason is not the finding-shape fault, passes.
	const out = refusal(r);
	const reason = out ? out.permissionDecisionReason : '';
	assert.doesNotMatch(reason, /one line per finding/, reason);
	// Folded control: a hand-back with neither pipe rows, No findings nor a RECORD block still gets the finding-shape fault.
	const neither = refusal(handBack(dir, 'ctl1', [`${FAKE_PHRASE}`, 'I looked and I have some thoughts about the tests.'].join('\n')));
	assert.ok(neither, 'expected a refusal');
	assert.equal(neither.permissionDecision, 'deny');
	assert.match(neither.permissionDecisionReason, /one line per finding/, neither.permissionDecisionReason);
	// Folded from "user/kit-hooks/canary.cjs is under 14000 bytes": the canary stays under its size cap.
	assert.ok(fs.statSync('user/kit-hooks/canary.cjs').size < 14000, `canary.cjs is ${fs.statSync('user/kit-hooks/canary.cjs').size} bytes`);
});

// why: catches a clean RECORD block with only a role line and a notChecked line refused as an out-of-shape report.
test('a RECORD block with only a role line and a notChecked line is a clean report and is not refused', () => {
	const dir = canaryRepo();
	const message = [`${FAKE_PHRASE}`, 'Prose the reviewer wrote.', 'RECORD:', ROLE, NOTE_CHECKED];
	const r = handBack(dir, 'rec2', message.join('\n'));
	assert.equal(refusal(r), null, r.stdout);
});

// A temp home with a copy of the kit's hooks and a kit-tools/handoff.mjs that throws on load (C1).
function brokenHome() {
	const home = makeTemp('canary-home-');
	fs.cpSync('user/kit-hooks', path.join(home, 'kit-hooks'), { recursive: true });
	fs.mkdirSync(path.join(home, 'kit-tools'), { recursive: true });
	fs.writeFileSync(path.join(home, 'kit-tools', 'handoff.mjs'), 'export const = ;\n');
	return home;
}
// The canary run from the temp home, with HOME and the Claude folders pointed at that home.
const handBackFrom = (home, dir, agent, message) => runHook(path.join(home, 'kit-hooks', 'canary.cjs'), { cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', agent_type: 'reviewer', agent_id: agent, tool_input: { message } }, { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: home, KIT_CLAUDE_HOME: home });

// why: catches a valid RECORD hand-back refused when the handoff checker fails to load.
test('with a handoff checker that throws on load, a ROLE and Not checked hand-back with a valid RECORD block is not refused', () => {
	const home = brokenHome();
	const dir = canaryRepo();
	const message = [`${FAKE_PHRASE}`, 'ROLE: reviewer', 'Not checked: nothing', 'RECORD:', ROLE, NOTE_CHECKED];
	const r = handBackFrom(home, dir, 'c1', message.join('\n'));
	assert.equal(refusal(r), null, r.stdout);
});

// A copy of the kit's hooks and tools with holds.json set so handoff-gate reads enforce; canary.cjs loads that list beside itself.
function enforceHome() {
	const home = makeTemp('canary-enforce-');
	fs.cpSync('user/kit-hooks', path.join(home, 'kit-hooks'), { recursive: true });
	fs.cpSync('user/kit-tools', path.join(home, 'kit-tools'), { recursive: true });
	fs.writeFileSync(path.join(home, 'kit-hooks', 'holds.json'), JSON.stringify({ holds: [{ id: 'agent-model', hook: 'agent-model.cjs', mode: 'log' }, { id: 'handoff-gate', hook: 'handoff-gate.cjs', mode: 'enforce' }] }));
	return home;
}
// The canary run from the enforce copy, as a reviewer's hand-back call.
const handBackEnforced = (home, dir, agent, message) => runHook(path.join(home, 'kit-hooks', 'canary.cjs'), { cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', agent_type: 'reviewer', agent_id: agent, tool_input: { message } }, { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: home, KIT_CLAUDE_HOME: home });
// The stdout of one hook run as a single JSON object, or null when it is not one.
function oneObject(stdout) {
	try {
		const v = JSON.parse(stdout);
		return v && typeof v === 'object' ? v : null;
	} catch {
		return null;
	}
}

// why: catches a hand-back with no phrase and a broken RECORD block refused twice under enforce, so stdout holds two JSON objects and no reader parses it
test('under enforce, a hand-back with no phrase and a broken RECORD block gets one deny naming both reasons', () => {
	const home = enforceHome();
	const dir = canaryRepo();
	const r = handBackEnforced(home, dir, 'enf1', 'RECORD:\nnot json');
	const out = oneObject(r.stdout);
	assert.ok(out, `stdout is one JSON object: ${r.stdout}`);
	assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
	const reason = out.hookSpecificOutput.permissionDecisionReason;
	assert.match(reason, /RECORD: block is broken/, reason);
	assert.match(reason, /rule:agent-canary/, reason);
	// Folded control: a valid hand-back with the phrase gives no deny under the same enforce hold.
	const valid = [`${FAKE_PHRASE}`, 'Prose the reviewer wrote.', 'ROLE: reviewer', 'Not checked: nothing', 'RECORD:', ROLE, NOTE_CHECKED].join('\n');
	const ok = handBackEnforced(home, dir, 'enf2', valid);
	assert.equal(ok.stdout.trim(), '', `a valid hand-back is not refused: ${ok.stdout}`);
});

// why: catches a numeric agent_id that makes canary's own run() throw and drops the hand-back gate's deny, so a broken record is not refused
test('under enforce, a numeric agent_id that makes canary throw still prints the gate deny as one JSON object', () => {
	const home = enforceHome();
	const dir = canaryRepo();
	const r = handBackEnforced(home, dir, 7, 'RECORD:\nnot json');
	const out = oneObject(r.stdout);
	assert.ok(out, `stdout is one JSON object: ${r.stdout}`);
	assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
	assert.match(out.hookSpecificOutput.permissionDecisionReason, /RECORD: block is broken/, out.hookSpecificOutput.permissionDecisionReason);
	// Folded control: a valid hand-back with a numeric agent_id is still not refused.
	const valid = [`${FAKE_PHRASE}`, 'Prose the reviewer wrote.', 'ROLE: reviewer', 'Not checked: nothing', 'RECORD:', ROLE, NOTE_CHECKED].join('\n');
	assert.equal(handBackEnforced(home, dir, 8, valid).stdout.trim(), '', 'a valid hand-back with a numeric agent_id is not refused');
});

// why: catches M7 a tester hand-back naming a commit that does not resolve passing the enforce gate with its tests unchecked
test('M7: under enforce, a tester hand-back naming a commit that does not resolve is refused', () => {
	const home = enforceHome();
	const dir = canaryRepo();
	const BAD = '0123456789abcdef0123456789abcdef01234567';
	const listed = [{ name: 'x', why: '// why: catches a listed test whose commit cannot be read' }];
	const role = (commit, tests) => JSON.stringify({ role: 'tester', commit, clarity: 'clear', ...(tests ? { tests } : {}) });
	const message = (commit, tests) => [`${FAKE_PHRASE}`, 'Prose the tester wrote.', 'ROLE: tester', 'Not checked: nothing', 'RECORD:', role(commit, tests), NOTE_CHECKED].join('\n');
	const bad = oneObject(handBackEnforced(home, dir, 'm7a', message(BAD, listed)).stdout);
	assert.ok(bad, 'a commit that resolves to nothing is refused');
	assert.equal(bad.hookSpecificOutput.permissionDecision, 'deny');
	assert.ok(bad.hookSpecificOutput.permissionDecisionReason.includes(BAD), `the reason names the commit: ${bad.hookSpecificOutput.permissionDecisionReason}`);
	// control: the same unresolvable commit with no tests list is not refused
	assert.equal(handBackEnforced(home, dir, 'm7c', message(BAD)).stdout.trim(), '', 'no tests listed: the commit is not checked');
	// control: the repo's own head resolves, so the same record is not refused
	const head = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
	assert.equal(handBackEnforced(home, dir, 'm7b', message(head, listed)).stdout.trim(), '', 'a resolving commit is not refused');
	// a commit that deletes a test file and adds one test with a proper why, listed in the RECORD, is not refused
	const del = canaryRepo();
	fs.mkdirSync(path.join(del, 'tests'));
	fs.writeFileSync(path.join(del, 'tests', 'old.test.mjs'), "// why: catches an old test that the repo had before the delete\ntest('old', () => {});\n");
	commitAll(del, 'test: first');
	fs.rmSync(path.join(del, 'tests', 'old.test.mjs'));
	fs.writeFileSync(path.join(del, 'tests', 'new.test.mjs'), "// why: catches a new test added in the same commit as a delete\ntest('fresh one', () => {});\n");
	commitAll(del, 'test: delete one file and add another');
	const delSha = g(del, 'rev-parse', 'HEAD').stdout.trim();
	const freshTests = [{ name: 'fresh one', why: '// why: catches a new test added in the same commit as a delete' }];
	assert.equal(handBackEnforced(home, del, 'm7d', message(delSha, freshTests)).stdout.trim(), '', 'a deleted test file is not an unreadable commit');
	// a show that really fails (a test path that is a submodule entry, not a blob) is refused as unreadable
	const sub = canaryRepo();
	commitAll(sub, 'test: first');
	g(sub, 'update-index', '--add', '--cacheinfo', '160000,1234567890abcdef1234567890abcdef12345678,tests/sub.test.mjs');
	g(sub, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'test: add a submodule entry');
	const subSha = g(sub, 'rev-parse', 'HEAD').stdout.trim();
	const unread = oneObject(handBackEnforced(home, sub, 'm7e', message(subSha, listed)).stdout);
	assert.ok(unread, 'a commit whose test path cannot be shown is refused');
	assert.equal(unread.hookSpecificOutput.permissionDecision, 'deny');
});

// why: catches the canary-phrase twins and the release-notes audit reading fewer lookup steps than canary.cjs, a thread-launch tool that steps around the spawn or fan-out guards or carries the phrase into a brief, or an own-report exemption that spreads past SendMessage (K422 R2F-4 R2F-5 U2-S5)
test('K422 canary-phrase twins and release-notes audit share unified four-step lookup and six leak guards', async () => {
	const { pathToFileURL } = await import('node:url');
	const { createRequire } = await import('node:module');
	const require = createRequire(import.meta.url);
	// Each section runs on its own, so one failing section never hides the others; the faults are asserted once at the end.
	const faults = [];
	const soft = (label, fn) => {
		try { fn(); } catch (e) { if (e && e.code === 'ERR_ASSERTION') faults.push(`${label}: ${e.message}`); else throw e; }
	};
	const TWINS = ['project/.claude/canary-phrase.mjs', 'user/kit-tools/audits/canary-phrase.mjs'];
	const AUDIT = path.resolve('user/skills/release-notes/audit.mjs');
	const dir = canaryRepo();
	const common = g(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir').stdout.trim();
	const head = g(dir, 'rev-parse', 'HEAD').stdout.trim();
	// The twins stay exact copies of each other, and canary.cjs stays under its size cap.
	soft('twins and size cap', () => {
		assert.equal(fs.readFileSync(TWINS[0]).equals(fs.readFileSync(TWINS[1])), true, 'the two canary-phrase twins are byte-identical');
		assert.ok(fs.statSync('user/kit-hooks/canary.cjs').size < 14000, `canary.cjs is ${fs.statSync('user/kit-hooks/canary.cjs').size} bytes`);
	});
	const mods = [];
	for (const twin of TWINS) mods.push(await import(pathToFileURL(path.resolve(twin)).href));
	soft('four-step lookup', () => {
		const record = path.join(common, 'kit-sweep-rules.json');
		try {
			// Step 4 (the main checkout's rules file) is what every twin reads with no sweep record.
			for (const m of mods) assert.equal(m.canaryPhrase(dir), FAKE_PHRASE, 'step 4: the rules file of the main checkout');
			// Step 1: a sweep record for this HEAD that holds the phrase itself wins, as canary.cjs reads it.
			fs.writeFileSync(record, JSON.stringify({ head, phrase: 'Sweep Only Zebra Phrase' }));
			for (const m of mods) {
				assert.equal(m.canaryPhrase(dir), 'Sweep Only Zebra Phrase', 'step 1: the sweep record phrase for this HEAD');
				assert.equal(typeof m.canaryPhrases, 'function', 'exports canaryPhrases()');
				assert.deepEqual(m.canaryPhrases(dir), ['Sweep Only Zebra Phrase', FAKE_PHRASE], 'canaryPhrases returns both sweep and standards phrases');
				assert.equal(m.carriesPhrase(FAKE_PHRASE, dir), true, 'carriesPhrase still catches the standards phrase during a sweep');
				assert.equal(m.carriesPhrase('Sweep Only Zebra Phrase', dir), true, 'carriesPhrase catches the sweep phrase');
			}
			// Step 2: a sweep record for this HEAD that names a rules copy inside <common>/kit-sweep-*.
			const sweepDir = path.join(common, 'kit-sweep-12345678');
			fs.mkdirSync(sweepDir, { recursive: true });
			const copy = path.join(sweepDir, 'rules.md');
			fs.writeFileSync(copy, '# Rules\n\nConfirmation phrase: open your first message to whoever started you, and every message after it, with: Copied File Quartz Phrase\n');
			fs.writeFileSync(record, JSON.stringify({ head, file: copy }));
			for (const m of mods) {
				assert.equal(m.canaryPhrase(dir), 'Copied File Quartz Phrase', 'step 2: the file inside <common>/kit-sweep-*');
				assert.deepEqual(m.canaryPhrases(dir), ['Copied File Quartz Phrase', FAKE_PHRASE], 'canaryPhrases returns sweep file phrase plus standards phrase');
			}
			// Traversal / outside-dir rec.file must be rejected (falls back to standards phrase).
			const outsideCopy = path.join(makeTemp('canary-copy-'), 'rules.md');
			fs.writeFileSync(outsideCopy, '# Rules\n\nConfirmation phrase: open your first message to whoever started you, and every message after it, with: Escaped Outside Phrase\n');
			for (const badFile of [outsideCopy, path.join(sweepDir, '..', '..', 'outside-rules.md')]) {
				fs.writeFileSync(record, JSON.stringify({ head, file: badFile }));
				for (const m of mods) {
					assert.equal(m.canaryPhrase(dir), FAKE_PHRASE, `rec.file outside <common>/kit-sweep-* is ignored: ${badFile}`);
					assert.deepEqual(m.canaryPhrases(dir), [FAKE_PHRASE], `canaryPhrases ignores outside rec.file: ${badFile}`);
				}
			}
			// A record for another HEAD is no record: the lookup falls to the main checkout.
			fs.writeFileSync(record, JSON.stringify({ head: '0'.repeat(40), phrase: 'Stale Record Phrase' }));
			for (const m of mods) assert.equal(m.canaryPhrase(dir), FAKE_PHRASE, 'a record of another HEAD is ignored');
			// The release-notes audit reads every active phrase (sweep + standards): both are faults.
			fs.writeFileSync(record, JSON.stringify({ head, phrase: 'Sweep Only Zebra Phrase' }));
			const notes = path.join(dir, 'notes.md');
			fs.writeFileSync(notes, '# Notes\n\nWe shipped it, with Sweep Only Zebra Phrase in the body.\n');
			const audit = spawnSync(process.execPath, [AUDIT, notes, '1.0.0'], { cwd: dir, encoding: 'utf8' });
			assert.match(audit.stdout, /confirmation phrase/, `the audit finds the sweep-record phrase: ${audit.stdout}${audit.stderr}`);
			fs.writeFileSync(notes, `# Notes\n\nWe shipped it, with ${FAKE_PHRASE} in the body.\n`);
			const auditStd = spawnSync(process.execPath, [AUDIT, notes, '1.0.0'], { cwd: dir, encoding: 'utf8' });
			assert.match(auditStd.stdout, /confirmation phrase/, `the audit also catches the standards phrase during an active sweep: ${auditStd.stdout}${auditStd.stderr}`);
			fs.writeFileSync(notes, '# Notes\n\nWe shipped it, with nothing secret in the body.\n');
			assert.doesNotMatch(spawnSync(process.execPath, [AUDIT, notes, '1.0.0'], { cwd: dir, encoding: 'utf8' }).stdout, /confirmation phrase/, 'control: clean notes carry no phrase fault');
		} finally {
			fs.rmSync(record, { force: true });
		}
	});
	// R2F-5: the six thread-launch tools start or steer agents outside the Agent tool. Each is read as a spawn by agent-model.cjs and as
	// an agent fan-out by task-gate.cjs, bare and with the mcp_t3-code_ and mcp__t3-code__ prefixes, so no guard is stepped around by
	// naming one of them. delegate_task, which agent-model.cjs already reads, is the control.
	const SIX = {
		create_threads: { threads: [{ title: 't', prompt: 'Role: builder\nUnit: U1\nBuild the unit.' }] },
		t3_thread_launch: { title: 't', message: 'Role: builder\nUnit: U1\nBuild the unit.' },
		t3_thread_send: { threadId: 'th-1', message: 'Role: builder\nUnit: U1\nBuild the unit.' },
		t3_thread_transfer: { action: 'fork', threadId: 'th-1' },
		schedule_task: { prompt: 'Role: builder\nUnit: U1\nBuild the unit.', schedule: { type: 'once', runAt: '2030-01-01T00:00:00Z' } },
		run_scheduled_task_now: { taskId: 'task-1' },
	};
	const spelled = (tool) => [tool, `mcp_t3-code_${tool}`, `mcp__t3-code__${tool}`];
	soft('six tools: agent-model spawn guard', () => {
		const agentModel = require(path.resolve('user/kit-hooks/agent-model.cjs'));
		const deep = path.join(makeTemp('six-depth-'), 'sess', 'subagents', 'agent-a', 'subagents', 'agent-b.jsonl');
		const held = [];
		const ask = (tool, input) => agentModel.check({ hook_event_name: 'PreToolUse', tool_name: tool, cwd: dir, transcript_path: deep, session_id: 'six-1', agent_id: 'b', agent_type: 'builder', tool_input: input });
		const nested = (out) => Boolean(out && out.hookSpecificOutput && out.hookSpecificOutput.permissionDecision === 'deny' && /started by a subagent/.test(String(out.hookSpecificOutput.permissionDecisionReason)));
		assert.equal(nested(ask('delegate_task', { task: 'x' })), true, 'control: a depth 2 delegate_task is refused');
		for (const base of Object.keys(SIX)) for (const tool of spelled(base)) if (!nested(ask(tool, SIX[base]))) held.push(tool);
		assert.deepEqual(held, [], 'a depth 2 subagent starts nothing through these tools (a subagent started by a subagent is refused)');
	});
	soft('six tools: task-gate fan-out guard', () => {
		const root = makeTemp('six-gate-');
		fs.mkdirSync(path.join(root, 'standards'), { recursive: true });
		fs.writeFileSync(path.join(root, 'standards', 'agent-teams.md'), '# rules\n');
		const transcript = path.join(root, 's.jsonl');
		const readRow = (file) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `six-${file.length}`, name: 'Read', input: { file_path: file } }] } });
		const gate = (tool, input, rows) => {
			fs.writeFileSync(transcript, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
			const { CLAUDE_PROJECT_DIR: _p, ...env } = process.env;
			const r = spawnSync(process.execPath, [path.resolve('project/.claude/task-gate.cjs')], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, transcript_path: transcript, cwd: root }), encoding: 'utf8', env });
			assert.equal(r.status, 0, r.stderr);
			return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
		};
		// pin: 2 a stop's order
		assert.match(String((gate('Agent', { prompt: 'x' }, []) || {}).permissionDecisionReason), /Held: before an agent fan-out, read standards\/agent-teams\.md/, 'control: an Agent fan-out waits for the agent-teams rules');
		const open = [];
		const shut = [];
		for (const base of Object.keys(SIX)) {
			for (const tool of spelled(base)) {
				const held = gate(tool, SIX[base], []);
				if (!held || held.permissionDecision !== 'deny' || !/Held: before an agent fan-out, read standards\/agent-teams\.md/.test(String(held.permissionDecisionReason))) open.push(tool);
				if (gate(tool, SIX[base], [readRow('standards/agent-teams.md')]) !== null) shut.push(tool);
			}
		}
		assert.deepEqual(open, [], 'each tool waits for the agent-teams rules, as an Agent fan-out does');
		assert.deepEqual(shut, [], 'and goes through once the session has read them');
	});
	// ownReport: an agent's own message to its tasker opens with the phrase, as its rules say, and that is the check, not a leak. The
	// exemption is for a reporting role's SendMessage that OPENS with the phrase and nothing else: the phrase in the middle, a
	// tasking role, another tool, and a thread-launch brief that carries the phrase stay refused.
	soft('ownReport', () => {
		const ownDir = canaryRepo();
		const call = (tool, agentType, input) => refusal(canary({ cwd: ownDir, hook_event_name: 'PreToolUse', tool_name: tool, agent_type: agentType, agent_id: 'own1', session_id: 'own-session', tool_input: input }));
		const leak = /confirmation phrase/;
		const kept = [];
		for (const role of ['builder', 'checker', 'scanner', 'reviewer', 'tester', 'test-reviewer', 'researcher', 'drafter', 'writer']) {
			const r = call('SendMessage', role, { to: 'lead', message: `${FAKE_PHRASE}\nDone with the unit.` });
			if (r) kept.push(`${role} was refused its own report`);
		}
		assert.deepEqual(kept, [], 'a reporting role may open its own SendMessage with the phrase');
		const refused = (what, r) => assert.ok(r && r.permissionDecision === 'deny' && leak.test(r.permissionDecisionReason), `${what} stays refused: ${JSON.stringify(r)}`);
		refused('a tasking role (orchestrator) opening with the phrase', call('SendMessage', 'orchestrator', { to: 'b1', message: `${FAKE_PHRASE}\nGo.` }));
		refused('an unnamed role opening with the phrase', call('SendMessage', undefined, { to: 'b1', message: `${FAKE_PHRASE}\nGo.` }));
		refused('the phrase in the middle of a reporting role message', call('SendMessage', 'builder', { to: 'lead', message: `Done with the unit. ${FAKE_PHRASE}` }));
		refused('the phrase opening an Agent prompt from a reporting role', call('Agent', 'builder', { prompt: `${FAKE_PHRASE}\nDo it.` }));
		const leaked = [];
		for (const [tool, input] of [
			['create_threads', { threads: [{ title: 't', prompt: `${FAKE_PHRASE}\nDo it.` }] }],
			['t3_thread_launch', { title: 't', message: `${FAKE_PHRASE}\nDo it.` }],
			['t3_thread_send', { threadId: 'th-1', message: `${FAKE_PHRASE}\nDo it.` }],
			['schedule_task', { prompt: `${FAKE_PHRASE}\nDo it.`, schedule: { type: 'once', runAt: '2030-01-01T00:00:00Z' } }],
		]) {
			for (const t of spelled(tool)) {
				const r = call(t, 'builder', input);
				if (!r || r.permissionDecision !== 'deny' || !leak.test(r.permissionDecisionReason)) leaked.push(t);
			}
		}
		assert.deepEqual(leaked, [], 'a thread-launch brief carrying the phrase is refused even from a reporting role: the own-report exemption is SendMessage alone');
		for (const [tool, input] of [['t3_thread_transfer', SIX.t3_thread_transfer], ['run_scheduled_task_now', SIX.run_scheduled_task_now], ['create_threads', SIX.create_threads]]) {
			assert.equal(call(tool, 'builder', input), null, `control: ${tool} with no phrase in it is let through`);
		}
	});
	assert.deepEqual(faults, []);
});

// why: catches a forged, tampered, alg-less or unsigned red-run row passing the hand-back gate once a red-run.key exists, or a compound sha256sum passing the guard (bypass U2-S8)
test('bypass: forged or unsigned row with red-run.key and compound sha256sum or write node -e stay denied', async () => {
	const contracts = await import('../user/kit-tools/contracts.mjs');
	const { randomBytes } = await import('node:crypto');
	const home = enforceHome();
	const dir = canaryRepo();
	const sha = g(dir, 'rev-parse', 'HEAD').stdout.trim();
	const key = randomBytes(32);
	const other = randomBytes(32);
	const keyDir = path.join(home, 'kit-guard', contracts.recordNameOf(fs.realpathSync.native(dir)));
	fs.mkdirSync(keyDir, { recursive: true });
	fs.writeFileSync(path.join(keyDir, 'red-run.key'), key);
	const claimed = [{ name: 't1', redState: 'assertion-fail' }];
	const base = () => ({ at: '2026-12-05T12:00:00.000Z', commit: sha, short: sha.slice(0, 7), source: 'flow-check red', tests: claimed });
	const common = g(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir').stdout.trim();
	const rows = (...list) => fs.writeFileSync(path.join(common, 'kit-red-runs.jsonl'), list.map((r) => `${JSON.stringify(r)}\n`).join(''));
	const role = JSON.stringify({ role: 'tester', commit: sha, clarity: 'clear', tests: claimed });
	const message = [`${FAKE_PHRASE}`, 'Prose the tester wrote.', 'ROLE: tester', 'Not checked: nothing', 'RECORD:', role, NOTE_CHECKED].join('\n');
	let n = 0;
	const verdict = () => {
		const r = handBackEnforced(home, dir, `byp${++n}`, message);
		const o = oneObject(r.stdout);
		return o ? o.hookSpecificOutput : null;
	};
	const denied = (what) => {
		const v = verdict();
		assert.ok(v && v.permissionDecision === 'deny', `${what} is refused once red-run.key exists`);
		assert.match(v.permissionDecisionReason, /red-run proof invalid/, v.permissionDecisionReason);
	};
	rows(base());
	denied('an unsigned row');
	rows(contracts.signProofRow(base(), other));
	denied('a row signed with another key');
	const noAlg = contracts.signProofRow(base(), key);
	delete noAlg.alg;
	rows(noAlg);
	denied('a row with an hmac and no alg');
	const tampered = contracts.signProofRow(base(), key);
	rows({ ...tampered, source: 'hand typed' });
	denied('a signed row edited after signing');
	rows(contracts.signProofRow(base(), key));
	assert.equal(verdict(), null, 'control: a row signed with the key is the proof');
	// The same hand-back with the row written by the guard-held kit runner alone: a compound sha256sum and a node write stay held.
	const guardPath = path.resolve('project/.claude/guard.cjs');
	const proj = makeTemp('bypass-proj-');
	g(proj, 'init', '-q', '-b', 'main');
	const cfg = makeTemp('bypass-cfg-');
	const ask = (command) => {
		const r = spawnSync(process.execPath, [guardPath], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: proj }), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: cfg, KIT_CLAUDE_HOME: cfg, CLAUDE_PROJECT_DIR: proj } });
		assert.equal(r.status, 0, r.stderr);
		const h = r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
		return { decision: h.permissionDecision || 'allow', reason: String(h.permissionDecisionReason || '') };
	};
	const plain = ask('sha256sum .claude/guard.cjs');
	assert.equal(plain.decision, 'allow', `control: plain sha256sum .claude/guard.cjs is allowed, got ${plain.reason}`);
	for (const command of [
		'sha256sum .claude/guard.cjs | head',
		'sha256sum .claude/guard.cjs; rm .claude/guard.cjs',
		'sha256sum .claude/guard.cjs > .claude/guard.cjs',
		'node -e "require(\'fs\').writeFileSync(\'.claude/guard.cjs\',\'x\')"',
	]) {
		const res = ask(command);
		assert.equal(res.decision, 'deny', `still held: ${command}`);
		assert.match(res.reason, /Never by a tool/, `${command}: wrong deny reason: ${res.reason}`);
	}
});

// why: catches the lanes --dispatch verdict or the four-step canary phrase lookup changing between two runs on the same input (repeat U2-S3)
test('repeat: lanes --dispatch and four-step canary lookup run twice return identical verdicts', async () => {
	const { pathToFileURL } = await import('node:url');
	const dir = canaryRepo();
	const findings = path.join(dir, 'findings.jsonl');
	const row = (id, where) => JSON.stringify({ id, severity: 'high', status: 'open', where, claim: 'c', proof: 'p', fix: 'f' });
	fs.writeFileSync(findings, `${[row('F1', 'src/a.js:1'), row('F2', 'src/b.js:2'), row('F3', 'src/b.js:9')].join('\n')}\n`);
	const lanes = () => spawnSync(process.execPath, [path.resolve('user/kit-tools/lanes.mjs'), findings, '--dispatch'], { cwd: dir, encoding: 'utf8' });
	const first = lanes();
	assert.equal(first.status, 0, `lanes.mjs takes --dispatch: ${first.stderr}`);
	// pin: 1 a machine reads it
	assert.ok(first.stdout.split('\n').includes('DISPATCH_MODE: PARALLEL_SWARM (workers=2, hardCap=8, isolation=worktree)'), first.stdout);
	const second = lanes();
	assert.equal(second.status, first.status);
	assert.equal(second.stdout, first.stdout, 'the second run prints the same bytes');
	const common = g(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir').stdout.trim();
	const head = g(dir, 'rev-parse', 'HEAD').stdout.trim();
	fs.writeFileSync(path.join(common, 'kit-sweep-rules.json'), JSON.stringify({ head, phrase: 'Repeat Sweep Phrase' }));
	for (const twin of ['project/.claude/canary-phrase.mjs', 'user/kit-tools/audits/canary-phrase.mjs']) {
		const m = await import(pathToFileURL(path.resolve(twin)).href);
		const a = m.canaryPhrase(dir);
		assert.equal(a, 'Repeat Sweep Phrase', `${twin} reads the sweep record first`);
		assert.equal(m.canaryPhrase(dir), a, `${twin}: the second lookup gives the same phrase`);
	}
});

// why: catches canary.cjs walking past a Gemini USER_INPUT or functionCall PLANNER_RESPONSE into a stale earlier turn phrase
test('canary stops walking Gemini transcripts at USER_INPUT and functionCall PLANNER_RESPONSE', () => {
	const dir = canaryRepo();
	const common = g(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir').stdout.trim();
	const readLog = () => {
		const f = path.join(common, 'kit-canary.log');
		return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
	};
	const runStop = (id, entries) => {
		const tx = path.join(makeTemp('gem-tx-'), `${id}.jsonl`);
		fs.writeFileSync(tx, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
		const r = canary({ cwd: dir, hook_event_name: 'SubagentStop', agent_type: 'builder', agent_id: id, agent_transcript_path: tx });
		const rows = readLog().filter((row) => row.agent === id);
		return { status: r.status, result: rows.length ? rows[rows.length - 1].result : null };
	};
	const staleHit = { type: 'PLANNER_RESPONSE', candidates: [{ content: { parts: [{ text: `${FAKE_PHRASE}\nEarlier turn done.` }] } }] };
	// 1. Trailing USER_INPUT stops walk: must NOT return staleHit from earlier turn.
	const afterUser = runStop('gem-user', [staleHit, { type: 'USER_INPUT', text: 'Next prompt' }]);
	assert.equal(afterUser.status, 0);
	assert.equal(afterUser.result, 'unchecked', 'USER_INPUT stops walk instead of reusing stale earlier turn');
	// 2. Trailing functionCall PLANNER_RESPONSE stops walk: must NOT return staleHit from earlier turn.
	const afterCall = runStop('gem-call', [staleHit, { type: 'PLANNER_RESPONSE', candidates: [{ content: { parts: [{ functionCall: { name: 'Read', args: { path: 'a.js' } } }] } }] }]);
	assert.equal(afterCall.status, 0);
	assert.equal(afterCall.result, 'unchecked', 'functionCall PLANNER_RESPONSE stops walk instead of reusing stale earlier turn');
	// 3. Control: thought-only PLANNER_RESPONSE after visible hit still finds the same turn's hit.
	const thoughtTail = { type: 'PLANNER_RESPONSE', candidates: [{ content: { parts: [{ thought: true, text: 'internal' }] } }] };
	const okHit = runStop('gem-hit', [staleHit, thoughtTail]);
	assert.equal(okHit.status, 0);
	assert.equal(okHit.result, 'hit', 'thought-only tail still reads same-turn visible text');
	// 4. Control: visible PLANNER_RESPONSE without the phrase is a miss (exit 2).
	const miss = runStop('gem-miss', [{ type: 'PLANNER_RESPONSE', candidates: [{ content: { parts: [{ text: 'Done without phrase.' }] } }] }]);
	assert.equal(miss.status, 2);
	assert.equal(miss.result, 'miss', 'missing phrase on Gemini report still misses');
});
