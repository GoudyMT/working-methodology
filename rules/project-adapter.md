---
id: project-adapter
load: on-demand
when: Before an agent batch; filled in per project.
tags:
  project-adapter: project values, stack, adapter, fill in, cloud push, memory bank, other AI tool, cline, roo, active context
---

# Project Adapter

## Project Adapter (FILL-IN TEMPLATE) {#project-adapter}

Leave `<...>` visible until filled, so a gap is obvious.

| # | Field | Read by | Value |
|---|---|---|---|
| A1 | Project name + one line | Start Here, handoff | `<PROJECT NAME>` - `<line>` |
| A2 | **Domain hard boundaries** (legal, licensing, product lines; content sourcing rules). Folders no tool may write: `.claude/protected-folders.json`, `{"folders": ["<path>"]}` from the project root; only the owner writes it, and a malformed file holds every write and shell call | Tier 0, delegated decisions, sweep dim 3, brief block | `<fill in>` |
| A3 | **Security baseline** + platform controls (e.g. CSP, integrity pinning, third-party code policy) | Security | `<fill in>` |
| A4 | **Data boundary** (where personal data may live / never go) | Tier 0, red-team, sweep dim 1 | `<fill in>` |
| A5 | Product red lines (e.g. no ads, no trackers, no telemetry) | Tier 0 | `<fill in>` |
| A6 | **Stack** (languages, frameworks, runtimes, package manager + version) | Code Standards | `<fill in>` |
| A7 | File naming, linter / formatter, import grouping | Code Standards | `<fill in>` |
| A8 | Test layout and runners; test lanes in `.kit/lanes.json` (rule:test-lanes) | TDD, Test Lanes | `<fill in>` |
| A9 | **Commands:** lint / format / type-check / unit / E2E / build / audit / full gate | Pre-Commit, CI Gate, the team adapter's full gate | `<fill in>` |
| A10 | CI workflow files; CI-only scanners | CI Gate | `<fill in>` |
| A11 | Tool-shell command prefix | Loop, the team adapter's fresh-worktree needs | `<fill in>` |
| A12 | **Size budgets** (opt-in, chosen at kit setup): each budget + check commands, the measure command, where the limits live, how measuring builds stay identical (else a measured drift margin), or `none` | Size Budgets | `<fill in>` |
| A13 | Safe logger + error-code lint rules | Code Standards | `<fill in>` |
| A14 | Git split + push guard + its check | Collaborative Design Locks | `<fill in>` |
| A15 | Commit hook + commit-message check | Commit format | `<fill in>` |
| A16 | PR body ceilings + audit commands; the review dimensions that apply, the dependency-audit line and the checked lines (`.kit/pr-body.json`) | PR Body Standard | `<fill in>` |
| A17 | Release format + release audit | Release Notes | `<fill in>` |
| A18 | **Deploy model** (on merge vs by hand; where secrets live) + post-merge checks + runbook | Post-Merge Check | `<fill in>` |
| A19 | Preview builds (how reached / switched on, who does what) | Preview Test | `<fill in>` |
| A20 | **Test devices** (owned; what is NOT verifiable and must be labelled so) | Op-Test, Preview, visuals | `<fill in>` |
| A21 | Visual check set (widths, themes, forced colors, engines) + mockup location | Visual, Op-Test | `<fill in>` |
| A22 | Docs locations (spec, ADRs + index, plans, components, sweeps, engineering docs, archive) | many | `<fill in>` |
| A23 | Owner's shell + quirks (chaining, quoting, multi-line text to native tools) | handoffs | `<fill in>` |
| A24 | Delivery contexts (optional; each feature declares its target context at design lock and is built to that context only) | design locks | `<fill in or n/a>` |
| A25 | Live services a dev server can reach (block in scripted walks) | Security, Op-Test | `<fill in>` |
| A26 | Branch rule on main: the CI gate check's name; solo (no review) or team (reviews required) | First Push Gate | `<fill in>` |
| A27 | Standing grants: merge through the merge gate and auto-fix's push, by allow rules in the owner's own settings; none by default | Standing Grants | `none` |

**Cloud push (K298):** `cloudPush defaults to off`: a cloud build thread pushes its own feature branch only when the owner turns it on in `standards/project-adapter.md` (a line of its own: the words `cloud push`, a colon, then `on`). Install prints the cloud-push steps only when it is on, and the owner's PC does the rest. **Other tools' memory banks** (Cline, Roo and the like) read the project's files, not a second copy: the brief and product context in the design spec (`_Start Here.md` links it); the active context in `_Active Plan.md`; system patterns and tech context in the ADRs and this adapter; progress in `_Master Roadmap.md` and `_Working Memory.md`.
