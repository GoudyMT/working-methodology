// The grounding check (E18, build 20; the owner 2026-11-04: "never just item codes to pick from"). The 60-second
// overview has been a template and rule text since 1.19.0 and scored 0 of 4 as prose, so it is held here, on the one
// place every decision reaches the owner: the choice pop-up (AskUserQuestion).
//   - an option label that is mostly item codes (K150, TC3, R1-2) is held: a label names the choice in plain words;
//   - a sentence of a question or an option that names an item code with fewer than six plain words beside it is held;
//   - a plan file the question names (.../plans/<name>.md) must open with an "## Overview" section of three lines (what
//     we are looking at, what was found or measured, what is being decided), the build-start overview.
// The refusal goes back to Claude, who rewrites the pop-up; the owner never sees a held one. What it cannot see: a
// chat message (no hook reads one), and whether the plain words are true. A pop-up it cannot read passes.
const fs = require('fs');
const path = require('path');

const CODE_SHAPE = /\b[A-Z]{1,4}\d{1,3}[a-z]?(?:-\d+)?\b/g;
// Names of things that look like item codes and are not (the build 20 sweep): hashes, models, chips, encodings, clouds.
const NOT_CODES = /^(SHA\d+|MD5|GPT\d+[a-z]?|[AHVB]\d00|ARM\d+|X86|S3|EC2|UTF\d+|IPV[46]|MP[34]|HTTP\d|TLS\d|K8S)$/i;
const codesIn = (s) => (String(s || '').match(CODE_SHAPE) || []).filter((c) => !NOT_CODES.test(c));
const words = (s) => String(s || '').split(/\s+/).map((w) => w.replace(/^[^\w$]+|[^\w%]+$/g, '')).filter(Boolean);
const plain = (s) => { const codes = new Set(codesIn(s)); return words(s).filter((w) => !codes.has(w)); };
const sentences = (s) => String(s || '').split(/(?<=[.!?])\s+|\n+/).filter((x) => x.trim());

/** Whether a plan file opens with an Overview section of at least three lines before its next heading. */
function overview(file) {
	const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
	const at = lines.findIndex((l) => /^## Overview\s*$/.test(l));
	if (at < 0 || at > 40) return false;
	const body = [];
	for (const l of lines.slice(at + 1)) { if (/^#{1,6} /.test(l)) break; if (l.trim()) body.push(l); }
	return body.length >= 3;
}

const EVIDENCE_RE = /(?:\b[0-9a-f]{7,40}\b|(?:[\w.-]+\/)*[\w.-]+\.[a-z0-9]{1,5}:\d+|`[^`\n]*(?:\s|\/)[^`\n]*`|\b\d+\s*(?:of|\/)\s*\d+\b|\b\d+(?:\.\d+)?%|\b\d+\s+(?:tests?|runs?|cases?|checks?|files?|ms|s|bytes?|B|errors?|warnings?|issues?|findings?)\b)/i;
const RISK_ACCEPT = /\b(?:accept\b[^.]*\brisk|waiv(?:e|ing)\b|ship\s+(?:now\b|anyway\b|as[- ]is\b|with(?:out)?\b)|bypass\b|skip\b[^.]*\b(?:gate|check|fix|test|review)s?\b|proceed\s+(?:anyway|without)\b|ignore\b[^.]*\b(?:finding|risk|gate|check|warning)s?\b)/i;

/**
 * K263: check one AskUserQuestion option list for misplaced or ungrounded risk-accepting choices.
 *
 * Returns problem descriptors when a risk-accepting option appears first, carries
 * Recommended, or lacks verifiable evidence (commit sha, runnable command, file:line, or count).
 */
function riskAcceptProblems(q) {
	const out = [];
	const opts = (q && q.options) || [];
	opts.forEach((opt, idx) => {
		const label = String((opt && opt.label) || '');
		const desc = String((opt && opt.description) || '');
		if (!RISK_ACCEPT.test(label)) return;
		if (idx === 0) out.push({ kind: 'risk', text: 'offers a risk-accepting choice as option 1' });
		if (/\brecommended\b/i.test(label)) out.push({ kind: 'risk', text: 'marks a risk-accepting choice Recommended' });
		if (!EVIDENCE_RE.test(desc)) out.push({ kind: 'risk', text: 'offers a risk-accepting choice with no verifiable evidence (commit sha, command, file:line, or count)' });
	});
	return out;
}

function problemsOf(input) {
	const out = [];
	for (const q of (input.tool_input && input.tool_input.questions) || []) {
		// A header is the pop-up's first words to the owner: a bare item code there says nothing.
		const head = codesIn(q.header);
		if (head.length && head.length * 2 >= words(q.header).length) out.push({ kind: 'code', text: `the header "${String(q.header).slice(0, 40)}" is the item code ${head[0]}; name it in plain words` });
		for (const o of q.options || []) {
			const codes = codesIn(o.label);
			if (codes.length && codes.length * 2 >= words(o.label).length) out.push({ kind: 'code', text: `the option "${String(o.label).slice(0, 40)}" is item codes; name it in plain words` });
		}
		for (const text of [q.question, ...(q.options || []).map((o) => o.description)]) {
			for (const s of sentences(text)) {
				const codes = codesIn(s);
				if (codes.length && plain(s).length < 6) out.push({ kind: 'code', text: `"${codes[0]}" in "${s.trim().slice(0, 60)}" has no plain words beside it` });
			}
		}
		out.push(...riskAcceptProblems(q));
		// Only a plan inside the project is read: a path elsewhere (a share named \\host\x, another drive, a link out of
		// the project) is never opened (the commit security review: a pop-up's text must not make the hook open a network
		// path). The pattern is bounded, so a long question costs no backtracking (the build 20 sweep).
		const root = path.resolve(String(input.cwd || process.cwd()));
		for (const m of String(q.question || '').slice(0, 4000).matchAll(/[\w./\\:-]{0,200}plans[\\/][\w.-]{1,120}\.md/g)) {
			if (/^([\\/]{2}|[A-Za-z]:|[\\/])/.test(m[0])) continue;
			const file = path.resolve(root, m[0]);
			const rel = path.relative(root, file);
			if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(file)) continue;
			const real = path.relative(fs.realpathSync(root), fs.realpathSync(file));
			if (real.startsWith('..') || path.isAbsolute(real)) continue;
			if (!overview(file)) out.push({ kind: 'plan', text: `the plan ${m[0]} has no "## Overview" of three lines at its top` });
		}
	}
	return out;
}

function check(input) {
	if (!input || input.tool_name !== 'AskUserQuestion') return null;
	let found = [];
	try { found = problemsOf(input); } catch { return null; }
	if (!found.length) return null;
	// Each kind names its own fix (the build 20 sweep: a plan with no overview is fixed in the plan file, not the pop-up).
	const fix = [];
	if (found.some((f) => f.kind === 'code')) fix.push('Open the pop-up with the 60-second overview (what we are looking at, what was found or measured, what is being decided; _Templates/_Ask Formats.md) and give each item code a plain sentence');
	if (found.some((f) => f.kind === 'plan')) fix.push('Add a "## Overview" of three lines (what we are looking at, what was found, what is being decided) at the top of the plan file');
	if (found.some((f) => f.kind === 'risk')) fix.push('Put fix options before any risk-accepting option, never mark a risk-accepting option Recommended, and bring checkable evidence (commit sha, runnable command, file:line, or count)');
	return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Held: this pop-up ${found.slice(0, 3).map((f) => f.text).join('; ')}. ${fix.join('. ')}, then ask again.` } };
}

module.exports = { check, riskAcceptProblems, EVIDENCE_RE };
