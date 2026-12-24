import { useEffect, useRef } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { lazyComponent } from "./frame/lazy";
import { boot, firstRun, init, isAuxiliaryWindow, isIslandWindow, isLiveCardWindow, isMenubarWindow, isPaletteWindow, isRuntimeWindow, desktopAppearance, resolvedTheme } from "./state/store";
import { useLockScreen } from "./frame/LockScreen";
import { onLinuxDesktop, postDesktop } from "./state/popWindows";
import { themePackPref } from "./state/themePack";
import { transparencyPref } from "./state/appearance";
import { edgeHex, groundHex } from "./state/ground";
import { PREVIEW } from "./state/packPreview";
import { loadWindowModule, windowModule, windowModuleError } from "./windowModule";
import { effect } from "@preact/signals";
import { labPremended, labsKnown } from "./state/labSignals";
import { watchLabUse } from "./state/labUse";
import { HostLost } from "./frame/HostLost";
import { BootDrag } from "./frame/WindowCaption";
import { bootWords, keepBootSwitch, readBootSwitch } from "./frame/hostLostModel";

// Each kind of window loads only what it draws: the frame (frame/WindowApp.tsx, through windowModule.ts) for a main or
// runtime window, one small chunk for the palette, the menu bar popover or the notch island.
const loadPalette = () => import("./frame/Palette").then((m) => m.Palette);
const loadMenuBarPopover = () => import("./pages/menubar/MenuBarPopover").then((m) => m.MenuBarPopover);
const loadNotchIsland = () => import("./pages/island/NotchIsland").then((m) => m.NotchIsland);
const loadLiveCard = () => import("./pages/livecard/LiveCardWindow").then((m) => m.LiveCardWindow);
const Palette = lazyComponent(loadPalette);
const MenuBarPopover = lazyComponent(loadMenuBarPopover);
const NotchIsland = lazyComponent(loadNotchIsland);
const LiveCardWindow = lazyComponent(loadLiveCard);

/** Start fetching this window's own chunk. main.tsx calls it before the first render, so it overlaps the host bootstrap. */
export function preloadWindow() {
  const quiet = (p: Promise<unknown>) => { p.catch(() => {}); }; // the component that renders it reports a failed load
  if (isPaletteWindow) quiet(loadPalette());
  else if (isMenubarWindow) quiet(loadMenuBarPopover());
  else if (isIslandWindow) quiet(loadNotchIsland());
  else if (isLiveCardWindow) quiet(loadLiveCard());
  else quiet(loadWindowModule());
}

/** Local storage, or undefined where the window has none it may use. */
const store = (): Storage | undefined => { try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; } };

/** Pre-mended (STA-10): keep the last switch value read from the host on this device, so a window that cannot reach its
 *  host at start can still follow it. Only once the host's settings were read; "not read yet" keeps nothing. */
let keeping = false;
function keepPremendedSwitch() {
  if (keeping) return;
  keeping = true;
  effect(() => { if (labsKnown.value) keepBootSwitch(store(), labPremended.value); });
}

function Failed({ detail, code }: { detail?: string; code?: boolean }) {
  // With Pre-mended on (as this device last read it), the three-part card: what happened, what is safe, the one thing to do.
  if (readBootSwitch(store())) return <HostLost error={detail ?? ""} code={code} />;
  return <FailedLine detail={detail} code={code} />;
}

/** The plain start screen: the same words as the card (hostLostModel.ts) for what failed, the raw text behind Technical
 *  details, and the keyboard focus on the one button, which starts the window again. */
function FailedLine({ detail, code }: { detail?: string; code?: boolean }) {
  const w = bootWords({ error: detail ?? "", code });
  // `autofocus` does not fire for a screen drawn after the page loaded, so the button is focused once it is up. Only the
  // card's own button (a direct child): the window buttons inside BootDrag on Windows are not the next step.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLButtonElement>(":scope > button")?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={box} class="boot" role="alert">
      <BootDrag />
      <Icon name="warn" size={22} />
      <div style={{ fontSize: "var(--fs-lead)", fontWeight: "var(--fw-semibold)", color: "var(--ink)" }}>{w.title}</div>
      <div style={{ maxWidth: 420 }}>
        <div>{w.happened}</div>
        {w.details && (
          <details class="muted tech-disc" style={{ marginTop: "var(--sp-2)" }}>
            <summary>Technical details</summary>
            <div class="mono" style={{ overflowWrap: "anywhere" }}>{w.details}</div>
          </details>
        )}
      </div>
      <Button onClick={() => location.reload()}>{w.action.label}</Button>
    </div>
  );
}

export function App() {
  useEffect(() => {
    if (!isAuxiliaryWindow) { preloadWindow(); keepPremendedSwitch(); }
    void init();
  }, []);
  useEffect(() => (isAuxiliaryWindow ? undefined : watchLabUse()), []);
  const b = boot.value;
  useEffect(() => {
    if (isAuxiliaryWindow) postDesktop({ type: "window", op: "appearance", value: desktopAppearance.value });
  }, [desktopAppearance.value]);
  // Reduce transparency "Off": the desktop keeps the window's glass under the system's own Reduce Transparency. Every
  // window says so (the choice is one per profile), so a window opened later is covered by its own shell.
  const forceGlass = transparencyPref.value === "full";
  useEffect(() => { postDesktop({ type: "window", op: "forceGlass", value: forceGlass }); }, [forceGlass]);
  // The main window tells the desktop app the stage's ground (the pack's, in this scheme), which it keeps for the next
  // start: the window and its web view are that colour before the page loads (crates/mini-desktop window_state::Ground).
  useEffect(() => {
    if (isAuxiliaryWindow || PREVIEW) return;
    const tell = () => {
      const hex = groundHex();
      // Linux: the title bar above the page takes the colour of the edge it meets.
      const edge = onLinuxDesktop() ? edgeHex() : null;
      if (hex) postDesktop({ type: "window", op: "ground", value: hex, scheme: resolvedTheme.value, ...(edge ? { edge } : {}) });
    };
    tell();
    if (!onLinuxDesktop()) return;
    const settled = setTimeout(tell, 400); // once the fade between two looks is over
    return () => clearTimeout(settled);
  }, [resolvedTheme.value, themePackPref.value, b.state]);
  // Every kind of window is covered while the device is locked, so the hook stays here rather than with the frame.
  useLockScreen(b.state === "ready" && !firstRun.value, !isRuntimeWindow && !isAuxiliaryWindow); // the lock screen and auto-lock (data-protection.md DP9)
  if (isMenubarWindow) return <MenuBarPopover />;
  if (isIslandWindow) return <NotchIsland />;
  if (isLiveCardWindow) return <LiveCardWindow />;
  if (b.state === "error") return <Failed detail={b.error} />;
  if (isPaletteWindow) return b.state === "loading" ? <Connecting /> : <Palette standalone />;
  // A main or runtime window: its code arrives alongside the host's answer, and the frame needs both.
  const win = windowModule.value;
  if (!win && windowModuleError.value) return <Failed detail={windowModuleError.value} code />;
  if (b.state === "loading" || !win) return <Connecting />;
  return <win.WindowApp />;
}

function Connecting() {
  return <div class="boot" role="status"><BootDrag /><Icon name="agent" size={22} />Connecting to Mini…</div>;
}
