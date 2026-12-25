// The Timers widget (CONTRACT § 3.7), pure: the timers and the stopwatch that run now, the same ones as in the island, each paused, made
// longer or stopped in place, and new ones started in one press or with a name. One alone is a ring; several are a list.
import { watched, type Came, type Watch } from "./reminderKeep";
import { byTime, nameOf, untilSaid, type Row } from "./remindersWidget";

export const LENGTHS = [5, 10, 25] as const;
const MIN = 60_000;
const CHANGE = "platform.timer.change.v1", START = "platform.timer.start.v1", REMOVE = "platform.reminder.remove.v1", WATCH = "platform.stopwatch.set.v1", DONE = "platform.reminder.done.v1";

const starts = LENGTHS.map((n, i) => ({ id: START, label: `${n} min`, ...(i ? {} : { icon: "clock" }), input: { minutes: n }, done: `${n}-minute timer started` }));
const hold = (r: Row) => (r.leftMs === undefined ? { id: CHANGE, label: "Pause", icon: "pause", input: { id: r.id, do: "pause" } } : { id: CHANGE, label: "Resume", icon: "play", input: { id: r.id, do: "resume" } });
const longer = (r: Row) => ({ id: CHANGE, label: "Add a minute", icon: "plus", input: { id: r.id, do: "add", minutes: 1 } });
const stop = (r: Row) => ({ id: REMOVE, label: "Stop", icon: "stop", input: { id: r.id }, done: "Timer stopped" });
/** "3:05", "1:02:05", as Mini counts it up from `WidgetItem.since`. */
function passed(ms: number): string {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), two = (n: number) => String(n).padStart(2, "0"), m = Math.floor(s / 60) % 60;
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export function timersWidget(all: readonly Row[], came: readonly Came[] = [], watch: Watch | null = null, now = Date.now()) {
  const timers = all.filter((r) => r.timer).sort((a, b) => Number(a.leftMs !== undefined) - Number(b.leftMs !== undefined) || byTime(a, b)), rang = came.filter((c) => c.timer).sort((a, b) => b.at - a.at);
  const counts = watch?.on ? watch : null, running = timers.filter((r) => r.nextAt !== null), first = running[0]?.nextAt ?? null, n = timers.length + (counts ? 1 : 0);
  const add = { id: START, label: "Add a timer", field: "name", minutes: "minutes", placeholder: "Pasta 9 min", done: "Timer started" };
  const base = { title: "Timers", updatedAt: now, private: true as const, add };
  if (!n && !rang.length) {
    return { ...base, kind: "empty" as const, actions: starts, empty: { text: "No timer is running.", icon: "clock", action: { id: WATCH, label: "Start the stopwatch", input: { do: "start" }, done: "Stopwatch started" } }, glance: { text: "No timers", icon: "clock" } };
  }
  const left = first === null ? "" : `${untilSaid(first - now)} left`;
  const glance = { text: rang.length && !running.length ? "Time is up" : left || (counts ? "Stopwatch" : "Paused"), icon: "clock" };
  const ends = first === null ? {} : { endsAt: Math.round(first) };
  const only = n === 1 && !rang.length ? timers[0] : undefined;
  if (only) {
    const ms = only.leftMs ?? (only.nextAt ?? now) - now, max = Math.max(1, only.timer ?? 1, Math.ceil(ms / MIN)), says = `${untilSaid(ms)} left`;
    return {
      ...base, kind: "progress" as const, subtitle: only.leftMs === undefined ? says : `Paused, ${says}`, caption: nameOf(only.text), progress: { value: Math.min(max, Math.max(0, max - Math.ceil(ms / MIN))), max, label: says },
      actions: [hold(only), longer(only), stop(only)], ...ends, glance,
    };
  }
  const items = [
    ...rang.map((c) => ({
      id: c.id, title: nameOf(c.text), subtitle: "Time is up", time: c.at, icon: "bell", tint: "accent" as const, private: true as const,
      action: { id: DONE, label: "Done", icon: "check", input: { id: c.id }, done: "Done" }, more: [{ id: CHANGE, label: "Start again", icon: "refresh", input: { id: c.id, do: "again" }, done: "Started again" }],
    })),
    ...timers.map((r) => ({
      id: r.id, title: nameOf(r.text), icon: "clock", private: true as const,
      ...(r.nextAt === null ? { badge: `${untilSaid(r.leftMs ?? 0)} left`, subtitle: "Paused" } : { badge: untilSaid(r.nextAt - now), endsAt: Math.round(r.nextAt), time: r.nextAt }),
      action: hold(r), more: [longer(r), stop(r)],
    })),
    ...(counts ? [{
      id: "stopwatch", title: "Stopwatch", icon: "clock", private: false as const, badge: passed(watched(counts, now)), ...(counts.from === null ? { subtitle: "Paused" } : { since: Math.max(1, Math.round(now - watched(counts, now))), ...(counts.laps.length ? { subtitle: `${counts.laps.length} ${counts.laps.length === 1 ? "lap" : "laps"}` } : {}) }),
      action: counts.from === null ? { id: WATCH, label: "Resume", icon: "play", input: { do: "start" } } : { id: WATCH, label: "Pause", icon: "pause", input: { do: "pause" } },
      more: [...(counts.from === null ? [] : [{ id: WATCH, label: "Lap", icon: "plus", input: { do: "lap" }, done: "Lap kept" }]), { id: WATCH, label: "Stop", icon: "stop", input: { do: "stop" }, done: "Stopwatch stopped" }],
    }] : []),
  ];
  // With several running the rows need the room: the box starts one more ("5", "Pasta 9 min").
  return { ...base, kind: "list" as const, value: items.length, subtitle: items.length === 1 ? "timer" : "timers", items, ...(n < 2 ? { actions: starts } : {}), ...ends, glance };
}
