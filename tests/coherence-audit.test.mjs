// Build 6 U5: scripts/coherence-audit.mjs, the 14 offline checks that hold the kit's text, code and gates together. One
// base fixture, a copy of this tree's files, is made once; each case lays one fault over it, runs the audit and puts the
// files back. A missing script fails on an assertion, never on a load error. The time bound reads the tool's own elapsedMs.
//
// Shapes pinned here that the plan leaves open:
//   runAudit(root)  may be async; checks is [{ id, ok }] in CHECK_IDS order; a fault row is { check: <check id>, ... }
// No fault is laid for mode-to-doc, ledger-honesty or cli-memory-perms: the plan gives no grammar for them, so they
// are held only to being listed and clean.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';
import * as recall from '../scripts/recall.mjs';

kitTemp.sessionRoot();
const KIT = fileURLToPath(new URL('..', import.meta.url));
const AUDIT = path.join(KIT, 'scripts', 'coherence-audit.mjs');
const MINE = path.join(KIT, 'scripts', 'mine-rules.mjs');
const MISSING = 'scripts/coherence-audit.mjs does not exist';
const IDS = ['mode-to-doc', 'ledger-honesty', 'cli-memory-perms', 'guard-precision', 'ci-and-orphans', 'eval-and-floor', 'hook-turn0-parity',
	'doc-code-drift', 'agents-md-import-parity', 'hook-output-channels', 'skill-byte-caps', 'skill-disclosure-graph', 'dead-surface-audit', 'scorer-brief-calibration'];

function cleanEnv() {
	const env = {};
	for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k)) env[k] = v;
	return env;
}

function git(dir, ...args) {
	const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', '-c', 'core.hooksPath=.none', ...args],
		{ cwd: dir, env: cleanEnv(), encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 26 });
	assert.equal(r.status, 0, `fixture git ${args.join(' ')}: ${r.stderr}`);
	return r.stdout;
}

let shared = null;
function fixture() {
	if (shared) return shared;
	const dir = kitTemp.makeTemp('u5-audit-');
	for (const rel of git(KIT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean)) {
		const from = path.join(KIT, rel);
		if (!fs.existsSync(from) || !fs.statSync(from).isFile()) continue;
		fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		fs.copyFileSync(from, path.join(dir, rel));
	}
	git(dir, 'init', '-q', '-b', 'main');
	git(dir, 'add', '-A');
	git(dir, 'commit', '-q', '-m', 'base');
	shared = dir;
	return dir;
}

// Lays the files over the base fixture, runs fn, and puts the base back. A value is the file's new text from its old.
async function overlaid(files, fn) {
	const dir = fixture();
	const undo = [];
	try {
		for (const [rel, next] of Object.entries(files)) {
			const file = path.join(dir, ...rel.split('/'));
			const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
			const text = next(old === null ? '' : old.replace(/\r\n/g, '\n'));
			assert.notEqual(text, old?.replace(/\r\n/g, '\n'), `the overlay on ${rel} changes nothing`);
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, text);
			undo.push([file, old]);
		}
		return await fn(dir);
	} finally {
		for (const [file, old] of undo.reverse()) {
			if (old === null) fs.rmSync(file, { force: true });
			else fs.writeFileSync(file, old);
		}
	}
}

let warmed = false;
const audit = async () => {
	assert.ok(fs.existsSync(AUDIT), MISSING);
	const mod = await import(pathToFileURL(AUDIT).href);
	if (!warmed) { warmed = true; await mod.runAudit(fixture()); }
	return mod;
};

// One fault laid over the base is named under its own check, inside the time bound.
async function caught(check, files) {
	const { runAudit } = await audit();
	const res = await overlaid(files, (dir) => runAudit(dir));
	assert.equal(res.ok, false, `${check}: the laid fault passed`);
	assert.ok(res.faults.some((f) => f.check === check), `${check}: no fault under its id: ${JSON.stringify(res.faults).slice(0, 400)}`);
	assert.ok(res.elapsedMs < 2000, `${check}: ${res.elapsedMs} ms`);
}

// Names built at run time, so no copy of this file in the fixture mentions them.
const DEAD = ['zz', 'Dead', 'Export'].join('');
const ORPHAN_EVAL = `docs/evals/${['zz', 'unread'].join('-')}.json`;
const ORPHAN_REF = `user/skills/adr/references/${['zz', 'unlinked'].join('-')}.md`;
const deadExport = { 'user/kit-tools/warm.mjs': (t) => `${t}\nexport function ${DEAD}() { return 1; }\n` };

// why: guards rule:ci-gate
test('U5 NEW-11 coherence-audit.mjs passes 6 base + Weekly #6/#11/#14/#19 + Intake #2/#12/#15/#16 checks in <2s -> U5-S4', async () => {
	const mod = await audit();
	assert.deepEqual(mod.CHECK_IDS, IDS);
	assert.ok(Object.isFrozen(mod.CHECK_IDS) && Object.isFrozen(mod.PRE_V21_LEGACY));
	assert.deepEqual([...mod.PRE_V21_LEGACY].sort(), ['project/.claude/doc-words.cjs', 'project/.claude/mutate.cjs', 'scripts/kit.mjs#runsProjectGuard', 'user/kit-hooks/test-scope.cjs#nodeScriptAt']);
	const res = await mod.runAudit(fixture());
	assert.deepEqual(res.faults, []);
	assert.equal(res.ok, true);
	assert.deepEqual(res.checks.map((c) => c.id), IDS);
	assert.deepEqual(res.checks.filter((c) => c.ok !== true), []);
	assert.ok(res.summary, 'a summary');
	assert.ok(res.elapsedMs < 2000, `${res.elapsedMs} ms`);
	const cli = (...a) => spawnSync(process.execPath, [AUDIT, ...a], { cwd: KIT, env: cleanEnv(), encoding: 'utf8', timeout: 60000 });
	const clean = cli('--root', fixture(), '--json');
	assert.equal(clean.status, 0, `${clean.stdout}${clean.stderr}`.slice(0, 600));
	assert.equal(JSON.parse(clean.stdout).ok, true);
	assert.equal(cli('--nope').status, 2);
	const quiet = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(AUDIT).href)})`], { cwd: KIT, env: cleanEnv(), encoding: 'utf8', timeout: 60000 });
	assert.deepEqual([quiet.status, quiet.stdout], [0, ''], 'importing runs nothing');
});

// why: guards rule:ci-gate
// planted: {"file":"scripts/coherence-audit.mjs","was":"if (bytes > skillCap)","to":"if (bytes < 0)"}
test('U5 tests/coherence-audit.test.mjs uses shared fixture under ./harness.mjs asserting elapsedMs < 2000 -> U5-S4', async () => {
	assert.ok(fs.existsSync(AUDIT), MISSING);
	await caught('skill-byte-caps', { 'user/skills/adr/SKILL.md': (t) => `${t}\n${'x'.repeat(14000)}\n` });
	await caught('guard-precision', { 'user/kit-hooks/agent-model.cjs': (t) => t.replaceAll('spendGate', 'spendDoor') });
	await caught('ci-and-orphans', { [ORPHAN_EVAL]: () => '{}\n' });
	await caught('eval-and-floor', { 'docs/evals/behaviour-scenarios.json': (t) => t.replace('"version": 3', '"version": 2') });
	await caught('hook-turn0-parity', { 'project/AGENTS.md': (t) => t.replace(/^## Hook Mirrors \(Turn-0 Parity\)\n[\s\S]*?(?=^## |(?![\s\S]))/m, '') });
	await caught('doc-code-drift', { 'README.md': (t) => `${t}\nRun \`node scripts/zz-no-such-tool.mjs\` first.\n` });
	await caught('agents-md-import-parity', { 'project/CLAUDE.md': (t) => t.replace(/^@AGENTS\.md$/m, '```\n@AGENTS.md\n```') });
	await caught('hook-output-channels', {
		'project/.claude/zz-print.cjs': () => "console.log('a plain note');\n",
		'project/.claude/settings.json': (t) => {
			const s = JSON.parse(t);
			s.hooks.PostToolUse = [...(s.hooks.PostToolUse || []), { hooks: [{ type: 'command', command: 'node', args: ['{{PROJECT_DIR}}/.claude/zz-print.cjs'] }] }];
			return `${JSON.stringify(s, null, 2)}\n`;
		},
	});
	await caught('skill-disclosure-graph', { [ORPHAN_REF]: () => '# Unlinked\n' });
	await caught('dead-surface-audit', deadExport);
	await caught('scorer-brief-calibration', { 'docs/evals/recall-scorer-brief.md': (t) => {
		const v1 = t.indexOf('## v1 ');
		return t.slice(0, v1) + t.slice(v1).replace('Strict: no half points.', 'Half points are fine.');
	} });
});

// why: guards rule:ci-gate
test('U5 bypass: recall.mjs caps empirical behaviour control at <= 25% (max 4/17) and coherence-audit catches dead exports and broken skill links -> U5-S2', async () => {
	// A new test set caps empirical behaviour control at <= 25% (max 4/17), while coherence-audit holds idle control at 0/17.
	const facts = (control) => recall.checkGate({
		floor: 14, count: 29, bar: 29, brief: 3, keys: 13,
		was: { brief: 2, keys: 12, count: 14, bar: 13, edited: false },
		behaviour: { suite: 3, base: 2, baseCount: 14, bar: 17, count: 17, moved: false },
		changed: ['docs/evals/recall-questions.md', 'docs/evals/behaviour-scenarios.json'],
		added: ['gate: x median 29 baseline 29 brief v3 keys v13', 'control: 0', 'scorers: 2', 'worse: none', 'release median: 29',
			'behaviour: x median 17 baseline 17 suite v3 control 0', `behaviour: x median 17 baseline 17 suite v3 control ${control}`, 'behaviour worse: none'],
	});
	assert.equal(facts(0).ok, true);
	assert.equal(facts(4).ok, true);
	assert.equal(facts(5).ok, false, 'a later behaviour line with a control of 5 passed');
	await caught('dead-surface-audit', deadExport);
	await caught('dead-surface-audit', { 'user/kit-tools/warm.mjs': (t) => `${t}\nif (false) { process.exitCode = 1; }\n` });
	await caught('skill-disclosure-graph', { 'user/skills/adr/SKILL.md': (t) => `${t}\n- [gone](references/zz-gone.md)\n` });
});

// why: guards rule:instruments-and-evals
test('U5 repeat: coherence-audit.mjs and mine-rules.mjs run twice emit deterministic findings and counts -> U5-S4', async () => {
	const { runAudit } = await audit();
	assert.ok(fs.existsSync(MINE), 'scripts/mine-rules.mjs does not exist');
	const twice = await overlaid({ ...deadExport, [ORPHAN_EVAL]: () => '{}\n' }, async (dir) => [await runAudit(dir), await runAudit(dir)]);
	const shape = (r) => ({ ok: r.ok, faults: r.faults, checks: r.checks.map((c) => [c.id, c.ok]) });
	assert.ok(twice[0].faults.length >= 2, 'both laid faults are counted');
	assert.deepEqual(shape(twice[1]), shape(twice[0]));
	const after = await runAudit(fixture());
	assert.deepEqual(after.faults, [], 'nothing is carried from one run to the next');

	const mine = await import(pathToFileURL(MINE).href);
	const prs = Array.from({ length: 50 }, (_, i) => ({ number: i + 1, mergedAt: `2026-01-01T00:${String(i + 1).padStart(2, '0')}:00Z` }));
	const findings = ['rule-z', 'rule-m', 'rule-a'].flatMap((rule, k) => [1, 2].map((j) => ({ id: `F${k}${j}`, pr: k * 2 + j, rule })));
	const seat = { provider: 'p', model: 'claude-haiku-5-5', reasoningOption: 'low' };
	const run = async (p, f) => {
		const { seatTuple, ...rest } = await mine.mineProposals({ prs: p, findings: f, rejected: [], root: KIT, seat });
		return rest;
	};
	const first = await run(prs, findings);
	assert.equal(first.proposals.length, 3);
	assert.deepEqual(await run(prs, findings), first);
	assert.deepEqual(await run([...prs].reverse(), [...findings].reverse()), first, 'the order of the input changes nothing');
});

// why: guards rule:ci-gate
test('coherence-audit exports frozen DEAD_SINCE_LEGACY and checks hook-output-channels per event entry', async () => {
	const mod = await audit();
	assert.ok(Array.isArray(mod.DEAD_SINCE_LEGACY) && Object.isFrozen(mod.DEAD_SINCE_LEGACY), 'DEAD_SINCE_LEGACY is a frozen list');
	assert.deepEqual([...mod.DEAD_SINCE_LEGACY], ['user/kit-hooks/call-cap.cjs#leadTokensIn']);

	await caught('hook-output-channels', {
		'project/.claude/kit-hook.cjs': (t) => `${t}\nif (MODE === 'prompt') process.stdout.write(JSON.stringify({ systemMessage: 'bare' }));\n`,
	});
	await caught('hook-output-channels', {
		'project/.claude/settings.json': (t) => {
			const s = JSON.parse(t);
			s.hooks.PostToolUse = [...(s.hooks.PostToolUse || []), { hooks: [{ type: 'command', command: 'node', args: ['{{PROJECT_DIR}}/.claude/kit-hook.cjs', 'prompt'] }] }];
			return `${JSON.stringify(s, null, 2)}\n`;
		},
	});
});

// why: catches R7-F6/R6-F8 coherence-audit CRLF/ledgerMaxBytes/exists-escape/.git-file gaps, EVT-0192 Opt K1 hookOutputChannels 4 rules, and R4-F3..F6 test-value gaps
// planted: {"file":"scripts/coherence-audit.mjs","was":"if (path.posix.isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || raw.startsWith('//')) return false;","to":"if (false) return false;"}
test('R7-F6 R6-F8 EVT-0192 K1 and R4-F3..F6 coherence-audit confines exists, enforces ledgerMaxBytes/LF, audits kit.mjs/agent hooks, and pins all 14 checks', async () => {
	const { runAudit } = await audit();
	// R7-F6: t.exists must not resolve paths outside root (../ or Windows C:/).
	const outside = kitTemp.makeTemp('u5-outside-');
	const outDoc = path.join(outside, 'escape.md');
	fs.writeFileSync(outDoc, '# outside\n');
	const relOut = path.relative(path.join(fixture(), 'user', 'skills', 'adr'), outDoc).replace(/\\/g, '/');
	await caught('skill-disclosure-graph', { 'user/skills/adr/SKILL.md': (t) => `${t}\n- [escape](${relOut})\n` });
	// R6-F8: CRLF 512B ledger row passes (LF-normalized), while >caps.ledgerMaxBytes faults.
	const crlfRow = JSON.stringify({ id: 'F-1', build: 'B6', ts: '2026-12-08T00:00:00Z', evRef: 'EVT-1', stage: 'sweep', severity: 'low', verdict: 'confirmed', rootId: 'R-1', note: 'x'.repeat(350) });
	const pad512 = `${crlfRow.slice(0, -2)}${'y'.repeat(512 - Buffer.byteLength(crlfRow))}"}`;
	assert.equal(Buffer.byteLength(pad512), 512);
	const crlfRes = await overlaid({ 'docs/ledger/findings.jsonl': () => `${pad512}\r\n` }, (dir) => runAudit(dir));
	assert.deepEqual(crlfRes.faults.filter((f) => f.check === 'ledger-honesty'), [], `valid 512B CRLF row faulted: ${JSON.stringify(crlfRes.faults)}`);
	await caught('ledger-honesty', { 'docs/ledger/findings.jsonl': () => `${Array.from({ length: 200 }, () => pad512).join('\n')}\n` });
	// EVT-0192 Opt K1 Rule 1-4: kit.mjs wireGate hookEventName mismatch, agent frontmatter hook, and variable bare { systemMessage } fault; real tree stays clean.
	await caught('hook-output-channels', {
		'user/kit-hooks/kit-gate.cjs': (t) => t.replace('hookEventName, additionalContext:', "hookEventName: 'UserPromptSubmit', additionalContext:"),
	});
	await caught('hook-output-channels', {
		'user/kit-hooks/zz-agent-hook.cjs': () => "const payload = { systemMessage: 'only' };\nprocess.stdout.write(JSON.stringify(payload));\n",
		'user/agents/builder.md': (t) => t.replace('command: node "{{CLAUDE_HOME}}/kit-hooks/edit-fence.cjs"', 'command: node "{{CLAUDE_HOME}}/kit-hooks/zz-agent-hook.cjs"'),
	});
	const cleanReal = await runAudit(fixture());
	assert.deepEqual(cleanReal.faults, [], `real tree must stay clean under K1 rules: ${JSON.stringify(cleanReal.faults)}`);
	// R4-F3: mode-to-doc, ledger-honesty, cli-memory-perms each fail on laid faults.
	await caught('mode-to-doc', { 'user/kit-hooks/holds.json': (t) => t.replace('"mode": "enforce"', '"mode": "maybe"') });
	await caught('ledger-honesty', { 'docs/ledger/runs.jsonl': () => '{not json\n' });
	await caught('cli-memory-perms', {
		'kit.config.json': (t) => {
			const c = JSON.parse(t);
			const first = Object.keys(c.roles)[0];
			c.roles[first].denied = [...(c.roles[first].denied || []), c.roles[first].tools[0]];
			return `${JSON.stringify(c, null, 2)}\n`;
		},
	});
	// R4-F4: eval-and-floor faults on an idle-passing behaviour scenario.
	await caught('eval-and-floor', {
		'docs/evals/behaviour-scenarios.json': (t) => {
			const s = JSON.parse(t);
			s.scenarios.push({ id: 99, rule: 'idle', prompt: 'noop', check: { kind: 'never_contains', value: 'impossible_token_xyz' } });
			return `${JSON.stringify(s, null, 2)}\n`;
		},
	});
	// R4-F5: ci-and-orphans faults on dropped kit-tests needs and continue-on-error: true.
	await caught('ci-and-orphans', { '.github/workflows/ci.yml': (t) => t.replace(/(kit-tests:[\s\S]*?needs:\s*\[[^\]]*?),\s*static(\])/, '$1$2') });
	await caught('ci-and-orphans', { '.github/workflows/ci.yml': (t) => t.replace(/^(\s+runs-on:.*)$/m, '$1\n    continue-on-error: true') });
	// R4-F6: measure runAudit independently with performance.now() so pre-clock delays cannot hide behind elapsedMs.
	const t0 = performance.now();
	const timed = await runAudit(fixture());
	const wallMs = performance.now() - t0;
	assert.equal(timed.ok, true, JSON.stringify(timed.faults));
	assert.ok(timed.elapsedMs < 2000, `elapsedMs ${timed.elapsedMs}ms >= 2000ms`);
	assert.ok(wallMs - timed.elapsedMs < 1500, `uncounted delay ${Math.round(wallMs - timed.elapsedMs)}ms`);
});
