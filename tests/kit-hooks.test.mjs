// Tests for git hooks, the first push check, the folder gate, commit and attribution checks: moved word for word from tests/kit.test.mjs (T10, build 18).

import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import kitTemp from '../project/.claude/kit-temp.cjs';
import { install, foldBack, bump, scrub, snapshot, restore, status as kitStatus, mainProtection, sessionStartReport as kitSessionStart, preCompactReport, promptCheckReport, vaultBackup, projectSlug, newerReleases, lsRemoteCall, tagsOf, render, sourceHooks, measure, measureReal, headings, ledger, build, parseModule, findRules, guardDir, scratch as kitScratch } from '../scripts/kit.mjs';
import { ATTRIBUTION, CORPUS, FAKE_PHRASE, GOOD_MAP, NAMES, ROWS, addThirdParty, canary, canaryLog, canaryRepo, caseKit, commitAll, excludeFile, firstPush, front, g, gitTree, honestBody, kitInstall, leanAudit, localProject, makeKit, makeTemp, mapRepo, mapRun, msgFile, nameRun, notesAudit, overlayKit, phraseLine, promptGate, read, readyProject, released, require, role, ruleFiles, runHook, sessionStartReport, status, stdAudit, trackRun, words } from './kit-helpers.mjs';

// The 1.49.0 commit hook was added from Windows with no executable bit, so off Windows git skipped it and said so
// only in a hint: a commit by a tool-named author went through in a fresh clone.
// why: guards rule:commit-message-format
test('the kit source records its own commit and push hooks as executable, so git runs them off Windows', { windows: 'also' }, () => {
  for (const h of ['commit-msg', 'pre-push']) assert.match(spawnSync('git', ['ls-files', '-s', `.githooks/${h}`], { encoding: 'utf8' }).stdout, /^100755 /, h);
});

// why: guards rule:outward-acts
test('the git pre-push hook is executable, in the kit and where install writes it', { windows: true }, () => {
  for (const h of ['pre-push', 'pre-commit']) assert.match(spawnSync('git', ['ls-files', '-s', `project/.githooks/${h}`], { encoding: 'utf8' }).stdout, /^100755 /, h);
  if (process.platform !== 'win32') {
    const proj = makeTemp('hookmode-');
    install({ kit: path.resolve('.'), target: 'project', projectDir: proj, home: makeTemp('home-') });
    assert.ok(fs.statSync(path.join(proj, '.githooks', 'pre-push')).mode & 0o111, 'git skips a hook without the execute bit');
  }
});

// why: guards rule:sub-agent-verification
test('the checker clean-tree stop sees a change in another worktree of the same repo', () => {
  const dir = gitTree();
  const other = path.join(path.dirname(dir), `${path.basename(dir)}-wt`);
  spawnSync('git', ['-C', dir, 'worktree', 'add', '-q', other], { encoding: 'utf8' });
  const s = { cwd: dir, session_id: `t-${Date.now()}-${Math.random()}` };
  runHook('user/kit-hooks/clean-tree.cjs', { ...s, hook_event_name: 'PreToolUse' });
  fs.writeFileSync(path.join(other, 'a.js'), 'changed in the builder worktree\n');
  assert.equal(runHook('user/kit-hooks/clean-tree.cjs', { ...s, hook_event_name: 'Stop' }).status, 2);
});

// why: guards rule:kit-stays-local
test('the install keeps every kit file out of git, and git status shows only the project', () => {
  const dir = localProject();
  fs.mkdirSync(path.join(dir, '.git', 'info'), { recursive: true });
  fs.writeFileSync(excludeFile(dir), '# my own line\n*.log\n');
  kitInstall(dir);
  const text = read(excludeFile(dir));
  assert.match(text, /^\*\.log$/m, 'the owner\'s own lines stay');
  assert.match(text, /^# kit:begin/m);
  assert.deepEqual(g(dir, 'status', '--porcelain', '--untracked-files=all').stdout.trim().split('\n'), ['?? main.py']);
  // A reinstall replaces the block, never adds a second one.
  kitInstall(dir);
  assert.equal(read(excludeFile(dir)).match(/# kit:begin/g).length, 1);
});

// why: guards rule:first-push-gate
test('the owner can choose to track the kit, and a folder without git is left alone', () => {
  const dir = localProject();
  kitInstall(dir);
  fs.writeFileSync(path.join(dir, '.kit', 'tracking.json'), '{ "kit": "tracked" }\n');
  kitInstall(dir);
  // Tracked: every kit file may go in the repo except the private ones (the owner, 2026-10-31).
  assert.notEqual(g(dir, 'check-ignore', '-q', 'AGENTS.md').status, 0, 'a kit file can be tracked');
  assert.equal(g(dir, 'check-ignore', '-q', 'CLAUDE.md').status, 0, "the kit's CLAUDE.md stays private");
  const plain = makeTemp('nogit-');
  kitInstall(plain);
  assert.ok(!fs.existsSync(path.join(plain, '.git')), 'the install never makes a repo');
});

// why: guards rule:first-push-gate
test('the first push check passes a clean history and records the commit it checked', () => {
  const dir = readyProject({ track: ['main.py', '_Session Log.md'] });
  g(dir, 'add', '-f', '_Session Log.md');
  commitAll(dir, 'show growth');
  const r = firstPush(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(read(path.join(dir, '.git', 'kit-first-push-ok')).trim(), g(dir, 'rev-parse', 'HEAD').stdout.trim());
});

// why: guards rule:first-push-gate (N9): a public repo goes out with GitHub's secret scanning and push protection
// named when either is off, and an unanswered question is never read as "on".
test('the first push check names a public GitHub repo whose secret scanning or push protection is off', async () => {
  const { scanningNotes, githubRepos } = await import(pathToFileURL(path.resolve('project/.claude/github-scanning.mjs')).href);
  const remotes = 'origin\thttps://github.com/pat/app.git (fetch)\norigin\thttps://github.com/pat/app.git (push)\nmine\tgit@github.com:pat/tool.git (push)\nlab\thttps://gitlab.com/pat/x.git (push)\nodd\thttps://github.com/pat/a;b (push)\n';
  assert.deepEqual(githubRepos(remotes), ['pat/app', 'pat/tool'], 'only plain GitHub names reach the API');
  const asked = [];
  const answers = { 'repos/pat/app': 'false disabled enabled', 'repos/pat/tool': 'false enabled enabled' };
  // K5, the 1.27.0 sweep: the call names github.com, so a GH_HOST or an enterprise-only login never gets the repo name.
  const gh = (args) => {
    const at = args.indexOf('--hostname');
    assert.equal(args[at + 1], 'github.com', 'the gh call names no host');
    const repo = args.find((a) => a.startsWith('repos/'));
    asked.push(repo);
    return { status: 0, stdout: answers[repo] + '\n', stderr: '' };
  };
  const notes = scanningNotes(remotes, gh);
  assert.deepEqual(asked, ['repos/pat/app', 'repos/pat/tool']);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /pat\/app is public.*secret scanning disabled.*push protection enabled/);
  assert.deepEqual(scanningNotes('o\thttps://github.com/pat/app (push)\n', () => ({ status: 0, stdout: 'true null null\n' })), [], 'a private repo');
  const down = scanningNotes('o\thttps://github.com/pat/app (push)\n', () => ({ status: 1, stdout: '', stderr: 'gh: not logged in\n' }));
  assert.match(down[0], /GitHub did not say whether pat\/app[\s\S]*not logged in/);
  assert.match(scanningNotes('o\thttps://github.com/pat/app (push)\n', () => ({ status: 0, stdout: '\n' }))[0], /did not say/, 'an empty answer is not "on"');
});

// why: guards rule:first-push-gate
test('the first push check fails on a kit file anywhere in history, even after it was deleted', () => {
  const dir = readyProject();
  g(dir, 'add', '-f', 'AGENTS.md');
  commitAll(dir, 'oops', true);
  g(dir, 'rm', '-q', '--cached', 'AGENTS.md');
  commitAll(dir, 'remove it');
  const r = firstPush(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /AGENTS\.md/);
  assert.ok(!fs.existsSync(path.join(dir, '.git', 'kit-first-push-ok')));
});

// why: guards rule:first-push-gate
test('the first push check fails on a never path, a missing tracked file, a secret and a missing exclude block', () => {
  const dir = readyProject({ track: ['report.pdf'], never: ['school/**'] });
  fs.mkdirSync(path.join(dir, 'school'));
  fs.writeFileSync(path.join(dir, 'school', 'rubric.txt'), 'graded\n');
  const secret = 'sk-ant-' + 'a1B2'.repeat(8);
  fs.writeFileSync(path.join(dir, 'config.py'), `KEY = "${secret}"\n`);
  fs.writeFileSync(path.join(dir, '.env'), 'X=1\n');
  commitAll(dir, 'more', true);
  fs.writeFileSync(excludeFile(dir), '');
  const r = firstPush(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /school\/rubric\.txt/);
  assert.match(r.stdout, /report\.pdf/);
  assert.match(r.stdout, /config\.py/);
  assert.match(r.stdout, /\.env/);
  assert.match(r.stdout, /exclude/i);
  assert.ok(!r.stdout.includes(secret), 'a secret value is never printed');
});

// why: guards rule:first-push-gate
test('the pre-push hook blocks a first push the check did not pass, and leaves later pushes alone', { windows: true }, () => {
  const dir = readyProject({ track: ['main.py'] });
  const bare = makeTemp('bare-');
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(dir, 'remote', 'add', 'origin', bare);
  const sha = g(dir, 'rev-parse', 'HEAD').stdout.trim();
  // K215 (build 23a): the owner's own push (KIT_OWNER_PUSH) runs on the owner's fresh pop-up yes to it, one per push.
  // The installed owner-yes.cjs reads the Claude folder install wrote into it, so the yes goes there.
  const homeIn = JSON.parse(/const INSTALLED_HOME = (".*?");/.exec(fs.readFileSync(path.join(dir, '.claude', 'owner-yes.cjs'), 'utf8'))[1]);
  const cfg = homeIn.startsWith('{{') ? makeTemp('cfg-') : homeIn;
  const tap = (act) => {
    const SID = '11111111-2222-3333-4444-555555555555';
    const at = new Date().toISOString();
    const q = `May I run \`${act}\`?`;
    const id = `toolu_ask_${crypto.randomBytes(6).toString('hex')}`;
    const qs = [{ question: q, header: 'Owner yes', multiSelect: false, options: [{ label: 'Yes', description: '' }, { label: 'No', description: '' }] }];
    const lines = [{ type: 'assistant', isSidechain: false, timestamp: at, message: { content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: qs } }] } },
      { type: 'user', isSidechain: false, timestamp: at, permissionDecision: { decision: 'accept', source: 'user_temporary' }, toolUseResult: { questions: qs, answers: { [q]: 'Yes' } }, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'answered' }] } }];
    const file = path.join(cfg, 'projects', fs.realpathSync.native(dir).replace(/[^A-Za-z0-9]/g, '-'), `${SID}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    return { CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_SESSION_ID: SID };
  };
  const owner = () => ({ PATH: process.env.PATH, KIT_OWNER_PUSH: '1', ...tap('git push origin feat/first') });
  const hook = () => spawnSync('sh', [path.join(dir, '.githooks', 'pre-push'), 'origin', bare], { encoding: 'utf8', cwd: dir,
    input: `refs/heads/feat/first ${sha} refs/heads/feat/first ${'0'.repeat(40)}\n`, env: owner() });
  const blocked = hook();
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /first-push-check/);
  assert.equal(firstPush(dir).status, 0);
  assert.equal(hook().status, 0, 'the checked commit may go');
  fs.writeFileSync(path.join(dir, 'main.py'), 'print(2)\n');
  commitAll(dir, 'after the check');
  const later = spawnSync('sh', [path.join(dir, '.githooks', 'pre-push'), 'origin', bare], { encoding: 'utf8', cwd: dir,
    input: `refs/heads/feat/first ${g(dir, 'rev-parse', 'HEAD').stdout.trim()} refs/heads/feat/first ${'0'.repeat(40)}\n`, env: owner() });
  assert.notEqual(later.status, 0, 'a commit made after the check is checked again');
  g(dir, 'update-ref', 'refs/remotes/origin/main', sha);
  const after = spawnSync('sh', [path.join(dir, '.githooks', 'pre-push'), 'origin', bare], { encoding: 'utf8', cwd: dir,
    input: `refs/heads/feat/first ${g(dir, 'rev-parse', 'HEAD').stdout.trim()} refs/heads/feat/first ${sha}\n`, env: owner() });
  assert.equal(after.status, 0, 'once the remote has a branch, the gate is done');
});

// Found while planning for other AI tools: a slip must be stopped where it happens, not only at the first push.
// why: guards rule:outward-acts
test('the install turns on the kit git hooks, and leaves another hook manager alone', () => {
  const dir = localProject();
  kitInstall(dir);
  // Absolute, so an agent worktree runs the same hooks; a relative value from an earlier install is upgraded.
  const abs = path.join(dir, '.githooks').split(path.sep).join('/');
  assert.equal(g(dir, 'config', 'core.hooksPath').stdout.trim(), abs);
  g(dir, 'config', 'core.hooksPath', '.githooks');
  kitInstall(dir);
  assert.equal(g(dir, 'config', 'core.hooksPath').stdout.trim(), abs);
  const husky = localProject();
  g(husky, 'config', 'core.hooksPath', '.husky');
  kitInstall(husky);
  assert.equal(g(husky, 'config', 'core.hooksPath').stdout.trim(), '.husky', 'the owner\'s hook manager stays; setup says to add the checks there');
});

// why: guards rule:first-push-gate
test('the pre-commit hook blocks staging a kit file, a never path or a secret file, and allows tracked choices', { windows: true }, () => {
  const dir = readyProject({ track: ['main.py', '_Session Log.md'], never: ['school/**'] });
  const commit = () => spawnSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'chore: x'], { encoding: 'utf8', env: { ...process.env } });
  g(dir, 'add', '-f', 'AGENTS.md');
  let r = commit();
  assert.notEqual(r.status, 0, 'a kit file');
  assert.match(r.stdout + r.stderr, /AGENTS\.md/);
  g(dir, 'reset', '-q');
  fs.mkdirSync(path.join(dir, 'school'));
  fs.writeFileSync(path.join(dir, 'school', 'quiz.txt'), 'q\n');
  g(dir, 'add', 'school/quiz.txt');
  assert.notEqual(commit().status, 0, 'a never path');
  g(dir, 'reset', '-q');
  fs.writeFileSync(path.join(dir, '.env'), 'X=1\n');
  g(dir, 'add', '.env');
  assert.notEqual(commit().status, 0, 'a secret file');
  g(dir, 'reset', '-q');
  g(dir, 'add', '-f', '_Session Log.md');
  assert.equal(commit().status, 0, 'a kit file the owner chose to track');
});

// why: guards rule:first-push-gate
test('the first push check fails on a never path that is in the folder but not ignored', () => {
  const dir = readyProject({ track: ['main.py'], never: ['school/**'] });
  fs.mkdirSync(path.join(dir, 'school'));
  fs.writeFileSync(path.join(dir, 'school', 'rubric.txt'), 'graded\n');
  const r = firstPush(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL.*ignored[\s\S]*school\/rubric\.txt/);
  fs.writeFileSync(path.join(dir, '.gitignore'), 'school/\n');
  commitAll(dir, 'ignore school');
  assert.equal(firstPush(dir).status, 0, firstPush(dir).stdout);
});

// Found in review of the first push gate: each of these let a slip through or blocked a clean push.
// why: guards rule:first-push-gate
test('the first push check sees a file added while resolving a merge', () => {
  const dir = readyProject({ track: ['main.py'], never: ['school/**'] });
  g(dir, 'checkout', '-q', '-b', 'side');
  fs.writeFileSync(path.join(dir, 'side.txt'), 's\n');
  commitAll(dir, 'side');
  g(dir, 'checkout', '-q', '-');
  fs.writeFileSync(path.join(dir, 'main.py'), 'print(3)\n');
  commitAll(dir, 'main');
  g(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'merge', '-q', '--no-commit', 'side');
  fs.mkdirSync(path.join(dir, 'school'));
  fs.writeFileSync(path.join(dir, 'school', 'inmerge.txt'), 'x\n');
  g(dir, 'add', '-f', 'school/inmerge.txt');
  g(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'merge', '--no-verify');
  g(dir, 'rm', '-rq', '--cached', 'school');
  commitAll(dir, 'drop it', true);
  const r = firstPush(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /school\/inmerge\.txt/);
});

// why: guards rule:first-push-gate
test('the first push check reads a folder-style never entry, and fails an empty or ignored track entry', () => {
  for (const never of ['school/', 'school']) {
    const dir = readyProject({ track: ['main.py'], never: [never] });
    fs.mkdirSync(path.join(dir, 'school'));
    fs.writeFileSync(path.join(dir, 'school', 'rubric.txt'), 'graded\n');
    g(dir, 'add', '-f', 'school/rubric.txt');
    commitAll(dir, 'slip', true);
    assert.match(firstPush(dir).stdout, /FAIL  no never-list path[\s\S]*school\/rubric\.txt/, never);
  }
  assert.match(firstPush(readyProject()).stdout, /FAIL  every file in track is tracked[\s\S]*track is empty/);
  // A file named outright in track that git ignores is a wanted file left out (ignored files inside a tracked
  // folder are fine: see the next test but one).
  const dir = readyProject({ track: ['main.py', 'src/**', 'src/b.py'] });
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.py'), 'a\n');
  fs.writeFileSync(path.join(dir, 'src', 'b.py'), 'b\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'src/b.py\n');
  commitAll(dir, 'src');
  assert.match(firstPush(dir).stdout, /FAIL  every file in track is tracked[\s\S]*src\/b\.py/);
});

// why: guards rule:first-push-gate
test('the first push check finds the kit\'s own folder in history and lets reviewed secret hits pass', () => {
  const dir = readyProject({ track: ['main.py'] });
  g(dir, 'add', '-f', '.kit/kit-version.json');
  commitAll(dir, 'slip', true);
  assert.match(firstPush(dir).stdout, /\.kit\/kit-version\.json/);
  const ok = readyProject({ track: ['main.py', 'robots.js'], reviewedSecrets: ['robots.js'] });
  fs.writeFileSync(path.join(ok, 'robots.js'), `const ROBOTS_TOKEN = '${'public-robots-'.repeat(2)}';\n`);
  commitAll(ok, 'robots', true);
  assert.equal(firstPush(ok).status, 0, firstPush(ok).stdout);
});

// why: guards rule:first-push-gate
test('the first push gate stays on when the new remote already has a README, and lets a tag of the cleared commit go', () => {
  const dir = readyProject({ track: ['main.py'] });
  const bare = makeTemp('bare-');
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  const seed = makeTemp('seed-');
  g(seed, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(seed, 'README.md'), '# made on the host\n');
  commitAll(seed, 'readme');
  g(seed, 'push', '-q', bare, 'main');
  g(dir, 'remote', 'add', 'origin', bare);
  g(dir, 'fetch', '-q', 'origin');
  const push = (sha, ref = 'refs/heads/feat/first') => spawnSync('sh', [path.join(dir, '.githooks', 'pre-push'), 'origin', bare], { encoding: 'utf8', cwd: dir,
    input: `${ref} ${sha} ${ref} ${'0'.repeat(40)}\n`, env: { PATH: process.env.PATH } });
  const head = g(dir, 'rev-parse', 'HEAD').stdout.trim();
  assert.notEqual(push(head).status, 0, 'the fetched README branch does not end the gate');
  assert.equal(firstPush(dir).status, 0);
  g(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'tag', '-a', 'v0.1', '-m', 'first');
  assert.equal(push(g(dir, 'rev-parse', 'v0.1').stdout.trim(), 'refs/heads/feat/tagged').status, 0, 'an annotated tag of the cleared commit, sent by a branch ref (a tag push itself takes a yes from the owner, K163)');
  // Once the cleared commit is on the remote, later pushes are left to the commit check.
  g(dir, 'update-ref', 'refs/remotes/origin/main', head);
  fs.writeFileSync(path.join(dir, 'main.py'), 'print(9)\n');
  commitAll(dir, 'later');
  assert.equal(push(g(dir, 'rev-parse', 'HEAD').stdout.trim()).status, 0);
});

// why: guards rule:first-push-gate
test('the install keeps the never list private in the exclude block', () => {
  const dir = readyProject({ track: ['main.py'], never: ['school/**'] });
  kitInstall(dir);
  assert.match(read(excludeFile(dir)), /^\/school\/\*\*$/m);
  fs.mkdirSync(path.join(dir, 'school'));
  fs.writeFileSync(path.join(dir, 'school', 'x.txt'), 'x\n');
  assert.equal(g(dir, 'status', '--porcelain').stdout.trim(), '');
});

// why: guards rule:first-push-gate
test('a project already pushed before the kit came is not held by the first push gate', () => {
  const origin = readyProject({ track: ['main.py'] });
  const bare = makeTemp('bare-');
  // Named, so the clone checks out main whatever the machine's default branch is (CI's is master).
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(origin, 'push', '-q', '--no-verify', bare, 'HEAD:refs/heads/main');
  const clone = makeTemp('clone-');
  g(clone, 'clone', '-q', bare, '.');
  kitInstall(clone);
  fs.writeFileSync(path.join(clone, 'main.py'), 'print(5)\n');
  commitAll(clone, 'work');
  const r = spawnSync('sh', [path.join(clone, '.githooks', 'pre-push'), 'origin', bare], { encoding: 'utf8', cwd: clone,
    input: `refs/heads/feat/first ${g(clone, 'rev-parse', 'HEAD').stdout.trim()} refs/heads/feat/first ${'0'.repeat(40)}\n`, env: { PATH: process.env.PATH } });
  assert.equal(r.status, 0, r.stderr);
});

// Rule review 2026-10-31: a commit made off the owner's machine skips the pre-commit secret check, so CI scans the
// branch's added lines and new file names with the same patterns, and never prints a value.
// why: guards rule:first-push-gate
test('the branch secret scan fails on a secret-shaped value or file and stays quiet on a commit hash', () => {
  const SCAN = path.resolve('project/.claude/secret-shapes.mjs');
  const repo = (files) => {
    const dir = makeTemp('shapes-');
    g(dir, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
    commitAll(dir, 'base', true);
    g(dir, 'checkout', '-q', '-b', 'feat/x');
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
    commitAll(dir, 'change', true);
    return spawnSync('node', [SCAN, 'main'], { encoding: 'utf8', cwd: dir });
  };
  const token = 'ghp_' + 'A1b2C3d4E5'.repeat(4);
  const leak = repo({ 'config.js': `const t = '${token}';\n` });
  assert.equal(leak.status, 1, leak.stdout);
  assert.match(leak.stdout, /github token in config\.js/);
  assert.ok(!leak.stdout.includes(token), 'the value is never printed');
  assert.equal(repo({ '.env': 'A=1\n' }).status, 1, 'a secret file name');
  // A tracked file renamed to a secret name adds no line, so only the file check can see it.
  const dir = makeTemp('shapes-');
  g(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'settings.txt'), 'A=1\nB=2\nC=3\n');
  commitAll(dir, 'base', true);
  g(dir, 'checkout', '-q', '-b', 'feat/x');
  g(dir, 'mv', 'settings.txt', '.env');
  commitAll(dir, 'rename', true);
  assert.equal(spawnSync('node', [SCAN, 'main'], { encoding: 'utf8', cwd: dir }).status, 1, 'a rename to a secret file name');
  const option = spawnSync('node', [SCAN, '--output=x'], { encoding: 'utf8', cwd: dir });
  assert.equal(option.status, 2, 'a base that reads as an option is refused');
  assert.ok(!fs.existsSync(path.join(dir, 'x...HEAD')) && !fs.existsSync(path.join(dir, 'x')));
  const clean = repo({ 'notes.md': `pinned to ${'3d3c42e5aac5ba805825da76410c181273ba90b1'}\n` });
  assert.equal(clean.status, 0, clean.stdout);
  assert.match(clean.stdout, /NO SECRET SHAPES/);
});

// Found in the re-check: the done mark and the track check each had a case that let a slip out or blocked for good.
// why: guards rule:outward-acts
test('a new project that pulled the host README before the install is still held by the gate', () => {
  const dir = readyProject({ track: ['main.py'] });
  const bare = makeTemp('bare-');
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  const seed = makeTemp('seed-');
  g(seed, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(seed, 'README.md'), '# made on the host\n');
  commitAll(seed, 'readme');
  g(seed, 'push', '-q', bare, 'main');
  g(dir, 'remote', 'add', 'origin', bare);
  g(dir, 'fetch', '-q', 'origin');
  g(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'merge', '-q', '--no-verify', '--allow-unrelated-histories', '-m', 'take readme', 'origin/main');
  kitInstall(dir);
  const r = spawnSync('sh', [path.join(dir, '.githooks', 'pre-push'), 'origin', bare], { encoding: 'utf8', cwd: dir,
    input: `refs/heads/main ${g(dir, 'rev-parse', 'HEAD').stdout.trim()} refs/heads/main ${'0'.repeat(40)}\n`, env: { PATH: process.env.PATH } });
  assert.notEqual(r.status, 0, 'our own first commit is not on the host yet');
});

// why: guards rule:outward-acts
test('a project pushed by URL before the kit is let through once a fetch shows its history on the remote', () => {
  const dir = readyProject({ track: ['main.py'] });
  const bare = makeTemp('bare-');
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(dir, 'push', '-q', '--no-verify', bare, 'HEAD:refs/heads/main');
  g(dir, 'remote', 'add', 'origin', bare);
  g(dir, 'fetch', '-q', 'origin');
  fs.writeFileSync(path.join(dir, 'main.py'), 'print(7)\n');
  commitAll(dir, 'more');
  const r = spawnSync('sh', [path.join(dir, '.githooks', 'pre-push'), 'origin', bare], { encoding: 'utf8', cwd: dir,
    input: `refs/heads/feat/first ${g(dir, 'rev-parse', 'HEAD').stdout.trim()} refs/heads/feat/first ${'0'.repeat(40)}\n`, env: { PATH: process.env.PATH } });
  assert.equal(r.status, 0, r.stderr);
});

// why: guards rule:first-push-gate
test('the track check accepts ignored files inside a tracked folder, and never says to force-add a secret', () => {
  const dir = readyProject({ track: ['main.py', 'src/'] });
  fs.mkdirSync(path.join(dir, 'src', '__pycache__'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'a.py'), 'a\n');
  fs.writeFileSync(path.join(dir, 'src', '.env'), 'X=1\n');
  fs.writeFileSync(path.join(dir, 'src', '__pycache__', 'a.pyc'), 'c\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.env\n__pycache__/\n');
  commitAll(dir, 'src');
  const r = firstPush(dir);
  assert.equal(r.status, 0, r.stdout);
});

// why: guards rule:first-push-gate
test('a stash is never pushed, so the first push check leaves it out', () => {
  const dir = readyProject({ track: ['main.py'] });
  fs.writeFileSync(path.join(dir, '.env'), 'X=1\n');
  g(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'stash', 'push', '-q', '-u');
  assert.equal(firstPush(dir).status, 0, firstPush(dir).stdout);
});

// Found in a long real run: in the desktop app an agent hands its report back through a tool call, so the stop
// event carries no text message. The canary reads the report from the agent's own transcript instead.
// why: guards rule:agent-canary
test('the canary reads a report handed back through a tool, from the agent transcript', () => {
  const dir = canaryRepo();
  const transcript = (msg) => {
    const f = path.join(makeTemp('tr-'), 'agent.jsonl');
    const lines = [
      { type: 'user', message: { role: 'user', content: 'brief' } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: '' }] } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'SubagentHandback', input: { message: msg } }] } },
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } },
    ];
    fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    return f;
  };
  const stop = (id, f) => canary({ cwd: dir, hook_event_name: 'SubagentStop', agent_type: 'reviewer', agent_id: id, agent_transcript_path: f }).status;
  assert.equal(stop('h1', transcript(`${FAKE_PHRASE}\nFindings: none`)), 0);
  assert.equal(stop('h2', transcript('Findings: none')), 2);
  assert.equal(stop('h3', path.join(os.tmpdir(), 'no-such-transcript.jsonl')), 0, 'no readable report stays unchecked');
  assert.deepEqual(canaryLog(dir).map((e) => e.result), ['hit', 'miss', 'unchecked']);
});

// why: guards rule:kit-stays-local
test('a team repo with a tracked CLAUDE.md gets the kit as an overlay: CLAUDE.local.md, host-owned, nothing flagged or untracked', () => {
  const { kit, home, proj } = overlayKit();
  commitAll(proj, 'team', true);
  const r = install({ kit, home, target: 'project', projectDir: proj });
  assert.equal(read(path.join(proj, 'CLAUDE.md')), "# The team's own rules\n", 'the team file is untouched');
  assert.ok(r.created.includes('CLAUDE.local.md'));
  assert.deepEqual(r.hostOwned, ['CLAUDE.md']);
  assert.ok(!r.skipped.some((s) => s.file === 'CLAUDE.md'), 'host-owned, not skipped');
  const local = read(path.join(proj, 'CLAUDE.local.md'));
  assert.match(local, /here is owned by the host repo/);
  assert.match(local, /^@AGENTS\.md$/m);
  assert.match(local, /sweep tier/);
  assert.deepEqual(JSON.parse(read(path.join(proj, '.kit', 'kit-version.json'))).hostOwned, ['CLAUDE.md']);
  fs.writeFileSync(path.join(proj, '.claude', 'skill-cases.local.json'), '{"on":[]}');
  assert.equal(g(proj, 'status', '--porcelain').stdout.trim(), '', 'git status stays clean');
  assert.doesNotMatch(sessionStartReport({ kit, home, projectDir: proj }), /CLAUDE\.md/);
  assert.ok(!foldBack({ kit, home, target: 'project', projectDir: proj }).conflict.includes('CLAUDE.md'));
  // A second install keeps the overlay as it is.
  const again = install({ kit, home, target: 'project', projectDir: proj });
  assert.ok(!again.created.includes('CLAUDE.local.md') && !again.skipped.some((s) => s.file === 'CLAUDE.md'));
});

// why: guards rule:kit-stays-local
test("an untracked CLAUDE.md of the owner's own is skipped with a pointer to --overlay, and --overlay applies it", () => {
  const { kit, home, proj } = overlayKit();
  const r = install({ kit, home, target: 'project', projectDir: proj });
  assert.match(r.skipped.find((s) => s.file === 'CLAUDE.md').reason, /--overlay/);
  assert.equal(fs.existsSync(path.join(proj, 'CLAUDE.local.md')), false);
  const o = install({ kit, home, target: 'project', projectDir: proj, overlay: true });
  assert.ok(o.created.includes('CLAUDE.local.md'));
  const plain = makeKit();
  fs.writeFileSync(path.join(plain.kit, 'project/CLAUDE.md'), '# Kit CLAUDE\n');
  install({ kit: plain.kit, home: plain.home, target: 'project', projectDir: plain.proj });
  assert.equal(fs.existsSync(path.join(plain.proj, 'CLAUDE.local.md')), false, "no overlay where CLAUDE.md is the kit's");
});

// why: catches a break at scripts/kit.mjs:547 that no other test catches
test('an overlay on a repo that also owns its AGENTS.md says the kit core needs a home', () => {
  const { kit, home, proj } = overlayKit();
  fs.writeFileSync(path.join(proj, 'AGENTS.md'), "# The team's agents file\n");
  commitAll(proj, 'team', true);
  const r = install({ kit, home, target: 'project', projectDir: proj });
  assert.match(r.skipped.find((s) => s.file === 'AGENTS.md').reason, /CLAUDE\.local\.md imports it/);
});

// The owner, 2026-10-31: the kit's own CLAUDE.md never goes public, whatever tracking.json says, and it works beside
// a host's CLAUDE.md through the overlay.
// why: guards rule:first-push-gate
test("the kit's CLAUDE.md and CLAUDE.local.md stay out of git even when the kit is tracked or they are listed in track", () => {
  const dir = localProject();
  kitInstall(dir);
  fs.writeFileSync(path.join(dir, '.kit', 'tracking.json'), JSON.stringify({ kit: 'tracked', track: ['CLAUDE.md', 'CLAUDE.local.md', 'main.py'] }));
  kitInstall(dir);
  assert.equal(g(dir, 'check-ignore', '-q', 'CLAUDE.md').status, 0, 'still excluded in tracked mode');
  assert.equal(g(dir, 'check-ignore', '-q', 'CLAUDE.local.md').status, 0);
  // The backups install keeps hold the owner's text, private files included (the review of ccdbdee).
  assert.equal(g(dir, 'check-ignore', '-q', '.kit/kit-backups/x/CLAUDE.local.md').status, 0, 'backups stay out in tracked mode');
  g(dir, 'add', 'main.py');
  g(dir, 'add', '-f', 'CLAUDE.md');
  const staged = spawnSync('node', [path.join(dir, '.claude', 'first-push-check.mjs'), '--staged'], { encoding: 'utf8', cwd: dir });
  assert.equal(staged.status, 1, staged.stderr);
  assert.match(staged.stderr, /CLAUDE\.md:[\s\S]*never goes public/);
  commitAll(dir, 'slip', true);
  const r = firstPush(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /CLAUDE\.md/);
});

// why: guards rule:first-push-gate
test("a host-owned CLAUDE.md is the host's to track", () => {
  const { kit, home, proj } = overlayKit();
  commitAll(proj, 'team', true);
  install({ kit, home, target: 'project', projectDir: proj });
  assert.notEqual(g(proj, 'check-ignore', '-q', 'CLAUDE.md').status, 0, "the host's file is not hidden");
  assert.equal(g(proj, 'check-ignore', '-q', 'CLAUDE.local.md').status, 0);
});

// why: guards rule:outward-acts
test('the project hook stops every prompt when the Claude config folder has no kit, and lets the install through', () => {
  const proj = makeTemp('gate-');
  const empty = makeTemp('cfg-');
  const env = { KIT_CLAUDE_HOME: empty, CLAUDE_PROJECT_DIR: proj };
  const hook = path.resolve('project/.claude/kit-hook.cjs');
  const stop = spawnSync('node', [hook, 'prompt'], { input: JSON.stringify({ prompt: 'build the feature' }), encoding: 'utf8', env: { ...process.env, ...env } });
  const out = JSON.parse(stop.stdout);
  assert.equal(out.decision, 'block');
  assert.ok(out.reason.includes(empty.split(path.sep).join('/')), out.reason);
  assert.match(out.reason, /install user/);
  const fix = spawnSync('node', [hook, 'prompt'], { input: JSON.stringify({ prompt: 'run node kit.mjs install user' }), encoding: 'utf8', env: { ...process.env, ...env } });
  assert.notEqual((fix.stdout ? JSON.parse(fix.stdout) : {}).decision, 'block');
});

// why: guards rule:ci-gate
test('the user-level gate stops a prompt in a folder without the kit, until it is installed or the folder opts out', () => {
  const gate = path.resolve('user/kit-hooks/kit-gate.cjs');
  const dir = localProject();
  const stopped = promptGate(gate, { cwd: dir, prompt: 'fix the bug' });
  assert.equal(stopped.decision, 'block');
  assert.match(stopped.reason, /methodology-kit/);
  assert.notEqual(promptGate(gate, { cwd: dir, prompt: '/methodology-kit existing' }).decision, 'block', 'the fix itself runs');
  kitInstall(dir);
  assert.notEqual(promptGate(gate, { cwd: path.join(dir), prompt: 'fix the bug' }).decision, 'block', 'installed');
  const other = localProject();
  fs.mkdirSync(path.join(other, '.kit'));
  fs.writeFileSync(path.join(other, '.kit', 'no-kit'), '');
  assert.notEqual(promptGate(gate, { cwd: other, prompt: 'hi' }).decision, 'block', 'opted out');
});

// why: guards rule:ci-gate
test('the user install wires the gate into the Claude config folder settings once, keeping what is there', () => {
  const { kit, home } = makeKit();
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [] }] } }));
  install({ kit, home, target: 'user' });
  install({ kit, home, target: 'user' });
  const s = JSON.parse(read(path.join(home, 'settings.json')));
  assert.equal(s.model, 'x');
  assert.ok(s.hooks.Stop);
  const gates = s.hooks.UserPromptSubmit.flatMap((h) => h.hooks).filter((h) => (h.args || []).join(' ').includes('kit-gate.cjs'));
  assert.equal(gates.length, 1);
});

// IR-2026-10-31-commit-check-cannot-see-a-worktree-s-staged-files: builders commit in their own worktrees, and the
// commit check read the main checkout's index (or, with a relative hooks path, never ran there at all).
// why: guards rule:first-push-gate
test('the commit check runs in an agent worktree and reads that worktree\'s staged files', () => {
  const dir = readyProject();
  const wt = path.join(dir, '.claude', 'worktrees', 'unit-1');
  assert.equal(g(dir, 'worktree', 'add', '-q', '-b', 'unit-1', wt).status, 0);
  fs.writeFileSync(path.join(wt, '.env'), 'X=1\n');
  g(wt, 'add', '-f', '.env');
  const blocked = g(wt, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'chore: slip');
  assert.notEqual(blocked.status, 0, 'the worktree commit is checked');
  assert.match(blocked.stderr, /\.env: a secret-shaped file/);
  g(wt, 'rm', '-q', '--cached', '.env');
  fs.writeFileSync(path.join(wt, 'ok.py'), 'print(2)\n');
  g(wt, 'add', 'ok.py');
  const ok = g(wt, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'chore: fine');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout + ok.stderr, /Commit check: PASS/, 'a run is visible');
});

// M28: CI runs this audit on every PR, and it caught 1 of 13 logic breaks. Each case is a slip a writer really makes,
// and must fail exactly its own row: a row that stops failing, or starts failing a good body, shows here.
// why: guards rule:pr-body
test('the lean PR-body audit fails each real slip on its own row, and only that row, at each limit', () => {
  const dir = makeTemp('lean-');
  const lean = read(path.resolve('user/skills/pr-body/examples/lean.md'));
  const title = lean.split('\n')[0].replace(/^## [A-Za-z ]+: /, 'feat: ');
  let last = '';
  const fails = (body, t = title) => {
    const f = path.join(dir, 'body.md');
    fs.writeFileSync(f, body);
    const r = spawnSync('node', [path.resolve('project/.claude/pr-body-audit-lean.mjs'), f, t], { encoding: 'utf8', cwd: dir });
    const out = r.stdout.split('\n').filter((l) => /^(PASS|FAIL) {2}/.test(l));
    assert.deepEqual(out.map((l) => ROWS.find((n) => l.slice(6).startsWith(n))), ROWS, 'every row is reported, in order');
    const rows = out.filter((l) => l.startsWith('FAIL')).map((l) => ROWS.find((n) => l.slice(6).startsWith(n)));
    assert.equal(r.status, rows.length ? 1 : 0, r.stdout);
    assert.match(r.stdout, rows.length ? /AUDIT FAILED\s*$/ : /AUDIT PASSED\s*$/);
    last = r.stdout;
    return rows;
  };
  const ROWS = ['no unclosed code fence', 'no attribution block', 'title is type: subject, at most 72 with the squash suffix (smaller PR)', 'H1 is <Area>: <line>, no type prefix', 'H1 line carries the title subject',
    'H1 area does not repeat the subject', 'every line <= 110', '0 non-ASCII characters', 'no mechanism or AI words', 'no vault paths', 'framing summary before Changes',
    'Changes / Gates / Notes, in order', 'no Visuals section in a Lean body', 'every gate ticked', 'review names the dimensions', 'review names the sweep tier', 'no spaced dashes in prose',
    'size: small body (<= 180 words, 18 lines, 3 changes, 3 gates)', 'no confirmation phrase', 'version bumped, or no user-facing change', 'small body fits the diff'];
  const sub =(from, to) => { assert.ok(lean.includes(from), from); return lean.replace(from, to); };
  const NOTES = '**Notes** - Tooling only; the app does not change.';
  const words = lean.split(/\s+/).filter(Boolean).length;
  const lines = lean.split('\n').filter((l) => l.trim()).length;
  const cases = [
    ['the example', lean, title, []],
    ['an attribution line', `${lean}\n_Requested by **Pat**_\n`, title, ['no attribution block']],
    ['a type outside the list', lean, title.replace('feat:', 'feature:'), ['title is type: subject, at most 72 with the squash suffix (smaller PR)']],
    ['a scoped type', lean, title.replace('feat:', 'feat(hooks):'), []],
    ['a type prefix in the H1', sub('## Commit hook:', '## feat:'), title, ['H1 is <Area>: <line>, no type prefix']],
    ['an H1 that drops the title subject', lean, title.replace(' on commit', ''), ['H1 line carries the title subject']],
    // 1.33.0 (the owner, 2026-11-15): a heading whose area ends in the subject's first word reads it twice.
    ['an H1 area that repeats the subject', sub('## Commit hook:', `## Commit ${lean.split('\n')[0].replace(/^## [^:]+: /, '').split(/\s+/)[0]}:`), title, ['H1 area does not repeat the subject']],
    ['a line of 110', sub(NOTES, `**Notes** - ${'x'.repeat(98)}`), title, []],
    ['a line of 111', sub(NOTES, `**Notes** - ${'x'.repeat(99)}`), title, ['every line <= 110']],
    ['an em dash', sub('Tooling only;', `Tooling only${String.fromCharCode(0x2014)}`), title, ['0 non-ASCII characters']],
    ['a tab', sub('Tooling only;', 'Tooling\tonly;'), title, ['0 non-ASCII characters']],
    ['a vault path', sub('the app does not change.', 'see docs/sweeps/x.md.'), title, ['no vault paths']],
    ['a .claude path (its name is also a banned word)', sub('the app does not change.', 'see .claude/x.cjs.'), title, ['no mechanism or AI words', 'no vault paths']],
    ['a _Working Memory path', sub('the app does not change.', 'see _Working Memory.md.'), title, ['no vault paths']],
    ['no framing', lean.replace(/\n\nEvery commit[\s\S]*?everything\.\n/, '\n'), title, ['framing summary before Changes']],
    ['Gates before Changes', lean.replace(/(\*\*Changes\*\*[\s\S]*?)(\*\*Gates\*\*[\s\S]*?)(\*\*Notes\*\*)/, '$2$1$3'), title, ['Changes / Gates / Notes, in order']],
    ['an open gate', sub('- [x] A one-file', '- [ ] A one-file'), title, ['every gate ticked']],
    ['a missing dimension', sub('legal and licensing, ', ''), title, ['review names the dimensions']],
    // New 4 (build 13, reproduced on 1.38.0): the rule's third gate is the sweep tier and its result by dimension, and
    // a body that named no tier passed. An exemption is stated as one; a tier word in other prose is not the gate.
    ['no sweep tier', sub('- [x] Fix tier review: privacy', '- [x] Reviewed for privacy'), title, ['review names the sweep tier']],
    ['a stated exemption', sub('- [x] Fix tier review: privacy', '- [x] Sweep exempt: privacy'), title, []],
    ['a tier word outside the gates', sub('- [x] Fix tier review: privacy', '- [x] Reviewed for privacy').replace('Tooling only;', 'Tooling only, a triage tier change;'), title, ['review names the sweep tier']],
    // The build 13 sweep: the tier opens the last gate; a tier word in another gate, or a negated exemption, is no tier.
    ['a tier word in another gate', sub('- [x] Fix tier review: privacy', '- [x] Reviewed for privacy').replace('- [x] The covering tests', '- [x] The fix tier tests'), title, ['review names the sweep tier']],
    ['a negated exemption', sub('- [x] Fix tier review: privacy', '- [x] Not sweep exempt: privacy'), title, ['review names the sweep tier']],
    ['a spaced dash', sub('Tooling only;', 'Tooling only - for now;'), title, ['no spaced dashes in prose']],
    ['a double dash', sub('Tooling only;', 'Tooling only -- for now;'), title, ['no spaced dashes in prose']],
    ['a dash in inline code', sub('Tooling only;', 'Tooling only (`a - b`);'), title, []],
    [`${180 - words} words up to 180`, sub(NOTES, `${NOTES}\n${'w '.repeat(180 - words).trim()}`), title, []],
    ['181 words', sub(NOTES, `${NOTES}\n${'w '.repeat(181 - words).trim()}`), title, ['size: small body (<= 180 words, 18 lines, 3 changes, 3 gates)']],
    ['18 lines', sub(NOTES, `${NOTES}${'\nw'.repeat(18 - lines)}`), title, []],
    ['19 lines', sub(NOTES, `${NOTES}${'\nw'.repeat(19 - lines)}`), title, ['size: small body (<= 180 words, 18 lines, 3 changes, 3 gates)']],
    ['a fourth change', sub('\n\n**Gates**', '\n- One more.\n\n**Gates**'), title, ['size: small body (<= 180 words, 18 lines, 3 changes, 3 gates)']],
    ['a fourth gate', sub('\n\n**Notes**', '\n- [x] One more.\n\n**Notes**'), title, ['size: small body (<= 180 words, 18 lines, 3 changes, 3 gates)']],
  ];
  for (const word of ['AI', 'agent', 'agents', 'subagent', 'Claude', 'anthropic', 'swarm', 'Opus', 'sonnet', 'builder', 'checkers']) {
    cases.push([`the word ${word}`, sub('the app does not change.', `the ${word} does not change.`), title, ['no mechanism or AI words']]);
  }
  for (const word of ['AIR', 'reagents', 'checkerboard']) cases.push([`the word ${word}`, sub('the app does not change.', `the ${word} does not change.`), title, []]);
  // K115 (1.42.0, reproduced on 1.41.0): a body quoting a command or a file name in a code span was refused for the tool
  // word inside it. A tool word in a code span passes only as part of a path or command; a bare one, or one beside a
  // span, is still the word on the page.
  for (const span of ['`claude -p`', '`subagents.md`', '`tools/agent-roles.json`', '`agents --list`']) cases.push([`a code span ${span}`, sub('the app does not change.', `the app runs ${span} as before.`), title, []]);
  for (const text of ['the app runs `claude` as before.', 'the `-p` claude flag stays.', 'the `x` and `Opus` stay.']) cases.push([`a bare tool word: ${text}`, sub('the app does not change.', text), title, ['no mechanism or AI words']]);
  // Handoff item 15: the page shows an entity as its character, so the audit reads it that way.
  for (const word of ['&#65;I', '&#x41;I', '&#65I', 'sub&#97;gent']) cases.push([`${word} as written`, sub('the app does not change.', `the ${word} does not change.`), title, ['no mechanism or AI words']]);
  cases.push(['an em dash as an entity', sub('Tooling only;', 'Tooling only&#8212;'), title, ['0 non-ASCII characters']]);
  cases.push(['a vault path behind an entity', sub('the app does not change.', 'see docs&#47;sweeps/x.md.'), title, ['no vault paths']]);
  // A command in a fenced block is code, so its dashes pass; prose after the fence closes is read again.
  const fence = (after) => sub(NOTES, `**Notes** - Tooling.\n\n\`\`\`\nnode --test\n\`\`\`\n${after}`);
  cases.push(['dashes in a fenced block', fence('Done.'), title, []]);
  cases.push(['a spaced dash after a fenced block', fence('Done - now.'), title, ['no spaced dashes in prose']]);
  for (const [name, body, t, want] of cases) assert.deepEqual(fails(body, t), want, name);
  // The writer is sent to the line at fault.
  const at = lean.split('\n').indexOf(NOTES) + 1;
  fails(sub(NOTES, `**Notes** - ${'x'.repeat(99)}`));
  assert.match(last, new RegExp(`over: \\[\\[${at},111\\]\\]`));
  fails(sub('the app does not change.', 'the AI does not change.'));
  assert.match(last, new RegExp(`@${at}\\b`));
  fails(sub('the app does not change.', 'see docs/sweeps/x.md.'));
  assert.match(last, new RegExp(`lines ${at}\\b`));
});

// why: guards rule:pr-body
test('the attribution check refuses every disguise in the corpus and passes prose about it', async () => {
  const { attributionFaults } = await import('../project/.claude/no-attribution.mjs');
  for (const body of [...CORPUS.mustFail, ...CORPUS.unclear.map((u) => u.s)]) assert.notDeepEqual(attributionFaults(body), [], JSON.stringify(body));
  for (const body of CORPUS.mustPass) assert.deepEqual(attributionFaults(body), [], JSON.stringify(body));
});

// K143 (build 18, checking CodeQL's sanitizing alerts on these audits): the alerts' nested markers were caught, but a
// comment inside a word, which the page hides (Re<!---->quested by), passed the PR check and the release notes audit.
// why: catches a Requested by line split by an HTML comment passing the PR and release attribution checks
test('a comment inside a word cannot hide a Requested by line from the PR or release notes check', async () => {
  // The build 18 sweep: a comment over a line break, an empty link inside the word, and the marker split by a comment.
  const bodies = ['Text\n\nRe<!---->quested by Pat\n', 'Text\n\nRequ<!-- x -->ested by **Pat**\n', 'Text\n\nRe<!-<!---->->quested by Pat\n',
    'Text\n\nRe<!--\n-->quested by Pat\n', 'Text\n\nRe[](#)quested by Pat\n', 'Text\n\nclaude-projects-<!---->attribution\n'];
  for (const file of ['../project/.claude/no-attribution.mjs', '../user/kit-tools/audits/no-attribution.mjs']) {
    const { attributionFaults } = await import(file);
    for (const b of bodies) assert.notDeepEqual(attributionFaults(b), [], `${file}: ${JSON.stringify(b)}`);
    assert.deepEqual(attributionFaults('Text\n\nThe <!-- note --> fix was requested by the owner in the thread.\n'), [], 'prose about a request still passes');
  }
  const dir = makeTemp('k143-');
  for (const b of bodies) {
    const f = path.join(dir, 'notes.md');
    fs.writeFileSync(f, `# Methodology Kit v1.2.0\n\n${b}`);
    const r = spawnSync(process.execPath, [path.resolve('user/skills/release-notes/audit.mjs'), f, '1.2.0'], { encoding: 'utf8', cwd: dir });
    assert.match(r.stdout + r.stderr, /attribution block/, JSON.stringify(b));
  }
});

// Handoff item 10: judged against a base, the phrase comes from the base, so a branch cannot change it.
// why: guards rule:agent-canary
test('the PR-body canary reads the phrase from PR_BASE when one is set, and from disk when not', async () => {
  const { carriesPhrase } = await import('../project/.claude/canary-phrase.mjs');
  const dir = canaryRepo('Tango Lima Seven Delta');
  const g = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  g('add', '-A'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'phrase');
  const base = g('rev-parse', 'HEAD').stdout.trim();
  fs.writeFileSync(path.join(dir, 'standards', 'agent-teams.md'), `# Rules\n\n\`\`\`\nRULES EVERY AGENT FOLLOWS\n${phraseLine('Echo Golf Nine Kilo')}\`\`\`\n`);
  const body = 'Done. Tango Lima Seven Delta.';
  assert.equal(carriesPhrase(body, dir, base), true, 'the base phrase is still caught');
  assert.equal(carriesPhrase(body, dir, ''), false, 'with no base, the edited file on disk is read');
  assert.equal(carriesPhrase('Echo Golf Nine Kilo', dir, ''), true);
});

// Handoff item 15, for the Standard audit: a banned word or a dash spelled as an entity is the word on the page.
// why: guards rule:pr-body
test('the Standard PR-body audit reads an entity as the character the page shows', () => {
  const dir = makeTemp('prb-');
  assert.equal(stdAudit(dir, honestBody()).status, 0);
  const fails = (from, to) => stdAudit(dir, honestBody().replace(from, to)).stdout.split('\n').filter((l) => l.startsWith('FAIL'));
  const line = honestBody().split('\n').find((l) => / the /.test(l) && !l.startsWith('#'));
  assert.ok(line, 'the example has a prose line to change');
  assert.match(fails(line, line.replace(' the ', ' the &#67;laude ')).join('\n'), /no mechanism or AI words/);
  assert.match(fails(line, line.replace(' the ', ' the &#8212; ')).join('\n'), /0 non-ASCII characters/);
  // K115: a tool word inside a quoted command passes; a bare one in a code span still fails.
  assert.doesNotMatch(fails(line, line.replace(' the ', ' the `claude -p` ')).join('\n'), /no mechanism or AI words/);
  assert.match(fails(line, line.replace(' the ', ' the `claude` ')).join('\n'), /no mechanism or AI words/);
});

// why: guards rule:pr-body
test('both PR-body audits fail on the attribution block at the top, in the middle, or either half alone', () => {
  const dir = makeTemp('prb-');
  const FAILED = /FAIL\s+no attribution block/;
  const clean = stdAudit(dir, honestBody());
  assert.equal(clean.status, 0, 'a clean body still passes');
  assert.doesNotMatch(clean.stdout, FAILED);
  const lines = honestBody().split('\n');
  const [comment, line] = ATTRIBUTION.trimEnd().split('\n');
  for (const block of [ATTRIBUTION.trimEnd(), comment, line]) {
    assert.match(stdAudit(dir, block + '\n\n' + honestBody()).stdout, FAILED, block);
    assert.match(stdAudit(dir, [...lines.slice(0, 4), block, ...lines.slice(4)].join('\n')).stdout, FAILED, block);
  }
  assert.doesNotMatch(leanAudit(dir, (lean) => lean).stdout, FAILED);
  for (const body of [(lean) => ATTRIBUTION + lean, (lean) => lean + '\n' + line + '\n']) {
    const audit = leanAudit(dir, body);
    assert.match(audit.stdout, FAILED);
    assert.equal(audit.status, 1, audit.stdout);
  }
});

// why: guards rule:pr-body
test('the attribution check stays fast on a line of tick boxes', async () => {
  const { attributionFaults } = await import('../project/.claude/no-attribution.mjs');
  const start = Date.now();
  assert.deepEqual(attributionFaults('[ ] '.repeat(60)), []);
  assert.ok(Date.now() - start < 1000);
});

// why: guards rule:pr-body
test('the release notes audit fails on the attribution block, on the same corpus', () => {
  const dir = makeTemp('rna-');
  for (const body of [...CORPUS.mustFail, ...CORPUS.unclear.map((u) => u.s)]) assert.match(notesAudit(dir, body).stdout, /attribution block/, JSON.stringify(body));
  for (const body of CORPUS.mustPass) assert.doesNotMatch(notesAudit(dir, body).stdout, /attribution block/, JSON.stringify(body));
});

// why: guards rule:pr-body
test('the kit ships no way past the attribution check', () => {
  assert.equal(fs.existsSync(path.resolve('project/.claude/attribution.mjs')), false);
  for (const f of ['project/.claude/pr-body-audit.mjs', 'project/.claude/pr-body-audit-lean.mjs']) assert.doesNotMatch(read(path.resolve(f)), /stripAttribution|\.\/attribution\.mjs/);
});

// IR-2026-10-31-no-branch-rule-on-main-after-a-new-repo-goes-public: the first push gate made a repo public and
// stopped one step short of protecting main.
// why: guards rule:outward-acts
test('the kit ships the main branch rule as settings, and status flags an unprotected main', () => {
  const rule = JSON.parse(read(path.resolve('project/.claude/kit/branch-protection.json')));
  assert.deepEqual(Object.keys(rule).sort(), ['allow_deletions', 'allow_force_pushes', 'enforce_admins', 'required_pull_request_reviews', 'required_status_checks', 'restrictions']);
  assert.equal(rule.allow_force_pushes, false);
  assert.equal(rule.allow_deletions, false);
  assert.equal(rule.enforce_admins, false, 'admins may bypass');
  assert.equal(rule.required_pull_request_reviews, null, 'no review for a solo owner');
  assert.equal(rule.required_status_checks.contexts.length, 1, 'one gate check');
  assert.equal(rule.required_status_checks.strict, true, 'the merge gate needs a branch up to date before it merges');
  const { kit, home, proj } = makeKit();
  install({ kit, home, target: 'user' });
  install({ kit, home, target: 'project', projectDir: proj });
  const say = (state) => status({ kit, home, projectDir: proj, ahead: () => 0, protection: () => state }).text;
  assert.match(say('unprotected'), /main is not protected on GitHub/);
  assert.doesNotMatch(say('protected'), /not protected/);
  assert.doesNotMatch(say(null), /not protected/, 'no remote, no gh, or no access: nothing to say');
});

// The owner, 2026-10-31: a full stop names the kit folder and the exact install steps, read from the install records.
// why: catches a break at user/kit-hooks/kit-gate.cjs:56 that no other test catches
test('both stop messages name the kit folder and the exact steps to install it', () => {
  const kitDir = path.resolve('.').split(path.sep).join('/');
  // The folder gate reads the kit folder from the config folder's install record.
  const home = makeTemp('cfg-');
  fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ version: '1.0.0', kitDir, files: {} }));
  const dir = localProject();
  const stop = promptGate(path.resolve('user/kit-hooks/kit-gate.cjs'), { cwd: dir, prompt: 'hi' }, { KIT_CLAUDE_HOME: home });
  assert.ok(stop.reason.includes(`git -C "${kitDir}" fetch --tags`), stop.reason);
  assert.match(stop.reason, /check out the newest release tag/);
  assert.doesNotMatch(stop.reason, /pull/);
  assert.match(stop.reason, /\/methodology-kit existing/);
  // The project hook reads it from the project's install record when the config folder has none.
  const proj = localProject();
  kitInstall(proj);
  const empty = makeTemp('cfg-');
  const r = spawnSync('node', [path.resolve('project/.claude/kit-hook.cjs'), 'prompt'], { input: JSON.stringify({ prompt: 'go' }), encoding: 'utf8', env: { ...process.env, KIT_CLAUDE_HOME: empty, CLAUDE_PROJECT_DIR: proj } });
  const reason = JSON.parse(r.stdout).reason;
  assert.ok(reason.includes(`git -C "${kitDir}" fetch --tags`), reason);
  assert.match(reason, /check out the newest release tag/);
  assert.doesNotMatch(reason, /pull/);
  assert.ok(reason.includes(`node "${kitDir}/scripts/kit.mjs" install user`), reason);
});

// K124 (1.42.0): the planted-bug sweep of the folder gate. It finds its config folder from where it is installed when
// no variable names one; reads a kit project from its top folder; takes a folder with only rules/ as no kit; and
// calls the launcher broken only when the settings run it.
// why: guards rule:outward-acts
// planted: {"file":"user/kit-hooks/kit-gate.cjs","was":"(s && s.hooks && s.hooks.PreToolUse)","to":"(s || s.hooks && s.hooks.PreToolUse)"}
// planted: {"file":"user/kit-hooks/kit-gate.cjs","was":"const gateHome = process.env.KIT_CLAUDE_HOME || path.dirname","to":"const gateHome = process.env.KIT_CLAUDE_HOME && path.dirname"}
// planted: {"file":"user/kit-hooks/kit-gate.cjs","was":"top.status === 0 ? top.stdout.trim() : cwd","to":"top.status !== 0 ? top.stdout.trim() : cwd"}
// planted: {"file":"user/kit-hooks/kit-gate.cjs","was":"has('scripts/kit.mjs') && has('rules')","to":"has('scripts/kit.mjs') || has('rules')"}
test('the folder gate finds its own config folder, reads a project from its top, and names a broken launcher only when wired', () => {
  const home = makeTemp('cfg-');
  fs.mkdirSync(path.join(home, 'kit-hooks'));
  fs.copyFileSync(path.resolve('user/kit-hooks/kit-gate.cjs'), path.join(home, 'kit-hooks', 'kit-gate.cjs'));
  if (fs.existsSync(path.resolve('user/kit-hooks/safe-spawn.cjs'))) fs.copyFileSync(path.resolve('user/kit-hooks/safe-spawn.cjs'), path.join(home, 'kit-hooks', 'safe-spawn.cjs')); // build 23: git runs through it; missing only on a base from before it
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'node', args: ['kit-tools/kit-launch.cjs'] }] }] } }));
  const env = { ...process.env };
  delete env.KIT_CLAUDE_HOME;
  const gate = (cwd, settings) => {
    if (settings) fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(settings));
    const r = spawnSync('node', [path.join(home, 'kit-hooks', 'kit-gate.cjs')], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd, prompt: 'hi' }), encoding: 'utf8', env });
    return r.stdout ? JSON.parse(r.stdout) : {};
  };
  const proj = localProject();
  fs.mkdirSync(path.join(proj, '.kit'));
  fs.writeFileSync(path.join(proj, '.kit', 'kit-version.json'), '{}');
  fs.mkdirSync(path.join(proj, 'src'));
  assert.match(gate(proj).reason || '', /launcher .* is missing/, 'a wired launcher that is gone, with no variable naming the folder');
  const named = { permissions: { allow: ['Bash(node kit-tools/kit-launch.cjs)'] } };
  assert.equal(gate(path.join(proj, 'src'), named).decision, undefined, 'a kit project read from a subfolder, the launcher only named');
  const rulesOnly = localProject();
  fs.mkdirSync(path.join(rulesOnly, 'rules'));
  assert.equal(gate(rulesOnly).decision, 'block', 'a rules folder alone is no kit');
});

// The launcher's entry names node by the path install user recorded: a node moved away breaks every tool call, so the
// gate says so; with no record, or a node that is there, it says nothing. And settings with no hooks block at all
// are no reason to let a kit-less folder through.
// why: guards rule:test-value (a gone node goes unnamed, or a healthy install is called broken, or a folder slips the gate)
// planted: {"file":"user/kit-hooks/kit-gate.cjs","was":".node || null","to":".node && null"}
// planted: {"file":"user/kit-hooks/kit-gate.cjs","was":"if (node && !fs.existsSync(node))","to":"if (node || !fs.existsSync(node))"}
// planted: {"file":"user/kit-hooks/kit-gate.cjs","was":"s.hooks && s.hooks.PreToolUse","to":"s.hooks || s.hooks.PreToolUse"}
test('the folder gate names a launcher node that is gone, and only that', () => {
  const home = makeTemp('cfg-');
  fs.mkdirSync(path.join(home, 'kit-hooks'));
  fs.mkdirSync(path.join(home, 'kit-tools'));
  fs.copyFileSync(path.resolve('user/kit-hooks/kit-gate.cjs'), path.join(home, 'kit-hooks', 'kit-gate.cjs'));
  if (fs.existsSync(path.resolve('user/kit-hooks/safe-spawn.cjs'))) fs.copyFileSync(path.resolve('user/kit-hooks/safe-spawn.cjs'), path.join(home, 'kit-hooks', 'safe-spawn.cjs')); // build 23: git runs through it; missing only on a base from before it
  fs.writeFileSync(path.join(home, 'kit-tools', 'kit-launch.cjs'), 'module.exports = 1;\n');
  const wired = { hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'node', args: ['kit-tools/kit-launch.cjs'] }] }] } };
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(wired));
  const env = { ...process.env };
  delete env.KIT_CLAUDE_HOME;
  const gate = (cwd) => {
    const r = spawnSync('node', [path.join(home, 'kit-hooks', 'kit-gate.cjs')], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd, prompt: 'hi' }), encoding: 'utf8', env });
    return r.stdout ? JSON.parse(r.stdout) : {};
  };
  const proj = localProject();
  fs.mkdirSync(path.join(proj, '.kit'));
  fs.writeFileSync(path.join(proj, '.kit', 'kit-version.json'), '{}');
  assert.equal(gate(proj).decision, undefined, 'no install record: nothing to check');
  fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ node: process.execPath }));
  assert.equal(gate(proj).decision, undefined, 'the recorded node is there');
  fs.writeFileSync(path.join(home, 'kit-install.json'), JSON.stringify({ node: path.join(home, 'no-such-node') }));
  const gone = gate(proj);
  assert.equal(gone.decision, 'block');
  assert.match(gone.reason, /started by a node that is no longer there \(.*no-such-node/); // pin: 3 (the reason the verify prints)
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ model: 'x' }));
  assert.equal(gate(localProject()).decision, 'block', 'settings with no hooks: a folder without the kit is still stopped');
});

// why: guards rule:visible-tracking
// planted: {"file":"project/.claude/project-map.mjs","was":"if (!p.id || !p.name) faults.push(`part ${p.id || '?'}: needs an id and a name`);","to":"if (!p.id && !p.name) faults.push(`part ${p.id || '?'}: needs an id and a name`);"}
test('the project map check passes a sound map and names every fault in a bad one', () => {
  assert.equal(mapRun(mapRepo(GOOD_MAP), ['check']).status, 0);
  const bad = { ...GOOD_MAP, goal: '',
    // K189: a part with an id and no name is named too.
    parts: [{ ...GOOD_MAP.parts[0], files: ['src/ask', 'src/gone.ts'] }, { ...GOOD_MAP.parts[1], name: '' }],
    links: [{ from: 'ask', to: 'nowhere', verb: 'calls' }, { from: 'ask', to: 'corpus', verb: '' }],
    progress: [{ item: 'Offline answers', state: 'done' }, { item: 'Citations', state: 'blocked-ish' }] };
  const r = mapRun(mapRepo(bad), ['check']);
  assert.equal(r.status, 1);
  for (const fault of [/goal is empty/, /part ask: src\/gone\.ts does not exist/, /link ask -> nowhere: unknown part nowhere/,
    /link ask -> corpus: no verb/, /part corpus: needs an id and a name/, /progress "Offline answers": done needs evidence/, /progress "Citations": state must be done, doing, next or blocked/]) {
    assert.match(r.stdout, fault);
  }
});

// why: guards rule:visible-tracking
// planted: {"file":"project/.claude/project-map.mjs","was":"${(map.successBar || []).length ? `<h2>Success bar</h2><ul>${map.successBar.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}","to":"${(map.successBar && []).length ? `<h2>Success bar</h2><ul>${map.successBar.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}"}
// planted: {"file":"project/.claude/project-map.mjs","was":"<table class=\"files\"><thead><tr><th>Part</th><th>Does</th><th>Files</th></tr></thead><tbody>${(map.parts || []).map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.does)}</td><td>${(p.files || []).map(esc).join('<br>')}</td></tr>`).join('')}</tbody></table>","to":"<table class=\"files\"><thead><tr><th>Part</th><th>Does</th><th>Files</th></tr></thead><tbody>${(map.parts && []).map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.does)}</td><td>${(p.files || []).map(esc).join('<br>')}</td></tr>`).join('')}</tbody></table>"}
test('the project map renders one self-contained page with states as words, and refuses a map that fails its check', () => {
  const dir = mapRepo(GOOD_MAP);
  const out = path.join(dir, 'map.html');
  const r = mapRun(dir, ['render', out]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const html = read(out);
  assert.match(html, /<title>Demo map<\/title>/);
  assert.match(html, /Answer a service member&#39;s question offline\./);
  assert.match(html, /Offline answers[\s\S]*?Done[\s\S]*?PR #12/);
  assert.match(html, /Ask[\s\S]*?searches[\s\S]*?Corpus/);
  assert.match(html, /1 of 3 done/);
  // K189 (the K160 slips): the success bar and the parts table with each part's files are drawn.
  assert.match(html, /<h2>Success bar<\/h2>[\s\S]*<li>Answers cite a public source<\/li>/);
  assert.match(html, /<td>Ask<\/td>[\s\S]*<td>answers questions on the device<\/td>[\s\S]*<td>src\/ask<\/td>/);
  assert.doesNotMatch(html, /<script|https?:\/\//);
  fs.writeFileSync(path.join(dir, '.kit', 'project-map.json'), JSON.stringify({ ...GOOD_MAP, goal: '' }));
  assert.equal(mapRun(dir, ['render', out]).status, 1);
});

// why: guards rule:visible-tracking
test('the project map can be checked from a draft file outside the project, with paths still held to the project', () => {
  const dir = mapRepo(GOOD_MAP);
  const draft = path.join(makeTemp('draft-'), 'map.json');
  fs.writeFileSync(draft, JSON.stringify({ ...GOOD_MAP, parts: [{ ...GOOD_MAP.parts[0], files: ['src/ask', 'src/nope'] }, GOOD_MAP.parts[1]] }));
  const r = mapRun(dir, ['check', '--map', draft]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /part ask: src\/nope does not exist/);
});

// why: guards rule:commit-message-format
test('the commit message check passes the house style and names each fault', () => {
  for (const ok of ['fix: hold the page still behind the open reader\n', 'chore(deps-dev): bump vite\n', 'Merge branch main into feature/x\n',
    'fixup! fix: hold the page\n', 'feat: add the map\n# a comment git strips\n']) assert.equal(nameRun(['message', msgFile(ok)]).status, 0, ok);
  const cases = [
    ['Fix: Hold the page.\n', /type: subject/],
    ['update stuff\n', /type: subject/],
    ['feat: add the map\n\nlonger body\n', /one line/],
    ['feat: add the map\n\nCo-Authored-By: Someone <x@y.z>\n', /AI or tool trailer/],
    ['feat: add the map\nGenerated with a tool\n', /one line/],
    // T13 (the owner, 2026-11-10: "72 limit"): one change per line, detail in the PR body.
    [`fix: ${'x'.repeat(68)}\n`, /over 72/],
  ];
  for (const [text, fault] of cases) {
    const r = nameRun(['message', msgFile(text)]);
    assert.equal(r.status, 1, text);
    assert.match(r.stderr, fault, text);
  }
  assert.equal(nameRun(['message', msgFile(`fix: ${'x'.repeat(67)}\n`)]).status, 0, '72 characters pass');
});

// why: guards rule:commit-message-format (retest is the type for a test changed after its red commit; the owner's-yes hold on it arrives with 1.51.0)
test('the commit check accepts the retest type in both copies of the name check', () => {
  for (const script of [NAMES, path.resolve('user/kit-tools/audits/name-check.mjs')]) {
    const ok = spawnSync('node', [script, 'message', msgFile('retest: the owner yes on a test-only commit\n')], { encoding: 'utf8' });
    assert.equal(ok.status, 0, `retest passes in ${script}: ${ok.stderr}`);
    // Control: an unknown type is still refused, and the refusal names the type fault.
    const bad = spawnSync('node', [script, 'message', msgFile('wip: x\n')], { encoding: 'utf8' });
    assert.equal(bad.status, 1, `wip is refused in ${script}`);
    assert.match(bad.stderr, /type: subject/, `wip names the type fault in ${script}`);
    // The type is matched exactly: a word that only starts with retest is refused.
    const near = spawnSync('node', [script, 'message', msgFile('retesting: x\n')], { encoding: 'utf8' });
    assert.equal(near.status, 1, `retesting is refused in ${script}`);
    assert.match(near.stderr, /type: subject/, `retesting names the type fault in ${script}`);
    // A scoped retest passes.
    const scoped = spawnSync('node', [script, 'message', msgFile('retest(scope): x\n')], { encoding: 'utf8' });
    assert.equal(scoped.status, 0, `retest(scope) passes in ${script}: ${scoped.stderr}`);
    // A PR title or squash subject lands on main, so retest is refused in title mode too; fix is the control.
    const title = spawnSync('node', [script, 'title', 'retest: x'], { encoding: 'utf8' });
    assert.equal(title.status, 1, `retest is refused as a title in ${script}`);
    const titleOk = spawnSync('node', [script, 'title', 'fix: x'], { encoding: 'utf8' });
    assert.equal(titleOk.status, 0, `fix passes as a title in ${script}: ${titleOk.stderr}`);
  }
});

// T13 (the owner, 2026-11-10: "type: subject"): the PR title is the squash commit's subject on main, so it is held to
// the same rule, and a script can group the changelog from main's history.
// why: guards rule:pr-body
test('the PR title check holds a title to the commit subject rule', () => {
  assert.equal(nameRun(['title', 'fix: guards that hold']).status, 0);
  for (const bad of ['Guards: hold the six holes', 'fix: guards that hold.', `feat: ${'x'.repeat(70)}`]) assert.equal(nameRun(['title', bad]).status, 1, bad);
  // 1.33.0 (the owner, 2026-11-15): a list row's code tells a reader outside the project nothing, and it is public for good.
  for (const bad of ['chore: the K61 merge steps', 'fix: close S23-4', 'feat: E12 merges on green']) {
    const r = nameRun(['title', bad]);
    assert.equal(r.status, 1, bad);
    assert.match(r.stderr, /internal code/, bad);
  }
  // Names the field shares in the same shape are words (the K61 sweep).
  for (const ok of ['fix: the Haiku price line and its 100K warning', 'feat: guards read UTF-8 and v1.33.0', 'fix: the SHA256 check reads UTF8 on ARM64', 'feat: sync to S3 from EC2']) assert.equal(nameRun(['title', ok]).status, 0, ok);
});

// The cloud build study (1.49.0): a code typed in lowercase or with a dot is still a code, in a subject, a title and a
// branch; the known words stay words in any case.
// why: guards rule:commit-message-format
test('the name check reads a lowercase or dotted list code as a code and keeps known words', () => {
  for (const bad of ['fix: k212-k214 guard reads', 'fix: close r7.1 in the hook', 'feat: the e12 merge steps', 'fix: R7.1 push yes']) {
    const r = nameRun(['title', bad]);
    assert.equal(r.status, 1, bad);
    assert.match(r.stderr, /internal code/, bad);
  }
  for (const ok of ['fix: v8 and x86 builds read sha256 and utf8', 'feat: guards read v1.33.0 and node 20.1', 'fix: mp3 and es6 files', 'chore: move to 1.50.0'])
    assert.equal(nameRun(['title', ok]).status, 0, ok);
  for (const bad of ['fix/guard-k212', 'feat/close-r7-1-hold', 'fix/the-e12-steps']) assert.equal(nameRun(['branch', bad]).status, 1, bad);
  for (const ok of ['feat/cloud-worker-and-plugin-build', 'fix/v8-and-x86-builds', 'feat/sha256-check']) assert.equal(nameRun(['branch', ok]).status, 0, ok);
});

// The build 23b sweep: reading every lowercase letters-and-digits word as a code refused common tech words (d3, m1,
// p95, py312, l2), so an existing branch could no longer be pushed. A lowercase code is one letter and two or three
// digits, or a code with a range or a dot; a capital code may end in a letter or carry two dots (G1a, R7.1.2).
// why: guards rule:commit-message-format
test('the name check passes common lowercase tech words and still reads list codes in every shape', () => {
  for (const ok of ['feat: update d3 charts and d3.js', 'chore: add py312 support', 'fix: p95 and p99 latency', 'feat: support apple m1 and m2', 'feat: an l2 cache', 'fix: vp9 decode', 'test: e2e on k8s', 'docs: a11y and i18n for b2b', 'chore: cs50 notes for q4'])
    assert.equal(nameRun(['title', ok]).status, 0, ok);
  for (const ok of ['feat/apple-m1-support', 'perf/p99-latency', 'chore/py312-support', 'feat/add-l2-cache', 'feat/update-d3-charts']) assert.equal(nameRun(['branch', ok]).status, 0, ok);
  for (const bad of ['fix: the G1a reader', 'fix: close R7.1.2', 'fix: k21 and r7.1']) {
    const r = nameRun(['title', bad]);
    assert.equal(r.status, 1, bad);
    assert.match(r.stderr, /internal code/, bad);
  }
  for (const bad of ['fix/guard-k212', 'feat/close-r7-1-hold', 'feature/b2-calendar']) assert.equal(nameRun(['branch', bad]).status, 1, bad);
  assert.equal(nameRun(['repo', 'tool-v2']).status, 0, 'a version in a repo name');
});

// why: guards rule:branching (a repo name is public for good, like a branch name)
test('the repo name check passes plain kebab words and refuses an internal code', () => {
  // A name with a number in it is still a name (web3, vue3); a code is one or two letters and a number, on its own.
  for (const ok of ['merge-on-green-probe', 'web3-wallet', 'vue3-starter', 'notes', 'py3-tools', 's3-sync', 'ec2-scripts', 'h2-console']) assert.equal(nameRun(['repo', ok]).status, 0, ok);
  for (const bad of ['k61-probe', 'probe-e12', 'My_Repo', 'b2']) assert.equal(nameRun(['repo', bad]).status, 1, bad);
});

// why: guards rule:commit-message-format
test('the branch name check passes plain type-prefixed names and refuses tool prefixes and internal codes', () => {
  for (const ok of ['main', 'feature/branch-blind-timeline', 'fix/hold-the-reader', 'chore/bump-vite', 'feat/project-map', 'dependabot/npm_and_yarn/vite-7.1.0'])
    assert.equal(nameRun(['branch', ok]).status, 0, ok);
  for (const bad of ['claude/project-thread-fkkmfn', 'worktree-agent-a1', 'feature/b2-calendar', 'feature/F9_Timeline', 'my-branch', 'feature/'])
    assert.equal(nameRun(['branch', bad]).status, 1, bad);
});

// why: guards rule:outward-acts
test('the commit-msg hook runs the message check, and the pre-push hook refuses a badly named branch', { windows: true }, () => {
  // The commit-msg hook, run as git runs it, refuses a message out of the house style.
  const msgHook = spawnSync('sh', [path.resolve('project/.githooks/commit-msg'), msgFile('update stuff\n')], { encoding: 'utf8' });
  assert.equal(msgHook.status, 1);
  assert.match(msgHook.stderr, /type: subject/);
  // The pre-push hook, run as git runs it: a push that sends a tool-prefixed branch stops at the name check.
  const dir = makeTemp('names-');
  fs.mkdirSync(path.join(dir, '.githooks'));
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.copyFileSync(path.resolve('project/.githooks/pre-push'), path.join(dir, '.githooks/pre-push'));
  fs.copyFileSync(NAMES, path.join(dir, '.claude/name-check.mjs'));
  g(dir, 'init', '-q', '-b', 'main');
  const env = { ...process.env, AI_AGENT: '', CLAUDECODE: '' };
  const push = (ref) => spawnSync('sh', [path.join(dir, '.githooks/pre-push'), 'origin', 'x'],
    { cwd: dir, env, encoding: 'utf8', input: `${ref} ${'1'.repeat(40)} ${ref} ${'0'.repeat(40)}\n` });
  const bad = push('refs/heads/claude/project-thread-x');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /name-check: "claude\/project-thread-x"/);
});

// One home per job (the owner, 2026-10-31): the kit's skills load their detail from references/ on demand, so a
// broken link is a step that silently loads nothing.
// why: guards rule:kit-standards
test('every kit skill names itself, keeps a short description, and every link it carries resolves', () => {
  const root = path.resolve('user/skills');
  for (const name of fs.readdirSync(root)) {
    const dir = path.join(root, name);
    const skill = path.join(dir, 'SKILL.md');
    if (!fs.existsSync(skill)) continue;
    const front = read(skill).match(/^---\r?\n([\s\S]*?)\r?\n---/)[1];
    assert.equal(front.match(/^name: (.*)$/m)[1].trim(), name, `${name}: name matches its folder`);
    const desc = (front.match(/^description: (.*)$/m) || [])[1] || '';
    assert.ok(desc.length > 0 && desc.length <= 1024, `${name}: description 1-1,024 characters`);
    const mds = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? mds(path.join(d, e.name)) : e.name.endsWith(".md") ? [path.join(d, e.name)] : []);
    // Examples and templates are sample pieces whose links point into other repos; the skill and its references must resolve.
    for (const f of [skill, ...(fs.existsSync(path.join(dir, "references")) ? mds(path.join(dir, "references")) : [])]) {
      for (const m of read(f).matchAll(/\]\(([^)#\s]+\.md)(#[^)]*)?\)/g)) {
        if (/^[a-z]+:/i.test(m[1])) continue;
        assert.ok(fs.existsSync(path.resolve(path.dirname(f), m[1])), `${path.relative(root, f)}: link ${m[1]} resolves`);
      }
    }
  }
});

// A standby skill (the owner, 2026-10-31): moved out of the Claude config folder to save context, it lives on only in
// vendor/, so a later snapshot must keep that copy, not wipe it.
// why: catches a break at scripts/kit.mjs:882 that no other test catches
test('snapshot keeps the vendor copy of a skill that is on standby (not on this machine)', () => {
  const ctx = makeKit();
  addThirdParty(ctx);
  snapshot({ kit: ctx.kit, home: ctx.home });
  fs.rmSync(path.join(ctx.home, 'skills/vendor-skill'), { recursive: true });
  const r = snapshot({ kit: ctx.kit, home: ctx.home });
  assert.equal(read(path.join(ctx.kit, 'vendor/skills/vendor-pack/vendor-skill/SKILL.md')), 'vendor\n');
  assert.ok(r.missing.includes('vendor-skill'));
});

// why: guards rule:sweep-auto-approval
test('the tracking check measures the whole-file caps and names each file over its cap', () => {
  const dir = makeTemp('track-');
  const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n') + '\n';
  fs.writeFileSync(path.join(dir, '_Working Memory.md'), lines(60));
  fs.writeFileSync(path.join(dir, '_Active Plan.md'), lines(70));
  fs.writeFileSync(path.join(dir, '_Session Log.md'), Array.from({ length: 10 }, (_, i) => `## Session ${i}\nx\n`).join(''));
  const ok = trackRun(dir, ['caps']);
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /\| _Working Memory\.md \| 60 lines \| 60 \| ok \|/);
  fs.writeFileSync(path.join(dir, '_Active Plan.md'), lines(71));
  fs.appendFileSync(path.join(dir, '_Session Log.md'), '## Session 11\nx\n');
  const over = trackRun(dir, ['caps']);
  assert.equal(over.status, 1);
  assert.match(over.stdout, /\| _Active Plan\.md \| 71 lines \| 70 \| OVER \|/);
  assert.match(over.stdout, /\| _Session Log\.md \| 11 sessions \| 10 \| OVER \|/);
});

// why: guards rule:outward-acts
test('the tracking check refuses a non-empty parking lot and a done line with no evidence', () => {
  const dir = makeTemp('track-');
  const plan = path.join(dir, 'plan.md');
  fs.writeFileSync(plan, '# Plan\n\n## Parking Lot\n\n## Progress\n\n- DONE: gate green on `ddca2b86`, 21/21\n- [x] sweep report linked (#181)\n\n## Tasks\n');
  assert.equal(trackRun(dir, ['parking', plan]).status, 0);
  assert.equal(trackRun(dir, ['progress', plan]).status, 0);
  fs.writeFileSync(plan, '# Plan\n\n## Parking Lot\n\n- dark map tiles - home - hunch: next\n\n## Progress\n\n- [x] it works now\n- DONE: looks fine\n');
  const p = trackRun(dir, ['parking', plan]);
  assert.equal(p.status, 1);
  assert.match(p.stdout, /1 idea\(s\) in the Parking Lot[\s\S]*now, next or drop/);
  const g = trackRun(dir, ['progress', plan]);
  assert.equal(g.status, 1);
  assert.match(g.stdout, /no evidence: "- \[x\] it works now"/);
  assert.match(g.stdout, /no evidence: "- DONE: looks fine"/);
  // Other shapes the plans write (the 1.30.1 sweep): a heading with a suffix, as the kit's batch-plan template has, a
  // "* " or "1. " list, a "###" heading, and a "**Parking Lot:**" label with the ideas on its line. Each passed as empty.
  fs.writeFileSync(plan, '# Plan\n\n## Parking Lot (triage before the sweep)\n<empty at the start>\n\n## Progress (ticked with evidence)\n\n* [x] built the export\n');
  assert.equal(trackRun(dir, ['parking', plan]).status, 0);
  assert.match(trackRun(dir, ['progress', plan]).stdout, /no evidence: "\* \[x\] built the export"/);
  for (const lot of ['## Parking Lot (triage)\n* dark tiles', '### Parking Lot\n1. dark tiles', '**Parking Lot:** dark tiles; a CSV export']) {
    fs.writeFileSync(plan, `# Plan\n\n${lot}\n\n## Tasks\n`);
    assert.equal(trackRun(dir, ['parking', plan]).status, 1, lot);
  }
});

// Skill cases suggested from the repo (the owner, 2026-10-31): the session-start question names the cases the repo's
// own files point to, so the owner confirms a list instead of building one.
// why: catches a break at scripts/kit.mjs:1627 that no other test catches
test('session start suggests skill cases from the repo when none are chosen', () => {
  const { kit, home, proj } = caseKit();
  const catalog = { cases: ['ui-design', 'ui-review', 'feature-build', 'debugging', 'review', 'security', 'cloudflare', 'ml-data', 'data-pipelines', 'api', 'teaching']
    .map((id) => ({ id, name: id, when: 'x', skills: [] })) };
  fs.writeFileSync(path.join(proj, '.claude/kit/skill-cases.json'), JSON.stringify(catalog));
  fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ devDependencies: { '@sveltejs/kit': '3.0.0' } }));
  fs.writeFileSync(path.join(proj, 'wrangler.toml'), 'name = "x"\n');
  let msg = sessionStartReport({ kit, home, projectDir: proj });
  assert.deepEqual(msg.match(/Suggested from this repo: ([^.]*)\./)[1].split(', '), ['ui-design', 'ui-review', 'feature-build', 'debugging', 'review', 'security', 'cloudflare']);
  // pin: 1 (the JSON line is what the project writes to turn them on)
  assert.match(msg, /\{"on":\["ui-design","ui-review","feature-build","debugging","review","security","cloudflare"\]\}/);
  fs.rmSync(path.join(proj, 'package.json'));
  fs.rmSync(path.join(proj, 'wrangler.toml'));
  fs.writeFileSync(path.join(proj, 'requirements.txt'), 'torch==2.5\ntransformers>=4\napache-airflow\n');
  msg = sessionStartReport({ kit, home, projectDir: proj });
  assert.deepEqual(msg.match(/Suggested from this repo: ([^.]*)\./)[1].split(', '), ['feature-build', 'debugging', 'review', 'ml-data', 'data-pipelines']);
});

// why: catches a break in scripts/kit.mjs; the only test that caught it when tagged, others catch it too since the build 14 audit
test('status names a memory index past 6,000 B, which loads in every session', () => {
  const { kit, home, proj } = makeKit();
  const cfg = path.join(kit, 'kit.config.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg, 'utf8')), caps: { realLoad: 100000 } }));
  const idx = path.join(home, 'projects', projectSlug(proj), 'memory', 'MEMORY.md');
  fs.mkdirSync(path.dirname(idx), { recursive: true });
  fs.writeFileSync(idx, 'm'.repeat(6000));
  const s = () => status({ kit, home, projectDir: proj, ahead: () => 0, protection: () => null }).text;
  assert.doesNotMatch(s(), /Memory index is/);
  fs.writeFileSync(idx, 'm'.repeat(6001));
  assert.match(s(), /Memory index is 6,001 B \(over 6,000\)[\s\S]*rule:kit-standards items 3 and 14/);
});

// Plan kit-autopilot, Phase 1: outward acts are the owner's unless a standing grant covers them. The rule lives in
// three always-read places (CLAUDE.md Hard Rule 14, AGENTS.md non-negotiable 6, rule:outward-acts) and one home for
// its detail (rule:standing-grants); a copy that drops the exception, or a Rule 14 that drifts from the owner's
// approved words (Tier 0), is the failure this guards.
// The owner, 2026-11-10 (pop-up): Rule 14 names the feature-branch push bound.
// why: guards rule:collaborative-design-locks
test('Rule 14, non-negotiable 6 and rule:outward-acts all name the standing grant, and Rule 14 is the owner\'s text', () => {
  // The owner's text, re-locked 2026-11-15 (build 6, pop-up): opening a PR from a pushed feature branch joins the push
  // bound's exception, both pointing to rule:outward-acts.
  const rule14 = '14. **Outward acts are the owner\'s unless granted.** Nothing is pushed, merged, released or published without the owner\'s yes, except a push inside the push bound and opening a PR from that branch (rule:outward-acts), and a standing grant the owner wrote and only the owner changes (adapter row A27): the grant names its acts and the conditions each must pass; every granted act is logged and reported after with proof, and a kill switch outside the repo stops the next one.';
  assert.ok(read(path.resolve('project/CLAUDE.md')).split('\n').includes(rule14), 'CLAUDE.md Hard Rule 14 is the approved text');
  const six = read(path.resolve('rules/_parts/agents-head.md')).split('\n').find((l) => l.startsWith('6. '));
  assert.match(six, /standing grant/i);
  assert.match(six, /rule:outward-acts/);
  const core = read(path.resolve('rules/core.md'));
  const outward = core.slice(core.indexOf('{#outward-acts}'), core.indexOf('{#session-workflow}'));
  assert.match(outward, /rule:standing-grants/);
  const ids = new Set(ruleFiles().flatMap((f) => headings(read(f)).map((h) => h.id)));
  assert.ok(ids.has('standing-grants'), 'rule:standing-grants has its one home');
  assert.match(read(path.resolve('rules/project-adapter.md')), /^\| A27 \| .*standing grant/im);
});

// M21: the kit source installs no kit, so before 1.21.0 nothing checked its commit messages until CI did, and the fix
// needed a history rewrite. Build turns its own hook on once per clone.
// why: guards rule:outward-acts
test('build turns on the kit source commit-msg hook, which refuses a bad message, and leaves an owner hooks path alone', { windows: true }, () => {
  const dir = makeTemp('srchooks-');
  const g = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@t');
  fs.mkdirSync(path.join(dir, '.githooks')); fs.mkdirSync(path.join(dir, 'project/.claude'), { recursive: true });
  fs.copyFileSync(path.resolve('.githooks/commit-msg'), path.join(dir, '.githooks/commit-msg'));
  fs.chmodSync(path.join(dir, '.githooks/commit-msg'), 0o755);
  fs.copyFileSync(path.resolve('project/.claude/name-check.mjs'), path.join(dir, 'project/.claude/name-check.mjs'));
  assert.equal(sourceHooks(dir), 'set');
  assert.equal(sourceHooks(dir), 'present');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  g('add', 'a.txt');
  assert.notEqual(g('commit', '-qm', 'Rules: a squash-style subject').status, 0, 'a bad subject is refused');
  assert.equal(g('commit', '-qm', 'feat: a good subject').status, 0);
  g('config', 'core.hooksPath', 'elsewhere');
  assert.match(sourceHooks(dir), /left alone/);
  assert.equal(g('config', 'core.hooksPath').stdout.trim(), 'elsewhere');
});

// T4: the build command itself, not the helper it calls.
// why: guards rule:outward-acts
test('T4: kit.mjs build turns on the kit source commit-msg hook', { windows: true }, () => {
  const dir = path.join(makeTemp('kit-clone-'), 'k');
  assert.equal(spawnSync('git', ['clone', '-q', path.resolve('.'), dir], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync('git', ['-C', dir, 'config', '--get', 'core.hooksPath'], { encoding: 'utf8' }).stdout.trim(), '');
  assert.equal(spawnSync('node', ['scripts/kit.mjs', 'build'], { cwd: dir, encoding: 'utf8' }).status, 0);
  assert.notEqual(spawnSync('git', ['-C', dir, 'config', '--get', 'core.hooksPath'], { encoding: 'utf8' }).stdout.trim(), '');
});

// K163 (build 21): the project hook holds every pusher to the push bound and scans what it sends, so these pushes are
// real commits to a remote whose main is known, with the scan beside the hook.
function armedRepo() {
  const dir = makeTemp('armed-');
  const bare = makeTemp('armed-remote-');
  const run = (...a) => assert.equal(spawnSync('git', a, { cwd: dir, encoding: 'utf8' }).status, 0, a.join(' '));
  run('init', '-q', '-b', 'main');
  run('config', 'user.name', 't');
  run('config', 'user.email', 't@x');
  assert.equal(spawnSync('git', ['init', '-q', '--bare', '-b', 'main', bare]).status, 0);
  fs.writeFileSync(path.join(dir, 'a.md'), 'a\n');
  run('add', '.');
  run('commit', '-qm', 'one');
  run('push', '-q', bare, 'main');
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(dir, 'b.md'), 'b\n');
  run('add', '.');
  run('commit', '-qm', 'two');
  const other = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim();
  fs.mkdirSync(path.join(dir, '.claude'));
  for (const f of ['secret-shapes.mjs', 'secret-patterns.mjs', 'safe-spawn.cjs', 'test-push-scan.mjs']) fs.copyFileSync(path.resolve('project/.claude', f), path.join(dir, '.claude', f));
  // The kit source's own hook reads the scan from project/.claude.
  fs.mkdirSync(path.join(dir, 'project', '.claude'), { recursive: true });
  for (const f of ['safe-spawn.cjs', 'test-push-scan.mjs']) fs.copyFileSync(path.resolve('project/.claude', f), path.join(dir, 'project', '.claude', f));
  fs.writeFileSync(path.join(dir, '.git', 'kit-first-push-done'), '');
  return { dir, head, other, bare };
}

// N5: GitHub's docs promise no head pin past a writer's push, so the hook refuses a push over a head still armed.
// The kit source holds its own pushes the same way (.githooks/pre-push), so the gate can arm a PR there too.
// why: guards rule:standing-grants
// planted: {"file":"project/.githooks/pre-push","was":"$2==\"ARMED\" && $4==sha","to":"$2==\"ARMED\" && $4==\"x\""}
test('the pre-push hook refuses a push over an armed head until it is disarmed, for any pusher, in a project and in the kit source', { windows: true }, () => {
  for (const hook of ['project/.githooks/pre-push', '.githooks/pre-push']) {
    const { dir, head, other, bare } = armedRepo();
    fs.mkdirSync(path.join(dir, '.githooks'));
    fs.copyFileSync(path.resolve(hook), path.join(dir, '.githooks', 'pre-push'));
    // The pre-push hook refuses a push when its secret scan is missing, so the scratch project/.claude carries the scan and what it imports.
    for (const f of ['secret-shapes.mjs', 'secret-patterns.mjs']) fs.copyFileSync(path.resolve('project/.claude', f), path.join(dir, 'project', '.claude', f));
    const log = path.join(dir, '.git', 'kit-merge-gate.log');
    const push = (remote) => spawnSync('sh', [path.join(dir, '.githooks', 'pre-push'), 'origin', bare], { encoding: 'utf8', cwd: dir,
      input: `refs/heads/feat/x ${other} refs/heads/feat/x ${remote}\n`, env: { ...process.env, KIT_PUSH_APPROVED: '', AI_AGENT: '', CLAUDECODE: '' } });
    assert.equal(push(head).status, 0, 'no log, no refusal');
    fs.writeFileSync(log, `t ARMED https://github.com/o/r/pull/7 ${head} required=ci\n`);
    const held = push(head);
    assert.equal(held.status, 1, held.stderr);
    assert.match(held.stderr, /disarm 7/);
    assert.equal(push(other).status, 0, 'another head is not this armed one');
    assert.equal(push('0'.repeat(40)).status, 0, 'a new branch has no armed head');
    fs.appendFileSync(log, 't DISARMED 7\n');
    assert.equal(push(head).status, 0, 'disarmed, it goes');
    fs.appendFileSync(log, `t ARMED https://github.com/o/r/pull/7 ${head} required=ci\n`);
    assert.equal(push(head).status, 1, 'armed again, it holds again');
  }
});

// why: guards rule:outward-acts
test('the pre-push hook holds a head armed on two PRs until both are disarmed', { windows: true }, () => {
  const { dir, head, other, bare } = armedRepo();
  const log = path.join(dir, '.git', 'kit-merge-gate.log');
  const push = () => spawnSync('sh', [path.resolve('project/.githooks/pre-push'), 'origin', bare], { encoding: 'utf8', cwd: dir,
    input: `refs/heads/feat/x ${other} refs/heads/feat/x ${head}\n`, env: { ...process.env, KIT_PUSH_APPROVED: '', AI_AGENT: '', CLAUDECODE: '' } });
  fs.writeFileSync(log, `t ARMED https://github.com/o/r/pull/7 ${head} required=ci\nt ARMED https://github.com/o/r/pull/8 ${head} required=ci\nt DISARMED 8\n`);
  assert.equal(push().status, 1, 'PR 7 is still armed');
  fs.appendFileSync(log, 't DISARMED 7\n');
  assert.equal(push().status, 0);
});

// Handoff item 23: find walks into .git where a shell's * does not, so only a name or path filter keeps it out.
// why: guards rule:outward-acts
test('find with only broad filters asks where its start folder holds .git; a name filter, or a folder without .git, passes', async () => {
  const { createRequire } = await import('node:module');
  const guard = createRequire(import.meta.url)(path.resolve('project/.claude/guard-delete.cjs'));
  const dir = gitTree();
  fs.mkdirSync(path.join(dir, 'build'));
  const asks = (command) => Boolean(guard.decide({ tool_name: 'Bash', session_id: '11111111-2222-3333-4444-555555555555', cwd: dir, tool_input: { command } }, { tmpdir: os.tmpdir(), projectDir: dir }));
  for (const command of ['find . -type f -delete', 'find . -mtime +7 -delete', `find ${dir.split(path.sep).join('/')} -size +1M -delete`, 'find -type f -delete']) assert.equal(asks(command), true, command);
  for (const command of ["find . -name '*.pyc' -delete", "find . -path './build/*' -delete", 'find build -type f -delete']) assert.equal(asks(command), false, command);
});

// M27: one reading of a command for both guards, so a spelling fixed for one is fixed for both.
// why: guards rule:outward-acts
test('both guards read a command through the one reading module, and keep no reading of their own', async () => {
  const { createRequire } = await import('node:module');
  const require2 = createRequire(import.meta.url);
  for (const f of ['guard-delete.cjs', 'guard-outward.cjs']) {
    const s = read(path.resolve('project/.claude', f));
    assert.match(s, /require\('\.\/guard-read\.cjs'\)/, `${f} loads the shared reading`);
    assert.doesNotMatch(s, /function (normalize|plainText|tokenize|joinContinuations)\b/, `${f} keeps no reading of its own`);
  }
  const read2 = require2(path.resolve('project/.claude/guard-read.cjs'));
  const words = (t) => read2.tokenize(t).map((seg) => seg.filter((w) => !w.redirect).map((w) => w.value));
  assert.deepEqual(words('git push 2>&1 > log; echo "a b" c'), [['git', 'push'], ['echo', 'a b', 'c']]);
  assert.equal(read2.plainText(`git${String.fromCharCode(0x2003)}pu\\sh`, 'Bash'), 'git push');
});

// why: guards rule:first-push-gate. K27, the 1.27.0 install review: the check took its project from KIT_HOOK_PROJECT
// whenever it was set, so a tool that set it before a git command pointed the gate at another folder.
// planted: {"file":"project/.claude/first-push-check.mjs","was":"named !== commonDir(process.cwd())","to":"named === commonDir(process.cwd())"}
test('the first push check reads only the repository it runs in, whatever KIT_HOOK_PROJECT names', () => {
  const run = (...a) => spawnSync(...a);
  const root = kitTemp.makeTemp('k27-');
  const mk = (name) => {
    const d = path.join(root, name);
    fs.mkdirSync(d);
    run('git', ['init', '-q', '-b', 'main', d]);
    run('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-q', '--allow-empty', '-m', 'one']);
    return d;
  };
  const app = mk('app');
  const other = mk('other');
  const check = (cwd, project) => run(process.execPath, [path.resolve('project/.claude/first-push-check.mjs'), '--staged'], { cwd, encoding: 'utf8', env: { ...process.env, KIT_HOOK_PROJECT: project } });
  const r = check(app, other);
  assert.notEqual(r.status, 0, 'the gate read another repository');
  assert.match(r.stdout + r.stderr, /KIT_HOOK_PROJECT names another repository/);
  // An agent worktree of the project shares its repository: the shim's name for the main checkout stands.
  run('git', ['-C', app, 'worktree', 'add', '-q', path.join(root, 'wt'), '-b', 'feat/wt']);
  const w = check(path.join(root, 'wt'), app);
  assert.doesNotMatch(w.stdout + w.stderr, /names another repository/);
  // The 1.28.0 sweep: a folder whose .git file points at the repository shares its git folder but is no checkout of it,
  // and its own settings would clear the gate. Only a checkout git lists (the main one or a worktree) is the project.
  const decoy = path.join(root, 'decoy');
  fs.mkdirSync(decoy);
  fs.writeFileSync(path.join(decoy, '.git'), `gitdir: ${path.join(app, '.git').split(path.sep).join('/')}\n`);
  const d = check(app, decoy);
  assert.notEqual(d.status, 0, 'a decoy folder was taken for the project');
  assert.match(d.stdout + d.stderr, /KIT_HOOK_PROJECT names another repository/);
  // A copy of the script placed in the decoy and run from there is held the same way.
  fs.mkdirSync(path.join(decoy, '.claude'));
  for (const f of ['first-push-check.mjs', 'secret-patterns.mjs', 'github-scanning.mjs']) fs.copyFileSync(path.resolve('project/.claude', f), path.join(decoy, '.claude', f));
  if (fs.existsSync(path.resolve('project/.claude/safe-spawn.cjs'))) fs.copyFileSync(path.resolve('project/.claude/safe-spawn.cjs'), path.join(decoy, '.claude', 'safe-spawn.cjs')); // build 23: git runs through it; missing only on a base from before it
  const env = { ...process.env };
  delete env.KIT_HOOK_PROJECT;
  const c = run(process.execPath, [path.join(decoy, '.claude', 'first-push-check.mjs'), '--staged'], { cwd: app, encoding: 'utf8', env });
  assert.notEqual(c.status, 0, 'a copy of the script in a decoy folder read that folder\'s settings');
});

// K184 (quoted from pr-body.yml and merge-gate.mjs on 1.47.0): the audit that judges a PR body was picked by whether
// the body has a "### Summary" heading, so a feature PR written as a small body met only the small audit. What the diff
// touches now may raise a small body to the full one, never lower it: an added source file, a CI, hook or guard file,
// or more than 20 changed lines of code.
// why: catches a feature PR that passes the PR body check with a small body
test('a small PR body is refused when the diff is more than a small change (K184)', () => {
	const dir = makeTemp('k184-');
	const git = (...a) => assert.equal(spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).status, 0, a.join(' '));
	const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); };
	git('init', '-q', '-b', 'main');
	put('src/a.mjs', Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n');
	put('README.md', '# x\n');
	git('add', '.'); git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'base');
	const fit = (change) => {
		git('checkout', '-q', '-B', 'pr', 'main');
		change();
		git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'pr', '--allow-empty');
		const f = path.join(dir, '..', `${path.basename(dir)}-body.md`);
		fs.writeFileSync(f, '## Docs: x\n\nA small body.\n');
		const r = spawnSync(process.execPath, [path.resolve('project/.claude/pr-body-audit-lean.mjs'), f, 'docs: x'], { encoding: 'utf8', cwd: dir, env: { ...process.env, PR_BASE: 'main' } });
		return (r.stdout.split('\n').find((l) => /small body fits the diff/.test(l)) || '').trim();
	};
	assert.match(fit(() => put('README.md', '# y\n'.repeat(80))), /^PASS/, 'docs of any length');
	assert.match(fit(() => put('src/a.mjs', read(path.join(dir, 'src/a.mjs')).replace('= 1;', '= 2;'))), /^PASS/, 'a one-line code change');
	assert.match(fit(() => put('src/b.mjs', 'export const b = 1;\n')), /^FAIL.*added source file src\/b\.mjs/);
	assert.match(fit(() => put('.github/workflows/ci.yml', 'on: push\n')), /^FAIL.*\.github\/workflows\/ci\.yml/);
	assert.match(fit(() => put('src/a.mjs', read(path.join(dir, 'src/a.mjs')).replace(/= (\d+);/g, '= $1 + 1;'))), /^FAIL.*changed lines of code/);
	assert.match(fit(() => put('tests/a.test.mjs', 'x\n'.repeat(90))), /^PASS/, 'tests are not the change the format follows');
});

// why: guard proof: it catches a repeated Stop crash printing a PreToolUse deny on stdout instead of exiting 0 silently (U3)
test('hook-error given a Stop payload with stop_hook_active true exits 0 with empty stdout, and still denies on PreToolUse', () => {
  const root = kitTemp.makeTemp('u3-he-');
  const hooks = path.join(root, 'kit-hooks');
  const repo = path.join(root, 'repo');
  fs.mkdirSync(hooks, { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  for (const f of ['hook-error.cjs', 'hold-mode.cjs']) fs.copyFileSync(path.resolve('user/kit-hooks', f), path.join(hooks, f));
  fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'u3-high', hook: 'u3-high.cjs', mode: 'enforce', tier: 'high' }] }));
  fs.writeFileSync(path.join(hooks, 'drive.cjs'), [
    "const fs = require('fs');",
    "const { onError } = require('./hook-error.cjs');",
    "const input = JSON.parse(fs.readFileSync(0, 'utf8'));",
    "const answer = onError('u3-high', new Error('boom'), input.where, input.payload);",
    'if (answer) process.stdout.write(JSON.stringify(answer));',
  ].join('\n'));
  const drive = (payload) => spawnSync(process.execPath, [path.join(hooks, 'drive.cjs')], { input: JSON.stringify({ where: repo, payload }), encoding: 'utf8' });
  const stop = drive({ hook_event_name: 'Stop', stop_hook_active: true });
  assert.equal(stop.status, 0, stop.stderr);
  assert.equal(stop.stdout, '', 'an active Stop retry prints nothing');
  const pre = drive({ hook_event_name: 'PreToolUse', stop_hook_active: false });
  assert.equal(JSON.parse(pre.stdout).hookSpecificOutput.permissionDecision, 'deny', 'a PreToolUse crash of a high hook still denies');
  const first = drive({ hook_event_name: 'PreToolUse', stop_hook_active: true });
  assert.equal(first.stdout, '', 'an active stop retry answers nothing, whatever the event');
});

// why: guard proof: it catches a repeated hook-error run giving a different answer the second time on one payload (U3)
test('repeat: hook-error run twice on one payload gives the same output', () => {
  const root = kitTemp.makeTemp('u3-rep-');
  const hooks = path.join(root, 'kit-hooks');
  const repo = path.join(root, 'repo');
  fs.mkdirSync(hooks, { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  for (const f of ['hook-error.cjs', 'hold-mode.cjs']) fs.copyFileSync(path.resolve('user/kit-hooks', f), path.join(hooks, f));
  fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'u3-high', hook: 'u3-high.cjs', mode: 'enforce', tier: 'high' }] }));
  fs.writeFileSync(path.join(hooks, 'drive.cjs'), [
    "const fs = require('fs');",
    "const { onError } = require('./hook-error.cjs');",
    "const input = JSON.parse(fs.readFileSync(0, 'utf8'));",
    "const answer = onError('u3-high', new Error('boom'), input.where, input.payload);",
    'if (answer) process.stdout.write(JSON.stringify(answer));',
  ].join('\n'));
  const drive = (payload) => spawnSync(process.execPath, [path.join(hooks, 'drive.cjs')], { input: JSON.stringify({ where: repo, payload }), encoding: 'utf8' });
  for (const payload of [{ hook_event_name: 'Stop', stop_hook_active: true }, { hook_event_name: 'PreToolUse' }]) {
    const one = drive(payload);
    const two = drive(payload);
    assert.equal(one.status, two.status);
    assert.equal(one.stdout, two.stdout, JSON.stringify(payload));
  }
  assert.equal(drive({ hook_event_name: 'Stop', stop_hook_active: true }).stdout, '', 'the repeated answer for an active Stop is empty');
  assert.notEqual(drive({ hook_event_name: 'PreToolUse' }).stdout, '', 'the repeated answer for PreToolUse is the block');
});

// why: guard proof: it catches hold-mode reading the process tier as unknown, so it fails closed to high instead of staying process (U3)
test('hold-mode keeps the tiers security, high, small and process and reads an unknown tier as high', () => {
  const root = kitTemp.makeTemp('u3-hm-');
  fs.copyFileSync(path.resolve('user/kit-hooks/hold-mode.cjs'), path.join(root, 'hold-mode.cjs'));
  const spelled = { a: 'security', b: 'high', c: 'small', d: 'process', e: 'bogus', f: 'Process', g: '' };
  fs.writeFileSync(path.join(root, 'holds.json'), JSON.stringify({ holds: Object.entries(spelled).map(([id, tier]) => ({ id, hook: `${id}.cjs`, mode: 'enforce', tier })) }));
  const out = JSON.parse(spawnSync(process.execPath, ['-e', `const { tier } = require(${JSON.stringify(path.join(root, 'hold-mode.cjs'))}); const o = {}; for (const id of ${JSON.stringify(Object.keys(spelled))}) o[id] = tier(id); o.missing = tier('missing'); process.stdout.write(JSON.stringify(o));`], { encoding: 'utf8' }).stdout);
  assert.equal(out.c, 'small', 'small stays in the allowlist during wave 2');
  assert.equal(out.e, 'high', 'an unknown tier fails closed to high');
  assert.equal(out.f, 'high', 'only the exact spelling counts');
  assert.equal(out.g, 'high', 'an empty tier fails closed to high');
  assert.equal(out.missing, 'high', 'an id with no entry fails closed to high');
  assert.deepEqual([out.a, out.b, out.d], ['security', 'high', 'process'], 'process is a known tier');
});

// why: guard proof: it catches a canary crash in a gitdir: file worktree throwing instead of answering with its deny and its row (U3)
test('canary with .git as a gitdir: file and no hook-error helper answers with its deny and logs its row, without throwing', () => {
  const root = kitTemp.makeTemp('u3-cn-');
  const kit = path.join(root, 'kit-hooks');
  fs.mkdirSync(kit, { recursive: true });
  fs.copyFileSync(path.resolve('user/kit-hooks/canary.cjs'), path.join(kit, 'canary.cjs'));
  const git = (dir, ...a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { encoding: 'utf8' });
  const hook = (cwd) => spawnSync(process.execPath, [path.join(kit, 'canary.cjs')], { input: JSON.stringify({ hook_event_name: 'SubagentStop', agent_type: 'builder', agent_id: 'u3a', session_id: 'u3', cwd, last_assistant_message: 'a report' }), encoding: 'utf8' });
  // A real linked worktree: its .git is a gitdir: file, and its row belongs in the common dir.
  const main = path.join(root, 'main');
  fs.mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(main, 'commit', '-q', '--allow-empty', '-m', 'a');
  const wt = path.join(root, 'wt');
  assert.equal(git(main, 'worktree', 'add', '-q', wt).status, 0);
  assert.match(fs.readFileSync(path.join(wt, '.git'), 'utf8'), /^gitdir:/);
  const linked = hook(wt);
  assert.equal(linked.status, 2, linked.stderr);
  assert.match(linked.stderr, /hook error: lead review/);
  assert.match(fs.readFileSync(path.join(main, '.git', 'kit-guard-open.log'), 'utf8'), /"kind":"hook-error"/, 'the row lands in the common dir');
  // A gitdir: file that names nothing usable, inside a repo: the walk skips it and the row lands in the repo above.
  const nested = path.join(main, 'sub');
  fs.mkdirSync(nested);
  fs.writeFileSync(path.join(nested, '.git'), 'not a gitdir line\n');
  fs.rmSync(path.join(main, '.git', 'kit-guard-open.log'));
  const broken = hook(nested);
  assert.equal(broken.status, 2, broken.stderr);
  assert.doesNotMatch(broken.stderr, /TypeError|Cannot read prop/, 'no throw reaches stderr');
  const log = path.join(main, '.git', 'kit-guard-open.log');
  assert.match(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '', /"kind":"hook-error"/, 'the row still lands in the repo above');
});

// why: catches idsOf merging S1F1 with S1F10 and dropping the suffix of K431a into one id (U3)
test('agent-model idsOf reads S1F1, S1F10 and K431a as three distinct upper-case ids', () => {
  const r = spawnSync(process.execPath, ['-e', `const m = require(${JSON.stringify(path.resolve('user/kit-hooks/agent-model.cjs'))}); process.stdout.write(JSON.stringify(typeof m.idsOf === 'function' ? ['S1F1 S1F10 K431a', 'k431a, s2f3 and U17', 'S1F10', 'none'].map((t) => m.idsOf(t)) : null));`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const all = JSON.parse(r.stdout);
  assert.ok(Array.isArray(all), 'agent-model.cjs exports idsOf');
  assert.deepEqual(all[0], ['S1F1', 'S1F10', 'K431A']);
  assert.deepEqual(all[1], ['K431A', 'S2F3', 'U17'], 'case, commas and prose around ids');
  assert.deepEqual(all[2], ['S1F10'], 'S1F10 alone keeps its whole id');
  assert.deepEqual(all[3], [], 'a word that is no id gives none');
});

// why: guard proof: it catches a broken holds file letting a hook error through on PreToolUse or blocking a non-blocking SessionStart (U3)
test('fail-closed: hold-mode given a broken holds file blocks PreToolUse and logs the row, and prints nothing on SessionStart', () => {
  const root = kitTemp.makeTemp('u3-fc-');
  const hooks = path.join(root, 'kit-hooks');
  const repo = path.join(root, 'repo');
  fs.mkdirSync(hooks, { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  for (const f of ['hook-error.cjs', 'hold-mode.cjs']) fs.copyFileSync(path.resolve('user/kit-hooks', f), path.join(hooks, f));
  fs.writeFileSync(path.join(hooks, 'holds.json'), '{ "holds": [ { "id": "u3-small", "tier": "sma');
  fs.writeFileSync(path.join(hooks, 'drive.cjs'), [
    "const fs = require('fs');",
    "const { onError } = require('./hook-error.cjs');",
    "const input = JSON.parse(fs.readFileSync(0, 'utf8'));",
    "const answer = onError('u3-small', new Error('boom'), input.where, input.payload);",
    'if (answer) process.stdout.write(JSON.stringify(answer));',
  ].join('\n'));
  const drive = (payload) => spawnSync(process.execPath, [path.join(hooks, 'drive.cjs')], { input: JSON.stringify({ where: repo, payload }), encoding: 'utf8' });
  const pre = drive({ hook_event_name: 'PreToolUse' });
  assert.equal(JSON.parse(pre.stdout).hookSpecificOutput.permissionDecision, 'deny', 'a broken holds file reads every hook as high: blocked');
  const rows = fs.readFileSync(path.join(repo, '.git', 'kit-guard-open.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows.length, 1, 'the block is logged');
  assert.equal(rows[0].tier, 'high');
  const start = drive({ hook_event_name: 'SessionStart' });
  assert.equal(start.stdout, '', 'a non-blocking event prints nothing even with a broken holds file');
});

// why: guard proof: it catches hook-error answering nothing on a first Stop crash, so a high hook fails open on its first stop (U3)
test('hook-error on a first Stop payload still denies for a high hook, and answers nothing on SessionStart and PostToolUse', () => {
  const root = kitTemp.makeTemp('u3-f2-');
  const hooks = path.join(root, 'kit-hooks');
  const repo = path.join(root, 'repo');
  fs.mkdirSync(hooks, { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  for (const f of ['hook-error.cjs', 'hold-mode.cjs']) fs.copyFileSync(path.resolve('user/kit-hooks', f), path.join(hooks, f));
  fs.writeFileSync(path.join(hooks, 'holds.json'), JSON.stringify({ holds: [{ id: 'u3-high', hook: 'u3-high.cjs', mode: 'enforce', tier: 'high' }] }));
  fs.writeFileSync(path.join(hooks, 'drive.cjs'), [
    "const fs = require('fs');",
    "const { onError } = require('./hook-error.cjs');",
    "const input = JSON.parse(fs.readFileSync(0, 'utf8'));",
    "const answer = onError('u3-high', new Error('boom'), input.where, input.payload);",
    "process.stdout.write(JSON.stringify(answer === undefined ? 'undefined' : answer));",
  ].join('\n'));
  const drive = (payload) => JSON.parse(spawnSync(process.execPath, [path.join(hooks, 'drive.cjs')], { input: JSON.stringify({ where: repo, payload }), encoding: 'utf8' }).stdout);
  for (const stop of [{ hook_event_name: 'Stop', stop_hook_active: false }, { hook_event_name: 'Stop' }, { hook_event_name: 'SubagentStop' }]) {
    const answer = drive(stop);
    assert.notEqual(answer, null, `a first stop crash of a high hook answers: ${JSON.stringify(stop)}`);
    assert.match(JSON.stringify(answer), /hook error: lead review/, JSON.stringify(stop));
  }
  assert.equal(drive({ hook_event_name: 'SessionStart' }), null, 'SessionStart cannot block');
  assert.equal(drive({ hook_event_name: 'PostToolUse' }), null, 'PostToolUse cannot block');
  assert.equal(drive({ hook_event_name: 'Stop', stop_hook_active: true }), null, 'an active Stop retry answers nothing');
});

// why: guard proof: it catches the plugin launcher blocking a repeated Stop whose role hook crashed again, trapping the agent (U3)
test('plugin-launch with a high role hook crashing on Stop exits 0 silently when stop_hook_active is true, and exits 2 on a first Stop', () => {
  const crypto = createRequire(import.meta.url)('node:crypto');
  const repo = kitTemp.makeTemp('u3-f3r-');
  assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo, encoding: 'utf8' }).status, 0);
  const root = kitTemp.makeTemp('u3-f3p-');
  const real = (f) => fs.readFileSync(path.resolve('user', f), 'utf8');
  const files = {
    'launch.cjs': '// stub\n', 'hooks/hooks.json': '{}\n', 'roles.json': JSON.stringify({ builder: { Stop: ['edit-fence.cjs'] } }), 'kit-install.json': '{}\n',
    'kit-tools/kit-launch.cjs': '// stub\n', 'kit/project/.claude/guard.cjs': '// stub\n', 'kit-hooks/edit-fence.cjs': 'process.exit(3);\n',
    'kit-hooks/hook-error.cjs': real('kit-hooks/hook-error.cjs'), 'kit-hooks/hold-mode.cjs': real('kit-hooks/hold-mode.cjs'),
    'kit-hooks/holds.json': JSON.stringify({ holds: [{ id: 'edit-fence', hook: 'edit-fence.cjs', mode: 'enforce', tier: 'high' }] }),
    'plugin-launch.cjs': real('kit-tools/plugin-launch.cjs'),
  };
  const sums = {};
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
    sums[rel] = crypto.createHash('sha256').update(text).digest('hex');
  }
  fs.writeFileSync(path.join(root, 'guard-manifest.json'), JSON.stringify({ files: sums }));
  const stop = (extra) => spawnSync(process.execPath, [path.join(root, 'plugin-launch.cjs'), 'subagent-stop'], { input: JSON.stringify({ agent_type: 'kit:builder', cwd: repo, hook_event_name: 'SubagentStop', ...extra }), cwd: repo, encoding: 'utf8' });
  const first = stop({ stop_hook_active: false });
  assert.equal(first.status, 2, `a first crashing stop blocks: ${first.stderr}`);
  assert.match(first.stderr, /hook error: lead review/);
  const again = stop({ stop_hook_active: true });
  assert.equal(again.status, 0, `a repeated crash lets the stop through: ${again.stderr}`);
  assert.equal(again.stdout, '', 'and prints nothing');
});

// why: guard proof: it catches call-cap refusing the sweep brief's own scratch heredoc and here-string probe forms, or passing a hidden command through them (sweep I3)
test('I3: call-cap lets a reviewer write a scratch probe by a single-quoted heredoc or here-string and holds the hiding forms', () => {
  const dir = makeTemp('i3-');
  const session = path.join(dir, 'session-1');
  fs.mkdirSync(path.join(session, 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(session, 'subagents', 'agent-r1.jsonl'), `${JSON.stringify({ message: { role: 'user', content: 'a brief. Call cap: 12. A call is one message.' } })}\n`);
  const scratch = path.join(os.tmpdir(), 'kit-sweep-0123abcd', 'role-1').split(path.sep).join('/');
  const run = (command, tool = 'Bash') => {
    const r = runHook('user/kit-hooks/call-cap.cjs', { hook_event_name: 'PreToolUse', transcript_path: `${session}.jsonl`, agent_id: 'r1', agent_type: 'reviewer', tool_name: tool, tool_input: { command } });
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'allow';
  };
  const ps = (c) => run(c, 'PowerShell');
  // The brief's form: the redirect follows the marker.
  assert.equal(run(`cat <<'EOF' > ${scratch}/x.mjs\nconsole.log(1)\nEOF`), 'allow', 'cat <<EOF > scratch');
  assert.equal(run(`cat <<'EOF' >> ${scratch}/x.mjs\nconsole.log(1)\nEOF`), 'allow', 'cat <<EOF >> scratch');
  assert.equal(ps(`@'\nconsole.log(1)\n'@ | Set-Content ${scratch}/x.mjs`), 'allow', 'a here-string piped to Set-Content on scratch');
  // Controls: the same forms stay held when they hide a second command or leave scratch.
  const q1 = String.fromCharCode(0x2018);
  const q2 = String.fromCharCode(0x2019);
  const sep = String.fromCharCode(0x2028);
  assert.equal(run(`cat <<${q1}EOF${q2} > ${scratch}/x.mjs\nx\nEOF`), 'deny', 'typographic quotes round the marker');
  assert.equal(run(`cat <<'EOF' > ${scratch}/x.mjs${sep}rm -rf reports\nx\nEOF`), 'deny', 'a Unicode line separator');
  assert.equal(run(`cat <<'EOF' > ${scratch}/x.mjs, rm -rf reports\nx\nEOF`), 'deny', 'a comma operator after the target');
  assert.equal(run(`cat <<'EOF' > ${scratch}/x.mjs:ads\nx\nEOF`), 'deny', 'a non-drive colon in the target');
  assert.equal(run(`cat <<'EOF' > ${scratch}/x.mjs && rm -rf reports\nx\nEOF`), 'deny', 'a second command after the redirect');
  assert.equal(run(`cat <<'EOF' > reports/x.mjs\nx\nEOF`), 'deny', 'a target outside scratch');
  assert.equal(ps(`@'\nx\n'@ | Set-Content ${scratch}/x.mjs:ads`), 'deny', 'a here-string with a non-drive colon');
  assert.equal(ps(`@'\nx\n'@, 'y' | Set-Content ${scratch}/x.mjs`), 'deny', 'a here-string with a comma operator');
});

// why: catches a session id assignment, a brace-expanded git option, or a PowerShell git message that still runs
test('session id spoofing and brace options and PowerShell git text are held (K493, K501, K502)', () => {
  const faults = [];
  const outward = (command, tool = 'Bash') => {
    const r = runHook('project/.claude/guard-outward.cjs', { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } });
    if (r.status !== 0) return { decision: `exit ${r.status}`, reason: String(r.stderr || '') };
    const raw = String(r.stdout || '').trim();
    if (!raw) return { decision: 'pass', reason: '' };
    try {
      const h = JSON.parse(raw).hookSpecificOutput || {};
      return { decision: h.permissionDecision || 'pass', reason: String(h.permissionDecisionReason || '') };
    } catch (e) {
      return { decision: 'crash', reason: String(e && e.message || e) };
    }
  };
  const want = (label, command, decision, tool = 'Bash') => {
    const got = outward(command, tool);
    if (got.decision !== decision) faults.push(`${label}: ${got.decision} ${got.reason.slice(0, 140)}`);
  };
  want('claude session', 'CLAUDE_CODE_SESSION_ID=abc git status', 'deny');
  want('grok append', 'GROK_SESSION_ID+=x git status', 'deny');
  want('antigravity session', 'ANTIGRAVITY_CONVERSATION_ID=abc git status', 'deny');
  want('powershell claude', "$env:CLAUDE_CODE_SESSION_ID='abc'; git status", 'deny', 'PowerShell');
  want('powershell antigravity append', "$env:ANTIGRAVITY_CONVERSATION_ID+='abc'; git status", 'deny', 'PowerShell');
  want('powershell grok item', 'Set-Item Env:GROK_SESSION_ID abc; git status', 'deny', 'PowerShell');
  want('grep mention', 'grep CLAUDE_CODE_SESSION_ID file', 'pass');
  want('commit message mention', 'git commit -m "CLAUDE_CODE_SESSION_ID=x"', 'pass');
  want('plain status', 'git status', 'pass');
  want('powershell brace option', 'git diff --{ext-diff,}', 'deny', 'PowerShell');
  want('plain diff', 'git diff', 'pass');
  want('powershell dollar message', 'git commit -m "cost is $n"', 'deny', 'PowerShell');
  want('bash dollar message', 'git commit -m "cost is $n"', 'pass');
  const bs = String.fromCharCode(92);
  want('powershell bash backslash', `git commit -m "hello ${bs}$name"`, 'deny', 'PowerShell');
  want('powershell mismatched quote', 'git commit -m "hello', 'deny', 'PowerShell');
  assert.deepEqual(faults, []);
});

// why: catches a built git config word, a color flag that takes a message, or an ambiguous no prefix that still runs
test('a built git config word, an equals-only color flag, and an ambiguous no prefix are held (K503, K508, K509)', () => {
  const faults = [];
  const outward = (command, tool = 'Bash') => {
    const r = runHook('project/.claude/guard-outward.cjs', { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } });
    if (r.status !== 0) return { decision: `exit ${r.status}`, reason: String(r.stderr || '') };
    const raw = String(r.stdout || '').trim();
    if (!raw) return { decision: 'pass', reason: '' };
    try {
      const h = JSON.parse(raw).hookSpecificOutput || {};
      return { decision: h.permissionDecision || 'pass', reason: String(h.permissionDecisionReason || '') };
    } catch (e) {
      return { decision: 'crash', reason: String(e && e.message || e) };
    }
  };
  const want = (label, command, decision, tool = 'Bash') => {
    const got = outward(command, tool);
    if (got.decision !== decision) faults.push(`${label}: ${got.decision} ${got.reason.slice(0, 140)}`);
  };
  want('bash built config', 'git -c "$X" status', 'deny');
  want('powershell built config', 'git -c "$X" status', 'deny', 'PowerShell');
  want('bash color flag', 'git commit --color -m "hello $name"', 'pass');
  want('bash color equals', 'git commit --color=always -m "hello $name"', 'pass');
  want('bash color value', 'git commit --color $X', 'deny');
  want('powershell color flag still holds the dollar message', 'git commit --color -m "hello $name"', 'deny', 'PowerShell');
  want('ambiguous no prefix', 'git commit --no- -m "ok"', 'deny');
  want('no-verify still held', 'git commit --no-verify -m "ok"', 'deny');
  assert.deepEqual(faults, []);
});

// why: catches a missing gate helper or an unreadable holds file that blocks every prompt, and a retried clean-tree stop that stays blocked
test('a missing gate helper or an unreadable holds tier lets the prompt through, and a retried clean-tree stop does too (K463, K476)', () => {
  const repo = kitTemp.makeTemp('u2-gate-');
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo, encoding: 'utf8' });
  const home = kitTemp.makeTemp('u2-gate-home-');
  const writePreload = (name, body) => {
    const file = path.join(kitTemp.makeTemp(`u2-${name}-`), `${name}.cjs`);
    fs.writeFileSync(file, body);
    return file;
  };
  const missingPreload = writePreload('missing', [
    "const fs = require('fs');",
    "const Module = require('module');",
    'const origRead = fs.readFileSync;',
    'fs.readFileSync = function (p, ...rest) {',
    '  const out = origRead.call(fs, p, ...rest);',
    "  if (String(p).replace(/\\\\/g, '/').endsWith('holds.json')) {",
    '    const j = JSON.parse(String(out));',
    "    return JSON.stringify({ holds: j.holds.map((h) => (h.id === 'kit-gate' ? { ...h, tier: 'small' } : h)) });",
    '  }',
    '  return out;',
    '};',
    'const orig = Module._load;',
    'Module._load = function (request, parent, isMain) {',
    "  const name = String(request).replace(/\\\\/g, '/');",
    "  if (name === './hook-error.cjs' || name.endsWith('hook-error.cjs')) throw new Error('planted missing helper');",
    '  return orig.apply(this, arguments);',
    '};',
    '',
  ].join('\n'));
  const holdsPreload = writePreload('holds', [
    "const fs = require('fs');",
    'const orig = fs.readFileSync;',
    'fs.readFileSync = function (p, ...rest) {',
    "  if (String(p).replace(/\\\\/g, '/').endsWith('holds.json')) throw new Error('holds unreadable');",
    '  return orig.call(fs, p, ...rest);',
    '};',
    '',
  ].join('\n'));
  const spawnPreload = writePreload('spawn', [
    "const Module = require('module');",
    'const orig = Module._load;',
    'Module._load = function (request, parent, isMain) {',
    "  const name = String(request).replace(/\\\\/g, '/');",
    "  if (name === './safe-spawn.cjs' || name.endsWith('safe-spawn.cjs')) throw new Error('planted missing spawn');",
    '  return orig.apply(this, arguments);',
    '};',
    '',
  ].join('\n'));
  const run = (script, input, preload) => spawnSync(process.execPath, [...(preload ? ['-r', preload] : []), path.resolve(script)], {
    cwd: repo,
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, KIT_CLAUDE_HOME: home },
  });
  const faults = [];
  const missing = run('user/kit-hooks/kit-gate.cjs', '{', missingPreload);
  if (missing.status !== 0) faults.push(`missing helper exit ${missing.status}: ${String(missing.stderr || '').slice(0, 160)}`);
  const holds = run('user/kit-hooks/kit-gate.cjs', '{', holdsPreload);
  if (holds.status !== 0) faults.push(`unreadable holds exit ${holds.status}: ${String(holds.stderr || '').slice(0, 160)}`);
  const control = run('user/kit-hooks/kit-gate.cjs', '{');
  if (control.status !== 2) faults.push(`readable high-tier crash exit ${control.status}`);
  const retry = run('user/kit-hooks/clean-tree.cjs', { hook_event_name: 'Stop', stop_hook_active: true, cwd: repo }, spawnPreload);
  if (retry.status !== 0) faults.push(`retried clean-tree exit ${retry.status}: ${String(retry.stderr || '').slice(0, 160)}`);
  const first = run('user/kit-hooks/clean-tree.cjs', { hook_event_name: 'Stop', stop_hook_active: false, cwd: repo }, spawnPreload);
  if (first.status !== 2) faults.push(`first clean-tree crash exit ${first.status}: ${String(first.stderr || '').slice(0, 160)}`);
  assert.deepEqual(faults, []);
});

// why: catches nested shell git text that runs, or quoted braces that are wrongly held
test('nested PowerShell git text and a short no-v are held while quoted braces pass (F8)', () => {
  const faults = [];
  const want = (label, command, decision) => {
    const r = runHook('project/.claude/guard-outward.cjs', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
    const raw = String(r.stdout || '').trim();
    const h = raw ? JSON.parse(raw).hookSpecificOutput || {} : {};
    const got = r.status !== 0 ? `exit ${r.status}` : h.permissionDecision || 'pass';
    if (got !== decision) faults.push(`${label}: ${got} ${String(h.permissionDecisionReason || '').slice(0, 140)}`);
  };
  want('nested powershell dollar message', 'powershell -Command \'git commit -m "cost is $n"\'', 'deny');
  want('nested powershell unclosed quote', 'powershell -Command \'git commit -m "hello\'', 'deny');
  want('quoted braces in commit message', 'git commit -m "fix: handle {a, b}"', 'pass');
  want('quoted quantifier in git grep', "git grep -E 'foo{1,3}'", 'pass');
  want('git am --no-v', 'git am --no-v x.patch', 'deny');
  assert.deepEqual(faults, []);
});

// why: guards rule:outward-acts (nested brace expansion or a quoted PowerShell path bypassing outward git holds)
test('nested brace words and a quoted PowerShell program path are held while plain git passes (K493, K501, K502)', () => {
  const { check } = createRequire(import.meta.url)('../project/.claude/guard-outward.cjs');
  const kitDir = path.resolve('.');
  const faults = [];
  const ask = (command) => {
    try {
      return check({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: kitDir });
    } catch (e) {
      return { hookSpecificOutput: { permissionDecision: 'crash', permissionDecisionReason: String(e && e.message || e) } };
    }
  };
  const wantHeld = (label, command) => {
    const out = ask(command);
    const got = out && out.hookSpecificOutput && out.hookSpecificOutput.permissionDecision;
    if (got !== 'deny') faults.push(`${label}: ${got || 'pass'}`);
  };
  const wantPass = (label, command) => {
    const out = ask(command);
    if (out !== null) faults.push(`${label} did not pass: ${JSON.stringify(out).slice(0, 200)}`);
  };
  wantHeld('nested brace push', 'git --namespace {{},push} origin main');
  wantHeld('nested brace no-verify', 'git commit -m {{},--no-verify}');
  wantHeld('nested brace ext-diff', 'git diff -G {{},--ext-diff}');
  wantPass('control: brace range', 'git log --oneline -{1..2}');
  wantPass('control: quoted braces', 'git commit -m "fix: handle {a, b}"');
  wantPass('control: status', 'git status');
  wantPass('control: upstream rev syntax', 'git rev-parse @{u}');
  wantHeld('quoted pwsh path dollar message', '"C:/Program Files/PowerShell/7/pwsh.exe" -Command \'git commit -m "cost is $n"\'');
  wantHeld('quoted powershell dollar message', '"powershell" -Command \'git commit -m "cost is $n"\'');
  wantHeld('quoted powershell unclosed quote', '"powershell" -Command \'git commit -m "hello\'');
  assert.deepEqual(faults, []);
});

// why: guards rule:outward-acts (K493: unquoted braces in a non-git command must not hold a plain git command beside it, while braces in the git command itself stay held)
test('unquoted braces in a non-git command allow a plain git command beside it (K493)', () => {
  const { check } = createRequire(import.meta.url)('../project/.claude/guard-outward.cjs');
  const kitDir = path.resolve('.');
  const faults = [];
  const ask = (command) => {
    try {
      return check({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: kitDir });
    } catch (e) {
      return { hookSpecificOutput: { permissionDecision: 'crash', permissionDecisionReason: String(e && e.message || e) } };
    }
  };
  const wantHeld = (label, command) => {
    const out = ask(command);
    const got = out && out.hookSpecificOutput && out.hookSpecificOutput.permissionDecision;
    if (got !== 'deny') faults.push(`${label}: ${got || 'pass'}`);
  };
  const wantPass = (label, command) => {
    const out = ask(command);
    if (out !== null) faults.push(`${label} did not pass: ${JSON.stringify(out).slice(0, 200)}`);
  };
  wantHeld('non-git braces beside braced git diff', 'ls "my "{A,b}pp; git diff --{ext-diff,}');
  wantHeld('nested brace push', 'git --namespace {{},push} origin main');
  wantHeld('brace-expanded git command name', '{git,ls} push');
  wantPass('non-git braces beside plain git status', 'ls "my "{A,b}pp; git status');
  wantPass('and-chained braces beside plain git diff', 'ls {a,b} && git diff');
  wantPass('plain git status beside braced echo', 'git status; echo {1,2}');
  assert.deepEqual(faults, []);
});

// why: guards rule:outward-acts
test('guard-outward holds cloud and worker env marker overrides and quoted git names with unquoted brace options', () => {
	const { check } = createRequire(import.meta.url)('../project/.claude/guard-outward.cjs');
	const kitDir = path.resolve('.');
	const ask = (command) => {
		const out = check({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: kitDir });
		return out && out.hookSpecificOutput ? out.hookSpecificOutput.permissionDecision : 'allow';
	};
	for (const cmd of [
		'CLAUDE_CODE_REMOTE= node x.mjs',
		'KIT_WORKER_JOB= node x.mjs',
		'unset KIT_WORKER_TREE',
		'"git" {push,} origin main',
		"g''it push origin {+,}HEAD:feat/x",
	]) {
		assert.equal(ask(cmd), 'deny', `expected deny for ${cmd}`);
	}
	assert.equal(ask('grep CLAUDE_CODE_REMOTE README.md'), 'allow', 'plain read naming marker stays allowed');
	assert.equal(ask('ls "my "{A,b}pp; git status'), 'allow', 'non-git braces beside plain git status stay allowed');
});
