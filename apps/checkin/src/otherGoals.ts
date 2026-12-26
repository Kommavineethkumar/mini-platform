// Goals a project keeps somewhere else in Mini: on Home, where each moves by the work it is linked to, and on the Dashboard, where each
// is a number the team moves. One of them can be used for a goal here instead of being written again. Pure, but for the hook that
// reads the Dashboard's.
//
// Home lets no app read what a team has there, so a goal of Home is never listed here: the person hands one over with "Use in
// check-ins" on Home, and only its id, words and day come along (`goalAsked`). The Dashboard's are read with its own action
// (`dashboard.team.list.v1`). Nothing here changes either: a goal on Home says how far it is by finished work alone, and the
// Dashboard's number is moved there. What is said here of a goal from Home is shown on Home by Mini itself, which reads it with
// `checkin.goals.list.v1` (ui/shell/src/state/goalWords.ts). A goal of one's own is never offered to a project, and a project's
// never to one's own page.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Context } from "./core";
import { dayString } from "./days";
import { isDay, periodChoices, TITLE_MAX, cut, type Goal, type GoalForm, type GoalLink } from "./goals";
import type { Client } from "./service";

export interface Other { app: GoalLink["app"]; id: string; title: string; /** "3 of 7 done", in words. */ at: string; /** How far it is, when that is known. */ percent?: number; due?: string; reached: boolean }
/** The Dashboard's goals. Null: not read, which is not the same as there being none. */
export type Others = Other[] | null;
export const PLACES: Record<GoalLink["app"], string> = { home: "Home", dashboard: "the Dashboard" };

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object").slice(0, 50) : [];
const line = (v: unknown, max: number): string => typeof v === "string" ? cut(v.replace(/\s+/g, " ").trim(), max) : "";
const id = (v: unknown): string => typeof v === "string" && /^[\w.-]{1,100}$/.test(v) ? v : "";
const day = (v: unknown): { due?: string } => isDay(v) ? { due: v } : {};
/** View params come back with a restored window: a goal handed over this long ago is not handed over again. */
const ASK_LASTS = 2 * 60_000;
/** The goal somebody handed over on Home, `{ goalFromHome: { id, title, day }, at }`, or null for anything that is not exactly that. */
export function goalAsked(params: unknown, now: number): { goal: Other; at: number } | null {
  const { goalFromHome: g, at } = (params ?? {}) as { goalFromHome?: Row; at?: unknown };
  if (!g || typeof g !== "object" || typeof at !== "number" || Math.abs(now - at) > ASK_LASTS) return null;
  const goal: Other = { app: "home", id: id(g.id), title: line(g.title, TITLE_MAX), at: "", ...day(g.day), reached: false };
  return goal.id && goal.title ? { goal, at } : null;
}
/** The goal here that stands for one from elsewhere already. */
export const standsFor = (goals: readonly Goal[], o: Other): Goal | undefined => goals.find(g => !g.end && g.link?.app === o.app && g.link.id === o.id);
/** The Dashboard answers with what it showed last on this computer, which may be another project's: then nothing is known of this one. */
export function readDashboard(v: unknown, place: string): Other[] | null {
  const r = v as Row | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.goals) || r.place !== place || (Array.isArray(r.notRead) && r.notRead.includes("goals"))) return null;
  return rows(r.goals).map((g): Other => ({ app: "dashboard", id: id(g.goal), title: line(g.title, TITLE_MAX), at: line(g.at, 80), ...(typeof g.percent === "number" && g.percent >= 0 && g.percent <= 100 ? { percent: Math.floor(g.percent) } : {}), ...day(g.due), reached: g.reached === true })).filter(g => g.id && g.title);
}

/** What can still be picked: not reached, and no goal here stands for it already. */
export const pickable = (others: Others, goals: readonly Goal[]): Other[] => (others ?? []).filter(o => !o.reached && !standsFor(goals, o));
/** The form with a goal from elsewhere in it. What is not known of it stays as it was. */
export function formFrom(form: GoalForm, o: Other, now: number): GoalForm {
  const today = dayString(now), usual = periodChoices(now).find(p => p.to === o.due), when = usual ?? (o.due && o.due >= today ? { from: today, to: o.due } : form);
  return { ...form, title: o.title, type: "percent", start: "0", target: "100", unit: "", from: when.from, to: when.to, link: { app: o.app, id: o.id, title: o.title } };
}

export interface There { /** "On the Dashboard: 12 of 20 customers." */ words: string; /** What that means for what is said here. */ sub: string; percent?: number }
/** How the goal stands where it came from, or null for one that was written here. */
export function thereOf(link: GoalLink | undefined, others: Others): There | null {
  if (!link) return null;
  const list = link.app === "home" ? null : others, o = list?.find(x => x.id === link.id), place = PLACES[link.app];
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
    const look = () => void client.invoke<unknown>("dashboard.team.list.v1", {}).then(v => readDashboard(v, place), () => null)
      .then(got => { if (live && got) setRead({ ctx, others: got }); });
    look();
    const off = mini.on("visibility", v => { if (v) look(); });
    return () => { live = false; off(); };
  }, [on, ctx, client, place]);
  return read?.ctx === ctx ? read.others : null;
}
