// Capital's two widgets (CONTRACT § 3.7): "Next hour" (the hour running now, the ones not closed yet, what comes next, and a box
// to plan one) and "This week" (hours closed each day). Pure: the worker reads the records and hands them here. Times are the
// device's own, as in the Today view.
import type { WidgetAction, WidgetData, WidgetItem } from "@mini/types";
import { categories, filterBacklog, type Row, weeklyAnalytics, USUAL_CATEGORY } from "./core";
import { currentHour, dayOf, hourStart } from "./todayGlanceModel";

const APP_ID = "dev.mini.capital";
const HOUR_MS = 3_600_000;
/** Where a press goes: to an hour's close-out, to one hour or backlog item, or to a section. Always said, since Capital may be open somewhere else. */
const open = (params: { closeHourId: string } | { hourId: string } | { backlogId: string } | { section: string }) => ({ app: APP_ID, view: "main", params });
const line = (v: unknown, or: string): string => (typeof v === "string" && v.replace(/\s+/g, " ").trim().slice(0, 140)) || or;
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
/** "25 min", "2 h 5 min". */
const span = (min: number) => (min < 60 ? `${min} min` : min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`);

/** Tick an hour off as done. It keeps no ratings, so none are made up; opening the hour first is how to give them. */
const done = (id: string): WidgetAction => ({ id: "capital.hour.done.v1", label: "Done", icon: "check", input: { id }, done: "Hour closed", undo: { id: "capital.hour.reopen.v1", input: { id } } });

/** "16:00", as a record keeps it. What a person reads is a time in ms: Mini writes it on the reader's own clock, "4:00 PM" or "16:00". */
const clock = (ms: number): string => { const at = new Date(ms); return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`; };

/** The start of the next hour to plan: when the one running now ends, else now. None once that is tomorrow. */
export function nextStart(liveStart: number | null, now: number): { date: string; startTime: string } | null {
  const at = new Date(liveStart === null ? now : liveStart + HOUR_MS), date = dayOf(at);
  return date === dayOf(new Date(now)) ? { date, startTime: clock(at.getTime()) } : null;
}

export function nextHourWidget(hours: Row[], backlog: Row[], now: number): WidgetData {
  const title = "Next hour", today = dayOf(new Date(now));
  const live = currentHour(hours, now), liveStart = live ? hourStart(live.hour) : null;
  const planned = hours.filter((h) => h.date === today && h.status === "planned" && h.id !== live?.hour.id)
    .flatMap((h) => { const at = hourStart(h); return at === null ? [] : [{ h, at }]; }).sort((a, b) => a.at - b.at);
  const over = planned.filter((x) => x.at + HOUR_MS <= now), ahead = planned.filter((x) => x.at > now);
  const start = nextStart(liveStart, now);
  // The category the form would start with, or the one last used.
  const used = [...hours].sort((a, b) => `${String(b.date)} ${String(b.startTime)}`.localeCompare(`${String(a.date)} ${String(a.startTime)}`)).find((h) => (categories as readonly unknown[]).includes(h.category))?.category;
  const plan = start && { ...start, category: used ?? USUAL_CATEGORY, workMode: "human", once: true };
  // Nothing on the plan: what is on the backlog and fits in an hour is one press away.
  const fits = live || ahead.length || !plan ? [] : filterBacklog(backlog, "60", "All").slice(0, 3);
  // Every hour of today is closed and none is ahead: the day is done, which is not the same as a day with nothing on it.
  const closed = hours.filter((h) => h.date === today && h.status === "completed").length, dayDone = closed > 0 && !live && !planned.length;
  const rows: WidgetItem[] = [
    ...(live && liveStart !== null ? [{ id: live.hour.id, title: line(live.hour.intention, "This hour"), subtitle: "Now", tint: "accent" as const, action: done(live.hour.id), open: open({ closeHourId: live.hour.id }) }] : []),
    ...ahead.slice(0, 3).map(({ h, at }) => ({ id: h.id, title: line(h.intention, "Planned hour"), endsAt: at, badge: span(Math.max(1, Math.round((at - now) / 60_000))), icon: "clock", open: open({ hourId: h.id }) })),
    ...over.slice(-3).reverse().map(({ h, at }) => ({ id: h.id, title: line(h.intention, "Planned hour"), subtitle: "Not closed", time: at, tint: "warn" as const, action: done(h.id), open: open({ closeHourId: h.id }) })),
    ...fits.map((b) => ({ id: b.id, title: line(b.title, "Backlog item"), subtitle: `From your backlog · ${span(Number(b.minutes) || 60)}`, icon: "flag",
      action: { id: "capital.hour.plan.v1", label: "Plan it", input: { ...plan, intention: line(b.title, "Backlog item"), category: (categories as readonly unknown[]).includes(b.category) ? b.category : plan?.category }, done: "On the plan, starting now" }, open: open({ backlogId: b.id }) })),
  ];
  const next = ahead[0], wait = next ? Math.max(1, Math.round((next.at - now) / 60_000)) : 0;
  const base = {
    title, updatedAt: now, private: true, footer: { text: "Open Capital", open: open({ section: "Today" }) },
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

export function weekWidget(hours: Row[], now: number): WidgetData {
  const title = "This week", w = weeklyAnalytics(hours, dayOf(new Date(now)));
  const footer = { text: "Open Capital", open: open({ section: "7-day patterns" }) };
  if (!w.count) return { kind: "empty", title, updatedAt: now, private: true, empty: { text: "No hours closed in the last 7 days. Tick one off in Next hour." }, footer, glance: { text: "No hours yet", icon: "clock" } };
  const high = w.days.reduce((n, d) => n + d.leverage, 0);
  const day = (date: string) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${date}T00:00:00Z`).getUTCDay()] ?? date;
  return {
    kind: "chart", chart: "bar", title, updatedAt: now, private: true, value: w.count, unit: w.count === 1 ? "hour" : "hours",
    series: [{ name: high ? `${high} scored 4 or 5` : w.outputCount ? `${count(w.outputCount, "output")} to show for it` : "Hours closed each day", points: w.days.map((d) => [day(d.date), d.hours]) }],
    footer, glance: { text: `${count(w.count, "hour")} this week`, icon: "clock" },
  };
}
