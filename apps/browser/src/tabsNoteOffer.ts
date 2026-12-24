// "Save your open tabs in a note every week?" after "Bookmark all tabs": offered once (@mini/sdk/recipe-offer), as a line over the
// page (ui/TabsNoteOffer.tsx). It opens Recipes with "Save my open tabs in a note" as a routine to look over; no tab, title or
// address goes along, and nothing is saved until the person saves it there.
import { signal } from "@preact/signals";
import { openRoutine, offerUsed, takeOffer, type RecipeOfferHost } from "@mini/sdk/recipe-offer";
import { mini } from "./mini";
import { tabs } from "./state";

export const TABS_NOTE_PLACE = "browser.bookmarkAll";
/** Fridays at 17:00: the recipe itself names no time. */
const WHEN = { kind: "days", days: [5], at: "17:00" };
const host = mini as unknown as RecipeOfferHost;

/** While it shows: where the person was. It goes when they go on to another tab or workspace. */
export const tabsNoteOffer = signal<{ tabId: string | null; workspace: string | undefined } | null>(null);

export async function offerTabsNote(): Promise<void> {
  const workspace = mini.context?.workspace;
  if (await takeOffer(host, TABS_NOTE_PLACE, "", ["dev.mini.notes"])) tabsNoteOffer.value = { tabId: tabs.peek().activeId, workspace };
}
export function setUpTabsNote(): void {
  tabsNoteOffer.value = null;
  void offerUsed(host, TABS_NOTE_PLACE);
  openRoutine(host, { recipeId: "tabs-to-note", schedule: WHEN });
}
