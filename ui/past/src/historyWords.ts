// The words of a history: who, what and when, in the order people ask. Pure.
import { whoSays, type Difference, type VersionRow, type Who } from "@mini/sdk/history";
import { localDay, sayDate, WEEKDAYS, MONTHS } from "@mini/sdk/days";

export type AppName = (id: string) => string | undefined;
export const clock = (at: number): string => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at);
/** "Today", "Yesterday", "Monday 21 December". */
export function dayHead(at: number, now: number): string {
  const d = new Date(at), day = localDay(at);
  if (day === localDay(now)) return "Today";
  if (day === localDay(new Date(new Date(now).setDate(new Date(now).getDate() - 1)))) return "Yesterday";
  return sayDate(d.getDate(), MONTHS[d.getMonth()] ?? "", d.getFullYear() === new Date(now).getFullYear() ? undefined : d.getFullYear(), WEEKDAYS[d.getDay()]);
}
export const low = (s: string): string => (/^\p{Lu}\p{Ll}/u.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const joined = (all: string[]): string => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);
const SHOWN = 2;
/** "changed the day and the note", "deleted it", "brought an earlier version back". */
export function did(v: Pick<VersionRow, "how" | "changes">): string {
  const what = v.changes.map((c) => low(c.label)), parts = what.length > SHOWN + 1 ? [...what.slice(0, SHOWN), `${what.length - SHOWN} more`] : what;
  switch (v.how) {
    case "add": return "added it";
    case "delete": return "deleted it";
    case "restore": return "brought it back";
    case "undo": return parts.length ? `undid a change to ${joined(parts)}` : "undid a change";
    case "before": return "As it was before";
    case "outside": return "Changed without a history entry";
    default: return parts.length ? `changed ${joined(parts)}` : "changed it";
  }
}
export const headline = (v: Pick<VersionRow, "how" | "changes" | "who">, appName?: AppName): string => (v.how === "before" || v.how === "outside" ? did(v) : `${whoSays(v.who, appName)} ${did(v)}`);
/** One difference in a line: "3 March → 4 March", "Added: Book the train". */
export function inLine(d: Difference): string {
  if (d.added || d.removed) return [d.added?.length ? `Added: ${d.added.join("; ")}` : "", d.removed?.length ? `Taken out: ${d.removed.join("; ")}` : ""].filter(Boolean).join(". ");
  return d.from === undefined && d.to === undefined ? "Changed" : `${d.from ?? "Nothing"} → ${d.to ?? "nothing"}`;
}
export const whoIcon = (w: Who) => (w.kind === "person" ? "user" as const : w.kind === "assistant" || w.kind === "outside" ? "agent" as const : w.kind === "app" ? "grid" as const : w.kind === "mini" ? "zap" as const : "clock" as const);
export const daysLeft = (until: number, now: number): string => { const n = Math.max(1, Math.ceil((until - now) / 86_400_000)); return `${n} ${n === 1 ? "day" : "days"} left`; };
