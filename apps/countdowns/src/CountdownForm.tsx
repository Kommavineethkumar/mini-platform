// Adding is one line, read as it is typed and shown before it is saved. Changing one shows its fields. The options are the same in both.
import { sayDate } from "@mini/sdk/days";
import { BusyButton, Button, Checkbox, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, RollingFigures, TextArea, TimeField, useFieldId } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { NOTE_MAX, TONES, type Fields, type Every, type Row, type Tone } from "./core";
import { fullDate, localDay } from "./days";
import { pastedLines, type Line } from "./pasted";
import { preview } from "./preview";
import { readLine } from "./read";
import type { Given } from "./sent";
import { explain } from "./useCountdowns";

export function ToneDot({ tone }: { tone?: Tone }) {
  return <span class="cd-dot" data-peer-hue={TONES.find((t) => t.id === tone)?.hue} aria-hidden="true" />;
}
/** How it comes round. */
type Round = "" | Every | "year";
const ROUNDS: readonly [Round, string][] = [["", "Once"], ["week", "Every week"], ["month", "Every month"], ["year", "Every year"]];
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function CountdownForm({ row, line: startLine = "", given, day = "", onTyped, onSave, onPasted, onDelete, onSchedule, onClose }: { row?: Row; line?: string; /** A new one whose name and day another app gave: they have a field each, as when one is changed. */ given?: Given; /** The day it is for, when the line does not say another. */ day?: string; /** Whether it holds something that is not saved. */ onTyped?: (on: boolean) => void; onSave: (f: Fields) => Promise<void>; /** A list was pasted into the line, a countdown to a line. */ onPasted?: (lines: Line[]) => void; onDelete?: () => Promise<void>; /** Hands the day to Schedule, as it is in the form. */ onSchedule?: (f: Fields) => Promise<void>; onClose: () => void }) {
  const [line, setLine] = useState(startLine), [name, setName] = useState(row?.name ?? given?.name ?? "");
  const [date, setDate] = useState(row?.date ?? given?.date ?? day), [time, setTime] = useState(row?.time ?? "");
  // What the person set by hand counts more than what the line says.
  const [set, setSet] = useState<{ round?: Round; weekdays?: boolean; up?: boolean }>(row ? { round: row.yearly ? "year" : row.every ?? "", weekdays: !!row.weekdays, up: !!row.up } : given?.yearly ? { round: "year" } : {});
  const [note, setNote] = useState(row?.note ?? ""), [tone, setTone] = useState<Tone | "">(row?.tone ?? ""), [start, setStart] = useState(row?.start ?? "");
  const [swapped, setSwapped] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), errorId = useFieldId("cd-error");
  const today = localDay(Date.now()), apart = !!(row || given), read = useMemo(() => (apart ? null : readLine(line, today)), [apart, line, today]);
  const said = read?.date ? (swapped && read.other ? read.other : read.date) : date;
  const round: Round = set.round ?? (read?.yearly ? "year" : read?.every ?? ""), yearly = round === "year", weekdays = set.weekdays ?? !!read?.weekdays;
  const up = set.up ?? (!!said && (said < today || (said === today && !!read?.up)));
  const fields: Fields = { name: apart ? name : read?.name ?? "", date: apart ? date : said, time: apart ? time : read?.time ?? "", yearly, every: round === "week" || round === "month" ? round : "", weekdays, up: up && !round, note, tone, ...(row || start ? { start: round ? "" : start } : {}) };
  const shown = fields.name ? preview(fields) : "", other = read?.other && !round ? (swapped ? read.date : read.other) : "";

  const typed = [line, name, date, time, set, note, tone, start], holds = JSON.stringify(typed), [first] = useState(holds);
  useEffect(() => { onTyped?.(holds !== first); return () => onTyped?.(false); }, [holds !== first]);

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const save = () => void run(() => onSave(fields));
  // What is missing is said of its own box, which has the keyboard then.
  const form = useRef<HTMLFormElement>(null), missing = !apart || !error ? "" : !name.trim() ? "name" : !date ? "date" : "";
  useEffect(() => { if (error) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [error]);
  function paste(e: ClipboardEvent) {
    // Into words that stand there already it is one of them, and the line takes it as it is.
    const lines = onPasted && !apart && !line.trim() ? pastedLines(e.clipboardData?.getData("text/plain") ?? "", today) : null;
    if (lines) { e.preventDefault(); onPasted?.(lines); }
  }
  const options = <>
    <div class="cd-field"><span id="cd-round" class="cd-label">Comes round</span>
      <ChipGroup labelledBy="cd-round">{ROUNDS.map(([id, label]) => <Chip key={label} pressed={round === id} onClick={() => setSet((s) => ({ ...s, round: id }))}>{label}</Chip>)}</ChipGroup></div>
    <div class="cd-checks">
      <Checkbox checked={weekdays} onChange={(v) => setSet((s) => ({ ...s, weekdays: v }))} label="Count working days only" sub="Monday to Friday" />
      {!round && <Checkbox checked={up} onChange={(v) => setSet((s) => ({ ...s, up: v }))} label="Count up after the day" sub="Otherwise it moves to Passed" />}
    </div>
    {!round && said > today && <DateField label="Started on (optional)" value={start} max={said} onInput={setStart} hint="How far along it is counts from here. Without it, from the day it was added." />}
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
      <form ref={form} class="cd-form" onPaste={paste} onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type !== "checkbox" && !e.isComposing && !e.repeat) { e.preventDefault(); save(); } }}>
        {apart ? <>
          <Field label="Name" value={name} onInput={(v) => { setName(v); setError(""); }} autoFocus invalid={missing === "name"} describedBy={errorId} />
          <div class="cd-two"><DateField label="Day" value={date} onInput={(v) => { setDate(v); setError(""); }} invalid={missing === "date"} describedBy={errorId} /><TimeField label="Time (optional)" value={time} onInput={setTime} /></div>
        </> : <>
          <Field label="What, and which day" value={line} onInput={(v) => { setLine(v); setSwapped(false); setError(""); }} placeholder={`Exam ${sayDate(14, "March")}`} autoFocus invalid={!!error} describedBy={errorId} />
          {(read ? !read.date : !!day) && <DateField label="Day" value={date} onInput={setDate} hint="Pick it here, or write it in the line." />}
        </>}
        <div class="cd-reads" role="status">
          {shown && <>{!apart && <span class="cd-name">{fields.name}</span>}<span><RollingFigures text={shown} /></span></>}
          {!shown && !apart && <span class="muted">{line.trim() ? "" : `A day to come, or one that has been: “Stopped smoking ${sayDate(1, "Jan")}”. A list can be pasted too, one to a line.`}</span>}
        </div>
        {shown && read?.usual && <div><Button size="sm" onClick={() => setSet((s) => ({ ...s, round: yearly ? "" : "year" }))}>{yearly ? "Only this once" : "Every year"}</Button></div>}
        {shown && other && <div><Button size="sm" onClick={() => setSwapped((v) => !v)}>{`Use ${fullDate(other)} instead`}</Button></div>}
        {onSchedule && shown && (!!round || said >= today) && <div class="cd-remind"><Button size="sm" icon="cal" disabled={busy} onClick={() => void run(async () => { await onSchedule(fields); setBusy(false); })}>Add to Schedule</Button><span class="muted">Schedule can remind you of it.</span></div>}
        {row ? options : <Disclosure title="More options"><div class="cd-form">{options}</div></Disclosure>}
        <ErrorNote id={errorId} error={error} />
      </form>
    </Dialog>
  );
}
