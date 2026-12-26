// The pages the person watches in the Browser, for choosing one in a routine's sheet and trying a recipe on one. Asked only
// while the sheet is open; null when the Browser is not here or could not say, and then "any page" is all there is to choose.
import { mini } from "@mini/sdk";
import { type WatchedPage, watchesIn } from "../pageChange";

export const WATCHES_ACTION = "browser.watch.choices.v1";

/** `words`: also what each said when it last had news, to show what a recipe would do with it. */
export async function watchedPages(words = false): Promise<WatchedPage[] | null> {
  try { return watchesIn(await mini.call(WATCHES_ACTION, words ? { words } : {})); } catch { return null; }
}
