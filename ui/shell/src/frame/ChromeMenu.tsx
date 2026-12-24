// Chrome on demand (labs.chromeond): a pane's own pace for the band, in its View options menu. One row says the pace; pressing it
// lists the four choices in place. The choice belongs to the pane and is kept on this device (state/chromeOnDemand.ts).
import { useState } from "preact/hooks";
import { MenuItem } from "@mini/kit";
import { labChromeOnDemand } from "../state/labSignals";
import { chromePrefs, setPaneSettle } from "../state/chromeOnDemand";
import { afterFor, choiceWords, SETTLE_CHOICES, settleLabel, type SettleAfter } from "../state/chromeOnDemandModel";
import { itemTitle, toast } from "../state/store";
import type { ViewItem } from "../state/layout";

/** Set a pane's pace and say so once, plainly. */
export function choosePace(item: ViewItem, after: SettleAfter): void {
  setPaneSettle(item.id, after);
  toast(choiceWords(itemTitle(item).app || "This pane", after), { icon: "window" });
}

/** How many rows the item below adds to the menu while closed, so the menu can keep inside its budget (frame/ViewActions.tsx). */
export const chromeMenuRows = (): number => (labChromeOnDemand.value ? 1 : 0);

export function ChromeMenuItems({ item, onClose }: { item: ViewItem; onClose: () => void }) {
  const [pick, setPick] = useState(false);
  if (!labChromeOnDemand.value) return null;
  const now = afterFor(chromePrefs.value, item.id);
  if (!pick) return <MenuItem icon="window" sub={settleLabel(now)} onClick={() => setPick(true)}>Hide the top bar…</MenuItem>;
  return (
    <>
      {SETTLE_CHOICES.map((a) => (
        <MenuItem key={a} icon="window" indent={12} check={a === now} sub={a === 0 ? "The top bar stays for this pane" : "of typing or reading here"} onClick={() => { onClose(); choosePace(item, a); }}>
          {settleLabel(a)}
        </MenuItem>
      ))}
    </>
  );
}
