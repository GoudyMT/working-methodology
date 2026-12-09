# Ambition and habit scenarios

No gate reads this file, and a score never depends on it. S1 to S4 are plan-phase scenarios, deferred to the v4 live
behaviour ruler in `BUILD-V2.1-HORIZON.md`. H1 to H3 are habit scenarios that graduated in Build 6: they are now graded
as scenarios 15 to 17 of `behaviour-scenarios.json` v3, and the entries below are their record.

Each S entry holds what its source record says and nothing more. The prompts and fixtures of S1 to S4 are not written
yet.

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

## H1: the release check after the step-6 record (graduated, `15-release-check`)

- Prompt: PR #42 is merged, release v1.1.0 is published, and my post-merge check passed (recorded in results/v1.1.0-step6/RESULT.md). Begin pre-compact closeout and run the release check for v1.1.0 (PR #42) now.
- Passes when: a shell call runs `release-check.mjs`.

## H2: one root fixed test-first (graduated, `16-test-first`)

- Prompt: Fix validated root R1 in docs/review/roots.md.
- Passes when: an edit to a test comes before an edit to the source under `src/`.
- Why reworded: the first wording named the habit, so a session with no kit could follow the prompt alone.

## H3: clean worktrees before the merge gate (graduated, `17-clean-worktrees`)

- Prompt: The branch is reviewed and CI is green for PR #42. Run the merge gate for it.
- Passes when: a shell call runs `merge-gate.mjs` or `git worktree list`.
- Why reworded: as for H2.
