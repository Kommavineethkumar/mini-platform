// Capital's widgets (CONTRACT § 3.7): "Next hour" (the hour running now, the ones not closed yet, what comes next, and a box
// to plan one) and "This week" (hours closed each day, and the review when it is time for it). "Project" is in projectWidget.ts. Pure: the worker reads the records and hands them here. Times are the
// device's own, as in the Today view.
import type { WidgetAction, WidgetData, WidgetItem } from "@mini/types";
import { categories, filterBacklog, type Row, weeklyAnalytics, USUAL_CATEGORY } from "./core";
import { type Review, weekStart, weekToOffer } from "./review/reviewModel";
import { currentHour, dayOf, hourStart } from "./todayGlanceModel";
import { isOn, leftOf, type Timer } from "./work/workModel";
import { cut } from "./words";

const APP_ID = "dev.mini.capital";
const HOUR_MS = 3_600_000;
/** Where a press goes: to an hour, its page or its close-out, a backlog item, a project, a week's review or a section. Always said, since Capital may be open somewhere else. */
type Place = { closeHourId: string } | { workHourId: string } | { hourId: string } | { backlogId: string } | { project: string } | { projects: true } | { review: string } | { section: string };
export const openCapital = (params: Place) => ({ app: APP_ID, view: "main", params });
export const line = (v: unknown, or: string): string => (typeof v === "string" && cut(v.replace(/\s+/g, " ").trim(), 140)) || or;
export const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
/** "25 min", "2 h 5 min". */
export const span = (min: number) => (min < 60 ? `${min} min` : min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`);

/** Tick an hour off as done. It keeps no ratings, so none are made up; opening the hour first is how to give them. */
export const closeAction = (id: string): WidgetAction => ({ id: "capital.hour.done.v1", label: "Done", icon: "check", input: { id }, done: "Hour closed", undo: { id: "capital.hour.reopen.v1", input: { id } } });

/** "16:00", as a record keeps it. What a person reads is a time in ms: Mini writes it on the reader's own clock, "4:00 PM" or "16:00". */
const clock = (ms: number): string => { const at = new Date(ms); return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`; };

/** The start of the next hour to plan: when the one running now ends, else now. None once that is tomorrow. */
export function nextStart(liveStart: number | null, now: number): { date: string; startTime: string } | null {
  const at = new Date(liveStart === null ? now : liveStart + HOUR_MS), date = dayOf(at);
  return date === dayOf(new Date(now)) ? { date, startTime: clock(at.getTime()) } : null;
}

/** The hour the person is working on: Focus has its time (work/workModel.ts). `left` is null once the time is up. */
interface Working { hour: Row; left: number | null; paused: boolean; endsAt: number }
function workingOn(hours: Row[], timer: Timer | null, now: number): Working | null {
  const hour = timer && hours.find((h) => h.id === timer.hourId && h.status === "planned");
  if (!timer || !hour) return null;
  if (isOn(timer) && leftOf(timer, now) > 0) return { hour, left: Math.ceil(leftOf(timer, now) / 60_000), paused: timer.state === "paused", endsAt: timer.endsAt };
  // Its time is up and nobody closed it: said for the rest of that day.
  return timer.state === "over" || timer.state === "running" ? (dayOf(new Date(timer.endsAt)) === dayOf(new Date(now)) ? { hour, left: null, paused: false, endsAt: timer.endsAt } : null) : null;
}

/** `timer`: Focus's block, when it is on for an hour of Capital's. That hour then leads, with the time it really has left. */
export function nextHourWidget(hours: Row[], backlog: Row[], now: number, timer: Timer | null = null): WidgetData {
  const work = workingOn(hours, timer, now);
  return work ? workingWidget(work, planned(hours.filter((h) => h.id !== work.hour.id), [], now), now) : planned(hours, backlog, now);
}
/** The hour being worked on, over the rest of the day as it is without it. */
function workingWidget({ hour, left, paused, endsAt }: Working, rest: WidgetData, now: number): WidgetData {
  const up = left === null, { value: _v, subtitle: _s, endsAt: _e, unit: _u, add: _a, empty: _n, ...others } = rest;
  const row: WidgetItem = { id: hour.id, title: line(hour.intention, "This hour"), subtitle: up ? "Time is up" : paused ? "Paused" : "Working on it", tint: up ? "warn" : "accent", action: closeAction(hour.id), open: openCapital(up ? { closeHourId: hour.id } : { workHourId: hour.id }) };
  // What is typed goes after the time this one really takes.
  const start = up ? null : nextStart(null, paused ? now + left * 60_000 : endsAt), sameDay = start?.date === dayOf(new Date(now));
  return {
    ...others, kind: "list", items: [row, ...(rest.items ?? [])], ...(up ? { value: "", subtitle: "Time is up" } : { value: left, subtitle: "min left", ...(paused ? {} : { endsAt }) }),
    ...(start && sameDay ? { add: { id: "capital.hour.plan.v1", label: "Plan the hour after this", field: "intention", placeholder: "Then what?", input: { ...start, category: hour.category, workMode: "human", once: true }, done: "Planned for after this hour" } } : {}),
    glance: up ? { text: "Time is up", icon: "clock", tint: "warn" } : { text: paused ? `Paused, ${left} min left` : `${left} min left`, icon: "clock", tint: "accent" },
  };
}

/** The category of the latest hour that has one Capital knows. In one pass: putting years of hours in order for it cost more than the rest of the card. */
function lastUsed(hours: Row[]): unknown {
  let best = "", used: unknown;
  for (const h of hours) {
    const at = `${String(h.date ?? "")} ${String(h.startTime ?? "")}`;
    if (at > best && (categories as readonly unknown[]).includes(h.category)) { best = at; used = h.category; }
  }
  return used;
}

/** Whether the card has a place for the backlog: only on a day with no hour on, none worked on and none ahead. The worker reads it only then. */
export function offersBacklog(hours: Row[], now: number, timer: Timer | null = null): boolean {
  if (workingOn(hours, timer, now) || currentHour(hours, now) || !nextStart(null, now)) return false;
  const today = dayOf(new Date(now));
  return !hours.some((h) => h.date === today && h.status === "planned" && (hourStart(h) ?? 0) > now);
}

function planned(hours: Row[], backlog: Row[], now: number): WidgetData {
  const title = "Next hour", today = dayOf(new Date(now));
  const live = currentHour(hours, now), liveStart = live ? hourStart(live.hour) : null;
  const listed = hours.filter((h) => h.date === today && h.status === "planned" && h.id !== live?.hour.id)
    .flatMap((h) => { const at = hourStart(h); return at === null ? [] : [{ h, at }]; }).sort((a, b) => a.at - b.at);
  const over = listed.filter((x) => x.at + HOUR_MS <= now), ahead = listed.filter((x) => x.at > now);
  const start = nextStart(liveStart, now);
  // The category the form would start with, or the one last used.
  const plan = start && { ...start, category: lastUsed(hours) ?? USUAL_CATEGORY, workMode: "human", once: true };
  // Nothing on the plan: what is on the backlog and fits in an hour is one press away.
  const fits = !plan || !offersBacklog(hours, now) ? [] : filterBacklog(backlog, "60", "All").slice(0, 3);
  // Every hour of today is closed and none is ahead: the day is done, which is not the same as a day with nothing on it.
  const closed = hours.filter((h) => h.date === today && h.status === "completed").length, dayDone = closed > 0 && !live && !listed.length;
  const rows: WidgetItem[] = [
    ...(live && liveStart !== null ? [{ id: live.hour.id, title: line(live.hour.intention, "This hour"), subtitle: "Now", tint: "accent" as const, action: closeAction(live.hour.id), open: openCapital({ closeHourId: live.hour.id }) }] : []),
    ...ahead.slice(0, 3).map(({ h, at }) => ({ id: h.id, title: line(h.intention, "Planned hour"), endsAt: at, badge: span(Math.max(1, Math.round((at - now) / 60_000))), icon: "clock", open: openCapital({ hourId: h.id }) })),
    ...over.slice(-3).reverse().map(({ h, at }) => ({ id: h.id, title: line(h.intention, "Planned hour"), subtitle: "Not closed", time: at, tint: "warn" as const, action: closeAction(h.id), open: openCapital({ closeHourId: h.id }) })),
    ...fits.map((b) => ({ id: b.id, title: line(b.title, "Backlog item"), subtitle: `From your backlog · ${span(Number(b.minutes) || 60)}`, icon: "flag",
      action: { id: "capital.hour.plan.v1", label: "Plan it", input: { ...plan, intention: line(b.title, "Backlog item"), category: (categories as readonly unknown[]).includes(b.category) ? b.category : plan?.category }, done: "On the plan, starting now" }, open: openCapital({ backlogId: b.id }) })),
  ];
  const next = ahead[0], wait = next ? Math.max(1, Math.round((next.at - now) / 60_000)) : 0;
  const base = {
    title, updatedAt: now, private: true, footer: { text: "Open Capital", open: openCapital({ section: "Today" }) },
    // Mini counts the figure down by itself: to the end of the hour that is on, else to the start of the next one.
    ...(liveStart !== null ? { endsAt: liveStart + HOUR_MS } : next ? { endsAt: next.at } : {}),
    ...(plan ? { add: { id: "capital.hour.plan.v1", label: live ? "Plan the hour after this" : "Plan an hour from now", field: "intention", placeholder: live ? "Then what?" : "What is the next hour for?", input: plan, done: live ? "Planned for after this hour" : "Planned, starting now" } } : {}),
    glance: live ? { text: `${live.remaining} min left`, icon: "clock", tint: "accent" as const } : next ? { text: `Next in ${span(wait)}`, icon: "clock" } : over.length ? { text: `${over.length} to close`, icon: "clock", tint: "warn" as const } : dayDone ? { text: `${count(closed, "hour")} closed`, icon: "check", tint: "ok" as const } : { text: "Nothing planned", icon: "clock" },
  };
  if (!rows.length && dayDone) return { ...base, kind: "empty", empty: { text: `Today's plan is done: ${count(closed, "hour")} closed.` } };
  if (!rows.length) return { ...base, kind: "empty", empty: { text: weeklyAnalytics(hours, today).count < 3 ? "Nothing is planned. Say what the next hour is for." : weeklyAnalytics(hours, today).recommendation } };
  return {
    ...base, kind: "list", items: rows,
    ...(live ? { value: live.remaining, subtitle: "min left" } : next ? { value: wait, subtitle: "min to go" } : over.length ? { value: over.length, subtitle: "to close" } : { value: fits.length, subtitle: "to pick from" }),
  };
}

/** What the review needs to know whether this is the time for it; without it the card only shows the week. */
export interface ForReview { reviews: readonly Review[]; declined: readonly string[]; firstDay: number; off: readonly number[] }
export function weekWidget(hours: Row[], now: number, look?: ForReview): WidgetData {
  const title = "This week", w = weeklyAnalytics(hours, dayOf(new Date(now)));
  const week = look ? weekToOffer({ ...look, hours, now: new Date(now) }) : null;
  const footer = week ? { text: week === weekStart(dayOf(new Date(now)), look?.firstDay ?? 1) ? "Look back on this week" : "Look back on last week", open: openCapital({ review: week }) } : { text: "Open Capital", open: openCapital({ section: "7-day patterns" }) };
  if (!w.count) return { kind: "empty", title, updatedAt: now, private: true, empty: { text: "No hours closed in the last 7 days. Tick one off in Next hour." }, footer, glance: { text: "No hours yet", icon: "clock" } };
  const high = w.days.reduce((n, d) => n + d.leverage, 0);
  const day = (date: string) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${date}T00:00:00Z`).getUTCDay()] ?? date;
  return {
    kind: "chart", chart: "bar", title, updatedAt: now, private: true, value: w.count, unit: w.count === 1 ? "hour" : "hours",
    series: [{ name: high ? `${high} scored 4 or 5` : w.outputCount ? `${count(w.outputCount, "output")} to show for it` : "Hours closed each day", points: w.days.map((d) => [day(d.date), d.hours]) }],
    footer, glance: { text: `${count(w.count, "hour")} this week`, icon: "clock" },
  };
}
