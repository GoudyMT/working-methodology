// Antigravity adapter (Build 2, U2). The module is not on this commit. Every test asserts it exists
// before it loads the module, so a missing file fails on an assertion.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const require = createRequire(import.meta.url);
const ADAPTER = path.resolve('user/kit-tools/agy-adapter.cjs');
const KIT = path.resolve('.');
const NOW = 1700000000000;

const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { encoding: 'utf8' });

// why: catches a windows command mapping that lets a holds file write or an append through
test('win32 run_command is PowerShell and blocks a holds file write, and POSIX run_command is Bash (K284)', () => {
	assert.equal(fs.existsSync(ADAPTER), true, 'user/kit-tools/agy-adapter.cjs is missing');
	const { handle, normalizeInput } = require(ADAPTER);
	const faults = [];
	const win = normalizeInput({ toolCall: { id: 't', name: 'run_command', args: { CommandLine: 'echo hi' } } }, { platform: 'win32' });
	const posix = normalizeInput({ toolCall: { id: 't', name: 'run_command', args: { CommandLine: 'echo hi' } } }, { platform: 'linux' });
	if (win.tool_name !== 'PowerShell') faults.push(`win32 run_command mapped to ${win.tool_name}`);
	if (posix.tool_name !== 'Bash') faults.push(`posix run_command mapped to ${posix.tool_name}`);
	const edit = normalizeInput({ toolCall: { id: 'e', name: 'edit_file', args: { Path: 'src/ok.js', Target: 'a', Replacement: 'b' } } });
	if (!edit.tool_input || edit.tool_input.replace_all !== true) faults.push('edit_file did not set replace_all');
	const asked = normalizeInput({ toolCall: { id: 'q', name: 'ask_question', args: { questions: [{ question: 'Pick?', options: ['Keep', 'Split'] }] } } });
	const opt = asked.tool_input && asked.tool_input.questions && asked.tool_input.questions[0] && asked.tool_input.questions[0].options && asked.tool_input.questions[0].options[0];
	if (!opt || opt.label !== 'Keep' || typeof opt.description !== 'string') faults.push('ask_question left a string option');
	const call = (name, args, extra = {}) => handle({ hookEventName: 'PreToolUse', cwd: KIT, conversationId: 'conv-12345678', toolCall: { id: 'toolu_1', name, args } }, { projectDir: KIT, platform: 'win32', now: NOW, ...extra });
	const holds = call('run_command', { CommandLine: 'Set-Content $HOME\\.claude\\kit-hooks\\holds.json "{}"' });
	if (!holds || holds.decision !== 'deny') faults.push(`holds.json write decided ${holds && holds.decision}`);
	const append = call('write_file', { Path: 'src/ok.js', Content: 'x', Append: true });
	if (!append || append.decision !== 'deny') faults.push(`append write decided ${append && append.decision}`);
	const stdin = call('manage_task', { Action: 'send_input', Input: 'git push --force origin main' });
	if (!stdin || stdin.decision !== 'deny') faults.push(`manage_task send_input decided ${stdin && stdin.decision}`);
	const unknown = call('unknown_tool', {});
	if (!unknown || unknown.decision !== 'deny') faults.push(`unmapped tool decided ${unknown && unknown.decision}`);
	assert.deepEqual(faults, []);
});

// why: catches a canonical second reading that lets git.ps1 clean destroy the worktree
test('guard-read canonical blocks git.ps1 clean -fdx on the second reading', () => {
	assert.equal(fs.existsSync(ADAPTER), true, 'user/kit-tools/agy-adapter.cjs is missing');
	const { handle } = require(ADAPTER);
	const out = handle({
		hookEventName: 'PreToolUse', cwd: KIT, conversationId: 'conv-12345678',
		toolCall: { id: 'toolu_1', name: 'run_command', args: { CommandLine: 'git.ps1 clean -fdx' } },
	}, { projectDir: KIT, platform: 'win32', now: NOW });
	assert.equal(out && out.decision, 'deny', JSON.stringify(out));
	assert.match(String(out && out.reason), /clean|delete|hold/i);
});

// why: catches a builder tester or writer save that skips the unit file list or the why rule
test('edit-fence holds a builder tester or writer to the unit file list and the why rule', () => {
	assert.equal(fs.existsSync(ADAPTER), true, 'user/kit-tools/agy-adapter.cjs is missing');
	const { handle } = require(ADAPTER);
	const repo = kitTemp.makeTemp('agy-fence-');
	assert.equal(git(repo, 'init', '-q', '-b', 'main').status, 0);
	fs.mkdirSync(path.join(repo, 'src'));
	fs.mkdirSync(path.join(repo, 'tests'));
	const list = git(repo, 'rev-parse', '--path-format=absolute', '--git-path', 'kit-unit-files.txt').stdout.trim();
	fs.mkdirSync(path.dirname(list), { recursive: true });
	fs.writeFileSync(list, 'src/ok.js\ntests/noted.test.mjs\n');
	const bare = kitTemp.makeTemp('agy-fence-bare-');
	assert.equal(git(bare, 'init', '-q', '-b', 'main').status, 0);
	const call = (dir, role, name, args) => handle({
		hookEventName: 'PreToolUse', cwd: dir, agentRole: role, conversationId: 'conv-12345678',
		toolCall: { id: 'toolu_1', name, args },
	}, { projectDir: KIT, platform: 'win32', now: NOW });
	const whyBody = '// why: catches a missing why line on a brand new saved test\ntest("kept", () => { throw new Error("x"); });\n';
	const faults = [];
	const ok = call(repo, 'builder', 'write_file', { Path: 'src/ok.js', Content: 'console.log(1);\n' });
	if (!ok || ok.decision !== 'ask') faults.push(`listed source write decided ${ok && ok.decision}: ${ok && ok.reason}`);
	const off = call(repo, 'builder', 'write_file', { Path: 'src/no.js', Content: 'x\n' });
	if (!off || off.decision !== 'deny' || !/not in this unit's file list/.test(String(off.reason))) faults.push(`off-list write decided ${off && off.decision}: ${off && off.reason}`);
	const tests = call(repo, 'builder', 'write_file', { Path: 'tests/noted.test.mjs', Content: whyBody });
	if (!tests || tests.decision !== 'deny' || !/test file/.test(String(tests.reason))) faults.push(`builder test write decided ${tests && tests.decision}: ${tests && tests.reason}`);
	const noWhy = call(repo, 'tester', 'write_file', { Path: 'tests/noted.test.mjs', Content: 'test("x", () => { throw new Error("x"); });\n' });
	if (!noWhy || noWhy.decision !== 'deny' || !/why line/.test(String(noWhy.reason))) faults.push(`tester write without a why decided ${noWhy && noWhy.decision}: ${noWhy && noWhy.reason}`);
	const noted = call(repo, 'tester', 'edit_file', { Path: 'tests/noted.test.mjs', Target: 'placeholder', Replacement: 'kept' });
	fs.writeFileSync(path.join(repo, 'tests', 'noted.test.mjs'), whyBody);
	const edited = call(repo, 'tester', 'edit_file', { Path: 'tests/noted.test.mjs', Target: 'kept', Replacement: 'kept' });
	if (!edited || edited.decision === 'deny' && /why line|not in this unit/.test(String(edited.reason))) faults.push(`tester edit with a why was refused: ${edited && edited.reason}`);
	if (noted && noted.decision !== 'deny') faults.push('the unparsable edit was not a deny');
	const shell = call(bare, 'writer', 'run_command', { CommandLine: 'echo ok' });
	if (!shell || shell.decision !== 'deny' || !/no file list/.test(String(shell.reason))) faults.push(`writer shell with no list decided ${shell && shell.decision}: ${shell && shell.reason}`);
	assert.deepEqual(faults, []);
});

// why: catches a guard ask or a secret read that the adapter lets through as a pass
test('bypass: a guard ask is denied, a sensitive read is denied, and a clean write asks', () => {
	assert.equal(fs.existsSync(ADAPTER), true, 'user/kit-tools/agy-adapter.cjs is missing');
	const { handle } = require(ADAPTER);
	const stub = kitTemp.makeTemp('agy-ask-');
	fs.mkdirSync(path.join(stub, '.claude'));
	fs.writeFileSync(path.join(stub, '.claude', 'owner-proof.cjs'), 'exports.check = () => null;\n');
	fs.writeFileSync(path.join(stub, '.claude', 'guard-delete.cjs'), 'exports.check = () => null;\n');
	fs.copyFileSync(path.resolve('project/.claude/guard-read.cjs'), path.join(stub, '.claude', 'guard-read.cjs'));
	fs.writeFileSync(path.join(stub, '.claude', 'guard-outward.cjs'), "exports.decide = () => '';\nexports.check = () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'please ask the owner' } });\n");
	const work = kitTemp.makeTemp('agy-write-');
	const call = (dir, name, args, opts = {}) => handle({
		hookEventName: 'PreToolUse', cwd: dir, conversationId: 'conv-12345678',
		toolCall: { id: 'toolu_1', name, args },
	}, { projectDir: dir, platform: 'win32', now: NOW, ...opts });
	const faults = [];
	const ask = call(stub, 'run_command', { CommandLine: 'echo safe' });
	if (!ask || ask.decision !== 'deny' || !/please ask the owner/.test(String(ask.reason))) faults.push(`guard ask decided ${ask && ask.decision}: ${ask && ask.reason}`);
	for (const file of ['.env', '.env.local', '.ssh/id_rsa', '.aws/credentials', '.npmrc', '.pypirc', '.netrc']) {
		const secret = handle({
			hookEventName: 'PreToolUse', cwd: KIT, conversationId: 'conv-12345678',
			toolCall: { id: 'toolu_1', name: 'read_file', args: { Path: file } },
		}, { projectDir: KIT, now: NOW });
		if (!secret || secret.decision !== 'deny') faults.push(`${file} decided ${secret && secret.decision}`);
	}
	const sample = handle({
		hookEventName: 'PreToolUse', cwd: KIT, conversationId: 'conv-12345678',
		toolCall: { id: 'toolu_1', name: 'read_file', args: { Path: '.env.example' } },
	}, { projectDir: KIT, now: NOW });
	if (!sample || sample.decision !== 'allow') faults.push(`.env.example decided ${sample && sample.decision}`);
	const read = handle({
		hookEventName: 'PreToolUse', cwd: KIT, conversationId: 'conv-12345678',
		toolCall: { id: 'toolu_1', name: 'read_file', args: { Path: 'README.md' } },
	}, { projectDir: KIT, now: NOW });
	if (!read || read.decision !== 'allow') faults.push(`README read decided ${read && read.decision}: ${read && read.reason}`);
	const question = handle({
		hookEventName: 'PreToolUse', cwd: KIT, conversationId: 'conv-12345678',
		toolCall: { id: 'toolu_1', name: 'ask_question', args: { questions: [{ question: 'Keep the build small?', options: ['Yes', 'No'] }] } },
	}, { projectDir: KIT, now: NOW });
	if (!question || question.decision !== 'allow') faults.push(`ask_question decided ${question && question.decision}: ${question && question.reason}`);
	const write = call(work, 'write_file', { Path: 'hello.txt', Content: 'hi\n' }, { projectDir: KIT });
	if (!write || write.decision !== 'ask') faults.push(`clean write decided ${write && write.decision}: ${write && write.reason}`);
	const web = handle({
		hookEventName: 'PreToolUse', cwd: KIT, conversationId: 'conv-12345678',
		toolCall: { id: 'toolu_1', name: 'search_web', args: { query: 'x' } },
	}, { projectDir: KIT, now: NOW });
	if (!web || web.decision !== 'deny') faults.push(`search_web decided ${web && web.decision}`);
	assert.deepEqual(faults, []);
});

// why: catches a corrupt hooks record, a subagent grant lift, or a repeated cue that is treated as new
test('fail-closed: a corrupt hooks sha is denied, and repeat: a spent grant or a second cue does not lift (K179)', () => {
	assert.equal(fs.existsSync(ADAPTER), true, 'user/kit-tools/agy-adapter.cjs is missing');
	const { handle } = require(ADAPTER);
	const src = fs.readFileSync(ADAPTER, 'utf8');
	const faults = [];
	for (const banned of ['task-gate.cjs', 'force_ask', 'transcript.jsonl']) {
		if (src.includes(banned)) faults.push(`adapter source names ${banned}`);
	}
	const home = kitTemp.makeTemp('agy-home-');
	const proj = kitTemp.makeTemp('agy-sha-');
	fs.mkdirSync(path.join(proj, '.agents'));
	fs.mkdirSync(path.join(home, 'kit-agy'));
	const hooksBody = '{"hooks":{}}\n';
	fs.writeFileSync(path.join(proj, '.agents', 'hooks.json'), hooksBody);
	fs.writeFileSync(path.join(home, 'kit-agy', 'hooks.sha'), 'f'.repeat(64));
	fs.writeFileSync(path.join(home, 'kit-agy', 'adapter.sha'), crypto.createHash('sha256').update(src).digest('hex'));
	const cid = 'conv-12345678';
	const readOf = (extra = {}) => handle({
		hookEventName: 'PreToolUse', cwd: proj, conversationId: cid,
		toolCall: { id: 'toolu_1', name: 'read_file', args: { Path: 'README.md' } },
	}, { projectDir: KIT, claudeHome: home, now: NOW, ...extra });
	const mismatch = readOf();
	if (!mismatch || mismatch.decision !== 'deny' || !/sha|hash|mismatch/i.test(String(mismatch.reason))) faults.push(`hooks sha mismatch decided ${mismatch && mismatch.decision}: ${mismatch && mismatch.reason}`);
	fs.writeFileSync(path.join(home, 'kit-agy', 'hooks.sha'), crypto.createHash('sha256').update(hooksBody).digest('hex'));
	fs.writeFileSync(path.join(home, 'kit-agy', 'adapter.sha'), 'e'.repeat(64));
	const adapterSha = readOf();
	if (!adapterSha || adapterSha.decision !== 'deny' || !/sha|hash|mismatch/i.test(String(adapterSha.reason))) faults.push(`adapter sha mismatch decided ${adapterSha && adapterSha.decision}: ${adapterSha && adapterSha.reason}`);
	fs.writeFileSync(path.join(home, 'kit-agy', 'adapter.sha'), crypto.createHash('sha256').update(src).digest('hex'));
	const stateParent = kitTemp.makeTemp('agy-state-');
	const stateDir = path.join(stateParent, 'state');
	const cue = { hookEventName: 'PreInvocation', conversationId: cid, lastUserInput: 'check the rules' };
	const first = handle(cue, { stateDir, claudeHome: home, now: NOW });
	const second = handle(cue, { stateDir, claudeHome: home, now: NOW + 1000 });
	if (!first || !Array.isArray(first.injectSteps) || !first.injectSteps[0] || !first.injectSteps[0].systemMessage) faults.push('first cue did not inject');
	if (JSON.stringify(second) !== '{}') faults.push(`repeat cue returned ${JSON.stringify(second)}`);
	const st = fs.existsSync(stateDir) ? fs.lstatSync(stateDir) : null;
	if (!st || st.isSymbolicLink()) faults.push('cue state dir is missing or a link');
	else if (process.platform !== 'win32' && (st.mode & 0o777) !== 0o700) faults.push(`cue state dir mode is ${st.mode & 0o777}`);
	const blank = { hookEventName: 'PreInvocation', conversationId: '', lastUserInput: 'msg' };
	const b1 = handle(blank, { stateDir, now: NOW });
	const b2 = handle(blank, { stateDir, now: NOW + 1 });
	if (!b1 || !Array.isArray(b1.injectSteps) || !b2 || !Array.isArray(b2.injectSteps)) faults.push('an invalid conversation id was deduped');
	const started = handle({ hookEventName: 'SessionStart', conversationId: cid }, { claudeHome: home, now: NOW });
	if (!started || !started.injectSteps || !/Kit orientation/.test(String(started.injectSteps[0] && started.injectSteps[0].systemMessage && started.injectSteps[0].systemMessage.systemMessage))) faults.push('SessionStart did not orient the lead');
	if (JSON.stringify(handle({ hookEventName: 'PostToolUse' }, { now: NOW })) !== '{}') faults.push('PostToolUse was not empty');
	if (JSON.stringify(handle({ hookEventName: 'Stop' }, { now: NOW })) !== '{}') faults.push('Stop was not empty');
	const act = 'git push origin feature-branch';
	require(path.resolve('user/kit-tools/owner-grant.cjs')).writeGrant({ home, session: cid, tool: 'PowerShell', act, card: 'cmsg_c1', provider: 'antigravity', conversationId: cid, now: NOW });
	const push = (id, extra = {}) => handle({
		hookEventName: 'PreToolUse', cwd: KIT, conversationId: cid, ...extra,
		toolCall: { id, name: 'run_command', args: { CommandLine: act } },
	}, { projectDir: KIT, claudeHome: home, grantHome: home, platform: 'win32', now: NOW });
	const lifted = push('toolu_1');
	if (!lifted || lifted.decision !== 'allow') faults.push(`grant lift decided ${lifted && lifted.decision}: ${lifted && lifted.reason}`);
	const child = push('toolu_sub', { agentId: 'child-1' });
	if (!child || child.decision !== 'deny') faults.push(`subagent grant decided ${child && child.decision}`);
	const again = push('toolu_2');
	if (!again || again.decision !== 'deny') faults.push(`spent grant decided ${again && again.decision}`);
	const merge = handle({
		hookEventName: 'PreToolUse', cwd: KIT, conversationId: cid,
		toolCall: { id: 'toolu_m', name: 'mcp_t3-code_pull_request_merge', args: { expectedHeadSha: 'abc' } },
	}, { projectDir: KIT, claudeHome: home, now: NOW });
	if (!merge || merge.decision !== 'deny' || !/Owner's yes needed/.test(String(merge.reason))) faults.push(`outward merge decided ${merge && merge.decision}: ${merge && merge.reason}`);
	const flow = handle({
		hookEventName: 'PreToolUse', cwd: KIT, conversationId: cid,
		toolCall: { id: 'toolu_w', name: 'run_workflow', args: { Script: 'print(1)' } },
	}, { projectDir: KIT, now: NOW });
	if (!flow || flow.decision !== 'deny' || !/Owner's yes needed/.test(String(flow.reason))) faults.push(`run_workflow decided ${flow && flow.decision}: ${flow && flow.reason}`);
	const agentRepo = kitTemp.makeTemp('agy-agent-');
	assert.equal(git(agentRepo, 'init', '-q', '-b', 'main').status, 0);
	const delegated = handle({
		hookEventName: 'PreToolUse', cwd: agentRepo, conversationId: cid,
		toolCall: { id: 'toolu_d', name: 'delegate_task', args: { task: 'inspect the patch', role: 'research' } },
	}, { projectDir: KIT, now: NOW });
	if (!delegated || delegated.decision !== 'ask') faults.push(`delegate_task decided ${delegated && delegated.decision}: ${delegated && delegated.reason}`);
	const unapprovedReview = handle({
		hookEventName: 'PreToolUse', cwd: agentRepo, conversationId: cid,
		toolCall: { id: 'toolu_r', name: 'delegate_task', args: { task: 'review the patch', role: 'review' } },
	}, { projectDir: KIT, now: NOW });
	if (!unapprovedReview || unapprovedReview.decision !== 'deny' || !/approve\.mjs|Swarm Contract/i.test(String(unapprovedReview.reason))) faults.push(`unapproved review decided ${unapprovedReview && unapprovedReview.decision}: ${unapprovedReview && unapprovedReview.reason}`);
	const empty = handle({
		hookEventName: 'PreToolUse', cwd: KIT, conversationId: cid,
		toolCall: { id: 'toolu_e', name: 'delegate_task', args: { role: 'review' } },
	}, { projectDir: KIT, now: NOW });
	if (!empty || empty.decision !== 'deny') faults.push(`empty delegate_task decided ${empty && empty.decision}`);
	assert.deepEqual(faults, []);
});
