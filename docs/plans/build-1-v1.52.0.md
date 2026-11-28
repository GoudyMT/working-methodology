# Batch plan - Kit 2.0 Build 1, v1.52.0 (2026-11-28)

- **Goal (what the user gets):** judge-before-work checks (round-zero, AST test integrity, dual base+head CI), the second security pass on project guards, hardened user hooks and audits, and a shell-free launcher, in one PR.
- **Base:** branch `feat/build-1-v1.52.0` at `44c432b7fb188d94f4c9607b575b89c50f2c55dd`
- **Approved by the user:** 2026-11-28, as the locked contract C:/Users/Max/Desktop/Method-Kit/BUILD-1-BRIEF.md (sections 3 to 6); this plan restates it and adds no scope.
- **Cost estimate (dollars):** U1 about 25, U2 about 20, U3 to U6 about 10 each, U7 and U8a about 3 each, sweep about 30; pause line at 150 for the whole run | batch mode: about 150
- **Rows:** K480, K324, K425, K432, K297, NEW-12, K433, K435, K431, K439, K275, K448, K421, K348

## Execution approach (approved with the plan)

| Phase | Approach (direct / agents and their roles / separate sessions) | Why, and the source | Expected time | Expected cost |
|---|---|---|---|---|
| Wave 1 (U1) | agents: tester (Sonnet), test reviewer (Sonnet), builder (Sonnet), checker (Opus, security) | brief section 2 item 3: security units get a tier-3 check | 3 h | 25 |
| U0b | lead direct (one script run against the workbench list) | brief 3.2 | 15 min | 2 |
| Wave 2 (U2 to U5, U7) | agents: one tester and one builder per lane, 4 lanes at most; Opus checker on U2 | brief 4 graph | 4 h | 50 |
| Wave 3 (U6), Wave 4A (U8a) | agents: tester, builder; U8a tester only | brief 4 graph | 2 h | 15 |
| Sweep | pre-pr-sweep under approve.mjs | rule:sweep-tiers | 2 h | 30 |

Settled at approval too: no copy lines change outside the brief; no size raise; check-in after each wave.

## Units

| Id | Title | Files (exact; mark new files) | Tests to write first, and the failure each must show | Done when | Risk | Category | Tester | Runs | Built by |
|---|---|---|---|---|---|---|---|---|---|
| U1 | Judge before work, security 1 of 2 | `scripts/round-zero.mjs` (new), `.github/workflows/workflow-guard.yml` (new), `project/.claude/cli.mjs` (new), `tests/round-zero.test.mjs` (new), `.github/workflows/ci.yml`, `scripts/test-integrity.mjs`, `scripts/test-check.mjs`, `scripts/spawn-check.mjs`, `user/kit-tools/test-value.mjs`, `user/kit-hooks/edit-fence.cjs`, `user/agents/builder.md`, `user/agents/tester.md`, `user/agents/test-reviewer.md`, `project/.claude/safe-spawn.cjs`, `user/kit-hooks/safe-spawn.cjs`, `user/kit-tools/safe-spawn.cjs`, `user/kit-tools/audits/safe-spawn.cjs`, `project/.claude/release-check.mjs`, `project/.claude/state.mjs`, `project/.claude/ci-wait.mjs`, `project/.claude/ci-digest.mjs`, `user/kit-tools/ci-digest.mjs`, `user/kit-tools/ci-fix.mjs`, `user/kit-tools/closeout.mjs`, `tests/test-integrity.test.mjs`, `tests/ci-fix.test.mjs`, `tests/handoff.test.mjs`, `tests/safe-spawn.test.mjs`, `tests/spawn-check.test.mjs`, `tests/value-gate.test.mjs`, `tests/release-check.test.mjs`, `tests/state.test.mjs`, `tests/closeout.test.mjs` | round-zero on a malformed JS file -> exit 1, names the file -> B1-5.1<br>round-zero on a regex literal holding a quote then Date.now() -> flags Date.now -> B1-5.1<br>round-zero on a hook command holding a PS 5.1 `\|\|` token -> exit 1 -> B1-5.1<br>round-zero with one twin copy changed by one byte -> exit 1, names the twin group; every failing gate is listed in one run -> B1-5.1<br>commonDirFs on a .git file with no commondir -> null, no throw -> B1-5.2<br>commonDirFs on a .git that is a symlink or junction -> null -> B1-5.2<br>commonDirFs where gitdir/gitdir does not point back -> null -> B1-5.2<br>safe-spawn child writing over 1 MB -> full output returned; no TMP folder left -> B1-5.3<br>test-check with a mustCoverIds sub-ID no test names -> fails naming it -> B1-5.7<br>test-integrity on assert.ok(true), a zero-assertion test and a mock-only test -> each flagged -> B1-5.7<br>spawn-check on computed shell: true, a .. path and a trailing-dot .bat. -> each flagged -> B1-5.7<br>test-value with a planted exe on PATH -> planted exe never runs (no shell) -> B1-5.7<br>ci-digest on a zero-step failed job -> classed runner/billing, not a test red -> B1-5.8<br>ci-wait with one cancelled and one failed run -> fails on the failed run; cancelled only -> still fails -> B1-5.8<br>bypass: commonDirFs given the junction .git through a mixed-case backslash path -> still null -> B1-5.2<br>repeat: round-zero run twice on one tree -> same report and exit code -> B1-5.1<br>fail-closed: round-zero given an unreadable twin file -> exit 1, logged with the file named -> B1-5.1 | every test above red on 44c432b7 and green after; spawn-check, word-check, ci-size clean; no size budget touched | high | guard | sonnet | alone | builder |
| U2 | Guards and pause valve, security 2 of 2 | `tests/guard-latency.test.mjs` (new), `tests/escape-valve.test.mjs` (new), `project/.claude/guard-read.cjs`, `project/.claude/guard-delete.cjs`, `project/.claude/guard-delete-check.cjs`, `project/.claude/guard-outward.cjs`, `project/.claude/guard-outward-check.cjs`, `project/.claude/owner-proof.cjs`, `project/.claude/guard.cjs`, `project/.claude/owner-yes.cjs`, `user/kit-tools/owner-yes.cjs`, `tests/guards-hold.test.mjs`, `tests/guard-prompts.test.mjs`, `tests/guard-dispatch.test.mjs`, `tests/owner-proof.test.mjs` | per-hook ms latency is recorded for each guard call -> B1-5.U2.1<br>strike 3 on one process-tier hold -> owner-yes pause card written, never a silent allow -> B1-5.U2.2<br>security or high tier hold -> never counted as a strike -> B1-5.U2.2<br>a call with an empty session_id or from a subagent -> denied at once -> B1-5.U2.2<br>owner-proof on ls c*, git commit -m "plugin loader" -> allowed (no false hold) -> B1-5.U2.3<br>guard-outward on irm ("...") -Method Post and git grep -O -> held; git grep -o -> allowed -> B1-5.U2.3<br>bypass: the same claude call through env -S, sudo, cmd /c and $(...) -> still held -> B1-5.U2.3<br>repeat: the strike key ignores session_id, so a new session id gives the same strike count -> B1-5.U2.2<br>fail-closed: an unreadable strike file -> held and logged -> B1-5.U2.2 | red on the U1 head, green after; twins keep SHA parity | high | guard | sonnet | after U1 | builder |
| U3 | User hooks hardening | `user/kit-hooks/hold-mode.cjs`, `user/kit-hooks/hook-error.cjs`, `user/kit-hooks/clean-tree.cjs`, `user/kit-hooks/kit-gate.cjs`, `user/kit-hooks/canary.cjs`, `user/kit-hooks/call-cap.cjs`, `user/kit-hooks/sweep-guard.cjs`, `user/kit-hooks/agent-model.cjs`, `user/kit-hooks/ci-fix.cjs`, `user/kit-hooks/handoff-gate.cjs`, `user/kit-tools/plugin-launch.cjs`, `user/agents/reviewer.md`, `tests/kit-hooks.test.mjs`, `tests/sweep-lock.test.mjs`, `tests/ci-fix-hook.test.mjs`, `tests/kit-sweep-budget.test.mjs` | hook-error given a Stop payload with stop_hook_active true -> exit 0, empty stdout -> B1-5.U3.1<br>hold-mode with an unknown tier -> fails closed -> B1-5.U3.2<br>canary where .git is a gitdir: file -> no throw -> B1-5.U3.3<br>agent-model idsOf on S1F1 and S1F10 and K431a -> three distinct ids -> B1-5.U3.4<br>call-cap on cat <<'EOF' scratch heredoc -> allowed; typographic quotes -> blocked -> B1-5.U3.5<br>bypass: the heredoc with a Unicode newline or comma operator -> blocked -> B1-5.U3.5<br>repeat: hook-error twice on one payload -> same output -> B1-5.U3.1<br>fail-closed: hold-mode given a broken holds file -> blocks, logged -> B1-5.U3.2 | red on the U1 head, green after | medium | guard | sonnet | after U1 | builder |
| U4 | PR audits and git hooks | `tests/git-hooks.test.mjs` (new), `project/.claude/pr-body-audit.mjs`, `user/kit-tools/audits/pr-body-audit.mjs`, `project/.claude/pr-body-audit-lean.mjs`, `user/kit-tools/audits/pr-body-audit-lean.mjs`, `.github/workflows/pr-body.yml`, `project/_Templates/ci-node.yml`, `project/_Templates/ci-python.yml`, `project/.claude/ci-shape.mjs`, `project/.claude/test-push-scan.mjs`, `.githooks/commit-msg`, `.githooks/pre-commit`, `.githooks/pre-push`, `project/.githooks/commit-msg`, `project/.githooks/pre-commit`, `project/.githooks/pre-push`, `tests/ci-shape.test.mjs`, `tests/ci-commit-names.test.mjs`, `tests/push-text.test.mjs`, `tests/kit-push-secrets.test.mjs` | pr-body-audit on a CRLF body with a banned word inside a fenced block -> not flagged -> B1-5.U4.1<br>pr-body-audit on an unclosed fence -> exit 1 -> B1-5.U4.1<br>pr-body-audit with a [ref]: definition holding a banned word -> not flagged -> B1-5.U4.1<br>.githooks pre-push with KIT_OWNER_PUSH=1 and no session id -> asks on /dev/tty -> B1-5.U4.2<br>every .githooks and project/.githooks file -> mode 100755 and byte-synced pairs -> B1-5.U4.2<br>bypass: a banned word in an indented code block after a non-blank line -> still flagged -> B1-5.U4.1<br>repeat: audit twice on one body -> same verdict -> B1-5.U4.1<br>fail-closed: audit given an unreadable next.jsonl -> exit 1 and logged -> B1-5.U4.1 | red on the U1 head, green after; twins byte-identical | medium | guard | sonnet | after U1 | builder |
| U5 | Sweep verdicts and plain words | `tests/notify.test.mjs` (new), `user/skills/pre-pr-sweep/approve.mjs`, `user/kit-tools/guard-rows.mjs`, `user/kit-tools/watch.mjs`, `user/kit-hooks/grounding.cjs`, `tests/kit-sweep.test.mjs` | approve.mjs given a verdict outside its closed set -> refused -> B1-5.U5.1<br>guard-rows given a malformed verdict row -> refused -> B1-5.U5.1<br>watch.mjs notification text for an owner choice -> plain words, no codes -> B1-5.U5.1<br>grounding.cjs on a reply with a bare code -> flagged -> B1-5.U5.1<br>bypass: approve.mjs given the bad verdict in another letter case or with trailing space -> still refused -> B1-5.U5.1<br>repeat: approve.mjs twice on one hand-back -> same tally -> B1-5.U5.1<br>fail-closed: approve.mjs given an unreadable hand-back -> refuses to tally, logged -> B1-5.U5.1 | red on the U1 head, green after | medium | guard | sonnet | after U1 | builder |
| U6 | Shell-free launcher and holds flip | `user/kit-tools/kit-start.cjs` (new), `scripts/kit-run.mjs` (new), `user/kit-hooks/agent-model.cjs`, `scripts/kit-prompt.mjs` (new), `user/kit-tools/kit-launch.cjs`, `scripts/build-record.mjs`, `project/.claude/kit-hook.cjs`, `project/.claude/loop.mjs`, `user/kit-hooks/holds.json`, `tests/launcher-verify.test.mjs`, `tests/launcher-other-home.test.mjs`, `tests/loop.test.mjs`, `tests/kit-install.test.mjs`, `tests/build-record.test.mjs` | kit-start.cjs with NODE_OPTIONS set in any case -> scrubbed before the child runs -> B1-5.U6.1<br>kit-start.cjs given camel-case toolName and toolInput fields -> passed on as tool_name/tool_input -> B1-5.U6.1<br>kit-launch accepts both the legacy sh entry and the shell-free node entry -> B1-5.U6.1<br>kit-run.mjs run from inside a linked worktree -> KIT_HOOK_PROJECT is the main root -> B1-5.U6.2<br>kit-hook.cjs outside the kit repo -> inline fallback runs -> B1-5.U6.3<br>holds.json read after the tier flip lands -> 5 security, 16 high, 2 process -> B1-5.U6.4<br>build-record on an open above-low next.jsonl row with "Accepted risks: none" -> fails -> B1-5.U4.1<br>bypass: NODE_OPTIONS spelled in lower case as node_options -> still scrubbed -> B1-5.U6.1<br>repeat: the launcher run twice on one project -> same hook set -> B1-5.U6.1<br>fail-closed: kit-start.cjs with a changed user hook SHA -> blocks, logged -> B1-5.U6.1 | red on the wave-2 head, green after | high | guard | sonnet | after U2, U3, U5 | builder |
| U7 | K348 retest | `tests/worker.test.mjs` | worker.test.mjs:312 passes marker by process.argv[1] to a constant -e script and carries the planted tag -> test-check --strict A1 passes -> B1-5.U7.1 | test-check --strict clean on the file | low | logic | | after U1 | builder |
| U8a | Pinned test retest before sweep | `tests/hook-tiers.test.mjs`, `tests/guard-hook-error.test.mjs`, `tests/own-hook-error.test.mjs`, `tests/role-hook-error.test.mjs`, `tests/closeout-spawn.test.mjs`, `tests/kit-plugin.test.mjs`, `tests/ci-workflows.test.mjs`, `tests/model-table-enforcers.test.mjs`, `tests/kit-rules.test.mjs`, `tests/escape-valve.test.mjs`, `tests/git-hooks.test.mjs`, `tests/guard-latency.test.mjs`, `tests/handoff.test.mjs`, `tests/kit-hooks.test.mjs`, `tests/launcher-verify.test.mjs`, `tests/round-zero.test.mjs`, `tests/state.test.mjs` | hook-tiers expects 5 security, 16 high, 2 process and ci-fix enforce -> B1-5.U8.2<br>hook-error suites expect stop_hook_active exit 0 and empty stdout -> B1-5.U8.2<br>kit-plugin expects the widened builder matcher -> B1-5.U8.2<br>ci-workflows expects dual base and head, workflow-guard.yml and O2 -> B1-5.U8.2<br>model-table-enforcers expects the base-copy model-table at RUNNER_TEMP/base -> B1-5.U8.2 | the 8 suites green on the U6 head | low | logic | | after U4, U6, U7 | builder |
| U8b | Release records and closeout | `docs/builds/1.52.0.json` (new), `docs/builds/1.52.0.closeout.json` (new), `VERSION`, `CHANGELOG.md`, `docs/rule-map.json`, `.kit/project-map.json` | release-check on the branch with VERSION 1.52.0 -> passes -> B1-5.U8.3 | release-check and closeout.mjs check pass | low | logic | | after U8a | lead |

lead ruling: U0b (round-zero --day0 against the workbench list) is a lead step, not a unit row: it edits no kit file - proof: brief 3.2 names the workbench _List.jsonl as its only target.
lead ruling: U7 and U8a are tester-only retest commits; the Built by cell names builder only because the template allows no tester value; no builder runs for them - proof: brief section 2 item 3.
lead ruling: E-1 also adds builder to LISTED_ROLE (`/(^|:)(builder|tester|writer)$/i`), failing closed with no kit-unit-files.txt; U1's builder brief carries it - proof: KIT-2.0-T3-HANDOFF.md:122.
lead ruling: U1 check round 1 (Opus, FIX, 14 findings): C1, C4, C5, C7, C11 fixed test-first; C2, C3, C8 (test-integrity, test-check, word-check head runs), C12, C13, C14 fixed without a new test (U8a's ci-workflows.test.mjs pins the C2 step order); C6 fixed by moving the U1 test helpers inside each test block - proof: checker record on f2c5f324.
lead ruling: C5's red test lives in tests/handoff.test.mjs, the one U1 test file that can spawn a hook; every edit-fence test file belongs to another unit - proof: plan U1 Files cell.
lead ruling: the pr-body-audit head run (C8) goes to U4, which owns .github/workflows/pr-body.yml - proof: plan U4 Files cell.
lead ruling: C9 (gitSpawnCount) and C10 (duplicate-basename ban, BANNED_UNGRADED_KEYS) are deferred with closeout.mjs defer - proof: both lines in docs/builds/1.51.4.next.jsonl, 2026-11-28.
lead ruling: U1 check round 2 (Opus, FIX, 5): R2-2 and R2-3 fixed test-first, R2-4 and R2-5 fixed without a new test (workflow-guard has no test file); R2-1 (kit-rules.test.mjs:885 pins the old builder matcher) moves to U8a, which realigns matcher pins - proof: checker record on a42960f1.
lead ruling: U2 check round 1 (Opus, FIX 8): C1, C2, C3 (guard.cjs side), C4, C6 fixed test-first; C8 labels dropped; C5 and C7 deferred by closeout.mjs defer; C4 ruled: an owner pop-up yes (ownerYes, no agent_id) lifts the pause card - proof: contract line 139 'owner-yes pause card'; checker record on d2a0ae95.
lead ruling: C3's agent-model.cjs side (the warm-agents deny names its hold) moves to U6, which flips warm-agents to process; agent-model.cjs joins U6's list after U3 lands - proof: BUILD-1-BRIEF.md:156.
lead ruling: U1 carries no test for ci.yml; U8a's ci-workflows.test.mjs covers dual base and head, workflow-guard.yml and O2 - proof: brief 4.1 puts ci-workflows.test.mjs in U8a.
lead ruling: U2 lock 2 owner calls (Max, 2026-11-28T20:49Z): call 1 (a) accepted, one owner tap on an exact act satisfies every hold asking about that act, each guard still decides; call 2, the .env read fence, stays out of Build 1 with no new list row, as it is locked in Build 2 (agy-adapter.cjs) and Build 4 U1 (NEW-2 in guard-read.cjs and guard.cjs) - proof: owner message cmsg_017VKFidP8L58PmcvcihSUBW25rjbYJ3Kqeo86QBvF3Yni.
lead ruling: U6 test review round 1 (Sonnet, 6): R1 not real, the tracking vs worktree-local cwd split is the spec - proof: KIT-2.0-T3-HANDOFF.md:114; R4 accepted as the confirmed same-hook-set reading; R2, R3, R5 and R6 (the non-SessionStart control) fixed in the red commit before the builder starts; R6 worktree log case deferred to the U6 check.
lead ruling: U6 check round 1 (Sonnet, FIX 6): C1 (word-form sweep severity) and C5 (worktree plan cwd) fixed test-first; C2 gets a real kit-prompt.mjs parity test; C3 and C4 wording fixed; C6 accepted, the shell-free deny always says stop retrying (the safe direction, no strike count kept in the Claude folder) - proof: kit-start.sh next= branch vs kit-start.cjs deny().
lead ruling: U8a (voided tester a7eefdbc, canary miss; picked up): 17 git init calls in branch-added tests name no branch, so rule:branching's kit-rules test is red; the -b main fixes are U8a retests, and those 8 test files join its list. ci-workflows dual base and head, workflow-guard.yml, O2 and the C2 step order get pin tests in U8a, green on the U6 head by design (the code landed in U1). hook-error denying a crashed process-tier hook (only small is exempt) is accepted as the fail-closed direction - proof: user/kit-hooks/hook-error.cjs:66.
lead ruling: phone-safe loop.mjs (U6 contract 3) deferred: rules/loop-mode.md:21 (GRADED) says any owner message halts loop mode and tests/loop.test.mjs guards rule:loop-workflow-mode, so the code change waits for the build that may edit rules/ - proof: rules/loop-mode.md:21; owner told 21:30Z, no other call given.

## Lanes

| Lane | Units, in order |
|---|---|
| A (judge) | U1, then U6 |
| B (guards) | U2 |
| C (user hooks) | U3 |
| D (audits) | U4 |
| E (sweep words) | U5 |
| F (retests) | U7, then U8a |
| G (release) | U8b |

## Collision list (from a repo-wide search, never from memory)

| Unit | What changes | Search run (exact pattern) | Each hit, and how it is handled |
|---|---|---|---|
| U1 | commonDirFs moves into project/.claude/cli.mjs | `git grep -l -E "function commonDirFs"` | clean-tree.cjs, edit-fence.cjs, kit-gate.cjs, plugin-launch.cjs keep their own copies in this build (user hooks; U3 owns three of them); no edit from U1 |
| U1 | state.mjs and release-check.mjs read the git folder through commonDirFs | `project/.claude/state.mjs:776-781` comment | the comment records a past security ruling: never read where git says. The builder keeps the own-.git read as the first source and adds commonDirFs only with the reverse-pointer and dev+ino checks; the Opus checker must rule on it |
| U1 | isMain in cli.mjs | `git grep -l -E "function isMain"` | user/kit-tools/model-table.mjs keeps its own; untouched |
| U1 | safe-spawn twins change | `git grep -l -E "require\(.*safe-spawn"` | kit-hook.cjs, load-guard.cjs, canary.cjs, clean-tree.cjs, edit-fence.cjs, kit-gate.cjs, record-counts.cjs, sweep-guard.cjs call it; the API stays the same; all 4 twins stay byte-identical |
| U1 | "only logs" wording in tester.md, test-reviewer.md | `git grep -l -E "only logs"` | tests/hold-modes.test.mjs:451,498 hold it in comments only; no assertion reads the agent files' wording |
| U1 | shell: true removed from test-value.mjs | `git grep -l -E "shell: true"` | scripts/mutation-check.mjs keeps it (not in U1's list); spawn-check must flag it or carry it on its allowlist, as today |

## Settled at plan time

- **Legal and source facts:** none
- **Size budgets:** ci-size slice of 100 tests; the whole build stays inside 1 slice (brief section 2 item 6); measured with `node scripts/ci-size.mjs` before the PR
- **Claims checked on the base:** edit-fence matcher cited at :61 | `user/kit-hooks/edit-fence.cjs:57` LISTED_ROLE | changed line number, still real; 4 safe-spawn twins | SHA-256 7F907B9442F6 on all four | still real; the brief's 105 edit files exist and 13 create files do not | checked by script on 44c432b7 | still real

## Team

| Agent | Role | Model | One job | Why it earns its slot | Inputs | Output | Runs when | Estimate (dollars) |
|---|---|---|---|---|---|---|---|---|
| tester-U1 | tester | sonnet | U1 red tests | high risk, guard paths | this plan, brief section 5 U1 | red commit | first | 6 |
| reviewer-U1 | test-reviewer | sonnet | review U1 red commit | gate before build | red commit | PASS or findings | after tester-U1 | 2 |
| builder-U1 | builder | sonnet | U1 green | 29 edit files | red commit | green commit | after review | 10 |
| checker-U1 | checker | opus | U1 security 1 of 2 | security unit | green commit | PASS / FIX | after builder-U1 | 7 |
| wave 2 lanes | tester, builder per lane | sonnet | U2 to U5, U7 | parallel, no shared files | U1 head | commits | after U0b | 50 |
| checker-U2 | checker | opus | U2 security 2 of 2 | security unit | U2 green | PASS / FIX | after builder-U2 | 7 |

## Hard-stop questions for the user (answered at approval, together)

- none new: the brief is locked; a third fix round, a dirty tree to remove, or a GRADED path stops the build.

## Already answered by the records (the lead acts, then reports)

- no AI reference anywhere; commits as Max Goudy; one-line type: subject of 72 chars or less - memory/no-ai-attribution, kit-commit-messages
- RECALL_STRICT_CONTROL=1 on every local test run - brief 3.1 item 3
- .claude/protected-folders.json is written by the owner only - brief 3.1 item 4

## Integration

- **Order:** U1, U0b, U2, U3, U4, U5, U7, U6, U8a, sweep, owner host step, U8b
- **Full gate:** CI on the pushed feature branch; locally only the affected tests and brief 6.1
- **Review:** pre-pr-sweep under approve.mjs, once, on the integrated branch
- **Visual check with the user:** none

## Progress (ticked with evidence)

- [x] U1 - 6741060e..f75a4c54 - Opus check rounds 1 (FIX 14) and 2 (FIX 5), every finding fixed or deferred by ruling; lead break checks on the C5 list path and the link refusal - 10 U1 test files 218/218 pass; round-zero, spawn-check, word-check, test-integrity 44c432b7 exit 0 (2026-11-28)
- [x] U4 - e91aa276..5abd3f39 - Sonnet check round 1 (FIX), fences and entities, footnotes, open-finding match; git-hooks 11/11
- [x] U2 - c2cc3b82..48656a1f - Opus check rounds 1 (FIX 8) and 2 (FIX), owner locks 1 and 2 met (owner calls 1a, 2a); 6 U2 files 128/128; count gate 12 tests vs 9 lines at the first red (extra tests, none missing)
- [x] U3 - cfd139e9..11498523 - Sonnet check round 1 (FIX), hook-error, plugin-launch, call-cap heredoc; count gate not measured (kit-sweep-budget run past 400 s)
- [x] U7 - e77ad1b2 - retest, worker marker by argv
- [x] U5 - e41b64ba..f7ba0ad7 - notify and kit-sweep 71/71; count gate not measured (kit-sweep run past 120 s)
- [x] U6 - 3f34b2cb..16639fd4 - test review (6, 4 fixed), Sonnet check round 1 (FIX 6, C1-C5 fixed, C6 ruled); canary two strikes on voided runs, resumed by owner 21:55Z with every voided output rechecked; count gate 10/10; launcher, loop, build-record, kit-install 137/137; phone-safe deferred
- [x] U8a - 72553d46..a975ff82 - 5 retest commits, 17 suites green incl. kit-rules 113/113; ci-workflows pins mutation-proven
