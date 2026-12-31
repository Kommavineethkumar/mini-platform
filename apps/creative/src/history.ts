// Undo together (Labs, Creative setting `labsUndoTogether`, off by default).
//
// When many people change a board at once, Undo has to take back only what you did, and never wipe what someone did
// after you. Everything here is pure: the hook (useHistory.ts), the panel (History.tsx) and the tests share it.
//
// - Your steps: each of your own changes is one step, made of the entries it touched with what they were before and
//   after. Taking a step back puts back only the fields that still say what you wrote: a card you moved that someone
//   then edited goes back to its lane with their words; a card you added that someone then voted on stays.
// - Changes: what everyone did to the board while you were here, newest first, in plain words. Votes and reactions are
//   left out, so a list of changes never tells who voted while the votes are hidden.
// - Put back: a card anyone removes (with this switch on) leaves a copy on a small shelf in the session's own room, with
//   its votes, its reactions, its answers, its place in a stack, who removed it and when, so anyone can put it back later, even
//   someone who was not there. The shelf keeps the latest SHELF_MAX cards.

import { sizeSaid } from "./sizes";
import { LIMITS, isLabel, LABEL_TEXT, itemProblem, oneLine, type Card, type Item, type Person } from "./model";

/** Creative's own Labs switch (manifest setting `labsUndoTogether`, off by default). */
export const UNDO_TOGETHER_SETTING = "labsUndoTogether";
export const undoTogetherLab = (settings: unknown): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[UNDO_TOGETHER_SETTING] === true;

/** How many of your own steps can be taken back, and how many changes the list keeps. */
export const STEPS_MAX = 50;
export const CHANGES_MAX = 60;
/** Changes of yours this close together are one step: a card moved with the cards stacked under it. */
export const STEP_JOIN_MS = 250;
/** A pause in writing notes longer than this begins another step. */
export const NOTES_JOIN_MS = 20_000;

/** One entry a step touched. `before` absent: the step made it; `after` absent: the step removed it. */
export interface Touch { id: string; before?: Item; after?: Item }
export interface Step { touches: Touch[]; at: number }

// ---------------------------------------------------------------- equality

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => same(x, bb[i]));
  }
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

// ---------------------------------------------------------------- recording

/**
 * What one change did, against what the board held just before it: the entries whose values really changed. A change
 * that leaves everything as it was (a write confirmed) touches nothing.
 */
export function touchesOf(prev: ReadonlyMap<string, Item>, entries: readonly { id: string; value: Item }[], removed: readonly string[]): Touch[] {
  const out: Touch[] = [];
  for (const e of entries) {
    const before = prev.get(e.id);
    if (!same(before, e.value)) out.push(before === undefined ? { id: e.id, after: e.value } : { id: e.id, before, after: e.value });
  }
  for (const id of removed) {
    const before = prev.get(id);
    if (before !== undefined) out.push({ id, before });
  }
  return out;
}

/** A change that puts back exactly what `step` did (a write the room refused and took back), so the step never happened. */
export function cancels(step: Step, touches: readonly Touch[]): boolean {
  if (touches.length !== step.touches.length) return false;
  return step.touches.every((t) => touches.some((u) => u.id === t.id && same(u.after, t.before) && same(u.before, t.after)));
}

/** Whether a change belongs to the step before it: made with it, or more of the same writing in a card's notes, which are stored as they are typed. */
export function joins(last: Step | undefined, touches: readonly Touch[], at: number): last is Step {
  if (!last) return false;
  if (at - last.at <= STEP_JOIN_MS) return true;
  const [now, more] = touches, [was, others] = last.touches, v = now?.after;
  return at - last.at <= NOTES_JOIN_MS && !more && !others && now?.id === was?.id && v?.t === "detail" && v.part === "notes";
}

/** Folds `touches` into the latest step when they came close enough together, and the latest step is not done yet. */
export function joinStep(steps: readonly Step[], touches: readonly Touch[], at: number): Step[] {
  const last = steps[steps.length - 1];
  if (joins(last, touches, at)) {
    const merged = [...last.touches];
    for (const t of touches) {
      const i = merged.findIndex((m) => m.id === t.id);
      // The first `before` stays: the step goes back to what the board held before it began.
      const was = i >= 0 ? merged[i] : undefined;
      if (was) merged[i] = { id: t.id, ...(was.before !== undefined ? { before: was.before } : {}), ...(t.after !== undefined ? { after: t.after } : {}) };
      else merged.push(t);
    }
    return [...steps.slice(0, -1), { touches: merged.filter((m) => !same(m.before, m.after)), at }].slice(-STEPS_MAX);
  }
  return [...steps, { touches: [...touches], at }].slice(-STEPS_MAX);
}

// ---------------------------------------------------------------- taking a step back

export type Op = { op: "set"; id: string; value: Item } | { op: "del"; id: string };
/** Why a part of a step stayed as it is now: someone changed it after you, or it is already back. */
export interface Kept { id: string; reason: "changed" | "gone" | "made" }
export interface Plan { ops: Op[]; kept: Kept[]; /** The step that takes this one back again (Redo), as the board will be. */ inverse: Step }

const record = (x: Item): Record<string, unknown> => x as unknown as Record<string, unknown>;

/**
 * The writes that take `step` back on the board as it is now (`now(id)`), and what stays because someone else changed it
 * after you. Only fields that still hold what you wrote go back; anyone's later change wins.
 */
export function planUndo(step: Step, now: (id: string) => Item | undefined, at: number): Plan {
  const ops: Op[] = [];
  const kept: Kept[] = [];
  const inverse: Touch[] = [];
  // A card goes back before what hangs on it (its votes, its place in a stack), and comes off after them.
  const order = [...step.touches].sort((a, b) => rank(a) - rank(b));
  for (const t of order) {
    const cur = now(t.id);
    if (t.before === undefined) {
      // You made it: it goes, unless someone changed it since.
      if (cur === undefined) continue;
      if (!same(cur, t.after)) { kept.push({ id: t.id, reason: "changed" }); continue; }
      ops.push({ op: "del", id: t.id });
      inverse.push({ id: t.id, before: cur });
    } else if (t.after === undefined) {
      // You removed it: it comes back, unless it is back already.
      if (cur !== undefined) { if (!same(cur, t.before)) kept.push({ id: t.id, reason: "made" }); continue; }
      ops.push({ op: "set", id: t.id, value: t.before });
      inverse.push({ id: t.id, after: t.before });
    } else {
      // You changed it: the fields that still say what you wrote go back.
      if (cur === undefined) { kept.push({ id: t.id, reason: "gone" }); continue; }
      const b = record(t.before), a = record(t.after), c = record(cur);
      const next: Record<string, unknown> = { ...c };
      let changed = false, theirs = false;
      for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
        if (same(b[k], a[k])) continue;
        if (!same(c[k], a[k])) { theirs = true; continue; }
        if (b[k] === undefined) delete next[k]; else next[k] = b[k];
        changed = true;
      }
      if (theirs) kept.push({ id: t.id, reason: "changed" });
      if (!changed) continue;
      const value = next as unknown as Item;
      ops.push({ op: "set", id: t.id, value });
      inverse.push({ id: t.id, before: cur, after: value });
    }
  }
  return { ops, kept, inverse: { touches: inverse, at } };
}
const rank = (t: Touch): number => {
  const card = (t.before ?? t.after)?.t === "card";
  // Coming back: cards first. Going: cards last.
  return t.before === undefined ? (card ? 1 : 0) : t.after === undefined ? (card ? 0 : 1) : 0;
};

// ---------------------------------------------------------------- words

/** The card a touch is about, by id: the card itself, or the card a vote, reaction or stack hangs on. */
export function cardOf(t: Touch): string | null {
  const v = t.after ?? t.before;
  if (!v) return null;
  if (v.t === "card") return t.id;
  if (v.t === "vote" || v.t === "react" || v.t === "stack" || v.t === "stackname" || v.t === "detail" || v.t === "size" || v.t === "when") return v.card;
  return null;
}

export interface Said {
  /** "added", "moved to Shortlist", "removed"… after the person's name. */
  what: string;
  /** The card, in a short line, or null when the step is about none. */
  card: string | null;
  id: string | null;
  kind: "add" | "remove" | "move" | "edit" | "label" | "stack" | "vote" | "other";
}

/** What a step did, in plain words for the list of changes and the line that says what Undo did. */
export function sayStep(step: Step, laneTitle: (lane: string) => string, textOf: (id: string) => string | undefined): Said {
  const cards = step.touches.filter((t) => (t.after ?? t.before)?.t === "card");
  const main = cards[0] ?? step.touches[0];
  const id = main ? cardOf(main) : null;
  const text = (id && (cardText(step, id) ?? textOf(id))) ?? null;
  const short = text ? oneLine(text, 48) : null;
  const more = cards.length > 1 ? ` and ${cards.length - 1} more` : "";
  if (!main) return { what: "changed the board", card: null, id: null, kind: "other" };
  const v = main.after ?? main.before;
  if (!v) return { what: "changed the board", card: short, id, kind: "other" };
  if (v.t === "card") {
    if (!main.before) return { what: `added${more}`, card: short, id, kind: "add" };
    if (!main.after) return { what: `removed${more}`, card: short, id, kind: "remove" };
    const b = main.before as Card, a = main.after as Card;
    if (b.lane !== a.lane) return { what: `moved${more} to ${laneTitle(a.lane)}`, card: short, id, kind: "move" };
    if (b.text !== a.text) return { what: "edited", card: short, id, kind: "edit" };
    if ((b.label ?? null) !== (a.label ?? null)) {
      return { what: isLabel(a.label) ? `labelled as ${LABEL_TEXT[a.label]}` : "took the label off", card: short, id, kind: "label" };
    }
    return { what: "changed", card: short, id, kind: "edit" };
  }
  if (v.t === "stack") return { what: main.after ? "stacked" : "took out of a stack", card: short, id, kind: "stack" };
  if (v.t === "stackname") return { what: main.after ? "named the stack" : "took the stack's name off", card: short, id, kind: "stack" };
  if (v.t === "vote") return { what: main.after ? "voted for" : "took back a vote for", card: short, id, kind: "vote" };
  if (v.t === "react") return { what: main.after ? "reacted to" : "took back a reaction on", card: short, id, kind: "vote" };
  if (v.t === "detail") {
    const { before: b, after: a } = main;
    if (v.part === "notes") return { what: "wrote in the notes of", card: short, id, kind: "edit" };
    if (v.part === "cover") return { what: v.cover ? "changed the cover of" : "took the cover off", card: short, id, kind: "edit" };
    const ticked = b?.t === "detail" && a?.t === "detail" && b.part === "step" && a.part === "step" && b.done !== a.done;
    return { what: !b ? "added a step to" : !a ? "removed a step from" : ticked ? (v.done ? "ticked a step on" : "unticked a step on") : "changed a step on", card: short, id, kind: "edit" };
  }
  if (v.t === "when") {
    const off = (x: Item | undefined) => x?.t !== "when" || x.off === true;
    return { what: off(main.after) ? "took off the timeline" : off(main.before) ? "put on the timeline" : "changed the dates of", card: short, id, kind: "edit" };
  }
  if (v.t === "lane") {
    const was = main.before?.t === "lane" ? main.before : undefined, now = main.after?.t === "lane" ? main.after : undefined, name = `the lane “${v.title}”`;
    return { what: now?.gone && !was?.gone ? `removed ${name}` : was?.gone && now && !now.gone ? `brought back ${name}` : `changed ${name}`, card: null, id: null, kind: "other" };
  }
  if (v.t === "size") return { what: main.after ? `agreed ${sizeSaid(v.scale, v.size)} for` : "took the size off", card: short, id, kind: "edit" };
  return { what: "changed the board", card: short, id, kind: "other" };
}
const cardText = (step: Step, id: string): string | undefined => {
  const t = step.touches.find((x) => x.id === id);
  const v = (t?.after ?? t?.before) as Card | undefined;
  return v?.t === "card" ? v.text : undefined;
};

/** Whether the list of changes shows a step: changes to cards and stacks, never votes or reactions. */
export const listed = (s: Said): boolean => s.kind !== "vote";

/** The line said after Undo or Redo: what went back, and what stayed because of someone else. */
export function undoneText(said: Said, redo: boolean, kept: readonly Kept[], plan: { ops: Op[] }, whoChanged?: string): string {
  const card = said.card ? ` “${said.card}”` : "";
  if (plan.ops.length === 0) {
    return kept.some((k) => k.reason === "gone")
      ? `Nothing to take back:${card} was removed since.`
      : `Nothing to take back: ${whoChanged ?? "someone"} changed${card || " it"} after you.`;
  }
  const head = `${redo ? "Redid" : "Undid"}: ${said.what}${card}.`;
  if (kept.length === 0) return head;
  return `${head} ${whoChanged ? `${whoChanged}'s` : "Other people's"} later changes stay.`;
}

// ---------------------------------------------------------------- the shelf of removed cards

/** A removed card kept so anyone can put it back: the card and everything that hung on it, who removed it and when. */
export interface Shelf { t: "shelf"; card: string; items: { id: string; value: Item }[]; by: Person; at: number }
export const SHELF_PREFIX = "sh:";
export const shelfId = (card: string): string => `${SHELF_PREFIX}${card}`;
/** How many removed cards the shelf keeps. */
export const SHELF_MAX = 20;
/** The most entries one removed card brings back with it, and how large its copy may be. */
export const SHELF_ITEMS = 120;
export const SHELF_CHARS = 30_000;

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const KEYS = new Set(["t", "card", "items", "by", "at"]);
/** What a removed card takes along (removalOf in model.ts) and brings back, the drawings last, since they can be large. */
const HANGS = new Set(["vote", "react", "stack", "stackname", "detail", "size", "when", "answer", "task", "planned", "asklook", "sticker", "ink"]);

/** Why a value cannot be kept on the shelf; null when it can. Strict: a card first, then only what hangs on that card. */
export function shelfProblem(x: unknown): string | null {
  if (!isRec(x) || x.t !== "shelf" || Object.keys(x).some((k) => !KEYS.has(k))) return "The removed card cannot be read.";
  if (typeof x.card !== "string" || x.card === "" || x.card.length > LIMITS.id || x.card.startsWith(SHELF_PREFIX)) return "The removed card cannot be read.";
  if (!isRec(x.by) || typeof x.by.id !== "string" || typeof x.by.name !== "string" || !x.by.id.trim() || !x.by.name.trim() || x.by.id.length > LIMITS.id || x.by.name.length > LIMITS.name) return "The removed card does not say who removed it.";
  if (typeof x.at !== "number" || !Number.isSafeInteger(x.at) || x.at < 0) return "The removed card does not say when.";
  if (!Array.isArray(x.items) || x.items.length === 0 || x.items.length > SHELF_ITEMS) return "The removed card cannot be read.";
  const seen = new Set<string>();
  for (const [i, it] of x.items.entries()) {
    if (!isRec(it) || Object.keys(it).length !== 2 || typeof it.id !== "string" || it.id === "" || it.id.length > LIMITS.id || seen.has(it.id)) return "The removed card cannot be read.";
    seen.add(it.id);
    if (it.id.startsWith(SHELF_PREFIX) || itemProblem(it.value) !== null) return "The removed card cannot be read.";
    const v = it.value as Item;
    if (i === 0 ? v.t !== "card" || it.id !== x.card : !HANGS.has(v.t) || (v as { card?: string }).card !== x.card) return "The removed card cannot be read.";
  }
  try { if (JSON.stringify(x).length > SHELF_CHARS) return "The removed card is too large to keep."; } catch { return "The removed card cannot be read."; }
  return null;
}
export const isShelf = (x: unknown): x is Shelf => shelfProblem(x) === null;

/**
 * What a removal puts on the shelf, from what the board held just before: the card first, then what hung on it. What
 * would make the copy too large is left out, and the rest is kept. Empty when no card was removed.
 */
export function shelfOf(touches: readonly Touch[], by: Person, at: number): Shelf[] {
  const out: Shelf[] = [];
  const order = [...HANGS];
  for (const t of touches) {
    if (t.after !== undefined || t.before?.t !== "card") continue;
    const card = t.id;
    const hangs = touches.flatMap((u) => (u.after === undefined && u.before !== undefined && HANGS.has(u.before.t) && (u.before as { card?: string }).card === card ? [{ id: u.id, value: u.before }] : []))
      .sort((a, b) => order.indexOf(a.value.t) - order.indexOf(b.value.t));
    const shelf: Shelf = { t: "shelf", card, items: [{ id: card, value: t.before }], by, at };
    if (shelfProblem(shelf) !== null) continue;
    let chars = JSON.stringify(shelf).length;
    for (const h of hangs) {
      const more = JSON.stringify(h).length + 1;
      if (shelf.items.length >= SHELF_ITEMS || chars + more > SHELF_CHARS || itemProblem(h.value) !== null) continue;
      shelf.items.push(h);
      chars += more;
    }
    out.push(shelf);
  }
  return out;
}

/** The shelf as it reads: cards that are still gone, newest first. */
export function shelfList(entries: readonly { id: string; value: Item }[], here: (id: string) => boolean): Shelf[] {
  const out: Shelf[] = [];
  for (const e of entries) if (e.id.startsWith(SHELF_PREFIX) && e.value.t === "shelf" && !here(e.value.card)) out.push(e.value);
  return out.sort((a, b) => b.at - a.at || (a.card < b.card ? -1 : 1));
}

/** The writes that keep the shelf to SHELF_MAX cards once `adding` are on it, and drop copies of cards that are back. */
export function shelfTrim(entries: readonly { id: string; value: Item }[], adding: readonly Shelf[], here: (id: string) => boolean): Op[] {
  const fresh = new Set(adding.map((s) => shelfId(s.card)));
  const ops: Op[] = [];
  const kept: { id: string; at: number }[] = [];
  for (const e of entries) {
    if (!e.id.startsWith(SHELF_PREFIX) || fresh.has(e.id) || e.value.t !== "shelf") continue;
    if (here(e.value.card)) ops.push({ op: "del", id: e.id });
    else kept.push({ id: e.id, at: e.value.at });
  }
  kept.sort((a, b) => b.at - a.at);
  for (const k of kept.slice(Math.max(0, SHELF_MAX - adding.length))) ops.push({ op: "del", id: k.id });
  return ops;
}

/** The writes that put a removed card back: whatever of it is still missing, and the copy taken off the shelf. */
export function putBackOps(shelf: Shelf, now: (id: string) => Item | undefined): Op[] {
  const ops: Op[] = [];
  for (const it of shelf.items) if (now(it.id) === undefined) ops.push({ op: "set", id: it.id, value: it.value });
  ops.push({ op: "del", id: shelfId(shelf.card) });
  return ops;
}

/** "just now", "4 min ago", "2 h ago": how long ago, in a few words. */
export function agoText(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
