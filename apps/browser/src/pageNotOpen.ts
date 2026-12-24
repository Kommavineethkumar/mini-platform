// Whether a tab's address has a page behind it now. When it does not (the site never answered, the page closed on its own, a link or
// site was stopped), a card says why in its place, and nothing on the bar or in Site information may call the connection secure.
import { computed } from "@preact/signals";
import { useMemo } from "preact/hooks";
import { warnedTabs } from "./linkWarn";
import { blockedTabs } from "./orgPolicy";
import { pages } from "./pages";

export const PAGE_NOT_OPEN = "This page isn’t open";

const pageNotOpen = (tabId: string): boolean =>
  !!pages.value[tabId]?.failed || !!blockedTabs.value[tabId] || !!warnedTabs.value[tabId];

/** Draws again only when the answer changes, not at every step of a page's loading. */
export function usePageNotOpen(tabId: string | undefined): boolean {
  return useMemo(() => computed(() => !!tabId && pageNotOpen(tabId)), [tabId]).value;
}
