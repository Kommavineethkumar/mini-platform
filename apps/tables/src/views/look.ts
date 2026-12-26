// How a sheet is being looked at: which view (a table, a board, ...) and what the person chose in each. Kept on this device with the
// sheet's place (keep.ts), never in the file. A view speaks of a column by a `Ref`, its name, so a choice still fits a file that was
// opened again; a column that is given another name is followed (`renamed`), also by Undo. Pure.
import type { Sheet } from "@mini/tables";

/** A column by its name. `nth`: which of several with this name, from 1; left out for the first. */
export interface Ref { col: string; nth?: number }
/** What the person chose in one view, as JSON. The view checks it when it reads it: it comes from storage. */
export type Choices = Readonly<Record<string, unknown>>;
export interface Look {
  /** The view in front, by its id in registry.ts. */
  kind: string;
  sets: Readonly<Record<string, Choices>>;
}
/** The table itself: no entry of the registry, for it is always there. */
export const TABLE = "table";
export const PLAIN: Look = { kind: TABLE, sets: {} };

/** More than this is not worth keeping with a place. */
const MOST = 60_000;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export function readLook(raw: unknown): Look | undefined {
  const l = rec(raw), sets: Record<string, Choices> = {};
  if (!l || typeof l.kind !== "string" || !/^[a-z]{1,24}$/.test(l.kind) || JSON.stringify(raw).length > MOST) return undefined;
  for (const [id, set] of Object.entries(rec(l.sets) ?? {})) { const s = rec(set); if (s && /^[a-z]{1,24}$/.test(id)) sets[id] = s; }
  return { kind: l.kind, sets };
}
/** What of it is kept: nothing for a sheet that is looked at as a plain table. */
export const packLook = (l: Look): Look | undefined => ((l.kind !== TABLE || Object.keys(l.sets).length > 0) && JSON.stringify(l).length <= MOST ? l : undefined);

export const refOf = (sheet: Pick<Sheet, "columns">, col: number): Ref => {
  const name = sheet.columns[col]?.name ?? "", nth = sheet.columns.slice(0, col).filter((c) => c.name === name).length + 1;
  return nth > 1 ? { col: name, nth } : { col: name };
};
/** Where the column stands now, or -1. */
export function colOf(sheet: Pick<Sheet, "columns">, raw: unknown): number {
  const r = rec(raw);
  if (!r || typeof r.col !== "string") return -1;
  let left = typeof r.nth === "number" ? r.nth : 1;
  return sheet.columns.findIndex((c) => c.name === r.col && --left === 0);
}
/** The columns of a list of refs that are still there, each once. */
export const colsOf = (sheet: Pick<Sheet, "columns">, raw: unknown): number[] | null => (Array.isArray(raw) ? [...new Set(raw.map((r) => colOf(sheet, r)).filter((c) => c >= 0))] : null);

/** The same choices after columns got other names, came or went. `to` says where a column of before stands now, or -1. */
export function renamed(l: Look, before: Pick<Sheet, "columns">, now: Pick<Sheet, "columns">, to: (col: number) => number): Look {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    const r = rec(v);
    if (!r) return v;
    if (typeof r.col === "string") { const was = colOf(before, r), is = was < 0 ? -1 : to(was); return is < 0 ? v : { ...r, ...refOf(now, is), ...(refOf(now, is).nth ? {} : r.nth ? { nth: 1 } : {}) }; }
    return Object.fromEntries(Object.entries(r).map(([k, x]) => [k, walk(x)]));
  };
  return Object.keys(l.sets).length ? { kind: l.kind, sets: walk(l.sets) as Look["sets"] } : l;
}
