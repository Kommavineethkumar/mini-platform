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
//
// Round two hundred and four: the same press from the palette (⌘K), for the files the chat in front made or changed,
// `foundFilesOf` (frame/roomsCommands.ts lists one row each). Same rules, plus the chat itself must be a live, non-private chat
// of Mini's Agent; tested in rooms.kinFoundFilePalette.ui.test.ts.
//
// Round two hundred and thirty-one: a file that is no longer in the workspace. The Agent checks on the press, with the read-only
// check its manifest already declares, and answers `gone` (never the path) when the file is plainly not there; the status line
// then says so ("queue.ts is no longer in the workspace, so nothing opened.") and the Agent publishes the row again without the
// action, so the thread's button, the row's menu item and the palette row stop offering it. Tested in
// rooms.kinFoundFileGone.ui.test.ts.
//
// Round two hundred and forty-three: a file deleted before any press. A file the person (or a Terminal command, or another
// app) deleted after the run wrote it was still offered on the pulled thread, in its row's menu and in the palette until
// someone pressed it. Now, as Kin is about to offer a chat's found files (the thread is pulled, a found row's menu opens, the
// palette opens), the shell asks the Agent quietly (`checkFoundFiles`: `sidebar.action` `kin:there` with the rows' ids, never a
// path), and the Agent checks them with the same read-only check a press makes and publishes a gone file's row again without
// the action, so the offer goes before anyone presses it; a file put back is offered again on the next ask. Tested in
// rooms.kinFoundFileChecked.ui.test.ts.
//
// Round two hundred and forty-six: a file moved in the Terminal with git (or by any tool, once git records the rename) read as
// gone. The Agent now follows a rename git has recorded and publishes the row under the new name, so the thread, the menu and
// the palette offer "Open ring.ts in the Editor" with no change here; a press that the Agent followed this way says so
// ("Opened ring.ts in the Editor (renamed from queue.ts)."), with the new name from the Agent's answer (a title, never a path).
// Tested in rooms.kinFoundFileGitMoved.ui.test.ts.
import { rowIsPrivate, sidebarRowsPrivate } from "@mini/types";
import { announce } from "../../state/announce";
import { AGENT_APP, labKin } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { appById } from "../../state/store";
import { sidebarCommand, sidebarQuery } from "./commands";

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
 * Round two hundred and forty-six: the name the Agent says a found file opened under, when it followed a rename git recorded
 * (the moved row's title, never a path): a short plain name other than `name`, or undefined.
 */
export function renamedTitle(raw: unknown, name: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  const t = raw.trim();
  if (!t || t.length > 120 || t === name.trim() || /[\p{Cc}\p{Cf}/\\]/u.test(t)) return undefined;
  return t;
}

/** What came of a press of "Open … in the Editor": opened, gone from the workspace, no longer listed, or null (no answer). */
export type FoundFileOutcome = "opened" | "gone" | "unlisted" | null;

/**
 * The person pressed "Open … in the Editor" on a found file: ask the Agent to open it. `name` is what the thread calls it. Says
 * what happened in the polite status line: opened, no longer in the workspace (the Agent's `gone`, round two hundred and
 * thirty-one), or no longer listed by its chat. Null when the relative is not such a file (any more) or the Agent was not reached.
 */
export async function openFoundFileFor(r: Pick<KinRelative, "entry" | "private">, name: string): Promise<FoundFileOutcome> {
  const e = foundFileOf(r);
  if (!e) return null;
  const answer = await sidebarCommand(e, "action", { action: KIN_OPEN_FILE });
  // No answer: the Agent could not be reached, and `sidebarCommand` has said so where it had words to say.
  if (answer === null || answer === undefined) return null;
  const said: { done?: unknown; gone?: unknown; title?: unknown } = typeof answer === "object" ? (answer as { done?: unknown; gone?: unknown; title?: unknown }) : {};
  const outcome: FoundFileOutcome = said.done === true ? "opened" : said.gone === true ? "gone" : "unlisted";
  // Round two hundred and forty-three: a file found gone is asked about again (it may be put back); one that opened is not gone.
  if (outcome === "gone") goneRows.add(e.id); else goneRows.delete(e.id);
  // Round two hundred and forty-six: a file git records as renamed opened under its new name, which the Agent names.
  const now = outcome === "opened" ? renamedTitle(said.title, name) : undefined;
  announce(now ? `Opened ${now} in the Editor (renamed from ${name}).`
    : outcome === "opened" ? `Opened ${name} in the Editor.`
    : outcome === "gone" ? `${name} is no longer in the workspace, so nothing opened.`
    : `${name} is no longer listed by its chat, so nothing opened.`);
  return outcome;
}

/** The same press, true only when the file opened. */
export async function openFoundFile(r: Pick<KinRelative, "entry" | "private">, name: string): Promise<boolean> {
  return (await openFoundFileFor(r, name)) === "opened";
}

/** What the row's menu offers for a found file: the item's words, whether the run made it (rather than changed it), and the press. */
export interface FoundFileMenu { words: string; name: string; made: boolean; open: () => Promise<boolean> }

/** The row's own menu entry for a found file, or null for any other row, a private or stand-in one, or with the lab off. */
export function foundFileMenu(e: SbEntry): FoundFileMenu | null {
  const r = { entry: e, private: false };
  if (!foundFileOf(r)) return null;
  const name = (typeof e.title === "string" ? e.title.trim() : "") || "this file";
  const made = (e.from ?? []).some((l) => l.rel === "made");
  return { words: foundFileWords(name), name, made, open: () => openFoundFile(r, name) };
}

/** The most files the palette lists for the chat in front (as for the pages it cited, `KIN_PAGES_PALETTE_MAX`). */
export const KIN_FILES_PALETTE_MAX = 3;

/**
 * The files a chat's run made or changed, for the palette (round two hundred and four): the live `found:` rows of `rows` whose
 * `made` or `found` link names `chat`, each one `foundFileMenu` would offer, in the sidebar's order, at most
 * `KIN_FILES_PALETTE_MAX`. Empty with the lab off, without the Editor, or when `chat` is not a chat of Mini's Agent, or is
 * private or a stand-in.
 */
export function foundFilesOf(chat: SbEntry | null, rows: readonly SbEntry[] = entries.peek()): SbEntry[] {
  if (!chat || !labKin.peek() || chat.appId !== AGENT_APP || chat.kind !== "chat" || hidden(chat)) return [];
  const out: SbEntry[] = [];
  for (const e of rows) {
    if (out.length >= KIN_FILES_PALETTE_MAX) break;
    const byChat = (e.from ?? []).some((l) => (l.rel === "made" || l.rel === "found") && l.id === chat.id && (l.appId ?? e.appId) === chat.appId);
    if (byChat && foundFileMenu(e)) out.push(e);
  }
  return out;
}

/** The Agent's quiet question on found files (apps/agent/src/ui/sidebar.ts `FOUND_CHECK_FILES`). */
export const KIN_FILES_THERE = "kin:there";
/** The most rows one ask names (the Agent's `MAX_FOUND_CHECK`). */
export const KIN_FILES_CHECK_MAX = 12;
/** A row is not asked about again sooner than this after it was asked. */
export const KIN_FILES_CHECK_AGAIN_MS = 15_000;
/** How long an ask waits for the Agent, whose own check waits up to 1.5 seconds for the host. */
const CHECK_WAIT_MS = 3_000;

/** When each found row was last asked about, by its id, in memory only. */
const askedAt = new Map<string, number>();
/** The found rows the Agent last said are gone from the workspace, by id, in memory only. */
const goneRows = new Set<string>();

/** Whether the Agent last said this found row's file is gone (an ask or a press found it so). */
export const foundFileGone = (id: string): boolean => labKin.peek() && goneRows.has(id);

/**
 * A row to ask the Agent about: a found file the Editor would open (`foundFileOf`), or one the Agent has said is gone, whose row
 * offers nothing now, in case it is back. Never a private row or a stand-in, another app's row, a page, or with no Editor.
 */
function checkable(e: SbEntry): boolean {
  if (foundFileOf({ entry: e, private: false })) return true;
  if (!goneRows.has(e.id) || e.appId !== AGENT_APP || e.kind !== "item" || e.url || hidden(e) || (e.actions ?? []).length) return false;
  return !!appById.peek().get(EDITOR_APP)?.enabled;
}

/**
 * Kin, round two hundred and forty-three: ask the Agent whether the found files among `rows` are still in the workspace, as
 * they are about to be offered. Only while Kin is on (with the lab off nothing is read but the switch and nothing is asked),
 * only for rows `checkable` names, each at most once in `KIN_FILES_CHECK_AGAIN_MS`, at most `KIN_FILES_CHECK_MAX` at once, and
 * only of a ready Agent view (`sidebarQuery`, no view is opened or focused and nothing is said). The Agent publishes a gone
 * file's row again without its action. Resolves the asked rows' ids the Agent said are gone (empty on no answer).
 */
export async function checkFoundFiles(rows: readonly (SbEntry | null | undefined)[], now: number = Date.now()): Promise<string[]> {
  if (!labKin.peek()) return [];
  const ids: string[] = [];
  for (const e of rows) {
    if (ids.length >= KIN_FILES_CHECK_MAX) break;
    if (!e || ids.includes(e.id) || now - (askedAt.get(e.id) ?? -Infinity) < KIN_FILES_CHECK_AGAIN_MS || !checkable(e)) continue;
    ids.push(e.id);
  }
  const first = ids[0];
  if (!first) return [];
  if (askedAt.size > 200) for (const [id, at] of askedAt) if (now - at >= KIN_FILES_CHECK_AGAIN_MS) askedAt.delete(id);
  for (const id of ids) askedAt.set(id, now);
  let out: unknown = null;
  try { out = await sidebarQuery(AGENT_APP, "action", { id: first, action: KIN_FILES_THERE, ids }, CHECK_WAIT_MS); }
  catch { out = null; }
  const said = out && typeof out === "object" ? (out as { gone?: unknown }).gone : undefined;
  if (!Array.isArray(said)) return [];
  const gone = ids.filter((id) => said.includes(id));
  for (const id of ids) { if (gone.includes(id)) goneRows.add(id); else goneRows.delete(id); }
  return gone;
}

/** Tests only: forget what was asked and heard. */
export function resetFoundFilesChecked(): void { askedAt.clear(); goneRows.clear(); }
