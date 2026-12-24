// A page's address, and what a check reads of it: its lines, its name and what it says about itself. The worker has no DOM, so a page
// fetched as text goes through the same bounded reader Articles uses; one opened out of sight answers READ_SCRIPT. Pure.
import { parseXml, type XmlNode } from "../../../../articles/src/core/xml";
import { isInline, withoutSilent } from "../../../../articles/src/core/pageTree";
import { normalisePageUrl, wordCount } from "../../core/lookAgain";
import { shopBits } from "./shopHtml";
import { MEMORY_CHARS, type Reading, TITLE_MAX, URL_MAX, type Via } from "./types";

const LINE_CHARS = 1200, LINES = 6000, DATA_CHARS = 60_000, DATA_BLOCKS = 6;

/** One line of plain words: no control characters, none that turn text around, white space folded. */
export const clean = (s: string): string => s.replace(/[\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "").replace(/[\s\p{Cc}]+/gu, " ").trim();
export const cut = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`);

/** Hosts of the person's own computer or network, by name or number. The host refuses what a name leads to; this refuses the plain ones first. */
function ownNetwork(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h.includes(":")) return true; // an IPv6 number: no public page is named so
  if (!h.includes(".") || /(^|\.)(localhost|local|internal|lan|home|corp|intranet|test|home\.arpa)$/.test(h)) return true;
  const n = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (!n) return /^[\d.]+$/.test(h);
  const a = Number(n[1]), b = Number(n[2]);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b < 128);
}

/** The address a watch goes by: a public web page, without a fragment, a name or a password in it. Null for anything else. */
export function watchUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > URL_MAX) return null;
  const typed = raw.trim();
  const url = normalisePageUrl(/^[a-z][a-z0-9+.-]*:/i.test(typed) && !/^[^/]*:\d/.test(typed) ? typed : `https://${typed}`);
  return url && !ownNetwork(new URL(url).hostname) ? url : null;
}

// Only a page that is nothing but a check has these. Cloudflare also puts a script of its own on ordinary pages; it is not among them.
const CHECK_PAGE = String.raw`_cf_chl_opt|/challenge-platform/[^"'\s]*orchestrate|captcha-delivery\.com|px-captcha|_Incapsula_Resource|awsWafCaptcha|captcha\.awswaf\.com|id="captcha-form"`;
const CHECK_BOX = String.raw`challenges\.cloudflare\.com/turnstile|hcaptcha\.com|/recaptcha/(?:api|enterprise)|arkoselabs\.com|funcaptcha\.com|friendlycaptcha`;
/** Whether a page asks to prove that a human is there. Mini never answers it. */
export const checkIn = (html: string): Reading["check"] => (new RegExp(CHECK_PAGE, "i").test(html) ? "page" : new RegExp(CHECK_BOX, "i").test(html) ? "box" : undefined);

const CHROME_ROLE = /^(?:navigation|banner|contentinfo|search|menu|menubar)$/i;
const hidden = (a: Record<string, string>): boolean => "hidden" in a || a["aria-hidden"] === "true" || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style ?? "");

/** JSON-LD blocks, before the scripts go. */
function dataOf(html: string): string[] {
  const out: string[] = [], open = /<script\b[^>]{0,400}?type\s*=\s*["']?application\/ld\+json[^>]{0,200}>/gi;
  let left = DATA_CHARS;
  for (let m = open.exec(html); m && out.length < DATA_BLOCKS && left > 0; m = open.exec(html)) {
    const from = m.index + m[0].length, to = html.indexOf("</script", from);
    if (to < 0) break;
    const text = html.slice(from, to).trim();
    if (text && text.length <= left) { out.push(text); left -= text.length; }
    open.lastIndex = to;
  }
  return out;
}

/** What is compared between two checks fits in what is remembered. The rest of a very long page is still searched for words. */
function fitted(lines: string[], extra: string[]): { lines: string[]; extra: string[] } {
  let left = MEMORY_CHARS, i = 0;
  while (i < lines.length && left >= (lines[i]?.length ?? 0) + 1) left -= (lines[i++]?.length ?? 0) + 1;
  return i === lines.length ? { lines, extra } : { lines: lines.slice(0, i), extra: [...extra, ...lines.slice(i)] };
}

/** A page fetched as text. */
export function readHtml(html: string, url: string, via: Via = "fetch"): Reading {
  const data = dataOf(html), lines: string[] = [], extra: string[] = [];
  let title = "", password = false, buffer = "", total = 0;
  const end = (aside: boolean) => {
    const line = clean(buffer);
    buffer = "";
    if (line && total++ < LINES) (aside ? extra : lines).push(line.length > LINE_CHARS ? line.slice(0, LINE_CHARS) : line);
  };
  const walk = (node: XmlNode, aside: boolean): void => {
    for (const kid of node.kids) {
      if (typeof kid === "string") { buffer += kid; continue; }
      const a = kid.attrs;
      if (kid.name === "title" && !title) { title = clean(textIn(kid)); continue; }
      if (kid.name === "input") {
        const type = (a.type ?? "").toLowerCase();
        if (type === "password" && !hidden(a)) password = true;
        if ((type === "submit" || type === "button") && a.value && !hidden(a)) buffer += ` ${a.value} `;
        continue;
      }
      if (kid.name === "head") { walk(kid, true); buffer = ""; continue; }
      if (hidden(a)) continue;
      if (kid.name === "br" || kid.name === "hr") { end(aside); continue; }
      const own = aside || kid.name === "nav" || kid.name === "footer" || CHROME_ROLE.test(a.role ?? "");
      const block = !isInline(kid.name) && kid.name !== "td" && kid.name !== "th" && kid.name !== "img";
      if (block) end(aside); else if (!isInline(kid.name)) buffer += " ";
      walk(kid, own);
      if (block) end(own); else if (!isInline(kid.name)) buffer += " ";
    }
    node.kids.length = 0;
  };
  const tree = parseXml(withoutSilent(html), { html: true, nodes: 60_000 }), shop = shopBits(tree, data, html);
  walk(tree, false);
  end(false);
  const check = checkIn(html);
  return { url, title: cut(title, TITLE_MAX), ...fitted(lines, extra), data, ...(Object.keys(shop).length ? { shop } : {}), password, ...(check ? { check } : {}), via };
}
const textIn = (n: XmlNode): string => n.kids.map((k) => (typeof k === "string" ? k : textIn(k))).join("");

/**
 * Asked of a page opened out of sight, again and again until `ready` and quiet. One synchronous expression, as `host.webview/eval` wants.
 * `innerText` leaves out what the page hides. It writes nothing to the page.
 */
export const READ_SCRIPT = `(() => {
  try {
    var d = document, b = d.body, short = function (s, n) { return String(s || "").slice(0, n); };
    var extra = [], boxes = d.querySelectorAll('nav,footer,[role="navigation"],[role="contentinfo"],[role="banner"] nav');
    for (var i = 0; i < boxes.length && i < 40; i++) extra.push(short(boxes[i].innerText, 20000));
    var data = [], ld = d.querySelectorAll('script[type="application/ld+json"]');
    for (var j = 0; j < ld.length && j < ${DATA_BLOCKS}; j++) data.push(short(ld[j].textContent, ${DATA_CHARS}));
    var pass = d.querySelectorAll('input[type="password"]'), seen = false;
    for (var k = 0; k < pass.length; k++) if (pass[k].getClientRects().length) seen = true;
    var html = short(d.documentElement && d.documentElement.outerHTML, 1500000);
    var check = new RegExp(${JSON.stringify(CHECK_PAGE)}, "i").test(html) ? "page" : new RegExp(${JSON.stringify(CHECK_BOX)}, "i").test(html) ? "box" : "";
    // What it brought: another site's files do not say their size, so each counts as 100 KB.
    var bytes = 0, got = performance.getEntriesByType("resource").concat(performance.getEntriesByType("navigation"));
    for (var m = 0; m < got.length; m++) bytes += got[m].transferSize || (got[m].decodedBodySize ? 0 : 100000);
    return { ready: d.readyState, bytes: bytes, url: String(location.href), title: short(d.title, 400), text: short(b && b.innerText, 400000), extra: extra, data: data, password: seen, check: check };
  } catch (e) { return null; }
})()`;

/** What READ_SCRIPT answered, as untrusted input. Null when the page said nothing usable yet. */
export function readAnswer(raw: unknown): (Reading & { ready: boolean; size: number; bytes: number }) | null {
  const r = raw as { ready?: unknown; bytes?: unknown; url?: unknown; title?: unknown; text?: unknown; extra?: unknown; data?: unknown; password?: unknown; check?: unknown } | null;
  if (!r || typeof r !== "object" || typeof r.text !== "string" || typeof r.url !== "string" || !/^https?:/i.test(r.url)) return null;
  const strings = (v: unknown, n: number, each: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, n).map((x) => x.slice(0, each)) : []);
  const linesOf = (s: string) => s.split("\n").map(clean).filter(Boolean).map((l) => l.slice(0, LINE_CHARS));
  const extra = strings(r.extra, 40, 20_000).flatMap(linesOf).slice(0, LINES);
  // The page's text holds its menus too: each of their lines is taken out once.
  const aside = new Map<string, number>();
  for (const l of extra) aside.set(l, (aside.get(l) ?? 0) + 1);
  const lines = linesOf(r.text.slice(0, 400_000)).filter((l) => { const n = aside.get(l) ?? 0; if (n) aside.set(l, n - 1); return !n; }).slice(0, LINES);
  return {
    url: r.url.slice(0, URL_MAX), title: cut(clean(typeof r.title === "string" ? r.title : ""), TITLE_MAX), ...fitted(lines, extra),
    data: strings(r.data, DATA_BLOCKS, DATA_CHARS), password: r.password === true, ...(r.check === "page" || r.check === "box" ? { check: r.check } : {}), via: "page", ready: r.ready === "complete", size: r.text.length,
    bytes: typeof r.bytes === "number" && r.bytes >= 0 ? r.bytes : 0,
  };
}

/** Words on the page itself, counted up to `max`. */
export function wordsOn(lines: readonly string[], max = 1000): number {
  let n = 0;
  for (const l of lines) { n += wordCount(l); if (n >= max) return max; }
  return n;
}
/** Characters of the page's own lines. */
export const sizeOf = (lines: readonly string[]): number => lines.reduce((n, l) => n + l.length, 0);
/** "shop.example.com" for an address: what a page is called until it says its name. */
export const hostName = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "The page"; } };
