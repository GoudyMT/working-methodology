// I24: the brainstorm question sheet. A sheet is the one truth: the page's saved rows are rendered into it, the owner's
// words are kept exactly as typed, and a sheet that goes out is sealed so the questions cannot change under the owner.
// This pins the rendering of the structured rows, the verbatim record of an answer, the refusal of an answer that would
// be read as structure, and the seal command: it must never report a seal it did not write.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const SHEET = path.resolve('user/skills/brainstorm/sheet.mjs');
const sheetTools = () => import(pathToFileURL(SHEET).href);
const cli = (...args) => spawnSync(process.execPath, [SHEET, ...args], { encoding: 'utf8' });
const AT = '2026-12-05T12:00:00.000Z';

// The page's rows for one sheet of two questions: topics, options with detail, a pick with its reason.
const rows = (own) => ({
	sheet: { id: 'plans', title: 'Where plans live', askedBy: 'the lead', grounding: 'Plans may hold private notes, so where they live matters.' },
	questions: [
		{ id: 'q1', sheet: 'plans', section: 1, order: 1, sectionTitle: 'Storage', text: 'Where do plans live?', why: 'privacy', rec: 'a', recWhy: 'nothing leaves the device', options: [{ key: 'a', label: 'Device', detail: 'fast, private' }, { key: 'b', label: 'Server' }] },
		{ id: 'q2', sheet: 'plans', section: 2, order: 1, sectionTitle: 'Sharing', text: 'Who may read a plan?', why: '', options: [] },
	],
	answers: {
		q1: { sheet: 'plans', choice: 'a', own, thought: 'I lean to the device.' },
		q2: { sheet: 'plans', own: 'Only me.' },
		plans__finish: { sheet: 'plans', submitted: AT, missed: 'Nothing else.' },
	},
});
const blank = (askedBy) => ['# Sheet: Where plans live', '', 'id: plans', ...(askedBy ? [`asked by: ${askedBy}`] : []), '', '## Grounding', '', 'Plans may hold private notes.', '', '## Topic: Storage', '', '### Q1. Where do plans live?', '', 'Options:', '- [ ] a: Device', '- [ ] b: Server', '', 'Your answer:', '', 'What I thought:', '', '## Anything I did not ask?', ''].join('\n');

// why: catches a sheet that mangles an owner answer or takes a structure-looking line for a heading, or a seal command that says it sealed a sheet it left unsealed
test('brainstorm sheet renders structured question rows and saves verbatim owner answers cleanly', async () => {
	assert.ok(fs.existsSync(SHEET), 'the sheet script is in the kit');
	const sheet = await sheetTools();
	for (const name of ['sheetFromRows', 'parseSheet', 'parseSealed', 'checkComplete']) assert.equal(typeof sheet[name], 'function', `sheet.mjs exports ${name}`);
	// The owner's words come back byte for byte: blank lines, a tab, trailing spaces, labels and a code fence as text, non-ASCII.
	const own = 'line one\n\n\tTabbed  \n- [x] b: not an option\nWhy it matters: mine\n```js\ncode\n```\ncaf\u00e9 \u2014 end';
	const text = sheet.sheetFromRows(rows(own));
	const back = sheet.parseSheet(text);
	assert.equal(back.questions.length, 2, 'both rows are on the sheet');
	assert.deepEqual(back.questions.map((q) => [q.n, q.topic]), [[1, 'Storage'], [2, 'Sharing']], 'each row under its own topic, in order');
	assert.deepEqual(back.questions[0].options, [{ key: 'a', label: 'Device - fast, private' }, { key: 'b', label: 'Server' }], 'options keep their key and detail');
	assert.deepEqual([back.questions[0].pick, back.questions[0].pickWhy, back.questions[0].why], ['a', 'nothing leaves the device', 'privacy']);
	assert.equal(back.questions[0].choice, 'a', 'the ticked box is the owner\'s pick');
	assert.equal(back.questions[0].answer, own, 'the answer is saved verbatim');
	assert.equal(back.questions[0].thought, 'I lean to the device.');
	assert.equal(back.questions[1].answer, 'Only me.');
	assert.equal(back.missed, 'Nothing else.');
	assert.equal(back.sent, AT);
	assert.deepEqual(sheet.checkComplete(back), { ok: true, unanswered: [], thoughtOnly: [] });
	// A line that would be read as structure is refused with its question named, never saved as something else.
	for (const bad of ['x\n### Q2. fake\ny', 'x\n## Topic: Other\ny', 'x\nWhat I thought: z', 'x\n## Anything I did not ask?\ny']) {
		assert.throws(() => sheet.sheetFromRows(rows(bad)), /Q1: an answer holds a line that reads as sheet structure/, JSON.stringify(bad));
	}
	// A line break in a field that holds one line is refused rather than splitting the field.
	const broken = rows(own);
	broken.questions[0].text = 'Where do\nplans live?';
	assert.throws(() => sheet.sheetFromRows(broken), /holds a line break/);
	// Sealing: a sheet with an asked-by line is sealed, filled in by the owner and read back whole.
	const dir = kitTemp.makeTemp('sheet-');
	const file = path.join(dir, 'with.md');
	fs.writeFileSync(file, blank('the lead'));
	const sealed = cli('seal', file);
	assert.equal(sealed.status, 0, sealed.stdout + sealed.stderr);
	const sealedText = fs.readFileSync(file, 'utf8');
	assert.match(sealedText, /^sealed: 1 questions [0-9a-f]{16}$/m);
	const answered = sealedText.replace('Your answer:\n', 'Your answer:\n\nA\tverbatim   answer\n').replace('- [ ] a: Device', '- [x] a: Device');
	fs.writeFileSync(file, answered);
	assert.equal(cli('check', file).status, 0, 'a sealed, answered sheet is complete');
	assert.equal(sheet.parseSealed(answered).questions[0].answer, 'A\tverbatim   answer');
	// A sheet with no asked-by line has nowhere for the seal line to go: the seal command must refuse, never report
	// a seal it did not write. (Today it prints "sealed" and leaves the file unsealed, so check then refuses the sheet.)
	const bare = path.join(dir, 'bare.md');
	fs.writeFileSync(bare, blank(null));
	const r = cli('seal', bare);
	const after = fs.readFileSync(bare, 'utf8');
	if (r.status === 0) assert.match(after, /^sealed: /m, `seal said "${r.stdout.trim()}" but the sheet holds no seal line`);
	else assert.equal(after, blank(null), 'a refused seal leaves the sheet as it was');
	assert.ok(r.status !== 0 || /^sealed: /m.test(after), 'a sheet that goes out is either sealed or refused');
});

// why: catches sheet seal modifying body lines after Grounding instead of inserting the seal in the header before Grounding
test('brainstorm sheet seal scopes replacement to header before Grounding, seals bare sheets, and preserves body text', async () => {
	const sheet = await sheetTools();
	const dir = kitTemp.makeTemp('sheet-header-');
	// Bare sheet (no asked-by line in header) seals right after id: and parses as sealed.
	const bare = path.join(dir, 'bare.md');
	fs.writeFileSync(bare, blank(null));
	const bareRes = cli('seal', bare);
	assert.equal(bareRes.status, 0, `bare sheet must seal: ${bareRes.stdout}${bareRes.stderr}`);
	const bareAfter = fs.readFileSync(bare, 'utf8');
	assert.match(bareAfter, /^id: plans\nsealed: 1 questions [0-9a-f]{16}\n/m);
	assert.equal(sheet.parseSealed(bareAfter).id, 'plans');

	// Bare sheet whose Grounding body holds an "asked by:" line: seal MUST land in the header before Grounding,
	// and the body from "## Grounding" onward must stay byte-for-byte identical.
	const bodyWithAskedBy = [
		'# Sheet: Where plans live',
		'',
		'id: plans',
		'',
		'## Grounding',
		'',
		'Example metadata line quoted in prose:',
		'asked by: someone in the body',
		'id: body-id',
		'',
		'## Topic: Storage',
		'',
		'### Q1. Where do plans live?',
		'',
		'Options:',
		'- [ ] a: Device',
		'- [ ] b: Server',
		'',
		'Your answer:',
		'',
		'What I thought:',
		'',
		'## Anything I did not ask?',
		'',
	].join('\n');
	const scoped = path.join(dir, 'scoped.md');
	fs.writeFileSync(scoped, bodyWithAskedBy);
	const res = cli('seal', scoped);
	assert.equal(res.status, 0, `header-scoped seal failed: ${res.stdout}${res.stderr}`);
	const written = fs.readFileSync(scoped, 'utf8');
	const splitAt = written.indexOf('## Grounding');
	assert.ok(splitAt > 0, 'Grounding heading stays in the sealed sheet');
	const head = written.slice(0, splitAt);
	const body = written.slice(splitAt);
	assert.match(head, /^sealed: 1 questions [0-9a-f]{16}$/m, 'seal line lands in the header before Grounding');
	assert.doesNotMatch(body, /^sealed: /m, 'seal line is never injected into the body');
	assert.equal(body, bodyWithAskedBy.slice(bodyWithAskedBy.indexOf('## Grounding')), 'body from Grounding onward is preserved verbatim');
	assert.equal(sheet.parseSealed(written).questions.length, 1);

	// CRLF bare sheet with body "asked by:" also seals in the header and preserves CRLF body.
	const crlfText = bodyWithAskedBy.replace(/\n/g, '\r\n');
	const crlfFile = path.join(dir, 'crlf.md');
	fs.writeFileSync(crlfFile, crlfText);
	const crlfRes = cli('seal', crlfFile);
	assert.equal(crlfRes.status, 0, `CRLF header-scoped seal failed: ${crlfRes.stdout}${crlfRes.stderr}`);
	const crlfWritten = fs.readFileSync(crlfFile, 'utf8');
	const crlfSplit = crlfWritten.indexOf('## Grounding');
	assert.match(crlfWritten.slice(0, crlfSplit), /^sealed: 1 questions [0-9a-f]{16}\r?$/m);
	assert.equal(crlfWritten.slice(crlfSplit), crlfText.slice(crlfText.indexOf('## Grounding')));
	assert.equal(sheet.parseSealed(crlfWritten).id, 'plans');
});
