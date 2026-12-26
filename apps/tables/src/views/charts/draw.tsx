// The pictures: figures in, SVG out, in real pixels for the width there is, so words are never stretched. Each says where its parts are
// (`spot`) and which one is under a point (`near`), which is all that the pointer, the keyboard and the box beside a part need (Plot.tsx).
// Colours are classes (charts.css). Beside its colour every series has a texture in bars, a dash in lines and a shape among dots.
import { axisMarks, type Scale, scaleOf, share, shortNumber } from "@mini/tables/view";
import type { ComponentChildren, VNode } from "preact";
import type { Cell, Figures } from "./figures";
import type { Chart } from "./model";
import { stacked } from "./model";
import { apart, areaPath, around, barPath, dates, fitted, linePath, ringPath, type Spot, widthOf } from "./scales";

export interface At { i: number; s: number }
export interface Room { w: number; h: number; /** The size of small letters. */ em: number; id: string }
export interface Drawing { body: ComponentChildren; w: number; h: number; spot(at: At): Spot; near(x: number, y: number): At | null; /** Arrow keys go down the steps and not along them. */ down?: boolean; /** All of it stands there at once, whatever height was chosen. */ whole?: boolean }

const tone = (slot: number, rest?: boolean): string => (rest ? "ch-rest" : slot < 0 ? "ch-one" : `ch-s${slot}`);
const fillOf = (id: string, slot: number): string | undefined => (slot > 0 ? `url(#${id}-t${slot})` : undefined);
/** A figure beside its part: without the digits nobody reads there. All of it is in the box beside the part and in the table. */
function short(f: Figures, c: Cell): string {
  const v = c.value, n = Math.abs(v ?? 0), money = !!f.look?.prefix.trim() && f.look.decimals > 0;
  if (v === null) return "";
  if (n >= 100 && n < 1e4) return shortNumber(Math.round(v), f.look);
  const said = shortNumber(v, f.look);
  return money && n < 100 ? said.replace(/\.(\d)$/, ".$10") : said;
}
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** The textures: quiet lines or dots of the ground over the colour, the first series without. */
export function Textures({ id }: { id: string }): VNode {
  const lines = [null, "M-2 2L2 -2M0 8L8 0M6 10L10 6", "M-2 6L2 10M0 0L8 8M6 -2L10 2", null, "M0 0L8 8M8 0L0 8"];
  return <defs>{lines.map((d, s) => (s ? (
    <pattern key={s} id={`${id}-t${s}`} width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" class={`ch-fill ch-s${s}`} />{d ? <path d={d} class="ch-tex" /> : [[2, 2], [6, 6]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="1.1" class="ch-texd" />)}</pattern>
  ) : null))}</defs>;
}
/** A small sign of a series for the legend and the box beside a part. */
export function Sign({ id, slot, rest, as, s = 0 }: { id: string; slot: number; rest?: boolean; as: "fill" | "line" | "dot"; s?: number }): VNode {
  return <svg class="ch-sign" width={as === "line" ? 18 : 10} height="10" aria-hidden="true">{as === "line" ? <path d="M1 5H17" class={`ch-line ${tone(slot, rest)}`} data-dash={rest ? undefined : slot} /> : as === "dot" ? <Shape x={5} y={5} r={4} s={s} cls={tone(slot, rest)} /> : <rect width="10" height="10" rx="2" class={`ch-fill ${tone(slot, rest)}`} style={!rest && fillOf(id, slot) ? { fill: fillOf(id, slot) } : undefined} />}</svg>;
}
function Shape({ x, y, r, s, cls, on }: { x: number; y: number; r: number; s: number; cls: string; on?: boolean }): VNode {
  const p = { class: `ch-dot ${cls}`, "data-on": on ? "" : undefined };
  if (s % 4 === 1) return <path {...p} d={`M${x} ${y - r * 1.15}L${x + r * 1.1} ${y + r * 0.85}H${x - r * 1.1}Z`} />;
  if (s % 4 === 2) return <rect {...p} x={x - r * 0.88} y={y - r * 0.88} width={r * 1.76} height={r * 1.76} />;
  if (s % 4 === 3) return <path {...p} d={`M${x} ${y - r * 1.25}L${x + r * 1.25} ${y}L${x} ${y + r * 1.25}L${x - r * 1.25} ${y}Z`} />;
  return <circle {...p} cx={x} cy={y} r={r} />;
}

/** From nought: the least and the most that has to fit, parts on one another counted together. */
function valuesOf(f: Figures, c: Chart): number[] {
  if (!stacked(c)) return f.steps.flatMap((s) => s.cells.flatMap((x) => (x.value === null ? [] : [x.value])));
  return f.steps.flatMap((s) => [s.cells.reduce((n, x) => n + Math.max(0, x.value ?? 0), 0), s.cells.reduce((n, x) => n + Math.min(0, x.value ?? 0), 0)]);
}
const steps = (h: number): number => (h > 300 ? 5 : h > 200 ? 4 : 3);
interface Axis { scale: Scale; left: number; y(v: number): number; body: VNode }
function upAxis(f: Figures, scale: Scale, r: Room, top: number, bottom: number, right: number): Axis {
  const size = r.em, names = scale.ticks.map((t) => shortNumber(t, f.look)), left = Math.ceil(Math.max(...names.map((t) => widthOf(t, size)))) + 10, y = (v: number) => bottom - share(v, scale) * (bottom - top);
  return { scale, left, y, body: <g>{scale.ticks.map((t, i) => <g key={t}><path d={`M${left} ${Math.round(y(t)) + 0.5}H${r.w - right}`} class={t === 0 ? "ch-zero" : "ch-rule"} /><text x={left - 8} y={y(t) + size * 0.35} class="ch-t end">{names[i]}</text></g>)}</g> };
}
/** The names under the steps: the ones that fit, each year once. */
function along(f: Figures, x: (i: number) => number, band: number, width: number, y: number, size: number, over: At | null): VNode {
  if (f.time) return <g>{axisMarks(f.steps.map((s) => s.label), (width * 11) / size).map((m) => <g key={m.at}><text x={x(m.at)} y={y} class="ch-t mid">{m.name}</text>{m.year && <text x={x(m.at)} y={y + size * 1.3} class="ch-t mid strong">{m.year}</text>}</g>)}</g>;
  // Names in full at some of the steps say more than the first letters of each.
  const room = Math.min(Math.max(...f.steps.map((s) => widthOf(s.label, size))) + 10, 92), every = band >= Math.min(room, 44) ? 1 : Math.ceil(room / band);
  return <g>{f.steps.map((s, i) => (i % every ? null : <text key={i} x={x(i)} y={y} class={`ch-t mid${over?.i === i ? " on" : ""}`}>{fitted(s.label, band * every - 6, size)}</text>))}</g>;
}
const twoLines = (f: Figures): boolean => f.time && f.steps.some((s) => /\S\s+\d{4}$/.test(s.label));

function upright(f: Figures, c: Chart, r: Room, over: At | null): Drawing {
  const { em } = r, n = f.steps.length, k1 = f.series.length < 2, on = stacked(c), k = on ? 1 : f.series.length, top = em * 1.8, bottom = r.h - em * (twoLines(f) ? 3.1 : 1.9), right = 4, ax = upAxis(f, scaleOf(valuesOf(f, c), steps(r.h)), r, top, bottom, right), wide = r.w - ax.left - right, band = wide / n;
  const x = (i: number) => ax.left + (i + 0.5) * band, gap = k > 1 ? 2 : 0, bar = clamp((band * (k > 1 ? 0.8 : 0.66) - gap * (k - 1)) / k, 1, k > 1 ? 24 : 36), group = bar * k + gap * (k - 1), y0 = ax.y(0);
  const sums = f.steps.map((s) => (on || k === 1 ? short(f, s) : "")), roomy = n <= 24 && Math.max(...sums.map((t) => widthOf(t, em))) <= band - 4, most = f.steps.reduce((a, s, i) => ((s.value ?? -Infinity) > (f.steps[a].value ?? -Infinity) ? i : a), 0);
  const tops: Spot[][] = f.steps.map(() => []);
  const bars = f.steps.map((s, i) => {
    let up = 0, dn = 0;
    const last = on ? [s.cells.reduce((a, q, j) => ((q.value ?? 0) > 0 ? j : a), -1), s.cells.reduce((a, q, j) => ((q.value ?? 0) < 0 ? j : a), -1)] : [];
    return <g key={i} class="ch-step" data-on={over?.i === i ? "" : undefined}>
      <rect x={x(i) - band / 2} y={top - em} width={band} height={bottom - top + em} class="ch-band" data-at={`${i}:${k > 1 || on ? -1 : 0}`} />
      {s.cells.map((q, j) => {
        const v = q.value, left = on ? x(i) - bar / 2 : x(i) - group / 2 + j * (bar + gap), se = f.series[j];
        if (v === null) { tops[i][j] = { x: left + bar / 2, y: y0 }; return null; }
        const from = on ? (v >= 0 ? up : dn) : 0, to = from + v;
        if (on) { if (v >= 0) up = to; else dn = to; }
        const a = ax.y(Math.max(from, to)), b = ax.y(Math.min(from, to)), cut = on && from !== 0 ? 2 : 0, high = Math.max(b - a - cut, v ? 1 : 0);
        tops[i][j] = { x: left + bar / 2, y: v >= 0 ? a : b };
        const tip = !on || last[v >= 0 ? 0 : 1] === j;
        return <path key={j} d={barPath(left, v >= 0 ? a : b - high, bar, high, tip ? (v >= 0 ? "up" : "down") : "none")} class={`ch-fill ${tone(se.slot, se.rest || (k1 && s.rest))}`} style={!(k1 && s.rest) && !se.rest && fillOf(r.id, se.slot) ? { fill: fillOf(r.id, se.slot) } : undefined} data-at={`${i}:${j}`} data-dim={over && over.i === i && over.s >= 0 && over.s !== j && f.series.length > 1 ? "" : undefined} />;
      })}
      {sums[i] && (roomy || (i === most && over?.i !== i)) && <text x={clamp(x(i), ax.left + widthOf(sums[i], em) / 2, r.w - widthOf(sums[i], em) / 2)} y={(s.value ?? 0) < 0 && !on ? ax.y(s.value ?? 0) + em * 1.2 : ax.y(on ? up : s.value ?? 0) - em * 0.45} class="ch-t mid value">{sums[i]}</text>}
    </g>;
  });
  return { w: r.w, h: r.h, body: <>{ax.body}{bars}<path d={`M${ax.left} ${Math.round(y0) + 0.5}H${r.w - right}`} class="ch-zero" />{along(f, x, band, wide, bottom + em * 1.45, em, over)}</>,
    spot: ({ i, s }) => tops[i]?.[Math.max(0, s)] ?? { x: x(i), y: y0 }, near: (px) => (n && px >= ax.left - 4 ? { i: clamp(Math.floor((px - ax.left) / band), 0, n - 1), s: f.series.length > 1 ? -1 : 0 } : null) };
}

function lying(f: Figures, c: Chart, r: Room, over: At | null): Drawing {
  const { em } = r, n = f.steps.length, k1 = f.series.length < 2, on = stacked(c), k = on ? 1 : f.series.length, thin = k > 1 ? Math.max(em * 1.15, 11) : 0, row = clamp(r.h / n, k > 1 ? k * (thin + 2) + 10 : em * 2.2, k > 1 ? 400 : 44), h = Math.max(row * n, 1), bar = k > 1 ? Math.min((row - 10) / k - 2, 20) : clamp(row * 0.6, 8, 24), group = bar * k + 2 * (k - 1);
  const names = Math.min(Math.max(...f.steps.map((s) => widthOf(s.label, em * 1.09)), 0) + 12, Math.max(r.w * 0.36, 90)), sums = f.steps.map((s) => (on || k === 1 ? [s.value === null ? s.shown : s.shown.length > 14 ? short(f, s) : s.shown] : s.cells.map((q) => short(f, q)))), said = Math.max(...sums.flat().map((t) => widthOf(t, em)), 0) + 10;
  const all = valuesOf(f, c), low = Math.min(0, ...all), high = Math.max(0, ...all), span = high - low || 1, below = low < 0 ? said : 0, from = names + below, wide = Math.max(r.w - from - said - 2, 20), x = (v: number) => from + ((v - low) / span) * wide, x0 = x(0), tips: Spot[][] = f.steps.map(() => []);
  const body = f.steps.map((s, i) => {
    let up = 0, dn = 0;
    const y = i * row, last = s.cells.reduce((a, q, j) => ((q.value ?? 0) > 0 ? j : a), -1), least = s.cells.reduce((a, q, j) => ((q.value ?? 0) < 0 ? j : a), -1);
    return <g key={i} class="ch-step" data-on={over?.i === i ? "" : undefined}>
      <rect x="0" y={y} width={r.w} height={row} rx="4" class="ch-band" data-at={`${i}:${k > 1 || on ? -1 : 0}`} />
      <text x={names - 10} y={y + row / 2 + em * 0.38} class={`ch-t end name${over?.i === i ? " on" : ""}`}>{fitted(s.label, names - 12, em * 1.09)}</text>
      {s.cells.map((q, j) => {
        const v = q.value, top = on ? y + (row - bar) / 2 : y + (row - group) / 2 + j * (bar + 2), se = f.series[j];
        if (v === null) { tips[i][j] = { x: x0, y: top }; return null; }
        const a0 = on ? (v >= 0 ? up : dn) : 0, b0 = a0 + v;
        if (on) { if (v >= 0) up = b0; else dn = b0; }
        const a = x(Math.min(a0, b0)), b = x(Math.max(a0, b0)), cut = on && a0 !== 0 ? 2 : 0, len = Math.max(b - a - cut, v ? 1 : 0), tip = !on || j === (v >= 0 ? last : least);
        tips[i][j] = { x: v >= 0 ? b : a, y: top };
        return <path key={j} d={barPath(v >= 0 ? b - len : a, top, len, bar, tip ? (v >= 0 ? "right" : "left") : "none")} class={`ch-fill ${tone(se.slot, se.rest || (k1 && s.rest))}`} style={!(k1 && s.rest) && !se.rest && fillOf(r.id, se.slot) ? { fill: fillOf(r.id, se.slot) } : undefined} data-at={`${i}:${j}`} data-dim={over && over.i === i && over.s >= 0 && over.s !== j && f.series.length > 1 ? "" : undefined} />;
      })}
      {on || k === 1 ? <text x={(s.value ?? 0) < 0 && !on ? x(s.value ?? 0) - 6 : x(on ? up : s.value ?? 0) + 6} y={y + row / 2 + em * 0.36} class={`ch-t value${(s.value ?? 0) < 0 && !on ? " end" : ""}`}>{sums[i][0]}</text>
        : s.cells.map((q, j) => <text key={j} x={(q.value ?? 0) < 0 ? x(q.value ?? 0) - 6 : x(q.value ?? 0) + 6} y={y + (row - group) / 2 + j * (bar + 2) + bar / 2 + em * 0.36} class={`ch-t value${(q.value ?? 0) < 0 ? " end" : ""}`}>{sums[i][j]}</text>)}
    </g>;
  });
  return { w: r.w, h, down: true, body: <>{body}<path d={`M${Math.round(x0) + 0.5} 0V${h}`} class="ch-zero" /></>, spot: ({ i, s }) => tips[i]?.[Math.max(0, s)] ?? { x: x0, y: i * row }, near: (_x, y) => (n ? { i: clamp(Math.floor(y / row), 0, n - 1), s: f.series.length > 1 ? -1 : 0 } : null) };
}

function lines(f: Figures, c: Chart, r: Room, over: At | null): Drawing {
  const { em } = r, n = f.steps.length, on = stacked(c), many = f.series.length > 1, top = em * 1.9, bottom = r.h - em * (twoLines(f) ? 3.1 : 1.9), endRoom = many && r.w >= 420 ? Math.min(Math.max(...f.series.map((s) => widthOf(s.label, em))) + 14, r.w * 0.24) : 10;
  const ax = upAxis(f, scaleOf(valuesOf(f, c), steps(r.h)), r, top, bottom, endRoom), wide = r.w - ax.left - endRoom, x = (i: number) => (n < 2 ? ax.left + wide / 2 : ax.left + 6 + (i / (n - 1)) * (wide - 12)), y0 = ax.y(0);
  const up = f.steps.map(() => 0), dn = f.steps.map(() => 0), marks: (({ x: number; top: number; low: number }) | null)[][] = [];
  f.series.forEach((_, j) => { marks.push(f.steps.map((s, i) => { const v = s.cells[j]?.value; if (v === null || v === undefined) return null; if (!on) return { x: x(i), top: ax.y(v), low: y0 }; const at = v < 0 ? dn : up, from = at[i]; at[i] = from + v; return { x: x(i), top: ax.y(at[i]), low: ax.y(from) }; })); });
  const area = c.kind === "area", dots = n <= 31 && !on, ends = marks.map((m) => { for (let i = n - 1; i >= 0; i--) if (m[i]) return m[i]; return null; });
  const named = many && endRoom > 10 ? apart(ends.map((e, j) => (e ? (on && marks[j].at(-1) ? ((marks[j].at(-1) as { top: number; low: number }).top + (marks[j].at(-1) as { low: number }).low) / 2 : e.top) : y0)), em * 1.25, top - em, bottom) : null;
  // One line says its highest and its last figure by itself.
  const one = many ? [] : (() => { let hi = -1; f.steps.forEach((s, i) => { if (s.value !== null && (hi < 0 || s.value > (f.steps[hi].value ?? -Infinity))) hi = i; }); const end = f.steps.reduce((a, s, i) => (s.value === null ? a : i), -1); return [...new Set([hi, end])].filter((i) => i >= 0 && (i !== end || end === hi || Math.abs(x(hi) - x(end)) > em * 5)); })();
  const half = n > 1 ? (wide - 12) / (n - 1) / 2 : wide / 2;
  return {
    w: r.w, h: r.h,
    body: <>
      {ax.body}
      <rect x={ax.left} y={top - em} width={wide} height={bottom - top + em} class="ch-band still" />
      {area && marks.map((m, j) => <path key={`a${j}`} d={areaPath(m)} class={`ch-area ${tone(f.series[j].slot, f.series[j].rest)}`} data-stack={on ? "" : undefined} style={on && !f.series[j].rest && fillOf(r.id, f.series[j].slot) ? { fill: fillOf(r.id, f.series[j].slot) } : undefined} />)}
      {over && f.steps[over.i] && <path d={`M${Math.round(x(over.i)) + 0.5} ${top - em}V${bottom}`} class="ch-cross" />}
      {marks.map((m, j) => <path key={`l${j}`} d={linePath(m.map((p) => p && { x: p.x, y: p.top }))} class={on ? "ch-edge" : `ch-line ${tone(f.series[j].slot, f.series[j].rest)}`} data-dash={on || f.series[j].rest ? undefined : f.series[j].slot} data-dim={!on && over && over.s >= 0 && over.s !== j && many ? "" : undefined} />)}
      {marks.map((m, j) => m.map((p, i) => (p && (dots || over?.i === i || (!m[i - 1] && !m[i + 1])) ? <circle key={`${j}:${i}`} cx={p.x} cy={p.top} r={over?.i === i ? 4.5 : n > 16 ? 2.5 : 3.5} class={`ch-dot ${tone(f.series[j].slot, f.series[j].rest)}`} data-at={`${i}:${j}`} /> : null)))}
      {one.map((i) => { const t = short(f, f.steps[i]), w = widthOf(t, em) / 2, p = marks[0][i]; return p && over?.i !== i ? <text key={i} x={clamp(p.x, ax.left + w, r.w - w)} y={(f.steps[i].value ?? 0) < 0 ? p.top + em * 1.6 : p.top - em * 0.75} class="ch-t mid value">{t}</text> : null; })}
      {named?.map((y, j) => ends[j] && <text key={j} x={r.w - endRoom + 8} y={y + em * 0.35} class={`ch-t${over?.s === j ? " on" : " name"}`}>{fitted(f.series[j].label, endRoom - 8, em)}</text>)}
      {along(f, x, wide / n, wide, bottom + em * 1.45, em, over)}
    </>,
    spot: ({ i, s }) => { const p = marks[Math.max(0, s)]?.[i]; return { x: x(i), y: p ? p.top : top }; },
    near: (px, py) => {
      if (!n || px < ax.left - 6) return null;
      const i = n < 2 ? 0 : clamp(Math.round((px - ax.left - 6 + 0) / (half * 2)), 0, n - 1);
      if (!many) return { i, s: 0 };
      if (on) return { i, s: marks.findIndex((m) => { const p = m[i]; return !!p && py >= Math.min(p.top, p.low) && py <= Math.max(p.top, p.low); }) };
      let s = -1, best = 24;
      marks.forEach((m, j) => { const p = m[i]; if (p && Math.abs(p.top - py) < best) { best = Math.abs(p.top - py); s = j; } });
      return { i, s };
    },
  };
}

function ring(f: Figures, _c: Chart, r: Room, over: At | null): Drawing {
  const { em } = r, beside = r.w >= 330, line = Math.max(em * 1.9, 22), list = f.steps.length * line, size = beside ? Math.min(r.h, r.w * 0.46, 300) : Math.min(r.h - 8, r.w * 0.7), R = size / 2 - 2, inner = R * 0.64, cx = beside ? size / 2 : r.w / 2, h = beside ? r.h : size + 12 + list, cy = beside ? r.h / 2 : size / 2;
  const whole = f.steps.reduce((n, s) => n + (s.value ?? 0), 0) || 1, x0 = beside ? size + 22 : 4, y0 = beside ? Math.max((r.h - list) / 2, 0) : size + 12, spots: Spot[] = [];
  let at = 0;
  const slices = f.steps.map((s, i) => {
    const part = (s.value ?? 0) / whole, from = at, to = at + part, mid = ((from + part / 2) * 2 - 0.5) * Math.PI;
    at = to;
    spots.push({ x: cx + R * 0.82 * Math.cos(mid), y: cy + R * 0.82 * Math.sin(mid) });
    return part > 0 ? <path key={i} d={ringPath(cx, cy, inner, R, from, to)} class={`ch-fill ch-slice ${s.rest ? "ch-rest" : `ch-s${s.slot ?? 0}`}`} style={!s.rest && fillOf(r.id, s.slot ?? 0) ? { fill: fillOf(r.id, s.slot ?? 0) } : undefined} data-at={`${i}:0`} data-dim={over && over.i !== i ? "" : undefined} /> : null;
  });
  const told = over ? f.steps[over.i] : undefined, big = told ? told.part ?? told.shown : f.all.shown, fits = Math.min(em * 2, (inner * 1.7 * em) / Math.max(widthOf(big, em), 1)), nums = Math.max(...f.steps.map((s) => widthOf(s.shown, em))), parts = widthOf("over 99%", em);
  const roomy = r.w - x0 - nums - parts - 40 > Math.min(110, Math.max(...f.steps.map((s) => widthOf(s.label, em * 1.09))));
  return {
    w: r.w, h, down: true, whole: true,
    body: <>
      {slices}
      <text x={cx} y={cy + fits * 0.18} class="ch-t mid big" style={{ fontSize: `${fits}px` }}>{big}</text>
      <text x={cx} y={cy + fits * 0.18 + em * 1.5} class="ch-t mid">{fitted(told ? told.label : "in all", inner * 1.6, em)}</text>
      {f.steps.map((s, i) => <g key={i} class="ch-step" data-on={over?.i === i ? "" : undefined}>
        <rect x={x0 - 4} y={y0 + i * line} width={r.w - x0 + 4} height={line} rx="4" class="ch-band" data-at={`${i}:0`} />
        <rect x={x0 + 2} y={y0 + i * line + line / 2 - 5} width="10" height="10" rx="2" class={`ch-fill ${s.rest ? "ch-rest" : `ch-s${s.slot ?? 0}`}`} style={!s.rest && fillOf(r.id, s.slot ?? 0) ? { fill: fillOf(r.id, s.slot ?? 0) } : undefined} />
        <text x={x0 + 20} y={y0 + i * line + line / 2 + em * 0.36} class="ch-t name">{fitted(s.label, r.w - x0 - 24 - parts - (roomy ? nums + 16 : 0), em * 1.09)}</text>
        {roomy && <text x={r.w - parts - 8} y={y0 + i * line + line / 2 + em * 0.36} class="ch-t end">{s.shown}</text>}
        <text x={r.w - 4} y={y0 + i * line + line / 2 + em * 0.36} class="ch-t end value">{s.part}</text>
      </g>)}
    </>,
    spot: ({ i }) => spots[i] ?? { x: cx, y: cy }, near: () => null,
  };
}

function cloud(f: Figures, _c: Chart, r: Room, over: At | null): Drawing {
  const { em } = r, d = f.dots ?? { list: [], of: 0, dates: false }, top = em, bottom = r.h - em * 1.9, right = 12, ax = upAxis(f, around(d.list.map((p) => p.y), steps(r.h)), r, top, bottom, right), wide = r.w - ax.left - right, most = Math.max(2, Math.floor(wide / (em * 7)));
  const xs = d.list.map((p) => p.x), sx = d.dates ? dates(xs, most) : { ...around(xs, Math.min(most, 6)), labels: [] as string[] }, x = (v: number) => ax.left + share(v, sx) * wide, size = d.list.length > 400 ? 2.6 : d.list.length > 120 ? 3.4 : 4.5, at = d.list.map((p) => ({ x: x(p.x), y: ax.y(p.y) }));
  return {
    w: r.w, h: r.h,
    body: <>
      {ax.body}
      <g>{sx.ticks.map((t, i) => <g key={t}><path d={`M${Math.round(x(t)) + 0.5} ${top}V${bottom}`} class="ch-rule" /><text x={clamp(x(t), ax.left, r.w - widthOf(sx.labels[i] ?? "", em) / 2)} y={bottom + em * 1.45} class="ch-t mid">{sx.labels[i] ?? shortNumber(t, f.look2)}</text></g>)}</g>
      <g class="ch-cloud" data-many={d.list.length > 120 ? "" : undefined}>{d.list.map((p, i) => <Shape key={i} x={at[i].x} y={at[i].y} r={size} s={p.s} cls={tone(f.series[p.s]?.slot ?? -1, f.series[p.s]?.rest)} />)}</g>
      {over && at[over.i] && <Shape x={at[over.i].x} y={at[over.i].y} r={size + 2.5} s={d.list[over.i].s} cls={tone(f.series[d.list[over.i].s]?.slot ?? -1, f.series[d.list[over.i].s]?.rest)} on />}
    </>,
    spot: ({ i }) => at[i] ?? { x: 0, y: 0 },
    near: (px, py) => { let i = -1, best = 24 ** 2; at.forEach((p, k) => { const q = (p.x - px) ** 2 + (p.y - py) ** 2; if (q < best) { best = q; i = k; } }); return i < 0 ? null : { i, s: 0 }; },
  };
}

/** One figure, how far it is from the period before, and the way there as a small line. */
function figure(f: Figures, _c: Chart, r: Room, over: At | null): Drawing {
  const { em } = r, now = f.now, told = over ? f.steps[over.i] : undefined, main = told ?? now?.cell ?? f.all, spark = f.steps.length > 2 && r.h >= 120, big = clamp(Math.min(r.h * (spark ? 0.24 : 0.34), (r.w * 0.94 * em) / Math.max(widthOf(main.shown, em), 1)), em * 2, 64), y = spark ? big * 1.05 + em * 1.6 : r.h / 2;
  const top = y + em * 2.9 + big * 0.16, bottom = r.h - 6, seen = f.steps.slice(-36), skip = f.steps.length - seen.length, scale = scaleOf(seen.flatMap((s) => (s.value === null ? [] : [s.value]))), x = (i: number) => 5 + (i / Math.max(seen.length - 1, 1)) * (r.w - 10), yy = (v: number) => bottom - share(v, scale) * (bottom - top), pts = seen.map((s, i) => (s.value === null ? null : { x: x(i), y: yy(s.value) })), sign = now?.change && now.way ? (now.way > 0 ? "▲ " : "▼ ") : "";
  return {
    w: r.w, h: r.h,
    body: <>
      <rect x="0" y="0" width={r.w} height={r.h} class="ch-band still" data-at={now || !f.steps.length ? "-1:0" : undefined} />
      {(told || now) && <text x="0" y={y - big * 1.02} class="ch-t">{told?.label ?? now?.label}</text>}
      <text x="0" y={y} class="ch-t hero" style={{ fontSize: `${big}px` }}>{main.shown}</text>
      {!told && now?.change && <text x="0" y={y + em * 1.6 + big * 0.16} class="ch-t name"><tspan class="value">{sign}{now.change}</tspan><tspan class="quiet" dx="6">{fitted(`${now.change === "the same" ? "as" : "than"} ${now.before ?? ""}`, r.w - widthOf(sign + now.change, em) - 24, em)}</tspan></text>}
      {spark && <g><path d={areaPath(pts.map((p) => p && { x: p.x, top: p.y, low: yy(0) }))} class="ch-area ch-one" /><path d={linePath(pts)} class="ch-line ch-one" />{(() => { const i = over ? over.i - skip : seen.length - 1, p = pts[i]; return p && <circle cx={p.x} cy={p.y} r="4.5" class="ch-dot ch-one" />; })()}</g>}
    </>,
    spot: ({ i }) => { const p = pts[i - skip]; return p ?? { x: 0, y }; },
    near: (px, py) => (spark && py > top - em ? { i: skip + clamp(Math.round(((px - 5) / (r.w - 10)) * (seen.length - 1)), 0, seen.length - 1), s: 0 } : null),
  };
}

export function draw(f: Figures, c: Chart, r: Room, over: At | null): Drawing {
  if (c.kind === "figure") return figure(f, c, r, over);
  if (c.kind === "dots") return cloud(f, c, r, over);
  if (c.kind === "donut" && !f.noRing) return ring(f, c, r, over);
  if (c.kind === "line" || c.kind === "area") return lines(f, c, r, over);
  return c.kind === "bars" ? upright(f, c, r, over) : lying(f, c, r, over);
}
