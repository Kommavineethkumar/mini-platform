// Goals a project keeps somewhere else in Mini: on Home, where each moves by the work it is linked to, and on the Dashboard, where each
// is a number the team moves. One of them can be picked for a goal here instead of being written again. Pure, but for the hook that
// reads them.
//
// They are only read, by the actions those two offer (`platform.team.goals.v1`, `dashboard.team.list.v1`). Nothing here changes one: a
// goal on Home says how far it is by finished work alone, and the Dashboard's number is moved there. What is said in Check-ins of a
// goal from Home is shown on Home by Mini itself, which reads it with `checkin.goals.list.v1` (ui/shell/src/state/goalWords.ts). A
// goal of one's own is never offered to a project, and a project's never to one's own page.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Context } from "./core";
import { dayString } from "./days";
import { isDay, periodChoices, TITLE_MAX, cut, type Goal, type GoalForm, type GoalLink } from "./goals";
import type { Client } from "./service";

export interface Other { app: GoalLink["app"]; id: string; title: string; /** "3 of 7 done", in words. */ at: string; /** How far it is, when that is known. */ percent?: number; due?: string; reached: boolean }
/** Null: not read, which is not the same as there being none. */
export interface Others { home: Other[] | null; dashboard: Other[] | null }
export const UNREAD: Others = { home: null, dashboard: null };
export const PLACES: Record<GoalLink["app"], string> = { home: "Home", dashboard: "the Dashboard" };

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object").slice(0, 50) : [];
const line = (v: unknown, max: number): string => typeof v === "string" ? cut(v.replace(/\s+/g, " ").trim(), max) : "";
const id = (v: unknown): string => typeof v === "string" && /^[\w.-]{1,100}$/.test(v) ? v : "";
const day = (v: unknown): { due?: string } => isDay(v) ? { due: v } : {};
const whole = (v: unknown): number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;

const farWords = (done: number, total: number): string => !total ? "No work linked yet" : done >= total ? (total === 1 ? "Done" : `All ${total} done`) : `${done} of ${total} done`;
export function readHome(v: unknown): Other[] | null {
  const r = v as Row | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.goals)) return null;
  const open = rows(r.goals).map((g): Other => { const done = whole(g.done), total = whole(g.total); return { app: "home", id: id(g.goal), title: line(g.title, TITLE_MAX), at: farWords(done, total), ...(total ? { percent: Math.floor(Math.min(1, done / total) * 100) } : {}), ...day(g.due), reached: false }; });
  const reached = rows(r.reached).map((g): Other => ({ app: "home", id: id(g.goal), title: line(g.title, TITLE_MAX), at: "Reached", reached: true }));
  return [...open, ...reached].filter(g => g.id && g.title);
}
/** The Dashboard answers with what it showed last on this computer, which may be another project's: then nothing is known of this one. */
export function readDashboard(v: unknown, place: string): Other[] | null {
  const r = v as Row | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.goals) || r.place !== place || (Array.isArray(r.notRead) && r.notRead.includes("goals"))) return null;
  return rows(r.goals).map((g): Other => ({ app: "dashboard", id: id(g.goal), title: line(g.title, TITLE_MAX), at: line(g.at, 80), ...(typeof g.percent === "number" && g.percent >= 0 && g.percent <= 100 ? { percent: Math.floor(g.percent) } : {}), ...day(g.due), reached: g.reached === true })).filter(g => g.id && g.title);
}

/** What can still be picked: not reached, and no goal here stands for it already. */
export function pickable(others: Others, goals: readonly Goal[]): Other[] {
  const taken = new Set(goals.flatMap(g => g.link && !g.end ? [`${g.link.app} ${g.link.id}`] : []));
  return [...others.home ?? [], ...others.dashboard ?? []].filter(o => !o.reached && !taken.has(`${o.app} ${o.id}`));
}
/** The form with a goal from elsewhere in it. What is not known of it stays as it was. */
export function formFrom(form: GoalForm, o: Other, now: number): GoalForm {
  const today = dayString(now), usual = periodChoices(now).find(p => p.to === o.due), when = usual ?? (o.due && o.due >= today ? { from: today, to: o.due } : form);
  return { ...form, title: o.title, type: "percent", start: "0", target: "100", unit: "", from: when.from, to: when.to, link: { app: o.app, id: o.id, title: o.title } };
}

export interface There { /** "On Home: 3 of 7 done." */ words: string; /** What that means for what is said here. */ sub: string; percent?: number }
/** How the goal stands where it came from, or null for one that was written here. */
export function thereOf(link: GoalLink | undefined, others: Others): There | null {
  if (!link) return null;
  const list = others[link.app], o = list?.find(x => x.id === link.id), place = PLACES[link.app];
  const sub = link.app === "home" ? "Home counts the finished work. What is said here is shown beside it." : "Its number is moved on the Dashboard. What is said here stays in Check-ins.";
  if (!list) return { words: `It is on ${place} too.`, sub };
  if (!o) return { words: `It is not on ${place} any more.`, sub: "What is said here stays." };
  return { words: `On ${place}${o.title === link.title ? "" : `, as “${o.title}”`}: ${o.at.charAt(0).toLocaleLowerCase()}${o.at.slice(1)}.`, sub, ...(o.percent === undefined ? {} : { percent: o.percent }) };
}

/** Read when Goals opens, and again when the window comes back to the front. */
export function useOtherGoals(on: boolean, ctx: Context, client: Client, place: string): Others {
  const [read, setRead] = useState<{ ctx: Context; others: Others } | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const look = () => void Promise.all([client.invoke<unknown>("platform.team.goals.v1", { limit: 1 }).then(readHome, () => null), client.invoke<unknown>("dashboard.team.list.v1", {}).then(v => readDashboard(v, place), () => null)])
      .then(([home, dashboard]) => { if (live) setRead(was => ({ ctx, others: { home: home ?? (was?.ctx === ctx ? was.others.home : null), dashboard: dashboard ?? (was?.ctx === ctx ? was.others.dashboard : null) } })); });
    look();
    const off = mini.on("visibility", v => { if (v) look(); });
    return () => { live = false; off(); };
  }, [on, ctx, client, place]);
  return read?.ctx === ctx ? read.others : UNREAD;
}
