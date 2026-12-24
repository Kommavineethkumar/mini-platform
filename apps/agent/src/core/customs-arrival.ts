// Customs (labs, moonshots.html#customs), round fifty-nine: the fresh run in the far Room.
//
// The hub's crossing ends one run at the wall and starts another in the far Room "holding only the approved note", or, with
// "Start fresh in Birch, no note", holding nothing at all; its panel then says "Fresh run r24 in Birch carries only your
// note". Rounds before this one built the note and the shell's card (`room.ask`), but the far side did not know it was a
// crossing: the draft did not say where it came from, and LABS-BUILT.md recorded that a cold reopen of the Room put the
// question back, since the Room's saved arrangement keeps the Agent pane's hand-off params.
//
// Now the shell's hand-off carries `crossing`, a one-time id it makes on the person's press, and `from`, its own name for
// the Room the question left (none from the hallway); `fresh: true` marks a start with nothing at all. The Agent:
// - uses a crossing once (`claimCrossing`, `customs:crossings`), so a reopened Room shows its chats as they are and never
//   puts the question in the message box again;
// - shows, over the new chat's message box, where it came from and that only those words crossed (`arrivalLine`);
// - keeps that on the chat (`customs:arrivals`, by chat id, written by the loop for the chat's first run) so the run page's
//   "It carries" says the chat began from the customs note, or fresh, and from which Room (`crossedLine`).
//
// Counts and a Room's name only, never the words. It only shows: nothing here reads, sends or widens anything, and the
// question still waits, unsent, for the person. The id and the name come from a view's params, which any app can set when
// it opens the Agent; at worst a false "from" is shown, and nothing more is let in or out by it.
import { MAX_ROOM_NAME } from "./memory/rooms";
import type { KvStore } from "./types";

/** The used crossing ids, newest last. */
export const CROSSINGS_KEY = "customs:crossings";
/** How the chats that began from a crossing began, by chat id. */
export const ARRIVALS_KEY = "customs:arrivals";
export const MAX_CROSSINGS = 50;
export const MAX_ARRIVALS = 200;
/** The longest question that may cross (the shell's `ROOM_ASK_TEXT_MAX`). */
export const MAX_CROSSED_CHARS = 4000;

export const CROSSING_ID = /^cx_[a-z0-9]{16}$/;

/** How a chat came across the wall: from which Room (by the shell's name; none for the hallway), with how many characters. */
export interface Arrival {
  from?: string;
  /** The characters of the question as it arrived; 0 for a fresh start. */
  chars: number;
  /** Started fresh: nothing crossed, not even a question. */
  fresh: boolean;
}

/** A crossing as the hand-off names it: its one-time id and how it arrives. */
export interface Crossing extends Arrival {
  id: string;
}

/** A Room's name from untrusted input: one line, no control characters, bounded; empty is none. */
function cleanName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const name = [...raw]
    .map((ch) => {
      const n = ch.codePointAt(0) ?? 0;
      return n < 0x20 || n === 0x7f || (n >= 0x202a && n <= 0x202e) || (n >= 0x2066 && n <= 0x2069) ? " " : ch;
    })
    .join("").replace(/\s+/g, " ").trim().slice(0, MAX_ROOM_NAME);
  return name || undefined;
}

/**
 * The crossing a hand-off names, or none: only `source: "customs"`, only a well-formed id. `prefill` is the question as
 * the Agent will put it in the message box (its characters are counted); a fresh start has none, whatever else it says.
 */
export function crossingOf(params: unknown, prefill: string): Crossing | undefined {
  if (!params || typeof params !== "object" || Array.isArray(params)) return undefined;
  const p = params as Record<string, unknown>;
  if (p.source !== "customs" || typeof p.crossing !== "string" || !CROSSING_ID.test(p.crossing)) return undefined;
  const fresh = p.fresh === true;
  const from = cleanName(p.from);
  return { id: p.crossing, ...(from ? { from } : {}), chars: fresh ? 0 : Math.min([...prefill.trim()].length, MAX_CROSSED_CHARS), fresh };
}

/** An arrival from untrusted input (a run's context, a stored record), or none. */
export function cleanArrival(raw: unknown): Arrival | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.fresh !== "boolean" || typeof r.chars !== "number" || !Number.isInteger(r.chars) || r.chars < 0) return undefined;
  const fresh = r.fresh;
  // A question that crossed has words; a fresh start has none.
  if (!fresh && r.chars === 0) return undefined;
  const from = cleanName(r.from);
  return { ...(from ? { from } : {}), chars: fresh ? 0 : Math.min(r.chars, MAX_CROSSED_CHARS), fresh };
}

/**
 * Use a crossing: true the first time this id is seen here, false once it has been used (a reopened Room's saved params).
 * A record that cannot be read or written does not stop the question: it only ever arrives as a draft for the person.
 */
export async function claimCrossing(kv: Pick<KvStore, "get" | "set">, id: string): Promise<boolean> {
  let used: string[] = [];
  try {
    const raw = await kv.get<unknown>(CROSSINGS_KEY);
    if (Array.isArray(raw)) used = raw.filter((x): x is string => typeof x === "string" && CROSSING_ID.test(x));
  } catch {
    return true;
  }
  if (used.includes(id)) return false;
  try {
    await kv.set(CROSSINGS_KEY, [...used, id].slice(-MAX_CROSSINGS));
  } catch {
    // not kept: a reopen may show the draft again, as before
  }
  return true;
}

/** How chat `chatId` began, if it began from a crossing. */
export async function readArrival(kv: Pick<KvStore, "get">, chatId: string): Promise<Arrival | undefined> {
  try {
    const raw = await kv.get<unknown>(ARRIVALS_KEY);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    return cleanArrival((raw as Record<string, unknown>)[chatId]);
  } catch {
    return undefined;
  }
}

/** Keep how chat `chatId` began. Only the first record counts: a chat begins once. */
export async function recordArrival(kv: Pick<KvStore, "get" | "set">, chatId: string, a: Arrival): Promise<void> {
  if (!chatId) return;
  try {
    const raw = await kv.get<unknown>(ARRIVALS_KEY);
    const all = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
    if (cleanArrival(all[chatId])) return;
    all[chatId] = { ...(a.from ? { from: a.from } : {}), chars: a.chars, fresh: a.fresh };
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ARRIVALS))) delete all[k];
    await kv.set(ARRIVALS_KEY, all);
  } catch {
    // not kept: the run page simply does not say how the chat began
  }
}

const fromWords = (a: Pick<Arrival, "from">): string => a.from ?? "outside your rooms";
const chars = (n: number): string => `${n} ${n === 1 ? "character" : "characters"}`;

/** The line over the new chat's message box: where it came from and that only these words crossed, or nothing at all. */
export function arrivalLine(a: Arrival): string {
  return a.fresh
    ? `Started fresh from ${fromWords(a)}. Nothing crossed, not even your question.`
    : `Crossed from ${fromWords(a)}: only your question, ${chars(a.chars)}. This chat has read nothing else from there.`;
}

/** The run page's line for a run in a chat that began from a crossing. */
export function crossedLine(a: Arrival): string {
  return a.fresh
    ? `This chat began fresh from ${fromWords(a)}: nothing crossed.`
    : `This chat began with your customs note from ${fromWords(a)}: ${chars(a.chars)}, and nothing else from there.`;
}

/** The customs note's third press: start an empty chat in the other Room, with nothing from here. */
export function freshLabel(x: { roomName?: string }): string {
  return x.roomName ? `Start fresh in ${x.roomName}` : "Start fresh there";
}

/** What the customs note says once Mini opened that empty chat. */
export function freshDoneText(x: { roomName?: string }): string {
  const where = x.roomName ?? "that room";
  return `A new chat is open in ${where} with nothing from here, not even your question. The answer stays in ${where}.`;
}
