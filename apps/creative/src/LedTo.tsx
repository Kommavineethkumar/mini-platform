// What the whole session led to, beside its kind and in the recap's foot: the Board tasks it is on (OnTasks.tsx), its follow-up
// (PlanChips.tsx) and the apps made from it (AppChips.tsx). Each has a chip of its own; with all three that is more than a line under a
// title holds, so they are one, "Led to 3 things", and its list has every one of them.
import { MenuSep } from "@mini/kit";
import { appRows, SessionAppsChip } from "./AppChips";
import type { MadeApp } from "./appsMade";
import { ListChip, OnTasksChip, taskRows, type OnBoard } from "./OnTasks";
import { FollowUpChip, planRows } from "./PlanChips";
import type { Plan } from "./plans";

export interface Led { on: OnBoard | null; plans: readonly Plan[]; openPlan: (p: Plan) => void; apps: readonly MadeApp[]; openApp: (a: MadeApp) => void }

/** `up`: a list opens above it, for the recap's foot. */
export function LedTo({ on, plans, openPlan, apps, openApp, up = false }: Led & { up?: boolean }) {
  if (on && plans.length && apps.length) return (
    <ListChip class="led-to" icon="branch" title="What this session led to" words={`Led to ${on.total + plans.length + apps.length} things`} up={up}
      rows={(pick) => <>{taskRows(on, pick)}<MenuSep />{planRows(plans, openPlan, pick)}<MenuSep />{appRows(apps, openApp, pick)}</>} />
  );
  return <>{on && <OnTasksChip on={on} up={up} />}<FollowUpChip plans={plans} open={openPlan} up={up} /><SessionAppsChip apps={apps} open={openApp} up={up} /></>;
}
