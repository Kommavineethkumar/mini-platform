// The one line a folded widget says under its title in the sidebar, for every kind of widget: a person reads it without unfolding.
// What the app says at a glance comes first, as on the top bar's chip ("1 of 4"), so the two never disagree; without a glance the line
// is made from what the card would show. Only for data the person sees in full: at any other level the caller has its own words.
import { localKeys, plainLines, wgNumber } from "@mini/kit";
import type { WidgetData } from "@mini/types";

const both = (...parts: (string | undefined)[]): string => parts.filter(Boolean).join(" · ");

/** A figure with its words: "20 tabs", "372 MB in use". A subtitle that starts with a number of its own is said alone. */
function figure(d: WidgetData): string | undefined {
  if (typeof d.value === "string" && !d.value.trim()) return d.subtitle;
  if (d.value === undefined) return d.subtitle;
  if (d.subtitle && typeof d.value !== "number") return d.subtitle;
  return `${wgNumber(d.value)} ${d.subtitle ?? d.unit ?? ""}`.trim();
}

function made(d: WidgetData): string | undefined {
  const items = d.items ?? [];
  switch (d.kind) {
    case "list": case "timeline":
      return (d.value === undefined && !d.subtitle ? undefined : figure(d)) ?? (d.value === "" ? items[0]?.title : `${items.length} ${items.length === 1 ? "item" : "items"}`);
    case "metric": return d.subtitle ?? (d.value === undefined ? undefined : both(`${wgNumber(d.value)}${d.unit ? ` ${d.unit}` : ""}`, d.caption));
    case "progress": return d.progress && both(`${wgNumber(d.progress.value)} of ${wgNumber(d.progress.max)}`, d.progress.label);
    case "chart": {
      const last = d.value ?? d.series?.[0]?.points.at(-1)?.[1];
      return d.subtitle ?? (last === undefined || last === "" ? undefined : both(`${wgNumber(last)}${d.unit ? ` ${d.unit}` : ""}`, d.caption ?? d.series?.[0]?.name));
    }
    case "table": { const n = d.rows?.length ?? 0; return d.subtitle ?? `${n} ${n === 1 ? "row" : "rows"}`; }
    case "markdown": return d.subtitle ?? plainLines(d.markdown ?? "", 1)[0];
    case "empty": return d.empty?.text;
  }
}

/** Kinds whose own figure says more than the glance does: an amount, a chart's words. */
const SAYS_ITSELF = new Set<WidgetData["kind"]>(["metric", "chart", "table", "markdown"]);

export function restLine(d: WidgetData): string | undefined {
  const glance = d.glance?.text, own = made(d);
  const line = SAYS_ITSELF.has(d.kind) ? own ?? glance : glance ?? own;
  return line ? localKeys(line) : undefined;
}
