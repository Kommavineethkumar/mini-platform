// Playful sessions (Labs, `labsPlay`, off by default): a session that feels like people are in it together.
//
// From "Apps made together", the live-building prototype Vinny keeps for Mini: waves that get waved back, reactions that
// fly up with a little drift, a word said beside someone's pointer. What is Mini's own here:
//   - a reaction rises from the card the person is on, not from a corner of the screen, so you can see what it is about;
//   - each of the five reactions moves in its own way (a nod, a clap, a slow warm float, a wobble, a pause and a tilt),
//     and pressing the same one again counts up on the mark in the air ("×3") instead of piling marks up;
//   - when three people (or everyone, in a pair) send the same reaction within a breath, the marks become one Chorus;
//   - a wave goes to one person or to everyone, and a person who has just come in can be waved hello in one press.
//     A wave that answers yours is a high five ("You and Ben high-fived") and offers nothing more, so two people never
//     wave in a loop.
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
  if (back) return { text: fiveText(name), back: true };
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

// ---------------------------------------------------------------- high fives

/** A wave back that answers mine reads as a high five: "You and Ben high-fived". */
export function fiveText(name: string): string {
  return `You and ${name.trim() || "someone"} high-fived`;
}

// ---------------------------------------------------------------- saying something at a card

/** What this window shares under SAY_KEY: a short note at a card, or that I am writing one. */
export const SAY_KEY = "creative.say";
/** How long a note stays up once it is said. */
export const SAY_MS = 7000;
/** How long "writing…" dots stay up after the last key, in case the writer walks away mid-word. */
export const TYPING_MS = 8000;
/** The longest note, in characters. */
export const SAY_MAX = 80;

/** A note at a card (`card` null: at the board), or, with `text` null, dots that say I am writing one. */
export interface Say { text: string | null; card: string | null; at: number }

/** A note as it may be shown: one line, no control characters, at most SAY_MAX characters. Empty when nothing is left. */
export function cleanSay(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
  const one = text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim();
  return [...one].slice(0, SAY_MAX).join("");
}

/** A peer's note, when their presence carries a well-formed one. */
export function sayOf(live: Readonly<Record<string, unknown>> | null | undefined): Say | null {
  const s = live?.[SAY_KEY];
  if (!s || typeof s !== "object") return null;
  const { text, card, at } = s as { text?: unknown; card?: unknown; at?: unknown };
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  if (!(card === null || (typeof card === "string" && card.length > 0 && card.length <= 256))) return null;
  if (text === null) return { text: null, card, at };
  if (typeof text !== "string") return null;
  const t = cleanSay(text);
  return t ? { text: t, card, at } : null;
}

// ---------------------------------------------------------------- group moments

/** Card counts the board celebrates when it reaches them. */
export const MOMENT_COUNTS = [10, 25, 50, 100] as const;
/** How long a moment's line stays up. */
export const MOMENT_MS = 3600;

/** What the board knows that moments are made of. */
export interface MomentFacts {
  cards: number;
  /** Who here has written a card, and who here has voted, by person id. */
  wrote: ReadonlySet<string>;
  voted: ReadonlySet<string>;
  /** The people here now, by id, me included. */
  here: readonly string[];
  /** While votes are hidden, "everyone has voted" is not said. */
  veiled: boolean;
}
/** A moment: a stable id, its words, and the small mark before them (✦ when not given). */
export interface Moment { id: string; text: string; mark?: string }

/** The moments true of the board now, biggest news first. Each has a stable id, so it is celebrated once. */
export function momentsOf(f: MomentFacts): Moment[] {
  const out: Moment[] = [];
  const n = f.here.length;
  if (n >= 2 && f.here.every((id) => f.voted.has(id)) && !f.veiled) out.push({ id: "everyone-voted", text: n === 2 ? "You've both voted" : `Everyone's voted: all ${n} of you` });
  if (n >= 2 && f.here.every((id) => f.wrote.has(id))) out.push({ id: "everyone-wrote", text: n === 2 ? "You've both added a card" : `Everyone's in: all ${n} of you have added a card` });
  for (let i = MOMENT_COUNTS.length - 1; i >= 0; i--) {
    const c = MOMENT_COUNTS[i] as number;
    if (f.cards >= c) { out.push({ id: `cards-${c}`, text: `${c} cards on the board` }); break; }
  }
  return out;
}
