// "Compare pages" (Labs, Browser setting `labsComparePages`, off by default; docs/design/compare-pages.md): the way in, for the
// Browser's menu, the command bar and the sidebar's menus. Everything else (reading pages, the table) loads on first use
// (comparePages.ts, ui/ComparePages.tsx), so with the switch off none of it is ever fetched.
import { computed, signal } from "@preact/signals";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { activeTab, dispatch, settings, tabs } from "./state";
import { activate, openToolTab } from "./tabActions";

export const compareOn = computed(() => settings.value.labsComparePages === true);

/** A tab that may be compared: an ordinary web tab of the person's own. Never a private tab or an agent's. */
export const mayCompare = (t: Tab | undefined): t is Tab => !!t && !t.private && !t.agent && !t.peek && !t.snoozedUntil && isWebUrl(t.url);

/** Whether there is anything to compare: two open pages at two addresses. */
export const canCompare = (): boolean => { const urls = new Set<string>(); for (const t of tabs.value.tabs) if (mayCompare(t) && urls.add(t.url).size > 1) return true; return false; };

/** What the page that starts a comparison opens with: the tab the person came from, and the ones they picked in the sidebar. */
export const comparePick = signal<{ from?: string; ids: readonly string[] } | null>(null);

/**
 * "Compare pages". With 2 to 6 tabs named (picked in the sidebar, or a group's), the table opens at once; otherwise the page where
 * the person ticks them, with the likely ones ticked.
 */
export async function openCompare(ids: readonly string[] = []): Promise<void> {
  if (!compareOn.peek()) return;
  const from = activeTab.peek(), named = [...new Set(ids)].filter((id) => mayCompare(tabs.peek().tabs.find((t) => t.id === id)));
  if (named.length >= 2) {
    const flow = await import("./comparePages");
    if (await flow.openComparison(named)) return;
  }
  comparePick.value = { ...(mayCompare(from ?? undefined) && from ? { from: from.id } : {}), ids: named };
  const url = "mini://compare", open = tabs.peek().tabs.find((t) => t.url === url && !t.private && !t.snoozedUntil);
  if (open) await activate(open.id); else await openToolTab(url);
}

/** Name the comparison's tab ("Compare 3 products"). Never a page's own words: other apps read tab titles. */
export async function nameCompareTab(tabId: string, title: string): Promise<void> {
  if (tabs.peek().tabs.find((t) => t.id === tabId)?.title !== title) await dispatch({ type: "update", id: tabId, patch: { title } });
}
