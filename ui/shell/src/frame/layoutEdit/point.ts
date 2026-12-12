// "Change it by pointing" (docs/design/mini-vision/settings.html#point): the mode's state and the DOM reads it needs. The person points
// at a part of Mini (the parts are the shell regions the part registry names), sees what it is, and gets the Settings rows that style
// it. Behind the `labs.point` switch (state/labs.ts): with it off nothing here starts. PointOverlay.tsx draws it.
import { signal } from "@preact/signals";
import { labPoint } from "../../state/labs";
import { phase as layoutEditPhase } from "../../state/layoutEdit";
import { appById, isRuntimeWindow, layout, openCore } from "../../state/store";
import { partFor, type Part, type PartSetting } from "./partRegistry";
import { announce } from "../../state/announce";
import { captureControl, controlFor, optionLabel } from "./pointControls";
import { boxOf, labelOf, parentRegion, regionIdOf, regionOf, shellRegions } from "./shellRegions";
import { handleCentrally } from "../bridge";
import { endFrameProbe, heldFramePart, holdFramePart, releaseFramePart, takeFrameList, takeFramePart } from "./pointFrame";
import { keepPointUndo } from "./pointKeep";
import { pointPartRows, type AppSettingsSection } from "@mini/types/pointParts";

export type PointPhase = "off" | "pointing" | "open";

/** off, pointing (hover and Tab outline parts) or open (a part's settings are showing). */
export const pointPhase = signal<PointPhase>("off");
/** The part outlined now (hovered or reached with the keyboard), and the one whose settings are open. */
export const pointTarget = signal<HTMLElement | null>(null);

/**
 * How pointing started: from the palette (the person picks a part, and closing a panel goes back to pointing), or by a gesture over
 * one part (⌘, while hovering it, or a two-finger long press: pointGesture.ts), which opens that part's panel straight away and leaves
 * pointing altogether when the panel closes, with focus back where it was.
 */
export type PointVia = "palette" | "gesture";
export const pointVia = signal<PointVia>("palette");
/** Where focus was when a gesture opened a panel (an app frame's iframe included), so closing it puts the keyboard back. */
let backTo: HTMLElement | null = null;

/** Whether pointing can start now: the lab is on, this is the main window and the layout editor is not up. */
export const canPoint = (): boolean => labPoint.value && !isRuntimeWindow && layoutEditPhase.value === "off";

/** Start pointing. False (and nothing changes) when it cannot start. */
export function startPointing(via: PointVia = "palette"): boolean {
  if (!canPoint()) return false;
  pointTarget.value = null;
  pointVia.value = via;
  const a = typeof document !== "undefined" ? document.activeElement : null;
  backTo = via === "gesture" && a instanceof HTMLElement && a !== document.body ? a : null;
  pointPhase.value = "pointing";
  return true;
}

export function stopPointing(): void {
  endFrameProbe();
  pointPhase.value = "off";
  pointTarget.value = null;
  handOffUndo();
  pointVia.value = "palette";
  backTo = null;
}

/**
 * Leave pointing with Escape. Pointing a gesture started (⌘, with no part under the pointer: pointGesture.ts) gives focus back to
 * where it was, as closing a gesture's panel does; pointing from the palette leaves as before.
 */
export function leavePointing(): void {
  const back = pointVia.peek() === "gesture" ? backTo : null;
  stopPointing();
  if (back?.isConnected) back.focus({ preventScroll: true });
}

/** Open one part's panel at once, as a gesture over it does. False (nothing changes) when pointing cannot start. */
export function openPartByGesture(el: HTMLElement): boolean {
  if (pointPhase.peek() !== "off" || !startPointing("gesture")) return false;
  openPart(el);
  return true;
}

/** Show a part's settings. */
export function openPart(el: HTMLElement): void {
  if (pointPhase.peek() === "off") return;
  holdFramePart(el);
  pointTarget.value = el;
  pointPhase.value = "open";
  handOffUndo();
}

/**
 * Close the panel and go on pointing, the part still outlined. What was changed stays changed. A panel a gesture opened leaves pointing
 * instead (the person never asked for the mode) and gives focus back to where it was.
 */
export function closePart(): void {
  if (pointPhase.peek() === "open" && pointVia.peek() === "gesture") {
    const back = backTo;
    stopPointing();
    if (back?.isConnected) back.focus({ preventScroll: true });
    return;
  }
  if (pointPhase.peek() === "open") pointPhase.value = "pointing";
  releaseFramePart();
  handOffUndo();
}

/**
 * The panel's changes outlive the panel: when it closes (Escape, a press outside, Open in Settings, leaving pointing, switching away)
 * with changes made, a notice offers Undo for all of them for a few seconds (pointKeep.ts). Each step still puts its value back only
 * while it is what the panel set, so a later change made anywhere else is left as it is.
 */
function handOffUndo(): void {
  const steps = pointUndo.peek();
  if (!steps.length) return;
  pointUndo.value = [];
  keepPointUndo(steps);
}

/** One change made in the open panel: what Undo puts back. */
export interface PointChange {
  /** `section/row`. */
  key: string;
  /** The row's title, for Undo's name and what is said. */
  title: string;
  /** The value before, in the control's words. */
  was: string;
  /** Put the value before back. False, now or from a promise, when it was left as it is (and the step said why). */
  restore: (() => void) | (() => boolean | Promise<boolean>);
}

/** The open panel's changes, oldest first. Cleared when the panel closes or another part opens. */
export const pointUndo = signal<PointChange[]>([]);

/**
 * Change one of the open part's rows in place, through its own setter. Repeated changes to the same row (arrowing along a
 * segmented control) are one step for Undo, back to the value before the first.
 */
export function changePartSetting(s: PartSetting, v: string): void {
  if (pointPhase.peek() !== "open") return;
  const c = controlFor(s);
  if (!c) return;
  const cur = c.get();
  if (v === cur || !c.options().some((o) => o.value === v)) return;
  const key = `${s.section}/${s.row}`;
  const stack = pointUndo.peek();
  const top = stack.at(-1);
  const set = top?.key === key ? shellSet.get(top) : undefined;
  if (set) set.now = v;
  else {
    const mine = { now: v };
    const back = captureControl(c);
    // Put back only while the row holds what the panel set (or still the value before, while a theme sweep has not landed): a change
    // made since in Settings, by the system or synced from another device is left as it is.
    const restore = (): boolean => {
      const here = c.get();
      if (here !== mine.now && here !== cur) {
        announce(`${s.title} was changed somewhere else since, so Undo left it at ${optionLabel(c, here)}.`, { key: "point" });
        return false;
      }
      back();
      return true;
    };
    const step: PointChange = { key, title: s.title, was: optionLabel(c, cur), restore };
    shellSet.set(step, mine);
    pointUndo.value = [...stack, step];
  }
  c.set(v);
  announce(`${s.title}: ${optionLabel(c, v)}.`, { key: "point" });
}

/** For each shell row's Undo step, the value the panel set last on that row. */
const shellSet = new WeakMap<PointChange, { now: string }>();

/** Undo the open panel's last change. False when there is nothing to undo. */
export function undoPointChange(): boolean {
  const stack = pointUndo.peek();
  const last = stack.at(-1);
  if (!last) return false;
  pointUndo.value = stack.slice(0, -1);
  const done = last.restore();
  const said = () => announce(`Undid ${last.title}. Back to ${last.was}.`, { key: "point" });
  if (done instanceof Promise) void done.then((ok) => { if (ok) said(); });
  else if (done !== false) said();
  return true;
}

/** The registered region for `el`: itself when the registry names it, else its nearest parent region that it names. */
export function partElOf(el: Element | null): HTMLElement | null {
  for (let r = regionOf(el); r; r = parentRegion(r)) if (partFor(regionIdOf(r))) return r;
  return null;
}

const visible = (el: HTMLElement) => { const b = boxOf(el); return b.w > 0 && b.h > 0; };

/** Every part on screen that can be pointed at, in reading order (top to bottom, then left to right; an outer part before its inner ones). */
export function pointTargets(root: ParentNode = document): HTMLElement[] {
  return shellRegions(root)
    .filter((el) => !!partFor(regionIdOf(el)) && visible(el))
    .map((el) => ({ el, b: boxOf(el) }))
    .sort((a, b) => (Math.round(a.b.y) - Math.round(b.b.y)) || (Math.round(a.b.x) - Math.round(b.b.x)) || (b.b.w * b.b.h - a.b.w * a.b.h))
    .map((t) => t.el);
}

/** The part under a point: the smallest one whose box holds it (the innermost, since parts nest). */
export function targetAt(x: number, y: number, targets: readonly HTMLElement[] = pointTargets()): HTMLElement | null {
  let best: HTMLElement | null = null;
  let area = Infinity;
  for (const el of targets) {
    const b = boxOf(el);
    if (x < b.x || x >= b.x + b.w || y < b.y || y >= b.y + b.h) continue;
    if (b.w * b.h < area) { best = el; area = b.w * b.h; }
  }
  return best;
}

/** The next part from `cur` (wrapping), for Tab and the arrow keys. */
export function stepTarget(targets: readonly HTMLElement[], cur: HTMLElement | null, dir: 1 | -1): HTMLElement | null {
  if (!targets.length) return null;
  const i = cur ? targets.indexOf(cur) : -1;
  if (i < 0) return (dir > 0 ? targets[0] : targets[targets.length - 1]) ?? null;
  return targets[(i + dir + targets.length) % targets.length] ?? null;
}

/** The registry entry for a part's element. */
export const partOf = (el: HTMLElement): Part | undefined => partFor(regionIdOf(el));

/**
 * What to call a part: its region's label, or, inside a pane that shows an app, the pane by its app as the hub names it ("Notes pane",
 * "Notes pane header"), so each split pane's panel says which pane it is. With two or more panes of one app on screen, each takes its
 * number among them in reading order ("Notes pane 2"). Any other part in a pane keeps its label with the app's name ("List · Notes").
 */
export function partName(el: HTMLElement): string {
  const own = el.getAttribute("data-mini-region-label") ? labelOf(el) : partOf(el)?.name ?? labelOf(el);
  const pane = el.closest<HTMLElement>(".pane[data-pane]");
  const paneId = pane?.dataset.pane;
  if (!pane || !paneId) return own;
  const item = layout.value.items.find((i) => i.id === paneId);
  const app = item ? appById.value.get(item.appId)?.manifest.name : undefined;
  if (!item || !app) return own;
  const region = regionIdOf(el);
  if (region !== "shell.pane-body" && region !== "shell.pane-header") return `${own} · ${app}`;
  const named = `${app} pane${paneNumber(pane, item.appId)}`;
  return region === "shell.pane-header" ? `${named} header` : named;
}

/** " 2" for the second of several panes showing one app, in reading order (top to bottom, then left to right); "" for the only one. */
function paneNumber(pane: HTMLElement, appId: string): string {
  const byId = new Map(layout.value.items.map((i) => [i.id, i.appId]));
  const same = [...(pane.ownerDocument ?? document).querySelectorAll<HTMLElement>(".pane[data-pane]")]
    .filter((p) => p.isConnected && byId.get(p.dataset.pane ?? "") === appId && visible(p))
    .map((p) => ({ p, b: boxOf(p) }))
    .sort((a, b) => (Math.round(a.b.y) - Math.round(b.b.y)) || (Math.round(a.b.x) - Math.round(b.b.x)))
    .map((x) => x.p);
  if (same.length < 2) return "";
  const i = same.indexOf(pane);
  return i < 0 ? "" : ` ${i + 1}`;
}

/** The part a Settings row was opened from, so Settings can show only that part's rows (pages/settings/partFilter.ts). */
export interface OpenedFrom { region: string; name: string }

/** Where a shell part's panel was opened, for `openSetting`: its region id and the name the panel shows. */
export const openedFrom = (el: HTMLElement | null | undefined): OpenedFrom | undefined =>
  el && partOf(el) ? { region: regionIdOf(el), name: partName(el) } : undefined;

/**
 * Open Settings on a part's row and light it. The page lights a row named in its route when it opens; when Settings is already open
 * that does not run again, so the row is lit here too (SettingsUi's own focusSettingSoon, loaded with the Settings page's chunk).
 * Opened from a part, the route also names the part (`part`, `partName`, `partAt`), and Settings lists only that part's rows until
 * the person shows all of them. It only opens a page.
 */
export function openSetting(s: Pick<PartSetting, "section" | "row">, from?: OpenedFrom): void {
  stopPointing();
  openCore("settings", s.section, { section: s.section, row: s.row, ...(from ? { part: from.region, partName: from.name, partAt: Date.now() } : {}) });
  void import("../../pages/settings/SettingsUi").then((m) => { m.focusSettingSoon(s.row); }).catch(() => { /* the page lights it itself */ });
}

/** A part inside an app frame that opened its app's settings: its label and the settings rows it names (pages/library/appPartFilter.ts). */
export interface AppPartFrom { name: string; rows: readonly string[] }

/** What an app part's panel passes to `openAppSettings`, so the page shows only that part's rows. Nothing for a part with no rows. */
export function appPartFrom(part: { label: string; section: AppSettingsSection; row?: string; rows?: string[] }): AppPartFrom | undefined {
  const rows = pointPartRows(part);
  return rows.length ? { name: part.label, rows } : undefined;
}

/**
 * Open an app's own settings (Library › the app) at the section a part inside its frame maps to, and light the row when it names
 * one. Opened from a part that names rows, the route also names the part (`partName`, `partRows`), and the page shows only those
 * rows until the person shows all of them. Only on the person's press: it opens a page and changes nothing.
 */
export function openAppSettings(appId: string, section: AppSettingsSection, row?: string, from?: AppPartFrom): void {
  stopPointing();
  const part = from && section === "settings" && from.rows.length ? { partName: from.name, partRows: [...from.rows] } : {};
  openCore("library", `app/${appId}`, { appId, section, ...(row ? { row } : {}), ...part, at: Date.now() });
}

/** The open panel's app part, when it is a part inside an app frame. */
export const openFramePart = () => (pointPhase.peek() === "open" ? heldFramePart.peek() : null);

// An app frame's answer to `point.at` (pointFrame.ts): read only while pointing with no panel open.
handleCentrally("point.part", (ctx, msg) => takeFramePart(ctx, msg, pointPhase.peek() === "pointing"));
// A frame's list of all its named parts (`point.list`), for Tab and the arrow keys: kept while pointing is on (a list swaps no panel).
handleCentrally("point.parts", (ctx, msg) => takeFrameList(ctx, msg, pointPhase.peek() !== "off"));

/** Open a Settings section with no row lit. */
export function openSection(section: string): void {
  stopPointing();
  openCore("settings", section, { section });
}

/** Test hook. */
export function resetPointForTests(): void { stopPointing(); }
