// Antigravity installer (Build 2, U2). The script is not on this commit. Every test asserts it
// exists before it loads the script, so a missing file fails on an assertion.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();
const INSTALLER = path.resolve('scripts/kit-agy-install.mjs');

const load = async () => {
	const mod = await import(pathToFileURL(INSTALLER).href);
	assert.equal(typeof mod.installAgy, 'function', 'kit-agy-install.mjs exports installAgy');
	return mod.installAgy;
};

const skillTree = () => {
	const dir = kitTemp.makeTemp('agy-skills-');
	const write = (name, body) => {
		fs.mkdirSync(path.join(dir, name), { recursive: true });
		fs.writeFileSync(path.join(dir, name, 'SKILL.md'), body);
	};
	write('tdd', 'hello tdd\n');
	write('agent-team-rules', 'rules stay home\n');
	write('Bad_Name', 'no\n');
	write(`x${'a'.repeat(64)}`, 'too long\n');
	return dir;
};

// why: catches an install that links a skill, copies a rule pack, or writes a gemini file
test('antigravity install copies real skills, skips rule packs, and rejects a linked or metacharacter path (K298)', async () => {
	assert.equal(fs.existsSync(INSTALLER), true, 'scripts/kit-agy-install.mjs is missing');
	const installAgy = await load();
	const projectDir = kitTemp.makeTemp('agy-proj-');
	const claudeHome = kitTemp.makeTemp('agy-claude-');
	const grokHome = kitTemp.makeTemp('agy-grok-');
	const skillsDir = skillTree();
	const keep = path.join(projectDir, '.agents', 'skills', 'keep-me.txt');
	fs.mkdirSync(path.dirname(keep), { recursive: true });
	fs.writeFileSync(keep, 'leave this\n');
	const result = await installAgy({ projectDir, claudeHome, grokHome, skillsDir, nodePath: process.execPath });
	const faults = [];
	const dest = path.join(projectDir, '.agents', 'skills', 'tdd', 'SKILL.md');
	if (!fs.existsSync(dest)) faults.push('tdd skill was not copied');
	else {
		const st = fs.lstatSync(dest);
		if (!st.isFile() || st.isSymbolicLink()) faults.push('tdd skill is not a real file');
		if (fs.readFileSync(dest, 'utf8') !== 'hello tdd\n') faults.push('tdd skill bytes differ');
	}
	if (fs.existsSync(path.join(projectDir, '.agents', 'skills', 'agent-team-rules'))) faults.push('a *-rules pack was copied');
	if (fs.existsSync(path.join(projectDir, '.agents', 'skills', 'Bad_Name'))) faults.push('a name outside the skill pattern was copied');
	if (fs.existsSync(path.join(projectDir, '.gemini', 'GEMINI.md'))) faults.push('GEMINI.md was written');
	if (fs.readFileSync(keep, 'utf8') !== 'leave this\n') faults.push('an existing skill file was deleted');
	const names = fs.existsSync(path.join(projectDir, '.agents', 'skills')) ? fs.readdirSync(path.join(projectDir, '.agents', 'skills')) : [];
	if (names.some((n) => !/^[a-z0-9-]{1,64}$/.test(n) && n !== 'keep-me.txt')) faults.push(`skill name ${names.join(',')} is outside the pattern`);
	const hooksPath = path.join(projectDir, '.agents', 'hooks.json');
	if (!fs.existsSync(hooksPath)) faults.push('hooks.json was not written');
	else {
		const hooks = fs.readFileSync(hooksPath, 'utf8');
		const adapter = path.join(claudeHome, 'kit-tools', 'agy-adapter.cjs');
		if (!hooks.split('\\').join('/').includes(adapter.split('\\').join('/'))) faults.push('hooks do not point at the installed adapter');
		const parsedHooks = JSON.parse(hooks);
		const hookCmds = [];
		const collectCmds = (v) => {
			if (Array.isArray(v)) for (const x of v) collectCmds(x);
			else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
				if (k === 'command' && typeof x === 'string') hookCmds.push(x);
				else collectCmds(x);
			}
		};
		collectCmds(parsedHooks);
		if (!hookCmds.length) faults.push('hooks.json holds no command');
		for (const cmd of hookCmds) {
			const head = cmd.split('||')[0].trim();
			const tokens = [...head.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
			if (tokens.length < 2 || tokens.some((t) => /[&|^<>"%\r\n\0$;`\\'\t!()]/.test(t))) faults.push(`hook command path holds a metacharacter: ${cmd}`);
		}
		const want = crypto.createHash('sha256').update(hooks).digest('hex');
		const recorded = path.join(claudeHome, 'kit-agy', 'hooks.sha');
		if (!fs.existsSync(recorded) || fs.readFileSync(recorded, 'utf8').trim() !== want) faults.push('hooks sha was not recorded outside the repo');
	}
	const copied = path.join(claudeHome, 'kit-tools', 'agy-adapter.cjs');
	if (!fs.existsSync(copied) || fs.lstatSync(copied).isSymbolicLink()) faults.push('adapter was not copied as a real file');
	else {
		const want = crypto.createHash('sha256').update(fs.readFileSync(copied)).digest('hex');
		const recorded = path.join(claudeHome, 'kit-agy', 'adapter.sha');
		if (!fs.existsSync(recorded) || fs.readFileSync(recorded, 'utf8').trim() !== want) faults.push('adapter sha was not recorded outside the repo');
	}
	if (!result || !/K298/.test(String(result.guide)) || !/push/i.test(String(result.guide))) faults.push('the K298 push-setup guide was not returned');
	const real = kitTemp.makeTemp('agy-real-');
	const linkHome = path.join(kitTemp.makeTemp('agy-link-'), 'home');
	fs.symlinkSync(real, linkHome, process.platform === 'win32' ? 'junction' : 'dir');
	await assert.rejects(() => installAgy({ projectDir: kitTemp.makeTemp('agy-proj2-'), claudeHome: linkHome, grokHome: kitTemp.makeTemp('agy-grok2-'), skillsDir, nodePath: process.execPath }), /symlink|junction|link/i);
	const meta = path.join(kitTemp.makeTemp('agy-meta-'), 'kit & calc');
	fs.mkdirSync(meta);
	await assert.rejects(() => installAgy({ projectDir: kitTemp.makeTemp('agy-proj3-'), claudeHome: meta, grokHome: kitTemp.makeTemp('agy-grok3-'), skillsDir, nodePath: process.execPath }), /Held: hook launch failure/);
	assert.deepEqual(faults, []);
});

// why: catches a grok config merge that clobbers an existing key or shells the kit hook
test('antigravity install merges the grok config once and writes a shell-free kit hook (K298)', async () => {
	assert.equal(fs.existsSync(INSTALLER), true, 'scripts/kit-agy-install.mjs is missing');
	const installAgy = await load();
	const projectDir = kitTemp.makeTemp('agy-proj-');
	const claudeHome = kitTemp.makeTemp('agy-claude-');
	const grokHome = kitTemp.makeTemp('agy-grok-');
	const skillsDir = skillTree();
	fs.mkdirSync(grokHome, { recursive: true });
	fs.writeFileSync(path.join(grokHome, 'config.toml'), 'model = "grok-4.7"\n');
	const opts = { projectDir, claudeHome, grokHome, skillsDir, nodePath: process.execPath };
	await installAgy(opts);
	await installAgy(opts);
	const toml = fs.readFileSync(path.join(grokHome, 'config.toml'), 'utf8');
	const faults = [];
	if (!/model\s*=\s*"grok-4\.7"/.test(toml)) faults.push('the existing model line was dropped');
	if (toml.split('model').length - 1 !== 1) faults.push('the model line was duplicated');
	if (!/\[compat\.claude\][\s\S]*hooks\s*=\s*false/.test(toml)) faults.push('compat.claude hooks = false is missing');
	if (toml.split('hooks = false').length - 1 !== 1) faults.push('hooks = false was not idempotent');
	if (!/\[skills\][\s\S]*ignore\s*=\s*\[[^\]]*~\s*\/\.claude\/skills\/\*-rules/.test(toml)) faults.push('skills ignore does not name the rule packs');
	const kitPath = path.join(grokHome, 'hooks', 'kit.json');
	if (!fs.existsSync(kitPath)) faults.push('kit.json was not written');
	else {
		const kit = JSON.parse(fs.readFileSync(kitPath, 'utf8'));
		const arrays = [];
		const walk = (v) => {
			if (Array.isArray(v)) arrays.push(v);
			else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
		};
		walk(kit);
		const args = arrays.find((a) => a.some((x) => /node\.exe$/i.test(String(x)) || String(x).toLowerCase() === 'node.exe'));
		if (!args) faults.push('kit.json has no node.exe args array');
		else {
			const flat = args.map(String);
			if (!flat.some((x) => x.includes('kit-start.cjs'))) faults.push('args miss kit-start.cjs');
			if (!flat.some((x) => x.includes('kit-launch.cjs'))) faults.push('args miss kit-launch.cjs');
			if (!flat.some((x) => x.includes('kit-gate.cjs'))) faults.push('args miss kit-gate.cjs');
			if (flat.some((x) => /[&|;`$]/.test(x))) faults.push('an arg holds a shell metacharacter');
		}
	}
	assert.deepEqual(faults, []);
});
