// U2 (build 1, v1.52.0): the one guard process records how long each project guard took on a call, so a slow guard
// shows in numbers before it times out a session.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();

// why: guards the owner's locked Build 1 U2 decision that each guard call logs one latency row per project guard, with a numeric ms and no overwrite
test('each guard call appends one latency row per project guard with a numeric ms', () => {
	const root = kitTemp.makeTemp('latency-');
	try {
		const src = path.resolve('project/.claude');
		const guards = path.join(root, 'g');
		const repo = path.join(root, 'repo');
		const cfg = path.join(root, 'cfg');
		fs.mkdirSync(guards);
		fs.mkdirSync(repo);
		fs.mkdirSync(cfg);
		for (const f of fs.readdirSync(src)) if (f.endsWith('.cjs')) fs.copyFileSync(path.join(src, f), path.join(guards, f));
		assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status, 0, 'git init');
		const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' }, cwd: repo, session_id: 'sess-a' };
		// Two calls: the log is appended to, never overwritten.
		for (let n = 0; n < 2; n++) {
			const r = spawnSync(process.execPath, [path.join(guards, 'guard.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: cfg, KIT_CLAUDE_HOME: cfg } });
			assert.equal(r.status, 0, r.stderr);
		}
		// The record: one JSON row per guard asked, {hook, tool, ms}, in <git common dir>/kit-guard-latency.log.
		const log = path.join(repo, '.git', 'kit-guard-latency.log');
		assert.ok(fs.existsSync(log), 'kit-guard-latency.log is written in the git common dir');
		const rows = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
		// guard-read is the shared reader, not a guard the call asks, so a plain Bash call gives it no row.
		assert.deepEqual(rows.map((x) => x.hook).sort(), ['guard-delete.cjs', 'guard-delete.cjs', 'guard-outward.cjs', 'guard-outward.cjs', 'owner-proof.cjs', 'owner-proof.cjs', 'task-gate.cjs', 'task-gate.cjs']);
		for (const row of rows) {
			assert.equal(row.tool, 'Bash');
			assert.ok(typeof row.ms === 'number' && Number.isFinite(row.ms) && row.ms >= 0, `ms of ${row.hook}`);
		}
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
