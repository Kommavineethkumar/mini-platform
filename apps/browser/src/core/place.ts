// Pins as places (design hub sidebar.html#places, queue row 12 "Gravity, with Pins as places"), first step: a pinned tab
// keeps the page it was pinned on as its place (`Tab.home`). Following links inside it is being away from the place, said
// in the sidebar ("Away from …") with "Back to …" one press away, and the person can make the page they are on the new
// place. Pinned tabs already have no gravity (the shell never weighs or sinks them), so being away never sinks one either.
// Pure: no DOM, no host calls (page scripts are returned as text for the Browser to run). The spot at a place (where you had
// scrolled to, and what you had selected) is at the end of this file. Not built yet: two places on one page.
import type { Tab, TabsState } from "./types";
import { hostOf } from "./url";

const MAX_TITLE = 200;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/**
 * What makes two addresses the same place: host without `www.`, path without a trailing slash, and the query. The scheme
 * (http and https) and the fragment (`#section`, a jump within the page) do not count. Anything that is not a web address
 * compares as written, without its fragment.
 */
export function placeKey(url: string): string {
  const raw = url.trim();
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return raw.replace(/#.*$/, "");
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `${host}${u.port ? `:${u.port}` : ""}${path}${u.search}`;
  } catch {
    return raw.replace(/#.*$/, "");
  }
}

export const samePlace = (a: string, b: string) => placeKey(a) === placeKey(b);

/** Can this tab have a place: pinned, and neither private (nothing of it may be kept) nor the agent's. */
const placeable = (t: Tab) => t.pinned && !t.private && !t.agent;

/** Is this pinned tab showing another page than its place. */
export function isAway(t: Tab): boolean {
  return placeable(t) && !!t.home && !samePlace(t.url, t.home.url);
}

/** The place's name for the sidebar: its title, else its site, else its address. */
export function placeName(t: Tab): string {
  const h = t.home;
  if (!h) return "";
  return cut(h.title.trim() || hostOf(h.url) || h.url, 60);
}

/** The place for a tab that is on the page it should keep. */
const here = (t: Tab): NonNullable<Tab["home"]> => ({ url: t.url, title: cut(t.title, MAX_TITLE) });

/**
 * Keep one tab's place true to its pin: a pinned tab without one takes the page it is on (just pinned, reopened pinned,
 * dragged among the pinned, or saved before places existed); an unpinned, private or agent tab keeps none; and while the
 * tab is at its place, the place takes the page's title once it has one (pinned while the page was still loading).
 */
export function settleHome(t: Tab): Tab {
  if (!placeable(t)) {
    if (!t.home) return t;
    const rest = { ...t };
    delete rest.home;
    return rest;
  }
  if (!t.home) return { ...t, home: here(t) };
  const title = cut(t.title, MAX_TITLE);
  if (title && title !== t.home.title && samePlace(t.url, t.home.url)) return { ...t, home: { ...t.home, title } };
  return t;
}

/** `settleHome` over every tab; the same state object back when nothing changed. */
export function settleHomes(s: TabsState): TabsState {
  let changed = false;
  const tabs = s.tabs.map((t) => { const n = settleHome(t); if (n !== t) changed = true; return n; });
  return changed ? { ...s, tabs } : s;
}

/** Make the page the tab is on its place (only for a tab that can have one). */
export function rehome(t: Tab): Tab {
  return placeable(t) ? { ...t, home: here(t) } : t;
}

// ---------------------------------------------------------------- the spot at a place (next step)
//
// "A pin is not a URL. It is a place: a page, where you had scrolled to, and what you had selected." The spot is kept on the
// pinned tab's place (`home.spot`), only on this device (the tab list in the Browser's own storage), and only when the person
// presses (pinning from the sidebar, "Pin this page instead", or "Remember this spot"). Restoring runs in the page through the
// Browser's page-script path: the selected passage is found again by its text (and a few words before it, to tell two copies
// apart), selected and brought into view; else the block that sat at the top of the view is put back where it was; else the
// scroll offset. When the page no longer has the passage (or the block), the place is "moved": said in the sidebar and in
// Places until the person keeps a new spot or forgets the old one. Nothing of the spot goes into the sidebar's entries.

/** Where the person was on a place's page. */
export interface Spot {
  /** Scroll offset in CSS pixels. */
  x: number;
  y: number;
  /** The selected passage, whitespace folded. */
  sel?: string;
  /** A few words right before the selection, to tell two copies of it apart. */
  pre?: string;
  /** The start of the text block that sat at the top of the view, and how far its top was below the view's top. */
  near?: string;
  nearTop?: number;
  /** When it was kept (ms). */
  at: number;
}

export const SPOT_LIMITS = { sel: 500, pre: 40, near: 120, offset: 10_000_000 };

const BLOCKS = "p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,dt,dd,td,th,figcaption,summary";
const lit = (v: unknown) => JSON.stringify(v);
const fold = (s: string) => s.replace(/\s+/g, " ").trim();

/** The script that reads where the page is: `{x, y, sel?, pre?, near?, nearTop?}`. Reads only; changes nothing in the page. */
export function captureSpotScript(): string {
  return `(function(){
var MS=${SPOT_LIMITS.sel},MP=${SPOT_LIMITS.pre},MN=${SPOT_LIMITS.near},B=${lit(BLOCKS)};
function fold(s){return String(s||'').replace(/\\s+/g,' ').trim();}
var out={x:Math.round(window.scrollX||0),y:Math.round(window.scrollY||0)};
try{var s=window.getSelection&&window.getSelection();
  if(s&&s.rangeCount&&!s.isCollapsed){var t=fold(s.toString());
    if(t){out.sel=t.slice(0,MS);
      try{var r=s.getRangeAt(0),pr=document.createRange();pr.setStart(document.body,0);pr.setEnd(r.startContainer,r.startOffset);out.pre=fold(pr.toString()).slice(-MP);}catch(e){}}}}catch(e){}
var els=document.querySelectorAll(B),vh=window.innerHeight||0;
for(var i=0;i<els.length&&i<20000;i++){var b=els[i].getBoundingClientRect();if(b.height<=0||b.bottom<=4)continue;if(b.top>=vh)break;
  var tx=fold(els[i].textContent);if(tx.length<8)continue;out.near=tx.slice(0,MN);out.nearTop=Math.round(b.top);break;}
return out;})()`;
}

/**
 * The script that brings the page back to `spot`. With `fallback` false it only acts on what it finds (a page still drawing
 * is tried again later); with `fallback` true it also scrolls to the kept offset when the passage is gone. Answers
 * `{sel, near: "found" | "missing" | "none", moved}`.
 */
export function restoreSpotScript(spot: Spot, fallback: boolean): string {
  return `(function(){
var S=${lit({ x: spot.x, y: spot.y, sel: spot.sel ?? "", pre: spot.pre ?? "", near: spot.near ?? "", nearTop: spot.nearTop ?? 0 })},FB=${fallback ? "true" : "false"},B=${lit(BLOCKS)};
function fold(s){return String(s||'').replace(/\\s+/g,' ').trim();}
var vh=window.innerHeight||0,res={sel:S.sel?'missing':'none',near:S.near?'missing':'none'};
var nearEl=null;
if(S.near){var els=document.querySelectorAll(B),want=S.y+S.nearTop,bd=1e15;
  for(var i=0;i<els.length&&i<20000;i++){var tx=fold(els[i].textContent);if(tx.slice(0,S.near.length)!==S.near)continue;
    var top=els[i].getBoundingClientRect().top+(window.scrollY||0),d=Math.abs(top-want);if(d<bd){bd=d;nearEl=els[i];}}
  if(nearEl){res.near='found';window.scrollTo(S.x,Math.max(0,Math.round(nearEl.getBoundingClientRect().top+(window.scrollY||0)-S.nearTop)));}}
var range=null;
if(S.sel){
  var body=document.body,txt='',nodes=[],offs=[],SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1};
  var w=document.createTreeWalker(body,4,{acceptNode:function(n){var p=n.parentNode;while(p&&p!==body){if(SKIP[p.nodeName])return 2;p=p.parentNode;}return 1;}});
  var n,want=S.sel.replace(/\\s+/g,''),pre=S.pre.replace(/\\s+/g,'');
  while((n=w.nextNode())&&txt.length<2000000){var v=n.nodeValue;for(var k=0;k<v.length;k++){var c=v.charAt(k);if(/\\s/.test(c))continue;txt+=c;nodes.push(n);offs.push(k);}}
  var at=-1,from=0;
  for(;want;){var f=txt.indexOf(want,from);if(f<0)break;if(at<0)at=f;if(!pre||txt.slice(Math.max(0,f-pre.length),f)===pre){at=f;break;}from=f+1;}
  if(at>=0){var e=at+want.length-1;
    try{range=document.createRange();range.setStart(nodes[at],offs[at]);range.setEnd(nodes[e],offs[e]+1);
      var sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);res.sel='found';
      var rb=range.getBoundingClientRect();if(rb.top<0||rb.bottom>vh)window.scrollTo(S.x,Math.max(0,Math.round(rb.top+(window.scrollY||0)-vh/3)));}catch(x){range=null;res.sel='missing';}}}
res.moved=res.sel==='missing'||(res.sel==='none'&&res.near==='missing');
if(!res.moved&&res.sel==='none'&&res.near==='none'){var se=document.scrollingElement||document.documentElement;
  if(se&&Math.max(0,se.scrollHeight-vh)<S.y-40)res.moved=true;else window.scrollTo(S.x,S.y);}
if(res.moved&&FB&&res.near!=='found')window.scrollTo(S.x,S.y);
return res;})()`;
}

const clampN = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === "number" && Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(hi, v))) : null;
const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  // eslint-disable-next-line no-control-regex
  const t = fold(v.replace(/[\u0000-\u001f\u007f]/g, " ")).slice(0, max);
  return t || undefined;
};

/** What the capture script answered, checked and cut to the limits; null when it is not a spot. */
export function readSpot(raw: unknown, now: number): Spot | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const x = clampN(r.x, 0, SPOT_LIMITS.offset), y = clampN(r.y, 0, SPOT_LIMITS.offset);
  if (x === null || y === null) return null;
  const spot: Spot = { x, y, at: now };
  const sel = text(r.sel, SPOT_LIMITS.sel);
  if (sel) { spot.sel = sel; const pre = text(r.pre, SPOT_LIMITS.pre); if (pre) spot.pre = pre; }
  const near = text(r.near, SPOT_LIMITS.near);
  const nearTop = clampN(r.nearTop, -SPOT_LIMITS.offset, SPOT_LIMITS.offset);
  if (near && nearTop !== null) { spot.near = near; spot.nearTop = nearTop; }
  return spot;
}

/** Is a kept value a spot as `readSpot` makes them (for reading the tab list back from storage). */
export function isSpot(v: unknown): v is Spot {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  const n = (k: string, lo: number) => typeof r[k] === "number" && Number.isFinite(r[k]) && (r[k] as number) >= lo && (r[k] as number) <= SPOT_LIMITS.offset;
  const s = (k: string, max: number) => r[k] === undefined || (typeof r[k] === "string" && !!r[k] && (r[k] as string).length <= max);
  if (!n("x", 0) || !n("y", 0) || !n("at", 0) || !s("sel", SPOT_LIMITS.sel) || !s("pre", SPOT_LIMITS.pre) || !s("near", SPOT_LIMITS.near)) return false;
  if (r.near !== undefined && !n("nearTop", -SPOT_LIMITS.offset)) return false;
  return true;
}

/** What the restore script answered: whether the spot moved. Null for anything malformed. */
export function readRestore(raw: unknown): { moved: boolean } | null {
  if (!raw || typeof raw !== "object") return null;
  const m = (raw as Record<string, unknown>).moved;
  return typeof m === "boolean" ? { moved: m } : null;
}

/** Is this pinned tab on its place's page now (a jump within the page counts). */
export const atPlace = (t: Tab): boolean => placeable(t) && !!t.home && samePlace(t.url, t.home.url);
/** Does the place keep a spot. */
export const hasSpot = (t: Tab): boolean => placeable(t) && !!t.home?.spot;
/** Did the page at the place lose the kept spot when it was last opened. */
export const isMoved = (t: Tab): boolean => hasSpot(t) && t.home!.moved === true;

/** Keep `spot` on the place, only while the tab is on its place's page; a new spot is never "moved". */
export function keepSpot(t: Tab, spot: Spot): Tab {
  if (!atPlace(t)) return t;
  const { moved: _m, ...home } = t.home!;
  return { ...t, home: { ...home, spot } };
}

/** Forget the place's spot (the place itself stays). */
export function forgetSpot(t: Tab): Tab {
  if (!t.home || (!t.home.spot && t.home.moved === undefined)) return t;
  const { spot: _s, moved: _m, ...home } = t.home;
  return { ...t, home };
}

/** Say whether the kept spot was found when the place was opened. */
export function markMoved(t: Tab, moved: boolean): Tab {
  if (!hasSpot(t) || (t.home!.moved === true) === moved) return t;
  const { moved: _m, ...home } = t.home!;
  return { ...t, home: moved ? { ...home, moved: true } : home };
}
