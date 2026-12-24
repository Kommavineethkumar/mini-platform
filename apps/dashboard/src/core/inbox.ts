// "Ask the agent to build this widget": the Agent finishes by calling `dashboard.widget.add.v1` with a widget spec. That
// headless action writes the spec to an inbox in this app's kv; the open Dashboard (or the next one to open) turns the inbox
// into widgets. One writer per key, so the worker and the view never overwrite each other's dashboard.
import { cleanDashboardPart } from "@mini/types/layoutBundle";
import { MAX_CUSTOMS, MAX_ITEMS, refKey, sanitizeDoc, uid } from "./doc";
import { docFromPart } from "./layoutPart";
import { KIND_DEFAULT_SIZE } from "./builtins";
import type { CustomWidget, Doc, Instance, WidgetDecl, WidgetRef } from "./types";

export const INBOX_KEY = "dashboard.inbox.v1";
export const INBOX_PREFIX = "dashboard.inbox.v2.";
export const MAX_INBOX = 20;
/** The id of a queued tile, which the tile on the Dashboard keeps, so the way back finds it. */
const QUEUED_TILE = /^t_[\w-]{1,98}$/;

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

/** Queue the way back from `queueTile` (worker side): the ids it answered. The Dashboard takes out those tiles and no other. */
export function queueTileRemoval(input: unknown): { entry?: Record<string, unknown>; error?: string } {
  const ids = (input as { ids?: unknown } | null)?.ids;
  const queued = Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === "string" && QUEUED_TILE.test(x)))].slice(0, MAX_INBOX) : [];
  return queued.length ? { entry: { id: uid("r"), untile: queued, at: Date.now() } } : { error: 'Removing needs "ids": the ids that adding the tiles answered.' };
}

/** Queue a shared layout's Dashboard part (worker side; shareable layouts). It replaces the widgets when the Dashboard next opens. */
export function queueLayout(input: unknown): { entry?: Record<string, unknown>; error?: string } {
  const o = input as Record<string, unknown> | null;
  const part = o && typeof o === "object" ? cleanDashboardPart(o) : null;
  if (!part) return { error: 'A layout needs "items": [{"widget": "builtin:clock", "size": "m"}, …].' };
  const name = typeof o!.name === "string" && o!.name.trim() ? o!.name.trim().slice(0, 60) : "Shared layout";
  return { entry: { id: uid("l"), layout: { name, items: part.items }, at: Date.now() } };
}

/**
 * Turn queued specs into custom widgets and instances (view side). Returns the same doc when the inbox is empty or unusable.
 * `added`: the titles, for the message; "" for a widget no app here has said the title of yet.
 */
export function applyInbox(doc: Doc, inbox: unknown, available: WidgetDecl[] = []): { doc: Doc; added: string[]; consumed: number[] } {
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
    return { doc: layoutAdded.length ? { ...rest.doc, edited: true } : rest.doc, added: [...layoutAdded, ...rest.added], consumed: [...layoutUsed, ...rest.consumed].sort((a, b) => a - b) };
  }
  const customs = { ...doc.customs };
  let items: Instance[] = doc.items.slice();
  const added: string[] = [];
  const consumed: number[] = [];
  // Taken back before the Dashboard was open: never put there, so the same tile added once more after that is not taken for a double.
  // Those on the Dashboard already go first, for the same reason.
  const undone = new Set(inbox.flatMap((x) => { const ids = (x as { untile?: unknown } | null)?.untile; return Array.isArray(ids) ? ids : []; }));
  let gone = 0;
  for (const [index, raw] of inbox.entries()) {
    const ids = (raw as { untile?: unknown } | null)?.untile;
    if (!Array.isArray(ids)) continue;
    consumed.push(index);
    const left = items.filter((i) => !(QUEUED_TILE.test(i.id) && ids.includes(i.id)));
    gone += items.length - left.length;
    items = left;
  }
  for (const [index, raw] of inbox.entries()) {
    const e = raw as { id?: string; custom?: Record<string, unknown>; size?: string; tile?: Record<string, unknown> };
    if (e && typeof e === "object" && e.tile && typeof e.id === "string") {
      if (QUEUED_TILE.test(e.id) && undone.has(e.id)) { consumed.push(index); continue; }
      const t = e.tile;
      const sz = (["s", "m", "l", "xl"] as const).find((z) => z === t.size) ?? "m";
      const ref: WidgetRef | null = t.kind === "widget" && typeof t.app === "string" && typeof t.widget === "string" ? { t: "app", app: t.app, widget: t.widget }
        : t.kind === "action" && typeof t.app === "string" && typeof t.action === "string" ? { t: "action", app: t.app, action: t.action, label: typeof t.label === "string" ? t.label : t.action, ...(t.input && typeof t.input === "object" ? { input: t.input as Record<string, unknown> } : {}) } : null;
      if (!ref) continue;
      const key = refKey(ref);
      if (items.some((i) => refKey(i.ref) === key && JSON.stringify(i.ref) === JSON.stringify(ref))) { consumed.push(index); continue; }
      if (items.length >= MAX_ITEMS) continue;
      consumed.push(index);
      items.push({ id: QUEUED_TILE.test(e.id) && !items.some((i) => i.id === e.id) ? e.id : uid(), ref, size: ref.t === "action" ? (sz === "s" || sz === "m" ? sz : "s") : sz });
      added.push(ref.t === "action" ? ref.label : available.find((d) => d.appId === t.app && d.id === t.widget)?.title ?? String(t.widget));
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
    added.push(c.title);
  }
  consumed.sort((a, b) => a - b);
  return { doc: added.length || gone ? { ...doc, customs, items, edited: true } : doc, added, consumed };
}
