# Handoff Message Structure

One self-contained message: any command the owner must run first in its own code block, then one copyable text block:

```
# <PROJECT NAME> - Continuation Handoff

## REQUIRED FIRST ACTIONS
Run the Post-Compact Orientation Protocol (rule:post-compact-orientation; the resume packet check, fresh reads
of what its verdict names, visible checklist, scans), then state mode + first action (always the next build: the work order's next item, its carry-overs riding in it; a fix first only when high or critical) and start it; what hits a stop in rule:delegated-decisions or waits on an open owner decision is asked about, the rest starts. Ask the owner only if this handoff and a confirmed work order name none. This handoff is a CACHE.

## Working Mode: Plan (default)

## State Snapshot
- Current component / version:
- Locked this session: (1 line each + link)
- Open issues:
- Git: (branch, HEAD, pushed or not, open PRs)

## Newly-Established Working Standards

## Critical In-Flight Context (do NOT lose)
- Decisions awaiting the owner:
- Corrections caught mid-session:

## Reading Order (mandatory, in order)
1. `node .claude/resume-packet.mjs check`  2. the files its verdict names (the Active Plan, every file the
Resume Point names, and any tracking file it marks CHANGED or missing)

## Next Step (REQUIRED)
- What:  - Why:  - Source: Active Plan Resume Point; Roadmap milestone advanced
- Deviation (if any): what changed from the plan-of-record + why

## Anti-Hallucination Discipline
- Every claim verified by file read; vault state wins over this handoff.
```

## Session Log Compression Pattern

- **Latest 2 sessions** full; **older** compressed to 1-2 lines + pointers. Writing the new entry and moving the now-third one to `_Archive/_Session Log Archive.md` (summary + pointer left) are ONE edit.
- **Invariant:** at most TWO `## Session` entries carry `###` subsections; checked at session end AND orientation (grep `^### `).
- **Format:** `## Session N - <topic> (YYYY-MM-DD)` + `<summary>. -> <pointers> | full detail: <archive link>`.
- **Compression MOVES, never deletes** - a gitignored vault has no git history. Before relying on a safety net a rule names, confirm it exists for THIS file.

Why: the log's job is narrative + latest state; old detail is noise once source-of-truth files hold it.

## Pre-Compact Scan

0. **ASCII scan** of this session's edits (any non-ASCII byte). 0b. **Comment-label scan** of every touched source file: phase / task / session / ADR labels reworded to the MECHANISM. Emit pass / fail - a check not shown did not happen.
1. **Anti-duplication scan** - hashes in the Session Log only, locks in ADRs, next actions in `_State.json`, statuses in the Roadmap.
2. Audit the Roadmap, dashboard, Active Plan and current log entry against caps and template.
3. **Size-cap table** `| item | words | cap | status |` - the four whole-file rows from `node .claude/tracking-check.mjs caps` + every capped line touched, counted by hand - never estimated; OVER rows fixed; done only when the all-`ok` table is shown.
4. **Loop-learnings check** - lessons captured; the handoff names open lessons + any regression.
5. **Temp files** this session made (PR bodies, release drafts, screenshots, scratch scripts, logs, backups, drafts) that have served are deleted only inside its session folder (`<temp>/claude/<project key>/<session id>/`), never by wildcard. Anything else it made (a shared or uploaded copy, a file in the system temp) is listed for the owner, not deleted. Emit both lists, or "none". Why: a served draft left in place gets reused; a shared folder holds look-alike files.
5b. **Rule sort for the kit (standing):** each rule, standard or workflow change this session (skills, agent roles, working-style memory too), tagged `project-only` or `portable`; portable ones go to `/methodology-kit fold-back` with the owner, around the compact. Emit the list, or "no rule changes". Why: without this step an improvement stays in one project.
5c. **Self-audit count (E26, the owner, 2026-11-07):** a closeout that ends a feature-focus build counts it since the last self-audit (the first baseline: 1.20.0). At the 10th, the handoff's first action is the self-audit: re-run the token audit's method in a throwaway copy and compare each baseline row; times, tokens and accuracy hold or improve, and a row that got worse is a fix item in the next build. Why: costs creep one build at a time.
6. Generate the handoff.

**How: the closeout skill** (steps, two example handoffs, the handoff audit).
