// A card's details: longer notes, a checklist whose progress shows on the card, and a cover colour. Here is what they say, worked out
// from the room; what the room holds is detailItems.ts, how several people write one note is sharedWords.ts, and the screen is
// CardDetails.tsx. Pure.
//
// They go where the card goes: Delete and its Undo (model.ts `goesWith`), the shelf of removed cards (history.ts), a copy in another
// session (copyCards.ts), the recap and everything made from it (`detailLines` in recapOrder.ts), the report, a task or a note made
// from the card, and the search. Who wrote them is in none of those.
import { coverId, DETAIL_LIMITS, detailProblem, notesId, stepId, stepKey, type CardStep, type Cover, type DetailItem } from "./detailItems";
import type { Entry, Item, Person } from "./model";

export * from "./detailItems";

export interface StepView { id: string; text: string; done: boolean; pos: number; by?: string; value: CardStep }
export interface CardDetail {
  notes: string;
  /** Who wrote in the notes last, and when. */
  notesBy?: string; notesAt?: number;
  steps: readonly StepView[]; done: number;
  cover: Cover | null;
}
export type Details = ReadonlyMap<string, CardDetail>;
export const NO_DETAIL: CardDetail = { notes: "", steps: [], done: 0, cover: null };
export const NO_DETAILS: Details = new Map();

export const COVER_NAME: Record<Cover, string> = { orange: "Orange", blue: "Blue", green: "Green", pink: "Pink", amber: "Gold", teal: "Teal", violet: "Violet", red: "Red" };

const byPlace = (a: StepView, b: StepView): number => a.pos - b.pos || a.value.at - b.value.at || (a.id < b.id ? -1 : 1);

/** Each card's details, for the cards that are there and have any. `last`: handed back whole, or card by card, where nothing changed, so
 *  a vote redraws none of it. */
export function detailsOf(entries: Iterable<Entry<Item>>, last: Details = NO_DETAILS): Details {
  const cards = new Set<string>(), found: { id: string; value: DetailItem }[] = [];
  for (const { id, value } of entries) {
    if (value.t === "card") cards.add(id);
    else if (value.t === "detail" && detailProblem(value as unknown as Record<string, unknown>) === null) found.push({ id, value });
  }
  if (found.length === 0) return last.size === 0 ? last : NO_DETAILS;
  const out = new Map<string, { -readonly [K in keyof CardDetail]: CardDetail[K] } & { steps: StepView[] }>();
  for (const { id, value: v } of found) {
    if (!cards.has(v.card)) continue;
    const d = out.get(v.card) ?? { ...NO_DETAIL, steps: [] };
    out.set(v.card, d);
    if (v.part === "notes") { d.notes = v.text; if (v.text.trim()) { d.notesAt = v.at; if (v.by) d.notesBy = v.by.name; } }
    else if (v.part === "cover") d.cover = v.cover;
    else d.steps.push({ id, text: v.text, done: v.done, pos: v.pos, value: v, ...(v.done && v.by ? { by: v.by.name } : {}) });
  }
  let same = true;
  const next = new Map<string, CardDetail>();
  for (const [card, d] of out) {
    if (!d.notes.trim() && d.steps.length === 0 && !d.cover) continue;
    d.steps.sort(byPlace);
    d.done = d.steps.filter((s) => s.done).length;
    const was = last.get(card), kept = was && JSON.stringify(was) === JSON.stringify(d) ? was : d;
    if (kept !== was) same = false;
    next.set(card, kept);
  }
  return same && next.size === last.size ? last : next;
}

/** Whether there is something to read in them: a cover alone is only a colour. */
export const saysMore = (d: CardDetail | undefined): d is CardDetail => !!d && (d.notes.trim() !== "" || d.steps.length > 0);

/** "2 of 5 done", "All 5 done". */
export const progressText = (d: Pick<CardDetail, "done" | "steps">): string => (d.done === d.steps.length ? `All ${d.steps.length} done` : `${d.done} of ${d.steps.length} done`);

/** What a card's details say, one line each, for the recap and what is copied from it: the notes, then the steps as ticks. */
export function detailLines(d: CardDetail | undefined): string[] {
  if (!d) return [];
  const notes = d.notes.split("\n").map((l) => l.replace(/\s+/g, " ").trim().replace(/^[-*•]\s+/, "")).filter(Boolean);
  return [...notes, ...d.steps.map((s) => `${s.done ? "[x]" : "[ ]"} ${s.text.replace(/\s+/g, " ").trim()}`)];
}
export type DetailLines = (card: string) => readonly string[];

/** The details as words under a card's own, as they stand: for a copy of the card, a task's notes, a note, an app that is asked to build it. */
export function detailText(d: CardDetail | undefined): string {
  if (!d) return "";
  return [d.notes.trim(), d.steps.map((s) => `- ${s.done ? "[x]" : "[ ]"} ${s.text.replace(/\s+/g, " ").trim()}`).join("\n")].filter(Boolean).join("\n\n");
}

/** The menu row that opens them. */
export const CARD_DETAILS_ROW = "Details";
/** One card as it is copied: its words, then its details. */
export const copiedText = (text: string, d: CardDetail | undefined): string => [text, detailText(d)].filter(Boolean).join("\n\n");

/** The words a search looks through beside the card's own. */
export const searchText = (d: CardDetail | undefined): string => (d ? [d.notes, ...d.steps.map((s) => s.text)].join(" ") : "");

// ------------------------------------------------------------------ writing

type Set = { op: "set"; id: string; value: DetailItem };
const signed = (by: Person | null) => (by ? { by: { id: by.id, name: by.name } } : {});

export const notesItem = (card: string, text: string, by: Person | null, at: number): DetailItem => ({ t: "detail", part: "notes", card, text, ...signed(by), at });
export const coverItem = (card: string, cover: Cover | null, by: Person | null, at: number): DetailItem => ({ t: "detail", part: "cover", card, cover, ...signed(by), at });

/** New steps after the ones that are there. */
export function newSteps(card: string, texts: readonly string[], steps: readonly StepView[], by: Person | null, at: number, key: () => string = stepKey): Set[] {
  const last = steps.reduce((m, s) => Math.max(m, s.pos), 0), room = Math.max(0, DETAIL_LIMITS.steps - steps.length);
  return texts.map((t) => t.replace(/\s+/g, " ").trim().slice(0, DETAIL_LIMITS.step)).filter(Boolean).slice(0, room)
    .map((text, i) => ({ op: "set" as const, id: stepId(card, key()), value: { t: "detail" as const, part: "step" as const, card, text, done: false, pos: last + i + 1, ...signed(by), at } }));
}

/** Where a step stands once it is at place `to` in the list: between its new neighbours, so it alone is written. Null when it is there already. */
export function posAt(steps: readonly StepView[], id: string, to: number): number | null {
  const from = steps.findIndex((s) => s.id === id), rest = steps.filter((s) => s.id !== id), at = Math.max(0, Math.min(to, rest.length));
  if (from < 0 || from === at) return null;
  const before = rest[at - 1]?.pos, after = rest[at]?.pos;
  if (before === undefined) return (after ?? 1) - 1;
  if (after === undefined) return before + 1;
  return before + (after - before) / 2;
}

/** The lines of a pasted list as steps, without the marks it had. */
export const pastedSteps = (text: string): string[] =>
  text.split(/\r\n|\r|\n/).map((l) => l.replace(/^\s*(?:[-*•–]\s+)?(?:\d{1,3}[.)]\s+)?(?:\[[ xX]?\]\s*)?/, "").trim()).filter(Boolean);

/** A card's details for its copy in another session, written by nobody there: a copy says what was written, not who by. */
export function copiedDetails(d: CardDetail | undefined, card: string, at: number, key: () => string = stepKey): Set[] {
  if (!d) return [];
  return [
    ...(d.notes.trim() ? [{ op: "set" as const, id: notesId(card), value: notesItem(card, d.notes, null, at) }] : []),
    ...(d.cover ? [{ op: "set" as const, id: coverId(card), value: coverItem(card, d.cover, null, at) }] : []),
    ...d.steps.map((s, i) => ({ op: "set" as const, id: stepId(card, key()), value: { t: "detail" as const, part: "step" as const, card, text: s.text, done: s.done, pos: i + 1, at } })),
  ];
}
