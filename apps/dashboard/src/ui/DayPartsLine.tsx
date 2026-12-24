// A dashboard for each part of the day (Labs, `labsDayparts`): the quiet line under the tiles, the clock that moves the board from
// one part to the next, and the choice in Edit widget. App.tsx mounts the line only while the lab is on. Which tiles wait is
// decided in dayPartsState.ts; the parts and the words are in core/dayparts.ts.
import { useEffect, useRef } from "preact/hooks";
import { Button, Segmented } from "@mini/kit";
import { PARTS, PART_HOURS, PART_IN, PART_WORD, alwaysShown, waitingLine, type Part } from "../core/dayparts";
import type { Instance } from "../core/types";
import type { Store } from "../store";
import { editing as editSignal, modal } from "./ctx";

const TYPING = "input,textarea,select,[contenteditable],[role=textbox]";
const tileAt = (t: EventTarget | null): Element | null => (t instanceof Element ? t.closest(".grid .w") : null);
/** The keyboard is in a tile. Left there while the person works in another window does not count, unless they were typing. */
function focusInTile(): boolean {
  const el = document.activeElement;
  return !!tileAt(el) && (document.hasFocus() || !!el?.matches(TYPING));
}

export function DayPartsLine({ store }: { store: Store }) {
  const p = store.dayParts;
  const under = useRef<Element | null>(null);
  useEffect(() => {
    const over = (e: Event) => { under.current = tileAt(e.target); };
    const gone = () => { under.current = null; };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", over);
    document.documentElement.addEventListener("pointerleave", gone);
    p.busy = () => store.editing.peek() || modal.peek() !== null || editSignal.peek() !== null || store.confirming.peek() !== null || !!under.current?.isConnected || focusInTile();
    return () => {
      p.busy = () => false;
      document.removeEventListener("pointerover", over); document.removeEventListener("pointerdown", over); document.documentElement.removeEventListener("pointerleave", gone);
    };
  }, [store, p]);
  const now = store.minute.value, editing = store.editing.value;
  const open = modal.value !== null || editSignal.value !== null || store.confirming.value !== null;
  // The next minute tick asks again, so a change that waited comes soon after the tile is let go, not under the leaving pointer.
  useEffect(() => { p.follow(); }, [p, now, editing, open]);

  const aside = store.projectTiles.aside.value; // set aside whatever the part of the day, so not counted here
  const doc = store.doc.value, waiting = aside.size ? new Map([...p.waiting.value].filter(([id]) => !aside.has(id))) : p.waiting.value, part = p.part.value, all = p.all.value;
  if (editing || !doc || !waiting.size) return null;
  const empty = !all && doc.items.every((i) => waiting.has(i.id) || aside.has(i.id));
  return (
    <div class="dp-line" data-empty={empty ? "" : undefined} data-testid="dayparts">
      <span role="status">
        {empty && <span class="dp-none">{`Nothing is set for ${PART_IN[part]}.`} </span>}
        {all ? "Showing every widget for now" : waitingLine(waiting, part)}
      </span>
      <Button size="sm" kind="ghost" onClick={() => { p.all.value = !all; }}>{all ? "Show less" : "Show all"}</Button>
    </div>
  );
}

const CHOICES: { value: Part | "always"; label: string }[] = [{ value: "always", label: "Always" }, ...PARTS.map((value) => ({ value, label: PART_WORD[value] }))];

/** In Edit widget, while editing: when this tile shows. */
export function PartField({ store, inst, title }: { store: Store; inst: Instance; title: string }) {
  const p = store.dayParts;
  if (!p.record.value) return null;
  if (alwaysShown(inst.ref)) return <div class="ew-f"><span class="ew-l">Show in</span><span class="dp-hours">{`Always. ${title} never waits for a part of the day.`}</span></div>;
  const pick = (v: Part | "always") => {
    void p.pick(inst.id, v === "always" ? null : v);
    store.say(v === "always" ? `${title}: always shows.` : `${title}: shows in ${PART_IN[v]}.`);
  };
  return (
    <div class="ew-f">
      <span class="ew-l">Show in</span>
      <div class="dp-pick"><Segmented<Part | "always"> label="Show in" value={p.partOf(inst) ?? "always"} onChange={pick} items={CHOICES} /></div>
      <span class="dp-hours">{PART_HOURS}</span>
    </div>
  );
}
