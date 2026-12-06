// The reviewer hook's dollar reserve (K357): a reviewer is stopped when its spend plus the reserve reaches the
// ceiling. The reserve is twice the dearest call so far plus room for the report, so one dear call no longer
// stops a role that has most of its ceiling left. Prices are list prices of sonnet-5-5: $10 per million output tokens.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import kitTemp from '../project/.claude/kit-temp.cjs';
import { createRequire } from 'node:module';
import { runHook, gitTree } from './kit-helpers.mjs';

const { dollars, reportDollars } = createRequire(import.meta.url)('../user/kit-hooks/prices.cjs');

kitTemp.sessionRoot();

// Output tokens of each call at sonnet-5-5: 4,500 is $0.045, 500 is $0.005, 14,000 is $0.14.
const CHEAP = [4500, 4500, 4500, 500];
const DEAR = 14000;
const brief = (ceilingLine) => ['Sweep: 0123456789abcdef role 1', 'Call cap: 40. A call is one message.', ceilingLine, '', 'Role: reviewer', 'Question: Is it right?', ''].join('\n');

// A reviewer transcript: the brief, then one assistant message per call, each { output, model }.
function verdict(ceilingLine, calls, cwd) {
	const dir = kitTemp.makeTemp('reserve-');
	const session = path.join(dir, 'session-1');
	fs.mkdirSync(path.join(session, 'subagents'), { recursive: true });
	const lines = [{ message: { role: 'user', content: brief(ceilingLine) } }];
	calls.forEach((c, i) => {
		const { output, model, reread = 0, input = 0, create = 0 } = typeof c === 'number' ? { output: c, model: 'claude-sonnet-5-5' } : c;
		lines.push({ message: { role: 'assistant', id: `m${i}`, model, usage: { input_tokens: input, cache_read_input_tokens: reread, cache_creation_input_tokens: create, output_tokens: output } } });
	});
	fs.writeFileSync(path.join(session, 'subagents', 'agent-r1.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
	const r = runHook('user/kit-hooks/call-cap.cjs', { hook_event_name: 'PreToolUse', transcript_path: `${session}.jsonl`, agent_id: 'r1', agent_type: 'reviewer', ...(cwd ? { cwd } : {}), tool_name: 'Read', tool_input: { file_path: 'x', limit: 5 } });
	assert.equal(r.status, 0, r.stderr);
	return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : { permissionDecision: 'allow' };
}

// why: guards rule:swarm-contract (a reviewer keeps the budget its contract set: ceiling $1.44, four cheap calls then one $0.14 call, the next tool is allowed) (K357 S1)
test('ceiling $1.44, four cheap calls then one $0.14 call: the next tool is allowed, not refused with "Dollar ceiling reached ($0.28 of $1.44)"', () => {
	const v = verdict('Dollar ceiling: $1.44', [...CHEAP, DEAR]);
	assert.equal(v.permissionDecision, 'allow', v.permissionDecisionReason);
});

// why: catches a reviewer whose spend plus twice its dearest call plus the report reaches the ceiling is still stopped (K357 S2)
test('a reviewer whose spend plus twice its dearest call plus the report reaches the ceiling is still stopped', () => {
	// spend $0.28 + 2 x $0.14 + report $0.05 = $0.61
	const stopped = verdict('Dollar ceiling: $0.60', [...CHEAP, DEAR]);
	assert.equal(stopped.permissionDecision, 'deny', 'spend and reserve over the ceiling');
	assert.match(stopped.permissionDecisionReason, /Dollar ceiling reached \(\$0\.28 of \$0\.60\)/);
	// The exact edge, from the price table in the hook's order: spend, then twice the dearest call plus the report.
	const spends = [...CHEAP, DEAR].map((o) => dollars({ output_tokens: o }, 'claude-sonnet-5-5'));
	const edge = spends.reduce((t, x) => t + x, 0) + (2 * Math.max(...spends) + reportDollars('claude-sonnet-5-5'));
	const at = verdict(`Dollar ceiling: $${edge}`, [...CHEAP, DEAR]);
	assert.equal(at.permissionDecision, 'deny', 'a ceiling equal to spend plus reserve');
	const above = verdict(`Dollar ceiling: $${edge + 1e-9}`, [...CHEAP, DEAR]);
	assert.equal(above.permissionDecision, 'allow', above.permissionDecisionReason);
	const room = verdict('Dollar ceiling: $0.62', [...CHEAP, DEAR]);
	assert.equal(room.permissionDecision, 'allow', room.permissionDecisionReason);
	// M8: the reserve also holds the report call's input: the last call's context (here 2,000,000 cache-read tokens)
	// re-read at its model's cache-read price. The edge moves up by that amount, pinned both sides.
	const REREAD = 2000000;
	const calls = [...CHEAP, { output: DEAR, model: 'claude-sonnet-5-5', reread: REREAD }];
	const spend2 = [...CHEAP.map((o) => dollars({ output_tokens: o }, 'claude-sonnet-5-5')), dollars({ output_tokens: DEAR, cache_read_input_tokens: REREAD }, 'claude-sonnet-5-5')];
	const reread = dollars({ cache_read_input_tokens: REREAD }, 'claude-sonnet-5-5');
	const edge2 = spend2.reduce((t, x) => t + x, 0) + (2 * Math.max(...spend2) + reportDollars('claude-sonnet-5-5') + reread);
	const atReread = verdict(`Dollar ceiling: $${edge2}`, calls);
	assert.equal(atReread.permissionDecision, 'deny', 'a ceiling equal to spend plus reserve with the report call input');
	const justBelow = verdict(`Dollar ceiling: $${edge2 - 1e-9}`, calls);
	assert.equal(justBelow.permissionDecision, 'deny', 'just below the new edge');
	const aboveReread = verdict(`Dollar ceiling: $${edge2 + 1e-9}`, calls);
	assert.equal(aboveReread.permissionDecision, 'allow', aboveReread.permissionDecisionReason);
	// M8, second case: the dearest call is an earlier one (with a big context of its own), the last call is small, on a
	// model with another cache-read price, and has all three input kinds. The report call re-reads the LAST call's whole
	// context (input + cache read + cache creation) at the LAST call's model's cache-read price.
	const first = { output: DEAR, model: 'claude-sonnet-5-5', reread: 1000000 };
	const tail = { output: 500, model: 'claude-opus-5', input: 1000, reread: 3000, create: 2000 };
	const calls2 = [first, ...CHEAP.slice(0, 3).map((o) => ({ output: o, model: 'claude-sonnet-5-5' })), tail];
	const spend3 = calls2.map((c) => dollars({ output_tokens: c.output, input_tokens: c.input, cache_read_input_tokens: c.reread, cache_creation_input_tokens: c.create }, c.model));
	const context = tail.input + tail.reread + tail.create;
	const reread3 = dollars({ cache_read_input_tokens: context }, tail.model);
	const edge3 = spend3.reduce((t, x) => t + x, 0) + (2 * Math.max(...spend3) + reportDollars(tail.model) + reread3);
	assert.equal(Math.max(...spend3), spend3[0], 'the dearest call is the first one');
	assert.equal(verdict(`Dollar ceiling: $${edge3}`, calls2).permissionDecision, 'deny', 'at the edge with the last call re-read at its own price');
	assert.equal(verdict(`Dollar ceiling: $${edge3 - 1e-9}`, calls2).permissionDecision, 'deny', 'just below the edge');
	const above3 = verdict(`Dollar ceiling: $${edge3 + 1e-9}`, calls2);
	assert.equal(above3.permissionDecision, 'allow', above3.permissionDecisionReason);
});

// why: catches a call on an unknown model is priced at the dearest model, so the reserve only grows, logged (K357 S3)
test('a call on an unknown model is priced at the dearest model, so the reserve only grows, logged', () => {
	// The dearest model's output is $40 per million (fable-5-2 MAX_PRICE): the dear call is $0.56, spend $0.70, reserve 2 x 0.56 + 0.20 = 1.32 ($2.02 total).
	const unknown = [...CHEAP, { output: DEAR, model: 'claude-mystery-9' }];
	const repo = gitTree();
	const logRows = () => {
		const f = path.join(repo, '.git', 'kit-guard-open.log');
		return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
	};
	const stopped = verdict('Dollar ceiling: $2.00', unknown, repo);
	assert.equal(stopped.permissionDecision, 'deny', 'priced at the dearest model');
	assert.match(stopped.permissionDecisionReason, /Dollar ceiling reached \(\$0\.70 of \$2\.00\)/);
	// Logged: one row in the git folder's log, naming the model and the pricing.
	const rows = logRows();
	assert.equal(rows.length, 1, 'one row for the unknown model');
	assert.match(rows[0].cause, /claude-mystery-9/);
	assert.match(rows[0].cause, /priced at the dearest/);
	const room = verdict('Dollar ceiling: $2.05', unknown, repo);
	assert.equal(room.permissionDecision, 'allow', room.permissionDecisionReason);
	// The same calls on a known model reserve less and log nothing more.
	const known = verdict('Dollar ceiling: $1.30', [...CHEAP, DEAR], repo);
	assert.equal(known.permissionDecision, 'allow', known.permissionDecisionReason);
	assert.equal(logRows().length, rows.length + 1, 'only the unknown-model run added a row');
});

// why: catches a call-cap or dollar-ceiling deny that is a long paragraph over 128 bytes or offers a bypass, a model id with an effort, agy or build suffix priced as unknown, and a plan-check line over 250 bytes (K423 Intake 38 Intake 47 U2-S6)
test('K423 call-cap and plan-check enforce reserve and compact Springboard diagnostics', async () => {
	const { capHook } = await import('./kit-helpers.mjs');
	// Each section runs on its own, so one failing section never hides the others; the faults are asserted once at the end.
	const faults = [];
	const soft = (label, fn) => {
		try { fn(); } catch (e) { if (e && e.code === 'ERR_ASSERTION') faults.push(`${label}: ${e.message}`); else throw e; }
	};
	// Springboard diagnostic: what + where + exact fix + next command in at most 128 bytes for a hook deny, 0 bytes for an allow,
	// and no bypass hint. The held wording a test pins stays: "Dollar ceiling reached ($spent of $ceiling)".
	soft('dollar ceiling deny', () => {
		const stopped = verdict('Dollar ceiling: $0.60', [...CHEAP, DEAR]);
		assert.equal(stopped.permissionDecision, 'deny');
		const reason = stopped.permissionDecisionReason;
		assert.match(reason, /^Dollar ceiling reached \(\$0\.28 of \$0\.60\)/, reason);
		assert.ok(Buffer.byteLength(reason) <= 128, `a hook deny is at most 128 bytes, this one is ${Buffer.byteLength(reason)}: ${reason}`);
		assert.match(reason, /hand-?back|report/i, `it names the next step: ${reason}`);
		assert.doesNotMatch(reason, /bypass|override|no-verify|work around|ignore this/i, `no bypass hint: ${reason}`);
		const allowed = verdict('Dollar ceiling: $1.44', [...CHEAP, DEAR]);
		assert.equal(allowed.permissionDecision, 'allow');
		assert.equal(allowed.permissionDecisionReason, undefined, 'an allow says nothing (0 B)');
		assert.equal(verdict('Dollar ceiling: $0.60', [...CHEAP, DEAR]).permissionDecisionReason, reason, 'repeat: the same transcript gives the same words');
	});
	// Intake 38: the call cap's own deny is the same compact shape. Under the cap an allow is silent; at the cap (10 of 12, the last
	// two calls being the refused one and the report) the deny keeps its held opening and its next step, in at most 128 bytes.
	soft('call cap deny', () => {
		const capDir = kitTemp.makeTemp('cap-diag-');
		const quiet = capHook(capDir, 9, 12);
		assert.equal(quiet.permissionDecision, 'allow');
		assert.equal(quiet.permissionDecisionReason, undefined, 'a call under the cap says nothing (0 B)');
		const capStop = capHook(capDir, 10, 12);
		assert.equal(capStop.permissionDecision, 'deny');
		const capReason = capStop.permissionDecisionReason;
		assert.match(capReason, /^Call cap reached \(10 of 12\)/, capReason);
		assert.match(capReason, /hand in your report/, capReason);
		assert.ok(Buffer.byteLength(capReason) <= 128, `a call-cap deny is at most 128 bytes, this one is ${Buffer.byteLength(capReason)}: ${capReason}`);
		assert.doesNotMatch(capReason, /bypass|override|no-verify|work around/i, capReason);
		assert.equal(capHook(capDir, 10, 12).permissionDecisionReason, capReason, 'repeat: the same transcript gives the same words');
	});
	// Intake 47 P0: a model id is read as the model it names before it is priced. An effort suffix, an agy spelling and a build
	// spelling each price at their own model (far under the ceiling); an id that is no model at all stays at the dearest price and
	// is logged once. prices.cjs is not edited.
	soft('model id normalization', () => {
		const calls = (model) => [...CHEAP.map((output) => ({ output, model })), { output: DEAR, model }];
		const repo = gitTree();
		const logRows = () => {
			const f = path.join(repo, '.git', 'kit-guard-open.log');
			return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
		};
		const priced = [];
		for (const [model, ceiling] of [['claude-sonnet-5-5-high', '$1.44'], ['claude-opus-5-5-xhigh', '$1.44'], ['gemini-flash-worker-agy', '$0.60'], ['grok-4.7-build', '$1.00']]) {
			const v = verdict(`Dollar ceiling: ${ceiling}`, calls(model), repo);
			if (v.permissionDecision !== 'allow') priced.push(`${model} under ${ceiling} is priced as unknown: ${v.permissionDecisionReason}`);
		}
		assert.deepEqual(priced, [], 'each normalized id is priced at its own model');
		assert.deepEqual(logRows(), [], 'a normalized id is a known model: no unknown-model row');
		const unknown = verdict('Dollar ceiling: $2.00', calls('claude-mystery-9'), repo);
		assert.equal(unknown.permissionDecision, 'deny');
		assert.match(unknown.permissionDecisionReason, /Dollar ceiling reached \(\$1\.12 of \$2\.00\)/, 'an unknown id is priced at the dearest: 28000 output tokens at $40 per million');
		assert.equal(logRows().length, 1, 'one row for the unknown model');
		const unknownEffort = verdict('Dollar ceiling: $2.00', calls('claude-mystery-9-high'), repo);
		assert.equal(unknownEffort.permissionDecision, 'deny', 'an unknown family with an effort suffix is still unknown');
		assert.match(unknownEffort.permissionDecisionReason, /Dollar ceiling reached \(\$1\.12 of \$2\.00\)/, unknownEffort.permissionDecisionReason);
		assert.equal(logRows().length, 2, 'unknown family with effort suffix also logs an unknown-model row');
	});
	// plan-check: a refusal is one short line that names the file; no line over 250 bytes, no bypass hint. The plan is read by a
	// relative path and the temp folder is scrubbed from the output, so a line's length never depends on where the OS keeps temp.
	const { spawnSync } = await import('node:child_process');
	const dir = kitTemp.makeTemp('plan-lock-diag-');
	assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir }).status, 0);
	const head = '| Id | Title | Files (exact; mark new files) | Tests to write first, and the failure each must show | Done when | Risk | Category | Tester | Runs | Built by |';
	const row = (id, f) => `| ${id} | t | \`${f}\` | x -> spec-1 | x | low | logic |  | parallel | builder |`;
	fs.writeFileSync(path.join(dir, 'plan.md'), ['# Batch plan - x', '', '## Units', '', head, '|---|---|---|---|---|---|---|---|---|---|', row('U1', 'src/a.mjs'), row('U2', 'src/b.mjs'), '', '## Collision list', ''].join('\n'));
	const r = spawnSync(process.execPath, [path.resolve('user/kit-tools/plan-check.mjs'), 'plan.md', '--lock-rows'], { cwd: dir, encoding: 'utf8' });
	const real = fs.realpathSync.native(dir);
	const scrub = (s) => [real, dir, real.replace(/\\/g, '/'), dir.replace(/\\/g, '/')].reduce((t, p) => t.split(p).join('.'), s);
	const text = scrub(r.stdout);
	soft('plan-check lock diagnostic', () => {
		assert.equal(r.status, 1, r.stdout + r.stderr);
		const faultLines = text.split('\n').filter((l) => l.startsWith('fault:') && /kit-plan-lock\.json/.test(l));
		assert.equal(faultLines.length, 1, text);
		for (const l of text.split('\n')) assert.ok(Buffer.byteLength(l) <= 250, `a CLI diagnostic line is at most 250 bytes: ${Buffer.byteLength(l)} ${l}`);
		assert.doesNotMatch(text, /bypass|override|no-verify/i);
		assert.match(faultLines[0], /plan-check|--lock-rows|--preflight|flow-check|run /, `it names the next command: ${faultLines[0]}`);
	});
	assert.deepEqual(faults, []);
});

// why: catches call-cap ignoring Gemini prompt, cached, or thinking tokens, or double-counting cachedContentTokenCount inside promptTokenCount (K532)
// planted: {"file":"user/kit-hooks/call-cap.cjs","was":"const cached = Math.max(0, Number(u.cachedContentTokenCount) || 0);","to":"const cached = 0;"}
test('K532 call-cap geminiRoleCalls bills prompt cached and thinking tokens without double-counting cached reads', () => {
	const dir = kitTemp.makeTemp('cap-k532-billing-');
	const checkRows = (name, rows) => {
		const tp = path.join(dir, `${name}.jsonl`);
		fs.writeFileSync(tp, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
		const r = runHook('user/kit-hooks/call-cap.cjs', { hook_event_name: 'PreToolUse', transcript_path: tp, agent_id: `g-${name}`, agent_type: 'builder', tool_name: 'Read', tool_input: { file_path: 'x', limit: 5 } });
		assert.equal(r.status, 0, r.stderr);
		return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : { permissionDecision: 'allow' };
	};
	const row = (usageMetadata) => ({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon', usageMetadata });
	// At gemini-4-neon ($3/1M input, $0.15/1M cacheRead): prompt 500k w/ 400k cached = 100k uncached ($0.30) + 400k cached ($0.06) = $0.36 (allow).
	const noDoubleCount = checkRows('cached-no-double', [row({ promptTokenCount: 500000, cachedContentTokenCount: 400000, candidatesTokenCount: 0 })]);
	assert.equal(noDoubleCount.permissionDecision, 'allow', `cached reads double-counted: ${noDoubleCount.permissionDecisionReason}`);
	// Prompt 334k uncached = $1.002 >= $1.00 (deny).
	const promptDeny = checkRows('prompt-over', [row({ promptTokenCount: 334000, cachedContentTokenCount: 0, candidatesTokenCount: 0 })]);
	assert.equal(promptDeny.permissionDecision, 'deny', 'prompt tokens over $1.00 must deny');
	assert.match(String(promptDeny.permissionDecisionReason), /Dollar ceiling reached \(\$1\.00 of \$1\.00\)/);
	// Thinking 66,667 at $15/1M output = $1.000005 >= $1.00 (deny).
	const thinkDeny = checkRows('think-over', [row({ promptTokenCount: 0, cachedContentTokenCount: 0, candidatesTokenCount: 0, thoughtsTokenCount: 66667 })]);
	assert.equal(thinkDeny.permissionDecision, 'deny', 'thinking tokens over $1.00 must deny');
});

// why: catches call-cap mispricing Gemini prompt, thinking, or mixed cached+prompt+output boundaries around the $1.00 ceiling (K532)
test('K532 call-cap crosses one dollar via prompt thinking and cached tokens preserving B5A reserve tests', () => {
	const dir = kitTemp.makeTemp('cap-k532-edges-');
	const checkRows = (name, rows) => {
		const tp = path.join(dir, `${name}.jsonl`);
		fs.writeFileSync(tp, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
		const r = runHook('user/kit-hooks/call-cap.cjs', { hook_event_name: 'PreToolUse', transcript_path: tp, agent_id: `g-${name}`, agent_type: 'builder', tool_name: 'Read', tool_input: { file_path: 'x', limit: 5 } });
		assert.equal(r.status, 0, r.stderr);
		return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : { permissionDecision: 'allow' };
	};
	const row = (usageMetadata) => ({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon', usageMetadata });
	assert.equal(checkRows('p-under', [row({ promptTokenCount: 333000 })]).permissionDecision, 'allow');
	assert.equal(checkRows('p-over', [row({ promptTokenCount: 334000 })]).permissionDecision, 'deny');
	assert.equal(checkRows('t-under', [row({ thoughtsTokenCount: 66000 })]).permissionDecision, 'allow');
	assert.equal(checkRows('t-over', [row({ thoughtsTokenCount: 66667 })]).permissionDecision, 'deny');
	assert.equal(checkRows('mixed-over', [row({ promptTokenCount: 500000, cachedContentTokenCount: 200000, candidatesTokenCount: 10000 })]).permissionDecision, 'deny');
	assert.equal(checkRows('mixed-under', [row({ promptTokenCount: 500000, cachedContentTokenCount: 400000, thoughtsTokenCount: 40000 })]).permissionDecision, 'allow');
	assert.equal(checkRows('c-under', [row({ candidatesTokenCount: 66000 })]).permissionDecision, 'allow');
	assert.equal(checkRows('c-over', [row({ candidatesTokenCount: 66667 })]).permissionDecision, 'deny');
});

// why: catches non-deterministic hold or dollar-ceiling answers across repeated runs of guard-outward and call-cap
test('repeat: guard-outward K531/K533 and call-cap K532 run twice return identical hold and dollar verdicts', () => {
	const guard = createRequire(import.meta.url)('../project/.claude/guard-outward.cjs');
	const ask = (command) => {
		const out = guard.check({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: path.resolve('.') });
		return out ? out.hookSpecificOutput : null;
	};
	for (const [cmd, want] of [
		['git rebase --exec="ssh user@host" HEAD~1', 'deny'],
		['docker run -v C:/work:/dst --userns=host alpine', 'deny'],
		['git bisect run ./test.sh', null],
	]) {
		const r1 = ask(cmd);
		const r2 = ask(cmd);
		assert.deepEqual(r1, r2, `guard-outward repeatability mismatch on ${cmd}`);
		assert.equal(r1 ? r1.permissionDecision : null, want, `expected ${want} on ${cmd}`);
	}
	const dir = kitTemp.makeTemp('cap-k532-repeat-');
	const runCap = (name, usageMetadata) => {
		const tp = path.join(dir, `${name}.jsonl`);
		fs.writeFileSync(tp, JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon', usageMetadata }) + '\n');
		const call = () => {
			const r = runHook('user/kit-hooks/call-cap.cjs', { hook_event_name: 'PreToolUse', transcript_path: tp, agent_id: `g-${name}`, agent_type: 'builder', tool_name: 'Read', tool_input: { file_path: 'x', limit: 5 } });
			assert.equal(r.status, 0, r.stderr);
			return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : { permissionDecision: 'allow' };
		};
		return [call(), call()];
	};
	const [d1, d2] = runCap('rep-deny', { promptTokenCount: 334000, cachedContentTokenCount: 0, candidatesTokenCount: 0 });
	assert.deepEqual(d1, d2);
	assert.equal(d1.permissionDecision, 'deny');
	const [a1, a2] = runCap('rep-allow', { promptTokenCount: 500000, cachedContentTokenCount: 400000, candidatesTokenCount: 0 });
	assert.deepEqual(a1, a2);
	assert.equal(a1.permissionDecision, 'allow');
});
