// Adding is one line, read as it is typed and shown before it is saved. Changing one shows its fields. The options are the same in both.
import { sayDate } from "@mini/sdk/days";
import { BusyButton, Button, Checkbox, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, RollingFigures, TextArea, TimeField, useFieldId } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { NOTE_MAX, TONES, type Fields, type Row, type Tone } from "./core";
import { fullDate, localDay } from "./days";
import { pastedLines, type Line } from "./pasted";
import { preview } from "./preview";
import { readLine } from "./read";
import { explain } from "./useCountdowns";

export function ToneDot({ tone }: { tone?: Tone }) {
  return <span class="cd-dot" data-peer-hue={TONES.find((t) => t.id === tone)?.hue} aria-hidden="true" />;
}
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function CountdownForm({ row, line: startLine = "", onTyped, onSave, onPasted, onDelete, onSchedule, onClose }: { row?: Row; line?: string; /** Whether it holds something that is not saved. */ onTyped?: (on: boolean) => void; onSave: (f: Fields) => Promise<void>; /** A list was pasted into the line, a countdown to a line. */ onPasted?: (lines: Line[]) => void; onDelete?: () => Promise<void>; /** Hands the day to Schedule, as it is in the form. */ onSchedule?: (f: Fields) => Promise<void>; onClose: () => void }) {
  const [line, setLine] = useState(startLine), [name, setName] = useState(row?.name ?? "");
  const [date, setDate] = useState(row?.date ?? ""), [time, setTime] = useState(row?.time ?? "");
  // What the person set by hand counts more than what the line says.
  const [set, setSet] = useState<Pick<Fields, "yearly" | "weekdays" | "up">>(row ? { yearly: !!row.yearly, weekdays: !!row.weekdays, up: !!row.up } : {});
  const [note, setNote] = useState(row?.note ?? ""), [tone, setTone] = useState<Tone | "">(row?.tone ?? "");
  const [swapped, setSwapped] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), errorId = useFieldId("cd-error");
  const today = localDay(Date.now()), read = useMemo(() => (row ? null : readLine(line, today)), [row, line, today]);
  const said = read?.date ? (swapped && read.other ? read.other : read.date) : date;
  const yearly = set.yearly ?? !!read?.yearly, weekdays = set.weekdays ?? !!read?.weekdays;
  const up = set.up ?? (!!said && (said < today || (said === today && !!read?.up)));
  const fields: Fields = { name: row ? name : read?.name ?? "", date: row ? date : said, time: row ? time : read?.time ?? "", yearly, weekdays, up: up && !yearly, note, tone };
  const shown = fields.name ? preview(fields) : "", other = read?.other && !yearly ? (swapped ? read.date : read.other) : "";

  const typed = [line, name, date, time, set, note, tone], holds = JSON.stringify(typed), [first] = useState(holds);
  useEffect(() => { onTyped?.(holds !== first); return () => onTyped?.(false); }, [holds !== first]);

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const save = () => void run(() => onSave(fields));
  function paste(e: ClipboardEvent) {
    // Into words that stand there already it is one of them, and the line takes it as it is.
    const lines = onPasted && !row && !line.trim() ? pastedLines(e.clipboardData?.getData("text/plain") ?? "", today) : null;
    if (lines) { e.preventDefault(); onPasted?.(lines); }
  }
  const options = <>
    <div class="cd-checks">
      <Checkbox checked={yearly} onChange={(v) => setSet((s) => ({ ...s, yearly: v }))} label="Every year" />
      <Checkbox checked={weekdays} onChange={(v) => setSet((s) => ({ ...s, weekdays: v }))} label="Count working days only" sub="Monday to Friday" />
      {!yearly && <Checkbox checked={up} onChange={(v) => setSet((s) => ({ ...s, up: v }))} label="Count up after the day" sub="Otherwise it moves to Passed" />}
    </div>
    <TextArea label="Note (optional)" rows={2} value={note} onInput={setNote} maxLength={NOTE_MAX} />
    <div class="cd-field"><span id="cd-tone" class="cd-label">Colour</span>
      <ChipGroup labelledBy="cd-tone">
        <Chip pressed={!tone} onClick={() => setTone("")}>None</Chip>
        {TONES.map((t) => <Chip key={t.id} pressed={tone === t.id} lead={<ToneDot tone={t.id} />} onClick={() => setTone(t.id)}>{capital(t.id)}</Chip>)}
      </ChipGroup></div>
  </>;
  return (
    <Dialog title={row ? "Change countdown" : "Add countdown"} width={440} typed={typed} onClose={onClose} footer={<>
      {onDelete && <span class="cd-foot-start"><Button kind="danger" disabled={busy} onClick={() => void run(onDelete)}>Delete</Button></span>}
      <Button onClick={onClose}>Cancel</Button>
      <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>{row ? "Save changes" : "Add"}</BusyButton>
    </>}>
      <form class="cd-form" onPaste={paste} onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type !== "checkbox" && !e.isComposing && !e.repeat) { e.preventDefault(); save(); } }}>
        {row ? <>
          <Field label="Name" value={name} onInput={setName} autoFocus />
          <div class="cd-two"><DateField label="Day" value={date} onInput={setDate} /><TimeField label="Time (optional)" value={time} onInput={setTime} /></div>
        </> : <>
          <Field label="What, and which day" value={line} onInput={(v) => { setLine(v); setSwapped(false); setError(""); }} placeholder={`Exam ${sayDate(14, "March")}`} autoFocus invalid={!!error} describedBy={errorId} />
          {read && !read.date && <DateField label="Day" value={date} onInput={setDate} hint="Pick it here, or write it in the line." />}
        </>}
        <div class="cd-reads" role="status">
          {shown && <>{!row && <span class="cd-name">{fields.name}</span>}<span><RollingFigures text={shown} /></span></>}
          {!shown && !row && <span class="muted">{line.trim() ? "" : `A day to come, or one that has been: “Stopped smoking ${sayDate(1, "Jan")}”. A list can be pasted too, one to a line.`}</span>}
        </div>
        {shown && read?.usual && <div><Button size="sm" onClick={() => setSet((s) => ({ ...s, yearly: !yearly }))}>{yearly ? "Only this once" : "Every year"}</Button></div>}
        {shown && other && <div><Button size="sm" onClick={() => setSwapped((v) => !v)}>{`Use ${fullDate(other)} instead`}</Button></div>}
        {onSchedule && shown && (yearly || said >= today) && <div class="cd-remind"><Button size="sm" icon="cal" disabled={busy} onClick={() => void run(async () => { await onSchedule(fields); setBusy(false); })}>Add to Schedule</Button><span class="muted">Schedule can remind you of it.</span></div>}
        {row ? options : <Disclosure title="More options"><div class="cd-form">{options}</div></Disclosure>}
        <ErrorNote id={errorId} error={error} />
      </form>
    </Dialog>
  );
}
