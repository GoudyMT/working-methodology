// U4 (build 1, v1.52.0): the PR body audits read a body as GitHub shows it, and the kit's own git hooks match the ones
// the kit installs. Each test reaches the code through a child process, so a missing behaviour fails on an assertion.
import { test } from './harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import kitTemp from '../project/.claude/kit-temp.cjs';

kitTemp.sessionRoot();

// The four audit files: the project copies and the kit-tools twins must behave alike.
const AUDITS = [
	'project/.claude/pr-body-audit.mjs',
	'project/.claude/pr-body-audit-lean.mjs',
	'user/kit-tools/audits/pr-body-audit.mjs',
	'user/kit-tools/audits/pr-body-audit-lean.mjs',
];

// why: guard proof: it catches a banned word inside a fenced block on a CRLF body being flagged as prose (U4)
test('a banned word inside a fenced block of a CRLF body is not flagged by any of the four audits', () => {
	const run = (script, body) => {
		const dir = kitTemp.makeTemp('u4-audit-');
		const file = path.join(dir, 'body.md');
		fs.writeFileSync(file, body);
		return spawnSync(process.execPath, [path.resolve(script), file, 'docs: fence case'], { cwd: dir, encoding: 'utf8' });
	};
	const body = ['## Docs: fence case', '', 'Plain framing line.', '', '```', 'the agent runs here', '```', ''].join('\r\n');
	for (const script of AUDITS) {
		const r = run(script, body);
		assert.match(r.stdout, /^PASS {2}no mechanism or AI words/m, `${script}: ${r.stdout}${r.stderr}`);
		assert.match(r.stdout, /^PASS {2}no unclosed code fence/m, `${script}: the closed fence is not an unclosed one: ${r.stdout}`);
	}
});

// why: guard proof: it catches an unclosed code fence passing the audit instead of failing closed (U4)
test('an unclosed fence makes every audit exit 1 with a failing row that names the fence', () => {
	const run = (script, body) => {
		const dir = kitTemp.makeTemp('u4-audit-');
		const file = path.join(dir, 'body.md');
		fs.writeFileSync(file, body);
		return spawnSync(process.execPath, [path.resolve(script), file, 'docs: fence case'], { cwd: dir, encoding: 'utf8' });
	};
	const body = ['## Docs: fence case', '', 'Plain framing line.', '', '```', 'text that never closes', ''].join('\n');
	for (const script of AUDITS) {
		const r = run(script, body);
		assert.equal(r.status, 1, `${script}: exit`);
		assert.match(r.stdout, /^FAIL {2}no unclosed code fence/m, `${script}: a FAIL row names the unclosed fence: ${r.stdout}`);
	}
});

// why: guard proof: it catches a banned word in a [ref]: link definition being flagged as prose the reader sees (U4)
test('a [ref]: definition holding a banned word is not flagged by any of the four audits', () => {
	const run = (script, body) => {
		const dir = kitTemp.makeTemp('u4-audit-');
		const file = path.join(dir, 'body.md');
		fs.writeFileSync(file, body);
		return spawnSync(process.execPath, [path.resolve(script), file, 'docs: ref case'], { cwd: dir, encoding: 'utf8' });
	};
	const body = ['## Docs: ref case', '', 'Plain framing line, see [the guide][g].', '', '[g]: https://example.com/agent "the agent guide"', ''].join('\n');
	for (const script of AUDITS) {
		const r = run(script, body);
		assert.match(r.stdout, /^PASS {2}no mechanism or AI words/m, `${script}: ${r.stdout}${r.stderr}`);
	}
});

// why: guard proof: it catches the fence stripper hiding an indented line that follows text, which is still prose (U4)
test('bypass: a banned word in an indented line after a non-blank line is still flagged, one after a blank line is not', () => {
	const run = (script, body) => {
		const dir = kitTemp.makeTemp('u4-audit-');
		const file = path.join(dir, 'body.md');
		fs.writeFileSync(file, body);
		return spawnSync(process.execPath, [path.resolve(script), file, 'docs: indent case'], { cwd: dir, encoding: 'utf8' });
	};
	// Line 3 is a real indented code block (after a blank line); line 6 continues a paragraph, so it is prose.
	const body = ['## Docs: indent case', '', '    the agent in code', '', 'Some text', '    the agent in prose', ''].join('\n');
	for (const script of AUDITS) {
		const r = run(script, body);
		const row = /^(PASS|FAIL) {2}no mechanism or AI words.*$/m.exec(r.stdout);
		assert.ok(row, `${script}: the row is printed: ${r.stdout}`);
		assert.match(row[0], /@6\b/, `${script}: the paragraph line is flagged: ${row[0]}`);
		assert.doesNotMatch(row[0], /@3\b/, `${script}: the code block line is not: ${row[0]}`);
	}
});

// why: guard proof: it catches the audit giving a different verdict when the same body is run a second time (U4)
test('repeat: two fenced blocks and a prose line run twice on one file give the same verdict, naming only the prose line', () => {
	// Lines 6 and 10 are inside fences; line 13 is prose.
	const body = ['## Docs: repeat case', '', 'Plain framing line.', '', '```', 'the agent runs here', '```', '', '```', 'the builder runs here', '```', '', 'The swarm is plain prose here.', ''].join('\r\n');
	for (const script of AUDITS) {
		const dir = kitTemp.makeTemp('u4-audit-');
		const file = path.join(dir, 'body.md');
		fs.writeFileSync(file, body);
		const go = () => spawnSync(process.execPath, [path.resolve(script), file, 'docs: repeat case'], { cwd: dir, encoding: 'utf8' });
		const a = go();
		const b = go();
		assert.equal(a.status, b.status, `${script}: exit`);
		assert.equal(a.stdout, b.stdout, `${script}: output`);
		const row = /^(PASS|FAIL) {2}no mechanism or AI words.*$/m.exec(a.stdout);
		assert.ok(row, `${script}: the row is printed: ${a.stdout}`);
		assert.match(row[0], /@13\b/, `${script}: the prose line is flagged: ${row[0]}`);
		assert.doesNotMatch(row[0], /@(6|10)\b/, `${script}: a fenced line is not: ${row[0]}`);
	}
});

// why: guard proof: it catches an unreadable next.jsonl letting "Accepted risks: none" pass instead of failing closed and logged (U4)
test('fail-closed: an unreadable docs/builds next.jsonl makes every audit exit 1 and name the file', () => {
	const run = (script, readable) => {
		const dir = kitTemp.makeTemp('u4-audit-');
		fs.writeFileSync(path.join(dir, 'VERSION'), '9.9.9\n');
		if (readable) {
			fs.mkdirSync(path.join(dir, 'docs', 'builds'), { recursive: true });
			fs.writeFileSync(path.join(dir, 'docs', 'builds', '9.9.9.next.jsonl'), '');
		} else {
			// A folder where the file belongs cannot be read as a file.
			fs.mkdirSync(path.join(dir, 'docs', 'builds', '9.9.9.next.jsonl'), { recursive: true });
		}
		const file = path.join(dir, 'body.md');
		fs.writeFileSync(file, ['## Docs: risk case', '', 'Plain framing line.', '', '**Accepted risks:** none', 'every finding above low fixed', ''].join('\n'));
		return spawnSync(process.execPath, [path.resolve(script), file, 'docs: risk case'], { cwd: dir, encoding: 'utf8' });
	};
	for (const script of AUDITS) {
		const r = run(script);
		assert.equal(r.status, 1, `${script}: exit`);
		assert.match(r.stdout, /^FAIL .*next\.jsonl/m, `${script}: a failing row names the file: ${r.stdout}${r.stderr}`);
		// Control: a readable file with no open finding is not named at all.
		const ok = run(script, true);
		assert.doesNotMatch(ok.stdout + ok.stderr, /next\.jsonl/, `${script}: a readable file is not a failure: ${ok.stdout}${ok.stderr}`);
	}
});

// why: guard proof: it catches the kit's own pre-push passing KIT_OWNER_PUSH with no session and no terminal to confirm on (U4)
test('.githooks pre-push with KIT_OWNER_PUSH=1, no session id and no tty refuses and asks for the owner terminal', () => {
	const bash = () => {
		if (process.platform !== 'win32') return 'bash';
		let d = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim();
		for (let i = 0; i < 4 && !fs.existsSync(path.join(d, 'bin', 'bash.exe')); i++) d = path.dirname(d);
		return path.join(d, 'bin', 'bash.exe');
	};
	const dir = kitTemp.makeTemp('u4-clone-');
	const clone = path.join(dir, 'clone');
	const cloned = spawnSync('git', ['clone', '--quiet', path.resolve('.'), clone], { encoding: 'utf8' });
	assert.equal(cloned.status, 0, cloned.stderr);
	// The remote is a local bare repo that already holds the clone's history, and the pushed commit changes no test, so
	// the test-change hold stays out of the way and only the owner confirmation is judged.
	const remote = path.join(dir, 'remote.git');
	assert.equal(spawnSync('git', ['init', '-b', 'main', '--bare', '--quiet', remote], { encoding: 'utf8' }).status, 0);
	const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: clone, encoding: 'utf8' });
	assert.equal(git('push', '--quiet', remote, 'HEAD:refs/heads/feature').status, 0);
	const old = git('rev-parse', 'HEAD').stdout.trim();
	assert.equal(git('commit', '--allow-empty', '--quiet', '-m', 'docs: empty').status, 0);
	const head = git('rev-parse', 'HEAD').stdout.trim();
	const env = { ...process.env, KIT_OWNER_PUSH: '1' };
	for (const k of ['CLAUDE_CODE_SESSION_ID', 'AI_AGENT', 'CLAUDECODE', 'KIT_PUSH_APPROVED']) delete env[k];
	const ref = `refs/heads/feature ${head} refs/heads/feature ${old}\n`;
	const r = spawnSync(bash(), ['.githooks/pre-push', 'origin', remote], { cwd: clone, encoding: 'utf8', env, input: ref, timeout: 60000, detached: true });
	assert.notEqual(r.status, null, `the hook finished: ${r.error ? r.error.message : r.signal}`);
	assert.notEqual(r.status, 0, `the push must not pass: ${r.stdout}${r.stderr}`);
	// pin: 3 the refusal text is the shared owner-terminal block, frozen across the kit's hooks
	assert.match(r.stderr, /type the ref's name at their own terminal/, `the refusal asks for the owner's terminal: ${r.stderr}`);
});

// why: guards rule:outward-acts (all six hooks stay executable and the kit pre-push keeps the owner-terminal block) (U4)
test('all six hooks are mode 100755 and the kit pre-push carries the shared owner-terminal block in a fresh clone', () => {
	const dir = kitTemp.makeTemp('u4-clone-');
	const clone = path.join(dir, 'clone');
	const cloned = spawnSync('git', ['clone', '--quiet', path.resolve('.'), clone], { encoding: 'utf8' });
	assert.equal(cloned.status, 0, cloned.stderr);
	const staged = spawnSync('git', ['ls-files', '-s', '.githooks', 'project/.githooks'], { cwd: clone, encoding: 'utf8' }).stdout;
	const modes = Object.fromEntries(staged.split('\n').filter(Boolean).map((l) => [l.split('\t')[1], l.split(' ')[0]]));
	for (const name of ['commit-msg', 'pre-commit', 'pre-push']) {
		for (const base of ['.githooks', 'project/.githooks']) {
			assert.equal(modes[`${base}/${name}`], '100755', `${base}/${name} mode`);
		}
	}
	// The kit's pre-push carries gates of its own, so only the owner-terminal block (project pre-push, KIT_OWNER_PUSH=1
	// with no session id asks on /dev/tty and refuses when none) is shared, line for line.
	const lines = (rel) => fs.readFileSync(path.join(clone, rel), 'utf8').split(/\r?\n/).map((l) => l.trim());
	const kit = lines('.githooks/pre-push');
	const shipped = lines('project/.githooks/pre-push');
	for (const line of ['if [ -z "$CLAUDE_CODE_SESSION_ID" ]; then', 'if ! (exec 3<>/dev/tty) 2>/dev/null; then', 'IFS= read -r typed <&3 || typed=""']) {
		assert.ok(shipped.includes(line), `project/.githooks/pre-push holds: ${line}`);
		assert.ok(kit.includes(line), `.githooks/pre-push holds: ${line}`);
	}
});

// why: guard proof: it catches an entity-encoded fence, indent or ref hiding a banned word GitHub shows as prose (U4)
// planted: {"file":"project/.claude/pr-body-audit.mjs","was":"shownLines(written.split('\\n'))","to":"shownLines(body.split('\\n'))"}
test('an entity-encoded fence, indent or ref does not hide a banned word', () => {
	const bodies = {
		fence: ['## Docs: entity case', '', 'Plain framing line.', '', '&#96;&#96;&#96;', 'the agent did this', '&#96;&#96;&#96;', ''],
		indent: ['## Docs: entity case', '', 'Plain framing line.', '', '&#32;&#32;&#32;&#32;the agent did this', ''],
		ref: ['## Docs: entity case', '', 'Plain framing line.', '', '&#91;a&#93;: the agent did this', ''],
	};
	for (const script of AUDITS) {
		for (const [kind, lines] of Object.entries(bodies)) {
			const dir = kitTemp.makeTemp('u4-audit-');
			const file = path.join(dir, 'body.md');
			fs.writeFileSync(file, lines.join('\n'));
			const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: entity case'], { cwd: dir, encoding: 'utf8' });
			assert.match(r.stdout, /^FAIL {2}no mechanism or AI words/m, `${script} ${kind}: ${r.stdout}${r.stderr}`);
		}
	}
});

// why: guard proof: it catches a footnote or an interrupting [a]: line being hidden as a link definition, while a real one stays hidden (U4)
test('a footnote and a [a]: line right after text are shown as prose, a [a]: after a blank line is not', () => {
	const bodies = [
		[['## Docs: ref case', '', 'A line.[^1]', '', '[^1]: the agent did this', ''], /^FAIL {2}no mechanism or AI words/m, 'footnote'],
		[['## Docs: ref case', '', 'A line of text', '[a]: the agent did this', ''], /^FAIL {2}no mechanism or AI words/m, 'no blank before'],
		[['## Docs: ref case', '', 'A line of text', '', '[a]: https://example.com/the-agent "the agent"', ''], /^PASS {2}no mechanism or AI words/m, 'control: blank before'],
	];
	for (const script of AUDITS) {
		for (const [lines, want, kind] of bodies) {
			const dir = kitTemp.makeTemp('u4-audit-');
			const file = path.join(dir, 'body.md');
			fs.writeFileSync(file, lines.join('\n'));
			const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: ref case'], { cwd: dir, encoding: 'utf8' });
			assert.match(r.stdout, want, `${script} ${kind}: ${r.stdout}${r.stderr}`);
		}
	}
});

// why: guard proof: it catches a closing row that is itself open, or a junk closer such as "fixed a", settling a real high finding (U4)
test('next.jsonl: a real closing row closes the finding, a junk closer closes nothing', () => {
	const cases = [
		[['{"text":"high: a real flaw in guard","at":"x"}', '{"text":"fixed: high: a real flaw in guard","at":"y"}'], false, 'closed by its own text'],
		[['{"text":"high: a real flaw in guard"}', '{"text":"fixed a"}'], true, 'junk closer "fixed a"'],
		[['{"text":"high: a real flaw in guard"}', '{"text":"closed:"}'], true, 'empty closer "closed:"'],
	];
	for (const script of AUDITS) {
		for (const [rows, stillOpen, kind] of cases) {
			const dir = kitTemp.makeTemp('u4-audit-');
			fs.writeFileSync(path.join(dir, 'VERSION'), '9.9.9\n');
			fs.mkdirSync(path.join(dir, 'docs', 'builds'), { recursive: true });
			fs.writeFileSync(path.join(dir, 'docs', 'builds', '9.9.9.next.jsonl'), `${rows.join('\n')}\n`);
			const file = path.join(dir, 'body.md');
			fs.writeFileSync(file, ['## Docs: risk case', '', 'Plain framing line.', '', '**Accepted risks:** none', ''].join('\n'));
			const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: risk case'], { cwd: dir, encoding: 'utf8' });
			const open = /^FAIL .*no open above-low finding/m.test(r.stdout);
			assert.equal(open, stillOpen, `${script} ${kind}: ${r.stdout}${r.stderr}`);
		}
	}
});

// why: guard proof: it catches an entity-encoded or code-span comment opener dropping the rest of the page before the O1 check (sweep S7F1)
test('an &lt;!-- or a code span holding <!-- in prose hides nothing, a real comment still hides its text', () => {
	const open = '{"text":"high: a real flaw in guard"}\n';
	const cases = [
		[['Plain framing line.', '', 'See &lt;!-- here for the marker.', '', '**Accepted risks:** none', ''], true, 'entity opener'],
		[['Plain framing line.', '', 'The marker `<!--` is plain text.', '', '**Accepted risks:** none', ''], true, 'code span opener'],
		[['Plain framing line.', '', '<!-- **Accepted risks:** none -->', ''], false, 'control: a real comment hides the claim'],
		[['Plain framing line.', '', '<!--', '**Accepted risks:** none', ''], false, 'control: an unclosed real comment hides the claim'],
	];
	for (const script of AUDITS) {
		for (const [lines, flagged, kind] of cases) {
			const dir = kitTemp.makeTemp('u4-audit-');
			fs.writeFileSync(path.join(dir, 'VERSION'), '9.9.9\n');
			fs.mkdirSync(path.join(dir, 'docs', 'builds'), { recursive: true });
			fs.writeFileSync(path.join(dir, 'docs', 'builds', '9.9.9.next.jsonl'), open);
			const file = path.join(dir, 'body.md');
			fs.writeFileSync(file, ['## Docs: comment case', ...lines].join('\n'));
			const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: comment case'], { cwd: dir, encoding: 'utf8' });
			assert.equal(/^FAIL .*no open above-low finding/m.test(r.stdout), flagged, `${script} ${kind}: ${r.stdout}${r.stderr}`);
		}
	}
});

// why: guard proof: it catches emphasis or a plain wording of a no-risk claim slipping past the open-finding check (sweep S7F2)
test('a no-risk claim in emphasis, italics or other words is held to the open finding list', () => {
	const open = '{"text":"high: a real flaw in guard"}\n';
	const cases = [
		[['**Accepted risks:** **none**'], true, 'bold none'],
		[['**Accepted risks:** _none_'], true, 'italic none'],
		[['**Accepted risks:** nothing'], true, 'nothing'],
		[['Every finding above low is fixed.'], true, 'is fixed'],
		[['**Accepted risks:** see the deferred list'], false, 'control: no claim'],
	];
	for (const script of AUDITS) {
		for (const [lines, flagged, kind] of cases) {
			const dir = kitTemp.makeTemp('u4-audit-');
			fs.writeFileSync(path.join(dir, 'VERSION'), '9.9.9\n');
			fs.mkdirSync(path.join(dir, 'docs', 'builds'), { recursive: true });
			fs.writeFileSync(path.join(dir, 'docs', 'builds', '9.9.9.next.jsonl'), open);
			const file = path.join(dir, 'body.md');
			fs.writeFileSync(file, ['## Docs: risk case', '', 'Plain framing line.', '', ...lines, ''].join('\n'));
			const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: risk case'], { cwd: dir, encoding: 'utf8' });
			assert.equal(/^FAIL .*no open above-low finding/m.test(r.stdout), flagged, `${script} ${kind}: ${r.stdout}${r.stderr}`);
		}
	}
});

// why: guard proof: it catches a [note]: line with trailing words being blanked as a definition though the page shows it as prose (sweep S7F3)
test('a [note]: line with words after its destination is prose, a whole-line definition stays hidden', () => {
	const cases = [
		[['[note]: x Claude wrote this', ''], /^FAIL {2}no mechanism or AI words/m, 'trailing words'],
		[['[note]: https://example.com/agent "the agent guide"', ''], /^PASS {2}no mechanism or AI words/m, 'control: valid definition'],
	];
	for (const script of AUDITS) {
		for (const [lines, want, kind] of cases) {
			const dir = kitTemp.makeTemp('u4-audit-');
			const file = path.join(dir, 'body.md');
			fs.writeFileSync(file, ['## Docs: ref case', '', 'Plain framing line.', '', ...lines].join('\n'));
			const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: ref case'], { cwd: dir, encoding: 'utf8' });
			assert.match(r.stdout, want, `${script} ${kind}: ${r.stdout}${r.stderr}`);
		}
	}
});

// why: guard proof: it catches a fence opener inside an HTML comment pairing with a real fence and hiding the prose between (sweep S7F5)
test('a fence marker inside an HTML comment opens nothing, so prose after the comment is still checked', () => {
	// Lines 3-5 are the comment; line 6 is prose; lines 7-9 are a real fenced block.
	const body = ['## Docs: comment fence', '', '<!--', '```', '-->', 'the agent is prose here', '```', 'code line', '```', ''].join('\n');
	for (const script of AUDITS) {
		const dir = kitTemp.makeTemp('u4-audit-');
		const file = path.join(dir, 'body.md');
		fs.writeFileSync(file, body);
		const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: comment fence'], { cwd: dir, encoding: 'utf8' });
		const row = /^(PASS|FAIL) {2}no mechanism or AI words.*$/m.exec(r.stdout);
		assert.ok(row, `${script}: the row is printed: ${r.stdout}`);
		assert.match(row[0], /^FAIL.*@6\b/, `${script}: the prose line is flagged: ${row[0]}`);
		assert.match(r.stdout, /^PASS {2}no unclosed code fence/m, `${script}: the real fence pair closes: ${r.stdout}`);
	}
});

// why: guard proof: it catches an inline unclosed <!-- carrying comment state over a blank line and switching fence checks off (sweep SF-C1)
test('an inline <!-- that never closes in its paragraph is text, a line-start <!-- block still hides its content', () => {
	const cases = [
		[['Para <!-- open', '', '```', '-->', '```', 'Claude wrote this', '```', ''], /^FAIL {2}no mechanism or AI words/m, /^FAIL {2}no unclosed code fence/m, 'inline opener'],
		[['<!--', '```', '-->', ''], /^PASS {2}no mechanism or AI words/m, /^PASS {2}no unclosed code fence/m, 'control: a line-start block hides its fence marker'],
	];
	for (const script of AUDITS) {
		for (const [lines, wantWords, wantFence, kind] of cases) {
			const dir = kitTemp.makeTemp('u4-audit-');
			const file = path.join(dir, 'body.md');
			fs.writeFileSync(file, ['## Docs: comment case', '', ...lines].join('\n'));
			const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: comment case'], { cwd: dir, encoding: 'utf8' });
			assert.match(r.stdout, wantWords, `${script} ${kind}: ${r.stdout}${r.stderr}`);
			assert.match(r.stdout, wantFence, `${script} ${kind}: ${r.stdout}${r.stderr}`);
		}
	}
});

// why: guard proof: it catches a code span running over a soft break or an inline <!-- text hiding the no-risk claim (sweep SF-C2)
test('a code span across lines and an unclosed inline <!-- hide nothing from the open-finding check', () => {
	const open = '{"text":"high: a real flaw in guard"}\n';
	const cases = [
		[['Text `start', '<!-- end` and more.', '', '**Accepted risks:** none', ''], true, 'span over a soft break'],
		[['Use the <!-- marker here.', '', '**Accepted risks:** none', ''], true, 'inline opener'],
		[['<!-- **Accepted risks:** none -->', ''], false, 'control: a real comment hides the claim'],
	];
	for (const script of AUDITS) {
		for (const [lines, flagged, kind] of cases) {
			const dir = kitTemp.makeTemp('u4-audit-');
			fs.writeFileSync(path.join(dir, 'VERSION'), '9.9.9\n');
			fs.mkdirSync(path.join(dir, 'docs', 'builds'), { recursive: true });
			fs.writeFileSync(path.join(dir, 'docs', 'builds', '9.9.9.next.jsonl'), open);
			const file = path.join(dir, 'body.md');
			fs.writeFileSync(file, ['## Docs: span case', '', 'Plain framing line.', '', ...lines].join('\n'));
			const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: span case'], { cwd: dir, encoding: 'utf8' });
			assert.equal(/^FAIL .*no open above-low finding/m.test(r.stdout), flagged, `${script} ${kind}: ${r.stdout}${r.stderr}`);
		}
	}
});

// why: guard proof: it catches a no-risk claim split by a soft break or wrapped in an inline tag slipping past the open-finding check (sweep SF-C3)
test('a no-risk claim over a soft break or inside an inline tag is held, the one-line claim keeps its row', () => {
	const open = '{"text":"high: a real flaw in guard"}\n';
	const cases = [
		[['**Accepted**', '**risks:** none'], true, 'bold words across a soft break'],
		[['Every finding above', 'low is fixed.'], true, 'plain wording across a soft break'],
		[['**Accepted risks:** <b>none</b>'], true, 'inline tag around none'],
		[['**Accepted risks:** none'], true, 'control: one-line claim'],
	];
	for (const script of AUDITS) {
		for (const [lines, flagged, kind] of cases) {
			const dir = kitTemp.makeTemp('u4-audit-');
			fs.writeFileSync(path.join(dir, 'VERSION'), '9.9.9\n');
			fs.mkdirSync(path.join(dir, 'docs', 'builds'), { recursive: true });
			fs.writeFileSync(path.join(dir, 'docs', 'builds', '9.9.9.next.jsonl'), open);
			const file = path.join(dir, 'body.md');
			fs.writeFileSync(file, ['## Docs: risk case', '', 'Plain framing line.', '', ...lines, ''].join('\n'));
			const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: risk case'], { cwd: dir, encoding: 'utf8' });
			assert.equal(/^FAIL .*no open above-low finding/m.test(r.stdout), flagged, `${script} ${kind}: ${r.stdout}${r.stderr}`);
		}
	}
});

// why: guard proof: it catches a ref destination starting with < or holding unbalanced parens being blanked as a valid definition (sweep SF-C4)
test('a [ref]: line whose bare destination starts with < or has unbalanced parens is prose, a valid definition stays hidden', () => {
	const cases = [
		[['[Claude wrote this]: <x', ''], /^FAIL {2}no mechanism or AI words/m, 'destination starts with <'],
		[['[Claude wrote this]: x(', ''], /^FAIL {2}no mechanism or AI words/m, 'unbalanced paren'],
		[['[Claude wrote this]: https://x', ''], /^PASS {2}no mechanism or AI words/m, 'control: valid definition with an AI label'],
		[['[a]: https://x', ''], /^PASS {2}no mechanism or AI words/m, 'control: plain valid definition'],
	];
	for (const script of AUDITS) {
		for (const [lines, want, kind] of cases) {
			const dir = kitTemp.makeTemp('u4-audit-');
			const file = path.join(dir, 'body.md');
			fs.writeFileSync(file, ['## Docs: ref case', '', 'Plain framing line.', '', ...lines].join('\n'));
			const r = spawnSync(process.execPath, [path.resolve(script), file, 'docs: ref case'], { cwd: dir, encoding: 'utf8' });
			assert.match(r.stdout, want, `${script} ${kind}: ${r.stdout}${r.stderr}`);
		}
	}
});
