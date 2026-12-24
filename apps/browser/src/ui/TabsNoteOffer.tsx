// The line that offers to save the open tabs in a note every week (../tabsNoteOffer.ts).
import { OfferLine } from "@mini/kit";
import { useEffect } from "preact/hooks";
import { mini } from "../mini";
import { tabs } from "../state";
import { setUpTabsNote, tabsNoteOffer } from "../tabsNoteOffer";

export function TabsNoteOffer() {
  const offer = tabsNoteOffer.value;
  const here = !!offer && offer.tabId === tabs.value.activeId && offer.workspace === mini.context?.workspace;
  useEffect(() => { if (offer && !here) tabsNoteOffer.value = null; }, [offer, here]);
  if (!here) return null;
  return (
    <OfferLine icon="bookmark" onAct={setUpTabsNote} onNotNow={() => { tabsNoteOffer.value = null; }}>
      Save your open tabs in a note every week?
    </OfferLine>
  );
}
