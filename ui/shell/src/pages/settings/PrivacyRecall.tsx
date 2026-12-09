// Settings, Privacy and data: the layout history Half-remembered keeps (labs.recall). Shown only while the lab is on.
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { labRecall } from "../../state/labs";
import { RECALL_DAYS } from "../../state/layoutRecall";
import { forgetLayoutHistory, layoutRecall, recallRecord } from "../../state/layoutRecallStore";
import { ConfirmDialog } from "../common/ui";
import { Setting, SettingGroup } from "./SettingsUi";

export function RecallSection() {
  const [confirm, setConfirm] = useState(false);
  if (!labRecall.value) return null;
  const n = recallRecord().entries.length; // loads the record the first time
  void layoutRecall.value; // re-render when the record changes
  return (
    <SettingGroup id="layout-history" title="Layout history" sub={`Half-remembered keeps which apps were open and how they were split, on this computer, for ${RECALL_DAYS} days.`}>
      <Setting id="forget-layout-history" title="Forget layout history"
        sub={n === 0 ? "Nothing is kept yet." : `${n} ${n === 1 ? "layout" : "layouts"} kept.`}
        help="No page text, page titles or private views are kept: only the apps, their places and the time. Forgetting can't be undone."
        control={<Button kind="danger" disabled={n === 0} onClick={() => setConfirm(true)}>Forget layout history</Button>} />
      {confirm && (
        <ConfirmDialog title="Forget layout history?" sub="Search will no longer find layouts you had." confirm="Forget" danger
          onConfirm={() => { forgetLayoutHistory(); setConfirm(false); }} onClose={() => setConfirm(false)}>
          <div style={{ fontSize: "var(--fs-body)", lineHeight: 1.5 }}>Every recorded layout on this computer is deleted. This can't be undone. Saved layouts and rooms are not touched.</div>
        </ConfirmDialog>
      )}
    </SettingGroup>
  );
}
