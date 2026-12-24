// Bridge between the shell and mini-desktop auxiliary floating surfaces (Global Palette, Menu Bar Popover,
// Window Tiling, Clipboard History, Installed OS Applications, and Native macOS App Menu sync).
import { computed, signal } from "@preact/signals";
import { postDesktop } from "./popWindows";
import { postWindowOp } from "./windowOps";
import type { GlanceModel } from "./glanceModel";
import { keepable, type ClipKeep } from "./clipKeep";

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
  /** Linux: what the app says it is ("Spreadsheet"), and more words to find it by. */
  about?: string;
  keywords?: string[];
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
/**
 * The person's "Keep clipboard history" choice (SRC-10, clipKeep.ts) as this window last read it; `null` until read, and
 * nothing is shown until then, so a window that has not read an Off yet never flashes copies. Off: every push is dropped.
 */
export const clipboardKeep = signal<ClipKeep | null>(null);
/** How many copies in the latest push were left out as concealed or secret-looking (a count only; never what they were). */
export const clipboardHeld = signal(0);
/** The history the palette lists: only once the choice is read and on. */
export const shownClipboard = computed<ClipboardEntry[]>(() => (clipboardKeep.value?.keep ? clipboardHistory.value : []));
export const systemApps = signal<SystemApp[]>([]);
/** The picture of each installed application by its path, as they arrive after the list; `null` for one that has none. */
export const systemAppIcons = signal<Readonly<Record<string, string | null>>>({});
export const paletteSession = signal<{ shown: boolean; locked: boolean; seq: number }>({
  shown: true,
  locked: false,
  seq: 0,
});
/** Where the menu bar window comes out of: how far along its edge, in px, and whether that is its lower edge. */
export interface MenubarUnfold { x: number; below: boolean }
export const menubarSession = signal<{ shown: boolean; /** It stays open by itself: dragged off its icon, or asked to. */ kept?: boolean; /** It opens out of its icon (pages/menubar/unfold.tsx), or closing, goes back into it. */ unfold?: MenubarUnfold; snapshot: MenubarSnapshot }>({
  shown: true,
  snapshot: DEFAULT_SNAPSHOT,
});
/** What `menubarSession` holds until the desktop has said something. */
export const menubarUnheard = menubarSession.peek();

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * The entries of a push, without the ones the system marks as concealed or transient and the ones that read as a secret
 * (`keepable`), and how many were left out. `from`: copies made before this time are skipped too (not counted).
 */
export function parseClipboard(raw: unknown, from = 0): { entries: ClipboardEntry[]; held: number } | null {
  if (!Array.isArray(raw)) return null;
  const entries: ClipboardEntry[] = [];
  let held = 0;
  for (const item of raw) {
    if (!isObj(item)) continue;
    if (typeof item.id !== "string" || typeof item.text !== "string") continue;
    const copiedAt = typeof item.copiedAt === "number" && Number.isFinite(item.copiedAt) ? item.copiedAt : 0;
    if (from && copiedAt < from) continue;
    if (!keepable(item)) { held++; continue; }
    const preview = typeof item.preview === "string" ? item.preview : item.text.slice(0, 140);
    const byteLen = typeof item.byteLen === "number" && Number.isFinite(item.byteLen) ? item.byteLen : item.text.length;
    entries.push({ id: item.id, text: item.text, copiedAt, preview, byteLen });
  }
  return { entries, held };
}

export function parseClipboardEntries(raw: unknown): ClipboardEntry[] | null {
  return parseClipboard(raw)?.entries ?? null;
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
      ...(typeof item.about === "string" && item.about ? { about: item.about } : {}),
      ...(Array.isArray(item.keywords) ? { keywords: item.keywords.filter((k): k is string => typeof k === "string") } : {}),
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
  if (locked) { clipboardHistory.value = []; clipboardHeld.value = 0; }
  const prev = paletteSession.peek();
  paletteSession.value = { shown, locked, seq: shown ? prev.seq + 1 : prev.seq };
  return true;
}

export function receiveClipboardHistory(raw: unknown): boolean {
  const keep = clipboardKeep.peek();
  const got = parseClipboard(raw, keep?.from ?? 0);
  if (!got) return false;
  if (paletteSession.peek().locked || keep?.keep === false) {
    clipboardHistory.value = [];
    clipboardHeld.value = 0;
    return true;
  }
  clipboardHistory.value = got.entries;
  clipboardHeld.value = got.held;
  return true;
}

/** Apply the choice as read or just made. Off drops what this window holds; a later `from` drops what came before it. */
export function applyClipboardKeep(k: ClipKeep): void {
  clipboardKeep.value = k;
  if (!k.keep) {
    clipboardHistory.value = [];
    clipboardHeld.value = 0;
  } else if (k.from) {
    const kept = clipboardHistory.peek().filter((e) => e.copiedAt >= k.from);
    if (kept.length !== clipboardHistory.peek().length) clipboardHistory.value = kept;
  }
}

export function receiveSystemApps(raw: unknown): boolean {
  const list = parseSystemApps(raw);
  if (!list) return false;
  systemApps.value = list;
  // The list shows at once; the pictures follow. Kept for as long as this window lives, so only a list with an app that is new here asks.
  if (list.some((a) => !(a.path in systemAppIcons.peek()))) postDesktop({ type: "system.appIcons" });
  return true;
}

/** Some of the pictures asked for: only ones that are in the message itself, never an address to load. */
export function receiveSystemAppIcons(raw: unknown): boolean {
  if (!isObj(raw)) return false;
  const came = Object.entries(raw).map(([path, icon]) => [path, typeof icon === "string" && /^data:image\/(png|svg\+xml);base64,/.test(icon) ? icon : null] as const);
  systemAppIcons.value = { ...systemAppIcons.peek(), ...Object.fromEntries(came) };
  return true;
}

/** Longest name a toast line shows, so an odd name cannot fill the toast. */
const TOAST_NAME_MAX = 60;

/** A name from the desktop, trimmed and cut to fit a toast line; "" when there is none. */
function toastName(raw: unknown): string {
  // Count characters, not UTF-16 units, so the cut never splits an emoji in a name.
  const given = Array.from(typeof raw === "string" ? raw.trim() : "");
  return given.length > TOAST_NAME_MAX ? `${given.slice(0, TOAST_NAME_MAX - 1).join("")}…` : given.join("");
}

/**
 * The desktop could not open an OS application picked in the palette: `{name}`. Says so in plain words through `say`
 * (the shell's toast; passed in so this bridge does not depend on the store). Never shows a path.
 */
export function receiveSystemAppFailed(raw: unknown, say: (text: string) => void): boolean {
  if (!isObj(raw)) return false;
  const name = toastName(raw.name);
  say(name ? `Mini could not open ${name}.` : "Mini could not open that app.");
  return true;
}

/**
 * A file an app saved from its frame finished downloading, or did not: `{state: "completed" | "failed", filename?}`.
 * Says where it went, or that it was not saved, through `say`. Shows the file's name, never its path.
 */
export function receiveDownload(raw: unknown, say: (text: string) => void): boolean {
  if (!isObj(raw)) return false;
  const name = toastName(raw.filename);
  if (raw.state === "completed") say(name ? `Saved ${name} to Downloads.` : "Saved to Downloads.");
  else if (raw.state === "failed") say(name ? `Could not save ${name}.` : "Could not save the file.");
  else return false;
  return true;
}

export function receiveMenubarShown(raw: unknown): boolean {
  if (!isObj(raw)) return false;
  const shown = raw.shown !== false;
  const snapshot = parseMenubarSnapshot(raw.snapshot);
  const from = isObj(raw.unfold) && typeof raw.unfold.x === "number" && Number.isFinite(raw.unfold.x) ? { x: raw.unfold.x, below: raw.unfold.below === true } : undefined;
  menubarSession.value = { shown, ...(raw.kept === true ? { kept: true } : {}), ...(from ? { unfold: from } : {}), snapshot };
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
/** True while that window is what the person is in: open, and not one they keep open while they work somewhere else. It takes the
 *  keyboard from the main window, which looks as it did meanwhile (state/windowKey.ts, state/pointerTailStore.ts). */
export const menubarHasPerson = signal(false);
let glanceResendHandler: () => void = () => {};
export function setGlanceResendHandler(fn: () => void) { glanceResendHandler = fn; }
/** The desktop saying a presenter opened or closed, or (`resend`) that it lost the model and wants it again. */
export function receiveGlanceWatch(raw: unknown): boolean {
  if (!isObj(raw)) return false;
  if (typeof raw.open === "boolean") { glancePopoverOpen.value = raw.open; menubarHasPerson.value = raw.open && raw.left !== true; }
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
/** Whether a palette.dispatch carrying this payload stays under the host's 8 KB message cap (counted in bytes, with margin for the envelope); the host drops a bigger one. */
export const paletteFits = (payload: Record<string, unknown>) =>
  new TextEncoder().encode(JSON.stringify({ type: "palette.dispatch", payload })).length <= 7000;
export const tileActiveWindow = (op: TileOp) => postDesktop({ type: "window.tile", op });
export const launchSystemApp = (path: string) => postDesktop({ type: "system.launchApp", path });
export const clearClipboardHistory = () => {
  clipboardHistory.value = [];
  clipboardHeld.value = 0;
  postDesktop({ type: "clipboard.clear" });
};
/** Open the menu bar window, or close it when it is open (from a command; its system-wide key never reaches the shell). */
export const toggleMenubarWindow = () => postDesktop({ type: "menubar.toggle" });
export const requestMenubarReady = () => postDesktop({ type: "menubar.ready" });
export const closeMenubarPopover = () => postDesktop({ type: "menubar.close" });
/** The person pressed the menu bar window's head: the desktop moves the window with the pointer, and keeps it open once it is off its icon. */
export const dragMenubarWindow = () => { postDesktop({ type: "menubar.drag" }); postWindowOp("startDrag"); };
/** Something waits in the box that only this window has: closed, it is not let go meanwhile. */
export const holdMenubarWindow = (on: boolean) => postDesktop({ type: "menubar.hold", on });
/** The system may ask the person about the microphone now: that takes the keyboard, and must not close the window. */
export const menubarAsking = (on: boolean) => postDesktop({ type: "menubar.asking", on });
/** Where this computer lets Mini use the microphone. */
export const openMicSettings = () => postDesktop({ type: "menubar.mic.settings" });
export const keepMenubarWindow = () => postDesktop({ type: "menubar.keep" });
/** The first frames of the opening are drawn: the desktop lets the window be seen. */
export const menubarUnfolding = () => { postDesktop({ type: "menubar.unfolding" }); };
/** The warm glass covers the window: the desktop shows its own glass and shadow under it. */
export const menubarUnfolded = () => { postDesktop({ type: "menubar.unfolded" }); };
/** Closing, the glass covers the window again: what the desktop draws under the page can go. */
export const menubarFolding = () => { postDesktop({ type: "menubar.folding" }); };
/** Closing, the window is back in its icon: nothing of it is left to see. */
export const menubarFolded = () => { postDesktop({ type: "menubar.folded" }); };
/** How tall the menu bar window's content is; the desktop fits the window to it, within its own bounds. */
export const sizeMenubarPopover = (height: number) => postDesktop({ type: "menubar.size", height });
export const requestIslandReady = () => postDesktop({ type: "island.ready" });
/** Ask the desktop for the island's expanded card (true) or its compact shape. */
export const setIslandExpanded = (expanded: boolean) => postDesktop({ type: "island.expand", expanded });
export const sendMenubarAction = (op: string, params?: Record<string, unknown>) =>
  postDesktop({ type: "menubar.action", op, ...(params ? { params } : {}) });
export const syncNativeAppMenu = (title: string, items: NativeAppMenuItem[]) =>
  postDesktop({ type: "menu.app", title, items });

// ---------------------------------------------------------------- quit

/**
 * Mini is quitting (mini-desktop evaluates `window.__MINI_SHELL__.quitPrep()` before it hides and closes the windows):
 * every running frame is told it is being discarded so it saves. The frame lifecycle is already loaded in a window that
 * has frames, so the import resolves at once; a window without frames has nothing to tell.
 */
export function receiveQuitPrep(): boolean {
  void import("./frames").then((m) => m.quitPrep(), () => {});
  return true;
}

if (typeof window !== "undefined") {
  const w = window as Window & { __MINI_SHELL__?: Record<string, unknown> };
  const hook = () => { w.__MINI_SHELL__ = Object.assign(w.__MINI_SHELL__ ?? {}, { quitPrep: receiveQuitPrep }); };
  hook();
  // main.tsx replaces `__MINI_SHELL__` after the imports ran (as environments.ts notes): add ours again once it did.
  queueMicrotask(hook);
  setTimeout(hook, 0);
}
