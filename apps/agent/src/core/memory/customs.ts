// Customs, second step (moonshots.html#customs, LABS-BUILT.md "Customs"): the wall. A run in Room A that reaches for a
// note kept only in Room B (its recall, a search of the notes as files, or a read of B's note by id) is stopped at the
// border: it gets a short customs note that names the other Room and never its content, and the step carries a stop the
// UI shows as a "Customs" chip. Only the person's press on that chip brings the one note across, as a copy tagged with
// Room A (`MemoryEngine.bringAcross`, author "person"); no action, tool or run can.
//
// Third step, the crossing: instead of copying the note, the person may ask in the other Room. From the chip they open a
// customs note, prefilled with only their own question (`crossingQuestion`: never the other Room's note, never this
// run's reply or tool output), edit it, and on their press it goes across (see the controller's `crossOver`): Mini shows its
// own card and only the person's press there moves the window to that Room with the question as an unsent draft (`room.ask`),
// or, when Mini cannot, the note is copied for them to paste. The answer never comes back by itself. Nothing here starts anything: no action, tool or run reaches the crossing.
//
// A Room reaches a run only while the shell's Customs lab is on (core setting `labs.customs`), so with the lab off there
// is no Room on the run and nothing here ever fires. Pure; no I/O.
import type { MemoryItem } from "./types";
import { MAX_ROOM_NAME, inRoom } from "./rooms";
import { contentSet } from "./text";

/** A stop at the border, as recorded on a step: the Room the matching note is kept in, and that note's id (never its text). */
export interface CustomsStop {
  /** The other Room's id. */
  room: string;
  /** Its name when the note was written; the person's own Room, so showing it is fine. Absent when not known. */
  roomName?: string;
  /**
   * The note the person may bring across, or for `kind: "results"` the chat whose results they may let in. Kept on the
   * step for the UI; never shown to the model.
   */
  itemId: string;
  /**
   * Absent: one note. `results`: what this chat got in that Room (core/customs-results.ts): `count` tool results,
   * `replies` assistant replies made there and `messages` the person's own messages typed there (each absent when none;
   * `count` may then be 0). `notes` (round thirty-five, core/customs-notes.ts): `count` notes in the Notes app that a run
   * wrote in that Room, `itemId` the first of them; they are never brought across. `files` (round thirty-eight,
   * core/customs-files.ts): `count` workspace files a run wrote in that Room, `itemId` a hash of the first one's path
   * (never the path); never brought across either. `panes` (round forty-two, core/customs-panes.ts): `count` Browser tabs
   * (`itemId` "tab") or Notes notes (`itemId` "note") the person put in that Room, and since round fifty-one Editor files
   * (`itemId` "file") and Terminal sessions (`itemId` "session"), core/customs-pane-apps.ts; never brought across. `terminal`
   * (round forty-seven, core/customs-terminal.ts): `count` Terminal sessions a run used in that Room, `itemId` "session"
   * (never a session id); never brought across. `stores` (round fifty-three, core/customs-stores.ts): `count` items in
   * another app (a Board task, a Capital backlog item, a recipe) that a run wrote in that Room, `itemId` the app's short id
   * (never an item's id) and `appName` its name; never brought across. `botmem` (round sixty-one, core/customs-botmem.ts):
   * `count` keys of a bot's working memory a run wrote in that Room, `itemId` "botmem" (never a key); never brought across.
   */
  kind?: "results" | "notes" | "files" | "panes" | "terminal" | "stores" | "botmem";
  /** For `stores`: the app that keeps the items, by its name ("Board"). */
  appName?: string;
  count?: number;
  replies?: number;
  messages?: number;
}

/** "2 tool results, 1 reply and 1 of your messages": what a stop or a press counts, in words. Empty when nothing. */
export function keptWords(m: { results?: number; replies?: number; messages?: number }): string {
  const n = (v: number | undefined) => Math.max(0, v ?? 0);
  const parts = [
    n(m.results) ? (n(m.results) === 1 ? "1 tool result" : `${n(m.results)} tool results`) : "",
    n(m.replies) ? (n(m.replies) === 1 ? "1 reply" : `${n(m.replies)} replies`) : "",
    n(m.messages) ? `${n(m.messages)} of your messages` : "",
  ].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
}

/** How many things a stop for results names in all (tool results, replies and the person's messages). */
function keptTotal(stop: Pick<CustomsStop, "count" | "replies" | "messages">): number {
  return (stop.count ?? 1) + (stop.replies ?? 0) + (stop.messages ?? 0);
}

/** One stop per note, one per other Room's results, and one per other Room and app for what the person put there, in a run. */
export function stopKey(stop: Pick<CustomsStop, "kind" | "room" | "itemId">): string {
  return stop.kind === "results" ? `results:${stop.room}` : stop.kind === "notes" ? `notes:${stop.room}` : stop.kind === "files" ? `files:${stop.room}` : stop.kind === "panes" ? `panes:${stop.room}:${stop.itemId}` : stop.kind === "terminal" ? `terminal:${stop.room}` : stop.kind === "stores" ? `stores:${stop.room}:${stop.itemId}` : stop.kind === "botmem" ? `botmem:${stop.room}` : stop.itemId;
}

/**
 * How much more of the question a note in another Room must hold than the best note this run can read, before the run is
 * stopped for it. Measured as the share of the question's content words (stop words dropped, stemmed, so casing, plurals,
 * possessives and other forms of a word, "renewal" and "renews", do not count) that a note contains, 0 to 1, and nothing
 * else: recency, importance and pins rank recall, but they say nothing about which Room holds the answer, and with them in
 * the score (the first margin, 0.1 of recall score) a newer or more important note in the other Room stopped a question
 * both Rooms answered alike.
 *
 * Why 0.15: most typed questions have two to six content words, so one word is 0.17 to 0.5 of the question, and 0.15 lets
 * a single extra word decide there (usually the other Room's own name: "Birch quote" against "Atlas quote"). A question of
 * seven or more words, or pasted text, needs two or more extra words, so a word that happens to match in a long request
 * does not stop it. Ties and near ties never stop: a question both Rooms answer alike is answered from this Room. The
 * cases behind this are in apps/agent/test/memory-customs-margin.test.ts; change the value only with that table.
 */
export const CUSTOMS_MARGIN = 0.15;

/**
 * The fewest of the question's content words a note in another Room must hold before the run is stopped for it (all of
 * them when the question has fewer). One shared word is a coincidence ("Draft a reply to Sam" against "Birch replies
 * slowly in August"), not an answer kept somewhere else.
 */
export const CUSTOMS_MIN_WORDS = 2;

/** How much of a question (its content words, from `contentSet`) a note's searchable text holds. */
export function wordMatch(question: ReadonlySet<string>, text: string): { words: number; share: number } {
  if (!question.size) return { words: 0, share: 0 };
  const have = contentSet(text, "match");
  let words = 0;
  for (const w of question) if (have.has(w)) words++;
  return { words, share: words / question.size };
}

/** The memory actions whose reads cross the border check: the Agent's own, and only these. */
export const CUSTOMS_ACTIONS = ["agent.memory.recall.v1", "agent.memory.files.v1"] as const;

/** The text the run gets instead of the content. Names the Room (the person's own), never the note. */
export function customsNote(stop: Pick<CustomsStop, "roomName">, hallway = false): string {
  const where = stop.roomName ? `another room (${stop.roomName})` : "another room";
  // The hallway (round twenty-four): nothing is brought into it, so the person can only ask in that Room.
  return hallway
    ? `Something matching this is kept in ${where}. A run outside their rooms reads only what belongs to no room, so suggest the person ask in that room.`
    : `Something matching this is kept in ${where}. Ask the person to bring it here.`;
}

/** The chip's line under the step. */
export function customsChipText(stop: Pick<CustomsStop, "roomName" | "kind" | "count" | "replies" | "messages" | "appName"> & { itemId?: string }): string {
  if (stop.kind === "stores") {
    const n = Math.max(1, stop.count ?? 1);
    return `${n === 1 ? "1 item" : `${n} items`} in ${stop.appName ?? "another app"} written in ${stop.roomName ?? "another room"} ${n === 1 ? "stays" : "stay"} there. The agent did not see ${n === 1 ? "it" : "them"}.`;
  }
  if (stop.kind === "notes") {
    const n = Math.max(1, stop.count ?? 1);
    return `${n === 1 ? "1 note in Notes" : `${n} notes in Notes`} written in ${stop.roomName ?? "another room"} ${n === 1 ? "stays" : "stay"} there. The agent did not see ${n === 1 ? "it" : "them"}.`;
  }
  if (stop.kind === "files") {
    const n = Math.max(1, stop.count ?? 1);
    return `${n === 1 ? "1 workspace file" : `${n} workspace files`} written in ${stop.roomName ?? "another room"} ${n === 1 ? "stays" : "stay"} there. The agent did not see ${n === 1 ? "it" : "them"}.`;
  }
  if (stop.kind === "botmem") {
    const n = Math.max(1, stop.count ?? 1);
    return `${n === 1 ? "1 key of the bot's memory" : `${n} keys of the bot's memory`} written in ${stop.roomName ?? "another room"} ${n === 1 ? "stays" : "stay"} there. The agent did not see ${n === 1 ? "it" : "them"}.`;
  }
  if (stop.kind === "terminal") {
    const n = Math.max(1, stop.count ?? 1);
    return `${n === 1 ? "1 terminal session" : `${n} terminal sessions`} used in ${stop.roomName ?? "another room"} ${n === 1 ? "stays" : "stay"} there. The agent did not see ${n === 1 ? "it" : "them"}.`;
  }
  if (stop.kind === "panes") {
    const n = Math.max(1, stop.count ?? 1);
    // Round fifty-one: a workspace file pinned in the Editor, or a Terminal session, put in a Room is a panes stop too.
    const noun = stop.itemId === "tab" ? "tab" : stop.itemId === "file" ? "workspace file" : stop.itemId === "session" ? "terminal session" : "note";
    return `${n === 1 ? `1 ${noun}` : `${n} ${noun}s`} you put in ${stop.roomName ?? "another room"} ${n === 1 ? "stays" : "stay"} there. The agent did not see ${n === 1 ? "it" : "them"}.`;
  }
  if (stop.kind === "results") {
    const replies = Math.max(0, stop.replies ?? 0);
    const messages = Math.max(0, stop.messages ?? 0);
    const results = (replies || messages) && stop.count === 0 ? 0 : Math.max(1, stop.count ?? 1);
    const where = stop.roomName ?? "another room";
    const one = results + replies + messages === 1;
    const kinds = [results, replies, messages].filter((x) => x > 0).length;
    const from = kinds > 1 ? "from" : results ? "read in" : "written in";
    return `${keptWords({ results, replies, messages })} ${from} ${where} ${one ? "stays" : "stay"} there. The agent did not see ${one ? "it" : "them"}.`;
  }
  return stop.roomName ? `Kept in ${stop.roomName}. The agent did not see it.` : "Kept in another room. The agent did not see it.";
}

/** The chip's first button. */
export function bringLabel(stop: Pick<CustomsStop, "kind" | "count" | "replies" | "messages">): string {
  return stop.kind === "results" && keptTotal(stop) > 1 ? "Bring them into this room" : "Bring it into this room";
}

/** The press that walls what was brought across in this room again (round thirteen): "Send it back to Client Birch". */
export function sendBackLabel(stop: Pick<CustomsStop, "kind" | "count" | "replies" | "messages" | "roomName">): string {
  const what = keptTotal(stop) > 1 ? "them" : "it";
  return stop.roomName ? `Send ${what} back to ${stop.roomName}` : `Send ${what} back`;
}

const NOTE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A stop from untrusted storage (a run record read back). Anything malformed is no stop. */
export function cleanStop(raw: unknown): CustomsStop | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { room?: unknown; roomName?: unknown; itemId?: unknown; kind?: unknown; count?: unknown; replies?: unknown; messages?: unknown; appName?: unknown };
  if (typeof r.room !== "string" || !NOTE_ID.test(r.room) || typeof r.itemId !== "string" || !NOTE_ID.test(r.itemId)) return undefined;
  if (r.kind !== undefined && r.kind !== "results" && r.kind !== "notes" && r.kind !== "files" && r.kind !== "panes" && r.kind !== "terminal" && r.kind !== "stores" && r.kind !== "botmem") return undefined;
  // eslint-disable-next-line no-control-regex
  const name = typeof r.roomName === "string" ? r.roomName.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_ROOM_NAME) : "";
  const base = { room: r.room, ...(name ? { roomName: name } : {}), itemId: r.itemId };
  if (r.kind === "stores") {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this strips from an app name
    const app = typeof r.appName === "string" ? r.appName.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) : "";
    return { ...base, kind: "stores", ...(app ? { appName: app } : {}), count: typeof r.count === "number" && Number.isInteger(r.count) && r.count > 0 ? Math.min(r.count, 9999) : 1 };
  }
  if (r.kind === "notes" || r.kind === "files" || r.kind === "panes" || r.kind === "terminal" || r.kind === "botmem") return { ...base, kind: r.kind, count: typeof r.count === "number" && Number.isInteger(r.count) && r.count > 0 ? Math.min(r.count, 9999) : 1 };
  if (r.kind !== "results") return base;
  const some = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? Math.min(v, 9999) : 0);
  const replies = some(r.replies);
  const messages = some(r.messages);
  const count = typeof r.count === "number" && Number.isInteger(r.count) && (r.count > 0 || (r.count === 0 && replies + messages > 0)) ? Math.min(r.count, 9999) : 1;
  return { ...base, kind: "results", count, ...(replies ? { replies } : {}), ...(messages ? { messages } : {}) };
}

/**
 * The stop for a question matched against every note the run could reach if there were no wall (`hits`, each with
 * `wordMatch`): none unless the note outside `room` that holds most of the question holds at least `CUSTOMS_MIN_WORDS`
 * of its words and a share at least `CUSTOMS_MARGIN` above the best note inside it (shared notes count as inside; none
 * inside counts as 0). So a question both Rooms answer alike is answered from this Room, quietly.
 */
export function stopFor(hits: readonly { item: Pick<MemoryItem, "id" | "room" | "roomName">; words: number; share: number }[], room: string | undefined): CustomsStop | undefined {
  if (!room) return undefined;
  let out: (typeof hits)[number] | undefined;
  let inside = 0;
  for (const h of hits) {
    if (inRoom(h.item, room)) inside = Math.max(inside, h.share);
    else if (h.item.room && (!out || h.share > out.share)) out = h;
  }
  // Two of the question's words, or every word of a one-word question.
  if (!out || (out.words < CUSTOMS_MIN_WORDS && out.share < 1)) return undefined;
  // A hair under the margin, so a share that is exactly the margin ahead (1 of 6 words is 0.1666...) is not lost to rounding.
  if (out.share - inside < CUSTOMS_MARGIN - 1e-9) return undefined;
  return stopOf(out.item);
}

/** The stop for one note outside the run's Room (a read by id). */
export function stopOf(item: Pick<MemoryItem, "id" | "room" | "roomName">): CustomsStop | undefined {
  return item.room ? cleanStop({ room: item.room, roomName: item.roomName, itemId: item.id }) : undefined;
}

/**
 * What a memory read asked for, as the border check needs it: the words of a recall or a grep, or a note id a read
 * named. Anything else (a list, the change log, another action) is not checked.
 */
export function customsAsk(actionId: string, input: unknown): { query?: string; id?: string } | undefined {
  if (!(CUSTOMS_ACTIONS as readonly string[]).includes(actionId) || !input || typeof input !== "object") return undefined;
  const i = input as { query?: unknown; op?: unknown; pattern?: unknown; path?: unknown };
  if (actionId === "agent.memory.recall.v1") return typeof i.query === "string" && i.query.trim() ? { query: i.query.slice(0, 500) } : undefined;
  if (i.op === "grep" && typeof i.pattern === "string" && i.pattern.trim()) return { query: i.pattern.replace(/\|/g, " ").slice(0, 500) };
  if (i.op === "read" && typeof i.path === "string" && NOTE_ID.test(i.path.trim())) return { id: i.path.trim() };
  return undefined;
}

/** What the Memory sheet shows on a note the person brought across. */
export function broughtWords(item: Pick<MemoryItem, "brought">): string | undefined {
  if (!item.brought) return undefined;
  const from = item.brought.fromName ? `Brought from ${item.brought.fromName}` : "Brought from another room";
  return item.brought.edited ? `${from}, edited` : from;
}

/** The longest customs note the person can send across, in characters. */
export const MAX_CUSTOMS_NOTE = 4000;

/** A customs note as it may cross: plain text, no control characters but line breaks and tabs, trimmed, bounded. */
export function cleanCustomsNote(raw: unknown): string {
  if (typeof raw !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim().slice(0, MAX_CUSTOMS_NOTE);
}

/**
 * What the customs note starts as: the person's own question, the message they typed to start this run, and nothing else.
 * A run the person did not start themselves (a sub-agent's, whose task the model wrote; one started by a worker, a bot
 * trigger or a mail) starts the note empty, so the model's or a sender's words never pose as the person's.
 */
export function crossingQuestion(run: { prompt?: unknown; origin?: unknown; parentRunId?: unknown; mail?: unknown } | undefined): string {
  if (!run || run.origin !== "ui" || run.parentRunId || run.mail) return "";
  return cleanCustomsNote(run.prompt);
}

/** The chip's second button: ask in the other Room instead of bringing its note here. */
export function crossingLabel(stop: Pick<CustomsStop, "roomName">): string {
  return stop.roomName ? `Ask in ${stop.roomName} instead` : "Ask in that room instead";
}

/** The customs note's copy press: the question is copied for the other Room, the fallback when the shell cannot take it there. */
export function crossingPressLabel(stop: Pick<CustomsStop, "roomName">): string {
  return stop.roomName ? `Copy for ${stop.roomName}` : "Copy for that room";
}

/**
 * The customs note's own press while the shell can take the question across (`room.ask`): it asks Mini, which shows its own
 * card; only the person's press there switches the window to that Room and puts the question in the Agent's composer, unsent.
 */
export function crossingAskLabel(stop: Pick<CustomsStop, "roomName">): string {
  return stop.roomName ? `Ask in ${stop.roomName}` : "Ask in that room";
}

/** What the note says once Mini took the question across: it waits, unsent, and the answer stays there. */
export function crossingAskedText(stop: Pick<CustomsStop, "roomName">): string {
  const where = stop.roomName ?? "that room";
  return `Your question is in the Agent in ${where}, not sent. Read it there and send it if it is right. The answer stays in ${where}.`;
}

/** Why the note fell back to copying: Mini would not or could not open the other Room from here. */
export function crossingRefusedText(stop: Pick<CustomsStop, "roomName">): string {
  return `Mini could not open ${stop.roomName ?? "that room"} from here. Copy the note and paste it there instead.`;
}

/** What the note says once the question is copied: where to take it, and that the answer stays there. */
export function crossingDoneText(stop: Pick<CustomsStop, "roomName">): string {
  const where = stop.roomName ?? "that room";
  return `Copied. Open ${where} from Rooms and paste it into a new chat there. The answer stays in ${where}; copy it back yourself if you need it.`;
}
