// An import before it happens: which notes are new, which are here already, what is left out and why, and what stays behind.
// The preview and the import both come from here, so what the person was shown is what is added. Pure.
import { MAX_TEXT, titleOf } from "../core";
import { IMPORT_NOTES, TOO_LONG, TOOLS, count, markOf, notesWord, type NewNote } from "./model";
import type { Behind, LeftOut, Reading } from "./read";
import { PICTURE_BYTES, comingIn, type Coming } from "./pictures";
import { folderTag, withTags } from "./tags";

export interface Ready {
  note: NewNote;
  title: string;
  mark: string;
  /** Its marks with the other answer about the folder's tag, and as earlier versions of Notes read it: the same note, brought in before that way. */
  others?: string[];
  /** Its text with a place for each picture, when it has any. */
  shown?: string;
}
export interface Prepared {
  notes: Ready[];
  left: LeftOut[];
  /** Whether any note is in a folder, and one such tag to show. */
  folders: { example: string | null; without: number } | null;
}

/** Each note with its tags on it, and its mark. `folderTags`: its folders as a tag too. */
export function prepare(reading: Reading, folderTags: boolean): Prepared {
  const notes: Ready[] = [], left = [...reading.left], twins = new Map<string, string>();
  let example: string | null = null, inFolders = 0;
  const without = new Set<string>();
  for (const d of reading.drafts) {
    const folder = d.folders.length && !d.exact ? folderTag(d.folders) : null;
    if (d.folders.length && !d.exact) {
      inFolders++;
      if (folder) example ??= folder; else without.add(d.folders.join("/"));
    }
    const tagged = (on: boolean, of: { text: string; tags: string[] } = { text: d.note.text, tags: d.tags }): string => (d.exact ? of.text : withTags(of.text, on && folder ? [...of.tags, folder] : of.tags));
    const text = tagged(folderTags);
    const title = titleOf(text), mark = markOf(text);
    if (text.length > MAX_TEXT) { left.push({ name: title, reason: TOO_LONG }); continue; }
    if (twins.has(mark)) { left.push({ name: title, reason: "The same note is in these files more than once" }); continue; }
    twins.set(mark, title);
    const ways = folder ? [folderTags, !folderTags] : [folderTags], others = [...ways.slice(1).map((on) => markOf(tagged(on))), ...(d.before ?? []).flatMap((was) => ways.map((on) => markOf(tagged(on, was))))];
    notes.push({ note: { ...d.note, text }, title, mark, ...(others.length ? { others } : {}),
      // The tags stand after the words, and after the pictures the same way.
      ...(d.shown === undefined ? {} : { shown: d.shown + text.slice(d.note.text.trimEnd().length) }) });
  }
  return { notes, left, folders: inFolders ? { example, without: without.size } : null };
}

/** The mark a note was added with, by the mark its words have in the export: they differ where it came with pictures (keepPictures.ts). */
export type AddedAs = ReadonlyMap<string, string>;
const allMarks = (n: Ready, was: AddedAs): string[] => {
  const own = [n.mark, ...(n.others ?? [])];
  return [...new Set([...own, ...own.flatMap((m) => was.get(m) ?? [])])];
};
/** The marks to ask about for these notes. */
export const marksOf = (notes: readonly Ready[], was: AddedAs = new Map()): string[] => notes.flatMap((n) => allMarks(n, was));

export interface Plan { adds: Ready[]; known: number; /** New ones past what one import adds. */ over: number }

export function planImport(notes: readonly Ready[], here: ReadonlySet<string>, copies: boolean, was: AddedAs = new Map()): Plan {
  const known = (n: Ready): boolean => allMarks(n, was).some((m) => here.has(m));
  const fresh = copies ? [...notes] : notes.filter((n) => !known(n));
  return { adds: fresh.slice(0, IMPORT_NOTES), known: notes.filter(known).length, over: Math.max(0, fresh.length - IMPORT_NOTES) };
}

// ------------------------------------------------------------------ in words

const and = (parts: string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

/** "128 notes from Notion to add." */
export function addWords(plan: Plan, tool: Reading["tool"]): string {
  if (!plan.adds.length) return plan.known ? "Nothing to add. These notes are already here." : "There are no notes to add in these files.";
  return `${notesWord(plan.adds.length)} from ${TOOLS[tool]} to add.`;
}
export const knownWords = (known: number): string => (known === 1 ? "1 note is already here, so it is not added again." : `${notesWord(known)} are already here, so they are not added again.`);
export const overWords = (over: number): string => `One import adds at most 5,000 notes. Import these files again afterwards for the other ${notesWord(over).replace(/^1 note$/, "one")}.`;

/** What does not come along, a sentence each. */
export function behindWords(b: Behind): string[] {
  const things = and([...(b.pictures ? [count(b.pictures, "picture")] : []), ...(b.files ? [count(b.files, "other file")] : [])]);
  const one = b.pictures + b.files === 1;
  return [
    ...(things ? [`${things} ${one ? "does" : "do"} not come along.${b.marked ? ` The text says where ${one ? "it was" : "they were"}.` : ""}`] : []),
    ...(b.reminders ? [`${count(b.reminders, "reminder")} ${b.reminders === 1 ? "does" : "do"} not come along.`] : []),
    ...(b.locked ? [`${count(b.locked, "locked passage")} ${b.locked === 1 ? "stays" : "stay"} in Evernote.`] : []),
    ...(b.archived ? [`${b.archived === 1 ? "1 archived note comes" : `${notesWord(b.archived).replace(" ", " archived ")} come`} in as an ordinary note${b.archived === 1 ? "" : "s"}, as Notes has no archive.`] : []),
    ...(b.trashed ? [`${notesWord(b.trashed)} in the trash ${b.trashed === 1 ? "is" : "are"} left there.`] : []),
  ];
}

// ------------------------------------------------------------------ pictures

const NONE: Coming = { come: 0, bytes: 0, stay: { kind: 0, large: 0, missing: 0, full: 0 } };
/** The pictures the notes of this plan show. */
export const picturesOf = (plan: Plan, reading: Reading): Coming => (reading.pictures ? comingIn(reading.pictures.found, plan.adds.map((n) => n.shown)) : NONE);

export const sizeWords = (bytes: number): string => (bytes < 1000 * 1000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`);
export const comeWords = (c: Coming): string => (c.come === 1 ? `1 picture comes along (${sizeWords(c.bytes)}). It is kept in your Pictures folder.` : `${count(c.come, "picture")} come along (${sizeWords(c.bytes)}). They are kept in your Pictures folder.`);

/** Which pictures do not come along and why, a sentence each. */
export function stayWords(c: Coming, more: { unused: number; web: number }): string[] {
  const { kind, large, missing, full } = c.stay, all = kind + large + missing + full, is = (n: number): string => (n === 1 ? "is" : "are");
  const why = and([
    ...(kind ? [`${kind} ${is(kind)} of a kind notes can't show`] : []),
    ...(large ? [`${large} ${is(large)} larger than ${PICTURE_BYTES / 1024 / 1024} MB`] : []),
    ...(missing ? [`${missing} ${is(missing)} not in these files`] : []),
    ...(full ? [`${full} ${is(full)} more than one import can hold`] : []),
  ]);
  return [
    ...(all ? [`${count(all, "picture")} ${all === 1 ? "does" : "do"} not come along: ${all === 1 ? why.replace(/^1 /, "it ") : why}. The text says where ${all === 1 ? "it was" : "they were"}.`] : []),
    ...(more.web ? [`${count(more.web, "picture")} on the web ${more.web === 1 ? "stays a link" : "stay links"}.`] : []),
    ...(more.unused ? [`${count(more.unused, "picture")} that no note shows ${more.unused === 1 ? "is" : "are"} left out.`] : []),
  ];
}
export const OFFER = "To bring the pictures too, turn on “Pictures in notes” in Settings › Advanced › Labs.";
