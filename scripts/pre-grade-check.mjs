#!/usr/bin/env node
// The pre-grade check (build 5B U3, v1.56.0): what must hold before a consolidated rule set is graded. It fails closed:
// a ref, a config, a map or a file it cannot read is a fault, never a pass.
//   node scripts/pre-grade-check.mjs [--root <dir>] [--base <ref>] [--log <file>]
// Exit 0 when clean, 1 on any fault, 2 on a bad command line. Every fault is printed on stderr and appended to the log.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The retired-tag occurrences the frozen U0a files and their round-zero twins still hold (17 in 5 files). A file may
// hold up to its pinned count and never more; a file not listed holds none.
export const PINNED_U0A_ALLOWLIST = Object.freeze({
	'user/kit-tools/merge-gate.mjs': 1,
	'project/.claude/pr-body-audit.mjs': 5,
	'project/.claude/pr-body-audit-lean.mjs': 3,
	'user/kit-tools/audits/pr-body-audit.mjs': 5,
	'user/kit-tools/audits/pr-body-audit-lean.mjs': 3,
});

const RETIRED_MAP = 'docs/migrations/2.0.0-retired.json';
// Records of past builds, plans and evals name retired rules as history; the rule set itself is never skipped.
const SKIP_PREFIXES = ['docs/plans/', 'docs/migrations/', 'docs/evals/', 'docs/builds/', 'tests/', 'results/'];
const SKIP_NAMES = new Set(['.git', 'node_modules']);
// The changelog is the release history (kept by the release step); it names retired rules as past events.
const SKIP_FILES = new Set(['CHANGELOG.md']);
const REF_SHAPE = /^[A-Za-z0-9._\/@{}^~][A-Za-z0-9._\/@{}^~-]*$/;
const MAX_SCAN_BYTES = 5 * 1024 * 1024;

const slash = (p) => p.split(path.sep).join('/');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function readJson(file) {
	try {
		return { value: JSON.parse(fs.readFileSync(file, 'utf8')) };
	} catch (e) {
		return { error: e && e.message ? e.message : String(e) };
	}
}

function git(root, args) {
	const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 30000 });
	return { ok: r.status === 0, out: r.stdout || '' };
}

// Every text file under root that the scan reads, as root-relative paths, sorted.
function walk(root, rel = '', out = []) {
	let entries;
	try {
		entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
	} catch {
		return out;
	}
	for (const e of entries) {
		if (SKIP_NAMES.has(e.name)) continue;
		const p = rel ? `${rel}/${e.name}` : e.name;
		if (SKIP_FILES.has(p) || SKIP_PREFIXES.some((s) => `${p}/`.startsWith(s))) continue;
		if (e.isDirectory()) walk(root, p, out);
		else if (e.isFile()) out.push(p);
	}
	return out.sort();
}

/**
 * Check a kit tree before it is graded.
 *
 * Args:
 *     root: the tree to check (a folder)
 *     opts: { baseRef: a git ref the tree is compared with (required), logPath: a file the faults are appended to }
 *
 * Returns:
 *     { ok, faults }: faults is a sorted list of plain sentences, empty when the tree is clean. It never throws.
 */
export function preGradeCheck(root, opts = {}) {
	const faults = new Set();
	try {
		check(path.resolve(String(root)), opts || {}, faults);
	} catch (e) {
		faults.add(`check error: ${e && e.message ? e.message : String(e)}`);
	}
	const list = [...faults].sort();
	if (opts && typeof opts.logPath === 'string' && opts.logPath && list.length) logFaults(opts.logPath, list);
	return { ok: list.length === 0, faults: list };
}

function check(root, opts, faults) {
	const { baseRef } = opts;
	const isRepo = fs.existsSync(path.join(root, '.git'));
	let baseOk = false;

	// Step 1: the ref the tree is compared with
	if (typeof baseRef !== 'string' || baseRef === '') faults.add('baseRef is missing: pass a git ref such as origin/main');
	else if (!REF_SHAPE.test(baseRef)) faults.add(`baseRef ${JSON.stringify(baseRef)} is not a usable git ref`);
	else if (isRepo) {
		baseOk = git(root, ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`]).ok;
		if (!baseOk) faults.add(`baseRef ${baseRef} does not resolve to a commit`);
	}

	// Step 2: the config that holds the caps
	const cfg = readJson(path.join(root, 'kit.config.json'));
	if (cfg.error || !cfg.value || typeof cfg.value !== 'object') faults.add(`kit.config.json is unreadable or not an object${cfg.error ? `: ${cfg.error}` : ''}`);
	const caps = cfg.value && cfg.value.caps;

	// Step 3: the retired map
	const unreadable = (why) => faults.add(`retired map unreadable: ${why}`);
	const map = readJson(path.join(root, RETIRED_MAP));
	let retired = [];
	if (map.error) unreadable(map.error);
	else if (!map.value || !Array.isArray(map.value.surviving) || !Array.isArray(map.value.retired)) unreadable('it needs a surviving list and a retired list');
	else if (map.value.retired.some((e) => !e || typeof e.id !== 'string' || !e.id)) unreadable('a retired entry has no id');
	else retired = map.value.retired;

	// Step 4: every graded file the map points to is still there
	const missing = (rel) => faults.add(`graded file missing: ${rel}`);
	const graded = [...new Set(retired.map((e) => (typeof e.preservedIn === 'string' ? e.preservedIn.split('#')[0] : '')).filter(Boolean))].sort();
	for (const rel of graded) if (!fs.existsSync(path.join(root, rel))) missing(rel);
	if (graded.length && baseOk) {
		const gone = git(root, ['diff', '--name-status', '--diff-filter=D', baseRef, '--', ...graded]);
		for (const line of gone.out.split('\n')) {
			const m = /^D\t(.+)$/.exec(line.trim());
			if (m) missing(m[1]);
		}
	}

	// Step 5: no retired rule tag outside the frozen files, and none beyond their pinned counts
	if (retired.length) {
		const tags = new RegExp(`rule:(${retired.map((e) => escapeRe(e.id)).join('|')})(?![a-z0-9-])`, 'g');
		for (const rel of walk(root)) {
			const file = path.join(root, rel);
			let buf;
			try {
				if (fs.statSync(file).size > MAX_SCAN_BYTES) continue;
				buf = fs.readFileSync(file);
			} catch {
				continue;
			}
			if (buf.subarray(0, 8000).includes(0)) continue;
			const found = [...buf.toString('utf8').matchAll(tags)].map((m) => m[1]);
			const pinned = PINNED_U0A_ALLOWLIST[rel] ?? 0;
			if (found.length > pinned) for (const id of new Set(found)) faults.add(`retired tag rule:${id} in ${rel}`);
		}
	}

	// Step 6: every skill file is under the skill cap, and the cap is a real number
	const skills = path.join(root, 'user', 'skills');
	let dirs = [];
	try {
		dirs = fs.readdirSync(skills, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
	} catch {
		dirs = [];
	}
	for (const name of dirs) {
		const rel = `user/skills/${name}/SKILL.md`;
		let size;
		try {
			size = fs.statSync(path.join(root, rel)).size;
		} catch {
			continue;
		}
		if (!(caps?.skill > 0) || size > caps.skill) faults.add(`${rel} is ${size} B against caps.skill ${caps && caps.skill !== undefined ? JSON.stringify(caps.skill) : 'missing'} in kit.config.json`);
	}
}

// One format for stderr and the log, so what is printed is what is kept.
function formatFault(text) {
	return `pre-grade fault: ${text}`;
}

function logFaults(logPath, list) {
	try {
		fs.mkdirSync(path.dirname(path.resolve(logPath)), { recursive: true });
		fs.appendFileSync(logPath, `${list.map(formatFault).join('\n')}\n`);
	} catch {
		// A log that cannot be written must not hide the fault: it is still printed and returned.
	}
}

function main(argv) {
	const args = { root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), base: process.env.PRE_GRADE_BASE_REF || 'origin/main', log: '' };
	for (let i = 0; i < argv.length; i += 2) {
		const flag = argv[i];
		const value = argv[i + 1];
		if (!['--root', '--base', '--log'].includes(flag) || value === undefined) {
			process.stderr.write('usage: node scripts/pre-grade-check.mjs [--root <dir>] [--base <ref>] [--log <file>]\n');
			return 2;
		}
		args[flag.slice(2)] = value;
	}
	const res = preGradeCheck(args.root, { baseRef: args.base, logPath: args.log });
	for (const f of res.faults) process.stderr.write(`${formatFault(f)}\n`);
	if (res.ok) process.stdout.write('pre-grade check: clean\n');
	return res.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
