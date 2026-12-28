// The charts of a table: cards on a page, each a question that is counted again whenever the table changes. This file keeps the list
// and its order; what a chart is and which ones fit a table is model.ts, its figures figures.ts, the drawing draw.tsx.
import { Button, Icon } from "@mini/kit";
import { find, keep } from "@mini/tables/ask";
import type { Question } from "@mini/tables";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Desk, OpenFile, SheetView } from "../../desk";
import { count } from "../../words";
import type { ViewProps } from "../registry";
import { useCarry } from "../calendar/carry";
import { comeTo } from "../come";
import { cameBack, showRows } from "./back";
import { Card } from "../../later";
import { called, type Chart, chartOf, fitsKept, itemsOf, mend, MOST_CHARTS, nameKept, newId, offers, pack, withMore } from "./model";
import { KindSketch } from "./Settings";
import { useSuggested } from "./turns";
import "./charts.css";

const FULL = `This page keeps up to ${MOST_CHARTS} charts. Remove one to make room.`;
/** From this width two charts stand beside each other: the 720 px of charts.css and the room at its sides. */
const TWO = 720 + 2 * 14;

export function ChartsView({ desk, file, view, set, onSet, onRow }: ViewProps) {
  const { shown, only, words } = view, page = useRef<HTMLDivElement>(null), [fresh, setFresh] = useState(""), [told, setTold] = useState(""), [wide, setWide] = useState(true), focus = useRef<{ id: string; grip?: boolean }>(), [back] = useState(cameBack);
  // Not `view.rows`: those of a chosen group of an answer have no conditions that would show them again.
  const rows = useMemo(() => { if (!only.length && !words.trim()) return null; const kept = only.length ? keep(shown, only) : undefined; return words.trim() ? find(shown, words, kept) : kept ?? null; }, [shown, only, words]);
  const found = useSuggested(shown), picked = found ?? [], items = useMemo(() => itemsOf(shown, set, picked), [shown, set.list, found]), charts = items.flatMap((i) => (i.chart ? [i.chart] : [])), more = offers(charts, picked);
  const put = (list: unknown[]): boolean => { if (!fitsKept(list)) { desk.said(FULL); return false; } onSet({ list }); return true; };
  const add = (c: Chart, open = false, at = items.length) => { const own = { ...c, id: newId() }, list = withMore(items, pack(shown, own), at); if (!list) { desk.said(FULL); return; } focus.current = { id: own.id }; if (open) setFresh(own.id); onSet({ list }); setTold(`Added ${called(shown, own)}.`); };
  const change = (id: string, c: Chart) => { put(items.map((i) => (i.id === id ? pack(shown, mend(shown, c)) : i.raw))); };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || to === from) return;
    const list = items.map((i) => i.raw), [one] = list.splice(from, 1);
    list.splice(to, 0, one);
    focus.current = { id: items[from].id, grip: true };
    if (put(list)) setTold(`${items[from].chart ? called(shown, items[from].chart as Chart) : "The chart"} is ${to + 1} of ${items.length} now.`);
  };
  const remove = (at: number) => {
    const gone = items[at], sheet = file.sheet, name = gone.chart ? called(shown, gone.chart) : nameKept(gone.raw) || "a chart";
    onSet({ list: items.filter((i) => i !== gone).map((i) => i.raw) });
    focus.current = { id: (items[at + 1] ?? items[at - 1])?.id ?? "", grip: true };
    // It goes back onto the page as it is by then, on the sheet it was on.
    desk.said(`Removed ${name}`, "Undo", () => { void (async () => {
      const v = await comeTo(desk, file, sheet) ? desk.view(file) : undefined;
      if (!v) return;
      const now = itemsOf(v.shown, v.look.sets.charts ?? {}), list = withMore(now.filter((i) => i.id !== gone.id), gone.raw as Record<string, unknown>, Math.min(at, now.length));
      if (list) desk.setChoices("charts", { list });
    })(); });
  };
  const carried = useCarry(page, { may: () => items.length > 1, no: () => {}, drop: (from, to) => move(from, Number(to)) });

  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    const size = () => { if (el.clientWidth) setWide(el.clientWidth >= TWO); };
    size();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(size);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (back) focus.current = { id: back }; }, []);
  useEffect(() => {
    const to = focus.current;
    if (!to) return;
    focus.current = undefined;
    const card = to.id ? page.current?.querySelector<HTMLElement>(`[data-id="${to.id}"]`) : null, el = to.grip ? card?.querySelector<HTMLElement>("[data-grip]:not(:disabled)") ?? card?.querySelector<HTMLElement>("button") : card?.querySelector<HTMLElement>(".ch-box");
    (el ?? page.current?.querySelector<HTMLElement>(".ch-offer"))?.focus({ preventScroll: true });
    card?.scrollIntoView?.({ block: "nearest" });
  });

  const own = (): Chart => mend(shown, { ...(picked.find((c) => c.q.by) ?? { kind: "bars", q: { measure: { of: "rows" }, only: [] } }), id: "", name: undefined });
  if (!found && !items.length) return <div ref={page} class="ch-page"><p class="ch-hint" role="status">Looking for a good first chart…</p></div>;
  if (!picked.length && !items.length) return (
    <div ref={page} class="ch-page"><div class="ch-empty"><Icon name="chart" size={22} /><h2>Nothing to draw yet</h2><p>{shown.rows < 2 ? "A chart needs at least two rows. Type or paste some in the table first." : "A chart needs a column where some rows say the same, such as a category, a date or a number. This table has none yet."}</p><Button kind="primary" onClick={() => desk.setLook("table")}>Go to the table</Button></div></div>
  );
  return (
    <div ref={page} class="ch-page" data-scrolls="" data-carries={carried === null ? undefined : ""}>
      {rows && charts.some((c) => !c.all) && <p class="ch-from" role="status">These charts count {rows.length.toLocaleString("en-US")} of {count(shown.rows, "row")}: the ones that Find and the conditions leave.<button type="button" class="ch-link" onClick={() => desk.showEvery()}>Count every row</button></p>}
      <div class="ch-grid">
        {items.map((it, i) => (it.chart
          ? <Card key={it.id} sheet={shown} rows={rows} words={words} only={only} c={it.chart} place={i} of={items.length} wide={wide} opened={fresh === it.id} acts={{
            change: (c) => change(it.id, c), remove: () => remove(i), move: (by) => move(i, i + by), say: (t) => desk.said(t),
            copy: () => add({ ...(it.chart as Chart), ...(it.chart?.name ? { name: `${it.chart.name} copy` } : {}) }, false, i + 1),
            show: (now, row, name) => { if (now) showRows(desk, file, view, now, { id: it.id, name, all: !!it.chart?.all }); else { /* A chart of all rows has some that the conditions hide just now. */ desk.bring(row); onRow(row); } },
            ...(file.path && !desk.folderTaken ? { save: (name, png) => void desk.saveBeside(file, name, png, "pictures") } : {}),
          }} />
          : <section key={it.id} class="ch-card ch-lost" data-half="" data-id={it.id} data-drop={i} aria-label={nameKept(it.raw) || "A chart that lacks a column"}>
            <Icon name="chart" size={18} /><p><b>{nameKept(it.raw) || "This chart"}</b> uses a column that is not in the table any more, or that holds something else now. It comes back when the column does.</p><Button size="sm" onClick={() => remove(i)}>Remove the chart</Button>
          </section>))}
      </div>
      {!items.length && <p class="ch-hint">There are no charts on this page. Add one of these.</p>}
      <section class="ch-more" aria-label="Add a chart">
        {items.length > 0 && <h3>Add a chart</h3>}
        <div class="ch-offers">
          {more.map((c) => <button key={c.id} type="button" class="ch-offer" onClick={() => add(c)}><span class="ch-offer-p"><KindSketch kind={c.kind} /></span><span class="ch-offer-t">{called(shown, c)}</span><Icon name="plus" size={14} /></button>)}
          <button type="button" class="ch-offer" onClick={() => add(own(), true)}><span class="ch-offer-p"><Icon name="sliders" size={16} /></span><span class="ch-offer-t">One of your own</span><Icon name="plus" size={14} /></button>
        </div>
      </section>
      <span class="sr-only" role="status">{told}</span>
    </div>
  );
}

/** "Keep as a chart" beside an answer: whether its question can be drawn, and putting it on the page of its sheet. */
export const canKeep = (view: SheetView, q: Question): boolean => chartOf(view.shown, q) !== null;
export function keepAsChart(desk: Desk, file: OpenFile, view: SheetView, q: Question): void {
  const c = chartOf(view.shown, q);
  if (!c) return;
  const sheet = file.sheet, items = itemsOf(view.shown, view.look.sets.charts ?? {}), list = withMore(items, pack(view.shown, c));
  if (!list) { desk.said(FULL); return; }
  desk.setChoices("charts", { list });
  if (view.look.kind === "charts") desk.said(`Kept as a chart: ${called(view.shown, c)}`); else desk.said(`Kept as a chart: ${called(view.shown, c)}`, "See it", () => { void comeTo(desk, file, sheet).then((there) => { if (there) desk.setLook("charts"); }); });
}

export const chartsSketch = () => (
  <svg viewBox="0 0 56 36" aria-hidden="true">
    <g fill="currentColor" opacity=".32"><rect x="5" y="18" width="6" height="13" rx="1.5" /><rect x="23" y="14" width="6" height="17" rx="1.5" /></g><rect x="14" y="8" width="6" height="23" rx="1.5" fill="var(--accent)" opacity=".8" />
    <path d="M34 25L40 18L45 21L52 9" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" opacity=".7" /><path d="M34 31H52" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".32" />
  </svg>
);
