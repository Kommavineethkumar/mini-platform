// Kin (labs.kin, round two hundred and one): a file an Agent run made or changed, opened in the Editor from Mini's sidebar.
// The Agent publishes what a chat's newest run wrote as `found:` rows under the chat (apps/agent/src/ui/sidebar.ts
// `foundEntries`), "made by it" or "found by it" on a pulled thread, but pressing such a row opens the chat, and the row
// carries only the file's name, so the file itself could not be reached from the sidebar. Now the Agent offers one action on a
// file it wrote at a path, `openFile` (its id only, never the path), and the shell shows it as "Open queue.ts in the Editor" on
// the pulled thread and right after Open in the row's own menu. On the person's press the shell asks the Agent
// (`sidebar.action`), which opens the file in the Editor as its own file list does, with the chat as where it opened from.
//
// Only while Kin is on, only for a live, non-private `found:` row of Mini's Agent that offers the action and has no web
// address, and only when the Editor is installed and on. Nothing is stored or asked; the polite status line says what
// happened. Tested in rooms.kinFoundFile.ui.test.ts.
import { rowIsPrivate, sidebarRowsPrivate } from "@mini/types";
import { announce } from "../../state/announce";
import { AGENT_APP, labKin } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import type { SbEntry } from "../../state/sidebarModel";
import { appById } from "../../state/store";
import { sidebarCommand } from "./commands";

/** The action the Agent offers on a found file's row (apps/agent/src/ui/sidebar.ts `FOUND_OPEN_FILE`). */
export const KIN_OPEN_FILE = "openFile";
const EDITOR_APP = "dev.mini.editor";

/** A row nobody else may see named: its own private mark, a redacted stand-in, or its app's declaration. */
function hidden(e: SbEntry): boolean {
  return !!(e.private || e.redacted) || rowIsPrivate(sidebarRowsPrivate(appById.peek().get(e.appId)?.manifest), e);
}

/**
 * The found row of a file an Agent run made or changed that the Editor can open, or null: with the lab off, with no Editor,
 * for a closed or private relative, a cited page, a note, or another app's row.
 */
export function foundFileOf(r: Pick<KinRelative, "entry" | "private">): SbEntry | null {
  if (!labKin.peek() || r.private) return null;
  const e = r.entry;
  if (!e || e.appId !== AGENT_APP || e.kind !== "item" || !e.id.startsWith("found:") || e.url || hidden(e)) return null;
  if (!(e.actions ?? []).some((a) => a.id === KIN_OPEN_FILE)) return null;
  return appById.peek().get(EDITOR_APP)?.enabled ? e : null;
}

/** What the button and the menu item say: "Open queue.ts in the Editor". */
export const foundFileWords = (name: string): string => `Open ${name} in the Editor`;

/**
 * The person pressed "Open … in the Editor" on a found file: ask the Agent to open it. `name` is what the thread calls it. Says
 * what happened in the polite status line. False when the relative is not such a file (any more) or nothing opened.
 */
export async function openFoundFile(r: Pick<KinRelative, "entry" | "private">, name: string): Promise<boolean> {
  const e = foundFileOf(r);
  if (!e) return false;
  const answer = await sidebarCommand(e, "action", { action: KIN_OPEN_FILE });
  // No answer: the Agent could not be reached, and `sidebarCommand` has said so where it had words to say.
  if (answer === null || answer === undefined) return false;
  const done = typeof answer === "object" && (answer as { done?: unknown }).done === true;
  announce(done ? `Opened ${name} in the Editor.` : `${name} is no longer listed by its chat, so nothing opened.`);
  return done;
}

/** What the row's menu offers for a found file: the item's words and the press. */
export interface FoundFileMenu { words: string; open: () => Promise<boolean> }

/** The row's own menu entry for a found file, or null for any other row, a private or stand-in one, or with the lab off. */
export function foundFileMenu(e: SbEntry): FoundFileMenu | null {
  const r = { entry: e, private: false };
  if (!foundFileOf(r)) return null;
  const name = (typeof e.title === "string" ? e.title.trim() : "") || "this file";
  return { words: foundFileWords(name), open: () => openFoundFile(r, name) };
}
