// What the page menu needs to know about a right-click in a page the built-in engine draws. The engine names the link and the picture;
// the words that are selected, and the place of a menu asked for by key, are read from the page.
import { capturePageActionSource, isCurrentPageActionSource } from "./integrations";
import { evalIn } from "./pages";
import { tabs } from "./state";
import type { PageMenu } from "./ui/PageContextMenu";
import type { WebviewEvent } from "./webview";

/** A page that is busy must not hold the menu back: it opens without the words. */
const READ_MS = 250;
const soon = <T>(p: Promise<T>, or: T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p.catch(() => or), new Promise<T>((r) => { timer = setTimeout(() => r(or), READ_MS); })]).finally(() => clearTimeout(timer));
};

/** Where a menu asked for by key opens: at the foot of the selected words, else of what has focus, else at the top of the page. */
export const KEY_POINT_SCRIPT = `(function(){
var s=getSelection(),r=s&&!s.isCollapsed&&s.rangeCount?s.getRangeAt(0).getBoundingClientRect():null,a=document.activeElement;
if((!r||!r.width)&&a&&a!==document.body&&a!==document.documentElement)r=a.getBoundingClientRect();
if(!r||!r.width||r.bottom<0||r.top>innerHeight)return null;
return {x:Math.max(0,Math.min(r.left+2,innerWidth-1)),y:Math.max(0,Math.min(r.bottom-2,innerHeight-1))};
})()`;
const START = { x: 24, y: 24 };
export async function keyPoint(tabId: string): Promise<{ x: number; y: number }> {
  const spot = await soon(evalIn<{ x: number; y: number } | null>(tabId, KEY_POINT_SCRIPT), null);
  return spot && Number.isFinite(spot.x) && Number.isFinite(spot.y) ? spot : START;
}

/**
 * The words that are selected where the right-click was: in the frame that has the focus, however deep, else in the page itself. Each
 * frame keeps a selection of its own, so the words of another one are never given. A frame of another site can't be read: no words.
 */
export const WORDS_SCRIPT = `(function(){
var d=document,a;
for(var i=0;i<20;i++){
a=d.activeElement;
while(a&&a.shadowRoot&&a.shadowRoot.activeElement)a=a.shadowRoot.activeElement;
if(!a||!/^i?frame$/i.test(a.tagName))break;
try{d=a.contentDocument}catch(e){d=null}
if(!d)return "";
}
var s=d.getSelection&&d.getSelection();
return String(s||"").trim().slice(0,4000);
})()`;

/** The menu for the right-click `e` in the page of `tabId`, drawn over `rect`; null when the page or the tab changed meanwhile. */
export async function nativePageMenu(tabId: string, e: WebviewEvent, rect: Pick<DOMRect, "left" | "top" | "width" | "height"> | null): Promise<PageMenu | null> {
  const source = capturePageActionSource(tabId);
  if (!rect || !source || source.wvId !== e.id || tabs.peek().activeId !== tabId) return null;
  const pointed = typeof e.x === "number" && typeof e.y === "number" ? { x: e.x, y: e.y } : null;
  const [words, at] = await Promise.all([e.selected ? soon(evalIn<string>(tabId, WORDS_SCRIPT), "") : "", pointed ?? keyPoint(tabId)]);
  if (tabs.peek().activeId !== tabId || !isCurrentPageActionSource(source)) return null;
  return {
    tabId, source, pageX: at.x, pageY: at.y,
    x: rect.left + at.x * (e.vw ? rect.width / e.vw : 1), y: rect.top + at.y * (e.vh ? rect.height / e.vh : 1),
    hit: {
      ...(e.linkUrl ? { linkUrl: e.linkUrl } : {}), ...(e.srcUrl ? { srcUrl: e.srcUrl, mediaType: e.mediaType } : {}),
      ...(typeof words === "string" && words ? { selectionText: words } : {}),
    },
  };
}
