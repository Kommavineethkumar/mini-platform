// Settings, Privacy and data: the desk tape Rewind the desk and Tape keep (labs.tape). With the lab off it shows only when a film
// from before is still kept on this computer, so it can be deleted.
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { labTape } from "../../state/labs";
import { TAPE_DAYS } from "../../state/deskTape";
import { deskTape, forgetTape, forgetTapeSpan, keptTapeCount, tapeRecord } from "../../state/deskTapeStore";
import { ConfirmDialog } from "../common/ui";
import { Setting, SettingGroup } from "./SettingsUi";

export function TapeSection() {
  const [confirm, setConfirm] = useState(false);
  void deskTape.value; // re-render when the tape changes
  const on = labTape.value;
  const n = on ? tapeRecord().moments.length : keptTapeCount(); // with the lab on this loads the tape the first time
  if (!on && n === 0) return null;
  const dialog = confirm && (
    <ConfirmDialog title="Delete the desk history?" sub={on ? "Rewind the desk will start from now." : "What was kept from before will be deleted."} confirm="Delete" danger
      onConfirm={() => { forgetTape(); setConfirm(false); }} onClose={() => setConfirm(false)}>
      <div style={{ fontSize: "var(--fs-body)", lineHeight: "var(--lh)" }}>Every desk moment on this computer is deleted. This can't be undone.</div>
    </ConfirmDialog>
  );
  if (!on) {
    return (
      <SettingGroup id="desk-tape" title="Desk history" sub={`“Rewind the desk” is off. What was kept before stays on this computer, and goes after ${TAPE_DAYS} days.`}>
        <Setting id="tape-forget" title="Delete the desk history"
          sub={`${n} ${n === 1 ? "moment" : "moments"} kept. Nothing new is added while it is off.`}
          help="Every moment on this computer is deleted. This can't be undone. Saved layouts, rooms and layout history are not touched."
          control={<Button kind="danger" onClick={() => setConfirm(true)}>Delete the desk history</Button>} />
        {dialog}
      </SettingGroup>
    );
  }
  return (
    <SettingGroup id="desk-tape" title="Desk history" sub={`Mini keeps which panes stood where and each page's address, on this computer, for ${TAPE_DAYS} days.`}>
      <Setting id="tape-forget-recent" title="Delete recent moments"
        sub={n === 0 ? "Nothing is kept yet." : `${n} ${n === 1 ? "moment" : "moments"} kept.`}
        help="Private panes, and anything while Mini was locked or Presenting, are kept as blanks. Addresses keep no search or sign-in."
        control={<div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button disabled={n === 0} onClick={() => forgetTapeSpan("hour")}>Delete the last hour</Button>
          <Button disabled={n === 0} onClick={() => forgetTapeSpan("today")}>Delete today</Button>
        </div>} />
      <Setting id="tape-forget" title="Delete the desk history"
        help="Every moment on this computer is deleted. This can't be undone. Saved layouts, rooms and layout history are not touched."
        control={<Button kind="danger" disabled={n === 0} onClick={() => setConfirm(true)}>Delete the desk history</Button>} />
      {dialog}
    </SettingGroup>
  );
}
