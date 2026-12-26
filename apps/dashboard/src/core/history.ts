// Undo and Redo for the dashboard's layout: what it looked like before each change the person made, in this window only
// (nothing here is stored). Pure: the store decides what is a change and puts the document back.
import { MAX_ITEMS } from "./doc";
import type { OffTile } from "./inbox";
import type { Doc } from "./types";

export interface Step {
  /** The dashboard as it was before the change. */
  before: Doc;
  /** What taking it back says, as a sentence ("Quick links is back."). */
  said: string;
  /** The tile it was about, shown once it is taken back. */
  tile?: string;
  /** The tiles that went to another dashboard with this change. */
  sent?: { page: string; tiles: OffTile[] };
}
export interface History { undo: Step[]; redo: Step[] }

export const NO_HISTORY: History = { undo: [], redo: [] };
export const MAX_STEPS = 50;

/** Keep a change. A new change ends what could be done again. */
export const record = (h: History, step: Step): History => ({ undo: [...h.undo, step].slice(-MAX_STEPS), redo: [] });

/** Leave a step out, when the change it stood for did not happen after all. */
export const forget = (h: History, step: Step): History => (h.undo.includes(step) ? { ...h, undo: h.undo.filter((s) => s !== step) } : h);

/** Whether two dashboards hold the same tiles, looking the same, in the same order. */
export const sameLayout = (a: Doc, b: Doc): boolean => JSON.stringify([a.items, a.customs]) === JSON.stringify([b.items, b.customs]);

/** A dashboard from before, keeping what must never go back: the tiles already offered and the queued ones already placed. */
const put = (old: Doc, now: Doc): Doc => {
  const seen = [...new Set([...(old.inboxSeen ?? []), ...(now.inboxSeen ?? [])])];
  return { ...old, seeded: [...new Set([...old.seeded, ...now.seeded])], ...(seen.length ? { inboxSeen: seen } : {}) };
};

/** Take the last change back. Null when there is none. */
export function back(h: History, now: Doc): { history: History; doc: Doc; step: Step } | null {
  const step = h.undo.at(-1);
  if (!step) return null;
  return { history: { undo: h.undo.slice(0, -1), redo: [...h.redo, { ...step, before: now }] }, doc: put(step.before, now), step };
}

/** Do the change that was taken back last again. Null when there is none. */
export function forward(h: History, now: Doc): { history: History; doc: Doc; step: Step } | null {
  const step = h.redo.at(-1);
  if (!step) return null;
  return { history: { undo: [...h.undo, { ...step, before: now }], redo: h.redo.slice(0, -1) }, doc: put(step.before, now), step };
}

/**
 * Tiles that arrived by themselves (the Agent built one, an app was installed) are not the person's change, so Undo must not
 * take them away: they join every dashboard kept here. Null when tiles also went, which only a whole new layout does.
 */
export function carry(h: History, was: Doc, now: Doc): History | null {
  const left = new Set(now.items.map((i) => i.id));
  if (was.items.some((i) => !left.has(i.id))) return null;
  const had = new Set(was.items.map((i) => i.id));
  const fresh = now.items.filter((i) => !had.has(i.id));
  if (!fresh.length) return h;
  const customs = Object.fromEntries(fresh.flatMap((i) => { const c = i.ref.t === "custom" ? now.customs[i.ref.id] : undefined; return c ? [[c.id, c]] : []; }));
  const join = (s: Step): Step => ({ ...s, before: { ...s.before, items: [...s.before.items, ...fresh].slice(0, MAX_ITEMS), customs: { ...s.before.customs, ...customs } } });
  return { undo: h.undo.map(join), redo: h.redo.map(join) };
}

/** What a key press asks for: ⌘Z or Ctrl+Z, and ⇧⌘Z, Ctrl+Shift+Z or Ctrl+Y. Not while text is being typed, which has its own. */
export function historyKey(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat" | "isComposing" | "defaultPrevented" | "target">): "undo" | "redo" | null {
  if (e.defaultPrevented || e.repeat || e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey)) return null;
  if ((e.target as HTMLElement | null)?.closest?.("input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox]")) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  return key === "y" && e.ctrlKey && !e.metaKey && !e.shiftKey ? "redo" : null;
}
