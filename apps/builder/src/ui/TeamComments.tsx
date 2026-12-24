// What the team said about an app that is being made: the same rows for the person who tries it and for the one who makes it.
import { ago, Avatar, Button } from "@mini/kit";
import type { TeamComment } from "../core/teamApps";

export interface TeamCommentsProps {
  comments: readonly TeamComment[];
  /** The version on screen: a comment on another one says which. */
  number: number;
  /** Show the part of the app that a comment is about. */
  onPart?: (c: TeamComment) => void;
  /** The maker's: put a comment in the box as a change to ask for, and tick it off. */
  onChange?: (c: TeamComment) => void;
  onDone?: (c: TeamComment, done: boolean) => void;
  /** Take back a comment of one's own. */
  onUnsay?: (c: TeamComment) => void;
}

/** What is open first, oldest first, then what is done. */
export const inOrder = (comments: readonly TeamComment[]): TeamComment[] => [...comments.filter((c) => !c.done), ...comments.filter((c) => c.done)];

export function TeamComments({ comments, number, onPart, onChange, onDone, onUnsay }: TeamCommentsProps) {
  return (
    <ul class="bd-says" aria-label="Comments">
      {inOrder(comments).map((c) => (
        <li key={c.id} class="bd-say" {...(c.done ? { "data-done": "" } : {})}>
          <Avatar name={c.by} size={24} />
          <div class="bd-say-body">
            <p class="bd-say-head"><b>{c.by}</b> <span class="muted small num">{[c.waiting ? "Waiting to send" : ago(c.at), c.number !== number && `on version ${c.number}`, c.done && "done"].filter(Boolean).join(", ")}</span></p>
            {c.part && (onPart
              ? <button type="button" class="bd-say-part" title="Show this part in the app" onClick={() => onPart(c)}>{c.part.label}</button>
              : <span class="bd-say-part">{c.part.label}</span>)}
            <p class="bd-say-text">{c.text}</p>
            {((onChange && !c.done) || onDone || (onUnsay && c.mine)) && (
              <div class="bd-say-acts">
                {onChange && !c.done && <Button size="sm" onClick={() => onChange(c)}>Change this</Button>}
                {onDone && <Button kind="ghost" size="sm" onClick={() => onDone(c, !c.done)}>{c.done ? "Not done yet" : "Mark as done"}</Button>}
                {onUnsay && c.mine && <Button kind="ghost" size="sm" onClick={() => onUnsay(c)}>Delete</Button>}
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
