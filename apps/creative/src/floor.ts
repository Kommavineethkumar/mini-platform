// Give the floor (Labs): whoever hosts a live session can hand the floor to one person, so the room knows whose turn it
// is to speak, and can quiet the room while they do.
//
// The reference is Vinny's old prototype, "Apps made together", where one builder at a time shows the others what they
// made. Nothing is copied. What is Mini's own:
// - the floor is a person, not a card: their name in their own colour across the top of the board, with how long they
//   have had it, and "You have the floor" for them, with one button to pass it back;
// - raised hands come first when the host chooses who speaks next, so a hand up is answered;
// - quieting the room does not throw reactions away: the floating reactions rest while the person speaks, and the room's
//   saved-up reactions are let go together for them as one wave the moment they hand the floor back ("9 for Ben").
// Like the plan and the lead, the floor is one entry of the room, written whole.
import { cut } from "./cut";
import type { Entry, Item, Person } from "./model";
import { inRoomTime } from "./roomTime";

/** Creative's own Labs switch, in its manifest (default off). */
export const FLOOR_SETTING = "labsGiveFloor";
/** The lab is on only when the setting is exactly `true`. */
export function floorLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[FLOOR_SETTING] === true;
}

/** The one place in a session that holds the floor. */
export const FLOOR_ID = "floor";

/** Who has the floor (null when nobody has), since when, and whether the room is quiet while they speak. */
export interface Floor { t: "floor"; who: Person | null; quiet: boolean; since: number; by: Person; at: number }

const FLOOR_KEYS = new Set(["t", "who", "quiet", "since", "by", "at"]);
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
/** Every Mini takes a floor whose person has a name up to this long. A person can have a longer one, and may be given the floor too. */
const NAME_MAX = 80;
const isWho = (x: unknown): x is Person => isRecord(x) && Object.keys(x).length === 2 && isText(x.id, 128) && isText(x.name, NAME_MAX);

/** Why a value cannot be stored as the floor; null when it can. The person who wrote it is checked in model.ts. */
export function floorProblem(x: Record<string, unknown>): string | null {
  if (Object.keys(x).some((k) => !FLOOR_KEYS.has(k))) return "The floor cannot be read.";
  if (x.who !== null && !isWho(x.who)) return "The floor does not say who has it.";
  if (typeof x.quiet !== "boolean") return "Say whether the room is quiet.";
  if (typeof x.since !== "number" || !Number.isSafeInteger(x.since) || x.since < 0) return "The floor's time cannot be read.";
  return null;
}

/** The session's floor, read from its room: null when there is none. */
export function floorOf(entries: Iterable<Entry<Item>>): Floor | null {
  for (const e of entries) if (e.id === FLOOR_ID && e.value.t === "floor") return inRoomTime(e.value, e.at);
  return null;
}

/** The floor given to `who` by `by`. */
export function giving(who: Person, quiet: boolean, by: Person, now: number): Floor {
  return { t: "floor", who: { id: who.id, name: cut(who.name, NAME_MAX) }, quiet, since: now, by, at: now };
}

/** The floor handed back, by the host or by the person who had it. */
export function handedBack(was: Floor | null, by: Person, now: number): Floor {
  return { t: "floor", who: null, quiet: was?.quiet ?? true, since: now, by, at: now };
}

/** Who has the floor now: only a floor given by whoever hosts counts, so a floor left by a former host does not linger. */
export function floorHolder(floor: Floor | null, hostId: string | null | undefined): Person | null {
  return floor?.who && hostId && floor.by.id === hostId ? floor.who : null;
}

/** First names read better in a banner: "Ben Ade" is "Ben". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || "Someone";
}

/** How long someone has had the floor: "0:45", "3:05", "1:02:10". */
export function heldFor(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** What the banner says: to the person who has the floor, and to everyone else. */
export function floorText(who: Person, mine: boolean): string {
  return mine ? "You have the floor" : `${firstName(who.name)} has the floor`;
}

/** What the room hears when the floor changes hands. */
export function floorSaid(who: Person | null, mine: boolean, was: Person | null): string {
  if (who) return mine ? "You have the floor." : `${firstName(who.name)} has the floor.`;
  return was ? `${firstName(was.name)} handed the floor back.` : "";
}

/** The saved-up reactions let go for someone, in a few words: "9 reactions for Ben". */
export function savedText(count: number, who: Person, mine: boolean): string {
  const n = count === 1 ? "1 reaction" : `${count} reactions`;
  return `${n} for ${mine ? "you" : firstName(who.name)}`;
}

/** Saved-up reactions by kind, most first, at most `max` kinds. */
export function savedKinds<K extends string>(saved: ReadonlyMap<K, number>, max = 4): [K, number][] {
  return [...saved].sort((a, b) => b[1] - a[1]).slice(0, max);
}
