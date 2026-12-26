// A person has one reminder for a project: the time they picked (useRemind.ts) or the one before its check-in days
// (useCheckinDays.ts). Turning one on turns the other off, and says so.
import { planIn, reminderEntry } from "./checkinDays";
import { whenInside, type Reminder } from "./remind";
import type { CheckinDays } from "./useCheckinDays";
import type { Remind } from "./useRemind";

export interface OneReminder { remind: Remind; days: CheckinDays; /** What the dialog begins with where the project agreed on days: half an hour before. */ start?: Pick<Reminder, "days" | "time">; /** Setting one takes the place of the one before check-in days. */ replaces: boolean }

export function oneReminder(remind: Remind, days: CheckinDays): OneReminder {
  const before = days.reminder === true, { plan, zone, now } = days;
  const entry = plan && reminderEntry(planIn(plan, zone, now), now);
  return {
    replaces: before, ...(entry ? { start: { days: entry.days, time: entry.daily } } : {}),
    remind: { ...remind, offer: remind.offer && !before, set: async when => { await remind.set(when); if (before) await days.remind(false); } },
    days: { ...days, remind: async yes => {
      const failed = await days.remind(yes), was = remind.reminder;
      if (!failed && yes && was) await remind.off(`This takes the place of your reminder ${whenInside(was)}.`).catch(() => {});
      return failed;
    } },
  };
}
