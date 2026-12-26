// "Page to share": how a project did in a week, a month or a quarter as one laid out page that somebody outside the check-ins can read
// too. Pure: SharePage.tsx draws it and sharePaper.ts has what it looks like on paper.
//
// It is made from the same summary as "Sum up this week" (weekSummary.ts), so the two never tell different things. Each part can be
// left out, and each line reworded or left out; what was changed is kept by the line's own words, so it stays when more check-ins
// come in. Names are left out until somebody asks for them. The page is only ever on this device until the person sends it.
import type { Health, Update } from "./core";
import { sameWords } from "./checkinBody";
import { dayStart, dayString } from "./days";
import { amount, bareAmount, aimWords, endWords, periodWords, shareOf, startOf, sureOf, type Goal, type Sure } from "./goals";
import { written } from "./round";
import { summaryHealth, type SumLine, type Summary } from "./weekSummary";
import { weekStart } from "./weeks";

// ------------------------------------------------------------------ which days

export type PeriodId = "week" | "lastWeek" | "month" | "lastMonth" | "quarter" | "lastQuarter";
export interface Period { id: PeriodId; label: string; start: number; end: number }
export function periods(now: number): Period[] {
  const d = new Date(now), y = d.getFullYear(), m = d.getMonth(), q = m - m % 3, at = (month: number) => new Date(y, month, 1).getTime();
  return [
    { id: "week", label: "This week", start: weekStart(now), end: weekStart(now, 1) }, { id: "lastWeek", label: "Last week", start: weekStart(now, -1), end: weekStart(now) },
    { id: "month", label: "This month", start: at(m), end: at(m + 1) }, { id: "lastMonth", label: "Last month", start: at(m - 1), end: at(m) },
    { id: "quarter", label: "This quarter", start: at(q), end: at(q + 3) }, { id: "lastQuarter", label: "Last quarter", start: at(q - 3), end: at(q) },
  ];
}
/** "December", "21 Dec to 27 Dec", with "so far" while it is not over. */
export const periodTitle = (p: Pick<Period, "start" | "end">, now: number): string => `${periodWords({ from: dayString(p.start), to: dayString(p.end - 1) }, now)}${p.end > now ? ", so far" : ""}`;

// ------------------------------------------------------------------ what stands on it

export type PartId = "health" | "goals" | "highlights" | "done" | "blockers" | "next";
export const PARTS: readonly { id: PartId; title: string }[] = [
  { id: "health", title: "How it is going" }, { id: "goals", title: "Goals" }, { id: "highlights", title: "Highlights" }, { id: "done", title: "Finished" }, { id: "blockers", title: "In the way" }, { id: "next", title: "Up next" },
];
/** Lines of one part that show before somebody asks for all of them. The page says how many more there are. */
export const LINES_FIRST = 8;

/** What the person changed. `lines`: by line, other words, or null for one that is left out. */
export interface Draft { title?: string; opening?: string; health?: Health; lines: Record<string, string | null>; off: PartId[]; all: PartId[]; names: boolean }
export const NEW: Draft = { lines: {}, off: [], all: [], names: false };
const WORDS_MAX = 1200;
export function readDraft(v: unknown): Draft {
  const d = v as Partial<Record<keyof Draft, unknown>> | null;
  if (!d || typeof d !== "object") return NEW;
  const words = (x: unknown): string | undefined => typeof x === "string" ? x.slice(0, WORDS_MAX) : undefined, parts = (x: unknown): PartId[] => PARTS.map(p => p.id).filter(id => Array.isArray(x) && x.includes(id));
  const title = words(d.title), opening = words(d.opening), health = (["on_track", "at_risk", "off_track"] as const).find(h => h === d.health);
  const lines = d.lines && typeof d.lines === "object" ? Object.fromEntries(Object.entries(d.lines).filter(([, t]) => t === null || typeof t === "string").slice(0, 500).map(([k, t]) => [k, t === null ? null : String(t).slice(0, WORDS_MAX)])) : {};
  return { lines, off: parts(d.off), all: parts(d.all), names: d.names === true, ...(title === undefined ? {} : { title }), ...(opening === undefined ? {} : { opening }), ...(health ? { health } : {}) };
}
export const isChanged = (d: Draft): boolean => !!(d.title || d.opening || d.health || d.names || d.off.length || Object.keys(d.lines).length);

export interface PageLine { key: string; text: string; more: string[]; /** Who wrote it and who helps, only when names go on the page. */ note: string; changed: boolean }
export interface PageGoal { key: string; title: string; changed: boolean; /** "55%", "of 60%". */ now: string; aim: string; share: number; bar: boolean; /** "Was 43% before", or empty. */ moved: string; sure: Sure | null; ended: string; who: string }
export interface PagePart { id: PartId; title: string; lines: PageLine[]; goals: PageGoal[]; /** Lines that were left out, to put back. */ out: string[]; /** Lines that are not shown, as there are many. */ hidden: number }
export interface Page {
  title: string; when: string; opening: string; health: Health; /** Left out where nobody checked in. */ healthy: boolean; said: PageLine | null;
  parts: PagePart[]; /** Parts with something in them, whether they are on the page or not. */ has: PartId[]; from: string;
}

const people = (names: readonly string[]): string => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const some = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
export const lineKey = (part: PartId, text: string): string => `${part}:${sameWords(text)}`;

/** The goals of these days as they stood at their end, with how they moved in them. */
function goalsIn(goals: readonly Goal[], { start, end }: Pick<Period, "start" | "end">, now: number): { g: Goal; was: number; at: number; moved: boolean; sure: Sure | null; ended: Goal["end"] }[] {
  const first = dayString(start), last = dayString(end - 1);
  return goals.filter(g => g.from <= last && g.to >= first && g.born < end && !(g.end && g.end.at < start) && dayStart(g.from) <= now).map(g => {
    const till = g.said.filter(s => s.at < end), inside = till.filter(s => s.at >= start), at = till.at(-1)?.value ?? startOf(g.measure);
    return { g, was: inside[0]?.before ?? at, at, moved: inside.length > 0, sure: till.at(-1)?.sure ?? null, ended: g.end && g.end.at < end ? g.end : undefined };
  });
}

export function pageOf({ sum, period, goals, feed, place, now, draft }: { sum: Summary; period: Pick<Period, "start" | "end">; goals: readonly Goal[]; feed: readonly Update[]; place: string; now: number; draft: Draft }): Page {
  const put = (part: PartId, l: SumLine): PageLine | string => {
    const key = lineKey(part, l.text), other = draft.lines[key];
    if (other === null) return key;
    return { key, text: other ?? l.text, more: other === undefined ? l.more : [], note: draft.names ? `${people(l.who)}${l.helpers.length ? `. ${people(l.helpers)} ${l.helpers.length === 1 ? "helps" : "help"}` : ""}` : "", changed: other !== undefined };
  };
  const lined = (id: PartId, title: string, all: readonly SumLine[]): PagePart => {
    const lines = all.map(l => put(id, l)), kept = lines.filter((l): l is PageLine => typeof l !== "string"), shown = draft.all.includes(id) || kept.length <= LINES_FIRST + 2 ? kept : kept.slice(0, LINES_FIRST);
    return { id, title, lines: shown, goals: [], out: lines.filter((l): l is string => typeof l === "string"), hidden: kept.length - shown.length };
  };
  const rows = goalsIn(goals, period, now), keyOf = (g: Goal) => `goals:${g.id}`;
  const goalPart: PagePart = {
    id: "goals", title: "Goals", lines: [], hidden: 0, out: rows.map(r => keyOf(r.g)).filter(k => draft.lines[k] === null),
    goals: rows.filter(r => draft.lines[keyOf(r.g)] !== null).map(({ g, was, at, moved, sure, ended }) => {
      const m = g.measure, other = draft.lines[keyOf(g)];
      return { key: keyOf(g), title: other ?? g.title, changed: typeof other === "string", now: m.type === "done" ? amount(m, at) : bareAmount(m, at), aim: aimWords(m), share: shareOf(m, at), bar: m.type !== "done", moved: !moved || m.type === "done" ? "" : was === at ? "As before" : `Was ${amount(m, was)} before`, sure: ended ? null : sure, ended: ended ? endWords(ended) : "", who: draft.names && g.who ? g.who.name : "" };
    }),
  };
  const latest = [...new Map(written(feed, sum.start).filter(u => u.createdAt < sum.end).map(u => [u.who, u.health])).values()];
  const count = (h: Health) => latest.filter(x => x === h).length, risk = count("at_risk"), off = count("off_track"), others = [...(off ? [`${off} said off track`] : []), ...(risk ? [`${risk} said at risk`] : [])];
  const plain = latest.length < 2 ? "" : others.length ? `Of ${latest.length} people, ${others.join(" and ")} in their latest check-in.` : `All ${latest.length} people said on track in their latest check-in.`;
  const mine = draft.lines["health:said"], said = mine === null || !(mine ?? plain) ? null : { key: "health:said", text: mine ?? plain, more: [], note: "", changed: mine !== undefined };
  const all = [goalPart, lined("highlights", "Highlights", sum.highlights), lined("done", sum.highlights.length && !draft.off.includes("highlights") ? "Also finished" : "Finished", sum.done), lined("blockers", "In the way", sum.blockers), lined("next", "Up next", sum.next)]
    .filter(p => p.lines.length + p.goals.length + p.out.length);
  return {
    title: draft.title?.trim() || place, when: periodTitle(period, now), opening: draft.opening?.trim() ?? "", health: draft.health ?? summaryHealth(feed, sum), healthy: sum.used > 0 && !draft.off.includes("health"), said,
    parts: all.filter(p => !draft.off.includes(p.id)), has: [...(sum.used ? ["health" as const] : []), ...all.map(p => p.id)],
    from: `Put together from ${some(sum.used, "check-in", "check-ins")} in ${place}.`,
  };
}

/** The page as plain text, for where nothing laid out can go. */
export function pageText(p: Page, healthWords: string): string {
  const part = (title: string, lines: string[]): string[] => lines.length ? ["", title, ...lines] : [];
  return [p.title, p.when, ...(p.opening ? ["", p.opening] : []), ...(p.healthy ? part("How it is going", [[healthWords, p.said?.text].filter(Boolean).join(". ")]) : []),
    ...p.parts.flatMap(x => part(x.title, x.id === "goals"
      ? x.goals.map(g => `- ${g.title}: ${[`${g.now}${g.aim ? ` ${g.aim}` : ""}`, g.moved, g.ended || (g.sure ? sureOf(g.sure).label : ""), g.who].filter(Boolean).join(". ")}`)
      : [...x.lines.flatMap(l => [`- ${l.text}${l.note ? ` (${l.note})` : ""}`, ...l.more.map(m => `  - ${m}`)]), ...(x.hidden ? [`- And ${x.hidden} more`] : [])])),
    "", p.from].join("\n");
}
/** "Launch, December.html", without what a file name cannot have. */
export const fileName = (p: Page): string => `${`${p.title}, ${p.when.replace(", so far", "")}`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100)}.html`;
