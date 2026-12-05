#!/usr/bin/env node
// The comment label check (K349). A comment says why the code is the way it is. A phase, task, session or ADR
// marker in a comment goes stale the day the build ends, so a commit that adds one is refused. Strings, templates
// and regex literals are code: the same words inside them are not a comment. A // why: line and a // planted: tag
// stay, and a line the commit does not add is never read.
// Usage: node scripts/comment-label-check.mjs --staged
// Exit 0 clean, 1 a marker was added (file:line and the label), 2 a bad argument.
import { spawnSync } from 'node:child_process';

const LABEL = /\b(?:Phase|Task|Session)\s+\d+\b|\bADR-\d+\b/;
const BEFORE_REGEX = new Set(['return', 'throw', 'case', 'void', 'typeof', 'delete', 'in', 'of', 'instanceof', 'new', 'else', 'do', 'yield', 'await', 'extends', 'typeof']);

function die(code, text) {
	console.error(text);
	process.exit(code);
}

// Comments in one JavaScript source. state.stack tracks ${ } inside a template, state.inBlock a block comment,
// state.last whether the next / is a regex or a division.
function commentsOf(src) {
	const text = String(src).replace(/\r\n/g, '\n');
	const found = [];
	const state = { stack: [], inBlock: false, last: 'op', wantCtrl: false };
	let i = 0;
	let line = 1;
	let mode = 'code';
	let quote = '';
	let reClass = false;
	let buf = '';
	let bufLine = 1;
	while (i < text.length) {
		const c = text[i];
		const n = text[i + 1];
		if (state.inBlock) {
			buf += c;
			if (c === '*' && n === '/') {
				buf += '/';
				i += 2;
				state.inBlock = false;
				found.push({ line: bufLine, end: line, text: buf });
				buf = '';
				state.last = 'expr';
				continue;
			}
			if (c === '\n') line++;
			i++;
			continue;
		}
		if (mode === 'line') {
			if (c === '\n') {
				found.push({ line: bufLine, end: bufLine, text: buf });
				buf = '';
				mode = 'code';
				state.last = 'op';
				line++;
				i++;
				continue;
			}
			buf += c;
			i++;
			continue;
		}
		if (mode === 'str') {
			if (c === '\\') { if (n === '\n') line++; i += 2; continue; }
			if (c === '\n') { mode = 'code'; state.last = 'op'; line++; i++; continue; }
			if (c === quote) { mode = 'code'; state.last = 'expr'; }
			i++;
			continue;
		}
		if (mode === 'tpl') {
			if (c === '\\') { i += 2; continue; }
			if (c === '\n') line++;
			if (c === '$' && n === '{') {
				state.stack.push('tpl');
				mode = 'code';
				state.last = 'op';
				i += 2;
				continue;
			}
			if (c === '`') { mode = 'code'; state.last = 'expr'; state.stack.pop(); }
			i++;
			continue;
		}
		if (mode === 're') {
			if (c === '\\') { if (n === '\n') line++; i += 2; continue; }
			if (c === '\n') { mode = 'code'; state.last = 'op'; reClass = false; line++; i++; continue; }
			if (c === '[') reClass = true;
			else if (c === ']' && reClass) reClass = false;
			else if (c === '/' && !reClass) {
				i++;
				while (i < text.length && /[a-z]/i.test(text[i])) i++;
				mode = 'code';
				state.last = 'expr';
				continue;
			}
			i++;
			continue;
		}
		if (c === '/' && n === '/') { mode = 'line'; buf = '//'; bufLine = line; i += 2; continue; }
		if (c === '/' && n === '*') { state.inBlock = true; buf = '/*'; bufLine = line; i += 2; continue; }
		if (c === '/' && state.last === 'op') { mode = 're'; reClass = false; state.wantCtrl = false; i++; continue; }
		if (c === '/' ) { state.last = 'op'; state.wantCtrl = false; i++; continue; }
		if (c === '\'' || c === '"') { mode = 'str'; quote = c; state.wantCtrl = false; i++; continue; }
		if (c === '`') { state.stack.push('code'); mode = 'tpl'; state.wantCtrl = false; i++; continue; }
		if (c === '{') { state.stack.push('brace'); state.last = 'op'; state.wantCtrl = false; i++; continue; }
		if (c === '}') {
			const top = state.stack[state.stack.length - 1];
			if (top === 'brace') { state.stack.pop(); state.last = 'expr'; }
			else if (top === 'tpl') { state.stack.pop(); mode = 'tpl'; }
			else state.last = 'expr';
			state.wantCtrl = false;
			i++;
			continue;
		}
		if (c === '(') {
			state.stack.push(state.wantCtrl ? 'ctrl' : 'paren');
			state.wantCtrl = false;
			state.last = 'op';
			i++;
			continue;
		}
		if (c === ')') {
			const top = state.stack[state.stack.length - 1];
			if (top === 'ctrl' || top === 'paren') state.stack.pop();
			state.last = top === 'ctrl' ? 'op' : 'expr';
			state.wantCtrl = false;
			i++;
			continue;
		}
		if ((c === '+' || c === '-') && n === c && state.last === 'expr') { state.last = 'expr'; state.wantCtrl = false; i += 2; continue; }
		if (c === '.') { state.last = 'expr'; state.wantCtrl = false; i++; continue; }
		if (/[A-Za-z_$]/.test(c)) {
			let id = c;
			i++;
			while (i < text.length && /[\w$]/.test(text[i])) id += text[i++];
			state.wantCtrl = /^(if|while|for|with)$/.test(id);
			state.last = BEFORE_REGEX.has(id) ? 'op' : 'expr';
			continue;
		}
		if (/[0-9]/.test(c)) {
			while (i < text.length && /[0-9A-Fa-fxX._]/.test(text[i])) i++;
			state.last = 'expr';
			state.wantCtrl = false;
			continue;
		}
		if ('[,;:?!~^%&|+-*<>='.includes(c)) { state.last = 'op'; state.wantCtrl = false; i++; continue; }
		if (c === ']') { state.last = 'expr'; state.wantCtrl = false; i++; continue; }
		if (c === '\n') { state.last = 'op'; line++; i++; continue; }
		i++;
	}
	if (mode === 'line' && buf) found.push({ line: bufLine, end: bufLine, text: buf });
	if (state.inBlock && buf) found.push({ line: bufLine, end: line, text: buf });
	return found;
}

function exempt(comment) {
	return /^\/\/[ \t]*(why|planted):/.test(comment.text);
}

// Added line numbers per file, from a unified=0 cached diff.
function addedOf(diff) {
	const files = new Map();
	let file = null;
	let inHunk = false;
	let at = 0;
	for (const line of String(diff).split('\n')) {
		if (line.startsWith('diff --git ')) { inHunk = false; file = null; continue; }
		if (!inHunk && line.startsWith('+++ ')) {
			const p = line.slice(4).trim();
			file = p === '/dev/null' ? null : p.replace(/^b\//, '');
			continue;
		}
		const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
		if (hunk) { inHunk = true; at = Number(hunk[1]); continue; }
		if (!inHunk || !file) continue;
		if (line.startsWith('+')) {
			const set = files.get(file) || new Set();
			set.add(at);
			files.set(file, set);
			at++;
			continue;
		}
		if (line.startsWith('-') || line.startsWith('\\')) continue;
		at++;
	}
	return files;
}

function git(args) {
	return spawnSync('git', args, { cwd: process.cwd(), encoding: 'utf8' });
}

function main(argv) {
	for (const arg of argv) {
		if (arg.startsWith('-') && arg !== '--staged') die(2, `refused: a path that starts with a dash is an option, not a file: ${arg}`);
	}
	if (!argv.includes('--staged')) die(2, 'usage: node scripts/comment-label-check.mjs --staged');
	const diff = git(['diff', '--cached', '--no-ext-diff', '--unified=0', '--end-of-options', '--']);
	if (diff.status !== 0) die(2, `comment-label-check: git diff failed: ${(diff.stderr || '').trim()}`);
	const added = addedOf(diff.stdout || '');
	const hits = [];
	for (const [file, lines] of added) {
		// The staged blob is an object, not a path. A "--" before it makes git show read HEAD and treat the
		// name as a path limit, so the post-image never arrives. --end-of-options still keeps the name from
		// being read as an option.
		const shown = git(['show', '--no-ext-diff', '--end-of-options', `:${file}`]);
		if (shown.status !== 0) die(2, `comment-label-check: git show failed for ${file}: ${(shown.stderr || '').trim()}`);
		for (const comment of commentsOf(shown.stdout || '')) {
			if (exempt(comment) || !LABEL.test(comment.text)) continue;
			for (let n = comment.line; n <= comment.end; n++) {
				if (!lines.has(n)) continue;
				hits.push(`${file}:${n}: ${comment.text.replace(/\s+/g, ' ').trim()}`);
				break;
			}
		}
	}
	if (hits.length) {
		console.error(hits.join('\n'));
		process.exit(1);
	}
}

main(process.argv.slice(2));
