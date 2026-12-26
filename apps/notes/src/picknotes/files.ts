// Pick several notes (Labs): the picked notes as files. One note is one Markdown file, as the More menu saves it. Several are
// one zip that holds one Markdown file each: a browser asks before a page may save many files, and one file is one question.
import type { Note } from "../core";
import { withoutPaths } from "../leave/turn";
import { exportNote, type ExportedFile } from "../portable";

type Savable = Pick<Note, "text" | "createdAt" | "updatedAt">;

/** Each note as its Markdown file. Two that would share a name on a disk that ignores capital letters get a number. */
export function noteFiles(notes: readonly Savable[]): ExportedFile[] {
  const taken = new Set<string>();
  const key = (name: string) => name.normalize("NFC").toLowerCase();
  return notes.map((note) => {
    const file = exportNote(note, "markdown", undefined, { markdown: withoutPaths(note.text) }), base = file.fileName.replace(/\.md$/, "");
    let fileName = file.fileName;
    for (let n = 2; taken.has(key(fileName)); n++) fileName = `${base} ${n}.md`;
    taken.add(key(fileName));
    return { ...file, fileName };
  });
}

/** "Notes 2026-12-24.zip", by the day where the person is. */
export function zipName(now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `Notes ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.zip`;
}
