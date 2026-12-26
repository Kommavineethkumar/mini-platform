// Which template a New event form was filled in from, kept beside the form until the event is saved: the event then gets what the form
// has no field for, and its points to talk about (templates.ts). App.tsx opens the form and writes; this holds the choice.
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import type { Draft, Visibility } from "./form";
import type { Person, ScheduleEvent } from "./model";
import { TemplateLine } from "./TemplateLine";
import { applied, cleared, draftFrom, notesWith, withBeyond, type EventTemplate } from "./templates";

interface Kept { /** The form's own id. */ id: string; t: EventTemplate; points: boolean; /** The form before it, and as it filled it in. */ before: Draft; filled: Draft }
export interface StartFrom {
  /** The draft of a form that opens filled in from `t`. `then`: what else was said, put over it. */
  open: (id: string, t: EventTemplate, base: Draft, me: Person, visibility: Visibility, then?: (d: Draft) => Draft) => Draft;
  /** The line under the title of that form. */
  line: (id: string, o: { list: readonly EventTemplate[]; me: Person; visibilityOf: (t: EventTemplate) => Visibility; inNotes: (v: Visibility) => boolean; /** Leaves the form for the window with all of them. */ onAll: () => void }) => (draft: Draft, opened: Draft, fill: (next: Draft) => void) => ComponentChildren;
  /** The event as it is written, with all its template has. */
  finish: (id: string, value: ScheduleEvent, inNotes: boolean) => ScheduleEvent;
  /** What to talk about, once it is there. */
  points: (id: string) => readonly string[];
}

export function useStartFrom(): StartFrom {
  const [kept, setKept] = useState<Kept | null>(null), now = useRef(kept);
  const put = (next: Kept | null) => { now.current = next; setKept(next); };
  const of = (id: string) => (now.current?.id === id ? now.current : null);
  return {
    open: (id, t, base, me, visibility, then = (d) => d) => {
      const filled = then(draftFrom(t, base, me, visibility));
      put({ id, t, points: true, before: base, filled });
      return filled;
    },
    line: (id, { list, me, visibilityOf, inNotes, onAll }) => (draft, opened, fill) => {
      const on = of(id);
      return <TemplateLine list={list} draft={draft} chosen={on} pointsInNotes={inNotes(draft.visibility)}
        onAll={Object.keys(draft).every((k) => (draft[k as keyof Draft] || undefined) === (opened[k as keyof Draft] || undefined)) ? onAll : undefined}
        onPick={(t) => { const filled = applied(draft, opened, t, me, visibilityOf(t)); put({ id, t, points: true, before: { ...draft, title: "" }, filled }); fill(filled); }}
        onClear={() => { if (on) { put(null); fill(cleared(draft, on.filled, on.before)); } }}
        onPoints={(points) => { if (on) put({ ...on, points }); }} />;
    },
    finish: (id, value, inNotes) => {
      const on = of(id);
      if (!on) return value;
      const notes = inNotes && on.points ? notesWith(value.notes, on.t.points) : value.notes;
      return withBeyond({ ...value, ...(notes ? { notes } : {}) }, on.t);
    },
    points: (id) => { const on = of(id); return on?.points ? on.t.points : []; },
  };
}
