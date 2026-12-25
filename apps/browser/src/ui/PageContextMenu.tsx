import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MenuItem, MenuSep, formatShortcut, useMakesRoom } from "@mini/kit";
import { control, inspectTab, pages, reopenTab } from "../pages";
import { copyText, openTab, splitTab } from "../tabActions";
import { tabs } from "../state";
import { quietToast } from "../live";
import { isWebUrl } from "../core/url";
import { Popup } from "./common";
import { isCurrentPageActionSource, pageActionChanged, type PageActionSource } from "../integrations";
import { PageActions } from "./PageActions";
import { codeOfPart, offersPartCode } from "../partcode/door";
import { lookOfPage, offersPageLook } from "../pagelook/door";
import { offersPageWords, wordsOfPage } from "../pagewords/door";
import { wv, type HitTest } from "../webview";
import { gravityOn } from "../gravity";
import { pagePlaceItems } from "../core/pagePlace";
import { peekLink } from "../peekLink";
import { saveLinkForLater } from "../readLater";
import { canAddCard, collectPicture, collectWords } from "../collectCard";
import { OPEN_LINKED_PDF_LABEL, OPEN_PDF_LABEL, openPdfInReader, pdfInLink, pdfInTab } from "../openPdf";
import { pagePlace } from "../pagePlaceRun";
import { automationOf, engineById, engines } from "../engines/registry";
import { reportsUnsupported } from "../core/automation";
import { agentSiteOf } from "../core/agentStorageRows";
import { canAddImageToChat, canOfferImageActions } from "../core/pageImage";
import { addPageImageToChat, sendPageImage, copyPageImage, savePageImage } from "../pageImage";
import { OFFERS_LABEL } from "../core/toolbar";
import { loadReadPages, readOnlyFor, readPages, setReadPage, tabTakesReadMark } from "../agentReadPages";

export interface PageMenu { tabId: string; source: PageActionSource; x: number; y: number; pageX: number; pageY: number; hit: HitTest }
export function PageContextMenu({ menu, onClose, onAgentStorage, onTranslate, onUsePage, onLiveCard, onWatchPart }: { menu: PageMenu; onClose(): void; onAgentStorage?(): void; onTranslate?(): void; /** Add from this page: given only where something here can take from it (offersOpen.ts). */ onUsePage?(): void; /** Live cards (Labs): start one with the part under the pointer. Offered only when given. */ onLiveCard?(at: { x: number; y: number }): void; /** Watch the part under the pointer (watchPart.ts). */ onWatchPart?(at: { x: number; y: number }): void }) {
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
  // A plain page shows its daily rows at rest; "More…" reveals the rest in place, for this right-click only, and focuses the first
  // revealed row.
  const [moreFor, setMoreFor] = useState<PageMenu>();
  const more = moreFor === menu;
  // The rest comes in where "More…" stood, and the menu grows with it. Nothing drops: a row must not pass under the resting pointer.
  const rest = useRef<HTMLDivElement>(null);
  useMakesRoom(rest, more ? "rest" : "");
  // Another window may have marked or unmarked this page since this one last looked.
  useEffect(() => { if (more) void loadReadPages(); }, [more]);
  const readOnly = readOnlyFor(readPages.value, tab?.url);
  const revealed = useRef<HTMLSpanElement>(null);
  const focusRevealed = useRef(false);
  useLayoutEffect(() => {
    if (!more || !focusRevealed.current) return;
    focusRevealed.current = false;
    let el = revealed.current?.nextElementSibling;
    while (el && el.getAttribute("role") !== "menuitem") el = el.nextElementSibling;
    if (!(el instanceof HTMLElement)) return;
    // The held Enter that revealed these actions is not a second choice.
    const ignoreHeldEnter = (e: KeyboardEvent) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); };
    const owner = el.closest<HTMLElement>("[role=menu]");
    owner?.addEventListener("keydown", ignoreHeldEnter);
    el.focus();
    return () => owner?.removeEventListener("keydown", ignoreHeldEnter);
  }, [more]);
  // Reopen in Built-in only helps a page in another engine; the inspector rows only where the engine can open one (as in Main).
  const engine = engineById(info?.engine);
  const offerBuiltIn = engines.value.length > 1 && !!engine && !engine.builtIn;
  const inspectable = !!tab && isWebUrl(tab.url) && !!info?.wvId && !reportsUnsupported(automationOf(info?.engine), "inspect");
  // What agents saved for this site. Never offered on a private tab, where agents keep nothing, or without a way to open it.
  const offerAgentStorage = !!onAgentStorage && agentSiteOf(tab).kind === "site";
  // Copy, Save and Add to chat on a picture: from the page's own point, and only where the engine can read the page (core/pageImage.ts).
  const imageSrc = canOfferImageActions(hit, info?.wvId) ? hit.srcUrl : undefined;
  const atPoint = { x: menu.pageX, y: menu.pageY };
  const current = () => isCurrentPageActionSource(menu.source);
  const run = (fn: () => unknown) => {
    if (!claim()) return;
    void Promise.resolve().then(() => {
      if (!current()) { quietToast(pageActionChanged); return; }
      return fn();
    }).catch(e => quietToast((e as Error).message));
  };
  const copy = (text: string) => run(async () => {
    if (!await copyText(text, current) && current()) quietToast("Browser could not copy to the clipboard.");
  });
  // A picture inside a link keeps its own rows and only the most used link row at rest (the menu stays within about ten rows,
  // docs/dev/SIMPLE_FIRST.md); the other link rows wait under "More…". With a selection too, every link row waits there.
  const hasLink = !!hit.linkUrl && isWebUrl(hit.linkUrl);
  const linkedImage = hasLink && !!imageSrc;
  const linkOpenAtRest = !linkedImage || !hit.selectionText;
  // "Send to…" for the words, where the menu at rest has room for it.
  const sendAtRest = !hasLink && !imageSrc && placeItems.length === 0;
  const laterAtRest = !linkedImage && !hit.selectionText;
  // Peek (lab): a preview of the link without leaving the page.
  const previewRow = tab && !tab.agent ? <MenuItem icon="eye" onClick={() => run(() => peekLink(tabId, hit.linkUrl ?? ""))}>Preview link</MenuItem> : null;
  // parentId: the new tab remembers the page it was opened from (Kin), like a link that opens a new tab.
  const openLinkRow = <MenuItem icon="plus" onClick={() => run(() => openTab(hit.linkUrl!, { after: tabId, parentId: tabId, private: privateTab }))}>Open link in new tab</MenuItem>;
  // Read later never holds a page of a private tab, so its links are not offered there either.
  const laterLinkRow = tab && !privateTab ? <MenuItem icon="book" onClick={() => run(() => saveLinkForLater(hit.linkUrl ?? "", tab))}>Read link later</MenuItem> : null;
  const copyLinkRow = <MenuItem icon="link" onClick={() => copy(hit.linkUrl!)}>Copy link address</MenuItem>;
  // The picture, or the words, onto a collection: at rest where the menu has room for it. A picture goes before words selected elsewhere.
  const collectable = canAddCard(tab) && (!!imageSrc || !!hit.selectionText);
  const collectAtRest = !hasLink && !(imageSrc && hit.selectionText);
  const collectRow = collectable ? <MenuItem icon="layers" onClick={() => run(() => (imageSrc ? collectPicture(tabId, imageSrc, atPoint) : collectWords(tabId, hit.selectionText ?? "")))}>{imageSrc ? "Add image to collection…" : "Add selection to collection…"}</MenuItem> : null;
  // A PDF, behind the link or as the page itself: the one app that reads it is a press away (openPdf.ts, never from a private tab).
  const linkedPdf = pdfInLink(tab, hit.linkUrl);
  // "Send to…" for a picture. With words selected too, it waits under "More…" with the link rows.
  const sendImageRow = imageSrc && canAddImageToChat(tab) ? <MenuItem icon="send" onClick={() => run(() => sendPageImage(tabId, { srcUrl: imageSrc }, atPoint))}>Send image to…</MenuItem> : null;
  // A text field of an engine Mini draws the menu for: what the system's own menu has there, in place of Back and Reload.
  const field = hit.isEditable ? info?.wvId : undefined;
  const cutOrCopy = (action: "cut" | "copy") => run(async () => {
    if (!field) return;
    const { text } = await wv.edit(field, action);
    if (!text || !await copyText(text)) quietToast("Browser could not copy to the clipboard.");
  });
  const pasteHere = () => {
    // Read on the press itself: the clipboard is closed to anything later.
    const read = Promise.resolve(navigator.clipboard?.readText()).catch(() => undefined);
    run(async () => {
      const text = await read;
      if (!current() || !field) return;
      if (typeof text !== "string") { quietToast(`Mini could not read the clipboard. Press ${formatShortcut("Mod+V")} to paste.`); return; }
      if (text) await wv.edit(field, "paste", text);
    });
  };
  return <Popup label="Page actions" x={menu.x} y={menu.y} width={280} onClose={claim}>
    {field ? <>
      <MenuItem disabled={!hit.selectionText} onClick={() => cutOrCopy("cut")}>Cut</MenuItem>
      <MenuItem icon="copy" disabled={!hit.selectionText} onClick={() => cutOrCopy("copy")}>Copy</MenuItem>
      <MenuItem icon="text" onClick={pasteHere}>Paste</MenuItem>
      <MenuItem onClick={() => run(() => wv.edit(field, "selectAll"))}>Select all</MenuItem>
    </> : <>
    <MenuItem icon="left" disabled={info?.canBack === false} onClick={() => run(() => control(tabId, "back"))}>Back</MenuItem>
    <MenuItem icon="right" disabled={info?.canForward === false} onClick={() => run(() => control(tabId, "forward"))}>Forward</MenuItem>
    <MenuItem icon="refresh" onClick={() => run(() => control(tabId, "reload"))}>Reload</MenuItem>
    </>}
    {hasLink && <>
      <MenuSep />
      {linkedPdf && <MenuItem icon="reader" onClick={() => run(() => openPdfInReader(tabId, linkedPdf, menu.source))}>{OPEN_LINKED_PDF_LABEL}</MenuItem>}
      {!linkedImage && previewRow}
      {linkOpenAtRest && openLinkRow}
      {laterAtRest && laterLinkRow}
      {!linkedImage && copyLinkRow}
    </>}
    {imageSrc && <>
      <MenuItem icon="copy" onClick={() => run(() => copyPageImage(tabId, { srcUrl: imageSrc }, atPoint))}>Copy image</MenuItem>
      <MenuItem icon="download" onClick={() => run(() => savePageImage(tabId, { srcUrl: imageSrc }, atPoint))}>Save image</MenuItem>
      {canAddImageToChat(tab) && <MenuItem icon="agent" onClick={() => run(() => addPageImageToChat(tabId, { srcUrl: imageSrc }, atPoint))}>Add to chat</MenuItem>}
      {!hit.selectionText && sendImageRow}
    </>}
    {!field && !!hit.selectionText && <MenuItem icon="copy" onClick={() => copy(hit.selectionText!)}>Copy</MenuItem>}
    {collectAtRest && collectRow}
    {placeItems.length > 0 && <>
      <MenuSep />
      {placeItems.map((p) => <MenuItem key={p.action} icon="pin" onClick={() => run(async () => {
        const place = await pagePlace();
        if (!current()) { quietToast(pageActionChanged); return; }
        await place.press(tabId, p.action, { x: menu.pageX, y: menu.pageY });
      })}>{p.label}</MenuItem>)}
    </>}
    <MenuSep />
    {offersPageWords(tab) && !!info?.wvId && <MenuItem icon="edit" onClick={() => run(() => wordsOfPage(tabId, { x: menu.pageX, y: menu.pageY }))}>Change these words</MenuItem>}
    {offersPageLook(tab) && !!info?.wvId && <MenuItem icon="sliders" onClick={() => run(() => lookOfPage(tabId, { x: menu.pageX, y: menu.pageY }))}>Change how this looks</MenuItem>}
    {offersPartCode(tab) && !!info?.wvId && <MenuItem icon="code" onClick={() => run(() => codeOfPart(tabId, { x: menu.pageX, y: menu.pageY }))}>Open the code for this part</MenuItem>}
    {!linkedPdf && pdfInTab(tab) && <MenuItem icon="reader" onClick={() => run(() => openPdfInReader(tabId, undefined, menu.source))}>{OPEN_PDF_LABEL}</MenuItem>}
    <PageActions part="daily" sendAtRest={sendAtRest} tabId={tabId} selection={hit.selectionText ?? ""} source={menu.source} at={{ x: menu.x, y: menu.y }} onDone={claim} />
    {onLiveCard && <MenuItem icon="eye" onClick={() => run(() => onLiveCard(atPoint))}>Make a live card from this…</MenuItem>}
    <div ref={rest} style={{ display: "contents", "--motion-shift": "0px" }}>{!more ? <MenuItem icon="more" onClick={() => { focusRevealed.current = true; setMoreFor(menu); }}>More…</MenuItem> : <>
    <span ref={revealed} hidden />
    {onWatchPart && <MenuItem icon="eye" onClick={() => run(() => onWatchPart(atPoint))}>Watch this part of the page…</MenuItem>}
    {!!hit.selectionText && sendImageRow}
    {!collectAtRest && collectRow}
    {linkedImage && <>
      {!linkOpenAtRest && openLinkRow}
      {previewRow}
      {copyLinkRow}
    </>}
    {hasLink && !laterAtRest && laterLinkRow}
    {hasLink && <MenuItem icon="beside" onClick={() => run(async () => {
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
      })}>Open link in split pane</MenuItem>}
    {hit.srcUrl && hit.mediaType === "image" && isWebUrl(hit.srcUrl) && <>
      <MenuItem icon="image" onClick={() => run(() => openTab(hit.srcUrl!, { after: tabId, parentId: tabId, private: privateTab }))}>Open image in new tab</MenuItem>
      <MenuItem icon="link" onClick={() => copy(hit.srcUrl!)}>Copy image address</MenuItem>
    </>}
    <PageActions part="rest" sendAtRest={sendAtRest} onTranslate={onTranslate} tabId={tabId} selection={hit.selectionText ?? ""} source={menu.source} at={{ x: menu.x, y: menu.y }} onDone={claim} />
    {onUsePage && <MenuItem icon="box" onClick={() => run(onUsePage)}>{OFFERS_LABEL}</MenuItem>}
    {tabTakesReadMark(tab) && <MenuItem icon="lock" check={readOnly} onClick={() => run(async () => {
      const r = await setReadPage(tab, !readOnly);
      if (r) quietToast(r.on ? "Agents can only read this page now." : "Agents can use this page again, as your rules allow.");
    })}>Agents can only read this page</MenuItem>}
    {(offerBuiltIn || inspectable || offerAgentStorage) && <MenuSep />}
    {offerBuiltIn && <MenuItem icon="refresh" onClick={() => run(() => reopenTab(tabId, { engine: "system" }))}>Reopen in Built-in</MenuItem>}
    {inspectable && <>
      <MenuItem icon="code" shortcut={formatShortcut("Mod+Alt+I")} onClick={() => run(() => inspectTab(tabId))}>Developer tools</MenuItem>
      <MenuItem icon="eye" shortcut={formatShortcut("Mod+Shift+C")} onClick={() => run(() => inspectTab(tabId, { mode: "point", x: Math.round(menu.pageX), y: Math.round(menu.pageY) }))}>Inspect element</MenuItem>
    </>}
    {/* Directly below Inspect. */}
    {offerAgentStorage && onAgentStorage && <MenuItem icon="db" onClick={() => run(onAgentStorage)}>Agent storage</MenuItem>}
    </>}</div>
  </Popup>;
}
