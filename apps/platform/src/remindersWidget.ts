// The Reminders widget (CONTRACT § 3.7), pure: what comes next, ticked off in place, and a timer in one press. The words are the
// person's own, so every row is private; a glance says only how many there are.
import { daysSaid } from "@mini/types/reminderDays";

export interface Row { id: string; text: string; when: string; nextAt: number | null; every?: string; daily?: string; days?: number[]; repeats?: "month" | "year" }
export const MAX_ROWS = 6;
export const TIMERS = [5, 15, 25] as const;
const OPEN = { app: "core", view: "reminders" } as const;
const clip = (s: string, n: number) => { const c = [...s.replace(/\s+/g, " ").trim()]; return c.length > n ? `${c.slice(0, n - 1).join("").trimEnd()}…` : c.join(""); };
/** A timer with no name is kept as "5-minute timer is up", the words for its end. */
const nameOf = (text: string) => clip(text.replace(/ timer is up$/, " timer"), 80) || "Reminder";

/** The host says "Daily at 09:00"; the time stands beside the row already. */
const repeatsOf = (r: Row) => (r.repeats ? `Every ${r.repeats}` : r.daily ? `Every ${daysSaid(r.days)}` : /^daily\b/i.test(r.when) ? "Every day" : clip(r.when, 60));

const actions = TIMERS.map((n, i) => ({ id: "platform.reminder.set.v1", label: `${n} min`, ...(i ? {} : { icon: "clock" }), input: { text: `${n}-minute timer is up`, inMinutes: n }, done: `${n}-minute timer started` }));

export function remindersWidget(all: readonly Row[], now = Date.now()) {
  const next = [...all].sort((a, b) => (a.nextAt ?? Number.MAX_SAFE_INTEGER) - (b.nextAt ?? Number.MAX_SAFE_INTEGER) || a.text.localeCompare(b.text));
  const n = next.length, base = { title: "Reminders", updatedAt: now, private: true as const, actions, footer: { text: "Open Reminders", open: OPEN } };
  if (!n) return { ...base, kind: "empty" as const, empty: { text: "Nothing to remember. Start a timer, or type “remind me” in search." }, glance: { text: "None", icon: "bell" } };
  return {
    ...base, kind: "list" as const, value: n, subtitle: n === 1 ? "reminder" : "reminders",
    items: next.slice(0, MAX_ROWS).map((r) => {
      const once = r.when === "Once" && r.nextAt !== null;
      return {
        id: r.id, title: nameOf(r.text), ...(once || !r.when ? {} : { subtitle: repeatsOf(r) }), icon: once ? "clock" : "sync", ...(r.nextAt === null ? {} : { time: r.nextAt }), private: true as const, open: OPEN,
        // Ticking one that repeats would end it for good, so only a one-time reminder has the box.
        ...(once ? { action: { id: "platform.reminder.remove.v1", label: "Done", icon: "check", input: { id: r.id }, done: "Done", undo: { id: "platform.reminder.set.v1", input: { id: r.id, text: r.text, at: new Date(r.nextAt!).toISOString() } } } } : {}),
      };
    }),
    glance: { text: `${n} ${n === 1 ? "reminder" : "reminders"}`, icon: "bell" },
  };
}
