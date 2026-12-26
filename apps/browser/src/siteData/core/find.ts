// What data a page has: every list, table, feed and piece of JSON in it, as sets a person or a program can choose from, best first. The
// same data found in two places is one set with two ways to it, so that when one of them breaks the other one stands in and is known to
// say the same. No model is asked; the page's words are only measured. Pure.
import { parseFeed } from "../../../../articles/src/core/feed";
import type { PageTable } from "../../core/pageTables";
import { linesOf, wordsOf } from "../../core/pagePartTree";
import { refOf } from "../../watch/table/ref";
import { check, keyField, lookOf, residue, shareOf } from "./check";
import { answerOf, columnsOf, feedPart, rawRows, rowsFrom, tablesOf, treeOf, wordsOfPage, type Answer } from "./extract";
import { blocksIn, cell, leavesOf, nameOfPath, setsIn, type Json, type JsonSet } from "./json";
import { headingFor, listsOn, nameOfSpot, spotsIn, spotValue } from "./list";
import { DATA_LIMITS, FEED_PARTS, leastEvery, type Block, type Field, type Path, type Row, type Way } from "./types";
import { fold, isNothing, kindOf, linkOf, typed, type PageWords, type Raw } from "./value";

/** One set of data on a page. */
export interface DataSet {
  /** What the site calls it. */
  name: string;
  ways: Way[];
  fields: Field[];
  rows: Row[];
  one?: true;
  /** How sure Mini is that this is what the page is for. */
  score: number;
  /** The site has more rows than Mini takes. */
  more?: true;
}
/** What was brought from a site for looking at: the page as text, as its script drew it, its feed, and what its script asked for. */
export interface Brought { page?: Answer; drawn?: Answer; feeds?: Answer[]; calls?: Answer[] }

const SETS = 8, FIELDS = 14;

// ------------------------------------------------------------------ the page's own words

/** What a visitor sees, to tell the data of the page from its settings. */
function seenOn(b: Brought): ((v: Raw) => boolean) | null {
  const a = b.drawn ?? b.page;
  if (!a) return null;
  const tree = treeOf(a), page = tree.els.filter((e) => e.up < 0).flatMap((e) => linesOf(tree, e, 6000)).join(" ").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").slice(0, 600_000);
  return (v) => {
    if (typeof v === "number") return Math.abs(v) >= 10 || !Number.isInteger(v) ? figures(v).some((s) => page.includes(s)) : false;
    if (typeof v !== "string") return false;
    const s = fold(v), n = /^\d+(?:\.\d+)?$/.test(s) ? Number(s) : Number.NaN;
    return (s.length >= 3 && page.includes(s.slice(0, 80))) || (n >= 10 && figures(n).some((x) => page.includes(x)));
  };
}

/** A number in the ways a page may write it. */
const figures = (n: number): string[] => [String(n), n.toFixed(2), n.toLocaleString("en-US"), n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })];

// ------------------------------------------------------------------ from columns of raw values to fields

const ID_NAME = /^(?:_?id|uuid|guid|key|slug|sku|hash|etag|cursor|token|nonce|index|position|order|sort|weight|rank_?id|parent_?id|type_?id|.*_id|.*Id)$/;
const HASHY = /^[a-f\d-]{16,}$|^[A-Za-z\d_-]{22,}$|^[A-Za-z\d+/]{40,}={0,2}$/;
const PICTURE = /\.(?:png|jpe?g|webp|gif|svg|avif|ico)(?:[?#]|$)|\/(?:images?|img|thumbs?|avatars?|media)\//i;
interface Column { name: string; values: Raw[]; at: unknown; unit?: string }

const idOf = (name: string, taken: Set<string>): string => {
  const base = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z\d]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "n$1").slice(0, 32) || "field";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  taken.add(id);
  return id;
};

/** The columns worth having, the ones a visitor sees first. Null when there is nothing in them. */
function fieldsFrom(columns: Column[], page: PageWords, seen: (v: Raw) => boolean, base: string, needSeen: boolean, everything = false): { fields: Field[]; at: Map<string, unknown>; seen: number } | null {
  const rows = Math.max(...columns.map((c) => c.values.length), 0), kept: { c: Column; kind: Field["kind"]; unit?: string; share: number; score: number; vis: number; place: number }[] = [];
  const said = new Set<string>();
  for (const [place, c] of columns.entries()) {
    const some = c.values.filter((v) => !isNothing(v)), share = some.length / Math.max(rows, 1);
    if (share < 0.3 || some.some((v) => typeof v === "string" && v.length > 4000)) continue;
    const words = some.map((v) => String(v)), distinct = new Set(words).size;
    if (words.filter((w) => HASHY.test(w) && !/\s/.test(w) && !/^https?:/.test(w)).length > some.length * 0.5) continue;
    // The very same column a second time.
    const twin = words.slice(0, 12).join("\n");
    if (said.has(twin) && distinct > 1) continue;
    const links = words.filter((w) => /^(?:https?:)?\/{1,2}[^\s/]/i.test(w) || (/!href$/.test(String(c.at)) && !!linkOf(w, base))).length > some.length * 0.8;
    const k = links ? { kind: "link" as const } : c.unit ? { kind: "money" as const, unit: c.unit } : kindOf(some, page, c.name);
    // Which vocabulary a thing is described in, and the money once its figures carry it.
    if (needSeen && ((k.kind === "link" && words.every((w) => /^https?:\/\/schema\.org/i.test(w))) || (/currency/i.test(c.name) && distinct === 1))) continue;
    if (k.kind === "link" && words.filter((w) => PICTURE.test(w)).length > some.length * 0.5) continue;
    if (words.filter((w) => residue(w)).length > some.length * 0.2) continue;
    const vis = some.slice(0, 20).filter(seen).length / Math.min(some.length, 20);
    // The same in every row says nothing about a row, unless it is all there is.
    if (!everything && rows >= 3 && distinct === 1 && k.kind !== "flag") continue;
    if (needSeen && vis < 0.3 && (ID_NAME.test(c.name.replace(/ /g, "_")) || k.kind === "flag" || k.kind === "text")) continue;
    said.add(twin);
    const worth = vis * 3 + share + (k.kind === "money" || k.kind === "date" || k.kind === "percent" ? 1.2 : k.kind === "number" ? 0.6 : k.kind === "link" ? 0.2 : 0.8) + (distinct > some.length * 0.8 ? 0.6 : 0) - (ID_NAME.test(c.name) ? 1.5 : 0) - Math.min(place, 40) * 0.02;
    kept.push({ c, ...k, share, score: worth, vis, place });
  }
  if (!kept.length) return null;
  const best = [...kept].sort((a, b) => b.score - a.score).slice(0, FIELDS).sort((a, b) => a.place - b.place);
  // What names the row leads: words that differ from row to row.
  const lead = best.find((x) => x.kind === "text" && new Set(x.c.values.map(String)).size > rows * 0.7 && !x.c.values.some((v) => String(v).length > 200));
  const order = lead ? [lead, ...best.filter((x) => x !== lead)] : best, taken = new Set<string>(), names = new Map<string, number>(), at = new Map<string, unknown>();
  const fields = order.map(({ c, kind, unit, share }): Field => {
    const n = (names.get(c.name) ?? 0) + 1, name = n > 1 ? `${c.name} ${n}` : c.name, id = idOf(name, taken);
    names.set(c.name, n);
    at.set(id, c.at);
    return { id, name: name.slice(0, 60), kind, ...(unit ? { unit } : {}), ...(share < 0.9 ? { some: true as const } : {}) };
  });
  return { fields, at, seen: kept.reduce((n, x) => n + x.vis, 0) / kept.length };
}
const pickOf = <T>(fields: readonly Field[], at: Map<string, unknown>): Record<string, T> => Object.fromEntries(fields.map((f) => [f.id, at.get(f.id) as T]));

/** A set from one way, read back by the way itself: what is offered is what a later read brings. */
function setOf(name: string, way: Way, fields: Field[], a: Answer, score: number, one?: true): DataSet | null {
  const raw = rawRows(way, a, one);
  if (!raw.ok) return null;
  const { rows, other } = rowsFrom(raw.rows, fields, a);
  if (rows.length < (one ? 1 : 2) || !check(rows, other, fields, lookOf(rows, fields), raw.rows, !!one).ok) return null;
  return { name, ways: [way], fields, rows, score, ...(one ? { one } : {}), ...(raw.more ? { more: true } : {}) };
}

// ------------------------------------------------------------------ each kind of place

const CODE = /^[A-Z]{3}$/;
/** A figure beside a member that says its currency is money. */
function moneyBeside(rows: readonly Json[], path: Path, all: readonly Path[]): string | undefined {
  const last = path[path.length - 1];
  if (typeof last !== "string" || /currency|unit|code/i.test(last) || !/price|amount|cost|fee|total|value|fare|salary|budget|^(?:min|max|low|high)/i.test(last)) return undefined;
  const beside = all.find((p) => p.length === path.length && p.slice(0, -1).every((s, i) => s === path[i]) && /^(?:price)?_?currency(?:_?code)?$/i.test(String(p[p.length - 1])));
  const codes = beside ? new Set(rows.map((r) => cell(r, beside)).filter((v) => !isNothing(v))) : undefined, code = codes?.size === 1 ? [...codes][0] : undefined;
  return typeof code === "string" && CODE.test(code) ? code : undefined;
}
function fromJson(sets: JsonSet[], a: Answer, way: (path: Path, pick: Record<string, Path>) => Way, seen: ((v: Raw) => boolean) | null, called: string): DataSet[] {
  const out: DataSet[] = [];
  for (const set of sets) {
    const leaves = leavesOf(set.rows), rows = set.rows.slice(0, 200);
    if (!leaves.length || (set.one && leaves.length < 3)) continue;
    // "Score" of the home side and of the other side.
    const alone = (p: Path): string => String([...p].reverse().find((x) => typeof x === "string") ?? ""), twice = (p: Path): boolean => leaves.filter((q) => alone(q) === alone(p)).length > 1;
    const columns = leaves.map((p): Column => { const unit = moneyBeside(rows, p, leaves); return { name: nameOfPath(p, twice(p)), at: p, values: rows.map((r) => cell(r, p)), ...(unit ? { unit } : {}) }; });
    const found = fieldsFrom(columns, wordsOfPage(a), seen ?? (() => true), a.url, !!seen);
    if (!found || (found.fields.length < 2 && !set.one)) continue;
    const last = [...set.path].reverse().find((s): s is string => typeof s === "string" && !/^(?:data|items|results?|nodes|edges|list|entries|records|rows|props|pageProps|content)$/i.test(s));
    const name = (last ? nameOfPath([last]) : "") || called;
    const s = setOf(name, way(set.path, pickOf<Path>(found.fields, found.at)), found.fields, a, worth(set.rows.length, found.fields, found.seen, !!set.one), set.one);
    if (s) out.push(s);
  }
  return out;
}
const worth = (rows: number, fields: readonly Field[], seen: number, one: boolean): number =>
  seen * 6 + Math.min(Math.log2(rows + 1), 6) * (one ? 0 : 1) + Math.min(fields.length, 8) * 0.35 + (fields.some((f) => f.kind === "money" || f.kind === "number" || f.kind === "date" || f.kind === "percent") ? 1 : 0) - (one ? 1.5 : 0);

function fromTables(a: Answer, drawn: boolean): DataSet[] {
  return tablesOf(a).flatMap((t: PageTable, at) => {
    const names = columnsOf(t), columns = names.map((name, i): Column => ({ name, at: name, values: t.rows.map((r) => r[i]) }));
    const found = fieldsFrom(columns, wordsOfPage(a), () => true, a.url, false, true);
    if (!found) return [];
    // A table is somebody's word that this is data.
    const s = setOf(t.name || "Table", { from: "table", url: a.url, table: refOf(t, at), pick: pickOf<string>(found.fields, found.at), ...(drawn ? { drawn: true } : {}) }, found.fields, a, worth(t.rows.length, found.fields, 1, false) + 1.5);
    return s ? [s] : [];
  });
}

function fromLists(a: Answer, drawn: boolean): DataSet[] {
  const tree = treeOf(a), page = wordsOfPage(a), out: DataSet[] = [];
  for (const l of listsOn(tree)) {
    const rows = l.items.slice(0, 120).map((el) => spotsIn(tree, el)), spots = new Map<string, number>();
    for (const r of rows) for (const [s, el] of r) { spots.set(s, (spots.get(s) ?? 0) + 1); if (el.at.href) spots.set(`${s}!href`, (spots.get(`${s}!href`) ?? 0) + 1); }
    const often = [...spots].filter(([, n]) => n >= rows.length * 0.3).map(([s]) => s).slice(0, 40);
    const columns = often.map((spot): Column => ({ name: "", at: spot, values: rows.map((r) => spotValue(tree, r, spot)) }));
    for (const c of columns) c.name = spotName(c, l.ref.item, page, a.url);
    const found = fieldsFrom(columns, page, () => true, a.url, false);
    if (!found) continue;
    const words = l.items.slice(0, 20).reduce((n, el) => n + wordsOf(tree, el, 400).length, 0) / Math.min(l.items.length, 20);
    // A menu is a list of short links and nothing else.
    const menu = l.aside || (found.fields.every((f) => f.kind === "link" || f.kind === "text") && found.fields.filter((f) => f.kind === "text").length <= 1 && words < 25);
    const s = setOf(l.name || headingFor(tree, l.items[0] as (typeof l.items)[number]) || "List", { from: "list", url: a.url, row: l.ref, pick: pickOf<string>(found.fields, found.at), ...(drawn ? { drawn: true } : {}) }, found.fields, a, worth(l.items.length, found.fields, 0.8, false) + Math.min(words, 200) / 100 - (menu ? 9 : 0));
    if (s) out.push(s);
  }
  return out;
}
/** What to call a spot: the site's word for it when that is one, else what it holds. */
function spotName(c: Column, item: string, page: PageWords, base: string): string {
  const own = nameOfSpot(String(c.at), item), what = kindOf(c.values.filter((v) => !isNothing(v)), page).kind;
  if (what === "money") return /old|was|list|regular|before|original|rrp|mrp|strike/i.test(own) ? "Old price" : /price|amount|cost|fee|fare|value/i.test(own) || !own ? "Price" : own;
  if (/!href$/.test(String(c.at))) return own && !/link|title|name|url|href/i.test(own) ? `${own} link` : "Link";
  return own || plainName(c, page, base);
}
/** What to call a spot whose class says nothing. */
function plainName(c: Column, page: PageWords, base: string): string {
  if (/!href$/.test(String(c.at))) return "Link";
  const some = c.values.filter((v) => !isNothing(v)), k = kindOf(some, page).kind;
  if (k !== "text") return { money: "Price", number: "Number", percent: "Percent", date: "Date", link: "Link", flag: "Yes or no" }[k];
  return /^h\d|>?(?:h[1-6]|a|strong|b)(?:[.>@]|$)/.test(String(c.at)) || some.every((v) => typeof v === "string" && typed(v, "text", page, base)) && /@0$/.test(String(c.at)) ? "Name" : "Text";
}

function fromFeed(a: Answer): DataSet[] {
  const feed = parseFeed(a.text, a.url);
  if (!feed || feed.posts.length < 2) return [];
  const columns = FEED_PARTS.map((part): Column => ({ name: { title: "Title", link: "Link", date: "Date", summary: "Summary", author: "Author" }[part], at: part, values: feed.posts.map((p) => feedPart(p, part)) }));
  const found = fieldsFrom(columns, {}, () => true, a.url, false), s = found && setOf(feed.title || "Posts", { from: "feed", url: a.url, pick: pickOf<string>(found.fields, found.at) }, found.fields, a, worth(feed.posts.length, found.fields, 0.8, false));
  return s ? [s] : [];
}

// ------------------------------------------------------------------ the same data in two places

/** Which field of `to` says what each field of `from` says, by the values of the rows that both have. Empty when they are not the same data. */
export function alignFields(from: { fields: readonly Field[]; rows: readonly Row[] }, to: { fields: readonly Field[]; rows: readonly Row[] }): Record<string, string> {
  // Anything that names a row in both: the pair of fields whose values meet most.
  const plainOf = (v: Row[string]): string => fold(v).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  let key: { a: string; b: string; by: Map<string, Row>; hit: number } | null = null;
  for (const b of to.fields) {
    if (b.kind === "number" || b.kind === "flag") continue;
    const by = new Map<string, Row>();
    for (const r of to.rows) { const k = plainOf(r[b.id] ?? null); if (k.length > 1 && !by.has(k)) by.set(k, r); }
    if (by.size < Math.min(2, to.rows.length)) continue;
    for (const a of from.fields) {
      if ((a.kind === "link") !== (b.kind === "link")) continue;
      const hit = new Set(from.rows.map((r) => plainOf(r[a.id] ?? null)).filter((k) => by.has(k))).size;
      if (hit > (key?.hit ?? 0)) key = { a: a.id, b: b.id, by, hit };
    }
  }
  const least = Math.min(from.rows.length, to.rows.length) * 0.5;
  if (!key || key.hit < Math.max(1, least)) return {};
  const pairs = from.rows.flatMap((r) => { const o = key?.by.get(plainOf(r[key.a] ?? null)); return o ? [[r, o] as const] : []; }), out: Record<string, string> = { [key.a]: key.b }, used = new Set([key.b]);
  for (const a of from.fields) {
    if (out[a.id]) continue;
    let best: { id: string; share: number } | null = null;
    for (const b of to.fields) {
      if (used.has(b.id)) continue;
      const some = pairs.filter(([x, y]) => (x[a.id] ?? null) !== null || (y[b.id] ?? null) !== null), eq = some.filter(([x, y]) => alikeValue(x[a.id] ?? null, y[b.id] ?? null)).length, share = some.length ? eq / some.length : 0;
      if (share >= 0.8 && share > (best?.share ?? 0)) best = { id: b.id, share };
    }
    if (best) { out[a.id] = best.id; used.add(best.id); }
  }
  return out;
}
const alikeValue = (a: Row[string], b: Row[string]): boolean => {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6 || (Math.round(a * 100) === Math.round(b * 100));
  const x = fold(a), y = fold(b);
  return !!x && (x === y || (typeof a === "string" && typeof b === "string" && (x.length > 9 && /^\d{4}-/.test(x) && x.slice(0, 10) === y.slice(0, 10) && (x.length === 10 || y.length === 10))));
};
/** A way with its fields under the names another set has for them. */
export const renamed = (way: Way, as: Record<string, string>): Way => ({ ...way, pick: Object.fromEntries(Object.entries(as).flatMap(([mine, theirs]) => { const p = "pick" in way ? (way.pick as Record<string, unknown>)[theirs] : undefined; return p === undefined ? [] : [[mine, p]]; })) }) as Way;

/** Two readings of one place say nothing more than one of them does. */
const sameKind = (a: Way, b: Way): boolean => a.from === b.from && ("drawn" in a) === ("drawn" in b) && (a.from !== "json" || a.url === b.url);
const cost = (w: Way): number => leastEvery(w) + { json: 0, inside: 0.1, feed: 0.2, table: 0.3, list: 0.4, part: 0.5 }[w.from];

const clean = (s: DataSet): boolean => s.ways.some((w) => w.from === "json" || w.from === "inside" || w.from === "feed");
/** Sets of the same data made one: the fuller one keeps its names, and the others are more ways to it. */
export function joined(sets: DataSet[]): DataSet[] {
  const out: DataSet[] = [];
  for (const s of [...sets].sort((a, b) => b.score - a.score)) {
    const at = out.findIndex((o) => !!o.one === !!s.one && Object.keys(alignFields(o, s)).length >= Math.min(2, o.fields.length, s.fields.length)), have = out[at];
    if (!have) { out.push(s); continue; }
    // Data the site wrote down as data names its fields better than a page's look does.
    const lead = clean(s) && !clean(have) && s.rows.length >= have.rows.length * 0.8, twin = lead ? { ...s, name: have.name, score: have.score } : have;
    if (lead) { out[at] = twin; twin.ways = [...s.ways]; s.ways = have.ways; s.fields = have.fields; s.rows = have.rows; }
    const as = alignFields(twin, s);
    if (Object.keys(as).length >= Math.max(1, twin.fields.length * 0.4) && s.ways.length) twin.ways.push(...s.ways.filter((w) => !twin.ways.some((have) => sameKind(have, w))).map((w) => renamed(w, as)));
  }
  return out;
}

/** Everything a site brought, as sets, the likeliest first. */
export function findSets(b: Brought): DataSet[] {
  const seen = seenOn(b), sets: DataSet[] = [], quietly = (f: () => DataSet[]) => { try { sets.push(...f()); } catch { /* one odd place on a page takes nothing from the others */ } };
  const title = titleOf(b.page ?? b.drawn);
  for (const a of b.calls ?? []) quietly(() => { const v = jsonHere(a); return v === undefined ? [] : fromJson(setsIn(v), a, (rows, pick) => ({ from: "json", url: a.url, rows, pick }), seen, title); });
  for (const a of b.feeds ?? []) quietly(() => fromFeed(a));
  if (b.page) {
    const page = b.page;
    quietly(() => blocksIn(page.text).flatMap(({ block, json }: { block: Block; json: Json }) => fromJson(setsIn(json), page, (rows, pick) => ({ from: "inside", url: page.url, block, rows, pick }), seen, title)));
    quietly(() => fromTables(page, false));
    quietly(() => fromLists(page, false));
  }
  if (b.drawn) { const drawn = b.drawn; quietly(() => fromTables(drawn, true)); quietly(() => fromLists(drawn, true)); }
  return joined(sets).filter((s) => s.score > 1).slice(0, SETS).map((s) => ({ ...s, ways: s.ways.sort((x, y) => cost(x) - cost(y)).slice(0, 5) }));
}
const jsonHere = (a: Answer): Json | undefined => { const s = a.text.trimStart(); if (!/^[[{)f w]/.test(s)) return undefined; const got = answerOf(a.url, a.text), v = rawJson(got); a.made.json = { v }; return v; };
const rawJson = (a: Answer): Json | undefined => { const s = a.text.slice(0, DATA_LIMITS.jsonBytes).replace(/^\ufeff?\s*(?:\)\]\}'?,?|for\s*\(;;\);|while\s*\(1\);)?\s*/, ""); try { const v = JSON.parse(s) as Json; return v && typeof v === "object" ? v : undefined; } catch { return undefined; } };
export const titleOf = (a: Answer | undefined): string => { const t = a && /<title[^>]*>([^<]{1,300})/i.exec(a.text.slice(0, 200_000))?.[1]; return t ? t.replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "’").replace(/&[a-z#\d]+;/gi, " ").replace(/\s+/g, " ").trim().slice(0, 80) : ""; };
export { keyField, shareOf };
