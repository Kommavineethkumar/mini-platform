// `kept.items` v1 (docs/INTEGRATION.md "kept.items", developer/kept-items.md): how an app lists the things it keeps so
// Notes can show them, without Notes ever storing them. It is an ACTION-based interface, not a frame link: a provider
// answers two read-only worker actions, `<ns>.kept.list.v1` and `<ns>.kept.about.v1`, headlessly, and the consumer calls
// them through the dispatcher (`actions.invoke`), so the provider's own rules apply and nothing needs a frame open.
//
//   // the consumer (Notes)
//   const providers = findKeptProviders(await mini.cap("actions.invoke", "list", {}), { exclude: mini.app.id });
//   const out = await mini.invoke(providers[0].about!, { subject: { kind: "page", url, title } }, { waitMs: 0 });
//   const about = out.status === "ok" ? parseKeptAbout(out.output) : null;   // never throws; null = nonsense
//
//   // a provider's worker
//   const subject = parseKeptSubject(input?.subject);                          // null: answer `{ sections: [] }`
//
// Everything here is pure (no SDK, no DOM, no `URL`), so a worker, a view, the shell and the tests share one copy. The
// parsers are the boundary (INTEGRATION rule 4): they never throw, keep only what the spec names, drop what cannot be
// trusted, cut what can be cut, and cap every count. See `KEPT_LIMITS` for the numbers and each parser for the rules.
//
// 1.1 adds one OPTIONAL read-only action, `<ns>.kept.item.v1` (feature `item`): one row's fuller plain text and a few
// labelled facts, asked for when a person opens that row in Notes or quotes it in a note. A 1.0 provider simply has none.
//
// 1.2 adds two OPTIONAL things; a side that does not know them answers and reads as it always did.
// - A row a search found may carry `match`: the words around what was looked for, when the row's own title and snippet do not
//   show them (keptMatch.ts has the helpers).
// - An about call may name the place itself (`source`, a `sourceKey`: source.ts, docs/design/sources.md), so a provider can
//   answer "what was made from this": boards with a card from the page, chats whose answer rests on the PDF. Those sections
//   say `uses`.
import * as MINI from "@mini/types/appIds";
import { isRecord } from "./protocol";
import { sourceKey, sourceUrl } from "./source";

export { keptAround, keptHasAll, keptMatchIn, keptQueryWords } from "./keptMatch";

export const KEPT_INTERFACE = "kept.items";
export const KEPT_VERSION = "1.2.0";
export const KEPT_RANGE = "^1.0.0";
/** The action ids a provider answers, by convention: its own action namespace, then these. */
export const KEPT_LIST_SUFFIX = ".kept.list.v1";
export const KEPT_ABOUT_SUFFIX = ".kept.about.v1";
/** 1.1, optional: one item in full. */
export const KEPT_ITEM_SUFFIX = ".kept.item.v1";

export const KEPT_LIMITS = {
  // a source
  sourceId: 32, sourceLabel: 40, iconName: 40, sources: 16,
  // an item
  itemId: 128, title: 200, snippet: 300, match: 300, badge: 24, scope: 60, view: 64, openParamsBytes: 1024, openParamsDepth: 8,
  // a list answer
  listItems: 100, listDefault: 50, cursor: 512,
  // an about answer
  sections: 16, sectionId: 32, sectionLabel: 60, sectionItems: 50, aboutDefault: 5,
  // a subject
  subjectUrl: 2048, subjectPath: 1024, subjectChatId: 200, subjectTitle: 200,
  // a list input
  query: 200,
  // an item answer (1.1)
  itemText: 4000, facts: 8, factLabel: 40, factValue: 200,
} as const;

// ---------------------------------------------------------------- shapes

export interface KeptSource {
  /** `[a-z0-9-]{1,32}`, e.g. "memory", "skills", "bookmarks". */
  id: string;
  /** At most 40 characters, sentence case, plural: "Memory", "Bookmarks". */
  label: string;
  /** A name from ui/kit/src/icons.ts. */
  icon?: string;
  /** Items in this source in the current workspace or scope. */
  count?: number;
  /** True when only the person can ever read it (Agent memory). */
  private?: boolean;
}

export interface KeptOpen {
  /** A view of the PROVIDER's own app. */
  view: string;
  /** The params that view already takes; at most 1 KB of JSON. */
  params?: Record<string, unknown>;
}

export interface KeptItem {
  /** At most 128 characters, stable, the provider's own id. */
  id: string;
  /** A `KeptSource` id. */
  source: string;
  /** Plain text, one line, at most 200 characters. */
  title: string;
  snippet?: string;
  /** 1.2, only in the answer to a `query`: the line where its words stand, when title and snippet do not show it. At most 300 characters. */
  match?: string;
  badge?: string;
  scope?: string;
  /** Milliseconds since the epoch. */
  updatedAt?: number;
  pinned?: boolean;
  open: KeptOpen;
}

export interface KeptList {
  /** All of the app's sources, even when `source` filtered the items. */
  sources: KeptSource[];
  items: KeptItem[];
  /** How many match in all ("and N more"). */
  total?: number;
  /** Opaque; absent when there is no more. */
  nextCursor?: string;
}

export interface KeptSection {
  id: string;
  label: string;
  total: number;
  items: KeptItem[];
  /** 1.2: these were made from the place asked about (`KeptAboutInput.source`), rather than kept beside it. */
  uses?: true;
}

export interface KeptAbout {
  /** Only non-empty sections. */
  sections: KeptSection[];
  /** 1.2: the provider stopped before it had looked through everything, so there may be more. */
  partial?: true;
}

export type KeptSubject =
  | { kind: "page"; url: string; title?: string }
  | { kind: "chat"; chatId: string; title?: string }
  | { kind: "document"; path: string; title?: string };

/** One labelled fact about an item, as plain text: "Applies to" / "This project". */
export interface KeptFact {
  /** At most 40 characters. */
  label: string;
  /** At most 200 characters. */
  value: string;
}

/** A `<ns>.kept.item.v1` answer: the row again, its fuller text and a few facts; `item: null` when there is no such row for this caller. */
export interface KeptDetail {
  item: KeptItem | null;
  /**
   * Plain text, line breaks kept, at most 4000 characters: what the title and snippet had to cut. For a passage (a row whose
   * `open.params` has a `quote`) it is the passage's own words and nothing else, because Notes puts them in a note as a quote; the
   * person's remark on it is a fact.
   */
  text?: string;
  /** At most 8. */
  facts?: KeptFact[];
}

export interface KeptListInput { source?: string; query?: string; limit?: number; cursor?: string }
export interface KeptItemInput { source: string; id: string }
export interface KeptAboutInput {
  subject: KeptSubject;
  limit?: number;
  /** 1.2: the place as a `sourceKey` (`keptSourceOf`). With it, a provider also answers what was made from that place. */
  source?: string;
}

/** The action map a provider declares (for `mini.typed<KeptActions<"agent">>()` and worker typing). */
export type KeptActions<NS extends string> = {
  [K in `${NS}.kept.list.v1`]: { input: KeptListInput; output: KeptList };
} & {
  [K in `${NS}.kept.about.v1`]: { input: KeptAboutInput; output: KeptAbout };
};

/** The optional third action (feature `item`, 1.1), for a provider that answers it. */
export type KeptItemActions<NS extends string> = {
  [K in `${NS}.kept.item.v1`]: { input: KeptItemInput; output: KeptDetail };
};

// ---------------------------------------------------------------- text

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const CONTROL_G = /[\u0000-\u001f\u007f-\u009f]+/g;
/** Characters that change how the text around them reads (bidi overrides and isolates, zero-width marks, BOM). */
const INVISIBLE_G = /[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
/**
 * The two joiners (U+200C, U+200D) are part of how Persian, Hindi and many more are spelled, and hold an emoji of several together:
 * one stays behind a letter of such a script or an emoji. Alone, in a row or in Latin letters it shows nothing and goes.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: ASCII as a whole
const JOINER_G = /([^\u0000-\u007f\s\u200c\u200d][\u200c\u200d])|[\u200c\u200d]/g;
const seen = (s: string): string => s.replace(INVISIBLE_G, "").replace(JOINER_G, (_, stays?: string) => stays ?? "");
const SOURCE_ID = /^[a-z0-9-]{1,32}$/;
const ICON_NAME = /^[a-z0-9-]{1,40}$/;
const VIEW_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Own data properties only: a key on the prototype (`__proto__`, `constructor`, `toString`) is never read. */
function own(o: Record<string, unknown>, k: string): unknown {
  return Object.hasOwn(o, k) ? o[k] : undefined;
}

/** A plain object: `{}` or `Object.create(null)`, never an array, a class instance, a Map or a Date. */
function plain(v: unknown): v is Record<string, unknown> {
  if (!isRecord(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

/** Cut to `max` UTF-16 units without leaving half of a surrogate pair. */
function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const c = s.charCodeAt(max - 1);
  return s.slice(0, c >= 0xd800 && c <= 0xdbff ? max - 1 : max).trimEnd();
}

/**
 * One line of plain text: control characters and line breaks become spaces, invisible direction marks are removed,
 * runs of white space become one space, and the result is cut to `max`. Not a string, or nothing left: null.
 * Markup is not removed: it is text, and whoever draws it draws it as text.
 */
export function keptLine(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  // A string far over the limit is cut before it is scanned, so a megabyte of text costs no more than its first part.
  const head = v.length > max * 4 + 64 ? v.slice(0, max * 4 + 64) : v;
  const s = seen(head).replace(CONTROL_G, " ").replace(/\s+/g, " ").trim();
  const out = cut(s, max);
  return out ? out : null;
}

/** An id that must arrive as it is: a string of 1..max characters with no control characters. Never cut. */
function exactId(v: unknown, max: number): string | null {
  return typeof v === "string" && v.length > 0 && v.length <= max && !CONTROL.test(v) && v.trim() === v ? v : null;
}

const count = (v: unknown): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
/** A time a person could mean: 0 up to the year 9999. */
const time = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 253_402_300_799_999 ? Math.floor(v) : undefined);

// ---------------------------------------------------------------- open params

const BAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** UTF-8 bytes of `s` (a lone surrogate counts as the three bytes of U+FFFD, as `TextEncoder` writes it). */
function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

/**
 * `params` as JSON of at most `maxBytes` UTF-8 bytes, or null. Only plain JSON values: plain objects, arrays, strings,
 * finite numbers, booleans and null, at most `KEPT_LIMITS.openParamsDepth` deep, with no `__proto__`, `constructor` or
 * `prototype` key. The walk stops as soon as the budget is spent, so a huge or deeply nested value costs little.
 */
export function boundedJson(value: unknown, maxBytes: number, maxDepth: number = KEPT_LIMITS.openParamsDepth): string | null {
  let left = maxBytes;
  /** Take `n` bytes from the budget: `out`, or null when it is spent. */
  const spend = (n: number, out: string): string | null => {
    left -= n;
    return left < 0 ? null : out;
  };
  const enc = (s: string): string | null => {
    if (s.length > left) return null; // every character is at least one byte
    const j = JSON.stringify(s);
    return spend(utf8Length(j), j);
  };
  const walk = (v: unknown, depth: number): string | null => {
    if (left < 0) return null;
    if (v === null) return spend(4, "null");
    if (typeof v === "boolean") return spend(v ? 4 : 5, String(v));
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return null;
      const s = JSON.stringify(v);
      return spend(s.length, s);
    }
    if (typeof v === "string") return enc(v);
    if (depth >= maxDepth) return null;
    if (Array.isArray(v)) {
      if (Object.getPrototypeOf(v) !== Array.prototype || v.length > maxBytes) return null;
      left -= 2;
      const parts: string[] = [];
      for (let i = 0; i < v.length; i++) {
        if (!Object.hasOwn(v, i)) return null; // a hole is not JSON
        const p = walk(v[i], depth + 1);
        if (p === null) return null;
        parts.push(p);
        if (i) left -= 1;
      }
      return left < 0 ? null : `[${parts.join(",")}]`;
    }
    if (!plain(v)) return null;
    left -= 2;
    const parts: string[] = [];
    for (const k of Object.keys(v)) {
      if (BAD_KEYS.has(k)) return null;
      const d = Object.getOwnPropertyDescriptor(v, k);
      if (!d || !("value" in d)) return null; // a getter is not data
      const key = enc(k);
      if (key === null) return null;
      const p = walk(d.value, depth + 1);
      if (p === null) return null;
      left -= 1 + (parts.length ? 1 : 0);
      parts.push(`${key}:${p}`);
    }
    return left < 0 ? null : `{${parts.join(",")}}`;
  };
  try {
    return walk(value, 0);
  } catch {
    return null;
  }
}

/** Where a row opens, or null: a view id the provider's app could have, and params as at most 1 KB of plain JSON. */
export function parseKeptOpen(raw: unknown): KeptOpen | null {
  if (!plain(raw)) return null;
  const view = own(raw, "view");
  if (typeof view !== "string" || !VIEW_ID.test(view)) return null;
  const params = own(raw, "params");
  if (params === undefined || params === null) return { view };
  if (!plain(params)) return null;
  const json = boundedJson(params, KEPT_LIMITS.openParamsBytes);
  if (json === null) return null;
  // A fresh copy: nothing the provider handed over (a prototype, a getter, a shared reference) reaches the caller.
  return { view, params: JSON.parse(json) as Record<string, unknown> };
}

// ---------------------------------------------------------------- sources and items

/**
 * A source, or null when it cannot be used. Dropped: an `id` that is not `[a-z0-9-]{1,32}`, a `label` that is not
 * text. Cut: `label` to 40. Left out: an `icon` that is not a plain icon name, a `count` that is not a whole number
 * from 0. `private` is true for anything but absent or `false`: a lock shown by mistake costs nothing, a lock missing
 * by mistake misleads.
 */
export function parseKeptSource(raw: unknown): KeptSource | null {
  try {
    if (!plain(raw)) return null;
    const id = own(raw, "id");
    if (typeof id !== "string" || !SOURCE_ID.test(id)) return null;
    const label = keptLine(own(raw, "label"), KEPT_LIMITS.sourceLabel);
    if (!label) return null;
    const out: KeptSource = { id, label };
    const icon = own(raw, "icon");
    if (typeof icon === "string" && ICON_NAME.test(icon)) out.icon = icon;
    const n = count(own(raw, "count"));
    if (n !== undefined) out.count = n;
    const p = own(raw, "private");
    if (p !== undefined && p !== false) out.private = true;
    return out;
  } catch {
    return null;
  }
}

/**
 * An item, or null when it cannot be used. Dropped: an `id` that is not 1..128 characters without control characters
 * or surrounding spaces (an id cut short would name another thing), a `source` that is not a source id (or, when
 * `sources` is given, not one of them), a `title` that is not text, an `open` that `parseKeptOpen` refuses (no view,
 * params that are not plain JSON or over 1 KB: cutting them would open the wrong thing). Cut to one line: `title`
 * (200), `snippet` (300), `match` (300), `badge` (24), `scope` (60). Left out: optional fields of the wrong type, an `updatedAt` that
 * is not a time, a `pinned` that is not `true`. Unknown fields are not copied.
 */
export function parseKeptItem(raw: unknown, sources?: ReadonlySet<string>): KeptItem | null {
  try {
    if (!plain(raw)) return null;
    const id = exactId(own(raw, "id"), KEPT_LIMITS.itemId);
    if (!id) return null;
    const source = own(raw, "source");
    if (typeof source !== "string" || !SOURCE_ID.test(source) || (sources && !sources.has(source))) return null;
    const title = keptLine(own(raw, "title"), KEPT_LIMITS.title);
    if (!title) return null;
    const open = parseKeptOpen(own(raw, "open"));
    if (!open) return null;
    const out: KeptItem = { id, source, title, open };
    const snippet = keptLine(own(raw, "snippet"), KEPT_LIMITS.snippet);
    if (snippet) out.snippet = snippet;
    const match = keptLine(own(raw, "match"), KEPT_LIMITS.match);
    if (match) out.match = match;
    const badge = keptLine(own(raw, "badge"), KEPT_LIMITS.badge);
    if (badge) out.badge = badge;
    const scope = keptLine(own(raw, "scope"), KEPT_LIMITS.scope);
    if (scope) out.scope = scope;
    const at = time(own(raw, "updatedAt"));
    if (at !== undefined) out.updatedAt = at;
    if (own(raw, "pinned") === true) out.pinned = true;
    return out;
  } catch {
    return null;
  }
}

/** At most `max` usable entries of `raw` (an array), each parsed, duplicates by `key` dropped (the first wins). */
function many<T>(raw: unknown, max: number, parse: (v: unknown) => T | null, key: (t: T) => string): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  const seen = new Set<string>();
  // Only so many entries are even looked at: an answer of a million rows costs no more than one of a few hundred.
  const look = Math.min(raw.length, max * 4);
  for (let i = 0; i < look && out.length < max; i++) {
    const t = parse(raw[i]);
    if (!t) continue;
    const k = key(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

// ---------------------------------------------------------------- answers

/**
 * A `<ns>.kept.list.v1` answer, or null when it is not one (not a plain object, or `sources`/`items` not arrays).
 * `sources`: at most 16, bad ones dropped, a repeated id dropped. `items`: at most `max` (100, or fewer when the
 * caller asked for fewer), only items whose `source` is one of the kept sources, a repeated source and id dropped.
 * `total`: a whole number, never fewer than the items kept; left out otherwise. `nextCursor`: 1..512 characters
 * without control characters; left out otherwise. Never throws.
 */
export function parseKeptList(raw: unknown, max: number = KEPT_LIMITS.listItems): KeptList | null {
  try {
    if (!plain(raw)) return null;
    const rs = own(raw, "sources");
    const ri = own(raw, "items");
    if (!Array.isArray(rs) || !Array.isArray(ri)) return null;
    const sources = many(rs, KEPT_LIMITS.sources, parseKeptSource, (s) => s.id);
    const ids = new Set(sources.map((s) => s.id));
    const limit = Math.max(0, Math.min(KEPT_LIMITS.listItems, Math.floor(max) || 0));
    const items = many(ri, limit, (v) => parseKeptItem(v, ids), (i) => `${i.source}\n${i.id}`);
    const out: KeptList = { sources, items };
    const total = count(own(raw, "total"));
    if (total !== undefined) out.total = Math.max(total, items.length);
    const cursor = exactId(own(raw, "nextCursor"), KEPT_LIMITS.cursor);
    if (cursor) out.nextCursor = cursor;
    return out;
  } catch {
    return null;
  }
}

function parseSection(raw: unknown, perSection: number): KeptSection | null {
  if (!plain(raw)) return null;
  const id = own(raw, "id");
  if (typeof id !== "string" || !SOURCE_ID.test(id)) return null;
  const label = keptLine(own(raw, "label"), KEPT_LIMITS.sectionLabel);
  if (!label) return null;
  const items = many(own(raw, "items"), perSection, (v) => parseKeptItem(v), (i) => `${i.source}\n${i.id}`);
  if (!items.length) return null;
  return { id, label, total: Math.max(count(own(raw, "total")) ?? 0, items.length), items, ...(own(raw, "uses") === true ? { uses: true as const } : {}) };
}

/**
 * A `<ns>.kept.about.v1` answer, or null when it is not one (not a plain object, or `sections` not an array).
 * `sections`: at most 16; one is dropped when its `id` is not `[a-z0-9-]{1,32}`, its `label` is not text, or no item
 * in it is usable; a repeated id is dropped. Each keeps at most `perSection` items (50, or fewer when the caller asked
 * for fewer), parsed as in `parseKeptItem`. `total` is never fewer than the items kept. Never throws.
 */
export function parseKeptAbout(raw: unknown, perSection: number = KEPT_LIMITS.sectionItems): KeptAbout | null {
  try {
    if (!plain(raw)) return null;
    const rs = own(raw, "sections");
    if (!Array.isArray(rs)) return null;
    const limit = Math.max(0, Math.min(KEPT_LIMITS.sectionItems, Math.floor(perSection) || 0));
    return { sections: many(rs, KEPT_LIMITS.sections, (v) => parseSection(v, limit), (s) => s.id), ...(own(raw, "partial") === true ? { partial: true as const } : {}) };
  } catch {
    return null;
  }
}

/**
 * Several lines of plain text: control characters other than the line break become spaces, invisible direction marks
 * are removed, spaces within a line are folded, more than one empty line in a row becomes one, and the result is cut
 * to `max`. Not a string, or nothing left: null.
 */
export function keptText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const head = v.length > max * 4 + 64 ? v.slice(0, max * 4 + 64) : v;
  const lines = seen(head).replace(/\r\n?|[\u2028\u2029]/g, "\n").split("\n")
    .map((l) => l.replace(CONTROL_G, " ").replace(/\s+/g, " ").trim());
  const s = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const out = cut(s, max);
  return out ? out : null;
}

function parseFact(raw: unknown): KeptFact | null {
  if (!plain(raw)) return null;
  const label = keptLine(own(raw, "label"), KEPT_LIMITS.factLabel);
  const value = keptLine(own(raw, "value"), KEPT_LIMITS.factValue);
  return label && value ? { label, value } : null;
}

/**
 * A `<ns>.kept.item.v1` answer (1.1), or null when it is not one (not a plain object, or `item` neither an object nor
 * null). `item: null` is an answer: no such row for this caller. An `item` that `parseKeptItem` refuses, or whose
 * `source` or `id` is not the one asked for (when `asked` is given), is no row either: `item: null`. `text`: several
 * lines of plain text cut to 4000; left out when not text. `facts`: at most 8, each a label (40) and a value (200),
 * one line each; a fact missing either is dropped. Never throws.
 */
export function parseKeptDetail(raw: unknown, asked?: { source: string; id: string }): KeptDetail | null {
  try {
    if (!plain(raw)) return null;
    const ri = own(raw, "item");
    if (ri !== null && !plain(ri)) return null;
    const item = ri === null ? null : parseKeptItem(ri);
    if (!item || (asked && (item.source !== asked.source || item.id !== asked.id))) return { item: null };
    const out: KeptDetail = { item };
    const text = keptText(own(raw, "text"), KEPT_LIMITS.itemText);
    if (text) out.text = text;
    const facts = Array.isArray(own(raw, "facts")) ? (own(raw, "facts") as unknown[]).slice(0, KEPT_LIMITS.facts * 4).map(parseFact).filter((f): f is KeptFact => !!f).slice(0, KEPT_LIMITS.facts) : [];
    if (facts.length) out.facts = facts;
    return out;
  } catch {
    return null;
  }
}

/** The input of an item call as a provider reads it, or null: a source id and an item id as `parseKeptItem` takes them. */
export function parseKeptItemInput(raw: unknown): KeptItemInput | null {
  try {
    if (!plain(raw)) return null;
    const source = own(raw, "source");
    const id = exactId(own(raw, "id"), KEPT_LIMITS.itemId);
    return typeof source === "string" && SOURCE_ID.test(source) && id ? { source, id } : null;
  } catch {
    return null;
  }
}

/**
 * The subject of an about call, or null when it names nothing usable (the provider then answers `{ sections: [] }`).
 * `kind` must be page, chat or document, with its field: `url` an http(s) address of at most 2048 characters with no
 * white space or control characters, `chatId` 1..200 characters with neither, `path` 1..1024 characters with no
 * control characters. These are names and are never cut: one over the limit is refused. `title` is one line cut to
 * 200, and left out when it is not text. Other fields are ignored. Never throws.
 */
export function parseKeptSubject(raw: unknown): KeptSubject | null {
  try {
    if (!plain(raw)) return null;
    const kind = own(raw, "kind");
    const title = keptLine(own(raw, "title"), KEPT_LIMITS.subjectTitle);
    const t = title ? { title } : {};
    if (kind === "page") {
      const url = own(raw, "url");
      if (typeof url !== "string" || url.length > KEPT_LIMITS.subjectUrl || /\s/.test(url) || CONTROL.test(url)) return null;
      const authority = /^https?:\/\/([^/?#]*)/i.exec(url)?.[1];
      if (!authority || authority.includes("@")) return null;
      return { kind, url, ...t };
    }
    if (kind === "chat") {
      const chatId = exactId(own(raw, "chatId"), KEPT_LIMITS.subjectChatId);
      if (!chatId || /\s/.test(chatId)) return null;
      return { kind, chatId, ...t };
    }
    if (kind === "document") {
      const path = exactId(own(raw, "path"), KEPT_LIMITS.subjectPath);
      if (!path) return null;
      return { kind, path, ...t };
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- what was made from a place (1.2)

/** The page or PDF of a subject as a `sourceKey`, to ask what was made from it. Null for a chat, or an address no source keeps. For a view: it needs `URL`. */
export function keptSourceOf(s: KeptSubject): string | null {
  if (s.kind === "document") return sourceKey({ kind: "document", path: s.path });
  const url = s.kind === "page" ? sourceUrl(s.url) : null;
  return url ? sourceKey({ kind: "page", url }) : null;
}

/** A `sourceKey` of a page or PDF taken apart for comparing: what an about call's `source` asks for. */
export type KeptPlace = { kind: "page"; at: string; query: string } | { kind: "document"; path: string };

/** An address without what does not tell pages apart here: the scheme, `www.`, tracking fields and the order of the rest. */
function pageAt(url: unknown): { at: string; query: string } | null {
  const a = parseKeptAddress(url);
  return a ? { at: `${a.authority.replace(/^www\./, "")}${a.path}`, query: a.query } : null;
}

/** The `source` of an about call as a provider reads it, or null when it names no page or PDF. Never throws. */
export function parseKeptPlace(raw: unknown): KeptPlace | null {
  if (typeof raw !== "string") return null;
  if (raw.startsWith("page:")) {
    const page = pageAt(`https://${raw.slice(5)}`);
    return page ? { kind: "page", ...page } : null;
  }
  const path = raw.startsWith("document:") ? exactId(raw.slice(9), KEPT_LIMITS.subjectPath) : null;
  return path ? { kind: "document", path } : null;
}

/**
 * Whether a source an app stored (a `SourceRef`, or anything that says `kind` and `url` or `path`) is `place`. Pages compare as
 * everywhere in `kept.items` (`sameKeptPage`), whatever their scheme and `www.`; a PDF by its whole path, any of its pages.
 * No `URL`, so a worker can ask. Never throws.
 */
export function atKeptPlace(stored: unknown, place: KeptPlace): boolean {
  if (!isRecord(stored) || stored.kind !== place.kind) return false;
  if (place.kind === "document") return stored.path === place.path;
  const page = pageAt(stored.url);
  return !!page && page.at === place.at && (!page.query || !place.query || page.query === place.query);
}

// ---------------------------------------------------------------- discovery

/** One app that answers `kept.items`, as the action catalogue names it: who was asked is this, never the reply. */
export interface KeptProvider {
  appId: string;
  appName: string;
  /** `<ns>.kept.list.v1` */
  list: string;
  /** `<ns>.kept.about.v1`, when the app has it (feature `about`). */
  about?: string;
  /** `<ns>.kept.item.v1`, when the app has it (feature `item`, 1.1). */
  item?: string;
}

const KEPT_ACTION = /^([a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*)\.kept\.(list|about|item)\.v1$/;
const APP_ID = /^[a-z0-9][a-z0-9.-]{1,99}$/;

/**
 * The apps that provide `kept.items`, from the action catalogue (`actions.invoke` op `list`, or `GET /api/v1/actions`):
 * `[{appId, appName, id, sideEffect, handler, …}]` or `{actions: [...]}`. The catalogue holds only the enabled apps
 * that apply in the current workspace, so an app that is absent or switched off is simply not there. An app counts
 * when it has a `<ns>.kept.list.v1` action that is read-only (`sideEffect: "none"`) and answered by its worker
 * (`handler: "worker"`); its `<ns>.kept.about.v1` under the same namespace, held to the same two rules, is its about
 * action, and its `<ns>.kept.item.v1` (1.1) likewise its item action. An app with more than one namespace uses the first in sort order. `exclude` leaves the caller itself out.
 * Sorted by app name, then id, so the order a person sees does not depend on install order. Never throws.
 */
export function findKeptProviders(catalog: unknown, opts: { exclude?: string } = {}): KeptProvider[] {
  try {
    const list = Array.isArray(catalog) ? catalog : plain(catalog) && Array.isArray(own(catalog, "actions")) ? (own(catalog, "actions") as unknown[]) : [];
    const byApp = new Map<string, { name: string; lists: Set<string>; abouts: Set<string>; items: Set<string> }>();
    for (const a of list.slice(0, 5000)) {
      if (!plain(a)) continue;
      const appId = own(a, "appId");
      const id = own(a, "id");
      if (typeof appId !== "string" || !APP_ID.test(appId) || appId === opts.exclude || typeof id !== "string") continue;
      const m = KEPT_ACTION.exec(id);
      if (!m || own(a, "sideEffect") !== "none" || own(a, "handler") !== "worker") continue;
      let e = byApp.get(appId);
      if (!e) {
        e = { name: keptLine(own(a, "appName"), 60) ?? appId, lists: new Set(), abouts: new Set(), items: new Set() };
        byApp.set(appId, e);
      }
      (m[2] === "list" ? e.lists : m[2] === "about" ? e.abouts : e.items).add(m[1] as string);
    }
    const out: KeptProvider[] = [];
    for (const [appId, e] of byApp) {
      const ns = [...e.lists].sort()[0];
      if (!ns) continue;
      out.push({ appId, appName: e.name, list: `${ns}${KEPT_LIST_SUFFIX}`, ...(e.abouts.has(ns) ? { about: `${ns}${KEPT_ABOUT_SUFFIX}` } : {}), ...(e.items.has(ns) ? { item: `${ns}${KEPT_ITEM_SUFFIX}` } : {}) });
    }
    return out.sort((a, b) => a.appName.localeCompare(b.appName) || (a.appId < b.appId ? -1 : a.appId > b.appId ? 1 : 0));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- provider helpers

export const NOTES_APP_ID = MINI.notes;

/** True when the host-verified caller is the Notes app itself with no agent run (`task`) attached. */
export function isNotesActor(actor: { kind?: string; appId?: string } | undefined, task: unknown): boolean {
  return actor?.kind === "app" && actor.appId === NOTES_APP_ID && !(typeof task === "string" && task);
}

/** Standard `invalid_input` error for kept provider actions. */
export const keptInvalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

/** Validates a provider `limit` parameter (`1..max`), returning `dflt` when absent. */
export function keptLimit(v: unknown, max: number, dflt: number): number {
  if (v === undefined || v === null) return dflt;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > max) {
    throw keptInvalid(`limit must be a whole number from 1 to ${max}.`);
  }
  return v;
}

/** One line of plain text within `max`: control and direction characters out, white space folded, a cut ends in "…". */
export function keptPlain(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  const t = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  let cutText = t.slice(0, max - 1);
  if (/[\ud800-\udbff]$/.test(cutText)) cutText = cutText.slice(0, -1);
  return `${cutText.trimEnd()}…`;
}

/** UTF-8 byte length of `s` (safe in QuickJS workers without `TextEncoder`). */
export { utf8Length as keptUtf8Length };

/** A web address taken apart for comparing kept items across Notes and Browser (no `URL`, QuickJS-safe). */
export interface KeptAddress {
  origin: string;
  path: string;
  key: string;
  query: string;
  host: string;
  authority: string;
}

export const MAX_KEPT_ADDRESS = 2048;
const KEPT_TRACKING = /^(utm_[a-z0-9_]*|fbclid|gclid|msclkid|mc_cid|mc_eid)$/i;
const KEPT_DEFAULT_PORT: Readonly<Record<string, string>> = { http: "80", https: "443" };

const normalKeptQuery = (raw: string) =>
  raw.split("&").filter((p) => p && !KEPT_TRACKING.test(p.split("=")[0] ?? "")).sort().join("&");

/**
 * An http(s) address, normalised for kept-item matching: scheme and host lower case, default port (80, 443) and trailing
 * dot on host dropped, empty path as `/`, trailing slashes dropped, percent escapes upper-cased (`%28`/`%29` as
 * parentheses), fragment dropped. Null for anything else.
 */
export function parseKeptAddress(raw: unknown): KeptAddress | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (!s || s.length > MAX_KEPT_ADDRESS || /[\s\u0000-\u001f\u007f-\u009f\\]/.test(s)) return null;
  const m = /^(https?):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(s);
  if (!m) return null;
  const scheme = (m[1] ?? "").toLowerCase();
  const rawAuth = m[2] ?? "";
  if (!rawAuth || rawAuth.includes("@")) return null;
  let host = rawAuth;
  let port = "";
  const v6 = rawAuth.startsWith("[");
  if (v6 && !rawAuth.includes("]")) return null;
  const colon = v6 ? rawAuth.indexOf("]:") + 1 : rawAuth.lastIndexOf(":");
  if (colon > 0) {
    host = rawAuth.slice(0, colon);
    port = rawAuth.slice(colon + 1);
  }
  if (!/^\d{0,5}$/.test(port)) return null;
  host = host.toLowerCase().replace(/\.$/, "");
  if (!host || (!v6 && !/^[^\s:/?#[\]@]+$/.test(host))) return null;
  port = port.replace(/^0+(?=\d)/, "");
  const authority = `${host}${port && port !== KEPT_DEFAULT_PORT[scheme] ? `:${port}` : ""}`;
  const origin = `${scheme}://${authority}`;
  const path =
    (m[3] || "/")
      .replace(/\/+$/, "")
      .replace(/%[0-9a-f]{2}/gi, (e) => (/^%2[89]$/.test(e) ? (e === "%28" ? "(" : ")") : e.toUpperCase())) || "/";
  return { origin, path, key: origin + path, query: normalKeptQuery(m[4] ?? ""), host, authority };
}

/** Same page: equal origin and path, and query equal (ignoring tracking params) or absent on either side. */
export const sameKeptPage = (a: Pick<KeptAddress, "key" | "query">, b: Pick<KeptAddress, "key" | "query">): boolean =>
  a.key === b.key && (!a.query || !b.query || a.query === b.query);

/** Same site: equal origin (scheme, host, and port). */
export const sameKeptSite = (a: Pick<KeptAddress, "origin">, b: Pick<KeptAddress, "origin">): boolean =>
  a.origin === b.origin;

/** A stable 16-hex-digit id from text (two FNV-1a passes). */
export function keptHashId(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c ^ (i & 0xff), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

