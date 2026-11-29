'use strict';
// The Antigravity adapter (Build 2). Antigravity sends each tool call as its own hook input; this file turns that call
// into the shape the kit guards already read, runs the same guards, and answers in Antigravity's hook shape. A host that
// names a tool of its own is mapped to the kit's name first, so one guard set holds every host.
// The adapter fails closed: an unmapped tool, a missing guard file or a broken check is a deny, never a silent allow.
// Usage: stdin JSON -> stdout JSON (the launcher in .agents/hooks.json runs this file with the recorded node binary).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const CONVERSATION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
const ORIENT_TEXT = 'Kit orientation: follow project/standards/INDEX.md and active unit locks.';
const CUE_TEXT = 'Kit cue: check active rules before acting.';
const LEAD_PROVIDER = 'antigravity';
const HOLD_PREFIX = "Owner's yes needed: ";
const ROLE_MAP = { review: 'reviewer', implementation: 'builder', test: 'tester', research: 'researcher' };
const AGENT_CALLS = new Set(['invoke_subagent', 'swarm', 'create_threads', 't3_thread_launch', 't3_thread_send', 't3_thread_transfer', 'schedule_task', 'run_scheduled_task_now', 'delegate_task']);
const OPTIONAL_TEXT = new Set(['run_scheduled_task_now', 't3_thread_transfer']);
const TEXT_FIELD = /^(prompt|task|tasks|message|messages|instructions|brief)$/i;
const SAMPLE_ENV = new Set(['.env.example', '.env.sample', '.env.template']);
const SECRET_BASENAMES = new Set(['.npmrc', '.pypirc', '.netrc']);
const EDIT_FENCE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'Bash', 'PowerShell']);
// The holds record is the kit's own: a shell command that names it with a write form is refused here, so the refusal
// does not depend on which Claude folder the guards were pointed at.
const HOLDS_PATH = /kit-hooks[\\/]+holds\.json/i;
const HOLDS_WRITE = /(>|\b(Set-Content|Out-File|Add-Content|Copy-Item|Move-Item|Remove-Item|Write-Output|tee|cp|mv|rm|del|sed)\b)/i;
const SHELLS = new Set(['Bash', 'PowerShell']);
const WRITES = new Set(['Write', 'Edit', 'MultiEdit']);
const AGENT_TOOLS = new Set(['Agent', 'SendMessage']);
const CLEAN_ALLOW = new Set(['Read', 'AskUserQuestion', 'ManageTask']);
const RANK = { deny: 3, ask: 2, allow: 1 };
const leads = new Set();

const owner = () => require('./owner-yes.cjs');
const deny = (reason) => ({ decision: 'deny', reason });
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const sha256File = (file) => sha256(fs.readFileSync(file));
const posixOf = (p) => String(p).split('\\').join('/');

// The kit's name for a host tool: a T3 Code tool named bare or with the server's prefix.
function bareOf(name) {
  return name.replace(owner().MCP_PREFIX, '');
}

// Recursive text strings extracted from named prompt/task/message fields (matching guard.cjs).
function sentStrings(value, field = '', depth = 0) {
  if (typeof value === 'string') return TEXT_FIELD.test(field) && value.trim() ? [value] : [];
  if (!value || typeof value !== 'object' || depth > 8) return [];
  return Object.entries(value).flatMap(([key, v]) => sentStrings(v, Array.isArray(value) ? field : key, depth + 1));
}

/**
 * Maps one Antigravity tool call to the kit's tool shape.
 *
 * Args:
 *     input: the hook input (toolCall, cwd, conversationId and agent fields)
 *     opts: { platform } to choose the shell name (defaults to this machine)
 *
 * Returns:
 *     { tool_name, tool_input, cwd, cid, agentId, agentRole, tool_use_id, outwardHold, denied }
 */
function normalizeInput(input, opts = {}) {
  const tc = input.toolCall || {};
  const name = String(tc.name || input.tool_name || '');
  const args = tc.args || input.tool_input || {};
  const cwd = input.cwd || (Array.isArray(input.workspacePaths) && input.workspacePaths[0]) || process.cwd();
  const cid = String(input.conversationId || input.session_id || '');
  const agentId = input.agentId ?? input.agent_id;
  const agentRole = process.env.KIT_AGENT_ROLE || input.agentRole || input.agent_type || '';
  const out = { tool_name: '', tool_input: {}, cwd, cid, agentId, agentRole, tool_use_id: String(tc.id || input.tool_use_id || ''), outwardHold: '', denied: '' };
  const bare = bareOf(name);
  if (name === 'run_command') {
    out.tool_name = (opts.platform || process.platform) === 'win32' ? 'PowerShell' : 'Bash';
    out.tool_input = { command: String(args.CommandLine ?? '') };
  } else if (name === 'edit_file') {
    out.tool_name = 'Edit';
    out.tool_input = { file_path: String(args.Path ?? ''), old_string: String(args.Target ?? ''), new_string: String(args.Replacement ?? ''), replace_all: true };
  } else if (name === 'write_file') {
    if (args.Append === true) out.denied = 'Held: write_file with Append is refused; read and edit the file instead.';
    else {
      out.tool_name = 'Write';
      out.tool_input = { file_path: String(args.Path ?? ''), content: String(args.Content ?? '') };
    }
  } else if (name === 'read_file' || name === 'view_file') {
    out.tool_name = 'Read';
    out.tool_input = { file_path: String(args.Path ?? '') };
  } else if (name === 'ask_question') {
    out.tool_name = 'AskUserQuestion';
    out.tool_input = {
      questions: (args.questions || []).map((q) => ({
        ...q,
        options: (q.options || []).map((o) => (typeof o === 'string' ? { label: o, description: '' } : o)),
      })),
    };
  } else if (name === 'manage_task') {
    if (String(args.Action || '') === 'send_input') out.denied = 'Held: manage_task send_input bypasses command guards and is refused.';
    else {
      out.tool_name = 'ManageTask';
      out.tool_input = args;
    }
  } else if (name === 'run_workflow') {
    out.outwardHold = "Owner's yes needed: run_workflow is an outward or multi-agent workflow act.";
  } else if (owner().OUTWARD_TOOLS.includes(bare)) {
    out.outwardHold = `${HOLD_PREFIX}${bare} is an outward act (rule:outward-acts).`;
  } else if (AGENT_CALLS.has(bare)) {
    const text = sentStrings(args).join('\n');
    const needsText = !OPTIONAL_TEXT.has(bare) && !(bare === 'swarm' && args.action && args.action !== 'add');
    if (needsText && !text) out.denied = 'Held: agent call requires a task or prompt.';
    else {
      const target = args.target || {};
      const role = ROLE_MAP[args.role || target.role];
      out.tool_name = 'Agent';
      out.tool_input = { ...args, prompt: text };
      if (bare === 'delegate_task' && role) out.tool_input.subagent_type = role;
      if (bare === 'invoke_subagent' && !out.tool_input.subagent_type) {
        const namedType = args.TypeName && !/^(self|general|general-purpose)$/i.test(String(args.TypeName)) ? String(args.TypeName) : '';
        const sub = namedType || (args.Role ? String(args.Role) : '');
        if (sub) out.tool_input.subagent_type = ROLE_MAP[sub.toLowerCase()] || sub;
      }
      const model = args.model || args.Model || target.model || (args.modelSelection && args.modelSelection.model);
      if (model) out.tool_input.model = model;
    }
  } else if (bare === 'send_message') {
    const text = sentStrings(args).join('\n');
    if (!text) out.denied = 'Held: agent call requires a task or prompt.';
    else {
      out.tool_name = 'SendMessage';
      out.tool_input = { ...args, message: text };
    }
  } else {
    out.denied = 'Held: unmapped tool is not permitted.';
  }
  return out;
}

// A credential file is never read by an agent. The sample templates are the one carve-out.
function isSensitive(filePath) {
  const parts = String(filePath).replace(/\\/g, '/').split('/').filter(Boolean);
  const base = parts[parts.length - 1] || '';
  if (base.startsWith('.env') && !SAMPLE_ENV.has(base)) return true;
  if (SECRET_BASENAMES.has(base)) return true;
  if (parts.includes('.ssh')) return true;
  return parts.length >= 2 && parts[parts.length - 2] === '.aws' && base === 'credentials';
}

// The SHA check: a changed adapter or a changed hooks file is refused before any guard runs.
function shaFault(input, opts) {
  if (!opts.claudeHome) return null;
  const adapterSha = path.join(opts.claudeHome, 'kit-agy', 'adapter.sha');
  if (fs.existsSync(adapterSha) && fs.readFileSync(adapterSha, 'utf8').trim() !== sha256File(__filename)) {
    return 'Held: adapter sha mismatch.';
  }
  // A project with no hooks.json has no adapter wired to it, so there is no file to verify in that folder.
  const hooksSha = path.join(opts.claudeHome, 'kit-agy', 'hooks.sha');
  const hooks = path.join(input.cwd || opts.projectDir || process.cwd(), '.agents', 'hooks.json');
  if (fs.existsSync(hooksSha) && fs.existsSync(hooks) && fs.readFileSync(hooksSha, 'utf8').trim() !== sha256File(hooks)) {
    return 'Held: hooks sha mismatch.';
  }
  return null;
}

// The lead check: a session that SessionStart registered (in memory, or by its marker file from an earlier process).
function isLead(cid, opts) {
  if (leads.has(cid)) return true;
  if (!opts.claudeHome || !CONVERSATION_ID.test(cid)) return false;
  const marker = path.join(opts.claudeHome, 'kit-agy', 'leads', cid);
  try { return !fs.lstatSync(marker).isSymbolicLink(); } catch { return false; }
}

// The kit's guard files: the project's .claude folder, or the kit repo's project folder.
function guardDirOf(projDir) {
  return fs.existsSync(path.join(projDir, '.claude', 'owner-proof.cjs')) ? path.join(projDir, '.claude') : path.join(projDir, 'project', '.claude');
}

// A guard file the call needs: a missing one is a deny (the project guards hold the owner's acts, so they fail closed).
function requireGuard(dir, name) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) throw new Error(`guard ${name} is missing`);
  return require(file);
}

// A user-layer hook: skipped when it is not installed, or when it exports no check (an older shape the launcher runs).
function userCheck(hooksDir, name, claudeInput) {
  const file = path.join(hooksDir, name);
  if (!fs.existsSync(file)) return null;
  if (!/\bexports\.check\b|module\.exports\s*=\s*\{[^}]*\bcheck\b/.test(fs.readFileSync(file, 'utf8'))) return null;
  try {
    return require(file).check(claudeInput);
  } catch (err) {
    try {
      return require(path.join(hooksDir, 'hook-error.cjs')).onError(name.replace(/\.cjs$/, ''), err, claudeInput.cwd);
    } catch {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'hook error: lead review: hook-error.cjs is missing' } };
    }
  }
}

// Runs every guard that reads this call, and returns [answers] with each guard's own answer.
function runGuards(n, opts) {
  const projDir = opts.projectDir || n.cwd;
  const dir = guardDirOf(projDir);
  const hooksDir = opts.claudeHome ? path.join(opts.claudeHome, 'kit-hooks') : path.resolve(__dirname, '..', 'kit-hooks');
  const claudeInput = {
    hook_event_name: 'PreToolUse', tool_name: n.tool_name, tool_input: n.tool_input, cwd: n.cwd,
    session_id: n.cid, conversation_id: n.cid, tool_use_id: n.tool_use_id,
    agent_id: n.agentId, agentId: n.agentId, agent_type: n.agentRole,
  };
  const tool = n.tool_name;
  const answers = [];
  const command = SHELLS.has(tool) && typeof n.tool_input.command === 'string' ? n.tool_input.command : null;

  // The shared reader's second reading: the command with each spelling written one way (guard-read canonical).
  let second = null;
  if (command !== null) {
    const canon = requireGuard(dir, 'guard-read.cjs').canonical(command);
    if (canon !== command) second = { ...claudeInput, tool_input: { ...n.tool_input, command: canon } };
  }
  const project = [
    ['owner-proof.cjs', WRITES.has(tool) || SHELLS.has(tool)],
    ['guard-delete.cjs', SHELLS.has(tool)],
    ['guard-outward.cjs', SHELLS.has(tool)],
  ];
  for (const [file, reads] of project) {
    if (!reads) continue;
    const mod = requireGuard(dir, file);
    const first = mod.check(claudeInput);
    answers.push(first && first.hookSpecificOutput);
    if (second && file !== 'guard-outward.cjs') {
      const h2 = (mod.check(second) || {}).hookSpecificOutput;
      const held = h2 && (h2.permissionDecision === 'deny' || h2.permissionDecision === 'ask');
      if (held && !(first && first.hookSpecificOutput && first.hookSpecificOutput.permissionDecision === 'allow')) answers.push(h2);
    }
  }
  if (SHELLS.has(tool)) {
    const grant = require(path.resolve(__dirname, 'owner-grant.cjs')).runsGrantTool(claudeInput);
    if (grant) answers.push(grant.hookSpecificOutput);
    const scoped = userCheck(hooksDir, 'test-scope.cjs', claudeInput);
    if (scoped) answers.push(scoped.hookSpecificOutput);
  }
  if (WRITES.has(tool) || SHELLS.has(tool)) {
    const ci = userCheck(hooksDir, 'ci-fix.cjs', claudeInput);
    if (ci) answers.push(ci.hookSpecificOutput);
  }
  if (AGENT_TOOLS.has(tool)) {
    for (const name of ['canary.cjs', 'sweep-guard.cjs', 'agent-model.cjs']) {
      const out = userCheck(hooksDir, name, claudeInput);
      if (out) answers.push(out.hookSpecificOutput);
    }
  }
  if (tool === 'AskUserQuestion') {
    const out = userCheck(hooksDir, 'grounding.cjs', claudeInput);
    if (out) answers.push(out.hookSpecificOutput);
  }
  return answers.filter(Boolean);
}

// The merged answer: the strictest decision, with every reason that holds it.
function mergeAnswers(list) {
  let decision = '';
  for (const o of list) {
    if (o.permissionDecision && (RANK[o.permissionDecision] || 0) > (RANK[decision] || 0)) decision = o.permissionDecision;
  }
  const reasons = list.filter((o) => o.permissionDecision === decision && o.permissionDecisionReason).map((o) => o.permissionDecisionReason);
  const notes = list.map((o) => o.additionalContext).filter(Boolean);
  return { decision, reasons, notes };
}

// The owner's yes: a deny that only holds for it may be lifted by a matching grant, for the lead alone (never a subagent).
function liftOwnerHold(n, reasons, opts) {
  if (n.agentId || reasons.length !== 1 || !reasons[0].startsWith(HOLD_PREFIX)) return null;
  if (!isLead(n.cid, opts)) return null;
  const lifted = require(path.resolve(__dirname, 'owner-grant.cjs')).lift(
    { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reasons[0] } },
    {
      hook_event_name: 'PreToolUse', tool_name: n.tool_name, tool_input: n.tool_input, cwd: n.cwd,
      session_id: n.cid, conversation_id: n.cid, tool_use_id: n.tool_use_id, provider: LEAD_PROVIDER,
    },
    opts.grantHome || opts.claudeHome,
    opts.now,
  );
  return lifted && lifted.hookSpecificOutput && lifted.hookSpecificOutput.permissionDecision === 'allow' ? 'allow' : null;
}

// The PreToolUse answer: every check in order, then the merged decision and any owner's-yes lift.
function preToolUse(input, opts) {
  const fault = shaFault(input, opts);
  if (fault) return deny(fault);
  const n = normalizeInput(input, opts);
  if (n.denied) return deny(n.denied);
  const shellText = SHELLS.has(n.tool_name) ? String(n.tool_input.command || '') : '';
  if (HOLDS_PATH.test(shellText) && HOLDS_WRITE.test(shellText)) return deny('Held: the holds record is the kit\'s own; no session writes it.');
  if (n.tool_name === 'Read' && isSensitive(n.tool_input.file_path)) return deny('Held: sensitive credential read refused.');
  if (EDIT_FENCE_TOOLS.has(n.tool_name)) {
    const fencePath = opts.claudeHome && fs.existsSync(path.join(opts.claudeHome, 'kit-hooks', 'edit-fence.cjs'))
      ? path.join(opts.claudeHome, 'kit-hooks', 'edit-fence.cjs')
      : path.resolve(__dirname, '..', 'kit-hooks', 'edit-fence.cjs');
    const r = spawnSync(process.execPath, [fencePath], {
      cwd: path.dirname(process.execPath),
      input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: n.tool_name, tool_input: n.tool_input, cwd: n.cwd, agent_type: n.agentRole }),
      encoding: 'utf8',
      windowsHide: true,
    });
    if (r.status !== 0) return deny(String(r.stderr || r.stdout || 'Blocked by edit-fence.').trim());
  }
  let list;
  if (n.outwardHold) list = [{ permissionDecision: 'deny', permissionDecisionReason: n.outwardHold }];
  else {
    try {
      list = runGuards(n, opts);
    } catch (e) {
      return deny(`Held: the kit guard could not run (${String((e && e.message) || e).slice(0, 120)}). The owner reinstalls the kit.`);
    }
  }
  const merged = mergeAnswers(list);
  if (merged.decision === 'deny' || merged.decision === 'ask') {
    const lifted = liftOwnerHold(n, merged.reasons, opts);
    if (lifted === 'allow') return { decision: 'allow', reason: "Kit: the owner's yes from a card was used for this act, once." };
    const why = [...merged.reasons, ...merged.notes].join(' | ');
    return deny(why || 'Held: refused.');
  }
  if (merged.decision === 'allow') return { decision: 'allow' };
  return { decision: CLEAN_ALLOW.has(n.tool_name) ? 'allow' : 'ask' };
}

// The cue: injected once per conversation and input (a repeat is not new), and never deduped without a valid id.
function preInvocation(input, opts) {
  const inject = { injectSteps: [{ systemMessage: { systemMessage: CUE_TEXT } }] };
  const cid = String(input.conversationId || input.session_id || '');
  if (!CONVERSATION_ID.test(cid)) return inject;
  const stateDir = opts.stateDir || (opts.claudeHome ? path.join(opts.claudeHome, 'kit-agy', 'cues') : '');
  if (!stateDir) return inject;
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') fs.chmodSync(stateDir, 0o700);
  if (fs.lstatSync(stateDir).isSymbolicLink()) return inject;
  const key = sha256(`${cid}\0${String(input.lastUserInput ?? '')}`);
  try {
    fs.writeFileSync(path.join(stateDir, `${key}.cue`), '', { flag: 'wx' });
  } catch (e) {
    if (e && e.code === 'EEXIST') return {};
    throw e;
  }
  return inject;
}

// A lead's marker: one file per registered conversation, never written through a link.
function writeLeadMarker(cid, opts) {
  if (!opts.claudeHome) return;
  const dir = path.join(opts.claudeHome, 'kit-agy', 'leads');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.lstatSync(dir).isSymbolicLink()) throw new Error('Refused: lead folder is a link');
  const marker = path.join(dir, cid);
  if (fs.existsSync(marker) && fs.lstatSync(marker).isSymbolicLink()) throw new Error('Refused: lead marker is a link');
  fs.writeFileSync(marker, '', { flag: 'w' });
}

function sessionStart(input, opts) {
  const cid = String(input.conversationId || input.session_id || '');
  if (CONVERSATION_ID.test(cid)) {
    leads.add(cid);
    writeLeadMarker(cid, opts);
  }
  return { injectSteps: [{ systemMessage: { systemMessage: ORIENT_TEXT } }] };
}

/**
 * The hook entry point: one Antigravity hook input in, one answer out.
 *
 * Args:
 *     input: the hook input (hookEventName and the fields above)
 *     opts: { projectDir, claudeHome, grantHome, stateDir, platform, now }
 *
 * Returns:
 *     the hook answer for that event
 */
function handle(input, opts = {}) {
  const event = String(input.hookEventName || '');
  if (event === 'SessionStart') return sessionStart(input, opts);
  if (event === 'PreInvocation') return preInvocation(input, opts);
  if (event === 'PreToolUse') return preToolUse(input, opts);
  return {};
}

module.exports = { handle, normalizeInput };

if (require.main === module) {
  let out;
  try {
    const raw = fs.readFileSync(0, 'utf8');
    const input = JSON.parse(raw || '{}');
    const claudeHome = process.env.KIT_CLAUDE_HOME || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    out = handle(input, { claudeHome, projectDir: input.cwd || process.cwd() });
  } catch (e) {
    out = inputFault(e);
  }
  process.stdout.write(JSON.stringify(out));
}

function inputFault(e) {
  return { decision: 'deny', reason: `Held: adapter could not read this call (${String((e && e.message) || e).slice(0, 120)}).` };
}
