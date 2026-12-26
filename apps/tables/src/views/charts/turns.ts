// Works the figures of the charts out one after the other, and gives the page back between two answers, so that nothing freezes over a
// long table. Each chart's figures are kept for as long as the sheet and the rows they were made from.
import type { Sheet } from "@mini/tables";
import { useEffect, useMemo, useReducer, useRef } from "preact/hooks";
import { type Figures, figures, finished } from "./figures";
import { type Chart, suggest, suggesting } from "./model";

/** Up to this many rows everything is there at once, so nothing flickers. */
const AT_ONCE = 4000;
/** So long the page may be held before it gets a turn. */
const SLICE = 8;
const KEPT = 60;
const kept = new WeakMap<object, Map<string, Figures>>();
const madeFrom = (sheet: Sheet, rows: readonly number[] | null): Map<string, Figures> => { const by = rows ?? sheet; let m = kept.get(by); if (!m) { m = new Map(); kept.set(by, m); } return m; };
const keyOf = (c: Chart): string => JSON.stringify([c.kind === "dots" || c.kind === "figure" || c.kind === "donut" ? c.kind : c.kind === "line" || c.kind === "area" ? "line" : "", c.q, c.split, c.dots]);
const put = (m: Map<string, Figures>, key: string, f: Figures): void => { m.set(key, f); if (m.size > KEPT) m.delete(m.keys().next().value as string); };

interface Turn { step(): boolean }
const line: Turn[] = [];
let running = false;
function go(): void {
  const until = performance.now() + SLICE;
  while (line.length && performance.now() < until) { const t = line[0]; if (t.step() && line[0] === t) line.shift(); }
  if (line.length) setTimeout(go, 0); else running = false;
}
function queue<T>(work: Generator<void, T>, done: (made: T) => void): () => void {
  const t: Turn = { step: () => { const r = work.next(); if (r.done) done(r.value); return !!r.done; } };
  line.push(t);
  if (!running) { running = true; setTimeout(go, 0); }
  return () => { const i = line.indexOf(t); if (i >= 0) line.splice(i, 1); };
}

/** The figures of a chart. While new ones are worked out the last ones stay, with `busy`. Undefined before the first. */
export function useFigures(sheet: Sheet, rows: readonly number[] | null, chart: Chart | null): { figures?: Figures; busy: boolean } {
  const key = chart ? keyOf(chart) : "", [, draw] = useReducer((n: number) => n + 1, 0), last = useRef<{ key: string; figures: Figures }>();
  const now = useMemo(() => {
    if (!chart) return undefined;
    const m = madeFrom(sheet, rows), had = m.get(key);
    if (had || sheet.rows > AT_ONCE) return had;
    const f = finished(figures(sheet, rows, chart));
    put(m, key, f);
    return f;
  }, [sheet, rows, key]) ?? (chart ? madeFrom(sheet, rows).get(key) : undefined);
  if (now) last.current = { key, figures: now };
  useEffect(() => {
    if (now || !chart) return;
    return queue(figures(sheet, rows, chart), (f) => { put(madeFrom(sheet, rows), key, f); draw(0); });
  }, [sheet, rows, key, !now]);
  // Figures of another question under this one's name would be wrong, not old.
  return { figures: now ?? (last.current?.key === key ? last.current.figures : undefined), busy: !now && !!chart };
}

/** Charts to begin with and to offer. They are picked once for a table and stay while the person works in it, for a chart that turns into another one while a cell is typed helps nobody. Undefined while it is looking. */
export function useSuggested(sheet: Sheet): readonly Chart[] | undefined {
  const names = JSON.stringify(sheet.columns.map((c) => [c.name, c.kind])), few = sheet.rows < 2, [, draw] = useReducer((n: number) => n + 1, 0), had = useRef<{ names: string; few: boolean; charts: readonly Chart[] }>();
  const fits = had.current?.names === names && had.current.few === few && had.current.charts.length > 0;
  if (!fits && sheet.rows <= AT_ONCE) had.current = { names, few, charts: suggest(sheet) };
  useEffect(() => {
    if (fits || sheet.rows <= AT_ONCE) return;
    return queue(suggesting(sheet), (charts) => { had.current = { names, few, charts }; draw(0); });
  }, [names, few, !fits]);
  return had.current?.names === names && had.current.few === few ? had.current.charts : undefined;
}
