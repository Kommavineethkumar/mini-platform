// First-week steps that do something at once (state/firstWeek.ts decides which one the command bar suggests): two apps side by
// side, the panes on screen saved, the apps used most pinned. Each is suggested only while pressing it would change something the
// person has not done themselves, and does what the moment of the same name does (frame/momentActions.ts), with its Undo.
import type { UsefulStep, UsefulSteps } from "../state/firstWeek";
import { appSlots, launcher, launcherApps, pinInSight, sidebarAppSet } from "../state/launcher";
import { momentKnown, momentMemory, paneApps } from "../state/moments";
import { savedLayouts } from "../state/savedLayouts";
import { agentApp, maxPanes } from "../state/store";
import { lastTwoApps, runMoment } from "./momentActions";

/** Apps used before "the ones you use most" means something. */
const USED = 3;
/** The apps used lately, as many as the sidebar's row holds. */
const mostUsed = (): string[] => launcher.recent.peek().filter((id) => launcherApps.peek().some((a) => a.id === id)).slice(0, appSlots.peek());

export const USEFUL_STEPS: UsefulSteps = {
  can: () => {
    const done = momentMemory.peek().done;
    const used = mostUsed(), shown = sidebarAppSet.peek().shown.map((a) => a.id);
    return {
      beside: !done.includes("beside") && maxPanes.peek() >= 2 && paneApps.peek().length < 2 && !!lastTwoApps(),
      arrangement: !savedLayouts.peek().length && !done.includes("arrangement") && paneApps.peek().filter((a) => a !== agentApp.peek()?.id).length >= 2,
      pin: launcher.pinned.peek() === null && used.length >= USED && used.some((id) => !shown.includes(id)),
    };
  },
  run: (id: UsefulStep) => {
    if (id === "beside") { const two = lastTwoApps(); if (two) runMoment({ id, apps: two }); }
    else if (id === "arrangement") runMoment({ id, apps: [] });
    else { momentKnown("pin"); pinInSight(mostUsed(), true); }
  },
};
