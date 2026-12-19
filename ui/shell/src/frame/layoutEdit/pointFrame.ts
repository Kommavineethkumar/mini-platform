// "Change it by pointing" inside app frames (docs/design/mini-vision/settings.html#point; CONTRACT § 5, "Pointing at an app's
// parts"). While pointing, the layer (PointOverlay.tsx) covers the window, so an app frame never sees the pointer. When the pointer
// is over a pane's body that holds an app frame, the shell asks the frame what is there: shell → app `point.at {x, y, seq}` in the
// frame's viewport. An app that named its parts (`mini.point.parts`) answers `point.part {seq, part}`: a label, a rect and the
// section of the app's own settings. The shell outlines that part (clipped to the frame), names it, and its panel opens the app's
// settings at that section (point.ts `openAppSettings`). An app that answers nothing stays one part, the pane, as before.
//
// Tab and the arrow keys reach the same parts (round fourteen): when pointing starts and after each step, the shell asks every app
// frame on screen for all its named parts (`point.list {seq}`; the app answers `point.parts {seq, parts}`), and `pointStops` puts
// each frame's parts, in reading order, right after its pane's body among the shell's parts. A frame that answers nothing is
// stepped over as one part, the pane.
//
// The same holds for the one app frame outside a pane (round forty-seven): while the Island app draws the island in the top bar's
// middle, that part (`shell.topband.centre`) holds the Island's frame as a pane's body holds its app's (`frameItemOf`), so pointing,
// Tab, ⌘, and "Change this…" reach the Island's pill and Voice button and its own settings.
//
// Only read: nothing here changes the app or its settings. point.ts drives it (and registers the `point.part` handler), so this
// file needs nothing from the pointing state.
import { signal } from "@preact/signals";
import { pointPartRows, type PointPart, type PointPartMessage, type PointPartsMessage } from "@mini/types/pointParts";
import { frameById, post, type FrameCtx } from "../bridge";
import { appById } from "../../state/store";
import { api } from "../../api/client";
import type { SettingDef } from "@mini/types";
import type { Rect } from "@mini/types/layoutEdit";
import { ISLAND_ITEM_ID } from "../voice/hostState";

/** A named part inside an app frame, as reported, with its box in the window (clipped to the frame). */
export interface FramePart { itemId: string; appId: string; part: PointPart; box: Rect }

/** The app part under the pointer now, while pointing. */
export const framePart = signal<FramePart | null>(null);
/** The app part whose panel is open (held from when it opened, so a late answer cannot swap the panel). */
export const heldFramePart = signal<FramePart | null>(null);

const esc = (s: string) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));

/** The layout item of a pane's body region, when the part is a pane's body (`shell.pane-body`). */
export function paneItemOf(el: Element | null): string | undefined {
  if (!el || el.getAttribute("data-mini-region") !== "shell.pane-body") return undefined;
  return el.closest<HTMLElement>(".pane[data-pane]")?.dataset.pane;
}

/** The app frame drawn for a layout item (it may live in the frame layer, not inside the pane's DOM). */
export function frameEl(itemId: string): HTMLIFrameElement | null {
  return typeof document === "undefined" ? null : document.querySelector<HTMLIFrameElement>(`iframe[data-item="${esc(itemId)}"]`);
}

/**
 * The frame item a shell part holds, whose own named parts pointing reaches: a pane's body holds its app's frame, and the top bar's
 * middle (`shell.topband.centre`) holds the Island app's frame while that app draws the island (round forty-seven: "an app outside a
 * pane"). The Island's frame counts only while the person can see it there: the shell hides it from people and the keyboard
 * (`aria-hidden`, `inert`) whenever the shell's own island, Voice or the Pointer tail shows instead.
 */
export function frameItemOf(el: Element | null): string | undefined {
  const pane = paneItemOf(el);
  if (pane || !el || el.getAttribute("data-mini-region") !== "shell.topband.centre") return pane;
  const iframe = frameEl(ISLAND_ITEM_ID);
  return iframe && !iframe.closest('[inert], [aria-hidden="true"]') ? ISLAND_ITEM_ID : undefined;
}

const rectOf = (el: Element): Rect => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };

/** A part's rect from the frame's viewport into the window, clipped to the frame. Null when nothing of it is inside. */
export function partBox(frame: Rect, rect: PointPart["rect"]): Rect | null {
  const x0 = Math.max(frame.x, frame.x + rect.x), y0 = Math.max(frame.y, frame.y + rect.y);
  const x1 = Math.min(frame.x + frame.w, frame.x + rect.x + rect.w), y1 = Math.min(frame.y + frame.h, frame.y + rect.y + rect.h);
  return x1 - x0 >= 2 && y1 - y0 >= 2 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** The frame asked last, the newest question and the newest answer taken (older answers are dropped). */
let asked: { itemId: string; seq: number } | null = null;
let seq = 0;
let taken = 0;
/** Last sequence from a retired pointing visit; a later visit must not take one of its replies. */
let retiredThrough = 0;
/** Frames told `point.at` since pointing started: each hears `point.end`. */
const told = new Set<string>();

const clear = () => { if (framePart.peek()) framePart.value = null; };

/**
 * The pointer is at (x, y) in the window over `target` (the part under it). Over a part that holds a running app frame (a pane's body,
 * or the island while the Island app draws it), ask that frame what is there; anywhere else forget the app part. Called on every
 * pointer move while pointing.
 */
export function probeFrame(target: HTMLElement | null, x: number, y: number): void {
  const itemId = frameItemOf(target);
  const ctx = itemId ? frameById(itemId) : undefined;
  const iframe = itemId ? frameEl(itemId) : null;
  if (!itemId || !ctx?.ready || !iframe) { asked = null; clear(); return; }
  const f = rectOf(iframe);
  if (x < f.x || y < f.y || x >= f.x + f.w || y >= f.y + f.h) { asked = null; clear(); return; }
  if (framePart.peek()?.itemId !== itemId) clear();
  asked = { itemId, seq: ++seq };
  told.add(itemId);
  post(ctx, { type: "point.at", x: x - f.x, y: y - f.y, seq: asked.seq });
}

/**
 * An answer from a frame. Taken only from the frame asked last, only while `active` (pointing, no panel open), and only when it is
 * newer than the last one taken and from this visit; its rect is placed over the frame and clipped to it.
 */
export function takeFramePart(ctx: FrameCtx, msg: PointPartMessage, active: boolean): void {
  if (!active || !asked || ctx.itemId !== asked.itemId || msg.seq > asked.seq || msg.seq <= taken || msg.seq <= retiredThrough) return;
  taken = msg.seq;
  const iframe = frameEl(ctx.itemId);
  const box = msg.part && iframe ? partBox(rectOf(iframe), msg.part.rect) : null;
  if (!msg.part || !box) { clear(); return; }
  framePart.value = { itemId: ctx.itemId, appId: ctx.appId, part: msg.part, box };
}

/** The app part outlined for `target` now, if any (`target` must be the part that holds the frame the part is in). */
export function framePartFor(target: HTMLElement | null, fp: FramePart | null = framePart.peek()): FramePart | null {
  return fp && frameItemOf(target) === fp.itemId ? fp : null;
}

/** A panel opens on `target`: hold its app part (if one is outlined there) for the panel. */
export function holdFramePart(target: HTMLElement): void { heldFramePart.value = framePartFor(target); }
/** The panel closed: let the held part go. */
export function releaseFramePart(): void { if (heldFramePart.peek()) heldFramePart.value = null; }
/** Forget the outlined app part (the keyboard moved to another part). */
export function clearFramePart(): void { asked = null; clear(); }

// ---- keyboard reach: every frame's named parts, for Tab and the arrow keys

/** Each frame's last asked `point.list` and its newest answer (rects in the frame's viewport, as they were when it answered). */
const lists = new Map<string, { asked: number; taken: number; parts: readonly PointPart[] }>();
/** Bumped whenever a frame's list is taken or the lists are forgotten, so the layer's map of every part redraws (PointOverlay.tsx). */
export const frameListsSeen = signal(0);

/**
 * Ask every app frame shown in one of `targets` (a pane's body with a running frame) for all its named parts. Called when pointing
 * starts and after each keyboard step, so the next step has fresh rects. A frame that never answers is stepped over as the pane.
 */
export function askFrameLists(targets: readonly HTMLElement[]): void {
  for (const el of targets) {
    const itemId = frameItemOf(el);
    const ctx = itemId ? frameById(itemId) : undefined;
    if (!itemId || !ctx?.ready || !frameEl(itemId)) continue;
    const prev = lists.get(itemId);
    const n = ++seq;
    lists.set(itemId, { asked: n, taken: prev?.taken ?? 0, parts: prev?.parts ?? [] });
    told.add(itemId);
    post(ctx, { type: "point.list", seq: n });
  }
}

/**
 * A frame's list of parts. Taken only from a frame asked, only for a question it was asked (never a `seq` beyond its last), only
 * when from this visit and newer than the list it replaces, and only while `active` (pointing is on).
 */
export function takeFrameList(ctx: FrameCtx, msg: PointPartsMessage, active: boolean): void {
  const l = lists.get(ctx.itemId);
  if (!active || !l || msg.seq > l.asked || msg.seq <= l.taken || msg.seq <= retiredThrough) return;
  lists.set(ctx.itemId, { asked: l.asked, taken: msg.seq, parts: msg.parts });
  frameListsSeen.value++;
}

/** One stop for Tab and the arrow keys: a shell part, or a named part inside the app frame of that pane's body. */
export interface PointStop { el: HTMLElement; fp: FramePart | null }

const byReading = (a: { box: Rect }, b: { box: Rect }) =>
  (Math.round(a.box.y) - Math.round(b.box.y)) || (Math.round(a.box.x) - Math.round(b.box.x)) || (b.box.w * b.box.h - a.box.w * a.box.h);

/**
 * The stops in reading order: each shell part, and after a pane's body the named parts its app listed (top to bottom, then left to
 * right, an outer part before its inner ones), placed over the frame where it is now and clipped to it. Parts wholly outside the
 * frame (scrolled away) are left out.
 */
export function pointStops(targets: readonly HTMLElement[]): PointStop[] {
  const out: PointStop[] = [];
  for (const el of targets) {
    out.push({ el, fp: null });
    const itemId = frameItemOf(el);
    const l = itemId ? lists.get(itemId) : undefined;
    const ctx = itemId ? frameById(itemId) : undefined;
    const iframe = itemId ? frameEl(itemId) : null;
    if (!itemId || !l?.parts.length || !ctx?.ready || !iframe) continue;
    const f = rectOf(iframe);
    const inner = l.parts
      .map((part) => ({ part, box: partBox(f, part.rect) }))
      .filter((x): x is { part: PointPart; box: Rect } => !!x.box)
      .sort(byReading);
    for (const { part, box } of inner) out.push({ el, fp: { itemId, appId: ctx.appId, part, box } });
  }
  return out;
}

/** The stop after (or before) the current one, wrapping. `curPart` is the app part outlined now inside `cur`, if any. */
export function stepStop(stops: readonly PointStop[], cur: HTMLElement | null, curPart: string | null, dir: 1 | -1): PointStop | null {
  if (!stops.length) return null;
  let i = cur ? stops.findIndex((s) => s.el === cur && (s.fp?.part.id ?? null) === curPart) : -1;
  // An app part the pointer found that the list does not hold (yet): step from its pane.
  if (i < 0 && cur) i = stops.findIndex((s) => s.el === cur && !s.fp);
  if (i < 0) return (dir > 0 ? stops[0] : stops[stops.length - 1]) ?? null;
  return stops[(i + dir + stops.length) % stops.length] ?? null;
}

/**
 * A part an app frame named with ⌘, (the gesture: `shell.key`'s `point`), placed over the frame where it is now and clipped to it.
 * Null when the frame is not a running pane's frame or nothing of the part is inside it.
 */
export function framePartOf(ctx: FrameCtx, part: PointPart): FramePart | null {
  const iframe = frameEl(ctx.itemId);
  if (!ctx.ready || !iframe || frameById(ctx.itemId) !== ctx) return null;
  const box = partBox(rectOf(iframe), part.rect);
  return box ? { itemId: ctx.itemId, appId: ctx.appId, part, box } : null;
}

/** Outline an app part reached with the keyboard (any pending answer to the pointer is dropped first). */
export function showFramePart(fp: FramePart): void { asked = null; framePart.value = fp; }

/** Pointing stopped: tell every frame that was asked, and forget everything. */
export function endFrameProbe(): void {
  retiredThrough = seq;
  for (const id of told) { const ctx = frameById(id); if (ctx?.ready) post(ctx, { type: "point.end" }); }
  told.clear();
  if (lists.size) { lists.clear(); frameListsSeen.value++; }
  asked = null;
  clear();
  releaseFramePart();
}

/** The app's name, for "Notes list · Notes". */
export const appNameOf = (appId: string): string => appById.value.get(appId)?.manifest.name ?? "This app";

/** One of the app's own settings, as the panel names it (and, for a plain choice, draws it: pointAppControls.ts). */
export interface AppSettingInfo { key: string; title: string; description?: string; type?: SettingDef["type"]; options?: string[]; default?: unknown }
/** Each app's own settings (manifest `settings`): the shell's app list is slim and leaves them out, so they are read once. */
const settingsCache = new Map<string, Promise<AppSettingInfo[]>>();
export function appSettingsOf(appId: string): Promise<AppSettingInfo[]> {
  let p = settingsCache.get(appId);
  if (!p) {
    const known = (appById.value.get(appId)?.manifest as { settings?: SettingDef[] } | undefined)?.settings;
    p = (known ? Promise.resolve(known) : api.app(appId).then((a) => a.manifest.settings ?? []))
      .then((defs) => defs.map((d) => ({
        key: d.key, title: d.title, type: d.type,
        ...(d.description ? { description: d.description } : {}),
        ...(Array.isArray(d.options) ? { options: d.options.map(String) } : {}),
        ...(d.default !== undefined ? { default: d.default } : {}),
      })))
      .catch(() => { settingsCache.delete(appId); return []; });
    settingsCache.set(appId, p);
  }
  return p;
}
/** The setting a part's row names, when the app declares it (only `section: "settings"` has rows). */
export function settingOfPart(defs: readonly AppSettingInfo[], part: Pick<PointPart, "section" | "row">): AppSettingInfo | undefined {
  return part.section === "settings" && part.row ? defs.find((d) => d.key === part.row) : undefined;
}

/**
 * Every setting a part names that the app declares, its `row` first and then its further `rows` (at most five; `pointPartRows`), as
 * the panel lists them. A key the manifest does not declare is left out, so the words always come from the app's own manifest.
 */
export function settingsOfPart(defs: readonly AppSettingInfo[], part: Pick<PointPart, "section" | "row" | "rows">): AppSettingInfo[] {
  return pointPartRows(part).map((k) => defs.find((d) => d.key === k)).filter((d): d is AppSettingInfo => !!d);
}

/** How the app's settings page names each section. */
export const APP_SECTION_LABELS: Record<PointPart["section"], string> = {
  settings: "Settings", widgets: "Widgets", surfaces: "Where it appears", updates: "Updates", granted: "Granted", data: "Data",
};

/** Test hook. */
export function resetPointFrameForTests(): void { settingsCache.clear(); lists.clear(); asked = null; seq = 0; taken = 0; retiredThrough = 0; told.clear(); framePart.value = null; heldFramePart.value = null; }
