// An answer over time: columns when there are few steps, a line when there are many. Every step can be pressed to see its rows,
// and one line above the picture always says a figure in words, so nothing has to be read off the axis.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Group, Look } from "../types";
import { axisMarks, scaleOf, share, shortNumber } from "./chartMath";
import { many } from "./words";

/** One step of time, and its place among the groups of the answer. */
export interface Step { g: Group; i: number }
const COLUMNS = 31;
/** What stands beside the figure of a step. A count of rows is not said twice. */
const beside = (g: Group): string => { const rows = many(g.rows.length, "row"), said = rows.startsWith(`${g.shown} `); return g.partShown ? (said ? rows : `${g.shown} · ${rows}`) : said ? rows.slice(g.shown.length + 1) : rows; };

export function TimeChart({ steps, look, level, chosen, onChoose, label }: { steps: readonly Step[]; look?: Look; /** The average of the steps, drawn as a line across. */ level?: { value: number; shown: string }; chosen: number | null; onChoose: (g: number | null) => void; label: string }) {
  const plot = useRef<HTMLDivElement>(null), [width, setWidth] = useState(600), [over, setOver] = useState<number | null>(null), [stop, setStop] = useState(0);
  useLayoutEffect(() => {
    const el = plot.current;
    if (!el) return;
    const size = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    size();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(size);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const n = steps.length, values = steps.map((s) => s.g.value), found = values.filter((v): v is number => v !== null), scale = scaleOf(found);
  const zero = share(0, scale), marks = axisMarks(steps.map((s) => s.g.label), width), line = n > COLUMNS;
  const ticks = scale.ticks.map((t) => shortNumber(t, look));
  const picked = steps.findIndex((s) => s.i === chosen);
  // Said without being asked: the highest step, or the one chosen, or the one under the pointer.
  // Where all of them lie below nought, as money that went out does, the one that goes furthest down is the largest.
  const below = found.length > 0 && Math.max(...found) <= 0 && Math.min(...found) < 0, top = values.indexOf(found.length ? (below ? Math.min(...found) : Math.max(...found)) : null), at = over ?? (picked >= 0 ? picked : top), tell = steps[at];
  const focusAt = Math.min(picked >= 0 ? picked : stop, n - 1);

  const go = (e: KeyboardEvent): void => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 1, ArrowDown: -1, PageUp: 12, PageDown: -12, Home: -Infinity, End: Infinity }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const now = over ?? focusAt, next = Math.max(0, Math.min(n - 1, now + step));
    setStop(next); setOver(next);
    if (!line) plot.current?.querySelectorAll<HTMLElement>(".tb-slot")[next]?.focus();
  };
  const name = (s: Step): string => `${s.g.label}: ${s.g.partShown ? `${s.g.partShown}, ` : ""}${s.g.shown}, ${many(s.g.rows.length, "row")}`;
  const press = (k: number): void => { const s = steps[k]; if (s?.g.rows.length) onChoose(s.i === chosen ? null : s.i); };
  const near = (e: PointerEvent): number => { const r = plot.current?.getBoundingClientRect(); return r?.width ? Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n))) : 0; };
  const x = (k: number): number => ((k + 0.5) / n) * 100, y = (v: number): number => (1 - share(v, scale)) * 100;

  let path = "", area = "", from = -1;
  if (line) values.forEach((v, k) => {
    if (v === null) { if (from >= 0) area += `L${x(k - 1)} ${y(0)}Z`; from = -1; return; }
    path += `${from < 0 ? "M" : "L"}${x(k).toFixed(3)} ${y(v).toFixed(3)}`;
    area += from < 0 ? `M${x(k)} ${y(0)}L${x(k)} ${y(v)}` : `L${x(k)} ${y(v)}`;
    if (from < 0) from = k;
    if (k === n - 1) area += `L${x(k)} ${y(0)}Z`;
  });
  const spot = line ? steps[over ?? focusAt] : undefined, spotAt = over ?? focusAt;

  return (
    <div class="tb-time">
      <p class="tb-tell" aria-hidden="true">{tell && <><span class="tb-dim">{over === null && picked < 0 ? (below ? "Lowest: " : "Highest: ") : ""}{tell.g.label}</span> <b>{tell.g.partShown ?? tell.g.shown}</b> <span class="tb-dim">{beside(tell.g)}</span></>}</p>
      <div class="tb-chart">
        <div class="tb-ticks" aria-hidden="true" style={{ width: `${Math.max(...ticks.map((t) => t.length)) + 0.5}ch` }}>{scale.ticks.map((t, i) => <span key={t} style={{ bottom: `${share(t, scale) * 100}%` }}>{ticks[i]}</span>)}</div>
        {/* biome-ignore lint/a11y/useSemanticElements: a picture whose parts are buttons, not a set of form fields */}
        <div ref={plot} class={`tb-plot${line ? " line" : ""}${picked >= 0 ? " picked" : ""}`} role="group" aria-label={label} onKeyDown={go} onPointerLeave={() => setOver(null)}
          onPointerMove={(e) => setOver(near(e))} onPointerDown={(e) => setOver(near(e))}>
          {scale.ticks.map((t) => <span key={t} class={`tb-rule${t === 0 ? " zero" : ""}`} aria-hidden="true" style={{ bottom: `${share(t, scale) * 100}%` }} />)}
          {level && <span class="tb-mean" aria-hidden="true" style={{ bottom: `${share(level.value, scale) * 100}%` }} />}
          {!line && steps.map((s, k) => {
            const v = s.g.value, up = (v ?? 0) >= 0, part = v === null ? 0 : Math.abs(share(v, scale) - zero) / ((up ? 1 - zero : zero) || 1);
            return (
              <button key={s.g.label} type="button" class={`tb-slot${over === k ? " over" : ""}`} style={{ width: `${100 / n}%` }} tabIndex={k === focusAt ? 0 : -1} aria-label={name(s)} aria-pressed={s.i === chosen} aria-disabled={!s.g.rows.length || undefined}
                onClick={() => press(k)} onFocus={() => { setStop(k); setOver(k); }} onBlur={() => setOver(null)}>
                <span class={`tb-col${up ? "" : " down"}`} style={up ? { bottom: `${zero * 100}%`, height: `${(1 - zero) * 100}%` } : { top: `${(1 - zero) * 100}%`, height: `${zero * 100}%` }}><span class="tb-fill" style={{ transform: `translateY(${(up ? 1 : -1) * (1 - part) * 100}%)` }} /></span>
              </button>
            );
          })}
          {line && (
            <>
              <svg key={path} class="tb-line-chart" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="area" d={area} /><path class="line" d={path} /></svg>
              {spot && (over !== null || picked >= 0) && <span class="tb-cross" aria-hidden="true" style={{ left: `${x(spotAt)}%` }} />}
              {spot && (over !== null || picked >= 0) && spot.g.value !== null && <span class="tb-dot" aria-hidden="true" style={{ left: `${x(spotAt)}%`, top: `${y(spot.g.value)}%` }} />}
              {/* One button that is always at the step in hand: hundreds of them would be hundreds of stops. */}
              {spot && <button type="button" class="tb-spot" aria-label={`${name(spot)}. Arrow keys move through time.`} aria-pressed={spot.i === chosen} onClick={() => press(spotAt)} onFocus={() => setOver((o) => o ?? focusAt)} onBlur={() => setOver(null)} />}
            </>
          )}
        </div>
        <div class="tb-along" aria-hidden="true">{marks.map((m) => <span key={m.at} class={m.at === 0 && n > 8 ? "first" : ""} style={{ left: `${x(m.at)}%` }}>{m.name}{m.year && <span class="tb-year">{m.year}</span>}</span>)}</div>
      </div>
    </div>
  );
}
