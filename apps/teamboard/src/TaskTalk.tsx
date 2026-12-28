// The comments of a task without a connection (offlineBoard.ts): since when they are what they are, and the ones that wait here.
import { Avatar, Button, Icon } from "@mini/kit";
import type { Comment, Person } from "./core";
import { CommentText } from "./LinkedText";
import type { Draft } from "./mentionPick";
import type { OfflineBoard, SayOp } from "./offlineBoard";
import { timeOf } from "./OfflineNotes";

/** What the sheet of a team board's task needs of the board that works without a connection. */
export interface TaskTalk extends Pick<OfflineBoard, "comments" | "say" | "unsay"> { offline: boolean; says: readonly SayOp[] }

/** Words that were taken back, before what stands in the box by now. */
export function joined(back: Draft, now: Draft): Draft {
  if (!now.text) return back;
  const by = back.text.length + 1;
  return { text: `${back.text} ${now.text}`, marks: [...back.marks, ...now.marks.map((m) => ({ ...m, at: m.at + by, end: m.end + by }))] };
}

/** Instead of an error, while there is no connection. */
export function TalkSince({ at, rows }: { at: number | null; rows: readonly Comment[] | null }) {
  return <p class="offline-talk muted" role="status"><Icon name="cloudoff" size={13} /><span>{at !== null ? rows?.length ? `As of ${timeOf(at)}. Newer ones show when you are online.` : `No comments as of ${timeOf(at)}.`
    : "The comments of this task show when you are online."}</span></p>;
}

export function WaitingTalk({ says, me, people, offline, locked, onEdit }: { says: readonly SayOp[]; me: string; people: readonly Person[]; offline: boolean; locked: boolean; onEdit: (s: SayOp) => void }) {
  if (!says.length) return null;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
    <ul class="cm-list offline-says" role="list" aria-label="Comments that are not sent">{says.map((s) => (
      <li class="cm" key={s.id}>
        <Avatar name={me} size={22} />
        <div class="cm-main">
          <div class="cm-head"><b>{me}</b><span class="offline-mark"><Icon name="cloudoff" size={12} />{offline ? "Not sent. It goes out when you are online" : "Not sent yet"}</span></div>
          {s.parent && <small class="muted">A reply</small>}
          <div class="cm-body"><CommentText text={s.body} people={[...people]} /></div>
        </div>
        {offline && <Button size="sm" kind="ghost" disabled={locked} label={`${s.note ? "Do not send" : "Edit"}: ${s.words.text.trim().replace(/\s+/g, " ").slice(0, 40)}`} onClick={() => onEdit(s)}>{s.note ? "Do not send" : "Edit"}</Button>}
      </li>
    ))}</ul>
  );
}
