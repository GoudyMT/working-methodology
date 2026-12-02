// The hand-back gate. On SubagentHandback, a message whose RECORD: block fails the record check (kit-tools/handoff.mjs,
// or uses CRLF line endings) is logged to <git common dir>/kit-guard-open.log with the check's errors. A valid record's
// warnings (such as a missing clarity) are logged too. Its hold (holds.json, read through hold-mode.cjs) decides the
// refusal: under enforce a broken record gets the PreToolUse deny shape, so the lead sees it refused; under log, nothing is
// printed and the hand-back reaches the lead; a hold-mode.cjs that will not load reads as enforce. A valid record prints nothing. A message
// with no RECORD: line is not this gate's to log.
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

// The RECORD's role line: the first JSON line after its RECORD: line, or null.
function roleLineOf(message) {
	const lines = message.split(/\r?\n/);
	const at = lines.findIndex((l) => l.trim() === 'RECORD:');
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
const HEX7 = /^[0-9a-f]{7,40}$/;

/**
 * The red runs <common>/kit-red-runs.jsonl records for one commit. A row's commit matches when one is a prefix of the
 * other and both are 7 or more hex characters, so a 6 hex prefix never matches.
 *
 * Args:
 *     common: the git common dir
 *     commit: the hand-back's commit
 *
 * Returns:
 *     { corrupt: true } for a file with a line that is not a JSON object; { rows: null } when there is no file;
 *     else { rows } with the matching rows
 */
function recordedRuns(common, commit) {
	const file = path.join(common, 'kit-red-runs.jsonl');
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

// A red run is required of a tester when the hand-back states one, a record file or a gate lock exists, or the
// environment asks for it.
function redRequired(role, runs, common, cwd) {
	const listed = Array.isArray(role.tests) ? role.tests : [];
	if (Array.isArray(role.redRuns) || listed.some((t) => t && ('redState' in t || 'crashed' in t))) return true;
	if (process.env.KIT_REQUIRE_RED_RUN === '1' || runs.corrupt || runs.rows !== null) return true;
	let top = null;
	try { top = require('./why-rule.cjs').worktreeTop(cwd); } catch { /* an older why rule: the common lock alone */ }
	return [path.join(common, 'kit-gate-lock.json'), ...(top ? [path.join(top, '.kit', 'gate-lock.json'), path.join(top, '.kit', 'kit-gate-lock.json')] : [])].some((f) => fs.existsSync(f));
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
	// The agent's own type counts beside the record's role, so a tester cannot step around the rule by naming another role.
	const tester = [role.role, input.agent_type].some((r) => typeof r === 'string' && TESTER_ROLE.test(r.trim()));
	if (tester) {
		const runs = recordedRuns(common.stdout.trim(), role.commit);
		if (redRequired(role, runs, common.stdout.trim(), cwd)) {
			if (runs.corrupt) errors.push('red-run proof invalid: kit-red-runs.jsonl is corrupt');
			else {
				const v = verifyRedRun(role.tests, runs.rows);
				if (!v.ok) errors.push(`red-run proof invalid: ${v.reason}`);
				// With no record on disk the run is the tester's own word: it passes, and is never filed as verified.
				else if (runs.rows === null) selfReported = v.tests;
				else verified = v.tests;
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
	if (verified) logRow(path.join(common.stdout.trim(), 'kit-handback-reds.jsonl'), { at: row.at, commit: role.commit, source: 'disk', tests: verified });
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
