#!/usr/bin/env node
// Preview test record audit (rule:preview-test): the title names the PR, the build names the branch and commit,
// the stakes call says who tested, the setup used made-up details and sent nothing, every check has a result,
// and the shots and the result (PASS or FAIL) are given. It cannot see the screen; the shots do.
// With --shots-dir, each named shot must be a real PNG inside that folder, and Visual inspection must say what was seen.
//
// Usage: node audit.mjs <record.md> [--shots-dir <folder>]
// Exit 0 = clean; 1 = faults, one per line.
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
let file = '';
let shotsDir = '';
let shotsFlag = false;
const unquote = (v) => { const m = /^(['"])(.*)\1$/.exec(String(v ?? '')); return m ? m[2] : String(v ?? ''); };
for (let i = 0; i < argv.length; i++) {
	const a = argv[i];
	if (a === '--shots-dir' || a.startsWith('--shots-dir=')) {
		shotsFlag = true;
		const raw = a === '--shots-dir' ? argv[++i] : a.slice('--shots-dir='.length);
		shotsDir = unquote(raw);
		continue;
	}
	if (!file) file = a;
}
if (!file) {
	console.log('Usage: node audit.mjs <record.md> [--shots-dir <folder>]');
	process.exit(2);
}
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const lines = fs.readFileSync(file, 'utf8').split('\n');
const faults = [];
// A field's text, with the indented lines it wraps onto.
const field = (name) => {
	const at = lines.findIndex((x) => x.includes(`**${name}:**`));
	if (at < 0) return '';
	const more = [];
	for (const l of lines.slice(at + 1)) { if (!/^\s{2,}\S/.test(l)) break; more.push(l.trim()); }
	return [lines[at].split(`**${name}:**`)[1].trim(), ...more].join(' ');
};

const title = lines.find((l) => /^#{1,2} /.test(l)) || '';
if (!/#\d+/.test(title)) faults.push('title: name the pull request ("..., #<number> (<date>)")');
if (!/\b[\w.-]+\/[\w.-]+`? at `?[0-9a-f]{7,40}\b/.test(field('Build'))) faults.push('Build: name the branch at its commit');
if (!/lead/i.test(field('Who, by stakes'))) faults.push('Who, by stakes: say who tested and why the stakes call for it');
const setup = field('Setup');
if (!/made-up/i.test(setup) || !/nothing sent/i.test(setup)) faults.push('Setup: made-up details only, and nothing sent');

// Every check table: each row after the header and the divider has a result.
const heads = lines.map((l, i) => (/^\|\s*Check\s*\|/i.test(l) ? i : -1)).filter((i) => i >= 0);
if (!heads.length) faults.push('no check table (a "| Check | Result |" header)');
for (const h of heads) {
	for (const l of lines.slice(h + 2)) {
		if (!/^\|/.test(l)) break;
		const cells = l.split('|').slice(1, -1).map((c) => c.trim());
		if (cells.slice(1).some((c) => !c)) faults.push(`check "${cells[0]}": give its result`);
	}
}

if (shotsFlag && !shotsDir) faults.push('shots: --shots-dir needs a folder');
const shotNames = field('Shots').split(',').map((s) => s.trim()).filter(Boolean);
if (shotNames.length === 0) faults.push('Shots: list the screenshots');
// R2F-11: a shots folder is checked by its real path. A ../ climb, a link that leaves the folder, a non-file,
// a short file or a file that is not a PNG is a fault, and Visual inspection has to say what was seen.
if (shotsDir) {
	let rootReal = '';
	try { rootReal = fs.realpathSync.native(path.resolve(shotsDir)); } catch {
		faults.push(`shots: cannot resolve ${shotsDir}`);
	}
	const names = shotNames;
	const leaves = (root, target) => { const rel = path.relative(root, target); return rel.startsWith('..') || path.isAbsolute(rel); };
	if (rootReal) for (const name of names) {
		if (name.split(/[\\/]/).includes('..')) { faults.push(`${name} leaves the shots folder (path climbs outside)`); continue; }
		const abs = path.resolve(rootReal, name);
		if (leaves(rootReal, abs)) { faults.push(`${name} leaves the shots folder (outside)`); continue; }
		let real = '';
		try { real = fs.realpathSync.native(abs); } catch { faults.push(`${name} is not a file in the shots folder`); continue; }
		if (leaves(rootReal, real)) { faults.push(`${name} escapes the shots folder (a link leaves the folder)`); continue; }
		let st;
		try { st = fs.statSync(real); } catch { faults.push(`${name} is not a file in the shots folder`); continue; }
		if (!st.isFile()) { faults.push(`${name} is not a file`); continue; }
		const buf = fs.readFileSync(real);
		if (buf.length < 12 || !buf.subarray(0, 8).equals(PNG)) faults.push(`${name} is not a PNG of at least 12 bytes`);
	}
	const visualLine = lines.some((l) => l.includes('**Visual inspection:**'));
	const visual = field('Visual inspection').trim();
	if (!visualLine || /^(?:tbd|todo|\.\.\.|none\.?)?$/i.test(visual) || /<[^>]*>/.test(visual)) faults.push('Visual inspection: say what you saw, not a placeholder');
}
// One verdict, not the template's "PASS | FAIL - <...>" placeholder.
const result = field('Result');
if (!/^(PASS|FAIL)\b/.test(result) || /PASS\s*\|\s*FAIL|<[^>]*>/.test(result)) faults.push('Result: PASS or FAIL');

if (faults.length) {
	console.log(faults.join('\n'));
	process.exit(1);
}
console.log('Preview test audit: clean');
