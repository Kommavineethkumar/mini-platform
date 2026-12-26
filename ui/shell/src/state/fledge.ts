// Fledge (Labs, `labs.fledge`; docs/design/fledge.md): Open as an app. A pane leaves the desk and comes back as an app of
// its own on this computer: its own window and its own icon in the Dock, the taskbar or the app grid. The host makes the
// launcher and starts a satellite, a thin Mini process that shows the one app and borrows the Mini that is running.
//
// This module is the shell's side: who may offer it (`canOpenAsApp`), the move itself (`openAsApp`: draw the icon, play the
// lift-and-drop, ask the host, let the pane go), the host calls behind Settings › Labs › Fledge, the main window's answer
// to Back to Mini (`startFledge`, host event `fledge.back`), and the standalone window's own Back to Mini (`backToMini`).
import { motionLevel } from "@mini/kit";
import { api, explain, req } from "../api/client";
import { arrive, liftAndDrop } from "../frame/fledgeMotion";
import { renderOwnAppIcons, type IconDeps, type OwnAppIcons } from "./fledgeIcon";
import { BROWSER_APP, labFledge } from "./labs";
import { CORE, findItem, type ViewItem } from "./layout";
import { isDesktop } from "./popWindows";
import { appById, eventTaps, isAuxiliaryWindow, isRuntimeWindow, layout, letGoViews, openView, popStays, staysForUnsaved, toast, viewsCameBack } from "./store";

export const OWN_APPS_PATH = "/api/v1/own-apps";
/** The host event that asks the main window to take a view back (docs/design/fledge.md, Host API). */
export const FLEDGE_BACK = "fledge.back";

/** An app that has its own launcher (`GET /api/v1/own-apps`). */
export interface OwnApp { appId: string; viewId: string; name: string; createdAt: number; running: boolean }
export interface OwnAppBody { appId: string; viewId: string; name: string; icons: OwnAppIcons }

/** Apps that cannot stand alone: core pages live in the shell, and the Browser's own pages need Mini's main process. */
const STAYS_IN_MINI = new Set<string>([CORE, BROWSER_APP]);

/** Whether a view's menu offers Open as an app: the lab is on, this is the desktop app, and the app can stand alone. */
export function canOpenAsApp(item: Pick<ViewItem, "appId">): boolean {
  if (!labFledge.value || !isDesktop() || STAYS_IN_MINI.has(item.appId)) return false;
  const app = appById.value.get(item.appId);
  return !!app && app.enabled !== false;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** One row of the host's list, or null when it is not one. */
export function parseOwnApp(v: unknown): OwnApp | null {
  if (!isObj(v)) return null;
  const appId = str(v.appId), viewId = str(v.viewId);
  if (!appId || !viewId) return null;
  return { appId, viewId, name: str(v.name) ?? appId, createdAt: typeof v.createdAt === "number" ? v.createdAt : 0, running: v.running === true };
}

const appPath = (appId: string) => `${OWN_APPS_PATH}/${encodeURIComponent(appId)}`;

/** The apps that have their own launcher on this computer. */
export async function listOwnApps(): Promise<OwnApp[]> {
  const r = await req<unknown>("GET", OWN_APPS_PATH);
  const list = isObj(r) && Array.isArray(r.apps) ? r.apps : [];
  return list.map(parseOwnApp).filter((a): a is OwnApp => !!a);
}
/** Make or refresh the launcher, and start (or bring forward) the app's own window. */
export const makeOwnApp = (body: OwnAppBody) => req<{ app?: unknown; launched?: boolean }>("POST", OWN_APPS_PATH, body);
/** Start the app's own window, or bring it forward. */
export const openOwnApp = (appId: string) => req<unknown>("POST", `${appPath(appId)}/open`, {});
/** Close the app's own window and delete its launcher. */
export const removeOwnApp = (appId: string) => req<unknown>("DELETE", appPath(appId));
/** Ask the main window to take this view back (the host brings it forward). */
export const sendBack = (appId: string, viewId: string) => req<unknown>("POST", `${OWN_APPS_PATH}/back`, { appId, viewId });

type MiniGlobal = { __MINI__?: { platform?: unknown; standalone?: { appId?: unknown; name?: unknown } } };
const mini = () => (typeof window === "undefined" ? undefined : (window as unknown as MiniGlobal).__MINI__);
/** The platform the desktop said it runs on (`macos`, `windows`, `linux`). */
export const desktopPlatform = (): unknown => mini()?.platform;

/** The theme's accent, as the canvas can read it, or "" when there is none. */
function accentNow(): string {
  try { return getComputedStyle(document.documentElement).getPropertyValue("--sys-accent").trim(); } catch { return ""; }
}

const paneOf = (id: string): HTMLElement | null => {
  try { return document.querySelector<HTMLElement>(`section.pane[data-pane="${CSS.escape(id)}"]`); } catch { return null; }
};

let busy = false;
/**
 * Open as an app: draw the icon, play the lift-and-drop beside the host call, and let the pane go once the host has the app.
 * On a refusal the pane comes back as it was and a toast says why. Resolves true when the app left.
 */
export async function openAsApp(item: Pick<ViewItem, "id" | "appId" | "viewId">, deps?: { icons?: IconDeps }): Promise<boolean> {
  if (busy) return false;
  const app = appById.value.get(item.appId);
  if (!app) { toast("This app is not installed any more.", { icon: "warn" }); return false; }
  const here = findItem(layout.peek(), item.id);
  if (here && staysForUnsaved([here])) return false;
  busy = true;
  const name = app.manifest.name || item.appId;
  const src = api.iconUrl(item.appId);
  const motion = liftAndDrop(paneOf(item.id), src, motionLevel());
  try {
    const icons = await renderOwnAppIcons({ src, name, platform: desktopPlatform(), accent: accentNow() }, deps?.icons);
    motion.setIcon(`data:image/png;base64,${icons.png1024}`);
    await Promise.all([makeOwnApp({ appId: item.appId, viewId: item.viewId, name, icons }), motion.done]);
    motion.settle(true);
    if (findItem(layout.peek(), item.id)) letGoViews([item.id]);
    return true;
  } catch (e) {
    motion.settle(false);
    toast(`${name} could not open as an app of its own. ${explain(e)}`, { icon: "warn" });
    return false;
  } finally {
    busy = false;
  }
}

/** The main window's answer to Back to Mini: open the view on the desk, landing gently. Returns the view's id, or null. */
export function receiveBack(ev: { type: string; appId?: unknown; viewId?: unknown }): string | null {
  if (ev.type !== FLEDGE_BACK) return null;
  const appId = str(ev.appId), viewId = str(ev.viewId);
  if (!appId || !viewId || !appById.value.get(appId)) return null;
  const id = openView({ appId, viewId });
  if (!id) return null;
  viewsCameBack([id]);
  const land = () => arrive(paneOf(id), motionLevel());
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(land); else land();
  return id;
}

let started = false;
/** Follow `fledge.back` in the main window (main.tsx; a runtime or auxiliary window never takes a view back). Idempotent. */
export function startFledge(): void {
  if (started || isRuntimeWindow || isAuxiliaryWindow) return;
  started = true;
  eventTaps.add((ev) => { if (ev.type === FLEDGE_BACK) receiveBack(ev); });
}

/** The app this standalone window holds, as the satellite named it (`window.__MINI__.standalone`). */
export function standaloneInfo(): { appId?: string; name?: string } {
  const s = mini()?.standalone;
  return isObj(s) ? { appId: str(s.appId), name: str(s.name) } : {};
}

/**
 * Back to Mini, from the standalone window: the host tells the main window to open the view and brings it forward, then
 * this window closes. Where the webview does not close a window from script, the satellite closes when its beat says so.
 */
export async function backToMini(appId: string, viewId: string, close: () => void = closeStandalone): Promise<boolean> {
  if (popStays()) return false;
  try {
    await sendBack(appId, viewId);
  } catch (e) {
    toast(`Mini could not take this app back. ${explain(e)}`, { icon: "warn" });
    return false;
  }
  close();
  return true;
}

/** Close the standalone window: the satellite listens for `{t:"close"}` on its IPC (crates/mini-desktop/src/satellite.rs), and
 * `window.close()` is the fallback where a webview honours it. The host's `/back` also asks the satellite to quit. */
function closeStandalone(): void {
  const ipc = (window as unknown as { ipc?: { postMessage(m: string): void } }).ipc;
  try { ipc?.postMessage(JSON.stringify({ t: "close" })); } catch { /* the window may already be going */ }
  window.close();
}

/** For tests. */
export function resetFledgeForTest(): void { busy = false; started = false; }
