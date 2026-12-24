// The morning reminder: one short notice a day, only when something is due. The person's two settings are what it goes by; how it
// keeps its time is the SDK's (dailyReminder.ts), and what it says is in worker.ts.
import { dailyReminder } from "@mini/sdk/dailyReminder";

export { clock, isClock, type Reminder } from "@mini/sdk/dailyReminder";
export const APP = "dev.mini.bills";
const daily = dailyReminder({ app: APP, action: "bills.remind.v1", entry: "morning", label: "Morning reminder", at: "09:00" });
export const readReminder = daily.read, keepReminder = daily.keep, remind = daily.run;
