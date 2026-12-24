// "Add from this page…" (docs/design/page-offers.md): the way in, for the Browser's menus and the command bar. One row for all a page
// can give: its dates and a booking for everyone, and the rest (events, people, recipes, bills) with the Labs switch `labsPageOffers`,
// off by default. Reading the page and the panel load on first use (pageAdd.ts, ui/PageOffersDialog.tsx).
import { computed, signal } from "@preact/signals";
import { quietToast } from "./live";
import type { PageRead } from "./pageAdd";
import type { Here } from "./pageOffers";
import { canTakeBooking, canTakeDates } from "./pageDates";
import { canTakeTables } from "./pageTables";
import { settings } from "./state";

export const offersOn = computed(() => settings.value.labsPageOffers === true);

/** The tab whose page the panel is about, or null while it is closed. */
export const offersTab = signal<string | null>(null);
/** What was read before the panel opened, and which apps are here: the list comes up at once, and the page is not read twice. */
export const handed: { list?: { read: PageRead & { state: "ready" }; here: Here } } = {};

/** Whether the Labs kinds are offered: as for a page's tables. A private tab is offered them for copying only. */
export const mayUsePage = (...a: Parameters<typeof canTakeTables>): boolean => offersOn.value && canTakeTables(...a);
/**
 * Whether the row is there: something here can take something from this page. Never in a tab an agent is using. The page itself is read
 * on the press and not before, so the row can't say yet what it holds.
 */
export const mayAdd = (...a: Parameters<typeof canTakeTables>): boolean => mayUsePage(...a) || canTakeDates(...a) || canTakeBooking(...a);

/** The press: read the page, and go to the one form or to the list. */
export async function addFromPage(tabId: string): Promise<void> {
  try { await (await import("./pageAdd")).addFromPage(tabId); }
  catch { quietToast("Mini couldn’t read this page. Try again in a moment."); }
}
