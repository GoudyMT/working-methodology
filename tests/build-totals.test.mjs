// Build 6 U4: the one runs.jsonl row a build closes with, and the fail-closed paths around it.
//
// Contract pinned here (user/kit-tools/build-totals.mjs):
//   sumByEvRef(events, evRef) -> a null-prototype object: each finite number field summed over the rows of that evRef.
//   computeTotals({ events, eventsFile, drift, build, ver, evRef, ts, priorStreak, l4 }) -> the runs.jsonl row (or
//     { row }); a refusal is a throw or { ok: false }. cleanRun needs a step event and a clean drift; streak is
//     priorStreak + 1 on a clean run, else 0. add, del, codeAdd, testAdd and exp come from drift.
//   Only kit-events.jsonl is a source: triage-spans.jsonl and b5b-shadow.jsonl are refused by name.
//   CLI: --events <file> [--json]; non-zero exit on a corrupt or refused file.
// Lines written verbatim in build-totals.mjs (planted bugs target them):
//   const cleanRun = stepEvents > 0 && driftClean === true;
//   const SHADOW_FILES = ['triage-spans.jsonl', 'b5b-shadow.jsonl'];
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOTALS = path.join(SRC, 'user', 'kit-tools', 'build-totals.mjs');
const LEDGER = path.join(SRC, 'user', 'kit-tools', 'ledger.mjs');
const TS = '2026-12-08T00:00:00Z';
const ROW_KEYS = ['ver', 'build', 'ts', 'evRef', 'cleanRun', 'cleanChecksTotal', 'streak', 'repN', 'repUsd', 'repPct', 'hookP50', 'hookP95', 'contractFaults', 'stage', 'kneeMaxPct', 'airbags', 'handoffs', 'singleFamilyRoots', 'redRejectedFp', 'add', 'del', 'codeAdd', 'testAdd', 'auth', 'apiUsd', 'subEqUsd', 'tokTurn', 'callTurn', 'shChars', 'subHitPct', 'subCwTok', 'exp', 'l4'];

const load = async (file) => {
	assert.ok(fs.existsSync(file), `${path.relative(SRC, file)} is missing`);
	return import(pathToFileURL(file).href);
};
const refusal = (fn) => {
	try {
		const out = fn();
		return out && out.ok === false ? `refused ${JSON.stringify(out)}` : '';
	} catch (e) {
		return `refused ${e.message}`;
	}
};
const events = () => [
	{ kind: 'spawn', at: TS, role: 'builder', unit: 'U4', evRef: 'EVT-0001', tokens: 100 },
	{ kind: 'handback', at: TS, role: 'builder', unit: 'U4', evRef: 'EVT-0001', tokens: 200 },
	{ kind: 'unit-close', at: TS, unit: 'U4', evRef: 'EVT-0001' },
	{ kind: 'spawn', at: TS, role: 'checker', unit: 'U5', evRef: 'EVT-0002', tokens: 5 },
];
const drift = (extra = {}) => ({ addedLines: 12, deletedLines: 3, codeAdded: 7, testAdded: 5, docAdded: 0, plannedCount: 2, expandedCount: 0, expandedFiles: [], driftClean: true, ...extra });
const input = (extra = {}) => ({ events: events(), drift: drift(), build: 'B6', ver: '2.0.0', evRef: 'EVT-0001', ts: TS, priorStreak: 3, l4: null, ...extra });
const jsonl = (rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;

// why: catches a build with no recorded step, or a widened plan, counted toward the clean-run streak
// planted: {"file":"user/kit-tools/build-totals.mjs","was":"const cleanRun = stepEvents > 0 && driftClean === true;","to":"const cleanRun = driftClean === true;"}
test('U4 K392 K396 build-totals tracks cleanRun stepEvents>0&&driftClean plus Weekly #10/#12/#13/#17 inside <=512 B rows -> U4-S2', async () => {
	const mod = await load(TOTALS);
	const ledger = await load(LEDGER);
	assert.equal(typeof mod.sumByEvRef, 'function', 'build-totals.mjs exports sumByEvRef');
	assert.equal(typeof mod.computeTotals, 'function', 'build-totals.mjs exports computeTotals');

	const sum = mod.sumByEvRef(events(), 'EVT-0001');
	assert.equal(sum.tokens, 300);
	assert.equal(Object.getPrototypeOf(sum), null);

	const rowOf = (args) => {
		const out = mod.computeTotals(args);
		return out.row || out;
	};
	const row = rowOf(input());
	for (const key of ROW_KEYS) assert.ok(Object.hasOwn(row, key), `the runs row has no ${key}`);
	assert.deepEqual([row.build, row.ver, row.evRef, row.ts, row.l4], ['B6', '2.0.0', 'EVT-0001', TS, null]);
	assert.deepEqual([row.cleanRun, row.streak], [true, 4]);
	assert.deepEqual([row.add, row.del, row.codeAdd, row.testAdd, row.exp], [12, 3, 7, 5, 0]);
	for (const key of ['apiUsd', 'subEqUsd', 'tokTurn', 'callTurn', 'shChars', 'subHitPct', 'subCwTok']) assert.ok(row[key] === null || Number.isFinite(row[key]), `${key} is not a number`);
	assert.deepEqual(ledger.validateLedgerRow('runs', row).errors, []);

	const empty = rowOf(input({ events: [] }));
	assert.deepEqual([empty.cleanRun, empty.streak], [false, 0], 'a run with no step event is not clean');
	const widened = rowOf(input({ drift: drift({ expandedCount: 2, expandedFiles: ['a.mjs', 'b.mjs'], driftClean: false }) }));
	assert.deepEqual([widened.cleanRun, widened.streak, widened.exp], [false, 0, 2]);

	const big = rowOf(input({ drift: drift({ addedLines: 9999999, deletedLines: 9999999, codeAdded: 9999999, testAdded: 9999999 }), priorStreak: 999 }));
	assert.ok(Buffer.byteLength(JSON.stringify(big)) <= 512, `the row is ${Buffer.byteLength(JSON.stringify(big))} bytes`);

	const dir = kitTemp.makeTemp('totals-file-');
	const file = path.join(dir, 'kit-events.jsonl');
	fs.writeFileSync(file, jsonl(events()));
	assert.deepEqual(rowOf(input({ events: undefined, eventsFile: file })), row);
});

// why: catches totals or a rollup that carry on past a lost archive, a corrupt event or a shadow file
// planted: {"file":"user/kit-tools/build-totals.mjs","was":"const SHADOW_FILES = ['triage-spans.jsonl', 'b5b-shadow.jsonl'];","to":"const SHADOW_FILES = [];"}
test('U4 fail-closed: ledger rollup missing prior .gz archive or build-totals corrupt event fails closed and is logged -> U4-S2', async () => {
	const ledger = await load(LEDGER);
	const mod = await load(TOTALS);
	assert.equal(typeof ledger.rollupLedger, 'function', 'ledger.mjs exports rollupLedger');
	assert.equal(typeof mod.computeTotals, 'function', 'build-totals.mjs exports computeTotals');

	const home = kitTemp.makeTemp('totals-closed-');
	const file = path.join(home, 'findings.jsonl');
	const archiveDir = path.join(home, 'archive');
	const finding = (n) => ({ id: `F-${n}`, build: `B${n}`, ts: TS, evRef: `EVT-000${n}`, stage: 'sweep', severity: 'low', family: 'anthropic', seat: 'reviewer-1', verdict: 'confirmed', rootId: `R-${n}`, singleFamily: false, count: 1 });
	fs.writeFileSync(file, jsonl([1, 2, 3, 4].map(finding)));
	const roll = () => ledger.rollupLedger({ file, kind: 'findings', archiveDir, keepRecent: 1 });
	assert.equal(refusal(roll), '');
	const gz = fs.readdirSync(archiveDir).filter((n) => n.endsWith('.gz'));
	assert.ok(gz.length > 0, 'the first rollup wrote no .gz archive');
	const saved = gz.map((n) => [path.join(archiveDir, n), fs.readFileSync(path.join(archiveDir, n))]);
	for (const n of [5, 6]) ledger.appendLedgerRow(file, 'findings', finding(n));
	const live = fs.readFileSync(file, 'utf8');

	for (const [at] of saved) fs.rmSync(at);
	assert.match(refusal(roll), /refused[\s\S]*(\.gz|archive)/i, 'a rollup ran with its prior archive missing');
	assert.equal(fs.readFileSync(file, 'utf8'), live);
	for (const [at] of saved) fs.writeFileSync(at, 'not a gzip stream');
	assert.match(refusal(roll), /refused[\s\S]*(\.gz|archive|gzip|header)/i, 'a rollup ran over a corrupt archive');
	assert.equal(fs.readFileSync(file, 'utf8'), live);
	for (const [at] of saved) assert.equal(fs.readFileSync(at, 'utf8'), 'not a gzip stream', 'a corrupt archive was overwritten');

	const bad = path.join(home, 'kit-events.jsonl');
	fs.writeFileSync(bad, `${jsonl(events())}{not json\n`);
	assert.match(refusal(() => mod.computeTotals(input({ events: undefined, eventsFile: bad }))), /refused[\s\S]*(corrupt|JSON|line)/i);
	for (const name of ['triage-spans.jsonl', 'b5b-shadow.jsonl']) {
		const shadow = path.join(home, name);
		fs.writeFileSync(shadow, jsonl(events()));
		assert.match(refusal(() => mod.computeTotals(input({ events: undefined, eventsFile: shadow }))), new RegExp(`refused[\\s\\S]*${name.replace('.', '\\.')}`), `${name} was read`);
	}

	const cli = (target) => spawnSync(process.execPath, [TOTALS, '--events', target, '--json'], { cwd: home, encoding: 'utf8', timeout: 60000, windowsHide: true });
	const good = path.join(home, 'good', 'kit-events.jsonl');
	fs.mkdirSync(path.dirname(good));
	fs.writeFileSync(good, jsonl(events()));
	const ran = cli(good);
	assert.equal(ran.status, 0, ran.stderr);
	assert.equal(typeof JSON.parse(ran.stdout), 'object');
	const failed = cli(bad);
	assert.ok(failed.status !== 0 && failed.status !== null, 'a corrupt events file exits 0');
	assert.match(failed.stderr, /corrupt|JSON|line/i, 'the failure is not logged to stderr');
});

// why: catches cleanRun staying false on real untagged runtime events, and a prior build fence-expand poisoning later builds
test('U4 R1-F3 build-totals and plan-drift scope fence-expand per evRef and count untagged runtime step events', async () => {
	const mod = await load(TOTALS);
	const driftMod = await load(path.join(SRC, 'user', 'kit-tools', 'plan-drift.mjs'));

	const untagged = [
		{ kind: 'spawn', at: TS, role: 'builder', unit: 'U4' },
		{ kind: 'unit-close', at: TS, unit: 'U4' },
	];
	const un = mod.computeTotals({ events: untagged, build: 'B6', ver: '2.0.0', evRef: 'EVT-0001', ts: TS, priorStreak: 2 });
	assert.equal(un.cleanRun, true);
	assert.equal(un.streak, 3);
	assert.equal(un.exp, 0);

	const multi = [
		{ kind: 'spawn', at: TS, role: 'builder', unit: 'U4', evRef: 'EVT-0001' },
		{ kind: 'unit-close', at: TS, unit: 'U4', evRef: 'EVT-0001' },
		{ kind: 'spawn', at: TS, role: 'builder', unit: 'U5', evRef: 'EVT-0002' },
		{ kind: 'fence-expand', at: TS, unit: 'U5', role: 'builder', file: 'src/other.mjs', evRef: 'EVT-0002' },
	];
	const b1 = mod.computeTotals({ events: multi, build: 'B6', ver: '2.0.0', evRef: 'EVT-0001', ts: TS, priorStreak: 1 });
	assert.deepEqual([b1.cleanRun, b1.streak, b1.exp], [true, 2, 0]);
	const b2 = mod.computeTotals({ events: multi, build: 'B7', ver: '2.0.1', evRef: 'EVT-0002', ts: TS, priorStreak: 2 });
	assert.deepEqual([b2.cleanRun, b2.streak, b2.exp], [false, 0, 1]);

	const dir = kitTemp.makeTemp('drift-scope-');
	fs.writeFileSync(path.join(dir, 'kit-events.jsonl'), jsonl([
		{ kind: 'fence-expand', at: '2026-12-07T00:00:00Z', unit: 'U4', role: 'builder', file: 'src/old.mjs', evRef: 'EVT-0001' },
		{ kind: 'fence-expand', at: '2026-12-08T00:00:00Z', unit: 'U5', role: 'builder', file: 'src/new.mjs', evRef: 'EVT-0002' },
	]));
	assert.deepEqual(driftMod.fenceExpandSummary(dir, { evRef: 'EVT-0002' }), { plannedCount: 0, expandedCount: 1, expandedFiles: ['src/new.mjs'], driftClean: false });
	assert.deepEqual(driftMod.fenceExpandSummary(dir, { evRef: 'EVT-0003' }), { plannedCount: 0, expandedCount: 0, expandedFiles: [], driftClean: true });
	assert.deepEqual(driftMod.fenceExpandSummary(dir, { since: '2026-12-08T00:00:00Z' }), { plannedCount: 0, expandedCount: 1, expandedFiles: ['src/new.mjs'], driftClean: false });
});

// why: catches R6-F3 computeTotals exceeding the 512-byte runs.jsonl row cap on realistic build inputs
// planted: {"file":"user/kit-tools/build-totals.mjs","was":"if (Buffer.byteLength(JSON.stringify(row)) > ROW_MAX_BYTES)","to":"if (false)"}
test('R6-F3 computeTotals trims null optional metrics when a realistic runs row would exceed 512 bytes', async () => {
	const mod = await load(TOTALS);
	const ledger = await load(LEDGER);
	const realisticEvents = [
		{ kind: 'spawn', at: '2026-12-08T12:34:56.789Z', evRef: 'evt-20261208-0001', auth: 'subscription', apiUsd: 12.34, subEqUsd: 45.67, tokTurn: 12345, callTurn: 14, shChars: 256, subHitPct: 88.5, subCwTok: 120000 },
		{ kind: 'unit-close', at: '2026-12-08T12:40:00.123Z', evRef: 'evt-20261208-0001', repN: 3, repUsd: 1.25 },
	];
	let row;
	let err;
	try {
		row = mod.computeTotals({
			events: realisticEvents,
			drift: drift({ addedLines: 4500, deletedLines: 1200, codeAdded: 3000, testAdded: 1500 }),
			build: 'build-26',
			ver: '2.0.0',
			evRef: 'evt-20261208-0001',
			ts: '2026-12-08T12:40:00.123Z',
			priorStreak: 12,
		});
	} catch (e) {
		err = e;
	}
	assert.equal(err, undefined, `computeTotals threw on realistic input: ${err?.message}`);
	assert.ok(Buffer.byteLength(JSON.stringify(row)) <= 512, `row exceeded 512 bytes: ${Buffer.byteLength(JSON.stringify(row))}`);
	assert.deepEqual(ledger.validateLedgerRow('runs', row).errors, []);
});
