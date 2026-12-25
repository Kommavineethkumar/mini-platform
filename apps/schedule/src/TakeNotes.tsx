// The notes of an event (meetingNotes.ts) beside Join in "Up next" at the top of the schedule: "Take notes", or "Open notes" once
// there are some. Once somebody in the team has begun the notes everyone writes together, it opens those, so that nobody starts a
// page of their own beside them. The event's dialog has the same button in its one row (EventKnown.tsx). Nothing is drawn until Notes has said it is here.
import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import { Button } from "@mini/kit";
import { bringSaid, comesSaid } from "./meetingNotes";
import type { Person } from "./model";
import { useMeetingNotes, type MeetingNotesUse } from "./useMeetingNotes";
import { useSharedNotes, type BegunMarks } from "./useSharedNotes";

/**
 * The foot of a card in Up next: Join, when there is a call, and the notes beside it. What comes along from last time is said under
 * them. `own`: time the person set aside for something of their own is no meeting, so there notes that exist are opened and none are offered.
 * `points`: what is open under What to talk about, for an event the team sees; null for one that only this person does.
 */
export function StripNotes({ title, join, own, me, points, begun, ...use }: MeetingNotesUse & { title: string; join: ComponentChildren; own: boolean; me: Person; points: (() => string[]) | null; begun: BegunMarks }) {
  const shared = useSharedNotes(own || !points ? null : use, me, points ?? (() => []), begun);
  const { found: known, busy, failure, press } = useMeetingNotes(use);
  const saysId = useId();
  const found = own && !known?.note ? null : known;
  const theirs = !!shared.found?.started && !known?.note;
  const says = theirs ? shared.failure ?? "" : failure ?? (found ? comesSaid(found) || bringSaid(found, use.facts()?.end ?? 0, Date.now()) : ""), word = found?.note ? "Open notes" : "Take notes";
  return (
    <>
      <span class="card-acts">
        {join}
        {theirs && <Button type="button" size="sm" kind="ghost" icon="users" label={`Open shared notes, ${title}`} title="Open the notes everyone here writes together for this event, in Notes"
          onClick={shared.press} describedBy={says ? saysId : undefined}>Open shared notes</Button>}
        {found && !theirs && <Button type="button" size="sm" kind="ghost" icon="note" busy={busy} label={`${word}, ${title}`}
          title={found.note ? "Open the notes of this event in Notes" : "Make a note for this event in Notes. Only you see it"} onClick={() => void press()} describedBy={says ? saysId : undefined}>{word}</Button>}
      </span>
      {says && <span class="card-said" id={saysId} role={failure || shared.failure ? "alert" : undefined}>{says}</span>}
    </>
  );
}
