import { test } from './harness.mjs';
import assert from 'node:assert/strict';

const GATE = new URL('../user/kit-tools/count-gate.mjs', import.meta.url).href;

// why: pin: a test call inside a comment or a string is never counted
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
