// A widget that counts down by itself (`WidgetData.endsAt`, CONTRACT § 3.7 "Counting down"). The app says when it ends and writes the
// time left as it was then; the words, the figure and the ring are kept right here, from the clock, so nothing runs the app again for a
// minute that passed. Only words that already say a time left are changed, so what a widget shows says no more than the app wrote.
import { useEffect, useState } from "preact/hooks";
import { frameHidden, onFrameHidden } from "./motion";
import { EACH_MINUTE, clocked, hasClocks } from "./widgetClock";

const MIN = 60_000, SEC = 1000;

/** The parts of `WidgetData` that may say how long is left. */
export interface Counts {
  endsAt?: number; subtitle?: string; caption?: string; value?: string | number; unit?: string;
  progress?: { value: number; max: number; label?: string }; glance?: { text?: string };
}
/** A row that counts: down to `endsAt`, or up from `since`. */
export interface CountRow { badge?: string; endsAt?: number; since?: number }

/** "45 sec" in the last minute, then "12 min", "1 h", "1 h 5 min": rounded up, so it says 1 until it is over. */
export function leftText(ms: number): string {
  if (ms < MIN) return `${Math.max(0, Math.ceil(ms / SEC))} sec`;
  const n = Math.ceil(ms / MIN), h = Math.floor(n / 60), m = n % 60;
  return [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

const two = (n: number): string => String(n).padStart(2, "0");
/** How long has passed, as a stopwatch says it: "0:07", "3:05", "1:02:05". */
export function passedText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / SEC)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
/** How long until `at`: "45 sec", "2 h 5 min", and from a day on by the calendar ("3 days"), so a night the clocks change is one night. */
export function untilText(at: number, now: number): string {
  const ms = at - now;
  if (ms <= 0) return "Now";
  if (ms < 24 * 60 * MIN) return leftText(ms);
  const day = (t: number) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  const n = Math.max(1, Math.round((day(at) - day(now)) / (24 * 60 * MIN)));
  return n === 1 ? "1 day" : `${n} days`;
}
const rowsOf = (d: unknown): CountRow[] => { const r = (d as { items?: unknown } | null | undefined)?.items; return Array.isArray(r) ? r : []; };
const counts = (r: CountRow | null | undefined): boolean => isNum(r?.endsAt) || isNum(r?.since);
/** A row's badge as it reads now. Its `endsAt` stays, since the row also says the time itself. */
function countedRows<T>(d: T, now: number): T {
  if (!rowsOf(d).some(counts)) return d;
  return { ...d, items: rowsOf(d).map((r) => (isNum(r?.endsAt) ? { ...r, badge: untilText(r.endsAt, now) } : isNum(r?.since) ? { ...r, badge: passedText(now - r.since) } : r)) };
}

const SPAN = String.raw`(?:\d+ ?h(?:ours?)?(?: \d+ ?min)?|\d+ ?(?:min(?:utes?)?|sec))`;
/** A time left as widgets say it: "12 min left", "8 min to go", "Next in 8 min". Any other length ("a 45 min gap") is not one. */
const SAID = new RegExp(String.raw`\b${SPAN} (left|to go)\b(?! to\b)|\bin ${SPAN}(?![\w])`, "i");
/** The unit beside a figure: "min to go", "min left", "min". */
const FIGURE = /^min\b/i;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** `text` with the time it says brought up to now. Text that says none comes back as it is. */
export function countedText(text: string, endsAt: number, now: number): string {
  const ms = endsAt - now;
  return text.replace(SAID, (all: string, tail: string | undefined, at: number) => {
    if (ms > 0) return tail ? `${leftText(ms)} ${tail}` : `in ${leftText(ms)}`;
    const over = tail?.toLowerCase() === "left" ? "time is up" : "now";
    return at === 0 && all !== "" ? over.charAt(0).toUpperCase() + over.slice(1) : over;
  });
}

/** Whether `text` says how long is left, so it can be kept right. */
export const saysLeft = (text: unknown): boolean => typeof text === "string" && SAID.test(text);
const figureCounts = (d: Counts): boolean => isNum(d.value) && FIGURE.test(d.unit ?? d.subtitle ?? "");

/** When to stop counting, or null when the widget says no end or shows no time left. */
export function countsDownTo(d: unknown): number | null {
  const c = d as Counts | null | undefined;
  if (typeof c !== "object" || c === null || !isNum(c.endsAt)) return null;
  return figureCounts(c) || [c.subtitle, c.caption, c.progress?.label, c.glance?.text].some(saysLeft) ? c.endsAt : null;
}

/** `d` as it reads at `now`, without its `endsAt`: what is passed on is counted already. The same object when nothing in it counts. */
export function countedDown<T>(given: T, now: number): T {
  const d = countedRows(clocked(given, now), now);
  const end = countsDownTo(d);
  if (end === null) return d;
  const { endsAt: _e, ...rest } = d as Counts;
  const ms = end - now, out: Counts = rest;
  const words = (t: string | undefined) => (t === undefined ? undefined : countedText(t, end, now));
  if (figureCounts(rest)) {
    const last = ms > 0 && ms < MIN;
    out.value = Math.max(0, Math.ceil(ms / (last ? SEC : MIN)));
    if (last) { if (rest.unit !== undefined) out.unit = rest.unit.replace(FIGURE, "sec"); else out.subtitle = rest.subtitle?.replace(FIGURE, "sec"); }
  }
  if (saysLeft(out.subtitle)) out.subtitle = words(out.subtitle);
  if (saysLeft(out.caption)) out.caption = words(out.caption);
  if (rest.progress && saysLeft(rest.progress.label)) {
    // A ring whose label says the time left is counted in minutes.
    const { max } = rest.progress;
    out.progress = { ...rest.progress, value: Math.min(max, Math.max(0, max - Math.ceil(ms / MIN))), label: words(rest.progress.label) };
  }
  if (rest.glance && saysLeft(rest.glance.text)) out.glance = { ...rest.glance, text: words(rest.glance.text) };
  return out as T;
}

/** Among the ends of `useTicks`: draws again at every full second since then, as for a stopwatch. */
export const sinceTick = (since: number): number => -since;

/** How long until what is said changes: each minute, each second in the last one, and never again once it is over. */
export function nextTick(ms: number): number | null {
  if (ms <= 0) return null;
  const step = ms <= MIN ? SEC : MIN;
  return ((ms - 1) % step) + 1;
}

/**
 * Draws again whenever the time left to one of `ends` reads differently. No timer runs without an end, after the last one, or while the
 * page is hidden; shown again, it is right at once.
 */
export function useTicks(ends: readonly number[]): void {
  const [, again] = useState(0);
  const key = ends.join(" ");
  useEffect(() => {
    if (!key) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const go = (hidden: boolean) => {
      clearTimeout(t);
      const now = Date.now();
      const wait = hidden ? [] : ends.flatMap((e) => (e < 0 ? SEC - ((((now + e) % SEC) + SEC) % SEC) : nextTick(e - now) ?? []));
      if (wait.length) t = setTimeout(() => { again((n) => n + 1); go(frameHidden()); }, Math.min(...wait));
    };
    go(frameHidden());
    const off = onFrameHidden((hidden) => { if (!hidden) again((n) => n + 1); go(hidden); });
    return () => { off(); clearTimeout(t); };
  }, [key]);
}

/** What a widget's words move with, for `useTicks`: the end it counts down to, every minute when it shows clocks, and what its rows count to. */
export const ticksOf = (d: unknown): number[] => { const end = countsDownTo(d); return [...(end === null ? [] : [end]), ...(hasClocks(d) ? [EACH_MINUTE] : []), ...rowsOf(d).flatMap((r) => (isNum(r?.endsAt) ? [r.endsAt] : isNum(r?.since) ? [sinceTick(r.since)] : []))]; };

/** A widget's data as it reads now, kept so to its end. */
export function useCountdown<T>(d: T): T {
  const ends = ticksOf(d);
  useTicks(ends);
  return ends.length ? countedDown(d, Date.now()) : d;
}
