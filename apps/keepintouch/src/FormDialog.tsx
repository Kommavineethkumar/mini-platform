// The one shape of every form here: what is typed stays when something is wrong, and the reason is said beside it.
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, TextArea, TimeField, useFieldId, textPx } from "@mini/kit";
import { type KeptForm, TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Gift, Note, Promised, Talk } from "./core";
import { addDays, dateText } from "./days";
import { explain } from "./usePeople";

/** A field that appears because the person asked for it takes the keyboard. */
export function Asked({ on = true, children }: { on?: boolean; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null), first = useRef(on);
  useEffect(() => { if (first.current) box.current?.querySelector("input")?.focus(); }, []);
  return <div ref={box}>{children}</div>;
}

/** For a field that is empty when saving says so: the reason under the form is its reason. */
export interface Wrong { invalid: boolean; describedBy: string }
interface FormDialogProps { /** For a form whose words are kept (kit keptForm). */ kept?: KeptForm; title: string; sub?: string; width?: number; save: string; /** What has the keyboard first, when it is not the first box. */ first?: string; /** What the form holds now, for the question before it is lost (the kit's Dialog). */ typed: readonly unknown[]; onSave: () => Promise<void>; onRemove?: () => Promise<void>; onClose: () => void; children: ComponentChildren | ((wrong: Wrong) => ComponentChildren) }
export function FormDialog({ kept, title, sub, width = 400, save, first, typed, onSave, onRemove, onClose, children }: FormDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), errorId = useFieldId("kt-error");
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const submit = () => void run(onSave);
  return (
    <Dialog title={title} sub={sub} width={width} first={first} typed={typed} onClose={onClose} canEscape={() => !document.activeElement?.closest("[data-own-escape]")} footer={<>
      {onRemove && <span class="kt-foot-start"><Button kind="danger" disabled={busy} onClick={() => void run(onRemove)}>Remove</Button></span>}
      <Button onClick={onClose}>Cancel</Button>
      <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={submit}>{save}</BusyButton>
    </>}>
      {/* Enter in any box saves, the number and date boxes too. */}
      <form class="kt-form" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement && !e.isComposing && !e.repeat) { e.preventDefault(); submit(); } }}>
        {kept && <TypedBack kept={kept} />}
        {typeof children === "function" ? children({ invalid: !!error, describedBy: errorId }) : children}
        <ErrorNote id={errorId} error={error} />
      </form>
    </Dialog>
  );
}

interface Entry<T> { /** Which form it is, for what was typed in it when Mini closes. */ form?: string; name: string; today: string; onRemove?: () => Promise<void>; onClose: () => void; onSave: (v: T) => Promise<void> }

export function TalkDialog({ form, name, talk, today, onSave, ...rest }: Entry<{ date: string; note: string }> & { talk?: Talk }) {
  const [date, setDate] = useState(talk?.date ?? addDays(today, -1));
  const [note, setNote] = useState(talk?.note ?? "");
  const kept = useKeptForm(mini, form, "", { date, note }, (v) => { setDate(v.date); setNote(v.note); }, {}, talk ? [] : ["date"]);
  return (
    <FormDialog kept={kept} title={talk ? "Change this talk" : "Talked on another day"} sub={name} save={talk ? "Save changes" : "Save talk"} typed={[date, note]} onSave={() => onSave({ date, note })} {...rest}>
      <DateField label="Day you talked" value={date} max={today} onInput={setDate} width={textPx(170)} />
      <Field label="What was said (optional)" value={note} onInput={setNote} placeholder="The new job starts in March" />
    </FormDialog>
  );
}

/** What was said in the talk that was noted a moment ago. */
export function SaidDialog({ form, name, today, onSave, onClose }: Pick<Entry<{ note: string; date: string }>, "form" | "name" | "today" | "onSave" | "onClose">) {
  const [note, setNote] = useState(""), [date, setDate] = useState(today);
  const kept = useKeptForm(mini, form, "", { note, date }, (v) => { setNote(v.note); setDate(v.date); }, {}, ["date"]);
  return <FormDialog kept={kept} title="What was said" sub={date === today ? name : `${name}, ${dateText(date, today)}`} save="Save" typed={[note]} onSave={() => onSave({ note, date })} onClose={onClose}><Field ariaLabel="What was said" value={note} onInput={setNote} placeholder="The new job starts in March" autoFocus /></FormDialog>;
}

export function NoteDialog({ form, name, note, onSave, today: _today, ...rest }: Entry<string> & { note: Note }) {
  const [text, setText] = useState(note.text);
  const kept = useKeptForm(mini, form, "", { text }, (v) => setText(v.text));
  return <FormDialog kept={kept} title="Change this note" sub={name} save="Save changes" typed={[text]} onSave={() => onSave(text)} {...rest}>{(wrong) => <TextArea label="Worth remembering" {...wrong} invalid={wrong.invalid && !text.trim()} value={text} onInput={setText} rows={4} />}</FormDialog>;
}

export function GiftDialog({ form, name, gift, today, onSave, ...rest }: Entry<{ idea: string; given: string }> & { gift: Gift }) {
  const [idea, setIdea] = useState(gift.idea);
  const [given, setGiven] = useState(gift.given ?? "");
  const kept = useKeptForm(mini, form, "", { idea, given }, (v) => { setIdea(v.idea); setGiven(v.given); });
  return (
    <FormDialog kept={kept} title="Change this gift idea" sub={name} save="Save changes" typed={[idea, given]} onSave={() => onSave({ idea, given })} {...rest}>
      {(wrong) => <>
        <Field label="Gift idea" {...wrong} invalid={wrong.invalid && !idea.trim()} value={idea} onInput={setIdea} />
        <DateField label="Given on (optional)" value={given} max={today} onInput={setGiven} width={textPx(170)} />
      </>}
    </FormDialog>
  );
}

/** A new promise, or one that is there. */
export function PromiseDialog({ form, name, promise, today, onSave, ...rest }: Entry<{ text: string; by: string; done?: string }> & { promise?: Promised }) {
  const [text, setText] = useState(promise?.text ?? "");
  const [by, setBy] = useState(promise?.by ?? "");
  const [done, setDone] = useState(promise?.done ?? "");
  const kept = useKeptForm(mini, form, "", { text, by, done }, (v) => { setText(v.text); setBy(v.by); setDone(v.done); });
  return (
    <FormDialog kept={kept} title={promise ? "Change this promise" : "Add a promise"} sub={name} save={promise ? "Save changes" : "Add promise"} typed={[text, by, done]} onSave={() => onSave({ text, by, ...(promise ? { done } : {}) })} {...rest}>
      {(wrong) => <>
        <Field label="What you promised" {...wrong} invalid={wrong.invalid && !text.trim()} value={text} onInput={setText} placeholder="Send the photos" autoFocus={!promise} />
        <DateField label="For which day (optional)" value={by} onInput={setBy} width={textPx(190)} />
        {promise?.done && <DateField label="Done on (optional)" value={done} max={today} onInput={setDone} width={textPx(190)} />}
      </>}
    </FormDialog>
  );
}

/** How long a planned talk is in Schedule, where it can be changed. */
const TALK_MINUTES = 30;
export function PlanDialog({ name, today, onSave, onClose }: Entry<{ date: string; time: string; minutes: number }>) {
  const [date, setDate] = useState(addDays(today, 1));
  const [time, setTime] = useState("18:00");
  const save = async () => {
    if (!date || !time) throw new Error("Give the day and the time.");
    await onSave({ date, time, minutes: TALK_MINUTES });
  };
  return (
    <FormDialog title="Plan a time to talk" sub={name} save="Add to Schedule" typed={[date, time]} onSave={save} onClose={onClose}>
      <div class="kt-two"><DateField label="Day" value={date} min={today} onInput={setDate} /><TimeField label="Time" value={time} onInput={setTime} /></div>
      <p class="hint">{`Adds “Talk to ${name}” to your Schedule, for ${TALK_MINUTES} minutes. Only you see it.`}</p>
    </FormDialog>
  );
}
