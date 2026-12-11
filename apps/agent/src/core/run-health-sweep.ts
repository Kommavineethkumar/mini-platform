// Run health's host schedule: the Agent's own entry that stamps runs nobody stamped while no Agent window is open.
import { THRESHOLDS } from "./run-health";

/** The Agent's own host schedule entry that repairs missed stamps when no Agent window is open (the shape of `stream.sweep`, core/stream/wake.ts). */
export const HEALTH_SWEEP_EVENT = "health.sweep";
/** A no-op ping: the worker's declared failure alerts fire a disabled schedule entry whose action is this event, so the host runs its own do-not-disturb gate. */
export const HEALTH_ALERT_EVENT = "health.alert";
export const HEALTH_SWEEP_SCHEDULE_ID = "health.sweep";

/** The host entry (the `schedule` capability's `set` arguments). */
export const healthSweepSchedule = (): Record<string, unknown> => ({
  id: HEALTH_SWEEP_SCHEDULE_ID,
  action: "agent.bot.trigger.v1",
  input: { event: HEALTH_SWEEP_EVENT },
  label: "Run health fills in notes it missed",
  enabled: true,
  every: THRESHOLDS.sweepEveryMinutes,
});

type Cap = (op: "list" | "set" | "remove", args: Record<string, unknown>) => Promise<unknown>;

/** Set or remove the entry to match `wanted`; an entry already as wanted is not written again. */
export async function syncHealthSweep(cap: Cap, wanted: boolean): Promise<"set" | "removed" | "kept"> {
  const listed = (await cap("list", {})) as
    | { schedules?: { id?: string; enabled?: boolean; action?: string; input?: { event?: string }; spec?: { kind?: string; minutes?: number } }[] }
    | undefined;
  const have = listed?.schedules?.find((e) => e?.id === HEALTH_SWEEP_SCHEDULE_ID);
  if (!wanted) {
    if (!have) return "kept";
    await cap("remove", { id: HEALTH_SWEEP_SCHEDULE_ID });
    return "removed";
  }
  if (
    have?.enabled && have.action === "agent.bot.trigger.v1" && have.input?.event === HEALTH_SWEEP_EVENT
    && have.spec?.kind === "every" && have.spec.minutes === THRESHOLDS.sweepEveryMinutes
  ) return "kept";
  await cap("set", healthSweepSchedule());
  return "set";
}
