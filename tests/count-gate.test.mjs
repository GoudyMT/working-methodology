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
	const bad = [];
	for (const rel of found) {
		let text;
		try { text = fs.readFileSync(`${root}${rel}`, 'utf8'); } catch { continue; }
		const spans = testsIn(text);
		spans.forEach((t, i) => {
			if (t.end < t.start) bad.push(`${rel}: "${t.name}" ends before it starts`);
			if (i > 0 && t.head <= spans[i - 1].end) bad.push(`${rel}: "${spans[i - 1].name}" and "${t.name}" overlap`);
		});
	}
	assert.deepEqual(bad.slice(0, 10), [], `${bad.length} span fault(s)`);
});
