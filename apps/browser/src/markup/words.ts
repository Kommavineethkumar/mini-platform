// Mark up a page (Labs, `labsMarkup`): the page's words and where they are drawn, so the picture's text can go along with it, WITHOUT
// anything under a cover. Pure: the script runs in the page (live.ts), its answer is untrusted and is only ever read as text and numbers.
//
// What a cover hides must not leave in words either: a word that touches a cover is left out (`shownWords`), and so is the same address
// or number anywhere else on the page; `safeAddress` cuts the page's address back when it holds a covered word. What is typed in form
// fields is never read at all: the page answers only where a filled field is, and whether the address repeats it.
import { meet, within, type Rect } from "./model";

/** One drawn word. `block`: words of one paragraph, cell or label share it. `gap`: there is a space before it. */
export interface Word { t: string; r: Rect; block: number; gap: boolean }
/** A form field with something in it. `inUrl`: the address repeats it, in the part after "?" (1) or before it (2). */
export interface Filled { r: Rect; inUrl: 0 | 1 | 2 }
/** What the page answers: its place and size (page pixels), its words and its filled fields. */
export interface PageWords { sx: number; sy: number; vw: number; vh: number; dw: number; dh: number; words: Word[]; fields: Filled[] }

export const MAX_WORDS = 9000;
export const MAX_WORDS_TEXT = 30_000;

/**
 * The script run in the page: each visible word with its place on the page. Words in form fields, scripts and frames are not read; nor are
 * words an ancestor cuts away or hides. `all`: the whole page, else what shows. Nothing from Mini goes into it but two values.
 */
export function wordsScript(all: boolean, max = MAX_WORDS): string {
  // String.raw: the backslashes are the script's own.
  return String.raw`(() => {
  const ALL = ${all ? "true" : "false"}, MAX = ${Math.max(0, Math.floor(max))};
  const de = document.documentElement, body = document.body || de, W = innerWidth, H = innerHeight, SX = scrollX, SY = scrollY;
  const r1 = (v) => Math.round(v * 10) / 10;
  const out = { g: [r1(SX), r1(SY), W, H, Math.max(de.scrollWidth, W), Math.max(de.scrollHeight, body.scrollHeight, H)], w: [], f: [] };
  const skip = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|SELECT|OPTION|IFRAME|OBJECT|CANVAS|VIDEO|AUDIO)$/;
  const up = (e) => e.parentElement || (e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
  const seen = new Map();
  // What of an element's content can show: null everything, false nothing, else the box its ancestors cut it to.
  const room = (el) => {
    if (!el || el === body || el === de) return null;
    if (seen.has(el)) return seen.get(el);
    seen.set(el, null);
    const st = getComputedStyle(el);
    let from = up(el);
    if (st.position === "fixed") from = null;
    else if (st.position === "absolute") while (from && getComputedStyle(from).position === "static") from = up(from);
    let c = room(from);
    if (Number(st.opacity) === 0 || (up(el) && room(up(el)) === false)) c = false;
    else if (c !== false && st.display !== "inline" && (st.overflowX !== "visible" || st.overflowY !== "visible")) {
      const b = el.getBoundingClientRect(), o = c || [-1e9, -1e9, 1e9, 1e9];
      c = [Math.max(o[0], b.left), Math.max(o[1], b.top), Math.min(o[2], b.right), Math.min(o[3], b.bottom)];
    }
    seen.set(el, c);
    return c;
  };
  const shows = (r, c) => {
    if (c === false || !(r.width > 0) || !(r.height > 0)) return false;
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (c && (x < c[0] || x > c[2] || y < c[1] || y > c[3])) return false;
    return ALL ? x + SX >= 0 && y + SY >= 0 : r.right > 0 && r.left < W && r.bottom > 0 && r.top < H;
  };
  const blocks = new Map();
  const blockOf = (el) => { let e = el; while (e && e !== body && /^(inline$|contents$)/.test(getComputedStyle(e).display)) e = up(e); if (!blocks.has(e)) blocks.set(e, blocks.size); return blocks.get(e); };
  const typed = /^(text|email|tel|url|number|password|date|month|datetime-local|)$/;
  const field = (el) => {
    const v = String(el.isContentEditable && el.value === undefined ? el.textContent : el.value || "").trim();
    if (!v || (el.tagName === "INPUT" && (!typed.test(el.type) || (el.type === "number" && v.length < 5))) || el.getAttribute("role") === "searchbox") return;
    const st = getComputedStyle(el), r = el.getBoundingClientRect();
    if (st.visibility !== "visible" || Number(st.opacity) === 0 || !shows(r, room(up(el)))) return;
    let u = 0;
    if (v.length > 2) {
      const has = (s) => { let d = s; try { d = decodeURIComponent(s.replace(/\+/g, " ")); } catch {} return (s + "\n" + d).toLowerCase().includes(v.toLowerCase()); };
      u = has(location.pathname) ? 2 : has(location.search + location.hash) ? 1 : 0;
    }
    out.f.push([r1(r.left + SX), r1(r.top + SY), r1(r.width), r1(r.height), u]);
  };
  const range = document.createRange();
  let space = true, last = -1;
  const text = (t) => {
    const el = up(t) || (t.getRootNode() instanceof ShadowRoot ? t.getRootNode().host : null);
    if (!el) return;
    if (!/\S/.test(t.data)) { space = true; return; }
    range.selectNodeContents(t);
    const whole = range.getBoundingClientRect(), c = room(el);
    if (!(whole.width > 0) || c === false || getComputedStyle(el).visibility !== "visible" || (!ALL && (whole.bottom < 0 || whole.top > H))) { space = true; return; }
    const block = blockOf(el), re = /\S+/g;
    if (block !== last) { space = true; last = block; }
    let end = 0;
    for (let m = re.exec(t.data); m && out.w.length < MAX; m = re.exec(t.data)) {
      range.setStart(t, m.index); range.setEnd(t, m.index + m[0].length);
      const r = range.getBoundingClientRect();
      if (m.index > end || (m.index === 0 && space) || end > 0) space = true;
      if (shows(r, c)) out.w.push([m[0].slice(0, 200), r1(r.left + SX), r1(r.top + SY), r1(r.width), r1(r.height), block, space ? 1 : 0]);
      space = false; end = m.index + m[0].length;
    }
    space = end < t.data.length;
  };
  // In document order, into open shadow trees too. A stack, so a deep page cannot overflow.
  const stack = [body];
  while (stack.length && out.w.length < MAX) {
    const n = stack.pop();
    if (n.nodeType === 3) { text(n); continue; }
    if (n.nodeType === 1) {
      if (n.tagName === "INPUT" || n.tagName === "TEXTAREA" || (n.isContentEditable && n !== body && !(up(n) && up(n).isContentEditable))) { field(n); space = true; continue; }
      if (skip.test(n.tagName)) { space = true; continue; }
      if (n.tagName === "BR") { space = true; continue; }
    }
    const kids = [...n.childNodes];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    if (n.shadowRoot) stack.push(n.shadowRoot);
  }
  return JSON.stringify(out);
})()`;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e7;
/** The page's answer, read defensively. Null when it is not one. */
export function readWords(raw: unknown): PageWords | null {
  let v: unknown = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { return null; } }
  if (typeof v !== "object" || v === null) return null;
  const { g, w, f } = v as { g?: unknown; w?: unknown; f?: unknown };
  if (!Array.isArray(g) || g.length !== 6 || !g.every(num)) return null;
  const [sx, sy, vw, vh, dw, dh] = g as [number, number, number, number, number, number];
  if (vw < 1 || vh < 1) return null;
  const words: Word[] = [], fields: Filled[] = [];
  for (const x of Array.isArray(w) ? w.slice(0, MAX_WORDS) : []) {
    if (!Array.isArray(x) || typeof x[0] !== "string" || !x.slice(1, 6).every(num)) continue;
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
    const t = x[0].replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\ufeff]/g, "").slice(0, 200);
    if (t) words.push({ t, r: { x: x[1], y: x[2], w: x[3], h: x[4] }, block: x[5], gap: x[6] === 1 });
  }
  for (const x of Array.isArray(f) ? f.slice(0, 500) : []) {
    if (Array.isArray(x) && x.slice(0, 4).every(num) && x[2] > 0 && x[3] > 0) fields.push({ r: { x: x[0], y: x[1], w: x[2], h: x[3] }, inUrl: x[4] === 1 ? 1 : x[4] === 2 ? 2 : 0 });
  }
  return { sx, sy, vw, vh, dw: Math.max(dw, vw), dh: Math.max(dh, vh), words, fields };
}

/**
 * Only the words that were in the same place before and after the picture was taken: on a page that moves by itself, a word's place in
 * the picture is not known, and a cover over it could miss it.
 */
export function steadyWords(before: PageWords | null, after: PageWords | null): Word[] {
  if (!before || !after) return [];
  const key = (w: Word) => `${Math.round(w.r.x / 2)},${Math.round(w.r.y / 2)},${w.t}`;
  const was = new Set(before.words.map(key));
  // A word half a pixel off its old place can round to the next step.
  const near = (w: Word) => was.has(key(w)) || [-1, 1].some((d) => was.has(key({ ...w, r: { ...w.r, x: w.r.x + d, y: w.r.y + d } })));
  return after.words.filter(near);
}

// ---------------------------------------------------------------- personal details

export type DetailKind = "email" | "phone" | "number" | "field";
/** A personal detail in the picture and the places (one per line it runs over) that hide it. */
export interface Detail { id: string; kind: DetailKind; rects: Rect[] }

const luhn = (d: string): boolean => {
  let sum = 0;
  for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
  return sum % 10 === 0;
};
const EMAIL = /[^\s@<>()[\]{},;:"“”]+@[^\s@<>()[\]{},;:"“”]+\.\p{L}{2,}/gu;
const IBAN = /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,4})?(?![\p{L}\p{N}])/gu;
/** A run of digits with the marks people put between them. Told apart below: a phone, a card, a long number, or none of these. */
const DIGITS = /(?<![\p{L}\p{N}.,€$£#])(?:\p{Lu}{1,4}[ -]?)?(?:\+|\(\+?)?\d(?:[ \u00a0().\-/]{0,3}\d){6,24}(?![\p{L}\p{N}]|[.,]\d)/gu;
const DATE = /^\d{4}[-/. ]\d{1,2}[-/. ]\d{1,2}\b|^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/;

/** Is this run of digits something a person would hide? */
export function numberKind(s: string): DetailKind | null {
  const d = s.replace(/\D/g, ""), whole = s.trim(), plain = whole.replace(/^\p{Lu}{1,4}[ -]?(?=[\d+(])/u, "");
  if (DATE.test(plain)) return null;
  if (/^\d{3}-\d{2}-\d{4}$/.test(plain)) return "number";
  if (/^(?:(?:19|20)\d\d[ -]?)+$/.test(plain)) return null; // a run of years
  if (/^\(?\+/.test(plain)) return d.length >= 8 && d.length <= 15 ? "phone" : null;
  if (d.length >= 13 && d.length <= 19 && /^[\d -]+$/.test(plain) && luhn(d)) return "number";
  if (/^\(\d{2,5}\)/.test(plain) && d.length >= 8 && d.length <= 13) return "phone";
  if (/^\d{3}([-. \u00a0])\d{3}\1\d{3,4}$/.test(plain)) return "phone";
  if (/^0\d[\d ()./-]+$/.test(plain) && d.length >= 9 && d.length <= 12) return "phone";
  // One long unbroken number (an account, a tax or a card number), with letters in front or without.
  if (/^(?:\p{Lu}{1,4}[ -]?)?\d{9,}$/u.test(whole)) return "number";
  // Digits in even groups of three or four, long enough to be an account.
  if (d.length >= 12 && /^(?:\d{3,4}[ -]){2,}\d{1,4}$/.test(plain)) return "number";
  return null;
}

/** Where in a line of text its personal details are: e-mail addresses, phone numbers, card, account and other long numbers. */
export function detailsIn(text: string): { kind: DetailKind; from: number; to: number }[] {
  const out: { kind: DetailKind; from: number; to: number }[] = [];
  const take = (m: RegExpMatchArray, kind: DetailKind) => {
    const from = m.index ?? 0, to = from + m[0].length;
    if (!out.some((t) => from < t.to && to > t.from)) out.push({ kind, from, to });
  };
  for (const m of text.matchAll(EMAIL)) take(m, "email");
  for (const m of text.matchAll(IBAN)) if ((m[0].match(/\d/g)?.length ?? 0) >= 10) take(m, "number");
  for (const m of text.matchAll(DIGITS)) { const kind = numberKind(m[0]); if (kind) take(m, kind); }
  return out;
}

/** The personal details among the words and fields: e-mail addresses, phone numbers, card, account and other long numbers, filled fields. */
export function findDetails(words: readonly Word[], fields: readonly Filled[]): Detail[] {
  const out: Detail[] = [];
  const idOf = (kind: DetailKind, r: Rect) => `${kind}:${Math.round(r.x / 4)}:${Math.round(r.y / 4)}`;
  for (const run of blocksOf(words)) {
    // One block's words as a line of text, with where each word is in it.
    let text = "";
    const placed = run.map((w) => { if (w.gap && text) text += " "; const from = text.length; text += w.t; return { from, to: text.length, r: w.r }; });
    for (const { kind, from, to } of detailsIn(text)) {
      const rects = lines(placed.filter((p) => p.from < to && p.to > from).map((p) => p.r));
      if (rects[0]) out.push({ id: idOf(kind, rects[0]), kind, rects });
    }
  }
  for (const f of fields) out.push({ id: idOf("field", f.r), kind: "field", rects: [{ ...f.r, x: f.r.x + 2, y: f.r.y + 2, w: Math.max(1, f.r.w - 4), h: Math.max(1, f.r.h - 4) }] });
  return out;
}
/** The words of each block, in order. */
function blocksOf(words: readonly Word[]): Word[][] {
  const out: Word[][] = [];
  let last: number | undefined;
  for (const w of words) { const run = out.at(-1); if (run && w.block === last) run.push(w); else out.push([w]); last = w.block; }
  return out;
}
/** Words' boxes as one box per line they are on, with a little room around. */
export function lines(rs: readonly Rect[]): Rect[] {
  const out: Rect[] = [];
  for (const r of rs) {
    const last = out.at(-1);
    if (last && Math.abs(last.y + last.h / 2 - (r.y + r.h / 2)) < Math.min(last.h, r.h) / 2) {
      const x = Math.min(last.x, r.x), y = Math.min(last.y, r.y), right = Math.max(last.x + last.w, r.x + r.w), low = Math.max(last.y + last.h, r.y + r.h);
      out[out.length - 1] = { x, y, w: right - x, h: low - y };
    } else out.push({ ...r });
  }
  return out.map((r) => ({ x: r.x - 3, y: r.y - 1, w: r.w + 6, h: r.h + 2 }));
}

const hides = (cover: Rect, r: Rect): boolean => cover.x <= r.x + 1 && cover.y <= r.y + 1 && cover.x + cover.w >= r.x + r.w - 1 && cover.y + cover.h >= r.y + r.h - 1;
/** The details in the picture that are not covered yet and that the person has not chosen to show. */
export const openDetails = (all: readonly Detail[], area: Rect, coverRects: readonly Rect[], shown: readonly string[]): Detail[] =>
  all.filter((d) => !shown.includes(d.id) && d.rects.some((r) => { const part = meet(r, area); return !!part && part.w > 2 && part.h > 2 && !coverRects.some((c) => hides(c, part)); }));

// ---------------------------------------------------------------- what may travel

/** Does a cover touch it? A graze of half a pixel does not count: covers are drawn by hand. */
export const touches = (cover: Rect, r: Rect): boolean => { const m = meet(cover, r); return !!m && m.w > .5 && m.h > .5; };
const bare = (t: string) => t.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
/** An address or a number, which says as much elsewhere on the page as it does under the cover. */
const telling = (t: string) => t.length >= 5 && /[\d@]/.test(t);

/** The covered words, bare and in lower case. */
export function coveredWords(words: readonly Word[], coverRects: readonly Rect[]): Set<string> {
  return new Set(words.filter((w) => coverRects.some((c) => touches(c, w.r))).map((w) => bare(w.t)).filter(Boolean));
}

/** The words that may go with the picture: in the kept part, not touched by a cover, and not an address or number that is covered elsewhere. */
export function shownWords(words: readonly Word[], area: Rect, coverRects: readonly Rect[]): Word[] {
  const hidden = [...coveredWords(words, coverRects)].filter(telling);
  return words.filter((w) => within({ x: w.r.x + w.r.w / 2, y: w.r.y + w.r.h / 2 }, area) && !coverRects.some((c) => touches(c, w.r))
    && !(hidden.length && hidden.some((h) => bare(w.t).includes(h))));
}

/** Words as text: a new line for each block. */
export function textOf(words: readonly Word[], max = MAX_WORDS_TEXT): string {
  let out = "", last: number | undefined;
  for (const w of words) {
    out += (out ? (w.block !== last ? "\n" : w.gap ? " " : "") : "") + w.t;
    last = w.block;
    if (out.length > max) return `${out.slice(0, max).replace(/\s+\S*$/, "")} …`;
  }
  return out;
}

/**
 * The page's address as it may travel: whole, or cut back to before "?" or to the site when what is cut off holds a covered word (or what
 * is typed in a covered field). A user name in an address never travels.
 */
export function safeAddress(url: string, hidden: ReadonlySet<string>, fields: readonly Filled[] = [], coverRects: readonly Rect[] = []): string {
  let u: URL;
  try { u = new URL(url); } catch { return ""; }
  u.username = ""; u.password = "";
  const decoded = (s: string) => { let d = s; try { d = decodeURIComponent(s.replace(/\+/g, " ")); } catch { /* as it is */ } return `${s}\n${d}`.toLowerCase(); };
  const tell = [...hidden].filter((h) => h.length >= 3);
  const holds = (s: string) => tell.length > 0 && tell.some((h) => decoded(s).includes(h));
  const field = Math.max(0, ...fields.filter((f) => f.inUrl && coverRects.some((c) => touches(c, f.r))).map((f) => f.inUrl));
  if (field === 2 || holds(u.pathname)) return `${u.origin}/`;
  if (field === 1 || holds(u.search + u.hash)) return `${u.origin}${u.pathname}`;
  return u.href;
}

/** The page's title as it may travel: without the words that are under a cover on the page, and the separators they leave behind. */
export function safeTitle(title: string, hidden: ReadonlySet<string>): string {
  const tell = [...hidden].filter((h) => telling(h));
  const covered = (t: string) => { const b = bare(t); return !!b && ((b.length >= 3 && hidden.has(b)) || tell.some((h) => b.includes(h))); };
  const all = title.split(/\s+/).filter(Boolean), kept = all.filter((t) => !covered(t));
  if (kept.length === all.length) return all.join(" ");
  return kept.join(" ").replace(/^[\s|·:,–—-]+|[\s|·:,(–—-]+$/g, "").replace(/([|·–—-])(\s+[|·–—-])+/g, "$1");
}
