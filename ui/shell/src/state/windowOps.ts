// The window's own gestures and buttons (a drag of the bar, a double press on it, minimize, zoom, close) and its appearance,
// as one message to the program that owns the native window: `{type:"window", op, value?}` on `window.ipc`.
//
// Two programs own a window the shell runs in. Mini's desktop (`__MINI__.desktop`) takes these and much more (windows,
// native pages, occlusion, menus). A Fledge satellite (Labs; docs/design/fledge.md; `__MINI__.standalone`, `desktop:false`)
// holds one app's window and nothing else: it takes only these window ops and the appearance, so this is the one door the
// standalone window has, and `isDesktop()` stays false there for every desktop service it does not have.
//
// No imports: windowDrag.ts and the caption buttons load with the first frame.

/** The window ops a standalone window's satellite takes (besides `appearance`). */
export const WINDOW_OPS = ["startDrag", "titleDoubleClick", "minimize", "zoom", "close"] as const;
export type WindowOp = (typeof WINDOW_OPS)[number];
export type WindowAppearance = "system" | "light" | "dark";

type Global = Window & { __MINI__?: { desktop?: boolean; platform?: unknown; standalone?: unknown }; ipc?: { postMessage(s: string): void } };
const win = () => (typeof window !== "undefined" ? (window as Global) : undefined);

const desktopWindow = (w = win()) => !!w?.__MINI__?.desktop && !!w?.ipc;
/** True in a Fledge standalone window: a satellite's one app, with a line to the satellite but no desktop services. */
export function isStandaloneSatellite(w = win()): boolean {
  const m = w?.__MINI__;
  return !!m && !m.desktop && !!m.standalone && typeof m.standalone === "object" && !!w?.ipc;
}

/**
 * The platform whose window chrome this shell stands in for (`macos`, `windows`, `linux`): in Mini's desktop windows and in a
 * standalone window, never in a browser (where the browser draws its own).
 */
export function windowChromePlatform(): string | undefined {
  const w = win();
  if (!desktopWindow(w) && !isStandaloneSatellite(w)) return undefined;
  const p = w?.__MINI__?.platform;
  return typeof p === "string" ? p : undefined;
}

const APPEARANCES = new Set<string>(["system", "light", "dark"]);
const OPS = new Set<string>(WINDOW_OPS);

/**
 * Ask the window's owner for a window op, or tell it the appearance (macOS: the glass and the traffic lights follow it).
 * `unsaved` says whether an app in this window holds changes that are not saved: the window's own close button then asks the shell first.
 * Goes to Mini's desktop in its windows and to the satellite in a standalone window; nowhere else. True when it was sent.
 */
export function postWindowOp(op: WindowOp): boolean;
export function postWindowOp(op: "appearance", value: WindowAppearance): boolean;
export function postWindowOp(op: "unsaved", value: boolean): boolean;
export function postWindowOp(op: WindowOp | "appearance" | "unsaved", value?: WindowAppearance | boolean): boolean {
  const w = win();
  const ipc = w?.ipc;
  if (!ipc || !(desktopWindow(w) || isStandaloneSatellite(w))) return false;
  if (op === "appearance" ? typeof value !== "string" || !APPEARANCES.has(value) : op === "unsaved" ? typeof value !== "boolean" : !OPS.has(op)) return false;
  try {
    ipc.postMessage(JSON.stringify(op === "appearance" || op === "unsaved" ? { type: "window", op, value } : { type: "window", op }));
    return true;
  } catch { return false; /* the window is closing */ }
}
