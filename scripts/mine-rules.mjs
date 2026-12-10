#!/usr/bin/env node
// Looks for a rule worth writing in the findings of the last 50 merged PRs. It proposes; it changes no rule, no guard
// and no file, and it starts no session: a proposal is the owner's to lock after the disprovers have tried it.
//
// Why a time split: the newest 15 PRs are held out from the search, so a proposal cannot be picked for fitting the very
// findings that later judge it.
// Why a rollup row is skipped: it sums rows already counted.
// Why a rejected idea is filtered: an answered question is not asked again.
// Why fail-closed: a corrupt list read as empty would bring back every rejected idea.
//
// Usage: node scripts/mine-rules.mjs --findings <jsonl> [--prs <jsonl>] [--rejected <jsonl>] [--root <dir>]
//        [--provider P --model M --effort E] [--json]
// A finding row is { id, pr, rule?, category?, rollup?, kind? }; a PR row is { number, mergedAt }.
// Exit: 0 mined, 1 an unreadable or inconsistent input, 2 bad arguments.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../project/.claude/cli.mjs';
import { buildSeatTuple } from '../user/kit-tools/contracts.mjs';

// One small model of each of three families tries to disprove a proposal.
export const DISPROVER_MODELS = Object.freeze(['claude-haiku-5-5', 'gemini-3.8-flash', 'grok-4.5']);
export const DISCOVERY_LIMIT = 35;
export const HELDOUT_LIMIT = 15;

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN_OCCURRENCES = 2;
const REJECTED = ['docs', 'evals', 'rejected-ideas.jsonl'];
const VALUE_FLAGS = ['--findings', '--prs', '--rejected', '--root', '--provider', '--model', '--effort'];
const USAGE = 'usage: node scripts/mine-rules.mjs --findings <jsonl> [--prs <jsonl>] [--rejected <jsonl>] [--root <dir>] [--provider P --model M --effort E] [--json]';

function rows(text, what, isGood) {
	return String(text).split('\n').flatMap((line, i) => {
		if (!line.trim()) return [];
		let row;
		try { row = JSON.parse(line); } catch { throw new Error(`${what} line ${i + 1} is not JSON`); }
		if (!row || !isGood(row)) throw new Error(`${what} line ${i + 1} lacks a field it needs`);
		return [row];
	});
}

const named = (v) => typeof v === 'string' && v.length > 0;

/** The rejected ideas; throws on a bad row. */
export function parseRejected(text) {
	return rows(text, 'rejected ideas', (r) => named(r.id) && named(r.title));
}

/** The model the mine-rules step runs on, from kit.config.json; throws when it names none. */
export function configuredModel(root = KIT) {
	const config = JSON.parse(fs.readFileSync(path.join(root, 'kit.config.json'), 'utf8'));
	const model = config?.steps?.['mine-rules']?.model;
	if (!named(model)) throw new Error('kit.config.json names no model for the mine-rules step');
	return model;
}

/** The newest PRs by merge time: the last HELDOUT_LIMIT held out, up to DISCOVERY_LIMIT before them to search. */
export function splitCorpus(prs) {
	const sorted = [...prs].sort((a, b) => String(a.mergedAt).localeCompare(String(b.mergedAt)) || a.number - b.number);
	const recent = sorted.slice(-(DISCOVERY_LIMIT + HELDOUT_LIMIT));
	return { discovery: recent.slice(0, -HELDOUT_LIMIT), heldout: recent.slice(-HELDOUT_LIMIT) };
}

/**
 * Rule proposals from findings.
 *
 * Args:
 *     ctx: { prs, findings, rejected, root, seat: { provider, model, reasoningOption } }
 *
 * Returns:
 *     { ok, proposals: [{ key, discoveryHits, heldoutHits, findings }], discoveryCount, heldoutCount, skippedRollups,
 *       rejectedFiltered, configuredModel, disprovers, seatTuple }, the same for the same rows in any order
 */
export async function mineProposals({ prs, findings, rejected, root = KIT, seat }) {
	const model = configuredModel(root);
	const { discovery, heldout } = splitCorpus(prs);
	const searched = new Set(discovery.map((p) => p.number));
	const held = new Set(heldout.map((p) => p.number));
	const found = new Map();
	let skippedRollups = 0;
	for (const row of findings) {
		if (row.rollup === true || row.kind === 'rollup') {
			skippedRollups++;
			continue;
		}
		const key = row.rule || row.category || 'unassigned';
		if (!found.has(key)) found.set(key, { discovery: new Set(), heldout: new Set() });
		if (searched.has(row.pr)) found.get(key).discovery.add(row.id);
		if (held.has(row.pr)) found.get(key).heldout.add(row.id);
	}
	const answered = new Set(rejected.flatMap((r) => [r.id, r.title]));
	const repeated = [...found.keys()].sort().filter((key) => found.get(key).discovery.size >= MIN_OCCURRENCES);
	const proposals = repeated.filter((key) => !answered.has(key)).map((key) => ({
		key,
		discoveryHits: found.get(key).discovery.size,
		heldoutHits: found.get(key).heldout.size,
		findings: [...found.get(key).discovery].sort(),
	}));
	return {
		ok: true,
		proposals,
		discoveryCount: discovery.length,
		heldoutCount: heldout.length,
		skippedRollups,
		rejectedFiltered: repeated.length - proposals.length,
		configuredModel: model,
		disprovers: DISPROVER_MODELS,
		seatTuple: buildSeatTuple({ ...seat, commitSha: '' }),
	};
}

function parseArgs(argv) {
	const got = {};
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--json') got[argv[i]] = true;
		else if (VALUE_FLAGS.includes(argv[i]) && argv[i + 1] && !argv[i + 1].startsWith('--')) got[argv[i]] = argv[++i];
		else return null;
	}
	return got['--findings'] ? got : null;
}

async function main(argv) {
	const got = parseArgs(argv);
	if (!got) {
		process.stderr.write(`${USAGE}\n`);
		return 2;
	}
	let report;
	try {
		const root = got['--root'] ?? KIT;
		const read = (file) => fs.readFileSync(file, 'utf8');
		const findings = rows(read(got['--findings']), 'findings', (r) => named(r.id) && Number.isInteger(r.pr));
		const prs = got['--prs'] ? rows(read(got['--prs']), 'PRs', (r) => Number.isInteger(r.number) && named(r.mergedAt)) : [];
		// With no PR list every finding falls outside the corpus, and "no proposals" would read as a clean result.
		if (findings.length && !prs.length) throw new Error('there are findings and no PRs to place them in: pass --prs');
		const rejected = parseRejected(read(got['--rejected'] ?? path.join(root, ...REJECTED)));
		const model = got['--model'] ?? configuredModel(root);
		const seat = { provider: got['--provider'], model, reasoningOption: got['--effort'] };
		report = await mineProposals({ prs, findings, rejected, root, seat });
	} catch (e) {
		process.stderr.write(`mine-rules: ${e.message}\n`);
		return 1;
	}
	if (got['--json']) console.log(JSON.stringify(report));
	else {
		for (const p of report.proposals) console.log(`PROPOSAL  ${p.key}: ${p.discoveryHits} in the search, ${p.heldoutHits} held out`);
		console.log(`mine-rules: ${report.proposals.length} proposal(s); no model ran and no rule changed`);
	}
	return 0;
}

if (isMain(import.meta.url, process.argv[1])) process.exitCode = await main(process.argv.slice(2));
