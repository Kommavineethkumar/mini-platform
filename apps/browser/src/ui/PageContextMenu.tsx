import { useRef } from "preact/hooks";
import { MenuItem, MenuSep } from "@mini/kit";
import { control, inspectTab, pages, reopenTab } from "../pages";
import { copyText, openTab, splitTab } from "../tabActions";
import { tabs } from "../state";
import { quietToast } from "../live";
import { isWebUrl } from "../core/url";
import { Popup } from "./common";
import { isCurrentPageActionSource, pageActionChanged, type PageActionSource } from "../integrations";
import { PageActions } from "./PageActions";
import type { HitTest } from "../webview";

export interface PageMenu { tabId: string; source: PageActionSource; x: number; y: number; pageX: number; pageY: number; hit: HitTest }
export function PageContextMenu({ menu, onClose }: { menu: PageMenu; onClose(): void }) {
  const { tabId, hit } = menu, info = pages.value[tabId];
  const privateTab = tabs.value.tabs.find((t) => t.id === tabId)?.private ?? false;
  const handled = useRef<PageMenu>();
  const claim = () => {
    if (handled.current === menu) return false;
    handled.current = menu;
    onClose();
    return true;
  };
  const run = (fn: () => unknown) => {
    if (!claim()) return;
    void Promise.resolve().then(() => {
      if (!isCurrentPageActionSource(menu.source)) { quietToast(pageActionChanged); return; }
      return fn();
    }).catch(e => quietToast((e as Error).message));
  };
  return <Popup label="Page actions" x={menu.x} y={menu.y} width={280} onClose={claim}>
    <MenuItem disabled={info?.canBack === false} onClick={() => run(() => control(tabId, "back"))}>Back</MenuItem>
    <MenuItem disabled={info?.canForward === false} onClick={() => run(() => control(tabId, "forward"))}>Forward</MenuItem>
    <MenuItem onClick={() => run(() => control(tabId, "reload"))}>Reload</MenuItem>
    {hit.linkUrl && isWebUrl(hit.linkUrl) && <>
      <MenuSep />
      {/* parentId: the new tab remembers the page it was opened from (Kin), like a link that opens a new tab. */}
      <MenuItem onClick={() => run(() => openTab(hit.linkUrl!, { after: tabId, parentId: tabId, private: privateTab }))}>Open Link in New Tab</MenuItem>
      <MenuItem onClick={() => run(async () => { const id = await openTab(hit.linkUrl!, { after: tabId, parentId: tabId, activate: false, private: privateTab });
        if (!isCurrentPageActionSource(menu.source)) {
          quietToast("The page or workspace changed. The link was not moved into a split pane.");
          return;
        }
        await splitTab(id);
      })}>Open Link in Split Pane</MenuItem>
      <MenuItem onClick={() => run(() => copyText(hit.linkUrl!))}>Copy Link Address</MenuItem>
    </>}
    {hit.srcUrl && hit.mediaType === "image" && isWebUrl(hit.srcUrl) && <>
      <MenuItem onClick={() => run(() => openTab(hit.srcUrl!, { after: tabId, parentId: tabId, private: privateTab }))}>Open Image in New Tab</MenuItem>
      <MenuItem onClick={() => run(() => copyText(hit.srcUrl!))}>Copy Image Address</MenuItem>
    </>}
    {!!hit.selectionText && <MenuItem onClick={() => run(() => copyText(hit.selectionText!))}>Copy</MenuItem>}
    <MenuSep />
    <PageActions tabId={tabId} selection={hit.selectionText ?? ""} source={menu.source} at={{ x: menu.x, y: menu.y }} onDone={claim} />
    <MenuSep />
    <MenuItem onClick={() => run(() => reopenTab(tabId, { engine: "system" }))}>Reopen in Built-in (WebKit)</MenuItem>
    <MenuItem shortcut="⌥⌘I" onClick={() => run(() => inspectTab(tabId))}>Developer Tools</MenuItem>
    <MenuItem shortcut="⇧⌘C" onClick={() => run(() => inspectTab(tabId, { mode: "point", x: Math.round(menu.pageX), y: Math.round(menu.pageY) }))}>Inspect Element</MenuItem>
  </Popup>;
}
