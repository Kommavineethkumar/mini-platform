// Save what's on this page (Labs, `labsCollect`): what is on the page. One script, run in the page, looks through its links, pictures,
// players and drawn backgrounds in the order they stand in, and answers a short list. It loads nothing and changes nothing. It looks at
// this page and the frames of the same site in it, and never at another page. Its answer is untrusted: `readScan` takes only what is
// shaped like the list, and addresses only when they are http or https. Pure.
import { DOC, PICTURE, PROGRAM, SOUND, VIDEO } from "./names";

export const LIMITS = { files: 500, pictures: 400, media: 60, links: 30_000, ms: 700, url: 4000, words: 200, sources: 24 } as const;

/** A link to a file. `row`: the words around it. `list`: it stands in a numbered list. */
export interface RawFile { k: "f"; u: string; t: string; more: string; row: string; d: string; type: string; list: boolean }
/** A picture. `from`: its sizes as the page offers them; `link`: a larger one it leads to; `w`/`h`: its own size where known. */
export interface RawPicture { k: "i"; u: string; from: { u: string; w: number }[]; link: string; w: number; h: number; t: string; row: string }
export interface RawMedia { k: "m"; u: string; t: string; type: string }
export type Raw = RawFile | RawPicture | RawMedia;
export interface Scan {
  url: string; title: string; head: string; items: Raw[];
  /** Left out: icons and other small pictures, players that stream, and whether there was more than Mini lists. */
  small: number; streams: number; cut: boolean;
}

export function scanScript(limits: { files: number; pictures: number; media: number; links: number; ms: number } = LIMITS): string {
  const ext = (list: readonly string[]) => list.join("|");
  return String.raw`(() => {
  const F = /\.(${ext([...DOC, ...PROGRAM])})$/i, P = /\.(${ext(PICTURE)})$/i, M = /\.(${ext([...SOUND, ...VIDEO])})$/i, STREAM = /\.(m3u8|mpd|ism|f4m)$/i;
  const WORDS = ${LIMITS.words}, URLMAX = ${LIMITS.url}, end = Date.now() + ${Math.floor(limits.ms)};
  const out = { url: String(location.href), title: String(document.title || "").slice(0, 300), head: "", items: [], small: 0, streams: 0, cut: false };
  const n = { f: 0, i: 0, m: 0, seen: 0 };
  const words = (e) => String((e && e.textContent) || "").slice(0, 4000).replace(/\s+/g, " ").trim().slice(0, WORDS);
  const attr = (e, a) => String(e.getAttribute(a) || "").slice(0, WORDS);
  const full = (raw, doc) => { try { const s = String(raw || "").trim(); if (!s || s.length > URLMAX) return ""; const u = new URL(s, doc.baseURI); return u.protocol === "http:" || u.protocol === "https:" ? u.href : ""; } catch { return ""; } };
  // What the end of the path says, else of a part after "?" that names a file.
  const names = (url) => { try { const u = new URL(url), leaf = decodeURIComponent(u.pathname.split("/").pop() || ""), all = [leaf]; let k = 0; for (const v of u.searchParams.values()) { if (++k > 30) break; if (v.length < 300) all.push(v); } return all; } catch { return []; } };
  const is = (re, url) => names(url).some((s) => re.test(s));
  const row = (e) => {
    const box = e.closest("tr,li,dd,figure,dt,p,article"), all = box ? words(box) : "", own = words(e);
    const cell = box && box.tagName === "TR" ? [...box.cells].filter((c) => !c.contains(e)).map(words).filter(Boolean) : null;
    const said = cell ? cell[0] || "" : own && all.includes(own) ? all.replace(own, " ").replace(/\s+/g, " ").trim() : all;
    if (said) return said;
    let at = e; for (let i = 0; i < 4 && at; i++) { for (let b = at.previousElementSibling, j = 0; b && j < 4; b = b.previousElementSibling, j++) { if (/^H[1-6]$/.test(b.tagName) || b.tagName === "DT") return words(b); } at = at.parentElement; }
    return "";
  };
  const size = (s) => { const v = parseFloat(s); return v > 0 && v < 1e5 ? v : 0; };
  // "a.jpg 480w, b.jpg 2x": an address can hold a comma, so the parts are taken one by one.
  const sources = (set, doc, base) => {
    const got = [], re = /\s*([^\s,][^\s]*[^\s,]|[^\s,])(?:\s+([\d.]+)([wx]))?\s*(?:,|$)/g; let m, k = 0;
    const text = String(set || "").slice(0, 20000);
    while ((m = re.exec(text)) && k++ < ${LIMITS.sources}) { if (!m[0]) break; const u = full(m[1], doc); if (u) got.push({ u, w: m[3] === "w" ? size(m[2]) : m[3] === "x" ? size(m[2]) * base : base }); }
    return got;
  };
  const doc = (d, depth) => {
    if (!d || !d.documentElement) return;
    if (!out.head) { const h = [...d.querySelectorAll("h1")].slice(0, 5).map(words).find(Boolean); if (h) out.head = h; }
    const all = d.querySelectorAll("a[href],area[href],img,video,audio,iframe,frame,object[data],embed[src],[style*='background'],[role=img]");
    for (let i = 0; i < all.length; i++) {
      if (++n.seen > ${Math.floor(limits.links)} || (n.seen % 64 === 0 && Date.now() > end)) { out.cut = true; return; }
      const e = all[i], tag = e.tagName;
      if (tag === "A" || tag === "AREA") {
        const u = full(e.getAttribute("href"), d);
        if (!u) continue;
        const type = attr(e, "type"), d2 = e.hasAttribute("download"), doc_ = is(F, u) || /^application\/(pdf|msword|zip|vnd\.|epub)/i.test(type), media = !doc_ && is(M, u);
        if (is(STREAM, u)) { out.streams++; continue; }
        if (media) { if (n.m++ < ${limits.media}) out.items.push({ k: "m", u, t: words(e) || attr(e, "aria-label") || attr(e, "title"), type }); else out.cut = true; continue; }
        if (!doc_ && !(d2 && !is(P, u))) {
          // A link to a picture that shows none itself is a picture of its own.
          if (is(P, u) && !e.querySelector("img")) { if (n.i++ < ${limits.pictures}) out.items.push({ k: "i", u, from: [], link: "", w: 0, h: 0, t: words(e) || attr(e, "title"), row: row(e) }); else out.cut = true; }
          continue;
        }
        if (n.f++ >= ${limits.files}) { out.cut = true; continue; }
        const im = e.querySelector("img[alt]");
        out.items.push({ k: "f", u, t: words(e), more: attr(e, "aria-label") || attr(e, "title") || (im ? attr(im, "alt") : ""), row: row(e), d: attr(e, "download"), type, list: !!e.closest("ol") });
      } else if (tag === "OBJECT" || tag === "EMBED") {
        const u = full(e.getAttribute(tag === "OBJECT" ? "data" : "src"), d), type = attr(e, "type");
        if (u && (is(F, u) || /^application\/pdf/i.test(type)) && n.f++ < ${limits.files}) out.items.push({ k: "f", u, t: attr(e, "title") || attr(e, "aria-label"), more: "", row: row(e), d: "", type, list: false });
      } else if (tag === "VIDEO" || tag === "AUDIO") {
        const s = [e.getAttribute("src"), ...[...e.querySelectorAll("source")].slice(0, 10).map((x) => x.getAttribute("src"))].map((x) => full(x, d)).filter(Boolean);
        const plain = s.find((u) => !is(STREAM, u));
        // Drawn in pieces, encrypted or streamed: left alone.
        if (e.mediaKeys || (!plain && (s.length || /^blob:/i.test(e.currentSrc || e.src || "") || e.srcObject))) { out.streams++; continue; }
        if (plain) { if (n.m++ < ${limits.media}) out.items.push({ k: "m", u: plain, t: attr(e, "title") || attr(e, "aria-label") || row(e), type: tag === "VIDEO" ? "video/" : "audio/" }); else out.cut = true; }
      } else if (tag === "IMG") {
        const b = e.getBoundingClientRect(), nw = e.naturalWidth || 0, nh = e.naturalHeight || 0, a = e.closest("a[href]"), to = a ? full(a.getAttribute("href"), d) : "";
        const set = [], dw = nw || size(e.getAttribute("width")) || b.width;
        const pic = e.parentElement && e.parentElement.tagName === "PICTURE" ? [...e.parentElement.querySelectorAll("source")].slice(0, 8) : [];
        for (const x of [e, ...pic]) set.push(...sources(x.getAttribute("srcset") || x.getAttribute("data-srcset"), d, b.width || dw));
        const u = full(e.currentSrc, d) || full(e.getAttribute("src"), d) || full(e.getAttribute("data-src") || e.getAttribute("data-original") || e.getAttribute("data-lazy-src"), d);
        const late = full(e.getAttribute("data-src") || e.getAttribute("data-original") || e.getAttribute("data-lazy-src"), d);
        if (late && late !== u) set.push({ u: late, w: dw + 1 });
        if (to && is(F, to)) { out.small++; continue; }
        const link = to && is(P, to) ? to : "", big = Math.max(nw, nh, link ? 1000 : 0, ...set.map((x) => x.w));
        // An icon, a dot that counts visitors, a line: small in itself, or drawn small and not known to be more.
        if ((!u && !set.length) || big > 0 && big < 120 || Math.min(nw || 999, nh || 999) < 24 || (b.width > 0 && Math.max(b.width, b.height) < 48 && !link) || (!big && Math.max(b.width, b.height) < 120)) { out.small++; continue; }
        if (n.i++ >= ${limits.pictures}) { out.cut = true; continue; }
        const f = e.closest("figure"), cap = f && f.querySelector("figcaption"), w = nw || size(e.getAttribute("width")) || b.width, h = nh || size(e.getAttribute("height")) || b.height;
        out.items.push({ k: "i", u: u || set[0].u, from: set.slice(0, ${LIMITS.sources}), link, w: Math.round(w), h: Math.round(h), t: attr(e, "alt").trim() || (cap ? words(cap) : "") || attr(e, "title"), row: cap ? words(cap) : "" });
      } else if (tag === "IFRAME" || tag === "FRAME") {
        let inner = null; try { inner = e.contentDocument; } catch { /* another site's */ }
        if (inner && depth < 2) doc(inner, depth + 1);
      } else {
        // A background is content when the page gives it a name, or when it is the whole of a link or a figure.
        const b = e.getBoundingClientRect(), named = attr(e, "role") === "img" ? attr(e, "aria-label") || " " : attr(e, "aria-label");
        if (Math.max(b.width, b.height) < 160 || Math.min(b.width, b.height) < 90 || words(e)) continue;
        if (!named && !e.closest("figure,a[href]")) continue;
        const m = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s]+))\s*\)/.exec(String(d.defaultView.getComputedStyle(e).backgroundImage).slice(0, URLMAX)), u = m ? full(m[1] || m[2] || m[3], d) : "";
        if (!u) continue;
        const a = e.closest("a[href]"), to = a ? full(a.getAttribute("href"), d) : "";
        if (n.i++ < ${limits.pictures}) out.items.push({ k: "i", u, from: [], link: to && is(P, to) ? to : "", w: Math.round(b.width), h: Math.round(b.height), t: named.trim(), row: "" }); else out.cut = true;
      }
    }
  };
  doc(document, 0);
  // A page may answer 1 MiB at most: what does not fit is left out, from the end.
  const size8 = new TextEncoder(), fits = []; let room = 900000;
  for (const x of out.items) { room -= size8.encode(JSON.stringify(x)).length + 1; if (room < 0) { out.cut = true; break; } fits.push(x); }
  out.items = fits;
  return JSON.stringify(out);
})()`;
}

const rec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number = LIMITS.words): string => (typeof v === "string" ? v.slice(0, max) : "");
const side = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1e5 ? Math.round(v) : 0);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), 1e6) : 0);
/** An address a file can be fetched from, or "". */
export function webAddress(v: unknown): string {
  if (typeof v !== "string" || !v || v.length > LIMITS.url || !/^https?:\/\//i.test(v)) return "";
  try { const u = new URL(v); return u.username || u.password ? "" : u.href; } catch { return ""; }
}

/** What the page answered, or null when it is not such a list. */
export function readScan(raw: unknown): Scan | null {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  if (!rec(v) || !Array.isArray(v.items)) return null;
  const items: Raw[] = [], n = { f: 0, i: 0, m: 0 };
  let cut = v.cut === true;
  for (const x of v.items.slice(0, LIMITS.files + LIMITS.pictures + LIMITS.media)) {
    if (!rec(x)) continue;
    const u = webAddress(x.u);
    if (!u) continue;
    if (x.k === "f") { if (n.f++ < LIMITS.files) items.push({ k: "f", u, t: text(x.t), more: text(x.more), row: text(x.row), d: text(x.d), type: text(x.type, 100), list: x.list === true }); else cut = true; }
    else if (x.k === "m") { if (n.m++ < LIMITS.media) items.push({ k: "m", u, t: text(x.t), type: text(x.type, 100) }); else cut = true; }
    else if (x.k === "i") {
      if (n.i++ >= LIMITS.pictures) { cut = true; continue; }
      const from = (Array.isArray(x.from) ? x.from : []).slice(0, LIMITS.sources).flatMap((s) => { const at = rec(s) ? webAddress(s.u) : ""; return at && rec(s) ? [{ u: at, w: side(s.w) }] : []; });
      items.push({ k: "i", u, from, link: webAddress(x.link), w: side(x.w), h: side(x.h), t: text(x.t), row: text(x.row) });
    }
  }
  return { url: webAddress(v.url), title: text(v.title, 300), head: text(v.head), items, small: count(v.small), streams: count(v.streams), cut };
}
