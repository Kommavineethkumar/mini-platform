// Tables that are not a file yet: a new one, one pasted, and one another app hands over (the `open.table` intent, which the Browser
// sends for a table on a web page). What comes from outside is only ever text: it is checked and cut here, no cell is a formula, and
// the address it came from is shown and never followed. Pasting is in paste.ts. Pure.
import type { Making } from "@mini/tables/file";
import { inBytes } from "./policy";
import { readWork, usesOf } from "@mini/tables/work";

/** Where a table was read, for the line over it. */
export interface Source { title: string; /** "en.wikipedia.org". */ site: string; at: number; /** The page had more than was read. */ part?: boolean }
/** A table as it is kept on this device until it is saved. `key` names it there. */
export interface Made extends Making { key: string; name: string; at: number; source?: Source; /** Mini's own table to try things on, not something of the person's. */ example?: true }

/** `rows` and `cell` are for what comes from outside; `kept` is as long as any table may be. */
export const MAX = { cols: 200, rows: 50_000, kept: 200_000, cell: 32_000, name: 80 } as const;
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
// Characters that cannot be seen, but for a tab and a line break: they would hide something, or turn the text round.
const HIDDEN = /[\p{Cc}\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;
export const text = (v: unknown, max: number): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "").slice(0, max).replace(HIDDEN, (c) => (c === "\n" || c === "\t" ? c : ""));
const line = (v: unknown, max: number): string => text(v, max * 4).replace(/\s+/g, " ").trim().slice(0, max);
const siteOf = (url: unknown): string => { try { const u = new URL(String(url)); return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, "") : ""; } catch { return ""; } };

export const newKey = (): string => Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => (n % 36).toString(36)).join("");

/** `own`: kept here for the person, as they typed or pasted it, so nothing of it is cut or left out. */
function readCells(raw: Record<string, unknown>, own = false): Making | null {
  if (!Array.isArray(raw.columns) || !Array.isArray(raw.rows) || !raw.columns.length || raw.columns.length > MAX.cols || raw.rows.length > (own ? MAX.kept : MAX.rows)) return null;
  const as = (v: unknown, max: number): string => (own ? (typeof v === "string" ? v : "") : text(v, max));
  const columns = raw.columns.map((c) => (own ? as(c, 0) : line(c, 200))), rows: string[][] = [];
  for (const r of raw.rows) { if (!Array.isArray(r)) return null; rows.push(columns.map((_, c) => as(r[c], MAX.cell))); }
  return { columns, rows };
}
const readSource = (v: unknown, site: (s: Record<string, unknown>) => string, now: number): Source | undefined => {
  const s = record(v);
  if (!s) return undefined;
  const at = typeof s.at === "number" && s.at > 0 && s.at <= now + 86_400_000 ? s.at : now, from = site(s), title = line(s.title, 120);
  return from || title ? { title, site: from, at, ...(s.part === true ? { part: true } : {}) } : undefined;
};

/** What another app handed over, or an error in words for the person. */
export function readGiven(data: unknown, now: number): Omit<Made, "key"> {
  const d = record(data), cells = d && readCells(d);
  if (!d || !cells) throw new Error(d && Array.isArray(d.rows) && (d.rows.length > MAX.rows || (Array.isArray(d.columns) && d.columns.length > MAX.cols)) ? "This table is too big to be handed over. Save it as a CSV file, then open that file." : "This table could not be read, so it was not opened.");
  const source = readSource(d.source, (s) => siteOf(s.url), now);
  return { name: line(d.name, MAX.name) || "Table", at: now, ...cells, ...(source ? { source } : {}) };
}
/** A table kept on this device, or null when it cannot be read any more. */
export function readMade(raw: unknown): Made | null {
  const r = record(raw), cells = r && readCells(r, true);
  if (!r || !cells || typeof r.key !== "string" || !/^[0-9a-z]{4,20}$/.test(r.key) || typeof r.at !== "number") return null;
  const source = readSource(r.source, (s) => line(s.site, 200), r.at);
  const works = (Array.isArray(r.works) ? r.works : []).flatMap((x) => { const w = Array.isArray(x) ? readWork(x[1]) : null; return w && [x[0], ...usesOf(w)].every((c) => cells.columns[c] !== undefined) ? [[x[0] as number, w] as const] : []; });
  return { key: r.key, name: line(r.name, MAX.name) || "Table", at: r.at, ...cells, ...(works.length ? { works } : {}), ...(source ? { source } : {}), ...(r.example === true ? { example: true } : {}) };
}

/** An empty table to type into: three columns that wait for a name, and a few rows. */
export const EMPTY: Making = { columns: ["", "", ""], rows: Array.from({ length: 5 }, () => ["", "", ""]) };

/** A name for the file, from the table's own. There is room behind it for " summary" and the ending (`copyName`, policy.ts). */
export const fileNameOf = (name: string): string => inBytes([...name.replace(/[\p{Cc}<>:"|?*\\/]+/gu, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "")].slice(0, MAX.name).join(""), 180).trim() || "Table";
