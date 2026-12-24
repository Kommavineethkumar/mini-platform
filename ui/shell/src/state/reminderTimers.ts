// A reminder that is close counts down in the top bar: the half with the shell in it (reminderTimersModel.ts has the rules). The list
// is read when Mini opens, when a reminder is set, taken off or shown, when one comes within the hour and when another workspace comes to
// the front; nothing is asked in between. A timer that runs in the workspace that was left goes on counting here.
import { computed, effect, signal, untracked } from "@preact/signals";
import { ISLAND_TIMER } from "@mini/sdk/island";
import type { Context } from "@mini/types";
import { api, explain } from "../api/client";
import { lockedNow, presenting } from "./audience";
import { screenShared } from "./glanceSafeStore";
import { activityState, receiveActivity, shellActivities } from "./islandActivities";
import { ADD_MINUTE, ADD_MS, ADD_TIME, CANCEL, LATE_MS, NEAR_MS, PAUSE, REMINDERS_APP, REMINDER_DONE, REMINDER_FIRE, REMINDER_LIST, REMINDER_REMOVE, REMINDER_RESTORE, REMINDER_SET, RESUME, STOPWATCH_SET, TIMER_CHANGE, TIMER_OWNER, TIMER_START, nearTimers, nextLook, readTimers, remindersChanged, timerActivity, timerName, type Timer } from "./reminderTimersModel";
import { answers, dropHabits, syncCame } from "./reminderWent";
import { meetStopwatch, passStopwatch, startStopwatch } from "./stopwatch";
import { activeWorkspaceId, appById, contexts, eventTaps, navigate, toast } from "./store";

const known = signal<Timer[]>([]);
/** Entries the person put away, each with the time it had then. */
const hidden = signal<ReadonlyMap<string, number>>(new Map());
/** Moves when a reminder comes near or is over. */
const turn = signal(0);
const FIRST_LOOK_MS = 2_500;
const SETTLE_MS = 150;
/** A computer that slept did not count: what is due is looked at again at least this often while something is set. */
const LOOK_MS = 60_000;
/** A missed one the host has given up on for now (it looks back 18 hours): this window brings it up. */
const MISSED_MS = 18 * 60 * 60_000;
/** The workspaces, by their contexts only, where a timer was still running when last looked, so that one goes on after a reload too. */
const ELSEWHERE = "mini.timers.where", ELSEWHERE_MOST = 5;
const readWhere = (): Context[] => { try { const v: unknown = JSON.parse(localStorage.getItem(ELSEWHERE) ?? "[]"); return Array.isArray(v) ? v.filter((c): c is Context => typeof (c as Context | null)?.workspace === "string" && !!(c as Context).workspace).slice(0, ELSEWHERE_MOST) : []; } catch { return []; } };
const keepWhere = (list: readonly Context[]): void => { try { if (list.length) localStorage.setItem(ELSEWHERE, JSON.stringify(list)); else localStorage.removeItem(ELSEWHERE); } catch { /* private mode: until this window closes */ } };
/** Whether the installed Platform tools has it: an older one keeps no timers of their own. */
const can = (action: string): boolean => !!appById.peek().get(REMINDERS_APP)?.manifest.actions?.some((a) => a.id === action);
const missed = new Set<string>();

/** A timer that counts now. A reminder of the workspace that was left comes by the host's own timer, and paused ones wait there. */
const running = (t: Timer, now: number): boolean => t.minutes !== undefined && t.left === undefined && now - t.at < LATE_MS;

let reading = false, again = false;
export async function readReminderTimers(): Promise<void> {
  if (!appById.peek().get(REMINDERS_APP)?.enabled) { known.value = []; return; }
  if (reading) { again = true; return; }
  reading = true;
  try {
    const here = contexts.peek()?.active, now = Date.now();
    const r = await api.invoke({ action: REMINDER_LIST, input: {} });
    if (r.status === "ok" && here?.workspace === contexts.peek()?.active?.workspace) {
      const mine = readTimers(r.output), out = r.output as { reminders?: { id?: unknown; nextAt?: unknown }[]; came?: unknown; stopwatch?: unknown } | null;
      dropHabits(r.output);
      if (can(REMINDER_DONE)) syncCame(out?.came);
      if (can(STOPWATCH_SET)) meetStopwatch(out?.stopwatch);
      for (const x of out?.reminders ?? []) {
        const key = `${String(x?.id)} ${String(x?.nextAt)}`;
        if (typeof x?.id !== "string" || typeof x.nextAt !== "number" || now - x.nextAt < MISSED_MS || missed.has(key)) continue;
        missed.add(key);
        due({ id: x.id });
      }
      const others: Timer[] = [], where: Context[] = [];
      for (const c of readWhere()) {
        if (c.workspace === here?.workspace) continue;
        const o = await api.invoke({ action: REMINDER_LIST, input: {}, context: c }).catch(() => null);
        const run = o?.status === "ok" ? readTimers(o.output).filter((t) => running(t, now) && !mine.some((m) => m.id === t.id)) : [];
        if (run.length) { where.push(c); others.push(...run.map((t) => ({ ...t, where: c }))); }
      }
      known.value = [...mine, ...others].sort((x, y) => x.at - y.at);
      keepWhere([...(here?.workspace && mine.some((t) => running(t, now)) ? [here] : []), ...where].slice(0, ELSEWHERE_MOST));
    }
  } catch { /* the countdown stays as it is; the reminder itself still comes */ } finally {
    reading = false;
    if (again) { again = false; void readReminderTimers(); }
  }
}

/** Where to ask: the workspace it was set in, when that is not the one in front. */
const at = (t: Pick<Timer, "where">): { context?: Context } => (t.where ? { context: t.where } : {});
const timeIsUp = (text: string): string => { const said = `Time is up: ${timerName(text)}`; return [...said].length > 80 ? "Time is up" : said; };
/** Its time has come, to the second. The host's own timer looks once a minute and shows it if no window did; whichever is first takes it off. */
const due = (t: Pick<Timer, "id" | "where">) => void api.invoke({ action: REMINDER_FIRE, input: { id: t.id, due: true }, ...at(t) }).catch(() => { /* the host's timer shows it */ });
const put = (t: Timer) => api.invoke({ action: REMINDER_SET, input: { id: t.id, text: t.text, at: new Date(t.at).toISOString(), ...(t.about ? { about: t.about } : {}) }, ...at(t) });
async function change(t: Timer, input: { do: string; minutes?: number }): Promise<void> {
  try { if ((await api.invoke({ action: TIMER_CHANGE, input: { id: t.id, ...input }, ...at(t) })).status !== "ok") toast("Mini could not change the timer.", { icon: "warn" }); } catch (e) { failed(e); }
}
const failed = (e: unknown) => toast(explain(e), { icon: "warn" });

async function addTime(t: Timer): Promise<void> {
  // From now when its time is already up, so five more minutes are always five.
  const next = { ...t, at: Math.max(t.at, Date.now()) + ADD_MS };
  try { if ((await put(next)).status !== "ok") toast("Mini could not add time to it.", { icon: "warn" }); } catch (e) { failed(e); }
}
async function cancel(t: Timer): Promise<void> {
  try {
    const r = await api.invoke({ action: REMINDER_REMOVE, input: { id: t.id }, ...at(t) });
    if (r.status !== "ok") { toast("Mini could not take the reminder off.", { icon: "warn" }); return; }
    const back = (r.output as { undo?: { action?: unknown; input?: unknown } } | null | undefined)?.undo;
    toast(t.minutes === undefined ? "Timer cancelled" : "Timer stopped", { icon: "check", action: "Undo", undo: true, onAction: () => { if (back?.action === REMINDER_RESTORE) void api.invoke({ action: REMINDER_RESTORE, input: back.input, ...at(t) }).catch(failed); else if (t.at > Date.now()) void put(t).catch(failed); else toast("Its time has passed.", { icon: "info" }); } });
  } catch (e) { failed(e); }
}

const end = (id: string, final?: Record<string, unknown>) => receiveActivity({ v: 1, appId: TIMER_OWNER, op: "end", id, ...(final ? { final, dismissAfterMs: 8_000 } : { dismissAfterMs: 0 }) });

let wired = false;
/** Whether a timer can be started from the island now: the app that keeps them is there and nobody else may be looking. */
export const canStartTimers = computed(() => !!appById.value.get(REMINDERS_APP)?.enabled && !lockedNow.value);
export async function startTimer(minutes: number): Promise<void> {
  if (!canStartTimers.peek() || !(ISLAND_TIMER.minutes as readonly number[]).includes(minutes)) return;
  if (can(TIMER_START)) {
    try { if ((await api.invoke({ action: TIMER_START, input: { minutes } })).status !== "ok") toast("Mini could not start the timer.", { icon: "warn" }); } catch (e) { failed(e); }
    return;
  }
  const input = { text: `${minutes}-minute timer is up`, at: new Date(Date.now() + minutes * 60_000).toISOString() };
  try { if ((await api.invoke({ action: REMINDER_SET, input })).status !== "ok") toast("Mini could not start the timer.", { icon: "warn" }); } catch (e) { failed(e); }
}

/** Idempotent. Called where the band is wired. */
export function wireReminderTimers(): void {
  if (wired) return;
  wired = true;
  shellActivities.set(TIMER_OWNER, (op, action, id) => {
    const t = known.peek().find((x) => x.id === id);
    if (op === "open") { navigate("reminders"); return; }
    if (id === "@new") { if (action === ISLAND_TIMER.stopwatch) startStopwatch(); else void startTimer(Number(action)); return; }
    if (!t) return;
    if (op === "dismiss") hidden.value = new Map([...hidden.peek(), [t.id, t.at]]);
    else if (action === ADD_TIME) void addTime(t);
    else if (action === CANCEL) void cancel(t);
    else if (action === PAUSE || action === RESUME) void change(t, { do: action });
    else if (action === ADD_MINUTE) void change(t, { do: "add", minutes: 1 });
  });
  answers.done = (id) => { if (can(REMINDER_DONE)) void api.invoke({ action: REMINDER_DONE, input: { id } }).catch(() => { /* it waits in the widget until it is ticked there */ }); };
  answers.again = (w) => { if (can(REMINDER_RESTORE)) void api.invoke({ action: REMINDER_RESTORE, input: { id: w.id, came: { id: w.id, text: w.text, at: w.at, ...(w.about ? { about: w.about } : {}) } } }).catch(() => { /* it waits here */ }); };
  passStopwatch.on = (state) => { if (can(STOPWATCH_SET)) void api.invoke({ action: STOPWATCH_SET, input: { state } }).catch(() => { /* passed on at the next read */ }); };
  let soon: ReturnType<typeof setTimeout> | undefined;
  const look = (ms: number) => { clearTimeout(soon); soon = setTimeout(() => void readReminderTimers(), ms); };
  eventTaps.add((ev) => { if (remindersChanged(ev)) look(SETTLE_MS); });
  look(FIRST_LOOK_MS);
  let workspace = activeWorkspaceId.peek();
  effect(() => { const next = activeWorkspaceId.value; if (next !== workspace) { workspace = next; look(SETTLE_MS); } });

  const since = new Map<string, Timer & { from: number; drawn: string }>();
  effect(() => {
    void turn.value;
    const now = Date.now(), all = known.value, covered = presenting.value || screenShared.value;
    const near = lockedNow.value ? [] : nearTimers(all, now, hidden.value);
    untracked(() => {
      for (const [id, was] of since) {
        if (near.some((t) => t.id === id)) continue;
        // Gone from the list at its time: it was shown. Anything else was taken off, and leaves at once.
        const over = !all.some((t) => t.id === id) && now >= was.at - 1_000 && !lockedNow.peek();
        end(id, over ? { title: covered ? "Time is up" : timeIsUp(was.text), tint: "ok" } : undefined);
        since.delete(id);
      }
      for (const t of near) {
        const was = since.get(t.id), from = was && was.at === t.at ? was.from : now;
        const drawn = `${t.at} ${t.left ?? ""} ${t.text} ${covered}`, same = was?.drawn === drawn;
        since.set(t.id, { ...t, from, drawn });
        if (!same) receiveActivity({ appId: TIMER_OWNER, ...timerActivity(t, from, covered) }, now);
      }
    });
    const wait = nextLook(all, now);
    if (wait === null) return;
    const timer = setTimeout(() => { turn.value++; }, Math.min(wait + 50, LOOK_MS));
    return () => clearTimeout(timer);
  });
  // Each one's end, apart from what is drawn: one put away, or one that ends while Mini is locked, still comes on time,
  // and one that ended just before this window opened comes now.
  effect(() => {
    void turn.value;
    const now = Date.now();
    const timers = known.value.filter((t) => t.left === undefined && now - t.at < LATE_MS && t.at - now <= NEAR_MS).map((t) => setTimeout(() => due(t), Math.max(0, t.at - now)));
    return () => { for (const x of timers) clearTimeout(x); };
  });
}

/** Tests only. */
export const timerKeys = (): string[] => Object.values(activityState.peek().items).filter((a) => a.appId === TIMER_OWNER).map((a) => a.id);
