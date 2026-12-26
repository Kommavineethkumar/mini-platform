// A chart in an answer: its title, the names of its series to put away and bring back, the drawing, and three quiet buttons.
import { IconButton, IconSwapButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { type Chart, type ChartType, sameUnit, TYPE_NAMES, typesFor } from "../../core/pieces/chart";
import { drawable, shownSeries } from "../../core/pieces/draw";
import { copyText } from "../copy";
import { lazyModule } from "../lazy";
import { ChartPlot, swatch } from "./ChartPlot";
import { choose, chosenFor, openInTables, useTablesHere } from "./host";
import { copyPicture, saveCsv, savePicture, tsvOf } from "./out";
import "./pieces.css";

export const LazyPieceView = lazyModule(() => import("./PieceView").then((m) => m.PieceView));

/** Which series are away after `k` was pressed. Two of a different unit are never shown together: pressing one brings its own kind. */
export function pressed(chart: Chart, type: ChartType, hidden: ReadonlySet<number>, k: number): Set<number> {
  const all = drawable(chart), on = shownSeries(chart, hidden), unit = all[k]?.unit;
  if (type === "shares") return new Set(all.flatMap((_, i) => (i === k ? [] : [i])));
  if (on.includes(k)) return on.length < 2 ? new Set(all.flatMap((s, i) => (unit && sameUnit(s.unit, unit) ? [] : [i]))) : new Set([...hidden, k]);
  const lead = all[on[0] ?? 0]?.unit;
  return unit && lead && sameUnit(unit, lead) ? new Set([...hidden].filter((i) => i !== k)) : new Set(all.flatMap((s, i) => (unit && sameUnit(s.unit, unit) ? [] : [i])));
}

export function Legend({ chart, type, hidden, onHidden }: { chart: Chart; type: ChartType; hidden: ReadonlySet<number>; onHidden: (h: ReadonlySet<number>) => void }) {
  const all = drawable(chart), on = type === "shares" ? shownSeries(chart, hidden).slice(0, 1) : shownSeries(chart, hidden);
  if (all.length < 2) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: buttons that show and hide, not a set of form fields
    <div class="pc-names pc-off" role="group" aria-label="What is drawn">
      {all.map((s, k) => <button key={k} type="button" aria-pressed={on.includes(k)} title={on.includes(k) ? (on.length > 1 ? `Hide ${s.name}` : `Showing ${s.name}`) : `Show ${s.name}`} onClick={() => onHidden(pressed(chart, type, hidden, k))}>{swatch(type === "shares" ? "ink" : `s${k}`)}<span dir="auto">{s.name}</span></button>)}
      {chart.series.length > all.length && <span class="pc-more">{chart.series.length - all.length} more in the numbers</span>}
    </div>
  );
}

const under = (el: Element) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.right - 220), y: Math.round(r.bottom + 4) }; };

export function ChartPiece({ chart, id, live, inert, onTable }: { chart: Chart; /** What its choices are kept by. */ id: string; live?: boolean | undefined; inert?: boolean | undefined; /** Back to the table it was made from. */ onTable?: () => void }) {
  const was = useMemo(() => chosenFor(id), [id]), can = typesFor(chart), root = useRef<HTMLElement>(null);
  const [asked, setAsked] = useState<ChartType | undefined>(was.type as ChartType | undefined), type = asked && can.includes(asked) ? asked : chart.type;
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set(was.hidden)), [numbers, setNumbers] = useState(!!was.numbers);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [full, setFull] = useState(false), tables = useTablesHere();
  const name = chart.title || "Chart", hide = (h: ReadonlySet<number>) => { setHidden(h); choose(id, { hidden: [...h] }); }, look = (t: ChartType) => { setAsked(t); choose(id, { type: t }); };
  const show = (on: boolean) => { setNumbers(on); choose(id, { numbers: on }); }, then = (fn: () => void) => () => { setMenu(null); fn(); };
  const picture = (go: typeof copyPicture | typeof savePicture) => then(() => { if (root.current) void go(root.current, chart, type, hidden); });
  return (
    <figure ref={root} class="pc" aria-label={`Chart: ${name}`}>
      <div class="pc-head">
        <figcaption class={chart.title ? "pc-title" : "pc-title none"} dir="auto">{chart.title || (chart.series.length === 1 ? chart.series[0]?.name : "")}</figcaption>
        <div class="pc-tools pc-off">
          {onTable && <IconButton icon="columns" size={15} label="Show the table" onClick={onTable} />}
          <IconSwapButton icon="copy" activeIcon="check" size={15} label="Copy the numbers" activeLabel="Copied" onClick={() => copyText(tsvOf(chart.rows))} />
          <IconButton icon="popout" size={15} label="Open full size" onClick={() => setFull(true)} />
          <IconButton icon="more" size={15} label="Chart options" haspopup="menu" expanded={!!menu} onClick={(e?: MouseEvent) => { const el = (e?.currentTarget as Element | null) ?? root.current?.querySelector(".pc-tools"); setMenu(menu || !el ? null : under(el)); }} />
        </div>
      </div>
      <Legend chart={chart} type={type} hidden={hidden} onHidden={hide} />
      <ChartPlot chart={chart} type={type} hidden={hidden} live={live} />
      {chart.note && <p class="pc-note" dir="auto">{chart.note}</p>}
      {chart.rows.rows.length > chart.labels.length && chart.labels.length >= 400 && <p class="pc-note">The first {chart.labels.length} of {chart.rows.rows.length} rows are drawn.</p>}
      {numbers && <PlainRows chart={chart} />}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} label="Chart options" onClose={() => setMenu(null)}>
          {can.map((t) => <MenuItem key={t} check={t === type} onClick={then(() => look(t))}>{TYPE_NAMES[t]}</MenuItem>)}
          <MenuSep />
          {!onTable && <MenuItem icon="columns" onClick={then(() => show(!numbers))}>{numbers ? "Hide the numbers" : "Show the numbers"}</MenuItem>}
          <MenuItem icon="copy" onClick={picture(copyPicture)}>Copy as a picture</MenuItem>
          <MenuItem icon="download" onClick={picture(savePicture)}>Save as a picture</MenuItem>
          {tables && !inert ? <MenuItem icon="popout" onClick={then(() => void openInTables(name, chart.rows))}>Open in Tables</MenuItem> : <MenuItem icon="download" onClick={then(() => saveCsv(name, chart.rows))}>Save the numbers (CSV)</MenuItem>}
        </Popover>
      )}
      {full && <LazyPieceView rows={chart.rows} chart={chart} name={name} start="chart" type={type} hidden={hidden} onType={look} onHidden={hide} inert={inert} onClose={() => setFull(false)} />}
    </figure>
  );
}

/** The numbers under the drawing, for whoever would rather read them. */
function PlainRows({ chart }: { chart: Chart }) {
  const { head, rows } = chart.rows, right = (c: number) => chart.series.some((s) => s.name === head[c]);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table is scrolled with the arrow keys
    <section class="md-table-wrap pc-numbers" tabIndex={0} aria-label={`Numbers of ${chart.title || "the chart"}`}>
      <table class="md-table">
        <thead><tr>{head.map((h, c) => <th key={c} scope="col" class="short" style={right(c) ? { textAlign: "right" } : undefined}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{head.map((_, c) => <td key={c} style={right(c) ? { textAlign: "right" } : undefined}>{r[c]}</td>)}</tr>)}</tbody>
      </table>
    </section>
  );
}

/** While the first rows are still on their way: the room the chart will take, so nothing jumps when it comes. */
export function ChartComing({ title }: { title: string }) {
  return (
    <figure class="pc" aria-label={title ? `Chart: ${title}` : "Chart"} aria-busy="true">
      <div class="pc-head"><figcaption class="pc-title" dir="auto">{title || "Drawing a chart…"}</figcaption></div>
      <div class="pc-coming" aria-hidden="true">{[42, 66, 54, 82, 61, 74, 48].map((h, i) => <i key={i} style={{ height: `${h}%`, animationDelay: `${i * 90}ms` }} />)}</div>
    </figure>
  );
}
