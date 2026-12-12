// Settings, Privacy and data: the layout history Half-remembered keeps (labs.recall). Shown only while the lab is on.
import { useState } from "preact/hooks";
import { Button, Toggle } from "@mini/kit";
import { labRecall } from "../../state/labs";
import { RECALL_DAYS } from "../../state/layoutRecall";
import { forgetLayoutHistory, keepRecallTitles, layoutRecall, recallRecord, recallTitlesOn, setKeepRecallTitles, titledLayouts } from "../../state/layoutRecallStore";
import { ConfirmDialog } from "../common/ui";
import { Setting, SettingGroup } from "./SettingsUi";

export function RecallSection() {
  const [confirm, setConfirm] = useState(false);
  if (!labRecall.value) return null;
  const r = recallRecord(); // loads the record the first time
  const n = r.entries.length;
  void layoutRecall.value; // re-render when the record changes
  keepRecallTitles(); // reads the choice the first time
  const titlesOn = recallTitlesOn.value;
  const titled = titledLayouts(r);
  return (
    <SettingGroup id="layout-history" title="Layout history" sub={`Half-remembered keeps which apps were open and how they were split, on this computer, for ${RECALL_DAYS} days.`}>
      <Setting id="forget-layout-history" title="Forget layout history"
        sub={n === 0 ? "Nothing is kept yet." : `${n} ${n === 1 ? "layout" : "layouts"} kept.`}
        help={`No page text or private views are kept: only the apps, their places and the time${titlesOn ? ", and titles while Keep titles too is on" : ""}. Forgetting can't be undone. To forget one layout, press Forget on it in Layouts I had. To forget one file, site or note, press Forget on it in the sketch. In the palette, Forget (or Shift+Delete) does the same on a found layout or thing. Delete browsing data, above, also takes the sites and page titles kept in that range out of these layouts.`}
        control={<Button kind="danger" disabled={n === 0} onClick={() => setConfirm(true)}>Forget layout history</Button>} />
      <Setting id="layout-history-titles" title="Keep titles too"
        sub={titlesOn ? (titled ? `Titles kept for ${titled} ${titled === 1 ? "layout" : "layouts"}.` : "Titles are kept from the next layout.") : "Off. Only apps, places and times are kept."}
        help="Lets you find “the Atlas notes” by the title its pane showed. Titles stay on this computer and go with Forget layout history. Never for private views, the Vault, or mail, sign-in, bank and health pages. Turning this off takes out the titles already kept."
        control={<Toggle label="Keep titles too" on={titlesOn} onChange={(v) => setKeepRecallTitles(v)} />} />
      {confirm && (
        <ConfirmDialog title="Forget layout history?" sub="Search will no longer find layouts you had." confirm="Forget" danger
          onConfirm={() => { forgetLayoutHistory(); setConfirm(false); }} onClose={() => setConfirm(false)}>
          <div style={{ fontSize: "var(--fs-body)", lineHeight: 1.5 }}>Every recorded layout on this computer is deleted. This can't be undone. Saved layouts and rooms are not touched.</div>
        </ConfirmDialog>
      )}
    </SettingGroup>
  );
}
