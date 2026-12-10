// Kin (labs.kin, ROOMS-SPEC.md 3.8): "Make a stack" on a pulled thread, on the person's own press. The Browser tabs of the
// thread (state/kinStack.ts `kinStackPlan`) go into one new Browser group, which the sidebar shows as a stack; the Browser
// names it after the tab the thread starts from. Only tab ids cross to the Browser, never a title or an address. No room is
// made and no tab leaves its room. A toast offers Undo for ten seconds, which takes the group away only while it still holds
// exactly the tabs this press put in it (the Browser checks), so it never steps back a later change.
import { announce } from "../../state/announce";
import { kinStackPlan, type KinStackPlan } from "../../state/kinStack";
import { labKin } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { toast } from "../../state/store";
import { sidebarCommand } from "./commands";

/** The Browser's sidebar actions (apps/browser/src/core/sidebar.ts `KIN_STACK_ACTION`, `KIN_UNSTACK_ACTION`). */
export const KIN_STACK_ACTION = "kin:stack";
export const KIN_UNSTACK_ACTION = "kin:unstack:";
/** How long the toast's Undo stays up. */
export const STACK_UNDO_MS = 10_000;

/** What "Make a stack" would gather now, or null when it is not offered (the lab is off, or fewer than two tabs). */
export function stackPlanFor(entry: SbEntry, list: readonly KinRelative[]): KinStackPlan | null {
  return labKin.peek() ? kinStackPlan(entry, list) : null;
}

/** The button's words: "Stack 4 tabs". */
export const stackLabel = (p: KinStackPlan) => `Stack ${p.tabs.length} tabs`;

/** The Browser's answer, read strictly: the new group's id and the tab ids it holds. */
function answer(v: unknown): { groupId: string; ids: string[] } | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const ids = Array.isArray(o.ids) ? o.ids.filter((x): x is string => typeof x === "string") : [];
  return typeof o.groupId === "string" && o.groupId && ids.length >= 2 ? { groupId: o.groupId, ids } : null;
}

let busy = false;

/**
 * Put the thread's Browser tabs in one new stack (the person pressed "Stack N tabs"). Resolves true when the Browser made
 * it. A failure is toasted by `sidebarCommand` with the Browser's own words.
 */
export async function makeKinStack(entry: SbEntry, list: readonly KinRelative[]): Promise<boolean> {
  const plan = stackPlanFor(entry, list);
  return plan ? stackTabs(plan) : false;
}

/**
 * Put these Browser tabs in one new stack, named by the Browser after `plan.anchor` (the person pressed a stack button: on a
 * pulled thread, or on a set of loose tabs from one thread). Same toast, Undo and checks either way.
 */
export async function stackTabs(plan: KinStackPlan): Promise<boolean> {
  if (!labKin.peek() || busy || plan.tabs.length < 2) return false;
  busy = true;
  let made: { groupId: string; ids: string[] } | null = null;
  try {
    made = answer(await sidebarCommand(plan.anchor, "action", { action: KIN_STACK_ACTION, with: plan.tabs.slice(1).map((t) => t.id) }));
  } finally { busy = false; }
  if (!made) { announce("No stack was made."); return false; }
  const stay = plan.left ? ` ${plan.left} related ${plan.left === 1 ? "stays" : "stay"} where ${plan.left === 1 ? "it is" : "they are"}.` : "";
  const words = `Stacked ${made.ids.length} tabs from this thread.${stay}`;
  announce(words);
  const { groupId, ids } = made;
  toast(words, {
    action: "Undo", ttl: STACK_UNDO_MS, icon: "layers", undo: true,
    onAction: () => {
      // Asked through a tab of the stack that is still open (the Browser checks the group itself).
      const via = entries.peek().find((e) => e.appId === plan.anchor.appId && ids.includes(e.id)) ?? plan.anchor;
      void sidebarCommand(via, "action", { action: `${KIN_UNSTACK_ACTION}${groupId}`, expect: ids }).then((res) => {
        if (res) announce("The stack was taken apart. Its tabs are loose again.");
      });
    },
  });
  return true;
}
