// "About this event": everything Mini knows about an event that is there already, as one quiet group under the fields of its dialog
// (dialogLayout.ts has the order and what goes where). How it stands and what it is for, one row of buttons, folded lines that say
// how much is in them, and last what other apps answer a moment later, with room kept for it: neither the fields nor the foot of
// the window move under the pointer when an answer comes.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Disclosure, Icon } from "@mini/kit";
import { MAKE_APP_LABEL, type AppSeedInput } from "@mini/sdk";
import type { Person } from "./model";
import { foldsInOrder, rowOf, type ActId, type FoldId, type Room } from "./dialogLayout";
import { bringSaid, comesAlong, lastSaid } from "./meetingNotes";
import { OpenWith, type OpenWithProps } from "./OpenWithLine";
import { useItsBoard } from "./useItsBoard";
import { useSharedNotes, type BegunMarks } from "./useSharedNotes";
import { useMeetingNotes, type MeetingNotesUse } from "./useMeetingNotes";
import { WHY_NOT_BUILDER, useMakeAppThis } from "./useMakeAppThis";
import { WHY_NOT, useRecipeThis } from "./useRecipeThis";
import { WHY_NOT_AGENT, useAgentOn } from "./useAgentOn";

/** How long the row waits for the apps that may have a button in it. What answers later finds a place after the others. */
const WAIT_MS = 600;

/** One button about the event, in the row or in the More menu. */
export interface Act {
  icon: string; label: string; run: () => void; title?: string | undefined;
  /** In the menu: beside the words, and whether it can be pressed. */
  sub?: string | undefined; off?: boolean | undefined;
  busy?: boolean | undefined; /** It is at it: the button stays in reach and does nothing. */ waits?: boolean | undefined;
  /** What it asked stands under the row in its stead. */
  asking?: boolean | undefined;
  describedBy?: string | undefined;
}
export type Acts = Partial<Record<ActId, Act>>;

/** An event as other apps know it: its notes, its board, a recipe to run on it, and what is open with the people on it. */
export interface EventMeeting {
  use: MeetingNotesUse;
  /** Time the person set aside for something of their own is no meeting: nothing is offered to start, and notes there are already open. */
  own: boolean;
  /** Other people see the event, so it is worth saying that they don't see the notes. */
  shared: boolean;
  /** Who presses, named in the notes a team shares; left out where the event can have none. */
  me?: Person | undefined;
  /** The points under What to talk about, for a board of its own; null for an event that must not go on one. */
  topics: (() => string[]) | null;
  /** Which shared notes a teammate began; left out where the event can have none. */
  begun?: BegunMarks | undefined;
  recipe: { title: string; onlyMe: boolean };
  /** For the Agent: when it is, in words, and when this time of it ends. Null where there is nobody to meet. */
  agent: { when: string; end: number } | null;
  /** The event for Builder (makeAppFrom.ts), or null when it can't be read here any more. */
  seed: () => AppSeedInput | null;
  openWith: OpenWithProps | null;
}

/** What the other apps have for the event. `changed`: the form holds changes that are not saved; all of this is about the event as it is saved.
 *  `expects`: whether an app that may have a button in the row is here at all; without one there is nothing to wait for. */
export function useMeetingActs(meeting: EventMeeting | null, changed: boolean, expects: boolean) {
  const id = useId(), notes = useMeetingNotes(meeting?.use ?? null);
  const board = useItsBoard(meeting && !meeting.own && meeting.topics ? meeting.use : null, meeting?.topics ?? (() => []));
  const shared = useSharedNotes(meeting?.shared && meeting.me && meeting.topics && !meeting.own ? meeting.use : null, meeting?.me, meeting?.topics ?? (() => []), meeting?.begun);
  const recipe = useRecipeThis(meeting && { id: meeting.use.meeting.key, ...meeting.recipe });
  const agent = useAgentOn(meeting?.agent ? { id: meeting.use.meeting.key, title: meeting.recipe.title, isPrivate: meeting.recipe.onlyMe, ...meeting.agent } : null);
  const makeApp = useMakeAppThis(meeting && { onlyMe: meeting.recipe.onlyMe, seed: meeting.seed });
  const asked = !expects || (notes.asked && board.asked && shared.asked);
  const [waited, setWaited] = useState(asked);
  useEffect(() => {
    if (asked) return;
    const timer = window.setTimeout(() => setWaited(true), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [asked]);

  const { found } = notes, takes = !!found && (!meeting?.own || !!found.note), last = takes && !meeting?.own ? found?.last : undefined;
  const bring = found && takes ? bringSaid(found, meeting?.use.facts()?.end ?? 0, Date.now()) : "";
  const both = takes && !!shared.found?.can, none = shared.found && !shared.found.can ? "Shared notes show here once a teammate starts them." : "";
  const about = takes || shared.found ? [none, both ? "Everyone here sees the shared notes. Only you see your own." : takes ? meeting?.shared ? none ? "Only you see your own." : "Only you see these notes." : "" : none ? "" : "Everyone here sees them.", changed && !found?.note ? "Uses the event as it was last saved." : ""].filter(Boolean).join(" ") : "";
  const day = meeting?.use.meeting.series ? ` for ${new Date(meeting.use.meeting.start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}` : "";
  const acts: Acts = {
    ...(takes ? { notes: { icon: "note", label: found?.note ? "Open notes" : "Take notes", busy: notes.busy, run: () => void notes.press(),
      title: found?.note ? "Open the notes of this event in Notes" : "Make a note for this event in Notes",
      describedBy: [bring && `${id}-bring`, about && `${id}-about`, found && last && comesAlong(found) && `${id}-last`].filter(Boolean).join(" ") || undefined } } : {}),
    ...(shared.found?.can ? { sharedNotes: { icon: "users", label: shared.found.started ? "Open shared notes" : "Start shared notes", run: shared.press,
      title: `${shared.found.started ? "Open" : "Start"} the notes everyone here writes together for this event${day}, in Notes`, describedBy: about ? `${id}-about` : undefined } } : {}),
    ...(board.ready ? { board: { icon: "lay1", label: "Open its board", run: board.press,
      title: `Open the frame of this event${day} on the board in Canvas${changed ? ". Uses the event as it was last saved" : ""}` } } : {}),
    ...(agent.here && (!agent.over || found?.note) ? { agent: { icon: "agent", label: agent.over ? "Find next steps" : "Prepare me",
      title: agent.over ? "The Agent reads your notes of it and suggests next steps. You choose what to add" : "The Agent gathers who is coming, your notes and open tasks. Only you see it", run: agent.press } } : {}),
    ...(recipe.here ? { recipe: { icon: "wand", label: "Run a recipe on this…", run: recipe.press } } : {}),
    ...(makeApp.here ? { makeApp: { icon: "puzzle", label: MAKE_APP_LABEL, run: makeApp.press } } : {}),
  };
  return {
    acts, settled: asked || waited,
    /** Under the row: what is to be brought up, and who sees the notes. */
    line: bring || about ? <>{bring && <span class="mn-bring" id={`${id}-bring`}>{bring}</span>}{about && <span class="mn-said" id={`${id}-about`}>{about}</span>}</> : null,
    failure: notes.failure ?? shared.failure ?? board.failure, said: agent.refused ? WHY_NOT_AGENT : makeApp.refused ? WHY_NOT_BUILDER : recipe.refused ? WHY_NOT : null,
    last: found && last ? { id: `${id}-last`, said: lastSaid(found), open: () => notes.open(last.noteId) } : null,
  };
}

/** A line that opens on more: its name, and in a few words what is in it. */
export interface Fold { id: FoldId; title: string; said?: string | undefined; body: ComponentChildren; /** Open from the start. */ open?: boolean | undefined; /** The body draws a line of its own. */ bare?: true }

export interface EventKnownProps {
  /** What the group is about; left out for an event that is not there yet, which has only what it is for. */
  heading?: string | undefined;
  /** The form is being saved or asks something: these buttons wait, as its fields do. */
  off: boolean;
  /** What has just happened to this time and waits for an answer (LandedLine.tsx). */
  landed?: ComponentChildren;
  /** "On now, 35 min left.", or what a press came to. */
  stands?: ComponentChildren;
  about?: ComponentChildren;
  acts: Acts;
  /** What may stand in the row. */
  can: readonly ActId[];
  row: readonly ActId[];
  meeting: ReturnType<typeof useMeetingActs>;
  openWith: OpenWithProps | null;
  /** What a press in the row or the menu asked or came to. */
  news?: ComponentChildren;
  folds: readonly Fold[];
  room: Room;
}

/** The buttons of the row: three at most, and each keeps its place. Empty until the apps have answered, or were given their time. */
export function useRow(can: readonly ActId[], settled: boolean): ActId[] {
  const shown = useRef<ActId[]>([]);
  if (settled) shown.current = rowOf(can, shown.current);
  return shown.current;
}

function ActButton({ act, first }: { act: Act; first: boolean }) {
  const kind = first ? undefined : "ghost" as const;
  // Not `disabled`, which would drop the focus that has just come back to it.
  if (act.waits !== undefined) return <button type="button" class={first ? "btn sm" : "btn ghost sm"} title={act.title} aria-disabled={act.waits} onClick={act.run}><Icon name={act.icon} size={14} />{act.label}</button>;
  return <Button type="button" size="sm" kind={kind} icon={act.icon} busy={act.busy} title={act.title} describedBy={act.describedBy} onClick={act.run}>{act.label}</Button>;
}

export function EventKnown({ heading, off, landed, stands, about, acts, row, meeting, openWith, news, folds, room }: EventKnownProps) {
  const id = useId();
  const { line, failure, said, last, settled } = meeting;
  const hasActs = room.row || room.line || row.length > 0 || !!line || !!news || !!failure || !!said;
  const late = room.late > 0 || !!last || !!openWith;
  if (!landed && !stands && !about && !hasActs && !late && folds.length === 0) return null;
  const drawn = row.flatMap((a) => { const act = acts[a]; return act && !act.asking ? [{ a, act }] : []; });
  return (
    <section class="known" aria-labelledby={heading ? id : undefined} aria-label={heading ? undefined : "About this event"}>
      {heading && <h3 class="lbl known-head" id={id}>{heading}</h3>}
      <fieldset disabled={off}>
        {landed}
        {stands}
        {about}
        {hasActs && (
          <div class="known-acts" data-row={room.row ? "" : undefined} data-line={room.line ? "" : undefined}>
            {drawn.length > 0 && <div class="known-row">{drawn.map(({ a, act }, i) => <span key={a} data-act={a}><ActButton act={act} first={i === 0} /></span>)}</div>}
            {line && <p class="known-line">{line}</p>}
            {failure && <p class="mn-said" role="alert">{failure}</p>}
            {said && <p class="mn-said" role="status">{said}</p>}
            {news}
          </div>
        )}
      </fieldset>
      {foldsInOrder(folds).map((f) => f.bare ? <div key={f.id} class="known-fold">{f.body}</div> : (
        <Disclosure key={f.id} class="known-fold" defaultOpen={!!f.open} title={<>{f.title}{f.said && <span class="known-said"><span class="sr-only">, </span>{f.said}</span>}</>}>{f.body}</Disclosure>
      ))}
      {late && <fieldset disabled={off} class="known-late" data-lines={room.late}>
        {last && <p class="known-last"><span class="mn-said" id={last.id}>{last.said}</span><Button type="button" size="sm" kind="ghost" label="Open last time's notes" onClick={last.open}>Open</Button></p>}
        {/* After the notes have had their time, so that its line comes under theirs and stays there. */}
        {openWith && <OpenWith key={openWith.id} {...openWith} waits={!settled} />}
      </fieldset>}
    </section>
  );
}
