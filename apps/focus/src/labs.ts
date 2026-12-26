// Focus's own Labs switches (manifest `settings`), all off by default. Pure; useLab.ts follows them live.

export const FOCUS_TASKS_LAB = "labsFocusTasks";
export const PARK_LAB = "labsParkThought";
export const BEST_HOURS_LAB = "labsBestHours";
export const NEXT_STEP_LAB = "labsNextStep";
export const BLOCK_PLAN_LAB = "labsBlockPlan";
export const PLANNED_LAB = "labsPlannedNext";
export const QUIET_DIAL_LAB = "labsQuietDial";
export const GOAL_LAB = "labsFocusGoal";
export const AWAY_LAB = "labsPulledAway";

/** Whether a switch is on in Focus's settings. Anything but a plain `true` reads as off. */
export function labOn(settings: unknown, key: string): boolean {
  return typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[key] === true;
}
