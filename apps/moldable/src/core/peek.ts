// What a result looks like at a glance, for the notebook and Play: the value's own table or chart, small, instead of "Array(6)".
import { LINE_ID, TABLE_ID, type ViewDef, type ViewSpec } from "./views";

export type PeekSpec = Extract<ViewSpec, { kind: "table" | "list" | "bars" | "treemap" | "graph" | "line" }>;
export const PEEK_ROWS = 5;
export const PEEK_BARS = 8;

const drawn = (s: ViewSpec): s is PeekSpec => s.kind === "table" || s.kind === "list" || s.kind === "bars" || s.kind === "treemap" || s.kind === "graph" || s.kind === "line";

/**
 * The view a glance uses: one the person wrote, else the drawing a script returned, else the table of a list of records or the chart
 * of named numbers or of a list of them. None for the rest: their one-line preview says it.
 */
export const peekView = (views: readonly ViewDef[]): ViewDef | undefined =>
  views.find((v) => v.origin === "tool") ?? views.find((v) => v.id === "builtin:drawing") ?? views.find((v) => v.id === TABLE_ID) ?? views.find((v) => v.id === "builtin:chart") ?? views.find((v) => v.id === LINE_ID);

/** The view built, when it is one that reads small and has anything in it. */
export async function buildPeek(view: ViewDef, value: unknown): Promise<PeekSpec | undefined> {
  try {
    const s = await view.build(value);
    return drawn(s) && sizeOfSpec(s) > 0 ? s : undefined;
  } catch { return undefined; } // the inspector says what is wrong with a view; a glance falls back to the preview
}

const sizeOfSpec = (s: PeekSpec): number => (s.kind === "graph" ? s.nodes.length : s.kind === "line" ? s.points.length : s.kind === "table" || s.kind === "list" ? s.rows.length : s.items.length);

/** "First 5 of 60 rows", or nothing when all of it shows. */
export function peekNote(s: PeekSpec): string {
  const n = sizeOfSpec(s);
  if (s.kind === "table" || s.kind === "list") return n > PEEK_ROWS ? `First ${PEEK_ROWS} of ${n.toLocaleString("en-US")} rows` : "";
  return s.kind === "bars" && n > PEEK_BARS ? `First ${PEEK_BARS} of ${n.toLocaleString("en-US")}` : "";
}
