// The lines that hold what was typed (state/fileLines.ts), as rows of the launcher: under the file or note they stand in, "Show
// more lines" after the last of them, and the words for when there are none. Pure.
import { headOf } from "../../state/headOf";
import { FILES_APP, NOTES_APP, type CrossHit } from "../../state/crossSearch";
import { MORE, holdsPhrase, leftOutWords, linesIn, type FoundLine, type LineGroup, type Limits, type LinesAsk, type LinesFound } from "../../state/fileLines";
import type { PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";

const PREFIX = "line:", GROUP = "lines:";
export const LINES_MORE_ID = "lines:more";

export interface LineRow extends CrossHit { phrase: string; /** Where the phrase stands in the row's title. */ marks: FoundLine["marks"] }
/** The matching line a row is, or null for any other row. */
export const lineOf = (it: PaletteItem | undefined): LineRow | null => (it?.id.startsWith(PREFIX) ? (it.data as LineRow) : null);

function lineRow(g: LineGroup, l: FoundLine, phrase: string, workspace: string): PaletteItem {
  const appId = g.of === "file" ? FILES_APP : NOTES_APP;
  const hit: LineRow = { id: `${PREFIX}${g.of}:${g.ref}:${l.n}`, kind: g.of, title: g.name, appId, ref: g.ref, line: l.n, workspace, phrase, hay: l.whole, marks: l.marks };
  return { id: hit.id, kind: g.of, title: l.text, icon: g.of === "note" ? "note" : "file", data: hit };
}

/** One group for each file or note, named by its path or title; the last one ends with the way to more. */
export function lineGroups(f: LinesFound, phrase: string, limits: Limits): PaletteGroup[] {
  const out = f.groups.map((g): PaletteGroup => ({ kind: g.of, key: `${GROUP}${g.of}:${g.ref}`, title: g.of === "note" ? `${g.name} · Note` : g.ref, items: g.lines.map((l) => lineRow(g, l, phrase, f.workspace)) }));
  const last = out.at(-1);
  if (last && f.more && limits.all < MORE.all) last.items.push({ id: LINES_MORE_ID, kind: "view", title: "Show more lines", icon: "more", data: {} });
  return out;
}

/** What was found for other words, while the lines for these are on their way: those of them that have these words too. */
export const carried = (f: LinesFound, phrase: string): LinesFound => ({
  ...f, done: false, more: false,
  groups: f.groups.map((g) => ({ ...g, lines: g.lines.flatMap((l) => linesIn(l.whole, phrase, 1).lines.map((x) => ({ ...x, n: l.n }))) })).filter((g) => g.lines.length),
});

const LEADS: ReadonlySet<string> = new Set(["calc", "quicklink"]);
/**
 * The lines in the launcher's list: first, after `keep` groups and an answer. A file or note whose lines are listed is not listed
 * once more for holding the words, only for being called by them, and then it comes before the lines when one place is looked in.
 */
export function placeLines(groups: PaletteGroup[], mine: readonly PaletteGroup[], ask: LinesAsk | null, keep: number, onlyHere: boolean): PaletteGroup[] {
  if (!ask || !mine.length) return groups;
  const have = new Set(mine.map((g) => g.key));
  const called = (it: PaletteItem) => holdsPhrase({ title: (it.data as CrossHit).title ?? it.title }, ask.phrase);
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((it) => !((it.kind === "file" || it.kind === "note") && have.has(`${GROUP}${it.kind}:${(it.data as CrossHit).ref}`) && (it.kind === "note" || !called(it)))) })).filter((g) => g.items.length);
  if (onlyHere) return [...rest, ...mine];
  let at = Math.min(keep, rest.length);
  while (LEADS.has(rest[at]?.kind ?? "")) at++;
  return [...rest.slice(0, at), ...mine, ...rest.slice(at)];
}

/** With the words in quotes, what an app found stays only if it has them exactly. A file's words are in its lines, so here only its name counts. */
export const keepsPhrase = (h: CrossHit, phrase: string): boolean => holdsPhrase(h.kind === "file" || h.kind === "recent" ? { title: h.title } : h, phrase);

const short = (s: string): string => (s.length > 60 ? `${headOf(s, 60)}…` : s);
/** What the list says while it has no line to show; null when it need not say anything. */
export function linesSay(ask: LinesAsk | null, f: LinesFound | null): string | null {
  if (!ask?.sure || f?.groups.length) return null;
  if (!f?.done) return `Looking for lines with “${short(ask.phrase)}”…`;
  if (f.left.missing) return `There is no folder called “${short(f.left.missing)}” in this workspace.`;
  const files = ask.files && !f.left.noFolder;
  if (!files && !ask.notes) return "This workspace has no folder, so there are no files to look in.";
  const where = ask.folder ? `in ${short(ask.folder)}` : files && ask.notes ? "in your files and notes" : files ? "in your files" : "in your notes";
  return `No line ${where} has “${short(ask.phrase)}”.`;
}

/** The one quiet line under the list: what was not looked through, or that there are more lines than are listed. */
export const linesNotice = (ask: LinesAsk | null, f: LinesFound | null, limits: Limits): string | null =>
  !ask || !f || (!ask.sure && !f.groups.length) || f.left.missing ? null
    : leftOutWords(f) ?? (f.done && f.more && limits.all >= MORE.all ? "There are more lines than these. Add a word, or a folder like “in plans/”, to find the right one." : null);
