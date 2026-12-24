// The morning reminder: one short notice a day, only when tonight's dinner has something for this person (tonight.ts). Their two settings
// are what it goes by; how it keeps its time is the SDK's (dailyReminder.ts).
import { dailyReminder } from "@mini/sdk/dailyReminder";

export { clock, clockNow, isClock, type Reminder } from "@mini/sdk/dailyReminder";
const daily = dailyReminder({ app: "dev.mini.cookbook", action: "cookbook.remind.v1", entry: "morning", label: "Morning reminder", at: "09:00" });
export const readReminder = daily.read, keepReminder = daily.keep, remind = daily.run;
