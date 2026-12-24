// Today on your phone (Labs: labs.phonetoday), the computer's side. While the switch is on and a phone is paired that may read what
// is on this computer, the shell asks Schedule, Board and Notes what the launcher asks them for "today" (state/dayGlanceAsk.ts,
// their own read-only actions, the workspace in front only) and publishes the few next events and what is due in its Remote state
// (state/remoteSync.ts). The phone names a thing only by the id it was given here (`focus_app core/today`, which the host marks as
// from a paired phone), and three things can be done with one, each what a press in the launcher does: tick a task or a to-do, put
// a tick back, and open it on this computer. The model, its limits and its checks are apps/remote/src/today.ts.
//
// Nothing is asked with the switch off, with no such phone, or while Mini is locked, and then nothing is published but that. Beside
// a team's schedule, an event only the person can see travels with its time and no name.
import * as MINI from "@mini/types/appIds";
import { computed, effect, signal } from "@preact/signals";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { livePhones, type PairedPhones } from "../../../../apps/remote/src/phones";
import {
  MAX_DUE, MAX_EVENTS, PLACE_MAX, WORDS_MAX, emptyToday, parseTodayWire, type Today, type TodayDue, type TodayEvent,
} from "../../../../apps/remote/src/today";
import { oneLine, webLink } from "../../../../apps/remote/src/tophone";
import { api, explain, req } from "../api/client";
import { lockedNow } from "./audience";
import { dayKey, type Known, type Thing } from "./dayGlance";
import { DATES_DAY, askGlance } from "./dayGlanceAsk";
import { labPhoneToday } from "./labSignals";
import { isPersonalWorkspace } from "./mise";
import { startOfDay } from "./quickAdd";
import { activeContext, contexts, eventTaps, openView } from "./store";

const TASK_UPDATE = "teamboard.task.update.v1", TODO_SET = "notes.todo.set.v1";
/** How often it looks whether a phone is paired. */
export const LOOK_EVERY_MS = 60_000;
/** What was read is read again after this long at the latest. */
export const FRESH_MS = 3 * 60_000;
/** Many changes at once are read once. */
const SETTLE_MS = 1200;

export interface PhoneTodayDeps {
  phones(): Promise<PairedPhones & { scope?: string }>;
  actions(): Promise<ActionInfo[]>;
  invoke(r: InvokeRequest): Promise<InvokeResponse>;
}
const live: PhoneTodayDeps = { phones: () => req("GET", "/api/v1/remote/pairing"), actions: () => api.actions(), invoke: (r) => api.invoke(r) };
let deps = live;

/** What ticks a thing, what puts it back, and what opens it. */
interface Way { appId: string; view: Record<string, unknown> | undefined; tick?: { action: string; on: Record<string, unknown>; off: Record<string, unknown> } }

const day = signal<Today>(emptyToday());
/** What the shell publishes for the paired phone: null with the switch off, and no names while Mini is locked. */
export const phoneTodayDigest = computed<Today | null>(() => (!labPhoneToday.value ? null : lockedNow.value ? { ...emptyToday(), locked: true } : day.value));

/** Ids given to the phone, by what they name, so a thing keeps its id from one reading to the next. */
let names = new Map<string, string>();
let ways = new Map<string, Way>();
/** Ticked from the phone today: kept in the list, crossed out, so a slip can be put back. */
let ticked = new Map<string, TodayDue>();
let made = 0;
/** A reloaded shell counts from 1 again; a press meant for a thing before that must not fit another. */
const born = Math.random().toString(36).slice(2, 8);
const nameOf = (key: string): string => {
  let id = names.get(key);
  if (!id) { id = `${born}${(++made).toString(36)}`; names.set(key, id); }
  return id;
};

/** What a tick does to this thing, if it is one the person may simply finish. */
export function tickOf(t: Thing): Way["tick"] {
  const f = t.hit?.facts, columns = f?.columns ?? [], last = columns[columns.length - 1];
  if (t.kind === "task") {
    // A task with a review set up is finished on its own card only (the launcher's "Mark as done" has the same rule).
    return f && !f.readOnly && !f.reviewed && columns.length > 1 && last && f.column && f.column !== last.id
      ? { action: TASK_UPDATE, on: { id: t.ref, column: last.id }, off: { id: t.ref, column: f.column } } : undefined;
  }
  const at = /^(\d{1,6}):([\s\S]+)$/.exec(String(t.hit?.params?.todo ?? ""));
  return t.kind === "todo" && at && t.hit ? { action: TODO_SET, on: { id: t.hit.ref, line: Number(at[1]), text: at[2], done: true }, off: { id: t.hit.ref, line: Number(at[1]), text: at[2], done: false } } : undefined;
}

/**
 * The day as it travels, and what each id in it stands for. `personal`: only this person ever sees this workspace, where Schedule marks
 * every event private, so the mark sets nothing apart (as mise.ts `nameableEvents`); beside a team's schedule it is an "Only me" event.
 */
export function dayOf(known: Known, silent: readonly string[], now: number, id: (key: string) => string, personal: boolean): { day: Today; ways: Map<string, Way> } {
  const today = startOfDay(now), found = new Map<string, Way>();
  const events = known.things.filter((t) => t.kind === "event" && !t.over && t.day === today && t.end !== null)
    .sort((a, b) => Number(a.at === null) - Number(b.at === null) || (a.at ?? 0) - (b.at ?? 0));
  const due = known.things.filter((t) => (t.kind === "task" || t.kind === "todo") && t.day <= today).sort((a, b) => Number(a.late) - Number(b.late) || b.day - a.day);
  const view = (t: Thing): Way => ({ appId: t.appId, view: t.kind === "todo" ? { noteId: t.hit?.ref, ...t.hit?.params } : t.kind === "task" ? { taskId: t.ref } : t.hit?.params });
  return {
    ways: found,
    day: {
      v: 1, day: dayKey(now),
      events: events.slice(0, MAX_EVENTS).map((t): TodayEvent => {
        const x = id(`event:${t.ref}:${t.day}`), only = !personal && t.hit?.facts?.private === true, title = oneLine(t.title, WORDS_MAX);
        found.set(x, view(t));
        const url = only ? null : webLink(t.link);
        return { id: x, ...(only || !title ? {} : { title }), start: t.at, end: t.end ?? t.day, ...(url?.startsWith("https:") ? { join: { url } } : !only && t.hit?.facts?.call ? { join: { here: true as const } } : {}) };
      }),
      more: Math.max(0, events.length - MAX_EVENTS),
      due: due.slice(0, MAX_DUE).map((t): TodayDue => {
        const x = id(`${t.kind}:${t.ref}`), tick = tickOf(t);
        found.set(x, { ...view(t), ...(tick ? { tick } : {}) });
        return { id: x, title: oneLine(t.title, WORDS_MAX) || "Untitled", where: oneLine(t.where, PLACE_MAX), ...(t.late ? { late: true as const } : {}), ...(tick ? { can: true as const } : {}) };
      }),
      dueMore: Math.max(0, due.length - MAX_DUE), silent: silent.slice(0, 4),
    },
  };
}

let readAt = 0, reading = false, again = false, asking = 0;
/** Whether a phone is paired that is given what the shell publishes (an approvals-only or some-apps phone never is). */
let reaches = false;

async function phoneThere(): Promise<boolean> {
  try {
    const p = await deps.phones();
    return !!livePhones(p, Date.now()).devices?.length && (p.scope === undefined || p.scope === "full" || p.scope === "read_only");
  } catch { return false; }
}

/** Ask the apps what today holds and publish it. */
async function readDay(): Promise<void> {
  if (reading) { again = true; return; }
  reading = true;
  try {
    const now = Date.now(), at = ++asking, context = activeContext.peek(), key = dayKey(now);
    // Dates of other apps stay on this computer: the phone gets events and what is due, as its screen says.
    const here = (await deps.actions()).filter((a) => a.id !== DATES_DAY);
    const got = await askGlance({ ask: "day", from: startOfDay(now), to: startOfDay(now) }, here, deps.invoke, context, now);
    // The switch went off, Mini was locked or the person went to another workspace while the apps answered.
    if (at !== asking || !labPhoneToday.peek() || lockedNow.peek() || (activeContext.peek()?.workspace ?? "") !== got.workspace) return;
    if (day.peek().day !== key) ticked = new Map();
    const next = dayOf(got.known, got.failed, now, nameOf, isPersonalWorkspace(contexts.peek()?.active));
    // What was ticked from the phone is no longer among what is open; it stays in its place at the end until the day is over.
    for (const x of next.day.due) ticked.delete(x.id);
    for (const [x] of ticked) { const w = ways.get(x); if (w) next.ways.set(x, w); }
    ways = next.ways;
    day.value = { ...next.day, due: [...next.day.due, ...ticked.values()].slice(0, MAX_DUE) };
    readAt = now;
  } catch { /* the next look tries again */ }
  finally { reading = false; if (again) { again = false; void readDay(); } }
}

/** Look whether a phone is there, and read the day when it is time. `now`: read it even if it was read lately. */
export async function lookForPhone(now = false): Promise<void> {
  if (!labPhoneToday.peek() || lockedNow.peek()) return;
  reaches = await phoneThere();
  if (!reaches) { forget(); return; }
  if (now || Date.now() - readAt >= FRESH_MS || day.peek().day !== dayKey(Date.now())) await readDay();
}

function forget(): void {
  asking++;
  readAt = 0;
  ways = new Map(); ticked = new Map(); names = new Map();
  if (day.peek().day) day.value = emptyToday();
}

const say = (id: string, text: string) => { day.value = { ...day.peek(), say: { id, text } }; };
const busy = new Set<string>();

async function tick(id: string, on: boolean): Promise<void> {
  const w = ways.get(id), row = day.peek().due.find((x) => x.id === id);
  if (!w?.tick || !row || !!row.done === on || busy.has(id)) return;
  busy.add(id);
  const put = (done: boolean) => {
    const next: TodayDue = { id, title: row.title, where: row.where, ...(row.late ? { late: true as const } : {}), can: true, ...(done ? { done: true as const } : {}) };
    if (done) ticked.set(id, next); else ticked.delete(id);
    const { say: _said, ...rest } = day.peek();
    day.value = { ...rest, due: rest.due.map((x) => (x.id === id ? next : x)) };
  };
  try {
    const context = activeContext.peek();
    const r = await deps.invoke({ action: w.tick.action, input: on ? w.tick.on : w.tick.off, ...(context ? { context } : {}) });
    if (r.status === "ok") put(on);
    else say(id, r.status === "pending" ? "This needs your yes first. It waits in Requests." : (r.error?.message ?? "It could not be changed."));
  } catch (e) { say(id, explain(e)); }
  finally { busy.delete(id); }
}

/** A message from the paired phone (`focus_app core/today` params; the caller has checked the host's word for that). */
export function takeTodayFromPhone(params: unknown): void {
  const w = parseTodayWire(params);
  if (!w || !labPhoneToday.peek() || lockedNow.peek()) return;
  if (w.kind === "look") { void lookForPhone(); return; }
  if (w.kind !== "open") { void tick(w.id, w.kind === "tick"); return; }
  const way = ways.get(w.id);
  if (way) openView({ appId: way.appId, viewId: "main", params: way.view });
}

let wired = false, settle: ReturnType<typeof setTimeout> | undefined, every: ReturnType<typeof setInterval> | undefined;
export function wirePhoneToday(d: PhoneTodayDeps = live): void {
  deps = d;
  if (wired) return;
  wired = true;
  // The switch, the lock and the workspace in front: read afresh, or let go of what was read.
  effect(() => {
    const on = labPhoneToday.value && !lockedNow.value;
    void activeContext.value?.workspace; void activeContext.value?.project;
    clearInterval(every);
    forget();
    if (!on) return;
    void lookForPhone(true);
    every = setInterval(() => { void lookForPhone(); }, LOOK_EVERY_MS);
  });
  // A widget of these apps changed: so did what they would answer. A phone was paired, or its time ended: look at once.
  eventTaps.add((ev) => {
    if (!labPhoneToday.peek()) return;
    const e = ev as { type?: string; appId?: unknown };
    const changed = reaches && e.type === "widget.changed" && (e.appId === MINI.schedule || e.appId === MINI.teamboard || e.appId === MINI.notes);
    if (!changed && !(e.type === "remote.state" && !reaches)) return;
    clearTimeout(settle);
    settle = setTimeout(() => { void lookForPhone(true); }, SETTLE_MS);
  });
}

/** Test hook. */
export function __resetPhoneTodayForTests(): void { forget(); reaches = false; busy.clear(); clearInterval(every); clearTimeout(settle); }
