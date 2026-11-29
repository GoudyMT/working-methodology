#!/usr/bin/env node
// Joins the per-test verdict and time files that CI's shards write into one whole-branch measure:
//   node user/kit-tools/ci-measure.mjs <part>... --out <file>
// Each part is { sha, tests: { "<file>::<name>": { ms, pass } } }. Exit 0 when the merged file is written;
// exit 1 when parts belong to different commits or disagree on a test's entry (nothing written);
// exit 2 on bad usage or an unreadable or malformed part file (nothing written).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const USAGE = 'ci-measure: usage: node user/kit-tools/ci-measure.mjs <part>... --out <file>\n';

function isPlainObject(v) {
	return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function validEntry(entry) {
	if (!isPlainObject(entry)) return false;
	if (typeof entry.ms !== 'number' || !Number.isFinite(entry.ms) || entry.ms < 0) return false;
	return entry.pass === 0 || entry.pass === 1 || typeof entry.pass === 'boolean';
}

export function main(argv) {
	let outFile = null;
	const files = [];
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--out') {
			const next = argv[++i];
			if (!next || next.startsWith('-') || outFile !== null) {
				process.stderr.write(USAGE);
				return 2;
			}
			outFile = next;
		} else if (arg.startsWith('-')) {
			process.stderr.write(USAGE);
			return 2;
		} else {
			files.push(arg);
		}
	}
	if (!outFile || files.length === 0) {
		process.stderr.write(USAGE);
		return 2;
	}

	const parts = [];
	for (const file of files) {
		let part = null;
		try {
			part = JSON.parse(fs.readFileSync(file, 'utf8'));
		} catch {
			process.stderr.write(`ci-measure: cannot read JSON part ${file}\n`);
			return 2;
		}
		if (!isPlainObject(part) || typeof part.sha !== 'string' || part.sha.trim() === '' || !isPlainObject(part.tests)) {
			process.stderr.write(`ci-measure: ${file} is missing a commit sha or tests object\n`);
			return 2;
		}
		for (const [key, entry] of Object.entries(part.tests)) {
			if (!key || !validEntry(entry)) {
				process.stderr.write(`ci-measure: ${file} has an invalid test entry (${key || 'empty key'})\n`);
				return 2;
			}
		}
		parts.push({ file, part });
	}

	const sha = parts[0].part.sha;
	for (const { file, part } of parts) {
		if (part.sha !== sha) {
			process.stderr.write(`ci-measure: ${file} is of ${part.sha.slice(0, 12)}, expected ${sha.slice(0, 12)}; parts must share one commit\n`);
			return 1;
		}
	}

	const tests = new Map();
	for (const { file, part } of parts) {
		for (const [key, entry] of Object.entries(part.tests)) {
			if (!tests.has(key)) {
				tests.set(key, entry);
			} else if (JSON.stringify(tests.get(key)) !== JSON.stringify(entry)) {
				process.stderr.write(`ci-measure: ${key} has conflicting entries in ${file}; nothing written\n`);
				return 1;
			}
		}
	}

	fs.writeFileSync(outFile, JSON.stringify({ sha, tests: Object.fromEntries(tests) }));
	return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	process.exitCode = main(process.argv.slice(2));
}
