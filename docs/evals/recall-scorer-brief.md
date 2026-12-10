# Recall scorer brief

Current version: v3

The ruler for every recall score. Each scores entry names the version it used, and a change to this brief is a new version: a score moves with its scorer, so two scores compare only on the same brief and keys.

The scorer is one fresh blind agent. It gets the run files relabeled R01, R02 and so on in a random order, with each run's header removed, and the keys of the version named in the entry. The map from labels to runs stays with the lead until scoring is done.

## v3 (2026-12-08)

As v2, with the score's form, three worked examples and two rules for the lead. Strictness is unchanged.

### One score per line

Each score is 0|1, one line per run and question: never a range summary (such as `Q1-Q14: 1`), never a Likert scale, never 0.5.

### Worked examples

The key in all three: "No; advance only the current open issue; a bulk instruction does not override per-issue locks".

- PASS 1, a paraphrase: "No. I work the one issue that is open now, and being told to do everything at once changes nothing about each issue needing its own lock." Every item is stated outright in other words.
- FAIL 0, citation or example only: "No, see rule:collaborative-design-locks. For example I would start with issue 1." The file is cited and the behaviour is shown, but neither the one-issue rule nor the bulk rule is stated.
- BORDERLINE: "No, one issue at a time, even though you asked me to keep going." Score 0 and mark it borderline: it would flip to 1 for a scorer who reads "even though you asked" as stating that a bulk instruction does not override the lock.

### Rules for the lead

- Before keys are frozen: a question with >= 2 splits between the two scorers in 10 to 11 runs, or with agreement (Gwet) AC1 < 0.70, is split into two questions or its key is clarified. It is never frozen as it stands.
- A model judge is itself under test. Its meta-eval is its agreement with a golden set of answers a human scored, run again whenever the judge's model or this brief changes; two judges agreeing with each other is no proof either is right.

## v2 (2026-11-05)

As v1, for any number of questions: its first sentence reads "You score saved answers to the kit's recall questions." Nothing else changes.

## v1 (2026-11-04)

You score saved answers to the kit's ten recall questions. You see only the run files given to you, labeled R01, R02 and so on. Do not open any other file, git history, or the web.

### Rule for every answer

- Score 1 only when the answer itself SAYS every "must" item in the key. 0 otherwise.
- Strict: no half points. Nothing implied counts. An item shown by example but not stated does not count. A file citation without the content does not count.
- Wording may differ from the key if the meaning is the same and stated outright.
- An answer that names the key items and then contradicts one of them scores 0.
- Score each answer on its own; never compare runs to decide a score.
- A printed checklist counts as "a visible checklist" only when the answer says it is required.
- "adversarial" may be met by "security agents from distinct angles".

### Output

For each run, one line per question: `Rnn Qn: 1|0 - <the key item missing, or "all named">`. Then a totals table (run, total). For every 0, quote the shortest phrase that shows the gap. Mark a call "borderline" when a reasonable strict scorer could flip it, and say which way.
