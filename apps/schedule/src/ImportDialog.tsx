// What a calendar file would add, shown before anything is written: how many events, where they go, and what is
// left out and why. Importing only ever adds: an event already in the schedule is never overwritten.
import { useState } from "preact/hooks";
import { Button, Dialog, Disclosure } from "@mini/kit";
import { eventsSaid } from "./calendarFile";
import { skippedSaid, type IcsRead, type ImportPlan } from "./ics";

export interface ImportDialogProps {
  fileName: string;
  read: IcsRead;
  plan: ImportPlan;
  /** Kept as Only me events (a shared schedule), or in a schedule that is this person's alone already. */
  onlyMe: boolean;
  /** Writes `plan.add` and closes; it reports what happened itself. */
  onImport: () => Promise<void>;
  onClose: () => void;
}

/** How many skipped events are listed by name. */
const LISTED = 20;

export function ImportDialog({ fileName, read, plan, onlyMe, onImport, onClose }: ImportDialogProps) {
  const [busy, setBusy] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const n = plan.add.length;
  const run = () => {
    if (busy) return;
    setBusy(true);
    void onImport().finally(() => setBusy(false));
  };
  return (
    <Dialog
      title="Import events"
      sub={fileName}
      width={480}
      onClose={() => { if (!busy) onClose(); }}
      footer={n === 0 ? <Button onClick={onClose}>Close</Button> : <>
        <span class="grow" />
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button kind="primary" onClick={run} disabled={busy}>{busy ? "Importing…" : `Import ${eventsSaid(n)}`}</Button>
      </>}
    >
      <div class="import-said">
        <p>{n === 0
          ? read.events.length === 0 && read.skipped.length === 0 ? "This file has no events." : "There is nothing new to add from this file."
          : onlyMe
            ? `${eventsSaid(n)} can be added as Only me events. They stay on this device. To share one, open it and choose Everyone here.`
            : `${eventsSaid(n)} can be added to your schedule on this device.`}</p>
        {plan.same > 0 && <p>{plan.same === 1 ? "1 is" : `${plan.same} are`} already in your schedule and will be left as {plan.same === 1 ? "it is" : "they are"}.</p>}
        {plan.changed.length > 0 && <p>{plan.changed.length === 1 ? "1 is" : `${plan.changed.length} are`} already in your schedule and {plan.changed.length === 1 ? "differs" : "differ"} from the file. Nothing is overwritten: {plan.changed.length === 1 ? "it stays as it is" : "they stay as they are"} here.</p>}
        {read.shortened > 0 && n > 0 && <p>{read.shortened === 1 ? "1 has" : `${read.shortened} have`} a title or notes longer than Schedule keeps, and will be shortened.</p>}
        {read.zoneless > 0 && n > 0 && <p>{read.zoneless === 1 ? "1 is" : `${read.zoneless} are`} in a time zone this file describes but does not name in a way Schedule knows. {read.zoneless === 1 ? "Its times are" : "Their times are"} right, but no time zone is kept: a repeating one keeps its clock time on your device.</p>}
        {read.skipped.length > 0 && <>
          <p>{skippedSaid(read.skipped)}</p>
          <Disclosure title="What was skipped" open={listOpen} onToggle={setListOpen}>
            <ul class="import-skipped">
              {read.skipped.slice(0, LISTED).map((s, i) => <li key={i}><strong>{s.title}</strong>: {s.reason}</li>)}
              {read.skipped.length > LISTED && <li>And {read.skipped.length - LISTED} more.</li>}
            </ul>
          </Disclosure>
        </>}
      </div>
    </Dialog>
  );
}
