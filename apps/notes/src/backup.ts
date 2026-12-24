// "Back up notes" (`notes.backup.v1`): many notes as Markdown files, some at a time. Pure: bundled into worker.js. Each file is
// what `notes.export.v1` gives for the note. Whoever asked saves the files; nothing here touches the disk.
import { clampLimit, requireId, titleOf, type Note } from "./core";
import { exportFileName, noteMarkdown } from "./portable";
import { msOf } from "./todos/list";

/** One answer holds at most this many notes, and about this many bytes of them (one note always fits). */
export const BACKUP_MOST = 200;
export const BACKUP_BYTES = 1_000_000;

export interface BackupInput { sinceMs?: number; limit?: number; cursor?: string }
export interface BackupFile { name: string; content: string }
export interface BackupAnswer { files: BackupFile[]; count: number; text: string; cursor?: string }
export interface BackupAsk { since: number; limit: number; cursor?: string }

export function backupAsk(input: BackupInput | undefined): BackupAsk {
  const cursor = input?.cursor;
  // The cursor is the last note of the call before; an empty one is where a recipe starts.
  if (cursor !== undefined && cursor !== null && cursor !== "") {
    try { requireId(cursor); } catch { throw new Error('"cursor" must be the cursor of the answer before'); }
  }
  return { since: msOf(input?.sinceMs, "sinceMs") ?? 0, limit: clampLimit(input?.limit, BACKUP_MOST, BACKUP_MOST), ...(cursor ? { cursor } : {}) };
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

/**
 * The note's file. Its name ends with the note's own id, so two notes with one title never write over each other, in this
 * call, a later one or tomorrow's backup, also on a disk that does not tell capitals apart.
 */
export function backupFile(note: Note): BackupFile {
  const name = exportFileName(titleOf(note.text), "md").replace(/\.md$/, "");
  return { name: `${name} ${note.id.replace(/^n_/, "")}.md`, content: noteMarkdown(note) };
}

/** Takes notes in turn until the answer is full; `offer` says false for the first one that has to wait for the next call. */
export function backupPage(ask: BackupAsk, fileOf: (note: Note) => BackupFile = backupFile) {
  const files: BackupFile[] = [];
  let bytes = 0, last = "", more = false;
  return {
    offer(note: Note): boolean {
      const file = fileOf(note);
      const size = byteLength(file.content);
      if (files.length >= ask.limit || (files.length > 0 && bytes + size > BACKUP_BYTES)) { more = true; return false; }
      files.push(file);
      bytes += size;
      last = note.id;
      return true;
    },
    answer(): BackupAnswer {
      const n = files.length;
      const text = !n ? (ask.since ? "No notes changed since then." : ask.cursor ? "No more notes." : "There are no notes to back up.")
        : `${n} ${n === 1 ? "note" : "notes"} as Markdown files.${more ? " There are more: ask again with the cursor." : ""}`;
      return { files, count: n, text, ...(more ? { cursor: last } : {}) };
    },
  };
}
