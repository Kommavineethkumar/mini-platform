// A real Copy for Passing paper (CONTRACT § 5, "Duplicating what a pane shows"), as Notes answers it (apps/notes/src/duplicate.ts).
// When the person presses Copy to pass this pane to another Room or window, the shell asks for a duplicate (`view.duplicate`): the
// Editor writes the open file's current buffer, unsaved edits included, to a new file beside it ("notes copy.md", then "notes copy
// 2.md"), and answers `{params: {path}, title}`, so the Copy pane opens the new file, not the same one. The new file is made with
// host.fs `create`, which refuses a name that is taken, so a copy never overwrites anything, and the open file is left as it is.
// A snippet that was never saved (a draft tab) becomes "<its name> copy.<ext>" at the top of the workspace folder.
//
// Undo of that Copy takes the pane away; only the person's second press then asks to delete the copy (`view.duplicate.discard`).
// The Editor removes a file only if it made it here by `view.duplicate` and only while it still holds exactly the text it was
// made with, with no unsaved edits waiting for it. Nothing here sends anything, and a duplicate never deletes anything.
//
// Kin: the copy is remembered as forked from the file in front (`forked`, kept with the places, place.ts `withFork`): the path
// of the open tab when the person pressed Copy, which the Editor reads itself, never from the request. A snippet that was never
// saved has no row, so its copy names none. Once the copy and its original are both pinned, the copy's row reads "Copied from
// notes.md"; a copy taken back again is forgotten.
import { basename, dirname, extname, join, relPath, type Lang } from "./paths";
import type { DiscardAnswer, DuplicateAnswer, DuplicateRequest } from "@mini/sdk";

/** How many "copy N" names are tried before the Editor gives up and the Copy opens the same file. */
export const MAX_TRIES = 50;
/** At most this many copies are remembered for a later delete; older ones can still be deleted by hand. */
export const MAX_MADE = 20;

const EXT: Record<string, string> = { javascript: "js", jsx: "jsx", typescript: "ts", tsx: "tsx", rust: "rs", markdown: "md", json: "json", css: "css", html: "html" };

/** "a/notes.md" with n = 1 is "a/notes copy.md", with n = 2 "a/notes copy 2.md". A dotfile or a name with no extension keeps it whole. */
export function copyPath(path: string, n: number): string {
  const dir = dirname(path), name = basename(path), ext = extname(name);
  const stem = ext ? name.slice(0, name.length - ext.length - 1) : name;
  const tail = n <= 1 ? " copy" : ` copy ${n}`;
  return join(dir, ext ? `${stem}${tail}.${name.slice(name.length - ext.length)}` : `${stem}${tail}`);
}

/** Where a snippet that was never saved would live: its name made safe for a file, with an extension from its language. */
export function draftPath(name: string, lang: Lang): string {
  let safe = name.replace(/[\p{Cc}\p{Cf}/\\:*?"<>|]+/gu, "-").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 80).replace(/[\uD800-\uDBFF]$/, "").trim(); // never half of an emoji
  if (!safe) safe = "Untitled";
  if (!extname(safe)) safe = `${safe}.${(lang && EXT[lang]) || "txt"}`;
  try { return relPath(safe) || "Untitled.txt"; } catch { return "Untitled.txt"; }
}

export interface OpenBuffer {
  /** The tab's path, or for a snippet that was never saved, null. */
  path: string | null;
  /** The tab's name, used for a snippet. */
  name: string;
  lang: Lang;
  /** The buffer as it is now, unsaved edits included. */
  text: string;
}

export interface DuplicateDeps {
  /** Why the Editor can't make a copy now (no workspace folder, or the folder taken back on Mini's map), or null. Asked again after each wait. */
  refusal(): string | null;
  /** The text tab in front, or null when none is open (or it is a binary or too large file). */
  open(): OpenBuffer | null;
  /** Whether something is at `path` in the workspace folder. */
  exists(path: string): Promise<boolean>;
  /** Make a new file with `text`; refuses (throws) when the name is taken. */
  create(path: string, text: string): Promise<void>;
  /** A file's text now, or null when it is not there. */
  read(path: string): Promise<string | null>;
  /** Whether `path` has edits in the Editor that are not saved (an open tab, or a kept draft). */
  unsaved(path: string): boolean | Promise<boolean>;
  /** Remove a file. */
  remove(path: string): Promise<void>;
  /** The folder changed: list it again. */
  changed(): void;
  /** Remember that `copy` was made from the file `original` (Kin `forked`), or with null forget it. Never fails the Copy. */
  forked(copy: string, original: string | null): Promise<void>;
}

/** `deps` is read on each request, so a view can hand its latest state. */
export function makeEditorDuplicate(depsNow: () => DuplicateDeps) {
  /** Copies this view made by `view.duplicate`: path -> the text it was made with. */
  const made = new Map<string, string>();
  const discarding = new Set<string>();
  return {
    made: made as ReadonlyMap<string, string>,
    /** `view.duplicate`: a new file with the open buffer's text, or null (nothing open, no free name, or no workspace folder). */
    async duplicate(_req: DuplicateRequest): Promise<DuplicateAnswer | null> {
      const deps = depsNow();
      if (deps.refusal()) return null;
      const open = deps.open();
      if (!open) return null;
      const base = open.path ?? draftPath(open.name, open.lang);
      for (let n = 1; n <= MAX_TRIES; n++) {
        const path = copyPath(base, n);
        if (await deps.exists(path)) continue;
        if (deps.refusal()) return null; // taken back while it looked: nothing is written
        try { await deps.create(path, open.text); } catch (e) {
          // Taken between the look and the write: try the next name. Anything else is a real failure.
          if (await deps.exists(path).catch(() => false)) continue;
          throw e;
        }
        made.delete(path);
        made.set(path, open.text);
        while (made.size > MAX_MADE) made.delete(made.keys().next().value as string);
        if (open.path) await deps.forked(path, open.path).catch(() => undefined);
        deps.changed();
        return { params: { path }, title: basename(path) };
      }
      return null;
    },
    /** `view.duplicate.discard`, on the person's second press: remove the copy, only if this view made it and it is unchanged. */
    async discard(req: DuplicateRequest): Promise<DiscardAnswer> {
      const deps = depsNow();
      const path = typeof req.params?.path === "string" ? req.params.path : null;
      const text = path ? made.get(path) : undefined;
      if (!path || text === undefined) return { deleted: false, reason: "The Editor did not make that copy here, so it stays." };
      if (discarding.has(path)) return { deleted: false, reason: "The Editor is already taking back that copy." };
      // Asked before anything is read, so a folder taken back is not asked at all.
      const before = deps.refusal();
      if (before) return { deleted: false, reason: before };
      discarding.add(path);
      try {
        const now = await deps.read(path);
        if (now === null) { made.delete(path); return { deleted: false, reason: "It is no longer in your workspace folder." }; }
        if (now !== text) return { deleted: false, reason: "It was changed after it was made, so it stays." };
        if (await deps.unsaved(path)) return { deleted: false, reason: "It has unsaved edits in the Editor, so it stays." };
        const no = deps.refusal();
        if (no) return { deleted: false, reason: no };
        await deps.remove(path);
        made.delete(path);
        await deps.forked(path, null).catch(() => undefined);
        deps.changed();
        return { deleted: true };
      } finally { discarding.delete(path); }
    },
  };
}
