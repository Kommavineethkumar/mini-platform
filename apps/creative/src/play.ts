// Playful sessions (Labs, `labsPlay`, off by default): a session that feels like people are in it together.
//
// From "Apps made together", the live-building prototype Vinny keeps for Mini: waves that get waved back, reactions that
// fly up with a little drift, a word said beside someone's pointer. What is Mini's own here:
//   - a reaction rises from the card the person is on, not from a corner of the screen, so you can see what it is about;
//   - each of the five reactions moves in its own way (a nod, a clap, a slow warm float, a wobble, a pause and a tilt),
//     and pressing the same one again counts up on the mark in the air ("×3") instead of piling marks up;
//   - when three people (or everyone, in a pair) send the same reaction within a breath, the marks become one Chorus;
//   - a wave goes to one person or to everyone, and a person who has just come in can be waved hello in one press.
//     A wave that answers yours says "waved back" and offers nothing more, so two people never wave in a loop.
// Nothing here is stored. Waves travel in presence under PLAY_KEY and are gone when the wave is; the session's own
// reactions are the SDK live layer's. It stays calm: never more than a few marks, nothing takes the keyboard, and under
// reduced motion the marks keep still and say what happened in a line.
import type { LiveReactionLike } from "@mini/kit";

/** Creative's own Labs switch, in its manifest (default off). */
export const PLAY_SETTING = "labsPlay";
/** The lab is on only when the setting is exactly `true`. */
export function playLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[PLAY_SETTING] === true;
}

/** The key, inside presence `live`, under which this window shares its playful signals. */
export const PLAY_KEY = "creative.play";

// ---------------------------------------------------------------- reactions in the air

/** How long one mark floats. A combo starts it again. */
export const FLOAT_MS = 1800;
/** The most marks in the air at once; the oldest goes first. */
export const FLOAT_MAX = 6;
/** The same person sending the same reaction within this long counts up on the mark already in the air. */
export const COMBO_MS = 1600;
/** The most a combo counts to on screen. */
export const COMBO_MAX = 9;

/** "×3": what a mark in the air says once the same person has sent it again. Nothing for a single one. */
export function comboText(n: number): string {
  return n <= 1 ? "" : `×${Math.min(n, COMBO_MAX)}`;
}

/** A small sideways drift for each person, the same every time, so two people's marks part a little as they rise. */
export function driftOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return ((h % 5) - 2) * 10;
}

// ---------------------------------------------------------------- the chorus

/** Reactions heard within this long of each other can sing together. */
export const CHORUS_MS = 2500;
/** A chorus needs this many different people, or everyone here when fewer are here (but never one person alone). */
export const CHORUS_MIN = 3;
/** After a chorus of one kind, that kind waits this long before it can make another. */
export const CHORUS_REST_MS = 6000;
/** How long a chorus stays on screen. */
export const CHORUS_MS_SHOWN = 2600;

/** One reaction as this window heard it: who, which, and when it arrived here (this window's clock). */
export interface Heard { id: string; kind: LiveReactionLike; at: number }
export interface Chorus { kind: LiveReactionLike; ids: string[] }

/** How many different people make a chorus when `here` people are in the session. Null when nobody could. */
export function chorusNeed(here: number): number | null {
  if (here < 2) return null;
  return Math.min(CHORUS_MIN, here);
}

/**
 * The chorus the reactions heard up to `now` make, if they make one: the kind that the most recently heard reaction
 * belongs to, sent by at least `chorusNeed(here)` different people within CHORUS_MS. `resting` lists kinds that sang a
 * moment ago and may not yet sing again. The people come in the order they joined in.
 */
export function chorusOf(heard: readonly Heard[], now: number, here: number, resting: ReadonlySet<LiveReactionLike> = new Set()): Chorus | null {
  const need = chorusNeed(here);
  if (need === null) return null;
  const recent = heard.filter((h) => now - h.at <= CHORUS_MS && h.at <= now);
  const last = recent[recent.length - 1];
  if (!last || resting.has(last.kind)) return null;
  const ids: string[] = [];
  for (const h of recent) if (h.kind === last.kind && !ids.includes(h.id)) ids.push(h.id);
  return ids.length >= need ? { kind: last.kind, ids } : null;
}

/** What a chorus says, on screen and to a screen reader: "Chorus: 4 people, Applause". */
export function chorusText(c: Chorus, label: string): string {
  return `Chorus: ${c.ids.length} people, ${label}`;
}

// ---------------------------------------------------------------- waves

/** How long a wave stays up, for the person waving and for the people it reaches. */
export const WAVE_MS = 6000;
/** A wave to someone who waved at me within this long answers theirs: it "waved back". */
export const BACK_MS = 20_000;
/** A person who comes in after I have been here this long is someone I can wave hello to. Before it, they were here already. */
export const SETTLE_MS = 3000;
/** The most notes in the tray at once. */
export const TRAY_MAX = 3;

/** A wave as it travels: to one person (their id), or to everyone (`null`). `at` only tells one wave from the next. */
export interface Wave { to: string | null; at: number }

/** What this window shares under PLAY_KEY. */
export interface PlaySignal { wave?: Wave }

/** A peer's wave, when their presence carries a well-formed one. */
export function waveOf(live: Readonly<Record<string, unknown>> | null | undefined): Wave | null {
  const play = live?.[PLAY_KEY];
  if (!play || typeof play !== "object") return null;
  const w = (play as { wave?: unknown }).wave;
  if (!w || typeof w !== "object") return null;
  const { to, at } = w as { to?: unknown; at?: unknown };
  if (!(to === null || (typeof to === "string" && to.length > 0 && to.length <= 256))) return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  return { to, at };
}

/** How a wave reads to me, or null when it is not for me (it went to someone else). */
export type WaveSaid = { text: string; back: boolean } | null;

/**
 * The words for a wave `from` someone, `to` me or everyone. `mineTo` is when I last waved at that person or at
 * everyone, or null; a wave to me soon after mine answers it.
 */
export function waveSaid(from: string, wave: Wave, me: string, now: number, mineAt: number | null): WaveSaid {
  const name = from.trim() || "Someone";
  if (wave.to !== null && wave.to !== me) return null;
  const back = mineAt !== null && now - mineAt <= BACK_MS && now >= mineAt;
  if (back) return { text: `${name} waved back`, back: true };
  return { text: wave.to === null ? `${name} waved at everyone` : `${name} waved at you`, back: false };
}

/** What I see when I wave: "You waved at everyone", "You waved at Ben". */
export function wavedText(toName: string | null): string {
  return toName === null ? "You waved at everyone" : `You waved at ${toName.trim() || "them"}`;
}

/** What I see when someone comes in: "Asha is here". */
export function hereText(name: string): string {
  return `${name.trim() || "Someone"} is here`;
}
