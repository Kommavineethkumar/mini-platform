// Hide parts of a site (Labs, `labsHideParts`; docs/design/hide-parts.md), the pure part: what the Browser sends into the page, how it
// reads the answers, the words for them, and what is kept. The page is not Mini's and can replace anything the script uses, so
// every answer is checked here before use.
import page from "./hideParts.page.js?raw";
import words from "./noticeWords.page.js?raw";
import { line } from "./siteCards";

/** The script's name in the page. The same in every Browser view, so a page that moves to another view is not given it twice. */
export const HIDE_KEY = "__miniHideParts";
/** What is kept at most: parts of one site, and parts in all. The oldest go first. */
export const SITE_PARTS_MAX = 40;
export const PARTS_MAX = 400;

/** A place in the page's structure: the steady names of one element around the part. */
export interface PartUp { tag: string; id: string; cls: string[]; stems: string[] }
/** How a part is known again: names the site itself gave it (never ones a build tool made up), its first words, and where it stands. */
export interface PartMark {
  tag: string; id: string; cls: string[]; stems: string[]; attrs: [string, string][]; role: string; name: string; head: string; words: string; src: string;
  nth: number; up: PartUp[]; lay: "over" | "sticky" | "flow"; /** No other part of the page had all of its class names. */ one: boolean;
}
export type PartKind = "box" | "picture" | "video" | "frame";
/** Where it stood in the window when it was hidden, in shares of the window's width and height. */
export interface PartBox { x: number; y: number; w: number; h: number }
export interface HiddenPart { id: string; d: PartMark; kind: PartKind; box?: PartBox; at: number; /** Only on this page (`pageMark`); absent: on the whole site. */ page?: string }
/** Host name (with a port that isn't the usual one) → its parts, oldest first. */
export type HiddenStore = Record<string, HiddenPart[]>;

/** Why a part stays on the page. */
export type KeepWhy = "main" | "password" | "pay" | "notice" | "asks" | "closed" | "big";
export type TakeNo = KeepWhy | "unsure" | "gone";
/** hidden: put away. missing: nothing on the page fits it. many: more than one does. kept: it may not be hidden. */
export type PartState = "hidden" | "missing" | "many" | "kept" | "shown";
export interface PageParts { host: string; mode: "on" | "off" | "aside"; parts: Record<string, { state: PartState; why?: KeepWhy }> }
export type Taken = { part: Pick<HiddenPart, "d" | "kind" | "box"> } | { no: TakeNo };

const KEEPS: readonly string[] = ["main", "password", "pay", "notice", "asks", "closed", "big"];
const STATES: readonly string[] = ["hidden", "missing", "many", "kept", "shown"];
const KINDS: readonly string[] = ["box", "picture", "video", "frame"];

// ---------------------------------------------------------------- reading what a page or the store says

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const NAME = /^[^\s"'<>{}\\]{1,80}$/u;
const names = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && NAME.test(x)).slice(0, max) : []);
const name = (v: unknown): string => (typeof v === "string" && NAME.test(v) ? v : "");
const TAG = /^[a-z][a-z0-9._-]{0,60}$/;
const PLACES = new Set(["html", "head", "body", "main", "script", "style"]);

export function readMark(v: unknown): PartMark | null {
  const o = obj(v);
  if (!o || typeof o.tag !== "string" || !TAG.test(o.tag) || PLACES.has(o.tag)) return null;
  const up = (Array.isArray(o.up) ? o.up.slice(0, 4) : []).map((x) => { const u = obj(x); return u && typeof u.tag === "string" && TAG.test(u.tag) ? { tag: u.tag, id: name(u.id), cls: names(u.cls, 3), stems: names(u.stems, 2) } : null; });
  if (up.includes(null)) return null;
  const attrs = (Array.isArray(o.attrs) ? o.attrs.slice(0, 2) : []).filter((a): a is [string, string] => Array.isArray(a) && typeof a[0] === "string" && /^data-[a-z-]{1,30}$/.test(a[0]) && !!name(a[1])).map((a): [string, string] => [a[0], a[1]]);
  return {
    tag: o.tag, id: name(o.id), cls: names(o.cls, 6), stems: names(o.stems, 4), attrs, role: name(o.role), name: line(o.name, 60), head: line(o.head, 60), words: line(o.words, 60), src: name(o.src),
    nth: typeof o.nth === "number" && Number.isInteger(o.nth) && o.nth > 0 && o.nth < 1000 ? o.nth : 1, up: up as PartUp[], lay: o.lay === "over" || o.lay === "sticky" ? o.lay : "flow", one: o.one === true,
  };
}
function readBox(v: unknown): PartBox | undefined {
  const o = obj(v), n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.round(Math.min(1, Math.max(0, x)) * 1000) / 1000 : -1);
  const b = { x: n(o?.x), y: n(o?.y), w: n(o?.w), h: n(o?.h) };
  return b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 ? b : undefined;
}
const kindOf = (v: unknown): PartKind => (KINDS.includes(v as string) ? (v as PartKind) : "box");

/** The answer to a press (or Wider, Narrower): the part, or why it stays. Null when the page answered nothing Mini can use. */
export function readTaken(v: unknown): Taken | null {
  const o = obj(v);
  if (!o) return null;
  if (typeof o.no === "string") return KEEPS.includes(o.no) || o.no === "unsure" || o.no === "gone" ? { no: o.no as TakeNo } : null;
  const p = o.ok === true ? obj(o.part) : null, d = p && readMark(p.d), box = p ? readBox(p.box) : undefined;
  return p && d ? { part: { d, kind: kindOf(p.kind), ...(box ? { box } : {}) } } : null;
}
export function readPage(v: unknown): PageParts | null {
  const o = obj(v);
  if (!o || typeof o.host !== "string" || o.host.length > 260 || !Array.isArray(o.parts)) return null;
  const parts: PageParts["parts"] = {};
  for (const x of o.parts.slice(0, SITE_PARTS_MAX)) {
    const p = obj(x);
    if (p && typeof p.id === "string" && PART_ID.test(p.id) && STATES.includes(p.state as string)) parts[p.id] = { state: p.state as PartState, ...(KEEPS.includes(p.why as string) ? { why: p.why as KeepWhy } : {}) };
  }
  return { host: o.host.toLowerCase(), mode: o.mode === "off" || o.mode === "aside" ? o.mode : "on", parts };
}

export const PART_ID = /^p[0-9a-f]{12}$/;
export const newPartId = (): string => `p${Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => x.toString(16).padStart(2, "0")).join("")}`;

/** What was kept, with anything unusable left out. `isSite` knows the keys the Browser makes. */
export function readHidden(raw: unknown, isSite: (s: string) => boolean): HiddenStore {
  const out: HiddenStore = {};
  for (const [host, list] of Object.entries(obj(raw) ?? {})) {
    if (!isSite(host) || !Array.isArray(list)) continue;
    const seen = new Set<string>(), parts: HiddenPart[] = [];
    for (const x of list.slice(-SITE_PARTS_MAX)) {
      const o = obj(x), d = o && readMark(o.d), box = readBox(o?.box);
      if (!o || !d || typeof o.id !== "string" || !PART_ID.test(o.id) || seen.has(o.id) || typeof o.at !== "number" || !Number.isFinite(o.at)) continue;
      // A page mark that can't be read must not turn into the whole site.
      if (o.page !== undefined && (typeof o.page !== "string" || !PAGE_MARK.test(o.page))) continue;
      seen.add(o.id);
      parts.push({ id: o.id, d, kind: kindOf(o.kind), at: o.at, ...(box ? { box } : {}), ...(o.page !== undefined ? { page: o.page as string } : {}) });
    }
    if (parts.length) out[host] = parts;
  }
  return out;
}
/** The site's parts, changed. Over the limits the oldest go. */
export function withParts(s: HiddenStore, host: string, fn: (list: HiddenPart[]) => HiddenPart[]): HiddenStore {
  const { [host]: was = [], ...rest } = s, list = fn(was).slice(-SITE_PARTS_MAX);
  const next: HiddenStore = list.length ? { ...rest, [host]: list } : rest;
  let over = Object.values(next).reduce((n, l) => n + l.length, 0) - PARTS_MAX;
  if (over <= 0) return next;
  const old = new Set(Object.values(next).flat().sort((a, b) => a.at - b.at).slice(0, over).map((p) => p.id));
  for (const [h, l] of Object.entries(next)) { const left = l.filter((p) => !old.has(p.id)); over = l.length - left.length; if (!left.length) delete next[h]; else if (over) next[h] = left; }
  return next;
}

// ---------------------------------------------------------------- which page

const PAGE_MARK = /^\/[^?#\s]{0,400}(?:\?[0-9a-f]{8})?$/;
const FOLLOWERS = /^(?:utm_\w+|fbclid|gclid|dclid|msclkid|mc_[ce]id|igshid|ref|ref_src|source|_ga|yclid)$/i;
/** Which page of a site an address is: its path, and a short mark of its question. The question itself is not kept: it can hold a sign-in. */
export function pageMark(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const asked = [...u.searchParams].filter(([k]) => !FOLLOWERS.test(k)).sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  let h = 0x811c9dc5;
  for (let i = 0; i < asked.length; i++) h = Math.imul(h ^ asked.charCodeAt(i), 0x01000193) >>> 0;
  const mark = `${u.pathname}${asked ? `?${h.toString(16).padStart(8, "0")}` : ""}`;
  return PAGE_MARK.test(mark) ? mark : null;
}
export const partsFor = (list: readonly HiddenPart[], url: string): HiddenPart[] => { const here = pageMark(url); return list.filter((p) => p.page === undefined || p.page === here); };

// ---------------------------------------------------------------- scripts

const lit = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const slim = (s: string) => s.replace(/^\s*(?:\/\/.*|\/\*\*[^\n]*\*\/)$/gm, "").replace(/\n+/g, "\n").trim();
let text: string | undefined;
/** Wrapped so that it answers null in a document of another site, or one that is no web page. */
const inPage = (host: string, body: string) => `(function(){try{if(location.host.toLowerCase().replace(/\\.$/,"")!==${lit(host)}||!/^(?:text\\/html|application\\/xhtml\\+xml)$/.test(String(document.contentType||"text/html"))||!document.documentElement)return null;${body}}catch(e){return null}})()`;
const install = () => { text ??= `(${slim(page)})(${lit(HIDE_KEY)},{},${slim(words)});`; return `if(!window[${lit(HIDE_KEY)}])${text}var t=window[${lit(HIDE_KEY)}];`; };

/** The engine left the page undrawn until now (assets/automation/page-hold-start.js): it can show. */
const LET_GO = "var w=window.__miniHoldStart;if(typeof w==='function')w();";

/** Put the script in the page, or find it there, and tell it what to hide. */
export const setScript = (host: string, parts: readonly HiddenPart[], on: boolean): string =>
  inPage(host, `try{${install()}if(!${on})t.show("off");t.set(${lit(parts.map((p) => ({ id: p.id, d: p.d })))});return t.show(${lit(on ? "on" : "off")});}finally{${LET_GO}}`);
/** The page waited to be drawn and nothing is to be hidden: let it go. */
export const letGoScript = (): string => `(function(){try{${LET_GO}}catch(e){}return null})()`;
/** Hide the part at `path` (a selector from the picker). */
export const takeScript = (host: string, id: string, path: string): string => inPage(host, `${install()}return t.take(${lit(id)},${lit(path)});`);
const there = (body: string) => `(function(){try{var t=window[${lit(HIDE_KEY)}];return t?t.${body}:null}catch(e){return null}})()`;
export const stepScript = (id: string, way: 1 | -1): string => there(`step(${lit(id)},${way})`);
export const showScript = (mode: PageParts["mode"]): string => there(`show(${lit(mode)})`);
export const SAY_SCRIPT = there("say()");
export const STOP_SCRIPT = there("stop()");

// ---------------------------------------------------------------- words

const KIND_WORDS: Record<PartKind, string> = { box: "Part without words", picture: "Picture", video: "Video", frame: "Part from another site" };
/** What a part is called in Mini: its heading, its spoken name or its first words. */
export function partName(p: Pick<HiddenPart, "d" | "kind">): string {
  const said = p.d.head || p.d.name || p.d.words;
  if (said) return said;
  return p.kind === "frame" && p.d.src ? `Part from ${p.d.src.replace(/^www\./, "")}` : KIND_WORDS[p.kind];
}
/** Where it was, in words. */
export function partPlace(b: PartBox | undefined): string {
  if (!b) return "Further down the page";
  if (b.w >= 0.9 && b.h >= 0.9) return "Over the whole page";
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, x = b.w >= 0.7 ? "" : cx < 0.36 ? "left" : cx > 0.64 ? "right" : "", y = b.h >= 0.7 ? "" : cy < 0.36 ? "top" : cy > 0.64 ? "bottom" : "";
  if (x && y) return `${y === "top" ? "Top" : "Bottom"} ${x}`;
  if (y) return y === "top" ? "At the top" : "At the bottom";
  return x ? `On the ${x}` : "In the middle";
}
export const NO_WORDS: Record<TakeNo, string> = {
  main: "This is the page itself, so it stays. Pick a smaller part.",
  password: "This part has a password box, so it stays.",
  pay: "This part takes a payment, so it stays.",
  notice: "This is a cookie notice. Answer it, so the site knows your choice.",
  asks: "This part asks you to subscribe or sign in, so it stays.",
  closed: "Mini can't read what this part asks, so it stays.",
  big: "That is most of the page, so it stays. Pick a smaller part.",
  unsure: "Mini can't tell this part from others like it. Press ↑ and take a wider one.",
  gone: "The page changed. Pick the part again.",
};
const KEPT_WORDS: Record<KeepWhy, string> = {
  main: "It holds the page itself now, so it shows", password: "It has a password box now, so it shows", pay: "It takes a payment now, so it shows", notice: "It is a cookie notice now, so it shows",
  asks: "It asks you to subscribe or sign in now, so it shows", closed: "Mini can't read it now, so it shows", big: "It is most of the page now, so it shows",
};
/** What became of a kept part on the page in front, as the list says it. */
export function stateWords(s: { state: PartState; why?: KeepWhy } | undefined, here: boolean, paused: boolean): string {
  if (!here) return "Only on another page";
  if (paused) return "Shows for now";
  if (!s) return "";
  if (s.state === "kept") return s.why ? KEPT_WORDS[s.why] : "It shows";
  if (s.state === "missing") return "Not on this page";
  if (s.state === "many") return "Several parts look like it, so nothing is hidden";
  return "";
}
