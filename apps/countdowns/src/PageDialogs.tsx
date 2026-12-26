// What the page of a countdown opens: the choice of its picture, and a step on the way.
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, useFieldId } from "@mini/kit";
import { useState } from "preact/hooks";
import { COVERS, COVER_NAMES, Drawn, usualCover } from "./Cover";
import { TONES, type Cover, type Row, type Step } from "./core";
import { keepPhoto, pickPhoto, usePhoto } from "./photo";
import { explain } from "./useCountdowns";

export interface CoverPick { cover?: Cover; photo?: string }

function useWork(): { busy: boolean; error: string; run: (work: () => Promise<void>) => void } {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  return { busy, error, run: (work) => { if (busy) return; setBusy(true); setError(""); work().catch((e) => { setError(explain(e)); setBusy(false); }); } };
}

export function CoverDialog({ row, onPick, onClose }: { row: Row; onPick: (p: CoverPick) => Promise<void>; onClose: () => void }) {
  const { busy, error, run } = useWork(), errorId = useFieldId("cd-error"), photo = usePhoto(row.photo), now = row.photo ? "" : row.cover ?? usualCover(row);
  return (
    <Dialog title="Change cover" width={520} onClose={onClose} footer={<><span class="cd-foot-start"><BusyButton icon="image" busy={busy} busyLabel="One moment…" onClick={() => pickPhoto((file) => run(async () => onPick({ photo: await keepPhoto(file) })))}>Use a photo…</BusyButton></span><Button onClick={onClose}>Cancel</Button></>}>
      <div class="cd-form" data-peer-hue={TONES.find((t) => t.id === row.tone)?.hue}>
        <div class="cd-covers">
          {COVERS.map((c) => <button key={c} type="button" class="cd-pick" aria-pressed={now === c} disabled={busy} onClick={() => run(() => onPick({ cover: c, photo: "" }))}><Drawn kind={c} /><span>{COVER_NAMES[c]}</span></button>)}
          {photo && <button type="button" class="cd-pick" aria-pressed="true" onClick={onClose}><img class="cd-art" src={photo} alt="" /><span>Your photo</span></button>}
        </div>
        <p class="muted">The drawn ones take the colour of the countdown. A photo stays on this device.</p>
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}

export function StepDialog({ step, last, onSave, onDelete, onClose }: { step?: Step; /** The day it all leads to. */ last?: string; onSave: (s: { text: string; date: string }) => Promise<void>; onDelete?: () => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState(step?.text ?? ""), [date, setDate] = useState(step?.date ?? ""), { busy, error, run } = useWork(), errorId = useFieldId("cd-error");
  const save = () => run(() => onSave({ text: text.trim(), date }));
  return (
    <Dialog title={step ? "Change step" : "Add step"} width={400} typed={[text, date]} onClose={onClose} footer={<>
      {onDelete && <span class="cd-foot-start"><Button kind="danger" disabled={busy} onClick={() => run(onDelete)}>Delete</Button></span>}
      <Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>{step ? "Save changes" : "Add"}</BusyButton></>}>
      <div class="cd-form">
        <Field label="What" value={text} onInput={setText} onEnter={save} placeholder="Send the invitations" autoFocus invalid={!!error && !text.trim()} describedBy={errorId} />
        <DateField label="By which day (optional)" value={date} onInput={setDate} max={last} />
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}
