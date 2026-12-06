// R2F-11: the preview test record's screenshots are checked, not just listed. The audit still reads the record's text;
// given a shots folder it also opens each shot the Shots: field names and refuses a shot that is not a real PNG in that
// folder, and a record whose Visual inspection: line says nothing. The calls these tests pin:
//   node audit.mjs <record.md> --shots-dir <folder>
//     Shots: names files (comma separated) relative to the folder. Each must resolve, by its real path, inside the real
//     folder (a ../ path, a link or a junction that leaves it is refused), be a plain file, and start with the 8-byte PNG
//     signature and be at least 12 bytes. Visual inspection: must hold words, not TBD, TODO, ... or none.
//     Exit 1 with one fault per line, each naming the shot or the field. A path the audit cannot resolve is a refusal.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const AUDIT = path.resolve('user/skills/preview-test/audit.mjs');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]);
const FAKE = Buffer.from('GIF89a-not-a-png-but-long-enough');
const INSPECTION = 'the list wraps at 320 px and the sync badge sits clear of the title in both shots';

const record = ({ shots = 'phone-list.png, desktop-list.png', visual = INSPECTION } = {}) => [
	'## Preview test - Offline sync, #12 (2026-03-04)',
	'',
	'- **Build:** the host\'s preview for `feature/offline-sync` at `a1b2c3d`; the lead opened it first.',
	'- **Who, by stakes:** the lead in emulation only; no new surface and no device-only path.',
	'- **Setup:** phone emulation and desktop; made-up details only; nothing sent.',
	'',
	'| Check | Result |',
	'|---|---|',
	'| Layout: plan list | clean at 320 px |',
	'',
	`- **Shots:** ${shots}`,
	...(visual === null ? [] : [`- **Visual inspection:** ${visual}`]),
	'- **Result:** PASS.',
	'',
].join('\n');

// A folder with a record and a shots folder holding two real PNGs.
function setup() {
	const root = kitTemp.makeTemp('preview-audit-');
	const shots = path.join(root, 'shots');
	fs.mkdirSync(shots);
	for (const n of ['phone-list.png', 'desktop-list.png']) fs.writeFileSync(path.join(shots, n), PNG);
	return { root, shots };
}
function audit({ root, shots }, text) {
	assert.ok(fs.existsSync(AUDIT));
	const file = path.join(root, 'record.md');
	fs.writeFileSync(file, text);
	const r = spawnSync(process.execPath, [AUDIT, file, '--shots-dir', shots], { cwd: root, encoding: 'utf8' });
	return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

// why: catches a preview test audit that passes a fake PNG, a placeholder visual inspection, a missing shot, or a shot path that climbs out of the shots folder
test('preview-test shotsDir realpath magic-header and visual inspection checks reject traversal', () => {
	const ctx = setup();
	const ok = audit(ctx, record());
	assert.equal(ok.status, 0, `a record with real PNGs and a real inspection passes: ${ok.out}`);
	// A shot that is not a PNG: its name is in the refusal.
	fs.writeFileSync(path.join(ctx.shots, 'phone-list.png'), FAKE);
	const fake = audit(ctx, record());
	assert.equal(fake.status, 1, `a fake PNG is refused: ${fake.out}`);
	assert.match(fake.out, /phone-list\.png/);
	// The signature alone is not enough: under 12 bytes is no image.
	fs.writeFileSync(path.join(ctx.shots, 'phone-list.png'), PNG.subarray(0, 8));
	const short = audit(ctx, record());
	assert.equal(short.status, 1, `an 8 byte file with the signature is refused: ${short.out}`);
	fs.writeFileSync(path.join(ctx.shots, 'phone-list.png'), PNG);
	// A placeholder is no inspection, and neither is a missing line.
	for (const visual of ['TBD', 'TODO', '...', 'none', 'None.', '', null]) {
		const r = audit(ctx, record({ visual }));
		assert.equal(r.status, 1, `Visual inspection ${JSON.stringify(visual)} is refused: ${r.out}`);
		assert.match(r.out, /Visual inspection/);
	}
	// A shot that is missing, or a folder in its place, is not a file.
	fs.mkdirSync(path.join(ctx.shots, 'folder.png'));
	for (const shots of ['absent.png, phone-list.png', 'folder.png, phone-list.png']) {
		const r = audit(ctx, record({ shots }));
		assert.equal(r.status, 1, `${shots} is refused: ${r.out}`);
		assert.match(r.out, /absent\.png|folder\.png/);
	}
	// Climbing out of the folder is refused even when the file there is a real PNG; so is a path outside given whole.
	fs.writeFileSync(path.join(ctx.root, 'outside.png'), PNG);
	for (const shots of ['../outside.png, phone-list.png', 'shots/../outside.png', path.join(ctx.root, 'outside.png')]) {
		const r = audit(ctx, record({ shots }));
		assert.equal(r.status, 1, `${shots} climbs out of the shots folder and is refused: ${r.out}`);
		assert.match(r.out, /outside\.png/);
	}
});

// why: guards rule:preview-test (a shot reached through a link out of the shots folder is refused, and the refusal is said)
test('fail-closed: preview-test audit given symlinked screenshot outside shotsDir denies and failure is logged', () => {
	const ctx = setup();
	const elsewhere = path.join(ctx.root, 'elsewhere');
	fs.mkdirSync(elsewhere);
	fs.writeFileSync(path.join(elsewhere, 'real.png'), PNG);
	// The control: the same record with shots inside the folder passes, so a refusal below is the link's doing alone.
	assert.equal(audit(ctx, record()).status, 0, 'the control passes');
	// A junction on Windows (no privilege needed), a link elsewhere: a folder inside the shots folder that points out of it.
	fs.symlinkSync(elsewhere, path.join(ctx.shots, 'linked'), 'junction');
	const viaDir = audit(ctx, record({ shots: 'linked/real.png, phone-list.png' }));
	assert.notEqual(viaDir.status, 0, `a shot reached through a link that leaves the folder is denied: ${viaDir.out}`);
	assert.match(viaDir.out, /linked[\\/]real\.png/, 'the refusal names the shot');
	assert.match(viaDir.out, /outside|escape|leaves|contain/i, 'and says why');
	// A file link too, where the machine lets a test make one; a refusal of the make is no failure of the audit.
	let made = false;
	try {
		fs.symlinkSync(path.join(elsewhere, 'real.png'), path.join(ctx.shots, 'file-link.png'), 'file');
		made = true;
	} catch (e) {
		assert.ok(['EPERM', 'EACCES', 'UNKNOWN'].includes(e.code), `unexpected ${e.code}`);
	}
	if (made) {
		const viaFile = audit(ctx, record({ shots: 'file-link.png, phone-list.png' }));
		assert.notEqual(viaFile.status, 0, `a file link out of the folder is denied: ${viaFile.out}`);
		assert.match(viaFile.out, /file-link\.png/);
	}
	// Fail closed: a shots folder that cannot be resolved is a refusal, not a pass.
	const gone = audit({ root: ctx.root, shots: path.join(ctx.root, 'no-such-folder') }, record());
	assert.notEqual(gone.status, 0, `an unreadable shots folder is denied: ${gone.out}`);
	assert.match(gone.out, /no-such-folder|shots/i);
});

// why: catches preview-test audit passing an empty shots-dir flag, a comma-only Shots list, or an angle-bracket Visual inspection placeholder
test('R1: preview-test audit rejects empty shots-dir, comma-only Shots, and angle-bracket placeholders', () => {
	const ctx = setup();
	assert.equal(audit(ctx, record()).status, 0, 'valid control record passes');
	const file = path.join(ctx.root, 'record.md');
	fs.writeFileSync(file, record());
	const faults = [];
	for (const args of [[file, '--shots-dir='], [file, '--shots-dir', '']]) {
		const r = spawnSync(process.execPath, [AUDIT, ...args], { cwd: ctx.root, encoding: 'utf8' });
		if (r.status === 0) faults.push(`audit passed empty flag ${JSON.stringify(args.slice(1))}: ${r.stdout}`);
	}
	const commaOnly = audit(ctx, record({ shots: ',' }));
	if (commaOnly.status === 0) faults.push(`audit passed comma-only Shots: ${commaOnly.out}`);
	const anglePlaceholder = audit(ctx, record({ visual: '<fill in what you saw>' }));
	if (anglePlaceholder.status === 0) faults.push(`audit passed angle-bracket Visual inspection: ${anglePlaceholder.out}`);
	assert.deepEqual(faults, []);
});

// why: catches preview-test audit printing wrong or generic fault messages for empty shots-dir, comma-only Shots, placeholders, bad PNGs, folders, or path climbs
test('preview-test audit emits specific fault texts for shots-dir, Shots, Visual inspection, PNG, folder, and traversal failures', () => {
	const ctx = setup();
	const file = path.join(ctx.root, 'record.md');
	fs.writeFileSync(file, record());
	for (const args of [[file, '--shots-dir='], [file, '--shots-dir', '']]) {
		const r = spawnSync(process.execPath, [AUDIT, ...args], { cwd: ctx.root, encoding: 'utf8' });
		assert.equal(r.status, 1, `empty shots-dir must exit 1: ${r.stdout}${r.stderr}`);
		assert.match(r.stdout, /shots: --shots-dir needs a folder/);
	}
	const commaOnly = audit(ctx, record({ shots: ',' }));
	assert.equal(commaOnly.status, 1);
	assert.match(commaOnly.out, /Shots: list the screenshots/);

	const anglePlaceholder = audit(ctx, record({ visual: '<fill in what you saw>' }));
	assert.equal(anglePlaceholder.status, 1);
	assert.match(anglePlaceholder.out, /Visual inspection: say what you saw, not a placeholder/);

	fs.writeFileSync(path.join(ctx.shots, 'phone-list.png'), FAKE);
	const fakePng = audit(ctx, record());
	assert.equal(fakePng.status, 1);
	assert.match(fakePng.out, /phone-list\.png is not a PNG of at least 12 bytes/);
	fs.writeFileSync(path.join(ctx.shots, 'phone-list.png'), PNG);

	fs.mkdirSync(path.join(ctx.shots, 'dir-shot.png'));
	const dirShot = audit(ctx, record({ shots: 'dir-shot.png, phone-list.png' }));
	assert.equal(dirShot.status, 1);
	assert.match(dirShot.out, /dir-shot\.png is not a file/);

	fs.writeFileSync(path.join(ctx.root, 'outside.png'), PNG);
	const climb = audit(ctx, record({ shots: '../outside.png, phone-list.png' }));
	assert.equal(climb.status, 1);
	assert.match(climb.out, /\.\.\/outside\.png leaves the shots folder/);
});
