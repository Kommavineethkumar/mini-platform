// Session looks (Labs): whoever runs a Creative session can give it a look of its own, and everyone in it sees the room change.
// The idea comes from the five design revamps of Vinny's "Apps made together" prototype (midnight studio, gazette, sticker
// board, bubble float, ascii aurora). Nothing is copied. What is Mini's own:
// - a look is a room's mood, not a person's theme: it is one entry of the session, picked by whoever runs it, seen by all;
// - every look is built from Mini's own tokens (looks.css), so each one has a light and a dark version for free, text stays
//   in Mini's tested inks, and More contrast or forced colours put the plain look back;
// - changing the look is a moment: the new look sweeps across the board from where it was picked, and introduces itself in
//   its own voice for a second (a masthead drops in, a sticker slaps on, a bubble floats up), then gets out of the way;
// - the Aurora look keeps a slow field of glyphs behind the board, made from the session itself (asciiField, below).
// Anyone with the lab off sees the plain look; the entry stays in the session for when they turn it on.
import type { Entry, Item, Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const LOOKS_SETTING = "labsLooks";
/** The lab is on only when the setting is exactly `true`. */
export function looksLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[LOOKS_SETTING] === true;
}

/** The one place in a session that holds its look. */
export const LOOK_ID = "look";

/** The looks, in the order the picker shows them. "plain" is Creative as it always is. */
export const LOOKS = ["plain", "studio", "paper", "stickers", "bubbles", "aurora"] as const;
export type LookId = (typeof LOOKS)[number];
export const isLookId = (x: unknown): x is LookId => typeof x === "string" && (LOOKS as readonly string[]).includes(x);

/** Each look's name, in plain words that survive translation. */
export const LOOK_NAME: Record<LookId, string> = {
  plain: "Plain",
  studio: "Night studio",
  paper: "Newspaper",
  stickers: "Sticker board",
  bubbles: "Bubbles",
  aurora: "Aurora",
};

/** What each look is like, in one line for the picker. */
export const LOOK_HINT: Record<LookId, string> = {
  plain: "Creative as usual: calm and clear.",
  studio: "Lights down, with soft glows. Good for a long evening session.",
  paper: "Ink on ruled paper, with headlines. Good for reviews and decisions.",
  stickers: "Thick outlines and bright cards. Good for a playful brainstorm.",
  bubbles: "Frosted glass on a pastel sky. Good for a light, friendly check-in.",
  aurora: "Glowing edges over a slow field of letters. Good for a build session.",
};

/** Looks that always sit on a dark stage, whatever Mini's appearance is: the room dims for everyone. */
export const DARK_LOOKS: ReadonlySet<LookId> = new Set<LookId>(["studio"]);

/** A session's look: which one, who picked it and when. */
export interface SessionLook { t: "look"; look: LookId; by: Person; at: number }

const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

/** Why a value cannot be stored as a look; null when it can. Only its own keys: nothing else rides along. The person is
 *  checked by `itemProblem`, as for every item. */
export function lookProblem(x: Record<string, unknown>): string | null {
  if (Object.keys(x).some((k) => k !== "t" && k !== "look" && k !== "by" && k !== "at")) return "The session's look cannot be read.";
  if (!isLookId(x.look)) return "Choose one of the session looks.";
  return isTime(x.at) ? null : "The session's look cannot be read.";
}

/** The session's look, read from its room: null when there is none or it cannot be read. */
export function lookOf(entries: Iterable<Entry<Item>>): SessionLook | null {
  for (const e of entries) {
    if (e.id !== LOOK_ID) continue;
    const v = e.value as unknown as Record<string, unknown>;
    return v.t === "look" && lookProblem(v) === null ? (e.value as unknown as SessionLook) : null;
  }
  return null;
}

/** A new look, picked now. */
export const newLook = (look: LookId, by: Person, now: number): SessionLook => ({ t: "look", look, by, at: now });

/** What the session hears when the look changes: once, in words, for a screen reader. */
export function lookSaid(look: LookId, by: Person, me: string): string {
  const who = by.id === me ? "You" : by.name;
  return look === "plain" ? `${who} put the session back to its plain look.` : `${who} gave the session the ${LOOK_NAME[look]} look.`;
}

/** The line under a look's name while it introduces itself. */
export function lookByline(by: Person, me: string): string {
  return by.id === me ? "You picked this look" : `${by.name} picked this look`;
}

// ---------------------------------------------------------------- the Aurora field

/** The glyphs of the field, from empty to full. */
export const FIELD_GLYPHS = " .:-=+*x#";

/** A small, steady hash: the same seed always gives the same field, on every screen in the room. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/**
 * The Aurora look's field of glyphs: `rows` lines of `cols` characters, a few slow waves whose phase comes from the session,
 * so each session's field is its own and every person in it sees the same one. `fill` (0 to 1) lifts the whole field: the
 * busier the board, the brighter the sky. Pure, so the screen and the tests share it.
 */
export function asciiField(seed: string, cols: number, rows: number, fill = 0): string {
  const h = hash(seed);
  const a = ((h & 0xff) / 255) * Math.PI * 2;
  const b = (((h >>> 8) & 0xff) / 255) * Math.PI * 2;
  const k = 0.12 + (((h >>> 16) & 0xff) / 255) * 0.1;
  const lift = Math.max(0, Math.min(1, fill)) * 0.25;
  const top = FIELD_GLYPHS.length - 1;
  const lines: string[] = [];
  for (let y = 0; y < rows; y++) {
    let line = "";
    for (let x = 0; x < cols; x++) {
      // Two crossing waves, strongest towards the foot of the field, like a sky lit from the horizon.
      const wave = Math.sin(x * k + a + Math.sin(y * 0.35 + b) * 1.6) * 0.5 + 0.5;
      const depth = rows <= 1 ? 1 : y / (rows - 1);
      const v = Math.max(0, Math.min(1, wave * (0.25 + depth * 0.75) + lift - 0.15));
      line += FIELD_GLYPHS[Math.round(v * top)];
    }
    lines.push(line);
  }
  return lines.join("\n");
}
