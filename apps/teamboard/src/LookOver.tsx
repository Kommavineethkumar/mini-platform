// Closing the loop on work that was handed over. Whoever gave the task sees "Ben finished this" with what was done, and says that it
// looks good or what is missing; whoever did it sees that answer first, where the hand-over card was. What is written, and in which
// order the two writes of "Not finished yet" go, is @mini/briefs/look-over, as in Portal. TaskSheet.tsx places `top`.
// Whoever asked for the task with a request form is asked "Is this what you needed?" the same way, also under "Your requests" (AskerLook).
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Avatar, Button, ErrorNote, Icon, LinkButton, TextArea, useFocusScope } from "@mini/kit";
import { answerAt, checkAnswer, setAnswer, useAnswer } from "@mini/briefs/answer-store";
import { ASKED_WORDS, linkedOff } from "@mini/briefs/handover";
import { dropLook, lookAt, lookSeen, sayLooksGood, sayNotYet, toldWords, type LookInput, type LookPorts } from "@mini/briefs/look-over";
import { boardDoneColumn, explain } from "./core";
import type { BoardData, Comment, Task } from "./core";
import { CommentText } from "./LinkedText";
import type { BoardApi } from "./portal";
import { NoteWords } from "./TaskWaits";
import "./handOver.css";

/** A comment holds 4000 characters; this leaves room for its first line. */
const MOST = 2000;

export function useLookOver({ task, data, comments, meId, api, asker, row = false, isOpen, locked, onRead, onSaid, onCheck, onAsk }: {
  task: Task; data: BoardData; comments: Comment[] | null; meId: string; api: BoardApi;
  /** Who asked for the task with a request form. */
  asker?: string | undefined;
  /** It stands under the task's own row in a list: that says which task it is. */
  row?: boolean;
  isOpen: () => boolean;
  /** The sheet is saving, or asking about a draft. */
  locked: boolean;
  /** The task as the portal has it now, also after it went back. */
  onRead: (t: Task) => void;
  /** A comment was written here. */
  onSaid: (c: Comment) => void;
  /** One may have been, or somebody was faster: the comments are to be read again. */
  onCheck: () => void;
  onAsk: (commentId: string) => void;
}) {
  const done = boardDoneColumn(data.board), canEdit = data.can.write && !data.board.personal;
  const look = data.board.personal || !comments ? undefined : lookAt(task, comments, task.column === done, { me: meId, asker });
  const key = JSON.stringify(["look", mini.context?.account, meId, task.id]);
  const a = useAnswer(key, look?.is === "waiting" ? look.at : 0);
  const top = useRef<HTMLDivElement>(null), pressed = useRef(false);
  const board = useRef(data.board);
  board.current = data.board;
  const sending = a.phase === "sending", unclear = a.phase === "unclear", asks = a.open === "missing";
  // The box that was opened has the keyboard; when a card goes with its button, the keyboard stays with what is said instead.
  useEffect(() => {
    if (!pressed.current || sending) return;
    pressed.current = false;
    const box = top.current?.querySelector("textarea");
    if (asks && box && !box.disabled) box.focus({ preventScroll: true });
    else if (document.activeElement === document.body || !document.activeElement?.isConnected) top.current?.focus({ preventScroll: true });
  }, [asks, sending, a.phase, !!a.decided]);

  // The one who was seen when it was pressed: the task may be drawn again while its answer is on the way.
  const seen = a.decided || a.phase !== "idle" || a.notice ? lookSeen(key) ?? look : look;
  const name = seen?.holder.name ?? "", asked = !!asker && asker === meId;
  const ports: LookPorts<Task> = {
    read: () => api.task(task.id),
    board: async () => ({ columns: board.current.columns, doneColumn: boardDoneColumn(board.current) }),
    // Naming the holder it has already changes nothing, and has the portal refuse when somebody else got it meanwhile.
    move: (t, column) => api.updateTask(t.id, { column, assignee: t.assignee, base: t }),
    comments: () => api.comments(task.id), comment: async (body) => { const c = await api.addComment(task.id, body); if (c?.id && isOpen()) onSaid(c); return c; }, reason: explain,
  };
  const input = (about: LookInput<Task>["seen"]): LookInput<Task> => ({ ports, meId, asker, seen: { holder: about.holder, note: about.note },
    onRead: (t) => { if (isOpen() && t.id === task.id && t.updatedAt !== task.updatedAt) onRead(t); }, onMoved: (t) => { if (isOpen()) onRead(t as Task); } });
  /** What was answered in an earlier round goes a moment after the new question is drawn: a press in between is for the new one. */
  const next = () => { const was = answerAt(key); if (was.phase === "done" && look?.is === "waiting" && was.doneAt < look.at) dropLook(key); };
  const run = async (work: (about: LookInput<Task>) => Promise<void>) => {
    next();
    if (!seen || !canEdit || locked || !isOpen() || answerAt(key).phase === "sending") return;
    pressed.current = true;
    const { holder } = seen;
    await work(input(seen));
    const now = answerAt(key);
    if (now.phase === "done") { mini.ui.toast(toldWords(now.decided, holder.name, asked)); if (isOpen()) onCheck(); return; }
    if (isOpen()) onCheck();
    else mini.ui.toastError(now.decided ? `The task is open again, but ${holder.name ? `${holder.name} was not told yet` : "your words are not on it yet"}. Open it to try again.` : now.notice);
  };
  const good = () => void run((x) => sayLooksGood(key, x));
  const missing = () => void run((x) => sayNotYet(key, x));
  const check = () => void run(() => checkAnswer(key, ports, meId));
  const box = (open: string) => { next(); if (answerAt(key).phase !== "idle") return; pressed.current = true; setAnswer(key, { open, notice: "" }); };
  const drop = () => { pressed.current = true; dropLook(key); };

  // In a list the box may open below what shows.
  useEffect(() => { if (row && asks) top.current?.scrollIntoView?.({ block: "nearest" }); }, [row, asks]);

  /** "This is it" was one press too soon. */
  const afterAll = () => { dropLook(key); pressed.current = true; setAnswer(key, { open: "missing" }); };

  const giver = look?.giver.id === meId, holder = look?.holder.id === meId;
  let shown: ComponentChildren = null;
  /** A card that asks for an answer, or an answer that did not get through. */
  let must = false;
  if (canEdit && seen && a.decided && a.phase !== "done") {
    must = true;
    shown = (
      <section class="ho-card" aria-label={name ? `${name} was not told yet` : "Your words were not sent yet"}>
        <p class="ho-words"><b class="ho-title">{name ? `The task is open again and still with ${name}, but ${name} was not told yet.` : "The task is open again, but your words are not on it yet."}</b></p>
        <p class="ho-words lo-words">{a.text}</p>
        <ErrorNote error={a.notice} />
        <div class="ho-acts">
          <Button kind="primary" size="sm" busy={sending} disabled={sending || locked} onClick={unclear ? check : missing}>{sending ? "Sending…" : unclear ? "Check again" : name ? `Tell ${name} again` : "Send again"}</Button>
          <Button size="sm" disabled={sending} onClick={drop}>Leave it out</Button>
        </div>
      </section>
    );
  } else if (canEdit && look?.asker && giver && look.is === "waiting" && a.phase === "done") {
    // The answer is there, and the comments that say so are still to be read again.
    shown = <p class="ho-line"><Icon name="check" size={12} /><span>{a.decided ? "You said what is missing" : "You said that this is it"}</span></p>;
  } else if (canEdit && look?.asker && giver && (look.is === "waiting" || (look.is === "good" && asks))) {
    must = true;
    const off = sending || locked, to = look.holder.name;
    // In a list, what is linked stands above the question already.
    const what = row ? linkedOff(look.what ?? "") : look.what;
    shown = (
      <LookCard label={ASKED_WORDS} name={row ? "" : to} title={ASKED_WORDS} onEscape={asks && !sending ? () => box("") : undefined}>
        {what && <NoteWords words={what} people={data.people} />}
        {asks && <TextArea label="What is missing?" rows={row ? 2 : 3} maxLength={MOST} required value={a.text} disabled={sending || unclear} onInput={(text) => setAnswer(key, { text })} />}
        <ErrorNote error={a.notice || null} />
        <div class="ho-acts">
          {unclear ? <Button size="sm" disabled={locked} onClick={check}>Check again</Button>
            : asks ? <>
              <Button kind="primary" size="sm" busy={sending} disabled={off || !a.text.trim()} onClick={missing}>{sending ? "Sending…" : "Send it back"}</Button>
              <Button size="sm" disabled={sending} onClick={() => box("")}>Back</Button>
            </> : <>
              <Button kind="primary" size="sm" busy={sending} disabled={off} onClick={good}>{sending ? "Sending…" : "This is it"}</Button>
              <Button size="sm" disabled={off} onClick={() => box("missing")}>Not quite…</Button>
            </>}
        </div>
        {(asks || !row) && <p class="ho-note">{asks ? `The task is opened again${to ? ` and ${to} is told` : ""}. Everyone on ${row ? "that" : "this"} board can read it.` : to ? `${to} will be told your answer.` : "Your answer goes on the task."}</p>}
      </LookCard>
    );
  } else if (canEdit && look?.is === "waiting" && giver && !look.asker) {
    must = true;
    const off = sending || locked;
    shown = (
      <LookCard label={`${look.holder.name} finished this`} name={look.holder.name} title={`${look.holder.name} finished this`} onEscape={asks && !sending ? () => box("") : undefined}>
        {look.what && <NoteWords words={look.what} people={data.people} />}
        {asks && <TextArea label="What is missing?" rows={3} maxLength={MOST} required value={a.text} disabled={sending || unclear} onInput={(text) => setAnswer(key, { text })} />}
        <ErrorNote error={a.notice || null} />
        <div class="ho-acts">
          {unclear ? <Button size="sm" disabled={locked} onClick={check}>Check again</Button>
            : asks ? <>
              <Button kind="primary" size="sm" busy={sending} disabled={off || !a.text.trim()} onClick={missing}>{sending ? "Sending…" : "Not finished yet"}</Button>
              <Button size="sm" disabled={sending} onClick={() => box("")}>Back</Button>
            </> : <>
              <Button kind="primary" size="sm" busy={sending} disabled={off} onClick={good}>{sending ? "Sending…" : "Looks good"}</Button>
              <Button size="sm" disabled={off} onClick={() => box("missing")}>Not finished yet…</Button>
            </>}
        </div>
        <p class="ho-note">{asks ? `The task goes back to ${look.holder.name}, who will be told what is missing. Everyone on this board can read it.` : `${look.holder.name} will be told your answer.`}</p>
      </LookCard>
    );
  } else if (a.notice && a.phase === "idle" && seen) {
    // It changed while the answer was being given. What was typed is still there to copy.
    must = true;
    shown = (
      <section class="ho-card" aria-label="Your answer was not sent">
        <p class="ho-words" role="alert"><b class="ho-title">{a.notice}</b></p>
        {a.text.trim() && <p class="ho-words lo-words"><span class="muted">What you wrote</span>{a.text}</p>}
        <div class="ho-acts"><Button size="sm" onClick={drop}>Dismiss</Button></div>
      </section>
    );
  } else if (look?.is === "missing") {
    const { answer } = look;
    shown = holder ? (
      <LookCard label={`${look.giver.name} says this is not ${look.asker ? "quite it" : "finished"} yet`} name={look.giver.name} title={`${look.giver.name} says this is not ${look.asker ? "quite it" : "finished"} yet`}>
        <NoteWords words={look.missing} people={data.people} />
        {canEdit && answer && <div class="ho-acts"><Button size="sm" disabled={locked} onClick={() => onAsk(answer)}>Reply</Button></div>}
      </LookCard>
    ) : <p class="ho-line"><Icon name="user" size={12} /><span>{giver ? "You said" : `${look.giver.name} said`} what is missing: <CommentText text={look.missing} people={data.people} /></span></p>;
  } else if (look?.is === "good") {
    shown = <p class={`ho-line${holder ? " lo-good" : ""}`}><Icon name="check" size={holder ? 14 : 12} /><span>{look.asker ? (giver ? "You said that this is it" : `${look.giver.name} asked for this and says this is it`) : giver ? "You said that it looks good" : `${look.giver.name} says it looks good`}</span>
      {look.asker && giver && canEdit && <LinkButton label="Not quite: say what is missing" underline="always" onClick={afterAll}>Not quite…</LinkButton>}</p>;
  }

  return {
    top: shown && <div ref={top} class="ho" tabIndex={-1}>{shown}</div>,
    must,
    /** The card says what was done, so the note under it does not say it again. */
    saysWhat: must && look?.is === "waiting",
    sending,
    busy: () => answerAt(key).phase === "sending",
    /** Something is being written or sent: what a teammate opens does not take the sheet away. */
    pending: () => { const n = answerAt(key); return n.phase === "sending" || n.phase === "unclear" || !!n.open || (!!n.decided && n.phase !== "done"); },
  };
}

/** Escape closes the box that asks what is missing, not the sheet under it; what was typed stays. */
function LookCard({ label, name, title, onEscape, children }: { label: string; name: string; title: string; onEscape?: (() => void) | undefined; children: ComponentChildren }) {
  return (
    <section class="ho-card" aria-label={label}>
      {onEscape && <EscapeTo onEscape={onEscape} />}
      <div class="ho-head">{name && <Avatar name={name} size={22} />}<b class="ho-title">{title}</b></div>
      {children}
    </section>
  );
}
function EscapeTo({ onEscape }: { onEscape: () => void }) {
  const at = useRef<HTMLSpanElement>(null);
  useFocusScope(at, { autofocus: false, restore: false, onEscape });
  return <span ref={at} hidden />;
}

/** The same question and what came of it, under a task's row in a list: this person asked for the task with a request form. */
export function AskerLook(p: { task: Task; data: BoardData; comments: Comment[] | null; meId: string; api: BoardApi; onRead: (t: Task) => void; onSaid: (c: Comment) => void; onCheck: () => void }) {
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return <>{useLookOver({ ...p, asker: p.meId, row: true, isOpen: () => here.current, locked: false, onAsk: () => {} }).top}</>;
}
