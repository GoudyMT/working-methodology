#!/usr/bin/env node
// Build 6 U4: the one runs.jsonl row a build closes with, summed from <git common>/kit-events.jsonl and the plan drift.
//   node user/kit-tools/build-totals.mjs --events <kit-events.jsonl> [--evref <id>] [--build <b>] [--ver <v>] [--json]
// A refused or corrupt source throws; the CLI names it on stderr and exits 1.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROW_MAX_BYTES, validateLedgerRow } from './ledger.mjs';

const SOURCE = 'kit-events.jsonl';
// The shadow telemetry files are refused by name: their numbers are not build facts.
const SHADOW_FILES = ['triage-spans.jsonl', 'b5b-shadow.jsonl'];
// The event kinds that show a build step ran.
const STEP_KINDS = ['spawn', 'handback', 'unit-close', 'round', 'static', 'verify', 'gate', 'phase-handoff'];
// The two conditions of cleanRun: a step ran, and the plan did not widen.
const CLEAN_CHECKS = 2;

function sumRows(rows) {
	const out = Object.create(null);
	for (const row of rows) {
		if (!row) continue;
		for (const [key, value] of Object.entries(row)) if (Number.isFinite(value)) out[key] = (out[key] || 0) + value;
	}
	return out;
}

/** The finite number fields of the rows of one evRef, summed into an object with no prototype. */
export function sumByEvRef(events, evRef) {
	return sumRows(events.filter((row) => row && row.evRef === evRef));
}

function readEvents(file) {
	const full = path.resolve(file);
	let real;
	try { real = fs.realpathSync.native(full); } catch (e) { throw new Error(`build-totals: cannot read the events file: ${e.code || e.message}`); }
	for (const name of [path.basename(full), path.basename(real)]) {
		if (SHADOW_FILES.includes(name)) throw new Error(`build-totals: ${name} is a shadow file and is never read`);
	}
	if (path.basename(full) !== SOURCE || path.basename(real) !== SOURCE) throw new Error(`build-totals: the only source is ${SOURCE}`);
	const rows = [];
	fs.readFileSync(real, 'utf8').split('\n').forEach((line, i) => {
		if (!line.trim()) return;
		let row = null;
		try { row = JSON.parse(line); } catch { /* refused below */ }
		if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`build-totals: ${SOURCE} line ${i + 1} is corrupt JSON`);
		rows.push(row);
	});
	return rows;
}

const numbers = (rows, key) => rows.map((r) => r[key]).filter(Number.isFinite);
const round = (n) => Math.round(n * 100) / 100;
// A measure no row carries is null, never a made-up zero.
const mean = (rows, key) => {
	const list = numbers(rows, key);
	return list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null;
};
const percentile = (list, p) => {
	const sorted = [...list].sort((a, b) => a - b);
	return sorted.length ? round(sorted[Math.ceil((p / 100) * sorted.length) - 1]) : null;
};

/**
 * The runs.jsonl row of one build.
 *
 * Args:
 *     events: the event rows, or leave out and name eventsFile
 *     eventsFile: the path of kit-events.jsonl
 *     drift: measurePlanDrift's result; left out, only the fence-expand rows are read
 *     build, ver, evRef, ts: the row's own names
 *     priorStreak: the clean runs in a row before this one
 *     l4: null on a Quick or Small build
 *
 * Returns:
 *     the row, which passes the runs ledger's format; else a throw
 */
export function computeTotals({ events, eventsFile, drift, build, ver, evRef, ts, priorStreak, since, l4 = null }) {
	const all = events === undefined ? readEvents(eventsFile) : events;
	if (!Array.isArray(all)) throw new Error('build-totals: the events are not a list');
	const sinceAt = typeof since === 'string' && since !== '' ? since : null;
	const inScope = (r) => r && (r.evRef === evRef || r.evRef === undefined) && (sinceAt === null || (typeof r.at === 'string' && r.at >= sinceAt));
	const rows = all.filter(inScope);
	const sum = sumRows(rows);
	const ofKind = (kind) => rows.filter((r) => r.kind === kind);
	const expanded = new Set(rows.filter((r) => r.kind === 'fence-expand').map((r) => String(r.file || '(unnamed)')));
	const stepEvents = rows.filter((r) => STEP_KINDS.includes(r.kind)).length;
	const driftClean = drift ? drift.driftClean === true : expanded.size === 0;
	const cleanRun = stepEvents > 0 && driftClean === true;
	const prior = Number.isInteger(priorStreak) && priorStreak > 0 ? priorStreak : 0;
	const knee = numbers(ofKind('ctx-knee'), 'pct');
	const auth = rows.map((r) => r.auth).filter((a) => typeof a === 'string').pop();
	const row = {
		ver, build, ts, evRef, cleanRun, cleanChecksTotal: CLEAN_CHECKS, streak: cleanRun ? prior + 1 : 0,
		repN: sum.repN || 0, repUsd: round(sum.repUsd || 0), repPct: mean(rows, 'repPct'),
		hookP50: percentile(numbers(ofKind('hook'), 'ms'), 50), hookP95: percentile(numbers(ofKind('hook'), 'ms'), 95),
		contractFaults: ofKind('contract').length, stage: 'closeout', kneeMaxPct: knee.length ? Math.max(...knee) : null,
		airbags: ofKind('auto-compact-airbag').length, handoffs: ofKind('phase-handoff').length,
		singleFamilyRoots: sum.singleFamilyRoots || 0, redRejectedFp: sum.redRejectedFp || 0,
		add: drift ? drift.addedLines : null, del: drift ? drift.deletedLines : null,
		codeAdd: drift ? drift.codeAdded : null, testAdd: drift ? drift.testAdded : null,
		auth: auth ?? null, apiUsd: round(sum.apiUsd || 0), subEqUsd: round(sum.subEqUsd || 0),
		tokTurn: mean(rows, 'tokTurn'), callTurn: mean(rows, 'callTurn'), shChars: mean(rows, 'shChars'),
		subHitPct: mean(rows, 'subHitPct'), subCwTok: mean(rows, 'subCwTok'),
		exp: drift ? drift.expandedCount : expanded.size, l4,
	};
	if (Buffer.byteLength(JSON.stringify(row)) > ROW_MAX_BYTES) {
		for (const k of Object.keys(row)) if (row[k] === null) delete row[k];
	}
	const verdict = validateLedgerRow('runs', row);
	if (!verdict.ok) throw new Error(`build-totals: the row is refused: ${verdict.errors.join('; ')}`);
	return row;
}

function main(argv) {
	const opt = {};
	let json = false;
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--json') json = true;
		else if (['--events', '--evref', '--build', '--ver'].includes(argv[i]) && argv[i + 1] !== undefined) opt[argv[i].slice(2)] = argv[++i];
		else opt.bad = true;
	}
	if (opt.bad || !opt.events) {
		process.stderr.write('usage: node user/kit-tools/build-totals.mjs --events <kit-events.jsonl> [--evref <id>] [--build <b>] [--ver <v>] [--json]\n');
		return 2;
	}
	try {
		const events = readEvents(opt.events);
		const last = [...events].reverse().find((r) => typeof r.evRef === 'string');
		const at = events.length ? events[events.length - 1].at : undefined;
		const row = computeTotals({ events, build: opt.build ?? 'unnamed', ver: opt.ver ?? 'unversioned', evRef: opt.evref ?? (last ? last.evRef : 'none'), ts: at ?? new Date().toISOString() });
		process.stdout.write(json ? `${JSON.stringify(row)}\n` : `build-totals: ${row.build} ${row.evRef} cleanRun ${row.cleanRun}, ${row.exp} file(s) added to the plan\n`);
		return 0;
	} catch (e) {
		process.stderr.write(`${e.message}\n`);
		return 1;
	}
}

const ranDirectly = () => {
	try { return fs.realpathSync.native(process.argv[1]) === fs.realpathSync.native(fileURLToPath(import.meta.url)); } catch { return false; }
};
if (ranDirectly()) process.exitCode = main(process.argv.slice(2));
