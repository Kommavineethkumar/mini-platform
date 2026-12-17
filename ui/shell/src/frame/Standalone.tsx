// Fledge (Labs; docs/design/fledge.md, steps 3 and 5): the window of an app that has its own launcher. A satellite process
// loads `/?pop=<app>/<view>&standalone=1`, and this is what that address shows: the app alone, the whole window, under one
// slim strip with its icon, its name and Back to Mini. No sidebar, tab strip, room switcher or window switcher: the desk
// lives in Mini's own window. Everything else (the app's frame, its requests, toasts) works as in any runtime window.
import { useEffect, useRef } from "preact/hooks";
import { AppIcon, Button } from "@mini/kit";
import { api } from "../api/client";
import { backToMini, standaloneInfo } from "../state/fledge";
import { CORE } from "../state/layout";
import { wireLayoutEdit } from "../state/layoutEdit";
import { wireMaterialsInWindow } from "../state/materialsStore";
import { appById, dragging, focused, layout, sidebarTint, titles, windowMode } from "../state/store";
import { FrameLayer } from "./layer/FrameLayer";
import { Overlays } from "./FrameOverlays";
import { Panes } from "./Panes";
import { wireFrameLink } from "./layoutEdit/frameLink";
import "./pop.css";
import "./magnet.css";

/** The app and view this window stands for: the one on screen, else the one it was opened with. */
export function standaloneTarget(): { appId: string; viewId: string } | null {
  const items = layout.value.items.filter((i) => i.slot !== "sidebar-panel" && i.appId !== CORE);
  const shown = (focused.value && focused.value.appId !== CORE ? focused.value : null) ?? items[0] ?? null;
  if (shown) return { appId: shown.appId, viewId: shown.viewId };
  return windowMode.kind === "runtime" && windowMode.seed ? windowMode.seed : null;
}

export function StandaloneWindow() {
  const items = layout.value.items.filter((i) => i.slot !== "sidebar-panel");
  const target = standaloneTarget();
  const info = standaloneInfo();
  const name = (target ? appById.value.get(target.appId)?.manifest.name : undefined) ?? info.name ?? "App";
  const shown = focused.value ?? items[0] ?? null;
  const live = shown ? titles.value[shown.id]?.title : undefined;
  const going = useRef(false);

  // The window's title is the app's own name, as the Dock and the taskbar show it.
  useEffect(() => { document.title = name; }, [name]);
  useEffect(() => { wireLayoutEdit(); wireFrameLink({ editor: false }); wireMaterialsInWindow(); }, []);

  const back = () => {
    if (!target || going.current) return;
    going.current = true;
    void backToMini(target.appId, target.viewId).then((ok) => { if (!ok) going.current = false; });
  };

  return (
    <div class={`pop shell rt nosb standalone${items.length <= 1 ? " single" : ""}${dragging.value ? " is-dragging" : ""}`} data-tint={sidebarTint.value} data-views={items.length} data-standalone="">
      <div class="pop-bar">
        <span class="ico" aria-hidden="true">{target && <AppIcon src={api.iconUrl(target.appId)} size={14} fallback="box" />}</span>
        <span class="app">{name}</span>
        {live && live !== name && <><span class="sep" aria-hidden="true">/</span><span class="ttl">{live}</span></>}
        <span style={{ flex: 1 }} />
        <Button size="sm" kind="ghost" icon="window" class="sa-back" disabled={!target} title="Close this window and put the app back on Mini's desk" onClick={back}>Back to Mini</Button>
      </div>
      <main id="main" class="rt-main"><Panes /></main>
      <FrameLayer />
      <Overlays />
    </div>
  );
}
