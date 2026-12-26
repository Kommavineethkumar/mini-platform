// The rows in what a site answered, by one way (types.ts `Way`), and their values as the fields have them. Pure.
import { parseFeed } from "../../../../articles/src/core/feed";
import { wordsOf, treeOfHtml, linesOf, type PageTree } from "../../core/pagePartTree";
import { findPart } from "../../core/pagePart";
import { readTables, type PageTable } from "../../core/pageTables";
import { tablesOfHtml } from "../../core/pageTablesHtml";
import { findTable } from "../../watch/table/ref";
import { blocksIn, cell, rowsAt, type Json } from "./json";
import { itemsOf, spotsIn, spotValue } from "./list";
import { DATA_LIMITS, type Field, type Row, type Way } from "./types";
import { typed, type PageWords, type Raw } from "./value";

/** What a site answered, as text, and what was made of it so far: a page is taken apart once, however many ways look at it. */
export interface Answer { url: string; text: string; made: { tree?: PageTree; tables?: PageTable[]; json?: { v: Json | undefined }; words?: PageWords } }
export const answerOf = (url: string, text: string): Answer => ({ url, text, made: {} });

export const treeOf = (a: Answer): PageTree => { a.made.tree ??= treeOfHtml(a.text); return a.made.tree; };
export const tablesOf = (a: Answer): PageTable[] => { a.made.tables ??= readTables(tablesOfHtml(a.text, a.url))?.tables ?? []; return a.made.tables; };
/** JSON, also where a site puts a guard before it (")]}',"). */
export function jsonOf(a: Answer): Json | undefined {
  a.made.json ??= { v: (() => { const s = a.text.slice(0, DATA_LIMITS.jsonBytes).replace(/^\ufeff?\s*(?:\)\]\}'?,?|for\s*\(;;\);|while\s*\(1\);)?\s*/, ""); if (!/^[[{]/.test(s)) return undefined; try { return JSON.parse(s) as Json; } catch { return undefined; } })() };
  return a.made.json.v;
}
/** The language and the country of a page, as far as it says: how its numbers are read. */
export const wordsOfPage = (a: Answer): PageWords => { a.made.words ??= { site: hostOf(a.url), ...langOf(a.text) }; return a.made.words; };
const langOf = (text: string): { lang?: string } => { const l = /<html\b[^>]{0,400}?\blang\s*=\s*["']?([a-z]{2,3}(?:-[a-z]{2,4})?)/i.exec(text.slice(0, 5000))?.[1]; return l ? { lang: l } : /^\s*[[{]/.test(text) ? { lang: "en" } : {}; };
const hostOf = (url: string): string => { try { return new URL(url).hostname; } catch { return ""; } };

/** The columns of a table, each with a name of its own ("Price", "Price 2"). */
export function columnsOf(t: PageTable): string[] {
  const n = new Map<string, number>();
  return t.columns.map((c, i) => { const name = c || `Column ${i + 1}`, k = (n.get(name) ?? 0) + 1; n.set(name, k); return k > 1 ? `${name} ${k}` : name; });
}

export type Got = { ok: true; rows: Record<string, Raw>[]; more?: true } | { ok: false; why: "gone" | "no_json" };
const cutTo = <T>(rows: readonly T[]): { rows: T[]; more?: true } => (rows.length > DATA_LIMITS.rows ? { rows: rows.slice(0, DATA_LIMITS.rows), more: true } : { rows: [...rows] });
const each = <T>(all: readonly T[], pick: Record<string, unknown>, of: (row: T, at: never) => Raw): Got => {
  const { rows, more } = cutTo(all), ids = Object.entries(pick);
  return { ok: true, rows: rows.map((r) => Object.fromEntries(ids.map(([id, at]) => [id, of(r, at as never)]))), ...(more ? { more } : {}) };
};

/** What stands where the way says, unread. */
export function rawRows(way: Way, a: Answer, one?: boolean): Got {
  switch (way.from) {
    case "json": case "inside": {
      const json = way.from === "json" ? jsonOf(a) : blocksIn(a.text, way.block)[0]?.json;
      if (json === undefined) return { ok: false, why: "no_json" };
      const rows = rowsAt(json, way.rows, one);
      return rows ? each(rows, way.pick, (r: Json, p: never) => cell(r, p)) : { ok: false, why: "gone" };
    }
    case "feed": {
      const posts = parseFeed(a.text, a.url)?.posts;
      return posts?.length ? each(posts, way.pick, (p, part: never): Raw => feedPart(p, part)) : { ok: false, why: "gone" };
    }
    case "table": {
      const found = findTable(tablesOf(a), way.table)?.table;
      if (!found) return { ok: false, why: "gone" };
      const names = columnsOf(found), places = new Map(Object.values(way.pick).map((c) => [c, names.findIndex((n) => n.toLowerCase() === c.toLowerCase())]));
      return each(found.rows, way.pick, (r: string[], c: never) => r[places.get(c) ?? -1]);
    }
    case "list": {
      const tree = treeOf(a), items = itemsOf(tree, way.row);
      if (!items.length) return { ok: false, why: "gone" };
      const { rows, more } = cutTo(items), ids = Object.entries(way.pick);
      return { ok: true, rows: rows.map((el) => { const spots = spotsIn(tree, el); return Object.fromEntries(ids.map(([id, spot]) => [id, spotValue(tree, spots, spot)])); }), ...(more ? { more } : {}) };
    }
    case "part": {
      const tree = treeOf(a), found = findPart(tree, way.part);
      return found.el ? { ok: true, rows: [{ value: linesOf(tree, found.el, 12).join(" · ") || wordsOf(tree, found.el) }] } : { ok: false, why: "gone" };
    }
  }
}
export function feedPart(p: { title: string; url: string; at?: number; short: string; author?: string }, part: string): Raw {
  return part === "title" ? p.title : part === "link" ? p.url : part === "date" ? (p.at ? new Date(p.at).toISOString().replace(/\.000Z$/, "Z") : null) : part === "summary" ? p.short.replace(/<[^>]+>/g, " ") : part === "author" ? p.author : null;
}

/** The rows as programs get them. `other`: how many values were there and are not of their field's kind any more. */
export function rowsFrom(raw: readonly Record<string, Raw>[], fields: readonly Field[], a: Answer): { rows: Row[]; other: Record<string, number> } {
  const page = wordsOfPage(a), other: Record<string, number> = {};
  const rows = raw.map((r) => Object.fromEntries(fields.map((f) => {
    const v = r[f.id], now = typed(v, f.kind, page, a.url);
    if (now === null && v !== null && v !== undefined && String(v).trim()) other[f.id] = (other[f.id] ?? 0) + 1;
    return [f.id, now];
  })) as Row);
  // A row with nothing in it is an empty line of the page.
  return { rows: rows.filter((r) => Object.values(r).some((v) => v !== null)), other };
}
