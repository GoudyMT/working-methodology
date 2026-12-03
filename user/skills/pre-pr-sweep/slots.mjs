// K315 (build 24): the template slots a fresh install leaves unfilled. One list, read by both users: install prints each
// slot a project file still holds (scripts/kit.mjs), and the sweep brief writer refuses a rules block that holds one
// (approve.mjs). Only these two count; a format example such as a branch name or a date is never a slot.
export const SLOTS = Object.freeze(['<PROJECT NAME>', '<fill in>', '<data boundary>', '<secret files>', '<safe logger>', '<scanner>']);

// Case and runs of whitespace are folded, so <Data Boundary> and <data  boundary> are the slot too.
const fold = (text) => String(text).replace(/\s+/g, ' ').toLowerCase();

// The slots a text holds, in list order, each once.
export function slotsIn(text) {
	const folded = fold(text);
  return SLOTS.filter((slot) => folded.includes(fold(slot)));
}

// NEW-9: the project adapter is a set of tables, and only a table's Value column says what the project chose. A placeholder
// in an Example or Notes column, or in prose, is teaching text, so only Value cells are read.
const PLACEHOLDER = /<fill in>|\bTBD\b|\bTODO\b/gi;
const CANON = { '<fill in>': '<fill in>', tbd: 'TBD', todo: 'TODO' };
const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isRow = (line) => /^\s*\|.*\|\s*$/.test(line);
const isRule = (line) => isRow(line) && cellsOf(line).every((c) => /^:?-{3,}:?$/.test(c));

// The placeholders (<fill in>, TBD, TODO) the Value cells of every table in a text hold, in reading order.
export function adapterValueSlots(text) {
	const lines = String(text).split(/\r?\n/);
	const found = [];
	for (let i = 0; i + 1 < lines.length; i++) {
		if (!isRow(lines[i]) || !isRule(lines[i + 1])) continue;
		const col = cellsOf(lines[i]).findIndex((c) => c.toLowerCase() === 'value');
		let j = i + 2;
		for (; j < lines.length && isRow(lines[j]); j++) {
			if (col < 0) continue;
			for (const m of String(cellsOf(lines[j])[col] ?? '').matchAll(PLACEHOLDER)) found.push(CANON[m[0].toLowerCase()]);
		}
		i = j - 1;
	}
	return found;
}
