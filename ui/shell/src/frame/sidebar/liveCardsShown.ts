import { computed } from "@preact/signals";
import { lockedNow, presenting } from "../../state/audience";
import { screenShared } from "../../state/glanceSafeStore";
import { labSiteCards } from "../../state/labSignals";

/** Live cards (Labs: `labs.sitecards`) are on, and only the person can see the screen. */
export const liveCardsShown = computed(() => labSiteCards.value && !lockedNow.value && !presenting.value && !screenShared.value);
