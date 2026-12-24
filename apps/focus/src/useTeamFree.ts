// The time the team keeps free of meetings that is offered now (teamFree.ts), by the minute, and whether it was put away for today.
import { useMinute } from "./BlockPlanView";
import { here } from "./FocusTasksView";
import type { PlanRow } from "./focusTogether";
import type { FocusRow } from "./inFocus";
import type { DayEvent } from "./nextEvent";
import { AWAY, isAway, offerOf, putAway, type Offer, type Span } from "./teamFree";
import { useKept } from "./useKept";

export interface TeamFree { kept: readonly Span[]; events: readonly DayEvent[]; last: { began: number; ends: number } | undefined }

/** `on`: no block of the person's own runs, and nothing else asks for one. Without such time today nothing is read and no clock runs. */
export function useTeamFree(on: boolean, free: TeamFree, place: string, more: { rows: readonly FocusRow[]; plans: readonly PlanRow[]; usual: number }): { offer: Offer | undefined; notToday: () => Promise<boolean> } {
  const any = free.kept.length > 0;
  const now = useMinute(any && on), away = useKept(any, here()?.workspace, AWAY);
  // Until it is known that it was not put away, there is nothing to see.
  const offer = any && on && away.value && !isAway(away.value, place, now) ? offerOf({ ...free, ...more, now }) : undefined;
  return { offer, notToday: () => away.change((v) => putAway(v, place, Date.now())) };
}
