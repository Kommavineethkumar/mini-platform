// Faces (Labs): who is in a Creative session, made obvious and a little delightful.
//
// From an old Mini prototype, "Apps made together", whose people wore two-tone tonal avatars with a small status sticker
// and said what they were doing ("In Offsite Planner", "Away · back 3pm"). In Mini a person's face is a pebble: a soft,
// lit stone in their presence colour, with a silhouette of its own for each of the eight presence colours (round, egg,
// bean, leaf …), so two people are told apart by shape as well as colour, the same rule as the kit's shape glyphs, which
// ride on each pebble as a small sticker. The colour then follows the person: the cards they wrote carry a wash of it and
// a small pebble on their by-line, and the people row greets a newcomer with a ripple and a "Ben is here" tag that points
// at them. Everything is drawn from presence the room already shares; nothing new is sent in this first step.
//
// Off by default: Creative's own `labsFaces` setting, also in Settings › Labs.
import { peerHue } from "@mini/kit";
import { hashOf } from "./lightUp";

/** The app setting that turns Faces on. */
export const FACES_SETTING = "labsFaces";

/** Whether Creative's settings turn Faces on: only an explicit `true` does. */
export const facesLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>)[FACES_SETTING] === true;

/** How long a "Ben is here" tag stays under the people row. */
export const HELLO_MS = 2800;
/** How long a pebble takes to roll away when its person leaves (the CSS uses the same length, from the kit's tokens). */
export const FACE_LEAVE_MS = 480;

/**
 * The presence colour of a card's writer: the one they have here now, or, when they are not here, a steady colour of
 * their own from their name, the same one their vote stickers use (lightUp.ts), so a person keeps one colour everywhere
 * on the board.
 */
export function writerHue(name: string | undefined, hues: ReadonlyMap<string, number>): number | undefined {
  const n = name?.trim();
  if (!n) return undefined;
  return hues.get(n) ?? peerHue(hashOf(n));
}

/** "Ben is here", "Ben and Cleo are here", "Ben, Cleo and Dev are here", "Ben and 3 others are here". */
export function helloLine(names: readonly string[]): string {
  const list = names.map((n) => n.trim()).filter(Boolean);
  if (!list.length) return "";
  if (list.length === 1) return `${list[0]} is here`;
  if (list.length <= 3) return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]} are here`;
  return `${list[0]} and ${list.length - 1} others are here`;
}

/** A tag under the people row: who just arrived, or (`back`) who just came back from being away (away.ts). */
export interface Hello { names: string[]; hue: number; since: number; back?: boolean }

/**
 * The greeting under the people row, folded with the people who just arrived. Someone arriving while a greeting is still
 * up joins it (and keeps it up a little longer); the greeting takes the colour of the first person it names. Names are
 * kept once each, in the order people came. Arrivals and people coming back (`back`) are told apart: one does not fold into
 * the other, the newer simply takes the place of the older.
 */
export function addHello(prev: Hello | null, arrived: readonly { name: string; hue: number }[], now: number, hold = HELLO_MS, back = false): Hello | null {
  const fresh = arrived.filter((a) => a.name.trim());
  const first = fresh[0];
  if (!first) return prev && now - prev.since < hold ? prev : null;
  const live = prev && now - prev.since < hold && !!prev.back === back ? prev : null;
  const names = [...(live?.names ?? [])];
  for (const a of fresh) if (!names.includes(a.name.trim())) names.push(a.name.trim());
  return back ? { names, hue: live?.hue ?? peerHue(first.hue), since: now, back } : { names, hue: live?.hue ?? peerHue(first.hue), since: now };
}

/** What a face card says about a person beyond their name: whether they host, and the card they are looking at. */
export interface FaceInfo { host?: boolean; looking?: string | null }

/**
 * The face card's line for a person: "Away for 3 min" while they are away (away.ts says how long), "Looking at “Dark
 * mode”" when they are on a card, and "Looking around" otherwise.
 */
export function faceLine(info: FaceInfo | null | undefined, away: string | null): string {
  if (away) return away.charAt(0).toUpperCase() + away.slice(1);
  const looking = info?.looking?.trim();
  return looking ? `Looking at \u201c${looking}\u201d` : "Looking around";
}
