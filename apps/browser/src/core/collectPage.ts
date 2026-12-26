// What a page's card shows, read off the page once when the person presses "Add to collection…": the picture that stands for the page
// and a price, when the page itself states both an amount and a currency. The pure half: the one in-page script and the check of its
// answer, which is a page's word and so never trusted. The live half is ../collectCard.ts.
//
// The script asks nothing of the network and changes nothing: it looks at the pictures that are on the page and draws the best one
// to a small canvas. Most shops keep pictures on another host, and such a picture may be shown but not read; then only the place where
// it stands comes back, and the Browser cuts it out of its own picture of the page.
import { cleanPrice, type CardPrice } from "./collections";
import type { Rect } from "./regionLasso";

/** The page's data answer: the picture as a data address, or where it stands on the screen. */
export interface PageLook {
  /** The page's address as the page has it, to tell that it did not move on. */
  url: string;
  picture?: { data: string } | { rect: Rect };
  /** The top of the page's text, for a page with no picture of its own: its heading and the first lines under it. */
  top?: Rect;
  /** The words selected on the page, when some are. */
  words?: string;
  price?: CardPrice;
}

/** A picture smaller than this is an icon or a decoration, not what the page is about (page pixels). */
export const PICTURE_FROM = { w: 140, h: 100 };
/** A picture that is not the page's own choice (`og:image`) stands for it only when it takes this much of the screen (page pixels). */
const LARGE_AREA = 60_000;
const DATA_MAX = 3 * 1024 * 1024;
/** More selected words than a card keeps, so that the person can be told some were left out, and no more than that. */
const SELECTED_MAX = 4000;

export function pageLookScript(maxSide: number): string {
  const side = Math.max(1, Math.floor(Number.isFinite(maxSide) ? maxSide : 960));
  return `(() => {
  const SIDE = ${side}, MINW = ${PICTURE_FROM.w}, MINH = ${PICTURE_FROM.h}, LARGE = ${LARGE_AREA};
  const out = { ok: true, url: location.href };
  try { const picked = String(getSelection() || "").trim(); if (picked) out.words = picked.slice(0, ${SELECTED_MAX}); } catch (e) { /* nothing selected */ }
  const meta = (names) => { for (const n of names) { const el = document.querySelector('meta[property="' + n + '"], meta[name="' + n + '"], meta[itemprop="' + n + '"]'); const v = el && el.getAttribute("content"); if (v && v.trim()) return v.trim(); } return ""; };
  try {
    const amount = (v) => { const t = String(v == null ? "" : v).replace(/[\\s\\u00a0]/g, ""); if (/^\\d{1,9}(\\.\\d{1,4})?$/.test(t)) return Number(t); if (/^\\d{1,3}(,\\d{3})+(\\.\\d{1,2})?$/.test(t)) return Number(t.replace(/,/g, "")); return NaN; };
    const found = [];
    const take = (a, c) => { const n = amount(a), cur = String(c || "").trim().toUpperCase(); if (n > 0 && /^[A-Z]{3}$/.test(cur)) found.push([n, cur]); };
    // Products the page describes for machines. More than one is a list of things, whose prices are not this page's.
    let products = 0;
    const isProduct = (o) => [].concat(o["@type"] || []).some((t) => /(^|\\/)Product$/.test(String(t)));
    const walk = (o, depth) => {
      if (!o || typeof o !== "object" || depth > 5) return;
      if (Array.isArray(o)) { o.slice(0, 50).forEach((x) => walk(x, depth + 1)); return; }
      if (isProduct(o)) {
        products++;
        const offer = [].concat(o.offers || [])[0];
        if (offer && typeof offer === "object") {
          const spec = [].concat(offer.priceSpecification || [])[0] || {};
          take(offer.price != null ? offer.price : offer.lowPrice != null ? offer.lowPrice : spec.price, offer.priceCurrency || spec.priceCurrency);
        }
        return;
      }
      walk(o["@graph"], depth + 1); walk(o.mainEntity, depth + 1);
    };
    for (const el of Array.prototype.slice.call(document.querySelectorAll('script[type="application/ld+json"]'), 0, 20)) {
      const text = el.textContent || "";
      if (text.length < 500000) { try { walk(JSON.parse(text), 0); } catch (e) { /* not JSON */ } }
    }
    if (products > 1) found.length = 0;
    else if (!found.length) {
      take(meta(["product:price:amount", "og:price:amount"]), meta(["product:price:currency", "og:price:currency"]));
      const tags = document.querySelectorAll('[itemprop="price"]');
      if (!found.length && tags.length === 1) {
        const cur = document.querySelector('[itemprop="priceCurrency"]');
        take(tags[0].getAttribute("content") || tags[0].textContent, cur && (cur.getAttribute("content") || cur.textContent));
      }
    }
    // Pages that change without loading again can leave old data behind: the price counts only when the page also shows it.
    if (found.length && document.body) {
      const digits = String(Math.floor(found[0][0])), seen = (document.body.innerText || "").slice(0, 300000).replace(/(\\d)[.,'\\u2019\\s\\u00a0\\u202f](?=\\d{3}(?!\\d))/g, "$1");
      if (new RegExp("(^|\\\\D)" + digits + "(\\\\D|$)").test(seen)) out.price = { amount: found[0][0], currency: found[0][1] };
    }
  } catch (e) { /* no price, then */ }
  try {
    const file = (u) => { try { const p = new URL(u, location.href).pathname; return p.slice(p.lastIndexOf("/") + 1); } catch (e) { return ""; } };
    const own = [meta(["og:image", "og:image:secure_url"]), meta(["twitter:image", "twitter:image:src"])].filter(Boolean).map(file).filter(Boolean);
    const W = document.documentElement.clientWidth || innerWidth, H = document.documentElement.clientHeight || innerHeight;
    let best = null, bestScore = 0;
    for (const img of Array.prototype.slice.call(document.images, 0, 600)) {
      if (!img.complete || img.naturalWidth < MINW || img.naturalHeight < MINH) continue;
      const r = img.getBoundingClientRect();
      if (r.width < MINW || r.height < MINH || r.bottom < -H || r.top > 2 * H || r.right <= 0 || r.left >= W) continue;
      const shape = r.width / r.height;
      if (shape > 4 || shape < 0.25) continue;
      const st = getComputedStyle(img);
      if (st.visibility === "hidden" || st.opacity === "0") continue;
      const chosen = own.indexOf(file(img.currentSrc || img.src)) >= 0, area = r.width * r.height;
      if (!chosen && area < LARGE) continue;
      const score = Math.min(area, W * H) * (chosen ? 6 : 1) * (r.top >= H || r.bottom <= 0 ? 0.4 : 1);
      if (score > bestScore) { best = img; bestScore = score; }
    }
    if (best) {
      const r = best.getBoundingClientRect();
      try {
        const k = Math.min(1, SIDE / Math.max(best.naturalWidth, best.naturalHeight));
        const cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(best.naturalWidth * k)); cv.height = Math.max(1, Math.round(best.naturalHeight * k));
        const cx = cv.getContext("2d");
        cx.fillStyle = "#fff"; /* style-ok: white ground under a transparent picture drawn as a JPEG, not a Mini surface */ cx.fillRect(0, 0, cv.width, cv.height);
        cx.drawImage(best, 0, 0, cv.width, cv.height);
        out.picture = { data: cv.toDataURL("image/jpeg", 0.85) };
      } catch (e) {
        // Another host's picture: the part that is in sight, when that is most of it.
        const x = Math.max(0, r.left), y = Math.max(0, r.top), w = Math.min(W, r.right) - x, h = Math.min(H, r.bottom) - y;
        if (w > 0 && h > 0 && w * h >= 0.6 * r.width * r.height) out.picture = { rect: { x: x, y: y, w: w, h: h } };
      }
    }
    if (!out.picture) {
      for (const el of Array.prototype.slice.call(document.querySelectorAll("h1, h2"), 0, 20)) {
        const r = el.getBoundingClientRect();
        if (r.width < 40 || r.height < 10 || r.top < 0 || r.left < 0 || r.top > H / 2) continue;
        const x = Math.max(0, r.left - 24), y = Math.max(0, r.top - 24), w = Math.min(560, W - x);
        out.top = { x: x, y: y, w: w, h: Math.min(w * 0.75, H - y) };
        break;
      }
    }
  } catch (e) { /* the page's own look stands in */ }
  return JSON.stringify(out);
})()`;
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function readRect(raw: unknown): Rect | null {
  if (!record(raw)) return null;
  const { x, y, w, h } = raw;
  return [x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0) && (w as number) >= 40 && (h as number) >= 40 ? { x, y, w, h } as Rect : null;
}

/** The page's answer, checked: the exact shape, or null when the page could not be read. */
export function readPageLook(raw: unknown): PageLook | null {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  if (!record(v) || v.ok !== true || typeof v.url !== "string") return null;
  const out: PageLook = { url: v.url }, price = cleanPrice(v.price), p = v.picture, top = readRect(v.top);
  if (price) out.price = price;
  if (typeof v.words === "string" && v.words.trim()) out.words = v.words.slice(0, SELECTED_MAX);
  if (top) out.top = top;
  if (!record(p)) return out;
  if (typeof p.data === "string") {
    if (p.data.length <= DATA_MAX && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(p.data)) out.picture = { data: p.data };
  } else {
    const rect = readRect(p.rect);
    if (rect) out.picture = { rect };
  }
  return out;
}
