// The files closed in this Editor, newest last, so one closed by mistake comes back where it was: its place in the row of
// tabs, its line, and the edits given up with "Don't save". Kept in this frame's memory only and never stored, so the text
// goes when the Editor does; another workspace starts with none. Pure.
import { movedPath } from "./kinMoves";
import { basename, type Lang } from "./paths";

export interface ClosedFile {
  id: number;
  path: string;
  name: string;
  lang: Lang;
  /** Where its tab was, counted from the left. */
  index: number;
  line?: number;
  column?: number;
  sourceUrl?: string;
  /** The text as it was when it was closed with edits not saved, and the saved text those edits began from (none for a draft). */
  edits?: { text: string; base?: string };
}

/** Closed files remembered at once. */
export const MAX_CLOSED = 10;

export class ClosedFiles {
  private list: ClosedFile[] = [];
  private next = 1;

  add(file: Omit<ClosedFile, "id">): ClosedFile {
    const entry = { ...file, id: this.next++ };
    // The same file closed again takes the place of its earlier line; edits given up earlier are never dropped for it.
    this.list = [...this.list.filter((f) => f.path !== file.path || f.edits), entry].slice(-MAX_CLOSED);
    return entry;
  }

  /** The one to bring back next: the newest that is not open again, or that is but had edits that are not in it. */
  last(open: readonly string[]): ClosedFile | undefined {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const f = this.list[i];
      if (f && (f.edits || !open.includes(f.path))) return f;
    }
    return undefined;
  }

  get(id: number): ClosedFile | undefined { return this.list.find((f) => f.id === id); }

  take(id: number): ClosedFile | undefined {
    const file = this.get(id);
    if (file) this.list = this.list.filter((f) => f !== file);
    return file;
  }

  /** A file or folder was renamed: what was closed in it is reopened from its new place. */
  moved(from: string, to: string): void {
    this.list = this.list.map((f) => { const path = movedPath(f.path, from, to); return path === null ? f : { ...f, path, name: basename(path) }; });
  }

  clear(): void { this.list = []; }
}

/** `list` with the item at `from` put at `to`, or at the end when there are fewer. */
export function putAt<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(Math.max(0, to), 0, ...next.splice(from, 1));
  return next;
}
