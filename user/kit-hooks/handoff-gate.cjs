// The hand-back gate. On SubagentHandback, a message whose RECORD: block fails the record check (kit-tools/handoff.mjs,
// or uses CRLF line endings) is logged to <git common dir>/kit-guard-open.log with the check's errors. A valid record's
// warnings (such as a missing clarity) are logged too. Its hold (holds.json, read through hold-mode.cjs) decides the
// refusal: under enforce a broken record gets the PreToolUse deny shape, so the lead sees it refused; under log, nothing is
// printed and the hand-back reaches the lead; a hold-mode.cjs that will not load reads as enforce. A valid record prints nothing. A message
// with no RECORD: line is not this gate's to log.
// Under a gate lock (<common>/kit-gate-lock.json, .kit/gate-lock.json or .kit/kit-gate-lock.json, read and never written) a tester's red run
// is only the disk row in kit-red-runs.jsonl, and a builder's hand-back needs a kit-planted-runs.jsonl row (written by flow-check planted)
// for each planted test its unit's test: commits added; a record file it cannot read is refused. With no lock neither rule applies.
// The check runs as its own program, from node's own folder, so this hook process loads only its own folder.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { isTestFile, tests, whyFault } = require('./why-rule.cjs');

// git as test-scope.cjs runs it: the repo's own config may name a program git runs (fsmonitor), so that is off.
const git = (cwd, ...a) => spawnSync('git', ['-C', cwd, '-c', 'core.fsmonitor=false', ...a], { encoding: 'utf8', timeout: 3000, cwd: path.dirname(process.execPath) });

// The hold's mode from hold-mode.cjs beside this file. A copy that will not load, or a mode() that throws, reads as enforce
// (this gate's high tier), so a broken hold cannot wave a broken hand-back through; the row says it was missing.
function holdMode() {
	try {
		return { mode: require('./hold-mode.cjs').mode('handoff-gate') };
	} catch {
		return { mode: 'enforce', missing: true };
	}
}

// True when a line of the message's last RECORD: block ends in a carriage return (CRLF line endings).
function recordIsCRLF(message) {
	const lines = message.split('\n');
	let at = -1;
	lines.forEach((l, i) => { if (l.trim() === 'RECORD:') at = i; });
	return at >= 0 && lines.slice(at).some((l) => l.endsWith('\r'));
}

// The RECORD's role line: the first JSON line after the message's LAST RECORD: line (as handoff.mjs and recordIsCRLF read it, so a
// dummy earlier block never stands in for the real one), or null.
function roleLineOf(message) {
	const lines = message.split(/\r?\n/);
	let at = -1;
	lines.forEach((l, i) => { if (l.trim() === 'RECORD:') at = i; });
	if (at < 0) return null;
	for (const l of lines.slice(at + 1)) {
		if (!l.trim().startsWith('{')) continue;
		try { return JSON.parse(l); } catch { return null; }
	}
	return null;
}

// K368 S2: each test a role line's commit adds (a test file's test( that its first parent lacks) must be listed in the
// role line's tests with a why line whyFault passes, and must carry a passing why line at the commit itself. A why given
// as bare text is read with its "// why: " label. Returns the file::name keys that fail, or [] when the commit cannot be
// read: then no test is judged, and unreadable is true (M7: under enforce a RECORD that lists tests is refused for it).
function untestedKeys(cwd, role) {
	const sha = typeof role.commit === 'string' ? role.commit.trim() : '';
	const none = { missing: [], unreadable: false };
	if (!sha) return none;
	if (git(cwd, 'rev-parse', '--verify', '-q', `${sha}^{commit}`).status !== 0) return { ...none, unreadable: true };
	const parent = git(cwd, 'rev-parse', '--verify', '-q', `${sha}^`);
	const base = parent.status === 0 ? parent.stdout.trim() : null;
	// quotePath off: a non-ASCII file name would come back quoted, and no show could read it (as kit.mjs reads it).
	const files = base ? git(cwd, '-c', 'core.quotePath=false', 'diff', '--name-only', '--diff-filter=d', base, sha) : git(cwd, '-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', sha);
	if (files.status !== 0) return { ...none, unreadable: true };
	const listed = Array.isArray(role.tests) ? role.tests : [];
	const missing = [];
	let unreadable = false;
	for (const file of String(files.stdout || '').split(/\r?\n/).filter((f) => f && isTestFile(f))) {
		const now = git(cwd, 'show', `${sha}:${file}`);
		if (now.status !== 0) { unreadable = true; continue; }
		const was = base ? git(cwd, 'show', `${base}:${file}`) : null;
		const nowTests = tests(now.stdout);
		const had = new Set(was && was.status === 0 ? tests(was.stdout).keys() : []);
		for (const name of nowTests.keys()) {
			if (had.has(name)) continue;
			const entry = listed.find((t) => t && t.name === name);
			const raw = entry ? String(entry.why || '').trim() : '';
			const listedWhy = /^\/\/ why:/.test(raw) ? raw : `// why: ${raw}`;
			if (!entry || whyFault(listedWhy) || whyFault(nowTests.get(name))) missing.push(`${file}::${name}`);
		}
	}
	return { missing, unreadable };
}

// A tester's role, bare, prefixed or suffixed, in any case (Tester, kit-tester, kit:tester, tester-u1, tester1, unit tester).
const TESTER_ROLE = /^(?:.*[-_:\s])?tester(?:[^a-z].*)?$/i;
// A builder's role, read the same way (Builder, kit-builder, kit:builder, builder-u1, builder1, unit builder).
const BUILDER_ROLE = /^(?:.*[-_:\s])?builder(?:[^a-z].*)?$/i;
const HEX7 = /^[0-9a-f]{7,40}$/;

/**
 * The runs a record file under <common> holds for one commit. A row's commit matches when one is a prefix of the
 * other and both are 7 or more hex characters, so a 6 hex prefix never matches.
 *
 * Args:
 *     common: the git common dir
 *     commit: the hand-back's commit
 *     name: the record file (kit-red-runs.jsonl by default)
 *
 * Returns:
 *     { corrupt: true } for a file with a line that is not a JSON object; { rows: null } when there is no file;
 *     else { rows } with the matching rows
 */
// Candidate red-run keys: toplevel, this folder, the main checkout (the common dir's parent), and every linked worktree.
// Rows verify against any candidate key; signing uses the first key. No candidate key is the fail-open.
function candidateDirs(cwd) {
	const dirs = [];
	const add = (d) => { if (d && !dirs.includes(d)) dirs.push(d); };
	const top = git(cwd, 'rev-parse', '--show-toplevel');
	if (top.status === 0 && top.stdout.trim()) add(path.resolve(top.stdout.trim()));
	add(path.resolve(cwd));
	const common = git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir');
	if (common.status === 0 && common.stdout.trim()) add(path.resolve(path.dirname(common.stdout.trim())));
	const listed = git(cwd, 'worktree', 'list', '--porcelain');
	if (listed.status === 0) {
		for (const line of String(listed.stdout || '').split('\n')) {
			const m = /^worktree (.+)$/.exec(line);
			if (m) add(path.resolve(m[1].trim()));
		}
	}
	return dirs;
}
function proofApi() {
	try { return require('../kit-tools/contracts.mjs'); } catch { return null; }
}
function proofKeys(cwd, api) {
	if (!api || typeof api.readRedRunKey !== 'function') return { keys: [], corrupt: false };
	const keys = [];
	const seen = new Set();
	let corrupt = false;
	const home = process.env.KIT_CLAUDE_HOME || process.env.CLAUDE_CONFIG_DIR || path.join(require('os').homedir(), '.claude');
	const checkedFiles = new Set();
	for (const d of candidateDirs(cwd)) {
		if (typeof api.recordNameOf === 'function') {
			const names = new Set([api.recordNameOf(d)]);
			try { names.add(api.recordNameOf(fs.realpathSync.native(d))); } catch { /* folder gone */ }
			for (const name of names) {
				const file = path.join(home, 'kit-guard', name, 'red-run.key');
				if (checkedFiles.has(file)) continue;
				checkedFiles.add(file);
				let st;
				try { st = fs.lstatSync(file, { throwIfNoEntry: false }); } catch { corrupt = true; continue; }
				if (st === undefined) continue;
				if (st.isSymbolicLink() || !st.isFile()) { corrupt = true; continue; }
				try {
					const buf = fs.readFileSync(file);
					if (buf.length !== 32) { corrupt = true; continue; }
					const hex = buf.toString('hex');
					if (!seen.has(hex)) { seen.add(hex); keys.push(buf); }
				} catch { corrupt = true; }
			}
		} else {
			try {
				const k = api.readRedRunKey([d]);
				if (!k) continue;
				const hex = Buffer.isBuffer(k) ? k.toString('hex') : String(k);
				if (!seen.has(hex)) { seen.add(hex); keys.push(k); }
			} catch { /* an unreadable dir is no key */ }
		}
	}
	return { keys, corrupt };
}
// With candidate keys, a row that does not verify against any of them (unsigned, forged, no alg, or edited) is not a run.
function dropUnsigned(runs, api, keys) {
	if (!runs || !runs.rows || !keys || !keys.length || !api || typeof api.verifyProofRow !== 'function') return runs;
	return { rows: runs.rows.filter((r) => keys.some((k) => api.verifyProofRow(r, k))) };
}

function recordedRuns(common, commit, name = 'kit-red-runs.jsonl') {
	const file = path.join(common, name);
	let text;
	try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? { rows: null } : { corrupt: true }; }
	const rows = [];
	for (const line of text.split(/\r?\n/).filter((l) => l.trim())) {
		let row;
		try { row = JSON.parse(line); } catch { return { corrupt: true }; }
		if (!row || typeof row !== 'object' || Array.isArray(row)) return { corrupt: true };
		rows.push(row);
	}
	const sha = String(commit || '').trim().toLowerCase();
	return {
		rows: rows.filter((r) => {
			const rc = String(r.commit || '').trim().toLowerCase();
			return HEX7.test(sha) && HEX7.test(rc) && (sha.startsWith(rc) || rc.startsWith(sha));
		}),
	};
}

/**
 * Whether a tester's listed tests each failed on an assertion. With a record file on disk, each test's state comes
 * from the disk rows only (a hand-back's own redRuns or redState is never its proof); with none, from the listed entry.
 *
 * Args:
 *     tests: the role line's tests
 *     disk: the matching disk rows, or null when there is no record file
 *
 * Returns:
 *     { ok: true, tests } with the verified runs, or { ok: false, reason }
 */
function verifyRedRun(tests, disk) {
	if (!Array.isArray(tests) || tests.length === 0) return { ok: false, reason: 'the role line lists no red tests' };
	const recorded = new Map();
	if (disk) for (const row of disk) for (const t of Array.isArray(row.tests) ? row.tests : []) if (t && typeof t.name === 'string') recorded.set(t.name, t);
	const verified = [];
	for (const t of tests) {
		const name = t && typeof t.name === 'string' ? t.name : '';
		if (!name) return { ok: false, reason: 'a listed test has no name' };
		const run = disk ? recorded.get(name) : t;
		if (!run) return { ok: false, reason: `test ${name} has no recorded red run for this commit` };
		if (run.crashed === true || run.redState === 'crash') return { ok: false, reason: `test ${name} crashed instead of failing on an assertion` };
		if (run.redState !== 'assertion-fail') return { ok: false, reason: `test ${name} did not fail on an assertion (${run.redState || 'no state'})` };
		verified.push({ name, redState: run.redState });
	}
	return { ok: true, tests: verified };
}

// The gate lock files a build may hold: <common>/kit-gate-lock.json, and the worktree's .kit/gate-lock.json or
// .kit/kit-gate-lock.json. They are only read here, never written or removed.
function gateLockFiles(common, cwd) {
	let top = null;
	try { top = require('./why-rule.cjs').worktreeTop(cwd); } catch { /* an older why rule: the common lock alone */ }
	return [path.join(common, 'kit-gate-lock.json'), ...(top ? [path.join(top, '.kit', 'gate-lock.json'), path.join(top, '.kit', 'kit-gate-lock.json')] : [])];
}

// A red run is required of a tester when the hand-back states one, a record file or a gate lock exists, or the
// environment asks for it.
function redRequired(role, runs, common, cwd, locked) {
	const listed = Array.isArray(role.tests) ? role.tests : [];
	if (Array.isArray(role.redRuns) || listed.some((t) => t && ('redState' in t || 'crashed' in t))) return true;
	if (process.env.KIT_REQUIRE_RED_RUN === '1' || runs.corrupt || runs.rows !== null) return true;
	return locked;
}

// The planted tags of a test's comment head (the comment lines above its test call, as tests() holds them): how many name a bug
// this platform plants. A tag that is not JSON counts, so it is never a way to hide a test; one tagged for another os does not.
function plantCount(text) {
	let n = 0;
	for (const l of String(text).split(/\r?\n/)) {
		if (!/^\s*\/\//.test(l)) break;
		const m = /^\s*\/\/ planted: (.*)$/.exec(l);
		if (!m) continue;
		try { const p = JSON.parse(m[1]); if (p && p.os && p.os !== process.platform) continue; } catch { /* counted below */ }
		n++;
	}
	return n;
}

// The commit a gate lock's startedCommit names, resolved to a full sha, or null when no lock names one (the walk then runs from the root).
function lockStart(cwd, files) {
	for (const f of files) {
		let start;
		try { start = JSON.parse(fs.readFileSync(f, 'utf8')).startedCommit; } catch { continue; }
		if (typeof start !== 'string' || !HEX7.test(start.trim().toLowerCase())) continue;
		const r = git(cwd, 'rev-parse', '--verify', '-q', `${start.trim()}^{commit}`);
		if (r.status === 0) return r.stdout.trim();
	}
	return null;
}

/**
 * The tests a builder's commit must hold planted proof for: each test that a first-parent test: commit in base..sha (sha itself
 * included, when it is a test: commit) added or changed, and that carries a planted tag in its head. A test the commit's own tree
 * still holds with a tag needs proof; one it no longer holds, or holds without a tag, is stripped. CRLF text is read as LF. Only
 * test: commits are walked, so a builder's fix: or feat: commit that touches no test file still finds the unit's tags.
 *
 * Args:
 *     cwd: a folder in the repo
 *     sha: the builder's commit, full
 *     base: the commit the walk stops at (the gate lock's start), or null for the root
 *
 * Returns:
 *     { notAfterBase: true } when base is set and sha is base itself or does not descend from it; { unreadable } when a git read
 *     failed; else { names, stripped }: the test names that need proof, and those removed, renamed or stripped of tags
 */
function plantedTests(cwd, sha, base) {
	if (base && (sha === base || git(cwd, 'merge-base', '--is-ancestor', base, sha).status !== 0)) return { notAfterBase: true };
	const lf = (t) => String(t).replace(/\r\n/g, '\n');
	const listed = git(cwd, 'log', '--first-parent', '--format=%H%x09%s', base ? `${base}..${sha}` : sha);
	if (listed.status !== 0) return { unreadable: true };
	const names = new Set();
	const stripped = new Set();
	for (const line of String(listed.stdout || '').split(/\r?\n/).filter(Boolean)) {
		const [h, ...subject] = line.split('\t');
		if (!/^test(\([^)]*\))?!?:/.test(subject.join('\t'))) continue;
		const files = git(cwd, '-c', 'core.quotePath=false', 'diff-tree', '--no-commit-id', '--name-only', '-r', '--root', h);
		if (files.status !== 0) return { unreadable: true };
		const parent = git(cwd, 'rev-parse', '--verify', '-q', `${h}^`);
		for (const file of String(files.stdout || '').split(/\r?\n/).filter((f) => f && isTestFile(f))) {
			const now = git(cwd, 'show', `${h}:${file}`);
			if (now.status !== 0) continue;
			const was = parent.status === 0 ? git(cwd, 'show', `${parent.stdout.trim()}:${file}`) : null;
			const before = was && was.status === 0 ? tests(lf(was.stdout)) : new Map();
			const final = git(cwd, 'show', `${sha}:${file}`);
			const last = final.status === 0 ? tests(lf(final.stdout)) : new Map();
			for (const [name, text] of tests(lf(now.stdout))) {
				if (plantCount(text) === 0 || before.get(name) === text) continue;
				if (last.has(name) && plantCount(last.get(name)) > 0) names.add(name);
				else stripped.add(name);
			}
		}
	}
	return { names: [...names], stripped: [...stripped] };
}

/**
 * Whether each test name has a planted run that failed on an assertion. The last disk row naming a test is its state.
 *
 * Args:
 *     names: the test names that need proof
 *     rows: the matching kit-planted-runs.jsonl rows, or null when there is no file
 *
 * Returns:
 *     { ok: true } or { ok: false, reason }
 */
function verifyPlanted(names, rows) {
	if (rows === null) return { ok: false, reason: 'kit-planted-runs.jsonl has no row for this commit (run flow-check planted on it)' };
	const recorded = new Map();
	for (const row of rows) for (const t of Array.isArray(row.tests) ? row.tests : []) if (t && typeof t.name === 'string') recorded.set(t.name, t);
	for (const name of names) {
		const run = recorded.get(name);
		if (!run) return { ok: false, reason: `kit-planted-runs.jsonl has no planted run of test ${name} for this commit` };
		if (run.plantState !== 'assertion-fail') return { ok: false, reason: `kit-planted-runs.jsonl shows test ${name} did not fail on an assertion with its planted bug (${run.plantState || 'no state'})` };
	}
	return { ok: true };
}

// Log one row, best effort: the decision is made before it, so a log that cannot be written never lifts a deny.
function logRow(log, row) {
	try { fs.appendFileSync(log, `${JSON.stringify(row)}\n`); } catch { /* the decision stands without its row */ }
}

// The decision for a hand-back: the PreToolUse deny object under enforce, else null. The caller decides what to print.
// A checker that exits other than 0 or 1 is logged as a row and passes the hand-back.
function run(input) {
	const message = String((input.tool_input || {}).message || '');
	if (!message.split(/\r?\n/).some((l) => l.trim() === 'RECORD:')) return null;
	const cwd = input.cwd || process.cwd();
	const common = git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir');
	if (common.status !== 0) return null;
	const checker = path.join(__dirname, '..', 'kit-tools', 'handoff.mjs');
	if (!fs.existsSync(checker)) return null;
	const r = spawnSync(process.execPath, [checker, 'check', '-'], { input: message, encoding: 'utf8', timeout: 5000, cwd: path.dirname(process.execPath) });
	const hold = holdMode();
	const log = path.join(common.stdout.trim(), 'kit-guard-open.log');
	const row = { at: new Date().toISOString(), hook: 'handoff-gate', mode: hold.mode, ...(hold.missing ? { holdModeMissing: true } : {}) };
	// A checker that crashes (a syntax error on load exits 1 with node's own trailer) found no fault in the record: it is
	// read as a checker that did not run, which passes, under enforce too.
	const crashed = r.status === 1 && /^Node\.js v\d/m.test(String(r.stderr || ''));
	if ((r.status !== 0 && r.status !== 1) || crashed) {
		logRow(log, { ...row, checkerExit: r.status === null ? String(r.signal) : r.status });
		return null;
	}
	const lines = String(r.stderr || '').split(/\r?\n/).filter(Boolean);
	const errors = r.status === 1 ? lines : [];
	const role = roleLineOf(message) || {};
	const { missing, unreadable } = untestedKeys(cwd, role);
	if (missing.length) errors.push(`the role line's tests lack a why for each new test (list each as {name, why}): ${missing.join(', ')}`);
	// M7: a RECORD that lists tests names a commit the gate must read; under enforce one it cannot read is refused.
	if (unreadable && hold.mode === 'enforce' && Array.isArray(role.tests) && role.tests.length) errors.push(`the role line's tests cannot be checked: commit ${role.commit} cannot be read (resolve it, or a show of its test files failed)`);
	if (recordIsCRLF(message)) errors.push('CRLF line endings in the RECORD: block: end each line with LF');
	let verified = null;
	let selfReported = null;
	const commonDir = common.stdout.trim();
	// A gate lock is read from the files alone (never written): under it a hand-back's own word is no proof.
	const lockFiles = gateLockFiles(commonDir, cwd);
	const locked = lockFiles.some((f) => fs.existsSync(f));
	// HMAC is checked whenever a candidate key exists; a present-but-corrupt/short key file fails closed. Zero key files on disk stays fail-open.
	const api = proofApi();
	const keyState = proofKeys(cwd, api);
	const keys = keyState.keys;
	// The agent's own type counts beside the record's role, so a tester cannot step around the rule by naming another role.
	const tester = [role.role, input.agent_type].some((r) => typeof r === 'string' && TESTER_ROLE.test(r.trim()));
	if (tester) {
		const runs = dropUnsigned(recordedRuns(commonDir, role.commit), api, keys);
		if (redRequired(role, runs, commonDir, cwd, locked)) {
			if (keyState.corrupt) errors.push('red-run proof invalid: red-run.key is corrupt or not 32 bytes');
			else if (runs.corrupt) errors.push('red-run proof invalid: kit-red-runs.jsonl is corrupt');
			else {
				// Under the gate lock a missing record file is an empty one: only a disk row is a red run (its HMAC is read in B5A U2).
				const v = verifyRedRun(role.tests, locked && runs.rows === null ? [] : runs.rows);
				if (!v.ok) errors.push(`red-run proof invalid: ${v.reason}`);
				// With no record on disk and no gate lock the run is the tester's own word: it passes, and is never filed as verified.
				else if (runs.rows === null) selfReported = v.tests;
				else verified = v.tests;
			}
		}
	}
	// Under a gate lock a builder's hand-back needs a disk planted run for each planted test the unit's test: commits added. The
	// gate only reads kit-planted-runs.jsonl; flow-check planted is what writes it. A file it cannot read is a fault, never a pass.
	if (locked && [role.role, input.agent_type].some((r) => typeof r === 'string' && BUILDER_ROLE.test(r.trim()))) {
		const planted = dropUnsigned(recordedRuns(commonDir, role.commit, 'kit-planted-runs.jsonl'), api, keys);
		const commit = typeof role.commit === 'string' ? role.commit.trim() : '';
		if (keyState.corrupt) errors.push('planted-run proof invalid: red-run.key is corrupt or not 32 bytes');
		else if (planted.corrupt) errors.push('planted-run proof invalid: kit-planted-runs.jsonl is corrupt');
		else if (!commit) errors.push('planted-run proof invalid: the role line names no commit, so its planted tests cannot be checked');
		else {
			const full = HEX7.test(commit.toLowerCase()) ? git(cwd, 'rev-parse', '--verify', '-q', `${commit}^{commit}`) : null;
			if (!full || full.status !== 0) errors.push(`planted-run proof invalid: commit ${commit} cannot be read, so its planted tests cannot be checked`);
			else {
				const base = lockStart(cwd, lockFiles);
				const found = plantedTests(cwd, full.stdout.trim(), base);
				if (found.unreadable) errors.push(`planted-run proof invalid: the test: commits before ${commit} cannot be read`);
				else if (found.notAfterBase) errors.push(`planted-run proof invalid: commit ${commit} is not after the gate lock startedCommit ${base.slice(0, 7)}`);
				else {
					if (found.stripped.length) errors.push(`planted-run proof invalid: planted test(s) removed, renamed, or stripped of // planted: tags before ${commit}: ${found.stripped.join(', ')}`);
					if (found.names.length) {
						const v = verifyPlanted(found.names, planted.rows);
						if (!v.ok) errors.push(`planted-run proof invalid: ${v.reason}`);
					}
				}
			}
		}
	}
	if (errors.length) {
		const deny = hold.mode === 'enforce' ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Your hand-back's RECORD: block is broken, so the lead cannot count it. Send it again with the record fixed: ${errors.join('; ')}.` } } : null;
		logRow(log, { ...row, errors });
		return deny;
	} else if (lines.length) {
		logRow(log, { ...row, warnings: lines });
	}
	// A hand-back that passes with a red run the disk record backs is kept beside that record; a self-reported one only
	// gets an open-log row that says so.
	if (verified) {
		let kept = { at: row.at, commit: role.commit, source: 'disk', tests: verified };
		if (keys.length && api && typeof api.signProofRow === 'function') kept = api.signProofRow(kept, keys[0]);
		logRow(path.join(common.stdout.trim(), 'kit-handback-reds.jsonl'), kept);
	}
	else if (selfReported) logRow(log, { ...row, selfReported: true, commit: role.commit, tests: selfReported });
	return null;
}

// canary.cjs calls run() from the role files' hand-back hook, so a role's hook table keeps one entry per matcher. Run
// alone, this prints its decision.
if (require.main === module) {
	try {
		const out = run(JSON.parse(fs.readFileSync(0, 'utf8') || '{}'));
		if (out) process.stdout.write(JSON.stringify(out));
	} catch { /* a log that fails never blocks the hand-back */ }
	process.exitCode = 0;
}

module.exports = { run };
