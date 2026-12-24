// The answer under the header when the search box holds a question about the person's own time (freeAsk.ts): what is open then, each
// open time one press from a new event, and what is planned. Nothing is written from here.
import { useEffect, useState } from "preact/hooks";
import { Button, Chip } from "@mini/kit";
import { answerSaid, askSaid, openSaid, toAdd, type Answer, type FreeAsk } from "./freeAsk";
import { rangeLabel, type Span } from "./model";

/** What is planned then is named up to here; the day itself shows the rest. */
const NAMED = 3;
/** How long the typing rests before the answer is read out. */
const READ_MS = 600;

export function FreeAnswer({ ask, answer, now, hour12, notes, onAdd, onShow }: {
  ask: FreeAsk; answer: Answer; now: number; hour12: boolean;
  /** What could not be looked at, so that an open time is never read as more than it is. */
  notes: readonly string[];
  /** Left out where this person cannot add an event. */
  onAdd: ((span: Span) => void) | undefined; onShow: () => void;
}) {
  const when = askSaid(ask, now, hour12), says = answerSaid(ask, answer);
  const planned = [
    ...answer.taken.slice(0, NAMED).map((e) => `${e.title}, ${rangeLabel(Math.max(e.start, ask.day), e.end, hour12)}`),
    ...(answer.taken.length > NAMED ? [`${answer.taken.length - NAMED} more`] : []),
  ];
  const times = answer.all ? [] : answer.open;
  const [read, setRead] = useState("");
  const line = `${when}. ${says} ${times.map((s) => openSaid(s, ask, hour12)).join(", ")}${planned.length ? ` Planned: ${planned.join("; ")}.` : ""}`;
  useEffect(() => { const t = setTimeout(() => setRead(line), READ_MS); return () => clearTimeout(t); }, [line]);
  const [first] = answer.open;
  const show = <Button size="sm" kind="ghost" onClick={onShow}>Show the day</Button>;
  return (
    <section class="elsewhere free-answer" aria-label="When you are free">
      <p class="sr-only" role="status">{read}</p>
      <p class="free-says"><strong class="free-when">{when}</strong> <span>{says}</span></p>
      {times.map((s) => (onAdd ? <Chip key={s.start} icon="plus" title={`New event, ${rangeLabel(s.start, s.end, hour12)}`} onClick={() => onAdd(toAdd(s, ask))}>{openSaid(s, ask, hour12)}</Chip>
        : <span key={s.start}>{openSaid(s, ask, hour12)}</span>))}
      {answer.all && onAdd && first && <Chip icon="plus" onClick={() => onAdd(toAdd(first, ask))}>Add an event</Chip>}
      {planned.length > 0 ? <div class="free-foot"><p class="free-more">Planned: {planned.join(" · ")}</p>{show}</div> : show}
      {notes.map((n) => <p key={n} class="free-more free-note">{n}</p>)}
    </section>
  );
}
