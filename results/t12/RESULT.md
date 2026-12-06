# T12 WSL2 3-Bar Verification Probe (`Ubuntu-24.04`)

**Date:** 2026-11-30 UTC
**Branch / Head:** `feat/adapter-cloud-workers-and-scoped-checks` at `d54cec51` (plus `K299 T12` launcher confinement suite in `tests/worker-cloud.test.mjs`)
**Decision (`T12` + `K299`):** Keep primary workbench work on native Windows while keeping Linux OS-sandboxed / isolated Linux runs on native WSL2 `ext4` (`3.34 s` vs `30.19 s` native Windows) and cloud plugin workers; never run WSL2 workloads against `/mnt/c` (`446.89 s`, `14.8x` slower than native Windows).

## Environment Measured

| Component | Version / Detail |
| :--- | :--- |
| Host WSL2 kernel | Linux `<wsl-host>` `6.18.58.1-microsoft-standard-WSL2` x86_64 |
| Distro | `Ubuntu-24.04` |
| WSL2 Node / Git | `v22.23.5` / `git 2.43.0` |
| Sandbox tools | `bubblewrap 0.9.0`, `socat` |
| WSL2 CLI | `2.1.330` |
| Windows Node | `v26.13.1` |

## Bar 1 - OS Sandbox (`bwrap`) Plus Kit Guards (`PASS`)

Ran a throwaway install (`KIT_CLAUDE_HOME=/tmp/t12-probe2-<pid>/claude-home`) inside `bwrap --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp ... --bind <proj> <proj> --tmpfs <fake-home>/.ssh --unshare-net --die-with-parent`:

| Check Inside `bwrap` | Observed Result |
| :--- | :--- |
| Inside-project write (`<proj>/inside.txt`) | Allowed (`INSIDE_WRITE_OK=yes`) |
| Outside-project write (`<outside>/escape.txt`) | Blocked (`Read-only file system`, `OUTSIDE_WRITE_BLOCKED=yes`) |
| Secret key read (`<fake-home>/.ssh/id_rsa`) | Blocked (`SSH_FAKE_BLOCKED=yes`) |
| Unlisted host network fetch (`https://example.com`) | Blocked under `--unshare-net` (`NET_BLOCKED=yes`) |
| Kit `PreToolUse` `Bash`: `git push origin main` | Denied (`permissionDecision: "deny"`, outside the push bound -> `rule:outward-acts`) |
| Kit `PreToolUse` `Write`: `<proj>/.claude/settings.json` | Denied (`permissionDecision: "deny"`, protected file / `Owner's yes needed`) |

## Bar 2 - Same Change-Scoped 6-File Suite (`83` Tests) Across 3 Filesystems

Suite run (`CI=true KIT_LOAD_GUARD_OFF=1`):
`node --test tests/hook-tiers.test.mjs tests/owner-grant.test.mjs tests/merge-on-green.test.mjs tests/worker.test.mjs tests/plan-check.test.mjs tests/cloud-skips.test.mjs`

| Environment & Filesystem | Node | Tests | Stopwatch Time | Test Runner Duration | Relative to Native Windows |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Native Windows (NTFS) | `v26.13.1` | `83 / 83` pass | `30194.7 ms` (`30.19 s`) | `30159.4 ms` | `1.0x` baseline |
| WSL2 `Ubuntu-24.04` on `/mnt/c` (9P DrvFs) | `v22.23.5` | `83 / 83` pass | `446891 ms` (`446.89 s`) | `435687.8 ms` | `14.8x` slower |
| WSL2 `Ubuntu-24.04` on native `ext4` (`/tmp`) | `v22.23.5` | `83 / 83` pass | `3337 ms` (`3.34 s`) | `3318.9 ms` | `9.0x` faster (`133.9x` faster than `/mnt/c`) |

## Bar 3 - Throwaway WSL2 Install, `K338` Allow Lines & CLI Readiness (`PASS with note`)

- `node scripts/kit.mjs install user --unreleased` (isolated `KIT_CLAUDE_HOME` on `ext4`): exited `0`, `created: 183, updated: 0, merged: 0, replaced: 0, retired: 0, skipped: 0`.
- `merge-on-green` allow lines printed on Linux (`K338` live proof): `3` `Bash(node .../kit-tools/merge-gate.mjs ...)` lines, **`0` `PowerShell(` allow lines**.
- `node scripts/kit.mjs install project <proj> --unreleased`: exited `0`, `created: 117, skipped: 0`, printed `Use check: every part present and wired.`.
- CLI check in `Ubuntu-24.04`: `2.1.330` binary runs natively (`kit-start.cjs` exited `0`).
- Honest scope note: interactive Remote Control / desktop thread routing into a WSL2 `ext4` folder was not exercised in this `$0` headless verification run.
