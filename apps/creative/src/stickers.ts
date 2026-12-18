// Stickers and stamps (Labs): small marks people put on a card that stay there, apart from votes and reactions. A reaction
// is a quick feeling that counts up on a pill; a sticker is a thing on the card itself, where the person put it, the way a
// sticker sits on a paper note: a star, a heart, a question, and two rubber stamps, "Ship it" and "Later".
//
// What is Mini's own: the set is drawn for Mini (Stickers.tsx), not taken from any sticker pack; a sticker lands where it
// was pressed, at its own small tilt, so a well-loved card slowly gathers a little collage; the two stamps say something the
// board can use (what to ship, what to park), not only a mood; and a sticker that someone else puts on arrives with the same
// stamp, with their name on it for a moment, so the room feels it land.
//
// Everything here is pure: the screen and the tests share it. One entry per person, card and kind, so two people stamping at
// once never collide, putting the same sticker on again moves yours, and taking it off is deleting the entry.
import type { Entry, Item, Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const STICKERS_SETTING = "labsStickers";
/** The lab is on only when the setting is exactly `true`. */
export function stickersLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[STICKERS_SETTING] === true;
}

/** The set, in the order the sheet offers it: three die-cut stickers, then the two rubber stamps. */
export const STICKERS = ["star", "heart", "question", "ship", "later"] as const;
export type StickerKind = (typeof STICKERS)[number];
export const isStickerKind = (x: unknown): x is StickerKind => typeof x === "string" && (STICKERS as readonly string[]).includes(x);
/** What each one is called, in words: on its button, in the menu and when someone points at it. */
export const STICKER_NAME: Record<StickerKind, string> = { star: "Star", heart: "Heart", question: "Question", ship: "Ship it", later: "Later" };
/** The stamps are inked onto the card; the others are stuck on. They land, sit and come off differently. */
export const isStamp = (k: StickerKind): boolean => k === "ship" || k === "later";
/** The words a stamp prints. A stamp is read as a word, so it stays a word. */
export const STAMP_WORDS: Partial<Record<StickerKind, string>> = { ship: "Ship it", later: "Later" };

/** One sticker on a card: where it sits (a share of the card's width and height, from its top left), at what tilt. */
export interface Sticker { t: "sticker"; card: string; kind: StickerKind; x: number; y: number; tilt: number; by: Person; at: number }
export const STICKER_PREFIX = "k:";
export const stickerId = (card: string, person: string, kind: StickerKind): string => `${STICKER_PREFIX}${card}:${person}:${kind}`;
/** How far a sticker may lean either way, in degrees. */
export const MAX_TILT = 30;
/** How many stickers a card shows before the rest are counted ("+3"): a collage, not a wall. */
export const SHOWN = 6;

const KEYS = new Set(["t", "card", "kind", "x", "y", "tilt", "by", "at"]);
const share = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1;

/** Why a value cannot be stored as a sticker; null when it can. `by` and `at` are checked by itemProblem first. */
export function stickerProblem(x: Record<string, unknown>): string | null {
  if (Object.keys(x).some((k) => !KEYS.has(k))) return "The sticker cannot be read.";
  if (typeof x.card !== "string" || x.card.trim() === "" || x.card.length > 256) return "The sticker does not say which card it is on.";
  if (!isStickerKind(x.kind)) return "Choose one of the stickers.";
  if (!share(x.x) || !share(x.y)) return "The sticker does not say where it sits on the card.";
  if (typeof x.tilt !== "number" || !Number.isInteger(x.tilt) || Math.abs(x.tilt) > MAX_TILT) return "The sticker's tilt cannot be read.";
  return null;
}

/** A small, steady number from words: the same card, person and kind always land the same way on every screen. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
/** Keeps a spot inside the card, so a sticker pressed on the very edge still shows whole enough to read. */
export const clampSpot = (n: number): number => round3(Math.min(0.94, Math.max(0.06, Number.isFinite(n) ? n : 0.5)));

/**
 * Where a sticker sits when it was put on from the menu rather than pressed onto a spot: stickers gather round the top right
 * corner, like ones slapped on a note in passing; stamps sit lower and across, like a stamp pressed on a form. Each tilts its
 * own way, a stamp always a little to the left.
 */
export function spotFor(card: string, person: string, kind: StickerKind): { x: number; y: number; tilt: number } {
  const h = hash(`${card}\u0001${person}\u0001${kind}`);
  const a = (h & 0xff) / 255, b = ((h >>> 8) & 0xff) / 255, c = ((h >>> 16) & 0xff) / 255;
  if (isStamp(kind)) return { x: round3(0.52 + a * 0.3), y: round3(0.42 + b * 0.3), tilt: -4 - Math.round(c * 10) };
  return { x: round3(0.66 + a * 0.28), y: round3(0.06 + b * 0.32), tilt: Math.round((c - 0.5) * 2 * 22) };
}

/** The tilt a sticker pressed onto a spot gets: its kind's own lean, nudged by where it landed, so a row of them is not uniform. */
export function tiltAt(kind: StickerKind, x: number, y: number, person: string): number {
  const base = spotFor(`${round3(x)}:${round3(y)}`, person, kind).tilt;
  return Math.max(-MAX_TILT, Math.min(MAX_TILT, base));
}

/** A new sticker to store: on a spot that was pressed, or in its own place when none was. */
export function newSticker(card: string, kind: StickerKind, by: Person, now: number, at?: { x: number; y: number }): Sticker {
  if (at) {
    const x = clampSpot(at.x), y = clampSpot(at.y);
    return { t: "sticker", card, kind, x, y, tilt: tiltAt(kind, x, y, by.id), by, at: now };
  }
  return { t: "sticker", card, kind, ...spotFor(card, by.id, kind), by, at: now };
}

/** One sticker as a card draws it. */
export interface StickerView { id: string; kind: StickerKind; x: number; y: number; tilt: number; by: Person; at: number; mine: boolean }

const sameView = (a: StickerView, b: StickerView) =>
  a.id === b.id && a.kind === b.kind && a.x === b.x && a.y === b.y && a.tilt === b.tilt && a.mine === b.mine && a.by.name === b.by.name && a.at === b.at;

/**
 * Each card's stickers, oldest first so a newer one sits on top of an older one, as on paper. A card whose stickers did not
 * change keeps the very list it had in `prev`, so it does not draw again. Only stickers stored under their own id count, so
 * one person can never hold two of one kind on a card.
 */
export function stickersOf(entries: Iterable<Entry<Item>>, me: string, prev?: ReadonlyMap<string, readonly StickerView[]>): Map<string, readonly StickerView[]> {
  const by = new Map<string, StickerView[]>();
  for (const e of entries) {
    const v = e.value as Item | Sticker;
    if (v.t !== "sticker" || e.id !== stickerId(v.card, v.by.id, v.kind)) continue;
    const list = by.get(v.card) ?? [];
    list.push({ id: e.id, kind: v.kind, x: v.x, y: v.y, tilt: v.tilt, by: v.by, at: v.at, mine: v.by.id === me });
    by.set(v.card, list);
  }
  const out = new Map<string, readonly StickerView[]>();
  for (const [card, list] of by) {
    list.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
    const old = prev?.get(card);
    out.set(card, old && old.length === list.length && old.every((o, i) => { const n = list[i]; return n !== undefined && sameView(o, n); }) ? old : list);
  }
  return out;
}

/** "Star from Asha", "Ship it from you": one sticker, in words. */
export const stickerFrom = (s: Pick<StickerView, "kind" | "by" | "mine">): string => `${STICKER_NAME[s.kind]} from ${s.mine ? "you" : s.by.name}`;

/** The card's stickers in one line for a screen reader: "Stickers: Star from Asha, Ship it from you". Empty when none. */
export function stickersText(list: readonly StickerView[]): string {
  return list.length === 0 ? "" : `Stickers: ${list.map(stickerFrom).join(", ")}`;
}

/** What the person has put on this card, by kind. */
export const mineOn = (list: readonly StickerView[] | undefined): ReadonlySet<StickerKind> =>
  new Set((list ?? []).filter((s) => s.mine).map((s) => s.kind));

/** A peer's colour slot (the kit's --peer-0 to --peer-7), steady for a person on every screen. */
export const peerSlot = (person: string): number => hash(person) % 8;

/** The line the status says after a sticker went on or came off. */
export const putText = (kind: StickerKind, card: string): string => `${isStamp(kind) ? "Stamped" : "Put"} ${STICKER_NAME[kind]} on ${card}`;
export const peelText = (kind: StickerKind, card: string): string => `Took ${STICKER_NAME[kind]} off ${card}`;

/** The cards stamped Ship it and Later, for the copied summary: two short lists, or nothing when no card has a stamp. */
export function stampsText(stickers: ReadonlyMap<string, readonly StickerView[]>, textOf: (card: string) => string | undefined): string {
  const lists: Record<"ship" | "later", string[]> = { ship: [], later: [] };
  for (const [card, list] of stickers) {
    const text = textOf(card);
    if (text === undefined) continue;
    for (const k of ["ship", "later"] as const) if (list.some((s) => s.kind === k)) lists[k].push(text.replace(/\s+/g, " ").trim());
  }
  const part = (k: "ship" | "later", title: string) => lists[k].length ? `\n### ${title}\n\n${lists[k].map((t) => `- ${t}`).join("\n")}\n` : "";
  const body = part("ship", "Stamped Ship it") + part("later", "Stamped Later");
  return body ? `\n## Stamps\n${body}` : "";
}
