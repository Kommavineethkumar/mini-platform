// The drawing of a close-up (closeup.ts), as SVG text with its words for a screen reader. Everything it gets has been read and held to a
// size by readCloseup. One width, one paper and a few shapes for all kinds, so that a film looks like one thing.
import { crate, esc, tick } from "./art";
import type { Measure } from "./card";
import { type Closeup, marks, noticed, REST, trips } from "./closeup";
import { C, MARKED, PAPER, PARTS } from "./palette";
import { rightToLeft, wrap } from "./wrap";

export interface CloseupLook {
  font: string;
  dark?: boolean;
  /** Nothing moves: for a reader who asked for that, and for a page that is read. */
  still?: boolean;
  lang?: string;
}
export interface Drawing { svg: string; w: number; h: number; /** The same in words, for a screen reader. */ words: string }

const W = 640, PAD = 24, WIDE = W - 2 * PAD;
const cut = (t: string, w: number, wide: (t: string) => number): string => {
  if (wide(t) <= w) return t;
  let s = [...t];
  while (s.length > 1 && wide(`${s.join("")}…`) > w) s = s.slice(0, -1);
  return `${s.join("").trimEnd()}…`;
};

export function drawCloseup(c: Closeup, look: CloseupLook, measure: Measure): Drawing {
  const p = PAPER[look.dark ? "dark" : "light"], ink = look.dark ? "#0b0c0f" : C.ink, cell = look.dark ? "#34363f" : "#f1f2f6", mark = MARKED[look.dark ? "dark" : "light"], out: string[] = [];
  /** A number below 1 keeps its first three digits, wherever they stand, so that 0.0004 is not 0. Cents are told as cents. */
  const say = (n: number, money = false): string => {
    const size = Math.abs(n);
    if (n && size < 1e-9) return String(Number(n.toPrecision(3)));
    const digits = size < 1 ? { maximumSignificantDigits: 3 } : money && !Number.isInteger(n) ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: size < 100 ? 2 : 1 };
    try { return n.toLocaleString(look.lang ?? "en-US", digits); } catch { return String(n); }
  };
  const long = (unit = ""): boolean => unit.length > 14;
  /** An amount with its unit: $48, 62%, 480 MB. A long unit stands above the drawing instead. */
  const amountOf = (n: number, unit = ""): string => (!unit || long(unit) ? say(n) : /^\p{Sc}$/u.test(unit) ? `${n < 0 ? "-" : ""}${unit}${say(Math.abs(n), true)}` : `${say(n)}${unit === "%" ? "" : " "}${unit}`);
  const wide = (size: number, weight: number) => (t: string): number => measure(t, size, weight);
  const fitted = (t: string, w: number, size: number, weight: number): string => cut(t, w, wide(size, weight));
  /** Words over a few lines, and no more than `most`: what is left over ends in a dot. */
  const lines = (t: string, w: number, size: number, weight: number, most: number): string[] => { const all = wrap(t, w, wide(size, weight)); return all.length <= most ? all : [...all.slice(0, most - 1), cut(`${all.slice(most - 1).join(" ")}`, w, wide(size, weight))]; };
  /** Words from `x`, or up to it with `end`. In a script that runs from right to left they take the same room. */
  const textOf = (x: number, y: number, t: string, size: number, weight = 400, fill: string = p.text, end = ""): string => {
    const rtl = rightToLeft(t), anchor = rtl && end !== "middle" ? (end ? "" : "end") : end;
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor ? ` text-anchor="${anchor}"` : ""}${rtl ? ' direction="rtl"' : ""}>${esc(t)}</text>`;
  };
  const text = (...a: Parameters<typeof textOf>): void => { out.push(textOf(...a)); };
  /** What comes in one after the other. `i` is its turn. */
  const turn = (i: number, body: string): string => (look.still ? body : `<g class="in" style="animation-delay:${Math.round(i)}ms">${body}</g>`);
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string, more = ""): string => `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(0, w).toFixed(1)}" height="${h.toFixed(1)}" rx="${r}" fill="${fill}"${more}/>`;
  const stop = (t: string): string => (/[.!?…。]$/.test(t) ? t : `${t}.`);
  let h = 0, words = "";

  if (c.is === "steps") {
    const timed = c.items.some((m) => m.when), side = timed ? Math.min(190, Math.max(...c.items.map((m) => measure(m.when ?? "", 15, 600)))) + 16 : 0, cx = PAD + side + 14, x = cx + 30, w = W - PAD - x;
    const rows = c.items.map((m) => ({ m, name: lines(m.name, w, 17, 600, 2), note: m.note ? lines(m.note, w, 15, 400, 2) : [] }));
    const tall = rows.map((r) => r.name.length * 22 + r.note.length * 20 + 18), tops = tall.map((_, i) => PAD - 6 + tall.slice(0, i).reduce((a, b) => a + b, 0)), mid = (i: number): number => tops[i] + 20;
    if (c.pick) out.push(box(12, tops[c.pick - 1], W - 24, tall[c.pick - 1], 12, mark));
    out.push(`<path d="M${cx.toFixed(1)} ${mid(0)}V${mid(rows.length - 1)}" stroke="${p.dash}" stroke-width="3" stroke-linecap="round"/>`);
    rows.forEach((r, i) => {
      const on = !c.pick || c.pick === i + 1, y = mid(i), size = timed ? 8 : 14;
      out.push(turn(i * 120, `${r.m.when ? textOf(cx - 26, y + 5.5, fitted(r.m.when, 191, 15, 600), 15, 600, on && c.pick ? p.text : p.quiet, "end") : ""}<circle cx="${cx.toFixed(1)}" cy="${y}" r="${size}" fill="${on ? C.sun : p.paper}" stroke="${on ? C.ink : p.dash}" stroke-width="${on ? 0 : 3}"/>${timed ? "" : textOf(cx, y + 5, String(i + 1), 14, 700, on ? C.ink : p.quiet, "middle")}${r.name.map((l, k) => textOf(x, y + 6 + k * 22, l, 17, 600)).join("")}${r.note.map((l, k) => textOf(x, y + 5 + r.name.length * 22 + k * 20, l, 15, 400, c.pick === i + 1 ? p.text : p.quiet)).join("")}`));
    });
    h = tops[rows.length - 1] + tall[rows.length - 1] + PAD - 8;
    words = `${c.items.map((m, i) => `${m.when ? `${m.when}: ` : `${i + 1}. `}${stop(m.name)}${m.note ? ` ${stop(m.note)}` : ""}`).join(" ")}${c.pick ? ` Marked: ${stop(c.items[c.pick - 1].name)}` : ""}`;
  } else if (c.is === "compare") {
    const n = c.items.length, gap = 14, w = (WIDE - gap * (n - 1)) / n, room = w - 32, size = n > 2 ? 15 : 16;
    const sides = c.items.map(([name, list]) => ({ name, on: c.pick === name, head: lines(name, room - (c.pick === name ? 30 : 0), 18, 700, 2), list: list.map((t) => lines(t, room - 16, size, 400, 4)) }));
    const head = Math.max(...sides.map((s) => s.head.length)) * 23 + 24, tall = head + Math.max(...sides.map((s) => s.list.reduce((a, l) => a + l.length * 21 + 9, 0))) + 8;
    sides.forEach((s, i) => {
      const x = PAD + i * (w + gap);
      let y = PAD + head + 12;
      const body = s.list.map((l) => { const one = `<circle cx="${(x + 20).toFixed(1)}" cy="${y - 5}" r="3.5" fill="${p.dash}"/>${l.map((t, k) => textOf(x + 32, y + k * 21, t, size)).join("")}`; y += l.length * 21 + 9; return one; }).join("");
      out.push(turn(i * 220, `${box(x, PAD, w, tall, 14, cell, s.on ? ` stroke="${C.leaf}" stroke-width="3"` : "")}${s.head.map((t, k) => textOf(x + 16, PAD + 29 + k * 23, t, 18, 700)).join("")}${s.on ? tick(x + w - 24, PAD + 24) : ""}${body}`));
    });
    h = PAD + tall + PAD;
    words = `${c.items.map(([name, list]) => `${name}: ${stop(list.join("; "))}`).join(" ")}${c.pick ? ` Chosen: ${stop(c.pick)}` : ""}`;
  } else if (c.is === "quote") {
    const size = c.text.length > 180 ? 18 : 21, step = size + 13, x = PAD + 22, w = W - PAD - x, all = wrap(c.text, w - 4, wide(size, 500)), at = marks(c.text, c.mark ?? []);
    let from = 0;
    all.forEach((l, i) => {
      const y = PAD + size + 2 + i * step, start = c.text.indexOf(l, from), rtl = rightToLeft(l), to = start + l.length;
      from = to;
      // The ground behind the words that matter, line by line where they run over.
      const hits = start < 0 ? [] : at.filter(([a, b]) => a < to && b > start).map(([a, b]) => [Math.max(a, start) - start, Math.min(b, to) - start]);
      const ground = hits.map(([a, b]) => { const left = measure(l.slice(0, a), size, 500), long = measure(l.slice(a, b), size, 500); return box((rtl ? x + w - left - long : x + left) - 4, y - size - 1, long + 8, size + 10, 6, mark); }).join("");
      out.push(turn(i * 110, `${ground}${rtl ? textOf(x + w, y, l, size, 500, p.text, "end") : textOf(x, y, l, size, 500)}`));
    });
    const tall = all.length * step;
    out.unshift(box(PAD, PAD, 6, tall, 3, C.sun));
    h = PAD + tall + PAD;
    if (c.from) { text(x, h + 4, fitted(c.from, w, 15, 400), 15, 400, p.quiet); h += 22; }
    words = `“${c.text}”${c.from ? ` From: ${stop(c.from)}` : ""}${c.mark?.length ? ` Marked: ${stop(c.mark.join("; "))}` : ""}`;
  } else if (c.is === "parts" && typeof c.items[0][1] === "number") {
    const items = c.items as [string, number][], sum = items.reduce((a, [, n]) => a + n, 0) || 1, gap = 3, unit = c.unit;
    const share = (n: number): string => { const s = (n / sum) * 100; return s < 1 ? "under 1%" : `${s > 99 && s < 100 ? 99 : Math.round(s)}%`; }, plain = unit === "%", bar = plain && !c.whole ? PAD : PAD + 32, colour = (i: number): string => (items[i][0] === REST ? p.dash : PARTS[i % PARTS.length]);
    if (bar > PAD) text(PAD, PAD + 15, fitted(c.whole ?? "In all", WIDE * 0.62, 19, 700), 19, 700);
    if (!plain) text(W - PAD, PAD + 15, amountOf(sum, unit), 19, 700, p.text, "end");
    let x = PAD, y = bar + 46;
    const room = WIDE - gap * (items.length - 1);
    items.forEach(([, n], i) => { const w = room * (n / sum); out.push(turn(i * 120, box(x, bar, w, 30, Math.min(7, w / 2), colour(i)))); x += w + gap; });
    items.forEach(([name, n], i) => {
      const on = c.pick === name;
      out.push(turn(i * 120, `${on ? box(12, y, W - 24, 30, 9, mark) : ""}${box(PAD, y + 8, 14, 14, 4, colour(i))}${textOf(PAD + 26, y + 20.5, fitted(name, WIDE * 0.52, 16, on ? 700 : 600), 16, on ? 700 : 600)}${plain ? "" : textOf(W - PAD - 130, y + 20.5, share(n), 15, 400, on ? p.text : p.quiet, "end")}${textOf(W - PAD, y + 20.5, amountOf(n, unit), 16, 700, p.text, "end")}`));
      y += 30;
    });
    h = y + PAD - 8;
    words = `${c.whole ?? "In all"}${plain ? "" : `, ${amountOf(sum, unit)}`}: ${items.map(([k, n]) => `${k} ${amountOf(n, unit)}${plain ? "" : `, ${share(n)}`}`).join("; ")}.${c.pick ? ` Marked: ${stop(c.pick)}` : ""}`;
  } else if (c.is === "parts") {
    const items = c.items as [string, string[]][], x = PAD + 218, w = W - PAD - x, name = lines(c.whole ?? "All of it", 126, 17, 700, 3);
    const rows = items.map(([k, holds]) => ({ k, name: lines(k, w - 28, 16, 600, 2), holds: holds.length ? lines(holds.join(" · "), w - 28, 15, 400, items.length > 4 ? 2 : 3) : [] })), tall = rows.map((r) => r.name.length * 21 + r.holds.length * 19 + 19), gap = 10, sum = tall.reduce((a, b) => a + b, 0) + gap * (rows.length - 1), box0 = name.length * 22 + 28, all = Math.max(sum, box0), mid = PAD + all / 2;
    let y = PAD + (all - sum) / 2;
    const body = rows.map((r, i) => {
      const at = y + tall[i] / 2, on = c.pick === r.k, one = turn(i * 120, `<path d="M${PAD + 150} ${mid.toFixed(1)}C${PAD + 186} ${mid.toFixed(1)} ${x - 36} ${at.toFixed(1)} ${x} ${at.toFixed(1)}" fill="none" stroke="${on ? C.sun : C.blue}" stroke-width="4" stroke-linecap="round"/>${box(x, y, w, tall[i], 12, on ? mark : cell)}${r.name.map((l, k) => textOf(x + 14, y + 25 + k * 21, l, 16, 600)).join("")}${r.holds.map((l, k) => textOf(x + 14, y + 24 + r.name.length * 21 + k * 19, l, 15, 400, on ? p.text : p.quiet)).join("")}`);
      y += tall[i] + gap;
      return one;
    });
    out.push(...body, box(PAD, mid - box0 / 2, 150, box0, 14, ink));
    name.forEach((l, i) => { text(PAD + 75, mid - box0 / 2 + 31 + i * 22, l, 17, 700, C.lit, "middle"); });
    h = PAD + all + PAD;
    words = `${c.whole ?? "All of it"}: ${items.map(([k, holds]) => `${k}${holds.length ? ` (${holds.join(", ")})` : ""}`).join("; ")}.${c.pick ? ` Marked: ${stop(c.pick)}` : ""}`;
  } else if (c.is === "bars") {
    const low = Math.min(0, ...c.items.map(([, n]) => n)), most = Math.max(0, ...c.items.map(([, n]) => n), c.limit?.at ?? 0), scale = WIDE / Math.max(most - low, 1e-9), zero = PAD - low * scale, rh = 58;
    let y = PAD;
    if (long(c.unit)) { text(PAD, y + 12, fitted(`In ${c.unit}`, WIDE, 15, 400), 15, 400, p.quiet); y += 30; }
    const top = y, x = c.limit ? zero + scale * c.limit.at : 0;
    c.items.forEach(([name, n], i) => {
      const over = c.limit !== undefined && n > c.limit.at, w = Math.max(n ? 6 : 2, Math.abs(n) * scale);
      text(PAD, y + 14, fitted(name, 370, 16, 600), 16, 600);
      text(W - PAD, y + 14, amountOf(n, c.unit), 16, 700, p.text, "end");
      out.push(turn(i * 140, box(Math.max(PAD, Math.min(W - PAD - w, n < 0 ? zero - w : zero)), y + 22, w, 20, Math.min(6, w / 2), over ? C.tom : c.pick === name ? C.sun : C.blue)));
      y += rh;
    });
    if (low < 0) for (let i = 0; i < c.items.length; i++) out.push(`<path d="M${zero.toFixed(1)} ${top + i * rh + 20}v24" stroke="${p.text}" stroke-width="2" stroke-linecap="round"/>`);
    if (c.limit) {
      for (let i = 0; i < c.items.length; i++) out.push(`<path d="M${x.toFixed(1)} ${top + i * rh + 20}v24" stroke="${p.text}" stroke-width="3" stroke-linecap="round"/>`);
      text(x, y + 10, fitted(`${c.limit.name}: ${amountOf(c.limit.at, c.unit)}`, Math.max(x - PAD, W - PAD - x), 15, 600), 15, 600, p.text, x > W / 2 ? "end" : "");
      y += 26;
    }
    h = y - 14 + PAD;
    words = `${c.items.map(([k, n]) => `${k}: ${amountOf(n, c.unit)}`).join(". ")}.${c.limit ? ` ${c.limit.name}: ${amountOf(c.limit.at, c.unit)}.` : ""}${long(c.unit) ? ` In ${c.unit}.` : ""}`;
  } else if (c.is === "table") {
    const n = c.columns.length, gap = 6, room = WIDE - gap * (n - 1), used = (i: number): boolean => !!c.use?.includes(c.columns[i]), byColumn = c.by === "columns", rows = c.rows.length ? c.rows : [c.columns.map(() => "")];
    // Even columns while every text fits. Else a column gets room by its longest text, and the text runs over a few lines.
    const need = c.columns.map((name, i) => Math.max(measure(name, 15, 700), ...rows.map((r) => measure(r[i], 15, 700))) + 18), even = need.every((w) => w <= room / n), least = Math.min(76, room / n), share = need.map((w) => Math.min(w, 260)), extra = room - least * n, sum = share.reduce((a, b) => a + b, 0);
    const cw = share.map((w) => (even ? room / n : least + extra * (w / sum))), at = cw.map((_, i) => PAD + cw.slice(0, i).reduce((a, b) => a + b + gap, 0));
    const heads = c.columns.map((name, i) => lines(name, cw[i] - 12, 15, 700, 2)), top = PAD + 6 + Math.max(...heads.map((l) => l.length)) * 20;
    const cells = rows.map((r, k) => r.map((t, i) => lines(t, cw[i] - 14, 15, used(i) || c.pick === k + 1 ? 700 : 400, 4))), tall = cells.map((r) => Math.max(1, ...r.map((l) => l.length)) * 19 + 13), between = byColumn ? 0 : gap, tops = tall.map((_, k) => top + tall.slice(0, k).reduce((a, b) => a + b + between, 0));
    heads.forEach((l, i) => { l.forEach((t, k) => { text(at[i] + 8, PAD + 12 + k * 20, t, 15, 700, !c.use || used(i) ? p.text : p.quiet); }); });
    const one = (k: number, i: number): string => {
      const on = used(i), mine = c.pick === k + 1;
      return `${byColumn || !on ? "" : box(at[i], tops[k], cw[i], tall[k], 7, "#8be0b4")}${cells[k][i].map((t, l) => textOf(at[i] + 8, tops[k] + 21 + l * 19, t, 15, on || mine ? 700 : 400, on ? "#0b2b18" : mine || !c.use ? p.text : p.quiet)).join("")}`;
    };
    // Kept together by record: a row is one block. Kept together by field: a column is.
    const end = tops[rows.length - 1] + tall[rows.length - 1];
    if (byColumn) c.columns.forEach((_, i) => { out.push(turn(i * 90, `${box(at[i], top, cw[i], end - top + 4, 10, used(i) ? "#8be0b4" : cell)}${rows.map((_r, k) => one(k, i)).join("")}`)); });
    else rows.forEach((_, k) => { out.push(turn(k * 110, `${box(PAD, tops[k], WIDE, tall[k], 7, c.pick === k + 1 ? mark : cell)}${c.columns.map((_name, i) => one(k, i)).join("")}`)); });
    h = end + (byColumn ? 4 : 0) + PAD;
    words = `${c.by ? `Each ${byColumn ? "column" : "row"} is kept together. ` : ""}${c.columns.filter(Boolean).join(", ")}. ${c.rows.map((r) => stop(r.map((t, i) => (i && c.columns[i] && t ? `${c.columns[i]} ${t}` : t)).filter(Boolean).join(", "))).join(" ")}${c.use?.length ? ` Used here: ${c.use.join(", ")}.` : ""}${c.pick ? ` Marked: ${stop(c.rows[c.pick - 1]?.[0] ?? "")}` : ""}`.trim();
  } else if (c.is === "lanes") {
    const tall = Math.min(34, 260 / c.count), top = PAD + 30, mid = top + (tall * c.count) / 2, end = W - PAD - 118, safe = c.safe, over = (i: number): boolean => safe !== undefined && i >= safe, bad = safe !== undefined && c.count > safe, state = safe === undefined ? "" : bad ? `${say(c.count - safe)} too many` : `Up to ${say(safe)} is fine`;
    text(PAD, PAD + 13, `${say(c.count)} ${c.label ?? "at once"}`, 19, 700);
    if (state) text(W - PAD, PAD + 13, state, 15, 600, bad ? (look.dark ? "#ffbfb2" : "#a32210") : p.quiet, "end");
    for (let i = 0; i < c.count; i++) {
      const y = top + i * tall + tall / 2, fill = over(i) ? C.tom : C.sun, line = over(i) ? C.tom : C.blue, w = Math.min(12, tall * 0.42), d = `M${PAD + 96} ${y.toFixed(1)}C${PAD + 240} ${y.toFixed(1)} ${end - 160} ${(mid + (y - mid) * 0.3).toFixed(1)} ${end} ${(mid + (y - mid) * 0.12).toFixed(1)}`;
      out.push(turn(i * 60, `${box(PAD, y - tall * 0.42, 92, tall * 0.84, Math.min(8, tall * 0.3), fill)}${tall > 15 ? `<text x="${PAD + 46}" y="${(y + Math.min(5, tall * 0.2)).toFixed(1)}" text-anchor="middle" font-size="${Math.min(14, tall * 0.58).toFixed(1)}" font-weight="700" fill="${C.ink}">${i + 1}</text>` : ""}<path d="${d}" fill="none" stroke="${line}" stroke-width="${w.toFixed(1)}" stroke-linecap="round"/><path class="go" d="${d}" fill="none" stroke="${C.white}" stroke-opacity=".75" stroke-width="${(w * 0.34).toFixed(1)}" stroke-linecap="round" stroke-dasharray="2 20"/>`));
    }
    const into = lines(c.into ?? "Together", 102, 16, 700, 2);
    out.push(box(end, mid - 30, 118, 60, 14, ink));
    into.forEach((l, i) => { text(end + 59, mid + 6 + (i - (into.length - 1) / 2) * 20, l, 16, 700, C.lit, "middle"); });
    h = top + Math.max(tall * c.count, 64) + PAD;
    words = `${say(c.count)} ${c.label ?? "at once"}${c.into ? ` into ${c.into}` : ""}${state ? `. ${state}` : ""}.`;
  } else if (c.is === "batches") {
    const n = trips(c.total, c.size), unit = c.unit ? ` ${c.unit}` : "", groups = `${say(n)} ${n === 1 ? "group" : "groups"}`, shown = Math.min(n, 240), many = n > 60, s = many ? 9 : 22, step = many ? 14.5 : 29, per = Math.floor(WIDE / step), top = PAD + 84;
    out.push(crate(PAD, PAD, 60));
    text(PAD + 76, PAD + 26, fitted(`${say(c.size)}${unit}`, 270, 22, 700), 22, 700);
    text(PAD + 76, PAD + 50, "in each group", 15, 400, p.quiet);
    text(W - PAD, PAD + 26, fitted(groups, 230, 22, 700), 22, 700, p.text, "end");
    text(W - PAD, PAD + 50, fitted(`for ${say(c.total)}${unit}`, 270, 15, 400), 15, 400, p.quiet, "end");
    for (let i = 0; i < shown; i++) { const x = PAD + (i % per) * step, y = top + Math.floor(i / per) * step; out.push(turn(Math.min(1400, i * (many ? 5 : 22)), many ? box(x, y, s, s, 2, C.tom) : crate(x, y, s))); }
    h = top + Math.ceil(shown / per) * step + PAD - 6;
    if (n > shown) { text(PAD, h + 4, `${say(shown)} of them fit here.`, 14, 400, p.quiet); h += 22; }
    words = `${say(c.total)}${unit} in groups of ${say(c.size)} is ${groups}.`;
  } else {
    const hit = noticed(c.take, c.oneIn), k = hit > 99.5 ? 100 : Math.min(99, Math.round(hit)), unit = c.unit ? ` ${c.unit}` : "", step = WIDE / 20, top = PAD + 62;
    text(PAD, PAD + 16, fitted(`Checking ${say(c.take)}${unit}`, WIDE, 22, 700), 22, 700);
    text(PAD, PAD + 42, k === 100 ? `notices a mistake in 1 of ${say(c.oneIn)} almost every time` : `notices a mistake in 1 of ${say(c.oneIn)} about ${k} times in 100`, 16, 400, p.quiet);
    for (let i = 0; i < 100; i++) out.push(turn(i * 9, `<circle cx="${(PAD + (i % 20) * step + step / 2).toFixed(1)}" cy="${top + Math.floor(i / 20) * 26 + 12}" r="8.5" fill="${i < k ? C.leaf : C.tom}"/>`));
    h = top + 5 * 26 + PAD;
    words = `A check of ${say(c.take)}${unit} would notice a mistake in 1 of ${say(c.oneIn)} about ${k} times in 100.`;
  }
  h = Math.round(h);
  const move = look.still ? "" : "<style>.in{animation:i .5s cubic-bezier(.22,1,.36,1) both}@keyframes i{from{opacity:0;transform:translateY(10px)}}.go{animation:g 1s linear infinite}@keyframes g{to{stroke-dashoffset:-22}}@media(prefers-reduced-motion:reduce){.in,.go{animation:none}}</style>";
  return { w: W, h, words, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" font-family="${esc(look.font)}">${move}${box(1, 1, W - 2, h - 2, 20, p.paper, ` stroke="${p.edge}" stroke-width="2"`)}${out.join("")}</svg>` };
}

export const CODE_LINES = 6;
/** A few lines of the real thing: a query, a command, a formula. */
export function drawCode(code: string, look: CloseupLook, measure: Measure): Drawing {
  const all = code.replace(/\t/g, "  ").split("\n").slice(0, CODE_LINES).flatMap((l) => (measure(l, 16, 400) * 1.15 <= WIDE ? [l] : wrap(l, WIDE / 1.15, (s) => measure(s, 16, 400)))).slice(0, 8);
  const h = 26 + all.length * 24;
  return { w: W, h, words: code, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}">${box0(h, look.dark)}${all.map((l, i) => `<text x="20" y="${30 + i * 24}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="16" fill="#cfe0ff" xml:space="preserve">${esc(l)}</text>`).join("")}</svg>` };
}
const box0 = (h: number, dark = false): string => `<rect x="1" y="1" width="${W - 2}" height="${h - 2}" rx="14" fill="${dark ? "#0b0c0f" : C.ink}" stroke="${dark ? "#34363f" : C.ink}" stroke-width="2"/>`;
