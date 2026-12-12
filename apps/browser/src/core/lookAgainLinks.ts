// Look again (Labs), the links on a page (browse.html#look-again: "every visited link, in the address bar and on any page, wears
// '2 changes since Tue'"): the pure part. After a page has been read, the Browser reads the addresses and words of its links
// (LINKS_SCRIPT, read only), and the pages among them that Look again kept and that hold changes the person has not looked at
// are listed by the address bar: "3 linked pages changed". The runtime is src/lookAgainLinks.ts, the chip and list
// ui/LookAgainLinks.tsx.
//
// Nothing is drawn in the page. A mark on a link would tell the site which of its links the person visited and Mini kept (the
// old :visited leak, and the page can read its own DOM and its CSS highlights), so the count stays in the Browser's own bar until
// the engine can draw in a layer the page cannot read. Each link costs one local lookup of what Mini already kept, never a
// request to the site.
import { mayKeep, normalisePageUrl, snapshotKey } from "./lookAgain";
import { barChipText, barCount, type BarChange } from "./lookAgainBar";

/** Most links read from a page. */
export const MAX_PAGE_LINKS = 600;
/** Most kept pages read per page: the links found in the index, in page order. */
export const LINK_LOOKUPS = 40;
/** Longest link text kept for the list. */
export const MAX_LINK_TEXT = 120;

/** One link on the page: its address (normalised) and the words it shows. */
export interface PageLink { url: string; text: string }

/** One linked page with changes the person has not looked at. */
export interface LinkChange extends PageLink { change: BarChange }

/**
 * Reads the page's links: `a` and `area` elements with an http(s) address, in the top document, its open shadow roots and its
 * same-origin frames, in reading order; links that take no room on screen (hidden menus) are left out. Answers
 * `{ok, url, links: [{href, text}]}`. It only reads; nothing on the page is changed.
 */
export const LINKS_SCRIPT = `(function(){
var MAX=${MAX_PAGE_LINKS},out=[],seen=0;
function txt(a){var t='';try{t=(a.innerText||a.textContent||'');}catch(e){}t=t.replace(/\\s+/g,' ').trim();
if(!t)t=(a.getAttribute('aria-label')||a.getAttribute('title')||a.getAttribute('alt')||'').replace(/\\s+/g,' ').trim();
if(!t){var im=a.querySelector&&a.querySelector('img[alt]');if(im)t=(im.getAttribute('alt')||'').trim();}
return t.slice(0,${MAX_LINK_TEXT * 2});}
function take(a){if(out.length>=MAX)return;var h=a.href;if(typeof h!=='string'||!/^https?:/i.test(h))return;
try{if(a.getClientRects&&a.getClientRects().length===0)return;}catch(e){}
out.push({href:h,text:txt(a)});}
function walk(n,d){if(!n||d>8||out.length>=MAX||++seen>200000)return;
var t=n.nodeType;
if(t===1){var tg=n.tagName;
if(tg==='A'||tg==='AREA'){take(n);}
if(tg==='SCRIPT'||tg==='STYLE'||tg==='TEMPLATE'||tg==='NOSCRIPT')return;
if(tg==='IFRAME'||tg==='FRAME'){var fd=null;try{fd=n.contentDocument;}catch(e){}if(fd&&fd.body)walk(fd.body,d+1);return;}
if(n.shadowRoot)walk(n.shadowRoot,d+1);}
for(var c=n.firstChild;c;c=c.nextSibling)walk(c,d);}
walk(document.body||document.documentElement,0);
return {ok:true,url:String(location.href),links:out};
})()`;

/** Fold a link's words to one short line. */
export function linkText(raw: unknown): string {
  const s = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  return s.length > MAX_LINK_TEXT ? `${s.slice(0, MAX_LINK_TEXT - 1).trimEnd()}…` : s;
}

/**
 * Read the script's answer for the page at `pageUrl`: the links that may be looked up, in page order, each page once (the first
 * link with words names it), at most `max`. Left out: the page itself and links within it, addresses Look again may not keep (the
 * built-in never-store hosts, the person's own list, sign-in and account addresses), and anything that is not a web page. Null for
 * an answer from another page (it moved on) or one that is not the script's.
 */
export function readPageLinks(raw: unknown, pageUrl: string, never: readonly string[], max = MAX_PAGE_LINKS): PageLink[] | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const page = normalisePageUrl(pageUrl);
  if (r.ok !== true || !Array.isArray(r.links) || !page || normalisePageUrl(typeof r.url === "string" ? r.url : "") !== page) return null;
  const out: PageLink[] = [];
  const at = new Map<string, number>();
  for (const l of r.links as unknown[]) {
    if (out.length >= max) break;
    if (!l || typeof l !== "object") continue;
    const href = (l as Record<string, unknown>).href;
    if (typeof href !== "string" || href.length > 4096) continue;
    const url = normalisePageUrl(href);
    if (!url || url === page || !mayKeep({ url }, true, never)) continue;
    const text = linkText((l as Record<string, unknown>).text);
    const i = at.get(url);
    if (i !== undefined) { if (!out[i]?.text && text) out[i] = { url, text }; continue; }
    at.set(url, out.length);
    out.push({ url, text });
  }
  return out;
}

/** The links whose pages Look again kept in `profile` (by the index's keys), in page order, at most `max`: the ones worth a read. */
export function keptLinks(links: readonly PageLink[], kept: ReadonlySet<string>, profile: string | undefined, max = LINK_LOOKUPS): PageLink[] {
  const out: PageLink[] = [];
  for (const l of links) {
    if (out.length >= max) break;
    if (kept.has(snapshotKey(l.url, profile))) out.push(l);
  }
  return out;
}

/** The chip by the address bar: "1 linked page changed", "3 linked pages changed". */
export function linksChipText(n: number): string {
  return n === 1 ? "1 linked page changed" : `${n} linked pages changed`;
}

/** The chip's tooltip: what it counts and where the count comes from. */
export function linksChipTitle(n: number): string {
  return `${n === 1 ? "A page" : `${n} pages`} this page links to changed since you last looked. Counted from what Mini kept on this device.`;
}

/** A row's name: the link's words, else the address without its scheme. */
export function linkName(l: PageLink): string {
  return l.text || l.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

/** A row's whole sentence, for its tooltip and screen readers: "Pricing, 2 changes since Tue". */
export function linkRowLabel(l: LinkChange, now: number, locale?: string): string {
  return `${linkName(l)}, ${barChipText(l.change, now, locale)}`;
}

/** Only links whose pages hold at least one change. */
export const withChanges = (rows: readonly LinkChange[]): LinkChange[] => rows.filter((r) => barCount(r.change) > 0);

/** How a press on a row opens the page: at the change here, at the change in a new tab, or as it is now (no diff, no marks). */
export type LinkOpen = "change" | "newTab" | "plain";
export function linkOpenHow(mods: { alt?: boolean; meta?: boolean; ctrl?: boolean; shift?: boolean }): LinkOpen {
  if (mods.alt) return "plain";
  return mods.meta || mods.ctrl || mods.shift ? "newTab" : "change";
}
