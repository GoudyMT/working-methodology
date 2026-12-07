# Patterns and dispatch

Detail for agent-team-build. The skill links here. Pure procedure: no model is named in this file. The step table in kit.config.json names the model for each role.

## Choose a mode

The plan's "Execution approach" section names the mode for each phase, with the reasoning, its source and the
expected time and cost; the user approves it with the plan. Agents are for genuinely parallel or wide work, or an
independent review; the main session builds small and medium features itself.

- **Orchestrated** for five or more units with a full pre-PR deep review (only after the readiness bar in
  [../orchestrated.md](../orchestrated.md) passes). Read [../orchestrated.md](../orchestrated.md) before planning.
- **Batch** for three or four units, or a scaled-down review.
- **The lead directly** under three units, and for any small or medium feature.
- **Several prongs at once:** each prong runs in its own session, which reports its completion back to the main
  session. Never run several prongs in one session: it slows every one of them.

Why: an orchestrator layer saves main-session context and cost on large batches, whereas on small batches its start-up and relay overhead outweigh the savings. Reset thresholds after three scoreboard runs.

## Before the first run in a project

The project needs an adapter: a section in its standards filled in from
[../templates/project-adapter.md](../templates/project-adapter.md). If there is none, draft it with the user first;
do not guess the fields. Check the local guards it names (worktree base, push asks) before the first build.

Then run a **setup check** of each role with a one-line task: read the model from the run record (the agent's
transcript), never from the agent's own claim, and check that reading with a known-positive control (a record
that should hit); confirm its tool list matches the role file's `tools` allow-list; confirm no project instructions file is in its
context; for a role with a cache-lifetime setting, confirm the record's cache writes match that
lifetime (for one hour, one-hour cache write tokens in usage); and, for the builder, confirm its worktree starts
from the current branch; and confirm the guards run: a builder Write to a file off its unit list is blocked, and
the checker's stop catches a file it wrote (rule:agent-role-table; a role file copied into a project loses its
hooks); and confirm the agent canary (rule:agent-canary): the file the rule index names for
rule:swarm-contract ends its field 8 block with the two confirmation lines (a filled adapter copies them in from
the kit's template; without them the check is off), one agent that read its rules opens with the right line, and
one given a rules copy without its last line is stopped and closes out. Agent files edited mid-turn may only take effect on the next turn, so re-check after any
edit. Give every role a short tool list: it cuts start-up context and removes outward tools.

A passed probe proves only what it ran. Before building on one, list it beside the real use - model, tools, depth,
place, length, load, data - and mark each difference: matched; gated (a new probe passes first); or a canary (the
first small real run shows it; name what to watch). A plan built on a probe is not approved while a difference is
unmarked.

## Roles

| Role | Who | Does | Never |
|---|---|---|---|
| **Lead** | the main session (the lead model) in batch mode; an `orchestrator` agent in orchestrated mode | writes the plan; briefs builders, checkers and scanners; judges findings on evidence; integrates units; runs the full gate; reports | builds units a builder should build; calls anything done without the gate |
| **Builder** | the `builder` agent (its own worktree; on the model the step table in `kit.config.json` names: the small model, one step up on a red rerun) | one unit: a failing test first, the least code, a break check, a local commit, an evidence report | edits outside its file list; lowers a test; pushes; starts agents |
| **Checker** | the `checker` agent (the lead model, read-only) | reviews one high-risk unit: plan fit, goals, rules, test strength, claims vs evidence | edits files; passes a unit on the builder's word |
| **Scanner** | the `scanner` agent (the small model, read-only) | lists, counts and locations across many files: a first pass the requester re-checks | judgment, design, code, writes |
| **Tester** | the `tester` agent (the small model, its own worktree) | writes one unit's failing tests first, each proved red on an assertion | product code; lowers or skips a test; passes a unit |
| **Test reviewer** | the `test-reviewer` agent (the reviewer model, read-only) | reviews one red commit of tests against the plan's acceptance lines, before any builder starts | edits files; writes or passes tests |

In orchestrated mode the main session is the **overseer** above the lead ([../orchestrated.md](../orchestrated.md), "The layers").

The agents skip the project instructions files (`omitClaudeMd: true`), so each brief tells the agent to READ the adapter's
"Rules every brief carries" block from the project's standards file before anything else. That block is how
privacy, legal and test rules reach every agent. It has one home: a brief points to it and never carries a
hand-pasted copy, because a pasted copy goes stale the day the rule changes.


## Who decides

- **Builder:** details inside its unit (local names, test layout, a mechanical fix), each reported under
  "Decided alone".
- **Lead:** anything the project's records already answer - standards, a locked spec or plan, a precedent, a
  measurement - after the **impact test**: Do we lose a function? Does any code break? Is any value lost?
  Any yes means stop. The lead accepts or rejects checker findings on evidence, never by vote.
- **User:** the hard stops. Universal: privacy, security and legal limits; a new product direction or a
  change to a locked decision; a visual or copy choice no lock covers; raising a budget; anything outward
  or hard to undo (push, pull request, merge, release, publishing, deleting user data); evidence that splits
  with no standard to settle it. Plus the adapter's own list.
- **Everything else:** act, then report.

## The bar never moves

- Tests first, and every test must be able to fail: after green, break the code on purpose and see the test
  go red on an assertion, not a crash.
- Never weaken, skip, widen or swallow a test so code passes. A builder that thinks a test is wrong stops and
  says why.
- Every claim carries its evidence: a command's real output, a quoted line, a measurement. "Done" without
  evidence is not done.
- Green means every step the project's CI runs, not a subset.
- Copy commands from their source (the CI workflow, the package scripts), never from memory or a search
  excerpt.
- A limit needs an instrument: name the counter before you enforce the limit.
- A result much faster than expected is first a question about the instrument: compare its step times with a
  known-good run before trusting it.
- Agents never push, merge or publish.

## Briefs make or break the run

In practice most agent errors came from the brief, not the agent: a collision list built from memory, a base
commit not named, a rule left out. A brief is complete when a fresh reader with no chat history can do the
unit without asking: the rules block, the base commit, the exact file list, the collision list, each test
and the failure it must show, the done-condition, the exact commands (with the project's shell setup), the
ports to use, and the report format. Paste facts; never write "as discussed".

Every rule that involves deleting, moving the shell or running in another folder carries the exact command to
use, with a literal path: agents improvise where a brief is vague, and improvisation is where slips live. Read the
role files and briefs for instructions that cause a breach, not only for rules that are missing.

## Cost

A team trades more total compute for throughput and a longer lead session. Keep the premium small: full briefs, coupled units in one builder, tiny work on the lead.

Measure spend in dollars from the run records (never the Agent result's usage line, which is conversation size). Token counts hide model price gaps; cost is calls x context, since each call re-reads the conversation. Keep wide reading in short-lived agents, read in ranges, and prefer one script over many small calls.

## Trust grows on data

After each feature, add one scoreboard line to the project's lessons file, quality first:

```
<date> <feature> (<mode>; units N; <models>): escapes n roots (<by stage>; worst <severity>) |
after merge n | first-pass PASS n/N | FIX rounds n | user stops n (hard n, avoidable n) |
kill-switch n | $<usd> | <wall time>
```

An **escape** is a root defect caught after a check (checker PASS, break checks, or gate) by a later stage (gate, review, CI, user, production). After 3 features, tune rules from the data (never guess thresholds early): loosen while escapes stay rare, tighten on repeats. Model changes are the owner's call and noted on the scoreboard (trust does not transfer across models). Quality is a bar; compare cost only among runs that met it. Old-format lines stay as history.

## Report to the user

At every stop, in plain words: **What we did** / **Where we are** (branch, commits, what is running or
waiting) / **What's next** (options, cost, a recommendation) / **Decided alone** (each decision, its
impact-test answers, and why). When waiting, say on what. A debrief or a comparison of runs reports quality first,
then the process, then cost ([../templates/debrief.md](../templates/debrief.md)).

## Detail on demand

Open one only when a step needs it: [./worktrees.md](./worktrees.md) (set up, check or remove a
worktree by hand), [./finishing-a-branch.md](./finishing-a-branch.md) (hand the integrated branch
to the owner), [./parallel-dispatch.md](./parallel-dispatch.md) (agents or direct work; waiting),
[./lead-ledger-and-recovery.md](./lead-ledger-and-recovery.md) (a long batch, a compaction risk, a
builder status other than done). This skill wins where they differ; a kit rule wins over both.

## Porting to a new project

1. Copy [../templates/project-adapter.md](../templates/project-adapter.md) into the project's standards and fill
   every field with the user. For orchestrated mode, also fill field 11 and write the project brief it names.
2. Set the project's local guards the adapter names, and confirm the session tool version it needs.
3. Run one small feature first, and review its scoreboard line before scaling up.

## Dispatch patterns

Read [../templates/orchestrator-brief.md](../templates/orchestrator-brief.md) before an orchestrated phase. The brief names the phase, the plan, the unit list and the stop rules. It does not name a model by hand: the step table in kit.config.json does.

Prefer a scanner for a list, a count or a location across many files. Prefer a researcher when the question is a fact in the repo or in a cited source. Prefer Explore when the question is where a behavior lives and the answer is a path plus a line. Use general-purpose only when none of those three fits the question. A general-purpose pass that only lists files is the wrong role: send it back as a scanner.

A phase does not start until the preflight lock is current. Run plan-check with --preflight and read kit-preflight-lock.json. A missing lock, a lock for another plan, or a lock whose base is not an ancestor of HEAD stops the phase. Do not spawn builders on a stale lock.

Worked pattern, lane merge. Each lane owns a disjoint file set. The lead merges in plan order, one lane at a time, and re-runs the lane's tests before the next pick. A conflict stops that lane; the lead does not edit both sides in one commit.

Worked pattern, sweep dispatch. lanes.mjs writes one JSON object per line. --dispatch adds a control line that is not a lane row. Save the lane rows only. A file path that appears on two lanes is a collision: join those lanes before anyone edits.

Worked pattern, close. The tester's red commit is the base. The builder's green commit is the head. flow-check close records both. A close that names a test the plan did not list is a fault, not a note.

## Patterns and dispatch rules

| Pattern | Status |
|---|---|
| Parallel read-only agents (research, exploration, verification) | OK, encouraged |
| Sequential agents passing narrow context | OK |
| Parallel code-writing agents on shared files / state | NEVER |
| Parallel builders, each in its own worktree on a file list no running unit shares, merged by the lead | OK (Agent-Team Build); shared file / port / fixture -> run in order |
| Agents editing spec / ADRs / tracking files concurrently | NEVER |

- **Modes & tiers:** parallel, sequential, or background; top tier for high-stakes reasoning, design, security, checking; mid for coding and analysis; small for narrow scans, re-checked by the requester (model versions sit in `kit.config.json`; changes are the owner's call).
- **Constraints:** agents inherit permissions (a research brief names allowed web tools; a shared browser pane is not one); they see no chat history; claims are direct-read verified before locking; findings return in the final message, not files. **Own the role:** re-weigh each find with fuller context, never relay it unverified; locking and design stay with the owner.
- **Direct default & one session per prong:** build small/medium features directly (recalibrate every 3-5 dispatches); give every parallel prong its own session and approve the phase mode in the plan's "Execution approach" section.
