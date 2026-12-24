// Fork the moment, desk scope (labs.fork; state/forkMoment.ts, state/forkMomentStore.ts), on screen:
//   - ForkBranch: in the Rooms sidebar, while you are in a fork you have not kept, the desk you left and the fork side by
//     side as two small screens with a branch between them, how each pane came back, and Keep, Back and Close.
//   - ForkPaneNote: a short note in the header of a fork's pane that opened as it is now, not as it was. Where the classic
//     header is not drawn (a pack frame draws its own pane head, or the pane stands alone on the stage), the same note is a
//     thin band under the head, with the reason written out (`band`).
//   - ForkSlotNote: in a fork's empty column, why that pane could not be put back (private then, or an app not installed).
// Nothing here is drawn with the lab off, after Keep, or outside the fork room.
import "./forkBranch.css";
import { Icon } from "@mini/kit";
import { forkNotes, forkSummary, forkWhen, paneNote, type ForkInfo } from "../state/forkMoment";
import { backFromFork, closeFork, forkParent, keepFork } from "../state/forkMomentStore";
import { labFork } from "../state/labs";
import type { ViewItem } from "../state/layout";
import { paneKeyOf, type Room } from "../state/rooms";
import { currentRoom, roomsState } from "../state/roomsStore";
import { layout, maxPanes } from "../state/store";
import { Miniature } from "./sidebar/Miniature";

/** The fork room on screen whose branch and notes are drawn, or null. */
function liveFork(): { room: Room; fork: ForkInfo } | null {
  if (!labFork.value) return null;
  const r = currentRoom.value;
  return r?.fork && !r.fork.kept ? { room: r, fork: r.fork } : null;
}

/** The desk a fork came from, as a room the miniature can draw: its room, or the arrangement left in no room. */
function parentRoom(f: ForkInfo): Room | null {
  void roomsState.value;
  const p = forkParent(f);
  if (p) return p;
  if (!f.back) return null;
  return { id: "rm_back0000", name: f.fromName, layout: f.back, tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: 0, visits: [], createdAt: 0, updatedAt: 0 };
}

/** "Fork of Research at 2:20 PM" in a room row: where a fork came from. Empty for a room that is not a fork. */
export function forkLine(r: Room, now = Date.now()): string {
  return r.fork && labFork.value ? `Copied from ${r.fork.fromName} as it was at ${forkWhen(r.fork.at, r.fork.madeAt || now)}` : "";
}

/** The branch, at the top of the Rooms sidebar while you are in a fork you have not kept. */
export function ForkBranch() {
  const live = liveFork();
  if (!live) return null;
  const { room, fork } = live;
  const parent = parentRoom(fork);
  const when = forkWhen(fork.at, fork.madeAt);
  const notes = forkNotes(fork);
  const fromName = parent && fork.from ? parent.name : fork.fromName;
  return (
    <section class="fk-branch" aria-label="Copy of an earlier moment">
      <div class="fk-pair">
        <figure class="fk-side">
          {parent ? <Miniature room={parent} size="small" /> : <div class="fk-gone" aria-hidden="true" />}
          <figcaption>{parent ? <><b>{fromName}</b><span>now, as you left it</span></> : <><b>{fork.fromName}</b><span>no longer in Rooms</span></>}</figcaption>
        </figure>
        <span class="fk-arrow" aria-hidden="true"><Icon name="branch" size={14} /></span>
        <figure class="fk-side here">
          <Miniature room={room} size="small" />
          <figcaption><b>This copy</b><span>as the desk was at {when}</span></figcaption>
        </figure>
      </div>
      <p class="fk-sum">{forkSummary(fork)} Nothing the Agent did was run again.</p>
      {notes.length > 0 && (
        <ul class="fk-notes" aria-label="Panes not put back as they were">
          {notes.map((p) => <li key={p.key}>{p.note}</li>)}
        </ul>
      )}
      <div class="fk-acts">
        <button type="button" class="rm-save" onClick={() => keepFork(room.id)}>Keep this copy</button>
        {parent && <button type="button" class="rm-ghost" onClick={() => backFromFork(room.id)} aria-label={`Back to ${fromName}, keep this copy in Rooms`}>Back to {fork.from ? fromName : "the desk"}</button>}
        <button type="button" class="rm-ghost" onClick={() => closeFork(room.id)} aria-label={`Close this copy and go back to ${parent ? fromName : "the desk"}`}>Close this copy</button>
      </div>
    </section>
  );
}

/**
 * In a fork's pane header: the pane opened as it is now, not as it was then. `band`: drawn as a band under a head that is
 * not the classic header (a pack frame's own pane head, or none), where there is room to say why.
 */
export function ForkPaneNote({ item, band }: { item: ViewItem; band?: boolean }) {
  const live = liveFork();
  if (!live) return null;
  const key = paneKeyOf(layout.value, item.id, maxPanes.value as 1 | 2 | 3);
  const p = paneNote(live.fork, key, item.appId);
  if (!p) return null;
  if (band) {
    return (
      <div class="fk-pband" role="note" aria-label={p.note} data-fork-band="">
        <Icon name="history" size={12} /><b class="fk-pband-t">As it is now</b><span class="grow" title={p.note}>{p.note}</span>
      </div>
    );
  }
  return <span class="fk-pnote" role="note" title={p.note} aria-label={p.note}><Icon name="history" size={11} /><span class="t">As it is now</span></span>;
}

/** In a fork's empty column: why that pane could not be put back. */
export function ForkSlotNote({ index }: { index: number }) {
  const live = liveFork();
  if (!live) return null;
  const p = paneNote(live.fork, `c${index}`, null);
  if (!p) return null;
  return <p class="fk-snote" role="note"><Icon name="history" size={12} />{p.note}</p>;
}
