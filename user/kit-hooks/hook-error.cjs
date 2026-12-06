'use strict';
// K375: the one answer a hook gives when its own code throws. onError(id, error, where, payload) appends one row to the kit's hook
// error log, then returns what the hook's tier asks: a deny for security or high, nothing for small. The log is
// kit-guard-open.log in the git common dir of `where` (the hook call's cwd), the file checklist.mjs reads for hook errors.
// A row that fails to write does not lift a deny, so a high or security hook stays refused.
const fs = require('fs');
const path = require('path');
const { tier } = require('./hold-mode.cjs');

const OPEN = 'kit-guard-open.log';
const HOLDS = path.join(__dirname, 'holds.json');

// The hook file the holds entry names for this id (spawn-list runs agent-model.cjs), else <id>.cjs.
function hookOf(id) {
  try {
    const hit = JSON.parse(fs.readFileSync(HOLDS, 'utf8')).holds.find((h) => h && h.id === id && typeof h.hook === 'string');
    return hit ? hit.hook : `${id}.cjs`;
  } catch {
    return `${id}.cjs`;
  }
}

// The git common dir of a folder, or null when the folder is in no repo. Read from the .git with fs calls only, no child
// process: a git.exe planted in a project would run in a spawn on Windows (guard.cjs gitCommonDir also reads it with fs reads only).
// Walks up from `where` to the first .git: a folder is the common dir; a file "gitdir: <path>" names a worktree's git
// folder, whose commondir file (when present) names the common dir.
function commonDir(where) {
  if (typeof where !== 'string' || where === '' || !path.isAbsolute(where)) return null;
  let dir = path.resolve(where);
  for (;;) {
    const dotGit = path.join(dir, '.git');
    let st = null;
    try { st = fs.statSync(dotGit); } catch { /* no .git here: go up */ }
    if (st && st.isDirectory()) return dotGit;
    if (st && st.isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
      if (!m) return null;
      const gitdir = path.resolve(dir, m[1].trim());
      try { return path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()); } catch { return gitdir; }
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

// The payload is the hook call's own input, when the caller has it. Every crash is logged, an active Stop retry included;
// the retry is then answered with nothing (a deny would trap the agent in a loop), and SessionStart and PostToolUse,
// which cannot block, print nothing. A first Stop, SubagentStop or UserPromptSubmit keeps its deny. No payload keeps the
// answer every caller got before.
function onError(id, error, where, payload) {
  const event = payload && typeof payload === 'object' ? payload.hook_event_name : undefined;
  const quiet = event === 'SessionStart' || event === 'PostToolUse';
  const hook = hookOf(id);
  const level = tier(id);
  const text = String((error && error.message) || error);
  try {
    const dir = commonDir(where);
    if (dir) {
      const row = { kind: 'hook-error', id, hook, tier: level, error: text.split('\n')[0], at: new Date().toISOString() };
      fs.appendFileSync(path.join(dir, OPEN), `${JSON.stringify(row)}\n`);
    }
  } catch {
    /* the row did not write: the answer below still stands */
  }
  if (level === 'small' || quiet || (payload && typeof payload === 'object' && payload.stop_hook_active === true)) return null;
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `hook error: lead review: ${hook}` } };
}

// A hook-error row older than one day (strictly more than 86400000 ms) is stale; missing, unparseable, or future `at`,
// corrupt JSON lines, unreadable logs, and non-finite nowMs fail closed. Missing log and non-repo folders are ok.
const DAY_MS = 86400000;
function checkHookErrorStaleness(where, nowMs) {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    return { ok: false, stale: [{ kind: 'hook-error', reason: 'non-finite nowMs' }] };
  }
  const stale = [];
  const dir = commonDir(where);
  if (!dir) return { ok: true, stale };
  let text = '';
  try { text = fs.readFileSync(path.join(dir, OPEN), 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return { ok: true, stale };
    return { ok: false, stale: [{ kind: 'hook-error', reason: `unreadable ${OPEN}: ${(e && e.code) || 'error'}` }] };
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch {
      stale.push({ kind: 'hook-error', corrupt: true, raw: line, reason: 'corrupt JSON line' });
      continue;
    }
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      stale.push({ kind: 'hook-error', corrupt: true, raw: line, reason: 'non-object JSON line' });
      continue;
    }
    if (row.kind !== 'hook-error') continue;
    const at = typeof row.at === 'string' && row.at.trim() !== '' ? Date.parse(row.at) : Number.NaN;
    if (!Number.isFinite(at) || at > nowMs || nowMs - at > DAY_MS) stale.push(row);
  }
  return { ok: stale.length === 0, stale };
}

module.exports = { onError, checkHookErrorStaleness };
