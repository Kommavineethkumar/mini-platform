// Kin (labs, round two hundred and forty-six; the gap rounds two hundred and forty-three kept, "a file moved by another app or
// the Terminal reads as gone rather than being followed"). A file an Agent run wrote is listed under its chat and opens in the
// Editor from its row; the Agent follows its own runs' renames (round two hundred and nineteen) and the person's renames in
// Files (round two hundred and thirty-seven), and since round two hundred and forty-three a file that is plainly not there
// stops being offered. But a file the person moved in the Terminal (`git mv src/queue.ts src/ring.ts`) or with another tool
// read as gone, though it was right there under its new name.
//
// Here is the one record of such a move Mini can read without guessing: git's own. When the Agent finds a found file gone, it
// asks `host.git` `status` (read-only, `sideEffect: none`, the repository of the workspace folder; the Agent's manifest
// already declares it for the Changes pane) once, and reads only the renames git has recorded in its index: entries whose
// index state is `R`, with the path the file had (`origPath`) and the path it has now (`path`). These are the renames the
// Changes pane already shows as "Renamed". Nothing is inferred from a file's name or when it changed; a move git has not
// recorded (a new file that was never committed, a rename already committed) is not followed, and the file reads as gone as
// before. (A plain `mv` not yet staged is followed since round two hundred and forty-nine, below.)
//
// Round two hundred and forty-nine (round two hundred and forty-six's gap, "a plain `mv` not yet staged still reads as gone"):
// most moves in the Terminal are a plain `mv src/queue.ts src/ring.ts`, which git sees as a tracked file deleted in the work
// tree beside an untracked one, and records no rename until the move is staged. For the gone files only, and only when git
// lists exactly that (index unchanged, work tree `D`) and some untracked file, the Agent asks `host.git` `diff` once (the same
// read-only op the Changes pane uses, with `includeUntracked`) for those paths alone, and follows a gone file to the one
// untracked file whose text is exactly the text git still holds for it: the test git itself makes for an exact rename when the
// move is staged (`exactMovesOf`). Never a near match, an empty or binary file, a file too large for git's answer, two gone
// files with the same text, or two untracked files that both match. The text is compared in memory and dropped; it is never
// kept, sent or logged.
//
// Pure apart from `gitRenames`, which asks, with the same doubts as the host check a press makes (no git here, the folder
// taken back, a refusal, no answer in time, an answer that does not say, the workspace changed meanwhile: null).
import { parsePatch, type PatchFile } from "@mini/types";
import { workspacePath } from "../core/stain-carry";

/** How long the Agent waits for git to answer before it reads the file as gone, as it did before. */
export const GIT_RENAMES_MS = 1_500;
/** The most status entries read from one answer (a huge status is read only this far). */
export const MAX_GIT_STATUS_FILES = 5_000;

/** A path relative to the workspace, exactly as the Agent keeps one (no leading slash, drive, `..`, empty part or control). */
const pathOk = (v: unknown): v is string => typeof v === "string" && workspacePath(v) === v;

/**
 * The renames git has recorded in its index, from a `host.git` `status` answer: the path each file had (`origPath`) to the path
 * it has now (`path`), for entries whose index state is `R` only (never a copy, `C`, or anything else). Both must be workspace
 * paths, different, and neither inside the other; a path git names as renamed from twice is left out (git never does). Read
 * defensively: anything else gives an empty map. Pure.
 */
export function gitRenamesOf(status: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const files = status && typeof status === "object" ? (status as { files?: unknown }).files : undefined;
  if (!Array.isArray(files)) return out;
  const twice = new Set<string>();
  for (const f of files.slice(0, MAX_GIT_STATUS_FILES)) {
    if (!f || typeof f !== "object") continue;
    const { index, origPath: from, path: to } = f as { index?: unknown; origPath?: unknown; path?: unknown };
    if (index !== "R" || !pathOk(from) || !pathOk(to) || from === to) continue;
    if (to.startsWith(`${from}/`) || from.startsWith(`${to}/`)) continue;
    if (out.has(from)) { twice.add(from); continue; }
    out.set(from, to);
  }
  for (const from of twice) out.delete(from);
  return out;
}

/** The most untracked files compared with the gone ones in one ask (those with a gone file's extension first). */
export const MAX_MOVE_CANDIDATES = 32;

/** A file's extension, lower case, or "" (for ordering the untracked files only; a match is always by text). */
const extOf = (p: string): string => {
  const name = p.slice(p.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/**
 * Round two hundred and forty-nine: from a `host.git` `status` answer, the gone paths git lists as tracked files deleted in the
 * work tree only (index unchanged, `.`, and work tree `D`: a plain `mv` or `rm` not yet staged), and the untracked files such a
 * move may have left (at most `MAX_MOVE_CANDIDATES`, those sharing a deleted file's extension first, then in git's order). Both
 * are workspace paths. Read defensively: anything else gives two empty lists. Pure.
 */
export function unstagedOf(status: unknown, gone: readonly string[]): { deleted: string[]; untracked: string[] } {
  const none = { deleted: [], untracked: [] };
  const files = status && typeof status === "object" ? (status as { files?: unknown }).files : undefined;
  if (!Array.isArray(files) || !gone.length) return none;
  const wanted = new Set(gone);
  const deleted: string[] = [];
  const loose: string[] = [];
  for (const f of files.slice(0, MAX_GIT_STATUS_FILES)) {
    if (!f || typeof f !== "object") continue;
    const { index, worktree, path } = f as { index?: unknown; worktree?: unknown; path?: unknown };
    if (!pathOk(path)) continue;
    if (index === "." && worktree === "D" && wanted.has(path) && !deleted.includes(path)) deleted.push(path);
    else if (index === "?" && worktree === "?" && !wanted.has(path) && !loose.includes(path)) loose.push(path);
  }
  if (!deleted.length || !loose.length) return none;
  const exts = new Set(deleted.map(extOf));
  const first = loose.filter((p) => exts.has(extOf(p)));
  const rest = loose.filter((p) => !exts.has(extOf(p)));
  return { deleted, untracked: [...first, ...rest].slice(0, MAX_MOVE_CANDIDATES) };
}

/**
 * The whole text of one file in a patch that deletes it (`del`) or adds it (`add`), or undefined unless the section says so
 * plainly: not binary, exactly one hunk from or to nothing (`@@ -1,N +0,0 @@` or `@@ -0,0 +1,N @@`), whose N lines are all of
 * that kind, at most one "no newline" mark after the last, and at least one line (an empty file matches anything). Pure.
 */
function wholeText(p: PatchFile, kind: "add" | "del"): string | undefined {
  if (p.binary || p.hunks.length !== 1) return undefined;
  const [h] = p.hunks;
  if (!h) return undefined;
  const m = (kind === "del" ? /^@@ -1(?:,(\d+))? \+0,0 @@/ : /^@@ -0,0 \+1(?:,(\d+))? @@/).exec(h.header);
  if (!m) return undefined;
  const n = m[1] === undefined ? 1 : Number(m[1]);
  const body = h.lines.filter((l) => l.kind === kind).map((l) => l.text);
  const marks = h.lines.filter((l) => l.kind === "meta");
  if (n < 1 || body.length !== n || body.length + marks.length !== h.lines.length || marks.length > 1) return undefined;
  if (marks.length && h.lines[h.lines.length - 1]?.kind !== "meta") return undefined;
  return body.join("\n") + (marks.length ? "" : "\n");
}

/**
 * Round two hundred and forty-nine: the plain moves a `host.git` `diff` answer shows, from each `deleted` path to the one
 * `untracked` path whose whole text is exactly the text git holds for it (`wholeText`), as git itself pairs an exact rename once
 * the move is staged. A deleted file whose text two untracked files share, or that another deleted file shares, a section seen
 * twice, a path that is neither, the same path or a folder into itself is left out. Read defensively: anything else gives an
 * empty map. Pure; the text is not kept.
 */
export function exactMovesOf(diff: unknown, deleted: readonly string[], untracked: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const patch = diff && typeof diff === "object" ? (diff as { patch?: unknown }).patch : undefined;
  if (typeof patch !== "string" || !patch) return out;
  const del = new Set(deleted);
  const loose = new Set(untracked);
  const seen = new Set<string>();
  const twice = new Set<string>();
  const gone = new Map<string, string>(); // path → text
  const there = new Map<string, string[]>(); // text → untracked paths
  for (const p of parsePatch(patch)) {
    if (seen.has(p.path)) { twice.add(p.path); continue; }
    seen.add(p.path);
    if (p.oldPath) continue;
    if (p.deleted && del.has(p.path)) {
      const t = wholeText(p, "del");
      if (t !== undefined) gone.set(p.path, t);
    } else if (p.added && loose.has(p.path)) {
      const t = wholeText(p, "add");
      if (t !== undefined) there.set(t, [...(there.get(t) ?? []), p.path]);
    }
  }
  const texts = new Map<string, number>();
  for (const t of gone.values()) texts.set(t, (texts.get(t) ?? 0) + 1);
  for (const [from, t] of gone) {
    const to = there.get(t);
    if (twice.has(from) || texts.get(t) !== 1 || to?.length !== 1) continue;
    const [dest] = to;
    if (!dest || twice.has(dest) || dest === from || dest.startsWith(`${from}/`) || from.startsWith(`${dest}/`)) continue;
    out.set(from, dest);
  }
  return out;
}

/** What `gitRenames` needs of the Agent's view: git, the workspace it is in, and whether the person took the folder back. */
export interface GitAsk {
  mini: {
    context?: { workspace?: string } | null;
    git?: {
      status?: (opts?: { repo?: string }) => Promise<unknown>;
      diff?: (opts?: { paths?: string[]; includeUntracked?: boolean }) => Promise<unknown>;
    };
  };
  folderTaken?: () => boolean;
}

/**
 * Ask git once for the renames it has recorded in the workspace folder's repository (`gitRenamesOf`). Null on any doubt: no git
 * here, the folder taken back, a refusal (not a repository, a repository reaching outside the workspace), no answer within
 * `GIT_RENAMES_MS`, an answer that is not a status, or the workspace changed meanwhile.
 *
 * Round two hundred and forty-nine: given the `gone` paths, those git records no rename for but lists as deleted in the work
 * tree beside an untracked file (`unstagedOf`) are compared once more, by one `diff` of those paths alone within the same
 * `GIT_RENAMES_MS`, and a plain move is added where the text matches exactly (`exactMovesOf`). Any doubt there (no diff here, the
 * folder taken back, a refusal, no answer in time, an odd answer) keeps only the recorded renames; the workspace changed
 * meanwhile gives null. Git is never asked for a diff when nothing gone is listed that way.
 */
export async function gitRenames(c: GitAsk, gone: readonly string[] = []): Promise<Map<string, string> | null> {
  const git = c.mini.git;
  const status = git?.status;
  if (typeof status !== "function") return null;
  try { if (c.folderTaken?.()) return null; } catch { return null; }
  const at = c.mini.context?.workspace;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), GIT_RENAMES_MS); });
  try {
    const st = await Promise.race([Promise.resolve(status.call(git, {})), late]);
    if (c.mini.context?.workspace !== at || !st || typeof st !== "object" || !Array.isArray((st as { files?: unknown }).files)) return null;
    const renames = gitRenamesOf(st);
    const left = gone.filter((p) => !renames.has(p));
    const diff = git?.diff;
    if (!left.length || typeof diff !== "function") return renames;
    const { deleted, untracked } = unstagedOf(st, left);
    if (!deleted.length || !untracked.length) return renames;
    try { if (c.folderTaken?.()) return renames; } catch { return renames; }
    let df: unknown;
    try {
      df = await Promise.race([Promise.resolve(diff.call(git, { paths: [...deleted, ...untracked], includeUntracked: true })), late]);
    } catch {
      return renames;
    }
    if (c.mini.context?.workspace !== at) return null;
    for (const [from, to] of exactMovesOf(df, deleted, untracked)) if (!renames.has(from)) renames.set(from, to);
    return renames;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
