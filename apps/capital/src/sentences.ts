// Capital in plain sentences (Labs, `labsCapitalWords`; apps.html#capital-sentences).
// Pure: no DOM, no SDK, no network, no model. A handful of fixed rules turn this week's and last week's analytics, which Capital
// already works out on this device, into a few plain sentences, each carrying the figures it rests on.
//
// Tone guide (tests hold every sentence to it):
// - State what happened, in the past tense, with the number in the sentence. Never advise, rank, praise, scold or grade.
// - No single score: the self-rated value of an hour is never summarised here.
// - Neutral verbs for change: "rose", "fell", "up from", "down from". No "only", "just", "too", "should", no exclamation marks.
// - Every figure in a sentence is a tappable number that names where it comes from.
import { categories, categoryLabel, weeklyAnalytics, type Row, type Weekly } from "./core";

/** A piece of a sentence: plain text, or a number that points at the figure it came from. */
export type Part = string | { n: string; fig: string };

/** A number a sentence rests on. `ref` names the row of the table below that shows it, when this week's table shows it. */
export interface Figure {
  id: string;
  label: string;
  now: number;
  /** The same figure for the seven days before, when the sentence compares. */
  before?: number;
  ref?: string;
}

export interface Sentence {
  id: string;
  parts: Part[];
  figures: Figure[];
  /** "Why this sentence?": the rule that wrote it, in one plain line. */
  why: string;
}

export interface Weeks {
  now: Weekly;
  before: Weekly;
}

/** The most sentences shown at once: a few, never a report. */
export const MAX_SENTENCES = 5;

/** Only an explicit `true` in Capital's own settings turns the lab on. */
export const capitalWordsOn = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsCapitalWords === true;

/** `date` (YYYY-MM-DD) moved by `days`. */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** This week's analytics and the seven days before, from the hours Capital already keeps. */
export function twoWeeks(hours: Row[], today: string): Weeks {
  return { now: weeklyAnalytics(hours, today), before: weeklyAnalytics(hours, shiftDate(today, -7)) };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const weekday = (date: string) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
const short = (date: string) => { const d = new Date(`${date}T00:00:00Z`); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const span = (w: Weekly) => (w.days.length ? `${short(w.days[0].date)} to ${short(w.days[w.days.length - 1].date)}` : "");
const hrs = (n: number) => (n === 1 ? "hour" : "hours");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const cat = (c: string) => categoryLabel(c).toLowerCase();
const num = (n: number, fig: string): Part => ({ n: String(n), fig });
const BANDS = { morning: "the morning", afternoon: "the afternoon", evening: "the evening" } as const;

/** The whole sentence as plain text, as a screen reader and the tests read it. */
export const sentenceText = (s: Sentence): string => s.parts.map((p) => (typeof p === "string" ? p : p.n)).join("");

/** The figure a number in a sentence points to. */
export const figureOf = (s: Sentence, fig: string): Figure | undefined => s.figures.find((f) => f.id === fig);

/** The rows of the table a sentence was built from: each figure's row, once, in the order the figures name them. */
export const sentenceRows = (s: Sentence): { ref: string; label: string }[] => {
  const seen = new Set<string>();
  const rows: { ref: string; label: string }[] = [];
  for (const f of s.figures) if (f.ref && !seen.has(f.ref)) { seen.add(f.ref); rows.push({ ref: f.ref, label: f.label }); }
  return rows;
};

/** The table row (data-ref) that shows a category's count. */
export const catRef = (c: string) => `cat:${c}`;

type Rule = { order: number; priority: number; sentence: Sentence };

/** A few plain sentences about what changed and what stands out, most important first; none when nothing was closed. */
export function plainSentences({ now, before }: Weeks): Sentence[] {
  const thisWeek = span(now), lastWeek = span(before);
  const closed: Figure = { id: "closed", label: "Finished hours", now: now.count, before: before.count, ref: "closed" };
  if (now.count === 0 && before.count === 0) {
    return [{
      id: "empty",
      parts: ["No hours have been finished in the last two weeks, so there is nothing to describe yet."],
      figures: [closed],
      why: `Counts finished hours dated ${thisWeek} and ${lastWeek}.`,
    }];
  }
  const rules: Rule[] = [];
  const add = (order: number, priority: number, sentence: Sentence) => rules.push({ order, priority, sentence });

  // 1. How much: always first.
  {
    const diff = now.count - before.count;
    let parts: Part[];
    if (now.count === 0) parts = ["No hours were finished this week; the week before had ", num(before.count, "closed"), "."];
    else if (before.count === 0) parts = ["You finished ", num(now.count, "closed"), ` ${hrs(now.count)} this week; the week before had none.`];
    else if (diff === 0) parts = ["You finished ", num(now.count, "closed"), ` ${hrs(now.count)} this week, the same as the week before.`];
    else if (now.count >= 5 && before.count >= 5) {
      const pct = Math.round((Math.abs(diff) / before.count) * 100);
      parts = ["You finished ", num(now.count, "closed"), ` ${hrs(now.count)} this week, `, { n: `${pct}%`, fig: "closed-change" }, ` ${diff > 0 ? "more" : "fewer"} than the `, { n: String(before.count), fig: "closed" }, " the week before."];
    } else {
      parts = ["You finished ", num(now.count, "closed"), ` ${hrs(now.count)} this week, `, num(Math.abs(diff), "closed-change"), ` ${diff > 0 ? "more" : "fewer"} than the `, { n: String(before.count), fig: "closed" }, " the week before."];
    }
    const figures: Figure[] = [closed];
    if (diff !== 0 && now.count > 0 && before.count > 0) figures.push({ id: "closed-change", label: `${diff > 0 ? "More" : "Fewer"} than the week before`, now: Math.abs(diff) });
    add(0, 0, { id: "closed", parts, figures, why: `Counts finished hours dated ${thisWeek}, and the same for ${lastWeek}; a percentage is the change as a share of the week before.` });
  }

  // 2. Where most of it went: the largest category, when one clearly leads.
  if (now.count >= 3) {
    const counts = categories.map((c) => now.categoryCounts[c] ?? 0);
    const top = Math.max(...counts);
    const leaders = categories.filter((c) => (now.categoryCounts[c] ?? 0) === top);
    if (top >= 2 && leaders.length === 1) {
      const c = leaders[0];
      const f: Figure = { id: "lead", label: c, now: top, ref: catRef(c) };
      const tot: Figure = { id: "lead-of", label: "Finished hours", now: now.count, ref: "closed" };
      const lead = top * 2 > now.count ? `More than half went to ${cat(c)}: ` : `The largest share went to ${cat(c)}: `;
      add(1, 2, { id: "lead", parts: [lead, num(top, "lead"), " of ", num(now.count, "lead-of"), " hours."], figures: [f, tot], why: `The category with the most finished hours ${thisWeek}, named when no other category ties it.` });
    }
  }

  // 3. What changed most: the category that moved by the most hours, two or more.
  {
    let best: { c: string; a: number; b: number } | null = null;
    for (const c of categories) {
      const a = now.categoryCounts[c] ?? 0, b = before.categoryCounts[c] ?? 0;
      if (Math.abs(a - b) >= 2 && (!best || Math.abs(a - b) > Math.abs(best.a - best.b))) best = { c, a, b };
    }
    if (best) {
      const { c, a, b } = best;
      const f: Figure = { id: "move", label: c, now: a, before: b, ref: catRef(c) };
      const name = cap(cat(c));
      const parts: Part[] = b === 0 ? [`${name} went from none to `, num(a, "move"), ` ${hrs(a)}.`]
        : a === 0 ? [`${name} went from `, num(b, "move"), ` ${hrs(b)} to none.`]
        : [`${name} ${a > b ? "rose" : "fell"} from `, num(b, "move"), ` ${hrs(b)} to `, num(a, "move"), "."];
      add(2, 1, { id: "move", parts, figures: [f], why: `The category whose finished hours changed by the most between ${lastWeek} and ${thisWeek}, when it changed by two or more.` });
    }
  }

  // 4. The fullest day, when one day clearly has the most.
  if (now.count >= 3) {
    const top = Math.max(...now.days.map((d) => d.hours));
    const days = now.days.filter((d) => d.hours === top);
    if (top >= 2 && days.length === 1) {
      const d = days[0];
      add(3, 4, { id: "day", parts: [`${weekday(d.date)} was the fullest day, with `, num(top, "day"), ` ${hrs(top)}.`], figures: [{ id: "day", label: `${weekday(d.date)}, ${short(d.date)}`, now: top, ref: `day:${d.date}` }], why: `The day ${thisWeek} with the most finished hours, named when no other day ties it.` });
    }
  }

  // 5. When hours started, when most of them share a part of the day.
  if (now.count >= 3) {
    const bands = (["morning", "afternoon", "evening"] as const).map((k) => ({ k, n: now.timeBands[k] }));
    const top = bands.reduce((a, b) => (b.n > a.n ? b : a));
    if (top.n * 10 >= now.count * 6) {
      add(4, 6, { id: "band", parts: [`Most hours started in ${BANDS[top.k]}: `, num(top.n, "band"), " of ", num(now.count, "band-of"), "."], figures: [{ id: "band", label: cap(top.k), now: top.n, ref: `band:${top.k}` }, { id: "band-of", label: "Finished hours", now: now.count, ref: "closed" }], why: "Morning is before noon, afternoon noon to 5 pm, evening after 5 pm; named when one part of the day holds 60% or more of the hours." });
    }
  }

  // 6. What came out of it: hours that ended with a written output.
  if (now.count >= 3 && now.outputCount > 0) {
    add(5, 5, { id: "outputs", parts: [num(now.outputCount, "outputs"), " of the ", num(now.count, "outputs-of"), ` ${hrs(now.count)} ended with a written result.`], figures: [{ id: "outputs", label: "With a result", now: now.outputCount, ref: "outputs" }, { id: "outputs-of", label: "Finished hours", now: now.count, ref: "closed" }], why: "Counts finished hours whose output field is filled in." });
  }

  // 7. Interruptions, against the week before.
  if (now.interruptions > 0 || before.interruptions > 0) {
    const a = now.interruptions, b = before.interruptions;
    const word = (n: number) => (n === 1 ? "interruption" : "interruptions");
    const parts: Part[] = a === 0 ? ["No interruptions were logged this week, down from ", num(b, "int"), " the week before."]
      : b === 0 ? ["You logged ", num(a, "int"), ` ${word(a)} this week; the week before had none.`]
      : a === b ? ["You logged ", num(a, "int"), ` ${word(a)}, the same as the week before.`]
      : ["You logged ", num(a, "int"), ` ${word(a)}, ${a < b ? "down" : "up"} from `, num(b, "int"), " the week before."];
    add(6, 3, { id: "int", parts, figures: [{ id: "int", label: "Interruptions", now: a, before: b, ref: "interruptions" }], why: `Adds up the interruptions recorded when finishing each hour, ${thisWeek} and ${lastWeek}.` });
  }

  // 8. Who did the work: hours the Agent ran or you oversaw.
  if (now.modes.agent + now.modes.oversight > 0) {
    const { agent, oversight } = now.modes;
    const parts: Part[] = agent && oversight ? ["The Agent ran ", num(agent, "agent"), " of the hours and you checked its work for ", num(oversight, "oversight"), "."]
      : agent ? ["The Agent ran ", num(agent, "agent"), " of the hours."]
      : ["You checked the Agent’s work for ", num(oversight, "oversight"), " of the hours."];
    const figures: Figure[] = [];
    if (agent) figures.push({ id: "agent", label: "Agent", now: agent, ref: "mode:agent" });
    if (oversight) figures.push({ id: "oversight", label: "Agent, and I checked it", now: oversight, ref: "mode:oversight" });
    add(7, 7, { id: "modes", parts, figures, why: "Counts finished hours by who you said does the work when planning them." });
  }

  return rules
    .sort((x, y) => x.priority - y.priority)
    .slice(0, MAX_SENTENCES)
    .sort((x, y) => x.order - y.order)
    .map((r) => r.sentence);
}
