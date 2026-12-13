// Kin (labs.kin, round two hundred and seven): a note an Agent run made, opened in Notes from Mini's sidebar. The Agent
// publishes what a chat's newest run wrote as `found:` rows under the chat (apps/agent/src/ui/sidebar.ts `foundEntries`), and a
// note it created there reads "Queue plan, made by it" on a pulled thread, but pressing it, or its menu's Open, opens the chat:
// round two hundred and one opened a file the run wrote in the Editor, and left the note out (its record carries the note's id,
// not a path). Now the Agent offers one action on a note it created in Notes, `openNote` (its id only, never the note's id),
// and the shell shows it as "Open Queue plan in Notes" on the pulled thread, right after Open in the row's own menu, and in the
// palette for the chat in front. On the person's press the shell asks the Agent (`sidebar.action`), which opens Notes on that
// note by the route Notes already takes (`{ noteId }`); Notes says itself when the note is in Trash or gone.
//
// The same rules as a found file (kinFoundFile.ts): only while Kin is on, only for a live, non-private `found:` row of Mini's
// Agent that offers the action and has no web address, and only when Notes is installed and on. Nothing is stored or asked;
// the polite status line says what happened. Tested in rooms.kinFoundNote.ui.test.ts.
//
// Round two hundred and ten: a note the run changed rather than created (`notes.update.v1`) is a found row of its own too
// ("Queue plan, found by it"), with the same action, so the thread's button and the menu's item need nothing new; the
// palette lists it beside the notes the chat made, as "A note this chat changed" (`FoundNoteMenu.made`, `foundNotesOf`).
import { rowIsPrivate, sidebarRowsPrivate } from "@mini/types";
import { announce } from "../../state/announce";
import { AGENT_APP, labKin } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { appById } from "../../state/store";
import { sidebarCommand } from "./commands";

/** The action the Agent offers on a found note's row (apps/agent/src/ui/sidebar.ts `FOUND_OPEN_NOTE`). */
export const KIN_OPEN_NOTE = "openNote";
const NOTES_APP = "dev.mini.notes";

/** A row nobody else may see named: its own private mark, a redacted stand-in, or its app's declaration. */
function hidden(e: SbEntry): boolean {
  return !!(e.private || e.redacted) || rowIsPrivate(sidebarRowsPrivate(appById.peek().get(e.appId)?.manifest), e);
}

/**
 * The found row of a note an Agent run made that Notes can open, or null: with the lab off, with no Notes, for a closed or
 * private relative, a cited page, a file, or another app's row.
 */
export function foundNoteOf(r: Pick<KinRelative, "entry" | "private">): SbEntry | null {
  if (!labKin.peek() || r.private) return null;
  const e = r.entry;
  if (!e || e.appId !== AGENT_APP || e.kind !== "item" || !e.id.startsWith("found:") || e.url || hidden(e)) return null;
  if (!(e.actions ?? []).some((a) => a.id === KIN_OPEN_NOTE)) return null;
  return appById.peek().get(NOTES_APP)?.enabled ? e : null;
}

/** What the button and the menu item say: "Open Queue plan in Notes". */
export const foundNoteWords = (name: string): string => `Open ${name} in Notes`;

/**
 * The person pressed "Open … in Notes" on a found note: ask the Agent to open it. `name` is what the thread calls it. Says what
 * happened in the polite status line. False when the relative is not such a note (any more) or nothing opened.
 */
export async function openFoundNote(r: Pick<KinRelative, "entry" | "private">, name: string): Promise<boolean> {
  const e = foundNoteOf(r);
  if (!e) return false;
  const answer = await sidebarCommand(e, "action", { action: KIN_OPEN_NOTE });
  // No answer: the Agent could not be reached, and `sidebarCommand` has said so where it had words to say.
  if (answer === null || answer === undefined) return false;
  const done = typeof answer === "object" && (answer as { done?: unknown }).done === true;
  announce(done ? `Opened ${name} in Notes.` : `${name} is no longer listed by its chat, so nothing opened.`);
  return done;
}

/** What the row's menu and the palette offer for a found note: the item's words, the note's name, whether the run made it (rather than changed it), and the press. */
export interface FoundNoteMenu { words: string; name: string; made: boolean; open: () => Promise<boolean> }

/** The row's own menu entry for a found note, or null for any other row, a private or stand-in one, or with the lab off. */
export function foundNoteMenu(e: SbEntry): FoundNoteMenu | null {
  const r = { entry: e, private: false };
  if (!foundNoteOf(r)) return null;
  const name = (typeof e.title === "string" ? e.title.trim() : "") || "this note";
  const made = (e.from ?? []).some((l) => l.rel === "made");
  return { words: foundNoteWords(name), name, made, open: () => openFoundNote(r, name) };
}

/** The most notes the palette lists for the chat in front (as for its files, `KIN_FILES_PALETTE_MAX`). */
export const KIN_NOTES_PALETTE_MAX = 3;

/**
 * The notes a chat's run made or changed, for the palette: the live `found:` rows of `rows` whose `made` or `found` link names `chat`, each one
 * `foundNoteMenu` would offer, in the sidebar's order, at most `KIN_NOTES_PALETTE_MAX`. Empty with the lab off, without Notes,
 * or when `chat` is not a chat of Mini's Agent, or is private or a stand-in.
 */
export function foundNotesOf(chat: SbEntry | null, rows: readonly SbEntry[] = entries.peek()): SbEntry[] {
  if (!chat || !labKin.peek() || chat.appId !== AGENT_APP || chat.kind !== "chat" || hidden(chat)) return [];
  const out: SbEntry[] = [];
  for (const e of rows) {
    if (out.length >= KIN_NOTES_PALETTE_MAX) break;
    const byChat = (e.from ?? []).some((l) => (l.rel === "made" || l.rel === "found") && l.id === chat.id && (l.appId ?? e.appId) === chat.appId);
    if (byChat && foundNoteMenu(e)) out.push(e);
  }
  return out;
}
