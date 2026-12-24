// The same file in another project (Labs: `labs.projectdesk`; docs/design/projects.md, "In the Editor"): where it would be in each of the
// workspace's other projects, which parts of the two differ, and the edit that brings a part over. Pure; ./useTwins does the asking.
import { type DeskProject, deskFolderIn, deskProjectAt, type ProjectDesk } from "@mini/kit";
import { type DiffRow, type LineRow, splitLines } from "../diff";

/** A file at the same path below another project's folder. */
export interface Twin { project: DeskProject; path: string }
export interface TwinPlaces { /** The project whose folder holds the file. */ of: DeskProject; places: Twin[] }

/** Projects asked for the file, the ones opened last. */
export const TWINS_MAX = 12;

/**
 * Where the same file would be in the other projects, or null when the file is in no project's folder. Only folders count here: a file
 * put in a project by hand from elsewhere has no path below its folder. A place that a third project's own folder holds is that one's.
 */
export function twinPlaces(word: ProjectDesk | null, path: string | null): TwinPlaces | null {
  if (!word || !path) return null;
  const folders: ProjectDesk = { ...word, here: null, projects: word.projects.map((p) => ({ ...p, ids: new Set<string>() })) };
  const real = (p: DeskProject | null) => (p ? word.projects.find((q) => q.id === p.id) ?? null : null);
  const of = real(deskProjectAt(folders, path)), home = of && deskFolderIn(of);
  if (!of || !home) return null;
  const rest = path.slice(home.length + 1), places: Twin[] = [];
  for (const project of word.projects) {
    const folder = deskFolderIn(project), at = `${folder}/${rest}`;
    if (!folder || folder === home || deskProjectAt(folders, at)?.id !== project.id) continue;
    places.push({ project, path: at });
    if (places.length === TWINS_MAX) break;
  }
  return { of, places };
}

/** A part that differs. Lines count from 1; a side without lines ends one before it begins. */
export interface TwinPart { theirs: number; theirsTo: number; ours: number; oursTo: number }

/** The runs of changed lines, in order: one for each run the Diff view draws. `rows`: every line, the other project's file as the old side. */
export function twinParts(rows: readonly LineRow[]): TwinPart[] {
  const out: TwinPart[] = [];
  let a = 0, b = 0, open: TwinPart | null = null;
  for (const r of rows) {
    if (r.kind === "ctx") { open = null; a++; b++; continue; }
    if (!open) { open = { theirs: a + 1, theirsTo: a, ours: b + 1, oursTo: b }; out.push(open); }
    if (r.kind === "del") open.theirsTo = ++a; else open.oursTo = ++b;
  }
  return out;
}

/** Whether a row begins such a run. */
export const beginsPart = (rows: readonly DiffRow[], i: number): boolean => {
  const still = (r: DiffRow | undefined) => !r || r.kind === "ctx" || r.kind === "gap";
  return !still(rows[i]) && still(rows[i - 1]);
};

export interface TwinEdit { from: number; to: number; insert: string }

/**
 * The edits that give this file the other one's lines in `parts`. Places are those of the text with "\n" between its lines, as the
 * Editor holds it whatever the file on disk has; a save writes the file's own line endings back. All parts together make the other text.
 */
export function twinEdits(ours: string, theirs: string, parts: readonly TwinPart[]): TwinEdit[] {
  const mine = splitLines(ours), other = splitLines(theirs), starts = [0];
  for (const l of mine) starts.push((starts[starts.length - 1] ?? 0) + l.length + 1);
  const start = (line: number) => starts[line - 1] ?? 0, end = (line: number) => start(line) + (mine[line - 1]?.length ?? 0), whole = end(mine.length);
  return parts.map((p) => {
    const text = other.slice(p.theirs - 1, p.theirsTo).join("\n"), last = p.oursTo >= mine.length;
    // Lines only the other has go in with a line break of their own: after them, or at the end of the file before them.
    if (p.oursTo < p.ours) return p.ours > mine.length ? { from: whole, to: whole, insert: `\n${text}` } : { from: start(p.ours), to: start(p.ours), insert: `${text}\n` };
    // Lines only this file has take the line break after them along, and at the end of the file the one before them.
    if (p.theirsTo < p.theirs) return last ? { from: Math.max(0, start(p.ours) - 1), to: whole, insert: "" } : { from: start(p.ours), to: start(p.oursTo + 1), insert: "" };
    return { from: start(p.ours), to: end(p.oursTo), insert: text };
  });
}

/** What a project is called in a sentence. Its name is left out while someone else may be looking. */
export const twinName = (p: Pick<DeskProject, "name">): string => p.name || "another project";

const span = (from: number, to: number): string => (from === to ? `line ${from}` : `lines ${from} to ${to}`);
/** What stands before a part, what its button says, and the button's whole name, which tells it from the others. */
export function partWords(p: TwinPart, there: string): { head: string; button: string; name: string; done: string } {
  if (p.theirsTo < p.theirs) {
    const at = span(p.ours, p.oursTo);
    return { head: `Only here: ${at}`, button: "Remove here", name: `Remove ${at}, not in ${there}`, done: `Removed ${at}` };
  }
  const at = span(p.theirs, p.theirsTo);
  return { head: p.oursTo < p.ours ? `Only in ${there}: ${at}` : `Different: ${span(p.ours, p.oursTo)}`, button: "Bring over", name: `Bring over ${at} from ${there}`, done: `Brought over ${at}` };
}

/** Why the other file can't be compared with. */
export type TwinTrouble = "gone" | "folder" | "large" | "binary" | "unread";
export function troubleTitle(t: TwinTrouble, name: string, there: string): string {
  switch (t) {
    case "gone": return `${name} is not in ${there} anymore`;
    case "folder": return `${name} is a folder in ${there} now`;
    case "large": return `${name} in ${there} is too large to compare`;
    case "binary": return `${name} in ${there} can't be shown as text`;
    default: return `${name} in ${there} could not be read`;
  }
}
