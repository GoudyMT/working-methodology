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

// why: catches checkRejectedIdeas on a proposed title equal to a ledger title, in another case and spacing (U3b found)
test('checkRejectedIdeas on a proposed title equal to a ledger title, in another case and spacing', async () => {
	const url = new URL('../user/kit-tools/gate-plan.mjs', import.meta.url);
	const ledgerText = [
		'{"id":"L1","title":"Bare approve.mjs at field 11","reason":"r","source":"s"}',
		'{"id":"L2","title":"Other thing","reason":"r","source":"s"}',
		'',
	].join('\n');
	const mod = await import(url.href).catch((error) => ({ error }));
	assert.equal(typeof mod.checkRejectedIdeas, 'function', `gate-plan.mjs has no checkRejectedIdeas export: ${mod.error ?? 'it loaded'}`);
	const proposed = ['  BARE   approve.mjs at FIELD 11 ', 'Something new'];
	assert.deepEqual(mod.checkRejectedIdeas(proposed, ledgerText), [{ title: '  BARE   approve.mjs at FIELD 11 ', id: 'L1' }]);
});

// why: catches checkRejectedIdeas on a title that only shares words with a ledger title (U3b not)
test('checkRejectedIdeas on a title that only shares words with a ledger title', async () => {
	const url = new URL('../user/kit-tools/gate-plan.mjs', import.meta.url);
	const ledgerText = [
		'{"id":"L1","title":"Bare approve.mjs at field 11","reason":"r","source":"s"}',
		'{"id":"L2","title":"Other thing","reason":"r","source":"s"}',
		'',
	].join('\n');
	const mod = await import(url.href).catch((error) => ({ error }));
	assert.equal(typeof mod.checkRejectedIdeas, 'function', `gate-plan.mjs has no checkRejectedIdeas export: ${mod.error ?? 'it loaded'}`);
	// A reworded or near idea is not caught: only an equal title after normalising matches.
	assert.deepEqual(mod.checkRejectedIdeas(['Bare approve.mjs at field 12'], ledgerText), []);
});

// why: catches checkRejectedIdeas on a ledger with a malformed row or a row with no title (U3b throws)
test('checkRejectedIdeas on a ledger with a malformed row or a row with no title', async () => {
	const url = new URL('../user/kit-tools/gate-plan.mjs', import.meta.url);
	const mod = await import(url.href).catch((error) => ({ error }));
	assert.equal(typeof mod.checkRejectedIdeas, 'function', `gate-plan.mjs has no checkRejectedIdeas export: ${mod.error ?? 'it loaded'}`);
	const first = '{"id":"L1","title":"Bare approve.mjs at field 11","reason":"r","source":"s"}';
	const notJson = `${first}\nthis is not json\n`;
	assert.throws(() => mod.checkRejectedIdeas(['x'], notJson), /line 2/, 'a line that is not JSON: expected a throw naming line 2');
	const noTitle = `${first}\n{"id":"L2","reason":"r","source":"s"}\n`;
	assert.throws(() => mod.checkRejectedIdeas(['x'], noTitle), /line 2/, 'a row with no title: expected a throw naming line 2');
	const emptyTitle = `${first}\n{"id":"L2","title":"  ","reason":"r","source":"s"}\n`;
	assert.throws(() => mod.checkRejectedIdeas(['x'], emptyTitle), /line 2/, 'a row with an empty title: expected a throw naming line 2');
});

// why: catches countRepeatedRows on a list where one row repeats a closed title under a new id, and the ledger's own source row has the same id (U3b counts)
test('countRepeatedRows on a list where one row repeats a closed title under a new id, and the ledger\'s own source row has the same id', async () => {
	const url = new URL('../user/kit-tools/gate-plan.mjs', import.meta.url);
	const ledgerText = [
		'{"id":"L1","title":"Bare approve.mjs at field 11","reason":"r","source":"s"}',
		'{"id":"L2","title":"Other thing","reason":"r","source":"s"}',
		'',
	].join('\n');
	const mod = await import(url.href).catch((error) => ({ error }));
	assert.equal(typeof mod.countRepeatedRows, 'function', `gate-plan.mjs has no countRepeatedRows export: ${mod.error ?? 'it loaded'}`);
	const list = [
		'{"id":"L1","title":"Bare approve.mjs at field 11"}',
		'{"id":"X9","title":"**Bare approve.mjs at field 11**"}',
		'{"id":"X10","title":"Unrelated"}',
		'',
	].join('\n');
	assert.deepEqual(mod.countRepeatedRows(list, ledgerText), { count: 1, ids: ['X9'] });
});

// why: catches gate-plan --check-list on a clean list, a list with a repeat, and a missing file (U3b exit)
test('gate-plan --check-list on a clean list, a list with a repeat, and a missing file', async () => {
	const path = (await import('node:path')).default;
	const { spawnSync } = await import('node:child_process');
	const kitTemp = (await import('../project/.claude/kit-temp.cjs')).default;
	kitTemp.sessionRoot();
	const gatePlanFile = fileURLToPath(new URL('../user/kit-tools/gate-plan.mjs', import.meta.url));
	const ledgerText = [
		'{"id":"L1","title":"Bare approve.mjs at field 11","reason":"r","source":"s"}',
		'{"id":"L2","title":"Other thing","reason":"r","source":"s"}',
		'',
	].join('\n');
	const dir = kitTemp.makeTemp('rejected-ideas-');
	try {
		const ledger = path.join(dir, 'ledger.jsonl');
		const clean = path.join(dir, 'clean.jsonl');
		const repeat = path.join(dir, 'repeat.jsonl');
		const gone = path.join(dir, 'gone.jsonl');
		fs.writeFileSync(ledger, ledgerText);
		fs.writeFileSync(clean, '{"id":"L1","title":"Bare approve.mjs at field 11"}\n{"id":"X10","title":"Unrelated"}\n');
		fs.writeFileSync(repeat, '{"id":"L1","title":"Bare approve.mjs at field 11"}\n{"id":"X9","title":"**Bare approve.mjs at field 11**"}\n');
		const run = (list) => spawnSync(process.execPath, [gatePlanFile, '--check-list', list, '--ledger', ledger], { encoding: 'utf8', timeout: 30000 });
		const a = run(clean);
		assert.equal(a.status, 0, `clean list: expected exit 0, got ${a.status}`);
		assert.match(a.stdout, /^0 row\(s\) repeat a closed row/m, 'clean list: expected a zero count line');
		const b = run(repeat);
		assert.equal(b.status, 1, `list with a repeat: expected exit 1, got ${b.status}`);
		assert.match(b.stdout, /1 row\(s\) repeat a closed row/, 'list with a repeat: expected a count line');
		assert.ok(b.stdout.includes('X9'), 'list with a repeat: expected the id X9 in the output');
		const c = run(gone);
		assert.equal(c.status, 2, `missing list file: expected exit 2, got ${c.status}`);
	} finally {
		kitTemp.removeTemp(dir);
	}
});
