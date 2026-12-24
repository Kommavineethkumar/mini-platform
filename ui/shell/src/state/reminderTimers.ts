// A reminder that is close counts down in the top bar: the half with the shell in it (reminderTimersModel.ts has the rules). The list
// is read when Mini opens, when a reminder is set, taken off or shown, and when one comes within the hour; nothing is asked in between.
import { computed, effect, signal, untracked } from "@preact/signals";
import { ISLAND_TIMER } from "@mini/sdk/island";
import { api, explain } from "../api/client";
import { lockedNow, presenting } from "./audience";
import { screenShared } from "./glanceSafeStore";
import { activityState, receiveActivity, shellActivities } from "./islandActivities";
import { ADD_MS, ADD_TIME, CANCEL, LATE_MS, NEAR_MS, REMINDERS_APP, REMINDER_FIRE, REMINDER_LIST, REMINDER_REMOVE, REMINDER_SET, TIMER_OWNER, nearTimers, nextLook, readTimers, remindersChanged, timerActivity, timerName, type Timer } from "./reminderTimersModel";
import { dropHabits } from "./reminderWent";
import { startStopwatch } from "./stopwatch";
import { appById, eventTaps, navigate, toast } from "./store";

const known = signal<Timer[]>([]);
/** Entries the person put away, each with the time it had then. */
const hidden = signal<ReadonlyMap<string, number>>(new Map());
/** Moves when a reminder comes near or is over. */
const turn = signal(0);
const FIRST_LOOK_MS = 2_500;
const SETTLE_MS = 150;

let reading = false, again = false;
export async function readReminderTimers(): Promise<void> {
  if (!appById.peek().get(REMINDERS_APP)?.enabled) { known.value = []; return; }
  if (reading) { again = true; return; }
  reading = true;
  try {
    const r = await api.invoke({ action: REMINDER_LIST, input: {} });
    if (r.status === "ok") { known.value = readTimers(r.output); dropHabits(r.output); }
  } catch { /* the countdown stays as it is; the reminder itself still comes */ } finally {
    reading = false;
    if (again) { again = false; void readReminderTimers(); }
  }
}

const timeIsUp = (text: string): string => { const said = `Time is up: ${timerName(text)}`; return [...said].length > 80 ? "Time is up" : said; };
/** Its time has come, to the second. The host's own timer looks once a minute and shows it if no window did; whichever is first takes it off. */
const due = (t: Timer) => void api.invoke({ action: REMINDER_FIRE, input: { id: t.id, due: true } }).catch(() => { /* the host's timer shows it */ });
const put = (t: Timer) => api.invoke({ action: REMINDER_SET, input: { id: t.id, text: t.text, at: new Date(t.at).toISOString(), ...(t.about ? { about: t.about } : {}) } });
const failed = (e: unknown) => toast(explain(e), { icon: "warn" });

async function addTime(t: Timer): Promise<void> {
  // From now when its time is already up, so five more minutes are always five.
  const next = { ...t, at: Math.max(t.at, Date.now()) + ADD_MS };
  try { if ((await put(next)).status !== "ok") toast("Mini could not add time to it.", { icon: "warn" }); } catch (e) { failed(e); }
}
async function cancel(t: Timer): Promise<void> {
  try {
    if ((await api.invoke({ action: REMINDER_REMOVE, input: { id: t.id } })).status !== "ok") { toast("Mini could not take the reminder off.", { icon: "warn" }); return; }
    toast("Timer cancelled", { icon: "check", action: "Undo", undo: true, onAction: () => { if (t.at > Date.now()) void put(t).catch(failed); else toast("Its time has passed.", { icon: "info" }); } });
  } catch (e) { failed(e); }
}

const end = (id: string, final?: Record<string, unknown>) => receiveActivity({ v: 1, appId: TIMER_OWNER, op: "end", id, ...(final ? { final, dismissAfterMs: 8_000 } : { dismissAfterMs: 0 }) });

let wired = false;
/** Whether a timer can be started from the island now: the app that keeps them is there and nobody else may be looking. */
export const canStartTimers = computed(() => !!appById.value.get(REMINDERS_APP)?.enabled && !lockedNow.value);
export async function startTimer(minutes: number): Promise<void> {
  if (!canStartTimers.peek() || !(ISLAND_TIMER.minutes as readonly number[]).includes(minutes)) return;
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
  });
  let soon: ReturnType<typeof setTimeout> | undefined;
  const look = (ms: number) => { clearTimeout(soon); soon = setTimeout(() => void readReminderTimers(), ms); };
  eventTaps.add((ev) => { if (remindersChanged(ev)) look(SETTLE_MS); });
  look(FIRST_LOOK_MS);

  const since = new Map<string, Timer & { from: number }>();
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
        since.set(t.id, { ...t, from });
        receiveActivity({ appId: TIMER_OWNER, ...timerActivity(t, from, covered) }, now);
      }
    });
    const wait = nextLook(all, now);
    if (wait === null) return;
    const timer = setTimeout(() => { turn.value++; }, Math.min(wait + 50, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  });
  // Each one's end, apart from what is drawn: one put away, or one that ends while Mini is locked, still comes on time,
  // and one that ended just before this window opened comes now.
  effect(() => {
    void turn.value;
    const now = Date.now();
    const timers = known.value.filter((t) => now - t.at < LATE_MS && t.at - now <= NEAR_MS).map((t) => setTimeout(() => due(t), Math.max(0, t.at - now)));
    return () => { for (const x of timers) clearTimeout(x); };
  });
}

/** Tests only. */
export const timerKeys = (): string[] => Object.values(activityState.peek().items).filter((a) => a.appId === TIMER_OWNER).map((a) => a.id);
