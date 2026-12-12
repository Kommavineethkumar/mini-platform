// "Copy as call", a pasted line shown on the Dashboard's pinned tiles (Labs: core setting `labs.copycall`, design hub
// frontier.html#copy-as-call: "paste a line into Mini and it performs it with its Visible hands on the real controls ... so a
// line someone sent you is shown, not run in the dark"). The shell's palette runs a pasted `mini call` line only from its confirm
// step's own press, and names the control on screen that runs the same action. A pinned tile is drawn here, in the Dashboard's own
// frame, where the shell cannot look, so the shell asks:
// - `calls.find {app, action, input}`: which pinned tile on screen runs that action. The answer is the tile's id and label,
//   whether it sends exactly that input, and where its button sits in this frame's viewport; or `{found: false}`.
// - `calls.mark {tile, name, value}`: draw (or, with a null value, take off) a mark on that tile's button: "hand" (the ring after
//   the line ran), "perform" (Mini's hand is on its way) or "press" (the hand pressed). While a tile is marked, this frame says
//   where its button is now, or that it went (`calls.tile {tile, rect}`), so the shell's note and hand follow it.
// Nothing here runs an action, presses a button or opens anything: the run is the palette's, as the person, and a press on the
// tile is the person's own as at any other time. Nothing is answered with the lab off, in edit mode, while the Dashboard is
// hidden, or to a call that comes from an agent's run.
import { signal } from "@preact/signals";
import { matchTiles } from "../core/callLine";
import type { Instance } from "../core/types";
import { callOn } from "./copyCall";

/** The command the shell sends to find a tile (the same name as `FIND_COMMAND` in ui/shell/src/frame/pastedDash.ts). */
export const FIND_COMMAND = "calls.find";
/** The command the shell sends to mark a tile (the same name as `MARK_COMMAND` there). */
export const MARK_COMMAND = "calls.mark";
/** How often a marked tile is checked for where it is. */
export const WATCH_MS = 250;

export type MarkName = "hand" | "perform" | "press";
const MARK_NAMES: readonly MarkName[] = ["hand", "perform", "press"];
/** The marks on each tile now, by tile id. */
export const tileMarks = signal<Record<string, Partial<Record<MarkName, string>>>>({});

/** A box in this frame's viewport. */
export interface Box { x: number; y: number; w: number; h: number }

interface StoreLike {
  doc: { peek(): { items: Instance[] } | null };
  editing: { peek(): boolean };
  readonly hidden: boolean;
}

interface Wiring {
  handle(name: string, fn: (input: unknown, ctx?: { task?: string; actor?: { kind?: string } }) => unknown): () => void;
  on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void;
  /** Tell the shell where a marked tile is now, or that it went. */
  send(tile: string, rect: Box | null): void;
  store: StoreLike;
  doc?: Document;
}

/** A tile's button in the page, if drawn. */
function tileButton(doc: Document, id: string): HTMLButtonElement | null {
  for (const el of doc.querySelectorAll<HTMLElement>(".act-tile[data-call-tile]")) {
    if (el.dataset.callTile !== id) continue;
    const b = el.querySelector<HTMLButtonElement>(":scope > button");
    return b ?? null;
  }
  return null;
}

/** Where a button is drawn, read through a seam so tests can stand in for layout (happy-dom draws nothing). */
let rectOf: (el: Element) => DOMRect = (el) => el.getBoundingClientRect();
/** Test hook: how a button's box is read. Null puts the real one back. */
export function setRectOf(fn: ((el: Element) => DOMRect) | null): void { rectOf = fn ?? ((el) => el.getBoundingClientRect()); }

/** The button's box when it can be pointed at: drawn, enabled, not hidden or inert, and at least partly in the viewport. */
export function usableBox(el: HTMLButtonElement | null, win: Pick<Window, "innerWidth" | "innerHeight">): Box | null {
  if (!el?.isConnected || el.disabled || el.closest("[hidden], [inert], [aria-hidden='true']")) return null;
  const check = (el as HTMLElement & { checkVisibility?: (o?: object) => boolean }).checkVisibility;
  if (typeof check === "function" && !check.call(el, { visibilityProperty: true })) return null;
  const r = rectOf(el);
  if (r.width <= 0 || r.height <= 0 || r.right <= 0 || r.bottom <= 0 || r.left >= win.innerWidth || r.top >= win.innerHeight) return null;
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
}

/** Whether the shell may be answered now: the lab on, not editing, on screen, and asked by the person's Mini, not a run. */
function answering(store: StoreLike, ctx?: { task?: string; actor?: { kind?: string } }): boolean {
  if (!callOn.peek() || store.editing.peek() || store.hidden) return false;
  return !ctx?.task && (!ctx?.actor || ctx.actor.kind === "user");
}

/** The answer to `calls.find`: the best pinned tile on screen that runs the action, or `{found: false}`. */
export function findTile(store: StoreLike, input: unknown, ctx?: { task?: string; actor?: { kind?: string } }, doc: Document = document): { found: false } | { found: true; tile: string; title: string; exact: boolean; rect: Box } {
  const none = { found: false } as const;
  if (!answering(store, ctx) || !input || typeof input !== "object") return none;
  const a = input as Record<string, unknown>;
  if (typeof a.app !== "string" || typeof a.action !== "string" || a.app.length > 200 || a.action.length > 200) return none;
  const items = store.doc.peek()?.items ?? [];
  const win = doc.defaultView ?? window;
  for (const m of matchTiles(items, a.app, a.action, a.input ?? {})) {
    const rect = usableBox(tileButton(doc, m.id), win);
    if (rect) return { found: true, tile: m.id, title: m.label, exact: m.exact, rect };
  }
  return none;
}

let watch: ReturnType<typeof setInterval> | undefined;
const lastSaid = new Map<string, string>();

/** While any tile is marked, say where each marked tile is when that changes, or that it went (and take its marks off). */
function watchMarked(w: Wiring, doc: Document): void {
  const tick = () => {
    const marks = tileMarks.peek();
    const ids = Object.keys(marks);
    if (!ids.length) { if (watch) clearInterval(watch); watch = undefined; lastSaid.clear(); return; }
    const win = doc.defaultView ?? window;
    for (const id of ids) {
      const rect = answering(w.store) ? usableBox(tileButton(doc, id), win) : null;
      const said = JSON.stringify(rect);
      if (lastSaid.get(id) === said) continue;
      lastSaid.set(id, said);
      w.send(id, rect);
      if (!rect) { const next = { ...tileMarks.peek() }; delete next[id]; tileMarks.value = next; lastSaid.delete(id); }
    }
  };
  tick();
  if (!watch && Object.keys(tileMarks.peek()).length) watch = setInterval(tick, WATCH_MS);
}

/** Set or take off one mark, from the shell's `calls.mark`. Unknown names and tiles that are not pinned here are ignored. */
export function applyMark(w: Wiring, args: unknown, doc: Document = document): void {
  if (!args || typeof args !== "object") return;
  const a = args as Record<string, unknown>;
  const name = a.name as MarkName;
  if (typeof a.tile !== "string" || !MARK_NAMES.includes(name)) return;
  const tile = a.tile;
  const cur = { ...tileMarks.peek() };
  const marks = { ...(cur[tile] ?? {}) };
  if (a.value === null || !callOn.peek()) delete marks[name];
  else {
    if (typeof a.value !== "string" || a.value.length > 20) return;
    const pinned = (w.store.doc.peek()?.items ?? []).some((i) => i.id === tile && i.id !== "preview" && i.ref.t === "action");
    if (!pinned || !answering(w.store)) return;
    marks[name] = a.value;
  }
  if (Object.keys(marks).length) cur[tile] = marks; else delete cur[tile];
  tileMarks.value = cur;
  if (Object.keys(marks).length) { lastSaid.delete(tile); watchMarked(w, doc); }
  else lastSaid.delete(tile);
}

/** Answer the shell's `calls.find` and `calls.mark`. Returns the unsubscribe, which also takes every mark off. */
export function wirePastedTile(w: Wiring): () => void {
  const doc = w.doc ?? document;
  const offFind = w.handle(FIND_COMMAND, (input, ctx) => findTile(w.store, input, ctx, doc));
  const offMark = w.on("command", (cmd) => {
    if (cmd.name === MARK_COMMAND) applyMark(w, cmd.args, doc);
    // The lab went off: every mark goes with it.
    else if (cmd.name === "labs.copycall" && !callOn.peek() && Object.keys(tileMarks.peek()).length) tileMarks.value = {};
  });
  return () => { offFind(); offMark(); resetPastedTile(); };
}

/** Test hook: take every mark off and stop watching. */
export function resetPastedTile(): void {
  if (watch) clearInterval(watch);
  watch = undefined;
  lastSaid.clear();
  tileMarks.value = {};
}
