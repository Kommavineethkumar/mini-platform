// What of the shared list Mini shows teammates as on screen here, and the words for a change to it. They read those under
// "What changed". The words say what was done, never what a chore is called or who else it is about.
import { mini } from "@mini/sdk";

/** The whole shared list, as an item of its own. */
export const LIST = "chores";
let onShow: string | null = null;

export function show(item: { key: string; title: string } | null): void {
  onShow = item?.key ?? null;
  mini.shared?.show(item);
}
/** After a change by hand was saved. Mini puts the words with what is on screen, so a change to a chore that is not is left out. */
export function told(chore: string, onItsPage: string, onTheList: string): void {
  const words = onShow === LIST ? onTheList : onShow === chore ? onItsPage : "";
  if (words) mini.shared?.did?.(words);
}
