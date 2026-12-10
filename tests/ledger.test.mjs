// Build 6 U4: the committed build ledgers (docs/ledger/*.jsonl) and their rollup.
//
// Contract pinned here (user/kit-tools/ledger.mjs):
//   exports LEDGER_FILES, PROVENANCES, ROW_MAX_BYTES, validateLedgerRow(kind, row) -> { ok, errors },
//   readLedger(file, kind) -> { ok, rows, errors }, appendLedgerRow(file, kind, row),
//   rollupLedger({ file, kind, archiveDir, keepRecent = 10, openEvRefs = [] }).
//   kind is the file name without .jsonl. A refusal is a throw or { ok: false }.
//   A row is one line of ASCII JSON of at most 512 bytes with an evRef, no host path and no secret.
//   findings: stage includes "sweep", severity critical|high|medium|low, verdict includes "confirmed", count >= 1.
//   asks: rootCause is 20 characters or more and its sha256 is not askSha256 (an echo of the ask is no cause);
//         correction and ruling rows name a guardTarget.
//   Rollup: the newest keepRecent rows (file order) and rows of an open evRef stay in the file; the rest move, line
//   for line, into a .gz in archiveDir. Commit order: the .gz is written, then the file is replaced with
//   fs.renameSync(tmp, file); when that fails, the previous .gz bytes are restored. The same input gives the same bytes.
// Lines written verbatim in ledger.mjs (planted bugs target them):
//   export const ROW_MAX_BYTES = 512;
//   if (!Number.isInteger(keepRecent) || keepRecent < 0) throw new Error('keepRecent must be a non-negative integer');
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = path.join(SRC, 'user', 'kit-tools', 'ledger.mjs');
const TOTALS = path.join(SRC, 'user', 'kit-tools', 'build-totals.mjs');

const load = async (file) => {
	assert.ok(fs.existsSync(file), `${path.relative(SRC, file)} is missing`);
	return import(pathToFileURL(file).href);
};
// The message of a refusal (a throw or { ok: false }), or '' when the call was accepted.
const refusal = (fn) => {
	try {
		const out = fn();
		return out && out.ok === false ? `refused ${JSON.stringify(out)}` : '';
	} catch (e) {
		return `refused ${e.message}`;
	}
};

const TS = '2026-12-08T00:00:00Z';
const finding = (n, extra = {}) => ({ id: `F-${n}`, build: `B${n}`, ts: TS, evRef: `EVT-000${n}`, stage: 'sweep', severity: 'high', family: 'anthropic', seat: 'reviewer-1', verdict: 'confirmed', rootId: `R-${n}`, singleFamily: false, count: 1, ...extra });
const runs = (extra = {}) => ({
	ver: '2.0.0', build: 'B6', ts: TS, evRef: 'EVT-0001', cleanRun: true, cleanChecksTotal: 9, streak: 1, repN: 0, repUsd: 0, repPct: 0, hookP50: 1, hookP95: 2,
	contractFaults: 0, stage: 'closeout', kneeMaxPct: 40, airbags: 0, handoffs: 1, singleFamilyRoots: 0, redRejectedFp: 0, add: 10, del: 2, codeAdd: 6, testAdd: 4,
	auth: 'sub', apiUsd: 0, subEqUsd: 1.5, tokTurn: 1000, callTurn: 3, shChars: 200, subHitPct: 90, subCwTok: 100, exp: 0, l4: null, ...extra,
});
const move = (extra = {}) => ({ row: 'K1', field: 'status', old: 'open', new: 'done', origin: 'sweep', source: 'state.mjs item set', time: TS, evRef: 'EVT-0001', ...extra });
const ask = (extra = {}) => ({ id: 'A-1', build: 'B6', ts: TS, evRef: 'EVT-0001', kind: 'correction', askSha256: 'a'.repeat(64), rootCause: 'the brief named no base commit for the run', guardTarget: 'user/kit-hooks/agent-model.cjs', waitMs: 1000, retaps: 0, count: 1, ...extra });
const without = (row, key) => {
	const out = { ...row };
	delete out[key];
	return out;
};
const lines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
const gzNames = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.gz')).sort() : []);
const archived = (dir) => gzNames(dir).flatMap((n) => zlib.gunzipSync(fs.readFileSync(path.join(dir, n))).toString('utf8').split('\n').filter(Boolean));
const gzBytes = (dir) => gzNames(dir).map((n) => `${n}:${fs.readFileSync(path.join(dir, n)).toString('base64')}`);

function seed(prefix, count) {
	const dir = kitTemp.makeTemp(prefix);
	const file = path.join(dir, 'findings.jsonl');
	const rows = Array.from({ length: count }, (_, i) => JSON.stringify(finding(i + 1)));
	fs.writeFileSync(file, `${rows.join('\n')}\n`);
	return { file, rows, archiveDir: path.join(dir, 'archive') };
}

// why: catches an oversized or secret-bearing ledger row, and a rollup that loses rows when its commit fails
// planted: {"file":"user/kit-tools/ledger.mjs","was":"export const ROW_MAX_BYTES = 512;","to":"export const ROW_MAX_BYTES = 5120;"}
// planted: {"file":"user/kit-tools/ledger.mjs","was":"if (!Number.isInteger(keepRecent) || keepRecent < 0) throw new Error('keepRecent must be a non-negative integer');","to":"if (false) throw new Error('keepRecent must be a non-negative integer');"}
test('U4 ledger.mjs validates <=512 B ledger rows and rolls up safely with .gz archive rollback -> U4-S2', async () => {
	const mod = await load(LEDGER);
	for (const name of ['validateLedgerRow', 'readLedger', 'appendLedgerRow', 'rollupLedger']) assert.equal(typeof mod[name], 'function', `ledger.mjs exports ${name}`);
	assert.deepEqual(Object.values(mod.LEDGER_FILES).sort(), ['asks.jsonl', 'findings.jsonl', 'list-moves.jsonl', 'runs.jsonl']);
	assert.ok(mod.PROVENANCES, 'ledger.mjs exports PROVENANCES');
	assert.equal(mod.ROW_MAX_BYTES, 512);

	const good = { runs: runs(), findings: finding(1), 'list-moves': move(), asks: ask() };
	for (const [kind, row] of Object.entries(good)) {
		const verdict = mod.validateLedgerRow(kind, row);
		assert.deepEqual(verdict.errors, [], kind);
		assert.equal(verdict.ok, true, kind);
	}
	const secret = ['ghp_', 'a'.repeat(36)].join('');
	const hostPath = ['C:', ['Us', 'ers'].join(''), 'someone', 'log.txt'].join('\\');
	const echo = 'please always name the base commit in the brief';
	const bad = [
		['runs', without(runs(), 'evRef')], ['runs', runs({ rep: [1, 2] })], ['runs', runs({ repUsd: 'ten' })], ['runs', runs({ stage: secret })], ['runs', runs({ build: hostPath })],
		['findings', finding(1, { rootId: 'r'.repeat(600) })], ['findings', without(finding(1), 'evRef')], ['findings', without(finding(1), 'verdict')], ['findings', finding(1, { rootId: '' })],
		['findings', finding(1, { severity: 'urgent' })], ['findings', finding(1, { stage: 'nowhere' })], ['findings', finding(1, { verdict: 'maybe' })], ['findings', finding(1, { count: 0 })],
		['findings', finding(1, { seat: String.fromCharCode(0xe9) })], ['findings', finding(1, { seat: secret })], ['findings', finding(1, { seat: hostPath })],
		['list-moves', without(move(), 'row')], ['list-moves', move({ field: '' })], ['list-moves', move({ origin: '' })], ['list-moves', move({ source: '' })], ['list-moves', move({ time: 'yesterday' })],
		['asks', ask({ askSha256: 'abc' })], ['asks', ask({ rootCause: 'too short' })], ['asks', ask({ rootCause: echo, askSha256: crypto.createHash('sha256').update(echo).digest('hex') })],
		['asks', ask({ guardTarget: '' })], ['asks', without(ask({ kind: 'ruling' }), 'guardTarget')],
	];
	for (const [kind, row] of bad) {
		const verdict = mod.validateLedgerRow(kind, row);
		assert.equal(verdict.ok, false, `accepted a bad ${kind} row: ${JSON.stringify(row).slice(0, 200)}`);
		assert.ok(verdict.errors.length > 0, `${kind} refusal names no error`);
	}

	const home = kitTemp.makeTemp('ledger-append-');
	const file = path.join(home, 'asks.jsonl');
	fs.writeFileSync(file, '');
	assert.equal(refusal(() => mod.appendLedgerRow(file, 'asks', ask())), '');
	assert.deepEqual(lines(file).map((l) => JSON.parse(l)), [ask()]);
	assert.notEqual(refusal(() => mod.appendLedgerRow(file, 'asks', ask({ rootCause: 'short' }))), '');
	assert.equal(lines(file).length, 1, 'a refused row was appended');
	assert.deepEqual(mod.readLedger(file, 'asks').rows, [ask()]);
	fs.appendFileSync(file, '{not json\n');
	const corrupt = mod.readLedger(file, 'asks');
	assert.equal(corrupt.ok, false, 'a corrupt line read as clean');
	assert.ok(corrupt.errors.length > 0);

	const { file: ledger, rows, archiveDir } = seed('ledger-roll-', 5);
	const opts = { file: ledger, kind: 'findings', archiveDir, keepRecent: 2, openEvRefs: ['EVT-0001'] };
	for (const keepRecent of [-1, 1.5, '2']) {
		const said = refusal(() => mod.rollupLedger({ ...opts, keepRecent }));
		assert.match(said, /keepRecent/, `keepRecent ${JSON.stringify(keepRecent)} was accepted`);
		assert.deepEqual(lines(ledger), rows);
	}
	assert.equal(refusal(() => mod.rollupLedger(opts)), '');
	for (const kept of [rows[0], rows[3], rows[4]]) assert.ok(lines(ledger).includes(kept), `a recent or open row left the ledger: ${kept}`);
	for (const old of [rows[1], rows[2]]) {
		assert.ok(!lines(ledger).includes(old), 'an old row stayed in the ledger');
		assert.ok(archived(archiveDir).includes(old), 'an old row is not in the archive');
	}
	assert.equal(mod.readLedger(ledger, 'findings').ok, true);

	// A commit that fails after the archive is written leaves both files as they were.
	for (const n of [6, 7]) mod.appendLedgerRow(ledger, 'findings', finding(n));
	const liveBefore = fs.readFileSync(ledger, 'utf8');
	const gzBefore = gzBytes(archiveDir);
	const realRename = fs.renameSync;
	let planted = 0;
	fs.renameSync = (from, to) => {
		if (path.basename(String(to)) === 'findings.jsonl') {
			planted++;
			throw Object.assign(new Error('EIO: rename failed in the test'), { code: 'EIO' });
		}
		return realRename(from, to);
	};
	syncBuiltinESMExports();
	let said;
	try {
		said = refusal(() => mod.rollupLedger(opts));
	} finally {
		fs.renameSync = realRename;
		syncBuiltinESMExports();
	}
	assert.ok(planted > 0, 'the ledger is not replaced with fs.renameSync');
	assert.notEqual(said, '', 'a failed commit was reported as done');
	assert.equal(fs.readFileSync(ledger, 'utf8'), liveBefore);
	assert.deepEqual(gzBytes(archiveDir), gzBefore, 'the previous archive was not restored');
	assert.equal(refusal(() => mod.rollupLedger(opts)), '');
	const all = [...lines(ledger), ...archived(archiveDir)];
	for (const row of [...rows, JSON.stringify(finding(6)), JSON.stringify(finding(7))]) assert.ok(all.includes(row), `a row was lost: ${row}`);
});

// why: catches a second rollup or totals run that duplicates archived rows or changes an aggregate
test('U4 repeat: ledger rollupLedger and build-totals run twice produce identical archive and row aggregates -> U4-S2', async () => {
	const mod = await load(LEDGER);
	const totals = await load(TOTALS);
	assert.equal(typeof mod.rollupLedger, 'function', 'ledger.mjs exports rollupLedger');
	assert.equal(typeof totals.computeTotals, 'function', 'build-totals.mjs exports computeTotals');

	const first = seed('ledger-same-a-', 6);
	const second = seed('ledger-same-b-', 6);
	for (const s of [first, second]) assert.equal(refusal(() => mod.rollupLedger({ file: s.file, kind: 'findings', archiveDir: s.archiveDir, keepRecent: 2 })), '');
	assert.equal(fs.readFileSync(first.file, 'utf8'), fs.readFileSync(second.file, 'utf8'));
	assert.deepEqual(gzBytes(first.archiveDir), gzBytes(second.archiveDir));
	assert.ok(archived(first.archiveDir).length > 0, 'nothing was archived');

	const live = fs.readFileSync(first.file, 'utf8');
	const gz = gzBytes(first.archiveDir);
	assert.equal(refusal(() => mod.rollupLedger({ file: first.file, kind: 'findings', archiveDir: first.archiveDir, keepRecent: 2 })), '');
	assert.equal(fs.readFileSync(first.file, 'utf8'), live, 'a second rollup changed the ledger');
	assert.deepEqual(gzBytes(first.archiveDir), gz, 'a second rollup changed the archive');

	const input = () => ({
		events: [{ kind: 'handback', at: TS, role: 'builder', unit: 'U4', evRef: 'EVT-0001', tokens: 100 }, { kind: 'unit-close', at: TS, unit: 'U4', evRef: 'EVT-0001' }],
		drift: { addedLines: 12, deletedLines: 3, codeAdded: 7, testAdded: 5, docAdded: 0, plannedCount: 2, expandedCount: 0, expandedFiles: [], driftClean: true },
		build: 'B6', ver: '2.0.0', evRef: 'EVT-0001', ts: TS, priorStreak: 3, l4: null,
	});
	assert.equal(JSON.stringify(totals.computeTotals(input())), JSON.stringify(totals.computeTotals(input())));
});

// why: catches a rollup accepting an unverified orphan .gz archive or failing uncleanly on corrupt archive state
test('U4 R1-F6 ledger.mjs rollupLedger refuses an orphan .gz archive without state hash and corrupt state JSON', async () => {
	const mod = await load(LEDGER);
	const { file, archiveDir } = seed('ledger-orphan-', 4);
	const opts = { file, kind: 'findings', archiveDir, keepRecent: 1 };
	assert.equal(refusal(() => mod.rollupLedger(opts)), '');
	mod.appendLedgerRow(file, 'findings', finding(5));
	const live = fs.readFileSync(file, 'utf8');
	const gzBefore = gzBytes(archiveDir);
	const statePath = `${file}.archive.json`;
	fs.rmSync(statePath);
	assert.match(refusal(() => mod.rollupLedger(opts)), /rollup refused[\s\S]*archive/i);
	assert.equal(fs.readFileSync(file, 'utf8'), live);
	assert.deepEqual(gzBytes(archiveDir), gzBefore);

	fs.writeFileSync(statePath, '{bad json\n');
	assert.match(refusal(() => mod.rollupLedger(opts)), /rollup refused[\s\S]*state/i);
	assert.equal(fs.readFileSync(file, 'utf8'), live);
});

// why: catches R6-F1 rollupLedger gluing rows when prior gz lacks a trailing LF and failing to preserve archive/state integrity on crash
// planted: {"file":"user/kit-tools/ledger.mjs","was":"const sep = old.length && old[old.length - 1] !== 10 ? Buffer.from('\\n') : Buffer.alloc(0);","to":"const sep = Buffer.alloc(0);"}
test('R6-F1 rollupLedger separates prior gz lacking trailing LF and keeps archive hash check fail-closed', async () => {
	const mod = await load(LEDGER);
	const dir = kitTemp.makeTemp('ledger-r6f1-');
	const file = path.join(dir, 'findings.jsonl');
	const archiveDir = path.join(dir, 'archive');
	fs.mkdirSync(archiveDir, { recursive: true });
	const priorGz = zlib.gzipSync(Buffer.from(JSON.stringify(finding(1))));
	priorGz[9] = 255;
	const gzPath = path.join(archiveDir, 'findings.jsonl.gz');
	fs.writeFileSync(gzPath, priorGz);
	fs.writeFileSync(`${file}.archive.json`, `${JSON.stringify({ sha256: crypto.createHash('sha256').update(priorGz).digest('hex') })}\n`);
	mod.appendLedgerRow(file, 'findings', finding(2));
	mod.appendLedgerRow(file, 'findings', finding(3));
	const res = mod.rollupLedger({ file, kind: 'findings', archiveDir, keepRecent: 1 });
	assert.equal(res.archived, 1);
	const lines = zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8').split('\n').filter(Boolean);
	assert.equal(lines.length, 2, `prior gz without trailing LF glued rows: ${lines.join(' | ')}`);
	assert.deepEqual(lines.map((l) => JSON.parse(l).id), ['F-1', 'F-2']);
});

// why: catches R6-F8 readLedger and rollupLedger accepting an unknown kind on an empty file and ledger check ignoring caps.ledgerMaxBytes
// planted: {"file":"user/kit-tools/ledger.mjs","was":"if (!Object.hasOwn(LEDGER_FILES, kind)) return { ok: false, lines: [], rows: [], errors: [`unknown ledger kind: ${kind}`] };","to":"if (false) return { ok: false, lines: [], rows: [], errors: [] };"}
test('R6-F8 readLedger and rollupLedger reject unknown kind on empty files and check enforces caps.ledgerMaxBytes', async () => {
	const mod = await load(LEDGER);
	const { spawnSync } = await import('node:child_process');
	const dir = kitTemp.makeTemp('ledger-r6f8-');
	const empty = path.join(dir, 'empty.jsonl');
	fs.writeFileSync(empty, '');
	const r = mod.readLedger(empty, 'bogus');
	assert.equal(r.ok, false, 'readLedger accepted unknown kind on empty file');
	assert.match(r.errors.join('\n'), /unknown ledger kind/i);
	assert.match(refusal(() => mod.rollupLedger({ file: empty, kind: 'bogus', archiveDir: path.join(dir, 'arch') })), /unknown ledger kind/i);
	const overDir = path.join(dir, 'over');
	fs.mkdirSync(overDir, { recursive: true });
	for (const name of Object.values(mod.LEDGER_FILES)) fs.writeFileSync(path.join(overDir, name), '');
	const bigLines = [];
	for (let i = 0; i < 400; i++) bigLines.push(JSON.stringify(finding(i)));
	fs.writeFileSync(path.join(overDir, 'findings.jsonl'), `${bigLines.join('\n')}\n`);
	assert.ok(fs.statSync(path.join(overDir, 'findings.jsonl')).size > 65536);
	const chk = spawnSync(process.execPath, [LEDGER, 'check', '--dir', overDir], { encoding: 'utf8' });
	assert.equal(chk.status, 1, `ledger check passed >65536B file: ${chk.stdout}${chk.stderr}`);
	assert.match(chk.stderr, /65536|ledgerMaxBytes|over/i);
});
