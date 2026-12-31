// A habit that ticks itself: what the person did in Flashcards, Focus or Workouts in the last days, counted once. Habits asks when it is opened
// and before the evening reminder; the other app answers how much was done on which day, never more than it shows the person itself.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Habit, type Mark, num, pausedOn, planOn, type Ticker } from "./core";
import { dateText, localDay, parseDate, wordList } from "./days";
import { changeMark, claim, type Found, readHabits, unclaim } from "./store";

/** What Habits asks each app, and may ask it. */
export const ASKS: Record<Ticker, { action: string; input: object }> = {
  flashcards: { action: "flashcards.answered.v1", input: {} },
  focus: { action: "focus.digest.list.v1", input: { sinceDays: 7, limit: 200 } },
  workouts: { action: "workouts.recent.v1", input: { limit: 50 } },
};
const DAYS = 7, WAIT_MS = 4_000;

/** Something done on a day: answers given in a deck, the minutes of a focus block, or a workout. */
export interface Done { day: number; name: string; n: number }
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => typeof x === "object" && x !== null) : []);
const count = (v: unknown): number => (typeof v === "number" && v > 0 ? Math.min(9999, Math.round(v)) : 0);

/** What the other app answered, made safe. */
export function readDone(app: Ticker, answer: unknown): Done[] {
  const a = (answer ?? {}) as { days?: unknown; digests?: unknown; workouts?: unknown };
  if (app === "flashcards") {
    return list(a.days).flatMap((d) => { const day = parseDate(d.date); return day === null ? [] : list(d.decks).flatMap((x) => { const n = count(x.answers); return n ? [{ day, name: String(x.name ?? ""), n }] : []; }); });
  }
  if (app === "workouts") {
    // Its own name, and what was in it: "Run" is an exercise as often as a name.
    return list(a.workouts).flatMap((w) => { const day = parseDate(w.date); return day === null ? [] : [{ day, name: [w.name, ...list(w.exercises).map((e) => e.name)].map((x) => String(x ?? "")).join("\n"), n: 1 }]; });
  }
  // A block that was finished counts for a minute at least, however short it was.
  return list(a.digests).flatMap((x) => { const at = Date.parse(String(x.completedAt)); return Number.isNaN(at) ? [] : [{ day: localDay(new Date(at)), name: String(x.title ?? ""), n: Math.max(1, count(x.focusedMin)) }]; });
}

/** How much of it counts for a habit, by day: from the day it was set, on days it is not paused. */
export function countsFor(h: Habit, done: readonly Done[], today: number): Map<number, number> {
  const out = new Map<number, number>(), rule = h.ticksWith, wanted = rule?.name?.toLowerCase() ?? "";
  if (!rule || h.stopped !== undefined) return out;
  for (const d of done) {
    if (d.day < Math.max(rule.since, h.from, today - DAYS + 1) || d.day > today || pausedOn(h, d.day) || !d.name.toLowerCase().includes(wanted)) continue;
    out.set(d.day, (out.get(d.day) ?? 0) + d.n);
  }
  return out;
}

/** The day after it: never less than what the person ticked, and a day they skipped is done after all. */
export function followed(h: Habit, day: number, was: Mark, n: number): Mark {
  const to = Math.max(was.n, planOn(h, day).amount === 1 ? 1 : n);
  return to === was.n ? was : { n: to, skip: false };
}

/** An app that is not there, is off, or does not answer in time has nothing to say. */
async function ask(ctx: WorkerCtx, app: Ticker): Promise<Done[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), WAIT_MS); });
  try { return readDone(app, await Promise.race([ctx.invoke(ASKS[app].action, ASKS[app].input), late])); } catch { return []; } finally { clearTimeout(timer); }
}

export interface Followed { id: string; name: string; app: Ticker; date: string; was: number; amount: number; of: number; unit: string; /** The day was skipped before. */ skipped?: boolean }

/** Ticks what was done and not counted yet, and says what changed. A tick the person took back stays off until they do more. */
export async function follow(ctx: WorkerCtx, today: number): Promise<Followed[]> {
  const habits = (await readHabits(ctx)).filter((h) => h.ticksWith && h.stopped === undefined), apps = [...new Set(habits.flatMap((h) => h.ticksWith?.app ?? []))];
  if (!apps.length) return [];
  const done = new Map(await Promise.all(apps.map(async (app) => [app, await ask(ctx, app)] as const)));
  const found = habits.flatMap((h) => [...countsFor(h, done.get(h.ticksWith?.app as Ticker) ?? [], today)].map(([day, n]) => ({ id: h.id, day, n })));
  if (!found.length) return [];
  const out: Followed[] = [], failed: Found[] = [];
  for (const more of await claim(ctx, habits.map((h) => h.id), found, today - DAYS + 1)) {
    const { id, day, n } = more, h = habits.find((x) => x.id === id) as Habit, plan = planOn(h, day);
    let was = 0, amount = 0, skipped = false;
    // One that cannot be written, such as a year that could not be read, keeps no other habit from its tick.
    try { await changeMark(ctx, h, day, (mark) => { const next = followed(h, day, mark, n); was = mark.n; amount = next.n; skipped = mark.skip; return next; }); } catch { failed.push(more); continue; }
    if (amount !== was) out.push({ id, name: h.name, app: h.ticksWith?.app as Ticker, date: dateText(day), was, amount, of: plan.amount, unit: plan.unit, ...(skipped ? { skipped } : {}) });
  }
  if (failed.length) await unclaim(ctx, failed);
  return out;
}

const NAMES: Record<Ticker, string> = { flashcards: "Flashcards", focus: "Focus", workouts: "Workouts" };
/** What was ticked, in one line. `when` gives a day before today in words. */
export function followedText(ticked: readonly Followed[], today: string, when: (date: string) => string): string {
  const from = wordList([...new Set(ticked.map((t) => NAMES[t.app]))]), habits = new Set(ticked.map((t) => t.id)), [first] = ticked;
  if (!first) return "";
  if (habits.size > 1) return `${habits.size} habits ticked, from ${from}.`;
  const last = ticked.reduce((a, b) => (b.date > a.date ? b : a)), day = ticked.length > 1 ? ` on ${ticked.length} days` : last.date === today ? "" : ` for ${when(last.date)}`;
  return ticked.length === 1 && last.amount < last.of ? `${last.name}: ${num(last.amount)} of ${num(last.of)}${last.unit ? ` ${last.unit}` : ""}${day}, from ${from}.` : `${last.name} ticked${day}, from ${from}.`;
}
