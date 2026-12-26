// How a timeline looks (timeline.ts): months in a small quiet line, the days, weeks or months under it, a hairline down each side of a
// column, a faint wash over weekends, and Today as the one accent. Worked out once as plain marks in the frame's own space, then drawn
// by the board (canvas), a picture as SVG and a slide alike, so that no export can look different. Never shapes: nothing here can be
// picked, moved or left behind.
import { sayDate, SHORT_MONTHS } from "@mini/sdk/days";
import type { Item } from "@mini/deck";
import { dayNumber } from "@mini/sdk/dates";
import type { BoxShape, Rect } from "./model";
import type { Palette } from "./render";
import { columnStart, dayAt, ruledWidth, rulerOf, timelineOf, todayKey, weekday, type Span, type Timeline } from "./timeline";

type Tone = "muted" | "accent";
export interface TimelineMarks {
  washes: Rect[];
  /** Lines down the frame, by their x: the quiet ones, and those a month or a week starts at. */
  lines: { x: number; y: number; strong: boolean }[];
  /** Under the ruler, across. */
  rule: number;
  words: { x: number; y: number; text: string; size: number; tone: Tone }[];
  /** Where today starts, when it is on the timeline. */
  today: number | null;
}

/** The letters of the ruler at 100% and closer; further out they keep this many pixels on screen, so a date can still be read. */
const SIZE = 13, MIN_PX = 10;
/** Further out than this no date fits the ruler, as a frame's name has gone too (frameLabel.ts). */
const WORDS_ZOOM = 0.15;
/** Room between two dates, in letters. */
const GAP = 0.8, INSET = 8;
/** Every how many columns a date can stand when there is no room at each: a week, a season, a half year. */
const STEPS: Record<Timeline["by"], readonly number[]> = { day: [1, 7, 14, 28], week: [1, 2, 4, 8, 13], month: [1, 2, 3, 6, 12] };
/** Lines closer together than this on screen would be a grey field. */
const LINE_PX = 7;

const DAY = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();
/** A day in the words of the ruler. A formatter is made once: making one costs more than drawing the ruler. */
function say(day: string, o: Intl.DateTimeFormatOptions, key: string): string {
  let f = formats.get(key);
  if (!f) { f = new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }); formats.set(key, f); }
  return f.format((dayNumber(day) ?? 0) * DAY);
}
const said = {
  weekday: (d: string) => say(d, { weekday: "short" }, "w"), day: (d: string) => say(d, { day: "numeric" }, "d"), dayMonth: (d: string) => { const on = new Date((dayNumber(d) ?? 0) * DAY); return sayDate(on.getUTCDate(), SHORT_MONTHS[on.getUTCMonth()] ?? ""); },
  month: (d: string) => say(d, { month: "short" }, "m"), monthYear: (d: string) => say(d, { month: "long", year: "numeric" }, "my"), year: (d: string) => d.slice(0, 4),
};

export type Width = (text: string, size: number) => number;

/** The marks of a timeline at this zoom. `width` measures in canvas units. */
export function timelineMarks(f: Pick<BoxShape, "w" | "h">, t: Timeline, zoom: number, today: string, width: Width): TimelineMarks {
  // The columns may end before the frame does or go on past it (`ruledWidth`): nothing is drawn past its side.
  const wide = ruledWidth(f, t), col = wide / t.count, ruler = rulerOf(f), starts = Array.from({ length: t.count }, (_, i) => columnStart(t, i));
  const at = dayAt(t, today), todayX = at === null || at * wide > f.w ? null : at * wide;
  const size = Math.max(SIZE, MIN_PX / zoom), line = size * 1.25, inset = Math.min(INSET, col / 4), words: TimelineMarks["words"] = [];
  const washes: Rect[] = [];
  if (t.by === "day" && col * zoom >= 4) starts.forEach((d, i) => {
    const w = weekday(dayNumber(d) ?? 0);
    if (w !== 0 && w !== 6) return;
    const last = washes[washes.length - 1], w0 = Math.min(col, f.w - i * col);
    if (w0 <= 0) return;
    if (last && Math.abs(last.x + last.w - i * col) < 0.01) last.w += w0; else washes.push({ x: i * col, y: ruler, w: w0, h: Math.max(0, f.h - ruler) });
  });
  // Where the weeks of a timeline of days begin: with it when it starts on a Sunday, else on its first Monday. When the dates thin out, those are left.
  const first = weekday(dayNumber(t.from) ?? 0) === 0 ? 0 : 1, week = t.by === "day" ? Math.max(0, starts.findIndex((d) => weekday(dayNumber(d) ?? 0) === first)) : 0;
  const major = (i: number) => (t.by === "day" ? (i - week) % 7 === 0 : t.by === "month" ? (starts[i] ?? "").slice(5, 7) === "01" : i > 0 && (starts[i] ?? "").slice(0, 7) !== (starts[i - 1] ?? "").slice(0, 7));
  const near = col * zoom < LINE_PX, lines: TimelineMarks["lines"] = [];
  for (let i = 1; i < t.count && i * col < f.w; i++) if (!near || major(i)) lines.push({ x: i * col, y: ruler, strong: major(i) });

  const room = zoom >= WORDS_ZOOM && line <= ruler;
  if (room) {
    const fits = (label: (i: number) => string, step: number) => { for (let i = 0; i < t.count; i += step) if (width(label(i), size) + GAP * size > step * col) return false; return true; };
    const two = line * 2 + 6 <= ruler;
    // One line further out: the month belongs in each date then. With two, it has the line above to itself.
    const kinds: ((i: number) => string)[] = t.by === "month" ? [(i) => said.month(starts[i] ?? "")]
      : !two ? [(i) => said.dayMonth(starts[i] ?? "")]
        : t.by === "week" ? [(i) => said.dayMonth(starts[i] ?? ""), (i) => said.day(starts[i] ?? "")] : [(i) => `${said.weekday(starts[i] ?? "")} ${said.day(starts[i] ?? "")}`, (i) => said.day(starts[i] ?? "")];
    let pick: { label: (i: number) => string; step: number } | null = null;
    for (const step of STEPS[t.by]) { const label = kinds.find((k) => fits(k, step)); if (label) { pick = { label, step }; break; } }
    const low = two ? ruler - line * 0.5 - 6 : ruler / 2, high = ruler - line * 1.5 - 6;
    if (pick) for (let i = pick.step % 7 === 0 ? week : 0; i < t.count; i += pick.step) {
      // The last one is left out where the timeline ends before its words do.
      const x = i * col + inset, text = pick.label(i);
      if (x + width(text, size) <= f.w) words.push({ x, y: low, text, size, tone: "muted" });
    }
    const word = "Today", ww = width(word, size), pad = GAP * size;
    // Far out there is one line, and today's word takes the place of the dates it would run into.
    const beside = todayX === null ? null : todayX + 6 + ww <= f.w ? todayX + Math.min(inset, 6) : todayX - 6 - ww;
    if (two) {
      const month = (i: number) => (i === 0 ? true : t.by === "month" ? (starts[i] ?? "").slice(5, 7) === "01" : (starts[i] ?? "").slice(0, 7) !== (starts[i - 1] ?? "").slice(0, 7));
      const heads = starts.flatMap((_, i) => (month(i) ? [i] : [])), tops: { x: number; w: number }[] = [];
      let spot = beside;
      heads.forEach((i, n) => {
        const from = i * col + inset, end = Math.min(f.w, (heads[n + 1] ?? t.count) * col), d = starts[i] ?? "";
        const texts = t.by === "month" ? [said.year(d)] : [said.monthYear(d), said.month(d)];
        const fit = texts.filter((x) => from + width(x, size) + (heads[n + 1] === undefined ? 0 : pad) <= end), clear = (x: string) => spot === null || spot >= from + width(x, size) + pad || spot + ww + pad <= from;
        // The short name where the long one would run into today's word.
        const text = fit.find(clear) ?? fit[0];
        if (!text) return;
        const w = width(text, size);
        // Today at the very start of a month has the place beside its line; the month's name then stands after it.
        if (spot !== null && !clear(text)) {
          const left = (todayX ?? 0) - 6 - ww, before = tops[tops.length - 1];
          if (left >= 0 && left >= (before ? before.x + before.w + pad : 0) && (todayX ?? 0) <= from + 1) spot = left;
          else if (spot + ww + pad + w + (heads[n + 1] === undefined ? 0 : pad) <= end && spot <= from + 1) { tops.push({ x: spot + ww + pad, w }); words.push({ x: spot + ww + pad, y: high, text, size, tone: "muted" }); return; }
          else return;
        }
        tops.push({ x: from, w });
        words.push({ x: from, y: high, text, size, tone: "muted" });
      });
      if (spot !== null) words.push({ x: spot, y: high, text: word, size, tone: "accent" });
    } else if (beside !== null) {
      for (let i = words.length - 1; i >= 0; i--) { const o = words[i]; if (o && o.x < beside + ww + pad && o.x + width(o.text, size) + pad > beside) words.splice(i, 1); }
      words.push({ x: beside, y: low, text: word, size, tone: "accent" });
    }
  }
  return { washes, lines, rule: ruler, words, today: todayX };
}

// ------------------------------------------------------------------ on the board

/** What the marks of a frame were worked out from: while a board is only moved about, nothing is worked out again. */
const kept = new WeakMap<object, { zoom: number; today: string; font: string; marks: TimelineMarks }>();
let day = { at: 0, key: "" };
/** Today, asked of the clock once a second at most: a drag paints sixty times in one. */
const today = (): string => { const now = Date.now(); if (now - day.at > 1000 || now < day.at) day = { at: now, key: todayKey(new Date(now)) }; return day.key; };

/** The renderer's own: how wide a hairline is, where a line is sharp, and how wide words are in the font set. */
export interface Pen { line: number; x(v: number): number; y(v: number): number; width(text: string): number }

/** How strongly a weekend is washed, and a line drawn where the theme has no hair colour. */
export const WASH_ALPHA = 0.06, HAIR_ALPHA = 0.25;
/** The lines between two days of one week are half as strong as the one a week, or a month, starts at. */
export const QUIET = 0.45;
const AIM_ALPHA = 0.12;

/** The ruler and the columns of `s` when it is a timeline, inside its box at `box` in the space the context is in. */
export function drawTimeline(g: CanvasRenderingContext2D, s: BoxShape, box: Rect, pal: Palette, zoom: number, pen: Pen): void {
  const t = timelineOf(s);
  if (!t) return;
  const width: Width = (text, size) => { g.font = `${size}px ${pal.font}`; return pen.width(text); }, now = today();
  let had = kept.get(s);
  if (!had || had.zoom !== zoom || had.today !== now || had.font !== pal.font) { had = { zoom, today: now, font: pal.font, marks: timelineMarks(s, t, zoom, now, width) }; kept.set(s, had); }
  const { marks } = had, bottom = box.y + s.h, alpha = typeof g.globalAlpha === "number" ? g.globalAlpha : 1;
  g.save();
  if (marks.washes.length) {
    g.fillStyle = pal.muted; g.globalAlpha = alpha * WASH_ALPHA;
    for (const w of marks.washes) { const x = pen.x(box.x + w.x); g.fillRect(x, box.y + w.y, pen.x(box.x + w.x + w.w) - x, w.h); }
  }
  // Without the theme's hair colour the muted ink stands in, faded to about the same weight, as for the dot grid.
  const hair = alpha * (pal.hair ? 1 : HAIR_ALPHA), across = pen.y(box.y + marks.rule);
  g.strokeStyle = pal.hair ?? pal.muted; g.lineWidth = pen.line;
  for (const strong of [false, true]) {
    g.globalAlpha = strong ? hair : hair * QUIET;
    g.beginPath();
    for (const l of marks.lines) if (l.strong === strong) { const x = pen.x(box.x + l.x); g.moveTo(x, box.y + l.y); g.lineTo(x, bottom); }
    if (strong) { g.moveTo(box.x, across); g.lineTo(box.x + s.w, across); }
    g.stroke();
  }
  g.globalAlpha = alpha;
  if (marks.today !== null) {
    const x = pen.x(box.x + marks.today);
    g.strokeStyle = pal.accent; g.lineWidth = pen.line * 1.5;
    g.beginPath(); g.moveTo(x, box.y + marks.rule * 0.15); g.lineTo(x, bottom); g.stroke();
  }
  g.textAlign = "left"; g.textBaseline = "middle";
  for (const w of marks.words) {
    g.font = `${w.size}px ${pal.font}`;
    g.fillStyle = w.tone === "accent" ? pal.accent : pal.muted;
    g.fillText(w.text, box.x + w.x, box.y + w.y);
  }
  g.restore();
}

/** What is over a timeline in a hand: the columns it would settle on, and the date in words, for beside the thing itself (`box`, on the canvas). */
export interface TimelineAim { frame: string; span: Span; words: string; box: Rect; alpha?: number }

/** The columns under a thing in hand, lit faintly from the ruler down. */
export function drawAim(g: CanvasRenderingContext2D, s: BoxShape, box: Rect, aim: TimelineAim, pal: Palette): void {
  const t = timelineOf(s);
  if (!t) return;
  const col = ruledWidth(s, t) / t.count, from = Math.min(s.w, aim.span.a * col), to = Math.min(s.w, (aim.span.b + 1) * col);
  g.save();
  g.globalAlpha = (typeof g.globalAlpha === "number" ? g.globalAlpha : 1) * AIM_ALPHA;
  g.fillStyle = pal.accent;
  g.fillRect(box.x + from, box.y, to - from, s.h);
  g.restore();
}

// ------------------------------------------------------------------ in a picture and on a slide

/** A plain hex colour, `part` of it: anything else is left as it is. */
const faint = (hex: string, part: number): string => (/^#[0-9a-f]{6}$/i.test(hex) ? `${hex}${Math.round(part * 255).toString(16).padStart(2, "0")}` : hex);

/** The marks of `s` for an export, at the size a board has at 100%. */
export const exportMarks = (s: BoxShape, width: Width): TimelineMarks | null => { const t = timelineOf(s); return t ? timelineMarks(s, t, 1, todayKey(), width) : null; };

/**
 * The same marks as items of a slide. `at` takes a point of the frame to the slide and `k` is how much smaller the slide is. The colours
 * are plain hex there (exportImage.ts `plainPalette`), so a faint one carries its own transparency.
 */
export function timelineItems(s: BoxShape, k: number, at: (p: { x: number; y: number }) => { x: number; y: number }, pal: Palette, width: Width): Item[] {
  const marks = exportMarks(s, width);
  if (!marks) return [];
  const items: Item[] = [], line = (x1: number, y1: number, x2: number, y2: number, color: string, w: number): Item => ({ kind: "line", points: [at({ x: x1, y: y1 }), at({ x: x2, y: y2 })], color, width: w * k, name: "Timeline" });
  for (const w of marks.washes) { const p = at(w); items.push({ kind: "box", shape: "rect", x: p.x, y: p.y, w: w.w * k, h: w.h * k, fill: faint(pal.muted, WASH_ALPHA) }); }
  const hair = pal.hair ?? faint(pal.muted, HAIR_ALPHA), quiet = /^#[0-9a-f]{8}$/i.test(hair) ? faint(hair.slice(0, 7), (parseInt(hair.slice(7), 16) / 255) * QUIET) : faint(hair, QUIET);
  for (const l of marks.lines) items.push(line(l.x, l.y, l.x, s.h, l.strong ? hair : quiet, 1));
  items.push(line(0, marks.rule, s.w, marks.rule, hair, 1));
  if (marks.today !== null) items.push(line(marks.today, marks.rule * 0.15, marks.today, s.h, pal.accent, 1.5));
  for (const w of marks.words) {
    const p = at({ x: w.x, y: w.y - w.size * 0.7 });
    // A little wider than measured: a slide's own font may be, and a date must stay on one line.
    items.push({ kind: "box", shape: "rect", x: p.x, y: p.y, w: (width(w.text, w.size) * 1.25 + 4) * k, h: w.size * 1.4 * k, text: { paragraphs: w.text, size: w.size * k, color: w.tone === "accent" ? pal.accent : pal.muted, anchor: "middle" } });
  }
  return items;
}
