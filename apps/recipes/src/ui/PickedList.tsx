// The things another app handed over to run a recipe on (../forThings.ts), each by its name with a tick: what is unticked is not
// run on. Drawn in a recipe's sheet, for a recipe that takes them all in one run and for one that runs once for each.
import { Checkbox, LinkButton } from "@mini/kit";
import { SEVERAL_MAX } from "@mini/sdk/run-on-several";
import { useState } from "preact/hooks";
import type { ForThing } from "../forThing";
import { type Picked, leftLine, thingKey, thingsWords } from "../forThings";

export interface Ticks { things: readonly ForThing[]; ticked: ForThing[]; has: (t: ForThing) => boolean; set: (t: ForThing, on: boolean) => ForThing[]; all: (on: boolean) => ForThing[] }

/** Which of the handed-over things are ticked: all of them at first. The setters answer what is ticked then. */
export function useTicks(things: readonly ForThing[]): Ticks {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const of = (o: ReadonlySet<string>) => things.filter((t) => !o.has(thingKey(t)));
  const put = (o: ReadonlySet<string>) => { setOff(o); return of(o); };
  return {
    things, ticked: of(off), has: (t) => !off.has(thingKey(t)),
    set: (t, on) => { const next = new Set(off); if (on) next.delete(thingKey(t)); else next.add(thingKey(t)); return put(next); },
    all: (on) => put(new Set(on ? [] : things.map(thingKey))),
  };
}

/** Where a file, folder or page is, where its name alone may fit two. */
const placeOf = (t: ForThing): string | undefined => (t.kind === "file" || t.kind === "folder" || t.kind === "page") && t.value !== t.title ? t.value : undefined;

export function PickedList({ ticks, left, disabled, says, onChange }: {
  ticks: Ticks; left: Picked["left"]; disabled?: boolean;
  /** A line about one of them (its preview), in place of where it is. */
  says?: (t: ForThing) => string | undefined; onChange?: (ticked: ForThing[]) => void;
}) {
  const { things, ticked } = ticks, all = ticked.length === things.length;
  return (
    <fieldset class="pkl" disabled={disabled}>
      <legend class="sr-only">What to run it on</legend>
      <div class="pkl-head"><span class="lbl">{all ? thingsWords(things) : `${ticked.length} of ${thingsWords(things)}`}</span>
        {things.length > 2 && !disabled && <LinkButton onClick={() => { const next = ticks.all(!all); onChange?.(next); }}>{all ? "Untick all" : "Tick all"}</LinkButton>}</div>
      <ul class="pkl-rows">
        {things.map((t) => (
          <li key={thingKey(t)}><Checkbox checked={ticks.has(t)} disabled={disabled} onChange={(on) => { const next = ticks.set(t, on); onChange?.(next); }} label={t.title} sub={says?.(t) ?? placeOf(t)} /></li>
        ))}
      </ul>
      {left.length > 0 && <div class="rc-sub">{leftLine(left, Math.max(SEVERAL_MAX, things.length))}</div>}
    </fieldset>
  );
}
