// Kin (labs.kin, ROOMS-SPEC.md 3.8): "Make a stack" on a pulled thread, on the person's own press. The Browser tabs of the
// thread (state/kinStack.ts `kinStackPlan`) go into one new Browser group, which the sidebar shows as a stack; the Browser
// names it after the tab the thread starts from. Only tab ids cross to the Browser, never a title or an address. No room is
// made and no tab leaves its room. A toast offers Undo for ten seconds, which takes the group away only while it still holds
// exactly the tabs this press put in it (the Browser checks), so it never steps back a later change.
//
// Kin round eighty-seven: a group holds only tabs, so the thread's notes and Agent chats (at most two, never private, never
// walled in another Room by Customs) open beside the stack as panes once the Browser has made it (kinBeside.ts
// `openBesideStack`). The same toast's Undo takes the stack apart and, while the columns are still the ones it made, puts
// the layout back as it was, which closes only the panes it opened. Round one hundred and sixty-eight: a pane that was open
// already and was asked to show the note or chat is asked again for the row it showed before (`undoBesideStack`). Round one
// hundred and eighty: "Undo layout change" and the desk's own Undo ask that pane the same way, also once the toast is gone
// (kinBeside.ts `keepPaneBack`), and say the stack stays, since only this toast takes it apart. Round one hundred and
// eighty-three: they now take the stack apart too (`apart`, asked once), the Browser checking the group as for the toast.
import { announce } from "../../state/announce";
import { KIN_STACK_BESIDE, kinStackPlan, type KinStackPlan } from "../../state/kinStack";
import { labCustoms, labKin } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { currentRoom } from "../../state/roomsStore";
import { canPair } from "../../state/pair";
import { entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { maxPanes, toast } from "../../state/store";
import { sidebarCommand } from "./commands";
import { openBesideStack, stackPaneOf, undoBesideStack } from "./kinBeside";

/** The Browser's sidebar actions (apps/browser/src/core/sidebar.ts `KIN_STACK_ACTION`, `KIN_UNSTACK_ACTION`). */
export const KIN_STACK_ACTION = "kin:stack";
export const KIN_UNSTACK_ACTION = "kin:unstack:";
/** How long the toast's Undo stays up. */
export const STACK_UNDO_MS = 10_000;

/** With Customs on, a relative in another Room than this window's (or in any Room from the hallway) is walled off. */
const walledHere = (r: KinRelative): boolean => labCustoms.peek() && !!r.room && r.room.id !== currentRoom.peek()?.id;

/**
 * What "Make a stack" would gather now, or null when it is not offered (the lab is off, or fewer than two tabs). Its notes and
 * chats come along only while one of its tabs is in a Browser pane here and the window has room for a column beside it.
 */
export function stackPlanFor(entry: SbEntry, list: readonly KinRelative[]): KinStackPlan | null {
  if (!labKin.peek()) return null;
  const plan = kinStackPlan(entry, list);
  if (!plan || !stackPaneOf(plan.tabs)) return plan;
  return kinStackPlan(entry, list, { max: Math.min(KIN_STACK_BESIDE, maxPanes.peek() - 1), walled: walledHere, canPane: canPair });
}

/** ["a note", "2 chats"]: what comes along beside a stack, notes first. */
function besideParts(rows: readonly SbEntry[]): string[] {
  const notes = rows.filter((e) => e.kind === "item").length;
  const chats = rows.length - notes;
  const one = (n: number, what: string) => (n === 1 ? `a ${what}` : `${n} ${what}s`);
  return [notes ? one(notes, "note") : "", chats ? one(chats, "chat") : ""].filter(Boolean);
}
/** "a, b and c". */
const listed = (parts: readonly string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? ""));
/** "a note", "2 chats", "a note and a chat". */
export const besideWords = (rows: readonly SbEntry[]): string => listed(besideParts(rows));

/** The button's words: "Stack 4 tabs", or "Stack 3 tabs and a note" ("Stack 3 tabs, a note and a chat") when notes or chats come along. */
export const stackLabel = (p: KinStackPlan) => `Stack ${listed([`${p.tabs.length} tabs`, ...besideParts(p.beside ?? [])])}`;
/** The palette row's title, and how the thread's button's name starts: "Stack 3 tabs from this thread". */
export const kinStackTitle = (p: KinStackPlan): string => `${stackLabel(p)} from this thread`;
/**
 * Round two hundred and ninety-seven: the thread's button's name and tooltip, one phrase. It starts with the words the button
 * shows (`stackLabel`), so a person who speaks them presses it (WCAG 2.5.3), then says where notes and chats go: "Stack 3
 * tabs and a note from this thread: the tabs in one stack, with a note beside them". It was "Make a stack of 3 tabs from this
 * thread and open a note beside them", with the tooltip "Put 3 Browser tabs from this thread in one stack, with a note beside them".
 */
export const kinStackWords = (p: KinStackPlan): string =>
  `${kinStackTitle(p)}${p.beside?.length ? `: the tabs in one stack, with ${besideWords(p.beside)} beside them` : ""}`;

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
  const { groupId, ids } = made;
  // Round one hundred and eighty-three: one ask to take the stack apart, shared by the toast's Undo and Undo layout change
  // (kinBeside.ts `paneBackFirst`), so whichever comes second does not ask again. Asked through a tab of the stack that is
  // still open; the Browser checks the group itself, so a stack changed since stays.
  let asked: Promise<boolean> | null = null;
  const apart = (): Promise<boolean> | null => {
    if (asked) return null;
    const via = entries.peek().find((e) => e.appId === plan.anchor.appId && ids.includes(e.id)) ?? plan.anchor;
    asked = sidebarCommand(via, "action", { action: `${KIN_UNSTACK_ACTION}${groupId}`, expect: ids }).then((res) => !!res, () => false);
    return asked;
  };
  // Only once the Browser made the stack: its notes and chats beside it, in the stack's pane layout.
  const wanted = plan.beside ?? [];
  const beside = wanted.length ? openBesideStack(plan.tabs, wanted, apart) : null;
  const shown = beside?.rows ?? [];
  const left = plan.left + wanted.length - shown.length;
  const stay = left ? ` ${left} related ${left === 1 ? "stays" : "stay"} where ${left === 1 ? "it is" : "they are"}.` : "";
  const along = shown.length ? `, with ${besideWords(shown)} beside them` : "";
  const words = `Stacked ${made.ids.length} tabs from this thread${along}.${stay}`;
  announce(words);
  // Round two hundred and ninety-four: quiet, since the status line has just said the same words (said once, not twice).
  toast(words, {
    action: "Undo", ttl: STACK_UNDO_MS, icon: "layers", undo: true, quiet: true,
    onAction: () => {
      // The panes first, and only while the columns are still the ones this press made: an Undo never steps back a later change.
      const panes = beside !== null && undoBesideStack(beside);
      const earlier = asked;
      const gone = apart();
      // Undo layout change already asked the Browser to take this stack apart (round one hundred and eighty-three).
      if (!gone) {
        void earlier?.then((res) => {
          if (res) announce("The stack was taken apart already.");
          else if (panes) announce("Panes put back as they were.");
        });
        return;
      }
      void gone.then((res) => {
        if (res) announce(panes ? "The stack was taken apart and the panes put back as they were. Its tabs are loose again." : "The stack was taken apart. Its tabs are loose again.");
        else if (panes) announce("Panes put back as they were.");
      });
    },
  });
  return true;
}
