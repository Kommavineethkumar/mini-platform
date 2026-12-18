// Session helper (Labs; helper.ts): what the helper keeps in a session's room, and how it is read. Kept apart from helper.ts
// so the model can check these items without importing the helper's words (helper.ts imports the model).
import type { Person } from "./model";

// ---------------------------------------------------------------- what the session holds

/** The one place in a session that says the helper is in it. Deleting it sends the helper away. */
export const HELPER_ID = "helper";
/** Riding along (it speaks when the room goes quiet and when a part of the session ends), or only when asked. */
export const HELPER_MODES = ["along", "asked"] as const;
export type HelperMode = (typeof HELPER_MODES)[number];
/** The helper in a session: how it takes part, who invited it or last changed how, and when. */
export interface HelperIn { t: "helper"; mode: HelperMode; by: Person; at: number }

/** What a note of the helper's is: cards that look alike, where things stand, the other side of a card, or a prompt. */
export const NOTE_KINDS = ["groups", "sum", "other", "prompt"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
/** Why the helper spoke: a person asked, the room went quiet, or a part of the session ended. */
export const NOTE_WHY = ["asked", "quiet", "phase"] as const;
export type NoteWhy = (typeof NOTE_WHY)[number];
/** Cards that look alike, in one lane: the theme's name and the cards, the first one being the one to stack onto. */
export interface NoteGroup { name: string; lane: string; cards: string[] }
/**
 * One note of the helper's, kept in the session so everyone reads the same words. `by` is the person whose press or screen
 * it came from (the helper has no account of its own); the note is the helper's, and says so. `card` is the card a note
 * about one card is about; `groups` are the cards a groups note found.
 */
export interface HelperNote {
  t: "helpnote"; kind: NoteKind; why: NoteWhy; text: string; by: Person; at: number;
  card?: string; groups?: NoteGroup[]; asks?: string[];
}
/** Notes live under ids that start with this. */
export const NOTE_PREFIX = "hn:";
/** A note a person asked for: one id per press. */
export const askedNoteId = (at: number, person: string): string => `${NOTE_PREFIX}${at.toString(36)}:${person}`;
/** A note the room's quiet or a part's end brought: the same id on every screen that sees it, so it is written once. */
export const eventNoteId = (why: Exclude<NoteWhy, "asked">, key: string): string => `${NOTE_PREFIX}${why}:${key}`;

export const NOTE_LIMITS = { text: 400, groups: 6, cards: 24, name: 40, asks: 4, ask: 200, id: 256, notes: 40 } as const;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const only = (x: Record<string, unknown>, keys: readonly string[]) => Object.keys(x).every((k) => keys.includes(k));

/** Why a value cannot be stored as the helper's place in a session; null when it can. (`by` and `at` are checked by the
 *  model, as for every item a person writes.) */
export function helperProblem(x: Record<string, unknown>): string | null {
  if (!only(x, ["t", "mode", "by", "at"])) return "The session helper cannot be read.";
  return (HELPER_MODES as readonly unknown[]).includes(x.mode) ? null : "Choose how the session helper takes part.";
}

/** Why a value cannot be stored as one of the helper's notes; null when it can. Strict: nothing else rides along. */
export function noteProblem(x: Record<string, unknown>): string | null {
  const bad = "The session helper's note cannot be read.";
  if (!only(x, ["t", "kind", "why", "text", "by", "at", "card", "groups", "asks"])) return bad;
  if (!(NOTE_KINDS as readonly unknown[]).includes(x.kind) || !(NOTE_WHY as readonly unknown[]).includes(x.why)) return bad;
  if (!isText(x.text, NOTE_LIMITS.text)) return bad;
  if (x.card !== undefined && !isText(x.card, NOTE_LIMITS.id)) return bad;
  if (x.asks !== undefined && !(Array.isArray(x.asks) && x.asks.length <= NOTE_LIMITS.asks && x.asks.every((a) => isText(a, NOTE_LIMITS.ask)))) return bad;
  if (x.groups !== undefined) {
    if (!Array.isArray(x.groups) || x.groups.length > NOTE_LIMITS.groups) return bad;
    for (const g of x.groups) {
      if (!isRecord(g) || !only(g, ["name", "lane", "cards"]) || !isText(g.name, NOTE_LIMITS.name) || !isText(g.lane, 64)) return bad;
      if (!Array.isArray(g.cards) || g.cards.length < 2 || g.cards.length > NOTE_LIMITS.cards || !g.cards.every((c) => isText(c, NOTE_LIMITS.id))) return bad;
    }
  }
  return null;
}

