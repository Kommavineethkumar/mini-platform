// A merge, rebase, pull or `stash pop` that stopped because both sides changed the same lines. The line after a failed command
// (afterFailBar.tsx) says how many files are in conflict and opens the first one that is not settled yet at its first conflict; the
// Editor shows the two versions there and goes on to the next file by itself (apps/editor/src/conflicts). Pure but for `io`.
import { resolvePath } from "@mini/kit/src/resolvePath";

/** `files`: as git names them, from the top of the repository. */
export interface Clash { words: string; files: string[] }

// Of `CONFLICT (kind): …`, what names the file. The kinds that leave no two versions in a text (deleted on one side) name it first.
const KINDS: RegExp[] = [
  /^CONFLICT \([^)]*\): Merge conflict in (.+)$/,
  /^CONFLICT \([^)]*\): (.+?) (?:deleted in .+ and modified in|renamed to .+ in|added in .+ inside|has been|has types|had |is a )/,
];
const fileOf = (line: string): string | null => { for (const k of KINDS) { const m = k.exec(line); if (m) return m[1]?.trim() || null; } return null; };

/** What git says is in conflict after this command; null when it failed for another reason. A command that is not git's own (a test of one, a log) may print the same words. */
export function clashOf(command: string | null, lines: readonly string[]): Clash | null {
  const said = lines.map((l) => l.trimEnd());
  // An alias has no "git" in it, but git ends such a run in its own words.
  if (!/\bgit\b/.test(command ?? "") && !said.some((l) => /^(?:Automatic merge failed; fix conflicts|error: could not apply |The stash entry is kept in case you need it again\.)/.test(l))) return null;
  const files = [...new Set(said.flatMap((l) => fileOf(l) ?? []))], n = files.length;
  return n ? { words: `${n === 1 ? "1 file is" : `${n.toLocaleString("en-US")} files are`} in conflict`, files } : null;
}

export interface ClashIo { stat(path: string): Promise<{ exists?: boolean } | null | undefined>; read(path: string): Promise<string> }

/** The line of the first conflict in a text: git's three markers, in their order. */
export function firstConflict(text: string): number | null {
  let from = 0;
  let mid = false;
  for (const [i, line] of text.split(/\r\n?|\n/).entries()) {
    if (/^<{7}(?: |$)/.test(line)) { from = i + 1; mid = false; }
    else if (from && line === "=======") mid = true;
    else if (mid && /^>{7}(?: |$)/.test(line)) return from;
  }
  return null;
}

const MOST_UP = 24, MOST_READ = 40;
/** The top of the repository `cwd` is in, or `cwd` itself where Terminal may not look above it. */
async function topOf(cwd: string, io: ClashIo): Promise<string> {
  let d = cwd;
  for (let i = 0; i < MOST_UP; i++) {
    try { if ((await io.stat(resolvePath(".git", d)))?.exists) return d; } catch { return cwd; }
    const up = resolvePath("..", d);
    if (up === d) break;
    d = up;
  }
  return cwd;
}

/**
 * Where to begin: the first of the files that still has a conflict in it, at that line. `settled`: every one was read and none has.
 * A file that can't be read is opened as it is, so that the Editor says why.
 */
export async function clashPlace(files: readonly string[], cwd: string, io: ClashIo): Promise<{ at: "file"; path: string; line?: number } | { at: "settled" }> {
  const top = await topOf(cwd, io);
  let closed: string | undefined;
  for (const file of files.slice(0, MOST_READ)) {
    const path = resolvePath(file, top);
    try {
      const line = firstConflict(await io.read(path));
      if (line !== null) return { at: "file", path, line };
    } catch { closed ??= path; } // deleted on one side, or not to be read from here
  }
  return closed === undefined ? { at: "settled" } : { at: "file", path: closed };
}
