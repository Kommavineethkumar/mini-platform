// Make a how-to guide (Labs, the Browser's own switch `labsGuide`, off by default): the way in. All that the Browser loads of it while the
// switch is off, or before it is used: the rest (live.ts, the bar, the editor) is fetched the first time.
import { computed, signal } from "@preact/signals";
import { settings } from "../state";

/** The Browser app's own Labs switch (manifest setting `labsGuide`, off by default). */
export const guideOn = computed(() => settings.value.labsGuide === true);
/** A guide was begun in this window: from here on its bar and its editor are drawn. */
export const guideBegun = signal(false);
/** Begin a guide in this tab, or show the one that is being made. */
export const makeGuide = (tabId: string): void => { if (guideOn.peek()) void import("./live").then((m) => { if (m.startGuide(tabId)) guideBegun.value = true; }); };
