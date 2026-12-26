// Customs (labs, moonshots.html#customs): what a run carries. The hub's run panel says "This run is carrying" beside the
// wall, so the person can see that a run in Client Atlas holds only Atlas's things, and which things crossed because they
// brought them. Rounds one to twenty-six built the wall itself (notes, tool results, replies, the person's messages, the
// hallway, runs no window starts); this is the record of what was on the run's side of it.
//
// When a run with a Room starts, the loop counts what it was given (`carriedSet`): the memory notes put in front of the
// model and the turns of the chat's history it may read, each sorted by where it is kept:
// - here: kept in the run's Room (in the hallway, nothing is: a run there reads only what belongs to no Room);
// - shared: kept in no Room (written with the lab off, in the hallway, or before Rooms existed);
// - brought: kept in another Room and let into this one by the person's own press (a note copied across, results,
//   replies and messages let in), per Room.
// The things a run was kept from are the stops on its steps (`keptOut`), so the panel says what stayed at the border too.
//
// Round thirty-two: what a run reads as it goes is counted too (`carriedRead`, where the loop keeps a turn's tool results):
// each tool result its own calls return is kept where the run writes (its Room, or no room in the hallway), so `read`
// grows as it works. The chat shows the same record in one notice beside the composer when it matters (`carryingNotice`).
//
// Counts only: never a note's text, a result or a reply, so the record says nothing a Room keeps. It is a picture of the
// wall; it changes nothing a run reads, and nothing here widens what a run may see or do. A run with no Room (the lab off)
// records nothing and shows as before. Pure; no I/O.
import { cleanArrival, crossedLine, type Arrival } from "./customs-arrival";
import { carriesRoom, readableIn, type ResultRoom } from "./customs-results";
import { cleanStop, type CustomsStop } from "./memory/customs";
import { MAX_ROOM_NAME, cleanRoom, isHallway, type RoomTag } from "./memory/rooms";
import type { MemoryItem } from "./memory/types";
import type { ModelMessage } from "./types";

/** How many of each kind of thing. `results`: tool results; `replies` and `messages`: turns. */
export interface CarriedCounts {
  notes: number;
  /** Workspace files that stayed at the border (round thirty-eight); only what stayed out counts files, so it may be absent. */
  files?: number;
  /** Browser tabs the person put in another Room that stayed at the border (round forty-two); only what stayed out counts them. */
  tabs?: number;
  /** Terminal sessions used in another Room that stayed at the border (round forty-seven); only what stayed out counts them. */
  sessions?: number;
  /** Items in other apps (a Board task, a recipe) written in another Room that stayed at the border (round fifty-three). */
  items?: number;
  /** Keys of a bot's working memory written in another Room that stayed at the border (round sixty-one). */
  keys?: number;
  results: number;
  replies: number;
  messages: number;
}

/** What crossed from one other Room, or what stayed in it. */
export interface CarriedFrom extends CarriedCounts {
  room: string;
  roomName?: string;
}

/** What a run in a Room was given when it started, by where each thing is kept. Kept on the run (`Run.carrying`). */
export interface Carrying {
  /** The run's Room, as it started; the hallway's id in the hallway. */
  room: string;
  roomName?: string;
  /** Kept in the run's Room (always nothing in the hallway). */
  here: CarriedCounts;
  /** Kept in no Room. */
  shared: CarriedCounts;
  /** Kept in another Room and let in by the person, per Room, in the order first met. */
  brought: CarriedFrom[];
  /** What the run's own tool calls returned as it worked, kept where it writes: its Room, or no room in the hallway. */
  read?: CarriedCounts;
  /**
   * Round fifty-nine: the run's chat began from a crossing (core/customs-arrival.ts): the person's customs note from another
   * Room, as a number of characters, or a fresh start with nothing. The note is the person's own message, counted above.
   */
  crossed?: Arrival;
  /**
   * Round sixty-seven: the helpers this run started (sub-agents, a fan-out's children, hand-offs to bots) that ran in its
   * Room, and what their tools returned, folded in as each ended (core/customs-helpers.ts). Kept where the run writes.
   */
  helpers?: HelpersCarried;
}

/** What a run's helpers carried: how many ran in its Room, and what their tools returned as they worked. */
export interface HelpersCarried {
  runs: number;
  read: CarriedCounts;
}

/** Most helpers one record counts; past it the count stays put. */
export const MAX_HELPERS = 999;

/** Most other Rooms one record names; more are folded into the last. */
export const MAX_CARRIED_ROOMS = 8;

const NONE = (): CarriedCounts => ({ notes: 0, results: 0, replies: 0, messages: 0 });
const total = (c: CarriedCounts): number => c.notes + (c.files ?? 0) + (c.tabs ?? 0) + (c.sessions ?? 0) + (c.items ?? 0) + (c.keys ?? 0) + c.results + c.replies + c.messages;
const tagOf = (b: unknown): ResultRoom => b as ResultRoom;

/**
 * Count what a run in `room` is given: the notes in front of the model (`notes`, deduplicated by id) and the blocks of
 * `history` it may read. A block it may not read is walled (it shows as a stop instead) and is not counted here.
 */
export function carriedSet(room: RoomTag, history: readonly ModelMessage[], notes: readonly Pick<MemoryItem, "id" | "room" | "brought">[] = []): Carrying {
  const hall = isHallway(room.id);
  const here = NONE();
  const shared = NONE();
  const brought = new Map<string, CarriedFrom>();
  const from = (id: string, name?: string): CarriedFrom => {
    let f = brought.get(id);
    if (!f) {
      f = { room: id, ...(name ? { roomName: name } : {}), ...NONE() };
      brought.set(id, f);
    }
    return f;
  };
  const seen = new Set<string>();
  for (const n of notes) {
    if (!n || seen.has(n.id)) continue;
    seen.add(n.id);
    if (!n.room) shared.notes++;
    else if (hall || n.room !== room.id) continue; // never given to this run (the wall keeps it out); not counted
    else if (n.brought?.from && n.brought.from !== room.id) from(n.brought.from, n.brought.fromName).notes++;
    else here.notes++;
  }
  for (const m of history) {
    if (typeof m.content === "string") {
      // A plain string is a turn kept in no Room (written with the lab off).
      if (m.role === "user") shared.messages++;
      else shared.replies++;
      continue;
    }
    // A turn counts once per place its words are kept: a reply or a message, however many blocks it has.
    const turn = new Set<CarriedCounts>();
    for (const b of m.content) {
      if (!carriesRoom(b, m.role)) continue;
      const t = tagOf(b);
      let into: CarriedCounts;
      if (!t.room) into = shared;
      else if (hall || !readableIn(t, room.id)) continue;
      else if (t.room === room.id) into = here;
      else into = from(t.room, t.roomName);
      if (b.type === "tool_result") into.results++;
      else if (b.type === "text" || b.type === "image") {
        if (turn.has(into)) continue;
        turn.add(into);
        if (m.role === "user") into.messages++;
        else into.replies++;
      }
    }
  }
  const list = [...brought.values()].filter((f) => total(f) > 0);
  return { room: room.id, ...(room.name ? { roomName: room.name } : {}), here, shared, brought: foldRooms(list) };
}

/** At most `MAX_CARRIED_ROOMS` Rooms: the rest are added to the last one shown, under no name. */
function foldRooms(list: CarriedFrom[]): CarriedFrom[] {
  if (list.length <= MAX_CARRIED_ROOMS) return list;
  const head = list.slice(0, MAX_CARRIED_ROOMS - 1);
  const rest = list.slice(MAX_CARRIED_ROOMS - 1);
  const first = rest[0];
  if (!first) return list;
  const more: CarriedFrom = { room: first.room, ...NONE() };
  for (const r of rest) for (const k of ["notes", "results", "replies", "messages"] as const) more[k] += r[k];
  return [...head, more];
}

/** Most tool results one record counts as read; past it the count stays put. */
export const MAX_CARRIED_READ = 99_999;

/**
 * Count the tool results a run's own calls just returned (one turn's results, as the loop keeps them). Returns a new
 * record; the one given is not changed. Only `tool_result` blocks count, whatever they hold. Counts only.
 */
export function carriedRead(c: Carrying, results: readonly { type: string }[]): Carrying {
  const n = results.filter((b) => b?.type === "tool_result").length;
  if (!n) return c;
  const read = c.read ? { ...c.read } : NONE();
  read.results = Math.min(read.results + n, MAX_CARRIED_READ);
  return { ...c, read };
}

const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v > 0 ? Math.min(v, 99_999) : 0);
const counts = (raw: unknown): CarriedCounts => {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { notes: count(r.notes), results: count(r.results), replies: count(r.replies), messages: count(r.messages) };
};

/** A record from untrusted storage (a run read back). Anything without a Room is no record. */
export function cleanCarrying(raw: unknown): Carrying | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const room = cleanRoom({ id: r.room, name: r.roomName });
  if (!room) return undefined;
  const brought: CarriedFrom[] = [];
  for (const b of Array.isArray(r.brought) ? r.brought.slice(0, MAX_CARRIED_ROOMS) : []) {
    const tag = cleanRoom({ id: (b as { room?: unknown })?.room, name: (b as { roomName?: unknown })?.roomName });
    if (!tag || tag.id === room.id || isHallway(tag.id)) continue;
    const c = counts(b);
    if (total(c)) brought.push({ room: tag.id, ...(tag.name ? { roomName: tag.name } : {}), ...c });
  }
  // The hallway keeps nothing of its own, whatever a record says.
  const here = isHallway(room.id) ? NONE() : counts(r.here);
  const read = counts(r.read);
  const crossed = cleanArrival(r.crossed);
  const helpers = cleanHelpers(r.helpers);
  return { room: room.id, ...(room.name ? { roomName: room.name } : {}), here, shared: counts(r.shared), brought, ...(total(read) ? { read } : {}), ...(crossed ? { crossed } : {}), ...(helpers ? { helpers } : {}) };
}

/** A helpers record from untrusted storage (a run read back): none unless at least one helper ran. */
export function cleanHelpers(raw: unknown): HelpersCarried | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { runs?: unknown; read?: unknown };
  const runs = typeof r.runs === "number" && Number.isInteger(r.runs) && r.runs > 0 ? Math.min(r.runs, MAX_HELPERS) : 0;
  return runs ? { runs, read: counts(r.read) } : undefined;
}

/** "2 helpers read as they worked: 12 tool results, kept in Client Atlas.": the panel's line. Empty with no helpers. */
export function helpersLine(h: HelpersCarried | undefined, where: string): string {
  if (!h || h.runs < 1) return "";
  const who = h.runs === 1 ? "1 helper" : `${h.runs} helpers`;
  const read = carriedWords(h.read);
  return read ? `${who} read as ${h.runs === 1 ? "it" : "they"} worked: ${read}, kept in ${where}.` : `${who} worked in ${where} and read nothing.`;
}

/**
 * What stayed at the border for a run: its stops (from its steps), per other Room. A note stop counts one note; a stop
 * for results counts what it names. Never the content.
 */
export function keptOut(stops: readonly unknown[]): CarriedFrom[] {
  const out = new Map<string, CarriedFrom>();
  for (const raw of stops) {
    const s: CustomsStop | undefined = cleanStop(raw);
    if (!s) continue;
    let f = out.get(s.room);
    if (!f) {
      f = { room: s.room, ...(s.roomName ? { roomName: s.roomName } : {}), ...NONE() };
      out.set(s.room, f);
    }
    if (s.kind === "results") {
      f.results += s.count ?? 0;
      f.replies += s.replies ?? 0;
      f.messages += s.messages ?? 0;
    } else if (s.kind === "notes") f.notes += s.count ?? 1;
    else if (s.kind === "files") f.files = (f.files ?? 0) + (s.count ?? 1);
    else if (s.kind === "terminal") f.sessions = (f.sessions ?? 0) + (s.count ?? 1);
    else if (s.kind === "stores") f.items = (f.items ?? 0) + (s.count ?? 1);
    else if (s.kind === "botmem") f.keys = (f.keys ?? 0) + (s.count ?? 1);
    else if (s.kind === "panes" && s.itemId === "tab") f.tabs = (f.tabs ?? 0) + (s.count ?? 1);
    else if (s.kind === "panes" && s.itemId === "file") f.files = (f.files ?? 0) + (s.count ?? 1);
    else if (s.kind === "panes" && s.itemId === "session") f.sessions = (f.sessions ?? 0) + (s.count ?? 1);
    else if (s.kind === "panes") f.notes += s.count ?? 1;
    else f.notes++;
  }
  return [...out.values()].filter((f) => total(f) > 0);
}

/** "2 notes, 3 tool results, 1 reply and 1 of your messages": a count in words. Empty when nothing. */
export function carriedWords(c: CarriedCounts): string {
  const parts = [
    c.notes ? (c.notes === 1 ? "1 note" : `${c.notes} notes`) : "",
    c.files ? (c.files === 1 ? "1 workspace file" : `${c.files} workspace files`) : "",
    c.tabs ? (c.tabs === 1 ? "1 tab" : `${c.tabs} tabs`) : "",
    c.sessions ? (c.sessions === 1 ? "1 terminal session" : `${c.sessions} terminal sessions`) : "",
    c.items ? (c.items === 1 ? "1 item in another app" : `${c.items} items in other apps`) : "",
    c.keys ? (c.keys === 1 ? "1 key of the bot's memory" : `${c.keys} keys of the bot's memory`) : "",
    c.results ? (c.results === 1 ? "1 tool result" : `${c.results} tool results`) : "",
    c.replies ? (c.replies === 1 ? "1 reply" : `${c.replies} replies`) : "",
    c.messages ? `${c.messages} of your messages` : "",
  ].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
}

/** A Room's name for the panel: its name, or plain words when the name was not known. */
const named = (r: { roomName?: string }): string => (r.roomName ? r.roomName.slice(0, MAX_ROOM_NAME) : "another room");

/** One line of the panel: what it says, and whether it names something that crossed (brought) or stayed out (kept). */
export interface CarryingLine {
  kind: "here" | "shared" | "brought" | "read" | "helpers" | "kept" | "crossed";
  text: string;
}

/** The panel's words: a lead sentence, then one line per place, then what stayed at the border. */
export function carryingLines(c: Carrying, stops: readonly unknown[] = []): { lead: string; lines: CarryingLine[] } {
  const hall = isHallway(c.room);
  const where = hall ? "" : named(c);
  const lead = hall
    ? "Outside your rooms, this run read only what belongs to no room."
    : c.brought.length
      ? `This run read what is kept in ${where}, what belongs to no room, and only what you brought in from other rooms.`
      : `This run read only what is kept in ${where} and what belongs to no room.`;
  const lines: CarryingLine[] = [];
  if (c.crossed) lines.push({ kind: "crossed", text: crossedLine(c.crossed) });
  const here = carriedWords(c.here);
  if (!hall && here) lines.push({ kind: "here", text: `Kept in ${where}: ${here}.` });
  const shared = carriedWords(c.shared);
  if (shared) lines.push({ kind: "shared", text: `In no room: ${shared}.` });
  for (const b of c.brought) {
    const w = carriedWords(b);
    if (w) lines.push({ kind: "brought", text: `You brought from ${named(b)}: ${w}.` });
  }
  const read = c.read ? carriedWords(c.read) : "";
  if (read) lines.push({ kind: "read", text: `Read as it worked: ${read}, kept in ${hall ? "no room" : where}.` });
  const helped = helpersLine(c.helpers, hall ? "no room" : where);
  if (helped) lines.push({ kind: "helpers", text: helped });
  for (const k of keptOut(stops)) {
    const w = carriedWords(k);
    const one = total(k) === 1;
    if (w) lines.push({ kind: "kept", text: `Stayed in ${named(k)}: ${w}. The agent did not see ${one ? "it" : "them"}.` });
  }
  if (lines.length === (c.crossed ? 1 : 0)) lines.push({ kind: hall ? "shared" : "here", text: "Nothing from memory or earlier in this chat." });
  return { lead, lines };
}

/** Names for a sentence: "A", "A and B", "A, B and C". */
const listed = (parts: readonly string[]): string => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? ""));

/**
 * Whether the chat's one notice beside the composer has anything to say: the run was in a real Room, something stayed out,
 * the chat crossed over, or the person brought something in. A run in no room with none of those has nothing to tell, so
 * the chat stays quiet; the run page's panel (`carryingLines`) still says what it read.
 */
export function carryingMatters(c: Carrying, stops: readonly unknown[] = []): boolean {
  return !isHallway(c.room) || keptOut(stops).length > 0 || !!c.crossed || c.brought.length > 0;
}

/**
 * The chat's one notice beside the composer, in plain words and without a count of everything read (the run page keeps
 * those): what stayed out and that the agent did not see it, what the run was limited to, and how the chat began. `null`
 * when none of it matters (`carryingMatters`). `ended`: the run is over, so it speaks of it in the past. For example
 * "Kept out: 1 note from Client Birch. The agent did not see it. This run used only Client Atlas and things not in any room."
 */
export function carryingNotice(c: Carrying, stops: readonly unknown[] = [], ended = false): string | null {
  if (!carryingMatters(c, stops)) return null;
  const hall = isHallway(c.room);
  const sentences: string[] = [];
  const kept = keptOut(stops);
  const first = kept[0];
  if (first) {
    const one = kept.length === 1 && total(first) === 1;
    const what = kept.length === 1 ? `${carriedWords(first)} from ${named(first)}` : `things from ${kept.length} other rooms`;
    sentences.push(`Kept out: ${what}. The agent did not see ${one ? "it" : "them"}.`);
  }
  if (!hall || c.brought.length) {
    const [b] = c.brought;
    const brought = b ? [`what you brought in from ${c.brought.length === 1 ? named(b) : `${c.brought.length} other rooms`}`] : [];
    sentences.push(`This run ${ended ? "used" : "is using"} only ${listed([...(hall ? [] : [named(c)]), "things not in any room", ...brought])}.`);
  }
  if (c.crossed) {
    const from = c.crossed.from ? ` from ${c.crossed.from}` : "";
    sentences.push(c.crossed.fresh ? `This chat started fresh${from}. Nothing came across.` : `This chat started with only your note${from}.`);
  }
  return sentences.join(" ");
}
