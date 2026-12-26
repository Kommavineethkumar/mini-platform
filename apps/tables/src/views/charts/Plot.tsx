// A drawn chart that can be read: the pointer or the arrow keys go from part to part, a box beside the part says it in full, and a press
// shows its rows. It is one Tab stop. All figures are there as a table too, for a screen reader and for whoever wants to see them.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Sheet } from "@mini/tables";
import { count } from "../../words";
import { type At, draw, Sign, Textures } from "./draw";
import type { Cell, Figures } from "./figures";
import { type Chart, eachWords, measureName, stacked } from "./model";

export const HIGH: readonly number[] = [170, 240, 360];
const TIP = 230;
/** What a part is made of, as it is pressed: its rows and where they come from. */
export interface Part { i: number; s: number }

export function Plot({ f, c, sheet, id, name, high, onPart }: { f: Figures; c: Chart; sheet: Sheet; id: string; name: string; high: number; /** Shows the rows of a part; undefined where there are none to show. */ onPart: (p: Part) => void }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(560), [em, setEm] = useState(11), [over, setOver] = useState<At | null>(null), [held, setHeld] = useState<At | null>(null), [told, setTold] = useState("");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = () => { if (el.clientWidth) setW(el.clientWidth); const t = Number.parseFloat(getComputedStyle(el).fontSize); if (t > 6 && t < 40) setEm(t); };
    size();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(size);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const at = over ?? held, dots = c.kind === "dots", n = dots ? f.dots?.list.length ?? 0 : f.steps.length, sound = at && at.i < n && at.s < f.series.length ? at : null;
  const d = useMemo(() => draw(f, c, { w, h: high, em, id }, sound), [f, c, w, high, em, id, sound?.i, sound?.s]);
  const many = f.series.length > 1 && !dots, step = sound && sound.i >= 0 && !dots ? f.steps[sound.i] : undefined, dot = dots && sound ? f.dots?.list[sound.i] : undefined;

  const where = (e: PointerEvent | MouseEvent): At | null => {
    const el = (e.target as Element).closest?.("[data-at]"), r = box.current?.getBoundingClientRect(), said = el?.getAttribute("data-at")?.split(":").map(Number);
    // The way to a figure is drawn under it; anywhere else on the card is the figure itself.
    if (said && said[0] < 0) return (r?.width ? d.near(e.clientX - r.left, e.clientY - r.top) : null) ?? { i: -1, s: 0 };
    if (said && (said[1] >= 0 || !many)) return { i: said[0], s: said[1] };
    return (r?.width ? d.near(e.clientX - r.left, e.clientY - r.top + (box.current?.scrollTop ?? 0)) : null) ?? (said ? { i: said[0], s: said[1] } : null);
  };
  const say = (a: At): string => {
    if (a.i < 0) return `${f.now?.label ?? name}: ${f.now?.cell.shown ?? f.all.shown}`;
    if (dots) { const p = f.dots?.list[a.i]; return p && c.dots ? `Row ${(p.row + 1).toLocaleString("en-US")}: ${sheet.columns[c.dots.x].name} ${sheet.text(p.row, c.dots.x)}, ${sheet.columns[c.dots.y].name} ${sheet.text(p.row, c.dots.y)}${f.series.length > 1 ? `, ${f.series[p.s].label}` : ""}` : ""; }
    const s = f.steps[a.i], q: Cell = many && a.s >= 0 ? s.cells[a.s] : s;
    return `${s.label}${many && a.s >= 0 ? `, ${f.series[a.s].label}` : ""}: ${q.shown}${s.part ? `, ${s.part}` : ""}, ${count(q.rows.length, "row")}`;
  };
  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !n) return;
    const by = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1], PageDown: [10, 0], PageUp: [-10, 0], Home: [-Infinity, 0], End: [Infinity, 0] }[e.key], now = sound && sound.i >= 0 ? sound : null;
    if (e.key === "Escape" && at) { e.preventDefault(); e.stopPropagation(); setHeld(null); setOver(null); return; }
    if ((e.key === "Enter" || e.key === " ") && (sound || c.kind === "figure")) { e.preventDefault(); onPart(sound ?? { i: -1, s: 0 }); return; }
    if (!by) return;
    e.preventDefault();
    const [a, b] = d.down && Math.abs(by[0]) !== Infinity ? (Math.abs(by[0]) === 10 ? by : [by[1], by[0]]) : by, last = f.series.length - 1;
    // With one series every arrow goes along the steps; dots are gone through in the order of the table.
    const along = many ? a : a || b, to = now ? { i: Math.max(0, Math.min(n - 1, now.i + along)), s: many ? Math.max(0, Math.min(last, Math.max(now.s, 0) + b)) : 0 } : { i: along < 0 || along === Infinity ? n - 1 : 0, s: 0 };
    setOver(null); setHeld(to); setTold(say(to));
    const p = d.h > high && !d.whole ? d.spot(to).y : -1;
    if (p >= 0 && box.current) { const el = box.current; if (p < el.scrollTop + 30) el.scrollTop = Math.max(0, p - 40); else if (p > el.scrollTop + high - 40) el.scrollTop = p - high + 60; }
  };
  const spot = sound && sound.i >= 0 ? d.spot(sound) : null, left = spot ? Math.max(4, Math.min(w - TIP - 4, spot.x > w / 2 ? spot.x - TIP - 14 : spot.x + 14)) : 0, as = c.kind === "line" ? "line" as const : "fill" as const;
  const tip = spot && (step || dot);
  return (
    <div class="ch-plot">
      {/* biome-ignore lint/a11y/useSemanticElements: a picture whose parts are gone through with the arrow keys, not a set of form fields */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the one stop from which the arrow keys go through the parts */}
      <div ref={box} class="ch-box" role="group" tabIndex={0} aria-label={`${name}. Arrow keys go from figure to figure, Enter shows the rows of one.`} style={{ height: `${d.whole ? d.h : Math.min(d.h, high)}px` }} data-tall={d.h > high && !d.whole ? "" : undefined}
        onKeyDown={keys} onBlur={() => setHeld(null)} onPointerMove={(e) => { const a = where(e); setOver(a && a.i >= 0 ? a : null); }} onPointerLeave={() => setOver(null)}
        onClick={(e) => { const a = where(e); if (a) onPart(a); }}>
        <svg class="ch-svg" data-kind={c.kind} width={d.w} height={d.h} viewBox={`0 0 ${d.w} ${d.h}`} aria-hidden="true"><Textures id={id} />{d.body}</svg>
      </div>
      {tip && <div class="ch-tip" aria-hidden="true" style={{ left: `${left}px`, top: `${Math.max(0, Math.min((d.whole ? d.h : high) - 40, spot.y - (box.current?.scrollTop ?? 0) - 16))}px` }}>
        {dot && c.dots ? <><p class="ch-tip-h">{f.series.length > 1 ? f.series[dot.s].label : `Row ${(dot.row + 1).toLocaleString("en-US")}`}</p>
          {[c.dots.x, c.dots.y].map((k) => <p key={k} class="ch-tip-l"><span class="ch-tip-n">{sheet.columns[k].name}</span><b>{sheet.text(dot.row, k)}</b></p>)}</>
          : step && <><p class="ch-tip-h">{step.label}</p>
            {many ? step.cells.map((q, s) => (q.value === null || (!q.rows.length && sound?.s !== s) ? null : <p key={s} class="ch-tip-l" data-on={sound?.s === s ? "" : undefined}><Sign id={id} slot={f.series[s].slot} rest={f.series[s].rest} as={as} /><span class="ch-tip-n">{f.series[s].label}</span><b>{q.shown}</b></p>)) : null}
            {many ? stacked(c) && <p class="ch-tip-l ch-tip-sum"><span class="ch-tip-n">In all</span><b>{step.shown}</b></p> : <p class="ch-tip-l"><b>{step.shown}</b>{step.part && <span>{step.part}</span>}</p>}
            {!(c.q.measure.of === "rows" && !many) && <p class="ch-tip-r">{count((many && (sound?.s ?? -1) >= 0 ? step.cells[sound?.s ?? 0] : step).rows.length, "row")}</p>}</>}
      </div>}
      <span class="sr-only" role="status">{told}</span>
    </div>
  );
}

/** Every figure of a chart in rows and columns. */
export function FiguresTable({ f, c, sheet, name, hidden }: { f: Figures; c: Chart; sheet: Sheet; name: string; hidden?: boolean }) {
  const MOST = 200, dots = f.dots?.list, one = c.kind === "figure" && !f.steps.length, by = c.kind === "dots" ? "Row" : eachWords(sheet, c.q.by) || "All rows", head = by.charAt(0).toUpperCase() + by.slice(1), many = f.series.length > 1, over = (dots?.length ?? f.steps.length) - MOST;
  return (
    <div class={hidden ? "sr-only" : "ch-table"}>
      <table>
        <caption class="sr-only">{name}</caption>
        <thead><tr><th scope="col">{head}</th>{dots && c.dots ? [c.dots.x, c.dots.y].map((k) => <th key={k} scope="col">{sheet.columns[k].name}</th>) : <>{many && f.series.map((s) => <th key={s.label} scope="col">{s.label}</th>)}<th scope="col">{many ? "All" : measureName(sheet, c.q.measure)}</th>{c.kind === "donut" && !f.noRing && <th scope="col">Share</th>}</>}</tr></thead>
        <tbody>
          {dots && c.dots ? dots.slice(0, MOST).map((p) => <tr key={p.row}><th scope="row">{(p.row + 1).toLocaleString("en-US")}</th><td>{sheet.text(p.row, c.dots?.x ?? 0)}</td><td>{sheet.text(p.row, c.dots?.y ?? 0)}</td></tr>)
            : one ? <tr><th scope="row">{f.now?.label ?? "All rows"}</th><td>{f.now?.cell.shown ?? f.all.shown}</td></tr>
              : f.steps.slice(0, MOST).map((s) => <tr key={s.label}><th scope="row">{s.label}</th>{many && s.cells.map((q, i) => <td key={i}>{q.shown}</td>)}<td>{s.shown}</td>{c.kind === "donut" && !f.noRing && <td>{s.part}</td>}</tr>)}
        </tbody>
      </table>
      {over > 0 && <p>{`And ${over.toLocaleString("en-US")} more.`}</p>}
    </div>
  );
}
