// "Paste a plan…" in Schedule's More menu: a box for the words, which says how many events it finds in them as they arrive. The press
// goes on to the list to look at (SeveralEvents.tsx), or to the New event form when there is only one. Nothing is made from here.
import { Button, Dialog, TextArea } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import type { Stored, WeekStart } from "./model";
import { PASTE_MAX, readPasted, type Pasted } from "./pasted";

export function PastePlan({ stored, now, weekStart, onOpen, onClose }: { stored: readonly Stored[]; now: number; weekStart: WeekStart; onOpen: (p: Pasted) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const { count } = useMemo(() => readPasted(text, { now, weekStart, stored }), [text, now, weekStart, stored]);
  return (
    <Dialog title="Paste a plan" width={560} typed={text.trim()} onClose={onClose} footer={<>
      <span class="grow" />
      <Button onClick={onClose}>Cancel</Button>
      <Button kind="primary" disabled={count === 0} onClick={() => onOpen(readPasted(text, { now: Date.now(), weekStart, stored }))}>{count > 1 ? `Look at ${count} events` : "Look at the event"}</Button>
    </>}>
      <div class="event-form">
        <TextArea label="Itinerary, course dates, or dates from a mail" value={text} onInput={setText} rows={9} maxLength={PASTE_MAX} placeholder={"Mon 11 Jan 10:00 First lesson\nJan 18 to 20: Trip to Porto\nEvery Tue 7pm Rehearsal"} />
        <p class="when-said" role="status">{!text.trim() ? "You choose what to add next. Only English words for days are read."
          : count === 0 ? "No day still ahead was found. Write one on each line, like “Jan 18” or “Mon 10:00”." : `${count} ${count === 1 ? "event" : "events"} found.`}</p>
      </div>
    </Dialog>
  );
}
