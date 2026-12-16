// Everyday basics, round two: what the command bar, a shortcut or a menu row asks the Browser view to show. Its own small file so
// the command bar actions (paletteActions.ts) can ask without knowing the view. The view (ui/Main.tsx) draws from these.
import { signal } from "@preact/signals";
import { activeTab, tabs } from "./state";
import { activate, openTab } from "./tabActions";

/** Search tabs is open (ui/TabSearch.tsx). */
export const tabSearchOpen = signal(false);
/** The tab whose page "Watch this page…" is asking about (ui/WatchPageDialog.tsx), or null. */
export const watchAsk = signal<string | null>(null);

/** Tests: start from nothing. */
export function resetQuick(): void { tabSearchOpen.value = false; watchAsk.value = null; }

/**
 * Open one of the Browser's own pages (History, Bookmarks, Site permissions), or go to the tab that already shows it. Opening the
 * tool is not a request to bring a snoozed tab back early, and a private tab's copy is left alone.
 */
export async function openOwnPage(page: "history" | "bookmarks" | "permissions"): Promise<void> {
  const url = `mini://${page}`;
  const existing = tabs.value.tabs.find((t) => t.url === url && !t.private && !t.snoozedUntil);
  if (existing) await activate(existing.id); else await openTab(url, { after: activeTab.peek()?.id });
}
