// What a widget shows now, as plain text to paste in a message: its title, its figure, how it stands, its rows and its days. Only made
// from data the person sees in full (state/widgetAudience.ts decides), and only while there is something to say: "" otherwise.
import { countedDown, dayCells, dayValue, localKeys, plainLines, wgAgo, wgNumber, wgWhen } from "@mini/kit";
import { updatedAgo, type WidgetData, type WidgetDays, type WidgetItem, type WidgetState } from "@mini/types";

/** The parts of a widget's state that its text needs. */
export type WidgetTextEntry = Pick<WidgetState, "status" | "updatedAt"> & { data?: WidgetData | null };

const oneLine = (s: unknown): string => (typeof s === "string" || typeof s === "number" ? localKeys(String(s)).replace(/\s+/g, " ").trim() : "");
const both = (parts: unknown[]): string => [...new Set(parts.map(oneLine).filter(Boolean))].join(" · ");
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The figure with its label ("3 open, 2 overdue", "372 MB", "2 of 8"), then what stands beside it. */
function figure(d: WidgetData): string {
  const last = d.kind === "chart" ? d.series?.[0]?.points.at(-1)?.[1] : undefined;
  const value = d.value ?? last, n = value === undefined || oneLine(value) === "" ? "" : wgNumber(value);
  const change = isNum(d.delta?.value) && d.delta.value !== 0 ? `${d.delta.value > 0 ? "up" : "down"} ${wgNumber(Math.abs(d.delta.value))}` : "";
  const p = d.progress && isNum(d.progress.value) && isNum(d.progress.max) ? `${wgNumber(d.progress.value)} of ${wgNumber(d.progress.max)}` : "";
  // A list's words are the end of its figure, as on its card; words with a figure of their own stand alone.
  const ends = n && !d.unit && (d.kind === "list" || d.kind === "timeline") && d.subtitle && !/^\d/.test(d.subtitle);
  return both([ends ? `${n} ${d.subtitle}` : n && d.unit ? `${n} ${d.unit}` : n, change, p, d.progress?.label, ends ? "" : d.subtitle, d.caption, d.kind === "chart" && !d.caption ? d.series?.[0]?.name : ""]);
}

/** "Mon 3, Tue 5". Past a week the names of the days would come twice, so the app's own sentence stands alone. */
function strip(days: WidgetDays): string {
  const cells = dayCells(days), [y = 0, m = 1, day = 1] = String(days.from).split("-").map(Number);
  if (cells.length > 7) return "";
  return cells.flatMap((_, i) => {
    const at = new Date(Date.UTC(y, m - 1, day + i)), says = oneLine(dayValue(days, cells, i));
    return says && !Number.isNaN(at.getTime()) ? [`${at.toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" })} ${says}`] : [];
  }).join(", ");
}

const hasDays = (it: { days?: WidgetDays }): boolean => dayCells(it.days).length > 0;

/** The words apps put on a row that is ticked. */
const SAYS_DONE = /^(done|completed|ticked|packed)$/i;

function row(it: WidgetItem, timeline: boolean, now: number): string {
  // The check alone says nothing (a packing list wears it too): the row's own word for done does.
  const done = it.action?.icon !== "check" && [it.badge, it.subtitle].some((w) => SAYS_DONE.test(oneLine(w)));
  const at = isNum(it.endsAt) && !timeline ? wgWhen(it.endsAt, now) : isNum(it.time) ? (timeline ? wgWhen(it.time, now) : wgAgo(it.time, now)) : "";
  return `${done ? "✓" : "-"} ${both([it.title, ...(done ? [it.subtitle, it.badge].filter((w) => !SAYS_DONE.test(oneLine(w))) : [it.badge]), at, done ? "" : it.subtitle, hasDays(it) ? it.days?.text : ""])}`;
}

/** `entry` is what the host last read for the widget, already through the audience filter. "" when there is nothing to copy. */
export function widgetText(entry: WidgetTextEntry, title: string, now = Date.now()): string {
  if (!entry.data || entry.status === "error" || entry.status === "off" || entry.status === "loading" || entry.data.kind === "empty") return "";
  const d = countedDown(entry.data, now);
  const items = (d.items ?? []).filter((it) => oneLine(it.title)), listed = d.kind === "list" || d.kind === "timeline";
  const cells = !items.some(hasDays) && d.days ? dayCells(d.days) : [];
  const more = d.kind === "list" && !d.unit && isNum(d.value) && items.length ? Math.max(0, d.value - items.length) : 0;
  const days = cells.length && d.days ? [oneLine(d.days.text), strip(d.days)] : [];
  const rows = [
    ...items.map((it) => row(it, d.kind === "timeline", now)),
    ...(d.kind === "table" ? [d.columns ?? [], ...(d.rows ?? [])].map((r) => r.map((c) => (typeof c === "number" ? wgNumber(c) : oneLine(c))).filter(Boolean).join(" · ")) : []),
    ...(d.kind === "markdown" ? plainLines(d.markdown ?? "", 200) : []),
    ...(more ? [`+${wgNumber(more)} more`] : []),
  ].filter(Boolean);
  const head = figure(d);
  const nothing = listed ? !items.length && !days.length : d.kind === "table" ? !d.rows?.length : !head && !rows.length && !days.length;
  if (nothing) return "";
  // What is not of now says so: whoever reads the message cannot see the widget.
  const old = entry.status === "stale" || entry.status === "paused" ? updatedAgo(entry.updatedAt, now) : "";
  return [oneLine(title), head, ...rows, ...days, old].filter(Boolean).join("\n");
}
