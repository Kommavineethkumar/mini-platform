// The frame: sidebar + top band + panes + overlays, global shortcuts and focus tracking.
import { effect } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import { columns } from "../state/layout";
import {
  closeView, confirmDlg, dragging, finishOnboarding, focusView, focused, hiddenFrames, appById, itemTitle, layout, moveDialogFor, navigate, newWorkspaceOpen, openCore, paletteOpen, reviewRequestId,
  setMode, shortcutsOpen, sidebarMode, sidebarSheet, sidebarWidth, titles, activeLabel, islandOpen, resolvedTheme,
} from "../state/store";
import { installOcclusion, occlude, postDesktop } from "../state/occlusion";
import "./native.css";
import { resolvePage } from "../state/pages";
import { AppContextMenu, ConfirmDialog, MoveDialog, NewWorkspaceDialog, OcclusionLayer, RequestReview, ShortcutsSheet, Toasts } from "./Overlays";
import { AppFrame } from "./AppFrame";
import { CorePage } from "./CorePage";
import { Palette } from "./Palette";
import { Panes, isInteracting } from "./Panes";
import { Sidebar } from "./Sidebar";
import { TopBand, toggleSidebar } from "./TopBand";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const desktop = !!(window as any).__MINI__?.token;

// Pop-ups over native pages: kit overlays hold occlusion; the island card (its own element) too.
installOcclusion();
effect(() => (islandOpen.value ? occlude("island") : undefined));
// The sidebar as a floating sheet (rail / hidden modes) sits over the panes too.
effect(() => (sidebarSheet.value && sidebarMode.value !== "full" ? occlude("sidebar-sheet") : undefined));
// The window's glass and traffic lights follow the shell's theme (macOS appearance).
effect(() => postDesktop({ type: "window", op: "appearance", value: resolvedTheme.value }));

function useGlobalKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey) return;
      const k = e.key;
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (k === "k" || k === "K") { stop(); paletteOpen.value = !paletteOpen.value; }
      else if (k === "\\") { stop(); toggleSidebar(); }
      else if (k === "1" || k === "2" || k === "3") { stop(); setMode(Number(k) as 1 | 2 | 3); }
      else if (k === ",") { stop(); openCore("settings"); }
      else if (k === "/") { stop(); shortcutsOpen.value = !shortcutsOpen.value; }
      else if (k === "w" || k === "W") { const f = focused.value; if (f) { stop(); closeView(f.id); } }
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
      {shortcutsOpen.value && <ShortcutsSheet />}
      {reviewRequestId.value && <RequestReview id={reviewRequestId.value} />}
      {moveDialogFor.value && <MoveDialog id={moveDialogFor.value} />}
      {newWorkspaceOpen.value && <NewWorkspaceDialog />}
      {confirmDlg.value && <ConfirmDialog />}
      <AppContextMenu />
      <Toasts />
    </>
  );
}

export function Frame() {
  useGlobalKeys();
  const mode = sidebarMode.value;
  const f = focused.value;
  useEffect(() => {
    const live = f ? titles.value[f.id]?.title : "";
    const t = f ? live || itemTitle(f).title || itemTitle(f).app : "";
    document.title = [t, activeLabel.value.workspace, "Mini"].filter(Boolean).join(" · ");
  }, [f?.id, f && titles.value[f.id]?.title, activeLabel.value.workspace]);

  return (
    <div class={`shell ${mode === "rail" ? "rail" : mode === "hidden" ? "nosb" : ""}${desktop ? " desktop" : ""}${dragging.value ? " is-dragging" : ""}${isInteracting() && !dragging.value ? " is-resizing" : ""}`}
      style={{ "--sbw": mode === "full" ? `${sidebarWidth.value}px` : mode === "rail" ? "56px" : "0px" }}>
      <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); document.querySelector<HTMLElement>(".pane iframe, .pane")?.focus(); }}>Skip to content</a>
      {mode !== "hidden" && <Sidebar />}
      <TopBand />
      <main id="main" class="main"><Panes /></main>
      {sidebarSheet.value && (mode !== "full") && (
        <>
          <div class="sb-scrim" onClick={() => { sidebarSheet.value = false; }} />
          <Sidebar sheet />
        </>
      )}
      <div aria-hidden="true" style={{ position: "fixed", width: 0, height: 0, overflow: "hidden", visibility: "hidden" }}>
        {hiddenFrames.value.map((h) => {
          const app = appById.value.get(h.appId);
          return app ? <AppFrame key={h.id} item={{ id: h.id, appId: h.appId, viewId: h.viewId, slot: "pane" }} app={app} hidden /> : null;
        })}
      </div>
      <Overlays />
    </div>
  );
}

/** Full-page first run: the onboarding core page (shell-pages), with an escape hatch. */
export function Gate() {
  return (
    <div class={`shell nosb`}>
      <div class="gate" role="main" aria-label="Welcome to Mini">
        <div style={{ position: "fixed", right: 16, top: 14, zIndex: 21 }}><Button kind="ghost" size="sm" onClick={finishOnboarding}>Skip for now</Button></div>
        <CorePage pageId="onboarding" />
      </div>
      <Overlays />
    </div>
  );
}
export const hasOnboardingPage = () => !!resolvePage("onboarding").def;

/** `?pop=app/view`: a single view filling its own browser window (the pop-out target). */
export function PopWindow({ appId, viewId }: { appId: string; viewId: string }) {
  const app = appById.value.get(appId);
  const params = (() => { try { const p = new URLSearchParams(location.search).get("params"); return p ? JSON.parse(p) : undefined; } catch { return undefined; } })();
  const item = { id: `pop_${appId}_${viewId}`, appId, viewId, slot: "pane" as const, params };
  useEffect(() => { document.title = app ? `${app.manifest.name} · Mini` : "Mini"; }, [app?.id]);
  return (
    <div class="pop shell nosb" style={{ background: "var(--ground)" }}>
      <div class="pbody" id="main" role="main">
        {appId === "core" ? <CorePage pageId={viewId} params={params} /> : app ? <AppFrame item={item} app={app} slotOverride="window" /> : <div class="frame-note">That app is not installed.</div>}
      </div>
      <Overlays />
    </div>
  );
}
void columns; void layout; void moveDialogFor; void navigate;
