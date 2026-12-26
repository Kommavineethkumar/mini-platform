// What Capital holds beside its backlog and queue, for the launcher's search (crossSources.ts): projects, usual days, week reviews,
// and a month or a year. Each row opens that exact thing. A month is looked for only when one is named, and is a row only when
// hours stand in it; the week's review is offered to somebody who types "review". Capital's own words for the numbers.
import type { CrossHit } from "./crossSearch";
import { dateWords } from "./dateWords";
import { headOf } from "./headOf";
import { hasWords } from "./words";

export const PROJECTS_LIST = "capital.project.list.v1";
export const USUAL_DAYS_LIST = "capital.usualday.list.v1";
export const REVIEWS_LIST = "capital.review.list.v1";
export const MONTHS_LOOK = "capital.months.look.v1";

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const oneLine = (v: unknown, n = 120): string => { const t = str(v).replace(/[\s\p{Cc}]+/gu, " ").trim(); return t.length > n ? `${headOf(t, n - 1)}…` : t; };
const rowsOf = (out: unknown, key: string): Row[] => { const list = (out as Row | null | undefined)?.[key]; return Array.isArray(list) ? list.filter((x): x is Row => !!x && typeof x === "object") : []; };
const hours = (n: number): string => `${n.toLocaleString()} ${n === 1 ? "hour" : "hours"}`;
const row = (appId: string, what: string, ref: string, title: string, sub: string, params: Row, hay = ""): CrossHit =>
  ({ id: `capital:${appId}:${what}:${ref}`, kind: "capital", title, sub, appId, ref, params, hay });

/** The open ones as Capital lists them, then the finished. */
export const hitsFromProjects = (out: unknown, q: string, appId: string): CrossHit[] =>
  rowsOf(out, "projects").filter((p) => str(p.id) && hasWords(q.replace(/\bprojects?\b/gi, " "), [p.name, p.goal])).map((p) => {
    const done = num(p.hoursClosed), whole = num(p.expectedHours);
    return row(appId, "project", str(p.id), oneLine(p.name) || "Project", `Project · ${p.finished === true ? "Finished" : whole ? `${done.toLocaleString()} of ${hours(whole)}` : hours(done)}`, { project: str(p.id) }, oneLine(p.goal, 400));
  });

/** A usual day by its name, and the page that plans a week from the backlog for somebody who asks to plan one. */
export const hitsFromUsualDays = (out: unknown, q: string, appId: string): CrossHit[] => [
  ...(/\bplan/i.test(q) && /\bweek/i.test(q) && hasWords(q, ["plan planning my the this next week"]) ? [row(appId, "plan", "week", "Plan my week", "Put what waits in Capital's backlog on the days ahead", { planWeek: true })] : []),
  ...rowsOf(out, "days").filter((d) => str(d.id) && hasWords(q, /\busual\b/i.test(q) ? [d.name, "plan use my usual day days"] : [d.name])).map((d) => {
    const list = rowsOf(d, "hours");
    return row(appId, "usual", str(d.id), oneLine(d.name) || "Usual day", `Usual day · ${hours(list.length)}`, { usualDay: str(d.id) }, list.map((h) => oneLine(h.intention)).join(" "));
  })];

const day = dateWords({ month: "short", day: "numeric" }), dayYear = dateWords({ month: "short", day: "numeric", year: "numeric" });
const noon = (date: string): number => new Date(`${date}T12:00:00`).getTime();
/** The review of this week, or of the one it is time for (Capital decides which), then those that are written, the latest first. */
export function hitsFromReviews(out: unknown, q: string, appId: string, now: number): CrossHit[] {
  const asks = /\breview/i.test(q), mine = asks && hasWords(q, ["review my the this last week weekly hours capital"]);
  const written = rowsOf(out, "reviews").flatMap((r) => {
    const from = noon(str(r.from));
    if (!Number.isFinite(from)) return [];
    const to = new Date(from); to.setDate(to.getDate() + 6);
    const said = new Date(now).getFullYear() === to.getFullYear() ? day : dayYear, range = `${said(from)} to ${said(to.getTime())}`, words = [r.change, r.well, r.blocked].map((w) => oneLine(w)).filter(Boolean);
    return hasWords(q, [range, ...words, "week review"]) && (asks || hasWords(q, words)) ? [row(appId, "review", str(r.from), `Week review, ${range}`, words[0] ?? "Finished", { review: str(r.from) }, words.join(" "))] : [];
  });
  return [...(mine ? [row(appId, "review", "now", "Review my week", "Look back on the week in Capital", { review: true })] : []), ...written];
}

const MONTHS = Array.from({ length: 12 }, (_, i) => { const at = new Date(2026, i, 15); return ["en", undefined].flatMap((l) => (["long", "short"] as const).map((month) => at.toLocaleDateString(l, { month }).toLowerCase().replace(/\.$/, ""))); });
/** Words that may stand beside a month and say nothing more about it. */
const BESIDE = new Set(["in", "of", "my", "the", "month", "year", "hours", "capital", "look", "back", "at", "on", "how", "was", "went"]);
/** The month ("2026-11") or year ("2026") that was typed: "november", "nov 2025", "last month", "this year", "2026". Null when it is about anything else. */
export function periodTyped(q: string, now: number): string | null {
  const words = q.toLowerCase().split(/[\s,]+/).filter(Boolean), d = new Date(now), y = d.getFullYear(), m = d.getMonth();
  const key = (year: number, month: number) => { const at = new Date(year, month, 1); return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}`; };
  const near = /\b(this|last) (month|year)\b/.exec(words.join(" "));
  if (near) return words.every((w) => w === near[1] || BESIDE.has(w)) ? (near[2] === "month" ? key(y, m - (near[1] === "last" ? 1 : 0)) : String(y - (near[1] === "last" ? 1 : 0))) : null;
  let month = -1, year = 0;
  for (const w of words) {
    const at = MONTHS.findIndex((names) => names.includes(w));
    if (at >= 0 && month < 0) month = at;
    else if (/^20\d\d$/.test(w) && !year) year = Number(w);
    else if (!BESIDE.has(w)) return null;
  }
  // A month alone is the last one of that name.
  return month >= 0 ? key(year || (month > m ? y - 1 : y), month) : year ? String(year) : null;
}
const monthYear = dateWords({ month: "long", year: "numeric" });
export function hitsFromMonths(out: unknown, period: string, appId: string): CrossHit[] {
  const o = out as Row | null | undefined, closed = num(o?.closed), open = num(o?.open);
  if (!closed && !open) return [];
  return [row(appId, "months", period, period.length === 4 ? period : monthYear(noon(`${period}-01`)), `Your hours in Capital · ${closed ? `${closed.toLocaleString()} closed` : `${open.toLocaleString()} planned`}`, { months: period })];
}

/** Which list still has to name it before it opens: the action, the key its rows are under and the field they are known by. Null for what is always there. */
export const listOf = (params: Row | undefined): { action: string; key: string; by: string } | null | undefined =>
  !params ? undefined : params.project ? { action: PROJECTS_LIST, key: "projects", by: "id" } : params.usualDay ? { action: USUAL_DAYS_LIST, key: "days", by: "id" }
    : typeof params.review === "string" ? { action: REVIEWS_LIST, key: "reviews", by: "from" } : params.review === true || params.months || params.planWeek ? null : undefined;
/** Where one of these was, said when it is gone. */
export const placeOf = (params: Row | undefined): string | undefined => (params?.project ? "projects" : params?.usualDay ? "usual days" : params?.review ? "week reviews" : undefined);
