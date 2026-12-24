// An import before it happens: which notes are new, which are here already, what is left out and why, and what stays behind.
// The preview and the import both come from here, so what the person was shown is what is added. Pure.
import { MAX_TEXT, titleOf } from "../core";
import { IMPORT_NOTES, TOO_LONG, TOOLS, count, markOf, notesWord, type NewNote } from "./model";
import type { Behind, LeftOut, Reading } from "./read";
import { folderTag, withTags } from "./tags";

export interface Ready { note: NewNote; title: string; mark: string }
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
    const text = d.exact ? d.note.text : withTags(d.note.text, folderTags && folder ? [...d.tags, folder] : d.tags);
    const title = titleOf(text), mark = markOf(text);
    if (text.length > MAX_TEXT) { left.push({ name: title, reason: TOO_LONG }); continue; }
    if (twins.has(mark)) { left.push({ name: title, reason: "The same note is in these files more than once" }); continue; }
    twins.set(mark, title);
    notes.push({ note: { ...d.note, text }, title, mark });
  }
  return { notes, left, folders: inFolders ? { example, without: without.size } : null };
}

export interface Plan { adds: Ready[]; known: number; /** New ones past what one import adds. */ over: number }

export function planImport(notes: readonly Ready[], here: ReadonlySet<string>, copies: boolean): Plan {
  const fresh = copies ? [...notes] : notes.filter((n) => !here.has(n.mark));
  return { adds: fresh.slice(0, IMPORT_NOTES), known: notes.filter((n) => here.has(n.mark)).length, over: Math.max(0, fresh.length - IMPORT_NOTES) };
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
