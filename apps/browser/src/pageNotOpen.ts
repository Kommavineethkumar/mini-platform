// Whether a tab's address has a page behind it now. When it does not (the site never answered, the page closed on its own, a link or
// site was stopped), a card says why in its place, and nothing on the bar or in Site information may call the connection secure.
import { computed } from "@preact/signals";
import { useEffect, useMemo, useState } from "preact/hooks";
import { warnedTabs } from "./linkWarn";
import { blockedTabs } from "./orgPolicy";
import { pages } from "./pages";

export const PAGE_NOT_OPEN = "This page isn’t open";

const pageNotOpen = (tabId: string): boolean =>
  !!pages.value[tabId]?.failed || !!pages.value[tabId]?.stopped || !!blockedTabs.value[tabId] || !!warnedTabs.value[tabId];

/** Draws again only when the answer changes, not at every step of a page's loading. */
export function usePageNotOpen(tabId: string | undefined): boolean {
  return useMemo(() => computed(() => !!tabId && pageNotOpen(tabId)), [tabId]).value;
}

export const PAGE_OPENING = "This page is still opening";

/** Whether the site has yet to answer for the tab's address: until it does, nobody knows what the connection is. */
export function usePageOpening(tabId: string | undefined): boolean {
  return useMemo(() => computed(() => {
    const p = tabId ? pages.value[tabId] : undefined;
    return !!p && (!!p.starting || (p.loading && !!p.unanswered));
  }), [tabId]).value;
}

/** How long a site may take to answer before the Browser says so. */
export const SLOW_MS = 15_000;

/** Whether the tab in front has waited longer than that for a site that has not answered. */
export function usePageSlow(tabId: string | undefined): boolean {
  const since = useMemo(() => computed(() => {
    const p = tabId ? pages.value[tabId] : undefined;
    return p?.loading && p.unanswered && !p.failed && !p.elsewhere ? p.loadStart : undefined;
  }), [tabId]).value;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (since === undefined) return;
    const timer = setTimeout(() => setSlow(true), Math.max(0, since + SLOW_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [tabId, since]);
  return slow && since !== undefined;
}
