// "Use what's on this page" (Labs, Browser setting `labsPageOffers`, off by default; docs/design/page-offers.md): the way in, for the
// Browser's menus and the command bar. Reading the page and the panel load on first use (pageOffers.ts, ui/PageOffersDialog.tsx), so
// with the switch off none of it is ever fetched.
import { computed, signal } from "@preact/signals";
import { canTakeTables } from "./pageTables";
import { settings } from "./state";

export const offersOn = computed(() => settings.value.labsPageOffers === true);

/** The tab whose page the panel is about, or null while it is closed. */
export const offersTab = signal<string | null>(null);

/**
 * Whether it is offered: a web page that is open and whose engine answers scripts, as for its tables. Never in a tab an agent is
 * using. A private tab is offered it for copying only (ui/PageOffersDialog.tsx).
 */
export const mayUsePage = (...a: Parameters<typeof canTakeTables>): boolean => offersOn.value && canTakeTables(...a);
