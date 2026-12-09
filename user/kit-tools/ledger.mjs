#!/usr/bin/env node
// Build 6 U4: the committed build ledgers, docs/ledger/{runs,findings,list-moves,asks}.jsonl. A row is one line of ASCII
// JSON of at most 512 bytes with an evRef, no host path and no secret. rollupLedger moves old rows into a .gz archive.
//   node user/kit-tools/ledger.mjs check [--dir <folder>]    every ledger reads clean (default docs/ledger)
// This module is installed with user/ only, so it imports nothing from the project folder.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const LEDGER_FILES = Object.freeze({ runs: 'runs.jsonl', findings: 'findings.jsonl', 'list-moves': 'list-moves.jsonl', asks: 'asks.jsonl' });
// Where a row's facts came from: an event row, a script's own measure, or a person's ruling.
export const PROVENANCES = Object.freeze(['event', 'script', 'owner']);
export const ROW_MAX_BYTES = 512;

const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const STAGES = ['plan', 'test-review', 'build', 'check', 'review', 'sweep', 'ci', 'gate', 'release', 'step6', 'closeout'];
const VERDICTS = ['confirmed', 'plausible', 'refuted', 'duplicate', 'deferred', 'accepted', 'fixed'];
// The runs fields that hold a number, or null when nothing measured it.
const RUN_NUMBERS = ['cleanChecksTotal', 'streak', 'repN', 'repUsd', 'repPct', 'hookP50', 'hookP95', 'contractFaults', 'kneeMaxPct', 'airbags', 'handoffs', 'singleFamilyRoots', 'redRejectedFp', 'add', 'del', 'codeAdd', 'testAdd', 'apiUsd', 'subEqUsd', 'tokTurn', 'callTurn', 'shChars', 'subHitPct', 'subCwTok', 'exp', 'l4'];
// The fields each kind must hold as non-empty text.
const REQUIRED = {
	runs: ['ver', 'build', 'ts', 'evRef'],
	findings: ['id', 'build', 'ts', 'evRef', 'stage', 'severity', 'verdict', 'rootId'],
	'list-moves': ['row', 'field', 'origin', 'source', 'time', 'evRef'],
	asks: ['id', 'build', 'ts', 'evRef', 'kind', 'askSha256', 'rootCause'],
};
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
const PRINTABLE = /^[\x20-\x7e]*$/;
const HOST_PATH = /(^|[^A-Za-z])[A-Za-z]:[\\/]|(^|[\s"'=(:,])\/(home|Users|root|tmp|var\/folders|mnt\/[a-z])\/|^\\\\[^\\]/;
// The secret shapes a ledger value is refused for. A short list: the commit and push scans hold the full one.
const SECRET = [
	/sk-(ant-|proj-|svcacct-)?[A-Za-z0-9_-]{20,}/,
	/\bgh[pousr]_[A-Za-z0-9]{30,}/,
	/\bgithub_pat_[A-Za-z0-9_]{50,}/,
	/\b[rs]k_(live|test)_[A-Za-z0-9]{16,}/,
	/\bxox[abposr]-[A-Za-z0-9-]{20,}/,
	/\bAIza[A-Za-z0-9_-]{35}/,
	/\bAKIA[0-9A-Z]{16}\b/,
	/\bnpm_[A-Za-z0-9]{36}\b/,
	/-----BEGIN [A-Z ]*PRIVATE KEY/,
	/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./,
];

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isTime = (v) => typeof v === 'string' && ISO.test(v) && Number.isFinite(Date.parse(v));
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

/**
 * Checks one row against its ledger's format.
 *
 * Args:
 *     kind: the ledger's file name without .jsonl
 *     row: the row object
 *
 * Returns:
 *     { ok, errors }; the errors name fields, never their values
 */
export function validateLedgerRow(kind, row) {
	if (!Object.hasOwn(LEDGER_FILES, kind)) return { ok: false, errors: [`${kind} is no ledger`] };
	if (!row || typeof row !== 'object' || Array.isArray(row)) return { ok: false, errors: ['the row is not an object'] };
	const errors = [];
	const need = (cond, what) => { if (!cond) errors.push(what); };
	for (const [key, value] of Object.entries(row)) {
		need(PRINTABLE.test(key), 'a field name is not printable ASCII');
		// Rows are flat: an inline list or object (a rep[] array) is refused.
		need(value === null || ['string', 'number', 'boolean'].includes(typeof value), `${key} is not a single value`);
		if (typeof value === 'number') need(Number.isFinite(value), `${key} is not a finite number`);
		if (typeof value !== 'string') continue;
		need(PRINTABLE.test(value), `${key} is not printable ASCII`);
		need(!HOST_PATH.test(value), `${key} holds a host path`);
		need(!SECRET.some((re) => re.test(value)), `${key} holds a secret shape`);
	}
	for (const key of REQUIRED[kind]) need(isText(row[key]), `${key} is missing`);
	const time = kind === 'list-moves' ? 'time' : 'ts';
	need(isTime(row[time]), `${time} is not an ISO-8601 time`);
	if (kind === 'runs') {
		need(typeof row.cleanRun === 'boolean', 'cleanRun is not true or false');
		for (const key of RUN_NUMBERS) need(row[key] === undefined || row[key] === null || typeof row[key] === 'number', `${key} is not a number`);
	} else if (kind === 'findings') {
		need(STAGES.includes(row.stage), 'stage is not a known stage');
		need(SEVERITIES.includes(row.severity), `severity is not ${SEVERITIES.join(', ')}`);
		need(VERDICTS.includes(row.verdict), 'verdict is not a known verdict');
		need(Number.isInteger(row.count) && row.count >= 1, 'count is not 1 or more');
	} else if (kind === 'asks') {
		need(typeof row.askSha256 === 'string' && /^[0-9a-f]{64}$/i.test(row.askSha256), 'askSha256 is not 64 hex characters');
		const cause = typeof row.rootCause === 'string' ? row.rootCause : '';
		need(cause.trim().length >= 20, 'rootCause is under 20 characters');
		// An echo of the ask is no cause.
		need(![cause, cause.trim()].some((t) => sha256(t) === String(row.askSha256).toLowerCase()), 'rootCause repeats the ask');
		if (['correction', 'ruling'].includes(row.kind)) need(isText(row.guardTarget), `a ${row.kind} row names no guardTarget`);
	}
	need(Buffer.byteLength(JSON.stringify(row)) <= ROW_MAX_BYTES, `the row is over ${ROW_MAX_BYTES} bytes`);
	return { ok: errors.length === 0, errors };
}

// The non-empty lines of a ledger text, a CR before the line break taken off.
const linesOf = (text) => text.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l !== '');

// One line as its row and its faults.
function readLine(kind, line, no) {
	let row;
	try { row = JSON.parse(line); } catch { return { row: null, errors: [`line ${no} is corrupt JSON`] }; }
	const errors = validateLedgerRow(kind, row).errors;
	if (Buffer.byteLength(line) > ROW_MAX_BYTES) errors.push(`the line is over ${ROW_MAX_BYTES} bytes`);
	return { row, errors: errors.map((e) => `line ${no}: ${e}`) };
}

function parseLedgerText(text, kind) {
	if (!Object.hasOwn(LEDGER_FILES, kind)) return { ok: false, lines: [], rows: [], errors: [`unknown ledger kind: ${kind}`] };
	const lines = linesOf(text);
	const rows = [];
	const errors = [];
	lines.forEach((line, i) => {
		const r = readLine(kind, line, i + 1);
		if (r.errors.length) errors.push(...r.errors);
		else rows.push(r.row);
	});
	return { ok: errors.length === 0, lines, rows, errors };
}

/**
 * Reads a ledger file.
 *
 * Args:
 *     file: the ledger's path
 *     kind: the ledger's file name without .jsonl
 *
 * Returns:
 *     { ok, rows, errors }; rows holds the clean rows only
 */
export function readLedger(file, kind) {
	let text;
	try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return { ok: false, rows: [], errors: [`cannot read the ledger: ${e.code || e.message}`] }; }
	const { ok, rows, errors } = parseLedgerText(text, kind);
	return { ok, rows, errors };
}

/** Appends one row; a row that fails its format throws and nothing is written. */
export function appendLedgerRow(file, kind, row) {
	const verdict = validateLedgerRow(kind, row);
	if (!verdict.ok) throw new Error(`ledger row refused: ${verdict.errors.join('; ')}`);
	let before = '';
	try { before = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
	fs.appendFileSync(file, `${before && !before.endsWith('\n') ? '\n' : ''}${JSON.stringify(row)}\n`);
}

const bytesAt = (file) => {
	try { return fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
};

// Puts a file back to the bytes it had, or removes one that was not there.
function putBack(file, bytes) {
	if (bytes === null) fs.rmSync(file, { force: true });
	else fs.writeFileSync(file, bytes);
}

/**
 * Moves the old rows of a ledger into <archiveDir>/<kind>.jsonl.gz. The newest keepRecent rows (file order) and the rows
 * of an open evRef stay. The archive's hash is kept beside the ledger, so a lost or changed archive stops the rollup.
 *
 * Args:
 *     file: the ledger's path
 *     kind: the ledger's file name without .jsonl
 *     archiveDir: the folder of the .gz archive
 *     keepRecent: how many of the newest rows stay
 *     openEvRefs: evRefs whose rows stay
 *
 * Returns:
 *     { ok: true, archived, kept }; any fault throws and leaves the ledger and the archive as they were
 */
export function rollupLedger({ file, kind, archiveDir, keepRecent = 10, openEvRefs = [] }) {
	if (!Number.isInteger(keepRecent) || keepRecent < 0) throw new Error('keepRecent must be a non-negative integer');
	let raw;
	try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { throw new Error(`rollup refused, cannot read the ledger: ${e.code || e.message}`); }
	const parsed = parseLedgerText(raw, kind);
	if (!parsed.ok) throw new Error(`rollup refused, the ledger is not clean: ${parsed.errors.join('; ')}`);
	const { lines, rows } = parsed;
	const name = `${LEDGER_FILES[kind]}.gz`;
	const gz = path.join(archiveDir, name);
	const state = `${file}.archive.json`;
	const prevGz = bytesAt(gz);
	const prevState = bytesAt(state);
	if (prevState !== null && prevGz === null) throw new Error(`rollup refused: the prior archive ${name} is missing`);
	if (prevGz !== null && prevState === null) throw new Error(`rollup refused: the archive ${name} has no hash state`);
	let old = Buffer.alloc(0);
	if (prevGz !== null) {
		try { old = zlib.gunzipSync(prevGz); } catch (e) { throw new Error(`rollup refused: the archive ${name} is corrupt: ${e.message}`); }
		let expectedHash = '';
		try {
			const meta = JSON.parse(prevState.toString('utf8'));
			expectedHash = meta && typeof meta.sha256 === 'string' ? meta.sha256 : '';
		} catch { /* handled below */ }
		if (!/^[0-9a-f]{64}$/i.test(expectedHash)) throw new Error(`rollup refused: the archive state for ${name} is corrupt`);
		if (expectedHash.toLowerCase() !== sha256(prevGz)) throw new Error(`rollup refused: the archive ${name} is not the one the last rollup wrote`);
	}
	const open = new Set(openEvRefs);
	const stays = lines.map((_, i) => i >= lines.length - keepRecent || open.has(rows[i].evRef));
	const moved = lines.filter((_, i) => !stays[i]);
	const kept = lines.filter((_, i) => stays[i]);
	if (moved.length === 0) return { ok: true, archived: 0, kept: kept.length };
	const sep = old.length && old[old.length - 1] !== 10 ? Buffer.from('\n') : Buffer.alloc(0);
	const packed = zlib.gzipSync(Buffer.concat([old, sep, Buffer.from(moved.map((l) => `${l}\n`).join(''))]));
	// The gzip header's system byte differs by platform; 255 (unknown) gives the same bytes everywhere.
	packed[9] = 255;
	const gzTmp = `${gz}.tmp`;
	const stateTmp = `${state}.tmp`;
	const tmp = `${file}.tmp`;
	fs.mkdirSync(archiveDir, { recursive: true });
	try {
		fs.writeFileSync(gzTmp, packed);
		fs.writeFileSync(stateTmp, `${JSON.stringify({ sha256: sha256(packed) })}\n`);
		fs.writeFileSync(tmp, kept.map((l) => `${l}\n`).join(''));
		fs.renameSync(gzTmp, gz);
		fs.renameSync(tmp, file);
		fs.renameSync(stateTmp, state);
	} catch (e) {
		for (const [f, b] of [[gz, prevGz], [state, prevState]]) {
			try { putBack(f, b); } catch { /* best-effort rollback */ }
		}
		for (const t of [gzTmp, stateTmp, tmp]) {
			try { fs.rmSync(t, { force: true }); } catch { /* ignore */ }
		}
		throw e;
	}
	return { ok: true, archived: moved.length, kept: kept.length };
}

function main(argv) {
	if (argv[0] !== 'check' || !(argv.length === 1 || (argv.length === 3 && argv[1] === '--dir'))) {
		process.stderr.write('usage: node user/kit-tools/ledger.mjs check [--dir <folder>]\n');
		return 2;
	}
	const dir = path.resolve(argv[2] ?? path.join('docs', 'ledger'));
	let maxBytes = 65536;
	try {
		const cfg = JSON.parse(fs.readFileSync(path.join(path.resolve(dir, '..', '..'), 'kit.config.json'), 'utf8'));
		if (Number.isInteger(cfg?.caps?.ledgerMaxBytes) && cfg.caps.ledgerMaxBytes > 0) maxBytes = cfg.caps.ledgerMaxBytes;
	} catch { /* default 65536 */ }
	let code = 0;
	for (const [kind, name] of Object.entries(LEDGER_FILES)) {
		const file = path.join(dir, name);
		const r = readLedger(file, kind);
		for (const e of r.errors) process.stderr.write(`ledger: ${name}: ${e}\n`);
		if (!r.ok) code = 1;
		try {
			const sz = fs.statSync(file).size;
			if (sz > maxBytes) {
				process.stderr.write(`ledger: ${name}: ${sz} bytes is over caps.ledgerMaxBytes (${maxBytes})\n`);
				code = 1;
			}
		} catch { /* unreadable file already reported by readLedger */ }
	}
	if (code === 0) process.stdout.write('ledger: the four ledgers read clean\n');
	return code;
}

const ranDirectly = () => {
	try { return fs.realpathSync.native(process.argv[1]) === fs.realpathSync.native(fileURLToPath(import.meta.url)); } catch { return false; }
};
if (ranDirectly()) process.exitCode = main(process.argv.slice(2));
