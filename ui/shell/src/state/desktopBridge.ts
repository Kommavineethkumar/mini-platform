// Bridge between the shell and mini-desktop auxiliary floating surfaces (Global Palette, Menu Bar Popover,
// Window Tiling, Clipboard History, Installed OS Applications, and Native macOS App Menu sync).
import { signal } from "@preact/signals";
import { postDesktop } from "./popWindows";
import type { GlanceModel } from "./glanceModel";

export interface ClipboardEntry {
  id: string;
  text: string;
  copiedAt: number;
  preview: string;
  byteLen: number;
}

export interface SystemApp {
  name: string;
  path: string;
  bundleId?: string;
}

export type TileOp = "left" | "right" | "top" | "bottom" | "maximize" | "center" | "nextScreen";

export interface MenubarSnapshot {
  locked: boolean;
  services: number;
  routines: number;
  pendingApprovals: number;
  pausedUntil: number | null;
  keepRunning?: boolean;
}

export interface NativeAppMenuItem {
  id?: string;
  label?: string;
  shortcut?: string;
  separator?: boolean;
  enabled?: boolean;
}

const DEFAULT_SNAPSHOT: MenubarSnapshot = {
  locked: false,
  services: 0,
  routines: 0,
  pendingApprovals: 0,
  pausedUntil: null,
};

export const clipboardHistory = signal<ClipboardEntry[]>([]);
export const systemApps = signal<SystemApp[]>([]);
export const paletteSession = signal<{ shown: boolean; locked: boolean; seq: number }>({
  shown: true,
  locked: false,
  seq: 0,
});
export const menubarSession = signal<{ shown: boolean; snapshot: MenubarSnapshot }>({
  shown: true,
  snapshot: DEFAULT_SNAPSHOT,
});

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function parseClipboardEntries(raw: unknown): ClipboardEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ClipboardEntry[] = [];
  for (const item of raw) {
    if (!isObj(item)) continue;
    if (typeof item.id !== "string" || typeof item.text !== "string") continue;
    const copiedAt = typeof item.copiedAt === "number" && Number.isFinite(item.copiedAt) ? item.copiedAt : 0;
    const preview = typeof item.preview === "string" ? item.preview : item.text.slice(0, 140);
    const byteLen = typeof item.byteLen === "number" && Number.isFinite(item.byteLen) ? item.byteLen : item.text.length;
    out.push({ id: item.id, text: item.text, copiedAt, preview, byteLen });
  }
  return out;
}

export function parseSystemApps(raw: unknown): SystemApp[] | null {
  if (!Array.isArray(raw)) return null;
  const out: SystemApp[] = [];
  for (const item of raw) {
    if (!isObj(item)) continue;
    if (typeof item.name !== "string" || typeof item.path !== "string" || !item.name || !item.path) continue;
    out.push({
      name: item.name,
      path: item.path,
      ...(typeof item.bundleId === "string" && item.bundleId ? { bundleId: item.bundleId } : {}),
    });
  }
  return out;
}

export function parseMenubarSnapshot(raw: unknown): MenubarSnapshot {
  if (!isObj(raw)) return DEFAULT_SNAPSHOT;
  const locked = raw.locked === true;
  if (locked) {
    return {
      locked: true,
      services: 0,
      routines: 0,
      pendingApprovals: 0,
      pausedUntil: null,
      ...(typeof raw.keepRunning === "boolean" ? { keepRunning: raw.keepRunning } : {}),
    };
  }
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const pausedUntil = typeof raw.pausedUntil === "number" && Number.isFinite(raw.pausedUntil) ? raw.pausedUntil : null;
  return {
    locked: false,
    services: num(raw.services),
    routines: num(raw.routines),
    pendingApprovals: num(raw.pendingApprovals),
    pausedUntil,
    ...(typeof raw.keepRunning === "boolean" ? { keepRunning: raw.keepRunning } : {}),
  };
}

export function receivePaletteShown(raw: unknown): boolean {
  if (!isObj(raw)) return false;
  const shown = raw.shown === true;
  const locked = raw.locked === true;
  if (locked) clipboardHistory.value = [];
  const prev = paletteSession.peek();
  paletteSession.value = { shown, locked, seq: shown ? prev.seq + 1 : prev.seq };
  return true;
}

export function receiveClipboardHistory(raw: unknown): boolean {
  const entries = parseClipboardEntries(raw);
  if (!entries) return false;
  if (paletteSession.peek().locked) {
    clipboardHistory.value = [];
    return true;
  }
  clipboardHistory.value = entries;
  return true;
}

export function receiveSystemApps(raw: unknown): boolean {
  const list = parseSystemApps(raw);
  if (!list) return false;
  systemApps.value = list;
  return true;
}

export function receiveMenubarShown(raw: unknown): boolean {
  if (!isObj(raw)) return false;
  const shown = raw.shown !== false;
  const snapshot = parseMenubarSnapshot(raw.snapshot);
  menubarSession.value = { shown, snapshot };
  return true;
}

type AppMenuHandler = (commandId: string) => void;
let appMenuHandler: AppMenuHandler = () => {};
export function setAppMenuHandler(fn: AppMenuHandler) { appMenuHandler = fn; }

export function receiveAppMenuCommand(commandId: unknown): boolean {
  if (typeof commandId !== "string" || !commandId) return false;
  appMenuHandler(commandId);
  return true;
}

type PaletteDispatchHandler = (payload: Record<string, unknown>) => void;
let paletteDispatchHandler: PaletteDispatchHandler = () => {};
export function setPaletteDispatchHandler(fn: PaletteDispatchHandler) { paletteDispatchHandler = fn; }

export function receivePaletteDispatch(raw: unknown): boolean {
  if (!isObj(raw)) return false;
  paletteDispatchHandler(raw);
  return true;
}

// ---------------------------------------------------------------- the glance relay (glanceModel.ts)
// Main window: publishes the model, and is handed what the person pressed in the popover or the notch island.

export interface GlanceDispatch { from: string; id: string; act: unknown }
let glanceDispatchHandler: (msg: GlanceDispatch) => void = () => {};
export function setGlanceDispatchHandler(fn: (msg: GlanceDispatch) => void) { glanceDispatchHandler = fn; }
export function receiveGlanceDispatch(raw: unknown): boolean {
  if (!isObj(raw) || typeof raw.from !== "string" || typeof raw.id !== "string" || !raw.id || raw.id.length > 64) return false;
  glanceDispatchHandler({ from: raw.from, id: raw.id, act: raw.act });
  return true;
}

/** True while the menu bar popover is on screen: the main window watches the widgets placed there only then. */
export const glancePopoverOpen = signal(false);
let glanceResendHandler: () => void = () => {};
export function setGlanceResendHandler(fn: () => void) { glanceResendHandler = fn; }
/** The desktop saying a presenter opened or closed, or (`resend`) that it lost the model and wants it again. */
export function receiveGlanceWatch(raw: unknown): boolean {
  if (!isObj(raw)) return false;
  if (typeof raw.open === "boolean") glancePopoverOpen.value = raw.open;
  if (raw.resend === true) glanceResendHandler();
  return true;
}

export const postGlance = (model: GlanceModel) => postDesktop({ type: "glance", model });
export const postGlanceResult = (to: string, id: string, ok: boolean, message?: string) =>
  postDesktop({ type: "glance.result", to, id, ok, ...(message ? { message } : {}) });

// ---------------------------------------------------------------- outbound IPC helpers

export const requestPaletteReady = () => postDesktop({ type: "palette.ready" });
export const closeFloatingPalette = () => postDesktop({ type: "palette.close" });
export const dispatchPalettePayload = (payload: Record<string, unknown>) =>
  postDesktop({ type: "palette.dispatch", payload });
export const tileActiveWindow = (op: TileOp) => postDesktop({ type: "window.tile", op });
export const launchSystemApp = (path: string) => postDesktop({ type: "system.launchApp", path });
/** Call from a `dragstart` handler on items that are real files: starts a native file drag (macOS) so Finder and other apps receive
 *  them. Paths are workspace-relative or absolute; the desktop refuses anything outside the active workspace's folder. */
export const startFileDrag = (paths: string[]) => postDesktop({ type: "drag.files", paths });
export const clearClipboardHistory = () => {
  clipboardHistory.value = [];
  postDesktop({ type: "clipboard.clear" });
};
export const requestMenubarReady = () => postDesktop({ type: "menubar.ready" });
export const closeMenubarPopover = () => postDesktop({ type: "menubar.close" });
export const requestIslandReady = () => postDesktop({ type: "island.ready" });
/** Ask the desktop for the island's expanded card (true) or its compact shape. */
export const setIslandExpanded = (expanded: boolean) => postDesktop({ type: "island.expand", expanded });
export const sendMenubarAction = (op: string, params?: Record<string, unknown>) =>
  postDesktop({ type: "menubar.action", op, ...(params ? { params } : {}) });
export const syncNativeAppMenu = (title: string, items: NativeAppMenuItem[]) =>
  postDesktop({ type: "menu.app", title, items });
