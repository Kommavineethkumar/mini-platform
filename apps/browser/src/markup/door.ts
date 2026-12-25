// Mark up a page (the Browser's own setting `labsMarkup`, on by default): the way in. All that the Browser loads of it while the
// switch is off, or before it is used: the rest (live.ts, the editor) is fetched the first time.
import { computed } from "@preact/signals";
import type { Rect } from "../core/regionLasso";
import { settings } from "../state";

/** The Browser app's own setting (manifest `labsMarkup`), on for everyone since it came out of Labs. */
export const markupOn = computed(() => settings.value.labsMarkup === true);
/** Take a picture of the tab's page and open the editor on it; `part`: only the part selected with "Select part of the page". */
export const markUp = (tabId: string, part?: { rect: Rect; bounds: Rect }): void => { if (markupOn.peek()) void import("./live").then((m) => m.startMarkup(tabId, part)); };
