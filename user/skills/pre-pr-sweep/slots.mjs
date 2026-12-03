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
// F3.6: a Value cell is chosen only when it holds no placeholder at all: any SLOTS entry, any other <...> token (a line break
// tag aside), TBD or TODO. Each <...> token is read whole, so <fill in or n/a> is its own placeholder, never cut to <fill in>.
const PLACEHOLDER = /<[^<>\n]*>|\bTBD\b|\bTODO\b/gi;
const LINE_BREAK = /^<br\s*\/?>$/i;
const SLOT_OF = new Map(SLOTS.map((s) => [fold(s), s]));
const canonOf = (token) => {
	if (/^tbd$/i.test(token)) return 'TBD';
	if (/^todo$/i.test(token)) return 'TODO';
	return SLOT_OF.get(fold(token)) ?? token.replace(/\s+/g, ' ');
};
// Cells split at pipes a backslash does not escape (markdown writes a pipe inside a cell as \|), as plan-graph.mjs reads them.
const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const isRow = (line) => /^\s*\|.*\|\s*$/.test(line);
// A divider rule is dashes with optional colons, of any length GFM takes (|--|--| too).
const isRule = (line) => isRow(line) && cellsOf(line).every((c) => /^:?-+:?$/.test(c));
// A fence opens with three or more backticks or tildes and closes with the same character, at least as many times.
const FENCE = /^\s*(`{3,}|~{3,})/;

// The placeholders the Value cells of every table in a text hold, in reading order. A table inside a fenced code block is an
// example, never the adapter, so it is skipped.
export function adapterValueSlots(text) {
	const lines = String(text).split(/\r?\n/);
	const inFence = [];
	let fence = null;
	for (const line of lines) {
		const m = FENCE.exec(line);
		if (fence === null) {
			if (m) fence = m[1];
			inFence.push(fence !== null);
		} else {
			inFence.push(true);
			if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) fence = null;
		}
	}
	const found = [];
	for (let i = 0; i + 1 < lines.length; i++) {
		if (inFence[i] || inFence[i + 1] || !isRow(lines[i]) || !isRule(lines[i + 1])) continue;
		const col = cellsOf(lines[i]).findIndex((c) => c.toLowerCase() === 'value');
		let j = i + 2;
		for (; j < lines.length && !inFence[j] && isRow(lines[j]); j++) {
			if (col < 0) continue;
			for (const m of String(cellsOf(lines[j])[col] ?? '').matchAll(PLACEHOLDER)) if (!LINE_BREAK.test(m[0])) found.push(canonOf(m[0]));
		}
		i = j - 1;
	}
	return found;
}
