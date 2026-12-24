import { useEffect, useState } from "preact/hooks";
import { Banner, BotAvatar, Icon, IconButton, Segmented } from "@mini/kit";
import { firstGrapheme } from "@mini/types";
import { checkWidgetData, checkWidgetDef, sparkPath, tileModel, widgetDataOk, type TileSize, type WidgetData, type WidgetDef, type WidgetDiagnostic, type WidgetItem } from "../core/widget";
import type { RunResult } from "./usePreview";

type Source = "live" | "sample";
const SIZE_NAME: Record<TileSize, string> = { s: "small", m: "medium", l: "large" };

/** A row's face: drawn in place of an icon, at the size the Dashboard draws it, so the row keeps its height. A row without a usable seed draws as before. */
function rowFace(a: WidgetItem["avatar"]) {
  if (!a || typeof a !== "object" || typeof a.seed !== "string" || !a.seed) return null;
  const glyph = typeof a.glyph === "string" ? firstGrapheme(a.glyph) : "";
  return <BotAvatar seed={a.seed} hue={typeof a.hue === "number" ? a.hue : undefined} glyph={glyph || undefined} icon={typeof a.icon === "string" ? a.icon : undefined} size="xs" />;
}

function rowText(it: WidgetItem, detail: boolean) {
  return <span class="wl-t"><span class="ell">{it.title}</span>{detail && it.subtitle && <span class="muted small ell">{it.subtitle}</span>}</span>;
}

/** One Dashboard tile, drawn the way the shell draws widget data: text only, cut to the rows that fit the size. */
export function WidgetTile({ title, data, size }: { title: string; data: unknown; size: TileSize }) {
  const m = tileModel(data, size);
  const d = (m.kind === "invalid" ? {} : data) as WidgetData;
  return (
    <article class="tile" data-size={size} data-kind={m.kind} aria-label={`${title} widget, ${SIZE_NAME[size]} tile`}>
      <header class="tile-h"><b class="ell">{title}</b>{d.subtitle && <span class="muted ell">{d.subtitle}</span>}</header>
      <div class="tile-b">
        {m.kind === "invalid" && <p class="muted">The Dashboard would not draw this. See the problems below.</p>}
        {m.kind === "metric" && (
          <div class="metric"><span class="mv num">{String(d.value)}</span>{d.unit && <span class="mu">{d.unit}</span>}{d.caption && <div class="muted ell tile-cap">{d.caption}</div>}</div>
        )}
        {(m.kind === "list" || m.kind === "timeline") && (m.items.length ? (
          <ul class="wl">
            {m.items.map((it, k) => { const face = rowFace(it.avatar); return (
              <li key={it.id ?? k}>
                {face ? <span class="wl-l">{face}{rowText(it, m.detail)}</span> : rowText(it, m.detail)}
                {it.badge && <span class={`num small tint-${it.tint ?? "none"}`}>{it.badge}</span>}
              </li>
            ); })}
          </ul>
        ) : <p class="muted">{m.emptyText}</p>)}
        {m.kind === "chart" && (sparkPath(d.series?.[0]?.points)
          ? <svg class="spark" viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={`${d.series?.[0]?.name ?? "Trend"} over time`}><path d={sparkPath(d.series?.[0]?.points)} fill="none" stroke="var(--accent)" stroke-width="1.5" vector-effect="non-scaling-stroke" /></svg>
          : <p class="muted">Not enough data yet.</p>)}
        {m.kind === "table" && (
          <table class="wt"><thead><tr>{(d.columns ?? []).map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead><tbody>{m.tableRows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} class="num">{String(c)}</td>)}</tr>)}</tbody></table>
        )}
        {m.kind === "markdown" && (m.lines.length ? m.lines.map((l, k) => <p key={k} class="ell">{l}</p>) : <p class="muted">{m.emptyText}</p>)}
        {m.kind === "progress" && <div><progress max={100} value={m.percent} aria-label={d.progress?.label ?? title} />{d.progress?.label && <div class="muted small">{d.progress.label}</div>}</div>}
        {m.kind === "empty" && <p class="muted">{m.emptyText}{d.empty?.action && <span class="tile-act">{d.empty.action.label}</span>}</p>}
      </div>
      {(m.footer || m.hidden > 0) && <footer class="tile-f muted small ell">{m.footer || `${m.hidden} more`}</footer>}
    </article>
  );
}

/** The problems with a widget's data, each naming the field. Announced, because they change when the code does. */
export function WidgetDiagnostics({ list }: { list: WidgetDiagnostic[] }) {
  if (!list.length) return <Banner tone="ok">Valid widget data: the Dashboard will draw it.</Banner>;
  return (
    <ul class="issues" role="status" aria-label="Widget data problems">
      {list.map((d, k) => (
        <li key={k} class={`issue ${d.severity}`}>
          <span class="sev"><Icon name={d.severity === "error" ? "x" : "warn"} size={12} /><span>{d.severity === "error" ? "Error" : "Warning"}</span></span>
          <span class="msg">{d.path && <code>{d.path}</code>} {d.message}</span>
        </li>
      ))}
    </ul>
  );
}

/** The widget simulator: pick a widget, a size and where its data comes from, and see the tile with what is wrong with the data. */
export function WidgetSimulator({ widgets, run }: { widgets: WidgetDef[]; run: (action: string, input?: unknown) => Promise<RunResult> }) {
  const [id, setId] = useState(widgets[0]?.id ?? "");
  const [size, setSize] = useState<TileSize>("s");
  const [source, setSource] = useState<Source>("live");
  const [res, setRes] = useState<RunResult | null>(null);
  const w = widgets.find((x) => x.id === id) ?? widgets[0];
  const refresh = () => { if (w) { setRes(null); void run(w.action).then(setRes); } };
  useEffect(refresh, [w?.action]);
  if (!w) return <p class="muted pad">No widget yet.</p>;

  const live = source === "live";
  const waiting = live && !res;
  const failed = live && res && !res.ok;
  const data = live ? res?.output : w.preview;
  const diagnostics = waiting || failed ? [] : [...checkWidgetData(data), ...checkWidgetDef(w).filter((d) => !d.path.startsWith("preview") || !live)];
  const offered = !w.sizes?.length || w.sizes.includes(size);
  return (
    <div class="stage pad" data-widget-sim>
      <div class="row-gap">
        {widgets.length > 1 && <Segmented label="Widget" value={w.id} onChange={setId} items={widgets.map((x) => ({ value: x.id, label: x.title }))} />}
        <Segmented<TileSize> kind="choice" label="Tile size" value={size} onChange={setSize} items={[{ value: "s", label: "Small" }, { value: "m", label: "Medium" }, { value: "l", label: "Large" }]} />
        <Segmented<Source> kind="choice" label="Widget data" value={source} onChange={setSource} items={[{ value: "live", label: "Live" }, { value: "sample", label: "Sample" }]} />
        {live && <IconButton icon="refresh" label="Refresh widget" onClick={refresh} />}
      </div>
      <div class="dash" role="group" aria-label="Dashboard">
        {waiting ? <p class="muted">Running {w.action}…</p>
          : failed ? <p class="danger" role="alert">{w.action} failed: {res!.error?.message}</p>
          : <WidgetTile title={(widgetDataOk(checkWidgetData(data)) && (data as WidgetData).title) || w.title} data={data} size={size} />}
      </div>
      {!offered && <Banner class="note" tone="warn" role="status">This widget does not offer the {SIZE_NAME[size]} size. Add "{size}" to its sizes to allow it.</Banner>}
      {!waiting && !failed && <WidgetDiagnostics list={diagnostics} />}
      <p class="muted small">
        {live ? `Live runs ${w.action} in the preview's worker, with its pretend storage.` : "Sample is the preview in manifest.json: what the Widget Gallery shows before the widget is added."}
        {" "}The Dashboard refreshes a widget every {w.refreshSec ?? 60} seconds at most.
      </p>
    </div>
  );
}
