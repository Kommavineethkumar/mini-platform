// See a review through (Labs: `labsReviewWork`): the slip a comment opens to become a task, under the comment. The comment's
// first words as a title, who and by when, and one button. What the others will see is said before the press: who can see the
// task, what goes with it, and the reply that tells them. Enter adds, Escape puts it away.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Checkbox } from "@mini/kit";
import { shownName } from "../live/people";
import { useSending, type Hooks } from "../passon/sending";
import { TITLE_MAX } from "../passon/words";
import type { Note } from "../review";
import { cleanTitle, firstDue, firstTitle, replyWords, type TaskAsk, type Teammate } from "./model";

export function TaskSlip({ note, board, people, me, canSay, onSend, onClose }: {
  note: Note;
  /** The project's name. */
  board: string;
  /** Null while Board has not said who is on it, or cannot. */
  people: readonly Teammate[] | null;
  me: string | undefined;
  /** The reply can be sent: none is half written there. */
  canSay: boolean;
  /** Sends it. "" when it was made (the slip is then gone), else why not. */
  onSend(ask: TaskAsk, say: boolean, hooks: Hooks): Promise<string>;
  onClose(): void;
}) {
  const [title, setTitle] = useState(() => firstTitle(note));
  const [due, setDue] = useState(() => firstDue(note, new Date()));
  /** Nobody chosen yet: the comment's author is suggested, once Board says that they are on the project. */
  const [who, setWho] = useState<string | null>(null);
  const [say, setSay] = useState(true);
  const { busy, problem, setProblem, send } = useSending("task");
  const form = useRef<HTMLFormElement>(null), sees = useId();
  useEffect(() => {
    const field = form.current?.querySelector<HTMLInputElement>('input[name="title"]');
    field?.focus({ preventScroll: true });
    field?.select();
    form.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, []);
  const author = people?.some((x) => x.id === note.author.id) ? note.author.id : "", chosen = who ?? author;
  const clean = cleanTitle(title);
  const add = () => {
    if (busy) return;
    if (!clean) { setProblem("Give it a title."); form.current?.querySelector<HTMLInputElement>('input[name="title"]')?.focus(); return; }
    void send((hooks) => onSend({ title: clean, who: people ? chosen : "", due }, say && canSay, hooks));
  };
  return (
    <form ref={form} class="rw-slip" aria-label={`Make a task from ${shownName(note.author.name)}’s comment`} aria-describedby={sees} noValidate
      onSubmit={(e) => { e.preventDefault(); add(); }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
        // The panel's own Escape closes the review.
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}>
      <input class="inp" name="title" type="text" aria-label="Task" value={title} maxLength={TITLE_MAX} readOnly={!!busy} autocomplete="off" onInput={(e) => setTitle(e.currentTarget.value)} />
      <div class="rw-row">
        {people && people.length > 0 && <label><span>Who</span>
          <select class="inp" name="who" value={chosen} disabled={!!busy} onChange={(e) => setWho(e.currentTarget.value)}>
            <option value="">Nobody yet</option>
            {people.map((x) => <option key={x.id} value={x.id}>{x.name}{x.id === me ? " (you)" : ""}</option>)}
          </select></label>}
        <label><span>Due</span><input class="inp" name="due" type="date" value={due} readOnly={!!busy} onInput={(e) => setDue(e.currentTarget.value)} /></label>
      </div>
      <Checkbox checked={say && canSay} disabled={!canSay || !!busy} onChange={setSay} label="Say so in the comment"
        sub={canSay ? `Your reply: “${replyWords(clean || "…")}”` : "Finish your reply there first."} />
      <p class="note-status" id={sees}>Everyone on the {board} board can see it, with this comment, the review’s title and the page.</p>
      <div class="rw-row">
        <Button type="submit" kind="primary" size="sm" busy={!!busy}>{busy === "sending" ? "Adding…" : "Add to the team board"}</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button>
      </div>
      <p class={problem ? "err-line" : "note-status"} role="status">{busy === "waiting" ? "Waiting for your approval in Mini." : problem}</p>
    </form>
  );
}
