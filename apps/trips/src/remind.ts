// The morning reminder: one short notice a day, only on the day before a trip, on its days with something on the plan, and when something the
// person has to do before one is due: the day before, on the day, and once more the day after. The person's two settings are what it goes
// by; how it keeps its time is the SDK's (dailyReminder.ts).
import { dailyReminder } from "@mini/sdk/dailyReminder";

export type { Reminder } from "@mini/sdk/dailyReminder";
const daily = dailyReminder({ app: "dev.mini.trips", action: "trips.remind.v1", entry: "morning", label: "Morning reminder", at: "09:00" });
export const readReminder = daily.read, keepReminder = daily.keep, remind = daily.run;
