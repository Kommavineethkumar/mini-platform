// A stopwatch that counts up in the top bar: the pure half. It holds when it was started and what it had counted before the last
// pause, never a running total, so a closed window or a computer that slept loses no time. The entry is an activity of the shell's
// own, like a timer's (reminderTimersModel.ts).
import { formatElapsed, type ActivityEventBody } from "@mini/sdk/activities";

/** The registry's owner name. No app has this id: a press is answered by the shell (`shellActivities`). */
export const STOPWATCH_OWNER = "core.stopwatch";
export const STOPWATCH_ID = "stopwatch";
export const PAUSE = "pause", RESUME = "resume", LAP = "lap", STOP = "stop";
export const LAPS_MAX = 99;
/** What an entry has room for (sdk/js/src/activities.ts). */
const LAPS_SHOWN = 4;

/** `from`: since when it counts, null while paused. `kept`: counted before that. `laps`: the whole time at each lap, oldest first. */
export interface Stopwatch { from: number | null; kept: number; laps: number[] }

const ms = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
/** What another window or an earlier start of Mini left, or null. */
export function readStopwatch(v: unknown): Stopwatch | null {
  const s = v as Partial<Stopwatch> | null | undefined;
  if (!s || !ms(s.kept) || !(s.from === null || ms(s.from))) return null;
  return { from: s.from, kept: s.kept, laps: Array.isArray(s.laps) ? s.laps.filter(ms).slice(0, LAPS_MAX) : [] };
}

/** The same as Platform tools keeps it for its Timers widget. `set`: when it was last changed, so that the newer of two copies counts. */
export interface StopwatchCopy extends Stopwatch { on: boolean; set: number }
export function readCopy(v: unknown): StopwatchCopy | null {
  const s = readStopwatch(v), c = v as Partial<StopwatchCopy>;
  return s && ms(c.set) ? { ...s, on: c.on === true, set: c.set } : null;
}

export const begin = (now: number): Stopwatch => ({ from: now, kept: 0, laps: [] });
export const total = (s: Stopwatch, now: number): number => s.kept + (s.from === null ? 0 : Math.max(0, now - s.from));
export const pause = (s: Stopwatch, now: number): Stopwatch => ({ ...s, kept: total(s, now), from: null });
export const resume = (s: Stopwatch, now: number): Stopwatch => (s.from === null ? { ...s, from: now } : s);
export const lap = (s: Stopwatch, now: number): Stopwatch => (s.from === null || s.laps.length >= LAPS_MAX ? s : { ...s, laps: [...s.laps, total(s, now)] });

export const said = (time: number): string => formatElapsed(time);
/** Each lap's own length, oldest first. */
export const lapTimes = (laps: readonly number[]): number[] => laps.map((t, i) => t - (laps[i - 1] ?? 0));
/** What Copy takes: the time, and under it each lap with what was left after the last one. */
export function copied(s: Stopwatch, now: number): string {
  const all = total(s, now);
  if (!s.laps.length) return said(all);
  return [`Total ${said(all)}`, ...lapTimes([...s.laps, all]).map((t, i) => `Lap ${i + 1} ${said(t)}`)].join("\n");
}

/** The entry. Running, the island counts from `startedAt`; paused, it shows where it stopped. */
export function stopwatchActivity(s: Stopwatch, now: number): Extract<ActivityEventBody, { op: "start" }> {
  const running = s.from !== null, n = s.laps.length;
  const rows = lapTimes(s.laps).map((t, i) => ({ label: `Lap ${i + 1}`, value: said(t) })).slice(-LAPS_SHOWN).reverse();
  return {
    v: 1, op: "start", id: STOPWATCH_ID,
    activity: {
      id: STOPWATCH_ID, kind: "timer", title: "Stopwatch", icon: "clock", priority: "normal",
      ...(running ? { startedAt: now - total(s, now) } : { compact: { text: said(total(s, now)) } }),
      ...(running && !n ? {} : { subtitle: [running ? "" : "Paused", n ? `${n} lap${n === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ") }),
      ...(rows.length ? { expanded: { rows } } : {}),
      actions: running ? [{ id: PAUSE, label: "Pause" }, { id: LAP, label: "Lap" }, { id: STOP, label: "Stop" }] : [{ id: RESUME, label: "Resume" }, { id: STOP, label: "Stop" }],
    },
  };
}
