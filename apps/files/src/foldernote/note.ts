// A folder's own notes (Labs): which file of a folder is its note, and what a new one says. Pure: no imports.

/** What a folder's note may be called, the most usual first. */
export const NOTE_NAMES = ["readme.md", "readme.txt", "index.md", "notes.md"] as const;
export const NEW_NOTE = "README.md";

export interface NoteEntry { path: string; name: string; kind: string; size: number; mtime?: number | null; hidden?: boolean; blocked?: boolean }

/** The folder's note among what the folder holds, whatever the case of its name. */
export function findNote<T extends NoteEntry>(entries: readonly T[]): T | undefined {
  for (const name of NOTE_NAMES) {
    const hit = entries.find((e) => e.kind === "file" && !e.hidden && !e.blocked && e.name.toLowerCase() === name);
    if (hit) return hit;
  }
  return undefined;
}

/** Whether the name of a new note is taken by anything, also a folder or a file that Files does not open. */
export const nameTaken = (entries: readonly NoteEntry[]): boolean => entries.some((e) => e.name.toLowerCase() === NEW_NOTE.toLowerCase());

/** A new note: the folder's name as its heading, and an empty line to write on. */
export const noteText = (folder: string): string => {
  const name = folder.slice(folder.lastIndexOf("/") + 1) || "About this workspace";
  // A sign at the start or inside that Markdown would read as its own is kept as it is written.
  return `# ${name.replace(/([\\`*_[\]<>])/g, "\\$1")}\n\n`;
};

/** The open file is in another folder than the one shown, so it may give way to that folder's note. */
export const elsewhere = (file: string, folder: string): boolean => file.slice(0, Math.max(0, file.lastIndexOf("/"))) !== folder;
