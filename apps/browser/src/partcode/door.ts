// Open the code for this part (Labs, `labsPartCode`), the part every view needs: whether it is on, whether a tab's page is one it is
// for, and the way in. The rest (./live) loads on the first press.
import { computed } from "@preact/signals";
import { onThisComputer } from "../core/onThisComputer";
import { quietToast } from "../live";
import { settings } from "../state";

export const partCodeOn = computed(() => settings.value.labsPartCode === true);

/** Whether this tab's page is one the person may be building: from this computer, their own, and not private. */
export const mayOpenPartCode = (tab: { url: string; private?: boolean; agent?: unknown } | null | undefined): boolean =>
  !!tab && !tab.private && !tab.agent && onThisComputer(tab.url);

/** The menus offer it. */
export const offersPartCode = (tab: { url: string; private?: boolean; agent?: unknown } | null | undefined): boolean => partCodeOn.value && mayOpenPartCode(tab);

/** Open the code of the part at `at` (page px), or let the person pick one. */
export async function codeOfPart(tabId: string, at?: { x: number; y: number }): Promise<void> {
  const live = await import("./live").catch(() => null);
  if (live) await live.openPartCode(tabId, at); else quietToast("Mini couldn't open that part's code. Try again.");
}
