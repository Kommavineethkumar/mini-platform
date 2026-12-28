// Molt (labs.molt) on the shell: the frames, the bridge, the app list and the last press, as `MoltDeps` for state/molt.ts,
// and the three ways in: an app update (state/updates.ts), a relink while making an app (state/appReloads.ts) and Mini's
// own Install and restart (state/appUpdate.ts). Each falls back to what it did before when the lab is off.
import { typingViews } from "./unsaved";
import { getMotion } from "@mini/kit";
import { framesOf, onFrameReady } from "../frame/bridge";
import { tellToSave } from "../frame/tellToSave";
import { ISLAND_ITEM_ID, SESSION_ITEM_ID } from "../frame/voice/hostState";
import { announce } from "./announce";
import { findItem } from "./layout";
import { painted } from "./painted";
import { appById, layout, refreshApps } from "./store";
import {
  beginMolt, closeWindow, MINI_PENDING_LS, noteShown, openWindowAfterRestart, readMiniPending, revealPane,
  type Box, type MoltDeps, type MoltHandle, type MoltInfo, type Pt,
} from "./molt";

/** A press counts as where a molt starts for this long. */
const PRESS_MS = 4000;
let press: { p: Pt; at: number } | undefined;

const reducedMotion = (): boolean => {
  const m = getMotion();
  if (m === "off" || m === "reduced") return true;
  if (m === "full") return false;
  try { return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};

/** The iframe that shows a pane, by its layout item id. */
export function paneFrame(itemId: string): HTMLIFrameElement | null {
  if (typeof document === "undefined") return null;
  const esc = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(itemId) : itemId.replace(/["\\]/g, "\\$&");
  return document.querySelector<HTMLIFrameElement>(`iframe[data-item="${esc}"]`);
}

/** A pane's box in window px, or null when it is not on screen. A frame that is kept alive while something else is shown
 * in its place still has a box there, so being laid out is not enough: a veil or a note at that box would cover what the
 * person is looking at. */
export function paneBox(itemId: string): Box | null {
  const el = paneFrame(itemId);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const vw = typeof innerWidth === "number" ? innerWidth : r.right;
  const vh = typeof innerHeight === "number" ? innerHeight : r.bottom;
  if (r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh || !painted(el)) return null;
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

/** The shell's own frames for the Island and Voice. They are not panes: the Island is a pill cut out of a bigger frame, so
 * a veil over that frame's box would be a black block around the pill. An update of theirs changes them at once. */
const NOT_PANES: ReadonlySet<string> = new Set([ISLAND_ITEM_ID, SESSION_ITEM_ID]);

export const shellMoltDeps: MoltDeps = {
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  panesOf: (appId) => {
    const out: { itemId: string; box: Box }[] = [];
    for (const ctx of framesOf(appId)) {
      const box = NOT_PANES.has(ctx.itemId) ? null : paneBox(ctx.itemId);
      if (box) out.push({ itemId: ctx.itemId, box });
    }
    return out;
  },
  press: () => (press && Date.now() - press.at < PRESS_MS ? press.p : undefined),
  reduced: reducedMotion,
  discard: (appId) => { for (const ctx of framesOf(appId)) if (ctx.ready) void tellToSave(ctx, findItem(layout.peek(), ctx.itemId)?.viewId ?? "main"); },
  whenReady: (itemId, ms) => new Promise<boolean>((resolve) => {
    let off = () => {};
    const t = setTimeout(() => { off(); resolve(false); }, ms);
    off = onFrameReady((ctx) => { if (ctx.itemId === itemId) { clearTimeout(t); off(); resolve(true); } });
  }),
  refreshApps: () => refreshApps(),
  announce: (text) => announce(text),
};

const appName = (appId: string) => appById.peek().get(appId)?.manifest.name ?? appId;

/** Someone is in the middle of typing in a pane of this app. Its new version waits for them, and the pane says so. */
export const typingInApp = (appId: string): boolean => layout.peek().items.some((i) => i.appId === appId && typingViews.peek().has(i.id));

/** An update of an app with open panes: the handle swaps once the host says it is in, or null when there is no molt. A pane in which
 * someone is typing changes only when they are done (AppFrame), so there is nothing to show in place. */
export function moltForUpdate(appId: string, info: Omit<MoltInfo, "kind">): MoltHandle | null {
  if (typingInApp(appId)) return null;
  return beginMolt(appId, { ...info, kind: "update" }, shellMoltDeps);
}

/** `mini app dev` linked an app again: reload its panes under the veil, or at once when there is no molt. */
export function moltRelink(appId: string, reload: () => void): void {
  const h = beginMolt(appId, { name: appName(appId), kind: "relink" }, shellMoltDeps);
  if (h) void h.swap(reload); else reload();
}

/** AppFrame, when a pane's document opens: a version that changed under the pane without a molt gets the reveal. */
export function notePaneVersion(itemId: string, appId: string, version: string): void {
  const was = noteShown(itemId, appId, version);
  if (was === undefined) return;
  // After this paint, so the new iframe is in place to be measured.
  // A rebuild at the same version number (only its contents changed) names no version.
  const from = was.split("~")[0], to = version.split("~")[0];
  requestAnimationFrame(() => { void revealPane(appId, itemId, { name: appName(appId), from, ...(to !== from ? { to } : {}) }, shellMoltDeps); });
}

const windowSize = () => ({ w: typeof innerWidth === "number" ? innerWidth : 1024, h: typeof innerHeight === "number" ? innerHeight : 768 });

/** How long the window stays veiled after an install the host said it made, in case Mini does not restart after all. */
const RESTART_GRACE_MS = 12_000;

/** Mini's Install and restart under the veil. `install` resolves true when the host put the new Mini in place (it then
 * restarts Mini); false or a throw opens the window again. With the lab off it only runs `install`. */
export async function moltMiniInstall(current: string | undefined, install: () => Promise<boolean>): Promise<void> {
  const veil = current ? await closeWindow("Mini", shellMoltDeps, windowSize()) : null;
  if (!veil) { await install(); return; }
  try { localStorage.setItem(MINI_PENDING_LS, JSON.stringify({ from: current, at: Date.now() })); } catch { /* private mode: no reveal next time */ }
  const forget = () => { try { localStorage.removeItem(MINI_PENDING_LS); } catch { /* nothing kept */ } };
  let ok = false;
  try { ok = await install(); } catch (e) { forget(); await veil.reopen(); throw e; }
  if (!ok) { forget(); await veil.reopen(); return; }
  setTimeout(() => { forget(); void veil.reopen(); }, RESTART_GRACE_MS);
}

let wired = false;
/** Follow presses, and on the start after Install and restart open the window out of the veil. */
export function wireMolt(version: () => Promise<string | undefined>, whatsNew?: () => string | undefined): void {
  if (wired || typeof document === "undefined") return;
  wired = true;
  document.addEventListener("pointerdown", (e) => { press = { p: { x: e.clientX, y: e.clientY }, at: Date.now() }; }, true);
  let raw: string | null = null;
  try { raw = localStorage.getItem(MINI_PENDING_LS); localStorage.removeItem(MINI_PENDING_LS); } catch { /* none kept */ }
  const pending = readMiniPending(raw, Date.now());
  if (pending) void openWindowAfterRestart(pending, version, shellMoltDeps, windowSize(), whatsNew);
}
