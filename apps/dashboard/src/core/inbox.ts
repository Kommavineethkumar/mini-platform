// "Ask the agent to build this widget": the Agent finishes by calling `dashboard.widget.add.v1` with a widget spec. That
// headless action writes the spec to an inbox in this app's kv; the open Dashboard (or the next one to open) turns the inbox
// into widgets. One writer per key, so the worker and the view never overwrite each other's dashboard.
import { sanitizeDoc, uid } from "./doc";
import { KIND_DEFAULT_SIZE } from "./builtins";
import type { CustomWidget, Doc, Instance } from "./types";

export const INBOX_KEY = "dashboard.inbox.v1";
export const MAX_INBOX = 20;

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

/** Turn queued specs into custom widgets and instances (view side). Returns the same doc when the inbox is empty or unusable. */
export function applyInbox(doc: Doc, inbox: unknown): { doc: Doc; added: string[] } {
  if (!Array.isArray(inbox) || !inbox.length) return { doc, added: [] };
  const customs = { ...doc.customs };
  const items: Instance[] = doc.items.slice();
  const added: string[] = [];
  for (const raw of inbox) {
    const e = raw as { id?: string; custom?: Record<string, unknown>; size?: string };
    if (!e || typeof e !== "object" || !e.custom || typeof e.id !== "string" || !/^[\w-]{1,100}$/.test(e.id)) continue;
    const probe = sanitizeDoc({ items: [{ id: "x", ref: { t: "custom", id: e.id }, size: "m" }], customs: { [e.id]: { ...e.custom, id: e.id } } });
    const c: CustomWidget | undefined = probe?.customs[e.id];
    if (!c || customs[c.id]) continue;
    customs[c.id] = c;
    const size = (["s", "m", "l", "xl"] as const).find((z) => z === e.size) ?? KIND_DEFAULT_SIZE[c.template] ?? "m";
    items.push({ id: uid(), ref: { t: "custom", id: c.id }, size });
    added.push(c.title);
  }
  return added.length ? { doc: { ...doc, customs, items, edited: true }, added } : { doc, added };
}
