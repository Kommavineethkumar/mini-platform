// "Show my work in every workspace" in the command bar: goes to Home and puts "Your work across workspaces" there, also when it was off or
// hidden. Spread into frame/commands.ts.
import { acrossDay, acrossUnread, readAcross } from "../state/acrossDayStore";
import { shellIo } from "../state/fifteenStore";
import { bringPartBack } from "../state/homeArrangeStore";
import { labById, setLab } from "../state/labs";
import { labAcrossDay } from "../state/labSignals";
import { currentProject, leaveProject } from "../state/projectsStore";
import { contexts, failToast, goHome, isRuntimeWindow, paletteOpen, toast } from "../state/store";
import { orderedWorkspaces } from "../state/workspaceStepModel";

/** Off is where it was before: its switch in Settings. */
async function turn(on: boolean): Promise<void> {
  const lab = labById("acrossday");
  if (lab) await setLab(lab, on, shellIo.saveCore);
}

export async function showWorkEverywhere(): Promise<void> {
  paletteOpen.value = false;
  goHome();
  if (currentProject.peek()) leaveProject();
  bringPartBack("across");
  const wasOff = !labAcrossDay.peek();
  try { if (wasOff) await turn(true); } catch (e) { failToast(e, { lead: "Could not turn it on. " }); return; }
  await readAcross(0);
  // What did not answer may hold something: only a whole read says that there is nothing.
  const nothing = acrossDay.peek() ? "" : acrossUnread.peek() || "Nothing of yours waits in another workspace right now.";
  if (!wasOff && !nothing) return;
  toast([wasOff ? "Home now shows your work in every workspace." : "", nothing].filter(Boolean).join(" "),
    { icon: "check", ...(wasOff ? { action: "Turn off", onAction: () => { void turn(false).catch((e) => failToast(e, { lead: "Could not turn it off. " })); } } : {}) });
}

export const HOME_ACROSS_COMMANDS: Record<string, () => void> = { "home.across": () => void showWorkEverywhere() };

export const HOME_ACROSS_PALETTE_COMMANDS = [
  { name: "home.across", title: "Show my work in every workspace", sub: "On Home: today's events, what waits on you, your tasks and dates from your own apps", icon: "layers",
    available: () => !isRuntimeWindow && orderedWorkspaces(contexts.value).length > 1,
    keywords: ["all workspaces", "across workspaces", "everywhere", "my work", "my tasks", "my day", "today", "agenda", "due", "waiting on me", "home"] },
];
