// "Take notes" on an event (meetingNotes.ts): one quiet button near the times in the event's dialog, "Open notes" once there are
// some, how many things are to be brought up, and one line about last time for a repeating event; and the same button beside Join in "Up next" at the top of the
// schedule. Nothing is drawn until Notes has said it is here.
import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import { Button } from "@mini/kit";
import { bringSaid, comesAlong, comesSaid, lastSaid } from "./meetingNotes";
import { useMeetingNotes, type MeetingNotesUse } from "./useMeetingNotes";

export function TakeNotes({ meeting, facts, shared, changed, current, also }: MeetingNotesUse & {
  /** Other people see the event, so it is worth saying that they don't see the notes. */
  shared: boolean;
  /** The form holds changes that are not saved. The notes are about the event as it is saved. */
  changed: boolean;
  /** What else can be done with the event (RecipeThis.tsx), after the button; `alone` where Notes is not here, so there is no button. */
  also?: (alone: boolean) => ComponentChildren;
}) {
  const { found, busy, failure, press, open } = useMeetingNotes({ meeting, facts, current });
  const lastId = useId(), aboutId = useId(), bringId = useId();
  if (!found) return <>{also?.(true)}</>;
  const { series, start } = meeting, last = found.last, brings = comesAlong(found);

  const bring = found.bring ? bringSaid(found, facts()?.end ?? 0, Date.now()) : "";
  // The form shows a series' first day, so a repeating event says which day these notes are for.
  const about = [
    series ? `For ${new Date(start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}.` : "",
    shared ? "Only you see these notes." : "", changed && !found.note ? "Uses the event as it was last saved." : "",
  ].filter(Boolean).join(" ");
  return (
    <div class="meeting-notes">
      <div class="mn-row">
        <Button type="button" size="sm" icon="note" busy={busy} onClick={() => void press()}
          title={found.note ? "Open the notes of this event in Notes" : "Make a note for this event in Notes"}
          describedBy={[bring ? bringId : "", about ? aboutId : "", brings ? lastId : ""].filter(Boolean).join(" ") || undefined}>{found.note ? "Open notes" : "Take notes"}</Button>
        {bring && <span class="mn-bring" id={bringId}>{bring}</span>}
        {also?.(false)}
        {about && <span class="mn-said" id={aboutId}>{about}</span>}
      </div>
      {last && (
        <div class="mn-row">
          <span class="mn-said" id={lastId}>{lastSaid(found)}</span>
          <Button type="button" size="sm" kind="ghost" label="Open last time's notes" onClick={() => open(last.noteId)}>Open</Button>
        </div>
      )}
      {failure && <p class="mn-said" role="alert">{failure}</p>}
    </div>
  );
}

/** The foot of a card in Up next: Join, when there is a call, and the notes beside it. What comes along from last time is said under them. */
export function StripNotes({ title, join, ...use }: MeetingNotesUse & { title: string; join: ComponentChildren }) {
  const { found, busy, failure, press } = useMeetingNotes(use);
  const saysId = useId();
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
