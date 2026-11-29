// Tests for what the owner is told in plain words (U5, K421): the watcher's alerts and the grounding hook's refusal of a bare item code.

import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();

// why: catches a watcher alert for an owner choice that is a bare status with too few plain words (U5)
test('a watcher alert for a green, failed or conflicting PR is a plain sentence of six or more words with no item code', async () => {
	const { main } = await import(pathToFileURL(path.resolve('user/kit-tools/watch.mjs')).href);
	const dir = kitTemp.makeTemp('notify-watch-');
	const NOW = 1800000000000;
	const done = (conclusion) => ({ status: 'COMPLETED', conclusion });
	const states = {
		1: { state: 'OPEN', mergeStateStatus: 'CLEAN', headRefOid: 'abcdef1234', statusCheckRollup: [done('SUCCESS')] },
		2: { state: 'OPEN', mergeStateStatus: 'CLEAN', headRefOid: 'abcdef1234', statusCheckRollup: [done('FAILURE')] },
		3: { state: 'OPEN', mergeStateStatus: 'DIRTY', headRefOid: 'abcdef1234', statusCheckRollup: [done('SUCCESS')] },
	};
	const alerts = [];
	const run = (argv) => main(argv, { dir, read: (repo, pr) => states[pr], alert: (t) => alerts.push(t), now: () => NOW, print: () => {} });
	for (const n of ['1', '2', '3']) assert.equal(run(['add', 'someone/app', n]), 0);
	assert.equal(run(['once']), 0);
	assert.equal(alerts.length, 3, 'one alert for each PR that changed state');
	const CODE_SHAPE = /\b[A-Z]{1,4}\d{1,3}[a-z]?(?:-\d+)?\b/;
	// Control: each alert still names its state, so plain words did not drop the news.
	for (const [text, state] of [[alerts[0], 'green'], [alerts[1], 'fail'], [alerts[2], 'conflict']]) {
		assert.match(text, new RegExp(state, 'i'));
		assert.doesNotMatch(text, CODE_SHAPE, `no item code in: ${text}`);
		assert.ok(text.split(/\s+/).filter(Boolean).length >= 6, `fewer than six plain words in: ${text}`);
	}
});

// why: guard proof: it catches a pop-up header that is a bare item code slipping past the grounding hook (U5)
test('grounding.cjs holds a pop-up whose header is a bare item code and lets the same pop-up through with a plain header', () => {
	const { check } = createRequire(import.meta.url)('../user/kit-hooks/grounding.cjs');
	const ask = (header) => ({ tool_name: 'AskUserQuestion', cwd: os.tmpdir(), tool_input: { questions: [{ header, question: 'Should the sweep refuse a verdict that is neither confirmed nor plausible?', multiSelect: false, options: [{ label: 'Refuse it', description: 'The sweep stops and tells the owner which verdict it could not read.' }, { label: 'Count it', description: 'The sweep tallies it as plausible and says so in the report.' }] }] } });
	// Control: a plain header passes, so the hold below is for the code alone.
	assert.equal(check(ask('Verdicts')), null, 'a plain header is let through');
	for (const header of ['K150', 'K150 fix', 'R1-2']) {
		const held = check(ask(header));
		assert.ok(held, `the header "${header}" is a bare code and must be held`);
		assert.equal(held.hookSpecificOutput.permissionDecision, 'deny');
		assert.match(held.hookSpecificOutput.permissionDecisionReason, new RegExp(header.split(' ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
	}
});
