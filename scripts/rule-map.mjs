#!/usr/bin/env node
// The rule-to-guard map (T8, build 14): for each rule in the index, the guards, scripts, tests and workflows whose code
// names it (`rule:<id>`). The v2.0 teardown counted 81 rules and only 24 named by any hook, audit or script; the rules
// diet (T9) cuts prose a script already holds, so it needs this list, and a stale list would steer that cut, so CI
// checks it is fresh.
//   node scripts/rule-map.mjs write    writes docs/rule-map.json and prints the counts
//   node scripts/rule-map.mjs check    exit 1 when docs/rule-map.json differs from what write would make
//   node scripts/rule-map.mjs --enforcers  exit 1 when docs/rule-enforcers.json lacks a TWINS pair, a prose-only rule's
//                                      reason, or a static check file that must exist (K290, K271)
// A name is not proof the code holds the rule; it is where to look. Rule prose (rules/, the built copies) never counts.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const OUT = 'docs/rule-map.json';
const SKIP = new Set(['.git', 'node_modules', 'vendor', 'reports']);
// Where code lives, and the kind it counts as; the first match wins.
const KINDS = [
	['guards', /^(project\/\.claude\/[^/]+\.cjs|user\/kit-hooks\/|project\/\.githooks\/)/],
	['tests', /^tests\//],
	['workflows', /^\.github\//],
	['scripts', /^(scripts\/|project\/\.claude\/[^/]+\.mjs$|user\/kit-tools\/|user\/skills\/.+\.(mjs|cjs)$)/],
];
const CODE = /\.(mjs|cjs|js|sh|ya?ml)$|^project\/\.githooks\/[^/]+$/;

function walk(root, rel = '', out = []) {
	for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
		if (SKIP.has(e.name)) continue;
		const p = rel ? `${rel}/${e.name}` : e.name;
		if (e.isDirectory()) walk(root, p, out);
		else if (e.isFile()) out.push(p);
	}
	return out;
}

/** The map of a repo: { rules: { id: { guards, scripts, tests, workflows } }, prose: [ids no code names] }. */
export function build(root) {
	const index = fs.readFileSync(path.join(root, 'project', 'standards', 'INDEX.md'), 'utf8');
	const ids = [...index.matchAll(/^\| ([a-z0-9-]+) \|/gm)].map((m) => m[1]);
	const rules = Object.fromEntries(ids.map((id) => [id, { guards: [], scripts: [], tests: [], workflows: [] }]));
	// The files git tracks, as CI's checkout has them; an untracked or ignored file never counts (the build 14 sweep).
	// Outside a repo, every file on disk.
	const listed = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
	const files = listed.status === 0 ? listed.stdout.split('\0').filter(Boolean) : walk(root);
	for (const f of files.sort()) {
		if (!fs.existsSync(path.join(root, f))) continue;
		if (!CODE.test(f) || f === OUT) continue;
		const kind = (KINDS.find(([, re]) => re.test(f)) || [])[0];
		if (!kind) continue;
		const text = fs.readFileSync(path.join(root, f), 'utf8');
		for (const id of new Set([...text.matchAll(/\brule:([a-z0-9-]+)/g)].map((m) => m[1]))) if (rules[id]) rules[id][kind].push(f);
	}
	const prose = ids.filter((id) => Object.values(rules[id]).every((l) => !l.length));
	return { rules, prose };
}

const ENFORCERS = 'docs/rule-enforcers.json';

/**
 * The faults of docs/rule-enforcers.json (K290, K271): its twins list equals the kit's TWINS in user/kit-hooks/why-rule.cjs,
 * every rule no code names has a non-blank reason in proseReasons, and every path in k271StaticChecks exists on disk.
 * A rule the map no longer calls prose-only may keep its reason: only a missing or blank one is a fault.
 *
 * Args:
 *     root: the repo folder
 *     map: build(root)'s answer
 *
 * Returns:
 *     The fault lines, none when the file holds.
 */
export function enforcerFaults(root, map) {
	let doc;
	try {
		doc = JSON.parse(fs.readFileSync(path.join(root, ENFORCERS), 'utf8'));
	} catch (e) {
		return [`${ENFORCERS} cannot be read: ${String(e.message).split('\n')[0]}`];
	}
	if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return [`${ENFORCERS} is not a JSON object`];
	const found = [];
	const kit = createRequire(import.meta.url)('../user/kit-hooks/why-rule.cjs').TWINS;
	const key = (pair) => (Array.isArray(pair) ? pair.join(' <-> ') : String(pair));
	const listed = Array.isArray(doc.twins) ? doc.twins.map(key) : [];
	if (!Array.isArray(doc.twins)) found.push(`twins: ${ENFORCERS} has no twins list`);
	for (const pair of kit) if (!listed.includes(key(pair))) found.push(`twins: ${ENFORCERS} lacks the pair ${key(pair)} that why-rule.cjs holds`);
	for (const one of listed) if (!kit.some((pair) => key(pair) === one)) found.push(`twins: ${ENFORCERS} lists the pair ${one}, which why-rule.cjs does not hold`);
	const reasons = doc.proseReasons && typeof doc.proseReasons === 'object' && !Array.isArray(doc.proseReasons) ? doc.proseReasons : {};
	for (const id of map.prose) {
		if (typeof reasons[id] !== 'string' || reasons[id].trim() === '') found.push(`prose-only rule ${id} has no reason in ${ENFORCERS} proseReasons`);
	}
	const checks = Array.isArray(doc.k271StaticChecks) ? doc.k271StaticChecks : [];
	if (!Array.isArray(doc.k271StaticChecks)) found.push(`static checks: ${ENFORCERS} has no k271StaticChecks list`);
	for (const file of checks) {
		if (typeof file !== 'string' || !fs.existsSync(path.join(root, file))) found.push(`static check ${String(file)} is missing on disk`);
	}
	return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const cmd = process.argv[2];
	const root = process.cwd();
	const text = `${JSON.stringify(build(root), null, 1)}\n`;
	if (cmd === '--enforcers') {
		const found = enforcerFaults(root, JSON.parse(text));
		if (found.length) {
			process.stderr.write(`${found.join('\n')}\n`);
			process.exitCode = 1;
		} else {
			process.stdout.write(`${ENFORCERS} holds: twins, prose reasons and static checks\n`);
		}
	} else if (cmd === 'write') {
		fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
		fs.writeFileSync(path.join(root, OUT), text);
		const map = JSON.parse(text);
		const n = Object.keys(map.rules).length;
		process.stdout.write(`Rule map: ${n} rules: ${n - map.prose.length} held by code, ${map.prose.length} by prose only (${OUT})\n`);
		// K170: the rules no code names, by name, so the diet (T9) sees them without opening the JSON.
		if (map.prose.length) process.stdout.write(`Prose only: ${map.prose.join(', ')}\n`);
	} else if (cmd === 'check') {
		let now = '';
		try { now = fs.readFileSync(path.join(root, OUT), 'utf8').replace(/\r\n/g, '\n'); } catch { /* none */ }
		if (now !== text) { process.stderr.write(`${OUT} is stale: run node scripts/rule-map.mjs write\n`); process.exitCode = 1; }
		else process.stdout.write(`${OUT} is fresh\n`);
	} else {
		process.stderr.write('usage: node scripts/rule-map.mjs write | check | --enforcers\n');
		process.exitCode = 2;
	}
}
