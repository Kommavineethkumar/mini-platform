// Wiring for stage modes (state/stageModeModel.ts): the request kept on this device (`mini.stageMode`, per window like
// `mini.sidebarCollapsed`), the core setting `shell.startInStrip`, the resolved mode, and the one function every open
// path goes through so that opening anything from the strip attaches the stage. It reads the store; the store does not
// read it (the frame takes `stagedSidebarMode` instead of the store's `sidebarMode`).
import { batch, computed, effect, signal } from "@preact/signals";
import { options } from "preact";
import { api } from "../api/client";
import { fullScreen } from "./fullScreen";
import { columns, findItem } from "./layout";
import { layoutMode } from "./layoutModeModel";
import { eventTaps, focused, layout, readSetting, registerSoloStage, sidebarMode, winW } from "./store";
import {
  START_IN_STRIP_KEY, STAGE_KEY, STRIP_WIDTH, parseStageMode, resolveStage, skinAttr, skinTarget, stageRequested, stageSidebarMode,
  type ShellStageMode, type SkinTarget,
} from "./stageModeModel";

export { skinTarget, stageRequested, STRIP_WIDTH, type ShellStageMode, type SkinTarget } from "./stageModeModel";

type HostWindow = Window & { __MINI__?: { stageResize?: boolean }; ipc?: { postMessage(s: string): void } };
const host = () => (typeof window === "undefined" ? undefined : (window as HostWindow));
const ls = typeof localStorage === "undefined" ? undefined : localStorage;

function stored(): ShellStageMode {
  let raw: unknown = null;
  try { const v = ls?.getItem(STAGE_KEY); raw = v == null ? null : JSON.parse(v); } catch { /* junk or private mode */ }
  const m = parseStageMode(raw);
  return m === "full-skin" ? "full-shell" : m; // a skin's target is not kept, so the skin is not either
}
stageRequested.value = stored();

/** The core setting `shell.startInStrip`: an empty window starts as the strip. */
export const startInStrip = signal(false);
/** The desktop can resize the window for us (`{type:"window", op:"stage"}`, § 3.4). */
export const stageHostResize = signal(false);
const hostCanStage = () => stageHostResize.value || host()?.__MINI__?.stageResize === true;

/** The mode the frame draws. */
export const shellStageMode = computed<ShellStageMode>(() => resolveStage({
  requested: stageRequested.value, layoutMode: layoutMode.value, paneCount: columns(layout.value).length,
  startInStrip: startInStrip.value, winW: winW.value, hostResize: hostCanStage(),
}));
// The zero-redundancy band (store `soloPane`) only names a lone view on the plain full shell.
registerSoloStage(computed(() => shellStageMode.value === "full-shell"));
/** The sidebar mode for this stage: full in the strip whatever the window's width, hidden under a skin that is not the sidebar. */
export const stagedSidebarMode = computed(() => stageSidebarMode(shellStageMode.value, skinTarget.value, layoutMode.value, sidebarMode.value));
/** `data-skin` for the shell. */
export const shellSkin = computed(() => skinAttr(shellStageMode.value, skinTarget.value, layoutMode.value));

function request(mode: ShellStageMode) {
  stageRequested.value = mode;
  if (mode !== "full-skin") { try { ls?.setItem(STAGE_KEY, JSON.stringify(mode)); } catch { /* private mode */ } }
}

let hostStage: "strip" | "full" = "full";
/** Ask the desktop to make the window the strip, or the full stage again. Nothing happens without host support. */
function requestHostStage(value: "strip" | "full") {
  // Native refuses a stage change in full screen. Leaving hostStage alone keeps the dedupe open, so the closing effect of
  // wireStageMode sends the request once full screen ends.
  if (!hostCanStage() || fullScreen.peek() || hostStage === value) return;
  hostStage = value;
  const msg = value === "strip" ? { type: "window", op: "stage", value, width: STRIP_WIDTH } : { type: "window", op: "stage", value };
  try { host()?.ipc?.postMessage(JSON.stringify(msg)); } catch { /* the window is closing */ }
}

/** Only the sidebar. */
export function enterStrip(): void {
  batch(() => { skinTarget.value = null; request("launcher-strip"); });
  requestHostStage("strip");
}
/** The whole workspace. */
export function attachStage(): void {
  batch(() => { skinTarget.value = null; request("full-shell"); });
  requestHostStage("full");
}

/** Run `open` and make sure the stage is showing. Used by every sidebar and launcher open path. */
export function openOnStage(open: () => void): void {
  // Flush this navigation before focusing its frame. Importing compat's flushSync installs global React semantics.
  const previous = options.debounceRendering;
  let flush: (() => void) | undefined;
  options.debounceRendering = (render) => { flush = render; };
  try {
    if (shellStageMode.peek() !== "launcher-strip") open();
    else {
      batch(() => { open(); skinTarget.value = null; request("full-shell"); });
      requestHostStage("full");
    }
    flush?.();
  } finally { options.debounceRendering = previous; }
  if (typeof navigator !== "undefined" && navigator.userActivation?.isActive) focusStage();
}

let focusStage = () => {};
/** The mounted frame layer owns DOM placement and focus after explicit navigation. */
export function registerStageFocus(focus: () => void): () => void {
  focusStage = focus;
  return () => { if (focusStage === focus) focusStage = () => {}; };
}

let returnTo: ShellStageMode = "full-shell";
/** One surface fills the window. Remembers the mode to return to. */
export function enterSkin(t: SkinTarget): void {
  if (stageRequested.peek() !== "full-skin") returnTo = stageRequested.peek();
  batch(() => { skinTarget.value = t; request("full-skin"); });
  requestHostStage("full");
}
export function exitSkin(): void {
  if (stageRequested.peek() !== "full-skin") { skinTarget.value = null; return; }
  batch(() => { skinTarget.value = null; request(returnTo); });
  requestHostStage(returnTo === "launcher-strip" ? "strip" : "full");
}
/** Mod+Shift+F: the focused view fills the window, or the skin ends. */
export function toggleSkin(): void {
  if (stageRequested.peek() === "full-skin") { exitSkin(); return; }
  const f = focused.peek();
  if (f) enterSkin({ kind: "view", id: f.id });
}

let wired = false;
/** Follow the setting, the host and the layout. Idempotent; called beside `wireLayoutMode`. */
export function wireStageMode(): void {
  if (wired) return;
  wired = true;
  if (host()?.__MINI__?.stageResize === true) stageHostResize.value = true;
  const pull = async () => {
    try { startInStrip.value = readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, START_IN_STRIP_KEY, false) === true; }
    catch { /* offline or an older host: keep what we have */ }
  };
  void pull();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(START_IN_STRIP_KEY)) void pull();
  });
  // A skinned view that closes ends the skin.
  effect(() => {
    const t = skinTarget.value;
    if (t?.kind === "view" && !findItem(layout.value, t.id)) exitSkin();
  });
  // A pane that appears while only the strip shows (the palette, an app opening another, a deep link) attaches the
  // stage: nothing may open where it cannot be seen.
  let known: Set<string> | null = null;
  effect(() => {
    const ids = new Set(columns(layout.value).map((i) => i.id));
    const added = known !== null && [...ids].some((id) => !known!.has(id));
    known = ids;
    if (added && shellStageMode.peek() === "launcher-strip" && stageRequested.peek() === "launcher-strip") attachStage();
  });
  // The window follows the mode: a restart into the strip, or the setting switching on.
  effect(() => {
    if (fullScreen.value) return;
    requestHostStage(shellStageMode.value === "launcher-strip" ? "strip" : "full");
  });
}
