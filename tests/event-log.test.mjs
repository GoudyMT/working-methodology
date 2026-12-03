// Build 4, U2 (B4-5.2.1): the lock-serialized event log user/kit-tools/event-log.mjs. The module does not exist when these
// tests are written, so each one proves the file is there before it imports it by a dynamic import, and checks each export with
// typeof before calling it: a missing module or export fails on an assertion, never on a load error.
// The calls these tests pin (the plan names the behaviour; these are the shapes; each may be sync or async):
//   withEventsLock(common, fn)         runs fn while <common>/kit-events.lock is held; returns fn's value
//   writeLeases(common, obj)           writes <common>/kit-leases.json atomically (tmp file, then rename)
//   recordSpawn(common, spawn)         spend accounting and the caps; a refusal is a throw, false or an object with ok false
//        spawn = { head, usd, source, _kitSwarmCount, _kitSwarmAction }; source is one of contracts AUTH_SOURCES
//   appendEvent(common, row)           validates the row against contracts, then appends it to <common>/kit-events.jsonl under the lock
//   tailEvents(common, offset)         { rows, offset }: the rows after a byte offset and the new byte offset
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const MOD = path.resolve('user/kit-tools/event-log.mjs');
const AT = '2026-12-02T00:00:00.000Z';
// A fixed instant in epoch seconds (2026-12-02), far older than the 30 s break limit on any machine that runs this.
const OLD_SECONDS = 1796169600;

async function load() {
	assert.ok(fs.existsSync(MOD), 'user/kit-tools/event-log.mjs does not exist yet');
	return import(pathToFileURL(MOD).href);
}
function need(mod, names) {
	for (const n of names) assert.equal(typeof mod[n], 'function', `event-log.mjs must export the function ${n}`);
}
const allowed = async (fn) => {
	try {
		const r = await fn();
		return !(r === false || (r !== null && typeof r === 'object' && r.ok === false));
	} catch {
		return false;
	}
};
const commonDir = () => fs.realpathSync.native(kitTemp.makeTemp('u2-events-'));
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const head = (c) => c.repeat(40);

// why: catches event-log.mjs serializes kit-events.lock with pid+token ownership, writes atomic leases, and enforces 20/HEAD, 64/run, and $35/run caps (U2 B4-5)
test('event-log.mjs serializes kit-events.lock with pid+token ownership, writes atomic leases, and enforces 20/HEAD, 64/run, and $35/run caps', async () => {
	const mod = await load();
	need(mod, ['withEventsLock', 'writeLeases', 'recordSpawn']);
	assert.equal(mod.LEASE_TTL_MS, 15 * 60 * 1000, 'a lease lives 15 minutes');
	assert.equal(mod.LOCK_TIMEOUT_MS, 3000, 'a caller waits 3 seconds for the lock');
	assert.ok(!new RegExp(`node:${'sql'}ite`).test(fs.readFileSync(MOD, 'utf8')), 'event-log.mjs imports no sqlite module');
	// The lock: taken with wx, holding {pid, token, at}, and removed on exit only by the process whose pid and token it names.
	const c1 = commonDir();
	const lockFile = path.join(c1, 'kit-events.lock');
	let inside = null;
	const value = await mod.withEventsLock(c1, () => { inside = readJson(lockFile); return 'done'; });
	assert.equal(value, 'done', 'withEventsLock returns what its callback returns');
	assert.equal(inside.pid, process.pid, 'the lock names the holder pid');
	assert.ok(typeof inside.token === 'string' && inside.token.length >= 8, 'the lock carries a random token');
	assert.ok(typeof inside.at === 'string' && inside.at.length > 0, 'the lock carries the time it was taken');
	assert.equal(fs.existsSync(lockFile), false, 'the lock is released when the callback returns');
	const c2 = commonDir();
	await mod.withEventsLock(c2, () => fs.writeFileSync(path.join(c2, 'kit-events.lock'), JSON.stringify({ pid: process.pid, token: 'another-holder', at: AT })));
	assert.equal(fs.existsSync(path.join(c2, 'kit-events.lock')), true, 'a lock another token now owns is not removed by the first holder');
	// A holder that is gone (a dead pid) and older than 30 s is broken; a live holder is waited for and never broken.
	const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
	const c3 = commonDir();
	fs.writeFileSync(path.join(c3, 'kit-events.lock'), JSON.stringify({ pid: Number(dead.stdout), token: 'gone', at: AT }));
	fs.utimesSync(path.join(c3, 'kit-events.lock'), OLD_SECONDS, OLD_SECONDS);
	assert.equal(await mod.withEventsLock(c3, () => 'got it'), 'got it', 'a lock of a dead pid older than 30 s is broken');
	const c4 = commonDir();
	fs.writeFileSync(path.join(c4, 'kit-events.lock'), 'not json at all');
	fs.utimesSync(path.join(c4, 'kit-events.lock'), OLD_SECONDS, OLD_SECONDS);
	assert.equal(await mod.withEventsLock(c4, () => 'got it'), 'got it', 'a corrupt lock older than 30 s is broken');
	const c5 = commonDir();
	fs.writeFileSync(path.join(c5, 'kit-events.lock'), JSON.stringify({ pid: process.pid, token: 'live-holder', at: AT }));
	fs.utimesSync(path.join(c5, 'kit-events.lock'), OLD_SECONDS, OLD_SECONDS);
	await assert.rejects(async () => mod.withEventsLock(c5, () => 'got it'), 'a lock whose holder is alive is never broken, so the caller times out');
	assert.equal(readJson(path.join(c5, 'kit-events.lock')).token, 'live-holder', 'the live holder keeps its lock');
	// Leases: written whole through a temp file and a rename, so no half-written file and no temp file is left.
	const c6 = commonDir();
	await mod.writeLeases(c6, { leases: [{ id: 'a', role: 'checker', expiresAtMs: 1796200900000 }] });
	await mod.writeLeases(c6, { leases: [{ id: 'b', role: 'tester', expiresAtMs: 1796200900000 }] });
	assert.deepEqual(readJson(path.join(c6, 'kit-leases.json')), { leases: [{ id: 'b', role: 'tester', expiresAtMs: 1796200900000 }] }, 'the second write replaces the first whole');
	assert.deepEqual(fs.readdirSync(c6).filter((n) => /lease/.test(n)), ['kit-leases.json'], 'no temp lease file is left behind');
	// The caps: 20 spawns per HEAD, 64 per run, $35.00 per run.
	const c7 = commonDir();
	const spawn = async (h, over = {}) => allowed(() => mod.recordSpawn(c7, { head: h, usd: 0, source: 'sub', ...over }));
	const faults = [];
	for (let i = 1; i <= 20; i++) if (!(await spawn(head('a')))) faults.push(`spawn ${i} on one HEAD was refused, the limit is 20`);
	if (await spawn(head('a'))) faults.push('the 21st spawn on one HEAD was allowed');
	if (!(await spawn(head('b')))) faults.push('a spawn on a new HEAD was refused while the run is under 64');
	for (const h of ['c', 'd']) for (let i = 0; i < 20; i++) await spawn(head(h));
	// 20 + 1 + 40 so far, and 3 more fill the run to 64.
	for (let i = 0; i < 3; i++) if (!(await spawn(head('e')))) faults.push(`spawn ${62 + i} of the run was refused, the limit is 64`);
	if (await spawn(head('f'))) faults.push('the 65th spawn of the run was allowed');
	const c8 = commonDir();
	const cost = async (h, usd) => allowed(() => mod.recordSpawn(c8, { head: h, usd, source: 'api' }));
	if (!(await cost(head('a'), 34.5))) faults.push('a spawn that brings the run to $34.50 was refused');
	if (!(await cost(head('b'), 0.4))) faults.push('a spawn that brings the run to $34.90 was refused');
	if (await cost(head('c'), 0.2)) faults.push('a spawn that brings the run to $35.10 was allowed');
	assert.deepEqual(faults, [], `the caps:\n${faults.join('\n')}`);
});

// why: catches event-log.mjs adds _kitSwarmCount to spend state, skips status/models/title/kill, splits apiUsdRun/subEqUsdRun, and tails by byte offset (U2 B4-5)
test('event-log.mjs adds _kitSwarmCount to spend state, skips status/models/title/kill, splits apiUsdRun/subEqUsdRun, and tails by byte offset', async () => {
	const mod = await load();
	need(mod, ['recordSpawn', 'appendEvent', 'tailEvents']);
	// A swarm call that starts n agents counts n, so three calls of 8 (24) pass the 20 per HEAD limit only if they are counted whole.
	const c1 = commonDir();
	const swarm = async (n) => allowed(() => mod.recordSpawn(c1, { head: head('a'), usd: 0, source: 'sub', _kitSwarmCount: n }));
	const counted = [await swarm(8), await swarm(8), await swarm(8)];
	assert.deepEqual(counted, [true, true, false], 'a swarm of 8 counts 8: the third call (24 on one HEAD) is refused');
	assert.equal(await allowed(() => mod.recordSpawn(c1, { head: head('a'), usd: 0, source: 'sub' })), true, 'a call with no _kitSwarmCount counts 1 (17 of 20)');
	// A swarm status, models, title or kill call starts no agent: it writes no spend and no event, however often it is made.
	const c2 = commonDir();
	for (const action of ['status', 'models', 'title', 'kill']) {
		for (let i = 0; i < 30; i++) await mod.recordSpawn(c2, { head: head('b'), usd: 5, source: 'api', _kitSwarmAction: action, _kitSwarmCount: 8 });
	}
	assert.equal(fs.existsSync(path.join(c2, 'kit-events.jsonl')), false, 'a skipped call logs no event');
	let after = 0;
	for (let i = 0; i < 20; i++) if (await allowed(() => mod.recordSpawn(c2, { head: head('b'), usd: 0, source: 'sub' }))) after++;
	assert.equal(after, 20, 'after 120 skipped calls the full 20 spawns per HEAD are still free');
	// Spend is split by who pays: an API-billed call counts to apiUsdRun, a subscription call to subEqUsdRun, both to usdRun.
	const c3 = commonDir();
	await mod.recordSpawn(c3, { head: head('c'), usd: 1.25, source: 'api' });
	await mod.recordSpawn(c3, { head: head('c'), usd: 2.5, source: 'sub' });
	await mod.recordSpawn(c3, { head: head('c'), usd: 0.5, source: 'oauth-tok' });
	const spend = readJson(path.join(c3, 'kit-spend-state.json'));
	const near = (a, b) => Math.abs(a - b) < 1e-9;
	assert.ok(near(spend.usdRun, 4.25), `usdRun is the sum, got ${spend.usdRun}`);
	assert.ok(near(spend.apiUsdRun, 1.25), `apiUsdRun holds the API-billed spend, got ${spend.apiUsdRun}`);
	assert.ok(near(spend.subEqUsdRun, 3), `subEqUsdRun holds the subscription spend, got ${spend.subEqUsdRun}`);
	// The event log: a row over 512 bytes is refused, and tailEvents reads by byte offset, so a second read returns only new rows.
	const c4 = commonDir();
	const row = (n) => ({ kind: 'phase-ack', unit: 'U1', at: AT, msg: `row ${n}` });
	await assert.rejects(async () => mod.appendEvent(c4, { ...row(0), kind: 'fence-expand', reason: 'z'.repeat(600) }), 'a row over 512 bytes is refused');
	for (const n of [1, 2, 3]) await mod.appendEvent(c4, row(n));
	const first = await mod.tailEvents(c4, 0);
	assert.deepEqual(first.rows.map((r) => r.msg), ['row 1', 'row 2', 'row 3']);
	assert.equal(first.offset, fs.statSync(path.join(c4, 'kit-events.jsonl')).size, 'the offset is the file size in bytes');
	for (const n of [4, 5]) await mod.appendEvent(c4, row(n));
	const second = await mod.tailEvents(c4, first.offset);
	assert.deepEqual(second.rows.map((r) => r.msg), ['row 4', 'row 5'], 'a read from the saved offset returns only the new rows');
	assert.deepEqual((await mod.tailEvents(c4, second.offset)).rows, [], 'a read at the end returns no rows');
	assert.ok(fs.readFileSync(path.join(c4, 'kit-events.jsonl'), 'utf8').split('\n').filter(Boolean).every((l) => Buffer.byteLength(l) <= 512), 'every logged line is at most 512 bytes');
});
