// Handing a team task to somebody with a note, and their answer. The note, "I have this" and "Giving this back" are ordinary
// comments (@mini/briefs/handover), so Portal shows the same thing. `useHandOver` keeps what is being written and sent; the
// task sheet places its three parts: `top` over the fields, `button` under the assignee and `dialog` over the sheet.
//
// Giving a task and sending the note are two writes. The task goes first, and only from the person it was with. If the note
// then fails it stays here with "Send the note again", and nothing says that it was sent.
import { useAway } from "./useAway";
import { AwayInstead } from "./AwayInstead";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { AskLeave, Avatar, Button, Dialog, ErrorNote, Icon, Listbox, TextArea } from "@mini/kit";
import { userAddress } from "@mini/types";
import { giveBackBody, handoverBody, openAsk, remindedWords, takeBody } from "@mini/briefs/handover";
import { namesById } from "./boardPeople";
import { assignedUserId, assigneeName, boardDoneColumn, dayString, explain, isAssignedTo } from "./core";
import type { BoardData, Comment, Person, Task } from "./core";
import type { BoardApi } from "./portal";
import { onlyHere } from "./offlineBoard";
import { handOver } from "./room";
import { standing } from "./handing";
import { RemindRow, lateAsk } from "./Remind";
import "./handOver.css";

/** A comment is at most 4000 characters, with both lines in it. */
const LINE = 1500;
interface Form { mode: "over" | "back"; to: string; stands: string; next: string; why: string }
/** The task went, its note did not. */
interface Unsent { to: string; name: string; back: boolean; body: string; lines: string[]; since: number; error: string }

const sentAs = (c: Comment, task: string, me: string, body: string) => c?.taskId === task && c.author?.id === me && c.body === body;
/** Posts `body` and makes sure the answer is that comment. */
export async function sayOn(api: Pick<BoardApi, "addComment">, task: string, me: string, body: string): Promise<Comment> {
  const c = await api.addComment(task, body);
  if (typeof c?.id !== "string" || !c.id || !sentAs(c, task, me, body)) throw new Error("Board could not confirm that it was sent. Check the comments before trying again.");
  return c;
}
/** Who has the task now, when a teammate gave it to somebody else first. */
const elsewhere = (e: unknown): Pick<Task, "assignee" | "assigneeLabel"> | null => {
  const d = (e as { detail?: { reason?: string; field?: string; current?: unknown } } | null)?.detail;
  return d?.reason === "field_conflict" && d.field === "assignee" ? { assignee: (typeof d.current === "string" ? d.current : null) as Task["assignee"], assigneeLabel: null } : null;
};

export function useHandOver({ task, data, comments, meId, api, isOpen, locked, unsaved, picked, onGiven, onSaid, onAsk, onCheck, onRows }: {
  task: Task; data: BoardData; comments: Comment[] | null; meId: string; api: BoardApi;
  isOpen: () => boolean;
  /** The sheet is saving, or asking about a draft. */
  locked: boolean;
  /** Edits of the sheet that are not saved. They stay in it: handing over saves nothing but who has the task. */
  unsaved: boolean;
  /** The person chosen in the assignee list and not saved yet: the one to offer first. */
  picked: string | null;
  onGiven: (t: Task) => void; onSaid: (c: Comment) => void; onAsk: (commentId: string) => void; onCheck: () => void;
  onRows: (rows: Comment[], sent: boolean) => void;
}) {
  const on = !data.board.personal;
  const { people } = data, canEdit = data.can.write;
  const away = useAway(people, meId, dayString(new Date()), on && canEdit && task.column !== boardDoneColumn(data.board));
  const names = useMemo(() => namesById(people, meId), [people, meId]);
  const known = (id: string) => people.find((p) => p.id === id);
  const nameOf = (id: string) => known(id)?.name ?? comments?.find((c) => c.author.id === id)?.author.name ?? "A teammate";

  const [form, paintForm] = useState<Form | null>(null);
  const formNow = useRef<Form | null>(null);
  const setForm = (next: Form | null) => { formNow.current = next; paintForm(next); };
  const [asking, setAsking] = useState(false); // "Discard your note?"
  const [unsent, setUnsent] = useState<Unsent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, paintSending] = useState(false);
  const busy = useRef(false);
  const setBusy = (now: boolean) => { busy.current = now; paintSending(now); };
  /** The holder Portal named when it refused, until the board shows the task again. */
  const [moved, setMoved] = useState<{ seen: number; now: Pick<Task, "assignee" | "assigneeLabel"> }>();
  const base: Task = moved?.seen === task.updatedAt ? { ...task, ...moved.now } : task;
  const holder = assignedUserId(base);
  const hasIt = (t: Pick<Task, "assignee" | "assigneeLabel">) => {
    const id = assignedUserId(t);
    return id === meId ? "You have" : id ? `${nameOf(id)} has` : t.assignee || t.assigneeLabel ? "A bot has" : "Nobody has";
  };
  /** Only its holder can give a task back; it may have gone on while they wrote. */
  const gone = holder !== meId;
  const holderName = holder ? nameOf(holder) : base.assignee || base.assigneeLabel ? assigneeName(base) : null;

  const top = useRef<HTMLDivElement>(null);
  const [answered, setAnswered] = useState(0);
  // The button that was pressed goes with its card: the keyboard stays with what is said instead.
  useEffect(() => { if (answered && document.activeElement === document.body) top.current?.focus({ preventScroll: true }); }, [answered]);

  const s = useMemo(() => on && comments && task.column !== boardDoneColumn(data.board) ? standing(task, comments) : undefined, [on, comments, task, data.board]);

  const say = async (body: string) => { const c = await sayOn(api, task.id, meId, body); if (isOpen()) onSaid(c); return c; };

  const give = async (f: Form) => {
    const to = userAddress(f.to), person = known(f.to);
    const back = f.mode === "back";
    if (busy.current || !isOpen() || locked || !canEdit || !to || !person || (back && gone)) return;
    const body = back ? giveBackBody(f.to, f.why) : handoverBody(f.to, f);
    const lines = back ? [f.why.trim()] : [f.stands.trim() && `Where it stands: ${f.stands.trim()}`, f.next.trim() && `What is next: ${f.next.trim()}`];
    setBusy(true); setError(null);
    let given: Task;
    try { given = await handOver(api, base, to); }
    catch (e) {
      if (!isOpen()) return;
      const now = elsewhere(e);
      setBusy(false);
      if (!now) { setError(explain(e)); return; }
      setMoved({ seen: task.updatedAt, now });
      setError(back ? null : `${hasIt(now)} this task now. Somebody changed it while you were writing. Press Hand over again to give it to ${person.name}.`);
      return;
    }
    // From here the task is theirs. The note goes out even if the sheet is gone: it is part of the same press.
    if (isOpen()) onGiven(given);
    try {
      const waits = onlyHere((await say(body)).id);
      if (isOpen()) { setBusy(false); setForm(null); setUnsent(null); setAnswered((n) => n + 1); }
      mini.ui.toast(waits ? `Not sent yet. ${person.name} gets this when you are online.` : back ? `Given back to ${person.name}` : `Handed over to ${person.name}`);
    } catch (e) {
      if (!isOpen()) { mini.ui.toastError(`${person.name} has the task now, but your note was not sent.`); return; }
      setBusy(false); setForm(null); setAnswered((n) => n + 1);
      setUnsent({ to: f.to, name: person.name, back, body, lines: lines.filter(Boolean), since: given.updatedAt, error: explain(e) });
    }
  };
  /** The first try may have arrived with its answer lost, so the comments are read before the note goes again. */
  const again = async (u: Unsent) => {
    if (busy.current || !isOpen()) return;
    setBusy(true);
    try {
      const there = (await api.comments(task.id)).find((c) => sentAs(c, task.id, meId, u.body) && c.createdAt >= u.since);
      if (!isOpen()) return;
      if (there) onSaid(there); else await say(u.body);
      if (!isOpen()) return;
      setUnsent(null); setAnswered((n) => n + 1);
      mini.ui.toast(`${u.name} has your note`);
    } catch (e) { if (isOpen()) setUnsent({ ...u, error: explain(e) }); }
    finally { if (isOpen()) setBusy(false); }
  };
  const take = async (giver: string) => {
    if (busy.current || !isOpen() || locked || !canEdit) return;
    setBusy(true); setError(null);
    try { await say(takeBody(known(giver)?.id)); if (isOpen()) setAnswered((n) => n + 1); }
    catch (e) { if (isOpen()) { setError(explain(e)); onCheck(); } } // it may have arrived: read the comments again
    finally { if (isOpen()) setBusy(false); }
  };

  /** The words the form opened with: those of a hand-over nobody answered are not lost with it. */
  const start = useRef("");
  const wordsIn = (f: Form | null) => JSON.stringify(f && [f.stands, f.next, f.why]);
  const written = (f: Form | null) => !!f && !!(f.stands.trim() || f.next.trim() || f.why.trim());
  const open = (f: Form) => { if (busy.current || locked || !isOpen()) return; setError(null); setAsking(false); start.current = wordsIn(f); setForm(f); };
  const leave = () => { if (busy.current) return; if (written(formNow.current) && wordsIn(formNow.current) !== start.current && !asking) setAsking(true); else { setAsking(false); setForm(null); setError(null); } };
  const change = (part: Partial<Form>) => { if (formNow.current && !busy.current) setForm({ ...formNow.current, ...part }); };

  /** The one who covers may be the one who has it. */
  const mayTake = (p: Person | null) => (p && p.id !== holder ? p : null);
  const options = people.flatMap((p) => { const to = userAddress(p.id); return to && p.id !== meId && (p.id !== holder || p.id === form?.to) ? [{ value: p.id, label: names.get(p.id) ?? p.name, ...(away.beside(p.id, task.due) ? { sub: away.beside(p.id, task.due) } : {}) }] : []; });
  const canHand = on && canEdit && !unsent && task.column !== boardDoneColumn(data.board) && options.length > 0;
  const first = picked && options.some((o) => o.value === picked) ? picked : "";

  const mine = !!s && isAssignedTo(task, meId) && s.to === meId;
  const giver = s && nameOf(s.giver), receiver = s && nameOf(s.to), h = s?.handover;
  const quietLine = !s ? null
    : s.answer === "returned" ? `${s.to === meId ? "You gave this back" : `Came back from ${receiver}`}${s.why ? `: ${s.why}` : ""}`
    : s.wantedBack && !mine ? `${s.giver === meId ? "You asked" : `${giver} asked`} ${receiver} for it back`
    : s.answer === "taken" ? (mine ? "You have this" : `${receiver} has this`)
    : !mine && (h || s.giver === meId) ? `${receiver} has not answered yet` : null;

  // Nobody answered for a few days: whoever gave it can remind them, or give it to somebody else with the same words.
  const late = s && !mine && s.answer === "waiting" && !s.replied && !s.wantedBack && h && h.to === holder ? lateAsk(comments, "answer", task, meId) : undefined;
  const reminded = mine && h ? remindedWords(openAsk(comments ?? [], "answer")?.remindedAt, Date.now()) : "";

  const shown = !on ? null : unsent ? (
    <section class="ho-card" aria-label="Note not sent">
      <div role="alert"><b class="ho-title">{isAssignedTo(task, unsent.to) ? `${unsent.name} has this task now, but your note was not sent.` : `Your note to ${unsent.name} was not sent, and somebody else has this task now.`}</b> <span class="muted">{unsent.error}</span></div>
      {unsent.lines.map((l) => <p key={l} class="ho-words">{l}</p>)}
      <div class="ho-acts">
        {isAssignedTo(task, unsent.to) && <Button size="sm" disabled={sending} busy={sending} onClick={() => void again(unsent)}>{sending ? "Sending…" : "Send the note again"}</Button>}
        <Button size="sm" disabled={sending} onClick={() => { if (!busy.current) setUnsent(null); }}>Leave it out</Button>
      </div>
    </section>
  ) : s && mine && s.wantedBack ? (
    <section class="ho-card" aria-label={`${giver} asked for this back`}>
      <div class="ho-head"><Avatar name={giver ?? ""} size={22} /><b class="ho-title">{giver} asked for this back</b></div>
      {canEdit && known(s.giver) && <>
        <div class="ho-acts">
          <Button size="sm" disabled={sending || locked} onClick={() => open({ mode: "back", to: s.giver, stands: "", next: "", why: "" })}>Give back</Button>
          <Button size="sm" disabled={sending || locked} busy={sending && !form} onClick={() => void take(s.giver)}>I still have this</Button>
        </div>
        <p class="ho-note">{giver} will be told your answer.</p>
      </>}
      {!form && <ErrorNote error={error} />}
    </section>
  ) : s && mine && s.answer === "waiting" ? (
    <section class="ho-card" aria-label={`${giver} handed you this`}>
      <div class="ho-head"><Avatar name={giver ?? ""} size={22} /><b class="ho-title">{giver} handed you this</b></div>
      {h?.stands && <p class="ho-words"><span class="muted">Where it stands</span> {h.stands}</p>}
      {h?.next && <p class="ho-words"><span class="muted">What is next</span> {h.next}</p>}
      {h?.know && <p class="ho-words"><span class="muted">Good to know</span> {h.know}</p>}
      {canEdit && <>
        <div class="ho-acts">
          <Button size="sm" disabled={sending || locked} busy={sending && !form} onClick={() => void take(s.giver)}>I have this</Button>
          {h && <Button size="sm" disabled={sending || locked} onClick={() => { if (!busy.current) onAsk(h.id); }}>Ask</Button>}
          {h && known(s.giver) && <Button size="sm" disabled={sending || locked} onClick={() => open({ mode: "back", to: s.giver, stands: "", next: "", why: "" })}>Give back</Button>}
        </div>
        {(known(s.giver) || reminded) && <p class="ho-note">{[known(s.giver) && `${giver} will be told your answer.`, reminded && `${reminded}.`].filter(Boolean).join(" ")}</p>}
      </>}
      {!form && <ErrorNote error={error} />}
    </section>
  ) : late && h ? (
    <RemindRow ask={late} task={task} data={data} meId={meId} api={api} onRows={onRows}>
      {options.length > 0 && <Button size="sm" kind="ghost" haspopup="dialog" disabled={sending || locked} onClick={() => open({ mode: "over", to: "", stands: h.stands, next: h.next, why: "" })}>Hand over to somebody else…</Button>}
    </RemindRow>
  ) : quietLine ? <p class="ho-line"><Icon name={s?.answer === "taken" ? "check" : "user"} size={12} /><span>{quietLine}</span></p> : null;

  const to = form && known(form.to);
  return {
    top: shown && <div ref={top} class="ho" tabIndex={-1}>{shown}</div>,
    button: canHand ? <div class="hand-line"><Button size="sm" kind="ghost" haspopup="dialog" disabled={sending || locked} onClick={() => open({ mode: "over", to: first, stands: "", next: "", why: "" })}>Hand over with a note</Button></div> : null,
    dialog: on && form ? (
      <Dialog title={form.mode === "back" ? `Give this back to ${to?.name ?? "them"}` : "Hand over this task"} sub={task.title} width={420} onClose={leave}
        footer={asking
          ? <AskLeave question="Discard your note?" stay="Keep writing" leave="Discard" onStay={() => setAsking(false)} onLeave={leave} />
          : <><Button disabled={sending} onClick={leave}>Cancel</Button>
            <Button kind="primary" disabled={sending || !to || (form.mode === "back" && gone && !sending)} busy={sending} onClick={() => { if (formNow.current) void give(formNow.current); }}>
              {form.mode === "back" ? (sending ? "Giving back…" : "Give back") : sending ? "Handing over…" : "Hand over"}</Button></>}>
        <div class="ho-form">
          {form.mode === "over" ? <>
            <Listbox label="Hand it to" placeholder="Choose a person" value={form.to} options={options} disabled={sending} onChange={(v) => change({ to: v })}
              hint={holder === meId ? undefined : holderName ? `${holderName} has it now.` : undefined} />
            <TextArea label="Where it stands (optional)" rows={2} maxLength={LINE} placeholder="What is done so far" value={form.stands} disabled={sending} onInput={(v) => change({ stands: v })} />
            <TextArea label="What is next (optional)" rows={2} maxLength={LINE} placeholder="The first thing to do" value={form.next} disabled={sending} onInput={(v) => change({ next: v })} />
          </> : <TextArea label="Why (optional)" rows={2} maxLength={LINE} placeholder="What stands in the way" value={form.why} disabled={sending} onInput={(v) => change({ why: v })} />}
          {to && form.mode === "over" && away.line(to.id, task.due) && <p class="ho-note">{away.line(to.id, task.due)}.</p>}
          {to && form.mode === "over" && <AwayInstead cover={mayTake(away.cover(to.id, task.due))} name={names.get(to.id) ?? to.name} disabled={sending} onChoose={(p) => { change({ to: p.id }); document.querySelector<HTMLElement>(".ho-form .mini-listbox")?.focus(); }} />}
          {to && <p class="ho-note" role="status">{names.get(to.id) ?? to.name} will be told. Everyone on this board can read the note in the comments.</p>}
          {unsaved && <p class="ho-note">Your other changes to this task are not saved. They stay open here, and {to?.name ?? "others"} will not see them until you save.</p>}
          <ErrorNote error={form.mode === "back" && gone && !sending ? `${hasIt(base)} this task now, so there is nothing to give back.` : error} />
        </div>
      </Dialog>
    ) : null,
    /** A dialog is up, or a write is on its way: the sheet's own keys and buttons wait. */
    open: !!form || sending,
    /** A hand-over nobody answered is here with its reminder: asking how it goes would be the same question twice. */
    waits: !!late,
    /** Something here waits for an answer, so it shows whatever else is said about the task. */
    must: !!unsent || !!(s && mine && s.wantedBack),
    /** The note that did not go out: saving would close the sheet over it. */
    unsent: !!unsent,
    busy: () => busy.current,
    words: () => unsent?.lines.join("\n") || [formNow.current?.stands, formNow.current?.next, formNow.current?.why].filter((w) => w?.trim()).join("\n"),
    pending: () => busy.current || !!unsent || !!formNow.current,
  };
}
