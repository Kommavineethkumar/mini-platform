import { BusyButton, Button, Dialog, ErrorNote, Field, Select, TextArea, TimeField } from "@mini/kit";
import { useState } from "preact/hooks";
import { dateText } from "./days";
import type { Day, Entry } from "./plan";
import { enterSaves, useSaving } from "./parts";

/** Changing one thing on the plan. */
export function ItemForm({ entry, days, today, onSave, onClose }: { entry: Entry; days: readonly Day[]; today: string; onSave: (f: { text: string; time: string; day: string; note: string }) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState(entry.text);
  const [time, setTime] = useState(entry.time ?? "");
  const [day, setDay] = useState(entry.day ?? "");
  const [note, setNote] = useState(entry.note ?? "");
  const { busy, error, errorId, wrong, save } = useSaving(() => onSave({ text, time, day, note }));
  const own = entry.day && !days.some((d) => d.day === entry.day) ? [{ value: entry.day, label: `${dateText(entry.day, today)}, outside the trip` }] : [];
  return (
    <Dialog title="Edit plan item" width={420} typed={[text, time, day, note]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save changes</BusyButton></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is about the boxes inside */}
      <div class="tr-form" onKeyDown={enterSaves(save)}>
        <Field label="What" {...wrong(text)} value={text} onInput={setText} onEnter={save} autoFocus />
        <div class="tr-row">
          {(days.length > 0 || own.length > 0) && <Select label="Day" value={day} onChange={setDay} options={[...own, ...days.map((d) => ({ value: d.day, label: d.title })), { value: "", label: "Ideas, no day" }]} />}
          <TimeField label="Time (optional)" value={time} onInput={setTime} />
        </div>
        <TextArea label="Note (optional)" value={note} onInput={setNote} rows={3} />
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}
