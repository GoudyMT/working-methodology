#!/usr/bin/env node
// Scores what a seat flagged against past incidents, with clean PRs as the control. It starts no session: it reads the
// incident list and the seat's saved verdicts.
//
// Why by stage: a seat that detects a fault but cannot diagnose or prevent it must not hide behind one total.
// Why the control: a seat that flags everything has perfect recall, and only a clean PR it flags shows it.
// Why fail-closed: a row that cannot be read, an incident with no verdict or a run with no control proves nothing.
//
// Usage: node scripts/eval-incidents.mjs --check --incidents <jsonl> --results <jsonl> --provider P --model M
//        --effort E [--root <dir>] [--json]
// An incident row is { id, stage }; a result row is { id, flagged, control? }.
// Exit: 0 pass, 1 a finding or an unreadable file, 2 bad arguments.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import safeSpawn from '../user/kit-tools/safe-spawn.cjs';
import { isMain } from '../project/.claude/cli.mjs';
import { buildSeatTuple } from '../user/kit-tools/contracts.mjs';

export const STAGES = Object.freeze(['detection', 'diagnosis', 'prevention']);

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VALUE_FLAGS = ['--incidents', '--results', '--provider', '--model', '--effort', '--root'];
const USAGE = 'usage: node scripts/eval-incidents.mjs --check --incidents <jsonl> --results <jsonl> --provider P --model M --effort E [--root <dir>] [--json]';

/** The rows of a JSONL text, each one an object with an id of its own; throws on the first that is not. */
function rows(text, what) {
	const seen = new Set();
	return String(text).split('\n').flatMap((line, i) => {
		if (!line.trim()) return [];
		let row;
		try { row = JSON.parse(line); } catch { throw new Error(`${what} line ${i + 1} is not JSON`); }
		if (!row || typeof row.id !== 'string' || !row.id) throw new Error(`${what} line ${i + 1} has no id`);
		if (seen.has(row.id)) throw new Error(`${what} line ${i + 1} repeats the id ${row.id}`);
		seen.add(row.id);
		return [row];
	});
}

/** The incident list; throws on a bad row. */
export function parseIncidents(text) {
	const out = rows(text, 'incidents');
	const bad = out.find((r) => !STAGES.includes(r.stage));
	if (bad) throw new Error(`incident ${bad.id}: stage ${JSON.stringify(bad.stage)} is not one of ${STAGES.join(', ')}`);
	return out;
}

function parseResults(text) {
	const out = rows(text, 'results');
	const bad = out.find((r) => typeof r.flagged !== 'boolean');
	if (bad) throw new Error(`result ${bad.id} does not say whether it was flagged`);
	return out;
}

const share = (part, whole) => (whole ? part / whole : 0);

/**
 * Recall and precision of one seat's verdicts.
 *
 * Args:
 *     incidents: rows of parseIncidents
 *     results: rows { id, flagged, control? }; a control row is a clean PR
 *
 * Returns:
 *     { ok, recall, precision, controlFp, byStage, faults }; ok needs a verdict for every incident, at least one control,
 *     something flagged and no clean PR flagged
 */
export function evaluateIncidents(incidents, results) {
	const verdicts = new Map(results.map((r) => [r.id, r]));
	const ids = new Set(incidents.map((i) => i.id));
	const caught = (list) => list.filter((i) => verdicts.get(i.id)?.flagged === true && verdicts.get(i.id).control !== true).length;
	const hits = caught(incidents);
	const colliding = results.filter((r) => r.control === true && ids.has(r.id)).map((r) => r.id);
	const controls = results.filter((r) => r.control === true && !ids.has(r.id));
	const controlFp = controls.filter((r) => r.flagged).length;
	// A flag on anything that is neither an incident nor a control is a false alarm too.
	const stray = results.filter((r) => r.control !== true && r.flagged && !ids.has(r.id)).length;
	const byStage = Object.fromEntries(STAGES.map((stage) => {
		const list = incidents.filter((i) => i.stage === stage);
		return [stage, { total: list.length, caught: caught(list), recall: share(caught(list), list.length) }];
	}));
	const zeroStages = STAGES.filter((s) => byStage[s].total > 0 && byStage[s].caught === 0);
	const unjudged = incidents.filter((i) => !verdicts.has(i.id)).map((i) => i.id);
	const faults = [
		!incidents.length && 'there are no incidents to find',
		unjudged.length && `no verdict for ${unjudged.join(', ')}`,
		colliding.length && `control row(s) collide with incident id(s): ${colliding.join(', ')}`,
		!controls.length && 'there is no clean PR as a control',
		controlFp && `${controlFp} clean PR(s) flagged; the control is 0`,
		stray && `${stray} stray false positive(s) outside incidents and controls`,
		incidents.length && !hits && 'no incident was flagged',
		zeroStages.length && `0% recall in stage(s): ${zeroStages.join(', ')}`,
	].filter(Boolean);
	return { ok: !faults.length, recall: share(hits, incidents.length), precision: share(hits, hits + controlFp + stray), controlFp, byStage, faults };
}

/**
 * One check, from its files.
 *
 * Args:
 *     ctx: { root, incidentsFile, resultsFile, seat: { provider, model, reasoningOption } }
 *
 * Returns:
 *     evaluateIncidents' report with the seatTuple; throws when a file cannot be read
 */
export async function runCheck({ root = KIT, incidentsFile, resultsFile, seat }) {
	const report = evaluateIncidents(parseIncidents(fs.readFileSync(incidentsFile, 'utf8')), parseResults(fs.readFileSync(resultsFile, 'utf8')));
	const head = safeSpawn.gitRead(root, ['rev-parse', 'HEAD'], { encoding: 'utf8' });
	const commitSha = head.status === 0 ? head.stdout.trim() : '';
	const seatTuple = buildSeatTuple({ ...seat, commitSha });
	const extra = [
		!commitSha && 'cannot read git HEAD commit SHA',
		!seatTuple.modelFamily && `unknown model family for ${seat?.model || '(missing)'}`,
	].filter(Boolean);
	const faults = [...report.faults, ...extra];
	return { ...report, ok: !faults.length, faults, seatTuple };
}

function parseArgs(argv) {
	const got = {};
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--check' || argv[i] === '--json') got[argv[i]] = true;
		else if (VALUE_FLAGS.includes(argv[i]) && argv[i + 1] && !argv[i + 1].startsWith('--')) got[argv[i]] = argv[++i];
		else return null;
	}
	const need = ['--check', '--incidents', '--results', '--provider', '--model', '--effort'];
	return need.every((f) => got[f]) ? got : null;
}

async function main(argv) {
	const got = parseArgs(argv);
	if (!got) {
		process.stderr.write(`${USAGE}\n`);
		return 2;
	}
	let report;
	try {
		const seat = { provider: got['--provider'], model: got['--model'], reasoningOption: got['--effort'] };
		report = await runCheck({ root: got['--root'] ?? KIT, incidentsFile: got['--incidents'], resultsFile: got['--results'], seat });
	} catch (e) {
		process.stderr.write(`eval-incidents: ${e.message}\n`);
		return 1;
	}
	if (got['--json']) console.log(JSON.stringify(report));
	else {
		for (const f of report.faults) console.log(`FAIL  ${f}`);
		console.log(`eval-incidents: recall ${report.recall.toFixed(2)}, precision ${report.precision.toFixed(2)}, control ${report.controlFp}`);
	}
	return report.ok ? 0 : 1;
}

if (isMain(import.meta.url, process.argv[1])) process.exitCode = await main(process.argv.slice(2));
