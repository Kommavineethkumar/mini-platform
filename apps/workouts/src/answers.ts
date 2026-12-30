// What the actions answer with: workouts, exercises and plans as another app, the Agent, the launcher and the widget read them. Pure.
import type { LauncherAnswer, LauncherItem, WidgetData } from "@mini/types";
import { dayInWords, dayTitle, onDay, shortDate, weekOf } from "./days";
import type { Exercise } from "./exercises";
import { type Kind, type SetVals, setsText, type Units } from "./sets";
import { nameIn, type Plan, someOf, type Target, targetText, titleOf, type Workout } from "./workout";

export interface ExerciseIn { id: string; name: string; kind: Kind; sets: SetVals[]; /** Its sets in words, in the person's units. */ text: string }
export interface WorkoutOut { id: string; date: string; name: string; title: string; note: string; exercises: ExerciseIn[]; text: string }
export interface PlanOut { id: string; name: string; exercises: (Exercise & Target & { text: string })[]; text: string }
/** Where a list goes on: after this workout. */
export const cursorOf = (w: Pick<Workout, "date" | "at">): string => `${w.date}.${w.at}`;

export function workoutOut(w: Workout, exercises: readonly Exercise[], units: Units): WorkoutOut {
  const items = w.items.map((i): ExerciseIn => { const e = exercises.find((x) => x.id === i.ex) ?? { id: i.ex, name: nameIn(exercises, i.ex), kind: "reps" as const }; return { id: e.id, name: e.name, kind: e.kind, sets: i.sets, text: setsText(e.kind, i.sets, units) }; });
  return { id: w.id, date: w.date, name: w.name, title: titleOf(w.name, items.map((i) => i.name)), note: w.note, exercises: items, text: items.map((i) => `${i.name}: ${i.text}`).join("; ") };
}

export function planOut(p: Plan, exercises: readonly Exercise[], units: Units): PlanOut {
  const items = p.items.flatMap((i) => { const e = exercises.find((x) => x.id === i.ex), { ex: _ex, ...target } = i; return e ? [{ id: e.id, name: e.name, kind: e.kind, ...target, text: targetText(e.kind, i, units) }] : []; });
  return { id: p.id, name: p.name, exercises: items, text: items.map((i) => (i.text ? `${i.name} ${i.text}` : i.name)).join(", ") };
}

/** What stands under a workout's title: what was in it, or the sets where the title is made of the names already. */
export const underTitle = (w: WorkoutOut): string => (!w.name ? w.exercises.map((e) => e.text).join("; ") : w.exercises.length === 1 ? w.text : someOf(w.exercises.map((e) => e.name), 4));

/** "Added Run, 5 km in 28 min, yesterday." */
export function savedWords(verb: string, w: WorkoutOut, today: string): string {
  const one = w.exercises.length === 1 && !w.name ? `, ${w.exercises[0]?.text}` : "";
  return `${verb} ${w.title}${one}${w.date === today ? "" : `, ${dayInWords(w.date, today)}`}.`;
}

export const thisWeek = (workouts: readonly WorkoutOut[], today: string, first: number): WorkoutOut[] => workouts.filter((w) => w.date >= weekOf(today, first) && w.date <= today);

export function recentText(workouts: readonly WorkoutOut[], today: string): string {
  if (!workouts.length) return "Nothing is written down yet.";
  return workouts.slice(0, 5).map((w) => `${dayTitle(w.date, today)}: ${w.name ? `${w.name} (${w.text})` : w.text}.`).join(" ");
}

// ------------------------------------------------------------------ the widget

const FIND_ROWS = 6;
const APP = "dev.mini.workouts";
/** This week's workouts, or the last one before it. No counting of what is missing. */
export function weekWidget(recent: readonly WorkoutOut[], underWay: string | null, today: string, first: number): WidgetData {
  const title = "Workouts", add = { id: "workouts.log.v1", label: "Write down a workout", field: "text", placeholder: "ran 5 km in 28 min", done: "Written down" };
  const week = thisWeek(recent, today, first), shown = week.length ? week.slice(0, ROWS) : recent.slice(0, 1), last = recent[0];
  const actions = underWay === null ? {} : { footer: { text: `${underWay} is under way`, open: { app: APP, view: "main", params: { current: true } } } };
  if (!last) return { kind: "empty", title, add, glance: { text: underWay === null ? "No workouts yet" : "Under way", icon: "history" }, empty: { text: underWay === null ? "No workouts yet. Write down the first one here." : `${underWay} is under way.`.slice(0, 120) } };
  return {
    kind: "list", title, add, ...actions, glance: { text: week.length ? `${week.length} this week` : `Last ${onDay(last.date, today)}`.slice(0, 24), icon: "history" },
    ...(week.length ? { value: week.length, subtitle: "this week" } : { value: "", subtitle: "Last time" }),
    items: shown.map((w) => ({ id: w.id, title: w.title, subtitle: `${dayTitle(w.date, today)} · ${underTitle(w)}`, icon: "check", open: { app: APP, view: "main", params: { workout: w.id } } })),
  };
}

// ------------------------------------------------------------------ the launcher

/** How many of the last workouts the command bar looks through, and the most rows it takes. */
export const FOUND_WORKOUTS = 100;
const ROWS = 200;
/** What the command bar finds: an exercise with its best and every time it was done, a plan, and a workout. Return opens it and changes nothing. */
export function findScreen(exercises: readonly Exercise[], lastDone: ReadonlyMap<string, string>, plans: readonly PlanOut[], workouts: readonly WorkoutOut[], today: string): LauncherAnswer {
  const said = (day: string | undefined): string => (!day ? "Not done yet" : day === today ? "Last today" : `Last ${shortDate(day, today)}`);
  const open = (title: string, params: Record<string, unknown>): LauncherItem["actions"] => [{ do: "open", title, view: "main", params }];
  const own = [...exercises].sort((a, b) => (lastDone.get(b.id) ?? "").localeCompare(lastDone.get(a.id) ?? "") || a.name.localeCompare(b.name));
  const sections = [
    { title: "Exercises", items: own.map((e): LauncherItem => ({ id: `exercise:${e.id}`, title: e.name, subtitle: `Exercise · ${said(lastDone.get(e.id))}`, icon: "chart", actions: open("Open the exercise", { exercise: e.id }) })) },
    { title: "Plans", items: plans.map((p): LauncherItem => ({ id: `plan:${p.id}`, title: p.name, subtitle: `Plan · ${p.text}`.slice(0, 200), icon: "list", actions: [...open("Open your plans", { plans: true }) ?? [], { do: "open", title: "Start this plan", icon: "play", view: "main", params: { start: p.id } }] })) },
    { title: "Workouts", items: workouts.map((w): LauncherItem => ({ id: `workout:${w.id}`, title: w.title, subtitle: `Workout · ${w.date === today ? "Today" : shortDate(w.date, today)}`, icon: "clock", keywords: w.note ? [w.note.replace(/\s+/g, " ").slice(0, 100)] : [], actions: open("Open the workout", { workout: w.id }) })) },
  ];
  let left = FIND_ROWS;
  return {
    screen: "list", placeholder: "Find an exercise, a plan or a workout",
    sections: sections.map((s) => { const items = s.items.slice(0, left); left -= items.length; return { ...s, items }; }).filter((s) => s.items.length),
    empty: { title: "No workouts yet", text: "Write down the first one with “Log a workout”." },
  };
}

export function startScreen(plans: readonly PlanOut[], underWay: string | null, today: string, lastDone: ReadonlyMap<string, string>): LauncherAnswer {
  if (underWay !== null) return { screen: "list", items: [{ id: "current", title: `Go on with ${underWay}`, subtitle: "Under way", icon: "play", actions: [{ do: "open", title: "Open workout", view: "main", params: { current: true } }] }] };
  const row = (p: PlanOut): LauncherItem => {
    const last = lastDone.get(p.name);
    return { id: p.id, title: p.name, subtitle: p.text, icon: "list", ...(last ? { tags: [{ text: `Last ${last === today ? "today" : shortDate(last, today)}` }] } : {}), actions: [{ do: "open", title: "Start", icon: "play", view: "main", params: { start: p.id } }] };
  };
  return { screen: "list", placeholder: "Search your plans", items: [...plans.map(row), { id: "empty", title: "Empty workout", subtitle: "Add exercises as you go", icon: "plus", actions: [{ do: "open", title: "Start", icon: "play", view: "main", params: { start: "" } }] }] };
}
