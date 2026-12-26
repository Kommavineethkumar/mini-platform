// The "Project" widget: how far one of the person's projects is, the hour that comes next in it and what is still open, with a box
// that plans an hour for it. Pure: the worker reads the records and hands them here. The project's name is the card's title.
import type { WidgetData, WidgetItem } from "@mini/types";
import type { WidgetChoice } from "@mini/types/widgetOptions";
import { categories, type Row, USUAL_CATEGORY } from "./core";
import { addDays } from "./planTimes";
import { dueWords, hoursWord, inOrder, isOpen, type Project, type ProjectFacts, progressOf, projectFacts, readProject, restWords, spentWords } from "./projects/projectModel";
import { currentHour, dayOf, hourStart } from "./todayGlanceModel";
import { closeAction, count, line, nextStart, openCapital, span } from "./widgets";

export interface ProjectRows { projects: readonly Row[]; hours: Row[]; backlog: readonly Row[] }
/** The rows under the figure: what is still to close, then the next hour, then the backlog. */
const ROWS = 4;

const all = (r: ProjectRows, now: number, firstDay: number) => {
  const projects = r.projects.flatMap((p) => readProject(p) ?? []), facts = new Map(projects.map((p) => [p.id, projectFacts(p.id, r.hours, r.backlog, new Date(now), firstDay)]));
  return { facts, open: inOrder(projects.filter(isOpen), facts), projects };
};

/** What "Choose what it shows…" offers: the open projects, in the order the Projects page has them. */
export function projectChoices(r: ProjectRows, now: number, firstDay: number): { choices: WidgetChoice[]; none?: string } {
  const { facts, open } = all(r, now, firstDay);
  const choices = open.slice(0, 99).map((p) => ({ value: p.id, label: line(p.name, "Project"), hint: spentWords(p, facts.get(p.id)?.closed.length ?? 0) }));
  return { choices, ...(choices.length ? {} : { none: "Make a project in Capital, and you can keep it in view here." }) };
}

/** `chosen`: the id a person picked for this card, "" for the one that is next. */
export function projectWidget(r: ProjectRows, chosen: string, now: number, firstDay: number): WidgetData {
  const { facts, open, projects } = all(r, now, firstDay), picked = chosen ? projects.find((p) => p.id === chosen) : undefined, p = picked ?? open[0];
  const base = { title: "Project", updatedAt: now, private: true };
  if (!p) return {
    ...base, kind: "empty", empty: { text: projects.length ? "Every project is finished. Name the next one." : "Name a project to keep its hours together.", icon: "flag" },
    add: { id: "capital.project.add.v1", label: "New project", field: "name", placeholder: "What is the project called?", done: "Project made" },
    footer: { text: "Open projects", open: openCapital({ projects: true }) }, ...(chosen ? { chosen: { gone: "project" } } : {}), glance: { text: "No open project", icon: "flag" },
  };
  return { ...base, chosen: { text: line(p.name, "Project"), ...(chosen && !picked ? { gone: "project" } : {}) }, ...shown(p, facts.get(p.id) as ProjectFacts, r, now) };
}

function shown(p: Project, f: ProjectFacts, r: ProjectRows, now: number): Omit<WidgetData, "title"> {
  const today = dayOf(new Date(now)), done = f.closed.length, progress = progressOf(p, f), live = currentHour(r.hours, now), over = !isOpen(p);
  const last = f.closed[0] ?? f.planned[0], start = nextStart(live ? hourStart(live.hour) : null, now), at = f.next && hourStart(f.next);
  const next: WidgetItem[] = f.next && at !== null ? [{ id: f.next.id, title: line(f.next.intention, "Planned hour"), icon: "clock",
    ...(at > now ? { endsAt: at, badge: span(Math.max(1, Math.round((at - now) / 60_000))) } : { subtitle: "Now", tint: "accent" as const, action: closeAction(f.next.id) }),
    open: openCapital(f.next.date === today ? (at > now ? { hourId: f.next.id } : { closeHourId: f.next.id }) : { project: p.id }) }] : [];
  const late = f.late.slice(-2).reverse().map((h): WidgetItem => ({ id: h.id, title: line(h.intention, "Planned hour"), subtitle: "Not closed", time: hourStart(h) ?? now, tint: "warn", action: closeAction(h.id), open: openCapital({ closeHourId: h.id }) }));
  const todo = f.items.map((b): WidgetItem => ({ id: b.id, title: line(b.title, "Backlog item"), subtitle: `From your backlog · ${span(Number(b.minutes) || 60)}`, icon: "flag", open: openCapital({ backlogId: b.id }) }));
  // With nothing to list, one row says so: the figure alone leaves the medium card no room for its words beside the box.
  const none: WidgetItem = { id: p.id, title: over ? "Finished" : done || p.expectedHours !== null ? "Nothing planned for it" : "No hour of it yet", icon: over ? "check" : "clock", open: openCapital({ project: p.id }) };
  const rows = over ? [] : [...late, ...next, ...todo].slice(0, ROWS), items = rows.length ? rows : [none];
  const said = over ? "" : [restWords(progress), p.due ? dueWords(p.due, today) : ""].filter(Boolean).join(" · ");
  const from = addDays(today, -6), bars = Array.from({ length: 7 }, (_, i) => f.closed.filter((h) => h.date === addDays(from, i)).length), lately = bars.reduce((a, b) => a + b, 0);
  return {
    ...(p.expectedHours === null ? { value: done, unit: done === 1 ? "hour" : "hours", kind: "list" as const, ...(said ? { subtitle: said } : {}), items }
      : { kind: "progress" as const, progress: { value: Math.min(done, p.expectedHours), max: p.expectedHours, label: spentWords(p, done) }, ...(said ? { subtitle: said } : {}), items }),
    ...(lately && !over ? { days: { text: `${count(lately, "hour")} in the last 7 days`, from, bars, values: bars.map(hoursWord) } } : {}),
    ...(over || !start ? {} : { add: { id: "capital.hour.plan.v1", label: live ? "Plan the hour after this for it" : "Plan an hour of it from now", field: "intention", placeholder: "What will you do on it?",
      input: { ...start, category: (categories as readonly unknown[]).includes(last?.category) ? last?.category : USUAL_CATEGORY, workMode: "human", project: p.id }, done: live ? "Planned for after this hour" : "Planned, starting now" } }),
    footer: { text: "Open the project", open: openCapital({ project: p.id }) },
    glance: { text: over ? "Finished" : spentWords(p, done), icon: over ? "check" : "flag", ...(late.length ? { tint: "warn" as const } : {}) },
  };
}
