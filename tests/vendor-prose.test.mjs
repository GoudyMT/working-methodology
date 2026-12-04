// U3 (build 4): shipped kit files carry no vendor or strike prose words. The word lists are built from array joins, so
// this file never holds a listed word in one piece and the word check has nothing to read here. A path token such as
// the dot-claude or dot-agents folder is a path, not prose, and stays exempt. No test here calls a model.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const P = (parts) => parts.join('');

export const VENDOR_PROSE_WORDS = [
	P(['ps', 'tack']), P(['pot', 'eto']), P(['Voxy', 'z']), P(['Riese', 'berg']), P(['Gem', 'ini']), P(['Gr', 'ok']),
	P(['Open', 'AI']), P(['Co', 'dex']), P(['T', '3']), P(['ar', 'Xiv']), P(['G', 'PT']), P(['Outcome', ' Engineering']),
	P(['dab', 'it3']), P(['Super', 'Jenny']), P(['Wal', 'den']), P(['De', 'vin']), P(['Cla', 'ude']), P(['Anthr', 'opic']),
	P(['Hai', 'ku']), P(['Op', 'us']), P(['Son', 'net']), P(['L', 'LM']),
];
export const STRIKE_PHRASES = [P(['2-', 'block']), P(['escape', ' valve'])];

const EXEMPT_PATH = /\.(?:claude|agents)\//g;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The hits in text: one { line, term } per listed word or phrase on a line. A word is read whole and as written (a
// lowercase model id or an upper-case file name is no hit); a phrase is read in any case. The two folder path tokens
// are blanked first, so a path never reads as prose.
export function scanVendorProse(text, opts = {}) {
	const words = opts.words ?? VENDOR_PROSE_WORDS;
	const phrases = opts.phrases ?? STRIKE_PHRASES;
	const hits = [];
	String(text).split(/\r?\n/).forEach((raw, i) => {
		const line = raw.replace(EXEMPT_PATH, ' ');
		for (const w of words) if (new RegExp(`(?<![A-Za-z0-9])${esc(w)}(?![A-Za-z0-9])`).test(line)) hits.push({ line: i + 1, term: w });
		for (const ph of phrases) if (line.toLowerCase().includes(ph.toLowerCase())) hits.push({ line: i + 1, term: ph });
	});
	return hits;
}

const TEST_KEY = /^tests\/[^\n]+\.test\.mjs::/;
// Build records pin existing test titles as tests/<file>.test.mjs::<name> keys under test/tests fields;
// strip only those key strings so every prose field in a build record stays guarded.
function shippedProseText(rel, text) {
	if (!rel.endsWith('.json')) return text;
	const stripKeys = (v, key) => {
		if (typeof v === 'string') return key === 'test' && TEST_KEY.test(v) ? '' : v;
		if (Array.isArray(v)) return v.map((item) => (key === 'tests' && typeof item === 'string' && TEST_KEY.test(item) ? '' : stripKeys(item, '')));
		if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, stripKeys(val, k)]));
		return v;
	};
	return JSON.stringify(stripKeys(JSON.parse(text), ''), null, 2);
}

// The shipped files whose prose this guards, by path; one that is not in the tree yet is not scanned.
const SHIPPED_PROSE_FILES = ['user/kit-tools/horizon-trigger.mjs', 'docs/builds/1.55.0.json'];

// why: guards rule:kit-standards (vendor-prose enforces zero vendor or strike prose words in non-exempt shipped files while preserving path exemptions, U3 B4-5)
test('vendor-prose.test.mjs enforces zero vendor or strike prose words in non-exempt shipped files while preserving path exemptions', () => {
	// The model list the prose words must not outgrow: a post-December model is measured, and the context limits are set.
	const config = JSON.parse(fs.readFileSync(path.resolve('kit.config.json'), 'utf8'));
	assert.ok(config.models.measured.includes('claude-fable-5-2'), 'kit.config.json models.measured lacks claude-fable-5-2');
	assert.equal(config.contextLimits?.worker, 110000, 'kit.config.json contextLimits.worker is not 110000');

	// Every listed word and phrase is flagged, with its line; the lists hold what the brief names.
	assert.equal(VENDOR_PROSE_WORDS.length, 22);
	assert.equal(STRIKE_PHRASES.length, 2);
	for (const term of [...VENDOR_PROSE_WORDS, ...STRIKE_PHRASES]) {
		const hits = scanVendorProse(`first line\nthe ${term} appears here`);
		assert.deepEqual(hits, [{ line: 2, term }], `${term} was not flagged on its own line`);
	}
	assert.deepEqual(scanVendorProse(`a ${STRIKE_PHRASES[1].toUpperCase()} in capitals`), [{ line: 1, term: STRIKE_PHRASES[1] }]);

	// The path tokens are exempt, a lowercase model id or an upper-case file name is no hit, and a word beside a path still is.
	const vendor = VENDOR_PROSE_WORDS.find((w) => w.length === 6 && w.startsWith('Cl'));
	assert.deepEqual(scanVendorProse('see .claude/guard.cjs, .agents/hooks.json and .claude/settings.json'), []);
	assert.deepEqual(scanVendorProse(`${vendor.toLowerCase()}-opus-5-5 and ${vendor.toUpperCase()}.md`), []);
	assert.deepEqual(scanVendorProse(`.claude/x ${vendor}`), [{ line: 1, term: vendor }]);

	// Control: a build record still flags vendor prose in prose fields while exempting test/tests pointer keys.
	const recordHits = scanVendorProse(shippedProseText('docs/builds/x.json', JSON.stringify({ headline: `a ${vendor} note`, items: [{ tests: [`tests/a.test.mjs::${vendor} key`] }], sweep: { fixes: [{ text: 'clean', test: `tests/a.test.mjs::${vendor} fix` }] } })));
	assert.deepEqual(recordHits.map((h) => h.term), [vendor]);

	// The shipped files that exist hold no listed word or phrase outside a path token.
	for (const rel of SHIPPED_PROSE_FILES) {
		const file = path.resolve(rel);
		if (!fs.existsSync(file)) continue;
		assert.deepEqual(scanVendorProse(shippedProseText(rel, fs.readFileSync(file, 'utf8'))), [], `${rel} holds vendor or strike prose`);
	}
});
