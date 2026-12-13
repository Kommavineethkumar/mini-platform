// Kin (labs.kin, round two hundred and fifty-two): the chat a tab, note, file or shell came from, opened from that row. Round
// twenty-seven had a Browser tab the Agent opened carry a `found` link to its chat ("Found by Ring buffers"), "Made by it" did
// the same for a note or a file a run created (`made`), and round one hundred and forty-four for a shell a run started
// (`opened`); but those links only showed. A person looking at the page the Agent opened, or the note it wrote, who wanted to
// go back to the conversation that produced it had to pull the row's thread (K), find the chat's line among its relatives and
// press it. Now the row's own menu offers "Open the chat that found it" ("…that made it", "…it came from") right after Open,
// with the chat's name beside it in muted text, and the palette (⌘K), while that row is in front of the focused pane, lists
// "Open the chat that found this tab" ("…made this note", "…this shell came from") with the chat's name under it. The press
// does what a press on the chat's own row does (`sidebar.activate`, so the Agent opens that chat), and the polite status line
// says "Opened Ring buffers in the Agent.".
//
// Only while Kin is on, only for a link the row's own app published naming a chat of Mini's Agent that is a live row in the
// sidebar now, and only while the Agent is installed and on. Never for the Agent's own rows (a found row's Open already opens
// its chat), the chat itself, a private or stand-in row on either side (its own mark, a redacted stand-in, or, since round two
// hundred and fifty-five, a row not drawn in full on the sidebar now: state/kinMayShow.ts), a chat that is no longer listed, or a link to anything but a chat. Ids only: what is read is the row's
// published `from` and the chat's live row, nothing is stored, sent to an app beyond the chat's own id (as a press on its row
// sends) or asked, and no effect or subscription is added. Tested in rooms.kinFoundChat.ui.test.ts.
import { announce } from "../../state/announce";
import { AGENT_APP, BROWSER_APP, TERMINAL_APP, labKin } from "../../state/labs";
import { kinMayShow } from "../../state/kinMayShow";
import { entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { appById } from "../../state/store";
import { sidebarCommand } from "./commands";

/** How the row came from the chat: a page its run found, a note or file its run made, or a shell its run started. */
export type ChatRel = "found" | "made" | "opened";
const CHAT_RELS: readonly ChatRel[] = ["found", "made", "opened"];

const NOTES_APP = "dev.mini.notes";
const EDITOR_APP = "dev.mini.editor";

/** What the row and the palette offer for the chat a row came from. */
export interface FoundChat {
  /** The chat's live row in the sidebar. */
  chat: SbEntry;
  rel: ChatRel;
  /** The chat's name as its row shows it ("Ring buffers"), or "the chat" when it has none. */
  name: string;
  /** The row menu's words: "Open the chat that found it". */
  words: string;
  /** The palette's words, naming what is in front: "Open the chat that found this tab". */
  title: string;
}

/** A row Kin may not offer or name now: its own private mark, a stand-in, or not drawn in full on the sidebar now (`kinMayShow`). */
const hidden = (e: SbEntry): boolean => !kinMayShow(e);

/** What the palette calls the row in front: "this tab", "this note", "this file", "this shell", or "this". */
function thisOf(e: SbEntry): string {
  if (e.appId === BROWSER_APP && e.kind === "tab") return "this tab";
  if (e.appId === NOTES_APP) return "this note";
  if (e.appId === EDITOR_APP) return "this file";
  if (e.appId === TERMINAL_APP) return "this shell";
  return "this";
}

/** The menu's words for each relation. */
export const foundChatWords = (rel: ChatRel): string =>
  rel === "found" ? "Open the chat that found it" : rel === "made" ? "Open the chat that made it" : "Open the chat it came from";

/** The palette's words for each relation, naming the row in front. */
const paletteWords = (rel: ChatRel, it: string): string =>
  rel === "found" ? `Open the chat that found ${it}` : rel === "made" ? `Open the chat that made ${it}` : `Open the chat ${it} came from`;

/**
 * The chat of Mini's Agent that `e` came from, as `e`'s own app published it, while that chat is a live row of `rows`; null with
 * the lab off, without the Agent, for one of the Agent's own rows, a private or stand-in row on either side, a chat no longer
 * listed, or a row with no such link. The first link that names such a chat wins (an opener tab comes first, then the chat).
 */
export function foundChatOf(e: SbEntry | null | undefined, rows: readonly SbEntry[] = entries.peek()): FoundChat | null {
  if (!e || !labKin.peek() || e.appId === AGENT_APP || hidden(e)) return null;
  if (!appById.peek().get(AGENT_APP)?.enabled) return null;
  for (const l of e.from ?? []) {
    if (!CHAT_RELS.includes(l.rel as ChatRel) || (l.appId ?? e.appId) !== AGENT_APP) continue;
    const chat = rows.find((x) => x.appId === AGENT_APP && x.id === l.id && x.kind === "chat");
    if (!chat || hidden(chat)) continue;
    const rel = l.rel as ChatRel;
    const name = (typeof chat.title === "string" ? chat.title.trim() : "") || "the chat";
    return { chat, rel, name, words: foundChatWords(rel), title: paletteWords(rel, thisOf(e)) };
  }
  return null;
}

/**
 * The person pressed "Open the chat that found it" (or its palette row) for `e`: the chat is looked for again now and opened as a
 * press on its own row would open it. Says what happened in the polite status line. False when `e` no longer comes from a
 * listed chat, the Agent could not be reached, or it no longer has that chat.
 */
export async function openFoundChat(e: SbEntry, rows: readonly SbEntry[] = entries.peek()): Promise<boolean> {
  const f = foundChatOf(e, rows);
  if (!f) return false;
  const answer = await sidebarCommand(f.chat, "activate");
  // No answer: the Agent could not be reached, and `sidebarCommand` has said so where it had words to say.
  if (answer === null || answer === undefined) return false;
  const opened = typeof answer === "object" && (answer as { opened?: unknown }).opened === true;
  announce(opened ? `Opened ${f.name} in the Agent.` : `${f.name} is no longer in the Agent, so nothing opened.`);
  return opened;
}
