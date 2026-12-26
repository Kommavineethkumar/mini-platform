// Works the figures of the charts out one after the other, and gives the page back between two answers, so that nothing freezes over a
// long table. Each chart's figures are kept for as long as the sheet and the rows they were made from.
import type { Sheet } from "@mini/tables";
import { useEffect, useMemo, useReducer, useRef } from "preact/hooks";
import { type Figures, figures, finished } from "./figures";
import type { Chart } from "./model";

/** Up to this many rows everything is there at once, so nothing flickers. */
const AT_ONCE = 4000;
/** So long the page may be held before it gets a turn. */
const SLICE = 8;
const KEPT = 60;
const kept = new WeakMap<object, Map<string, Figures>>();
const madeFrom = (sheet: Sheet, rows: readonly number[] | null): Map<string, Figures> => { const by = rows ?? sheet; let m = kept.get(by); if (!m) { m = new Map(); kept.set(by, m); } return m; };
const keyOf = (c: Chart): string => JSON.stringify([c.kind === "dots" || c.kind === "figure" || c.kind === "donut" ? c.kind : c.kind === "line" || c.kind === "area" ? "line" : "", c.q, c.split, c.dots]);
const put = (m: Map<string, Figures>, key: string, f: Figures): void => { m.set(key, f); if (m.size > KEPT) m.delete(m.keys().next().value as string); };

interface Turn { work: Generator<void, Figures>; done: (f: Figures) => void }
const line: Turn[] = [];
let running = false;
function go(): void {
  const until = performance.now() + SLICE;
  while (line.length && performance.now() < until) { const t = line[0], r = t.work.next(); if (r.done && line[0] === t) { line.shift(); t.done(r.value); } }
  if (line.length) setTimeout(go, 0); else running = false;
}
function queue(t: Turn): () => void {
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
    return queue({ work: figures(sheet, rows, chart), done: (f) => { put(madeFrom(sheet, rows), key, f); draw(0); } });
  }, [sheet, rows, key, !now]);
  // Figures of another question under this one's name would be wrong, not old.
  return { figures: now ?? (last.current?.key === key ? last.current.figures : undefined), busy: !now && !!chart };
}
