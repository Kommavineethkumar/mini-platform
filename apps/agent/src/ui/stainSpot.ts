// Stain (labs, round one hundred and four; round seventy-nine's and round ninety-eight's "which note or file a value went
// into"). The memory sheet's "Values from web pages the agent put into Mini" said a value went "In Notes and Editor", but not
// which note or which file, so the person could not go and look. The Agent now keeps, with each value, the notes and files
// its own writes put it in (core/stain-carry.ts `spots`), and each row offers a quiet Open for each: a note opens in Notes
// (`{ noteId }`), a file in the app that wrote it, the Editor or Files (`{ path }`), beside the chat, by the routes those apps
// already take. Opening only shows: nothing is written, sent or asked, and no permission changes. Pure words and views.
import type { CarriedSpot } from "../core/stain-carry";
import { NOTES_APP_ID } from "../core/replay-note-look";
import { EDITOR_APP } from "./common";

/** Files' app id (core/customs-files.ts `FILES_APP`). */
export const FILES_APP_ID = "dev.mini.files";

/** The app a spot opens in, in words. */
export const spotAppName = (s: CarriedSpot): string => (s.app === "notes" ? "Notes" : s.app === "editor" ? "Editor" : "Files");

/** A file's own name: the last part of its path. */
const baseName = (path: string): string => path.split("/").pop() || path;

/** The button's text: "Open note “Ferry refund”", "Open note", "Open refund.md". */
export function spotButton(s: CarriedSpot): string {
  if (s.app === "notes") return s.title ? `Open note “${s.title}”` : "Open note";
  return `Open ${baseName(s.path)}`;
}

/**
 * The button's accessible name: its text first, then where it opens, and a file's folder when it has one ("Open note “Ferry
 * refund” in Notes", "Open refund.md in Files, at docs/refund.md").
 */
export function spotLabel(s: CarriedSpot): string {
  const where = `${spotButton(s)} in ${spotAppName(s)}`;
  return s.app !== "notes" && s.path !== baseName(s.path) ? `${where}, at ${s.path}` : where;
}

/** The view a spot opens: the app's own main view, beside the chat, with the params that app already reads. */
export function spotView(s: CarriedSpot): { app: string; view: "main"; slot: "pane"; params: { noteId: string } | { path: string } } {
  if (s.app === "notes") return { app: NOTES_APP_ID, view: "main", slot: "pane", params: { noteId: s.note } };
  return { app: s.app === "editor" ? EDITOR_APP : FILES_APP_ID, view: "main", slot: "pane", params: { path: s.path } };
}

/** What the status line says after an Open. */
export function spotOpenedSaid(s: CarriedSpot): string {
  if (s.app === "notes") return s.title ? `Opened the note “${s.title}” in Notes.` : "Opened the note in Notes.";
  return `Opened ${s.path} in ${spotAppName(s)}.`;
}

/** What the status line says when the app could not be opened here. */
export const spotFailedSaid = (s: CarriedSpot): string => `${spotAppName(s)} could not be opened here.`;
