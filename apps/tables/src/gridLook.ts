// How the table itself is laid out, as it is kept: in `view.look` under the id of the table (views/look.ts), columns by their names, so
// it fits the file when it is opened again and follows a column that gets another name. The grid speaks of columns by their place in
// the sheet; this file goes between the two. Nothing of it is ever written to the file. Pure.
import type { Sheet } from "@mini/tables";
import { type GridLayout, MOST_FROZEN, MOST_GROUPS, MOST_RULES, readRule, type Rule } from "./parts";
import { type Choices, colOf, colsOf, type Ref, refOf } from "./views/look";

type Cols = Pick<Sheet, "columns">;
type Total = NonNullable<NonNullable<GridLayout["totals"]>[number]>;
const TOTALS: readonly Total[] = ["sum", "average", "lowest", "highest", "filled", "different"];
/** A group's key holds what its cells say: so many closed ones are kept, and no more. */
const MOST_SHUT = 200;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const of = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** The layout kept for a sheet, checked. A column that came since stands at the end, and is on screen. */
export function layoutIn(sheet: Cols, set: Choices | undefined): GridLayout {
  if (!set) return {};
  const order = colsOf(sheet, set.order), hide = new Set(colsOf(sheet, set.hide) ?? []), out: { -readonly [K in keyof GridLayout]: GridLayout[K] } = {};
  if (order || hide.size) { const every = sheet.columns.map((_, c) => c), had = new Set(order ?? []); out.shown = [...(order ?? []), ...every.filter((c) => !had.has(c))].filter((c) => !hide.has(c)); }
  if (typeof set.freeze === "number" && set.freeze >= 0) out.freeze = Math.min(MOST_FROZEN, Math.trunc(set.freeze));
  if (set.height === "compact" || set.height === "tall") out.height = set.height;
  const totals: (Total | undefined)[] = [];
  for (const t of list(set.totals)) { const c = colOf(sheet, t), is = TOTALS.find((x) => x === of(t).of); if (c >= 0 && is) totals[c] = is; }
  if (totals.length) out.totals = Array.from(totals);
  const rules = list(set.rules).slice(0, MOST_RULES).map((r) => readRule(r, colOf(sheet, of(r).at))).filter((r): r is Rule => !!r);
  if (rules.length) out.rules = rules;
  const groups = (colsOf(sheet, set.groups) ?? []).slice(0, MOST_GROUPS);
  if (groups.length) { out.groups = groups; const shut = list(set.shut).filter((k): k is string => typeof k === "string"); if (shut.length) out.shut = shut; }
  return out;
}

/** What to keep after a change of the layout: only what changed. */
export function layoutTo(sheet: Cols, change: Partial<GridLayout>): Record<string, unknown> {
  const out: Record<string, unknown> = {}, ref = (c: number): Ref => refOf(sheet, c);
  if ("shown" in change) {
    const shown = change.shown, on = new Set(shown), hidden = shown ? sheet.columns.flatMap((_, c) => (on.has(c) ? [] : [c])) : [];
    // In the order of the file nothing is kept, so a column that comes later stands where the file has it.
    out.order = shown?.some((c, i) => i > 0 && c < (shown[i - 1] ?? 0)) ? withHidden(shown, hidden).map(ref) : undefined;
    out.hide = hidden.length ? hidden.map(ref) : undefined;
  }
  if ("freeze" in change) out.freeze = change.freeze;
  if ("height" in change) out.height = change.height;
  if ("totals" in change) { const all = (change.totals ?? []).flatMap((t, c) => (t && sheet.columns[c] ? [{ ...ref(c), of: t }] : [])); out.totals = all.length ? all : undefined; }
  if ("rules" in change) out.rules = change.rules?.length ? change.rules.map(({ col, ...r }) => ({ ...r, at: ref(col) })) : undefined;
  if ("groups" in change) out.groups = change.groups?.length ? change.groups.map(ref) : undefined;
  if ("shut" in change) out.shut = change.shut?.length ? change.shut.slice(-MOST_SHUT) : undefined;
  return out;
}
/** Hidden columns keep a place, each behind the one it follows in the file, so they come back near where they were. */
function withHidden(shown: readonly number[], hidden: readonly number[]): number[] {
  const out = [...shown];
  for (const c of hidden) { let at = -1; for (let b = c - 1; b >= 0 && at < 0; b--) at = out.indexOf(b); out.splice(at + 1, 0, c); }
  return out;
}

/** The widths the person gave, by the sheet's columns. */
export function widthsIn(sheet: Cols, set: Choices | undefined): (number | undefined)[] {
  const out: (number | undefined)[] = [];
  for (const w of list(set?.widths)) { const c = colOf(sheet, w), px = of(w).px; if (c >= 0 && typeof px === "number" && px >= 40 && px <= 2_000) out[c] = Math.round(px); }
  return Array.from(out);
}
export const widthsTo = (sheet: Cols, widths: readonly (number | undefined)[]): Record<string, unknown> => { const all = widths.flatMap((px, c) => (px && sheet.columns[c] ? [{ ...refOf(sheet, c), px }] : [])); return { widths: all.length ? all : undefined }; };
