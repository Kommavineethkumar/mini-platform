// In the task sheet of a team board: what was done, said when the task was finished; who holds each blocker, with one short
// question to them; and the tasks that wait on this one. A question is a comment on the blocker, sent only by its button.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Icon, ago, useFocusScope } from "@mini/kit";
import { finishedNote, readyNote } from "@mini/briefs/handover";
import type { BlockedBy, BoardData, Comment, Person, Task } from "./core";
import { boardDoneColumn } from "./core";
import { CommentText } from "./LinkedText";
import { reviewColumnOf } from "./reviewAsk";
import { tellOnce, type TellApi } from "./tellOnce";
import { askBody, holderOf, holderWords, waitingOn, type Holder } from "./whoWaits";
import "./waits.css";

/** Notes longer than this open with "Show all". */
const LONG = 320;

/** What somebody wrote, in its own lines; a long one opens with "Show all". */
export function NoteWords({ text, people }: { text: string; people: Person[] }) {
  const [all, setAll] = useState(false);
  const long = text.length > LONG || text.split("\n").length > 5;
  return <>
    <div class="done-note-words" data-cut={long && !all ? "" : undefined}><CommentText text={text} people={people} /></div>
    {long && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll((v) => !v)}>{all ? "Show less" : "Show all"}</Button>}
  </>;
}
/** The newest note of one kind, with who wrote it and when. Nothing for a note without words. */
function SaidNote({ title, read, data, comments, ready }: { title: string; read: (c: Comment) => string | undefined; data: BoardData; comments: readonly Comment[] | null; ready?: boolean }) {
  const note = useMemo(() => (comments ?? []).filter((c) => read(c) !== undefined).sort((a, b) => b.createdAt - a.createdAt)[0], [comments, read]);
  const words = note && read(note);
  if (!note || !words) return null;
  return (
    <section class={`done-note mini-settle-sm${ready ? " ready" : ""}`} aria-label={title}>
      <h3 class="cap">{title}</h3>
      <NoteWords text={words} people={data.people} />
      <div class="muted done-note-by"><Icon name={ready ? "eye" : "check"} size={12} /> {note.author.name} · {ago(note.createdAt)}</div>
    </section>
  );
}
interface NoteProps { task: Task; data: BoardData; comments: readonly Comment[] | null }
/** "What was done", on a task that is in Done. */
export const FinishedNote = ({ task, data, comments }: NoteProps) =>
  data.board.personal || task.column !== boardDoneColumn(data.board) ? null : <SaidNote title="What was done" read={finishedNote} data={data} comments={comments} />;
/** "What to look at", on a task that waits for a review. */
export const ReadyNote = ({ task, data, comments }: NoteProps) =>
  data.board.personal || task.column !== reviewColumnOf(data.board, boardDoneColumn(data.board)) ? null : <SaidNote title="What to look at" read={readyNote} data={data} comments={comments} ready />;

/** Rows before "Show n more". */
const SHOWN = 5;

/** "Waiting on this": the open tasks that wait on this one, and who has each. Nothing once this task is done. */
export function WaitingOnThis({ task, data, meId, onOpen }: { task: Task; data: BoardData; meId: string; onOpen?: ((id: string) => void) | undefined }) {
  const done = boardDoneColumn(data.board);
  const rows = useMemo(() => waitingOn(data.tasks, task.id, done), [data.tasks, task.id, done]);
  const [all, setAll] = useState(false);
  if (data.board.personal || task.column === done || !rows.length) return null;
  const more = rows.length - SHOWN;
  return (
    <section class="blockers waits-on" aria-label="Waiting on this">
      <h3 class="cap">Waiting on this</h3>
      <ul class="dep-list">
        {(all || more <= 1 ? rows : rows.slice(0, SHOWN)).map((t) => (
          <li key={t.id}>
            {onOpen ? <button type="button" class="dep-t dep-open" title={`Open ${t.title}`} onClick={() => onOpen(t.id)}>{t.title}</button> : <span class="dep-t">{t.title}</span>}
            <span class="dep-by muted">{holderWords(holderOf(t, data.people, meId))}</span>
          </li>
        ))}
      </ul>
      {more > 1 && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show ${more} more`}</Button>}
    </section>
  );
}

/** Who has a blocker, for the dialog that says why a card stays. Undefined for one this person cannot see on the board. */
export const holderSays = (data: Pick<BoardData, "board" | "tasks" | "people">, meId: string) => (id: string): string | undefined => {
  const task = data.board.personal ? undefined : data.tasks.find((t) => t.id === id);
  return task && holderWords(holderOf(task, data.people, meId));
};

// ---- one question about a blocker

/** A question that was sent is not offered again for a day. */
const AGAIN_MS = 86_400_000;
interface Ask { open: boolean; text: string; sending?: boolean; error?: string; /** It may have been posted: the same words go again. */ unsure?: { holder: string; body: string; since: number }; asked?: { holder: string; name: string; at: number } }
const NOTHING: Ask = { open: false, text: "" };
// Kept for as long as the page is open, not with the sheet: a question half typed is still there when the task is opened
// again, and one that was sent, or is on its way, cannot be sent a second time from a new sheet.
const asks = new Map<string, Ask>();
const watching = new Set<() => void>();
const keep = (key: string, next: Partial<Ask>) => { asks.set(key, { ...NOTHING, ...asks.get(key), ...next }); for (const w of watching) w(); };

const keyOf = (ask: AskContext, task: Task, blocker: BlockedBy) => JSON.stringify([ask.meId, task.id, blocker.id]);

export interface AskContext { api: TellApi; people: Person[]; meId: string }

/** Under a blocker that is not done: who has it, and "Ask Ben". Nothing for a blocker that is not on this person's board. */
export function BlockerHolder({ task, blocker, tasks, ask, canAsk }: { task: Task; blocker: BlockedBy; tasks: Task[]; ask: AskContext; canAsk: boolean }) {
  const [, paint] = useState(0);
  useEffect(() => { const w = () => paint((n) => n + 1); watching.add(w); return () => { watching.delete(w); }; }, []);
  const root = useRef<HTMLDivElement>(null);
  /** The question was opened here and now: it has the keyboard. One left open last time does not take it from the sheet. */
  const pressed = useRef(false);
  const held = tasks.find((t) => t.id === blocker.id);
  const sent = asks.get(keyOf(ask, task, blocker))?.asked?.at;
  const wasSent = useRef(sent);
  // The form goes once the question is sent: the keyboard stays here, with the line that says so.
  useEffect(() => {
    if (sent !== wasSent.current && document.activeElement === document.body) root.current?.querySelector<HTMLElement>(".dep-asked")?.focus({ preventScroll: true });
    wasSent.current = sent;
  }, [sent]);
  if (!held || blocker.done) return null;
  const holder = holderOf(held, ask.people, ask.meId);
  const key = keyOf(ask, task, blocker);
  const now = asks.get(key) ?? NOTHING;
  const asked = holder.kind === "person" && now.asked?.holder === holder.id && Date.now() - now.asked.at < AGAIN_MS ? now.asked : undefined;
  return (
    <div ref={root} class="dep-who">
      <span class="dep-by muted">{holderWords(holder)}</span>
      {asked ? <span class="dep-asked" role="status" tabIndex={-1}><Icon name="check" size={12} /> Asked {asked.name} {ago(asked.at)}</span>
        : canAsk && holder.kind === "person" && <Button size="sm" kind="ghost" class="dep-ask" title={`Ask ${holder.name} about ${blocker.title}`} label={`Ask ${holder.name} about ${blocker.title}`} expanded={now.open} onClick={() => { pressed.current = !now.open; keep(key, { open: !now.open }); }}><span class="ell">Ask {holder.name}</span></Button>}
      {!asked && canAsk && now.open && holder.kind === "person" && <AskForm key={key} k={key} now={now} holder={holder} title={task.title} blocker={blocker} ask={ask} start={pressed.current} />}
    </div>
  );
}

function AskForm({ k, now, holder, title, blocker, ask, start }: { start: boolean; k: string; now: Ask; holder: Extract<Holder, { kind: "person" }>; title: string; blocker: BlockedBy; ask: AskContext }) {
  // The words may already be with whoever had it then: they stay as they are until that is known.
  const unsure = now.unsure?.holder === holder.id ? now.unsure : undefined;
  const locked = !!now.sending || !!unsure;
  const send = async () => {
    const last = asks.get(k) ?? NOTHING;
    if (last.sending || last.asked?.holder === holder.id && Date.now() - last.asked.at < AGAIN_MS || !last.text.trim()) return;
    const retry = last.unsure?.holder === holder.id ? last.unsure : undefined;
    const body = retry?.body ?? askBody(holder.id, last.text, title), since = retry?.since ?? Date.now();
    keep(k, { sending: true, error: undefined });
    const told = await tellOnce(ask.api, { taskId: blocker.id, body, meId: ask.meId, since, check: !!retry });
    if (told.ok) keep(k, { ...NOTHING, sending: false, unsure: undefined, asked: { holder: holder.id, name: holder.name, at: Date.now() } });
    else keep(k, { sending: false, error: told.error, unsure: told.unsure ? { holder: holder.id, body, since } : undefined });
  };
  // Escape closes the question, not the sheet under it; what was typed stays.
  const form = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (start) input.current?.focus({ preventScroll: true }); }, []);
  useFocusScope(form, { autofocus: false, restore: false, onEscape: () => {
    const back = form.current?.closest(".dep-who")?.querySelector<HTMLElement>(".dep-ask");
    keep(k, { open: false });
    back?.focus({ preventScroll: true });
  } });
  return (
    <div ref={form} class="dep-ask-form">
      <div class="dep-ask-line">
        <input class="inp sm" aria-label={`Your question to ${holder.name}`} placeholder="What do you want to know?" value={now.text} maxLength={500} readOnly={locked}
          ref={input} onInput={(e) => { if (!locked) keep(k, { text: e.currentTarget.value }); }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey) return;
            e.preventDefault();
            if (!e.repeat) void send();
          }} />
        <Button size="sm" icon="send" busy={!!now.sending} disabled={!now.text.trim()} onClick={() => void send()}><span class="ell">{now.sending ? "Sending…" : unsure ? "Try again" : `Send to ${holder.name}`}</span></Button>
      </div>
      <span class="muted">Goes to {holder.name} as a comment on “{blocker.title}”, where the board can read it.</span>
      <ErrorNote error={now.error} />
    </div>
  );
}
