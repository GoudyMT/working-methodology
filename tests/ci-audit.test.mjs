// U19 (K381): scripts/ci-audit.mjs reads run and job JSON (--runs <file> --jobs <file> [--pr-target 90]) and prints a table
// plus a last line `ci-audit-json: {...}`; these tests spawn it on the fixtures in tests/fixtures/ci-audit/ and assert on
// that line. A missing script fails each test on the exit-status assertion.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = path.resolve('scripts/ci-audit.mjs');
const FX = path.resolve('tests/fixtures/ci-audit');

function audit(kind, extra = []) {
	return auditRaw(kind, extra).out;
}

function auditRaw(kind, extra = []) {
	const r = spawnSync(process.execPath, [SCRIPT, '--runs', path.join(FX, `runs-${kind}.json`), '--jobs', path.join(FX, `jobs-${kind}.json`), ...extra], { encoding: 'utf8' });
	assert.equal(r.status, 0, `ci-audit exited ${r.status}: ${(r.stderr || '').slice(0, 300)}`);
	const line = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('ci-audit-json: ')).pop();
	assert.ok(line, 'stdout has no ci-audit-json line');
	return { out: JSON.parse(line.slice('ci-audit-json: '.length)), stdout: r.stdout };
}

// why: catches a job's waiting, setup or running time at p50 or p95 coming out wrong (K381 S1)
test('fixture jobs give waiting, setup and running at p50 and p95 per job', () => {
	const { out, stdout } = auditRaw('times');
	// the table prints the pattern lists it used: a setup pattern and a cause pattern
	assert.match(stdout, /checkout/i, 'setup pattern list printed');
	assert.match(stdout, /time budget/i, 'cause pattern list printed');
	const j = out.jobs;
	assert.deepEqual(j['kit-tests'].waiting, { p50: 20, p95: 30 });
	assert.deepEqual(j['kit-tests'].setup, { p50: 6, p95: 7 });
	assert.deepEqual(j['kit-tests'].running, { p50: 80, p95: 100 });
	assert.equal(j['kit-tests'].measured, 3);
	assert.equal(j['kit-tests'].notMeasured, 0);
	assert.deepEqual(j.lint.waiting, { p50: 2, p95: 3 });
	assert.deepEqual(j.lint.setup, { p50: 4, p95: 4 });
	assert.deepEqual(j.lint.running, { p50: 20, p95: 30 });
});

// why: catches the time to the required check measured from the wrong start or end (K381 S2)
test('the time to the required check runs from run start to kit-tests done', () => {
	// run start to kit-tests completed_at: 75, 106, 137 s; lint finishing earlier must not matter
	const t = audit('times');
	assert.deepEqual(t.toRequired, { p50: 106, p95: 137 });
	// merge-path time is the same series, reported against the 90 s PR target
	assert.deepEqual(t.mergePath, { targetS: 90, p50: 106, p95: 137 });
	// the run start is run_started_at (runs 11 and 12 were created long before they started), not created_at
	assert.deepEqual(audit('retry').toRequired, { p50: 30, p95: 30 });
});

// why: catches a run with attempt above 1 missing from the retried list (K381 S3)
test('a run with attempt above 1 is listed', () => {
	const retried = audit('retry').retried.map(String).sort();
	assert.deepEqual(retried, ['11', '12']);
});

// why: catches a job with no steps or no start time counted as 0 seconds (K381 S4)
test('a job with no steps or no start time is counted as not measured, never as 0', () => {
	const j = audit('unmeasured').jobs;
	for (const name of ['a', 'b']) {
		assert.equal(j[name].measured, 1, `${name} measured`);
		assert.equal(j[name].notMeasured, 1, `${name} notMeasured`);
		// one real sample only: a 0 counted in would drag p50 down to 0
		assert.deepEqual(j[name].running, { p50: 60, p95: 60 }, `${name} running`);
		assert.deepEqual(j[name].setup, { p50: 2, p95: 2 }, `${name} setup`);
		assert.deepEqual(j[name].waiting, { p50: 5, p95: 5 }, `${name} waiting`);
	}
});

// why: catches a red run given the wrong cause class or minutes to the next push (K381 CIFP)
test('fixture red runs give the right cause class and the minutes from red to the next push', () => {
	const out = audit('reds');
	const by = Object.fromEntries(out.reds.map((r) => [String(r.run), r]));
	const want = { 31: 'style or record', 32: 'code', 34: 'timing', 35: 'infra', 38: 'owed', 39: 'fails-first', 40: 'CI bug', 41: 'infra',
		42: 'CI bug', // a failed Set up job step is a setup-pattern step
		43: 'infra', // run conclusion timed_out
		44: 'style or record', 45: 'style or record', 46: 'style or record', 47: 'style or record', 48: 'style or record', 49: 'style or record', // secret, build record, scrub, words, link, map
		50: 'style or record', // two failed steps (Check names, then Run tests): the first one decides
	};
	assert.deepEqual(Object.keys(by).sort(), Object.keys(want).sort(), 'only red runs are listed');
	for (const [id, cause] of Object.entries(want)) assert.equal(by[id].cause, cause, `run ${id} cause`);
	assert.equal(by[31].minutesToNextPush, 12);
	assert.equal(by[32].minutesToNextPush, 5);
	// a rerun on the same head_sha is not a next push: 35 goes to run 37 (head F) at 9 min, not run 36
	assert.equal(by[35].minutesToNextPush, 9);
	assert.ok(by[34].minutesToNextPush == null, 'no later push on that branch: no minutes');
	// merge-path time is reported against the PR target: 90 s by default, --pr-target overrides
	assert.equal(out.mergePath.targetS, 90);
	assert.equal(audit('reds', ['--pr-target', '45']).mergePath.targetS, 45);
});

// why: catches ci-audit with control characters before isSetup and a zero-step failed job (U5 sanitized)
test('ci-audit with control characters before isSetup and a zero-step failed job', async () => {
	const fs = await import('node:fs');
	const kitTemp = (await import('../project/.claude/kit-temp.cjs')).default;
	kitTemp.sessionRoot();
	const dir = kitTemp.makeTemp('ci-audit-ctl-');
	const run = (id) => ({ id, head_branch: 'b', head_sha: `s${id}`, status: 'completed', conclusion: 'failure', run_attempt: 1, created_at: '2026-01-01T00:00:00Z', run_started_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:01:00Z' });
	const job = (steps) => ({ name: 'unit-tests', status: 'completed', conclusion: 'failure', created_at: '2026-01-01T00:00:00Z', started_at: '2026-01-01T00:00:05Z', completed_at: '2026-01-01T00:01:00Z', steps });
	const at = { started_at: '2026-01-01T00:00:05Z', completed_at: '2026-01-01T00:00:10Z' };
	fs.writeFileSync(path.join(dir, 'runs.json'), JSON.stringify([run(1), run(2)]));
	fs.writeFileSync(path.join(dir, 'jobs.json'), JSON.stringify({
		1: { jobs: [job([{ name: '\u001b[0mSet up\u0000 job', conclusion: 'failure', ...at }])] },
		2: { jobs: [job([])] },
	}));
	const r = spawnSync(process.execPath, [SCRIPT, '--runs', path.join(dir, 'runs.json'), '--jobs', path.join(dir, 'jobs.json')], { encoding: 'utf8' });
	assert.equal(r.status, 0, (r.stderr || '').slice(0, 300));
	const json = JSON.parse(r.stdout.split(/\r?\n/).filter((l) => l.startsWith('ci-audit-json: ')).pop().slice('ci-audit-json: '.length));
	const by = Object.fromEntries(json.reds.map((x) => [String(x.run), x]));
	assert.equal(by[1].cause, 'CI bug');
	const table = r.stdout.split(/\r?\n/).filter((l) => !l.startsWith('ci-audit-json: '));
	assert.ok(!table.some((l) => /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(l)), 'a control character reached the table');
	assert.equal(by[2].cause, 'infra');
	assert.equal(by[2].failedJob, 'unit-tests');
	assert.ok(table.some((l) => l.startsWith('  run 2  infra  ') && l.includes('no failed step') && l.includes('unit-tests')), `the zero-step table line: ${table.join('\n')}`);
	// Each condition of the zero-step branch, flipped alone: a failed step elsewhere in the run, a cancelled job, and a
	// failed job whose steps all passed. Each flip must leave the zero-step job unnamed.
	const flip = (name, jobsOfRun) => {
		fs.writeFileSync(path.join(dir, `runs-${name}.json`), JSON.stringify([run(1)]));
		fs.writeFileSync(path.join(dir, `jobs-${name}.json`), JSON.stringify({ 1: { jobs: jobsOfRun } }));
		const p = spawnSync(process.execPath, [SCRIPT, '--runs', path.join(dir, `runs-${name}.json`), '--jobs', path.join(dir, `jobs-${name}.json`)], { encoding: 'utf8' });
		assert.equal(p.status, 0, (p.stderr || '').slice(0, 300));
		return { red: JSON.parse(p.stdout.split(/\r?\n/).filter((l) => l.startsWith('ci-audit-json: ')).pop().slice('ci-audit-json: '.length)).reds[0], table: p.stdout };
	};
	const failedStep = { name: 'Every test', conclusion: 'failure', ...at };
	const elsewhere = flip('elsewhere', [job([]), { ...job([failedStep]), name: 'lanes' }]);
	assert.equal(elsewhere.red.failedJob, null, 'condition 1 flipped (a failed step elsewhere in the run): the zero-step job must not be named');
	assert.equal(elsewhere.red.failedStep, 'Every test');
	assert.ok(!elsewhere.table.includes('no failed step (job'), 'condition 1 flipped: the zero-step table text printed for a run with a failed step');
	const cancelled = flip('cancelled', [{ ...job([]), conclusion: 'cancelled' }]);
	assert.equal(cancelled.red.failedJob, null, 'condition 2 flipped (the job is cancelled, not failed): a cancelled job with no steps must not be named');
	const passedSteps = flip('passed', [job([{ name: 'Every test', conclusion: 'success', ...at }])]);
	assert.equal(passedSteps.red.failedJob, null, 'condition 3 flipped (the job has steps): a failed job whose steps all passed must not be named');
	assert.equal(passedSteps.red.failedStep, null, 'condition 3 flipped: a run with no failed step must read as no failed step');
});

// why: catches ci-audit with a control character in a job name and a null step entry (U5 the)
test('ci-audit with a control character in a job name and a null step entry', async () => {
	const fs = await import('node:fs');
	const kitTemp = (await import('../project/.claude/kit-temp.cjs')).default;
	kitTemp.sessionRoot();
	const dir = kitTemp.makeTemp('ci-audit-null-');
	fs.writeFileSync(path.join(dir, 'runs.json'), JSON.stringify([{ id: 1, head_branch: 'b', head_sha: 's1', status: 'completed', conclusion: 'success', run_attempt: 1, created_at: '2026-01-01T00:00:00Z', run_started_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:01:00Z' }]));
	fs.writeFileSync(path.join(dir, 'jobs.json'), JSON.stringify({ 1: { jobs: [{ name: `lint\u001b[31m${String.fromCharCode(0x85)}`, status: 'completed', conclusion: 'success', created_at: '2026-01-01T00:00:00Z', started_at: '2026-01-01T00:00:05Z', completed_at: '2026-01-01T00:01:00Z', steps: [null, { name: 'Checkout', conclusion: 'success', started_at: '2026-01-01T00:00:05Z', completed_at: '2026-01-01T00:00:10Z' }] }] } }));
	const r = spawnSync(process.execPath, [SCRIPT, '--runs', path.join(dir, 'runs.json'), '--jobs', path.join(dir, 'jobs.json')], { encoding: 'utf8' });
	assert.equal(r.status, 0, (r.stderr || '').slice(0, 300));
	assert.ok(!r.stdout.split(/\r?\n/).some((l) => l.includes('\u001b')), 'an ESC byte reached the stdout table');
	const json = JSON.parse(r.stdout.split(/\r?\n/).filter((l) => l.startsWith('ci-audit-json: ')).pop().slice('ci-audit-json: '.length));
	assert.deepEqual(Object.keys(json.jobs), ['lint'], 'the whole ANSI sequence is stripped from a job name');
});
