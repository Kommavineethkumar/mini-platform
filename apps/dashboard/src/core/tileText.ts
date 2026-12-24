// "Send to…" on a tile: what it says, as something another app can take. Pure. A page goes as a page, everything else as text a
// person could have typed. What a widget marks private stays out, as does its look, its buttons and where its rows open.
import type { QuickLink } from "./builtins";
import { fmtNumber, fmtX } from "./format";
import { pinOf, pinTitle, webUrl } from "./pins";
import type { Instance, WidgetData, WidgetItem } from "./types";

export interface TileSend { intent: "share.url" | "share.text" | "share.file"; data: Record<string, unknown> }

const MAX_TEXT = 60_000;
const one = (s: string | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();
const cell = (v: string | number | undefined): string => one(String(v ?? "")).replace(/\|/g, "/");
const when = (t: number | undefined): string => {
  if (typeof t !== "number" || !Number.isFinite(t)) return "";
  const d = new Date(t);
  return `${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
};

const row = (i: WidgetItem, timed: boolean): string => `- ${[one(i.title), one(i.subtitle), one(i.badge), timed ? when(i.time) : ""].filter(Boolean).join(" · ")}`;

/** A widget's own content in words, or "" when it has none to give. */
export function widgetText(d: WidgetData): string {
  if (d.private) return "";
  const lines: string[] = [];
  if (d.subtitle) lines.push(one(d.subtitle), "");
  switch (d.kind) {
    case "list": case "timeline": {
      const rows = (d.items ?? []).filter((i) => !i.private && one(i.title));
      if (!rows.length) return "";
      lines.push(...rows.map((i) => row(i, d.kind === "timeline")));
      break;
    }
    case "table": {
      if (!d.rows?.length) return "";
      const cols = d.columns ?? d.rows[0].map(() => "");
      lines.push(`| ${cols.map(cell).join(" | ")} |`, `|${cols.map(() => " --- ").join("|")}|`, ...d.rows.map((r) => `| ${cols.map((_, i) => cell(r[i])).join(" | ")} |`));
      break;
    }
    case "markdown": if (!d.markdown?.trim()) return ""; lines.push(d.markdown.trim()); break;
    case "metric": if (d.value === undefined) return ""; lines.push([typeof d.value === "number" ? fmtNumber(d.value) : one(d.value), one(d.unit), one(d.caption)].filter(Boolean).join(" ")); break;
    case "progress": if (!d.progress) return ""; lines.push([`${fmtNumber(d.progress.value)} of ${fmtNumber(d.progress.max)}`, one(d.progress.label)].filter(Boolean).join(" ")); break;
    case "chart": {
      const series = (d.series ?? []).filter((s) => s.points.length);
      if (!series.length) return "";
      for (const s of series) lines.push(...(s.name && series.length > 1 ? [`${one(s.name)}:`] : []), ...s.points.map(([x, y]) => `- ${fmtX(x)}: ${fmtNumber(y)}`));
      break;
    }
    default: return "";
  }
  return lines.join("\n").trim().slice(0, MAX_TEXT);
}

/** The Dashboard's own view params that show this tile again: what `back` carries, an id and nothing else. */
export const tileBack = (id: string): { view: string; params: { tile: string } } => ({ view: "main", params: { tile: id } });

/**
 * What a tile sends, or null when it has nothing to read. `data` is what the tile shows, already through the audience check;
 * `title` what it is called on the Dashboard.
 */
export function tileSend(inst: Instance, data: unknown, title: string): TileSend | null {
  const back = tileBack(inst.id);
  const pin = pinOf(inst);
  if (pin?.kind === "file") return null; // it is sent from Files, where it is
  if (pin?.kind === "page") return { intent: "share.url", data: { url: pin.url, title: inst.title ?? pinTitle(pin), ...(pin.excerpt ? { excerpt: pin.excerpt } : {}), back } };
  if (pin?.kind === "note") return { intent: "share.text", data: { text: pin.text, title, back } };
  if (inst.ref.t === "builtin" && inst.ref.id === "links") {
    const links = (Array.isArray(inst.input?.links) ? (inst.input.links as QuickLink[]) : []).flatMap((l) => { const url = webUrl(l?.url); return url ? [`- [${one(l.title) || url}](${url})`] : []; });
    return links.length ? { intent: "share.text", data: { text: links.join("\n"), title, back } } : null;
  }
  if (inst.ref.t !== "app" && inst.ref.t !== "custom") return null;
  if (!data || typeof data !== "object") return null;
  const text = widgetText(data as WidgetData);
  return text ? { intent: "share.text", data: { text, title, back } } : null;
}
