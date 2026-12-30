// Glide (lab `labs.glide`): switching apps by pulling back from the one in front. Every open view in a column, the one
// on screen and the ones kept running out of sight, stands on one canvas, stacked top to bottom in the order you last
// used them. Opening Glide pulls the camera back from the view in front, so its neighbours come into sight; moving
// glides the camera to the next one on a spring; landing pushes back in until the chosen view fills the panes.
//
// This file is the pure part: which views take part and in what order, where each one stands on the canvas, where the
// camera is for a view or for the whole canvas, the minimap, and the layout change that brings a view to the front.
// No DOM, no timers; frame/Glide.tsx draws it and drives the springs.
import { columnSlots, columns, findItem, type ShellLayout, type ViewItem } from "./layout";

/** How far the camera pulls back while you choose: the neighbours above and below come into sight. */
export const GLIDE_SCALE = 0.78;
/** The space between two views on the canvas, as a share of a view's height. */
export const GLIDE_GAP = 0.08;
/** The overview leaves this share of the panes free around the whole canvas. */
export const OVERVIEW_FILL = 0.82;
/** How many views the recent-first order remembers. */
export const MRU_LIMIT = 24;

export interface Size { w: number; h: number }
export interface Box { x: number; y: number; w: number; h: number }
/** The camera: the canvas point at the centre of the panes, and how large the canvas is drawn (1: a view fills the panes). */
export interface Camera { x: number; y: number; s: number }

/** `id` moved to the front of the recent-first list, which keeps at most `MRU_LIMIT` ids. */
export function touchMru(mru: readonly string[], id: string | null | undefined): string[] {
  if (!id) return [...mru];
  return [id, ...mru.filter((x) => x !== id)].slice(0, MRU_LIMIT);
}

/**
 * The views Glide moves between: every view in a column (shown or kept behind), the one in front first, then the ones
 * used most recently, then the rest in layout order. The dock and the sidebar panel stay where they are.
 */
export function glideItems(l: ShellLayout, frontId: string | null | undefined, mru: readonly string[]): ViewItem[] {
  const cols = columns(l);
  const front = findItem(l, frontId);
  const out: ViewItem[] = [];
  const add = (i: ViewItem | undefined) => { if (i && i.slot === "pane" && !out.includes(i)) out.push(i); };
  add(front?.slot === "pane" ? front : columnSlots(l, l.mode).find(Boolean) ?? cols[0]);
  for (const id of mru) add(cols.find((c) => c.id === id));
  for (const c of cols) add(c);
  return out;
}

/** The most cards on the canvas when open apps out of sight join it: the rail of icons still fits a small window. */
export const GLIDE_MAX = 12;
const OPEN_ID = "open:";
/** The id a card has when its app is open but none of its views is in a pane now (the sidebar's Open apps lists it too). */
export const isOpenAppItem = (i: Pick<ViewItem, "id">): boolean => i.id.startsWith(OPEN_ID);

/**
 * The canvas with the apps that are open but out of sight among the views of the panes, each where it was last in front. With one
 * pane, opening an app puts the one before it out of sight, so without these there would be nothing to glide to. `apps`: the open
 * apps with when each was last in front; one that has a view in `l` already is not added again.
 */
export function withOpenApps(items: readonly ViewItem[], l: ShellLayout, apps: readonly { appId: string; at: number }[]): ViewItem[] {
  const here = new Set(l.items.filter((i) => i.slot !== "sidebar-panel").map((i) => i.appId));
  const at = new Map(apps.map((a) => [a.appId, a.at] as const));
  const out = [...items];
  const away = apps.filter((a) => !here.has(a.appId)).sort((a, b) => b.at - a.at).slice(0, Math.max(0, GLIDE_MAX - items.length));
  for (const a of away) {
    // After the view in front, and before the first one that was in front longer ago.
    const k = out.findIndex((i, n) => n > 0 && (at.get(i.appId) ?? Number.POSITIVE_INFINITY) < a.at);
    out.splice(k < 0 ? out.length : k, 0, { id: `${OPEN_ID}${a.appId}`, appId: a.appId, viewId: "", slot: "pane" });
  }
  return out;
}

/** Where view `index` stands on the canvas: views are the size of the panes, stacked with a gap. */
export function cardBox(index: number, view: Size): Box {
  return { x: 0, y: index * view.h * (1 + GLIDE_GAP), w: view.w, h: view.h };
}

/** The box around the whole canvas of `count` views. */
export function canvasBox(count: number, view: Size): Box {
  const n = Math.max(1, count);
  return { x: 0, y: 0, w: view.w, h: n * view.h + (n - 1) * view.h * GLIDE_GAP };
}

/** The camera on view `index` at scale `s`. */
export function cameraOn(index: number, view: Size, s: number): Camera {
  const b = cardBox(index, view);
  return { x: b.x + b.w / 2, y: b.y + b.h / 2, s };
}

/** The camera that shows the whole canvas, never larger than the choosing scale. */
export function overviewCamera(count: number, view: Size): Camera {
  const b = canvasBox(count, view);
  const s = Math.min(GLIDE_SCALE, (view.w * OVERVIEW_FILL) / b.w, (view.h * OVERVIEW_FILL) / b.h);
  return { x: b.x + b.w / 2, y: b.y + b.h / 2, s: Math.max(0.02, s) };
}

/**
 * The CSS transform that draws the canvas (its origin at the canvas's 0,0, `transform-origin: 0 0`) for `cam`, when the
 * panes' centre is at `center` on screen.
 */
export function canvasTransform(cam: Camera, center: { x: number; y: number }): string {
  const tx = center.x - cam.s * cam.x;
  const ty = center.y - cam.s * cam.y;
  return `translate3d(${round(tx)}px, ${round(ty)}px, 0) scale(${round(cam.s, 5)})`;
}

/** How far the camera has pulled back, 0 (a view fills the panes) to 1 (the choosing scale or further). */
export function pullback(s: number): number {
  return Math.max(0, Math.min(1, (1 - s) / (1 - GLIDE_SCALE)));
}

/** The part of the canvas the camera shows. */
export function viewportBox(cam: Camera, view: Size): Box {
  const w = view.w / cam.s, h = view.h / cam.s;
  return { x: cam.x - w / 2, y: cam.y - h / 2, w, h };
}

/** A canvas box drawn in the minimap: the whole canvas fits `map`, centred. */
export function toMinimap(b: Box, canvas: Box, map: Size): Box {
  const k = Math.min(map.w / canvas.w, map.h / canvas.h);
  const ox = (map.w - canvas.w * k) / 2 - canvas.x * k;
  const oy = (map.h - canvas.h * k) / 2 - canvas.y * k;
  return { x: ox + b.x * k, y: oy + b.y * k, w: b.w * k, h: b.h * k };
}

/** The next index from `i` by `step`, wrapping around `count`. */
export function stepIndex(i: number, step: number, count: number): number {
  if (count <= 0) return 0;
  return (((i + step) % count) + count) % count;
}

/**
 * The layout with `targetId` in front. A view already on screen needs no change (null: just focus it). A view kept
 * behind takes the column of the focused view (or the first column), which moves behind in its place: nothing closes,
 * and widths and columns stay as they were.
 */
export function frontLayout(l: ShellLayout, focusedId: string | null | undefined, targetId: string): ShellLayout | null {
  const target = findItem(l, targetId);
  if (target?.slot !== "pane") return null;
  const shown = columnSlots(l, l.mode).filter((x): x is ViewItem => !!x);
  if (shown.some((x) => x.id === targetId)) return null;
  const victim = shown.find((x) => x.id === focusedId) ?? shown[0];
  if (!victim) return null;
  const items = [...l.items];
  const vi = items.indexOf(victim), ti = items.indexOf(target);
  const { col, size, ...vRest } = victim;
  const { col: _tc, size: tSize, ...tRest } = target;
  items[vi] = { ...tRest, ...(col !== undefined ? { col } : {}), ...(size !== undefined ? { size } : {}) };
  items[ti] = { ...vRest, ...(tSize !== undefined ? { size: tSize } : {}) };
  return { ...l, items };
}

/** What an app is doing, as the island knows it: the card's live line. Only the states worth stopping for. */
export interface CardStatus { kind: "needs" | "working" | "listening"; text: string; progress?: number }

/** Each app's live line from island entries (the highest priority one per app). */
export function cardStatuses(entries: readonly { appId: string; kind: string; text: string; progress?: number }[]): Map<string, CardStatus> {
  const rank: Record<string, number> = { needs: 3, listening: 2, working: 1 };
  const out = new Map<string, CardStatus>();
  for (const e of entries) {
    const r = rank[e.kind];
    if (!r) continue;
    const had = out.get(e.appId);
    if (had && rank[had.kind] >= r) continue;
    out.set(e.appId, { kind: e.kind as CardStatus["kind"], text: e.text, ...(typeof e.progress === "number" ? { progress: Math.max(0, Math.min(1, e.progress)) } : {}) });
  }
  return out;
}

/** The next view after `from` (wrapping, `from` itself last) whose app needs you, or -1. */
export function nextNeeding(items: readonly ViewItem[], from: number, status: ReadonlyMap<string, CardStatus>): number {
  for (let k = 1; k <= items.length; k++) {
    const i = stepIndex(from, k, items.length);
    if (status.get(items[i].appId)?.kind === "needs") return i;
  }
  return -1;
}

/** A stable soft hue for an app, so its card is recognisable before its name is read. */
export function appHue(appId: string): number {
  let h = 0;
  for (let i = 0; i < appId.length; i++) h = (h * 31 + appId.charCodeAt(i)) >>> 0;
  return h % 360;
}

function round(n: number, places = 2): number {
  const k = 10 ** places;
  return Math.round(n * k) / k;
}
