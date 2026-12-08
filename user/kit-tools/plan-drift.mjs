#!/usr/bin/env node
// Build 6 U4: planned against done. One git diff --numstat gives the lines added and deleted; the fence-expand rows of
// <git common>/kit-events.jsonl name each file a unit added to its own list mid build.
//   node user/kit-tools/plan-drift.mjs <baseRef> [--root <dir>] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import safeSpawn from './safe-spawn.cjs';

const TEST_PATH = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.py$|_test\.(py|go)$/;
const DOC_PATH = /^docs\/|\.(md|mdx|txt|rst|adoc)$/i;

// A ref goes to git as an argument, so one that reads as an option is refused.
function checkRef(ref) {
	if (typeof ref !== 'string' || ref === '' || ref.startsWith('-')) throw new Error('plan-drift: a ref is a non-empty name that does not start with a dash');
}

function git(root, args) {
	const r = safeSpawn.gitRead(root, args, { encoding: 'utf8' });
	if (r.status !== 0) throw new Error(`plan-drift: git ${args[0]} failed: ${String(r.stderr).trim().split('\n')[0]}`);
	return r.stdout;
}

/**
 * The lines changed between two commits, from one git diff --numstat.
 *
 * Args:
 *     root: the repo folder
 *     baseRef: the commit compared from
 *     headRef: the commit compared to
 *
 * Returns:
 *     { addedLines, deletedLines, codeAdded, testAdded, docAdded, files }; a binary file counts no lines
 */
export function numstatSummary(root, baseRef, headRef = 'HEAD') {
	checkRef(baseRef);
	checkRef(headRef);
	const out = { addedLines: 0, deletedLines: 0, codeAdded: 0, testAdded: 0, docAdded: 0, files: [] };
	for (const record of git(root, ['diff', '--numstat', '--no-renames', '-z', '--end-of-options', baseRef, headRef]).split('\0').filter(Boolean)) {
		const [added, deleted, ...name] = record.split('\t');
		const file = name.join('\t');
		out.files.push(file);
		const plus = Number(added) || 0;
		out.addedLines += plus;
		out.deletedLines += Number(deleted) || 0;
		out[TEST_PATH.test(file) ? 'testAdded' : DOC_PATH.test(file) ? 'docAdded' : 'codeAdded'] += plus;
	}
	return out;
}

/**
 * The files added to a unit's list after the plan, from the fence-expand event rows.
 *
 * Args:
 *     commonDir: the git common folder
 *
 * Returns:
 *     { plannedCount, expandedCount, expandedFiles, driftClean }; a whole line that is not JSON throws
 */
export function fenceExpandSummary(commonDir, opts = {}) {
	const { evRef, since } = opts;
	let text = '';
	try { text = fs.readFileSync(path.join(commonDir, 'kit-events.jsonl'), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
	const files = new Set();
	// A last line with no line break is still being written.
	text.slice(0, text.lastIndexOf('\n') + 1).split('\n').forEach((line, i) => {
		if (!line.trim()) return;
		let row;
		try { row = JSON.parse(line); } catch { throw new Error(`plan-drift: kit-events.jsonl line ${i + 1} is corrupt JSON`); }
		if (row && row.kind === 'fence-expand') {
			if (evRef !== undefined && row.evRef !== undefined && row.evRef !== evRef) return;
			if (since !== undefined && (typeof row.at !== 'string' || row.at < since)) return;
			files.add(String(row.file || '(unnamed)'));
		}
	});
	const expandedCount = files.size;
	const driftClean = expandedCount === 0;
	return { plannedCount: 0, expandedCount, expandedFiles: [...files], driftClean };
}

/** Both summaries in one object; plannedCount is the number of plannedFiles. */
export function measurePlanDrift({ root, baseRef, headRef = 'HEAD', commonDir, plannedFiles = [], evRef, since }) {
	return { ...numstatSummary(root, baseRef, headRef), ...fenceExpandSummary(commonDir, { evRef, since }), plannedCount: plannedFiles.length };
}

function main(argv) {
	let base = null;
	let root = '.';
	let json = false;
	let bad = false;
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--json') json = true;
		else if (argv[i] === '--root' && argv[i + 1] !== undefined) root = argv[++i];
		else if (argv[i].startsWith('-') || base !== null) bad = true;
		else base = argv[i];
	}
	if (bad || base === null || base === '') {
		process.stderr.write('usage: node user/kit-tools/plan-drift.mjs <baseRef> [--root <dir>] [--json]\n');
		return 2;
	}
	try {
		const dir = path.resolve(root);
		const commonDir = path.resolve(dir, git(dir, ['rev-parse', '--git-common-dir']).trim());
		const r = measurePlanDrift({ root: dir, baseRef: base, commonDir });
		process.stdout.write(json ? `${JSON.stringify(r)}\n` : `plan-drift: +${r.addedLines} -${r.deletedLines} (code ${r.codeAdded}, test ${r.testAdded}, doc ${r.docAdded}); ${r.expandedCount} file(s) added to the plan\n`);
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
