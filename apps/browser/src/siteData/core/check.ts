// Whether what a site brought is the data it used to be. Wrong data is worse than old data, so every read is held against what the source
// looked like when it was right (`Look`): the fields that always had a value, the kind of each, the money, how much there was. A page
// that was half loaded, a list that is another list now and words where numbers were are found here, on every read and not only while
// a source is set up. Pure.
import type { Field, Look, Row } from "./types";
import { fold, type Raw } from "./value";
import { readMoney } from "../../core/compareValues";

/** Code or a page's scaffolding where a value should be. */
const RESIDUE = /\{\{|\}\}|<\/?[a-z][a-z0-9]*[\s>/]|\[object Object\]|(?:^|\s)function\s*\(|\bundefined\b|\bNaN\b|^\$\{/i;
const KEYS = 200;

export const keyField = (fields: readonly Field[], rows: readonly Row[]): Field | undefined => {
  // What names a row: the first field whose values differ from row to row, words before numbers.
  const differs = (f: Field): number => new Set(rows.map((r) => fold(r[f.id])).filter(Boolean)).size;
  const all = fields.map((f) => ({ f, n: differs(f) })).filter((x) => x.n >= Math.max(1, rows.length * 0.8));
  return (all.find((x) => x.f.kind === "text") ?? all.find((x) => x.f.kind === "link") ?? all[0])?.f ?? fields[0];
};
export const shareOf = (rows: readonly Row[], id: string): number => (rows.length ? Math.round((rows.filter((r) => r[id] !== null && r[id] !== undefined).length / rows.length) * 100) : 0);

export function lookOf(rows: readonly Row[], fields: readonly Field[], was?: Look): Look {
  const key = keyField(fields, rows);
  return {
    few: was ? Math.min(was.few, rows.length) : rows.length, many: was ? Math.max(was.many, rows.length) : rows.length,
    had: was?.had ?? Object.fromEntries(fields.map((f) => [f.id, shareOf(rows, f.id)])),
    keys: key ? rows.slice(0, KEYS).map((r) => fold(r[key.id])).filter(Boolean) : [],
  };
}

export type Verdict = { ok: true } | { ok: false; why: "none" | "field" | "kind" | "money" | "few" | "residue"; field?: string };
/** `other`: values that were there and are of another kind now (extract.ts). `raw`: for the money they are in. */
export function check(rows: readonly Row[], other: Record<string, number>, fields: readonly Field[], look: Look, raw: readonly Record<string, Raw>[] = [], one = false): Verdict {
  if (!rows.length) return { ok: false, why: "none" };
  // Far fewer than there ever were is half a page. A short list may well get shorter.
  if (!one && look.few >= 10 && rows.length < look.few * 0.25) return { ok: false, why: "few" };
  for (const f of fields) {
    const had = look.had[f.id] ?? 0, share = shareOf(rows, f.id), lost = other[f.id] ?? 0;
    if (lost > 0 && lost >= rows.length * 0.5) return { ok: false, why: f.kind === "money" || f.kind === "number" || f.kind === "percent" || f.kind === "date" ? "kind" : "field", field: f.id };
    if (had >= 90 && share < 50) return { ok: false, why: "field", field: f.id };
    if (had >= 40 && share === 0 && rows.length >= 5) return { ok: false, why: "field", field: f.id };
    if (f.kind === "money" && f.unit) {
      const units = new Set(raw.slice(0, 40).flatMap((r) => { const v = r[f.id], m = typeof v === "string" ? readMoney(v.trim().replace(/^[-+−]\s*/, ""), {}) : null; return m ? [m.u.replace(/ [^/]*(?=\/|$)/, "").trim()] : []; }));
      if (units.size && !units.has(f.unit)) return { ok: false, why: "money", field: f.id };
    }
    if (f.kind === "text" && rows.filter((r) => typeof r[f.id] === "string" && RESIDUE.test(r[f.id] as string)).length > rows.length * 0.2) return { ok: false, why: "residue", field: f.id };
  }
  return { ok: true };
}
export const residue = (v: string): boolean => RESIDUE.test(v);

/** Whether two reads say the same, row for row. */
export const same = (a: readonly Row[], b: readonly Row[]): boolean => a.length === b.length && JSON.stringify(a) === JSON.stringify(b);

/** What is different between two reads, by what names each row: for the top bar, for a line of news. */
export function changes(before: readonly Row[], now: readonly Row[], fields: readonly Field[], one = false): { added: Row[]; gone: Row[]; moved: { row: Row; field: Field; was: Row }[] } {
  const key = one ? undefined : keyField(fields, now), id = (r: Row, i: number): string => (one ? "" : key ? fold(r[key.id]) || `#${i}` : `#${i}`);
  const had = new Map(before.map((r, i) => [id(r, i), r])), has = new Set(now.map(id));
  const moved: { row: Row; field: Field; was: Row }[] = [], added: Row[] = [];
  for (const [i, row] of now.entries()) {
    const was = had.get(id(row, i));
    if (!was) { added.push(row); continue; }
    for (const field of fields) if (field !== key && was[field.id] !== row[field.id]) moved.push({ row, field, was });
  }
  return { added, gone: before.filter((r, i) => !has.has(id(r, i))), moved };
}
