// The Antigravity installer (K298). Copies the adapter and the skills into the places Antigravity reads, writes its
// hook file, and merges the Grok config. Every install path is checked for a link first, and no path that a shell
// would read may hold a metacharacter, because the hook command is a shell line.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ADAPTER_SOURCE = path.resolve(HERE, '..', 'user', 'kit-tools', 'agy-adapter.cjs');
const SKILL_NAME = /^[a-z0-9-]{1,64}$/;
const SHELL_META = /[&|^<>"%\r\n\0$;`\\'\t!()]/;
const GUIDE = 'K298: cloud push is off by default; configure per-project push setup explicitly.';
const COMPAT_LINE = 'hooks = false';
const SKILLS_LINE = 'ignore = ["~/.claude/skills/*-rules"]';

const posix = (p) => String(p).split('\\').join('/');
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// A path from the filesystem root to the target: every existing part must be a real folder, not a link.
function refuseLinks(target) {
  const full = path.resolve(target);
  let cur = full;
  for (;;) {
    let st = null;
    try { st = fs.lstatSync(cur); } catch { /* not there yet: nothing to refuse */ }
    if (st && st.isSymbolicLink()) throw new Error('Refused: symlink or junction in install path');
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  if (fs.existsSync(full)) {
    const real = fs.realpathSync.native(full);
    if (real.toLowerCase() !== full.toLowerCase()) throw new Error('Refused: symlink or junction in install path');
  }
}

// Every write goes through here: the folder is checked for links before and after it is made, and a file that is already a
// link is refused, so a link planted under an install path between the checks cannot redirect the write.
function writeSafe(file, data) {
  refuseLinks(path.dirname(file));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  refuseLinks(path.dirname(file));
  let st = null;
  try { st = fs.lstatSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (st && st.isSymbolicLink()) throw new Error('Refused: symlink or junction in install path');
  // The bytes go to a temp file in the checked folder, renamed over the target: a rename replaces a link and never writes through it.
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, data, { flag: 'wx' });
  fs.renameSync(tmp, file);
}

// Adds one key to a TOML table: under its header when the table exists, else as a new table at the end.
function mergeToml(text, header, line) {
  if (text.split(/\r?\n/).includes(line)) return text;
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === `[${header}]`);
  if (at >= 0) {
    lines.splice(at + 1, 0, line);
    return lines.join('\n');
  }
  const body = text.endsWith('\n') || text === '' ? text : `${text}\n`;
  return `${body}\n[${header}]\n${line}\n`;
}

/**
 * Installs the Antigravity adapter, its hooks, its skills and the Grok config.
 *
 * Args:
 *     projectDir: the project folder that gets .agents/
 *     claudeHome: the Claude folder that gets kit-tools/ and kit-agy/ (the adapter and its recorded shas)
 *     grokHome: the Grok folder (config.toml and hooks/)
 *     skillsDir: the user-layer skills folder to copy from
 *     nodePath: the node binary the hook command runs
 *
 * Returns:
 *     { guide }: the push-setup line the owner reads after install
 */
export async function installAgy({ projectDir, claudeHome, grokHome, skillsDir = path.resolve('user/skills'), nodePath = process.execPath }) {
  for (const p of [projectDir, claudeHome, grokHome, skillsDir, nodePath, ADAPTER_SOURCE]) refuseLinks(p);

  const nodePosix = posix(nodePath);
  const adapterInstalled = path.join(claudeHome, 'kit-tools', 'agy-adapter.cjs');
  const adapterPosix = posix(adapterInstalled);
  if (SHELL_META.test(nodePosix) || SHELL_META.test(adapterPosix)) {
    throw new Error('Held: hook launch failure: metacharacter in path');
  }

  // The adapter: a real copy, with its bytes recorded outside the repo for the adapter's own check.
  const adapterBytes = fs.readFileSync(ADAPTER_SOURCE);
  writeSafe(adapterInstalled, adapterBytes);
  writeSafe(path.join(claudeHome, 'kit-agy', 'adapter.sha'), sha256(adapterBytes));

  // Skills: a plain skill folder is copied; a rule pack is never copied (the Claude side keeps those).
  const destSkills = path.join(projectDir, '.agents', 'skills');
  for (const name of fs.readdirSync(skillsDir)) {
    if (!SKILL_NAME.test(name) || name.endsWith('-rules')) continue;
    const src = path.join(skillsDir, name, 'SKILL.md');
    if (!fs.existsSync(src) || fs.lstatSync(src).isSymbolicLink()) continue;
    writeSafe(path.join(destSkills, name, 'SKILL.md'), fs.readFileSync(src));
  }

  // The hook file: every event runs the adapter with the recorded node. A PreToolUse failure to launch is a deny.
  const run = `"${nodePosix}" "${adapterPosix}"`;
  const fallback = ' || echo {"decision":"deny","reason":"Held: hook launch failure."}';
  const hooks = {
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: run }] }],
      PreInvocation: [{ hooks: [{ type: 'command', command: run }] }],
      PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: run + fallback }] }],
      PostToolUse: [{ hooks: [{ type: 'command', command: run }] }],
      Stop: [{ hooks: [{ type: 'command', command: run }] }],
    },
  };
  const hooksText = `${JSON.stringify(hooks, null, 2)}\n`;
  writeSafe(path.join(projectDir, '.agents', 'hooks.json'), hooksText);
  writeSafe(path.join(claudeHome, 'kit-agy', 'hooks.sha'), sha256(hooksText));

  // The Grok config: the Claude hooks stay off and the rule packs are ignored; existing keys are kept as they are.
  const tomlPath = path.join(grokHome, 'config.toml');
  let toml = fs.existsSync(tomlPath) ? fs.readFileSync(tomlPath, 'utf8') : '';
  toml = mergeToml(toml, 'compat.claude', COMPAT_LINE);
  toml = mergeToml(toml, 'skills', SKILLS_LINE);
  writeSafe(tomlPath, toml);

  // The Grok hook: one shell-free argument list, so no shell reads it.
  const kitHook = {
    name: 'kit',
    args: [
      'node.exe',
      posix(path.join(claudeHome, 'kit-tools', 'kit-start.cjs')),
      posix(path.join(claudeHome, 'kit-tools', 'kit-launch.cjs')),
      posix(path.join(claudeHome, 'kit-hooks', 'kit-gate.cjs')),
    ],
  };
  writeSafe(path.join(grokHome, 'hooks', 'kit.json'), `${JSON.stringify(kitHook, null, 2)}\n`);

  return { guide: GUIDE };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const homeDir = process.env.USERPROFILE || process.env.HOME || '';
  const claudeHome = process.env.KIT_CLAUDE_HOME || path.join(homeDir, '.claude');
  const grokHome = process.env.GROK_HOME || path.join(homeDir, '.grok');
  installAgy({ projectDir: process.cwd(), claudeHome, grokHome })
    .then((r) => process.stdout.write(`${r.guide}\n`))
    .catch((e) => {
      process.stderr.write(`${e.message}\n`);
      process.exitCode = 1;
    });
}
