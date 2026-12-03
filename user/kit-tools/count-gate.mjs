#!/usr/bin/env node
// The count gate (U20) and the reader and git helpers unit-check.mjs shares with it. The test: commits in a range add as
// many tests to the unit's test files as the locked row's Tests cell has lines, each file counted from the first red
// commit's parent to the last red commit. kit.config.json's countCommand counts instead: run in the repo root on each
// file's copy at those two commits, which is written to a temp folder under the file's own name.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import safeSpawn from './audits/safe-spawn.cjs';
import kitTemp from './kit-temp.cjs';
import { unitGate } from './plan-check.mjs';
import { codeLines } from './test-contract.mjs';

const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec']);
// A test( or it( call in code (group 1: the char before it; t.test( is no test).
const TEST_CALL = /(^|[^\w.$])(test|it)\(/gm;
const NAME = /\s*(['"`])((?:\\.|(?!\1).)*)\1/y;
export const BLANK = /^\s*(\/\/|$)/;

// A test file: in a test, tests, __tests__ or spec folder, or named *.test.* or *.spec.*.
export const isTestFile = (rel) => {
	const parts = rel.split('/');
	return parts.slice(0, -1).some((d) => TEST_DIRS.has(d)) || /\.(test|spec)\./.test(parts[parts.length - 1]);
};

export const gitRun = (repo, args, opts = {}) => safeSpawn.gitRead(repo, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
export function gitOut(repo, args) {
	const r = gitRun(repo, args);
	if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${String(r.stderr).trim()}`);
	return r.stdout;
}
export const gitShow = (repo, rev, file) => {
	const r = gitRun(repo, ['show', `${rev}:${file}`]);
	return r.status === 0 ? r.stdout : null;
};

// The line where the test( call at code[at], column col, closes. code is the file's lines with strings, comments and
// regex literals blanked, so a bracket in any of them never moves the depth.
function closeOf(code, at, col) {
	let depth = 0;
	for (let k = at; k < code.length; k++) {
		for (let c = k === at ? col : 0; c < code[k].length; c++) {
			if (code[k][c] === '(') depth++;
			else if (code[k][c] === ')' && --depth === 0) return k;
		}
	}
	return code.length - 1;
}

// A file's tests in order; each runs from the comment or blank lines above it to its last line. The blanking is the
// write guard's own reader (codeLines), which knows a regex literal from a division: a backtick in a regex no longer
// opens a template that hides the tests after it (U4b).
export function testsIn(text) {
	const src = String(text);
	const lines = src.split('\n');
	const code = codeLines(lines);
	const masked = code.join('\n');
	const out = [];
	for (const m of masked.matchAll(TEST_CALL)) {
		const at = m.index + m[1].length;
		NAME.lastIndex = at + m[2].length + 1;
		const n = NAME.exec(src);
		if (n) out.push({ name: n[2].replace(/\\(.)/g, '$1'), start: src.slice(0, at).split('\n').length - 1, col: at - (src.lastIndexOf('\n', at) + 1) });
	}
	let prev = -1;
	for (const t of out) {
		t.end = closeOf(code, t.start, t.col);
		t.head = t.start;
		while (t.head - 1 > prev && BLANK.test(lines[t.head - 1])) t.head--;
		prev = t.end;
	}
	return out;
}

export function commitOf(repo, hash) {
	const subject = gitOut(repo, ['log', '-1', '--format=%s', hash]).trim();
	const files = gitOut(repo, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', hash]).split('\n').filter(Boolean);
	const tests = files.filter(isTestFile);
	const cls = tests.length === 0 ? 'source' : tests.length === files.length ? 'test' : 'mixed';
	const type = (/^([a-z]+)(\([^)]*\))?!?:/.exec(subject) || [])[1] || '';
	const p = gitRun(repo, ['rev-parse', '--verify', '-q', `${hash}^`]);
	return { hash, short: gitOut(repo, ['rev-parse', '--short', hash]).trim(), subject, tests, cls, type, parent: p.status === 0 ? p.stdout.trim() : undefined };
}

// The count a countCommand prints for the red commit's copy of one file, written to a temp folder under its own name.
function commandCount(repo, words, rev, f) {
	const dir = kitTemp.makeTemp('count-gate-');
	try {
		const tmp = path.join(dir, path.basename(f));
		fs.writeFileSync(tmp, gitShow(repo, rev, f) || '');
		// No shell: the command's words run as given and the file name is one argument, so it is data, never code.
		const r = spawnSync(words[0], [...words.slice(1), tmp], { cwd: repo, shell: false, encoding: 'utf8', windowsHide: true, env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' } });
		if (r.error) throw new Error(`countCommand could not start ${words[0]}: ${r.error.message}`);
		if (!/^\s*\d+\s*$/.test(r.stdout)) throw new Error(`countCommand printed no integer for ${f}`);
		return Number(r.stdout);
	} finally {
		kitTemp.removeTemp(dir);
	}
}

// The tests one test file gains from the first red commit's parent (base) to the last red commit (last): its count at
// last less its count at base, a file base does not hold counting 0. With no countCommand, the test names last adds.
function addedAcross(repo, words, base, last, f) {
	const now = gitShow(repo, last.hash, f);
	if (now === null) return 0;
	const was = base === undefined ? null : gitShow(repo, base, f);
	if (words !== undefined) return commandCount(repo, words, last.hash, f) - (was === null ? 0 : commandCount(repo, words, base, f));
	const names = new Set(testsIn(was || '').map((t) => t.name));
	return testsIn(now).filter((t) => !names.has(t.name)).length;
}

// The most paired test: then fix: rounds a unit may add after its first feat: commit (#21).
export const MAX_ROUNDS = 2;

// The post-feat shape of a unit's history (H1): after the first feat: commit closes the initial count, a test: commit must be
// followed by its fix: (a paired round), at most MAX_ROUNDS of them, and no second feat: may land. A retest: commit is no test: and is
// exempt. Returns { faults, rounds }.
function afterFeat(after, id) {
	const faults = [];
	let rounds = 0;
	let open = null;
	for (const c of after) {
		if (c.type === 'feat') faults.push(`${id}: ${c.short} is a second feat: commit after the first closed the unit's count; later work is a fix:`);
		else if (c.type === 'test') {
			if (open) faults.push(`${id}: ${open.short} is an orphan test: commit, with no fix: after it before the next test:`);
			open = c;
			rounds++;
		} else if (c.type === 'fix') open = null;
	}
	if (open) faults.push(`${id}: ${open.short} is an orphan test: commit, a trailing test: with no fix: after it`);
	if (rounds > MAX_ROUNDS) faults.push(`${id}: ${rounds} test: then fix: rounds after the first feat:, the limit is ${MAX_ROUNDS}`);
	return { faults, rounds };
}

// Count gate: the test: commits before the unit's first feat: add as many tests to the unit's test files as the locked Tests cell has
// lines. The first feat: closes that count: a test: after it is a paired round (at most 2) and never tops the count up (backfill).
export function countGate(repo, hashes, plan, id) {
	const gate = unitGate(plan, id);
	if (!gate.locked) return [`${id}: not locked: the locks file has no sha256 for this row (run plan-check --lock ${id})`];
	if (gate.changed) return [`${id}: the locked row changed since --lock`];
	const commits = hashes.map((h) => commitOf(repo, h));
	const featAt = commits.findIndex((c) => c.type === 'feat');
	const before = (featAt < 0 ? commits : commits.slice(0, featAt)).filter((c) => c.type === 'test');
	const post = featAt < 0 ? { faults: [], rounds: 0 } : afterFeat(commits.slice(featAt + 1), id);
	const reds = before;
	if (!reds.length) return [`${id}: no test: commit in the range, so no red commit to count`];
	const cfgFile = path.join(repo, 'kit.config.json');
	const cmd = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')).countCommand : undefined;
	const words = typeof cmd === 'string' && cmd.trim() ? cmd.trim().split(/\s+/) : undefined;
	const files = gate.files.filter(isTestFile);
	const first = reds[0];
	const last = reds[reds.length - 1];
	const perFile = files.map((f) => addedAcross(repo, words, first.parent, last, f));
	const total = perFile.reduce((a, b) => a + b, 0);
	if (total === gate.lines) return post.faults;
	const byFile = files.map((f, i) => `${f}: ${perFile[i]}`).join(', ');
	const backfill = before.length > 0 && post.rounds > 0 ? ' (backfill: a test: after the first feat: cannot top the count up)' : '';
	return [`${reds.map((c) => c.short).join(', ')}: ${byFile} (${total} tests), but the locked row's Tests cell has ${gate.lines} lines${backfill}`, ...post.faults];
}
