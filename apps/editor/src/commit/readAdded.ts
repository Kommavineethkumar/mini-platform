// The lines a commit adds, for the last look before it (leftovers.ts): one question to git for all the files, and from disk only the
// files where the lines around decide. Nothing read here is kept or goes anywhere.
import { type FilePatch, noCr, patchOf, readPatch } from "@mini/kit/src/gitPatch";
import { fsx } from "../files";
import { MAX_OPEN_BYTES } from "../paths";
import type { CommitHost, CommitState } from "./job";
import { type Added, type AddedLine, LARGE_BYTES, keptOut, wantsText } from "./leftovers";
import { type Change, locked } from "./model";
import { gitHere } from "../repos/here";

/** Files read one by one when git's answer was cut, or a new file is too long for it. */
const MOST_ALONE = 30;
/** Files read whole. */
const MOST_WHOLE = 100;

function addedIn(f: FilePatch): { lines: AddedLine[]; gone: string[] } {
  const lines: AddedLine[] = [], gone: string[] = [];
  for (const h of f.hunks) { let b = h.b; for (const l of h.lines) if (l.kind === "del") gone.push(noCr(l.text)); else { if (l.kind === "add") lines.push({ line: b, text: noCr(l.text) }); b++; } }
  return { lines, gone };
}

/** `missed`: how many files could not be looked through. */
export async function readAdded(host: CommitHost, s: CommitState, changes: readonly Change[]): Promise<{ files: Added[]; missed: number }> {
  const all = changes.filter((c) => c.kind !== "deleted" && c.kind !== "repo" && c.kind !== "conflict");
  // What is in node_modules is told by its name.
  const read = all.filter((c) => c.kind !== "new" || !folderOut(c.path)), files: Added[] = [], alone: Change[] = [];
  const d = s.head && read.length ? await gitHere.diff({ repo: s.repo, base: "HEAD", includeUntracked: true, paths: read.flatMap((c) => c.paths) }) : null;
  const parts = d ? readPatch(d.patch ?? "", d.truncated) : [], whole = parts.length && d?.truncated ? parts[parts.length - 1] : undefined;
  const base = (c: Change) => ({ path: c.path, fresh: c.kind === "new", ...(locked(c, s.doing) ? { brought: true } : {}) });
  for (const c of all) {
    if (!read.includes(c)) { files.push({ ...base(c), lines: [], gone: [] }); continue; }
    const p = patchOf(parts, c.path), f = p.now;
    // The end of a cut answer may be missing from its last part.
    if (f && !f.binary && f !== whole) { const own = addedIn(f); files.push({ ...base(c), lines: own.lines, gone: p.gone ? [...own.gone, ...addedIn(p.gone).gone] : own.gone }); }
    else if (f && !f.binary) alone.push(c);
    else if (c.kind === "new" || d?.truncated || !d) alone.push(c);
    else files.push({ ...base(c), lines: [], gone: [] });
  }
  let missed = 0;
  await Promise.all(alone.map(async (c, i) => {
    const size = c.kind === "new" ? await fsx.stat(c.path).then((x) => x.size, () => 0) : 0, own: Added = { ...base(c), lines: [], gone: [], size };
    files.push(own);
    if (size > LARGE_BYTES) return;
    if (i >= MOST_ALONE) { missed++; return; }
    const one = await host.diff(c).catch(() => null);
    if (!one) { missed++; return; }
    if (one.binary) { if (size > MAX_OPEN_BYTES) missed++; return; }
    own.lines = one.rows.flatMap((r) => (r.kind === "add" ? [{ line: r.b ?? 1, text: noCr(r.text) }] : []));
    own.gone = one.rows.flatMap((r) => (r.kind === "del" ? [noCr(r.text)] : []));
  }));
  await Promise.all(files.filter(wantsText).slice(0, MOST_WHOLE).map(async (f) => { const text = await fsx.read(f.path).catch(() => undefined); if (text !== undefined) f.text = text.replace(/\r\n/g, "\n"); }));
  const at = new Map(all.map((c, i) => [c.path, i]));
  return { files: files.sort((a, b) => (at.get(a.path) ?? 0) - (at.get(b.path) ?? 0)), missed };
}

function folderOut(path: string): boolean { const why = keptOut(path); return !!why && "folder" in why; }
