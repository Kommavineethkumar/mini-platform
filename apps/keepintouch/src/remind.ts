// The morning reminder: one short notice a day, only when there is a date to remember or, on Mondays and only if they want it,
// someone to say hello to. The person's settings are what it goes by; how it keeps its time is the SDK's (dailyReminder.ts).
import { dailyReminder, type Reminder as Daily } from "@mini/sdk/dailyReminder";
import type { WorkerCtx } from "@mini/sdk/worker";

export { isClock } from "@mini/sdk/dailyReminder";
export const APP = "dev.mini.keepintouch";
const daily = dailyReminder({ app: APP, action: "keepintouch.remind.v1", entry: "morning", label: "Morning reminder", at: "09:00" });

export interface Reminder extends Daily { /** On Mondays too: how many people it is time to say hello to. */ hello: boolean }
export const readReminder = (s: Record<string, unknown> | undefined): Reminder => ({ ...daily.read(s), hello: s?.remindHello === true });
export const keepReminder = daily.keep;
/** Runs from the schedule. `say` gives the sentence for a day, or null on a day with nothing to say. */
export const remind = (ctx: WorkerCtx, say: (day: string, hello: boolean) => Promise<string | null>): Promise<{ sent: boolean }> => daily.run(ctx, (day) => say(day, readReminder(ctx.settings).hello));
