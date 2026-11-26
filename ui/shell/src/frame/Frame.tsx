// The frame: sidebar + top band + panes + overlays, global shortcuts and focus tracking.
import { effect } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { ActionInfo } from "@mini/types";
import { api } from "../api/client";
import { columns } from "../state/layout";
import {
  apps, catalogVersion, confirmDlg, dragging, finishOnboarding, focusView, focused, appById, itemTitle, layout, moveDialogFor, navigate, newWorkspaceOpen, openCore, paletteOpen, reviewRequestId, incomingReviewId,
  setMode, shortcutsOpen, sidebarHidden, sidebarHoverReveal, sidebarMode, sidebarSheet, sidebarTint, sidebarWidth, sidebarTransparency, titles, activeLabel, islandOpen, resolvedTheme, soloPane, firstRunChoice,
} from "../state/store";
import { pushFocusedAppMenu, runNativeAppMenuCommand } from "../state/nativeAppMenu";
import { setAppMenuHandler } from "../state/desktopBridge";
import { installOcclusion, occlude, postDesktop } from "../state/occlusion";
import { installGlassBridge } from "../state/glassBridge";
import { effectiveLook } from "../state/glass";
import { closeThisWindow } from "../state/popWindows";
import { installMenus } from "../state/menus";
import { notifyView } from "./appCommand";
import { runCommand } from "./commands";
import { stepWorkspace } from "../state/workspaceStep";
import "./native.css";
import "./liquid.css";
import { resolvePage } from "../state/pages";
import { IncomingReview } from "./IncomingReview";
import { UpdateReview } from "./UpdateReview";
import { updateReview } from "../state/updates";
import { AppContextMenu, ConfirmDialog, MoveDialog, NewWorkspaceDialog, OcclusionLayer, QuickStyleMount, RequestReview, ShortcutsSheet, Toasts } from "./Overlays";
import { RecipeLaunchDialog } from "./RecipeLaunchDialog";
import { KitMount } from "./KitDialogs";
import { recipeLaunchId } from "../state/savedLayouts";
import { AppFrame } from "./AppFrame";
import { BuilderDialog } from "./BuilderDialog"; // AK10: the stand-in while dev.mini.builder is not installed
import { CorePage } from "./CorePage";
import { MenubarCustomize } from "./MenubarCustomize";
import { Palette } from "./Palette";
import { menubarCustomizeOpen } from "../state/glanceBoot";
import { Launcher } from "./Launcher";
import { launcherOpen, toggleLauncher } from "../state/launcher";
import { Panes, isInteracting } from "./Panes";
import { FrameLayer } from "./layer/FrameLayer";
import { Sidebar } from "./Sidebar";
import { frameDef } from "./frames/registry";
import { packFrame } from "../state/themePack";
import { SIDEBAR_DRAG } from "./sidebar/dnd";
import { TopBand, toggleSidebar } from "./TopBand";
import { WindowCaption } from "./WindowCaption";
import { windowDrag } from "./windowDrag";
import { ResumeStrip, resumeShown } from "./ResumeStrip";
import { FirstRunChoice } from "./FirstRunChoice";
import { layoutMode, wireLayoutMode } from "../state/layoutMode";
import { exitSkin, shellSkin, shellStageMode, stageHostResize, stagedSidebarMode, toggleSkin, wireStageMode } from "../state/stageMode";
import { assertiveText, politeText } from "../state/announce";
import { sidebarResizing } from "../state/store";
import { arrange } from "./Panes";
import { SkinExit } from "./SkinExit";
import { MagnetOverlay } from "./MagnetOverlay";
import { RuntimeSwitcher, openRuntimeSwitcher, toggleRuntimeSwitcher } from "./RuntimeSwitcher";
import type { ArrangeAction } from "../state/arrange";
import { editableSaveTarget, topbarShortcut } from "../state/topbarActions";
import { comboOf, handleLayoutEditKey, phase as layoutEditPhase, wireLayoutEdit } from "../state/layoutEdit";
import { wireSharedLayouts } from "../state/sharedLayouts";
import { ShareLayoutDialog } from "./ShareLayoutDialog";
import { wireFrameLink } from "./layoutEdit/frameLink";
import { isQuickStyleKey, toggleQuickStyle } from "../state/quickStyle";
import { LayoutEditHost } from "./layoutEdit/LayoutEditHost";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const desktop = !!(window as any).__MINI__?.token;
/** macOS draws its traffic lights over the top-left corner of the window; Windows and Linux keep a native title bar. */
const traffic = desktop && (window as any).__MINI__?.platform === "macos";
/** Windows draws no native frame: the shell draws the caption buttons (WindowCaption.tsx). */
const frameless = desktop && (window as any).__MINI__?.platform === "windows";

// Pop-ups over native pages: kit overlays hold occlusion; the island card (its own element) too.
installOcclusion();
installMenus(); // menus end on navigation and on the desktop's native-click report (state/menus.ts)
effect(() => (islandOpen.value ? occlude("island") : undefined));
// The sidebar as a floating sheet (rail / hidden modes) sits over the panes too.
effect(() => (sidebarSheet.value && stagedSidebarMode.value !== "full" ? occlude("sidebar-sheet") : undefined));
// The sidebar transparency washes Classic's vibrant plane (native.css); Liquid Glass paints no plane (liquid.css).
effect(() => {
  const value = effectiveLook.value === "liquid" ? null : sidebarTransparency.value;
  const root = document.documentElement;
  root.toggleAttribute("data-sidebar-transparency", value !== null);
  if (value === null) root.style.removeProperty("--sidebar-transparency");
  else root.style.setProperty("--sidebar-transparency", `${value}%`);
});
// The window's glass and traffic lights follow the shell's theme (macOS appearance).
effect(() => postDesktop({ type: "window", op: "appearance", value: resolvedTheme.value }));
// Liquid Glass: settings and `data-glass` rects to the native layer; its `supported` answer enables the Look switch.
installGlassBridge({ dark: () => resolvedTheme.value === "dark" });

/** Ctrl+Alt+key on the focused pane. True when the key is one of ours (it is then consumed even if the action is refused, and the refusal is spoken). */
function arrangeKey(e: KeyboardEvent): boolean {
  const f = focused.value;
  const c = e.code;
  const arrow = c === "ArrowLeft" ? "left" : c === "ArrowRight" ? "right" : c === "ArrowUp" ? "up" : c === "ArrowDown" ? "down" : null;
  if (c === "KeyM" && !e.shiftKey) { openRuntimeSwitcher(); return true; }
  if (!f) return false;
  let a: ArrangeAction | null = null;
  if (arrow && e.shiftKey) a = { kind: "movePane", dir: arrow };
  else if (arrow === "left" || arrow === "right") {
    const cols = columns(layout.value);
    const i = cols.findIndex((x) => x.id === f.id);
    const next = cols[(i + (arrow === "left" ? -1 : 1) + cols.length) % (cols.length || 1)];
    if (next && next.id !== f.id) focusView(next.id);
    return true;
  }
  else if (e.shiftKey) return false;
  else if (c === "BracketLeft") a = { kind: "attachBeside", side: "left" };
  else if (c === "BracketRight") a = { kind: "attachBeside", side: "right" };
  else if (c === "Backslash") a = { kind: "split", axis: "row" };
  else if (c === "KeyD") a = { kind: "detach" };
  else if (c === "KeyA") {
    // A lone view's controls are in the band (zero redundancy), not in its pane.
    const sel = soloPane.value?.id === f.id ? '.topband .tb-view button[aria-label="View options"]' : `.pane[data-pane="${CSS.escape(f.id)}"] button[aria-label="View options"]`;
    document.querySelector<HTMLElement>(sel)?.click();
    return true;
  }
  if (!a) return false;
  arrange(a, f.id);
  return true;
}

/** The two always-present live regions `announce()` writes to (state/announce.ts). */
function LiveRegions() {
  return (
    <>
      <div class="sr-only" data-live="polite" role="status" aria-live="polite" aria-atomic="true">{politeText.value}</div>
      <div class="sr-only" data-live="assertive" role="alert" aria-live="assertive" aria-atomic="true">{assertiveText.value}</div>
    </>
  );
}

function browserShortcutCommand(e: KeyboardEvent, mod: boolean): string | null {
  if (e.key === "F12") return "browser.inspect";
  if (!mod) return null;
  const code = e.code || `Key${e.key.toUpperCase()}`;
  if (code === "KeyI" && ((e.metaKey && (e.altKey || e.shiftKey)) || (e.ctrlKey && e.shiftKey))) return "browser.inspect";
  if (code === "KeyC" && e.shiftKey) return "browser.inspectPick";
  const k = e.key.toLowerCase();
  if (k === "r" && e.altKey) return "browser.reader";
  if (e.altKey) return null;
  if (e.shiftKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
    return e.code === "BracketLeft" ? "browser.prevTab" : "browser.nextTab";
  }
  if (k === "t" && e.shiftKey) return "browser.reopenClosedTab";
  if (k === "t") return "browser.newTab";
  if (k === "n" && e.shiftKey) return "browser.newPrivateTab";
  if (k === "l") return "browser.focusAddress";
  if (k === "f" && !e.shiftKey) return "browser.find";
  if (k === "r") return "browser.reload";
  if (k === "d") return "browser.bookmark";
  if (e.key === "[") return "browser.back";
  if (e.key === "]") return "browser.forward";
  if (e.key === "=" || e.key === "+") return "browser.zoomIn";
  if (e.key === "-") return "browser.zoomOut";
  if (e.key === "0") return "browser.zoomReset";
  return null;
}

function useGlobalKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The layout editor (⌘⇧E always; Esc, Enter, ⌘Z, ⇧⌘Z and Delete only while editing). First, so nothing else takes its keys.
      const combo = !e.repeat && !e.isComposing && !e.defaultPrevented ? comboOf(e, isMac) : null;
      if (combo && (combo === "Mod+Shift+E" || layoutEditPhase.peek() !== "off")) {
        const t = e.target instanceof Element ? e.target : null;
        const field = editableSaveTarget(e);
        const control = !!t?.closest("button:not([role=radio]), a, [role=checkbox], select");
        const overlay = paletteOpen.value || launcherOpen.value || shortcutsOpen.value;
        const skip = combo !== "Mod+Shift+E" && (overlay || (combo !== "Escape" && (field || ((combo === "Enter" || combo === "Delete") && control))));
        if (!skip && handleLayoutEditKey(combo)) { e.preventDefault(); e.stopPropagation(); return; }
      }
      // The Look panel (⌘⇧L / Ctrl+Shift+L), before the Browser's ⌘L: it does nothing while the layout editor is on or Mini is locked.
      if (!e.repeat && !e.isComposing && !e.defaultPrevented && isQuickStyleKey(e, isMac)) { e.preventDefault(); e.stopPropagation(); toggleQuickStyle(); return; }
      // ponytail: Cmd+S belongs to editors and web pages; only the focused native shell may use it.
      const mini = (window as Window & { __MINI__?: { desktop?: boolean; platform?: string } }).__MINI__;
      if (mini?.desktop && mini.platform === "macos" && e.key === "s" && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.repeat && !e.isComposing && !e.defaultPrevented && document.hasFocus()) {
        if (!editableSaveTarget(e) && !topbarShortcut(e, isMac)) { e.preventDefault(); e.stopPropagation(); toggleSidebar(); return; }
      }
      // Focus mode (⌘⇧\\) and peeking at the hidden sidebar (⌘⌥\\): by code, as Shift and Alt change what `\\` types.
      if (e.code === "Backslash" && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && (e.shiftKey !== e.altKey) && !e.repeat && !e.isComposing && !e.defaultPrevented) {
        e.preventDefault(); e.stopPropagation();
        if (e.shiftKey) runCommand("focusMode"); else runCommand("peekSidebar");
        return;
      }
      // Pane arrangement by keyboard (collaborative-sdk-and-accessibility.md § 6.2): Ctrl+Alt on every platform. AltGr
      // reports as Ctrl+Alt on Windows and types characters there, so it is left alone.
      if (e.ctrlKey && e.altKey && !e.metaKey && !e.repeat && !e.isComposing && !e.getModifierState?.("AltGraph")) { if (arrangeKey(e)) { e.preventDefault(); e.stopPropagation(); } return; }
      // Workspace switching (Ctrl+Shift+[ / ] on all OSes, or Alt+Shift+ArrowLeft/Right outside editable fields).
      if (e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
        e.preventDefault(); e.stopPropagation();
        stepWorkspace(e.code === "BracketLeft" ? -1 : 1);
        return;
      }
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !editableSaveTarget(e)) {
        e.preventDefault(); e.stopPropagation();
        stepWorkspace(e.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      const focusedItem = focused.value ?? layout.value.items.find((i) => i.slot !== "sidebar-panel");
      if (focusedItem?.appId === "dev.mini.browser" && !paletteOpen.value && !launcherOpen.value && !e.defaultPrevented) {
        const cmd = browserShortcutCommand(e, mod);
        if (cmd) { stop(); notifyView(focusedItem.id, cmd); return; }
      }
      if (!mod || e.altKey) return;
      const k = e.key;
      if (k === "k" || k === "K") { stop(); paletteOpen.value = !paletteOpen.value; }
      else if ((k === "a" || k === "A") && e.shiftKey) { stop(); toggleLauncher(); }
      else if ((k === "f" || k === "F") && e.shiftKey) { if (layoutMode.value === "shell") { stop(); toggleSkin(); } }
      // Not Backquote: ⌘` and ⌘~ cycle the app's windows on macOS and must stay the system's.
      else if ((k === "m" || k === "M") && e.shiftKey) { stop(); toggleRuntimeSwitcher(); }
      else if (k === "\\") { stop(); toggleSidebar(); }
      else if (k === "1" || k === "2" || k === "3") { stop(); setMode(Number(k) as 1 | 2 | 3); }
      else if (k === ",") { stop(); openCore("settings"); }
      else if (k === "/") { stop(); shortcutsOpen.value = !shortcutsOpen.value; }
      else if ((k === "w" || k === "W") && e.shiftKey) { stop(); closeThisWindow(); }
      else if (k === "w" || k === "W") { stop(); runCommand("closeView"); }
    };
    window.addEventListener("keydown", onKey);
    // Clicking into an app iframe moves focus there: the window blurs and the iframe becomes the active element.
    const onBlur = () => setTimeout(() => {
      const a = document.activeElement;
      if (a instanceof HTMLIFrameElement && a.dataset.item) focusView(a.dataset.item);
    }, 0);
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("blur", onBlur); };
  }, []);
}

export function Overlays() {
  return (
    <>
      <OcclusionLayer />
      {paletteOpen.value && <Palette />}
      {menubarCustomizeOpen.value && <MenubarCustomize onClose={() => { menubarCustomizeOpen.value = false; }} />}
      {launcherOpen.value && <Launcher />}
      {shortcutsOpen.value && <ShortcutsSheet />}
      {reviewRequestId.value && <RequestReview id={reviewRequestId.value} />}
      {incomingReviewId.value && <IncomingReview id={incomingReviewId.value} />}
      {updateReview.value && <UpdateReview />}
      {moveDialogFor.value && <MoveDialog id={moveDialogFor.value} />}
      {newWorkspaceOpen.value && <NewWorkspaceDialog />}
      {recipeLaunchId.value && <RecipeLaunchDialog key={recipeLaunchId.value} id={recipeLaunchId.value} />}
      <KitMount />
      <ShareLayoutDialog />
      {confirmDlg.value && <ConfirmDialog />}
      <BuilderDialog />
      <QuickStyleMount />
      <AppContextMenu />
      <Toasts />
      <LiveRegions />
    </>
  );
}

export function Frame() {
  useGlobalKeys();
  useEffect(() => { wireLayoutMode(); wireStageMode(); wireLayoutEdit(); wireSharedLayouts(); wireFrameLink(); }, []);
  const lm = layoutMode.value;
  // A frame draws its own chrome and owns the stage inset, so the sidebar's mode does not apply.
  const def = frameDef(packFrame.value);
  const mode = def ? "hidden" : stagedSidebarMode.value;
  const stage = shellStageMode.value;
  const cols = columns(layout.value);
  // A grip drag (Panes `resizing`) or a pane drag: read here, in render, so the class follows both signals.
  const interacting = isInteracting();
  const focusCol = !layout.value.items.length || !focused.value ? "none" : cols[0]?.id === focused.value.id ? "first" : "other";
  const [peek, setPeek] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const peekHovered = useRef(false);
  const cancelPeek = () => clearTimeout(timer.current);
  const startPeek = () => {
    if (sidebarSheet.value || !sidebarHoverReveal.value) return;
    cancelPeek();
    timer.current = setTimeout(() => { if (!sidebarHoverReveal.value) return; peekHovered.current = true; setPeek(true); sidebarSheet.value = true; }, 400);
  };
  const leavePeek = (event: MouseEvent, menuFocused = false) => {
    cancelPeek();
    if (event.relatedTarget instanceof Node && document.querySelector(".sidebar.sheet")?.contains(event.relatedTarget)) return;
    peekHovered.current = false;
    if (peek && !menuFocused && !document.querySelector(".sidebar.sheet")?.contains(document.activeElement)) sidebarSheet.value = false;
  };
  const blurPeek = (event: FocusEvent) => {
    const next = event.relatedTarget;
    if (!peekHovered.current && !(next instanceof Node && document.querySelector(".sidebar.sheet")?.contains(next))) sidebarSheet.value = false;
  };
  useEffect(() => { if (!sidebarSheet.value) setPeek(false); }, [sidebarSheet.value]);
  useEffect(() => { if (!sidebarHoverReveal.value && peek) sidebarSheet.value = false; }, [sidebarHoverReveal.value, peek]);
  useEffect(() => { cancelPeek(); }, [mode]);
  useEffect(() => cancelPeek, []);
  const f = focused.value;
  const [menuActions, setMenuActions] = useState<ActionInfo[]>([]);
  const menuActionsRef = useRef<ActionInfo[]>([]);
  menuActionsRef.current = menuActions;
  useEffect(() => {
    if (!desktop) return;
    setAppMenuHandler((cmd) => { void runNativeAppMenuCommand(cmd, menuActionsRef.current); });
    api.actions().then(setMenuActions).catch(() => {});
  }, [catalogVersion.value, apps.value.length]);
  useEffect(() => {
    if (!desktop || !traffic) return;
    pushFocusedAppMenu(f, f ? appById.value.get(f.appId) : undefined, menuActions);
  }, [f?.id, f?.appId, menuActions, apps.value]);
  useEffect(() => {
    const live = f ? titles.value[f.id]?.title : "";
    const t = f ? live || itemTitle(f).title || itemTitle(f).app : "";
    document.title = [t, activeLabel.value.workspace, "Mini"].filter(Boolean).join(" · ");
  }, [f?.id, f && titles.value[f.id]?.title, activeLabel.value.workspace]);

  return (
    <div class={`shell ${mode === "rail" ? "rail" : mode === "hidden" ? "nosb" : ""}${desktop ? " desktop" : ""}${traffic ? " traffic" : ""}${frameless ? " frameless" : ""}${dragging.value ? " is-dragging" : ""}${dragging.value?.startsWith(SIDEBAR_DRAG) ? " sb-dragging" : ""}${interacting && !dragging.value ? " is-resizing" : ""}${lm !== "shell" ? " focus-mode" : ""}${sidebarResizing.value ? " sb-live" : ""}${stageHostResize.value ? " host-stage" : ""}${soloPane.value ? " solo-pane" : ""}`} data-tint={sidebarTint.value} data-layout-mode={lm} data-stage={stage} data-skin={shellSkin.value} data-focus-col={focusCol}
      style={def ? undefined : { "--sbw": mode === "full" ? `${sidebarWidth.value}px` : mode === "rail" ? "68px" : "0px" }}>
      <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); const id = focused.value?.id; (document.querySelector<HTMLElement>(id ? `iframe[data-item="${CSS.escape(id)}"]` : ".pane") ?? document.querySelector<HTMLElement>(".pane"))?.focus(); }}>Skip to content</a>
      {def ? <def.Chrome /> : (
        <>
          {mode !== "hidden" && <Sidebar onPeekEnter={startPeek} onPeekCancel={cancelPeek} onPeekLeave={leavePeek} />}
          {mode === "hidden" && lm === "shell" && sidebarHidden.value && sidebarHoverReveal.value && <div class="sb-edge" onMouseEnter={startPeek} onMouseLeave={leavePeek} />}
          <TopBand />
        </>
      )}
      <main id="main" class={`main${resumeShown.value ? " has-resume" : ""}`} data-glass="" data-glass-id="stage" data-glass-tint="content"><ResumeStrip /><Panes />{firstRunChoice.value && <FirstRunChoice />}</main>
      {/* Every app iframe of the window: placed over the slots above, never re-parented (frame/layer/). */}
      <FrameLayer />
      {!def && sidebarSheet.value && (mode !== "full") && (
        <>
          {!peek && <div class="sb-scrim" aria-hidden="true" onClick={() => { sidebarSheet.value = false; }} />}
          <Sidebar sheet peek={peek} onPeekEnter={() => { peekHovered.current = true; }} onPeekLeave={leavePeek} onPeekBlur={blurPeek} />
        </>
      )}
      {lm === "shell" && stage === "full-skin" && <SkinExit onExit={exitSkin} />}
      <MagnetOverlay />
      <RuntimeSwitcher />
      {/* The layout editor (frame/layoutEdit/): outside every region, so overrides never reach it. */}
      <LayoutEditHost />
      <Overlays />
    </div>
  );
}

/** First run: the real shell, with the onboarding core page (shell-pages) where the panes go. The sidebar is the real
 *  one, in full and locked: it shows what setup has chosen (state/setupDraft.ts) and takes no input. A bare band keeps
 *  what the window itself needs: dragging, the caption buttons Windows does not draw, and the escape hatch.
 *  Under Liquid Glass the page and the escape hatch are glass like the stage and the band's capsule they stand in for,
 *  so their text gets the same legibility floor (glassBridge.ts) instead of sitting on the bare wallpaper. */
export function Gate() {
  return (
    <div class={`shell setup${desktop ? " desktop" : ""}${traffic ? " traffic" : ""}${frameless ? " frameless" : ""}`} data-tint={sidebarTint.value}
      style={{ "--sbw": `${sidebarWidth.value}px` }}>
      <Sidebar locked />
      {/* The locked sidebar takes no pointer, so this strip over its header drags the window in its place. */}
      <div class="setup-drag" aria-hidden="true" onMouseDown={windowDrag} />
      <header class="topband setup-band" aria-label="Window" onMouseDown={windowDrag}>
        <span class="grow" />
        <div class="tb-right" data-glass="" data-glass-id="band-right" data-glass-depth="1">
          <Button kind="ghost" size="sm" onClick={finishOnboarding}>Skip for now</Button>
        </div>
        <WindowCaption />
      </header>
      <main id="main" class="main setup-main" aria-label="Welcome to Mini" data-glass="" data-glass-id="stage" data-glass-tint="content">
        <CorePage pageId="onboarding" />
      </main>
      <Overlays />
    </div>
  );
}
export const hasOnboardingPage = () => !!resolvePage("onboarding").def;

/** `?pop=app/view`: a single view in its own window (PopWindow.tsx; native window or browser popup). */
export { PopWindow } from "./PopWindow";
