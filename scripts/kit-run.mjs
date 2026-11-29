// Runs one of the project's runtime scripts from the main checkout's .claude folder: node scripts/kit-run.mjs <name>
// <mainRoot>/.claude/<name>.mjs is found through git's common folder, so a linked worktree runs the owner-proof
// guarded copy. Tracking scripts run from <mainRoot> when the worktree has no _Active Plan.md; worktree-local scripts
// keep the worktree as their folder and learn the main root in KIT_HOOK_PROJECT. A clone with no .claude exits 0.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const TRACKING = new Set(['resume-packet', 'state', 'tracking-check', 'loop']);
const LOCAL = new Set(['size-band', 'first-push-check', 'release-check', 'visuals']);
const SAFE = path.dirname(process.execPath);
const [name, ...rest] = process.argv.slice(2);
if (!name || !(TRACKING.has(name) || LOCAL.has(name))) {
  console.error(`usage: node scripts/kit-run.mjs <${[...TRACKING, ...LOCAL].join('|')}> [args]`);
  process.exit(2);
}
const here = process.cwd();
const g = spawnSync('git', ['-C', here, '-c', 'core.fsmonitor=false', 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], { encoding: 'utf8', cwd: SAFE, timeout: 8000, windowsHide: true });
if (g.status !== 0) process.exit(0);
const [top, common] = g.stdout.trim().split('\n').map((l) => path.resolve(l.trim()));
const main = path.basename(common) === '.git' ? path.dirname(common) : top;
const script = path.join(main, '.claude', `${name}.mjs`);
if (!fs.existsSync(script)) process.exit(0);
const cwd = TRACKING.has(name) && !fs.existsSync(path.join(top, '_Active Plan.md')) ? main : top;
const r = spawnSync(process.execPath, [script, ...rest], { cwd, stdio: 'inherit', windowsHide: true, env: { ...process.env, KIT_HOOK_PROJECT: main } });
process.exit(r.status === null ? 1 : r.status);
