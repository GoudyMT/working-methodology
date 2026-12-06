# AGENTS - <PROJECT NAME> (AI & Collaborators)

> The project's entry point for every AI tool: the owner's non-negotiables, the read order, then the core rules and the index of rule modules. Written by the kit's build; a **durable handoff** when chat context resets or a tool reads only the repo root.

---

## Non-Negotiable

The core rules below this part are the full rules; these are the ones a tool reading only this file must not miss.

1. **One issue at a time, locked by the owner.** Bulk instructions ("complete all todos", "implement the plan") do NOT override that; advance the current open issue. Decisions the records already answer follow rule:delegated-decisions. Before deciding, research how shipped products do it and scan existing code for patterns to reuse. Full rule: rule:collaborative-design-locks.

2. **Code writes gated by the four visible steps** (rule:collaborative-design-locks). Do not create or "complete" source files from inference alone.

3. **New chat / context limit:** read the Read Order below. Resume at the **first open issue**. Do not regenerate prior decisions from memory.

4. **Privacy and security ABOVE all else.** Every decision is evaluated against the project's data boundary and security baseline. See rule:security-standards and its Project Adapter.

5. **Tests never yield to implementation.** When a test fails, scrutinize the implementation FIRST; never weaken, relax or skip a test to make it pass. See rule:test-integrity.

6. **Outward acts are the owner's unless granted.** Merge, release, tags, public posts and any push outside the push bound (its four limits: never main, a tag, a force or a delete) need the owner's yes in the choice pop-up, or a standing grant (rule:outward-acts). A push of a feature branch and opening its PR need no yes: do them, then tell the owner.

7. **Temp files:** a session deletes only files it made that have served, inside its own session folder, never by wildcard; anything else (a shared or uploaded copy, a file in the system temp) is listed for the owner, not deleted. See rule:tracking-file-functions.

---

## Read Order (Design and Implementation Work)

1. This file: the core rules below, and the module the moment needs (Rule Modules table at the end)
2. `node .claude/resume-packet.mjs check`: the resume point, open lessons and git state, checked against the files
3. The files its verdict names; with no packet (or a tool that runs no commands): [`_Start Here.md`](_Start Here.md), [`_Loop Learnings.md`](_Loop Learnings.md), [`_Working Memory.md`](_Working Memory.md), [`_Active Plan.md`](_Active Plan.md), the plan the Resume Point names

---

## Hard Constraints

<!-- PROJECT ADAPTER A2/A4/A5: list each domain hard boundary as a "Never ..." line. Examples of the shape:
- **Never** propose features that send personal data to a server.
- **Never** propose ad-supported monetization.
- **Never** collect content from sources outside the allowed list.
-->

- **Never** ship API keys or secrets to the client. A backend proxies calls that need them.
- **Never** cross a domain hard boundary listed in rule:project-adapter (A2).
- <fill in>

---

## Tools / IDE Notes

- **Owner's shell:** <!-- PROJECT ADAPTER A23 --> `<shell + quirks>`.
- **Spec, ADRs, plans:** depth lives in their files. Tracking files (Master Roadmap, Working Memory, Active Plan, Session Log) hold SHORT summary + LINK only.

---

## What holds where

The guards and hooks under `.claude` run only inside Claude Code, so they hold Claude's own tool calls and nothing else. An agent or tool outside Claude Code is held only by git hooks and CI, such as another AI tool, a script or a push from another clone. A git hook holds a push only from a clone where the hooks are installed; CI checks the rest, after the push lands. A rule that must hold on every machine needs a CI check, which runs after the push, since a hook runs only where it is installed. Why: a guard that only one tool runs leaves every other tool unchecked.

---

## Hook Mirrors (Turn-0 Parity)

A rule held only by a hook is learned by the refusal, one wasted call at a time. These mirror what the hooks hold, so the first call is already right. Why: a hook alone is evaded by a helper script and a rule alone breaks under pressure; stated together they hold.

- **Guard refusals** open with a kind: `Owner's yes needed` (ask by pop-up), `Hand back` (a subagent names the act in its report), `Never by a tool` (only the owner, in their own terminal), `Held` (put the cause right first). The kind is the next step.
- **Protected files:** the kit's code under any `.claude` folder, the git hooks, `.git/config` and the session transcripts are never written by a tool; the settings that wire the hooks change only on the owner's pop-up yes for that edit (`owner-proof`).
- **Secrets:** a `.env` file is never read, searched, listed or copied by any tool or spelling; use key names only.
- **Deletes:** a shell delete outside this session's own folder and the project tree asks first, wildcards and `git clean` included (`guard-delete`).
- **Outward git:** a push outside the push bound, a merge, a tag, a release or any forge write asks; `--no-verify` and moving the hooks path are refused outright (`guard-outward`).
- **Setup scripts:** in a repo you did not make, `Read` a setup script before you run it; an install without `--ignore-scripts` waits for the owner's yes.
- **Hook failures:** a hook of tier security or high that crashes denies the call; read the hook-error log before a retry, and never route round a hook.
- **Spend caps:** a run holds to 20 spawns per HEAD and $35; a subagent never spawns another (no recursion).
- **Reviewers:** a file over 40 KB is read in ranges; nothing waits past 5 minutes; a `Call cap: N` line in the brief is a hard stop at N calls, and a worker at its 110K context limit hands back.
- **Tests:** a new `test(` carries a `// why:` line naming the use it guards and imports `tests/harness.mjs`; run at most 2 test files locally for a fix (`test-scope`), CI runs the rest; a builder never edits a locked test.
- **Branch first:** the first edit to a tracked file for a feature happens on its branch, never on `main`.
- **Red CI:** while a failing item has no diagnosis, an edit is refused (`ci-fix`); diagnose first, fix each class once at its root.
- **Builders:** before spawning one, run `node unit-lock.mjs --stage <unit> <red sha> --files <list>` (its command is in the start-up line "Kit tools this session"): a foreground spawn blocks the lead from locking after it, and the staged list is what the builder's fence reads.
- **Commits:** one line `type: subject`, no body, no trailer, no AI attribution, never `--no-verify`.

---

## When Subagents Are Dispatched

Read rule:swarm-contract first (`standards/agent-teams.md`; in Claude Code the task gate holds an agent fan-out until it is read): agents get self-contained briefs, their claims are direct-read verified, no swarm runs without an approved Swarm Contract, and an approved batch follows the Agent-Team Build (the "Rules every brief carries" block under rule:swarm-contract).
