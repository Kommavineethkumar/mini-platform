// The summary: the rows of a table put together by one or two columns, with another one across, and a figure in every cell. What is
// chosen is asked.ts, the figures are `cross` of the shared package, Lines.tsx draws them and Pills.tsx is the line of choices. It
// changes nothing in the table: pressing a figure keeps its rows and shows them there.
import { Button, Icon } from "@mini/kit";
import type { Filter } from "@mini/tables";
import { cross, type CrossLine, keep, leftOf } from "@mini/tables/ask";
import { leftWords } from "@mini/tables/view";
import { useMemo } from "preact/hooks";
import { has } from "../../asking";
import { comeTo } from "../come";
import { TABLE } from "../look";
import type { ViewProps } from "../registry";
import { type Asked, byOf, type Col, colsIn, isOpen, linesOf, pack, readAsked, startOn, STEPS } from "./asked";
import { Lines } from "./Lines";
import { AcrossPill, RowsPill, ShowPill } from "./Pills";
import "./summary.css";

/** So many closed or opened groups are remembered one by one. */
const MOST_BUT = 300;

export function SummaryView({ desk, file, view, set, onSet, onRow }: ViewProps) {
  const { shown, rows } = view, start = shown.rows ? startOn(file, file.sheet, shown) : null;
  const asked = useMemo(() => (start ? readAsked(shown, set, start) : null), [shown, set, start]);
  // Closing a group or another order is no reason to add everything up again.
  const what = asked ? JSON.stringify([asked.rows, asked.across, asked.figures]) : "";
  const x = useMemo(() => (asked ? cross(shown, asked, rows) : null), [shown, rows, what]);
  const lines = useMemo(() => (x && asked ? linesOf(x, asked) : []), [x, asked]), cols = useMemo(() => (x ? colsIn(x) : []), [x]);
  const notes = useMemo(() => (x ? [...new Set(x.ask.figures.map((f) => leftWords(shown, { question: { measure: f.measure }, left: leftOf(shown, f.measure, x.rows) })).filter(Boolean))] : []), [x]);
  if (!asked || !x) return <div class="center" role="status"><Icon name="columns" size={22} /><p>There are no rows to put together yet.</p><Button onClick={() => desk.setLook(TABLE)}>Go to the table</Button></div>;

  const change = (next: Partial<Pick<Asked, "rows" | "across" | "figures">>) => {
    const now = { ...asked, ...next };
    // An order by a column of figures that is no longer there is no order, and other groups are open to begin with.
    onSet({ ...pack(shown, now), ...(asked.sort?.name && !next.rows ? {} : { sort: undefined }), ...(next.rows && next.rows[0].column !== asked.rows[0].column ? { folded: undefined } : {}) });
  };
  const fold = (line: CrossLine) => { const { all, but } = asked.folded, next = but.includes(line.label) ? but.filter((l) => l !== line.label) : [...but, line.label].slice(-MOST_BUT); onSet({ folded: next.length || all ? { all, but: next } : undefined }); };
  const show = (line: CrossLine, col: Col) => {
    const f = x.ask.figures[col.figure], more: Filter[] = x.filters(line, col.c).filter((c) => !has(view.only, c)), before = view.only;
    // "The 5 highest" of fewer rows are other ones, and so may be a group of an answer: there the first of the rows is shown among them.
    if (more.length && view.asked && (view.asked.pick || view.asked.groupsWhere || (view.chosen && view.chosen !== "all"))) { const those = new Set(keep(shown, more)); onRow(rows.find((r) => those.has(r)) ?? rows[0], f.measure.of === "rows" ? undefined : f.measure.column); return; }
    if (more.length) desk.setOnly([...before, ...more]);
    const sheet = file.sheet, wide = shown.columns.length, after = JSON.stringify(desk.view()?.only);
    const now = desk.view(), said = [line.a < 0 ? "" : line.b < 0 ? "" : x.first.find((l) => l.a === line.a)?.label, line.a < 0 ? "" : line.label, col.c < 0 ? "" : x.acrossLabel(col.c)].filter(Boolean).join(", ");
    onRow(now?.rows[0] ?? 0, f.measure.of === "rows" ? undefined : f.measure.column);
    if (more.length) desk.said(`Showing only the rows of ${said.length > 60 ? `${said.slice(0, 59)}…` : said}`, "Back to the summary", () => { void comeTo(desk, file, sheet).then((there) => {
      const v = desk.view();
      if (!there || !v) return;
      // Conditions that were changed since are the person's own, and so are the columns.
      if (JSON.stringify(v.only) === after && v.shown.columns.length === wide) desk.setOnly(before);
      desk.setLook("summary");
    }); });
  };
  const { across } = asked, step = across?.every, coarser = step && x.acrossAll > x.across.length ? STEPS[STEPS.findIndex((s) => s.value === step) + 1] : undefined, two = asked.rows.length > 1;
  const closed = two && x.first.every((l) => !l.n || !isOpen(asked.folded, l.label)), mixed = asked.figures.some((f, i) => f.part && x.mixed(i));
  /** Rows and columns change places. The second column down stays with what it was within. */
  const turn = across && !two ? () => change({ rows: [across], across: asked.rows[0] }) : undefined;
  return (
    <div class="sum">
      <div class="sum-bar" role="toolbar" aria-label="What the summary shows">
        <RowsPill sheet={shown} asked={asked} onChange={change} />
        <AcrossPill sheet={shown} asked={asked} onChange={change} />
        <ShowPill sheet={shown} asked={asked} onChange={change} />
        <span class="grow" />
        {turn && <Button size="sm" kind="ghost" label="Swap rows and columns" title="Swap rows and columns" onClick={turn}>Swap</Button>}
        {two && <Button size="sm" kind="ghost" label={closed ? "Open all groups" : "Close all groups"} onClick={() => onSet({ folded: closed ? undefined : { all: true, but: [] } })}>{closed ? "Open all" : "Close all"}</Button>}
        <Button size="sm" kind="ghost" pressed={asked.shade} title="Bigger figures stand on a deeper ground" onClick={() => onSet({ shade: asked.shade ? undefined : true })}>Shade</Button>
      </div>
      {x.acrossAll > x.across.length && <p class="sum-note" role="status"><Icon name="info" size={13} /><span>{step ? `Only the latest ${x.across.length} of ${x.acrossAll.toLocaleString("en-US")} columns fit across.` : `Only the ${x.across.length} biggest of ${x.acrossAll.toLocaleString("en-US")} columns fit across.`} The totals are of all of them.</span>{coarser && coarser.value !== "weekday" && across && <button type="button" class="sum-link" onClick={() => change({ across: byOf(shown, across.column, coarser.value) })}>Go by {coarser.label.toLowerCase()}</button>}</p>}
      {mixed && <p class="sum-note" role="status"><Icon name="info" size={13} /><span>Some figures are below zero and others above, so parts of the whole would mislead. The figures themselves are shown.</span></p>}
      <Lines sheet={shown} asked={asked} cross={x} cols={cols} lines={lines} onSort={(sort) => onSet({ sort })} onFold={fold} onRows={show} />
      {notes.map((n) => <p key={n} class="sum-left">{n}</p>)}
    </div>
  );
}

export const summarySketch = () => (
  <svg viewBox="0 0 56 36" aria-hidden="true">
    <g fill="currentColor" opacity=".32">{[13, 19.5].flatMap((y) => [18, 27.5].map((x) => <rect key={`${x}${y}`} x={x} y={y} width="7.5" height="4.5" rx="1.2" />))}<rect x="4" y="13" width="11" height="4.5" rx="1.2" /><rect x="4" y="19.5" width="11" height="4.5" rx="1.2" /><rect x="18" y="5" width="7.5" height="4.5" rx="1.2" /><rect x="27.5" y="5" width="7.5" height="4.5" rx="1.2" /></g>
    <g fill="var(--accent)"><rect x="39" y="5" width="13" height="4.5" rx="1.2" opacity=".75" /><rect x="39" y="13" width="13" height="4.5" rx="1.2" opacity=".45" /><rect x="39" y="19.5" width="13" height="4.5" rx="1.2" opacity=".45" /><rect x="4" y="27" width="48" height="5" rx="1.2" opacity=".75" /></g>
  </svg>
);
