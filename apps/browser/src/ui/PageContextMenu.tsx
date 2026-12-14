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
import { gravityOn } from "../gravity";
import { pagePlaceItems } from "../core/pagePlace";
import { peekLink } from "../peekLink";
import { pagePlace } from "../pagePlaceRun";

export interface PageMenu { tabId: string; source: PageActionSource; x: number; y: number; pageX: number; pageY: number; hit: HitTest }
export function PageContextMenu({ menu, onClose }: { menu: PageMenu; onClose(): void }) {
  const { tabId, hit } = menu, info = pages.value[tabId];
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  const privateTab = tab?.private ?? false;
  // Gravity (lab), Pins as places from the page: pin where the person is reading, with what they selected (core/pagePlace.ts).
  const placeItems = gravityOn.value ? pagePlaceItems(tab, hit.selectionText ?? "") : [];
  const handled = useRef<PageMenu>();
  const claim = () => {
    if (handled.current === menu) return false;
    handled.current = menu;
    onClose();
    return true;
  };
  const current = () => isCurrentPageActionSource(menu.source);
  const run = (fn: () => unknown) => {
    if (!claim()) return;
    void Promise.resolve().then(() => {
      if (!current()) { quietToast(pageActionChanged); return; }
      return fn();
    }).catch(e => quietToast((e as Error).message));
  };
  const copy = (text: string) => run(async () => {
    if (!await copyText(text, current) && current()) quietToast("Browser couldn’t copy to the clipboard.");
  });
  return <Popup label="Page actions" x={menu.x} y={menu.y} width={280} onClose={claim}>
    <MenuItem disabled={info?.canBack === false} onClick={() => run(() => control(tabId, "back"))}>Back</MenuItem>
    <MenuItem disabled={info?.canForward === false} onClick={() => run(() => control(tabId, "forward"))}>Forward</MenuItem>
    <MenuItem onClick={() => run(() => control(tabId, "reload"))}>Reload</MenuItem>
    {hit.linkUrl && isWebUrl(hit.linkUrl) && <>
      <MenuSep />
      {tab && !tab.agent && <MenuItem icon="eye" onClick={() => run(() => peekLink(tabId, hit.linkUrl ?? ""))}>Peek Link</MenuItem>}
      {/* parentId: the new tab remembers the page it was opened from (Kin), like a link that opens a new tab. */}
      <MenuItem onClick={() => run(() => openTab(hit.linkUrl!, { after: tabId, parentId: tabId, private: privateTab }))}>Open Link in New Tab</MenuItem>
      <MenuItem onClick={() => run(async () => {
        if (tabs.peek().activeId !== tabId) return;
        let stayed = true;
        const stopWatching = tabs.subscribe(state => { if (state.activeId !== tabId) stayed = false; });
        let id: string;
        try { id = await openTab(hit.linkUrl!, { after: tabId, parentId: tabId, activate: false, private: privateTab }); }
        finally { stopWatching(); }
        if (!current()) {
          quietToast("The page or workspace changed. The link was not moved into a split pane.");
          return;
        }
        // Keep the already opened tab, but don't rearrange the pane after the person changed tabs.
        if (!stayed || tabs.peek().activeId !== tabId) {
          quietToast("Link kept in a background tab. It wasn’t opened in a split pane.");
          return;
        }
        await splitTab(id);
      })}>Open Link in Split Pane</MenuItem>
      <MenuItem onClick={() => copy(hit.linkUrl!)}>Copy Link Address</MenuItem>
    </>}
    {hit.srcUrl && hit.mediaType === "image" && isWebUrl(hit.srcUrl) && <>
      <MenuItem onClick={() => run(() => openTab(hit.srcUrl!, { after: tabId, parentId: tabId, private: privateTab }))}>Open Image in New Tab</MenuItem>
      <MenuItem onClick={() => copy(hit.srcUrl!)}>Copy Image Address</MenuItem>
    </>}
    {!!hit.selectionText && <MenuItem onClick={() => copy(hit.selectionText!)}>Copy</MenuItem>}
    {placeItems.length > 0 && <>
      <MenuSep />
      {placeItems.map((p) => <MenuItem key={p.action} onClick={() => run(async () => {
        const place = await pagePlace();
        if (!current()) { quietToast(pageActionChanged); return; }
        await place.press(tabId, p.action, { x: menu.pageX, y: menu.pageY });
      })}>{p.label}</MenuItem>)}
    </>}
    <MenuSep />
    <PageActions tabId={tabId} selection={hit.selectionText ?? ""} source={menu.source} at={{ x: menu.x, y: menu.y }} onDone={claim} />
    <MenuSep />
    <MenuItem onClick={() => run(() => reopenTab(tabId, { engine: "system" }))}>Reopen in Built-in (WebKit)</MenuItem>
    <MenuItem shortcut="⌥⌘I" onClick={() => run(() => inspectTab(tabId))}>Developer Tools</MenuItem>
    <MenuItem shortcut="⇧⌘C" onClick={() => run(() => inspectTab(tabId, { mode: "point", x: Math.round(menu.pageX), y: Math.round(menu.pageY) }))}>Inspect Element</MenuItem>
  </Popup>;
}
