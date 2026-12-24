// Files to come back to (Labs): what the small “Mark…” panel holds. A mark used lately takes one press; else a mark, a few words on what it
// waits for and a day, if there is one. The names of the marks are changed in the same place.
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Field, LinkButton } from "@mini/kit";
import { shortDay } from "../finder/dates";
import { fullDay, readDay, startOf, type Clock } from "./day";
import { MarkShape } from "./MarkShape";
import { MARKS, MAX_NAME, MAX_WORDS, nameOf, type Draft, type MarkId, type Names } from "./model";

/** Days in one press; one that is the same day as another is left out, as Friday is on a Thursday. */
const starts = (clock: Clock): string[] => { const seen = new Set<string | undefined>(); return ["Today", "Tomorrow", "Friday", "Next week"].filter((s) => { const day = readDay(s, clock); return !seen.has(day) && !!seen.add(day); }); };
/** A kept day as it stands in the field. */
const typed = (day: string | undefined, clock: Clock): string => { const at = day ? startOf(day) : undefined; return at === undefined ? "" : shortDay(at, clock); };

export interface MarkFormProps {
  /** What it is about: a name, or "4 items". */
  about: string;
  /** The mark it has now; left out for a new one, and for several files. */
  now?: Draft;
  /** Of several files, how many have a mark that this one takes the place of. */
  replaced: number;
  lately: readonly Draft[];
  names: Names;
  clock: Clock;
  onMark: (draft: Draft) => void;
  onDone?: () => void;
  onNames: (names: Names) => void;
}

export function NamesForm({ names, onSave, onBack }: { names: Names; onSave: (names: Names) => void; onBack?: () => void }) {
  const [text, setText] = useState<Names>(() => Object.fromEntries(MARKS.map((m) => [m.id, nameOf(m.id, names)])));
  const composing = useRef(false), form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => { form.current?.querySelector("input")?.focus({ preventScroll: true }); }, []);
  return <form ref={form} class="flag-form" onSubmit={(e) => { e.preventDefault(); if (!composing.current) onSave(text); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}>
    <h2>Names of the marks</h2>
    <div class="flag-names">{MARKS.map((m) => <label key={m.id}><MarkShape mark={m.id} size={13} /><input class="inp" value={text[m.id] ?? ""} maxLength={MAX_NAME} placeholder={m.name} aria-label={`${m.colour}, now called ${nameOf(m.id, names)}`} onInput={(e) => { const { value } = e.currentTarget; setText((t) => ({ ...t, [m.id]: value })); }} /></label>)}</div>
    <p class="flag-note">Files you marked already take the new name too.</p>
    <div class="flag-foot">{onBack && <LinkButton tone="muted" onClick={onBack}>Back</LinkButton>}<span class="toolbar-grow" /><Button type="submit" kind="primary" size="sm">Save names</Button></div>
  </form>;
}

export function MarkForm({ about, now, replaced, lately, names, clock, onMark, onDone, onNames }: MarkFormProps) {
  const [mark, setMark] = useState<MarkId>(now?.mark ?? lately[0]?.mark ?? MARKS[0].id), [words, setWords] = useState(now?.words ?? ""), [dayText, setDayText] = useState(() => typed(now?.day, clock));
  const [naming, setNaming] = useState(false), [asked, setAsked] = useState(false);
  const form = useRef<HTMLFormElement>(null), composing = useRef(false), id = useId();
  // The day it had stays the very same day while its text is left alone.
  const day = now?.day && dayText === typed(now.day, clock) ? now.day : readDay(dayText, clock), unread = !!dayText.trim() && !day;
  useLayoutEffect(() => { if (!naming) form.current?.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true }); }, [naming]);
  if (naming) return <NamesForm names={names} onSave={(next) => { onNames(next); setNaming(false); }} onBack={() => setNaming(false)} />;
  const send = () => {
    if (composing.current) return;
    if (unread) { setAsked(true); form.current?.querySelector<HTMLInputElement>(".flag-day input")?.focus(); return; }
    onMark({ mark, words, day });
  };
  return <form ref={form} class="flag-form" onSubmit={(e) => { e.preventDefault(); send(); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}>
    <h2>{now ? "Change the mark on " : "Mark "}<bdi>{about}</bdi></h2>
    {!now && lately.length > 0 && <div class="flag-lately" role="group" aria-label="Used lately">
      <span class="flag-cap" aria-hidden="true">Used lately</span>
      {lately.map((d) => <button type="button" key={`${d.mark}:${d.words ?? ""}`} title={d.words} onClick={() => onMark(d)}><MarkShape mark={d.mark} /><span>{nameOf(d.mark, names)}</span>{d.words && <><span class="sr-only">: </span><bdi>{d.words}</bdi></>}</button>)}
    </div>}
    <fieldset class="flag-marks"><legend class="sr-only">Mark</legend>{MARKS.map((m) => <label key={m.id} title={m.colour}><input type="radio" name="flag-mark" value={m.id} checked={mark === m.id} onChange={() => setMark(m.id)} /><MarkShape mark={m.id} /><span>{nameOf(m.id, names)}</span></label>)}</fieldset>
    <div><label class="lbl" for={id}>What it waits for</label><input id={id} class="inp" value={words} maxLength={MAX_WORDS} placeholder="Optional, such as Omar’s signature" onInput={(e) => setWords(e.currentTarget.value)} /></div>
    <div class="flag-day">
      <Field label="Day" value={dayText} placeholder="Optional, such as friday or 12 jan" error={asked && unread ? "Try “friday”, “in 2 weeks” or “12 jan”." : undefined} onInput={(v) => { setDayText(v); setAsked(false); }} />
      {dayText.trim() ? !(asked && unread) && <p class="flag-note" role="status">{day ? fullDay(day, clock) : "Such as friday, in 2 weeks or 12 jan"}</p>
        : <ChipGroup label="Days">{starts(clock).map((s) => <Chip key={s} onClick={() => { setDayText(s); form.current?.querySelector<HTMLInputElement>(".flag-day input")?.focus(); }}>{s}</Chip>)}</ChipGroup>}
    </div>
    {replaced > 0 && <p class="flag-note">{replaced === 1 ? "One of them has a mark already. This one takes its place." : `${replaced.toLocaleString("en-US")} of them have a mark already. This one takes its place.`}</p>}
    <div class="flag-foot"><LinkButton tone="muted" onClick={() => setNaming(true)}>Change names</LinkButton><span class="toolbar-grow" />
      {now && onDone && <Button size="sm" onClick={onDone}>Done</Button>}<Button type="submit" kind="primary" size="sm">{now ? "Save mark" : "Mark"}</Button></div>
  </form>;
}
