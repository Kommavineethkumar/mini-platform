// Change the words on your page (Labs, `labsEditWords`), the part every view needs: whether it is on, whether a tab's page is one it is for,
// and the way in. The rest (./live) loads on the first press.
import { computed } from "@preact/signals";
import { quietToast } from "../live";
import { mayOpenPartCode } from "../partcode/door";
import { settings } from "../state";

type Of = Parameters<typeof mayOpenPartCode>[0];
export const pageWordsOn = computed(() => settings.value.labsEditWords === true);
/** The menus offer it: on a page from this computer, the person's own, and not private. */
export const offersPageWords = (tab: Of): boolean => pageWordsOn.value && mayOpenPartCode(tab);

/** Let the person change words on the page, beginning with those at `at` (page px) when there are any. */
export async function wordsOfPage(tabId: string, at?: { x: number; y: number }): Promise<void> {
  const live = await import("./live").catch(() => null);
  if (live) void live.changeWords(tabId, at); else quietToast("Mini couldn't open this page for changes. Try again.");
}
