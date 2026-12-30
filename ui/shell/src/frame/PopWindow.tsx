// A window of its own (CONTRACT § 5, "Windows"; docs/design/magnetic-layout-and-runtimes.md § 2.3).
//
// `RuntimeWindow` is what `/?pop=<app>/<view>` and `/?runtime=<id>` show: the same `Panes` and frame layer as the
// main window (1-3 columns and a dock), under a slim title bar. Its sidebar is closed until asked for (state/sidebar.ts
// `runtimeSidebarOpen`) and then lists this window's apps, or the workspace (`sidebar.detachedScope`). With one view the pane header is
// hidden and the bar carries that view's title, so a one-view window looks like the pop-out it replaces.
//
// `PopWindow` is the older single-view window, kept under its name until every import has moved.
//
// Both wear the chosen material (Materials, not themes; lab `labs.materials`) on their bar, like the main window's chrome
// (frame/materials.css); Liquid Glass still draws the window where it is on.
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Icon, IconButton, MenuItem, MenuSep, Popover, formatShortcut } from "@mini/kit";
import { api } from "../api/client";
import { CORE, columns } from "../state/layout";
import { openLauncher } from "../state/launcher";
import { pageIcon, pageTitle } from "../state/pages";
import { closeMainWindow } from "./closeMain";
import { bindWebPopSelf, closeThisWindow, desktopWindowId, moveBackToMain, popFrameId, requestWindows, setNativeTitle, setWindowFloat, showMainWindow, windowFloats, windowTitleText } from "../state/popWindows";
import { appById, closeRuntimeWindow, closeView, declaresSidebarPanel, dockInMainSidebar, dockInMainTopBar, dockPopInMain, dragging, focused, hiddenFrames, itemTitle, layout, mergeAllInto, peerWindows, popFrameHandoff, popParamsOverride, popStays, receivePopParams, sidebarResizing, sidebarTint, titles, windowMode } from "../state/store";
import { urlPopParams } from "../state/popHandoff";
import { AppFrame } from "./AppFrame";
import { CorePage } from "./CorePage";
import { Overlays } from "./FrameOverlays";
import { FrameLayer } from "./layer/FrameLayer";
import { sidebarWidthPx, useSidebarWidthVar } from "./sidebar/widthVar";
import { MagnetOverlay } from "./MagnetOverlay";
import { Panes } from "./Panes";
import { RuntimeSwitcher, openRuntimeSwitcher, toggleRuntimeSwitcher } from "./RuntimeSwitcher";
import { Sidebar } from "./Sidebar";
import { WindowCaption } from "./WindowCaption";
import { detachedSidebarScope, runtimeSidebarOpen, setDetachedSidebarScope, toggleRuntimeSidebar } from "../state/sidebar";
import { wireLayoutEdit } from "../state/layoutEdit";
import { isQuickStyleKey, toggleQuickStyle } from "../state/quickStyle";
import { shortcutKey, wireShortcuts } from "../state/shortcuts";
import { wireAppKeys } from "./appKeys";
import { WINDOW_RUN_COMMANDS, wireRunKeys } from "./runKeys";
import { installPageBack } from "./pageBack";
import { recentsBlur, recentsKeyDown, recentsKeyUp, recentsOpen } from "./recentTabsKeys";
import { wireFrameLink } from "./layoutEdit/frameLink";
import { wireMaterialsInWindow } from "../state/materialsStore";
import { wireSitesWaitInWindow } from "./sitesWait";
import "./pop.css";
import "./magnet.css";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MINI = (window as unknown as { __MINI__?: { desktop?: boolean; platform?: string } }).__MINI__;
const isMacDesktop = !!MINI?.desktop && MINI.platform === "macos";

/** The `params` a pop-out was opened with (`?params=<json>`). */
export function popParams(search = location.search): unknown {
  return urlPopParams(search);
}

/** "Keep on top" for this window: the choice, and a way to flip it. A reloaded shell tells the desktop again. */
function useWindowFloat(): [boolean, () => void] {
  const [floats, setFloats] = useState(windowFloats);
  useEffect(() => { if (windowFloats()) setWindowFloat(true); }, []);
  return [floats, () => { setWindowFloat(!floats); setFloats(!floats); }];
}

/** A runtime window: its own panes, and a sidebar on request. */
export function RuntimeWindow() {
  const [floats, toggleFloat] = useWindowFloat();
  const items = layout.value.items.filter((i) => i.slot !== "sidebar-panel");
  const cols = columns(layout.value);
  const single = items.length === 1;
  const shown = focused.value ?? items[0] ?? null;
  const focusCol = !shown ? "none" : cols[0]?.id === shown.id ? "first" : "other";
  const t = shown ? itemTitle(shown) : null;
  const live = shown ? titles.value[shown.id]?.title : undefined;
  const name = t?.app ?? "Window";
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // In a browser the main window has a generated id and says it is the main one; on the desktop its id is "main".
  const mainThere = peerWindows.value.some((p) => p.main === true || p.windowId === "main");
  const seed = windowMode.kind === "runtime" ? windowMode.seed : undefined;
  const webKey = new URLSearchParams(location.search).get("window");
  const effectiveWebKey = !seed || desktopWindowId() ? undefined : (webKey ?? `${seed.appId}_${seed.viewId}`);

  const nativeTitle = windowTitleText(name, live);
  useEffect(() => { document.title = `${nativeTitle} · Mini`; setNativeTitle(nativeTitle); }, [nativeTitle]);
  useEffect(() => { requestWindows(); }, []);
  // My layout applies here too (the shell's chrome and every frame); editing happens in the main window. So does the chosen
  // material (labs.materials): the bar, the gutter and the pane heads wear it, light and dark, as the main window does.
  useEffect(() => { wireLayoutEdit(); wireFrameLink({ editor: false }); wireMaterialsInWindow(); wireSitesWaitInWindow(); }, []);
  useEffect(() => (seed ? bindWebPopSelf(effectiveWebKey, seed.appId, seed.viewId, receivePopParams) : undefined), [effectiveWebKey, seed?.appId, seed?.viewId]);
  // The person's own keys, and the ones an app frame here hands over: into this window's sidebar and back (sidebarKey.ts).
  useEffect(() => { wireShortcuts(); const off = wireAppKeys(), keys = wireRunKeys(); return () => { off(); keys(); }; }, []);
  useEffect(() => installPageBack(), []);
  // The recent tabs that Ctrl+Tab in a web page opened: the page is hidden under them, so their keys come here (as in Frame.tsx).
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (recentsOpen() && recentsKeyDown(e)) { e.preventDefault(); e.stopPropagation(); } };
    const up = (e: KeyboardEvent) => { recentsKeyUp(e); };
    const blur = () => { recentsBlur(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", down, true); window.removeEventListener("keyup", up); window.removeEventListener("blur", blur); };
  }, []);
  // Ctrl/Cmd+W closes the focused view (the last one takes the window); Mod+Shift+W always closes the window;
  // Mod+Shift+M / Ctrl+Alt+M toggles the runtime switcher symmetrically with the main window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutKey(e, WINDOW_RUN_COMMANDS) === "run") return;
      if (e.repeat || e.isComposing) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const k = e.key.toLowerCase();
      if ((mod && !e.altKey && e.shiftKey && k === "m") || (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && k === "m")) {
        e.preventDefault(); e.stopPropagation(); toggleRuntimeSwitcher(); return;
      }
      // The Look panel, as in the main window (Frame.tsx).
      if (!e.defaultPrevented && isQuickStyleKey(e, isMac)) { e.preventDefault(); e.stopPropagation(); toggleQuickStyle(); return; }
      if (!mod || e.altKey || k !== "w") return;
      e.preventDefault(); e.stopPropagation();
      if (e.shiftKey) { closeRuntimeWindow(); return; }
      const open = layout.value.items.filter((i) => i.slot !== "sidebar-panel");
      const f = focused.value;
      if (open.length > 1 && f) closeView(f.id); else closeRuntimeWindow();
    };
    // The sidebar, as in the main window (Frame.tsx): Mod+\ and Ctrl+Alt+S anywhere; Cmd+S on the Mac desktop unless
    // the key belongs to a field being edited.
    const onSidebarKey = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.defaultPrevented) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const k = e.key.toLowerCase();
      const editing = e.target instanceof Element && !!e.target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
      const hit = (mod && !e.altKey && !e.shiftKey && e.key === "\\") || (e.ctrlKey && e.altKey && !e.metaKey && k === "s")
        || (isMacDesktop && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && k === "s" && !editing);
      if (!hit) return;
      e.preventDefault(); e.stopPropagation();
      toggleRuntimeSidebar();
    };
    window.addEventListener("keydown", onSidebarKey);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keydown", onSidebarKey); };
  }, []);

  const pick = (f: () => void) => () => { setMenu(null); f(); };
  const sbOpen = runtimeSidebarOpen.value;
  const shell = useRef<HTMLDivElement>(null);
  useSidebarWidthVar(shell, sbOpen);
  const scope = detachedSidebarScope.value;
  const openAppIds = [...new Set(items.filter((i) => i.appId !== CORE).map((i) => i.appId))];
  return (
    <div ref={shell} class={`pop shell rt${sbOpen ? " with-sb" : " nosb"}${single ? " single" : ""}${dragging.value ? " is-dragging" : ""}${sidebarResizing.value ? " is-resizing sb-live" : ""}`} data-tint={sidebarTint.value} data-views={items.length} data-focus-col={focusCol}
      style={sbOpen ? { "--sbw": sidebarWidthPx() } : undefined}>
      {sbOpen && <Sidebar detachedAppIds={openAppIds} />}
      <div class="pop-bar">
        <IconButton icon="sidebar" label={sbOpen ? "Hide sidebar" : "Show sidebar"} pressed={sbOpen} onClick={() => toggleRuntimeSidebar()} />
        <span class="ico" aria-hidden="true">
          {!shown ? <Icon name="window" size={14} /> : shown.appId === CORE ? <Icon name={pageIcon(shown.viewId)} size={14} /> : <AppIcon src={api.iconUrl(shown.appId)} size={14} fallback="box" />}
        </span>
        <span class="app" dir="auto">{name}</span>
        {live && live !== name && <><span class="sep" aria-hidden="true">/</span><span class="ttl" dir="auto">{live}</span></>}
        {items.length > 1 && <span class="ttl rt-count">{items.length} panes</span>}
        <span style={{ flex: 1 }} />
        <IconButton icon="plus" label="Add app to this window" onClick={() => openLauncher()} />
        <IconButton icon="window" label="Windows" onClick={(e) => openRuntimeSwitcher(e.currentTarget as HTMLElement)} />
        <IconButton icon="more" label="Window options" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 252, y: r.bottom + 4 }); }} />
        {menu && (
          <Popover x={menu.x} y={menu.y} width={252} onClose={() => setMenu(null)} label="Window options">
            <MenuItem icon="window" onClick={pick(showMainWindow)}>Show main window</MenuItem>
            <MenuItem icon="move" disabled={!items.length || !mainThere} onClick={pick(() => { void mergeAllInto("main"); })}>Move all to main window</MenuItem>
            {shown && declaresSidebarPanel(shown) && <MenuItem icon="sidepanel" disabled={!mainThere} onClick={pick(() => { void dockInMainSidebar(shown.id); })}>Dock in main window's sidebar</MenuItem>}
            {shown && shown.appId !== CORE && <MenuItem icon="dock" disabled={!mainThere} onClick={pick(() => { void dockInMainTopBar(shown.id); })}>Dock under main window's top bar</MenuItem>}
            <MenuItem icon="columns" onClick={pick(() => openRuntimeSwitcher())}>Attach to window…</MenuItem>
            {desktopWindowId() && <MenuItem icon="pin" check={floats} onClick={pick(toggleFloat)}>Keep on top</MenuItem>}
            <MenuSep />
            <MenuItem icon="sidebar" shortcut={formatShortcut("Mod+\\")} onClick={pick(() => toggleRuntimeSidebar())}>{sbOpen ? "Hide sidebar" : "Show sidebar"}</MenuItem>
            <MenuItem icon="window" check={scope === "app"} onClick={pick(() => setDetachedSidebarScope("app"))}>Sidebar: Current app</MenuItem>
            <MenuItem icon="layers" check={scope === "workspace"} onClick={pick(() => setDetachedSidebarScope("workspace"))}>Sidebar: Full workspace</MenuItem>
            <MenuSep />
            <MenuItem icon="x" shortcut={formatShortcut("Mod+W")} onClick={pick(closeRuntimeWindow)}>Close window</MenuItem>
          </Popover>
        )}
        <WindowCaption />
      </div>
      <main id="main" class="rt-main" role="main"><Panes /></main>
      <FrameLayer />
      <MagnetOverlay />
      <RuntimeSwitcher />
      <Overlays />
    </div>
  );
}

/** The older one-view window. */
export function PopWindow({ appId, viewId }: { appId: string; viewId: string }) {
  const app = appById.value.get(appId);
  const isCore = appId === CORE;
  const params = popParamsOverride.value ? popParamsOverride.value.params : popParams();
  const webKey = new URLSearchParams(location.search).get("window");
  const effectiveWebKey = desktopWindowId() ? undefined : (webKey ?? `${appId}_${viewId}`);
  const item = { id: popFrameId(appId, viewId, desktopWindowId() ?? webKey ?? undefined), appId, viewId, slot: "pane" as const, params };
  // Init params for each new document of the view (first load, iframe reload, reloaded shell) come from the handoff
  // controller, not from `item.params`: it knows whether that state was already handed out (`init.view.resume`).
  const handoff = isCore ? undefined : popFrameHandoff(item.id);
  const name = isCore ? pageTitle(viewId) : app?.manifest.name ?? appId;
  const live = titles.value[item.id]?.title;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [floats, toggleFloat] = useWindowFloat();
  const gone = !isCore && (!app?.enabled);

  // The native title is the app's name (and the view's own title when it has one).
  const nativeTitle = `${windowTitleText(name, live)}`;
  useEffect(() => { document.title = `${nativeTitle} · Mini`; setNativeTitle(nativeTitle); }, [nativeTitle]);
  // The desktop tells every shell which pop-outs exist (it decides which window answers an app's UI actions).
  useEffect(() => { requestWindows(); }, []);
  useEffect(() => { wireLayoutEdit(); wireFrameLink({ editor: false }); wireMaterialsInWindow(); wireSitesWaitInWindow(); }, []);
  useEffect(() => bindWebPopSelf(effectiveWebKey, appId, viewId, receivePopParams), [effectiveWebKey, appId, viewId]);
  // Ctrl/Cmd+W closes this window, like closing a view in the main one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((isMac ? e.metaKey : e.ctrlKey) && !e.altKey && (e.key === "w" || e.key === "W")) { e.preventDefault(); e.stopPropagation(); closeMainWindow(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // The app was uninstalled or turned off while its window was open: say so, then let the window go.
  useEffect(() => {
    if (!gone) return;
    const t = setTimeout(closeThisWindow, 2500);
    return () => clearTimeout(t);
  }, [gone]);

  const back = () => { setMenu(null); if (popStays()) return; moveBackToMain({ appId, viewId, params }); };
  const dock = (edge: "side" | "top") => { setMenu(null); void dockPopInMain({ appId, viewId, ...(params !== undefined ? { params } : {}) }, edge); };
  return (
    <div class="pop shell nosb" data-tint={sidebarTint.value}>
      <div class="pop-bar">
        <span class="ico" aria-hidden="true">{isCore ? <Icon name={pageIcon(viewId)} size={14} /> : <AppIcon src={api.iconUrl(appId)} size={14} fallback="box" />}</span>
        <span class="app" dir="auto">{name}</span>
        {live && live !== name && <><span class="sep" aria-hidden="true">/</span><span class="ttl" dir="auto">{live}</span></>}
        <span style={{ flex: 1 }} />
        <IconButton icon="more" label="Window options" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 252, y: r.bottom + 4 }); }} />
        {menu && (
          <Popover x={menu.x} y={menu.y} width={252} onClose={() => setMenu(null)} label="Window options">
            <MenuItem icon="window" onClick={back}>Move back to main window</MenuItem>
            {!isCore && declaresSidebarPanel({ appId, viewId }) && <MenuItem icon="sidepanel" onClick={() => dock("side")}>Dock in main window's sidebar</MenuItem>}
            {!isCore && <MenuItem icon="dock" onClick={() => dock("top")}>Dock under main window's top bar</MenuItem>}
            {desktopWindowId() && <MenuItem icon="pin" check={floats} onClick={() => { setMenu(null); toggleFloat(); }}>Keep on top</MenuItem>}
            <MenuSep />
            <MenuItem icon="x" shortcut={formatShortcut("Mod+W")} onClick={() => { setMenu(null); closeMainWindow(); }}>Close window</MenuItem>
          </Popover>
        )}
        <WindowCaption />
      </div>
      <div class="pbody" id="main" role="main">
        {isCore ? <CorePage pageId={viewId} params={params} /> : gone ? <div class="frame-note"><Icon name="warn" size={20} /><div>{name} is not available any more. This window will close.</div></div> : <AppFrame item={item} app={app!} slotOverride="window" handoff={handoff} />}
      </div>
      {/* An action no open frame could answer mounts a hidden instance of the handler view (uiInvoke.ts). */}
      <div aria-hidden="true" style={{ position: "fixed", width: 0, height: 0, overflow: "hidden", visibility: "hidden" }}>
        {hiddenFrames.value.map((h) => {
          const a = appById.value.get(h.appId);
          return a ? <AppFrame key={h.id} item={{ id: h.id, appId: h.appId, viewId: h.viewId, slot: "pane" }} app={a} hidden /> : null;
        })}
      </div>
      <Overlays />
    </div>
  );
}
