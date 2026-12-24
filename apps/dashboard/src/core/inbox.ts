// "Ask the agent to build this widget": the Agent finishes by calling `dashboard.widget.add.v1` with a widget spec. That
// headless action writes the spec to an inbox in this app's kv; the open Dashboard (or the next one to open) turns the inbox
// into widgets. One writer per key, so the worker and the view never overwrite each other's dashboard.
import { cleanDashboardPart } from "@mini/types/layoutBundle";
import { MAX_CUSTOMS, MAX_ITEMS, addInstance, dropUnusedCustoms, refKey, sanitizeDoc, setOrder, setSize, toTop, uid, upsertCustom } from "./doc";
import { docFromPart } from "./layoutPart";
import { KIND_DEFAULT_SIZE, builtinSpec } from "./builtins";
import { type CustomWidget, type Doc, type Instance, type Size, type WidgetDecl, type WidgetRef, SIZES } from "./types";

export const INBOX_KEY = "dashboard.inbox.v1";
export const INBOX_PREFIX = "dashboard.inbox.v2.";
export const MAX_INBOX = 20;
/** The id of a queued tile, which the tile on the Dashboard keeps, so the way back finds it. */
const QUEUED_TILE = /^t_[\w-]{1,98}$/;
const TILE = /^[\w-]{1,100}$/;
/** This app: its built-in widgets go by it where an app and a widget are named. */
export const DASHBOARD_APP = "dev.mini.dashboard";

/** A tile for the Dashboard from the shell's Widget Gallery or the Agent: an app's widget, or a pinned action (AK8). */
export type TileSpec = { kind: "widget"; app: string; widget: string; size?: string } | { kind: "action"; app: string; action: string; label?: string; input?: Record<string, unknown>; size?: string };

export interface WidgetSpec { title: string; description?: string; action: string; input?: Record<string, unknown>; template: string; map?: Record<string, unknown>; refreshSec?: number; size?: string }

/** Queue a spec (worker side). Returns what was stored, or a message saying what is wrong with the spec. */
export function queueSpec(inbox: unknown, spec: unknown): { inbox: unknown[]; entry?: Record<string, unknown>; error?: string } {
  const list = Array.isArray(inbox) ? inbox.slice(-(MAX_INBOX - 1)) : [];
  const s = spec as Record<string, unknown> | null;
  if (!s || typeof s !== "object") return { inbox: list, error: "The widget spec must be an object." };
  const probe = sanitizeDoc({ items: [{ id: "x", ref: { t: "custom", id: "x" }, size: "m" }], customs: { x: { title: s.title, description: s.description, source: { action: s.action, input: s.input }, template: s.template, map: s.map, refreshSec: s.refreshSec } } });
  const custom = probe?.customs.x;
  if (!custom) return { inbox: list, error: 'A widget needs a "title", a source "action" and a "template" (metric, list, chart, table, markdown, progress or timeline).' };
  const entry = { id: uid("c"), custom: { ...custom, id: undefined }, size: typeof s.size === "string" ? s.size : undefined, at: Date.now() };
  return { inbox: [...list, entry], entry };
}

/** Queue a tile (worker side). Returns the entry, or a message saying what is wrong. */
export function queueTile(inbox: unknown, spec: unknown): { inbox: unknown[]; entry?: Record<string, unknown>; error?: string } {
  const list = Array.isArray(inbox) ? inbox.slice(-(MAX_INBOX - 1)) : [];
  const t = spec as Record<string, unknown> | null;
  const id = (v: unknown) => (typeof v === "string" && /^[\w.-]{1,200}$/.test(v) ? v : undefined);
  const size = typeof t?.size === "string" ? t.size : undefined;
  let tile: Record<string, unknown> | undefined;
  if (t && t.kind === "widget" && id(t.app) && id(t.widget)) tile = { kind: "widget", app: t.app, widget: t.widget };
  else if (t && t.kind === "action" && id(t.app) && id(t.action)) {
    tile = { kind: "action", app: t.app, action: t.action, label: typeof t.label === "string" && t.label ? t.label.slice(0, 60) : t.action, ...(t.input && typeof t.input === "object" && !Array.isArray(t.input) ? { input: t.input } : {}) };
  }
  if (!tile) return { inbox: list, error: 'A tile needs a "kind" of "widget" (with "app" and "widget") or "action" (with "app" and "action").' };
  const entry = { id: uid("t"), tile: { ...tile, ...(size ? { size } : {}) }, at: Date.now() };
  return { inbox: [...list, entry], entry };
}

const notThere = (ids: readonly string[], field = "ids") => `Wrong "${field}": there is no widget ${ids.slice(0, 3).map((x) => `“${x.slice(0, 40)}”`).join(" or ")} on the Dashboard. Take it from dashboard.widgets.list.v1.`;
/** The ids that are neither on the Dashboard nor of a tile that may still wait to be added. */
const strangers = (ids: readonly string[], doc: Doc | null) => ids.filter((x) => !QUEUED_TILE.test(x) && !doc?.items.some((i) => i.id === x));

/**
 * Queue taking tiles off (worker side): the ones an add answered, and with `doc`, the Dashboard as it is kept, any that is on it. The
 * Dashboard takes out those tiles and no other.
 */
export function queueTileRemoval(input: unknown, doc?: Doc | null): { entry?: Record<string, unknown>; error?: string } {
  const ids = (input as { ids?: unknown } | null)?.ids;
  const asked = Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === "string" && TILE.test(x)))].slice(0, MAX_ITEMS) : [];
  const wrong = doc === undefined ? [] : strangers(asked, doc);
  if (wrong.length) return { error: notThere(wrong) };
  const queued = doc === undefined ? asked.filter((x) => QUEUED_TILE.test(x)) : asked;
  if (!queued.length) return { error: 'Removing needs "ids": the ids from dashboard.widgets.list.v1, or the ones that adding the tiles answered.' };
  return { entry: { id: uid("r"), untile: queued, ...(queued.some((x) => !QUEUED_TILE.test(x)) ? { any: true } : {}), at: Date.now() } };
}

/** A tile as it was when it was taken off, for its way back: where it stood, and what a widget of the person's own is made of. */
export interface OffTile { item: Instance; index: number; custom?: CustomWidget }
export interface OffTiles { at: number; tiles: OffTile[] }
/** Where the worker keeps them, under the id of the removal, and for how long and how many. */
export const OFF_PREFIX = "dashboard.off.v1.";
export const OFF_DAYS = 30;
export const MAX_OFF = 20;

export function tilesOff(doc: Doc | null, ids: readonly string[]): OffTile[] {
  return (doc?.items ?? []).flatMap((item, index) => {
    if (!ids.includes(item.id)) return [];
    const custom = item.ref.t === "custom" ? doc?.customs[item.ref.id] : undefined;
    return [{ item, index, ...(custom ? { custom } : {}) }];
  });
}
/** Queue putting back what a removal took off (worker side). */
export const queueTileReturn = (off: OffTiles): Record<string, unknown> => ({ id: uid("b"), back: off.tiles, at: Date.now() });

export interface TileChange { id: string; size?: Size; position?: "first" | "last" | number }

/** The sizes a tile may have: its widget's own. Any, for one whose app does not say. */
export function sizesFor(ref: WidgetRef, available: readonly WidgetDecl[]): readonly Size[] {
  if (ref.t === "builtin") return builtinSpec(ref.id)?.sizes ?? ["m"];
  if (ref.t === "app") return available.find((w) => w.appId === ref.app && w.id === ref.widget)?.sizes ?? SIZES;
  return ref.t === "action" ? ["s", "m"] : SIZES;
}

/** Queue another size or place for a tile (worker side). What an app's widget may be is known only to the Dashboard, which leaves a size it can't have. */
export function queueTileChange(input: unknown, doc: Doc | null): { entry?: Record<string, unknown>; error?: string } {
  const o = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof o.id !== "string" || !TILE.test(o.id)) return { error: 'Changing a widget needs its "id", from dashboard.widgets.list.v1.' };
  if (strangers([o.id], doc).length) return { error: notThere([o.id], "id") };
  const size = o.size === undefined ? undefined : SIZES.find((z) => z === o.size);
  if (o.size !== undefined && !size) return { error: '"size" is s, m, l or xl.' };
  const to = o.position;
  if (to !== undefined && to !== "first" && to !== "last" && !(typeof to === "number" && Number.isInteger(to) && to >= 1)) return { error: '"position" is first, last or a place in the list, counted from 1.' };
  if (!size && to === undefined) return { error: 'Give a "size", a "position" or both.' };
  const item = doc?.items.find((i) => i.id === o.id), may = item && item.ref.t !== "app" ? sizesFor(item.ref, []) : SIZES;
  if (size && !may.includes(size)) return { error: `This widget only comes in ${may.join(", ")}.` };
  return { entry: { id: uid("m"), move: { id: o.id, ...(size ? { size } : {}), ...(to !== undefined ? { position: to } : {}) } satisfies TileChange, at: Date.now() } };
}

/** Queue a shared layout's Dashboard part (worker side; shareable layouts). It replaces the widgets when the Dashboard next opens. */
export function queueLayout(input: unknown): { entry?: Record<string, unknown>; error?: string } {
  const o = input as Record<string, unknown> | null;
  const part = o && typeof o === "object" ? cleanDashboardPart(o) : null;
  if (!part) return { error: 'A layout needs "items": [{"widget": "builtin:clock", "size": "m"}, …].' };
  const name = typeof o!.name === "string" && o!.name.trim() ? o!.name.trim().slice(0, 60) : "Shared layout";
  return { entry: { id: uid("l"), layout: { name, items: part.items }, at: Date.now() } };
}

/** What a queue came to. `before`: the Dashboard with what was added but not yet what was taken off, put back or changed, which one Undo takes back. */
export interface Applied { doc: Doc; added: string[]; consumed: number[]; before?: Doc; said?: string }

/** Take off, put back, resize and move, in the order asked. `said`: what the person is told, for what they did not do by "Take back" themselves. */
function arrange(doc: Doc, inbox: readonly unknown[], available: readonly WidgetDecl[], consumed: number[]): { doc: Doc; said?: string } {
  let d = doc;
  const n = { off: 0, back: 0, changed: 0 };
  for (const [index, raw] of inbox.entries()) {
    const e = raw as { untile?: unknown; any?: unknown; back?: unknown; move?: unknown } | null;
    if (!e || typeof e !== "object") continue;
    const { untile, back, move } = e;
    if (Array.isArray(untile)) {
      consumed.push(index);
      const items = d.items.filter((i) => !((e.any === true || QUEUED_TILE.test(i.id)) && untile.includes(i.id)));
      if (items.length === d.items.length) continue;
      if (e.any === true) n.off += d.items.length - items.length;
      d = dropUnusedCustoms({ ...d, items, edited: true });
    } else if (Array.isArray(back)) {
      consumed.push(index);
      for (const t of back as Partial<OffTile>[]) {
        // Read as a stored dashboard is: kept data is never trusted.
        const one = sanitizeDoc({ items: [t?.item], customs: t?.custom ? { [t.custom.id]: t.custom } : {} }), item = one?.items[0];
        if (!one || !item || d.items.length >= MAX_ITEMS || d.items.some((i) => i.id === item.id)) continue;
        const custom = item.ref.t === "custom" ? one.customs[item.ref.id] : undefined;
        const at = typeof t.index === "number" && Number.isInteger(t.index) ? Math.max(0, Math.min(t.index, d.items.length)) : d.items.length;
        d = addInstance(custom ? upsertCustom(d, custom) : d, item, at);
        n.back += 1;
      }
    } else if (typeof move === "object" && move !== null) {
      consumed.push(index);
      const { id, size, position } = move as Partial<TileChange>, item = d.items.find((i) => i.id === id), was = d;
      if (!item) continue;
      const to = size && sizesFor(item.ref, available).includes(size) ? size : undefined;
      if (to && to !== item.size) d = setSize(d, item.id, to);
      const ids = d.items.map((i) => i.id).filter((x) => x !== item.id);
      if (position === "first") { const top = toTop(d.items, item.id); if (top) d = setOrder(d, top); }
      else if (position !== undefined) {
        ids.splice(position === "last" ? ids.length : Math.max(0, Math.min(Math.floor(position) - 1, ids.length)), 0, item.id);
        if (ids.some((x, i) => x !== d.items[i]?.id)) d = setOrder(d, ids);
      }
      if (d !== was) n.changed += 1;
    }
  }
  const kinds = [n.off, n.back, n.changed].filter(Boolean).length, one = (x: number, single: string, more: string) => (x === 1 ? `One widget ${single}` : `${x} widgets ${more}`);
  const said = kinds > 1 ? "The widgets on your Dashboard were changed" : n.off ? one(n.off, "was taken off your Dashboard", "were taken off your Dashboard")
    : n.back ? one(n.back, "is back on your Dashboard", "are back on your Dashboard") : n.changed ? one(n.changed, "was changed on your Dashboard", "were changed on your Dashboard") : undefined;
  return { doc: d, ...(said ? { said } : {}) };
}

/** An app and a widget as the Dashboard keeps them: one of its own built-in widgets, or an app's. */
const refOf = (app: string, widget: string): WidgetRef => {
  const own = app === DASHBOARD_APP ? builtinSpec(widget) : undefined;
  return own && !own.pinned ? { t: "builtin", id: own.id } : { t: "app", app, widget };
};
/** The size asked for where the widget has it, else the one it usually has. */
function sizeFor(ref: WidgetRef, asked: unknown, available: readonly WidgetDecl[]): Size {
  const size = SIZES.find((z) => z === asked), may = sizesFor(ref, available);
  if (size && may.includes(size)) return size;
  const usual = ref.t === "builtin" ? builtinSpec(ref.id)?.defaultSize : ref.t === "app" ? available.find((w) => w.appId === ref.app && w.id === ref.widget)?.defaultSize : undefined;
  return usual && may.includes(usual) ? usual : ref.t === "action" ? "s" : may.includes("m") ? "m" : may[0] ?? "m";
}

/** Turn queued specs into custom widgets and instances (view side). Returns the same doc when the inbox is empty or unusable. */
export function applyInbox(doc: Doc, inbox: unknown, available: WidgetDecl[] = []): Applied {
  if (!Array.isArray(inbox) || !inbox.length) return { doc, added: [], consumed: [] };
  // A layout the person chose to apply replaces the widgets first; tiles queued with it are added on top.
  let base = doc;
  const layoutAdded: string[] = [];
  const layoutUsed: number[] = [];
  for (const [index, raw] of inbox.entries()) {
    const e = raw as { id?: string; layout?: { name?: unknown; items?: unknown } };
    if (!e || typeof e !== "object" || !e.layout || typeof e.id !== "string") continue;
    const made = docFromPart(e.layout, available, base);
    layoutUsed.push(index);
    if (!made) continue;
    base = made.doc;
    layoutAdded.splice(0, layoutAdded.length, typeof e.layout.name === "string" ? e.layout.name : "Shared layout");
  }
  if (layoutUsed.length) {
    const rest = applyInbox(base, inbox.map((x, i) => (layoutUsed.includes(i) ? null : x)), available);
    return { ...rest, doc: layoutAdded.length ? { ...rest.doc, edited: true } : rest.doc, added: [...layoutAdded, ...rest.added], consumed: [...layoutUsed, ...rest.consumed].sort((a, b) => a - b) };
  }
  const customs = { ...doc.customs };
  const items: Instance[] = doc.items.slice();
  const added: string[] = [], addedIds: (string | undefined)[] = [];
  const consumed: number[] = [];
  for (const [index, raw] of inbox.entries()) {
    const e = raw as { id?: string; custom?: Record<string, unknown>; size?: string; tile?: Record<string, unknown> };
    if (e && typeof e === "object" && e.tile && typeof e.id === "string") {
      const t = e.tile;
      const ref: WidgetRef | null = t.kind === "widget" && typeof t.app === "string" && typeof t.widget === "string" ? refOf(t.app, t.widget)
        : t.kind === "action" && typeof t.app === "string" && typeof t.action === "string" ? { t: "action", app: t.app, action: t.action, label: typeof t.label === "string" ? t.label : t.action, ...(t.input && typeof t.input === "object" ? { input: t.input as Record<string, unknown> } : {}) } : null;
      if (!ref) continue;
      const key = refKey(ref);
      if (items.some((i) => refKey(i.ref) === key && JSON.stringify(i.ref) === JSON.stringify(ref))) { consumed.push(index); continue; }
      if (items.length >= MAX_ITEMS) continue;
      consumed.push(index);
      items.push({ id: QUEUED_TILE.test(e.id) && !items.some((i) => i.id === e.id) ? e.id : uid(), ref, size: sizeFor(ref, t.size, available) });
      addedIds.push(items[items.length - 1]?.id);
      added.push(ref.t === "action" ? ref.label : ref.t === "builtin" ? builtinSpec(ref.id)?.title ?? ref.id : `${(ref as { widget: string }).widget}`);
      continue;
    }
    if (!e || typeof e !== "object" || !e.custom || typeof e.id !== "string" || !/^[\w-]{1,100}$/.test(e.id)) continue;
    const probe = sanitizeDoc({ items: [{ id: "x", ref: { t: "custom", id: e.id }, size: "m" }], customs: { [e.id]: { ...e.custom, id: e.id } } });
    const c: CustomWidget | undefined = probe?.customs[e.id];
    if (!c) continue;
    if (customs[c.id]) { consumed.push(index); continue; }
    if (items.length >= MAX_ITEMS || Object.keys(customs).length >= MAX_CUSTOMS) continue;
    consumed.push(index);
    customs[c.id] = c;
    const size = (["s", "m", "l", "xl"] as const).find((z) => z === e.size) ?? KIND_DEFAULT_SIZE[c.template] ?? "m";
    items.push({ id: uid(), ref: { t: "custom", id: c.id }, size });
    addedIds.push(items[items.length - 1]?.id);
    added.push(c.title);
  }
  // Last, so a tile that was added and taken back while the Dashboard was closed never shows.
  const before: Doc = added.length ? { ...doc, customs, items, edited: true } : doc;
  const after = arrange(before, inbox, available, consumed);
  const moved = after.doc !== before;
  if (!added.length && !moved) return { doc, added, consumed: consumed.sort((a, b) => a - b) };
  const kept = moved ? added.filter((_, i) => after.doc.items.some((x) => x.id === addedIds[i])) : added;
  return { doc: after.doc, added: kept, consumed: consumed.sort((a, b) => a - b), ...(moved ? { before } : {}), ...(after.said ? { said: after.said } : {}) };
}
