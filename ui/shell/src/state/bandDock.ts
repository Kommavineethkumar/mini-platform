// The top bar's docked view: one app view kept in a strip right under the top bar of the main window, so it stays in
// sight whatever the workspace shows. It is not part of the layout (no column, no dock, no saved layout carries it):
// it is this device's choice, kept in local storage, and folds to a chip in the bar.
import { signal } from "@preact/signals";
import type { ViewItem } from "./layout";

/** The frame id of the docked view. One at a time, so one id. */
export const BAND_DOCK_ID = "v_banddock";
/** Height of the strip under the top bar, in px: where it starts, and how far a person can drag or key it. */
export const BAND_DOCK_H = 300;
export const BAND_DOCK_MIN_H = 120;
export const BAND_DOCK_MAX_H = 720;
/** One arrow-key press on the strip's lower edge. */
export const BAND_DOCK_STEP = 16;
const KEY = "mini.shell.bandDock";
const MAX_PARAMS = 6000;

export interface BandDock { appId: string; viewId: string; params?: unknown; title?: string; folded?: boolean; height?: number }

/** A strip height inside the allowed range, in whole px. */
export const clampBandDockHeight = (h: number): number => Math.round(Math.min(BAND_DOCK_MAX_H, Math.max(BAND_DOCK_MIN_H, h)));

const isId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(v);

/** Validate a stored or received docked view. Anything malformed is "nothing docked". */
export function parseBandDock(raw: unknown): BandDock | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isId(r.appId) || !isId(r.viewId) || r.appId === "core") return null;
  const out: BandDock = { appId: r.appId, viewId: r.viewId };
  if (r.params !== undefined && r.params !== null) {
    let size = 0;
    try { size = JSON.stringify(r.params)?.length ?? 0; } catch { return null; }
    if (!size || size > MAX_PARAMS) return null;
    out.params = r.params;
  }
  if (typeof r.title === "string" && r.title.trim()) out.title = r.title.trim().slice(0, 200);
  if (r.folded === true) out.folded = true;
  if (typeof r.height === "number" && Number.isFinite(r.height)) out.height = clampBandDockHeight(r.height);
  return out;
}

function load(): BandDock | null {
  try { return parseBandDock(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { return null; }
}

export const bandDock = signal<BandDock | null>(load());
/** True while the strip's lower edge is being dragged (frames follow live and take no pointer input). */
export const bandDockResizing = signal(false);

function save(v: BandDock | null) {
  bandDock.value = v;
  try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* private mode: lasts until reload */ }
}

/** Dock a view under the top bar. Refused (false) when one is already there or the view is not valid. */
export function setBandDock(raw: unknown): boolean {
  if (bandDock.value) return false;
  const v = parseBandDock(raw);
  if (!v) return false;
  save({ ...v, folded: undefined });
  return true;
}
export function clearBandDock() { save(null); }
export function foldBandDock(folded: boolean) {
  const v = bandDock.value;
  if (v && !!v.folded !== folded) save({ ...v, folded: folded || undefined });
}

/** Change the strip's height. `remember: false` follows a drag without writing storage on every move. */
export function sizeBandDock(height: number, remember = true) {
  const v = bandDock.value;
  if (!v) return;
  const next = { ...v, height: clampBandDockHeight(height) };
  if (remember) save(next); else if (next.height !== v.height) bandDock.value = next;
}

/** The docked view as a frame item (the frame layer mounts it like any other view). */
export const bandDockItem = (v: BandDock): ViewItem => ({ id: BAND_DOCK_ID, appId: v.appId, viewId: v.viewId, slot: "pane", ...(v.params !== undefined ? { params: v.params } : {}) });
