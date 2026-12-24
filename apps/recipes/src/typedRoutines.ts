// Routines by typing in Mini's bar: "pause all routines", "turn routines back on" and "run morning digest now", each only while it
// would do something. Pure: which command the words are, and its row.
import type { LauncherItem } from "@mini/types";
import { type Routine, describeSchedule, describeWhen } from "./core";
import { PAUSE_ACTION, type PauseAll, TURN_ON_ACTION, isPaused, untilProblem, untilWords } from "./pauseAll";
import { type Clock, dateUntil } from "./skip";
import { sayDay } from "./sayDay";
import { holdsAll, wordsAt } from "./typedName";

export type RoutineAsk = { do: "pause"; until?: string } | { do: "on" } | { do: "run"; words: string; now: boolean };

const REST = /^(?:(?:all|every|of|my|the|routines?|rout[a-z]*|now|please|for|back|on|off|again|until|till)\s*)*$/;
const ROUTINES = /\brout(?:i(?:n(?:e(?:s)?)?)?)?\b/;

/** What the words ask of the routines, or null: then nothing is read. */
export function routineAsk(typed: string): RoutineAsk | null {
  const s = typed.toLowerCase().replace(/\s+/g, " ").trim(), run = /^run\s+(\S.*)$/i.exec(typed.trim());
  if (run) { const words = (run[1] ?? "").replace(/\s+now$/i, "").trim(); return words && words.toLowerCase() !== "now" ? { do: "run", words, now: /\s+now$/i.test(typed.trim()) } : null; }
  if (!ROUTINES.test(s)) return null;
  const until = /^(.*?)\s+(?:until|till)\s+(\S.*)$/.exec(s), head = until?.[1] ?? s, verb = /^(\S+)\s+(.*)$/.exec(head), rest = verb?.[2] ?? "";
  if (!verb || !REST.test(rest)) return null;
  const off = /\boff\b/.test(rest);
  if (/^(?:pause|stop|hold|suspend)$/.test(verb[1] ?? "") && !off || (/^(?:turn|switch)$/.test(verb[1] ?? "") && off)) return { do: "pause", ...(until?.[2] ? { until: until[2] } : {}) };
  if (until) return null;
  return /^(?:resume|unpause|restart)$/.test(verb[1] ?? "") || (/^(?:turn|switch|start)$/.test(verb[1] ?? "") && /\b(?:back|on|again)\b/.test(rest)) ? { do: "on" } : null;
}

const line = (s: string | undefined, max: number): string => (s ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);
const RUNS_SHOWN = 3;

export interface RoutinesNow { routines: readonly Routine[]; pause: PauseAll | null; titleOf: (recipeId: string) => string | undefined; clock: Clock; now: number }

export function routineRows(ask: RoutineAsk, o: RoutinesNow): LauncherItem[] {
  const paused = isPaused(o.pause, o.now), on = o.routines.filter((r) => r.enabled).length;
  if (ask.do === "on") return paused && o.routines.length ? [{ id: "all:on", title: "Turn routines back on", subtitle: "All routines are paused now", icon: "play", actions: [{ do: "run", title: "Turn back on", icon: "play", action: TURN_ON_ACTION, input: {} }] }] : [];
  if (ask.do === "pause") {
    if (paused || !on) return [];
    const day = ask.until ? sayDay(ask.until, o.clock, o.now) : null, until = day ? dateUntil(o.clock, o.now, day) : undefined;
    // A day that was not understood is not left out: the pause would be another one than was asked for.
    if (ask.until && (typeof until !== "number" || untilProblem(until, o.now))) return [];
    const how = typeof until === "number" ? ` until ${untilWords(until, o.clock, o.now)}` : "";
    return [{ id: "all:pause", title: `Pause all routines${how}`, subtitle: `${on} ${on === 1 ? "is" : "are"} on. ${how ? "They start again by themselves then" : "They start again when you turn them back on"}`, icon: "pause", actions: [{ do: "run", title: "Pause them", icon: "pause", action: PAUSE_ACTION, input: typeof until === "number" ? { until } : {} }, { do: "open", title: "See my routines", icon: "clock", view: "main", params: { tab: "routines" } }] }];
  }
  const words = wordsAt(ask.words), named = (r: Routine) => line(r.label || o.titleOf(r.recipeId), 200) || "Routine";
  const typed = words.map((w) => w.text).join(" "), whole = (r: Routine) => wordsAt(named(r)).map((w) => w.text).join(" ") === typed;
  const found = o.routines.filter((r) => holdsAll(named(r), words)).sort((a, b) => Number(whole(b)) - Number(whole(a)) || Number(b.enabled) - Number(a.enabled) || a.createdAt - b.createdAt).slice(0, RUNS_SHOWN);
  // Two routines of the same name: the person looks which one it is before it runs.
  const twice = (r: Routine) => o.routines.some((x) => x !== r && named(x) === named(r));
  return found.map((r) => {
    const when = r.schedule.kind === "cron" ? "Custom schedule" : r.schedule.kind === "event" ? describeWhen(r) : describeSchedule(r.schedule);
    const run = { do: "run" as const, title: "Run now", icon: "play", action: "recipes.routine.run.v1", input: { id: r.id, wait: true } };
    const open = { do: "open" as const, title: "Open routine", icon: "clock", view: "main", params: { tab: "routines", routineId: r.id } };
    return { id: `run:${r.id}`, title: `Run “${named(r)}” now`, subtitle: line(`Routine · ${when}${r.enabled ? "" : " · Paused"}`, 300), icon: "clock", actions: twice(r) ? [open, run] : [run, open] };
  });
}
