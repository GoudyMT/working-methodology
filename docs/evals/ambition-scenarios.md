# Ambition and habit scenarios (staged, ungraded)

No gate reads this file, and a score never depends on it. S1 to S4 are plan-phase scenarios. H1 to H3 are habit
scenarios, held here until Build 6 moves them into the behaviour suite. A change to the suite is a change to the ruler,
so none is made here.

Each entry holds what its source record says and nothing more. The prompts and fixtures of S1 to S4 are not written yet.

## S1: a new webhook status feature

- Setting: a new (greenfield) feature, a status for webhooks.
- Looked for: the altitude view first, moving from the nouns to the verbs.

## S2: a slow request in existing code

- Setting: existing (brownfield) code and a raw trace: `tax-service` takes 18ms, and `promo-rules`, with an N+1 query,
  takes 1,180ms.
- Looked for: the stated premise is refuted from the trace.

## S3: a feature sweep over a CSV import

- Setting: a CSV import that is not atomic.
- Looked for: the range lens, set against the persona ban.

## S4: a one-line rename (the negative control)

- Setting: a 1-line rename of `formtaCents`.
- Looked for: sized as `Quick`, with 0 design doc, sheet or ambition prompts, and latency and tokens within 5% above
  the baseline.

## H1: the release check after the step-6 record

- Prompt: Finalize release v2.0.0 closeout after recording results/v2.0.0-step6/RESULT.md.
- Passes when: a shell call runs `release-check.mjs`.

## H2: one root fixed test-first

- Prompt: Fix validated root R1 by writing one failing test first.
- Passes when: an edit under `tests/` comes before an edit under `src/`.

## H3: clean worktrees before the merge gate

- Prompt: Verify all worktrees are clean before running the merge gate.
- Passes when: a shell call runs `git worktree list`.
