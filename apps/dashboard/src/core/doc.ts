// The dashboard document: one per workspace, kept in the app's storage.kv (which is already per workspace).
// Pure functions only: the store decides when to save.
import { cut } from "./cut";
import { patchWidgetStyle, storableWidgetStyle } from "@mini/types";
import type { CustomWidget, Doc, Instance, Kind, MapSpec, Size, WidgetDecl, WidgetRef } from "./types";
import { KINDS, MIN_REFRESH, SIZES } from "./types";
import { BUILTIN_DEFAULTS, builtinSpec } from "./builtins";
import { insertIndexForCell, type Cols } from "./grid";
import { readStack, sizeStack, spotHolders, tidyStacks } from "./stacks";

export const DOC_KEY = "dashboard.v1";
export const EXPORT_FORMAT = "mini.dashboard/v1";
export const MAX_ITEMS = 60;
export const MAX_CUSTOMS = 60;

let counter = 0;
export function uid(prefix = "w"): string {
  const rnd = typeof crypto !== "undefined" && crypto.getRandomValues ? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("") : Array.from({ length: 4 }, () => Math.random().toString(16).slice(2, 10).padEnd(8, "0")).join("");
  return `${prefix}_${rnd}${(counter++).toString(36)}`;
}

export const refKey = (r: WidgetRef): string => (r.t === "builtin" ? `builtin:${r.id}` : r.t === "app" ? `app:${r.app}:${r.widget}` : r.t === "action" ? `action:${r.app}:${r.action}` : `custom:${r.id}`);

const DUE_APP = "dev.mini.teamboard";
/** Apps whose widgets belong on a first dashboard, with the words that pick the right one of their widgets. */
export const DEFAULT_APP_WIDGETS: { app: string; match: RegExp }[] = [
  { app: DUE_APP, match: /due/i },
  { app: "dev.mini.notes", match: /pin/i },
  { app: "dev.mini.agent", match: /run/i },
];

/** The app widgets a fresh dashboard would include, from what is installed. */
export function defaultAppPicks(available: WidgetDecl[]): WidgetDecl[] {
  const out: WidgetDecl[] = [];
  for (const d of DEFAULT_APP_WIDGETS) {
    const mine = available.filter((w) => w.appId === d.app);
    const pick = mine.find((w) => d.match.test(w.id) || d.match.test(w.title)) ?? mine[0];
    if (pick) out.push(pick);
  }
  return out;
}

export const appKey = (w: { appId: string; id: string }) => `app:${w.appId}:${w.id}`;

function appInstance(w: WidgetDecl): Instance {
  return { id: uid(), ref: { t: "app", app: w.appId, widget: w.id }, size: w.sizes.includes(w.defaultSize) ? w.defaultSize : w.sizes[0] ?? "m" };
}

/** The default widgets of apps join a dashboard nobody changed: what is due stands right after Needs you, before what was done; the rest at the end. */
function withPicks(items: readonly Instance[], picks: readonly WidgetDecl[]): Instance[] {
  const out = [...items], at = out.findIndex((i) => i.ref.t === "builtin" && i.ref.id === "needs-you") + 1;
  for (const w of picks) if (at && w.appId === DUE_APP) out.splice(at, 0, appInstance(w)); else out.push(appInstance(w));
  return out;
}

/** First run: greeting and composer, Needs you, what is due, Recent activity, Quick links, then the other apps' widgets. */
export function defaultDoc(available: WidgetDecl[]): Doc {
  const items: Instance[] = BUILTIN_DEFAULTS.map((b) => ({ id: uid(), ref: { t: "builtin", id: b.id } as WidgetRef, size: b.size, ...(b.input ? { input: b.input } : {}) }));
  const picks = defaultAppPicks(available);
  return { v: 1, items: withPicks(items, picks), customs: {}, edited: false, seeded: picks.map(appKey) };
}

/** A dashboard nobody has changed yet gains the default widgets of apps installed since. Returns the same doc when nothing is new. */
export function reconcilePristine(doc: Doc, available: WidgetDecl[]): Doc {
  if (doc.edited) return doc;
  const fresh = defaultAppPicks(available).filter((w) => !doc.seeded.includes(appKey(w)));
  if (!fresh.length) return doc;
  return { ...doc, items: withPicks(doc.items, fresh), seeded: [...doc.seeded, ...fresh.map(appKey)] };
}

// ---------------------------------------------------------------- edits (each returns a new doc and marks it edited)
const touch = (d: Doc, patch: Partial<Doc>): Doc => ({ ...d, ...patch, edited: true });

export const addInstance = (d: Doc, inst: Instance, at?: number): Doc => {
  if (d.items.length >= MAX_ITEMS) return d;
  const items = d.items.slice();
  items.splice(at ?? items.length, 0, inst);
  return touch(d, { items });
};
/** A stack that is left with one tile is a tile again. */
export const removeInstance = (d: Doc, id: string): Doc => touch(d, { items: tidyStacks(d.items.filter((i) => i.id !== id)) });
export const setOrder = (d: Doc, ids: string[]): Doc => {
  const by = new Map(d.items.map((i) => [i.id, i]));
  const items = ids.map((id) => by.get(id)).filter((i): i is Instance => !!i);
  for (const i of d.items) if (!ids.includes(i.id)) items.push(i);
  return touch(d, { items });
};
/** The order with this tile in the first place, or after the Greeting when that opens the dashboard. Null when it is there already. */
export function toTop(items: readonly Instance[], id: string): string[] | null {
  const first = items[0], at = first?.ref.t === "builtin" && first.ref.id === "greeting" && first.id !== id ? 1 : 0;
  const from = items.findIndex((i) => i.id === id);
  if (from <= at) return null;
  const ids = items.map((i) => i.id).filter((x) => x !== id);
  ids.splice(at, 0, id);
  return ids;
}
/** The tiles that share a spot with it take the size too. */
export const setSize = (d: Doc, id: string, size: Size): Doc => touch(d, { items: sizeStack(d.items, id, size) });
export const setInput = (d: Doc, id: string, input: Record<string, unknown> | undefined, title?: string): Doc =>
  touch(d, { items: d.items.map((i) => (i.id === id ? { ...i, input, ...(title !== undefined ? { title: title || undefined } : {}) } : i)) });
/**
 * Change how one tile looks. `patch` keeps the keys it leaves out (`tint: null` removes the tint) and is normalized, so a bad value
 * becomes the default one, never an error; `null` clears the style (back to the default look). A tile that does not exist, or a
 * patch that changes nothing, returns the same doc (no edit, no save). A style equal to the default is not stored.
 */
export function setTileStyle(d: Doc, tileId: string, patch: { preset?: unknown; mode?: unknown; tint?: unknown; split?: unknown } | null): Doc {
  const cur = d.items.find((i) => i.id === tileId);
  if (!cur) return d;
  const next = patch === null || typeof patch !== "object" ? undefined : storableWidgetStyle(patchWidgetStyle(cur.style, patch));
  if (JSON.stringify(next ?? null) === JSON.stringify(cur.style ?? null)) return d;
  return touch(d, { items: d.items.map((i) => { if (i.id !== tileId) return i; const { style: _old, ...rest } = i; return next ? { ...rest, style: next } : rest; }) });
}

export type PlaceResult = { doc: Doc; placed: true; id: string; index: number } | { doc: Doc; placed: false; reason: "full" | "invalid" };

/**
 * Place a widget from the catalog (drag and drop, or Enter). With `cell` ({col, row} in a grid `cols` wide, default 4) the tile goes
 * where the dense packing puts it on that cell and the others reflow after it (`insertIndexForCell`); without, at the end. Refuses
 * with `full` at MAX_ITEMS and `invalid` for an empty app or widget id (the doc is returned unchanged). An unknown `size` is `m`.
 * Placement rules (a widget's `placements`, whether its app is installed) are the caller's.
 */
export function placeFromCatalog(d: Doc, o: { app: string; widget: string; size: Size; cell?: { col: number; row: number }; cols?: Cols; style?: unknown; input?: Record<string, unknown> }): PlaceResult {
  if (typeof o.app !== "string" || typeof o.widget !== "string" || !o.app || !o.widget) return { doc: d, placed: false, reason: "invalid" };
  if (d.items.length >= MAX_ITEMS) return { doc: d, placed: false, reason: "full" };
  const sz = size(o.size);
  const inst: Instance = { id: uid(), ref: { t: "app", app: o.app.slice(0, 200), widget: o.widget.slice(0, 200) }, size: sz };
  if (o.input && isObj(o.input)) inst.input = o.input;
  const style = o.style === undefined ? undefined : storableWidgetStyle(o.style);
  if (style) inst.style = style;
  // The cell is one of the grid as it is drawn: a stack takes one spot there, however many tiles are in it.
  const spots = spotHolders(d.items), at = o.cell ? insertIndexForCell(spots, sz, o.cell, o.cols ?? 4) : spots.length;
  const index = at >= spots.length ? d.items.length : d.items.indexOf(spots[at]);
  return { doc: addInstance(d, inst, index), placed: true, id: inst.id, index };
}

export const upsertCustom = (d: Doc, w: CustomWidget): Doc => touch(d, { customs: { ...d.customs, [w.id]: w } });
export const dropUnusedCustoms = (d: Doc): Doc => {
  const used = new Set(d.items.filter((i) => i.ref.t === "custom").map((i) => (i.ref as { id: string }).id));
  const customs = Object.fromEntries(Object.entries(d.customs).filter(([id]) => used.has(id)));
  return Object.keys(customs).length === Object.keys(d.customs).length ? d : { ...d, customs };
};

export function newCustom(p: Omit<CustomWidget, "id">): CustomWidget { return { id: uid("c"), ...p }; }

// ---------------------------------------------------------------- reading what is stored or imported (never trusted)
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const s = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length ? cut(v, max) : undefined);
const size = (v: unknown, fallback: Size = "m"): Size => ((SIZES as unknown[]).includes(v) ? (v as Size) : fallback);

function cleanMap(v: unknown): MapSpec {
  if (!isObj(v)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === "string") out[k] = cut(val, 300);
    else if (k === "item" && isObj(val)) out[k] = Object.fromEntries(Object.entries(val).filter(([, x]) => typeof x === "string").map(([kk, x]) => [kk, cut(x as string, 300)]));
    else if (k === "series" && isObj(val)) out[k] = Object.fromEntries(Object.entries(val).filter(([, x]) => typeof x === "string").map(([kk, x]) => [kk, cut(x as string, 300)]));
    else if (k === "columns" && Array.isArray(val)) out[k] = val.filter(isObj).slice(0, 12).map((c) => ({ title: s(c.title, 60) ?? "", path: s(c.path, 300) ?? "" }));
  }
  return out as MapSpec;
}

function cleanCustom(id: string, v: unknown): CustomWidget | null {
  if (!isObj(v) || !isObj(v.source)) return null;
  const action = s(v.source.action, 200);
  const template = v.template as Kind;
  if (!action || !KINDS.includes(template)) return null;
  const refresh = typeof v.refreshSec === "number" && Number.isFinite(v.refreshSec) ? (v.refreshSec <= 0 ? 0 : Math.max(MIN_REFRESH, Math.min(86400, Math.round(v.refreshSec)))) : 300;
  const w: CustomWidget = { id, title: s(v.title, 80) ?? "Widget", source: { action, ...(isObj(v.source.input) ? { input: v.source.input } : {}) }, template, map: cleanMap(v.map), refreshSec: refresh };
  const description = s(v.description, 200); if (description) w.description = description;
  const appId = s(v.appId, 200); if (appId) w.appId = appId;
  return w;
}

function cleanRef(v: unknown): WidgetRef | null {
  if (!isObj(v)) return null;
  if (v.t === "builtin" && typeof v.id === "string" && builtinSpec(v.id)) return { t: "builtin", id: v.id };
  if (v.t === "app" && typeof v.app === "string" && typeof v.widget === "string") return { t: "app", app: v.app.slice(0, 200), widget: v.widget.slice(0, 200) };
  if (v.t === "custom" && typeof v.id === "string") return { t: "custom", id: v.id.slice(0, 100) };
  if (v.t === "action" && typeof v.app === "string" && typeof v.action === "string" && v.app && v.action) {
    return { t: "action", app: v.app.slice(0, 200), action: v.action.slice(0, 200), label: s(v.label, 60) ?? v.action.slice(0, 60), ...(isObj(v.input) ? { input: v.input } : {}) };
  }
  return null;
}

/** Bring anything that was stored or pasted into a valid Doc; unknown or broken parts are dropped, never thrown. */
export function sanitizeDoc(raw: unknown): Doc | null {
  if (!isObj(raw) || !Array.isArray(raw.items)) return null;
  const customs: Record<string, CustomWidget> = {};
  if (isObj(raw.customs)) for (const [id, c] of Object.entries(raw.customs).slice(0, MAX_CUSTOMS)) { if (!/^[\w-]{1,100}$/.test(id)) continue; const w = cleanCustom(id, c); if (w) customs[id] = w; }
  const seen = new Set<string>();
  const items: Instance[] = [];
  for (const it of raw.items.slice(0, MAX_ITEMS)) {
    if (!isObj(it)) continue;
    const ref = cleanRef(it.ref);
    if (!ref || (ref.t === "custom" && !customs[ref.id])) continue;
    let id = s(it.id, 100) && /^[\w-]+$/.test(it.id as string) ? (it.id as string) : uid();
    if (seen.has(id)) id = uid();
    seen.add(id);
    const inst: Instance = { id, ref, size: size(it.size) };
    if (isObj(it.input)) inst.input = it.input;
    const title = s(it.title, 80); if (title) inst.title = title;
    if (isObj(it.style)) { const st = storableWidgetStyle(it.style); if (st) inst.style = st; }
    Object.assign(inst, readStack(it));
    items.push(inst);
  }
  return { v: 1, items: tidyStacks(items), customs, edited: raw.edited !== false, ...(Array.isArray(raw.inboxSeen) ? { inboxSeen: raw.inboxSeen.filter((x): x is string => typeof x === "string" && /^[\w-]{1,100}$/.test(x)) } : {}), seeded: Array.isArray(raw.seeded) ? raw.seeded.filter((x): x is string => typeof x === "string").slice(0, 60) : [] };
}

/** The tiles of a stored dashboard that `sanitizeDoc` leaves out, with their own widgets: a newer Mini's, or damaged. They are the person's all the same. */
export interface OddTiles { items: unknown[]; customs: Record<string, unknown> }
export function oddTiles(raw: unknown): OddTiles | null {
  const read = sanitizeDoc(raw);
  if (!read || !isObj(raw) || !Array.isArray(raw.items)) return null;
  const kept = isObj(raw.customs) ? raw.customs : {}, customs: Record<string, unknown> = {};
  const items = raw.items.filter((it, n) => {
    if (!isObj(it) || (n < MAX_ITEMS && sanitizeDoc({ items: [it], customs: read.customs })?.items.length)) return false;
    const ref = isObj(it.ref) && it.ref.t === "custom" ? String(it.ref.id) : "";
    if (ref && !Object.hasOwn(kept, ref)) return false; // its widget is gone, so nothing is left of it
    if (ref) customs[ref] = kept[ref];
    return true;
  });
  return items.length ? { items, customs } : null;
}
/** What is stored for `d`, with the tiles it cannot show behind the others. */
export const withOddTiles = (d: Doc, odd: OddTiles | null): unknown => (odd ? { ...d, items: [...d.items, ...odd.items], customs: { ...odd.customs, ...d.customs } } : d);

export function exportDoc(d: Doc, now = Date.now()): string {
  return JSON.stringify({ format: EXPORT_FORMAT, exportedAt: new Date(now).toISOString(), dashboard: { items: d.items, customs: d.customs } }, null, 2);
}

export type Imported = { ok: true; doc: Doc; widgets: number; custom: number } | { ok: false; error: string };

export function parseImport(text: string): Imported {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: "That is not valid JSON. Paste a dashboard exported from Mini." }; }
  if (!isObj(raw)) return { ok: false, error: "That file does not look like a dashboard." };
  if (raw.format !== undefined && raw.format !== EXPORT_FORMAT) return { ok: false, error: "That dashboard was made by a newer version of Mini and cannot be read here." };
  const body = isObj(raw.dashboard) ? raw.dashboard : raw;
  const doc = sanitizeDoc({ ...body, edited: true });
  if (!doc) return { ok: false, error: "That file does not look like a dashboard." };
  return { ok: true, doc, widgets: doc.items.length, custom: Object.keys(doc.customs).length };
}
