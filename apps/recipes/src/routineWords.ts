// What a routine does, in a sentence: when it runs, when it runs next and how the last run went. Pure.
import { saidAt } from "./saidClock";
import { type Routine, type RunRecord, type ScheduleForm, andTimes, formatWhen, scheduleDays } from "./core";
import { calendarWords } from "./calendar";
import { plainCron } from "./cron";
import { afterWords } from "./chainWords";
import { waitWords } from "./when";
import { namesOf } from "./runDid";

const DAY_NAME = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Every Friday at 17:00", "Every weekday at 09:00", "Every 5 minutes". A schedule written by hand that has no such words: "On its own schedule". */
export function scheduleWords(f: ScheduleForm): string {
  const every = Number(f.every);
  switch (f.kind) {
    case "minutes": return every === 1 ? "Every minute" : `Every ${every} minutes`;
    case "hours": return every === 1 ? "Every hour" : `Every ${every} hours`;
    case "daily": return `Every day at ${saidAt(f.at)}`;
    case "weekdays": return `Every weekday at ${saidAt(f.at)}`;
    case "cron": { const as = plainCron(f.cron); return as ? andTimes(scheduleWords(as.form), as.more) : "On its own schedule"; }
    case "event": return "When something happens";
    case "monthly": case "weeks": case "once": return calendarWords(f);
    default: {
      const days = scheduleDays(f);
      if (days.length === 7) return `Every day at ${saidAt(f.at)}`;
      // Monday first, as the day buttons are.
      return `Every ${namesOf([...days.filter((d) => d > 0), ...days.filter((d) => d === 0)].map((d) => DAY_NAME[d] as string))} at ${saidAt(f.at)}`;
    }
  }
}

/** When a routine runs: at its times, when something happens, or both. */
export function startWords(r: Pick<Routine, "schedule" | "triggerOnEvent" | "after" | "when" | "watch" | "record">): string {
  const when = waitWords(r), after = afterWords(r);
  if (after) return r.schedule.kind === "event" ? after : `${scheduleWords(r.schedule)}, and ${after.replace(/^A/, "a")}`;
  if (r.schedule.kind === "event") return when ? `When ${when}` : "Waits for something to happen";
  return when ? `${scheduleWords(r.schedule)}, and when ${when}` : scheduleWords(r.schedule);
}

/** The same after "When:" or "It runs": "every Friday at 17:00". */
export const runsWords = (r: Pick<Routine, "schedule" | "triggerOnEvent" | "after" | "when">): string => { const s = startWords(r); return s.charAt(0).toLowerCase() + s.slice(1); };

/** A time to come as it stands inside a sentence: "today 17:00", "Friday 17:00", "Fri 9 Jan 17:00". */
export function inWords(ms: number, tz: number, now: number, zone?: string): string {
  const said = formatWhen(ms, tz, now, zone);
  if (/^(Today|Tomorrow) /.test(said)) return said.charAt(0).toLowerCase() + said.slice(1);
  // Within the week the day alone says which one, so it is written out.
  const name = /^(\w{3}) (\d{1,2}:\d{2}.*)$/.exec(said);
  const day = name && DAY_NAME.find((d) => d.startsWith(name[1] as string));
  return name && day ? `${day} ${name[2]}` : said;
}

/** How a run went, after "Last run 5 min ago, ". Nothing for one that did not finish: the row's mark says that, in words. */
export function lastRunWords(run: Pick<RunRecord, "status" | "undone" | "stopped">): string {
  if (run.stopped) return "was stopped";
  if (run.undone?.steps.length) return "worked and was undone";
  switch (run.status) {
    case "ok": return "worked";
    case "handoff": return "went to the Agent";
    case "skipped": return "was skipped";
    default: return "";
  }
}
