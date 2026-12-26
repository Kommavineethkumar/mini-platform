// The evening reminder: one short notice a day, only when something is still left. The person's two settings are what it goes by; how it
// keeps its time is the SDK's (dailyReminder.ts), and what it says is in worker.ts.
import { dailyReminder } from "@mini/sdk/dailyReminder";

export { clock, isClock, type Reminder } from "@mini/sdk/dailyReminder";
const daily = dailyReminder({ app: "dev.mini.habits", action: "habits.remind.v1", entry: "evening", label: "Evening reminder", at: "20:00" });
export const readReminder = daily.read, keepReminder = daily.keep, remind = daily.run;
