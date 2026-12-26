// One part of a web page, described so that it can be found again after the page changed (docs/design/page-parts.md). A person points at
// a table, a status line or one row of a list; `describePart` writes down what is steady about it: the site's own mark, its heading, the
// label beside it, the columns of a table, the name of the row. `findPart` looks for the part that still has these, wherever it went.
//
// The rule above all: say that it is gone rather than answer with another part. A place in the page alone is never enough, two parts
// that fit about as well are no answer, and a row is known only by its own name, never by its number in the list.
//
// Everything here comes from a page, so it is untrusted text: it is compared, and shown as text, and nothing else. Pure.
import { MARK_ATTRS, type MarkAttr } from "./siteCards";
import { BREAK, withoutPart, wordsOf, type PageTree, type TreeEl } from "./pagePartTree";

/** What a row or a card of a list is known by: words that stand in it alone. `w`: 4 a heading, 3 a link, a code or a label, 2 its first words, 1 other words. */
export interface ItemKey { t: string; w: 1 | 2 | 3 | 4 }
export interface PartRef {
  v: 1;
  tag: string;
  /** What a person calls it: its heading, its label or the heading above it. The page's words; "" when it has none. */
  name: string;
  /** Its first words when it was picked. The page's words. */
  says: string;
  id?: string;
  mark?: { attr: MarkAttr; value: string };
  classes: string[];
  /** Those of them that no other part of the page had. */
  only?: string[];
  /** Its own heading or caption, or the label its text begins with ("Status: …"). */
  own?: string;
  /** What stands right before it: "Status". `firm`: the page marks it up as its label. */
  beside?: { t: string; firm?: true };
  /** The heading above it. */
  head?: string;
  /** What stands before and after it, when it is a line among lines. */
  near?: [string, string];
  /** The heads of a table's columns. */
  cols?: string[];
  /** Words in it that were there when it was picked. */
  words: string[];
  /** There were others of its kind beside it, or beside a box it is in. */
  twins?: true;
  /** How many lines it had: a status line does not turn into an article. */
  lines: number;
  /** The elements around it, the nearest first. */
  trail: string[];
  /** Its place when it was picked. Only ever one reason among others. */
  path: string;
  /** The rows and cards it stands in, the outermost first; `up` counts the steps to it, 0 for the part itself. */
  items: { up: number; keys: ItemKey[] }[];
  /** Its place in its row, and the head of that column. */
  col?: { i: number; of: number; name?: string };
  /** It stands inside a component or a frame, which only an open page shows. */
  deep?: "shadow" | "frame";
}
export type Described = { ok: true; ref: PartRef } | { ok: false; why: "alike" | "empty" };
export type Found = { el: TreeEl; score: number } | { el: null; why: "gone" | "unsure" };

const TEXT_MAX = 100, WORDS_MAX = 40, TRAIL_MAX = 10, KEYS_MAX = 5, ITEMS_MAX = 3, COLS_MAX = 20;

// ------------------------------------------------------------------ words and names as they are compared

const plain = (s: string): string => s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[‘’‚′`´]/g, "'").replace(/[“”„«»]/g, '"').replace(/[‐-―−]/g, "-").replace(/\s+/g, " ").trim();
const LETTERS = /\p{L}/u;
/** A heading or a label: counters in it do not count ("Orders (3)", "Orders (5)"). "" when it names nothing. */
const nameKey = (s: string): string => { const t = plain(s).replace(/\(\s*\d+\s*\)/g, "").replace(/\d+/g, "#").replace(/[\s:：.]+$/, "").trim().slice(0, TEXT_MAX); return LETTERS.test(t) ? t : ""; };
/** The words of a row: figures in them count, they may be all that tells two orders apart. */
const itemKey = (s: string): string => plain(s).replace(/\(\s*\d+\s*\)$/, "").replace(/[\s:：]+$/, "").slice(0, TEXT_MAX);
/** Where a link goes, as the name of a row; "" when it goes nowhere of its own. */
const linkKey = (href: string): string => { const t = plain(href).replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "").replace(/\/+$/, ""); return t.length > 1 && !t.startsWith("javascript") ? `→${t}` : ""; };
const LEAD = /^\s*([^:：\n]{2,40})[:：]\s*\S/;
/** "Status" of "Status: In transit"; not "12" of "12:30", nor an address. */
const leadOf = (s: string): string => { const m = LEAD.exec(s), t = m?.[1] ?? ""; return LETTERS.test(t) && !/\d\s*$/.test(t) && !/https?$/i.test(t) ? t.trim() : ""; };
const TIME = /^(?:(?:\d+|an?|just|about|last|next|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|am|pm|ago|in|now|today|yesterday|tomorrow|min(?:ute)?s?|h(?:ou)?rs?|days?|weeks?|months?|years?|sec(?:ond)?s?|updated|[\d\s.,:/+-]+|#)$/i;
/** An amount, a share, a count, a date: what changes in a row, never what the row is called. */
const isValue = (s: string): boolean => /[\p{Sc}%]/u.test(s) || /^[\d\s.,:/+-]{1,11}$/.test(s) && !/\d{5}/.test(s) || s.split(/[\s,]+/).filter(Boolean).every((w) => TIME.test(w));
/** "#1234", "MX-2041", "8841920": made to tell one thing from the others. */
const isCode = (s: string): boolean => s.length <= 40 && /(?:^|\s)(?:#\s?\d{2,}|\d{5,}|(?=[a-z-]*\d)(?=\d*-?[a-z])[a-z\d]+(?:-[a-z\d]+)*\d{2,}[a-z\d-]*)(?:\s|$)/i.test(s) && !isValue(s);

/** Class names a tool made up: they are others after the next release. What is readable in them is kept ("Price_box__x7Gh2" → "price_box"). */
function steadyClass(c: string): string {
  const s = c.replace(/(?:__|--|-|_)(?=[A-Za-z\d]*\d)(?=[A-Za-z\d]*[A-Za-z])[A-Za-z\d]{4,10}$/, (m) => (/^[-_]+[a-z]+\d{1,2}$/.test(m) ? m : ""));
  if (s.length < 2 || /^(?:css|sc|jsx|jss|svelte|emotion|styled|astro)(?:-|\d|$)/i.test(s)) return "";
  if (!/[-_]/.test(s) && ((/\d/.test(s) && /[a-z]\d+[a-z]/i.test(s)) || (s.length <= 8 && (s.match(/[a-z][A-Z]/g)?.length ?? 0) >= 2))) return "";
  return s.toLowerCase();
}
const steadyId = (v: string | undefined): string => (v && v.length <= 80 && !/\d{3}|^:|^(?:radix|react|ember|ext|gen|yui)|[0-9a-f]{8}/i.test(v) ? v : "");

const HEADING = /^h[1-6]$/;
const isHeading = (e: TreeEl): boolean => HEADING.test(e.tag) || e.at.role === "heading" || e.tag === "caption" || e.tag === "legend";
const FAMILY: Record<string, string> = { table: "table", ul: "list", ol: "list", dl: "list", tr: "row", li: "row", td: "cell", th: "cell", dd: "cell", dt: "cell", p: "text", span: "text", strong: "text", b: "text", em: "text", a: "text", h1: "text", h2: "text", h3: "text", h4: "text", div: "box", section: "box", article: "box", main: "box", aside: "box", output: "text" };
const ROLE: Record<string, string> = { table: "table", grid: "table", list: "list", row: "row", listitem: "row", cell: "cell", gridcell: "cell" };
const familyOf = (tag: string, role?: string): string => ROLE[role ?? ""] ?? FAMILY[tag] ?? "box";

// ------------------------------------------------------------------ a page made ready to be asked

interface Unit { t: string; w: 0 | 1 | 2 | 3 | 4; el: number }
/** The page with what the questions below need more than once. */
class Page {
  readonly els: TreeEl[];
  readonly classes: string[][];
  private readonly often = new Map<string, number>();
  /** The heading above each element. */
  readonly heads: string[];
  private readonly textAt: (string | undefined)[] = [];
  private unitsAt: Map<number, Unit[]> = new Map();
  constructor(readonly tree: PageTree) {
    this.els = tree.els;
    this.classes = tree.els.map((e) => (e.at.class ? [...new Set(e.at.class.split(/\s+/).map(steadyClass).filter(Boolean))].slice(0, 12) : []));
    for (const list of this.classes) for (const c of list) this.often.set(c, (this.often.get(c) ?? 0) + 1);
    this.heads = new Array<string>(tree.els.length).fill("");
    for (const e of tree.els) {
      let now = this.heads[e.i] ?? "";
      for (const k of e.kids) {
        this.heads[k] = now;
        const kid = this.els[k] as TreeEl, h = this.headingIn(kid);
        if (h) now = h;
      }
    }
  }
  /** A heading, or a box that is little more than one ("<header><h2>Orders</h2> <a>All</a></header>"). */
  private headingIn(e: TreeEl): string {
    if (isHeading(e)) return this.text(e);
    if (e.last === e.i || e.last - e.i > 12 || !/^(?:div|header|hgroup|a|span)$/.test(e.tag)) return "";
    let found = "";
    for (let i = e.i + 1; i <= e.last; i++) { const k = this.els[i] as TreeEl; if (isHeading(k)) { if (found) return ""; found = this.text(k); } }
    return found && this.text(e).length <= found.length + 60 ? found : "";
  }
  el(i: number): TreeEl | undefined { return this.els[i]; }
  up(e: TreeEl): TreeEl | undefined { return e.up < 0 ? undefined : this.els[e.up]; }
  text(e: TreeEl): string {
    const had = this.textAt[e.i];
    if (had !== undefined) return had;
    const text = wordsOf(this.tree, e, 4000);
    this.textAt[e.i] = text;
    return text;
  }
  count(c: string): number { return this.often.get(c) ?? 0; }
  rarity(c: string): number { const n = this.often.get(c) ?? 0; return n <= 2 ? 1 : n <= 6 ? 0.6 : n <= 30 ? 0.3 : 0.1; }
  inside(e: TreeEl, box: TreeEl): boolean { return e.i >= box.i && e.i <= box.last; }
  /** Words that stand directly in an element, not in one inside it. */
  own(e: TreeEl): string {
    let out = "", at = e.from;
    const take = (to: number) => { for (; at < to; at++) out += this.tree.texts[at] === BREAK ? " " : this.tree.texts[at]; };
    for (const k of e.kids) { const kid = this.els[k] as TreeEl; take(kid.from); at = Math.max(at, kid.to); out += " "; }
    take(e.to);
    return out.replace(/\s+/g, " ").trim();
  }
  alike(a: TreeEl, b: TreeEl): boolean {
    if (a.tag !== b.tag || (a.at.role ?? "") !== (b.at.role ?? "")) return false;
    const x = this.classes[a.i] ?? [], y = this.classes[b.i] ?? [];
    return (!x.length && !y.length) || x.some((c) => y.includes(c));
  }
  /** The others of its kind next to it. */
  others(e: TreeEl): TreeEl[] {
    const up = this.up(e);
    return up ? up.kids.map((k) => this.els[k] as TreeEl).filter((k) => k !== e && this.alike(e, k)) : [];
  }
  /** One of the cells of a row drawn with boxes: the rows beside it have as many. */
  private isCell(e: TreeEl): boolean {
    if (familyOf(e.tag, e.at.role) === "cell" || /header$/.test(e.at.role ?? "")) return true;
    const row = this.up(e), rows = row && row.kids.length > 1 ? this.others(row) : [];
    return rows.length >= 2 && rows.every((r) => r.kids.length === row?.kids.length);
  }
  /** A row, an entry or a card: one of several that differ only in what they say. */
  isItem(e: TreeEl): boolean {
    if (e.tag === "tr" || e.tag === "li" || /^(?:row|listitem|option)$/.test(e.at.role ?? "")) return true;
    if (!e.kids.length || /^(?:td|th|dt|dd|tr|p)$/.test(e.tag) || this.isCell(e)) return false;
    return this.others(e).length >= (e.tag === "article" ? 1 : 2);
  }
  /** The pieces of text in an element, each with how well it would name it. */
  units(e: TreeEl): Unit[] {
    const had = this.unitsAt.get(e.i);
    if (had) return had;
    const out: Unit[] = [], whole = itemKey(this.text(e));
    let first = true;
    const add = (t: string, w: Unit["w"], el: number) => { if (t && out.length < 60) out.push({ t, w, el }); };
    for (let i = e.i; i <= e.last && out.length < 60; i++) {
      const k = this.els[i] as TreeEl;
      const strong = i !== e.i && (isHeading(k) || k.tag === "th"), link = k.tag === "a" && !!k.at.href;
      const said = strong || link ? this.text(k) : this.own(k);
      if (link) add(linkKey(k.at.href ?? ""), 3, i);
      if (!said) continue;
      const lead = leadOf(said), t = itemKey(said);
      if (lead) { add(itemKey(lead), 3, i); if (!strong) continue; }
      // The only words there are: when they change, nothing would be left to know it by.
      if (t === whole || !t) continue;
      const w: Unit["w"] = isValue(said) ? 0 : strong ? 4 : link ? 3 : isCode(said) ? 3 : first && LETTERS.test(said) ? 2 : 1;
      if (LETTERS.test(said) || w) first = false;
      add(t, w, i);
      if (strong) i = k.last;
    }
    this.unitsAt.set(e.i, out);
    return out;
  }
  /** Every name on the page with where it stands: what `units` would give for any element there. */
  private namesAt: { t: string; el: number }[] | undefined;
  namesIn(box: TreeEl): { t: string; el: number }[] {
    if (!this.namesAt) {
      this.namesAt = [];
      const add = (t: string, el: number) => { if (t) this.namesAt?.push({ t, el }); };
      for (const k of this.els) {
        const link = k.tag === "a" && !!k.at.href, full = link || isHeading(k) || k.tag === "th";
        if (link) add(linkKey(k.at.href ?? ""), k.i);
        const own = this.own(k), said = full ? this.text(k) : own;
        const lead = leadOf(said);
        if (lead) add(itemKey(lead), k.i);
        add(itemKey(said), k.i);
        if (full && own !== said) add(itemKey(own), k.i);
      }
    }
    return this.namesAt.filter((u) => u.el >= box.i && u.el <= box.last);
  }
  /** The heads of a table's columns, or none. */
  cols(table: TreeEl): string[] {
    for (let i = table.i + 1; i <= table.last; i++) {
      const row = this.els[i] as TreeEl;
      if (row.tag !== "tr" && row.at.role !== "row") continue;
      const heads = row.kids.map((k) => this.els[k] as TreeEl);
      // Only the first row can be the heads.
      return heads.length > 1 && heads.every((h) => h.tag === "th" || h.at.role === "columnheader" || !this.text(h)) ? heads.map((h) => nameKey(this.text(h))).slice(0, COLS_MAX) : [];
    }
    return [];
  }
  tableOf(e: TreeEl): TreeEl | undefined { for (let u = this.up(e); u; u = this.up(u)) if (familyOf(u.tag, u.at.role) === "table") return u; return undefined; }
  /** Its place in its row. */
  col(cell: TreeEl): PartRef["col"] {
    const row = this.up(cell);
    if (!row || row.kids.length < 2 || row.kids.length > 60) return undefined;
    const i = row.kids.indexOf(cell.i), table = this.tableOf(cell), cols = table && familyOf(row.tag, row.at.role) === "row" ? this.cols(table) : [];
    // Only a row with a cell under every head says which head a cell is under.
    const name = cols.length === row.kids.length ? cols[i] : "";
    return { i, of: row.kids.length, ...(name ? { name } : {}) };
  }
  /** Its own heading: one that stands first in it, not one of something further in. */
  ownName(e: TreeEl): string {
    if (isHeading(e)) return "";
    let box = e;
    while (box.kids.length === 1 && !isHeading(this.els[box.kids[0] as number] as TreeEl)) box = this.els[box.kids[0] as number] as TreeEl;
    for (const k of box.kids.slice(0, 3)) { const h = this.headingIn(this.els[k] as TreeEl); if (h) return h.slice(0, TEXT_MAX) === this.text(e).slice(0, TEXT_MAX) ? "" : h; }
    return leadOf(this.text(e));
  }
  beside(e: TreeEl): { t: string; firm?: true } | undefined {
    const up = this.up(e);
    if (!up) return undefined;
    const at = up.kids.indexOf(e.i), before = up.kids.slice(0, at).map((k) => this.els[k] as TreeEl), prev = before[before.length - 1];
    if (e.tag === "dd") { const dt = [...before].reverse().find((k) => k.tag === "dt"); if (dt) return { t: this.text(dt), firm: true }; }
    const th = familyOf(e.tag, e.at.role) === "cell" ? before.find((k) => k.tag === "th" || k.at.role === "rowheader") : undefined;
    if (th) return { t: this.text(th), firm: true };
    // "Status: <b>In transit</b>": the label is the text it stands in.
    const text = this.tree.texts.slice(prev ? prev.to : up.from, e.from).join("").replace(new RegExp(BREAK, "g"), " ").trim();
    if (/[:：]$/.test(text) && text.length <= 60) return { t: text, firm: true };
    // A box with things of its own in it is no label.
    if (!prev || isHeading(prev) || prev.last - prev.i > 1) return undefined;
    const said = this.text(prev);
    if (!said || said.length > 40 || /\d/.test(said) || !LETTERS.test(said)) return undefined;
    return { t: said, ...(/^(?:label|dt)$/.test(prev.tag) || /[:：]$/.test(said) ? { firm: true as const } : {}) };
  }
  near(of: TreeEl): [string, string] {
    // Alone in a box: what stands beside the box.
    let e = of;
    for (let n = this.up(e); n && n.kids.length === 1 && this.up(n); n = this.up(n)) e = n;
    const up = this.up(e), at = up ? up.kids.indexOf(e.i) : -1, say = (k: number | undefined) => { const n = k === undefined ? undefined : this.els[k]; return n ? nameKey(this.text(n).slice(0, 80)).slice(0, 60) : ""; };
    return up ? [say(at > 0 ? up.kids[at - 1] : undefined), say(up.kids[at + 1])] : ["", ""];
  }
  step(e: TreeEl): string { return `${e.tag}${(this.classes[e.i] ?? []).slice(0, 4).map((c) => `.${c}`).join("")}`; }
  trail(e: TreeEl): string[] { const out: string[] = []; for (let u = this.up(e); u && out.length < TRAIL_MAX; u = this.up(u)) out.push(this.step(u)); return out; }
  path(e: TreeEl): string {
    const out: string[] = [];
    for (let n: TreeEl | undefined = e; n && out.length < 40; n = this.up(n)) { const me: TreeEl = n, up = this.up(me); out.push(`${me.tag}${up ? up.kids.filter((k) => k < me.i && this.els[k]?.tag === me.tag).length + 1 : 1}`); }
    return out.reverse().join(">");
  }
  lines(e: TreeEl): number { let n = 1, some = false; for (let k = e.from; k < e.to && n < 200; k++) { const t = this.tree.texts[k] as string; if (t !== BREAK) { if (/\S/.test(t)) some = true; } else if (some) { n++; some = false; } } return some || n === 1 ? n : n - 1; }
  words(e: TreeEl): string[] { return tokens(this.text(e)); }
}
const tokens = (s: string): string[] => [...new Set(plain(s).match(/[\p{L}]{3,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]{2}/gu) ?? [])];

const pagesOf = new WeakMap<PageTree, Page>();
function pageOf(tree: PageTree): Page {
  const had = pagesOf.get(tree), page = had ?? new Page(tree);
  if (!had) pagesOf.set(tree, page);
  return page;
}

// ------------------------------------------------------------------ describing

/** What names a row and no other row beside it. `picked`: the part inside the row, whose own words are what may change. */
function keysOf(p: Page, item: TreeEl, picked: TreeEl): ItemKey[] {
  const others = p.others(item).slice(0, 300), taken = new Set(others.flatMap((o) => p.units(o).map((u) => u.t)));
  const best = new Map<string, ItemKey>();
  for (const u of p.units(item)) {
    if (!u.w || taken.has(u.t) || (picked !== item && u.el >= picked.i && u.el <= picked.last)) continue;
    const had = best.get(u.t);
    if (!had || had.w < u.w) best.set(u.t, { t: u.t, w: u.w });
  }
  return [...best.values()].sort((a, b) => b.w - a.w).slice(0, KEYS_MAX);
}

/** Describe the element at place `i` of the page. "alike": nothing steady tells it from the parts around it; the part around it might do. */
export function describePart(tree: PageTree, i: number): Described {
  const p = pageOf(tree), e = p.el(i);
  if (!e || !p.text(e)) return { ok: false, why: "empty" };
  const id = steadyId(e.at.id), attr = MARK_ATTRS.find((a) => e.at[a] && e.at[a].length <= 100), markValue = attr ? e.at[attr] : undefined;
  const items: PartRef["items"] = [];
  let up = 0;
  for (let n: TreeEl | undefined = e; n && items.length < ITEMS_MAX; n = p.up(n), up++) {
    if (!p.isItem(n)) continue;
    const keys = keysOf(p, n, e);
    if (keys.some((k) => k.w >= 2)) items.unshift({ up, keys });
  }
  const own = nameKey(p.ownName(e)), beside = p.beside(e), besideKey = beside ? nameKey(beside.t) : "", head = nameKey(p.heads[i] ?? ""), near = p.near(e);
  const cols = familyOf(e.tag, e.at.role) === "table" ? p.cols(e).filter(Boolean) : [];
  const inRow = p.up(e), col = inRow && (p.isItem(inRow) || familyOf(e.tag, e.at.role) === "cell") ? p.col(e) : undefined;
  // Whether the row it is in, or its column, is enough to know it by: not when more like it stand in the same row.
  let twins = false;
  const row = items[items.length - 1]?.up ?? 4;
  for (let n: TreeEl | undefined = e, d = 0; n && d < row && !twins; n = p.up(n), d++) twins = p.others(n).length > 0 && !(d === 0 && col && d + 1 === row);
  const classes = (p.classes[i] ?? []).slice(0, 8), only = classes.filter((c) => p.count(c) === 1);
  const ref: PartRef = {
    v: 1, tag: e.tag, name: shorten(p.ownName(e) || beside?.t || items[items.length - 1]?.keys.find((k) => !k.t.startsWith("→"))?.t || p.heads[i] || "", 60).replace(/[\s:：]+$/, ""), says: shorten(p.text(e), 80),
    ...(id ? { id } : {}), ...(attr && markValue ? { mark: { attr, value: markValue } } : {}), classes, ...(only.length ? { only } : {}), ...(twins ? { twins: true as const } : {}),
    ...(own ? { own } : {}), ...(besideKey ? { beside: { t: besideKey, ...(beside?.firm ? { firm: true as const } : {}) } } : {}), ...(head ? { head } : {}),
    ...(near[0] || near[1] ? { near } : {}), ...(cols.length ? { cols } : {}), words: p.words(e).slice(0, WORDS_MAX), lines: p.lines(e), trail: p.trail(e), path: p.path(e), items,
    ...(col ? { col } : {}), ...(e.deep ? { deep: e.deep } : {}),
  };
  // Tried at once, as if every word in it had changed: what would only be found by its words is not found when they change.
  const again = findPart(tree, ref, { blind: true });
  if (again.el !== e) return { ok: false, why: "alike" };
  // And as if it had been taken off the page: then no other part may answer for it.
  return findPart(withoutPart(tree, e), ref).el ? { ok: false, why: "alike" } : { ok: true, ref };
}
/**
 * The part a person means by the element at place `i`: that one, or the smallest one around it that can be told from the others.
 * `wider` says that it is one around it. Null when only the whole page would do.
 */
export function followablePart(tree: PageTree, i: number): { ref: PartRef; el: TreeEl; wider: boolean } | null {
  const p = pageOf(tree), all = p.els[0] ? p.text(p.els[0]).length : 0;
  for (let e = p.el(i); e && !/^(?:html|body|main)$/.test(e.tag); e = p.up(e)) {
    if (e.i !== i && p.text(e).length > all * 0.8) return null;
    const d = describePart(tree, e.i);
    if (d.ok) return { ref: d.ref, el: e, wider: e.i !== i };
  }
  return null;
}
const shorten = (s: string, max: number): string => { const c = [...s.trim()]; return c.length <= max ? c.join("") : `${c.slice(0, max - 1).join("").trimEnd()}…`; };

// ------------------------------------------------------------------ finding it again

const isMany = (family: string): boolean => family === "table" || family === "list";
/** How alike two names are: 1 the same, 0 nothing in common. "Order status" is half of "Status". */
function likeName(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const x = new Set(a.split(" ")), y = new Set(b.split(" "));
  let both = 0;
  for (const w of x) if (y.has(w) && w !== "#") both++;
  return both / Math.max(x.size, y.size);
}

/** The rows and cards that have the names of `keys`, inside `box`. More than one when they fit as well. */
function itemsWith(p: Page, keys: readonly ItemKey[], box: TreeEl): TreeEl[] {
  const top = Math.max(...keys.map((k) => k.w)), all = keys.reduce((n, k) => n + k.w, 0), wanted = new Map(keys.map((k) => [k.t, k.w]));
  const hits: { t: string; el: number }[] = [];
  for (const u of p.namesIn(box)) if (wanted.has(u.t)) hits.push(u);
  if (hits.length > 400) return []; // a page made of one word
  // Each element around a hit is known by the names inside it.
  const had = new Map<number, Set<string>>();
  for (const h of hits) for (let n = p.el(h.el); n && n !== box && p.inside(n, box); n = p.up(n)) { const s = had.get(n.i); if (s) s.add(h.t); else had.set(n.i, new Set([h.t])); }
  const score = (i: number): number => { let n = 0; for (const t of had.get(i) ?? []) n += wanted.get(t) ?? 0; return n; };
  const enough = (i: number): boolean => { const names = [...(had.get(i) ?? [])]; return names.some((t) => (wanted.get(t) ?? 0) >= Math.min(top, 3)) && score(i) >= Math.max(2, all * 0.3); };
  const best = Math.max(0, ...[...had.keys()].filter(enough).map(score));
  if (!best) return [];
  const out = new Set<TreeEl>();
  for (const i of had.keys()) {
    const e = p.el(i);
    if (!e || !enough(i) || score(i) < best) continue;
    // The smallest that has them all, and from there out to the row it is in: a row may be more than its names.
    if (e.kids.some((k) => score(k) === score(i) && enough(k))) continue;
    let row: TreeEl | undefined;
    for (let n: TreeEl | undefined = e, d = 0; n && n !== box && d < 8; n = p.up(n), d++) if (p.isItem(n) || (p.others(n).length > 0 && n.kids.length > 1)) { row = n; break; }
    // No row to be seen: the smallest box that says more than the names.
    for (let n: TreeEl | undefined = e; !row && n && n !== box; n = p.up(n)) if (!wanted.has(itemKey(p.text(n)))) row = n;
    if (row) out.add(row);
  }
  return [...out];
}

interface Scored {
  e: TreeEl; score: number;
  /** How many things name it: each is enough by itself. */
  strong: number;
  /** Nothing names it, but it stands between the same neighbours, or has a class that only it had, and it still looks the part. */
  held: boolean;
}
const stands = (s: Scored): boolean => s.strong >= 1 || s.held;

export interface FindOptions { /** Leave out what its own words say. */ blind?: boolean }

/** The part on this page, or why there is none to answer with. */
export function findPart(tree: PageTree, ref: PartRef, o: FindOptions = {}): Found {
  const p = pageOf(tree), root = p.els[0];
  if (!root) return { el: null, why: "gone" };
  const whole: TreeEl = { ...root, i: 0, last: p.els.length - 1, up: -1 };
  const has = { id: 0, mark: 0 };
  for (const e of p.els) { if (ref.id && e.at.id === ref.id) has.id++; if (ref.mark && e.at[ref.mark.attr] === ref.mark.value) has.mark++; }

  // Which row it is in comes first: the names of the row decide, and with none of them left there is nothing to look at.
  let boxes: TreeEl[] = [whole];
  for (const item of ref.items) {
    boxes = boxes.flatMap((b) => itemsWith(p, item.keys, b));
    if (!boxes.length) return { el: null, why: "gone" };
  }
  const last = ref.items[ref.items.length - 1], isRow = last?.up === 0, names = last && new Set(last.keys.map((k) => k.t));

  const classMax = Math.min(3, ref.classes.length * 1.5), max =
    (ref.id ? 5 : 0) + (ref.mark ? 6 : 0) + (ref.own ? 4 : 0) + (ref.beside ? 3 : 0) + (ref.head ? 3 : 0) + (ref.cols ? 4 : 0) + 1 + classMax + 2 + (ref.near ? 1.5 : 0) + 2.5 + (ref.items.length ? 4 : 0) + (ref.col ? 2 : 0);

  /** It holds a name of the row it stands in, which the part never did. */
  const named = (e: TreeEl): boolean => { for (let i = e.i; i <= e.last; i++) if (nameAt.has(i)) return true; return false; };
  const nameAt = new Set(names && !isRow ? boxes.flatMap((b) => p.namesIn(b)).filter((u) => names.has(u.t)).map((u) => u.el) : []);

  const judge = (e: TreeEl): Scored | null => {
    let score = 0, strong = 0;
    const sameId = !!ref.id && e.at.id === ref.id, sameMark = !!ref.mark && e.at[ref.mark.attr] === ref.mark.value;
    if (sameId) { score += 5; if (has.id === 1) strong++; }
    if (sameMark) { score += 6; if (has.mark === 1) strong++; }
    const known = strong > 0, lines = p.lines(e);
    if (!known) {
      // A heading, a label or the name of the row is what a value is known by, not the value.
      if (/^(?:th|dt)$/.test(e.tag) && e.tag !== ref.tag) return null;
      if (names && !isRow && named(e)) return null;
      if (isRow ? !boxes.includes(e) : ref.lines <= 2 && lines > ref.lines * 2 + 1) return null;
    }
    if (ref.items.length) { score += 4; if (!ref.twins) strong++; }
    score += Math.min(lines, ref.lines) / Math.max(lines, ref.lines, 1);

    const family = familyOf(e.tag, e.at.role), was = familyOf(ref.tag);
    if (e.tag === ref.tag) score += 1; else if (family === was) score += 0.5; else if (!known && (isMany(family) ? was !== "box" : isMany(was) && family !== "box")) return null; else score -= 0.5;

    const own = nameKey(p.ownName(e));
    if (ref.own) {
      const l = likeName(ref.own, own);
      if (l < 0.5 && !known) return null;
      if (l >= 0.5) score += 4 * l;
      if (l > 0.7) strong++;
    } else if (own && !known && !ref.items.length) score -= 1.5;

    if (ref.beside) {
      const b = p.beside(e), l = b ? likeName(ref.beside.t, nameKey(b.t)) : 0;
      if (l < 0.5 && ref.beside.firm && !known) return null;
      score += l >= 0.5 ? 3 * l : -1.5;
      // A box that is left with its label alone would lend it to whatever comes after the box.
      if (l > 0.7 && ref.beside.firm && (e.tag === ref.tag || p.trail(e)[0] === ref.trail[0])) strong++;
    }
    if (ref.head) { const l = likeName(ref.head, nameKey(p.heads[e.i] ?? "")); score += l >= 0.5 ? 3 * l : -1.5; }
    if (ref.cols) {
      const cols = new Set((family === "table" ? p.cols(e) : []).filter(Boolean)), share = ref.cols.filter((c) => cols.has(c)).length / Math.max(ref.cols.length, cols.size, 1);
      if (share < 0.5 && cols.size && !known) return null;
      if (share >= 0.5) { score += 4 * share; strong++; } else score -= 2;
    }
    const classes = p.classes[e.i] ?? [], shared = ref.classes.filter((c) => classes.includes(c));
    if (ref.col) {
      const c = p.col(e), heads = !!ref.col.name && !!c?.name;
      if (c && (heads ? c.name === ref.col.name : c.i === ref.col.i && c.of === ref.col.of)) score += 2;
      // Another column, unless the site itself says it is this one.
      else if (!known && (heads || !shared.length || p.others(e).length)) return null;
      else score -= 1;
    }
    if (ref.classes.length) {
      const all = ref.classes.reduce((n, c) => n + p.rarity(c), 0);
      score += all ? (classMax * shared.reduce((n, c) => n + p.rarity(c), 0)) / all : 0;
      if (!shared.length && classes.length) score -= 0.5;
    }
    const trail = p.trail(e);
    let same = 0;
    for (let k = 0, j = 0; k < ref.trail.length; k++) { const at = trail.indexOf(ref.trail[k] as string, j); if (at >= 0) { same++; j = at + 1; } }
    score += ref.trail.length ? (2 * same) / ref.trail.length : 0;
    if (p.path(e) === ref.path) score += 1.5;

    let between = false;
    if (ref.near && (ref.twins || !ref.items.length)) {
      // Either side, in either order: a new design may turn the page around.
      const [a, b] = ref.near, [x, y] = p.near(e), is = (was: string, now: string): number => (was && now && likeName(was, now) >= 0.75 ? 1 : 0);
      const hits = Math.max(is(a, x) + is(b, y), is(a, y) + is(b, x));
      between = hits === (ref.twins ? 2 : Number(!!a) + Number(!!b));
      score += between ? 1.5 : hits ? 0.8 : -1;
    }
    // Known by what is around it alone: then it still has to look the part.
    const looks = e.tag === ref.tag && (!ref.classes.length || !classes.length || shared.length > 0) && (!!ref.own || !own);
    const held = looks && !!p.text(e) && (between || (!ref.twins && !!ref.only?.some((c) => shared.includes(c) && p.count(c) === 1)));
    return { e, score, strong, held };
  };

  const saysSame = (e: TreeEl): boolean => LETTERS.test(ref.says) && shorten(p.text(e), 80) === ref.says;
  const list: Scored[] = [];
  for (const box of new Set(boxes)) for (let i = box.i; i <= box.last; i++) { const e = p.els[i], s = e && judge(e); if (s) list.push(s); }
  list.sort((a, b) => b.score - a.score);
  // Its own words speak for it when many are still there. They are slow to read, so only the ones that fit best are.
  if (!o.blind) {
    for (const s of list.slice(0, 80)) {
      if (saysSame(s.e)) { s.score += 3; s.strong++; continue; }
      if (ref.words.length < 5) continue;
      const now = new Set(p.words(s.e)), share = ref.words.filter((w) => now.has(w)).length / ref.words.length * Math.min(1, (ref.words.length * 2.5) / Math.max(1, now.size));
      s.score += 3 * share;
      if (share >= 0.5) s.strong++;
    }
    list.sort((a, b) => b.score - a.score);
  }
  const best = list.find(stands);
  if (!best || best.score < max * 0.3) return { el: null, why: "gone" };
  // Another part that fits about as well: no answer is better than the wrong one. A box around it that says the same is no other part.
  const text = p.text(best.e), rival = list.find((s) => s !== best && stands(s) && p.text(s.e) !== text);
  if (rival && best.score - rival.score < (p.inside(rival.e, best.e) || p.inside(best.e, rival.e) ? 0.75 : 1.5)) return { el: null, why: "unsure" };
  // One of several alike, and what it said now stands in another of them: they may have changed places.
  if (!o.blind && ref.twins && !p.els.every((e) => e === best.e || e.tag !== best.e.tag || !p.alike(e, best.e) || p.inside(e, best.e) || !saysSame(e)) && !saysSame(best.e)) return { el: null, why: "unsure" };
  return { el: best.e, score: best.score / max };
}

// ------------------------------------------------------------------ kept and handed on

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu, " ").slice(0, max) : "");
const strs = (v: unknown, n: number, max: number): string[] => (Array.isArray(v) ? v.slice(0, n).map((x) => str(x, max)).filter(Boolean) : []);
const int = (v: unknown, max: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max ? v : null);

/** A description read back or handed in, strictly: null when it is not one. */
export function readPartRef(raw: unknown): PartRef | null {
  if (!isObj(raw) || raw.v !== 1 || typeof raw.tag !== "string" || !/^[a-z][a-z0-9-]{0,40}$/.test(raw.tag) || !str(raw.path, 600)) return null;
  const items: PartRef["items"] = [];
  for (const it of Array.isArray(raw.items) ? raw.items.slice(0, ITEMS_MAX) : []) {
    const up = isObj(it) ? int(it.up, 60) : null;
    const keys = isObj(it) && Array.isArray(it.keys) ? it.keys.slice(0, KEYS_MAX).flatMap((k): ItemKey[] => (isObj(k) && str(k.t, 220) && (k.w === 1 || k.w === 2 || k.w === 3 || k.w === 4) ? [{ t: str(k.t, 220), w: k.w }] : [])) : [];
    if (up === null || !keys.length) return null; // a row whose name was lost must not be looked for as any row
    items.push({ up, keys });
  }
  const mark = isObj(raw.mark) ? MARK_ATTRS.find((a) => a === (raw.mark as Record<string, unknown>).attr) : undefined, value = isObj(raw.mark) ? str(raw.mark.value, 100) : "";
  const col = isObj(raw.col) ? { i: int(raw.col.i, 60), of: int(raw.col.of, 60), name: str(raw.col.name, TEXT_MAX) } : null;
  const near = Array.isArray(raw.near) && raw.near.length === 2 ? [str(raw.near[0], 60), str(raw.near[1], 60)] as [string, string] : null;
  const beside = isObj(raw.beside) ? str(raw.beside.t, TEXT_MAX) : "", id = str(raw.id, 80), own = str(raw.own, TEXT_MAX), head = str(raw.head, TEXT_MAX), cols = strs(raw.cols, COLS_MAX, TEXT_MAX), only = strs(raw.only, 8, 80);
  return {
    v: 1, tag: raw.tag, name: str(raw.name, 60), says: str(raw.says, 80), lines: int(raw.lines, 200) ?? 1, classes: strs(raw.classes, 8, 80), words: strs(raw.words, WORDS_MAX, 40), trail: strs(raw.trail, TRAIL_MAX, 400), path: str(raw.path, 600), items,
    ...(id ? { id } : {}), ...(mark && value ? { mark: { attr: mark, value } } : {}), ...(own ? { own } : {}), ...(beside ? { beside: { t: beside, ...(isObj(raw.beside) && raw.beside.firm === true ? { firm: true as const } : {}) } } : {}),
    ...(head ? { head } : {}), ...(near && (near[0] || near[1]) ? { near } : {}), ...(cols.length ? { cols } : {}), ...(only.length ? { only } : {}), ...(raw.twins === true ? { twins: true as const } : {}), ...(col && col.i !== null && col.of !== null ? { col: { i: col.i, of: col.of, ...(col.name ? { name: col.name } : {}) } } : {}),
    ...(raw.deep === "shadow" || raw.deep === "frame" ? { deep: raw.deep } : {}),
  };
}
