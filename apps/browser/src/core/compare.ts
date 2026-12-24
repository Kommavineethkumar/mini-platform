// "Compare pages" (Labs, `labsComparePages`; docs/design/compare-pages.md): one table of what several open pages state, a column
// per page and a row per fact. This is the kept comparison and what may be done to it, and the table drawn from it. Pure.
//
// Kept: the pages' addresses and names, the values as they were read last, the rows the person moved, hid or wrote, and nothing
// else of a page. Where on a page a value stands is never kept; it is looked up again on a press.
import { COUNTS, MAX_FACTS, MAX_FACT_LABEL, MAX_FACT_TEXT, rankOf, type Kind, type PageFacts } from "./compareFacts";
import { sameValue, type Measured, type ValueType } from "./compareValues";
import { cardOf, line, similarPath, SITE_CARD_SCHEMA, type CardPart } from "./siteCards";
import { hostOf, isWebUrl } from "./url";
import { samePlace } from "./place";

export const MIN_PAGES = 2;
export const MAX_PAGES = 6;
export const MAX_COMPARISONS = 12;
export const MAX_OWN_ROWS = 20;
export const MAX_ROW_NAME = 40;
export const MAX_NOTE = 200;
/** The host keeps a value of at most 1 MB; the oldest comparisons go well before that. */
export const MAX_STORED = 600_000;

export interface KeptFact extends Measured { key: string; label: string; text: string; data?: true; note?: string }
export interface ComparePage {
  id: string; tabId: string; url: string; name: string; site: string; kind?: Kind;
  /** The profile its tab opens in. */
  profile?: string;
  /** When its values were read, 0 before the first time. */
  readAt: number;
  facts: KeptFact[];
  /** What a value was before it changed, by row, until it is that again. */
  was?: Record<string, string>;
}
/** One cell of a row the person made: their own words, or a part of the page they pointed at and what it said last. */
export interface OwnCell { note?: string; find?: CardPart["find"]; text?: string }
export interface OwnRow { id: string; name: string; cells: Record<string, OwnCell> }
export interface Comparison {
  id: string; at: number; used: number;
  pages: ComparePage[];
  /** Rows the person moved, in their order, on top of the rest. */
  top: string[];
  hidden: string[];
  own: OwnRow[];
}
export interface Comparisons { v: 1; items: Comparison[] }
export const NO_COMPARISONS: Comparisons = { v: 1, items: [] };

export const COMPARE_URL = "mini://compare";
export const compareUrl = (id: string): string => `${COMPARE_URL}/${id}`;
/** The comparison an address names; null for the page that starts one. */
export const comparisonIn = (url: string): string | null => { const m = /^mini:\/\/compare\/([\w-]{1,60})$/.exec(url); return m?.[1] ?? null; };

// ---------------------------------------------------------------- read back from storage

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const ID = /^[\w-]{1,60}$/;
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const time = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const TYPES: readonly ValueType[] = ["price", "number", "rating", "date", "yesno", "text"];

function factOf(v: unknown): KeptFact | null {
  if (!isObj(v)) return null;
  const key = line(v.key, 80), label = line(v.label, MAX_FACT_LABEL), text = line(v.text, MAX_FACT_TEXT), type = TYPES.find((t) => t === v.type);
  if (!key || !label || !text || !type) return null;
  return { key, label, text, type, ...(typeof v.n === "number" && Number.isFinite(v.n) ? { n: v.n } : {}), ...(typeof v.u === "string" ? { u: v.u.slice(0, 80) } : {}), ...(v.data === true ? { data: true as const } : {}), ...(line(v.note, 300) ? { note: line(v.note, 300) } : {}) };
}
const words = (v: unknown): Record<string, string> => Object.fromEntries((isObj(v) ? Object.entries(v) : []).slice(0, MAX_FACTS).flatMap(([k, t]) => (line(t, MAX_FACT_TEXT) ? [[k.slice(0, 80), line(t, MAX_FACT_TEXT)]] : [])));
function pageOf(v: unknown): ComparePage | null {
  if (!isObj(v) || typeof v.id !== "string" || !ID.test(v.id) || typeof v.tabId !== "string" || typeof v.url !== "string" || v.url.length > 4000 || !isWebUrl(v.url)) return null;
  const facts = arr(v.facts, MAX_FACTS).map(factOf).filter((f) => f !== null), was = words(v.was);
  return {
    id: v.id, tabId: v.tabId.slice(0, 80), url: v.url, name: line(v.name, 120) || hostOf(v.url), site: line(v.site, 60) || hostOf(v.url), readAt: time(v.readAt), facts,
    ...(typeof v.kind === "string" && v.kind in KIND_WORDS ? { kind: v.kind as Kind } : {}), ...(typeof v.profile === "string" && ID.test(v.profile) ? { profile: v.profile } : {}), ...(Object.keys(was).length ? { was } : {}),
  };
}
/** A place the person pointed at, held to the same rules as a live card's. */
export const findIn = (find: unknown): CardPart["find"] | undefined =>
  cardOf({ schema: SITE_CARD_SCHEMA, id: "x", name: "x", match: { host: "x.example" }, at: 0, parts: [{ id: "x", label: "", as: "text", find }] })?.parts[0]?.find;
function cellOf(v: unknown): OwnCell | null {
  if (!isObj(v)) return null;
  const note = line(v.note, MAX_NOTE), find = v.find ? findIn(v.find) : undefined, text = line(v.text, MAX_FACT_TEXT);
  return find ? { find, ...(text ? { text } : {}) } : note ? { note } : null;
}
function comparisonOf(v: unknown): Comparison | null {
  if (!isObj(v) || typeof v.id !== "string" || !ID.test(v.id)) return null;
  const pages = arr(v.pages, MAX_PAGES).map(pageOf).filter((p) => p !== null);
  if (!pages.length || new Set(pages.map((p) => p.id)).size !== pages.length) return null;
  const own = arr(v.own, MAX_OWN_ROWS).flatMap((r): OwnRow[] => {
    if (!isObj(r) || typeof r.id !== "string" || !ID.test(r.id) || !line(r.name, MAX_ROW_NAME)) return [];
    const cells: Record<string, OwnCell> = {};
    for (const p of pages) { const c = isObj(r.cells) ? cellOf(r.cells[p.id]) : null; if (c) cells[p.id] = c; }
    return [{ id: r.id, name: line(r.name, MAX_ROW_NAME), cells }];
  });
  const keys = (x: unknown) => [...new Set(arr(x, 200).filter((k): k is string => typeof k === "string" && !!k && k.length <= 90))];
  return { id: v.id, at: time(v.at), used: time(v.used), pages, top: keys(v.top), hidden: keys(v.hidden), own };
}
export function parseComparisons(raw: unknown): Comparisons {
  if (!isObj(raw)) return NO_COMPARISONS;
  const seen = new Set<string>(), items = arr(raw.items, 50).map(comparisonOf).filter((c) => c !== null && !seen.has(c.id) && !!seen.add(c.id)) as Comparison[];
  return { v: 1, items: items.slice(0, MAX_COMPARISONS) };
}
/** Hold the list to its limits: the ones used longest ago go first. */
export function bounded(s: Comparisons): Comparisons {
  let items = [...s.items].sort((a, b) => b.used - a.used).slice(0, MAX_COMPARISONS);
  while (items.length > 1 && JSON.stringify(items).length > MAX_STORED) items = items.slice(0, -1);
  return { v: 1, items };
}

// ---------------------------------------------------------------- changing one

export const editIn = (s: Comparisons, id: string, fn: (c: Comparison) => Comparison | null): Comparisons => {
  const c = s.items.find((x) => x.id === id), next = c && fn(c);
  if (!c || next === c) return s;
  return { v: 1, items: next ? s.items.map((x) => (x.id === id ? next : x)) : s.items.filter((x) => x.id !== id) };
};
export const ownKey = (rowId: string): string => `own:${rowId}`;

export function withPages(c: Comparison, pages: readonly ComparePage[]): Comparison {
  const fresh = pages.filter((p) => !c.pages.some((x) => samePlace(x.url, p.url) && x.profile === p.profile));
  return { ...c, pages: [...c.pages, ...fresh].slice(0, MAX_PAGES) };
}
export const withoutPage = (c: Comparison, pageId: string): Comparison => ({
  ...c, pages: c.pages.filter((p) => p.id !== pageId),
  own: c.own.map((r) => { const { [pageId]: _gone, ...cells } = r.cells; return { ...r, cells }; }),
});
export const hideRow = (c: Comparison, key: string): Comparison =>
  key.startsWith("own:") ? { ...c, own: c.own.filter((r) => ownKey(r.id) !== key), top: c.top.filter((k) => k !== key) }
    : { ...c, hidden: [...c.hidden.filter((k) => k !== key), key], top: c.top.filter((k) => k !== key) };
export const showRows = (c: Comparison): Comparison => ({ ...c, hidden: [] });
export const addOwnRow = (c: Comparison, id: string, name: string): Comparison => {
  const n = line(name, MAX_ROW_NAME);
  return !n || c.own.length >= MAX_OWN_ROWS ? c : { ...c, own: [...c.own, { id, name: n, cells: {} }], top: [ownKey(id), ...c.top] };
};
export const setOwnCell = (c: Comparison, rowId: string, pageId: string, cell: OwnCell | null): Comparison => ({
  ...c, own: c.own.map((r) => {
    if (r.id !== rowId) return r;
    const { [pageId]: _was, ...cells } = r.cells, kept = cell && cellOf(cell);
    return { ...r, cells: kept ? { ...cells, [pageId]: kept } : cells };
  }),
});
/** Put a row before another in the rows on top, as they are shown now; what stood above it is held in place with it. */
export function moveRow(c: Comparison, shown: readonly string[], key: string, to: number): Comparison {
  const from = shown.indexOf(key), rest = shown.filter((k) => k !== key), at = Math.max(0, Math.min(to, rest.length));
  if (from === at) return c;
  const next = [...rest.slice(0, at), key, ...rest.slice(at)];
  // Everything down to the lower of the two places was put in order by hand; below that, Mini's own order holds.
  const held = shown.reduce((n, k, i) => (c.top.includes(k) ? i + 1 : n), 0);
  return { ...c, top: next.slice(0, Math.max(at + 1, from < 0 ? held + 1 : from + 1, held)) };
}

/**
 * Take a new reading of a page. A value that differs from the one shown before is marked with what it was. A page that answers with
 * nothing at all (a sign-in, a check for robots, an error page) says nothing about the thing, so what it said before stays.
 */
export function takeReading(p: ComparePage, read: PageFacts, now: number): ComparePage {
  if (!read.facts.length && p.facts.length) return p;
  const facts = read.facts.map(({ at: _at, words: _words, ...f }): KeptFact => f), was: Record<string, string> = { ...p.was };
  for (const old of p.facts) {
    const next = facts.find((f) => f.key === old.key);
    if (next ? !sameValue(old, next) : p.readAt > 0) was[old.key] ??= old.text;
  }
  for (const f of facts) { const w = was[f.key]; if (w !== undefined && sameValue(f, { type: f.type, text: w }) || w === f.text) delete was[f.key]; }
  const { was: _was, kind: _kind, ...rest } = p;
  return { ...rest, name: read.name || p.name, site: read.site || p.site, ...(read.kind ?? p.kind ? { kind: read.kind ?? p.kind } : {}), facts, readAt: now, ...(Object.keys(was).length ? { was } : {}) };
}
/** Take what the parts the person pointed at on a page say now, by row. A part that is gone keeps what it said. */
export function takePicked(c: Comparison, pageId: string, said: Readonly<Record<string, string>>): Comparison {
  const was: Record<string, string> = { ...c.pages.find((p) => p.id === pageId)?.was };
  let changed = false;
  const own = c.own.map((r) => {
    const at = r.cells[pageId], now = line(said[r.id], MAX_FACT_TEXT), k = ownKey(r.id);
    if (!at?.find || !now || now === at.text) return r;
    changed = true;
    if (at.text) was[k] ??= at.text;
    if (was[k] === now) delete was[k];
    return { ...r, cells: { ...r.cells, [pageId]: { ...at, text: now } } };
  });
  if (!changed) return c;
  return { ...c, own, pages: c.pages.map((p) => { if (p.id !== pageId) return p; const { was: _was, ...rest } = p; return { ...rest, ...(Object.keys(was).length ? { was } : {}) }; }) };
}
/** Whether two readings say the same, so nothing has to be written. */
export const sameReading = (a: ComparePage, b: ComparePage): boolean => JSON.stringify({ ...a, readAt: 0 }) === JSON.stringify({ ...b, readAt: 0 });

// ---------------------------------------------------------------- the table

export const NOT_STATED = "Not stated";
export interface Cell { pageId: string; text: string; stated: boolean; was?: string; mark?: "lowest" | "highest"; note?: string; data?: true; own?: OwnCell }
export interface Row { key: string; label: string; cells: Cell[]; own?: OwnRow }
export interface Sheet {
  /** Rows where the pages differ, and the ones the person moved or wrote. */
  main: Row[];
  /** Rows every page states alike. */
  same: Row[];
  /** Rows only one page states. */
  one: Row[];
  hidden: number;
}

/** "lowest" and "highest", only among plain numbers that count the same thing in the same unit. No page is ever called better. */
function marks(facts: readonly (KeptFact | undefined)[], key: string): ("lowest" | "highest" | undefined)[] {
  const said = facts.filter((f) => f !== undefined), first = said[0], none = facts.map(() => undefined);
  if (said.length < 2 || !first || !["price", "number", "rating"].includes(first.type)) return none;
  if (said.some((f) => f.n === undefined || f.type !== first.type || f.u !== first.u)) return none;
  if (!first.u && !COUNTS.has(key)) return none;
  const all = said.map((f) => f.n ?? 0), lo = Math.min(...all), hi = Math.max(...all);
  return lo === hi ? none : facts.map((f) => (f?.n === lo ? "lowest" : f?.n === hi ? "highest" : undefined));
}

/** Line the pages up: one row per fact, what differs first. */
export function sheetOf(c: Comparison): Sheet {
  const keys = new Map<string, { label: string; first: number }>();
  let i = 0;
  for (const p of c.pages) for (const f of p.facts) if (!keys.has(f.key)) keys.set(f.key, { label: f.label, first: i++ });
  const rows = new Map<string, Row>(), said = new Map<string, number>(), alike = new Map<string, boolean>();
  for (const [key, { label }] of keys) {
    const facts = c.pages.map((p) => p.facts.find((f) => f.key === key)), m = marks(facts, key);
    const stated = facts.filter((f) => f !== undefined), first = stated[0];
    said.set(key, stated.length);
    alike.set(key, stated.length === c.pages.length && !!first && stated.every((f) => sameValue(first, f)));
    rows.set(key, { key, label, cells: c.pages.map((p, n): Cell => {
      const f = facts[n], was = p.was?.[key], mark = m[n];
      return { pageId: p.id, text: f?.text ?? NOT_STATED, stated: !!f, ...(was ? { was } : {}), ...(mark ? { mark } : {}), ...(f?.note ? { note: f.note } : {}), ...(f?.data ? { data: true as const } : {}) };
    }) });
  }
  for (const r of c.own) {
    rows.set(ownKey(r.id), { key: ownKey(r.id), label: r.name, own: r, cells: c.pages.map((p): Cell => {
      const own = r.cells[p.id], text = own?.find ? own.text ?? "" : own?.note ?? "", was = own?.find ? p.was?.[ownKey(r.id)] : undefined;
      return { pageId: p.id, text, stated: !!text, ...(was ? { was } : {}), ...(own ? { own } : {}) };
    }) });
  }
  const hidden = new Set(c.hidden), top = c.top.filter((k) => rows.has(k) && !hidden.has(k)), placed = new Set(top);
  const rest = [...rows.values()].filter((r) => !placed.has(r.key) && !hidden.has(r.key));
  const order = (a: Row, b: Row) => rankOf(a.key) - rankOf(b.key) || (said.get(b.key) ?? 0) - (said.get(a.key) ?? 0) || (keys.get(a.key)?.first ?? 0) - (keys.get(b.key)?.first ?? 0);
  const changed = (r: Row) => r.cells.some((x) => x.was);
  const single = c.pages.length > 1 ? rest.filter((r) => !r.own && !alike.get(r.key) && (said.get(r.key) ?? 0) < 2 && !changed(r)).sort(order) : [];
  const same = c.pages.length > 1 ? rest.filter((r) => !r.own && alike.get(r.key) && !changed(r)).sort(order) : [];
  const folded = new Set([...single, ...same].map((r) => r.key));
  const main = [...top.flatMap((k) => rows.get(k) ?? []), ...rest.filter((r) => !folded.has(r.key)).sort((a, b) => Number(!!b.own) - Number(!!a.own) || order(a, b))];
  return { main, same, one: single, hidden: c.hidden.filter((k) => rows.has(k)).length };
}

const KIND_WORDS: Record<Kind, readonly [one: string, many: string]> = {
  product: ["Product", "products"], stay: ["Place to stay", "places to stay"], home: ["Home", "homes"], job: ["Job", "jobs"], recipe: ["Recipe", "recipes"], event: ["Event", "events"],
  book: ["Book", "books"], app: ["App", "apps"], course: ["Course", "courses"], film: ["Film", "films"], food: ["Place to eat", "places to eat"],
};
export const kindWord = (k: Kind | undefined): string => (k ? KIND_WORDS[k][0] : "");
/** What a comparison is called: how many of what. It never holds a page's own words, because tab titles are read by other apps. */
export function comparisonTitle(pages: readonly { kind?: Kind }[]): string {
  const n = pages.length, kind = pages[0]?.kind, one = kind && pages.every((p) => p.kind === kind) ? KIND_WORDS[kind][1] : "pages";
  return n < 2 ? "Compare pages" : `Compare ${n} ${one}`;
}

// ---------------------------------------------------------------- which tabs to offer first

export interface Pickable { id: string; url: string; kind?: Kind }
/** Tabs that look alike. `sure`: the same kind of thing, or pages of one site at the same kind of address. */
export interface Alike { ids: string[]; sure: boolean; kind?: Kind; host?: string }
/** The open tabs in groups that look alike: the same kind of thing, else the same site. The likeliest first, the rest at the end. */
export function alikeTabs(tabs: readonly Pickable[]): Alike[] {
  const left = [...tabs], out: Alike[] = [];
  const take = (nameOf: (t: Pickable) => string | null, of: (t: Pickable) => Omit<Alike, "ids">) => {
    const by = new Map<string, Pickable[]>();
    for (const t of left) { const k = nameOf(t); if (k) by.set(k, [...(by.get(k) ?? []), t]); }
    for (const g of [...by.values()].sort((a, b) => b.length - a.length)) if (g.length >= MIN_PAGES && g[0]) { out.push({ ids: g.map((t) => t.id), ...of(g[0]) }); for (const t of g) left.splice(left.indexOf(t), 1); }
  };
  take((t) => t.kind ?? null, (t) => ({ sure: true, ...(t.kind ? { kind: t.kind } : {}) }));
  take((t) => { const like = similarPath(t.url); return like && `${hostOf(t.url)}${like}`; }, (t) => ({ sure: true, host: hostOf(t.url) }));
  take((t) => hostOf(t.url) || null, (t) => ({ sure: false, host: hostOf(t.url) }));
  if (left.length) out.push({ ids: left.map((t) => t.id), sure: false });
  return out;
}
/** The tabs ticked from the start: the likely group the person came from, or the only likely one. Otherwise only where they came from. */
export function obviousPicks(groups: readonly Alike[], from?: string): string[] {
  const sure = groups.filter((g) => g.sure), mine = from ? groups.find((g) => g.ids.includes(from)) : undefined;
  const g = mine ? (mine.sure ? mine : undefined) : sure.length === 1 ? sure[0] : undefined;
  return g && g.ids.length <= MAX_PAGES ? g.ids : mine && from ? [from] : [];
}

// ---------------------------------------------------------------- taking it along

const flat = (c: Cell): string => (c.stated ? c.text : c.own || c.text === "" ? "" : NOT_STATED);
/** Text inside a Markdown table: nothing a page wrote may end the cell, start a link or become a picture. */
const md = (s: string): string => s.replace(/\s+/g, " ").replace(/[\\`*_[\]<>|~#!]/g, (x) => `\\${x}`).trim();
const mdLink = (url: string): string => `[${md(hostOf(url) || "Link")}](${url.replace(/[()<>\s|\\]/g, (x) => `%${x.charCodeAt(0).toString(16).padStart(2, "0")}`)})`;
/** One cell for a spreadsheet: one line, and never a formula, which a page could have written to run there. */
const cell = (s: string): string => { const t = s.replace(/\s+/g, " ").trim(); return /^[=+@]/.test(t) || /^-(?!\d[\d.,]*$)/.test(t) ? `'${t}` : t; };
const inOrder = (s: Sheet): Row[] => [...s.main, ...s.same, ...s.one];

export function asMarkdown(c: Comparison): string {
  const row = (xs: readonly string[]) => `| ${xs.join(" | ")} |`;
  return [
    row(["", ...c.pages.map((p) => md(p.name))]), row(["---", ...c.pages.map(() => "---")]), row(["Page", ...c.pages.map((p) => mdLink(p.url))]),
    ...inOrder(sheetOf(c)).map((r) => row([md(r.label) + (r.own ? " (my note)" : ""), ...r.cells.map((x) => md(flat(x)))])),
  ].join("\n");
}
export function asTabbed(c: Comparison): string {
  return [["", ...c.pages.map((p) => cell(p.name))], ["Page", ...c.pages.map((p) => p.url)], ...inOrder(sheetOf(c)).map((r) => [cell(r.label), ...r.cells.map((x) => cell(flat(x)))])].map((r) => r.join("\t")).join("\n");
}
/** The same rows as they are, for an app that takes a table: every cell is text there, and none is run. `addressOf`: how a page's address goes along. */
export function asCells(c: Comparison, addressOf: (url: string) => string): { columns: string[]; rows: string[][] } {
  const plain = (s: string): string => s.replace(/\s+/g, " ").trim();
  return { columns: ["", ...c.pages.map((p) => plain(p.name))], rows: [["Page", ...c.pages.map((p) => addressOf(p.url))], ...inOrder(sheetOf(c)).map((r) => [plain(r.label), ...r.cells.map((x) => plain(flat(x)))])] };
}
