// A view in its own window (CONTRACT § 5, "Windows"): `/?pop=<app>/<view>`. Used by the desktop's native pop-out
// windows and by the browser popup in `mini serve`. Only that one view, under a slim title bar with a menu
// ("Move back to main window", "Close window"). The shell store, the event stream, the token push and the bridge
// run here exactly as in the main window (the iframe's `AppFrame` does the bridge); only the layout is absent.
import { useEffect, useState } from "preact/hooks";
import { AppIcon, Icon, IconButton, MenuItem, MenuSep, Popover, formatShortcut } from "@mini/kit";
import { api } from "../api/client";
import { CORE } from "../state/layout";
import { pageIcon, pageTitle } from "../state/pages";
import { bindWebPopSelf, closeThisWindow, desktopWindowId, moveBackToMain, popFrameId, requestWindows, setNativeTitle, windowTitleText } from "../state/popWindows";
import { appById, hiddenFrames, popFrameHandoff, popParamsOverride, receivePopParams, titles } from "../state/store";
import { urlPopParams } from "../state/popHandoff";
import { AppFrame } from "./AppFrame";
import { CorePage } from "./CorePage";
import { Overlays } from "./Frame";
import "./pop.css";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The `params` a pop-out was opened with (`?params=<json>`). */
export function popParams(search = location.search): unknown {
  return urlPopParams(search);
}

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
  const gone = !isCore && (!app || !app.enabled);

  // The native title is the app's name (and the view's own title when it has one).
  const nativeTitle = `${windowTitleText(name, live)}`;
  useEffect(() => { document.title = `${nativeTitle} · Mini`; setNativeTitle(nativeTitle); }, [nativeTitle]);
  // The desktop tells every shell which pop-outs exist (it decides which window answers an app's UI actions).
  useEffect(() => { requestWindows(); }, []);
  useEffect(() => bindWebPopSelf(effectiveWebKey, appId, viewId, receivePopParams), [effectiveWebKey, appId, viewId]);
  // Ctrl/Cmd+W closes this window, like closing a view in the main one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((isMac ? e.metaKey : e.ctrlKey) && !e.altKey && (e.key === "w" || e.key === "W")) { e.preventDefault(); e.stopPropagation(); closeThisWindow(); }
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

  const back = () => { setMenu(null); moveBackToMain({ appId, viewId, params }); };
  return (
    <div class="pop shell nosb">
      <div class="pop-bar">
        <span class="ico" aria-hidden="true">{isCore ? <Icon name={pageIcon(viewId)} size={14} /> : <AppIcon src={api.iconUrl(appId)} size={14} fallback="box" />}</span>
        <span class="app">{name}</span>
        {live && live !== name && <><span class="sep" aria-hidden="true">/</span><span class="ttl">{live}</span></>}
        <span style={{ flex: 1 }} />
        <IconButton icon="more" label="Window options" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 252, y: r.bottom + 4 }); }} />
        {menu && (
          <Popover x={menu.x} y={menu.y} width={252} onClose={() => setMenu(null)} label="Window options">
            <MenuItem icon="window" onClick={back}>Move back to main window</MenuItem>
            <MenuSep />
            <MenuItem icon="x" shortcut={formatShortcut("Mod+W")} onClick={() => { setMenu(null); closeThisWindow(); }}>Close window</MenuItem>
          </Popover>
        )}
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
