#!/usr/bin/env node
// Which reliability checks a change calls for, from the trigger table in docs/evals/reliability-triggers.json.
//
// Usage: node scripts/reliability-check.mjs --phase pr|post-merge --base <ref> [--json]
//
// A trigger fires when a file changed by base...HEAD matches one of its path patterns. Exit: 0 the table was read and
// the change judged (whatever fired), 2 it could not be judged, so a broken table never reads as nothing fired.
import fs from 'node:fs';
import path from 'node:path';
import safeSpawn from '../user/kit-tools/safe-spawn.cjs';
import { isMain } from '../project/.claude/cli.mjs';

const TABLE = 'docs/evals/reliability-triggers.json';
const PHASES = ['pr', 'post-merge'];
const MAX_BUFFER = 64 * 1024 * 1024;

const read = (dir, args) => safeSpawn.gitRead(dir, ['--no-replace-objects', ...args], { encoding: 'utf8', maxBuffer: MAX_BUFFER });

function parseTriggers(text, label) {
	let table;
	try { table = JSON.parse(text); } catch (e) { throw new Error(`${label} cannot be read: ${e.message}`); }
	if (!table || !Array.isArray(table.triggers) || !table.triggers.length) throw new Error(`${label} holds no triggers`);
	const ids = new Set();
	return table.triggers.map((t) => {
		if (!t || typeof t.id !== 'string' || !t.id || ids.has(t.id)) throw new Error(`${label}: every trigger needs an id of its own`);
		ids.add(t.id);
		if (!PHASES.includes(t.phase)) throw new Error(`${label}: ${t.id} has the phase ${JSON.stringify(t.phase)}, not one of ${PHASES.join(', ')}`);
		if (!Array.isArray(t.paths) || !t.paths.length || !t.paths.every((p) => typeof p === 'string' && p)) throw new Error(`${label}: ${t.id} needs a list of path patterns`);
		return { id: t.id, phase: t.phase, paths: t.paths.map((p) => new RegExp(p, 'i')) };
	});
}

function triggersOf(top, baseSha) {
	let headText;
	try { headText = fs.readFileSync(path.join(top, TABLE), 'utf8'); } catch (e) { throw new Error(`${TABLE} cannot be read: ${e.message}`); }
	const headTriggers = parseTriggers(headText, TABLE);
	let baseTriggers = [];
	const listed = read(top, ['ls-tree', '--name-only', baseSha, '--', TABLE]);
	if (listed.status !== 0) throw new Error(`${baseSha}:${TABLE} could not be checked: ${String(listed.stderr).trim()}`);
	if (listed.stdout.trim()) {
		const shown = read(top, ['show', `${baseSha}:${TABLE}`]);
		if (shown.status !== 0) throw new Error(`${baseSha}:${TABLE} cannot be read: ${String(shown.stderr).trim()}`);
		baseTriggers = parseTriggers(shown.stdout, `${baseSha}:${TABLE}`);
	}
	const merged = new Map();
	for (const t of [...baseTriggers, ...headTriggers]) {
		const key = `${t.phase}\0${t.id}`;
		const prev = merged.get(key);
		if (prev) prev.paths.push(...t.paths);
		else merged.set(key, { id: t.id, phase: t.phase, paths: [...t.paths] });
	}
	return [...merged.values()];
}

function main(args) {
	const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
	const phase = opt('--phase');
	const base = opt('--base');
	if (!PHASES.includes(phase)) throw new Error(`--phase takes one of ${PHASES.join(', ')}`);
	if (!base || base.startsWith('-')) throw new Error('--base needs a ref');
	const found = read(process.cwd(), ['rev-parse', '--show-toplevel']);
	if (found.status !== 0) throw new Error('this folder is in no git checkout');
	const top = found.stdout.trim();
	const resolved = read(top, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${base}^{commit}`]);
	if (resolved.status !== 0) throw new Error(`${base} names no single commit here`);
	const baseSha = resolved.stdout.trim();
	const triggers = triggersOf(top, baseSha);
	const diff = read(top, ['diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', `${baseSha}...HEAD`, '--']);
	if (diff.status !== 0) throw new Error(`the change from ${base} cannot be read: ${String(diff.stderr).trim()}`);
	const changed = diff.stdout.split('\0').filter(Boolean);
	const fired = triggers.filter((t) => t.phase === phase && changed.some((f) => t.paths.some((re) => re.test(f)))).map((t) => ({ id: t.id }));
	if (args.includes('--json')) console.log(JSON.stringify({ fired }));
	else console.log(fired.length ? fired.map((f) => `fired: ${f.id}`).join('\n') : 'no reliability trigger fired');
	return 0;
}

if (isMain(import.meta.url, process.argv[1])) {
	try {
		process.exitCode = main(process.argv.slice(2));
	} catch (e) {
		console.error(`reliability-check could not run: ${e.message}`);
		process.exitCode = 2;
	}
}
