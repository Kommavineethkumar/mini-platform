// Customs (labs, moonshots.html#customs), round seventy-one: a paste that carries another Room's words.
//
// The hub names the first leak around the wall: "you copy between panes yourself". Every wall so far stops what a run reads
// or sends, but the person can still copy a note kept in Client Atlas and paste it into the message box in Client Birch,
// and once sent it is the person's own message there, so every later run in Birch reads it. Customs never stops the person.
// It only says so at the moment it happens: when a paste into the message box shares a long run of words with something
// the wall keeps in another Room (a memory note, or this chat's tool results, replies and messages kept there), the box
// says where those words are kept and offers to take the paste out, with a way to put it back. Nothing is sent, moved or
// read by the model for this: the words are compared on this device, and only the Room's name and counts are shown.
//
// What it can compare is what the Agent itself keeps: memory notes and this chat's turns. A page or a note in another
// app that the Agent never read is not known here; since round seventy-three Mini's shell answers for those
// (`pasteCrossingWithPanes`): it remembers what the person selected in panes and in which Room, and says only the Room. Words already readable here (shared,
// this Room's own, or brought in by the person) never warn. Pure; no I/O.
import { HALLWAY, isHallway } from "./memory/rooms";
import { carriesRoom, readableIn, type ResultRoom } from "./customs-results";
import type { ContentBlock, ModelMessage } from "./types";

/** A paste warns only when it shares this many words in a row with something kept in another Room. */
export const PASTE_RUN = 6;
/** A kept text shorter than `PASTE_RUN` words warns when the paste holds all of it, if it has at least this many. */
export const PASTE_MIN_WORDS = 4;
/** How much of a paste, and of each kept text, is compared (characters). */
export const MAX_PASTE = 20_000;
export const MAX_SOURCE = 8_000;

/** The words of a text, in order, lower case: letters and digits only, so punctuation and spacing never matter. */
export function pasteWords(text: string): string[] {
  return text.slice(0, MAX_PASTE).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

const gram = (w: readonly string[], at: number, n: number): string => w.slice(at, at + n).join(" ");

/** A paste, ready to be compared with many kept texts: its runs of words, by length, built once for each length asked. */
export class PasteProbe {
  readonly words: string[];
  private readonly grams = new Map<number, Set<string>>();

  constructor(paste: string) {
    this.words = pasteWords(paste);
  }

  private gramsOf(n: number): Set<string> {
    let g = this.grams.get(n);
    if (!g) {
      g = new Set<string>();
      for (let i = 0; i + n <= this.words.length; i++) g.add(gram(this.words, i, n));
      this.grams.set(n, g);
    }
    return g;
  }

  /** Does the paste share `PASTE_RUN` words in a row with `text` (or hold all of a shorter text of `PASTE_MIN_WORDS` or more)? */
  shares(text: string): boolean {
    const w = pasteWords(text.slice(0, MAX_SOURCE));
    const n = Math.min(PASTE_RUN, w.length);
    if (n < PASTE_MIN_WORDS || this.words.length < n) return false;
    const mine = this.gramsOf(n);
    for (let i = 0; i + n <= w.length; i++) if (mine.has(gram(w, i, n))) return true;
    return false;
  }
}

/** Something the wall keeps, as compared with a paste: where it is kept, and whether a run here may read it. */
export interface PasteSource {
  text: string;
  /** The Room it is kept in (none: shared). */
  room?: string;
  roomName?: string;
  /** May a run in the window's Room read it? Then a paste of it warns nothing: the words are already here. */
  here: boolean;
}

/** Another Room's words a paste carries: counts only, never the words. */
export interface PasteHit {
  room: string;
  roomName?: string;
  kind: "note" | "turn";
}

/** What one kind of kept text said about a paste: how many readable here it matches, and the other Rooms' matches. */
export interface PasteMatches {
  here: number;
  hits: PasteHit[];
}

/** Compare a paste with kept texts of one kind. */
export function matchSources(probe: PasteProbe, sources: readonly PasteSource[], kind: PasteHit["kind"]): PasteMatches {
  const out: PasteMatches = { here: 0, hits: [] };
  if (probe.words.length < PASTE_MIN_WORDS) return out;
  for (const s of sources) {
    if (!s.here && !s.room) continue;
    if (!probe.shares(s.text)) continue;
    if (s.here) out.here++;
    else if (s.room) out.hits.push({ room: s.room, ...(s.roomName ? { roomName: s.roomName } : {}), kind });
  }
  return out;
}

/** The words of one block a run may keep in a Room: a tool result's text, a reply's or a message's words. */
function blockText(b: ContentBlock): string {
  if (b.type === "text") return b.text;
  if (b.type !== "tool_result") return "";
  if (typeof b.content === "string") return b.content;
  return b.content.map((x) => (x.type === "text" ? x.text : "")).join("\n");
}

/**
 * This chat's turns as kept texts: each tool result, reply and message by the Room it is kept in, and whether a run in
 * `room` may read it (`readableIn`; the hallway reads only what belongs to no Room).
 */
export function turnSources(history: readonly ModelMessage[], room: string): PasteSource[] {
  const out: PasteSource[] = [];
  for (const m of history) {
    if (typeof m.content === "string") {
      out.push({ text: m.content, here: true });
      continue;
    }
    for (const b of m.content) {
      const text = blockText(b);
      if (!text) continue;
      const t = (carriesRoom(b, m.role) ? b : {}) as ResultRoom;
      const here = readableIn(t, room);
      out.push({ text, ...(t.room ? { room: t.room } : {}), ...(t.roomName ? { roomName: t.roomName } : {}), here });
    }
  }
  return out;
}

/** What the message box says about a paste: the one other Room whose words it carries most, with counts. */
export interface PasteCrossing {
  room: string;
  roomName?: string;
  notes: number;
  turns: number;
  /** The window is in the hallway: a message sent there is read in every Room. */
  hallway: boolean;
  /** Mini's shell says the person selected these words in a pane while the window was in that Room (`room.paste`). */
  selected?: boolean;
}

/**
 * Put the comparisons together. Nothing when the paste matches anything a run here may already read (those words are
 * here already, by the person's own bringing or because they were shared), or nothing kept in another Room.
 */
export function pasteCrossing(matches: readonly PasteMatches[], room: string): PasteCrossing | undefined {
  if (matches.some((m) => m.here > 0)) return undefined;
  const by = new Map<string, PasteCrossing>();
  const hallway = isHallway(room);
  for (const m of matches) {
    for (const h of m.hits) {
      if (h.room === room || h.room === HALLWAY) continue;
      const c = by.get(h.room) ?? { room: h.room, notes: 0, turns: 0, hallway };
      by.set(h.room, c);
      if (!c.roomName && h.roomName) c.roomName = h.roomName;
      if (h.kind === "note") c.notes++;
      else c.turns++;
    }
  }
  let best: PasteCrossing | undefined;
  for (const c of by.values()) if (!best || c.notes + c.turns > best.notes + best.turns) best = c;
  return best;
}

/**
 * What Mini's shell said about a paste (`mini.ui.pasteRoom`, CONTRACT § 5 `room.paste`): the words match text the person
 * selected in a pane while the window was in another Room, or they were selected here already. Never the words themselves.
 */
export interface PaneAnswer {
  here?: true;
  room?: { id: string; name: string };
}

/**
 * Round seventy-three, a paste from another Room's pane: the Agent's own comparisons (`matches`) and the shell's answer
 * about what the person selected in panes, put together. Words readable here, by either account, never warn. The Agent's
 * own find leads; the shell's adds that the words were also selected in a pane of that Room (and the shell's name for the
 * Room, which follows a rename), or, when the Agent kept nothing that matches, is the whole find: the page or note the Agent
 * never read.
 */
export function pasteCrossingWithPanes(matches: readonly PasteMatches[], room: string, pane: PaneAnswer): PasteCrossing | undefined {
  if (pane.here || matches.some((m) => m.here > 0)) return undefined;
  const c = pasteCrossing(matches, room);
  const p = pane.room;
  if (!p?.id || p.id === room || p.id === HALLWAY) return c;
  if (c && c.room !== p.id) return c;
  if (c) return { ...c, roomName: p.name || c.roomName, selected: true };
  return { room: p.id, ...(p.name ? { roomName: p.name } : {}), notes: 0, turns: 0, hallway: isHallway(room), selected: true };
}

/**
 * Which box the paste went into: the message box, whose words join the chat, or the side chat's question box (round
 * seventy-six), whose question and answer are never kept, so only the model answering that question reads the paste.
 */
export type PasteBox = "message" | "aside";

/** The line the message box (or the side chat's question box) shows. Counts and the Room's name only. */
export function pasteLine(c: Pick<PasteCrossing, "roomName" | "notes" | "turns" | "hallway" | "selected">, box: PasteBox = "message"): string {
  const tail = box === "aside"
    ? "If you ask it, the model answering here reads it beside this chat."
    : c.hallway ? "Sent from the hallway, every room can read it." : "If you send it, the agent here reads it.";
  if (!c.notes && !c.turns && c.selected) return `This paste matches text you selected in a pane in ${c.roomName ?? "another room"}. ${tail}`;
  const where = c.roomName ? `kept in ${c.roomName}` : "kept in another room";
  const notes = c.notes === 1 ? "a note" : c.notes > 1 ? `${c.notes} notes` : "";
  const what = notes && c.turns ? `${notes} and words this chat` : notes || "words this chat";
  const lead = c.selected ? `This paste matches ${what} ${where}, and text you selected in a pane there.` : `This paste matches ${what} ${where}.`;
  return `${lead} ${tail}`;
}

/** Take the pasted words out of the message box: the last place they stand (the paste is usually the newest), and where. */
export function withoutPaste(text: string, paste: string): { text: string; at: number } | undefined {
  if (!paste) return undefined;
  const at = text.lastIndexOf(paste);
  if (at < 0) return undefined;
  return { text: `${text.slice(0, at)}${text.slice(at + paste.length)}`, at };
}

/** Put taken-out words back where they were (or at the end, if the box has since grown shorter). */
export function withPasteBack(text: string, paste: string, at: number): string {
  const i = Math.max(0, Math.min(at, text.length));
  return `${text.slice(0, i)}${paste}${text.slice(i)}`;
}
