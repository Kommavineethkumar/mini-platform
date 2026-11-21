// One event, to read or to change. The dialog holds a draft of text fields; the event it would save is worked out
// from that draft on every keystroke, so what is wrong is said next to the field before anything is written.
import { useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, Segmented, TextArea } from "@mini/kit";
import { KIND_ICON, KIND_LABEL } from "./WeekGrid";
import { endsNextDay, eventOf, type Draft } from "./form";
import { KINDS, LIMITS, eventProblem, isJoinLink, rangeLabel, type Person, type ScheduleEvent } from "./model";

export interface EventDialogProps {
  /** "new" for an event that does not exist yet. */
  mode: "new" | "edit";
  initial: Draft;
  /** Who hosts it: the person creating it, or whoever hosts it already. */
  host: Person;
  /** People a typed name may match: teammates here now and people on other events. */
  known: Person[];
  /** Who will be able to see it, in words ("Everyone in Acme · Design" or "Only you, on this device"). */
  audience: string;
  readOnly: boolean;
  hour12: boolean;
  /** Resolves when the event is saved; a rejection is shown in the dialog, which stays open. */
  onSave: (value: ScheduleEvent) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
}

const KIND_ITEMS = KINDS.map((k) => ({ value: k, label: <span class="kind-item"><Icon name={KIND_ICON[k]} size={12} />{KIND_LABEL[k]}</span> }));
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function EventDialog({ mode, initial, host, known, audience, readOnly, hour12, onSave, onDelete, onClose }: EventDialogProps) {
  const [draft, setDraft] = useState(initial);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const patch = (p: Partial<Draft>) => { setDraft((d) => ({ ...d, ...p })); setFailure(null); };

  const value = eventOf(draft, host, known);
  const linkProblem = draft.link.trim() && !isJoinLink(draft.link.trim()) ? "The join link must start with https://" : undefined;
  const problem = value ? eventProblem(value) : "Choose a date, a start and an end time.";
  // A missing title is the state of every new event: say so only once they have tried to save.
  const titleProblem = tried && !draft.title.trim() ? "Give the event a title." : undefined;

  const save = async () => {
    setTried(true);
    if (!value || problem || busy) return;
    setBusy("save");
    try { await onSave(value); onClose(); } catch (e) { setFailure(explain(e)); setBusy(null); }
  };
  const remove = async () => {
    if (!onDelete || busy) return;
    setBusy("delete");
    try { await onDelete(); onClose(); } catch (e) { setFailure(explain(e)); setBusy(null); setConfirming(false); }
  };

  const title = readOnly ? draft.title || "Event" : mode === "new" ? "New event" : "Edit event";
  const when = value ? rangeLabel(value.start, value.end, hour12) : null;

  return (
    <Dialog
      title={title}
      sub={<span class="audience"><Icon name={audience.startsWith("Only") ? "lock" : "users"} size={12} /> {audience}</span>}
      width={520}
      onClose={onClose}
      footer={
        readOnly ? <Button onClick={onClose}>Close</Button> : confirming ? (
          <>
            <span class="confirm">Delete this event for everyone who can see it?</span>
            <Button onClick={() => setConfirming(false)} disabled={busy !== null}>Keep it</Button>
            <Button kind="danger" onClick={() => void remove()} disabled={busy !== null}>{busy === "delete" ? "Deleting…" : "Delete"}</Button>
          </>
        ) : (
          <>
            {onDelete && <Button kind="ghost" icon="trash" onClick={() => setConfirming(true)} disabled={busy !== null}>Delete</Button>}
            <span class="grow" />
            <Button onClick={onClose} disabled={busy !== null}>Cancel</Button>
            <Button kind="primary" onClick={() => void save()} disabled={busy !== null}>{busy === "save" ? "Saving…" : mode === "new" ? "Create event" : "Save"}</Button>
          </>
        )
      }
    >
      <form class="event-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {/* No autofocus attribute: the kit's Dialog already focuses the first field, and browsers refuse the attribute
            inside an app's frame (it is cross-origin to the shell) with a console error. */}
        <Field label="Title" value={draft.title} onInput={(title) => patch({ title })} placeholder="What is it?" error={titleProblem} disabled={readOnly} onEnter={() => void save()} />
        <div class="kind-row">
          <span class="lbl" id="schedule-kind">Kind</span>
          {readOnly
            ? <span class="kind-item"><Icon name={KIND_ICON[draft.kind]} size={12} />{KIND_LABEL[draft.kind]}</span>
            : <Segmented label="Kind" items={KIND_ITEMS} value={draft.kind} onChange={(kind) => patch({ kind })} />}
        </div>
        <div class="when-row">
          <Field label="Date" type="date" value={draft.date} onInput={(date) => patch({ date })} disabled={readOnly} />
          <Field label="Starts" type="time" value={draft.start} onInput={(start) => patch({ start })} disabled={readOnly} />
          <Field label="Ends" type="time" value={draft.end} onInput={(end) => patch({ end })} disabled={readOnly} hint={endsNextDay(draft) ? "The next day" : undefined} />
        </div>
        {when && <p class="when-said" aria-live="polite">{when}</p>}
        <Field label="People" value={draft.people} onInput={(people) => patch({ people })} placeholder="Names, separated by commas" hint={`Hosted by ${host.name}`} disabled={readOnly} />
        <Field label="Join link" value={draft.link} onInput={(link) => patch({ link })} placeholder="https://" icon="link" error={linkProblem} disabled={readOnly} />
        <TextArea label="Notes" value={draft.notes} onInput={(notes) => patch({ notes })} rows={3} maxLength={LIMITS.notes} disabled={readOnly} placeholder="Agenda, what to bring, what to read first" />
        {/* The title and the link have their own messages; anything else the event is refused for is said here. */}
        {tried && problem && !titleProblem && !linkProblem && <ErrorNote error={problem} />}
        {failure && <ErrorNote error={failure} />}
      </form>
    </Dialog>
  );
}
