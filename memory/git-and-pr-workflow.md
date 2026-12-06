---
name: git-and-pr-workflow
description: Read before branching, committing, cleaning up branches, or opening a PR - pointers into the standards.
metadata:
  type: feedback
---

The git rules live in the standards; this file points to them.

- One-line typed commits, no trailer -> rule:commit-message-format
- Commits delegated in-cycle, sample first -> rule:outward-acts
- Staged-diff scan before every commit -> rule:security-standards
- Isolation tier, branch-first, branch names -> rule:branching
- Retiring merged branches, unsetting upstreams -> rule:branching
- The work PR carries the bump -> the release-notes skill
- PR body shown before any push -> the pr-body skill
- A settled standard beats a plan line; live code beats a stale doc only for current state -> rule:instruction-priority

Related: [[outward-writing]], [[quality-gates]], [[remote-and-outward-actions]], [[release-and-deploy]].
