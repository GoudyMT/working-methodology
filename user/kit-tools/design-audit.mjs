#!/usr/bin/env node
// Design-audit telemetry (K402). A design audited alone, or as the plan step of a loop run, leaves one row so the
// owner can count audited designs. The row is one ASCII line of at most 512 bytes.
// Usage: node design-audit.mjs log --mode solo|loop --item <id> --step <name> --outcome done|skipped|refused [--run <id>]
// Exit 0 one row appended under the git common folder, 2 a usage error (nothing written).
import fs from 'node:fs';
import path from 'node:path';
import safeSpawn from './audits/safe-spawn.cjs';

const MODES = new Set(['solo', 'loop']);
const OUTCOMES = new Set(['done', 'skipped', 'refused']);
const MAX_FIELD = 64;
const USAGE = 'usage: node design-audit.mjs log --mode solo|loop --item <id> --step <name> --outcome done|skipped|refused [--run <id>]';

function refuse() {
	console.error(USAGE);
	process.exit(2);
}

function field(value) {
	return typeof value === 'string' && value.length > 0 && value.length <= MAX_FIELD && /^[\x20-\x7e]+$/.test(value);
}

function flags(argv) {
	const out = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith('--')) return null;
		const key = a.slice(2);
		const val = argv[i + 1];
		if (!key || val === undefined || val.startsWith('--')) return null;
		if (Object.hasOwn(out, key)) return null;
		out[key] = val;
		i++;
	}
	return out;
}

function main(argv) {
	const [verb, ...rest] = argv;
	if (verb !== 'log') refuse();
	const opt = flags(rest);
	if (!opt) refuse();
	const known = new Set(['mode', 'item', 'step', 'outcome', 'run']);
	if (Object.keys(opt).some((k) => !known.has(k))) refuse();
	if (!MODES.has(opt.mode) || !OUTCOMES.has(opt.outcome) || !field(opt.item) || !field(opt.step)) refuse();
	if (opt.mode === 'loop' && !field(opt.run)) refuse();
	if (opt.mode === 'solo' && opt.run !== undefined) refuse();
	const where = safeSpawn.gitRead(process.cwd(), ['rev-parse', '--git-common-dir'], { encoding: 'utf8' });
	if (where.status !== 0) refuse();
	const row = {
		at: new Date().toISOString(),
		kind: 'design-audit',
		mode: opt.mode,
		item: opt.item,
		step: opt.step,
		outcome: opt.outcome,
		run: opt.mode === 'loop' ? opt.run : null,
	};
	const line = JSON.stringify(row);
	if (Buffer.byteLength(line) > 512 || !/^[\x20-\x7e]+$/.test(line)) refuse();
	const file = path.join(path.resolve(process.cwd(), where.stdout.trim()), 'kit-design-audit.jsonl');
	fs.appendFileSync(file, `${line}\n`);
}

main(process.argv.slice(2));
