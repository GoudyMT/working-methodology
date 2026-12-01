// K65 (1.35.0, the owner's ask 2026-11-15): the release-step check. 1.34.0's tag shipped with no GitHub release notes
// until the owner asked; nothing read the real state of each step before the closeout called the release done. The
// check reads each fact (PR merged, main CI green on the merge commit, the tag on the merge's files, the release notes
// published and audited, the state check, and for the kit the release copy and the installed version) and names every
// one missing. K66: ci-wait reports each CI run's end in one line, unasked, with a line mid-run past ten minutes.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';
import { releaseCheck, argsOf, repoOf } from '../project/.claude/release-check.mjs';
import { ciWait } from '../project/.claude/ci-wait.mjs';

kitTemp.sessionRoot();
const sh = (cwd, ...a) => {
	const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' });
	if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
	return r.stdout.trim();
};

// GitHub is a local repo here: its PR merged as one commit tagged v1.1.0, and a release copy cloned at that tag. The
// fake gh answers the API from that repo, so the tree compare runs on real commits.
function setup() {
	const work = kitTemp.makeTemp('rc-src-');
	sh(work, 'init', '-q', '-b', 'main');
	fs.writeFileSync(path.join(work, 'VERSION'), '1.1.0\n');
	sh(work, 'add', '.');
	sh(work, 'commit', '-qm', 'feat: one');
	sh(work, 'tag', 'v1.1.0');
	const merged = sh(work, 'rev-parse', 'HEAD');
	const project = path.join(kitTemp.makeTemp('rc-proj-'), 'p');
	sh(path.dirname(project), 'clone', '-q', work, project);
	const copy = path.join(kitTemp.makeTemp('rc-copy-'), 'release');
	sh(path.dirname(copy), 'clone', '-q', work, copy);
	sh(copy, 'checkout', '-q', '--detach', 'v1.1.0');
	const installed = kitTemp.makeTemp('rc-bench-');
	fs.mkdirSync(path.join(installed, '.kit'));
	fs.writeFileSync(path.join(installed, '.kit', 'kit-version.json'), JSON.stringify({ version: '1.1.0' }));
	const facts = {
		pr: { state: 'MERGED', mergeCommit: { oid: merged }, baseRefName: 'main' },
		runs: [{ name: 'CI', status: 'completed', conclusion: 'success', headBranch: 'main', event: 'push' }],
		release: { tagName: 'v1.1.0', isDraft: false, body: 'Methodology kit 1.1.0 adds one thing.' },
	};
	const calls = [];
	const gh = (args) => {
		calls.push(args);
		if (args[0] === 'pr') return { status: 0, stdout: JSON.stringify(facts.pr) };
		if (args[0] === 'run') return { status: 0, stdout: JSON.stringify(facts.runs) };
		if (args[0] === 'release') return facts.release ? { status: 0, stdout: JSON.stringify(facts.release) } : { status: 1, stdout: '' };
		if (args[0] === 'api') {
			const ref = args[1].replace(/^repos\/o\/r\/commits\//, '');
			const sha = spawnSync('git', ['-C', work, 'rev-parse', '--verify', '-q', `${ref}^{commit}`], { encoding: 'utf8' }).stdout.trim();
			if (!sha) return { status: 1, stdout: '' };
			const tree = sh(work, 'rev-parse', `${sha}^{tree}`);
			return { status: 0, stdout: JSON.stringify({ sha, commit: { tree: { sha: tree } } }) };
		}
		return { status: 1, stdout: '' };
	};
	const lines = [];
	const deps = { gh, state: () => ({ status: 0, stdout: 'PASS state' }), audit: () => [], log: (l) => lines.push(l) };
	return { project, copy, installed, merged, facts, deps, lines, work, calls, opts: { tag: 'v1.1.0', pr: 5, repo: 'o/r', project } };
}
const all = (r) => r.missing.join('\n');

// why: guards the owner's ask of 2026-11-15: confirm each release step and report each CI run (K65, K66)
test('a release with every step done passes, names each step it read, and writes nothing in the project', () => {
	const t = setup();
	const before = fs.readdirSync(path.join(t.project, '.git')).sort();
	const tags = sh(t.project, 'tag');
	const r = releaseCheck({ ...t.opts, copy: t.copy, installed: t.installed }, t.deps);
	assert.equal(r.ok, true, t.lines.join('\n'));
	assert.equal(t.lines.filter((l) => /^\[\d\/7\] PASS/.test(l)).length, 7, t.lines.join('\n'));
	assert.deepEqual(fs.readdirSync(path.join(t.project, '.git')).sort(), before, 'no FETCH_HEAD, no new ref file');
	assert.equal(sh(t.project, 'tag'), tags);
	assert.ok(t.calls.every((a) => a[0] === 'api' || a.includes('-R')), 'every gh call names the repo, never the one gh guesses');
	// The build 20 sweep: a complete check is logged in the git folder of the project it checked (the done mark reads
	// it); a check with a step missing logs nothing.
	const logFile = path.join(t.project, '.git', 'kit-release-checks.jsonl');
	t.facts.release = null;
	assert.equal(releaseCheck(t.opts, t.deps).ok, false);
	assert.equal(fs.existsSync(logFile), false, 'a check with a step missing logs nothing');
	t.facts.release = { tagName: 'v1.1.0', isDraft: false, body: 'Methodology kit 1.1.0 adds one thing.' };
	assert.equal(releaseCheck(t.opts, t.deps).ok, true, t.lines.join('\n'));
	assert.ok(fs.existsSync(logFile), 'a complete check is logged');
	assert.equal(JSON.parse(fs.readFileSync(logFile, 'utf8').trim()).version, '1.1.0');
});

// J1 (build 11, the owner's pick "take, light"): before an item moves, one number in its result file is run again; a
// result with no re-run, or one whose re-run differs from what it recorded, keeps the release from being called done.
// why: guards rule:fact-check (a recorded number is a claim until it is run again)
test('a result file passes only with a re-run that matches the number it recorded', () => {
	const t = setup();
	const result = path.join(kitTemp.makeTemp('rc-result-'), 'RESULT.md');
	const run = (text) => { fs.writeFileSync(result, text); return releaseCheck({ ...t.opts, result }, t.deps); };
	assert.equal(run('# Verify\n- **Re-run:** workbench list rows: recorded 397, re-run 397\n').ok, true, t.lines.join('\n'));
	assert.equal(run('# Verify\n- **Re-run:** list rows: recorded 1,204, re-run 1204\n').ok, true, 'a thousands comma reads as the same number');
	assert.match(all(run('# Verify\nAll rows verified.\n')), /re-run.*no "Re-run:" line/i);
	assert.match(all(run('# Verify\n- **Re-run:** list rows: recorded 397, re-run 396\n')), /re-run.*397.*396/i);
	assert.match(all(releaseCheck({ ...t.opts, result: path.join(path.dirname(result), 'none.md') }, t.deps)), /re-run.*cannot be read/i);
	assert.deepEqual(argsOf(['v1.0.0', '--pr', '7', '--result', 'r.md']).result, 'r.md');
});

// why: guards the owner's ask of 2026-11-15: confirm each release step and report each CI run (K65, K66)
// The 1.34.0 miss: the tag was out, the notes were not.
test('notes that are missing, a draft, empty, failing the audit or never audited are named missing', () => {
	for (const [release, audit, want] of [
		[null, () => [], /no published release notes/],
		[{ tagName: 'v1.1.0', isDraft: true, body: 'draft text' }, () => [], /still a draft/],
		[{ tagName: 'v1.1.0', isDraft: false, body: '  ' }, () => [], /no notes/],
		[{ tagName: 'v1.1.0', isDraft: false, body: 'wip' }, () => ['line 1: AI or tool reference'], /fail the release-notes audit: line 1/],
		[{ tagName: 'v1.1.0', isDraft: false, body: 'Notes.' }, () => null, /audit is not installed/],
	]) {
		const t = setup();
		t.facts.release = release;
		t.deps.audit = audit;
		const r = releaseCheck(t.opts, t.deps);
		assert.equal(r.ok, false, JSON.stringify(release));
		assert.match(all(r), want);
	}
	// Build 20: where the release's build record is, the live title and notes must be the ones it writes (v1.45.0 went
	// out with the changelog entry, and five of eleven titles were a bare tag); a project with no record is not asked.
	const written = '# Methodology Kit v1.1.0\n\nOne thing.\n';
	for (const [release, want] of [
		[{ tagName: 'v1.1.0', name: 'v1.1.0', isDraft: false, body: written }, /title is "v1\.1\.0", not "Methodology Kit v1\.1\.0"/],
		[{ tagName: 'v1.1.0', name: 'Methodology Kit v1.1.0', isDraft: false, body: '## 1.1.0 - 2026-11-20\n\n### Added\n\n- One thing.\n' }, /notes are not the ones the build record writes/],
		[{ tagName: 'v1.1.0', name: 'Methodology Kit v1.1.0', isDraft: false, body: written.replace(/\n/g, '\r\n') }, null],
	]) {
		const t = setup();
		fs.mkdirSync(path.join(t.project, 'docs', 'builds'), { recursive: true });
		fs.writeFileSync(path.join(t.project, 'docs', 'builds', '1.1.0.json'), '{}');
		t.facts.release = release;
		t.deps.notes = () => written;
		const r = releaseCheck(t.opts, t.deps);
		if (want) assert.match(all(r), want);
		else assert.equal(r.ok, true, all(r));
	}
	// The real writer: with no script beside the record the notes cannot be written; with a release copy, the copy's
	// script writes them, never the project's (the build 20 sweep).
	const t = setup();
	fs.mkdirSync(path.join(t.project, 'docs', 'builds'), { recursive: true });
	fs.writeFileSync(path.join(t.project, 'docs', 'builds', '1.1.0.json'), '{}');
	t.facts.release = { tagName: 'v1.1.0', name: 'Methodology Kit v1.1.0', isDraft: false, body: '# Methodology Kit v1.1.0\n\nFrom the copy.\n' };
	assert.match(all(releaseCheck(t.opts, t.deps)), /notes could not be written/);
	for (const [dir, text] of [[t.copy, 'From the copy.'], [t.project, 'From the project.']]) {
		fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
		fs.writeFileSync(path.join(dir, 'scripts', 'build-record.mjs'), `process.stdout.write('# Methodology Kit v1.1.0\\n\\n${text}\\n');\n`);
	}
	const r = releaseCheck({ ...t.opts, copy: t.copy }, t.deps);
	assert.equal(r.ok, true, all(r));
});

// why: guards the owner's ask of 2026-11-15: confirm each release step and report each CI run (K65, K66)
test('the live notes run the installed release-notes audit, in a temp folder that is removed after', () => {
	const home = kitTemp.makeTemp('rc-home-');
	fs.mkdirSync(path.join(home, 'skills', 'release-notes'), { recursive: true });
	fs.copyFileSync(path.resolve('user/skills/release-notes/audit.mjs'), path.join(home, 'skills', 'release-notes', 'audit.mjs'));
	// The audit starts git through the helper install lays beside the PR audits (build 23); missing only on a base from before it.
	if (fs.existsSync(path.resolve('user/kit-tools/audits/safe-spawn.cjs'))) {
		fs.mkdirSync(path.join(home, 'kit-tools', 'audits'), { recursive: true });
		fs.copyFileSync(path.resolve('user/kit-tools/audits/safe-spawn.cjs'), path.join(home, 'kit-tools', 'audits', 'safe-spawn.cjs'));
	}
	const before = process.env.CLAUDE_CONFIG_DIR;
	process.env.CLAUDE_CONFIG_DIR = home;
	try {
		for (const [body, ok] of [['Methodology kit 1.1.0 adds one thing.', true], ['Written by Claude -- fast.', false]]) {
			const t = setup();
			t.facts.release = { tagName: 'v1.1.0', isDraft: false, body };
			delete t.deps.audit;
			const r = releaseCheck(t.opts, t.deps);
			assert.equal(r.ok, ok, t.lines.join('\n'));
			if (!ok) assert.match(all(r), /fail the release-notes audit: line 1/);
		}
	} finally { if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before; }
});

// why: guards the owner's ask of 2026-11-15: confirm each release step and report each CI run (K65, K66)
test('every missing step is named at once, and a project with no state script is not a pass', () => {
	const t = setup();
	t.facts.pr = { state: 'OPEN', mergeCommit: null, baseRefName: 'main' };
	t.facts.release = null;
	t.deps.state = () => null;
	fs.writeFileSync(path.join(t.installed, '.kit', 'kit-version.json'), JSON.stringify({ version: '1.0.0' }));
	const r = releaseCheck({ ...t.opts, installed: t.installed }, t.deps);
	assert.equal(r.ok, false);
	for (const want of [/PR 5 is not merged/, /release notes/, /no state check ran/, /installed.*1\.0\.0/]) assert.match(all(r), want);
	const u = setup();
	fs.rmSync(path.join(u.installed, '.kit', 'kit-version.json'));
	assert.match(all(releaseCheck({ ...u.opts, installed: u.installed }, u.deps)), /not stamped/);
});

// why: guards the owner's ask of 2026-11-15: confirm each release step and report each CI run (K65, K66)
test('main CI counts only push runs on the base branch, every one of them green', () => {
	const run = (o) => ({ name: 'CI', status: 'completed', conclusion: 'success', headBranch: 'main', event: 'push', ...o });
	for (const runs of [
		[run({ conclusion: 'failure' })],
		[run({ status: 'in_progress', conclusion: '' })],
		[],
		[run({ event: 'pull_request' })],
		[run({ headBranch: 'feat/x' })],
		[run({ name: 'recall', event: 'workflow_dispatch' })],
		[run({ conclusion: 'skipped' })],
		[run({}), run({ name: 'Lint', conclusion: 'failure' })],
	]) {
		const t = setup();
		t.facts.runs = runs;
		const r = releaseCheck(t.opts, t.deps);
		assert.equal(r.ok, false, JSON.stringify(runs));
		assert.match(all(r), /main CI/);
	}
});

// why: guards the owner's ask of 2026-11-15: confirm each release step and report each CI run (K65, K66)
test('a tag whose files are not the merge commit\'s, and a release copy off the tag, are missing', () => {
	const t = setup();
	fs.writeFileSync(path.join(t.work, 'VERSION'), '1.1.1\n');
	sh(t.work, 'commit', '-qam', 'later');
	sh(t.work, 'tag', '-f', 'v1.1.0');
	const r = releaseCheck({ ...t.opts, copy: t.copy }, t.deps);
	assert.equal(r.ok, false);
	assert.match(all(r), /tag v1\.1\.0 .* merge commit's files/);
	assert.match(all(r), /release copy is not on v1\.1\.0/);
	// An annotated tag on the right commit passes: GitHub's commit for a tag name is the commit, never the tag object.
	const u = setup();
	sh(u.work, 'tag', '-f', '-a', '-m', 'release', 'v1.1.0', u.merged);
	assert.equal(releaseCheck({ ...u.opts, copy: u.copy }, u.deps).ok, true, u.lines.join('\n'));
});

// why: guards the owner's ask of 2026-11-15: confirm each release step and report each CI run (K65, K66)
test('a tag, PR, flag or repo that is not plain is refused before any call', () => {
	for (const [tag, pr] of [['--upload-pack=x', 5], ['a..b', 5], ['v1.1.0', '5; x'], ['v1.1.0', '-1']]) {
		const t = setup();
		const r = releaseCheck({ ...t.opts, tag, pr }, t.deps);
		assert.equal(r.ok, false);
		assert.equal(t.calls.length, 0, `${tag} ${pr}`);
	}
	assert.match(argsOf(['v1', '--pr', '5', '--copy']).why, /--copy needs a value/);
	assert.match(argsOf(['v1', '--pr', '5', '--instaled', 'x']).why, /unknown argument --instaled/);
	assert.match(argsOf(['v1', '--copy', 'x']).why, /--pr are needed/);
	assert.deepEqual(argsOf(['v1', '--pr', '5', '--repo', 'o/r']), { tag: 'v1', pr: '5', repo: 'o/r' });
	assert.equal(repoOf('https://github.com/GoudyMT/working-methodology.git'), 'GoudyMT/working-methodology');
	assert.equal(repoOf('git@github.com:o/r.git'), 'o/r');
	assert.equal(repoOf('C:/somewhere/r.git'), null);
	const t = setup();
	const r = releaseCheck({ ...t.opts, repo: undefined }, t.deps);
	assert.equal(r.ok, false, 'a local origin names no GitHub repo');
	assert.match(all(r), /GitHub repo/);
});

// K66: a fake clock and a fake GitHub that answers each poll in turn.
// A run-list call moves to the next answer; a job read (run view --json jobs) answers from the step the last run-list
// call gave, with no failure while the run is open, and does not move the fake on.
function polls(answers) {
	let i = 0;
	let now = 0;
	let cur = answers[0];
	const lines = [];
	const jobsOf = (id) => {
		const r = cur.find((x) => String(x.databaseId) === id);
		const done = Boolean(r) && r.status === 'completed';
		return { jobs: r ? [{ databaseId: 1, name: r.name, status: done ? 'completed' : 'in_progress', conclusion: done ? r.conclusion : '' }] : [] };
	};
	return {
		lines,
		at: () => now,
		deps: {
			gh: (args) => {
				if (args[0] === 'run' && args[1] === 'view') {
					return { status: 0, stdout: args.includes('--json') ? JSON.stringify(jobsOf(String(args[2]))) : '' };
				}
				cur = answers[Math.min(i++, answers.length - 1)];
				return { status: 0, stdout: JSON.stringify(cur) };
			},
			sleep: (ms) => { now += ms; },
			now: () => now,
			log: (l) => lines.push(`${now} ${l}`),
		},
	};
}
const run = (status, conclusion, name = 'CI', id = name.length) => ({ databaseId: id, name, status, conclusion, url: `https://github.com/o/r/actions/runs/${id}` });
const ends = (p) => p.lines.map((l) => l.replace(/^\d+ /, '')).filter((l) => /^CI (?!done:|still|:)/.test(l));

// why: guards the owner's ask of 2026-11-15: confirm each release step and report each CI run (K65, K66)
test('ci-wait prints one line as each run ends, green or red, and exits on the settled result', async () => {
	let p = polls([[run('queued', '')], [run('in_progress', '')], [run('completed', 'success')]]);
	const asked = [];
	const gh = p.deps.gh;
	p.deps.gh = (args) => { asked.push(args); return gh(args); };
	let r = await ciWait({ commit: 'abc1234', repo: 'o/r', every: 30 }, p.deps);
	assert.equal(r.code, 0);
	// gh runs outside the project folder, so every call names the repo.
	assert.ok(asked.every((a) => a.join(' ').includes('-R o/r')), JSON.stringify(asked[0]));
	assert.deepEqual(ends(p), ['CI CI: green (success) in 1m00s https://github.com/o/r/actions/runs/2']);
	p = polls([[run('in_progress', ''), run('in_progress', '', 'Lint')], [run('completed', 'failure'), run('in_progress', '', 'Lint')], [run('completed', 'failure'), run('completed', 'success', 'Lint')]]);
	r = await ciWait({ commit: 'abc1234', every: 30 }, p.deps);
	assert.equal(r.code, 1, 'one red run is a red result');
	assert.equal(ends(p).filter((l) => /^CI CI: red \(failure\)/.test(l)).length, 1, 'each end is reported once');
	assert.match(p.lines.at(-1), /CI done: 1 red, 1 green/);
	// A green run re-run while another is open, ending red: the red end is read and decides the result.
	p = polls([[run('completed', 'success'), run('in_progress', '', 'Lint')], [run('in_progress', ''), run('in_progress', '', 'Lint')], [run('completed', 'failure'), run('completed', 'success', 'Lint')]]);
	r = await ciWait({ commit: 'abc1234', every: 30 }, p.deps);
	assert.equal(r.code, 1);
	assert.deepEqual(ends(p).filter((l) => /^CI CI:/.test(l)).map((l) => l.split(' ')[2]), ['green', 'red']);
	// A run that registers after the first ones finish is waited for.
	p = polls([[run('completed', 'success')], [run('completed', 'success'), run('queued', '', 'Deploy')], [run('completed', 'success'), run('completed', 'failure', 'Deploy')]]);
	r = await ciWait({ commit: 'abc1234', every: 30 }, p.deps);
	assert.equal(r.code, 1, 'the late run counts');
	// Only skipped runs pass nothing.
	p = polls([[run('completed', 'skipped')]]);
	r = await ciWait({ commit: 'abc1234', every: 30 }, p.deps);
	assert.equal(r.code, 2);
});

// why: guards the owner's ask of 2026-11-15: confirm each release step and report each CI run (K65, K66)
// planted: {"file":"project/.claude/ci-wait.mjs","was":"if (left <= 0) { log(`CI: gave up after ${max} min; still running: ${open.map((x) => one(x.name)).join(', ') || 'none read'}`); return { code: 2 }; }","to":"if (left <= 0) { log(`CI: gave up after ${max} min; still running: ${open.map((x) => one(x.name)).join(', ') && 'none read'}`); return { code: 2 }; }"}
test('ci-wait says once at ten minutes that a run is still going, and keeps to its limit', async () => {
	const long = Array.from({ length: 40 }, () => [run('in_progress', '')]);
	const p = polls([...long, [run('completed', 'success')]]);
	assert.equal((await ciWait({ commit: 'abc1234', every: 60 }, p.deps)).code, 0);
	const mid = p.lines.filter((l) => /still running after 10 min/.test(l));
	assert.equal(mid.length, 1);
	assert.equal(Number(mid[0].split(' ')[0]), 600000, 'said at ten minutes, not before or later');
	const q = polls([[run('in_progress', '')]]);
	assert.equal((await ciWait({ commit: 'abc1234', every: 600, max: 5 }, q.deps)).code, 2);
	// K189 (the K160 slips): the give-up line names the run still going.
	assert.match(q.lines.at(-1), /gave up after 5 min; still running: CI$/);
	assert.equal(q.at(), 300000, 'a long poll interval does not carry it past --max');
	const none = polls([[]]);
	assert.equal((await ciWait({ commit: 'abc1234', every: 60 }, none.deps)).code, 2);
	assert.match(none.lines.at(-1), /no CI run started/);
});

// K179 (build 23b): each release's plugin is published pinned to the tag and a commit, so the build must record which
// kit commit it came from, and that record must be the tag's commit, or the plugin ships files the tag does not hold.
// why: catches a published plugin built from another commit than the kit tag's
test('a plugin build whose recorded tag or commit is not the kit tag\'s is missing (K179)', () => {
	const t = setup();
	const plugin = kitTemp.makeTemp('rc-plugin-');
	const record = (o) => fs.writeFileSync(path.join(plugin, 'kit-build.json'), JSON.stringify({ name: 'kit', version: '1.1.0', ...o }));
	record({ tag: 'v1.1.0', commit: t.merged });
	const ok = releaseCheck({ ...t.opts, plugin }, t.deps);
	assert.equal(ok.ok, true, t.lines.join('\n'));
	assert.ok(t.lines.some((l) => /PASS plugin build pinned to v1\.1\.0/.test(l)), t.lines.join('\n'));
	record({ tag: 'v1.1.0', commit: 'b'.repeat(40) });
	assert.match(all(releaseCheck({ ...t.opts, plugin }, t.deps)), /plugin build pinned to v1\.1\.0: .*bbbbbbbbbbbb/);
	record({ tag: 'v1.0.9', commit: t.merged });
	assert.match(all(releaseCheck({ ...t.opts, plugin }, t.deps)), /records v1\.0\.9/);
	fs.rmSync(path.join(plugin, 'kit-build.json'));
	assert.match(all(releaseCheck({ ...t.opts, plugin }, t.deps)), /kit-build\.json/);
	assert.equal(argsOf(['v1', '--pr', '5', '--plugin', 'p']).plugin, 'p');
});

// The build 23b sweep: the tag and commit a plugin records are two fields anyone can write, so with the release copy
// the check builds the plugin again from it and holds the guard manifests equal.
// why: catches a published plugin whose files are not the release's though its record says they are
test('a plugin build whose files differ from a build of the release copy is missing', () => {
	const t = setup();
	const plugin = kitTemp.makeTemp('rc-plugin-');
	fs.writeFileSync(path.join(plugin, 'kit-build.json'), JSON.stringify({ name: 'kit', version: '1.1.0', tag: 'v1.1.0', commit: t.merged }));
	const manifest = (files) => JSON.stringify({ files });
	fs.writeFileSync(path.join(plugin, 'guard-manifest.json'), manifest({ 'launch.cjs': 'aa' }));
	const built = [];
	const buildFrom = (want) => (copy, out) => { built.push(copy); fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'guard-manifest.json'), manifest(want)); return { status: 0 }; };
	const same = releaseCheck({ ...t.opts, copy: t.copy, plugin }, { ...t.deps, buildPlugin: buildFrom({ 'launch.cjs': 'aa' }) });
	assert.ok(t.lines.some((l) => /PASS plugin files match a build of the release copy/.test(l)), t.lines.join('\n'));
	assert.deepEqual(built, [t.copy]);
	assert.ok(!same.missing.some((m) => /plugin files/.test(m)), same.missing.join('\n'));
	const other = releaseCheck({ ...t.opts, copy: t.copy, plugin }, { ...t.deps, buildPlugin: buildFrom({ 'launch.cjs': 'bb' }) });
	assert.match(all(other), /plugin files.*launch\.cjs/);
	// A copy with a changed file is not the release: its build script is never run.
	fs.writeFileSync(path.join(t.copy, 'extra.txt'), 'x\n');
	built.length = 0;
	assert.match(all(releaseCheck({ ...t.opts, copy: t.copy, plugin }, { ...t.deps, buildPlugin: buildFrom({ 'launch.cjs': 'aa' }) })), /not the clean tag/);
	assert.deepEqual(built, [], 'the build ran from a changed copy');
});

// why: catches commonDirFs on a .git file with no commondir (U1 null)
test('commonDirFs returns null, and never throws, for a .git file with no commondir, no gitdir line or a missing target', async () => {
	// U1: commonDirFs of project/.claude/cli.mjs, reached by a dynamic import so this file loads before that module exists.
	const CLI_MJS = path.resolve('project/.claude/cli.mjs');
	assert.ok(fs.existsSync(CLI_MJS), 'project/.claude/cli.mjs exists');
	const mod = await import((await import('node:url')).pathToFileURL(CLI_MJS).href);
	assert.equal(typeof mod.commonDirFs, 'function', 'cli.mjs exports commonDirFs');
	const commonDirFs = mod.commonDirFs;
	// A main repo folder with a worktree whose .git file, gitdir, commondir and back pointer are all as git writes them.
	const root = kitTemp.makeTemp('common-dir-');
	const gd = path.join(root, 'main', '.git');
	const wtGit = path.join(gd, 'worktrees', 'wt');
	const wt = path.join(root, 'wt');
	for (const [file, text] of [[path.join(gd, 'HEAD'), 'ref: refs/heads/main\n'], [path.join(wtGit, 'HEAD'), 'ref: refs/heads/wt\n'], [path.join(wtGit, 'commondir'), '../..\n'], [path.join(wtGit, 'gitdir'), `${path.join(wt, '.git')}\n`], [path.join(wt, '.git'), `gitdir: ${wtGit}\n`]]) {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, text);
	}
	const L = { root, gd, wt, wtGit };
	assert.equal(fs.realpathSync.native(commonDirFs(L.wt)), fs.realpathSync.native(L.gd), 'a layout git wrote names its common folder');
	fs.rmSync(path.join(L.wtGit, 'commondir'));
	assert.equal(commonDirFs(L.wt), null, 'no commondir');
	fs.writeFileSync(path.join(L.wt, '.git'), 'not a pointer\n');
	assert.equal(commonDirFs(L.wt), null, 'no gitdir line');
	fs.writeFileSync(path.join(L.wt, '.git'), `gitdir: ${path.join(L.root, 'gone')}\n`);
	assert.equal(commonDirFs(L.wt), null, 'a gitdir that is not there');
});

// why: catches a plugin release whose sha is not the plugin repo tag, and a plugin flag that stops working alone
test('a plugin release accepts a matching sha and still passes a plugin flag alone (K338, K179)', () => {
	const GOOD = 'a'.repeat(40);
	const BAD = 'b'.repeat(40);
	const faults = [];
	const withSha = argsOf(['v1.1.0', '--pr', '5', '--plugin', 'p', '--sha', GOOD]);
	if (withSha.why !== undefined || withSha.sha !== GOOD || withSha.plugin !== 'p') faults.push(`args with sha: ${JSON.stringify(withSha)}`);
	const bare = argsOf(['v1.1.0', '--pr', '5', '--plugin', 'p']);
	if (bare.why || bare.plugin !== 'p' || bare.sha !== undefined) faults.push(`plugin alone args: ${JSON.stringify(bare)}`);
	const t = setup();
	const plugin = kitTemp.makeTemp('rc-plugin-sha-');
	fs.writeFileSync(path.join(plugin, 'kit-build.json'), JSON.stringify({ name: 'kit', version: '1.1.0', tag: 'v1.1.0', commit: t.merged }));
	const seen = [];
	const gh = (args) => {
		seen.push(args);
		if (args.some((a) => String(a).includes('GoudyMT/kit-plugin'))) {
			return { status: 0, stdout: JSON.stringify({ sha: GOOD, commit: { tree: { sha: 'c'.repeat(40) } } }) };
		}
		return t.deps.gh(args);
	};
	const deps = { ...t.deps, gh };
	const namesPlugin = (args) => args.join(' ').includes('GoudyMT/kit-plugin');
	const good = releaseCheck({ ...t.opts, plugin, sha: GOOD }, deps);
	if (!good.ok) faults.push(`matching sha failed: ${good.missing.join(' | ')}`);
	if (!seen.some(namesPlugin)) faults.push('matching sha made no GoudyMT/kit-plugin gh call');
	if (seen.some((a) => namesPlugin(a) && a.join(' ').includes('o/r'))) faults.push('the plugin sha call also names the kit repo');
	seen.length = 0;
	const bad = releaseCheck({ ...t.opts, plugin, sha: BAD }, deps);
	if (bad.ok || !/GoudyMT\/kit-plugin|sha/i.test(bad.missing.join('\n'))) faults.push(`bad sha: ${JSON.stringify(bad.missing)}`);
	seen.length = 0;
	const legacy = releaseCheck({ ...t.opts, plugin }, deps);
	if (!legacy.ok) faults.push(`plugin flag alone failed: ${legacy.missing.join(' | ')}`);
	if (seen.some(namesPlugin)) faults.push('plugin flag alone called GoudyMT/kit-plugin');
	assert.deepEqual(faults, []);
});

// why: catches a release passed on a closeout file nobody committed (U2 committed)
test('release-check with a dirty closeout file on disk reads the committed HEAD copy', () => {
	const REL = 'docs/builds/1.1.0.closeout.json';
	const STEP = 'release title and notes from the build record';
	const written = '# Methodology Kit v1.1.0\n\nOne thing.\n';
	const GOOD = JSON.stringify({ version: '1.1.0', findings: [], tickets: [] });
	const put = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
	// A release whose record, and closeout copy unless committed is null, are committed in the record's folder.
	const release = ({ committed = GOOD, sweep = true, where = 'project' } = {}) => {
		const t = setup();
		t.facts.release = { tagName: 'v1.1.0', name: 'Methodology Kit v1.1.0', isDraft: false, body: written };
		t.deps.notes = () => written;
		t.deps.record = () => {};
		t.dir = t[where];
		put(t.dir, 'docs/builds/1.1.0.json', JSON.stringify({ version: '1.1.0', ...(sweep ? { sweep: { commit: t.merged } } : {}) }));
		if (committed !== null) put(t.dir, REL, committed);
		sh(t.dir, 'add', '-A');
		sh(t.dir, 'commit', '-qm', 'docs: the record');
		return t;
	};
	const go = (t, extra = {}) => { t.lines.length = 0; return releaseCheck({ ...t.opts, ...extra }, t.deps); };
	const sixSteps = (t, what) => {
		const numbered = t.lines.filter((l) => /^\[\d+\/\d+\] /.test(l));
		assert.deepEqual(numbered.map((l) => l.split(' ')[0]), [1, 2, 3, 4, 5, 6].map((n) => `[${n}/6]`), `${what} keeps the six steps: ${t.lines.join('\n')}`);
		assert.ok(t.lines.includes('[3/6] PASS tag v1.1.0 on the merge'), `${what} leaves the tag step as it was: ${t.lines.join('\n')}`);
	};
	const passesClean = (t, what) => {
		assert.equal(go(t).ok, true, `${what} passes: ${t.lines.join('\n')}`);
		sixSteps(t, what);
	};

	passesClean(release(), 'a good committed closeout');
	for (const [what, dirty] of [
		['a dirty copy that is not JSON', (file) => fs.writeFileSync(file, '{ not json')],
		['a dirty copy of another version', (file) => fs.writeFileSync(file, JSON.stringify({ version: '9.9.9', findings: [], tickets: [] }))],
		['a copy deleted on disk', (file) => fs.rmSync(file)],
	]) {
		const t = release();
		dirty(path.join(t.dir, REL));
		passesClean(t, `a good committed closeout under ${what}`);
	}
	passesClean(release({ committed: null, sweep: false }), 'a record with no sweep and no closeout file');

	const stepMissing = (r, t, what) => {
		assert.equal(r.ok, false, `${what} is not a complete release: ${t.lines.join('\n')}`);
		assert.ok(r.missing.some((m) => m.startsWith(`${STEP}: `) && /closeout/i.test(m)), `${what}: the ${STEP} step names the closeout: ${t.lines.join('\n')}`);
	};
	// An edit nobody committed must not switch the check off: the sweep in the record at HEAD still asks for the closeout.
	const dropSweep = (t) => put(t.dir, 'docs/builds/1.1.0.json', JSON.stringify({ version: '1.1.0' }));
	const unswept = release({ committed: null });
	dropSweep(unswept);
	put(unswept.dir, REL, GOOD);
	stepMissing(go(unswept), unswept, 'a committed sweep dropped only on disk, with no committed closeout,');
	sixSteps(unswept, 'a committed sweep dropped only on disk');
	const kept = release();
	dropSweep(kept);
	passesClean(kept, 'a committed sweep dropped only on disk, with a good committed closeout,');
	// The other way round: the sweep in the record on disk asks for the closeout before that record is committed.
	const sweepOnDisk = (t) => put(t.dir, 'docs/builds/1.1.0.json', JSON.stringify({ version: '1.1.0', sweep: { commit: t.merged } }));
	const uncommittedSweep = release({ committed: null, sweep: false });
	sweepOnDisk(uncommittedSweep);
	stepMissing(go(uncommittedSweep), uncommittedSweep, 'a sweep only in the record on disk, with no committed closeout,');
	sixSteps(uncommittedSweep, 'a sweep only in the record on disk');
	const closedFirst = release({ sweep: false });
	sweepOnDisk(closedFirst);
	passesClean(closedFirst, 'a sweep only in the record on disk, with a good committed closeout,');
	for (const [what, committed] of [
		['no committed closeout', null],
		['a committed closeout that is not JSON', '{ not json'],
		['a committed closeout with no findings list', JSON.stringify({ version: '1.1.0', tickets: [] })],
		['a committed closeout whose findings is no list', JSON.stringify({ version: '1.1.0', findings: {}, tickets: [] })],
		['a committed closeout with no tickets list', JSON.stringify({ version: '1.1.0', findings: [] })],
		['a committed closeout of another version', JSON.stringify({ version: '9.9.9', findings: [], tickets: [] })],
	]) {
		const t = release({ committed });
		put(t.dir, REL, GOOD);
		stepMissing(go(t), t, `${what}, under a good copy dirty on disk,`);
		sixSteps(t, what);
	}
	const staged = release({ committed: null });
	put(staged.dir, REL, GOOD);
	sh(staged.dir, 'add', REL);
	stepMissing(go(staged), staged, 'a closeout that is staged and not committed');

	// Deleting the record on disk, committing nothing, must not switch the ask off. The rows are collected so one run
	// shows each that fails.
	const RECORD = 'docs/builds/1.1.0.json';
	const faults = [];
	const soft = (fn) => {
		try {
			fn();
		} catch (e) {
			if (e.code !== 'ERR_ASSERTION') throw e;
			faults.push(e.message);
		}
	};
	const asksCloseout = (r, t, what) => {
		assert.equal(r.ok, false, `${what} is not a complete release: ${t.lines.join('\n')}`);
		assert.ok(r.missing.some((m) => /closeout/i.test(m)), `${what}: a problem line names the closeout: ${t.lines.join('\n')}`);
	};
	soft(() => {
		const t = release({ committed: null });
		fs.rmSync(path.join(t.dir, RECORD));
		asksCloseout(go(t), t, 'a committed sweep whose record is deleted on disk, with no committed closeout,');
	});
	soft(() => {
		const t = release({ committed: null });
		sh(t.dir, 'rm', '-q', RECORD);
		asksCloseout(go(t), t, 'a committed sweep whose record deletion is only staged, with no committed closeout,');
	});
	// The release copy is the other place the record is looked for: here it alone holds the record.
	soft(() => {
		const t = release({ committed: null, where: 'copy' });
		fs.rmSync(path.join(t.copy, RECORD));
		const r = go(t, { copy: t.copy });
		asksCloseout(r, t, 'a record committed in the release copy and deleted on disk, with no committed closeout,');
	});
	soft(() => {
		const t = release();
		fs.rmSync(path.join(t.dir, RECORD));
		assert.equal(go(t).ok, false, `a record deleted on disk is not a complete release, though its closeout is committed: ${t.lines.join('\n')}`);
	});
	// Control: a project with no record at all, on disk or committed, is not asked.
	soft(() => {
		const t = setup();
		t.facts.release = { tagName: 'v1.1.0', name: 'Methodology Kit v1.1.0', isDraft: false, body: written };
		t.deps.record = () => {};
		const r = releaseCheck({ ...t.opts, copy: t.copy }, t.deps);
		assert.equal(r.ok, true, `a project with no record passes: ${t.lines.join('\n')}`);
		assert.ok(!t.lines.some((l) => /closeout|build record/i.test(l)), `a project with no record is not asked: ${t.lines.join('\n')}`);
	});
	assert.deepEqual(faults, []);

	// The record's folder is the one read: here the release copy, whose HEAD leaves the tag (its own step says so).
	const inCopy = release({ where: 'copy' });
	go(inCopy, { copy: inCopy.copy });
	assert.ok(inCopy.lines.some((l) => l.endsWith(`PASS ${STEP}`)), `a closeout committed in the record's folder passes the step: ${inCopy.lines.join('\n')}`);
	const elsewhere = release({ where: 'copy', committed: null });
	put(elsewhere.project, REL, GOOD);
	sh(elsewhere.project, 'add', '-A');
	sh(elsewhere.project, 'commit', '-qm', 'docs: a closeout in another folder');
	put(elsewhere.copy, REL, GOOD);
	stepMissing(go(elsewhere, { copy: elsewhere.copy }), elsewhere, 'a closeout committed outside the record\'s folder');

	// A committed closeout that names the tag's tree buys the tag step nothing.
	const wrong = setup();
	fs.writeFileSync(path.join(wrong.work, 'VERSION'), '1.1.1\n');
	sh(wrong.work, 'commit', '-qam', 'later');
	sh(wrong.work, 'tag', '-f', 'v1.1.0');
	put(wrong.project, 'docs/builds/1.1.0.json', JSON.stringify({ version: '1.1.0', sweep: { commit: wrong.merged, tree: sh(wrong.work, 'rev-parse', 'v1.1.0^{tree}') } }));
	put(wrong.project, REL, JSON.stringify({ version: '1.1.0', findings: [], tickets: [], tree: sh(wrong.work, 'rev-parse', 'v1.1.0^{tree}') }));
	sh(wrong.project, 'add', '-A');
	sh(wrong.project, 'commit', '-qm', 'docs: the record');
	assert.match(all(releaseCheck(wrong.opts, wrong.deps)), /tag v1\.1\.0 .* merge commit's files/, 'the tag step still compares the tag with the merge');
});
