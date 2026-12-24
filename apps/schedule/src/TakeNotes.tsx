// The notes of an event (meetingNotes.ts) beside Join in "Up next" at the top of the schedule: "Take notes", or "Open notes" once
// there are some. The event's dialog has the same button in its one row (EventKnown.tsx). Nothing is drawn until Notes has said it is here.
import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import { Button } from "@mini/kit";
import { bringSaid, comesSaid } from "./meetingNotes";
import { useMeetingNotes, type MeetingNotesUse } from "./useMeetingNotes";

/**
 * The foot of a card in Up next: Join, when there is a call, and the notes beside it. What comes along from last time is said under
 * them. `own`: time the person set aside for something of their own is no meeting, so there notes that exist are opened and none are offered.
 */
export function StripNotes({ title, join, own, ...use }: MeetingNotesUse & { title: string; join: ComponentChildren; own: boolean }) {
  const { found: known, busy, failure, press } = useMeetingNotes(use);
  const saysId = useId();
  const found = own && !known?.note ? null : known;
  const says = failure ?? (found ? comesSaid(found) || bringSaid(found, use.facts()?.end ?? 0, Date.now()) : ""), word = found?.note ? "Open notes" : "Take notes";
  return (
    <>
      <span class="card-acts">
        {join}
        {found && <Button type="button" size="sm" kind="ghost" icon="note" busy={busy} label={`${word}, ${title}`}
          title={found.note ? "Open the notes of this event in Notes" : "Make a note for this event in Notes. Only you see it"} onClick={() => void press()} describedBy={says ? saysId : undefined}>{word}</Button>}
      </span>
      {says && <span class="card-said" id={saysId} role={failure ? "alert" : undefined}>{says}</span>}
    </>
  );
}
