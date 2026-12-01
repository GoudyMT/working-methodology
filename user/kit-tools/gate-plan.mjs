// The score gate lines of a build plan: whether the plan's units change a file the gate grades, whether the plan says so,
// and whether the gate is planned before CI goes green. This file only judges text; plan-check.mjs asks it.
//
// Why the graded list is read from the repo's scripts/recall.mjs: CI's gate reads that list, so a copy kept here could
// drift and let a plan say "none" for a file the gate grades. A repo with no such file has no score gate, so nothing is
// asked of its plans.
// Why the gate comes before CI goes green: a gate started after it waits through every CI run before it can start.
import fs from 'node:fs';
import path from 'node:path';
import { filesOf } from './test-budget.mjs';

const GRADED_LINE = /^const GRADED = \/(.+)\/([a-z]*);/m;
const SCORE_LINE = /^\s*(?:-\s+)?(Score gate:.*)$/;
const CHECK_ITEM = /^\s*(?:[-*]|\d+\.)\s+\[[ xX]\]\s/;
const GATE_ITEM = /\b(?:score|recall) gate\b/i;
const CI_ITEM = /\bCI green\b/i;
const LATE_START = /\bafter CI green\b/i;

/**
 * The graded pattern of a repo, as its scripts/recall.mjs declares it.
 *
 * Args:
 *     repoRoot: the repo's top folder
 *
 * Returns:
 *     The RegExp, or null when the repo has no scripts/recall.mjs. Throws when the file is there and cannot be read, or
 *     holds no readable GRADED line.
 */
export function gradedFrom(repoRoot) {
	const file = path.join(repoRoot, 'scripts', 'recall.mjs');
	let text;
	try {
		text = fs.readFileSync(file, 'utf8');
	} catch (e) {
		if (e.code === 'ENOENT') return null;
		throw e;
	}
	const m = GRADED_LINE.exec(text);
	if (!m) throw new Error(`no "const GRADED = /.../;" line in ${file}`);
	return new RegExp(m[1], m[2]);
}

// One spelling per path: forward slashes, with "." and ".." steps resolved.
const spelled = (file) => path.posix.normalize(String(file).replace(/\\/g, '/'));

/** Whether the gate grades a path, however the path is spelled. */
export function isGradedFile(file, graded) {
	return graded.test(spelled(file));
}

/**
 * The units of a plan with the files each one names.
 *
 * Args:
 *     planText: the plan's markdown
 *
 * Returns:
 *     [{ id, files }] in table order, from the "## Units" table's Id and Files cells only: a path named in prose or in
 *     another column is only talked about. Empty when the plan has no such table or column.
 */
export function extractUnitRows(planText) {
	const lines = String(planText).split(/\r?\n/);
	const at = lines.findIndex((l) => /^## Units\b/.test(l));
	if (at < 0) return [];
	let head = null;
	const rows = [];
	for (const line of lines.slice(at + 1)) {
		if (/^#{1,6} /.test(line)) break;
		if (!/^\s*\|/.test(line)) {
			if (head) break;
			continue;
		}
		const cells = line.trim().split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
		if (!head) {
			head = cells.map((c) => c.toLowerCase());
			continue;
		}
		if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
		rows.push(cells);
	}
	const column = (name) => (head ? head.findIndex((h) => h.startsWith(name)) : -1);
	const [id, files] = [column('id'), column('files')];
	if (id < 0 || files < 0) return [];
	return rows.map((cells) => ({ id: cells[id] || '', files: filesOf(cells[files] || '').map(spelled) }));
}

/** The "Score gate:" line a plan must carry: "none", or the units whose files the gate grades, in table order. */
export function scoreGateLine(planText, graded) {
	const firing = extractUnitRows(planText).filter((u) => u.files.some((f) => isGradedFile(f, graded))).map((u) => u.id);
	return `Score gate: ${firing.length ? `fires for ${firing.join(', ')}` : 'none'}`;
}

/**
 * The faults of a plan's score gate lines.
 *
 * Args:
 *     planText: the plan's markdown
 *     graded: gradedFrom's answer; null asks nothing
 *
 * Returns:
 *     The fault lines: no "Score gate:" line, one that disagrees with the units, one that starts the gate after CI is
 *     green, or a checklist that puts the gate item after the CI green item. A "Score gate:" line may carry a start
 *     clause after ";". A checklist item that opens with a unit id records that unit and is neither of the two items.
 */
export function gatePlanFaults(planText, graded) {
	if (graded === null) return [];
	const expected = scoreGateLine(planText, graded);
	// A table row starts with "|", so neither a score line nor a checklist item is ever read out of a table.
	const lines = String(planText).split(/\r?\n/);
	const said = lines.map((l) => SCORE_LINE.exec(l)).filter(Boolean).map((m) => m[1].trim());
	const faults = said.length ? [] : [`the plan has no score gate line: add "${expected}"`];
	for (const line of said) {
		if (line.split(';')[0].trim() !== expected) faults.push(`the line "${line}" disagrees with the units: it must read "${expected}"`);
		if (LATE_START.test(line)) faults.push(`the line "${line}" starts the gate after CI green: it starts before the first push`);
	}
	// A finished unit's line may name the gate or CI in its note, which would hide the real step behind it.
	const ids = extractUnitRows(planText).map((u) => u.id.replace(/[*_`]/g, '')).filter(Boolean);
	const isUnitLine = (line) => {
		const text = line.replace(CHECK_ITEM, '').replace(/^[*_`]+/, '');
		return ids.some((id) => text.startsWith(id) && !/^\w/.test(text.slice(id.length)));
	};
	const items = lines.filter((l) => CHECK_ITEM.test(l) && !isUnitLine(l));
	const gate = items.findIndex((l) => GATE_ITEM.test(l));
	const ci = items.findIndex((l) => CI_ITEM.test(l));
	if (ci >= 0 && gate > ci) faults.push('the checklist puts the score gate item after the CI green item: the gate comes first');
	return faults;
}
