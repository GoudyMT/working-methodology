# CLAUDE.md - Project-Level Instructions

> Project-level Claude Code memory. Auto-loaded when Claude Code opens this project directory. Project CLAUDE.md beats user CLAUDE.md beats auto memory for instructions specific to this project.

**Project:** <PROJECT NAME> - <one-line description>.

**Last Updated:** <YYYY-MM-DD> (<what changed>)

---

## Critical Hard Rules (Read First)

1. **Plan for design; the owner locks A/B/C decisions;** the records answer the rest (rule:collaborative-design-locks, rule:delegated-decisions).
2. **One issue at a time;** bulk instructions never override per-issue locks (rule:collaborative-design-locks).
3. **Privacy and security ABOVE all else.** <!-- PROJECT ADAPTER A4/A5: the data boundary and product red lines, e.g. "Personal data never leaves the device by default. No third-party trackers. No ads, ever." -->
4. **Domain hard boundaries:** <!-- PROJECT ADAPTER A2: the legal / licensing / product lines this project never crosses. Fill in or write "none beyond the general rules". -->
5. **Content and data sourcing:** <!-- PROJECT ADAPTER A2: what may be collected or used, from where, under what license. Fill in or "n/a". -->
6. **Security baseline:** <!-- PROJECT ADAPTER A3: e.g. OWASP ASVS Level 2 for all code. -->
7. **TDD discipline.** Tests written before / alongside implementation; watch each fail first.
8. **Edit Discipline gates all code writes** (rule:collaborative-design-locks).
9. **Tracking files = pointers, not restatements.** Each tracking file (Session Log / Working Memory / Master Roadmap / Active Plan) has ONE unique function. Content in a source-of-truth file (spec / ADR / plan / git log / code) is referenced via pointer, never restated.
10. **No proactive tracking-file updates after every small step.** Tracking files update at a real-value milestone, session end (the owner declares it, or the closeout starts on its own: rule:compact-ritual), or the owner's explicit request. Source-of-truth files update immediately on real work.
11. **Post-compact / new session: orientation first.** First action: run `node .claude/resume-packet.mjs check`, then a fresh Read of `_Active Plan.md`, of every file its Resume Point names and of every file it marks CHANGED or missing, before any source-of-truth edit or agent dispatch; no verdict line from the check means the full reading. A check that can't run counts as no verdict line. Visible `[x]` checklist with one line per file the check lists. The packet, system reminders, compaction summaries and memory are not reads. "I just re-read" a file is forbidden unless the Read tool ran on it this session.
12. **Tests never yield to implementation.** When a test fails, scrutinize the implementation FIRST and leave the test as is - dump what the code actually produces, compare to spec, then decide. NEVER weaken an assertion, relax a regex, accept "close enough", catch exceptions silently, or `.skip()` a test to make it pass. Moving a test's LOOKUP location is allowed only after verifying the implementation's output at the new location. **Test value:** every test guards a real use or a real failure, the way a person, caller or agent uses the code - no fluff to raise counts.
13. **Pre-PR Deep Sweep before any substantive PR.** No feature / sub-project PR opens for review or merges to `main` without a deep multi-agent sweep; when the feature is done, the sweep runs before anything else on its PR (the one exception: the build's draft PR, opened right after its first commit so CI runs early, stays a draft until then) - an adversarial vulnerability swarm (security agents with distinct angles) + the 6 Milestone-Sweep dimensions (incl. version-goal alignment) - under an approved Swarm Contract, with its report recorded and summarized in the PR. Scale to stakes by tier (the pre-pr-sweep skill): a feature gets the deep sweep, a fix the fix tier, a chore / docs / one-line PR the triage tier. Satisfied ONLY by the agents actually running this session + the report existing - NEVER by a self-review, a recalled prior sweep, or "it looks fine".
14. **Outward acts are the owner's unless granted.** Nothing is pushed, merged, released or published without the owner's yes, except a push inside the push bound and opening a PR from that branch (rule:outward-acts), and a standing grant the owner wrote and only the owner changes (adapter row A27): the grant names its acts and the conditions each must pass; every granted act is logged and reported after with proof, and a kill switch outside the repo stops the next one.

---

## Mandatory Reading on Session Start

@AGENTS.md

Memory index: the auto-memory `MEMORY.md` holds one line per topic and points into the standards; it never restates them.

(`@file` inlines a file at session start.) The tracking files are not inlined: rule 11's check reads them from disk against the resume packet the last closeout or compact wrote (`.kit/resume-packet.md`), and names the ones to read.

---

## File Hierarchy (Quick Reference)

<!-- PROJECT ADAPTER A22: adjust paths. -->

- **Master design spec:** `<docs/specs/>`
- **ADRs:** `<docs/decisions/>` with index at `000-decisions-index.md`
- **Implementation plans:** `<docs/plans/>`
- **Sweep reports:** `<docs/sweeps/>`
- **Templates:** [`_Templates/`](_Templates/)
- **Source code:** `<src/>`
- **Tests:** alongside source (`*.test.<ext>`) + E2E in `<tests/>`

---

## Cross-Tool Note

- **AGENTS.md** is the universal entry point read by other AI coding tools.
- This **CLAUDE.md** is the Claude-Code-specific entry; agents using other tools read AGENTS.md.

---

## Resume Point

See [`_Active Plan.md`](_Active Plan.md) for the current focus and the next concrete action.

---

## Honoring the Global CLAUDE.md

The owner's global CLAUDE.md (user level) defines global standards (communication style, coding conventions, naming, comment philosophy, decision-making, scope discipline). Those apply. This project CLAUDE.md adds project-specific rules on top. When global and project conflict, project wins for project-specific instructions; the global rules about honesty, never guessing and evidence-based work always apply. The one order: rule:instruction-priority.
