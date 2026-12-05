#!/usr/bin/env node
// The size band (rule:size-budgets): a plan's one approved size request, applied from measurement by script, so the
// arithmetic is never done by hand. Only for a project whose adapter row A12 names size budgets.
//
// It refuses only a MEASURED size past what is allowed: a band line's limit at approval plus its approved raise, or
// the current limit for any line the band does not list. The margin (10% of a line's growth since the plan's base) is
// headroom: written when it fits, dropped when it does not, never a reason to ask. A count (a number of files, not
// bytes) is raised or lowered exactly, with no margin.
//
// Files, all JSON objects keyed by budget line:
//   band:     { "base": {...}, "limit": {...}, "raise": {...}, "counts": ["<count line>", ...] }
//             base = the sizes when the request was asked; limit = the limits when it was approved; raise = the
//             approved raise per line (a line not listed may not grow past its limit). base and limit name every
//             line in limits, so the band is checked whole; counts names lines in limits
//   measured: this build's sizes (from the project's own size checks, on a build that measures the same every time)
//   limits:   the limits in force now
//
// Usage: node size-band.mjs apply|final --band <file> --measured <file> --limits <file>
//          [--baseline <line>=<n>]... [--raise <line>=<n>]...
//   apply  after the work grows a line; final  the PR's end check (lowers padding back to size + margin).
//   --baseline replaces a line's base size; --raise adds to a line's approved raise (flags on one line add up).
//   A raise flag may not take a line past 24KB (24,576 B); past 22KB (22,528 B) it is allowed with a warning.
//   The band file must sit inside the repo (or beside the limits file): a path that leaves it by ../, an outside
//   absolute path, a link or a sibling folder is refused (exit 2), as is a file that is missing or not a JSON object.
//   Prints the new limits as JSON on its last line (exit 0), or each refusal with the number to re-request (exit 1).
//   The project writes the new limits into its own check files (A12 names them), in their own chore: commit.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MARGIN = 0.1;
const SOFT_CAP = 22 * 1024;
const HARD_CAP = 24 * 1024;
const WHOLE_TEXT = /^\d+$/;

const args = process.argv.slice(2);
const mode = args[0];
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const bytes = (n) => `${n.toLocaleString('en-US')} B`;
let countLines = new Set();
const unit = (line, n) => (countLines.has(line) ? `${n.toLocaleString('en-US')} files` : bytes(n));

// One band, measured or limits file: refused with its name and the reason when it cannot be read as a JSON object.
function load(flag, label) {
	const file = opt(flag);
	let text;
	try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new Error(`the ${label} file ${file} cannot be read (${e.code || 'unreadable'})`); }
	let value;
	try { value = JSON.parse(text); } catch { throw new Error(`the ${label} file ${file} is not valid JSON`); }
	if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`the ${label} file ${file} is not a JSON object`);
	return value;
}

// Every `<flag> line=N` in argv as [line, N], N a strict unsigned decimal (no sign, point, exponent, hex or space).
// Reads argv, never changes it; a bad one throws.
function flagPairs(argv, flag) {
	const pairs = [];
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] !== flag) continue;
		const value = argv[i + 1];
		const m = typeof value === 'string' ? /^([^=]+)=(.*)$/.exec(value) : null;
		if (!m) throw new Error(`${flag} needs line=N, got ${JSON.stringify(value ?? null)}`);
		if (!WHOLE_TEXT.test(m[2]) || !Number.isSafeInteger(Number(m[2]))) throw new Error(`${flag} ${m[1]}=${m[2]}: ${JSON.stringify(m[2])} is not a whole number`);
		pairs.push([m[1], Number(m[2])]);
	}
	return pairs;
}

// Sequential --raise flags add up per line: --raise page=1500 --raise page=1000 is { page: 2500 }.
export function parseRaiseFlags(argv) {
	const total = Object.create(null);
	for (const [line, n] of flagPairs(argv, '--raise')) total[line] = (total[line] ?? 0) + n;
	return total;
}

// True when bandPath, taken from root, stays inside root: by its spelling, through every link on the way, and by its
// real location (a sibling folder that merely starts with root's name is outside). Never throws.
export function isBandContained(bandPath, root) {
	try {
		if (typeof bandPath !== 'string' || bandPath === '' || typeof root !== 'string' || root === '') return false;
		const rootAbs = path.resolve(root);
		const inside = (base, p) => { const rel = path.relative(base, p); return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel); };
		const target = path.resolve(rootAbs, bandPath);
		if (!inside(rootAbs, target)) return false;
		const rootReal = fs.realpathSync.native(rootAbs);
		let here = rootAbs;
		let reached = rootAbs;
		let complete = true;
		for (const segment of path.relative(rootAbs, target).split(path.sep)) {
			here = path.join(here, segment);
			let st;
			try { st = fs.lstatSync(here); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') { complete = false; break; } return false; }
			if (st.isSymbolicLink() && !inside(rootReal, fs.realpathSync.native(here))) return false;
			reached = here;
		}
		const real = fs.realpathSync.native(reached);
		return complete ? inside(rootReal, real) : (real === rootReal || inside(rootReal, real));
	} catch {
		return false;
	}
}

// The folders a band file may sit in: the working folder (the repo root, where the project runs this) and the limits
// file's folder.
function bandRoots() {
	return [process.cwd(), path.dirname(path.resolve(opt('--limits')))];
}

function main() {
	if ((mode !== 'apply' && mode !== 'final') || !opt('--band') || !opt('--measured') || !opt('--limits')) {
		console.log('Usage: node size-band.mjs apply|final --band <file> --measured <file> --limits <file> [--baseline line=N] [--raise line=N]');
		return 2;
	}
	let band, measured, limits, baseline, flagRaise;
	try {
		baseline = flagPairs(args, '--baseline');
		flagRaise = parseRaiseFlags(args);
		const bandFile = path.resolve(opt('--band'));
		if (!bandRoots().some((root) => isBandContained(bandFile, root))) throw new Error(`the band file ${opt('--band')} is not inside the repo`);
		band = load('--band', 'band');
		measured = load('--measured', 'measured');
		limits = load('--limits', 'limits');
	} catch (e) {
		console.log(`SIZE BAND: ${e.message}. Nothing written.`);
		return 2;
	}
	const counts = new Set(band.counts || []);
	countLines = counts;
	const base = { ...band.base };
	const raise = { ...band.raise };
	// Every number the arithmetic reads must be a whole, non-negative number, or a limit could be written from a
	// string or a missing value. A band read wrong would let a limit rise past what was approved.
	const whole = (n) => Number.isInteger(n) && n >= 0;
	const wrong = [];
	for (const line of Object.keys(limits)) {
		if (!whole(limits[line])) wrong.push(`limits.${line}`);
		if (!whole(band.base?.[line])) wrong.push(`base.${line}`);
		if (!whole(band.limit?.[line])) wrong.push(`limit.${line}`);
	}
	for (const [line, n] of Object.entries(raise)) if (!whole(n) || !(line in limits)) wrong.push(`raise.${line}`);
	if (band.raise !== undefined && (band.raise === null || typeof band.raise !== 'object' || Array.isArray(band.raise))) wrong.push('raise');
	for (const line of counts) if (!(line in limits)) wrong.push(`counts.${line}`);
	for (const [line, n] of baseline) { if (line in limits) base[line] = n; else wrong.push(`--baseline ${line}`); }
	for (const [line, n] of Object.entries(flagRaise)) { if (line in limits) raise[line] = (raise[line] ?? 0) + n; else wrong.push(`--raise ${line}`); }
	if (wrong.length) {
		console.log(`SIZE BAND: the band or the limits cannot be read as whole numbers: ${wrong.join(', ')}. Nothing written.`);
		return 2;
	}
	const next = { ...limits };
	const refusals = [];
	const warnings = [];
	// A raise asked for on the command line may not take a line past the caps, whatever was measured.
	for (const line of Object.keys(flagRaise)) {
		if (counts.has(line)) continue;
		const ceiling = band.limit[line] + raise[line];
		if (ceiling > HARD_CAP) refusals.push(`${line}: a raise to ${bytes(ceiling)} is past the 24KB (${bytes(HARD_CAP)}) hard cap - trim instead, or ask the owner`);
		else if (ceiling > SOFT_CAP) warnings.push(`${line}: a raise to ${bytes(ceiling)} is past the 22KB (${bytes(SOFT_CAP)}) soft cap; the 24KB (${bytes(HARD_CAP)}) hard cap still holds`);
	}
	for (const line of Object.keys(measured)) if (!(line in limits)) refusals.push(`${line}: no limit for this line - add it to the limits (a new budget is the owner's call)`);
	for (const line of Object.keys(limits)) {
		const size = measured[line];
		if (!Number.isInteger(size) || size < 0) { refusals.push(`${line}: no measured size`); continue; }
		const listed = (raise[line] ?? 0) > 0;
		const margin = counts.has(line) ? 0 : Math.ceil(Math.max(0, size - base[line]) * MARGIN);
		if (mode === 'apply') {
			const allowed = listed ? band.limit[line] + raise[line] : limits[line];
			if (size > allowed) {
				// The whole raise to re-request over the limit at approval, margin included, rounded up to 10 B.
				const ask = counts.has(line) ? size - band.limit[line] : Math.ceil((size + margin - band.limit[line]) / 10) * 10;
				refusals.push(`${line}: measured ${bytes(size)}, allowed ${bytes(allowed)} - trim first (steps 1-2), then re-request a raise of ${ask} over the limit at approval (approved: ${raise[line] ?? 0})`);
				continue;
			}
			if (listed) next[line] = Math.max(limits[line], Math.min(size + margin, allowed));
		} else {
			if (size > limits[line]) { refusals.push(`${line}: measured ${bytes(size)}, over its limit ${bytes(limits[line])} - back to the trim pass`); continue; }
			if (listed && limits[line] - size > margin) next[line] = size + margin;
		}
	}
	if (refusals.length) {
		console.log(`SIZE BAND ${mode.toUpperCase()}: refused, nothing to write.`);
		for (const r of refusals) console.log(`    ${r}`);
		return 1;
	}
	for (const w of warnings) console.log(`SIZE BAND: ${w}`);
	for (const line of Object.keys(next)) if (next[line] !== limits[line]) console.log(`    ${line}: ${unit(line, limits[line])} -> ${unit(line, next[line])} (measured ${unit(line, measured[line])})`);
	console.log(JSON.stringify({ limits: next }));
	return 0;
}

// Run as a command, never when imported: an import must not run main() or set the exit code.
function isMain() {
	try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}
if (isMain()) process.exitCode = main();
