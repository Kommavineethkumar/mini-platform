// Changes since your last commit (Labs, `labsGitChanges`): a unified patch as `host.git diff` returns it, read exactly. Text
// in, text out: which file a part is about, its lines as rows of the Diff view, the first line that changed, and the file as it
// was in the last commit, worked out by taking the patch back out of the file on disk. Whatever does not fit is refused, never
// guessed: a wrong old text would put wrong lines back.
import type { DiffRow } from "../diff";

export interface PatchLine { kind: "ctx" | "add" | "del"; /** As in the patch, a trailing CR included. */ text: string; /** The last line of its side, with no line break after it. */ bare?: boolean }
export interface PatchHunk { a: number; an: number; b: number; bn: number; lines: PatchLine[] }
/** One file of a patch. */
export interface FilePatch {
  /** The names as written, still with git's `a/` and `b/` where it puts them; undefined on the side that has no file. */
  old?: string;
  now?: string;
  /** Git writes these two without a letter in front. */
  renamed: boolean;
  added: boolean;
  deleted: boolean;
  binary: boolean;
  /** Only its permissions, or its kind, are said to differ. */
  mode: boolean;
  hunks: PatchHunk[];
  /** The patch ends before this part does. */
  cut: boolean;
  /** The part as it came. */
  text: string;
}

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
/** Git's quoted form of a name: C escapes, with bytes as three octal digits. Returns the name and where the quotes end. */
function unquote(s: string): { name: string; end: number } | null {
  if (s[0] !== '"') return null;
  const bytes: number[] = [], enc = new TextEncoder();
  for (let i = 1; i < s.length;) {
    const c = String.fromCodePoint(s.codePointAt(i) ?? 0);
    if (c === '"') return { name: new TextDecoder().decode(new Uint8Array(bytes)), end: i + 1 };
    if (c !== "\\") { bytes.push(...enc.encode(c)); i += c.length; continue; }
    const octal = /^[0-3][0-7]{2}/.exec(s.slice(i + 1, i + 4)), esc = ESCAPES[s[i + 1] ?? ""];
    if (octal) { bytes.push(Number.parseInt(octal[0], 8)); i += 4; }
    else if (esc !== undefined) { bytes.push(esc); i += 2; }
    else return null;
  }
  return null;
}
/** A name alone on its line: quoted, or as it is up to the tab git puts after a name with a space in it. */
const nameOf = (s: string): string | undefined => { const name = unquote(s)?.name ?? s.replace(/\t$/, ""); return name === "/dev/null" ? undefined : name; };
/** The two names of `diff --git a/x b/x`. Only read when nothing else names the file, and then both are the same but for the letter. */
function headNames(rest: string): [string, string] | null {
  const first = unquote(rest);
  if (first) { const b = rest.slice(first.end + 1); return [first.name, unquote(b)?.name ?? b]; }
  const half = (rest.length - 1) / 2;
  return Number.isInteger(half) && rest[half] === " " ? [rest.slice(0, half), rest.slice(half + 1)] : null;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** The files of a patch, in its order. `cut`: the host left some of it out, so no part of it is known to be whole. */
export function readPatch(patch: string, cut = false): FilePatch[] {
  const out: FilePatch[] = [], lines = patch.split("\n");
  let i = 0;
  while (i < lines.length && !lines[i]?.startsWith("diff --git ")) i++;
  while (i < lines.length) {
    const start = i, names = headNames((lines[i] ?? "").slice(11));
    const f: FilePatch = { renamed: false, added: false, deleted: false, binary: false, mode: false, hunks: [], cut, text: "", ...(names ? { old: names[0], now: names[1] } : {}) };
    i++;
    for (; i < lines.length && !lines[i]?.startsWith("diff --git "); i++) {
      const l = lines[i] ?? "", h = HUNK.exec(l);
      if (h) { i = readHunk(lines, i, h, f); continue; }
      if (f.hunks.length) continue;
      if (l.startsWith("new file mode")) f.added = true;
      else if (l.startsWith("deleted file mode")) f.deleted = true;
      else if (l.startsWith("old mode")) f.mode = true;
      else if (l.startsWith("rename from ")) { f.renamed = true; f.old = nameOf(l.slice(12)); }
      else if (l.startsWith("rename to ")) { f.renamed = true; f.now = nameOf(l.slice(10)); }
      else if (l.startsWith("Binary files ") || l === "GIT binary patch") f.binary = true;
      else if (!f.renamed && l.startsWith("--- ")) f.old = nameOf(l.slice(4));
      else if (!f.renamed && l.startsWith("+++ ")) f.now = nameOf(l.slice(4));
    }
    if (f.added) delete f.old;
    if (f.deleted) delete f.now;
    f.text = lines.slice(start, i).join("\n").replace(/\n$/, "");
    out.push(f);
  }
  return out;
}

/** Read the hunk whose head is at `at`, by the counts in it, so a line that looks like a head is still a line. Returns its last line. */
function readHunk(lines: string[], at: number, h: RegExpExecArray, f: FilePatch): number {
  const hunk: PatchHunk = { a: Number(h[1]), an: h[2] === undefined ? 1 : Number(h[2]), b: Number(h[3]), bn: h[4] === undefined ? 1 : Number(h[4]), lines: [] };
  f.hunks.push(hunk);
  let a = hunk.an, b = hunk.bn, i = at + 1;
  const bare = () => { const last = hunk.lines[hunk.lines.length - 1]; if (last && lines[i]?.startsWith("\\")) { last.bare = true; i++; } };
  while (a > 0 || b > 0) {
    const l = lines[i], c = l?.[0];
    // An empty line stands for an empty unchanged one (git's diff.suppressBlankEmpty), but not after the patch's last line break.
    if (l === undefined || (l === "" && i === lines.length - 1)) break;
    if ((c === " " || l === "") && a > 0 && b > 0) { hunk.lines.push({ kind: "ctx", text: l.slice(1) }); a--; b--; }
    else if (c === "-" && a > 0) { hunk.lines.push({ kind: "del", text: l.slice(1) }); a--; }
    else if (c === "+" && b > 0) { hunk.lines.push({ kind: "add", text: l.slice(1) }); b--; }
    else break;
    i++;
    bare();
  }
  if (a > 0 || b > 0) f.cut = true;
  return i - 1;
}

/** Whether a name in a patch is `path`: as it is, or behind the one letter git puts in front (which a setting can change or drop). */
const isName = (name: string | undefined, path: string): boolean => name !== undefined && (name === path || (name[1] === "/" && name.slice(2) === path));

export interface PathPatch { /** What turned the old file into the one there now, or made it. */ now?: FilePatch; /** The file was taken out of git: with `now`, git knows nothing yet of the file that is there. */ gone?: FilePatch }
export function patchOf(files: readonly FilePatch[], path: string): PathPatch {
  const now = files.find((f) => isName(f.now, path)), gone = files.find((f) => f.deleted && isName(f.old, path));
  return { ...(now ? { now } : {}), ...(gone ? { gone } : {}) };
}

// ------------------------------------------------------------------ the text before

const noCr = (s: string): string => (s.endsWith("\r") ? s.slice(0, -1) : s);
/** The same line, whatever its line break: git may keep plain ones and write Windows ones to disk. */
const same = (a: string | undefined, b: string): boolean => a !== undefined && (a === b || noCr(a) === noCr(b));
/** A byte that was not text when the host read it. */
const LOST = "\uFFFD";

/** `text` with the patch taken back out of it, or null when the two do not fit together exactly. */
export function takeOut(text: string, f: FilePatch): string | null {
  if (f.binary || f.cut) return null;
  if (!f.hunks.length) return text;
  const now = text.split("\n");
  const ends = now[now.length - 1] === "";
  if (ends) now.pop();
  const out: string[] = [];
  let at = 0, oldBare = false, nowBare = false;
  for (const h of f.hunks) {
    const start = h.bn ? h.b - 1 : h.b;
    if (start < at || start > now.length) return null;
    while (at < start) out.push(now[at++] ?? "");
    if (out.length !== (h.an ? h.a - 1 : h.a)) return null;
    for (const l of h.lines) {
      if (l.kind === "del") { if (l.text.includes(LOST)) return null; out.push(l.text); }
      else {
        if (!same(now[at], l.text)) return null;
        if (l.kind === "ctx") out.push(now[at] ?? "");
        at++;
      }
      if (l.bare && l.kind !== "add") oldBare = true;
      if (l.bare && l.kind !== "del") nowBare = true;
    }
  }
  // Whether the file ends with a line break is part of what must fit. A patch that stops before the end says nothing of it.
  const toEnd = at === now.length;
  if (toEnd ? now.length > 0 && nowBare === ends : nowBare || oldBare) return null;
  while (at < now.length) out.push(now[at++] ?? "");
  return out.length ? out.join("\n") + ((toEnd ? !oldBare : ends) ? "\n" : "") : "";
}

/** The file in the last commit: its text, "new" when it was not in there, or null when it can't be told exactly. */
export function textBefore(disk: string, p: PathPatch): string | "new" | null {
  // The old file whole, as the lines that went.
  if (p.gone) return p.gone.hunks.length || p.gone.binary || p.gone.cut ? takeOut("", p.gone) : "";
  if (!p.now) return disk;
  return p.now.added ? "new" : takeOut(disk, p.now);
}

// ------------------------------------------------------------------ rows

/** The part as rows of the Diff view, with the stretches in between that did not change counted. `total`: lines the file has now. */
export function rowsOf(f: FilePatch, total?: number): DiffRow[] {
  const rows: DiffRow[] = [];
  let next = 1;
  for (const h of f.hunks) {
    let a = h.an ? h.a : h.a + 1, b = h.bn ? h.b : h.b + 1;
    if (b > next) rows.push({ kind: "gap", count: b - next });
    for (const l of h.lines) {
      const text = noCr(l.text);
      if (l.kind === "ctx") rows.push({ kind: "ctx", a: a++, b: b++, text });
      else if (l.kind === "del") rows.push({ kind: "del", a: a++, text });
      else rows.push({ kind: "add", b: b++, text });
    }
    next = b;
  }
  if (rows.length && !f.cut && !f.deleted && total !== undefined && total >= next) rows.push({ kind: "gap", count: total - next + 1 });
  return rows;
}

/** The first line of the file as it is now that is new or changed, or that stands where lines went. */
export function firstLine(f: FilePatch | undefined): number | undefined {
  const h = f?.hunks[0];
  if (!h) return undefined;
  let b = h.bn ? h.b : h.b + 1;
  for (const l of h.lines) { if (l.kind !== "ctx") return Math.max(1, b); b++; }
  return undefined;
}

/** Every line's break went from one kind to the other, so as a patch each line reads as taken out and put in again. */
export function breaksChanged(f: FilePatch): boolean {
  const cr = (kind: PatchLine["kind"]) => { const l = f.hunks.flatMap((h) => h.lines).filter((x) => x.kind === kind); return l.length ? (l.every((x) => x.text.endsWith("\r")) ? 1 : l.some((x) => x.text.endsWith("\r")) ? 2 : 0) : -1; };
  const was = cr("del"), now = cr("add");
  return (was === 0 && now === 1) || (was === 1 && now === 0);
}
