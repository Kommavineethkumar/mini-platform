// Look closer (Labs, `labsLookcloser`). Pure: which tiles have more to see, how wide the big view is, and the values behind a chart.
import { fmtX } from "./format";
import type { Size, WidgetData, WidgetRef } from "./types";

/** The built-ins with rows of their own. The greeting, links, clock and summary already show all they have. */
const BUILTINS: ReadonlySet<string> = new Set(["needs-you", "activity", "today"]);

/** Rows a card of this size is sure to have room for, at the text size Mini starts with. */
const ROOM: Record<Size, number> = { s: 1, m: 2, l: 6, xl: 6 };
/** Words up to this long are not cut on a row, nor a text of so many on a card. */
const SHORT = 60, SHORT_TEXT: Record<Size, number> = { s: 60, m: 120, l: 400, xl: 400 };

/** How many rows a built-in has now. The briefing of the day is made of several lists, so it always has more to see. */
function rowsOf(id: string, data: unknown): number {
  const d = data as { rows?: unknown; requests?: unknown; runs?: unknown }, n = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  return id === "today" ? Infinity : id === "activity" ? n(d.rows) : n(d.requests) + n(d.runs);
}

/** Whether there is more in it than a card of `size` shows. A figure or a ring alone would only be drawn larger. */
function holdsMore(d: Partial<WidgetData>, size: Size): boolean {
  const items = d.items ?? [];
  switch (d.kind) {
    case "chart": return (d.series ?? []).some((s) => s.points.length > 0);
    case "table": return (d.rows?.length ?? 0) > (size === "s" ? 0 : ROOM[size]);
    case "markdown": return (d.markdown?.length ?? 0) > SHORT_TEXT[size];
    case "metric": return false;
    default: return items.length > ROOM[size] || items.some((i) => `${i.title}${i.subtitle ?? ""}`.length > SHORT);
  }
}

/**
 * Whether a tile has something to look closer at: it has read something, and that is more than it shows. `level` is what the
 * audience may see of it (Redacted.tsx): while parts are hidden, a larger copy of the bars says nothing more.
 */
export function canLook(ref: WidgetRef, data: unknown, level: string, size: Size = "m"): boolean {
  if (data === undefined || data === null || ref.t === "action") return false;
  if (ref.t === "builtin") return BUILTINS.has(ref.id) && rowsOf(ref.id, data) > ROOM[size];
  return level === "full" && (data as Partial<WidgetData>).kind !== "empty" && holdsMore(data as Partial<WidgetData>, size);
}

/** Width of the big view, in px: room for columns and charts, a readable line for the rest. */
export const lookWidth = (kind: string | undefined): number => (kind === "chart" || kind === "table" ? 860 : kind === "metric" || kind === "progress" ? 480 : 640);

/** The footer that only opens the widget's own app says the same as the big view's own button, so it is left out there. */
export function withoutOwnFooter(d: WidgetData, appId: string | undefined, appName: string | undefined): WidgetData {
  const f = d.footer;
  if (!f?.open || f.open.app !== appId || (f.text !== `Open ${appName}` && f.text !== "Open")) return d;
  const { footer: _gone, ...rest } = d;
  return rest;
}

export interface ValueTable { columns: string[]; rows: { key: string; x: string; values: (number | null)[] }[] }

const timeOf = (x: number | string): number | null => (typeof x !== "number" ? null : x > 1e11 && x < 4e12 ? x : x > 1e9 && x < 4e9 ? x * 1000 : null);

/** Every point of a chart as rows: one per x in the order the chart draws them, one column per series; a gap is null. */
export function chartValues(series: NonNullable<WidgetData["series"]>): ValueTable {
  const rows = new Map<string, { key: string; raw: number | string; x: string; values: (number | null)[] }>();
  series.forEach((s, i) => {
    for (const [x, y] of s.points) {
      const key = String(x);
      let row = rows.get(key);
      if (!row) { row = { key, raw: x, x: fmtX(x), values: series.map(() => null) }; rows.set(key, row); }
      row.values[i] = y;
    }
  });
  const list = [...rows.values()];
  // Several moments of one day share the chart's short date: then the time of day tells them apart.
  const seen = new Map<string, number>();
  for (const r of list) seen.set(r.x, (seen.get(r.x) ?? 0) + 1);
  return {
    columns: series.map((s, i) => s.name || (series.length > 1 ? `Series ${i + 1}` : "Value")),
    rows: list.map(({ key, raw, x, values }) => {
      const t = timeOf(raw);
      const label = t !== null && (seen.get(x) ?? 0) > 1 ? `${x}, ${new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : x;
      return { key, x: label, values };
    }),
  };
}
