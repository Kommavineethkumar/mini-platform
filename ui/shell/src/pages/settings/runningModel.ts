// Settings > Running (AK11): the words and the ordering for services and background tasks. Pure, unit tested; the host decides what is true.
import { runningActions, type RunningList, type RunningRow, type RunningState } from "@mini/types";
import { bytes, clock, sameDay } from "../common/format";

/** "just now", "5 min ago", "Today 14:05", "Yesterday 09:00". */
export function agoText(at: number | null | undefined, now: number): string {
  if (!at) return "Never";
  const s = Math.round((now - at) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (sameDay(at, now)) return `Today ${clock(at)}`;
  if (sameDay(at, now - 86_400_000)) return `Yesterday ${clock(at)}`;
  return `${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${clock(at)}`;
}

/** "in 5 min", "Today 18:00", "Tomorrow 08:30", or "Not scheduled". */
export function nextText(at: number | null | undefined, now: number): string {
  if (!at) return "Not scheduled";
  const s = Math.round((at - now) / 1000);
  if (s <= 30) return "any moment";
  if (s < 3600) return `in ${Math.max(1, Math.round(s / 60))} min`;
  if (sameDay(at, now)) return `Today ${clock(at)}`;
  if (sameDay(at, now + 86_400_000)) return `Tomorrow ${clock(at)}`;
  return `${new Date(at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} ${clock(at)}`;
}

/** "ok" -> "Worked", the result of the last run in plain words. */
export function resultText(r: Pick<RunningRow, "lastStatus" | "lastError" | "lastAt">): string {
  switch (r.lastStatus) {
    case "ok": return "Worked";
    case "pending": return "Waiting for your answer";
    case "denied": return r.lastError ? `Blocked: ${r.lastError}` : "Blocked";
    case "error": return r.lastError ? `Failed: ${r.lastError}` : "Failed";
    default: return r.lastAt ? "Ran" : "Has not run yet";
  }
}

export type PillKind = "ok" | "warn" | "neutral";
export const STATE_LABEL: Record<RunningState, string> = {
  running: "Running now", enabled: "On", paused: "Paused", error: "Failing", off: "Off", blocked: "Blocked", waiting: "Waiting",
};
export function stateKind(s: RunningState): PillKind {
  return s === "enabled" || s === "running" ? "ok" : s === "paused" || s === "error" || s === "blocked" ? "warn" : "neutral";
}

/** The word on a row's pill. A failing row's own error is under Last run, where there is room for it, not in the pill. */
export function pillText(r: Pick<RunningRow, "state" | "stateText" | "pausedBy">): string {
  return r.state === "paused" && r.pausedBy ? r.stateText : STATE_LABEL[r.state];
}

/** When a row runs next. One that failed is still on and will try again, so it says when. */
export function rowNext(r: Pick<RunningRow, "state" | "nextAt">, globalPause: boolean, now: number): string {
  if (globalPause) return "When the pause ends";
  return r.state === "enabled" || r.state === "running" || r.state === "error" ? nextText(r.nextAt, now) : r.state === "waiting" ? "After you unlock Mini" : "Not scheduled";
}

/**
 * The offer to turn on what an app does in the background, shown where the app was just installed and on its own page: until then
 * a service from outside Mini does nothing, and nothing else says so. Undefined when there is nothing to turn on here.
 */
export function turnOnOffer(r: RunningRow | undefined): { text: string; when: string } | undefined {
  if (!r || !runningActions(r, false).enable) return undefined;
  const when = r.triggers.map((t) => t.describe).filter(Boolean).join(" · ");
  return { text: `${r.name} works in the background, and that part is off until you turn it on.`, when: when ? `Runs: ${when}` : "" };
}

/** "2 ms processor, 4 KB memory, 0.3 s" for the last run, and the limits it is held to. */
export function usageText(r: RunningRow): { last: string; limits: string } {
  const u = r.usage;
  const secs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s` : `${ms} ms`);
  return {
    last: r.runs ? `${u.cpuLastMs} ms processor, ${bytes(u.heapBytes)} memory, ${secs(u.timeLastMs)}` : "No runs yet",
    limits: `Each run may use ${u.limits.cpuMs} ms of processor time, ${Math.round(u.limits.memoryBytes / 1048576)} MB of memory and ${secs(u.limits.timeMs)}.`,
  };
}

/** Failing and paused first (they need the person), then running, then on, then off. */
export function sortRows(rows: RunningRow[]): RunningRow[] {
  const rank: Record<RunningState, number> = { error: 0, paused: 1, running: 2, enabled: 3, waiting: 4, blocked: 5, off: 6 };
  return [...rows].sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name));
}

/** The line above the table. */
export function summaryLine(l: RunningList | undefined): string {
  if (!l) return "";
  const n = l.items.length;
  if (!n) return "Nothing here works in the background yet.";
  const on = l.items.filter((r) => r.state === "enabled" || r.state === "running" || r.state === "error").length;
  const stuck = l.items.filter((r) => r.state === "paused" || r.state === "error").length;
  return `${on} of ${n} ${n === 1 ? "is" : "are"} on${stuck ? `, ${stuck} need${stuck === 1 ? "s" : ""} a look` : ""}.`;
}

export function pauseBanner(l: RunningList | undefined, now: number): string | undefined {
  return l?.pausedUntil && l.pausedUntil > now ? `All background work is paused until ${clock(l.pausedUntil)}. Nothing below runs until then, and missed turns are not made up.` : undefined;
}

/** Buttons for a row, as labels in the order shown. */
export function rowButtons(r: RunningRow, globalPause: boolean): { id: "enable" | "disable" | "pause" | "resume" | "run"; label: string }[] {
  const a = runningActions(r, globalPause);
  const out: { id: "enable" | "disable" | "pause" | "resume" | "run"; label: string }[] = [];
  if (a.enable) out.push({ id: "enable", label: "Turn on" });
  if (a.resume) out.push({ id: "resume", label: "Resume" });
  if (a.run) out.push({ id: "run", label: "Run now" });
  if (a.pause) out.push({ id: "pause", label: "Pause" });
  if (a.disable) out.push({ id: "disable", label: "Turn off" });
  return out;
}

/** Why the row is off, for the line under its name. */
export function offNote(r: RunningRow): string | undefined {
  if (r.blocked) return "Your organisation does not allow services from outside Mini.";
  if (r.appOff) return "The app is turned off in the Library.";
  if (!r.enabled && !r.firstParty) return "Does nothing until you turn it on.";
  return undefined;
}
