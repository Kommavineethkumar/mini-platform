// "Back up notes" (`notes.backup.v1`): many notes as Markdown files, some at a time. Pure: bundled into worker.js. Each file is
// what `notes.export.v1` gives for the note. Whoever asked saves the files; nothing here touches the disk.
import { clampLimit, requireId, titleOf, type Note, wrongInput } from "./core";
import { exportFileName, noteMarkdown } from "./portable";
import { msOf } from "./todos/list";

/** One answer holds at most this many notes, and about this many bytes of them (one note always fits). */
export const BACKUP_MOST = 200;
export const BACKUP_BYTES = 1_000_000;
/** The most one answer holds when it is asked for by `limit`: enough for a whole library in one go for nearly everybody. */
export const BACKUP_ALL = 2000;
export const BACKUP_ALL_BYTES = 8_000_000;

/** Which notes, in words, for a recipe's choice. `sinceMs` says it to the moment. */
const CHANGED: Readonly<Record<BackupChanged, number>> = { anyTime: 0, last7Days: 7, last30Days: 30 };
export type BackupChanged = "anyTime" | "last7Days" | "last30Days";
export interface BackupInput { sinceMs?: number; changed?: BackupChanged; limit?: number; cursor?: string; /** Adds a file that says so when not all of them fit, for a caller that asks once. */ sayWhatIsLeft?: boolean }
export interface BackupFile { name: string; content: string }
export interface BackupAnswer { files: BackupFile[]; count: number; text: string; cursor?: string; /** Notes passed over in this answer because their words can't be read (cut short, or written by a newer Notes). Left out when there are none. */ notRead?: number }
export interface BackupAsk { since: number; limit: number; cursor?: string; sayLeft?: true }
/** Named so that it stands first in the folder. */
export const LEFT_FILE = "0 Not all notes are here.md";

export function backupAsk(input: BackupInput | undefined, now: number): BackupAsk {
  const cursor = input?.cursor;
  // The cursor is the last note of the call before; an empty one is where a recipe starts.
  if (cursor !== undefined && cursor !== null && cursor !== "") {
    try { requireId(cursor); } catch { throw wrongInput('"cursor" must be the cursor of the answer before'); }
  }
  const changed = input?.changed;
  if (changed !== undefined && changed !== null && !Object.hasOwn(CHANGED, changed)) throw wrongInput('"changed" must be anyTime, last7Days or last30Days');
  const days = changed ? CHANGED[changed] : 0;
  return { since: msOf(input?.sinceMs, "sinceMs") ?? (days ? now - days * 86_400_000 : 0), limit: clampLimit(input?.limit, BACKUP_MOST, BACKUP_ALL), ...(cursor ? { cursor } : {}), ...(input?.sayWhatIsLeft === true ? { sayLeft: true as const } : {}) };
}

/** Bytes as UTF-8, which is how a file is saved (the worker's runtime has no encoder to ask). */
export function byteLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n++;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

/** The note's file, named after its title. */
export const backupFile = (note: Note): BackupFile => ({ name: exportFileName(titleOf(note.text), "md"), content: noteMarkdown(note) });

/** The name, or "Shopping 2.md" when this answer has that one already, also on a disk that does not tell capitals apart. */
function freeName(name: string, taken: Set<string>): string {
  const stem = name.replace(/\.md$/, "");
  let free = name;
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${stem} ${n}.md`;
  taken.add(free.toLowerCase());
  return free;
}

/** What to say of the notes that are not among the files because they can't be read, or "". */
export const notReadWords = (n: number): string => (!n ? "" : n === 1 ? "1 note could not be read, so it is not here. It stays in Mini." : `${n} notes could not be read, so they are not here. They stay in Mini.`);

/** Takes notes in turn until the answer is full; `offer` says false for the first one that has to wait for the next call. */
export function backupPage(ask: BackupAsk, fileOf: (note: Note) => BackupFile = backupFile) {
  const files: BackupFile[] = [], names = new Set<string>();
  const room = ask.limit > BACKUP_MOST ? BACKUP_ALL_BYTES : BACKUP_BYTES;
  let bytes = 0, last = "", more = false, passed = 0, notRead = 0;
  return {
    /** Something is kept where a note stands and its words can't be read. In Trash, or last changed before the time asked for, it was not to be here anyway. */
    passOver(value: object | string | number | boolean): void {
      const { trashedAt, updatedAt } = value as { trashedAt?: unknown; updatedAt?: unknown };
      if (typeof trashedAt !== "number" && !(typeof updatedAt === "number" && updatedAt < ask.since)) passed++;
    },
    offer(note: Note): boolean {
      const file = fileOf(note);
      const size = byteLength(file.content);
      if (files.length >= ask.limit || (files.length > 0 && bytes + size > room)) { more = true; return false; }
      files.push({ ...file, name: freeName(file.name, names) });
      bytes += size;
      last = note.id;
      notRead += passed; passed = 0;
      return true;
    },
    answer(): BackupAnswer {
      const n = files.length;
      // Those after the last note given are met again by the call that goes on from it.
      if (!more) { notRead += passed; passed = 0; }
      const gone = notReadWords(notRead);
      const text = !n ? gone || (ask.since ? "No notes changed since then." : ask.cursor ? "No more notes." : "There are no notes to back up.")
        : `${n} ${n === 1 ? "note" : "notes"} as Markdown files.${more ? " There are more: ask again with the cursor." : ""}${gone && ` ${gone}`}`;
      const left = [...(more ? [`This folder holds ${n} notes, as many as one backup takes. There are more notes in Mini that are not here.`] : []), ...(gone ? [gone] : [])];
      const says: BackupFile[] = left.length && ask.sayLeft ? [{ name: LEFT_FILE, content: `${left.join("\n\n")}\n` }] : [];
      return { files: [...says, ...files], count: n, text, ...(more ? { cursor: last } : {}), ...(notRead ? { notRead } : {}) };
    },
  };
}
