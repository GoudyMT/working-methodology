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

// why: catches a watched PR that needs the owner while no phone push is ever sent (K421)
test('K421: a PR that turns green, failed or conflicting sends a plain phone push beside the desktop alert', async () => {
	const { main } = await import(pathToFileURL(path.resolve('user/kit-tools/watch.mjs')).href);
	const dir = kitTemp.makeTemp('notify-push-');
	const NOW = 1800000000000;
	const done = (conclusion) => ({ status: 'COMPLETED', conclusion });
	const states = {
		1: { state: 'OPEN', mergeStateStatus: 'CLEAN', headRefOid: 'abcdef1234', statusCheckRollup: [done('SUCCESS')] },
		2: { state: 'OPEN', mergeStateStatus: 'CLEAN', headRefOid: 'abcdef1234', statusCheckRollup: [done('FAILURE')] },
		3: { state: 'OPEN', mergeStateStatus: 'DIRTY', headRefOid: 'abcdef1234', statusCheckRollup: [done('SUCCESS')] },
	};
	const alerts = [];
	const pushes = [];
	const run = (argv) => main(argv, { dir, read: (repo, pr) => states[pr], alert: (t) => alerts.push(t), push: (t) => pushes.push(t), now: () => NOW, print: () => {} });
	for (const n of ['1', '2', '3']) assert.equal(run(['add', 'someone/app', n]), 0);
	assert.equal(run(['once']), 0);
	assert.equal(alerts.length, 3, 'control: the desktop alerts still fire');
	assert.equal(pushes.length, 3, 'one phone push for each PR that needs the owner');
	for (const [i, state] of ['green', 'fail', 'conflict'].entries()) {
		assert.match(pushes[i], new RegExp(state, 'i'));
		assert.doesNotMatch(pushes[i], /\b[A-Z]{1,4}\d{1,3}[a-z]?(?:-\d+)?\b/, `no item code in: ${pushes[i]}`);
		assert.ok(pushes[i].split(/\s+/).filter(Boolean).length >= 6, `fewer than six plain words in: ${pushes[i]}`);
	}
});

// why: catches a waiting choice the owner never hears of, or a one-way choice reported as going ahead (K421)
test('K421: a choice reaches the thread, desktop and phone, says if work goes on or waits, and is logged', async () => {
	const { main } = await import(pathToFileURL(path.resolve('user/kit-tools/watch.mjs')).href);
	const NOW = 1800000000000;
	const choose = (extra) => {
		const dir = kitTemp.makeTemp('notify-choice-');
		const sent = { print: [], alert: [], push: [] };
		const code = main(['choice', 'sweep yes a1b2c3', '--question', 'Approve the extra reviewer role on this feature branch?', '--recommended', 'Keep floor roles only', ...extra],
			{ dir, alert: (t) => sent.alert.push(t), push: (t) => sent.push.push(t), now: () => NOW, print: (t) => sent.print.push(t) });
		return { dir, code, sent };
	};
	const check = (c, name) => {
		assert.equal(c.code, 0, `${name}: ${c.sent.print.join('\n')}`);
		for (const where of ['print', 'alert', 'push']) {
			const said = c.sent[where].join('\n');
			assert.ok(said.includes('`sweep yes a1b2c3`'), `${name}: ${where} names the act: ${said}`);
			assert.doesNotMatch(said, /\b[A-Z]{1,4}\d{1,3}[a-z]?(?:-\d+)?\b/, `${name}: no item code on ${where}: ${said}`);
			assert.ok(said.split(/\s+/).filter(Boolean).length >= 6, `${name}: fewer than six plain words on ${where}: ${said}`);
		}
		const log = fs.readFileSync(path.join(c.dir, 'watch.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
		assert.ok(log.some((e) => e.event === 'choice'), `${name}: a choice entry is logged: ${JSON.stringify(log)}`);
	};
	const open = choose([]);
	check(open, 'a choice with a safe default');
	const going = open.sent.print.join('\n');
	assert.match(going, /continu/i);
	assert.ok(going.includes('Keep floor roles only'), going);
	const held = choose(['--non-undoable']);
	check(held, 'a choice that cannot be undone');
	for (const where of ['print', 'push']) {
		const said = held.sent[where].join('\n');
		assert.match(said, /\b(wait|waits|waiting|held|holds|on hold)\b/i, `${where}: ${said}`);
		assert.doesNotMatch(said, /\bwork (continues|is continuing|goes on)\b/i, `${where}: ${said}`);
	}
});

// why: catches a throwing desktop alert blocking the phone push, or a hard-linked push config (K421)
test('K421 F8: a desktop alert that throws still lets the phone push go, and a hard-linked push.json sends nothing', async () => {
  const { main } = await import(pathToFileURL(path.resolve('user/kit-tools/watch.mjs')).href);
  const NOW = 1800000000000;
  const green = { state: 'OPEN', mergeStateStatus: 'CLEAN', headRefOid: 'abcdef1234', statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }] };
  const watching = (deps) => {
    const dir = kitTemp.makeTemp('notify-fault-');
    const all = { dir, read: () => green, now: () => NOW, print: () => {}, ...deps };
    assert.equal(main(['add', 'someone/app', '1'], all), 0);
    return { dir, all };
  };
  const choice = ['choice', 'sweep yes a1b2c3', '--question', 'Continue with the floor roles?'];
  const attempt = (argv, deps) => { try { return `returned ${main(argv, deps)}`; } catch (e) { return `threw ${e.message}`; } };

  // Control: with a working alert both commands return 0 and push once each.
  const sound = [];
  const ok = watching({ alert: () => {}, push: (t) => sound.push(t) });
  assert.equal(attempt(['once'], ok.all), 'returned 0');
  assert.equal(attempt(choice, ok.all), 'returned 0');
  assert.equal(sound.length, 2);

  const wrong = [];
  // C2: the desktop alert fails on a machine with no screen.
  const pushes = [];
  const faulty = watching({ alert: () => { throw new Error('headless toast fault'); }, push: (t) => pushes.push(t) });
  for (const [name, argv] of [['once', ['once']], ['choice', choice]]) {
    const got = attempt(argv, faulty.all);
    if (got !== 'returned 0') wrong.push(`C2, ${name}: ${got}`);
  }
  if (pushes.length !== 2) wrong.push(`C2: ${pushes.length} phone pushes, expected 2`);

  // C3: the real phone push, with the network call replaced in this process.
  const https = createRequire(import.meta.url)('node:https');
  const request = https.request;
  let called = 0;
  https.request = () => { called += 1; return { on() {}, setTimeout() {}, end() {}, destroy() {} }; };
  try {
    const config = '{"url":"https://example.invalid/push"}';
    const plain = watching({ alert: () => {} });
    fs.writeFileSync(path.join(plain.dir, 'push.json'), config);
    assert.equal(attempt(['once'], plain.all), 'returned 0');
    assert.equal(called, 1, 'control: a regular push.json sends one push');
    called = 0;
    const linked = watching({ alert: () => {} });
    const other = path.join(linked.dir, 'other.json');
    fs.writeFileSync(other, config);
    fs.linkSync(other, path.join(linked.dir, 'push.json'));
    assert.ok(fs.lstatSync(path.join(linked.dir, 'push.json')).nlink > 1, 'control: push.json is a hard link');
    assert.equal(attempt(['once'], linked.all), 'returned 0');
    if (called !== 0) wrong.push(`C3: a hard-linked push.json made ${called} HTTPS requests`);
  } finally {
    https.request = request;
  }
  assert.deepEqual(wrong, [], wrong.join('\n'));
});
