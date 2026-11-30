'use strict';
// How both guards (guard-delete.cjs, guard-outward.cjs) read a command, in one place (M27): a spelling read right
// here is read right by both. It reads the text the way its shell will, then splits it into commands and words;
// each guard matches its own rules on the result. A value built at run time stays unread.
const BACKSLASH = String.fromCharCode(92);
const BACKTICK = String.fromCharCode(96);
const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);
// The longest a brace expansion may grow: groups side by side multiply (x{a,b}{c,d} is four words).
const MAX_PLAIN = 100000;
// The most brace groups read; past it the rest asks. Far more than any real command holds.
const MAX_GROUPS = 500;
// < and > start a redirection, read inside a command (its target is marked), not a break between commands.
const SEGMENT_BREAKS = new Set([';', '|', '&', '(', ')', '{', '}', LF]);

// Characters a shell reads like ASCII ones: curly quotes, Unicode dashes and spaces.
function normalize(text) {
	let out = '';
	for (const ch of text) {
		const c = ch.codePointAt(0);
		if (c >= 0x2018 && c <= 0x201b) out += "'";
		else if (c >= 0x201c && c <= 0x201e) out += '"';
		else if (c >= 0x2013 && c <= 0x2015) out += '-';
		else if (c === 0xa0 || c === 0x85 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff) out += ' ';
		else out += ch;
	}
	return out;
}

// A command the way its shell will read it: escapes, carets, empty expansions and braces gone. Each guard reads this
// beside the text as written, so one rule covers every spelling these make. Values built at run time stay unread.
function plainText(text, tool) {
	let s = normalize(text).replace(/[\\`^]\r?\n/g, '');
	s = s.replace(/`(?=\S)/g, '');
	if (!/powershell/i.test(String(tool))) s = s.split(/(\s+)/).map((w) => (/^["']?[A-Za-z]:\\/.test(w) ? w : w.replace(/\\(?!\\)/g, ''))).join('');
	if (/\bcmd\b/i.test(s)) s = s.replace(/\^(?=[\w.-])/g, '');
	s = s.replace(/\$\(\s*\)|\$\{\s*\}|\$""|\$''/g, '').replace(/\$(?=['"])/g, '').replace(/(?<=\S)(?:''|"")(?=\S)/g, '');
	if (/powershell/i.test(String(tool))) return s;
	// A group's prefix is read whole (it starts after a space, a brace, a quote or the text's start): a prefix that may
	// start anywhere made each read scan a long run of signs again from every place in it (the 1.23.0 sweep).
	// K241 (build 23a): the suffix runs on over later groups, so groups side by side multiply as bash reads them
	// ({.,x}{claude,y} is .claude .y xclaude xy); inside an outer group it stops at that group's brace (side below).
	const brace = /(?<![^\s{}'"])([^\s{}'"]*)\{([^\s{}]*,[^\s{}]*)\}([^\s'"]*)/;
	// A sequence group ({r..r}m, {1..3}, {a..e..2}) is a brace expansion too (the 1.23.0 sweep).
	const sequence = /(?<![^\s{}'"])([^\s{}'"]*)\{([A-Za-z]|-?\d+)\.\.([A-Za-z]|-?\d+)(?:\.\.(-?\d+))?\}([^\s'"]*)/;
	// Every group is expanded: a fixed count let decoy groups hide a later one (the 1.23.0 mutation check, M27). Each
	// pass removes one group, so it ends; the size cap stops a nested blow-up, and what is left asks (below).
	// Each pass scans the whole text, so the passes are bounded too: a hook that runs past its timeout blocks.
	// A group inside another one ({push,{origin,main}}) adds its words to the outer group, as bash reads it, so the
	// outer group is read on a later pass.
	const inGroup = (offset) => {
		const before = s.slice(Math.max(s.lastIndexOf(' ', offset), s.lastIndexOf(LF, offset), s.lastIndexOf('\t', offset)) + 1, offset);
		return before.split('{').length > before.split('}').length;
	};
	// Inside an outer group, the prefix and suffix stop at that group's commas: {push,{origin,main}} is push origin main.
	const wrap = (items, a, c, offset) => {
		if (!inGroup(offset)) return items.map((x) => a + x + c).join(' ');
		const i = a.lastIndexOf(',') + 1;
		const j = c.includes(',') ? c.indexOf(',') : c.length;
		return a.slice(0, i) + items.map((x) => a.slice(i) + x + c.slice(0, j)).join(',') + c.slice(j);
	};
	// K241 (build 23a): bash leaves a group with no comma and no sequence as text ({x}, {}, ${P}), and the group around
	// one still expands ({{x},de} is {x} de). Such text groups are set aside first, innermost out, as two signs no shell
	// text holds, so the groups around them read as plain groups; they are put back after.
	const OPEN = '\u0001';
	const CLOSE = '\u0002';
	const textGroup = /\{([^\s{},]*)\}/g;
	const isSeq = (b) => /^([A-Za-z]|-?\d+)\.\.([A-Za-z]|-?\d+)(\.\.-?\d+)?$/.test(b);
	if (!s.includes(OPEN) && !s.includes(CLOSE)) {
		for (let pass = 0; pass < MAX_GROUPS; pass++) {
			const next = s.replace(textGroup, (m, b) => (isSeq(b) ? m : OPEN + b + CLOSE));
			if (next === s) break;
			s = next;
		}
	}
	// Inside an outer group the suffix stops at the first brace; the rest of the text is left as it was.
	const side = (items, a, c, offset) => {
		if (!inGroup(offset)) return wrap(items, a, c, offset);
		const k = c.search(/[{}]/);
		return k < 0 ? wrap(items, a, c, offset) : wrap(items, a, c.slice(0, k), offset) + c.slice(k);
	};
	for (let pass = 0; pass < MAX_GROUPS && (brace.test(s) || sequence.test(s)) && s.length < MAX_PLAIN; pass++) {
		// The leftmost group first, of either kind, so a group's suffix carries the groups after it ({a,b}{1..2}).
		const atSeq = s.search(sequence);
		const atBrace = s.search(brace);
		if (atSeq >= 0 && (atBrace < 0 || atSeq < atBrace)) {
			s = s.replace(sequence, (m, a, from, to, step, c, offset) => {
				const items = seqItems(from, to, step);
				return items ? side(items, a, c, offset) : m.replace('..', '\u0000');
			});
		} else s = s.replace(brace, (m, a, b, c, offset) => side(b.split(','), a, c, offset));
	}
	// Past the cap the rest is unread: a word the guards always ask on stands in for it.
	if (brace.test(s) || sequence.test(s) || s.includes('\u0000')) s = s.split('\u0000').join('..') + ' ; git push ; rm -rf /';
	return s.split(OPEN).join('{').split(CLOSE).join('}');
}

// The words of a sequence group, or null when it is not one bash expands or holds too many to read.
function seqItems(from, to, step) {
	const letters = /^[A-Za-z]$/.test(from);
	if (letters !== /^[A-Za-z]$/.test(to)) return null;
	const a = letters ? from.charCodeAt(0) : Number(from);
	const b = letters ? to.charCodeAt(0) : Number(to);
	const by = Math.abs(Number(step || 1)) || 1;
	if (Math.abs(b - a) / by > MAX_GROUPS) return null;
	const out = [];
	for (let x = a; a <= b ? x <= b : x >= b; x += a <= b ? by : -by) out.push(letters ? String.fromCharCode(x) : String(x));
	return out;
}

// The text with PowerShell block comments (<# ... #>) and line comments (a # that starts a word, to the line's
// end) cut out.
function withoutComments(text) {
	return text.replace(/<#[\s\S]*?(#>|$)/g, ' ').replace(/(^|[\s;|&(){}])#[^\n]*/g, '$1');
}

// Line continuations (PowerShell backtick, bash backslash) join one command across lines.
function joinContinuations(text) {
	let out = text;
	for (const mark of [BACKTICK, BACKSLASH]) {
		out = out.split(mark + CR + LF).join(' ').split(mark + LF).join(' ');
	}
	return out;
}

// Splits text into commands (at ; | & ( ) { } < > and newlines) and each command into words, keeping quoted
// text in one word. Quote characters are dropped; a word that held quoted text is marked, so its content can be
// read again as a nested command. Each command keeps the break that ended it, so a pipeline can be followed back.
function tokenize(text) {
	const segments = [];
	let segment = [];
	let current = '';
	let inWord = false;
	let quoted = false;
	let quote = '';
	// How much of the word came before its first quote: cmd reads cd"C:\x" as cd C:\x.
	let lead = -1;
	// The word after < or > is a redirection's file, not one of the command's own words.
	let redirect = false;
	const endWord = () => {
		if (inWord) {
			segment.push({ value: current, quoted, redirect, lead });
			redirect = false;
		}
		current = '';
		inWord = false;
		quoted = false;
		lead = -1;
	};
	const endSegment = (end) => {
		endWord();
		redirect = false;
		const last = segments[segments.length - 1];
		if (segment.length > 0) {
			segment.end = end;
			segment.opens = end === '{' ? 1 : 0;
			segment.closes = end === '}' ? 1 : 0;
			segment.endsGroup = end === ')';
			segments.push(segment);
		} else if (last) {
			// && and || are kept as one break; a pipe followed by a line break still feeds the next line.
			if ((end === '&' || end === '|') && last.end === end) last.end = end + end;
			// |& pipes both streams, so it stays a pipe.
			else if (end === '&' && last.end === '|') last.end = '|&';
			else if (!(['|', '||', '&&'].includes(last.end) && end === LF)) last.end = end;
			if (end === '{') last.opens++;
			if (end === '}') last.closes++;
			if (end === ')') last.endsGroup = true;
		}
		segment = [];
	};
	const chars = [...text];
	for (let c = 0; c < chars.length; c++) {
		const ch = chars[c];
		if (quote) {
			if (ch === quote) quote = '';
			else current += ch;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			if (!quoted) lead = current.length;
			quoted = true;
			inWord = true;
		} else if ((ch === '&' || ch === '|') && redirect && !inWord && /[<>]/.test(chars[c - 1])) {
			// 2>&1, >&2 and >| are one redirection, not a break.
			continue;
		} else if (ch === '&' && chars[c + 1] === '>') {
			// &> sends both streams to a file.
			continue;
		} else if (SEGMENT_BREAKS.has(ch)) {
			endSegment(ch);
		} else if (ch === '<' || ch === '>') {
			// A stream number glued to the redirection (2>) is part of it, not a word. PowerShell's *> keeps its *, which
			// bash reads as a wildcard target.
			if (inWord && !quoted && /^\d+$/.test(current)) inWord = false;
			endWord();
			redirect = true;
		} else if (ch.charCodeAt(0) <= 32 || ch === ',') {
			endWord();
		} else {
			current += ch;
			inWord = true;
		}
	}
	endSegment('');
	return segments;
}

// The shared reader's second reading (T16b, design B2, the owner's lock 2026-11-12): the same command with each
// spelling of a fact the guards rule on written one way, so the kind of a hold comes from the fact and not from the
// spelling (K1, the 1.27.0 sweep). Each guard reads this beside the text as written and keeps the stricter answer, so
// this reading can only add a hold, never lift one (the plan check's P1 and P5).
//   - a path to git or gh, quoted or not, with any Windows suffix or trailing dot: the bare name
//   - a variable added to (GIT_DIR+=x), or set through PowerShell's Env: drive, $env:, New-Item or the .NET setter:
//     a plain NAME=value
//   - every way of starting a program with the environment cleared or the markers unset: env -i
function canonical(text, tool = '') {
	let s = String(text);
	if (!/powershell/i.test(String(tool))) {
		s = s.replace(/"((?:[^"\\]|\\.)*)"/g, (m, inner) => (inner.includes('\\"') ? '"' + inner.replace(/\\(["\\])/g, (_, ch) => (ch === '"' ? "''" : '\\\\')) + '"' : m));
	}
	// A PowerShell script wrapper (gh.ps1) is the program too, with a path or bare (the 1.28.0 sweep, P17).
	s = s.replace(/(["'])([^"'\n]*[\\/])?(git|gh)(\.(exe|cmd|bat|com|ps1))?[. ]*\1/gi, (m, q, dir, name, suffix) => (dir || suffix ? name : m));
	s = s.replace(/(^|[\s;|&(])(?:[A-Za-z]:)?[^\s"';|&()]*[\\/](git|gh)(\.(exe|cmd|bat|com|ps1))?\.*(?=\s|$)/gi, '$1$2');
	s = s.replace(/(^|[\s;|&(])(git|gh)\.(exe|cmd|bat|com|ps1)\.*(?=\s|$)/gi, '$1$2');
	s = s.replace(/\b([A-Za-z_]\w*)\+=/g, '$1=');
	s = s.replace(/\b(set-item|si|new-item|ni|set-content|sc)\s+(-path\s+)?['"]?env:\\?([A-Za-z_]\w*)['"]?\s+(-value\s+)?/gi, '$3=');
	s = s.replace(/\$\{?env:([A-Za-z_]\w*)\}?\s*=/gi, '$1=');
	s = s.replace(/\[(system\.)?environment\]::setenvironmentvariable\(\s*['"]([A-Za-z_]\w*)['"]\s*,/gi, '$2=');
	s = s.replace(/\benv(\.exe)?\s+(-[A-Za-z]*i[A-Za-z]*|--ignore-env\w*)(?=\s)/gi, 'env -i');
	s = s.replace(/\bexec\s+-[A-Za-z]*c[A-Za-z]*(?=\s)/gi, 'env -i');
	s = s.replace(/-usenewenvironment\b/gi, ' env -i ');
	s = s.replace(/\bunset\s+(-[vf]\s+)?["']?\$\{!(CLAUDE|AI_)[^}]*\}["']?/gi, 'env -i ');
	s = s.replace(/\b(export\s+-n|declare\s+\+x|typeset\s+\+x)\s+/gi, 'unset ');
	return s;
}

// F10 (K297): a search for the push marker's name (git show x | Select-String 'KIT_OWNER_PUSH' | % Line) reads text; it
// sets and runs nothing, since a searcher never runs its pattern.
const SEARCHERS = new Set(['select-string', 'sls', 'grep', 'findstr']);

/**
 * One plain pipe of reads with the marker's name taken out of what its searchers look for, for the push guard to rule
 * on the rest of the command alone.
 *
 * Args:
 *     command: the shell command
 *     tool: the shell's tool name
 *
 * Returns:
 *     the command with each single-quoted search term naming the marker written as 'x', or null when the command is
 *     anything but git show, log, diff or grep, searchers and (in PowerShell) % Line joined by single pipes
 */
function searchBlanked(command, tool) {
	const s = String(command);
	// No second command, redirect, variable, substitution, group or comment, and no sign past plain ASCII.
	if (/[^\x20-\x7e]|[;&<>$`(){}#]/.test(s)) return null;
	let blanked = false;
	const stages = s.split('|').map((stage) => {
		// A pipe inside quotes cuts a quote in two: not read.
		if (["'", '"'].some((q) => (stage.split(q).length - 1) % 2)) return null;
		const words = stage.trim().split(/\s+/);
		const head = words[0].toLowerCase();
		if (head === 'git') return /^(show|log|diff|grep)$/.test(words[words[1] === '-C' ? 3 : 1] || '') ? stage : null;
		if (/powershell/i.test(String(tool)) && (head === '%' || head === 'foreach-object')) return words.length === 2 && words[1] === 'Line' ? stage : null;
		if (!SEARCHERS.has(head)) return null;
		return stage.replace(/(?<=\s)'[A-Za-z0-9_ .-]*KIT_OWNER_PUSH[A-Za-z0-9_ .-]*'(?=\s|$)/gi, () => { blanked = true; return "'x'"; });
	});
	return blanked && stages.every((x) => x !== null) ? stages.join('|') : null;
}

module.exports = { BACKSLASH, BACKTICK, LF, CR, normalize, plainText, withoutComments, joinContinuations, tokenize, canonical, searchBlanked };
