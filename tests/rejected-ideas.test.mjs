// The list of ideas the kit turned down, one JSON object a line: what it was, why not, and where that was settled.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILE = fileURLToPath(new URL('../docs/evals/rejected-ideas.jsonl', import.meta.url));
const MIN_ROWS = 5;
const FIELDS = ['id', 'reason', 'source'];
// A vendor or model name in any letter case, or the two capitals as a whole word.
const NAMED = /claude|anthropic|opus|sonnet|haiku/i;
const CAPITALS = /\bAI\b/;

// why: pin: each rejected idea row states an id, reason and source
test('each row of docs/evals/rejected-ideas.jsonl read in turn', () => {
	assert.ok(fs.existsSync(FILE), 'docs/evals/rejected-ideas.jsonl is missing');
	// Line endings are not content: a Windows checkout may hold CRLF where the committed file holds LF.
	const text = fs.readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');
	const odd = text.split('\n').flatMap((line, i) => (/^[\x20-\x7e]*$/.test(line) ? [] : [i + 1]));
	assert.deepEqual(odd, [], 'lines with a byte outside printable ASCII');
	const lines = text.split('\n').map((line, i) => ({ line, at: i + 1 })).filter((r) => r.line.trim() !== '');
	assert.ok(lines.length >= MIN_ROWS, `rows: ${lines.length}, expected ${MIN_ROWS} or more`);
	const ids = new Set();
	for (const { line, at } of lines) {
		let row = null;
		try {
			row = JSON.parse(line);
		} catch {
			row = null;
		}
		assert.ok(row !== null && typeof row === 'object' && !Array.isArray(row), `line ${at}: not a JSON object`);
		for (const field of FIELDS) {
			assert.ok(typeof row[field] === 'string' && row[field].trim() !== '', `line ${at}: ${field} must be a non-empty string`);
		}
		assert.ok(!ids.has(row.id), `line ${at}: id ${row.id} used twice`);
		ids.add(row.id);
		// The parsed values are read too, so a name spelled with JSON escapes is still seen.
		const said = `${line}\n${JSON.stringify(row)}`;
		assert.doesNotMatch(said, NAMED, `line ${at}: names a vendor or model`);
		assert.doesNotMatch(said, CAPITALS, `line ${at}: names a vendor or model`);
	}
});
