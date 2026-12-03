// Two helpers every project script shares, so a fix lands once: whether this file is the one node was started on, and
// the git common folder read from the files alone. Neither starts a program.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * True when the module at metaUrl is the file node was started on (argv1). Both sides go through realpath, so a start
 * through a junction, a link or another spelling of the folder still counts; a path that cannot be resolved is no match.
 *
 * Args:
 *     metaUrl: import.meta.url of the module
 *     argv1: process.argv[1]
 *
 * Returns:
 *     true or false; never throws
 */
export function isMain(metaUrl, argv1) {
	try {
		if (!argv1) return false;
		return fs.realpathSync.native(fileURLToPath(metaUrl)) === fs.realpathSync.native(path.resolve(String(argv1)));
	} catch {
		return false;
	}
}

// A link of any kind: lstat reports a symlink (and a Windows junction); a folder or file read-links with an error.
function isLink(p) {
	try {
		if (fs.lstatSync(p).isSymbolicLink()) return true;
		fs.readlinkSync(p);
		return true;
	} catch {
		return false;
	}
}

const plainDir = (p) => { try { return fs.lstatSync(p).isDirectory() && !isLink(p); } catch { return false; } };
const plainFile = (p) => { try { return fs.lstatSync(p).isFile() && !isLink(p); } catch { return false; } };
const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const sameNode = (a, b) => {
	const x = fs.statSync(a, { bigint: true });
	const y = fs.statSync(b, { bigint: true });
	return x.dev === y.dev && x.ino === y.ino;
};
const read = (p) => { const text = fs.readFileSync(p, 'utf8'); return text.length > 4096 ? '' : text; };

/**
 * The git common folder of dir (or of the nearest folder above it that holds a .git), from file reads only. A folder's
 * own .git folder is the answer; a .git file names a linked worktree's folder, whose commondir file names the common one.
 * Nothing is trusted on its word: a .git that is a link or junction is refused, the common folder must hold HEAD, the
 * worktree folder must point back at this very .git file, and must sit as <common>/worktrees/<name> by the same
 * device and file number as the common folder (a path spelling is never compared).
 *
 * Args:
 *     dir: a folder in the repo
 *     projectDir: optional; the project's own folder. The walk up stops there, so a project with no .git of its own never
 *         reads the .git of a repo that holds it (K513); a dir outside projectDir has no common folder. With none given,
 *         the walk goes up to the nearest .git as it always did.
 *
 * Returns:
 *     the common folder's path, or null for anything that does not check out; never throws
 */
export function commonDirFs(dir, projectDir) {
	try {
		let at = path.resolve(String(dir));
		const bound = projectDir === undefined ? null : path.resolve(String(projectDir));
		if (bound !== null) {
			const inside = path.relative(fold(bound), fold(at));
			if (inside.startsWith('..') || path.isAbsolute(inside)) return null;
		}
		for (;;) {
			const dotGit = path.join(at, '.git');
			let found = false;
			try { fs.lstatSync(dotGit); found = true; } catch { found = false; }
			if (found) return fromDotGit(dotGit);
			if (bound !== null && fold(at) === fold(bound)) return null;
			const up = path.dirname(at);
			if (up === at) return null;
			at = up;
		}
	} catch {
		return null;
	}
}

function fromDotGit(dotGit) {
	if (isLink(dotGit)) return null;
	if (plainDir(dotGit)) return plainFile(path.join(dotGit, 'HEAD')) ? dotGit : null;
	if (!plainFile(dotGit)) return null;
	const m = /^gitdir:\s*(.+)$/m.exec(read(dotGit));
	if (!m) return null;
	const gitdir = path.resolve(path.dirname(dotGit), m[1].trim());
	if (!plainDir(gitdir)) return null;
	const named = read(path.join(gitdir, 'commondir')).trim();
	if (!named) return null;
	const common = path.resolve(gitdir, named);
	if (!plainDir(common) || !plainFile(path.join(common, 'HEAD'))) return null;
	// A common folder named .git keeps every file the proof trusts under the .git/kit-* shape the owner proof protects.
	if (fold(path.basename(common)) !== '.git') return null;
	const back = read(path.join(gitdir, 'gitdir')).trim();
	if (!back) return null;
	if (fold(fs.realpathSync.native(path.resolve(gitdir, back))) !== fold(fs.realpathSync.native(dotGit))) return null;
	const holder = path.dirname(gitdir);
	if (path.basename(holder) !== 'worktrees' || !sameNode(path.dirname(holder), common)) return null;
	return common;
}
