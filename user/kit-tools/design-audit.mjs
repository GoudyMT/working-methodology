#!/usr/bin/env node
// Design-audit telemetry (K402). A design audited alone, or as the plan step of a loop run, leaves one row so the
// owner can count audited designs. The row is one ASCII line of at most 512 bytes.
// Usage: node design-audit.mjs log --mode solo|loop --item <id> --step <name> --outcome done|skipped|refused [--run <id>] | summary
// Exit 0 one row appended under the git common folder (or summary printed), 1 corrupt log, 2 a usage error (nothing written).
import fs from 'node:fs';
import path from 'node:path';
import safeSpawn from './audits/safe-spawn.cjs';

const MODES = new Set(['solo', 'loop']);
const OUTCOMES = new Set(['done', 'skipped', 'refused']);
const MAX_FIELD = 64;
const LOG_FILE = 'kit-design-audit.jsonl';
const USAGE = 'usage: node design-audit.mjs log --mode solo|loop --item <id> --step <name> --outcome done|skipped|refused [--run <id>] | summary';

function refuse() {
	console.error(USAGE);
	process.exit(2);
}

function field(value) {
	return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_FIELD && /^[\x20-\x7e]+$/.test(value);
}

function flags(argv) {
	const out = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith('--')) return null;
		const key = a.slice(2);
		const val = argv[i + 1];
		if (!key || val === undefined || val.startsWith('--')) return null;
		if (Object.hasOwn(out, key)) return null;
		out[key] = val;
		i++;
	}
	return out;
}

function commonDirOf() {
	const where = safeSpawn.gitRead(process.cwd(), ['rev-parse', '--git-common-dir'], { encoding: 'utf8' });
	if (where.status !== 0 || !where.stdout.trim()) refuse();
	return path.resolve(process.cwd(), where.stdout.trim());
}

function summaryCmd(rest) {
	if (rest.length > 0) refuse();
	const commonDir = commonDirOf();
	const file = path.join(commonDir, LOG_FILE);
	const counts = { total: 0, solo: 0, loop: 0, done: 0, skipped: 0, refused: 0 };
	const st = fs.lstatSync(file, { throwIfNoEntry: false });
	if (!st) {
		process.stdout.write(`${JSON.stringify(counts)}\n`);
		return;
	}
	if (st.isSymbolicLink() || !st.isFile()) {
		console.error(`design-audit: ${LOG_FILE} is not a plain file`);
		process.exit(1);
	}
	let raw;
	try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
		console.error(`design-audit: cannot read ${LOG_FILE}: ${e.message}`);
		process.exit(1);
	}
	const lines = raw.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line) continue;
		let row;
		try { row = JSON.parse(line); } catch {
			console.error(`design-audit: corrupt JSON at line ${i + 1} of ${LOG_FILE}`);
			process.exit(1);
		}
		if (!row || typeof row !== 'object' || Array.isArray(row) || row.kind !== 'design-audit'
			|| !MODES.has(row.mode) || !OUTCOMES.has(row.outcome)
			|| !field(row.item) || !field(row.step)
			|| (row.mode === 'loop' ? !field(row.run) : row.run !== null)) {
			console.error(`design-audit: invalid row at line ${i + 1} of ${LOG_FILE}`);
			process.exit(1);
		}
		counts.total++;
		counts[row.mode]++;
		counts[row.outcome]++;
	}
	process.stdout.write(`${JSON.stringify(counts)}\n`);
}

function main(argv) {
	const [verb, ...rest] = argv;
	if (verb === 'summary') return summaryCmd(rest);
	if (verb !== 'log') refuse();
	const opt = flags(rest);
	if (!opt) refuse();
	const known = new Set(['mode', 'item', 'step', 'outcome', 'run']);
	if (Object.keys(opt).some((k) => !known.has(k))) refuse();
	if (!MODES.has(opt.mode) || !OUTCOMES.has(opt.outcome) || !field(opt.item) || !field(opt.step)) refuse();
	if (opt.mode === 'loop' && !field(opt.run)) refuse();
	if (opt.mode === 'solo' && opt.run !== undefined) refuse();
	const commonDir = commonDirOf();
	const row = {
		at: new Date().toISOString(),
		kind: 'design-audit',
		mode: opt.mode,
		item: opt.item,
		step: opt.step,
		outcome: opt.outcome,
		run: opt.mode === 'loop' ? opt.run : null,
	};
	const line = JSON.stringify(row);
	if (Buffer.byteLength(line) > 512 || !/^[\x20-\x7e]+$/.test(line)) refuse();
	const file = path.join(commonDir, LOG_FILE);
	const st = fs.lstatSync(file, { throwIfNoEntry: false });
	if (st && (st.isSymbolicLink() || !st.isFile())) {
		console.error(`design-audit: ${LOG_FILE} is not a plain file`);
		process.exit(1);
	}
	fs.appendFileSync(file, `${line}\n`);
}

main(process.argv.slice(2));
