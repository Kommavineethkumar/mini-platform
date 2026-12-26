// Pins as places (design hub sidebar.html#places, queue row 12 "Gravity, with Pins as places"), first step: a pinned tab
// keeps the page it was pinned on as its place (`Tab.home`). Following links inside it is being away from the place, said
// in the sidebar ("Away from …") with "Back to …" one press away, and the person can make the page they are on the new
// place. Pinned tabs already have no gravity (the shell never weighs or sinks them), so being away never sinks one either.
// Pure: no DOM, no host calls (page scripts are returned as text for the Browser to run). The spot at a place (where you had
// scrolled to, and what you had selected) is after that, and more places on the same page (two pins on one page are two
// places) at the end.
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

/**
 * The place a title would be if it is an address rather than a name: an engine names a page that is still loading by its
 * address ("example.com/fares"), and may say so before it says the tab has moved there. Undefined for a title in words.
 */
function addressTitle(title: string): string | undefined {
  const raw = title.trim();
  if (!raw || /\s/.test(raw)) return undefined;
  const schemed = /^https?:\/\//i.test(raw);
  if (!schemed && !/^[a-z0-9.-]+(:\d+)?(\/|$)/.test(raw)) return undefined;
  try {
    const u = new URL(schemed ? raw : `http://${raw}`);
    if (!u.port && !u.hostname.includes(".") && u.hostname !== "localhost") return undefined;
    return placeKey(u.href);
  } catch {
    return undefined;
  }
}

/** The place for a tab that is on the page it should keep. */
const here = (t: Tab): NonNullable<Tab["home"]> => ({ url: t.url, title: cut(t.title, MAX_TITLE) });

/**
 * Keep one tab's place true to its pin: a pinned tab without one takes the page it is on (just pinned, reopened pinned,
 * dragged among the pinned, or saved before places existed); an unpinned, private or agent tab keeps none; and while the
 * tab is at its place, the place takes the page's title once it has one (pinned while the page was still loading), though
 * never the address of another page.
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
  if (!title || title === t.home.title || !samePlace(t.url, t.home.url)) return t;
  // Another page's address as the title is the next page loading, not this place's name.
  const address = addressTitle(t.title);
  if (address !== undefined && address !== placeKey(t.home.url)) return t;
  return { ...t, home: { ...t.home, title } };
}

/** `settleHome` over every tab; the same state object back when nothing changed (zero allocations on clean state). */
export function settleHomes(s: TabsState): TabsState {
  const src = s.tabs;
  let next: Tab[] | null = null;
  for (let i = 0; i < src.length; i++) {
    const t = src[i];
    if (!t) continue;
    const n = settleHome(t);
    if (n !== t) {
      if (!next) next = src.slice();
      next[i] = n;
    }
  }
  return next ? { ...s, tabs: next } : s;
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
  /** How tall the page was (CSS pixels), to say roughly where on it a place is ("halfway down"). Older spots have none. */
  h?: number;
  /**
   * The block in `near` is the paragraph the person pointed at (right-click or long press, Pin this place from the page's
   * menu), not just the one at the top of the view. Going back lights it for a moment. Only with `near`; older spots have none.
   */
  pick?: true;
  /** When it was kept (ms). */
  at: number;
}

const SPOT_FIELDS: readonly (keyof Spot)[] = ["x", "y", "sel", "pre", "near", "nearTop", "h", "pick", "at"];
export const sameSpot = (a: Spot | undefined, b: Spot | undefined) =>
  a === b || (!!a && !!b && SPOT_FIELDS.every(key => a[key] === b[key]));

/** The primary saved spot and tab that a restore result belongs to; URL is bound when its page has loaded. */
export type PrimarySpotReview = Pick<Tab, "id" | "profile" | "openedAt"> & { homeUrl: string; spot: Spot; url?: string };

export const matchesPrimarySpot = (t: Tab | undefined, review: PrimarySpotReview): boolean =>
  !!t?.home && hasSpot(t) && t.id === review.id && t.profile === review.profile && t.openedAt === review.openedAt &&
    t.home.url === review.homeUrl && (review.url === undefined || t.url === review.url) && sameSpot(t.home.spot, review.spot);

export const SPOT_LIMITS = { sel: 500, pre: 40, near: 120, offset: 10_000_000 };

const BLOCKS = "p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,dt,dd,td,th,figcaption,summary";
const lit = (v: unknown) => JSON.stringify(v);
const fold = (s: string) => s.replace(/\s+/g, " ").trim();

/** A point in the page's view (CSS pixels), where the person pointed: right-click or long press on the page. */
export interface PagePoint { x: number; y: number }

/** A point fit for a page script: finite, rounded, never negative; null for anything else. */
export function pagePoint(v: unknown): PagePoint | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const x = clampN(r.x, 0, SPOT_LIMITS.offset), y = clampN(r.y, 0, SPOT_LIMITS.offset);
  return x === null || y === null ? null : { x, y };
}

/**
 * The script that reads where the page is: `{x, y, h, sel?, pre?, near?, nearTop?, pick?}`. Reads only; changes nothing in
 * the page. With `at` (where the person pointed, from the page's own menu) the block under that point is the one kept
 * ("click a paragraph, press Pin this place"), marked `pick`; when nothing with text is there, the block at the top of the
 * view, as without it.
 */
export function captureSpotScript(at?: PagePoint | null): string {
  const p = pagePoint(at);
  return `(function(){
var MS=${SPOT_LIMITS.sel},MP=${SPOT_LIMITS.pre},MN=${SPOT_LIMITS.near},B=${lit(BLOCKS)},AT=${lit(p)};
function fold(s){return String(s||'').replace(/\\s+/g,' ').trim();}
var se=document.scrollingElement||document.documentElement;
var out={x:Math.round(window.scrollX||0),y:Math.round(window.scrollY||0),h:Math.round(se?se.scrollHeight:0)};
try{var s=window.getSelection&&window.getSelection();
  if(s&&s.rangeCount&&!s.isCollapsed){var t=fold(s.toString());
    if(t){out.sel=t.slice(0,MS);
      try{var r=s.getRangeAt(0),pr=document.createRange();pr.setStart(document.body,0);pr.setEnd(r.startContainer,r.startOffset);out.pre=fold(pr.toString()).slice(-MP);}catch(e){}}}}catch(e){}
if(AT){try{var hit=document.elementFromPoint(AT.x,AT.y),bl=hit&&hit.closest?hit.closest(B):null;
  if(bl){var bt=fold(bl.textContent);if(bt.length>=8){out.near=bt.slice(0,MN);out.nearTop=Math.round(bl.getBoundingClientRect().top);out.pick=true;}}}catch(e){}}
var els=out.pick?[]:document.querySelectorAll(B),vh=window.innerHeight||0;
for(var i=0;i<els.length&&i<20000;i++){var b=els[i].getBoundingClientRect();if(b.height<=0||b.bottom<=4)continue;if(b.top>=vh)break;
  var tx=fold(els[i].textContent);if(tx.length<8)continue;out.near=tx.slice(0,MN);out.nearTop=Math.round(b.top);break;}
return out;})()`;
}

/** How long the paragraph stays lit after going back to a place, before it fades (ms). */
export const PLACE_LIT_MS = 2400;
/** How long the fade takes (none under reduced motion: it just goes). */
export const PLACE_LIT_FADE_MS = 600;
/** The attribute on the light's host in the page, so a new light replaces an old one. */
export const PLACE_LIT_ATTR = "data-mini-place-lit";
// style-ok: colours and sizes drawn inside third-party pages, where Mini's tokens do not exist
const LIT_CSS = "position:absolute;box-sizing:border-box;border-radius:6px;background:rgba(255,196,0,.18);box-shadow:0 0 0 2px rgba(255,170,0,.55);pointer-events:none;margin:0;padding:0";
// style-ok: the light's host must sit above the page's own layers
const LIT_HOST_CSS = "all:initial;position:absolute;left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483647";

/**
 * `light(el)`, for the page scripts: light one element for `PLACE_LIT_MS`. A box drawn over the page in a closed shadow root that
 * ignores the pointer and goes by itself; a new light replaces an old one, and nothing of the page is changed.
 */
export const LIGHT_FN = `function light(el){
  var old=document.querySelectorAll('[${PLACE_LIT_ATTR}]');for(var o=0;o<old.length;o++)old[o].remove();
  var r2=el.getBoundingClientRect(),host=document.createElement('div');host.setAttribute('${PLACE_LIT_ATTR}','');host.setAttribute('aria-hidden','true');
  host.style.cssText=${lit(LIT_HOST_CSS)};
  var root=host.attachShadow?host.attachShadow({mode:'closed'}):host,box=document.createElement('div');
  var calm=false;try{calm=!!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);}catch(e){}
  box.style.cssText=${lit(LIT_CSS)}+';left:'+Math.round(r2.left+(window.scrollX||0)-4)+'px;top:'+Math.round(r2.top+(window.scrollY||0)-4)+'px;width:'+Math.round(r2.width+8)+'px;height:'+Math.round(r2.height+8)+'px'+(calm?'':';transition:opacity ${PLACE_LIT_FADE_MS}ms ease');
  root.appendChild(box);(document.documentElement||document.body).appendChild(host);
  setTimeout(function(){if(calm){host.remove();return;}box.style.opacity='0';setTimeout(function(){host.remove();},${PLACE_LIT_FADE_MS});},${PLACE_LIT_MS});
  return true;
}`;

/**
 * The script that brings the page back to `spot`. With `fallback` false it only acts on what it finds (a page still drawing
 * is tried again later); with `fallback` true it also scrolls to the kept offset when the passage is gone. Answers
 * `{sel, near: "found" | "missing" | "none", moved, lit}`.
 *
 * With `light` (Gravity on) and the spot found, the paragraph is lit for `PLACE_LIT_MS` ("you land exactly there, with the
 * paragraph lit"): the block that holds the kept passage, or the block the person pointed at (`pick`). Never when the spot
 * moved, and never the block that only sat at the top of the view. The light is a box drawn over the page in a closed shadow
 * root that ignores the pointer and goes by itself; nothing of the page is changed.
 */
export function restoreSpotScript(spot: Spot, fallback: boolean, light = false): string {
  return `(function(){
var S=${lit({ x: spot.x, y: spot.y, sel: spot.sel ?? "", pre: spot.pre ?? "", near: spot.near ?? "", nearTop: spot.nearTop ?? 0, pick: spot.pick === true && !!spot.near })},FB=${fallback ? "true" : "false"},B=${lit(BLOCKS)},LT=${light ? "true" : "false"};
${LIGHT_FN}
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
      // Words folded away, or in a part of the page that scrolls by itself, are not in view however far the window goes.
      try{for(var up=range.startContainer.parentElement,below=null;up&&up!==body;below=up,up=up.parentElement){
        if(up.nodeName==='DETAILS'&&!up.open&&!(below&&below.nodeName==='SUMMARY'))up.open=true;
        if(up.getAttribute('hidden')==='until-found')up.removeAttribute('hidden');}
      for(var box=range.startContainer.parentElement;box&&box!==body&&box!==document.documentElement;box=box.parentElement){
        if(box.scrollHeight<=box.clientHeight+1||!/auto|scroll|overlay/.test(getComputedStyle(box).overflowY))continue;
        var bb=box.getBoundingClientRect(),rr=range.getBoundingClientRect();
        if(rr.top<bb.top||rr.bottom>bb.bottom)box.scrollTop+=Math.round(rr.top-bb.top-box.clientHeight/3);}}catch(x){}
      var rb=range.getBoundingClientRect();if(rb.top<0||rb.bottom>vh)window.scrollTo(S.x,Math.max(0,Math.round(rb.top+(window.scrollY||0)-vh/3)));}catch(x){range=null;res.sel='missing';}}}
res.moved=res.sel==='missing'||(res.sel==='none'&&res.near==='missing');
if(!res.moved&&res.sel==='none'&&res.near==='none'){var se=document.scrollingElement||document.documentElement;
  if(se&&Math.max(0,se.scrollHeight-vh)<S.y-40)res.moved=true;else window.scrollTo(S.x,S.y);}
if(res.moved&&FB&&res.near!=='found')window.scrollTo(S.x,S.y);
res.lit=false;
if(LT&&!res.moved){try{var blk=null;
  if(range){var c=range.startContainer;c=c&&c.nodeType===1?c:c&&c.parentElement;blk=c&&c.closest?c.closest(B):null;}
  else if(S.pick&&nearEl)blk=nearEl;
  if(blk)res.lit=light(blk);}catch(e){}}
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
  if (near && nearTop !== null) { spot.near = near; spot.nearTop = nearTop; if (r.pick === true) spot.pick = true; }
  const h = clampN(r.h, 0, SPOT_LIMITS.offset);
  if (h) spot.h = h;
  return spot;
}

/** Is a kept value a spot as `readSpot` makes them (for reading the tab list back from storage). */
export function isSpot(v: unknown): v is Spot {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  const n = (k: string, lo: number) => typeof r[k] === "number" && Number.isFinite(r[k]) && (r[k] as number) >= lo && (r[k] as number) <= SPOT_LIMITS.offset;
  const s = (k: string, max: number) => r[k] === undefined || (typeof r[k] === "string" && !!r[k] && (r[k] as string).length <= max);
  // A capture time is an epoch timestamp in milliseconds, not a bounded page coordinate.
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at < 0) return false;
  if (!n("x", 0) || !n("y", 0) || !s("sel", SPOT_LIMITS.sel) || !s("pre", SPOT_LIMITS.pre) || !s("near", SPOT_LIMITS.near)) return false;
  if (r.near !== undefined && !n("nearTop", -SPOT_LIMITS.offset)) return false;
  if (r.h !== undefined && !n("h", 0)) return false;
  if (r.pick !== undefined && (r.pick !== true || r.near === undefined)) return false;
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

// ---------------------------------------------------------------- more places on one page
//
// "Two pins on one page are two different places." A pinned tab at its place that already keeps a spot can keep another
// ("Keep another place on this page"), up to `MAX_MORE_PLACES`, each with its own spot and its own "moved" state, kept on the
// place (`home.more`) on this device like the first. Each is named by the page and roughly where on it the place is ("Bulk
// API, halfway down"), never by the page's words: the names travel in the sidebar's entries, which the host keeps on disk.
// Going back to one opens the place's page if the tab is away, then brings the page to that spot; forgetting one keeps it as
// `home.gone` for `PLACE_UNDO_MS`, so Undo can bring it back. A new page for the pin ("Pin this page instead") or unpinning
// drops them with the place.

/** Another place on the same page as the pin's own. `id` is the Browser's own, unique within the tab. */
export interface MorePlace { id: string; spot: Spot; moved?: boolean }

/** At most this many more places on one pinned page (so four in all with the first). */
export const MAX_MORE_PLACES = 3;
/** How long a forgotten place can be brought back with Undo. */
export const PLACE_UNDO_MS = 60_000;
const MAX_PLACE_ID = 40;

const placeIdOk = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{1,40}$/i.test(v) && v.length <= MAX_PLACE_ID;

/** Is a kept value another place as `addPlace` keeps them (for reading the tab list back from storage). */
export function isMorePlace(v: unknown): v is MorePlace {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  return placeIdOk(r.id) && isSpot(r.spot) && (r.moved === undefined || r.moved === true);
}

/** Is a kept list of more places well formed: each one valid, ids unique, at most `MAX_MORE_PLACES`. */
export function isMorePlaces(v: unknown): v is MorePlace[] {
  if (!Array.isArray(v) || v.length > MAX_MORE_PLACES || !v.every(isMorePlace)) return false;
  return new Set(v.map((p) => p.id)).size === v.length;
}

/** Is a kept "just forgotten" place well formed. */
export const isGonePlace = (v: unknown): v is { place: MorePlace; at: number } =>
  !!v && typeof v === "object" && !Array.isArray(v) && isMorePlace((v as Record<string, unknown>).place)
  && typeof (v as Record<string, unknown>).at === "number" && Number.isFinite((v as Record<string, unknown>).at) && ((v as Record<string, unknown>).at as number) >= 0;

/** The more places a pinned tab keeps (none for a tab that can have no place). */
export const morePlaces = (t: Tab): readonly MorePlace[] => (placeable(t) && t.home?.more) || [];

/** Can the person keep another place on this page now: at the place, the first spot kept, and room for one more. */
export const canAddPlace = (t: Tab): boolean => atPlace(t) && hasSpot(t) && morePlaces(t).length < MAX_MORE_PLACES;

/** Roughly where on the page a spot is, in words, from its offset and the page's height. */
export function whereOnPage(spot: Spot): string {
  if (!spot.h || spot.h <= 0) return spot.y <= 0 ? "at the top" : "further down";
  const f = spot.y / spot.h;
  if (f < 0.1) return "near the top";
  if (f < 0.35) return "a third of the way down";
  if (f < 0.6) return "halfway down";
  if (f < 0.8) return "further down";
  return "near the end";
}

/**
 * The name of each more place, in order: the place's name and where on the page it is ("Bulk API, halfway down"). Two that
 * would read the same get a number ("Bulk API, halfway down 2"), so every one can be told apart in a menu.
 */
export function morePlaceNames(t: Tab): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Map<string, number>();
  const page = placeName(t);
  for (const p of morePlaces(t)) {
    const base = cut(`${page}, ${whereOnPage(p.spot)}`, 80);
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    out.set(p.id, n === 1 ? base : `${base} ${n}`);
  }
  return out;
}

const withHome = (t: Tab, home: NonNullable<Tab["home"]>): Tab => ({ ...t, home });
const setMore = (home: NonNullable<Tab["home"]>, more: MorePlace[]): NonNullable<Tab["home"]> => {
  const { more: _m, ...rest } = home;
  return more.length ? { ...rest, more } : rest;
};

/** Keep another place on the page with `spot`, only while `canAddPlace` holds and `id` is new to the tab. */
export function addPlace(t: Tab, id: string, spot: Spot): Tab {
  const home = t.home;
  if (!home || !canAddPlace(t) || !placeIdOk(id) || morePlaces(t).some((p) => p.id === id) || home.gone?.place.id === id) return t;
  return withHome(t, setMore(home, [...morePlaces(t), { id, spot }]));
}

/** Forget one more place; it is kept as `home.gone` until `PLACE_UNDO_MS` after `now`, so Undo can bring it back. */
export function forgetPlace(t: Tab, id: string, now: number): Tab {
  const more = morePlaces(t);
  const p = more.find((x) => x.id === id);
  if (!p || !t.home) return t;
  return withHome(t, { ...setMore(t.home, more.filter((x) => x.id !== id)), gone: { place: p, at: now } });
}

/** Can Undo bring the place `id` back now: it is the one just forgotten, recently, and there is room for it. */
export function canRestorePlace(t: Tab, id: string, now: number): boolean {
  const g = placeable(t) ? t.home?.gone : undefined;
  return !!g && g.place.id === id && now - g.at >= 0 && now - g.at <= PLACE_UNDO_MS && morePlaces(t).length < MAX_MORE_PLACES;
}

/** Undo `forgetPlace`: the place comes back where it was in the list (at the end when that is past it). */
export function restorePlace(t: Tab, id: string, now: number): Tab {
  if (!canRestorePlace(t, id, now) || !t.home?.gone) return t;
  const { gone, ...home } = t.home;
  return withHome(t, setMore(home, [...morePlaces(t), gone.place]));
}

/** Say whether a more place's spot was found when it was opened. */
export function markPlaceMoved(t: Tab, id: string, moved: boolean): Tab {
  const more = morePlaces(t);
  const i = more.findIndex((x) => x.id === id);
  const found = more[i];
  if (!found || !t.home || (found.moved === true) === moved) return t;
  const { moved: _m, ...p } = found;
  const next = [...more];
  next[i] = moved ? { ...p, moved: true } : p;
  return withHome(t, setMore(t.home, next));
}

// ---------------------------------------------------------------- a place given up, kept a minute for Undo
//
// Unpinning a tab ends its place, and "Pin this page instead" swaps the place for the page the tab is on; either way the
// place, its spot and its other places on the page were gone for good. Now the one given up is kept on the tab as `given`
// for `PLACE_UNDO_MS`, on this device only, so Mini's Undo can bring it back on the person's press ("undoPlace", sent only by
// Mini, never in the menu). Nothing of it is published. A private or agent tab keeps none.

/** The action Mini sends to bring back a place just given up. */
export const UNDO_PLACE = "undoPlace";

/** A place given up: by unpinning (`unpinned`) or by "Pin this page instead" (`swapped`, with the page it was swapped for). */
export interface GivenPlace {
  home: { url: string; title: string; spot?: Spot; moved?: boolean; more?: MorePlace[] };
  at: number;
  by: "unpinned" | "swapped";
  /** For `swapped`: the page that became the place, so Undo holds only while it still is. */
  made?: string;
}

/** Is a kept given-up place well formed (for reading the tab list back from storage). */
export function isGivenPlace(v: unknown): v is GivenPlace {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  const h = r.home as Record<string, unknown> | undefined;
  if (!h || typeof h !== "object" || Array.isArray(h) || typeof h.url !== "string" || !h.url || typeof h.title !== "string") return false;
  if (h.spot !== undefined && !isSpot(h.spot)) return false;
  if (h.moved !== undefined && h.moved !== true) return false;
  if (h.more !== undefined && !isMorePlaces(h.more)) return false;
  if (h.gone !== undefined) return false;
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at < 0) return false;
  if (r.by !== "unpinned" && r.by !== "swapped") return false;
  return r.by === "swapped" ? typeof r.made === "string" && !!r.made : r.made === undefined;
}

const withoutGiven = (t: Tab): Tab => {
  if (!t.given) return t;
  const { given: _g, ...rest } = t;
  return rest;
};

/** Keep the tab's place as given up at `now` (unpinning or swapping it). The place's own "just forgotten" place is not kept. */
export function givePlace(t: Tab, by: GivenPlace["by"], now: number): Tab {
  if (!placeable(t) || !t.home) return withoutGiven(t);
  const { gone: _g, ...home } = t.home;
  return { ...t, given: { home, at: now, by, ...(by === "swapped" ? { made: placeKey(t.url) } : {}) } };
}

/** Can Undo bring the given-up place back now: kept less than `PLACE_UNDO_MS` ago, and the tab is as the change left it. */
export function canTakeBackPlace(t: Tab, now: number): boolean {
  const g = t.given;
  if (!g || t.private || t.agent || now - g.at < 0 || now - g.at > PLACE_UNDO_MS) return false;
  if (g.by === "unpinned") return !t.pinned && !t.group;
  return t.pinned && !!t.home && !!g.made && placeKey(t.home.url) === g.made;
}

/** Undo `givePlace`: pin the tab again (an unpinned one) and make the given-up place its place, spot and other places with it. */
export function takeBackPlace(t: Tab, now: number): Tab {
  if (!canTakeBackPlace(t, now) || !t.given) return t;
  const { given, ...rest } = t;
  return { ...rest, pinned: true, group: null, home: given.home };
}

/** Forget a given-up place once Undo can no longer bring it back (or the tab can never keep one). */
export function dropStaleGiven(t: Tab, now: number): Tab {
  const g = t.given;
  if (!g) return t;
  return t.private || t.agent || now - g.at > PLACE_UNDO_MS || now - g.at < 0 ? withoutGiven(t) : t;
}
