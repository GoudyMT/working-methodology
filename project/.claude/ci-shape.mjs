#!/usr/bin/env node
// The CI shape report (K44, 1.36.0; the owner's option A, 2026-11-13). The kit's own scoped CI cannot reach a project
// (a project's repo holds no kit file), so a project gets the shape as a template per stack (_Templates/ci-<stack>.yml)
// and this report of what its workflows lack. On 2026-11-13 AI Essentials ran its whole CI twice per PR push (push
// and pull_request with no branch filter) and cancelled no stale run (workbench results/fast-ci-standard/RESULT.md).
//
// It reads .github/workflows/*.yml and *.yaml line by line (no YAML library: the kit installs none) for:
//   triggers       push and pull_request never both run on a PR branch push (push names its branches)
//   stale runs     a concurrency group with cancel-in-progress
//   one required   a summary job that needs the others and runs always(), so one check can be required
//   scoped PR run  a job-level if on the changed parts, or the stack's own selection (vitest related, --changed,
//                  --findRelatedTests, pytest --testmon); reported as a lever only, never a gap (the lane report
//                  calls for it when the fast lane runs over its budget)
// It reports and never edits, and it never fails a run. Usage (from the project folder):
//   node .claude/ci-shape.mjs [--json]
// Exit 0 reported, 2 it could not run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** A top-level block's lines (its key at column 0 or under on:), as written. */
function block(lines, key, indent) {
	const at = lines.findIndex((l) => new RegExp(`^${' '.repeat(indent)}${key}:`).test(l));
	if (at < 0) return null;
	const out = [lines[at]];
	for (let i = at + 1; i < lines.length; i++) {
		const l = lines[i];
		if (l.trim() && !l.startsWith(' '.repeat(indent + 1)) && !l.trimStart().startsWith('#')) break;
		out.push(l);
	}
	return out;
}

/** The gaps and levers of one workflow file. */
export function shapeOf(source) {
	// A commented-out line is no setting: "# cancel-in-progress: true" must not satisfy the stale-run check.
	const text = source.replace(/\r\n?/g, '\n').split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
	const lines = text.split('\n');
	const gaps = [];
	const levers = [];
	const on = block(lines, 'on', 0) || block(lines, '"on"', 0) || [];
	const onText = on.join('\n');
	// on: [push, pull_request] or on: push / pull_request with no branches under push.
	const inline = /^on:\s*\[([^\]]*)\]/m.exec(onText);
	const hasPush = inline ? /\bpush\b/.test(inline[1]) : /^\s{2}push:/m.test(onText);
	const hasPr = inline ? /\bpull_request\b/.test(inline[1]) : /^\s{2}pull_request:/m.test(onText);
	const push = inline ? null : block(on.slice(1), 'push', 2);
	const pushBranches = push ? /^\s+branches:/m.test(push.join('\n')) : false;
	if (hasPush && hasPr && !pushBranches) gaps.push('triggers: push and pull_request both run on a PR branch push (name main under push: branches)');
	if (!/^concurrency:/m.test(text) || !/cancel-in-progress:\s*(true|\$\{\{)/.test(text)) gaps.push('stale runs: no concurrency group with cancel-in-progress');
	const jobs = text.split(/\n(?=  [A-Za-z0-9_-]+:\s*$)/m);
	const summary = jobs.some((j) => /^\s{4}needs:/m.test(j) && /^\s{4}if:\s*\$?\{?\{?\s*always\(\)/m.test(j));
	if (!summary) gaps.push('one required check: no summary job that needs the others and runs always()');
	if (!/(^\s{4}if:.*(changes|outputs|paths)|vitest related|--changed|--findRelatedTests|--testmon)/m.test(text)) levers.push('scoped PR run: none yet (a job-level if by folder, then the stack\'s own selection); the lane report calls for it');
	if (/^\s{4}paths(-ignore)?:/m.test(onText)) gaps.push('triggers: a workflow path filter can skip the required check; use a job-level if');
	return { gaps, levers };
}

/**
 * Policy-only checks for one workflow: 40-char non-zero commit SHA pin on kit-policy.yml and multiline shell swallows.
 *
 * Args:
 *     source: raw workflow YAML text
 *
 * Returns:
 *     { gaps } containing only policy pin and policy swallow gap descriptions
 */
export function policyShapeOf(source) {
	const kept = String(source || '').replace(/\r\n?/g, '\n').split('\n').filter((l) => !l.trimStart().startsWith('#'));
	// A uses: whose value sits on the next line is the same reference as one on a single line.
	const text = kept.join('\n').replace(/uses:[ \t]*\n[ \t]+/g, 'uses: ');
	const lines = text.split('\n');
	const gaps = [];
	const SHA40 = /^[0-9a-f]{40}$/i;
	const seenPin = new Set();
	for (const m of text.matchAll(/kit-policy\.yml@([^\s'"#]+)/g)) {
		const ref = m[1];
		if ((!SHA40.test(ref) || /^0{40}$/.test(ref)) && !seenPin.has(ref)) {
			seenPin.add(ref);
			gaps.push(`policy pin: kit-policy.yml@${ref} must pin a 40-char non-zero commit SHA`);
		}
	}
	for (const line of lines) {
		if (/\buses:\s*['"]?[^\s'"]*kit-policy\.yml(?:@(?:\s|$|['"#]))?/.test(line) && !/kit-policy\.yml@[^\s'"#]+/.test(line) && !seenPin.has('(unpinned)')) {
			seenPin.add('(unpinned)');
			gaps.push('policy pin: kit-policy.yml must pin a 40-char non-zero commit SHA');
		}
	}
	// An exit counts as a failure only as a literal 1 to 255 (the shell reads 256 as 0; a variable or a sum may be 0).
	const failsOut = (arg) => {
		const raw = String(arg || '').replace(/^(['"])(.*)\1$/, '$2');
		return /^[1-9]\d{0,2}$/.test(raw) && Number(raw) <= 255;
	};
	const joined = text.replace(/\\\n\s*/g, ' ').replace(/(\|\||&&|\|)[ \t]*\n\s*/g, '$1 ');
	for (const line of joined.split('\n')) {
		let swallow = /\|\|\s*(?:true\b|:(?=\s|$|;|&&|\|\||#))/.test(line)
			|| /^\s*(?:-\s*)?continue-on-error:\s*['"]?true['"]?\s*(?:#.*)?$/i.test(line)
			|| /\bset\s+(?:[^#\n]*\s)?\+[a-zA-Z]*e[a-zA-Z]*(?![\w-])/.test(line)
			|| /\bset\s+(?:[^#\n]*\s)?\+o\s+errexit\b/.test(line);
		if (!swallow) {
			for (const m of line.matchAll(/\|\|\s*exit(?=[ \t]*(?:$|[\s;|&)#]))(?:[ \t]+([^\s;|&)#]+))?/g)) {
				if (!failsOut(m[1])) {
					swallow = true;
					break;
				}
			}
		}
		if (!swallow) {
			// || { ...; } and || ( ... ): a true, a colon or an exit that is not a literal failure inside it ends the run quietly.
			for (const g of line.matchAll(/\|\|\s*[({]([^})\n]*)[})]/g)) {
				const inner = g[1];
				const exits = [...inner.matchAll(/(?:^|[;&|(])[ \t]*exit(?=[\s;&|)]|$)(?:[ \t]+([^\s;&|)]+))?/g)];
				if (/(?:^|[;&|(])[ \t]*(?:true|:)(?=[\s;&|)]|$)/.test(inner) || exits.some((x) => !failsOut(x[1]))) {
					swallow = true;
					break;
				}
			}
		}
		if (swallow) {
			gaps.push(`policy swallow: ${line.trim()}`);
		}
	}
	return { gaps };
}

/**
 * Verify branch ruleset settings fail closed for required checks, workflow protection, admin bypass, and owner arming.
 *
 * Args:
 *     ruleset: { strict, workflowProtected, nonAdminBypass, ownerArmRequired, ownerArmed }
 *
 * Returns:
 *     { ok, problems } naming each failing field
 */
export function verifyRulesets(ruleset) {
	if (!ruleset || typeof ruleset !== 'object') {
		return { ok: false, problems: ['ruleset must be an object (strict, workflowProtected, nonAdminBypass, ownerArmed)'] };
	}
	const { strict, workflowProtected, nonAdminBypass, ownerArmRequired, ownerArmed } = ruleset;
	const problems = [];
	if (strict !== true) problems.push('strict must be true');
	if (workflowProtected !== true) problems.push('workflowProtected must be true');
	if (nonAdminBypass !== false) problems.push('nonAdminBypass must be false');
	if (ownerArmRequired !== false && ownerArmed !== true) {
		problems.push(ownerArmRequired === true
			? 'ownerArmed must be true when ownerArmRequired is true'
			: 'ownerArmRequired must be explicitly false when ownerArmed is not true');
	}
	return { ok: problems.length === 0, problems };
}

function main() {
	const folder = path.join(process.cwd(), '.github', 'workflows');
	let files = [];
	try { files = fs.readdirSync(folder).filter((f) => /\.ya?ml$/.test(f)).sort(); } catch { /* none */ }
	const workflows = files.map((f) => {
		const src = fs.readFileSync(path.join(folder, f), 'utf8');
		const shape = shapeOf(src);
		return { file: f, ...shape, gaps: [...shape.gaps, ...policyShapeOf(src).gaps] };
	});
	const gaps = workflows.reduce((n, w) => n + w.gaps.length, 0);
	if (process.argv.includes('--json')) return console.log(JSON.stringify({ workflows, gaps }, null, 2));
	if (!workflows.length) return console.log('CI shape: no workflow in .github/workflows: start from _Templates/ci-<stack>.yml (node or python).');
	console.log(`CI shape: ${gaps} gap(s) in ${workflows.length} workflow(s). Report only; nothing was changed.`);
	for (const w of workflows) {
		for (const g of w.gaps) console.log(`    ${w.file}: MISSING ${g}`);
		for (const l of w.levers) console.log(`    ${w.file}: lever ${l}`);
	}
	return undefined;
}

function isMain() {
	try {
		if (!process.argv[1]) return false;
		return fs.realpathSync.native(fileURLToPath(import.meta.url)) === fs.realpathSync.native(path.resolve(process.argv[1]));
	} catch {
		return false;
	}
}

if (isMain()) {
	try { main(); } catch (e) { console.error(`ci shape: ${e.message}`); process.exitCode = 2; }
}
