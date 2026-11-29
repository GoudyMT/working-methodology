#!/usr/bin/env node
// The project's test value step (U21, the owner's ask 2026-11-22): runs the mutation tool that kit.config.json names in
// "mutationCommand", at the project root, and prints its report. With no tool named, or no readable config, it prints
// "not measured". Report only: it exits 0 whatever the tool prints or does (report-only in 1.51.0).
//   node kit-tools/test-value.mjs        (from the project root)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

let cmd = '';
let why = 'no mutationCommand in kit.config.json';
try {
	cmd = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'kit.config.json'), 'utf8')).mutationCommand || '';
} catch {
	why = 'kit.config.json cannot be read';
}
if (typeof cmd !== 'string' || !cmd.trim()) {
	process.stdout.write(`Test value: not measured (${why})\n`);
} else {
	// No shell reads the command: it is split into a program and its arguments, so a "&&", a pipe or a $() in the config is
	// an argument, never a second program. The word node is this run's own node, not one found in the project folder.
	const words = (cmd.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((w) => w.replace(/^(["'])(.*)\1$/, '$2'));
	const program = words[0] === 'node' ? process.execPath : words[0];
	const r = spawnSync(program, words.slice(1), { cwd: process.cwd(), shell: false, windowsHide: true, encoding: 'utf8', maxBuffer: 1 << 28 });
	process.stdout.write(r.stdout || '');
	process.stderr.write(r.stderr || '');
	if (r.error || r.status !== 0) process.stdout.write(`Test value: the mutation tool ended with ${r.error ? r.error.message : `exit ${r.status}`}; report only\n`);
}
