// Tabs and split panes. Pure (no DOM): a tab holds a binary tree of panes, each pane shows one host session.
// The view keeps this in storage.kv so reopening Terminal restores the same tabs and splits around sessions that kept running.

export type SplitDir = "row" | "col"; // row: side by side (split right); col: stacked (split down)

export type Layout =
  | { kind: "pane"; id: string }
  | { kind: "split"; dir: SplitDir; ratio: number; a: Layout; b: Layout };

export interface Tab {
  /** Stable id of the tab (not a session id: the first pane can close while the tab stays). */
  key: string;
  /** A name the person gave the tab; empty = follow the focused pane's title. */
  name: string;
  layout: Layout;
  /** The pane that has the keyboard. */
  focus: string;
  /** Type into every pane of this tab at once. */
  broadcast?: boolean;
  /** The pane with the keyboard fills the tab, and the others wait behind it. Not kept: Terminal opens with every pane showing. */
  filled?: boolean;
  /** The project it belongs to (Labs, desk/model.ts), by an id that stays. Kept while that project is not known: its delete can be undone. */
  project?: string;
}

export const isFilled = (t: Tab): boolean => t.filled === true && t.layout.kind === "split";
/** What of the tab is on screen: its whole layout, or the one pane that fills it. */
export const onScreen = (t: Tab): Layout => (isFilled(t) ? pane(t.focus) : t.layout);

export interface Rect { x: number; y: number; w: number; h: number }

export const RATIO_MIN = 0.12;
export const MAX_PANES = 8;

const clampRatio = (r: number) => (Number.isFinite(r) ? Math.min(1 - RATIO_MIN, Math.max(RATIO_MIN, r)) : 0.5);

export const pane = (id: string): Layout => ({ kind: "pane", id });

/** Pane ids in reading order (left to right, top to bottom). */
export function panes(l: Layout): string[] {
  return l.kind === "pane" ? [l.id] : [...panes(l.a), ...panes(l.b)];
}

/** Split `target` and put `id` after it (right of it for "row", below it for "col"). Unchanged when `target` is not in the tree. */
export function split(l: Layout, target: string, id: string, dir: SplitDir): Layout {
  if (l.kind === "pane") return l.id === target ? { kind: "split", dir, ratio: 0.5, a: l, b: pane(id) } : l;
  const a = split(l.a, target, id, dir);
  if (a !== l.a) return { ...l, a };
  const b = split(l.b, target, id, dir);
  return b !== l.b ? { ...l, b } : l;
}

/** Remove a pane; its sibling takes the space. `null` when the last pane goes. */
export function remove(l: Layout, id: string): Layout | null {
  if (l.kind === "pane") return l.id === id ? null : l;
  const a = remove(l.a, id);
  const b = remove(l.b, id);
  if (!a) return b;
  if (!b) return a;
  return a === l.a && b === l.b ? l : { ...l, a, b };
}

/** Swap one pane's session for another (a pane whose shell ended can start a new one in place). */
export function replace(l: Layout, from: string, to: string): Layout {
  if (l.kind === "pane") return l.id === from ? pane(to) : l;
  const a = replace(l.a, from, to), b = replace(l.b, from, to);
  return a === l.a && b === l.b ? l : { ...l, a, b };
}

/** Where each pane goes, as fractions (0..1) of the screen. */
export function rects(l: Layout, r: Rect = { x: 0, y: 0, w: 1, h: 1 }, out = new Map<string, Rect>()): Map<string, Rect> {
  if (l.kind === "pane") { out.set(l.id, r); return out; }
  const k = clampRatio(l.ratio);
  if (l.dir === "row") {
    rects(l.a, { x: r.x, y: r.y, w: r.w * k, h: r.h }, out);
    rects(l.b, { x: r.x + r.w * k, y: r.y, w: r.w * (1 - k), h: r.h }, out);
  } else {
    rects(l.a, { x: r.x, y: r.y, w: r.w, h: r.h * k }, out);
    rects(l.b, { x: r.x, y: r.y + r.h * k, w: r.w, h: r.h * (1 - k) }, out);
  }
  return out;
}

/** A draggable divider: `path` names the split it resizes ("" = the root, then "a"/"b" per level). */
export interface Divider { path: string; dir: SplitDir; at: number; span: Rect; ratio: number }

export function dividers(l: Layout, r: Rect = { x: 0, y: 0, w: 1, h: 1 }, path = "", out: Divider[] = []): Divider[] {
  if (l.kind === "pane") return out;
  const k = clampRatio(l.ratio);
  if (l.dir === "row") {
    out.push({ path, dir: "row", at: r.x + r.w * k, span: r, ratio: k });
    dividers(l.a, { x: r.x, y: r.y, w: r.w * k, h: r.h }, path + "a", out);
    dividers(l.b, { x: r.x + r.w * k, y: r.y, w: r.w * (1 - k), h: r.h }, path + "b", out);
  } else {
    out.push({ path, dir: "col", at: r.y + r.h * k, span: r, ratio: k });
    dividers(l.a, { x: r.x, y: r.y, w: r.w, h: r.h * k }, path + "a", out);
    dividers(l.b, { x: r.x, y: r.y + r.h * k, w: r.w, h: r.h * (1 - k) }, path + "b", out);
  }
  return out;
}

/** Set the ratio of the split at `path`. */
export function setRatio(l: Layout, path: string, ratio: number): Layout {
  if (l.kind === "pane") return l;
  if (!path) return { ...l, ratio: clampRatio(ratio) };
  const [h, rest] = [path[0], path.slice(1)];
  return h === "a" ? { ...l, a: setRatio(l.a, rest, ratio) } : { ...l, b: setRatio(l.b, rest, ratio) };
}

/** Make every split even again. */
export function equalize(l: Layout): Layout {
  return l.kind === "pane" ? l : { ...l, ratio: 0.5, a: equalize(l.a), b: equalize(l.b) };
}

/** The pane next to `from` in a direction, by geometry (the nearest pane whose edge touches and overlaps). */
export function neighbor(l: Layout, from: string, dir: "left" | "right" | "up" | "down"): string | null {
  const all = rects(l);
  const r = all.get(from);
  if (!r) return null;
  const eps = 1e-6;
  let best: { id: string; d: number } | null = null;
  for (const [id, o] of all) {
    if (id === from) continue;
    let touches = false, overlap = 0, d = 0;
    if (dir === "right") { touches = Math.abs(o.x - (r.x + r.w)) < eps; overlap = Math.min(r.y + r.h, o.y + o.h) - Math.max(r.y, o.y); d = Math.abs(o.y + o.h / 2 - (r.y + r.h / 2)); }
    if (dir === "left") { touches = Math.abs(o.x + o.w - r.x) < eps; overlap = Math.min(r.y + r.h, o.y + o.h) - Math.max(r.y, o.y); d = Math.abs(o.y + o.h / 2 - (r.y + r.h / 2)); }
    if (dir === "down") { touches = Math.abs(o.y - (r.y + r.h)) < eps; overlap = Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x); d = Math.abs(o.x + o.w / 2 - (r.x + r.w / 2)); }
    if (dir === "up") { touches = Math.abs(o.y + o.h - r.y) < eps; overlap = Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x); d = Math.abs(o.x + o.w / 2 - (r.x + r.w / 2)); }
    if (touches && overlap > eps && (!best || d < best.d)) best = { id, d };
  }
  return best?.id ?? null;
}

/** The next or previous pane in reading order, wrapping around. */
export function cycle(l: Layout, from: string, step: 1 | -1): string {
  const ids = panes(l);
  const i = ids.indexOf(from);
  if (i < 0) return ids[0]!;
  return ids[(i + step + ids.length) % ids.length]!;
}

// ------------------------------------------------------------------ tabs

let seq = 0;
export const newTabKey = (now = Date.now()) => `t${now.toString(36)}${(seq++).toString(36)}`;

export const tabOf = (tabs: Tab[], id: string) => tabs.find((t) => panes(t.layout).includes(id));

/** Move the tab at `from` to index `to` (drag to reorder). */
export function moveTab(tabs: Tab[], from: number, to: number): Tab[] {
  if (from === to || from < 0 || from >= tabs.length) return tabs;
  const next = [...tabs];
  const [t] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, t!);
  return next;
}

/** The pane beside `id` that takes its space when it goes: the nearest one of the other half of its split. */
function heir(l: Layout, id: string): string | null {
  if (l.kind === "pane") return null;
  if (l.a.kind === "pane" && l.a.id === id) return panes(l.b)[0] ?? null;
  if (l.b.kind === "pane" && l.b.id === id) return panes(l.a).at(-1) ?? null;
  return heir(l.a, id) ?? heir(l.b, id);
}

/** The tab with what is left of its panes. Down to one, it no longer types into all of them: a later split would, unasked. */
function left(t: Tab, layout: Layout, focus: string): Tab {
  const { broadcast, ...rest } = t;
  return { ...rest, ...(broadcast && layout.kind === "split" ? { broadcast } : {}), layout, focus };
}

/** Close one pane; a tab whose last pane closes goes away. Focus moves to the pane that took its place. */
export function closePane(tabs: Tab[], id: string): Tab[] {
  const out: Tab[] = [];
  for (const t of tabs) {
    if (!panes(t.layout).includes(id)) { out.push(t); continue; }
    const layout = remove(t.layout, id);
    if (!layout) continue;
    out.push(left(t, layout, t.focus === id ? heir(t.layout, id) ?? panes(layout)[0] ?? "" : t.focus));
  }
  return out;
}

/**
 * Bring a saved arrangement in line with the sessions the host has now: panes whose session is gone are removed, sessions not in
 * any tab get a tab of their own (in host order), and a focus that points nowhere moves to the first pane.
 */
export function reconcile(saved: Tab[], sessionIds: string[]): Tab[] {
  const live = new Set(sessionIds);
  const seen = new Set<string>();
  const out: Tab[] = [];
  for (const t of saved) {
    let layout: Layout | null = t.layout;
    for (const id of panes(t.layout)) if (!live.has(id) || seen.has(id)) layout = layout && remove(layout, id);
    if (!layout) continue;
    const ids = panes(layout);
    for (const x of ids) seen.add(x);
    out.push(left(t, layout, ids.includes(t.focus) ? t.focus : ids[0]!));
  }
  for (const id of sessionIds) if (!seen.has(id)) out.push({ key: newTabKey(), name: "", layout: pane(id), focus: id });
  return out;
}

/**
 * The first fit of saved tabs to the host's sessions (when Terminal opens, e.g. after Mini quit and reopened). Unlike `reconcile`,
 * a pane whose session the host no longer has stays where it was, so the view can say "Session ended" there and offer a new
 * session in its place; `gone` names those panes once each, in reading order. Later refreshes keep them by passing them to
 * `reconcile` as if they were sessions, until the person replaces or closes them.
 */
export function restoreTabs(saved: Tab[], sessionIds: string[]): { tabs: Tab[]; gone: string[] } {
  const live = new Set(sessionIds);
  const gone = [...new Set(saved.flatMap((t) => panes(t.layout)))].filter((id) => !live.has(id));
  return { tabs: reconcile(saved, [...sessionIds, ...gone]), gone };
}

const isLayout = (v: unknown, depth = 0): v is Layout => {
  if (!v || typeof v !== "object" || depth > 12) return false;
  const o = v as Record<string, unknown>;
  if (o.kind === "pane") return typeof o.id === "string" && o.id.length > 0 && o.id.length < 200;
  return o.kind === "split" && (o.dir === "row" || o.dir === "col") && typeof o.ratio === "number" && isLayout(o.a, depth + 1) && isLayout(o.b, depth + 1);
};

/** Validate a stored arrangement; anything malformed is dropped (the sessions then get tabs of their own). */
export function readTabs(raw: unknown): Tab[] {
  if (!Array.isArray(raw)) return [];
  const out: Tab[] = [];
  for (const t of raw.slice(0, 64)) {
    if (!t || typeof t !== "object") continue;
    const o = t as Record<string, unknown>;
    if (typeof o.key !== "string" || !isLayout(o.layout)) continue;
    out.push({ key: o.key, name: typeof o.name === "string" ? o.name.slice(0, 80) : "", layout: o.layout, focus: typeof o.focus === "string" ? o.focus : panes(o.layout)[0]!, ...(o.broadcast === true ? { broadcast: true } : {}), ...(typeof o.project === "string" && o.project && o.project.length <= 200 ? { project: o.project } : {}) });
  }
  return out;
}

/** What is needed to start a shell again where a pane's session was. */
export interface Place { cwd: string; name?: string; /** The profile it was started with, by its id; none for the default one. */ profile?: string }

// `__proto__` is refused: assigning it on a plain object would replace the object's prototype instead of adding a key.
const isKey = (id: string): boolean => id.length > 0 && id.length < 200 && id !== "__proto__";
const short = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 200;
const place = (cwd: unknown, name: unknown, profile: unknown): Place | null =>
  typeof cwd === "string" && cwd.length > 0 && cwd.length < 4096
    ? { cwd, ...(short(name) ? { name } : {}), ...(short(profile) ? { profile } : {}) }
    : null;

/** Validate stored places: string keys under 200 chars, `cwd` a non-empty string under 4096, `name` and `profile` under 200. */
export function readPlaces(raw: unknown): Record<string, Place> {
  const out: Record<string, Place> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>).slice(0, 512)) {
    if (!isKey(id) || !v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    const p = place(o.cwd, o.name, o.profile);
    if (p) out[id] = p;
  }
  return out;
}

/** A tab the person closed, kept while Terminal is open so it can come back: where it stood, its splits and each pane's folder. */
export interface ClosedTab { tab: Tab; places: Record<string, Place>; at: number }
export const MAX_CLOSED = 10;

/** The closed tab under new ids: its shells have stopped, so each pane waits for a new one in the folder it was in. */
export function reopenTab(c: ClosedTab): { tab: Tab; places: Record<string, Place> } {
  const key = newTabKey();
  const ids = new Map(panes(c.tab.layout).map((id, i) => [id, `${key}-pane-${i}`]));
  const walk = (l: Layout): Layout => (l.kind === "pane" ? pane(ids.get(l.id)!) : { ...l, a: walk(l.a), b: walk(l.b) });
  return {
    tab: { key, name: c.tab.name, layout: walk(c.tab.layout), focus: ids.get(c.tab.focus) ?? [...ids.values()][0]!, ...(c.tab.project ? { project: c.tab.project } : {}) },
    places: Object.fromEntries([...ids].flatMap(([old, id]) => (Object.hasOwn(c.places, old) ? [[id, c.places[old]!]] : []))),
  };
}

/** Places for the panes still in the arrangement: fresh values for listed sessions, the remembered ones otherwise. */
export function keepPlaces(prev: Record<string, Place>, sessions: { id: string; cwd?: string; customName?: string | null }[], paneIds: string[]): Record<string, Place> {
  const listed = new Map(sessions.map((s) => [s.id, s]));
  const out: Record<string, Place> = {};
  for (const id of paneIds) {
    if (!isKey(id) || Object.hasOwn(out, id)) continue;
    const s = listed.get(id);
    // A listed session that reports no folder (yet) keeps what was remembered for it.
    const was = Object.hasOwn(prev, id) ? prev[id] : undefined, p = (s && place(s.cwd, s.customName, was?.profile)) ?? was;
    if (p) out[id] = p;
  }
  return out;
}
