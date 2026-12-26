// What the shop reader (../../shop/core/read.ts) needs of a page fetched as text, beside its lines: its heading and language, amounts
// struck through, sizes and whether they can be chosen, and what the shop states in tags and attributes. The same things an open tab is
// asked for (../../shop/core/shopScript.ts), as far as they can be seen without a browser. Bounded, and everything in it is untrusted. Pure.
import type { XmlNode } from "../../../../articles/src/core/xml";
import type { ShopPage } from "../../shop/core/read";
import { isSize } from "../../shop/core/sizeName";

const MAX = { struck: 60, sizes: 60, things: 40, text: 300, props: 1500 } as const;
const OFF = /(?:^|[\s_-])(?:disabled|sold-?out|unavailable|out-?of-?stock|oos)(?:$|[\s_-])/i;
const PROPS = /^(?:name|offers|price|priceCurrency|lowPrice|highPrice|availability|sku|url|color|size|priceSpecification|priceType|itemCondition|hasVariant)$/;
const META: Record<string, "price" | "currency" | "stock"> = {
  "product:price:amount": "price", "og:price:amount": "price", "product:price:currency": "currency", "og:price:currency": "currency", "product:availability": "stock", "og:availability": "stock",
};

const fold = (s: string): string => s.replace(/[\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "").replace(/[\s\p{Cc}]+/gu, " ").trim();
function textOf(n: XmlNode, max: number = MAX.text): string {
  let out = "";
  const add = (k: XmlNode) => { for (const c of k.kids) { if (out.length > max * 2) return; if (typeof c === "string") out += c; else add(c); } };
  add(n);
  return fold(out).slice(0, max);
}
const struckOut = (n: XmlNode): boolean => n.name === "del" || n.name === "s" || n.name === "strike" || /line-through/i.test(n.attrs.style ?? "");
const isOff = (a: Record<string, string>): boolean => "disabled" in a || a["aria-disabled"] === "true" || OFF.test(a.class ?? "");
const away = (n: XmlNode): boolean => n.name === "nav" || n.name === "footer" || n.name === "dialog" || "hidden" in n.attrs || n.attrs["aria-hidden"] === "true" || /display\s*:\s*none/i.test(n.attrs.style ?? "");

export type ShopBits = Omit<Partial<ShopPage>, "url" | "title" | "lines">;
/** Lists of choices are left out of a page's words, so theirs are taken from the page as it was sent. */
const OPTION = /<option\b([^>]{0,400})>([^<]{1,80})/gi;
/** `data`: the page's JSON-LD, which the things stated in its elements are put behind. */
export function shopBits(root: XmlNode, data: readonly string[], html: string): ShopBits {
  const struck: string[] = [], sizes: { name: string; off: boolean }[] = [], things: Record<string, unknown>[] = [], meta: { price?: string; currency?: string; stock?: string } = {};
  let heading = "", lang = "", props = 0;
  /** The things of one `itemscope`: its own properties, and scopes inside them. */
  const thing = (scope: XmlNode, depth: number): Record<string, unknown> => {
    const r: Record<string, unknown> = {}, type = (scope.attrs.itemtype ?? "").split(/\s+/)[0];
    if (type) r["@type"] = type.slice(0, MAX.text);
    const look = (n: XmlNode) => {
      for (const k of n.kids) {
        if (typeof k === "string" || ++props > MAX.props) continue;
        const inner = "itemscope" in k.attrs, names = (k.attrs.itemprop ?? "").split(/\s+/).filter((x) => PROPS.test(x));
        if (names.length) {
          const v = inner ? (depth < 4 ? thing(k, depth + 1) : "") : "content" in k.attrs ? (k.attrs.content ?? "").slice(0, MAX.text) : k.name === "link" || k.name === "a" ? (k.attrs.href ?? "").slice(0, MAX.text) : textOf(k, 200);
          if (v !== "") for (const name of names.slice(0, 3)) r[name] = name in r ? [r[name], v].flat().slice(0, 60) : v;
        }
        if (!inner) look(k);
      }
    };
    look(scope);
    return r;
  };
  const walk = (n: XmlNode, struckIn: boolean) => {
    for (const k of n.kids) {
      if (typeof k === "string") continue;
      const a = k.attrs;
      if (k.name === "html" && a.lang) lang = a.lang.slice(0, 20);
      if (k.name === "meta") { const at = META[(a.property ?? a.name ?? "").toLowerCase()]; if (at && a.content && !meta[at]) meta[at] = fold(a.content).slice(0, 60); }
      if ("itemscope" in a && !a.itemprop && /Product/.test(a.itemtype ?? "") && things.length < MAX.things) things.push(thing(k, 0));
      if (away(k)) continue;
      if (k.name === "h1" && !heading) heading = textOf(k);
      const line = struckOut(k);
      if (line && !struckIn && struck.length < MAX.struck) { const t = textOf(k, 200); if (/\d/.test(t)) struck.push(t); }
      if (sizes.length < MAX.sizes) {
        if (k.name === "button" || k.name === "label" || a.role === "radio" || a.role === "option") {
          const t = textOf(k, 25), box = k.kids.find((x): x is XmlNode => typeof x !== "string" && x.name === "input");
          if (t && t.length <= 24 && (k.name !== "label" || isSize(t))) sizes.push({ name: t, off: isOff(a) || (!!box && isOff(box.attrs)) });
        }
      }
      walk(k, struckIn || line);
    }
  };
  for (const m of html.matchAll(OPTION)) {
    if (sizes.length >= MAX.sizes) break;
    const t = fold(m[2] ?? ""), a = m[1] ?? "";
    if (t && t.length <= 60) sizes.push({ name: t, off: /\sdisabled\b|aria-disabled=["']?true/i.test(a) || OFF.test(/\bclass=["']([^"']*)/i.exec(a)?.[1] ?? "") });
  }
  walk(root, false);
  if (meta.currency) meta.currency = meta.currency.toUpperCase();
  return {
    ...(heading ? { heading } : {}), ...(lang ? { lang } : {}), ...(struck.length ? { struck } : {}), ...(sizes.length ? { sizes } : {}),
    ...(Object.keys(meta).length ? { meta } : {}), ...(things.length ? { data: [...data, ...things] } : {}),
  };
}
