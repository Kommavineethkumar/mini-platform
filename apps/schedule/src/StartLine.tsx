// While a schedule has no events at all: a few ways to put the first ones on it, where one sentence used to be. The typed line is
// read by typeEvent.ts and only fills in the event form; nothing is saved from here.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Field, Icon } from "@mini/kit";
import type { Draft } from "./form";
import { localeDayFirst } from "./locale";
import type { WeekStart } from "./model";
import { NOTHING_FOUND, opensAs, remindNote, repeatSaid, typedDraft, understood } from "./typeEvent";
import { readTyped } from "./stretch";
import { leading, typedOver, type EventTemplate } from "./templates";

export interface StartLineProps {
  /** The line to type in; left out where the person does not read English, the one language it reads. */
  typed?: { /** Told whether there are words in the line, so that a teammate's first event does not take them away. */ onWords: (some: boolean) => void; base: (now: number) => Draft; names: string[]; now: number; weekStart: WeekStart; hour12: boolean; onOpen: (draft: Draft, exact: boolean) => void;
    /** As in TypeEventLine.tsx. */ templates?: readonly EventTemplate[]; fromTemplate?: (t: EventTemplate, base: Draft) => Draft; onTemplate?: (t: EventTemplate, base: Draft, then: (d: Draft) => Draft) => void };
  onBlocks?: () => void;
  onImport?: () => void;
  /** "Paste a plan" (PastePlan.tsx), which reads English too. */
  onPaste?: (() => void) | undefined;
}

/** The line reads English only (typeEvent.ts). */
export const readsEnglish = (language: string | undefined): boolean => /^en\b/i.test(language ?? "");

function TypedStart({ onWords, base, names, now, weekStart, hour12, onOpen, templates = [], fromTemplate, onTemplate }: NonNullable<StartLineProps["typed"]>) {
  const [line, setText] = useState("");
  const setLine = (text: string) => { setText(text); onWords(text.trim() !== ""); };
  useEffect(() => () => onWords(false), []);
  const named = useMemo(() => (fromTemplate ? leading(templates, line) : null), [templates, line]), words = named ? named.rest : line;
  const read = useMemo(() => readTyped(words, { now, weekStart, names, dayFirst: localeDayFirst(), several: true }), [words, now, weekStart, names]);
  const often = repeatSaid(read, now);
  const open = () => {
    if (!line.trim()) return;
    onWords(false); // the form has them from here
    // The clock may have moved on since the line was last drawn: "in 20 min" counts from the press.
    const at = Date.now(), t = readTyped(words, { now: at, weekStart, names, dayFirst: localeDayFirst(), several: true });
    if (named && onTemplate) onTemplate(named.t, base(at), (d) => typedOver(d, t));
    else onOpen(typedDraft(base(at), t), t.length !== null);
  };
  return (
    <div class="start-typed">
      <Field ariaLabel="Type an event" value={line} onInput={setLine} onEnter={open} icon="edit" width="100%" placeholder="Type an event: lunch with Sam Friday 1pm"
        trailing={line.trim() ? <Button size="sm" kind="primary" onClick={open}>Fill in the event</Button> : undefined} />
      <p class="start-said" role="status">{line.trim() === "" ? "" : named && fromTemplate ? <><Icon name="layers" size={12} /><span>From your template {named.t.name}. {opensAs(typedOver(fromTemplate(named.t, base(now)), read), now, hour12)}</span></> : understood(read)
        ? <><Icon name="check" size={12} /><span>{opensAs(typedDraft(base(now), read), now, hour12)}{often && ` ${often}.`}{remindNote(line) && ` ${remindNote(line)}`}</span></> : <span>{NOTHING_FOUND}</span>}</p>
    </div>
  );
}

export function StartLine({ typed, onBlocks, onImport, onPaste }: StartLineProps) {
  return (
    <section class="start-line" aria-label="Start your schedule">
      {typed && <TypedStart {...typed} />}
      <div class="start-acts">
        {onBlocks && <Button size="sm" icon="cal" onClick={onBlocks}>Block out my week</Button>}
        {onImport && <Button size="sm" kind="ghost" icon="upload" onClick={onImport}>Import a calendar file</Button>}
        {onPaste && <Button size="sm" kind="ghost" icon="list" onClick={onPaste}>Paste a plan</Button>}
      </div>
    </section>
  );
}
