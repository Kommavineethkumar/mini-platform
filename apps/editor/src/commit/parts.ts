// Review and commit (Labs, `labsCommit`), one change of a file at a time: which parts a file's change has, which of them are
// ticked, and putting one back. A part is one piece of the patch, told apart by what it says, not by its number, so a choice stays
// on it while the file is saved again. Pure; stageParts.ts tells git.
import { type PatchHunk, patchOf, readPatch } from "../gitchanges/patch";

export interface Part extends PatchHunk { id: string }
/** What a tick needs of a part: which one, and the lines of the last commit it stands on. */
export interface PartMark { id: string; a: number; an: number }
/** The parts of a file as they were seen, and the ones that stay out. */
export interface Picks { parts: readonly PartMark[]; off: readonly string[] }

/** More parts than this are not picked one by one: git is asked several times for each. */
export const MOST_PARTS = 200;

const idOf = (h: PatchHunk): string => `${h.a},${h.an}:${h.lines.map((l) => `${l.kind === "ctx" ? " " : l.kind === "add" ? "+" : "-"}${l.text}${l.bare ? "\\" : ""}`).join("\n")}`;

/**
 * The parts of the change of `path`, when they can be told apart and taken one by one: not for a file that is new, gone, renamed or
 * not text, nor when the patch is not whole or lost a character on the way.
 */
export function partsOf(patch: string, path: string, cut = false): Part[] | null {
  const files = readPatch(patch, cut), f = patchOf(files, path).now;
  if (files.length !== 1 || !f || f.cut || f.binary || f.mode || f.added || f.deleted || f.renamed || !f.hunks.length || f.hunks.length > MOST_PARTS || f.text.includes("\uFFFD")) return null;
  return f.hunks.map((h) => ({ ...h, id: idOf(h) }));
}

const mark = ({ id, a, an }: PartMark): PartMark => ({ id, a, an });
/** The same place in the last commit's text. A part that only adds stands between two lines. */
const meets = (x: PartMark, y: PartMark): boolean => x.a <= y.a + y.an && y.a <= x.a + x.an;

/** The choice carried over to the parts there are now: what was kept out stays out also when it was edited since. */
export function carry(was: Picks | undefined, parts: readonly PartMark[]): Picks {
  const known = new Set(was?.parts.map((p) => p.id)), off = new Set(was?.off), out = was?.parts.filter((p) => off.has(p.id)) ?? [];
  return { parts: parts.map(mark), off: parts.filter((p) => off.has(p.id) || (!known.has(p.id) && out.some((o) => meets(o, p)))).map((p) => p.id) };
}
export const sameParts = (a: readonly PartMark[], b: readonly PartMark[]): boolean => a.length === b.length && a.every((p, i) => p.id === b[i]?.id);

/** The parts that go in. */
export const picked = (p: Picks): string[] => { const off = new Set(p.off); return p.parts.flatMap((x) => (off.has(x.id) ? [] : [x.id])); };
export const pick = (p: Picks, id: string, yes: boolean): Picks => ({ parts: p.parts, off: yes ? p.off.filter((x) => x !== id) : [...p.off.filter((x) => x !== id), id] });

/** How many lines a part adds and removes. */
export const sizeOf = (h: PatchHunk): { added: number; removed: number } => ({ added: h.lines.filter((l) => l.kind === "add").length, removed: h.lines.filter((l) => l.kind === "del").length });
/** The first line of the file as it is now that a part is about. */
export function lineOf(h: PatchHunk): number {
  let b = h.bn ? h.b : h.b + 1;
  for (const l of h.lines) { if (l.kind !== "ctx") return Math.max(1, b); b++; }
  return Math.max(1, b);
}

const bareOf = (s: string): string => (s.endsWith("\r") ? s.slice(0, -1) : s);
/** The file's lines, each with its own line break, the last one perhaps without. */
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** `text` with one part of its change taken back, or null when the text no longer reads as the patch says. */
export function withoutPart(text: string, h: PatchHunk): string | null {
  const now = linesOf(text), at = h.bn ? h.b - 1 : h.b, out: string[] = [];
  // git may keep plain line breaks and write Windows ones to disk: a line that comes back gets the ones the file has.
  const windows = now.length > 0 && now.every((l) => !l.endsWith("\n") || l.endsWith("\r\n")) && now.some((l) => l.endsWith("\n")) && !h.lines.some((l) => l.text.endsWith("\r"));
  let i = at;
  for (const l of h.lines) {
    if (l.kind === "del") { out.push(l.text + (l.bare ? "" : windows ? "\r\n" : "\n")); continue; }
    const here = now[i++];
    if (here === undefined || bareOf(here.replace(/\n$/, "")) !== bareOf(l.text) || here.endsWith("\n") === !!l.bare) return null;
    if (l.kind === "ctx") out.push(here);
  }
  return [...now.slice(0, at), ...out, ...now.slice(i)].join("");
}

/** The last commit's text with the parts named in `ids` put in: what git is to hold once exactly those are staged. */
export function withParts(before: string, parts: readonly Part[], ids: ReadonlySet<string>): string | null {
  const old = linesOf(before), out: string[] = [];
  let at = 0;
  for (const h of parts) {
    if (!ids.has(h.id)) continue;
    const start = h.an ? h.a - 1 : h.a;
    if (start < at) return null;
    out.push(...old.slice(at, start));
    at = start;
    for (const l of h.lines) {
      if (l.kind !== "add" && old[at++] !== l.text + (l.bare ? "" : "\n")) return null;
      if (l.kind !== "del") out.push(l.text + (l.bare ? "" : "\n"));
    }
  }
  return [...out, ...old.slice(at)].join("");
}

/** A patch of one file with only some of its parts, for reading. */
export function patchWith(patch: string, path: string, off: ReadonlySet<string>): string {
  const f = patchOf(readPatch(patch), path).now;
  if (!f || !off.size) return patch;
  const lines = f.text.split("\n"), gone = new Set<number>();
  for (const h of f.hunks) if (off.has(idOf(h))) for (let i = h.from; i <= h.to; i++) gone.add(i);
  return lines.filter((_, i) => !gone.has(i)).join("\n");
}
