# K180 Live Card-Tap Grant & Plugin Thread Proof

**Date:** 2026-11-30 UTC
**Branch / Head:** `feat/adapter-cloud-workers-and-scoped-checks` at `2b763e9bb6f7af4e3433ed71dbc62feafcc9a43a`
**Verdict:** PASS (owner card tap recorded; one-time `(provider, conversationId)` grants lifted both installed `agy-adapter.cjs` and built `plugin-launch.cjs` once via `.tool-spent`, denied replay, and passed `K466 K180` tamper-before-resume tests).

## Owner Card Tap & Isolation

- Owner tapped `(Recommended) Yes, record throwaway sandbox grant` in this thread for `git push origin feat/probe-grant` (isolated in a throwaway temp folder with a bare local remote whose push URL differed from fetch URL; `0` pushes to GitHub, `0` writes to host `~/.claude`).

## Proof 1 - Antigravity Adapter (`agy-adapter.cjs`, Provider `antigravity`)

- Conversation / Session ID: `conv-k180live01` (`tool`: `PowerShell`, `card`: `card_k180_live_1`)
- Grant ID (`grant.mjs`): `9525b8d9b5ad93688d94d4661022aed1ec9a7a699217041877e812f06bd822fb`
- Grant Hash (`<hash>.tool-spent`): `e749d868b5ccfffd9fd572097f831d5ffb49af80fe7de64042152e70a60c1de1`

| Call | Tool Call ID | Observed Result |
| :--- | :--- | :--- |
| Pre-grant `SessionStart` | - | `injectSteps` returned (`1` entry) |
| Pre-grant `PreToolUse` (`run_command`) | `toolu_k180_agy0` | `decision: "deny"` (outside the push bound -> `Owner's yes needed`) |
| Granted `PreToolUse` (`run_command`) | `toolu_k180_agy1` | `decision: "allow"` (`e749...c1de1.tool-spent` created) |
| Replay `PreToolUse` (`run_command`) | `toolu_k180_agy2` | `decision: "deny"` |

## Proof 2 - Built Plugin (`plugin-launch.cjs` + `kit-hook.cjs`, Provider `claude`)

- Built plugin at `<temp>/kit-plugin`: `705` files copied, `277` manifest entries verified (`tag: v1.53.0`, commit `2b763e9bb6f7af4e3433ed71dbc62feafcc9a43a`).
- Session ID: `22222222-2222-4222-8222-222222222222` (`tool`: `Bash`, `card`: `card_k180_live_2`)
- Grant ID (`grant.mjs`): `43d20cbcf3c5e41c19cfe0b9f6f6e6a1a95282008da009243a5f29fcde308dbb`
- Grant Hash (`<hash>.tool-spent`): `1442d3b08d3537ed4a35b12d443750ae4f3a68ea03af9f85cf51f2d80b3536fc`

| Call / Hook | Tool Call ID | Observed Result |
| :--- | :--- | :--- |
| `SessionStart` (`kit-hook.cjs session-start` under `CLAUDE_PLUGIN_ROOT`) | - | Exited `0`, printed `Kit tools this session` context |
| `SessionStart` (`launch.cjs`) | - | Exited `0` |
| Pre-grant `PreToolUse` (`Bash`) | `toolu_k180_plug0` | `permissionDecision: "deny"` |
| Granted `PreToolUse` (`Bash`) | `toolu_k180_plug1` | `permissionDecision: "allow"` (`1442...536fc.tool-spent` created) |
| Replay `PreToolUse` (`Bash`) | `toolu_k180_plug2` | `permissionDecision: "deny"` |

## Proof 3 - `K466` Tamper-Before-`--resume` Suite

- `node --test --test-name-pattern="K466 K180" tests/sweep-resume.test.mjs`: `1 / 1` pass (`0` fail, `0` skipped, `65437.3 ms`).
- `tests/kit-plugin.test.mjs`: `36 / 36` pass (`0` fail, `0` skipped).
