// The project's agent confirmation phrase (rule:agent-canary), for the audits that keep it out of outward text.
// It lives on one line of the rules every brief carries, in the file the rule index names for
// rule:swarm-contract (else standards/agent-teams.md); this reads it from the main checkout, so a worktree
// finds it. The canary hook reads it the same way.
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import safeSpawn from './safe-spawn.cjs';

// Letters and digits only (any script), space-padded: markdown or hyphens inside the phrase still match, a longer word does not.
const words = (s) => ` ${String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

// A program the repo's own git config names (core.fsmonitor, an external diff, a textconv) never runs here: the guard
// runs these audits inside a hook (the K61 sweep). git starts from node's own folder, never the repo (build 23).
// Nothing is fetched either: a partial clone fetches a missing object through a transport the config names.
const GIT_SAFE = ['-c', 'core.fsmonitor=false', '-c', 'diff.external=', '-c', 'protocol.allow=never',
	...['ext', 'file', 'ssh', 'git', 'http', 'https'].flatMap((p) => ['-c', `protocol.${p}.allow=never`])];
const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };

// Restrict sweep record file reads strictly to a regular, non-symlink file inside <commonDir>/kit-sweep-*.
function sweepFile(commonDir, raw) {
	if (typeof raw !== 'string' || !raw.trim()) return null;
	try {
		const commonReal = realpathSync.native(commonDir);
		const target = path.resolve(commonDir, raw);
		const targetReal = realpathSync.native(target);
		const rel = path.relative(commonReal, targetReal);
		if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
		const parts = rel.split(path.sep);
		if (parts.length < 2 || !parts[0].startsWith('kit-sweep-')) return null;
		const st = lstatSync(target);
		if (!st.isFile() || st.isSymbolicLink()) return null;
		return targetReal;
	} catch {
		return null;
	}
}

export function canaryPhrases(cwd = process.cwd(), base = process.env.PR_BASE) {
	const common = safeSpawn.tool('git', ['-C', cwd, ...GIT_SAFE, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', env: GIT_ENV });
	if (common.status !== 0) return [];
	const commonDir = common.stdout.trim();
	const root = path.dirname(commonDir);
	const phrases = [];
	const seen = new Set();
	const add = (p) => {
		if (typeof p !== 'string') return;
		const norm = words(p);
		if (!norm.trim() || seen.has(norm)) return;
		seen.add(norm);
		phrases.push(p);
	};
	// Steps 1 and 2: a sweep record for this HEAD. A record of another HEAD is ignored. A PR base skips the record.
	if (!base) {
		try {
			const rec = JSON.parse(readFileSync(path.join(commonDir, 'kit-sweep-rules.json'), 'utf8'));
			const head = safeSpawn.tool('git', ['-C', cwd, ...GIT_SAFE, 'rev-parse', 'HEAD'], { encoding: 'utf8', env: GIT_ENV });
			if (rec && head.status === 0 && rec.head === head.stdout.trim()) {
				if (typeof rec.phrase === 'string') add(rec.phrase);
				const sf = sweepFile(commonDir, rec.file);
				if (sf) {
					const hit = readFileSync(sf, 'utf8').match(/^\s*Confirmation phrase: .* with: (.+?)\s*$/m);
					if (hit) add(hit[1]);
				}
			}
		} catch { /* no sweep record: read the main checkout */ }
	}
	// Judging a PR (PR_BASE set, in CI and by the merge gate), the phrase is read from the base: a branch that edits
	// its rules cannot change the phrase its own body is checked against.
	const read = base
		? (rel) => { const r = safeSpawn.tool('git', ['-C', cwd, ...GIT_SAFE, 'show', `${base}:${rel}`], { encoding: 'utf8', env: GIT_ENV }); return r.status === 0 ? r.stdout : null; }
		: (rel) => (existsSync(path.join(root, rel)) ? readFileSync(path.join(root, rel), 'utf8') : null);
	let file = 'standards/agent-teams.md';
	// An older index holds both rows, and a custom adapter file is named on its own row, so that row wins.
	const index = read('standards/INDEX.md') || '';
	const row = index.match(/^\|\s*agent-team-adapter\s*\|[^|\n]*\|\s*`([^`]+)`/m) || index.match(/^\|\s*swarm-contract\s*\|[^|\n]*\|\s*`([^`]+)`/m);
	if (row) file = row[1];
	const m = (read(file) || '').match(/^\s*Confirmation phrase: .* with: (.+?)\s*$/m);
	if (m) add(m[1]);
	return phrases;
}

export function canaryPhrase(cwd = process.cwd(), base = process.env.PR_BASE) {
	return canaryPhrases(cwd, base)[0] || null;
}

/** True when the text carries any active confirmation phrase, in any case, spacing or markdown. */
export function carriesPhrase(text, cwd, base) {
	const hay = words(text);
	return canaryPhrases(cwd, base).some((p) => hay.includes(words(p)));
}
