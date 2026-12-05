// Aligned-2R, the sweep's last round: the pool the sweep draws reviewers from spreads across model families, the sweep
// guard reads the text of every shape a tool payload comes in, the debugging skill makes its "no cause" verdict earn
// itself, and the outward guards give the same verdict twice. Each new export is read in a child process that prints
// one marked JSON line, so a missing export is an assertion and never a crashed load. Model ids are read from the model
// table at run time and families are told apart by position, so no test text names a vendor.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';
import { MODEL_CATALOG } from '../user/kit-tools/model-table.mjs';
import { APPROVE, FIX_EXIT, approveRun, featureContract, gitTree, require } from './kit-helpers.mjs';

kitTemp.sessionRoot();
const MARK = '@@RESULT@@';
const pickable = Object.values(MODEL_CATALOG).filter((m) => m.autoAssign && !m.advisoryOnly);
const FAMILIES = [...new Set(pickable.map((m) => m.family))].sort();
const idsOf = (family) => pickable.filter((m) => m.family === family).map((m) => m.id);
const [FIRST, SECOND] = FAMILIES;
const caps = (...families) => ({ providers: families.map((f) => ({ models: idsOf(f) })) });

// Runs approve.mjs's exports on the given capabilities in a child process: resolvePool twice on equal input, the family
// of each id, FIX_EXIT, and the taxonomy check on a findings list under and over 40960 bytes.
function viaApprove(scenarios) {
	const CHILD = `
const m = await import(process.env.APPROVE_URL);
const input = JSON.parse(process.env.SCENARIOS);
const out = { types: { resolvePool: typeof m.resolvePool, modelFamilyOf: typeof m.modelFamilyOf, validateSweepTaxonomy: typeof m.validateSweepTaxonomy }, FIX_EXIT: m.FIX_EXIT };
if (typeof m.resolvePool === 'function') {
	out.pools = Object.fromEntries(Object.entries(input.caps).map(([k, c]) => [k, [m.resolvePool(c), m.resolvePool(structuredClone(c))]]));
}
if (typeof m.modelFamilyOf === 'function') out.families = input.ids.map((id) => m.modelFamilyOf(id));
if (typeof m.validateSweepTaxonomy === 'function') {
	const finding = (i, pad) => ({ id: 'F' + i, severity: 'high', class: 'Important', status: 'fixed', claim: 'x'.repeat(pad) });
	const small = Array.from({ length: 2 }, (_, i) => finding(i, 100));
	const big = Array.from({ length: 30 }, (_, i) => finding(i, 2000));
	out.small = m.validateSweepTaxonomy({ round: 1, findings: small });
	out.big = m.validateSweepTaxonomy({ round: 1, findings: big });
	out.bigBytes = Buffer.byteLength(JSON.stringify(big));
}
process.stdout.write('\\n${MARK}' + JSON.stringify(out) + '\\n');
`;
	const dir = kitTemp.makeTemp('aligned-');
	const script = path.join(dir, 'child.mjs');
	fs.writeFileSync(script, CHILD);
	const ran = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, APPROVE_URL: pathToFileURL(APPROVE).href, SCENARIOS: JSON.stringify(scenarios) } });
	const line = ran.stdout.split('\n').find((l) => l.startsWith(MARK));
	assert.ok(line, `the child printed no result line: ${ran.stderr.slice(0, 300)}`);
	return JSON.parse(line.slice(MARK.length));
}

// why: catches an approve.mjs that does not export the pool resolver, spreads reviewers over one family when two are live, hides a single-family pool, or loses the one-sweep refusal and the exit 3 on an oversized findings list
test('NEW-1 NEW-15 approve resolvePool enforces cross-family spread and one-sweep rule without resweepOf', () => {
	assert.ok(FAMILIES.length >= 2, 'the model table names at least two families to spread over');
	const ids = [...idsOf(FIRST), ...idsOf(SECOND), `host/${idsOf(FIRST)[0]}`, 'mystery-model-9'];
	const got = viaApprove({ caps: { two: caps(FIRST, SECOND), one: caps(FIRST) }, ids });
	assert.deepEqual([got.types.resolvePool, got.types.modelFamilyOf], ['function', 'function'], 'approve.mjs exports resolvePool and modelFamilyOf');
	assert.equal(got.FIX_EXIT, 3);
	assert.equal(FIX_EXIT, 3);
	// modelFamilyOf: a hosted copy is the family of the model it serves, an unknown id is in none.
	assert.deepEqual(got.families, [...idsOf(FIRST).map(() => FIRST), ...idsOf(SECOND).map(() => SECOND), FIRST, null]);
	// Two live families: both are active, cross-family review is available, there is no single-family notice, and the
	// senior tier holds a model of each family, so a spread of roles has a distinct family to take for each seat.
	const [two] = got.pools.two;
	assert.deepEqual(two.activeFamilies, [FIRST, SECOND].sort());
	assert.equal(two.crossFamilyAvailable, true);
	assert.equal(two.singleFamilyNotice, null);
	assert.deepEqual([...new Set(two.byTier['tier-3'].map((id) => got.families[ids.indexOf(id)]))].sort(), [FIRST, SECOND].sort(), 'the senior tier spans both families');
	// One live family: the notice says so, and there is nothing to spread over.
	const [one] = got.pools.one;
	assert.deepEqual(one.activeFamilies, [FIRST]);
	assert.equal(one.crossFamilyAvailable, false);
	assert.match(one.singleFamilyNotice, new RegExp(`^Single active model family \\(${FIRST}\\)`));
	// An oversized findings list is sent back to fix (exit 3) with the size named; a small clean one is not.
	assert.equal(got.types.validateSweepTaxonomy, 'function');
	assert.ok(got.bigBytes > 40960, 'the oversized list is over 40960 bytes');
	assert.equal(got.small.exit, 0, JSON.stringify(got.small));
	assert.equal(got.big.exit, FIX_EXIT, JSON.stringify(got.big).slice(0, 300));
	assert.match(got.big.faults.join('\n'), /40960/, 'the fault names the size limit');
	// One sweep per branch: a contract that names a re-sweep is refused flat, with no override.
	const r = approveRun({ ...featureContract(), resweepOf: 'sweeps/contract.json' });
	assert.equal(r.status, 1, r.stdout);
	assert.match(r.stdout, /REFUSED - one sweep per branch[\s\S]*there is no re-sweep/);
});

// why: catches a sweep guard that cannot read the text of a nested or structured tool payload, or a debugging skill that lets a no cause verdict stand with no same turn refutation
test('K433 sweep-guard extractSweepText and debugging Weekly 5 refutation checks catch misses', () => {
	const guard = require(path.resolve('user/kit-hooks/sweep-guard.cjs'));
	assert.equal(typeof guard.check, 'function', 'the guard\'s own check is still exported');
	assert.equal(typeof guard.extractSweepText, 'function', 'sweep-guard.cjs exports extractSweepText');
	const extract = guard.extractSweepText;
	assert.equal(extract('plain finding text'), 'plain finding text');
	assert.match(extract({ message: 'verdict: no findings' }), /verdict: no findings/);
	assert.match(extract({ content: [{ type: 'text', text: 'first finding' }, { type: 'text', text: 'second finding' }] }), /first finding[\s\S]*second finding/, 'a list of text blocks is read whole, in order');
	assert.match(extract({ result: { items: [{ text: 'deep verdict' }, ['text held in a list in a list']] } }), /deep verdict[\s\S]*text held in a list in a list/, 'nested objects and lists are read');
	assert.match(extract({ tool_response: { content: 'a string content' } }), /a string content/);
	for (const none of [null, undefined, 42, true, {}, []]) assert.equal(extract(none), '', `${JSON.stringify(none)} holds no text`);
	const loop = { text: 'before the loop' };
	loop.self = loop;
	assert.match(extract(loop), /before the loop/, 'a payload that holds itself is read once and ends');
	// Parity between the tiers: the text of a crashed reviewer's report reads the same as one that finished.
	const blocks = [{ type: 'text', text: 'Sweep: 0123456789abcdef role 2' }, { type: 'text', text: 'one finding at src/a.mjs:4' }];
	assert.equal(extract({ is_error: true, content: blocks }), extract({ content: blocks }), 'a crash tier payload gives the same text as a finished one');
	// The debugging skill: one same-turn step of three checks before "no cause" is declared or a cause is locked.
	const skill = fs.readFileSync(path.resolve('user/skills/debugging/SKILL.md'), 'utf8');
	assert.match(skill, /^[\x09\x0a\x0d\x20-\x7e]*$/, 'the skill is plain ASCII');
	assert.doesNotMatch(skill, new RegExp(Object.values(MODEL_CATALOG).map((m) => m.family).concat(Object.keys(MODEL_CATALOG).map((id) => id.split(/[-.]/)[0])).join('|'), 'i'), 'the skill names no vendor');
	const at = skill.search(/refut/i);
	assert.ok(at >= 0, 'the skill has a refutation step');
	const paragraph = skill.slice(Math.max(0, skill.lastIndexOf('\n\n', at)), skill.indexOf('\n\n', at) < 0 ? undefined : skill.indexOf('\n\n', at));
	for (const [what, pattern] of [['the same turn', /same turn/i], ['three checks', /\b(?:three|3)\b[^.]*\bchecks?\b/i], ['the dropped leads', /revisit[^.]*\blead/i], ['the top dismissal', /refute[^.]*dismiss/i], ['the skimmed lines in full', /skimmed[^.]*\bin full\b|\bin full\b[^.]*skimmed/i], ['the no cause verdict', /I do not know/], ['no cause', /no cause/i], ['the locked cause', /root cause|locking/i]]) assert.match(paragraph, pattern, `the refutation step names ${what}`);
	assert.match(skill, /say "I do not know"/, 'an honest I do not know stays valid');
});

// why: catches an approve.mjs pool or a guard-delete verdict that changes between two runs on the same input, or a guard that asks on the PIPESTATUS echo of a test run
test('repeat: approve resolvePool cross-family spread and K325 literal-prefix check run twice return identical verdicts', () => {
	const got = viaApprove({ caps: { two: caps(FIRST, SECOND), one: caps(FIRST), none: { providers: [] } }, ids: [] });
	assert.equal(got.types.resolvePool, 'function', 'approve.mjs exports resolvePool');
	for (const [name, [a, b]] of Object.entries(got.pools)) assert.deepStrictEqual(a, b, `${name}: the same capabilities give the same pool twice`);
	const dir = gitTree();
	const del = require(path.resolve('project/.claude/guard-delete.cjs'));
	const asks = (command) => Boolean(del.decide({ tool_name: 'Bash', session_id: '11111111-2222-3333-4444-555555555555', cwd: dir, tool_input: { command } }, { tmpdir: os.tmpdir(), projectDir: dir }));
	const command = 'node --test tests/x.test.mjs 2>&1 | tail -n 12; echo "EXIT=${PIPESTATUS[0]}"';
	const first = asks(command);
	const second = asks(command);
	assert.equal(first, second, 'the verdict is the same both times');
	assert.equal(first, false, 'the echo of a pipe status after a test run is allowed');
	assert.equal(second, false);
});
