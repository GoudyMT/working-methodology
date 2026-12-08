#!/usr/bin/env node
// Design-audit telemetry (K402). A design audited alone, or as the plan step of a loop run, leaves one row so the
// owner can count audited designs. The row is one ASCII line of at most 512 bytes.
// check <file> holds a design before code: it needs a "Pre-Code Edge Checklist" of three items, and every format or
// grammar contract section stays under 100 lines.
// Usage: node design-audit.mjs log --mode solo|loop --item <id> --step <name> --outcome done|skipped|refused [--run <id>] | summary | check <file>
// Exit 0 one row appended under the git common folder (or summary printed, or the design passes), 1 corrupt log or a
// blocked design, 2 a usage error (nothing written).
import fs from 'node:fs';
import path from 'node:path';
import safeSpawn from './audits/safe-spawn.cjs';

const MODES = new Set(['solo', 'loop']);
const OUTCOMES = new Set(['done', 'skipped', 'refused']);
const MAX_FIELD = 64;
const LOG_FILE = 'kit-design-audit.jsonl';
const USAGE = 'usage: node design-audit.mjs log --mode solo|loop --item <id> --step <name> --outcome done|skipped|refused [--run <id>] | summary | check <file>';
const MODE = 'block';
const CONTRACT_CAP = 100;
const CHECKLIST_ITEMS = 3;
const MAX_DESIGN_BYTES = 1024 * 1024;
const CHECKLIST_HEADING = /^pre-code edge checklist\b/i;
const CONTRACT_HEADING = /^(?:format|grammar) contract\b/i;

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

// The sections of a Markdown text from "##" down, as { level, title, body }. A section ends at the next heading of its
// level or higher, and a "#" line inside a code fence is body text.
function sections(text) {
	const out = [];
	const open = [];
	let fence = '';
	for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
		const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
		if (mark && !fence) fence = mark[1];
		else if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = '';
		const head = !fence && !mark ? /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line) : null;
		while (head && open.length && open[open.length - 1].level >= head[1].length) open.pop();
		for (const s of open) s.body.push(line);
		if (head && head[1].length >= 2) {
			const s = { level: head[1].length, title: head[2].trim(), body: [] };
			open.push(s);
			out.push(s);
		}
	}
	return out;
}

// What stops a design from reaching code; an empty list when nothing does.
function designFaults(text) {
	const faults = [];
	const all = sections(text);
	const items = (s) => s.body.filter((l) => /^\s{0,3}(?:\d{1,2}[.)]|[-*+])\s+(?:\[[ xX]\]\s*)?\S/.test(l)).length;
	const lists = all.filter((s) => CHECKLIST_HEADING.test(s.title));
	if (lists.length === 0) faults.push('no "## Pre-Code Edge Checklist" section');
	else if (!lists.some((s) => items(s) >= CHECKLIST_ITEMS)) faults.push(`the Pre-Code Edge Checklist needs ${CHECKLIST_ITEMS} items`);
	for (const s of all.filter((x) => CONTRACT_HEADING.test(x.title))) {
		const size = s.body.join('\n').trim().split('\n').length;
		if (size >= CONTRACT_CAP) faults.push(`"${s.title}" is ${size} lines; a contract stays under ${CONTRACT_CAP}`);
	}
	return faults;
}

function checkCmd(rest) {
	if (rest.length !== 1 || rest[0].startsWith('-')) refuse();
	const file = path.resolve(rest[0]);
	const st = fs.lstatSync(file, { throwIfNoEntry: false });
	if (!st || !st.isFile() || st.size > MAX_DESIGN_BYTES) {
		console.error('design-audit: the design must be a plain file of at most 1 MB');
		process.exit(2);
	}
	const faults = designFaults(fs.readFileSync(file, 'utf8'));
	for (const f of faults) console.error(`design-audit: ${f}`);
	if (faults.length > 0 && MODE === 'block') process.exit(1);
	console.log(faults.length > 0 ? 'design-audit: the design has faults' : 'design-audit: the design passes');
}

function main(argv) {
	const [verb, ...rest] = argv;
	if (verb === 'summary') return summaryCmd(rest);
	if (verb === 'check') return checkCmd(rest);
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
