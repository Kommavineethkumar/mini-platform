// Rows of website data in words: for the top bar, a widget and the list in the Browser. Pure.
import { changes, keyField } from "./check";
import type { Field, Live, Row, Value } from "./types";
import { fold, said } from "./value";

/** Colours the site used stay out; what a value is decides how it is written. */
export const cellWords = (r: Row, f: Field): string => { const v: Value = r[f.id] ?? null; return v === null ? "" : said(v, f); };
/** What a row is called: its first field that names it. */
export const nameField = (fields: readonly Field[], rows: readonly Row[], one = false): Field | undefined => (one ? fields.find((f) => f.kind === "text") : keyField(fields, rows));
/** A place in a list ("#", "Rank") says less than any other figure. */
const RANK = /^(?:#|№|no\.?|nr\.?|pos(?:ition)?\.?|rank|id)$/i;
/** The values worth a glance beside the name: figures and dates before words, never a link. */
export function restFields(fields: readonly Field[], name: Field | undefined, n: number): Field[] {
  const order = { money: 0, number: 1, percent: 2, date: 3, flag: 4, text: 5, link: 9 } as const;
  const rest = fields.filter((f) => f !== name && f.kind !== "link");
  const at = (f: Field) => (RANK.test(f.name.trim()) ? 8 : order[f.kind]);
  return [...rest].sort((a, b) => at(a) - at(b)).slice(0, n).sort((a, b) => fields.indexOf(a) - fields.indexOf(b));
}
export const linkOfRow = (r: Row, fields: readonly Field[]): string | undefined => { const f = fields.find((x) => x.kind === "link"), v = f && r[f.id]; return typeof v === "string" ? v : undefined; };

/** The field a top bar entry follows by itself: the figure that is most likely to move. */
export const liveField = (fields: readonly Field[], name?: Field): Field | undefined => restFields(fields, name, 1)[0] ?? fields[0];
/** The row the top bar follows: the one with that name, else the first. */
export function liveRow(rows: readonly Row[], fields: readonly Field[], live: Live, one = false): Row | undefined {
  const name = nameField(fields, rows, one);
  return live.key && name ? rows.find((r) => fold(r[name.id] ?? null) === fold(live.key as string)) : rows[0];
}
const cut = (s: string, n: number): string => { const t = s.replace(/\p{Cc}/gu, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

export interface LiveWords { title: string; compact: string; subtitle: string; rows: { label: string; value: string }[]; /** The row it follows is not there any more. */ gone?: true }
/** What the top bar says: the value small, and the row's other values in its card. */
export function liveWords(s: { name: string; site: string; fields: readonly Field[]; rows: readonly Row[]; one?: boolean }, live: Live): LiveWords {
  const name = nameField(s.fields, s.rows, s.one), row = liveRow(s.rows, s.fields, live, s.one), field = s.fields.find((f) => f.id === live.field) ?? s.fields[0];
  if (!row || !field) return { title: cut(live.key ?? s.name, 80), compact: "Not listed", subtitle: cut(`Not on ${s.site} now`, 120), rows: [], gone: true };
  const called = (name && name !== field ? cellWords(row, name) : "") || s.name, value = cellWords(row, field) || "No value";
  return {
    title: cut(called, 80), compact: cut(value, 24), subtitle: field === name ? "" : cut(field.name, 120),
    rows: [...restFields(s.fields, name, 5).filter((f) => f !== field).slice(0, 3).flatMap((f) => { const v = cellWords(row, f); return v ? [{ label: cut(f.name, 32), value: cut(v, 80) }] : []; }), { label: "From", value: cut(s.site, 80) }],
  };
}

/** "3 new, 2 changed": what is different since an earlier read. Empty when nothing is. */
export function changeWords(before: readonly Row[], now: readonly Row[], fields: readonly Field[], one = false): string {
  const c = changes(before, now, fields, one), moved = new Set(c.moved.map((m) => m.row)).size;
  return [c.added.length ? `${c.added.length} new` : "", moved ? `${moved} changed` : "", c.gone.length ? `${c.gone.length} gone` : ""].filter(Boolean).join(", ");
}
