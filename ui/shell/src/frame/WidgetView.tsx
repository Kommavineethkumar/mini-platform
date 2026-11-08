// WidgetData drawn by the shell itself, in the compact form the sidebar and the Widget Gallery use (AK19: no app frame, no iframe).
// The caller passes data that has already been through the audience filter (state/widgetAudience.ts), so this file only draws.
import "./widgetView.css";
import { Icon } from "@mini/kit";
import type { WidgetData, WidgetItem } from "@mini/types";
import { lockLines } from "../state/lockWidgets";

export interface WidgetViewProps {
  data: WidgetData;
  /** Most rows of a list, table or timeline. */
  rows?: number;
  /** Buttons and links are drawn as plain text when false (the gallery's previews are never interactive). */
  interactive?: boolean;
  onOpen?: (open: NonNullable<WidgetItem["open"]>) => void;
  onAction?: (action: NonNullable<WidgetItem["action"]>) => void;
}

const TINT: Record<string, string> = { accent: "var(--accent)", agent: "var(--agent)", ok: "var(--ok-ink)", warn: "var(--warn-ink)", danger: "var(--danger-ink)" };
const tint = (t?: string) => (t && TINT[t]) || undefined;

/** Markdown reduced to plain lines: a widget in the sidebar shows text, never HTML. */
export function plainLines(md: string, max: number): string[] {
  return md.split(/\r?\n/).map((l) => l.replace(/^\s*(#{1,6}|[-*+]|\d+\.)\s+/, "").replace(/[*_`>]/g, "").trim()).filter(Boolean).slice(0, max);
}

/** Points of the first series as an SVG path scaled to a 100 x 28 box. */
export function sparkPath(points: [number | string, number][] | undefined): string {
  const ys = (points ?? []).map((p) => p[1]).filter((n) => Number.isFinite(n));
  if (ys.length < 2) return "";
  const lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  return ys.map((y, i) => `${i ? "L" : "M"}${((i / (ys.length - 1)) * 100).toFixed(1)} ${(26 - ((y - lo) / span) * 24).toFixed(1)}`).join(" ");
}

function Row({ it, p }: { it: WidgetItem; p: WidgetViewProps }) {
  const body = (
    <>
      {it.icon && <Icon name={it.icon} size={13} color={tint(it.tint)} />}
      <span class="wv-t"><span class="wv-title">{it.title}</span>{it.subtitle && <span class="wv-sub">{it.subtitle}</span>}</span>
      {it.badge && <span class="wv-badge num" style={{ color: tint(it.tint) }}>{it.badge}</span>}
    </>
  );
  if (p.interactive && it.open && p.onOpen) return <button type="button" class="wv-row" onClick={() => p.onOpen!(it.open!)}>{body}</button>;
  return (
    <div class="wv-row">
      {body}
      {p.interactive && it.action && p.onAction && <button type="button" class="wv-act" onClick={() => p.onAction!(it.action!)}>{it.action.label}</button>}
    </div>
  );
}

export function WidgetView(p: WidgetViewProps) {
  const d = p.data;
  const max = p.rows ?? 3;
  switch (d.kind) {
    case "metric":
      return (
        <div class="wv wv-metric">
          <div class="wv-value num">{d.value ?? "–"}{d.unit && <span class="wv-unit">{d.unit}</span>}</div>
          {d.delta && <div class="wv-delta num" style={{ color: d.delta.good === undefined ? undefined : d.delta.good ? "var(--ok-ink)" : "var(--danger-ink)" }}>{d.delta.value > 0 ? "+" : ""}{d.delta.value}</div>}
          {d.caption && <div class="wv-cap">{d.caption}</div>}
        </div>
      );
    case "list": case "timeline": {
      const items = (d.items ?? []).slice(0, max);
      return items.length ? <div class="wv wv-list">{items.map((it, i) => <Row key={it.id ?? i} it={it} p={p} />)}</div> : <Empty text="Nothing here." />;
    }
    case "chart": {
      const s = d.series?.[0];
      const path = sparkPath(s?.points);
      return (
        <div class="wv wv-chart">
          {path ? <svg viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={s?.name ? `${s.name} over time` : "Trend"}><path d={path} fill="none" stroke="var(--accent)" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round" /></svg> : <Empty text="Not enough data yet." />}
          {s?.name && <div class="wv-cap">{s.name}</div>}
        </div>
      );
    }
    case "table": {
      const rows = (d.rows ?? []).slice(0, max);
      return (
        <div class="wv wv-table" role="table">
          {d.columns && <div class="wv-tr wv-th" role="row">{d.columns.map((c) => <span role="columnheader">{c}</span>)}</div>}
          {rows.map((r) => <div class="wv-tr" role="row">{r.map((c) => <span role="cell" class="num">{String(c)}</span>)}</div>)}
        </div>
      );
    }
    case "markdown": {
      const lines = plainLines(d.markdown ?? "", max);
      return lines.length ? <div class="wv wv-md">{lines.map((l) => <p>{l}</p>)}</div> : <Empty text="Nothing here." />;
    }
    case "progress": {
      const pr = d.progress;
      const pct = pr && pr.max > 0 ? Math.max(0, Math.min(100, (pr.value / pr.max) * 100)) : 0;
      return (
        <div class="wv wv-progress">
          <div class="wv-bar" role="progressbar" aria-valuemin={0} aria-valuemax={pr?.max ?? 100} aria-valuenow={pr?.value ?? 0} aria-label={pr?.label ?? d.title}><span style={{ width: `${pct}%` }} /></div>
          {pr?.label && <div class="wv-cap">{pr.label}</div>}
        </div>
      );
    }
    default:
      return <Empty text={d.empty?.text ?? "Nothing here."} action={p.interactive ? d.empty?.action : undefined} onAction={p.onAction} />;
  }
}

function Empty({ text, action, onAction }: { text: string; action?: WidgetItem["action"]; onAction?: WidgetViewProps["onAction"] }) {
  return <div class="wv wv-empty">{text}{action && onAction && <button type="button" class="wv-act" onClick={() => onAction(action)}>{action.label}</button>}</div>;
}

/**
 * A widget at the `redacted` level (Presenting, a locked or shared screen): the lines the app did not mark private, a bar where something
 * private was, and one sentence saying why. The data is the output of the shared redaction function; nothing here is a button.
 */
export function RedactedView({ data, limitedBy, rows = 3 }: { data: Record<string, unknown>; limitedBy?: string; rows?: number }) {
  const lines = lockLines(data).slice(0, rows);
  const count = typeof data.count === "number" ? data.count : undefined;
  const why = limitedBy === "locked" ? "locked" : limitedBy === "team" ? "on a team display" : "presenting";
  return (
    <div class="wv wv-rd">
      {lines.length > 0
        ? lines.map((l) => (l.text !== undefined ? <div class="wv-rd-line">{l.text}</div> : <div class="wv-rd-bar" aria-hidden="true" />))
        : <div class="wv-rd-bar" aria-hidden="true" />}
      <div class="wv-cap">{count !== undefined ? `${count} ${count === 1 ? "item" : "items"}, hidden while ${why}` : `Hidden while ${why}`}</div>
    </div>
  );
}
