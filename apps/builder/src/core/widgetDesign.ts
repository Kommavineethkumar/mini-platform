// BLD-05: the author's choices for a widget tile — which action feeds it and which sizes it offers — kept on the draft and laid
// over the blueprint's widget when the manifest is built. Pure, so the manifest stays a function of the draft.
//
// The face (a number, a list, a ring…) is the `kind` of data the action returns, so it is chosen in the worker code, not here.

import type { Draft } from "./types";

/** The sizes an author may offer here: one cell, two cells wide, two by two. */
export const DESIGN_SIZES = ["s", "m", "l"] as const;
export type DesignSize = (typeof DESIGN_SIZES)[number];
export const DESIGN_SIZE_LABEL: Record<DesignSize, string> = { s: "Small", m: "Medium", l: "Large" };

/** One widget's choices. Anything absent keeps the blueprint's value. */
export interface WidgetDesign {
  action?: string;
  sizes?: DesignSize[];
  defaultSize?: DesignSize;
}

interface ManifestAction { id: string; title?: string; sideEffect?: string }
interface ManifestWidget { id: string; action: string; sizes?: string[]; defaultSize?: string; [k: string]: unknown }

const isSize = (s: unknown): s is DesignSize => typeof s === "string" && (DESIGN_SIZES as readonly string[]).includes(s);

/** Actions a widget may read: the manifest's own actions that change nothing. A widget refreshes on its own, so it must be safe to run. */
export function dataActions(manifest: Record<string, unknown>): ManifestAction[] {
  const all = Array.isArray(manifest.actions) ? (manifest.actions as ManifestAction[]) : [];
  return all.filter((a) => a && typeof a.id === "string" && (a.sideEffect ?? "none") === "none");
}

/** The widget with the author's choices laid over it. A choice that no longer fits (an action that is gone) is left out. */
export function designWidget(w: ManifestWidget, design: WidgetDesign | undefined, actions: ManifestAction[]): ManifestWidget {
  if (!design) return w;
  const out: ManifestWidget = { ...w };
  if (design.action && actions.some((a) => a.id === design.action)) out.action = design.action;
  const sizes = (design.sizes ?? []).filter(isSize);
  if (sizes.length) out.sizes = DESIGN_SIZES.filter((s) => sizes.includes(s));
  const offered = out.sizes ?? [];
  if (design.defaultSize && (!offered.length || offered.includes(design.defaultSize))) out.defaultSize = design.defaultSize;
  else if (out.defaultSize && offered.length && !offered.includes(out.defaultSize)) out.defaultSize = offered[0];
  return out;
}

/** Every widget in a manifest with the draft's choices applied. */
export function applyWidgetDesign(manifest: Record<string, unknown>, d: Draft): void {
  if (!d.widgetDesign || !Array.isArray(manifest.widgets)) return;
  const actions = dataActions(manifest);
  manifest.widgets = (manifest.widgets as ManifestWidget[]).map((w) => designWidget(w, d.widgetDesign?.[w.id], actions));
}

/** A new draft with one widget's choices changed. An empty choice set is dropped, so a draft that changed nothing stays as it was. */
export function setWidgetDesign(d: Draft, id: string, patch: WidgetDesign): Draft {
  const cur = { ...(d.widgetDesign?.[id] ?? {}), ...patch };
  for (const k of Object.keys(cur) as (keyof WidgetDesign)[]) if (cur[k] === undefined) delete cur[k];
  const all = { ...(d.widgetDesign ?? {}) };
  if (Object.keys(cur).length) all[id] = cur;
  else delete all[id];
  const { widgetDesign: _drop, ...rest } = d;
  return Object.keys(all).length ? { ...rest, widgetDesign: all } : rest;
}

/** Offer or stop offering one size. The last size cannot be taken away: a widget needs one. */
export function toggleSize(current: readonly string[], size: DesignSize, on: boolean): DesignSize[] {
  const now = current.filter(isSize);
  const next = on ? [...new Set([...now, size])] : now.filter((s) => s !== size);
  return next.length ? DESIGN_SIZES.filter((s) => next.includes(s)) : now;
}

/** A stored value back into choices, leniently: anything that is not one is dropped. */
export function reviveWidgetDesign(raw: unknown): Record<string, WidgetDesign> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, WidgetDesign> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    const one: WidgetDesign = {};
    if (typeof r.action === "string" && r.action) one.action = r.action;
    if (Array.isArray(r.sizes)) { const s = r.sizes.filter(isSize); if (s.length) one.sizes = DESIGN_SIZES.filter((x) => s.includes(x)); }
    if (isSize(r.defaultSize)) one.defaultSize = r.defaultSize;
    if (Object.keys(one).length) out[id] = one;
  }
  return Object.keys(out).length ? out : undefined;
}
