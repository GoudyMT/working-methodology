import { test } from './harness.mjs';
import assert from 'node:assert/strict';

const GATE = new URL('../user/kit-tools/count-gate.mjs', import.meta.url).href;

// why: pin: a test call inside a comment or a string is never counted
// planted: {"file":"user/kit-tools/count-gate.mjs","was":"const masked = code.join(","to":"const masked = src; void ("}
test('count-gate on a test call inside a comment or a string', async () => {
	const { testsIn } = await import(GATE);
	const text = [
		"// test('line decoy', () => {});",
		"/* test('block decoy', () => {}); */",
		"const s = \"test('double decoy', () => {})\";",
		"const t = 'it(\\'single decoy\\', () => {})';",
		"const u = `test('template decoy', () => {})`;",
		"test('real one', () => { assert.ok(true); });",
		'',
	].join('\n');
	assert.deepEqual(testsIn(text).map((t) => t.name), ['real one']);
});

// why: catches count-gate on a regex literal that holds a backtick, then a later test (U4b both)
test('count-gate on a regex literal that holds a backtick, then a later test', async () => {
	const { testsIn } = await import(GATE);
	const text = [
		'const r = /`/;',
		"test('first with a template', () => {",
		'\tconst s = `a ${1} b`;',
		'\tassert.ok(s);',
		'});',
		"test('second after it', () => { assert.ok(true); });",
		'',
	].join('\n');
	assert.deepEqual(testsIn(text).map((t) => t.name), ['first with a template', 'second after it']);
	// (1) a string continued over a line end with a backslash: the backtick that opens the next line is string text, so every test after it is seen
	const BS = String.fromCharCode(92);
	const cont = ["test('a', () => { const s = 'x " + BS, "  `y'; });", "test('b', () => { assert.ok(true); });", "test('c', () => { assert.ok(true); });", ''].join('\n');
	assert.deepEqual(testsIn(cont).map((t) => t.name), ['a', 'b', 'c'], '(1) a backtick on a continued string line hides the tests after it');
	// (2) a regex literal right after a spread: legal JS, and every test after it is seen
	const spread = ["const s = 'a';", 'const r = [.../`/.exec(s)];', "test('p', () => { assert.ok(r); });", "test('q', () => { assert.ok(true); });", ''].join('\n');
	assert.deepEqual(testsIn(spread).map((t) => t.name), ['p', 'q'], '(2) a backtick in a regex literal after a spread hides the tests after it');
});

// why: catches count-gate on every committed test file (U4b no)
test('count-gate on every committed test file', async () => {
	const { isTestFile, testsIn } = await import(GATE);
	const { fileURLToPath } = await import('node:url');
	const fs = await import('node:fs');
	const root = fileURLToPath(new URL('..', import.meta.url));
	// A walk, not git ls-files: a unit check runs this file in a folder with no .git.
	const found = [];
	const walk = (dir, rel) => {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			if (e.name === '.git' || e.name === 'node_modules') continue;
			if (e.isDirectory()) walk(`${dir}/${e.name}`, `${rel}${e.name}/`);
			else if (e.isFile() && isTestFile(`${rel}${e.name}`)) found.push(`${rel}${e.name}`);
		}
	};
	walk(root.replace(/[\\/]+$/, ''), '');
	assert.ok(found.length > 0, 'the walk found no test file');
	// The margin reader is a kit module the loop below imports; a tree without it fails here on this assertion, not on the import.
	const contract = await import('../user/kit-tools/test-contract.mjs').catch(() => null);
	assert.ok(contract, 'user/kit-tools/test-contract.mjs does not exist');
	const bad = [];
	for (const rel of found) {
		let text;
		try { text = fs.readFileSync(`${root}${rel}`, 'utf8'); } catch { continue; }
		const spans = testsIn(text);
		spans.forEach((t, i) => {
			if (t.end < t.start) bad.push(`${rel}: "${t.name}" ends before it starts`);
			if (i > 0 && t.head <= spans[i - 1].end) bad.push(`${rel}: "${spans[i - 1].name}" and "${t.name}" overlap`);
		});
		// the margin test( lines are read as tests: testsIn may find more (loops, indented tests), never fewer or none
		// a margin test( inside a fixture string (a template or quoted text) is not a call, so the line is read with its strings blanked
		const { codeLines } = await import('../user/kit-tools/test-contract.mjs');
		const lines = text.split('\n');
		const margin = codeLines(lines).map((l, i) => (/^test\(/.test(l) ? i : -1)).filter((i) => i >= 0);
		if (spans.length < margin.length) bad.push(`${rel}: testsIn finds ${spans.length} test(s), ${margin.length} margin test( line(s)`);
		if (margin.length > 0 && spans.length === 0) bad.push(`${rel}: testsIn finds no test in a file with margin test( lines`);
		// each test starts after the one before it ends, and a margin test closes on its own line or on a margin } or ) (an early close lands on an indented line)
		spans.forEach((t, i) => {
			if (i > 0 && t.start <= spans[i - 1].end) bad.push(`${rel}: "${t.name}" starts at line ${t.start + 1}, inside "${spans[i - 1].name}"`);
			if (t.col === 0 && t.end !== t.start && !/^[})]/.test(lines[t.end])) bad.push(`${rel}: "${t.name}" closes early at line ${t.end + 1}`);
		});
		for (const i of margin) {
			if (!spans.some((t) => t.start <= i && i <= t.end)) bad.push(`${rel}: the margin test( at line ${i + 1} is in no span`);
		}
	}
	assert.deepEqual(bad.slice(0, 10), [], `${bad.length} span fault(s)`);
});
