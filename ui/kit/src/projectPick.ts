// "Add to project…" for any app that lists things (Labs: Projects, core setting `labs.projects`; docs/design/projects.md, "From inside
// an app"). The app names its own things by the ids their sidebar rows have, and Mini opens its own picker over it. The app hears only
// whether it may offer this (`labs.projects.pick {on}`), never a project's name or what the person chose.
//
//   watchProjectPick(mini);                       // in main.tsx, before mini.ready()
//   const can = useCanAddToProject();             // draw the command only while this is true
//   const problem = addToProject([{ id, title }]); // from the menu row; a sentence to show, or null
//
// The shell keeps the list of apps that may (ui/shell/src/frame/projectPickFrames.ts `MAY_PICK`).
import { CARRY_MARK, CARRY_SAID, isPickId, PICK_ASKED, PICK_LAB, PICK_MAX, type PickItem } from "@mini/types/projectPick";
import { createLabSwitch } from "./labSwitch";

const may = createLabSwitch(PICK_LAB);
/** Listen for the shell. Call before the handshake, so nothing said right after it is missed. */
export const watchProjectPick = may.watch;
/** May this app offer "Add to project…" now? Redraws when it changes. */
export const useCanAddToProject = may.use;
/** For tests. */
export const setCanAddToProject = may.set;

export const ADD_TO_PROJECT = "Add to project…";
export type { PickItem };

const tell = (msg: Record<string, unknown>) => { if (window.parent !== window) window.parent.postMessage({ mini: 1, ...msg }, "*"); };

/** The menu the command was pressed in is still drawn at that moment: Mini's picker takes its place. */
function menuPlace(): { x: number; y: number } | undefined {
  const r = document.querySelector('[role="menu"]')?.getBoundingClientRect();
  return r?.width ? { x: Math.round(r.left), y: Math.round(r.top) } : undefined;
}

/**
 * Ask Mini to add these to a project; nothing is added until the person picks one there. Answers a sentence to show when some
 * could not be asked for, else null.
 */
export function addToProject(items: readonly PickItem[]): string | null {
  const [first] = items;
  if (!may.isOn() || !first) return null;
  if (items.length > PICK_MAX.items) return `Only ${PICK_MAX.items} can be added at a time. Pick fewer, then try again.`;
  const good = items.filter((i) => isPickId(i.id)), left = items.length - good.length, at = menuPlace();
  if (good.length) tell({ type: PICK_ASKED, items: good.map(({ id, title }) => ({ id, title })), ...(at ? { at } : {}) });
  if (!left) return null;
  return items.length === 1 ? `${first.title} can't go in a project, because its path is too long.` : `${left} of ${items.length} ${left === 1 ? "is left out, because its path is" : "are left out, because their paths are"} too long.`;
}

/**
 * Something the person just made goes in the project the window is in, without a picker; Mini says so, with an Undo. Only for an app that shows
 * that project's things alone at that moment, which the shell hears only from Schedule (ui/shell/src/frame/projectPickFrames.ts).
 */
export function putInProjectHere(item: PickItem): void {
  if (may.isOn() && isPickId(item.id)) tell({ type: PICK_ASKED, items: [{ id: item.id, title: item.title }], here: true });
}

/** A drag of these starts: a project in the sidebar may take it. The drag has only a mark; what it stands for goes to Mini alone. */
export function carryToProject(data: DataTransfer | null, items: readonly PickItem[]): void {
  if (!data || !may.isOn() || !items.length || items.length > PICK_MAX.items || !items.every((i) => isPickId(i.id))) return;
  data.setData(CARRY_MARK, "1");
  carrying = true;
  tell({ type: CARRY_SAID, items: items.map(({ id, title }) => ({ id, title })) });
}
let carrying = false;
/** The drag is over, wherever it ended. */
export function endCarry(): void {
  if (!carrying) return;
  carrying = false;
  tell({ type: CARRY_SAID, items: [] });
}
