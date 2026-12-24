// Change how it looks (Labs, `labsPageLook`), the part every view needs: whether it is on, whether a tab's page is one it is for, and the way
// in. The rest (./live) loads on the first press.
import { computed } from "@preact/signals";
import { quietToast } from "../live";
import { mayOpenPartCode } from "../partcode/door";
import { settings } from "../state";

type Of = Parameters<typeof mayOpenPartCode>[0];
export const pageLookOn = computed(() => settings.value.labsPageLook === true);
/** The menus offer it: on a page from this computer, the person's own, and not private. */
export const offersPageLook = (tab: Of): boolean => pageLookOn.value && mayOpenPartCode(tab);

/** Let the person change how parts of the page look, beginning with the one at `at` (page px). */
export async function lookOfPage(tabId: string, at?: { x: number; y: number }): Promise<void> {
  const live = await import("./live").catch(() => null);
  if (live) void live.changeLook(tabId, at); else quietToast("Mini couldn't open this page for changes. Try again.");
}
