// "Type an event" (Labs, typeEvent.ts): the line New event opens first. It shows what it understood while a person types and
// hands a filled draft to the ordinary event form. Nothing is written from here.
import { useMemo, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, Pill } from "@mini/kit";
import type { Draft } from "./form";
import { localeDayFirst } from "./locale";
import type { WeekStart } from "./model";
import { NOTHING_FOUND, chipsOf, opensAs, typedDraft, understood } from "./typeEvent";
import { readTyped } from "./stretch";
import { leading, typedOver, type EventTemplate } from "./templates";

export interface TypeEventProps {
  /** The draft a plain New event would open with: what the line leaves out comes from it. */
  base: (now: number) => Draft;
  names: string[];
  now: number;
  weekStart: WeekStart;
  hour12: boolean;
  /** The draft as the form will show it, when it starts out with other times ("End a little early"). */
  asOpened: (draft: Draft, exact: boolean) => Draft;
  /** Opens the form. `exact`: the line said how long the event is, or when it ends. `plain`: the draft with nothing typed. */
  onOpen: (draft: Draft, exact: boolean, plain: Draft) => void;
  onClose: () => void;
  /** The person's templates: a line that begins with the name of one is filled in from it, with the rest of the line over it. */
  templates?: readonly EventTemplate[];
  fromTemplate?: (t: EventTemplate, base: Draft) => Draft;
  onTemplate?: (t: EventTemplate, base: Draft, then: (d: Draft) => Draft) => void;
}

export function TypeEventLine({ base, names, now, weekStart, hour12, asOpened, onOpen, onClose, templates = [], fromTemplate, onTemplate }: TypeEventProps) {
  const [line, setLine] = useState("");
  const named = useMemo(() => (fromTemplate ? leading(templates, line) : null), [templates, line]), read = named ? named.rest : line;
  const typed = useMemo(() => readTyped(read, { now, weekStart, names, dayFirst: localeDayFirst(), several: true }), [read, now, weekStart, names]);
  const draft = named && fromTemplate ? typedOver(fromTemplate(named.t, base(now)), typed) : asOpened(typedDraft(base(now), typed), typed.length !== null);
  const chips = chipsOf(typed, now, hour12);
  const open = () => {
    // The clock may have moved on since the line was last drawn: "in 20 min" counts from the press.
    const at = Date.now();
    const t = readTyped(read, { now: at, weekStart, names, dayFirst: localeDayFirst(), several: true });
    const plain = base(at);
    if (named && onTemplate) { onTemplate(named.t, plain, (d) => typedOver(d, t)); return; }
    onOpen(typedDraft(plain, t), t.length !== null, plain);
  };
  return (
    <Dialog title="New event" width={480} onClose={onClose} footer={<>
      <span class="grow" />
      <Button onClick={onClose}>Cancel</Button>
      <Button kind="primary" onClick={open}>{line.trim() ? "Open the filled form" : "Open the form"}</Button>
    </>}>
      <div class="type-line">
        <Field label="Type an event" value={line} onInput={setLine} onEnter={open} placeholder="Design review Tue 3pm 45 min"
          hint="In English: a day, a time or “all day”, how long, “with” someone on this schedule, “every weekday”. Nothing is saved until you save the form." />
        {chips.length > 0 && <ul class="type-chips" aria-label="Understood">
          {chips.map((c, i) => <li key={i}><Pill icon={c.icon}>{c.text}</Pill></li>)}
        </ul>}
        <div class="type-said" role="status">
          {named ? <p><Icon name="layers" size={12} /><span>From your template <strong>{named.t.name}</strong>. {opensAs(draft, now, hour12)}</span></p> : line.trim() !== "" && (understood(typed)
            ? <p>{opensAs(draft, now, hour12)} {typed.title ? <>Title: <strong>{typed.title}</strong></> : "It has no title yet."}</p>
            : <p>{NOTHING_FOUND}</p>)}
          {typed.notes.map((n) => <p key={n}><Icon name="info" size={12} /><span>{n}</span></p>)}
        </div>
      </div>
    </Dialog>
  );
}
