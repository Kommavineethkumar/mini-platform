// Settings, Privacy and data: the desk tape Rewind the desk and Tape keep (labs.tape). Shown only while the lab is on.
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { labTape } from "../../state/labs";
import { TAPE_DAYS } from "../../state/deskTape";
import { deskTape, forgetTape, forgetTapeSpan, tapeRecord } from "../../state/deskTapeStore";
import { ConfirmDialog } from "../common/ui";
import { Setting, SettingGroup } from "./SettingsUi";

export function TapeSection() {
  const [confirm, setConfirm] = useState(false);
  if (!labTape.value) return null;
  const n = tapeRecord().moments.length; // loads the tape the first time
  void deskTape.value; // re-render when the tape changes
  return (
    <SettingGroup id="desk-tape" title="Desk tape" sub={`Tape keeps which panes stood where and each page's address, on this computer, for ${TAPE_DAYS} days.`}>
      <Setting id="tape-forget-recent" title="Forget recent moments"
        sub={n === 0 ? "Nothing is on the tape yet." : `${n} ${n === 1 ? "moment" : "moments"} on the tape.`}
        help="Private panes, and anything while Mini was locked or Presenting, are kept as blanks. Addresses keep no search or sign-in."
        control={<div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button disabled={n === 0} onClick={() => forgetTapeSpan("hour")}>Forget this hour</Button>
          <Button disabled={n === 0} onClick={() => forgetTapeSpan("today")}>Forget today</Button>
        </div>} />
      <Setting id="tape-forget" title="Forget the tape"
        help="Every moment on this computer is deleted. This can't be undone. Saved layouts, rooms and layout history are not touched."
        control={<Button kind="danger" disabled={n === 0} onClick={() => setConfirm(true)}>Forget the tape</Button>} />
      {confirm && (
        <ConfirmDialog title="Forget the tape?" sub="Rewind the desk and Tape will start from now." confirm="Forget" danger
          onConfirm={() => { forgetTape(); setConfirm(false); }} onClose={() => setConfirm(false)}>
          <div style={{ fontSize: "var(--fs-body)", lineHeight: 1.5 }}>Every desk moment on this computer is deleted. This can't be undone.</div>
        </ConfirmDialog>
      )}
    </SettingGroup>
  );
}
