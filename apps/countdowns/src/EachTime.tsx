// Each time something ran, for what counts up and starts again: this one and those before it, as bars beside the longest, and the
// dialog that starts it again. The latest are in sight, and the rest are one press away.
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, IconButton, useFieldId, useKeepFocus } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Row } from "./core";
import { addDays, localDay, plural, shortText } from "./days";
import { lengthOf, RUN_NOTE_MAX, standingOf, type Run } from "./runs";
import { explain } from "./useCountdowns";

/** Times before this one that are in sight before the others are asked for. */
const SHOWN = 5;

export function RunsPart({ row, onRemove }: { row: Row; onRemove: (r: Run, left: Run[]) => void }) {
  const today = localDay(Date.now()), standing = standingOf(row, today), [all, setAll] = useState(false), part = useRef<HTMLElement>(null);
  useKeepFocus(part);
  if (!standing || !row.runs) return null;
  const unit = row.weekdays ? "working day" : "day", most = Math.max(standing.best, standing.now, 1), late = [...row.runs].reverse(), shown = all || late.length <= SHOWN + 1 ? late : late.slice(0, SHOWN);
  const bar = (n: number) => <span class="cd-run-bar" aria-hidden="true"><span style={{ width: `${Math.max(1, Math.round((n / most) * 100))}%` }} /></span>;
  return (
    <section ref={part} aria-labelledby="cd-runs">
      <header class="cd-way-head"><h2 id="cd-runs" class="mini-home-label">Each time</h2><span class="muted num">{`${standing.times} times, ${plural(standing.average, unit)} on average before this`}</span></header>
      <ul class="cd-runs mini-home-list">
        <li class="cd-run" data-now="">
          <span class="cd-run-words"><b>{plural(standing.now, unit)}</b><span class="muted">{`Now, since ${shortText(row.date, today)}`}</span></span>{bar(standing.now)}
          <span class="cd-run-end">{standing.now > standing.best && <span class="cd-longest">Longest</span>}</span>
        </li>
        {shown.map((r) => { const n = lengthOf(r.from, r.to, row.weekdays), when = `${shortText(r.from, today)} to ${shortText(r.to, today)}`; return (
          <li key={`${r.from} ${r.to}`} class="cd-run">
            <span class="cd-run-words"><b>{plural(n, unit)}</b><span class="muted">{when}{r.note && ` · ${r.note}`}</span></span>{bar(n)}
            <span class="cd-run-end">{n === standing.best && standing.best >= standing.now && <span class="cd-longest">Longest</span>}<IconButton icon="x" label={`Take away ${when}`} onClick={() => onRemove(r, (row.runs ?? []).filter((x) => x !== r))} /></span>
          </li>); })}
      </ul>
      {shown.length < late.length && <Button size="sm" kind="ghost" class="cd-more" onClick={() => setAll(true)}>{`Show ${late.length - shown.length} more`}</Button>}
    </section>
  );
}

export function AgainDialog({ row, onAgain, onClose }: { row: Row; onAgain: (on: string, note: string) => Promise<void>; onClose: () => void }) {
  const today = localDay(Date.now()), [on, setOn] = useState(today), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), errorId = useFieldId("cd-again-error");
  const n = on > row.date && on <= today ? lengthOf(row.date, on, row.weekdays) : 0;
  const save = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try { await onAgain(on, note.trim()); } catch (e) { setError(explain(e)); setBusy(false); }
  };
  return (
    <Dialog title="Start again" sub={row.name} width={400} typed={[on, note]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Start again</BusyButton></>}>
      <form class="cd-form" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement && !e.isComposing && !e.repeat) { e.preventDefault(); void save(); } }}>
        <DateField label="Count from" value={on} min={addDays(row.date, 1)} max={today} onInput={(v) => { setOn(v); setError(""); }} />
        <Field label="A word about this time (optional)" value={note} onInput={(v) => setNote(v.slice(0, RUN_NOTE_MAX))} placeholder="Went on holiday" describedBy={errorId} />
        {n > 0 && <p class="muted" role="status">{`The ${plural(n, row.weekdays ? "working day" : "day")} until then stay here, under “Each time”.`}</p>}
        <ErrorNote id={errorId} error={error} />
      </form>
    </Dialog>
  );
}
