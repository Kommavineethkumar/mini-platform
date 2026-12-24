// "Ask how it's going" on screen: in the task sheet the button beside the person, the answer row on top for whoever was
// asked, the same row under the person for a holder nobody asked, the latest answer, and help for a holder who is stuck (StuckHelp.tsx); on the board one quiet line on a card, and the button under a card that went quiet.
// The words and the rules are in howGoing.ts. Nothing here writes without a press, and nothing asks the portal on a clock.
import { createContext } from "preact";
import type { ComponentChildren } from "preact";
import { useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, DateField, ErrorNote, Icon, ago, useFocusScope } from "@mini/kit";
import { stuckOf } from "@mini/briefs/handover";
import { mini } from "@mini/sdk";
import { bare, assignedUserId, boardDoneColumn } from "./core";
import type { BoardData, Column, Comment, Person, Task } from "./core";
import type { BoardApi } from "./portal";
import type { KvStore } from "./personal";
import { MAX_DEPENDENCIES } from "./plan";
import { AGAIN_MS, NOTHING_SAID, SAYS, SAY_ICON, SAY_WORDS, WORDS_MAX, answerOnce, answerWords, askOnce, askedWords, askers, giverOf, goingOf, nameIn, packRows, parseRows, saidOf } from "./howGoing";
import type { Going, Row, Say, Sent } from "./howGoing";
import { StuckHelp, helpLine } from "./StuckHelp";
import "./askProgress.css";

export const ASK = "Ask how it's going";
export const TELL = "Say how it's going";
/** Inside a sentence: "asked just now", "asked 2 h ago". */
const when = (at: number): string => ago(at).replace(/^(?:Just|Yesterday)/, (w) => w.toLowerCase());
const both = (names: string[]): string => names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

// ---------------------------------------------------------------- the task sheet

export function useHowGoing({ task, data, comments, meId, api, isOpen, locked, handing, dating, onRows, onSaved, onCheck, onReply }: {
  task: Task; data: BoardData; comments: Comment[] | null; meId: string; api: BoardApi; isOpen: () => boolean;
  /** The sheet is saving, or asking about a draft. */
  locked: boolean;
  /** Another person is chosen in the sheet and not saved, so it is not clear who would be asked. */
  handing: boolean;
  /** The due date is being changed in the sheet itself. */
  dating: boolean;
  /** The comments as they are now; `sent` when one of them was written here. */
  onRows: (rows: Comment[], sent: boolean) => void;
  onSaved: (t: Task) => void; onCheck: () => void;
  /** Opens a reply to this comment. */
  onReply: (commentId: string) => void;
}) {
  const { people } = data, { columns } = data.board, canEdit = data.can.write;
  const facts = { people, columns, doneColumn: boardDoneColumn(data.board), meId };
  const said = useMemo(() => (comments && !data.board.personal ? saidOf(comments) : null), [comments, data.board.personal]);
  const going = said && goingOf(task, said, facts, Date.now());

  const [words, paintWords] = useState("");
  const wordsNow = useRef("");
  const setWords = (w: string) => { wordsNow.current = w; paintWords(w); };
  const [date, setDate] = useState<{ to: string; seen: string | null; first: string | null } | null>(null);
  const [sending, paintSending] = useState<Say | "ask" | null>(null);
  const busy = useRef(false);
  const setBusy = (now: Say | "ask" | null) => { busy.current = now !== null; paintSending(now); };
  const [error, setError] = useState<string | null>(null);
  /** "I'm stuck" went out: what it waits for can be said next. */
  const [stuck, setStuck] = useState(false);
  const [done, setDone] = useState(0);
  const beside = useRef<HTMLDivElement>(null);
  // What was pressed goes with the answer: the keyboard stays with the line that says it.
  useEffect(() => { if (done && document.activeElement === document.body) beside.current?.focus({ preventScroll: true }); }, [done]);

  const asks = going?.mine ? going.asks : [];
  /** The holder says it by themselves: the row is open under the assignee. A question that comes meanwhile takes it over, with what was typed; closed, it keeps that until it is opened again. */
  const [saying, setSaying] = useState<"" | "open" | "shut">("");
  const canSay = !!going?.mine && !asks.length && canEdit && !handing, telling = saying === "open" && canSay;
  const giver = giverOf(task, facts);
  const free = () => !busy.current && isOpen() && !locked && canEdit;
  const ask = async () => {
    if (!free() || !going || going.mine || going.asked || handing) return;
    setBusy("ask"); setError(null);
    const r = await askOnce(api, { taskId: task.id, to: going.holder.id, meId });
    if (!isOpen()) { if (!r.ok) mini.ui.toastError(`${going.holder.name} was not asked. ${r.error}`); return; }
    setBusy(null);
    if (!r.ok) { setError(r.error); return; }
    onRows(r.rows, r.sent); setDone((n) => n + 1);
  };
  const answer = async (say: Say) => {
    const place = columns.find((c) => c.id === task.column)?.name;
    if (!free() || !(asks.length || telling) || place === undefined) return;
    setBusy(say); setError(null); setStuck(false);
    const r = await answerOnce(api, { task, meId, say, words: wordsNow.current, place, known: new Set(people.map((p) => p.id)), due: date?.to && !dating ? date : undefined, unasked: asks.length ? undefined : giver ? [giver.id] : [] });
    if (!isOpen()) { if (!r.ok) mini.ui.toastError(`Your answer on “${task.title}” was not sent. ${r.error}`); return; }
    setBusy(null);
    if (r.date) { onSaved(r.date); setDate((d) => d && { ...d, seen: r.date?.due ?? null }); }
    if (r.moved) { const { due } = r.moved; setDate((d) => d && { ...d, seen: due, first: due }); }
    if (!r.ok) { setError(r.error); if (!r.moved) onCheck(); return; }
    if (r.sent) { setWords(""); setStuck(say === "stuck"); }
    else if (telling) setWords(""); // an earlier press had arrived: it was these words
    setDate(null); setSaying(""); setDone((n) => n + 1);
    onRows(r.rows, r.sent);
  };

  const names = both(askers(asks).map((id) => nameIn(people, id)));
  const openFinder = () => {
    const box = document.querySelector<HTMLInputElement>(".blockers input[type=search]"), more = box?.closest("details");
    if (!box) return;
    if (more) more.open = true;
    setStuck(false);
    // The box takes words once the part it is in has opened.
    const land = (left: number) => { if (!box.disabled || !left) { box.focus(); box.scrollIntoView?.({ block: "nearest" }); } else requestAnimationFrame(() => land(left - 1)); };
    land(10);
  };

  const fields = <>
    <input class="inp" aria-label="A few words with your answer (optional)" placeholder="A few words (optional)" value={words} maxLength={WORDS_MAX} readOnly={!!sending} onInput={(e) => setWords(e.currentTarget.value)} />
    {date && !dating && <DateField label="New due date, saved with your answer" value={date.to} min="1970-01-01" max="2200-12-31" disabled={!!sending} onInput={(to) => setDate({ ...date, to })} />}
    <div class="ho-acts">
      {SAYS.map((s) => <Button key={s} size="sm" icon={SAY_ICON[s]} disabled={!!sending || locked} busy={sending === s} onClick={() => void answer(s)}>{SAY_WORDS[s]}</Button>)}
      {!dating && <Button size="sm" kind="ghost" disabled={!!sending || locked} onClick={() => setDate(date ? null : { to: task.due ?? "", seen: task.due, first: task.due })}>{task.due ? date ? "Keep the due date" : "Change the due date" : date ? "No due date" : "Add a due date"}</Button>}
    </div>
  </>;
  const row = asks.length > 0 && canEdit ? (
    <section class="ho-card" aria-label="How is this going?">
      <div class="ho-head"><Avatar name={nameIn(people, asks[0]?.by ?? "")} size={22} /><b class="ho-title">{names} asked how this is going</b><span class="muted hg-when">{when(asks.at(-1)?.at ?? 0)}</span></div>
      {fields}
      <p class="ho-note">{names} will be told. Everyone on this board can read your answer in the comments.</p>
      <ErrorNote error={error} />
    </section>
  ) : words.trim() && !(saying && canSay) ? (
    // Answered somewhere else, handed on or finished while they were writing.
    <section class="ho-card" aria-label="Your words were not sent">
      <p class="ho-words" role="status"><span class="muted">{saying && !going?.mine ? "You do not have this task any more" : "Nobody waits for this answer any more"}, so your words were not sent.</span>{words}</p>
      <div class="ho-acts"><Button size="sm" disabled={!!sending} onClick={() => { setWords(""); setDate(null); setError(null); setSaying(""); setDone((n) => n + 1); }}>Discard them</Button></div>
    </section>
  ) : stuck && canEdit && (task.blockedBy?.length ?? 0) < MAX_DEPENDENCIES ? (
    <p class="ho-line"><Icon name="link" size={12} /><span>Is it waiting for another task? <Button size="sm" kind="ghost" onClick={openFinder}>Say what it waits for</Button></span></p>
  ) : null;

  const last = going?.answer;
  const canAsk = !!going && !going.mine && canEdit && !handing;
  const shut = () => { if (!busy.current) { setSaying("shut"); setError(null); } };
  const helping = last?.say === "stuck" && going && comments ? stuckOf(comments, going.holder.id) : undefined;
  /** Just told: help is what they may need, and a new question so soon is a nag. */
  const justStuck = !!helping && Date.now() - helping.at < AGAIN_MS;
  return {
    top: row && <div class="ho">{row}</div>,
    /** Under those, as wide as the assignee: what was said last, help, and the row in which the holder says it by themselves. */
    under: <>
      {last && <p class="hg-line"><Icon name={SAY_ICON[last.say]} size={12} /><span>{answerWords(last, facts, Date.now())}{last.words && <span class="hg-words">{last.words}</span>}</span></p>}
      {helping && <StuckHelp key={helping.id} stuck={helping} task={task} meId={meId} api={api} may={canEdit} locked={locked} isOpen={isOpen} onRows={onRows} onReply={onReply} />}
      {telling && <SayBox onClose={shut}>
      {fields}
        <p class="ho-note">{giver ? `${giver.name} will be told. ` : ""}Everyone on this board can read it{giver ? "" : " on the card and"} in the comments.</p>
      <ErrorNote error={error} />
      </SayBox>}
    </>,
    beside: going && ((canAsk && !justStuck) || (canSay && !telling) || (going.asked && !going.mine)) ? (
      <div ref={beside} class="hg" tabIndex={-1}>
        {going.mine ? null : going.asked ? <p class="hg-line" role="status"><Icon name="chat" size={12} /><span>{askedWords(going.asked, facts, when(going.asked.at))}</span></p>
          : canAsk && !justStuck && <Button size="sm" kind="ghost" icon="chat" disabled={!!sending || locked} busy={sending === "ask"} title={`${going.holder.name} will be told`} onClick={() => void ask()}>{ASK}</Button>}
        {canSay && !telling && <Button size="sm" kind="ghost" icon="chat" disabled={!!sending || locked} onClick={() => { setError(null); setSaying("open"); }}>{TELL}</Button>}
        {!going.mine && <ErrorNote error={error} />}
      </div>
    ) : null,
    busy: () => busy.current,
    words: () => wordsNow.current.trim(),
  };
}

/** Escape or "Close" closes this and not the sheet it is in; the keyboard goes in with it, and back to the button. */
function SayBox({ onClose, children }: { onClose: () => void; children: ComponentChildren }) {
  const at = useRef<HTMLElement>(null);
  useFocusScope(at, { onEscape: onClose, first: "input" });
  return <section ref={at} class="ho-card hg-box" aria-label={TELL} tabIndex={-1}>
    <div class="ho-head"><b class="ho-title">{TELL}</b><Button size="sm" kind="ghost" class="hg-when" onClick={onClose}>Close</Button></div>
    {children}
  </section>;
}

// ---------------------------------------------------------------- the board

/** Tasks whose comments are read at the same time, and the most that are read after opening a board that is new here. */
const AT_ONCE = 2, FIRST = 60;
/** A task whose comments could not be read is tried again after this long, when the board next changes. */
const AGAIN = 60_000;

export interface BoardGoing {
  of(taskId: string): Going | null;
  facts: { people: readonly Person[]; meId: string };
  /** Absent for somebody who can only read. */
  ask?: ((taskId: string) => void) | undefined;
  asking(taskId: string): boolean;
  /** The open task's comments, read there already. */
  heard(taskId: string, rows: readonly Comment[]): void;
}
const QUIET: BoardGoing = { of: () => null, facts: { people: [], meId: "" }, asking: () => false, heard: () => {} };
export const GoingBy = createContext<BoardGoing>(QUIET);

/** One read of a task's comments for everybody who wants the same ones: this line and the unread marks (NewComments.tsx). */
export function useCommentsOnce(api: Pick<BoardApi, "comments">, tasks: readonly Task[]): Pick<BoardApi, "comments"> {
  const now = useRef(tasks);
  now.current = tasks;
  return useMemo(() => {
    const kept = new Map<string, { n: number; rows: Promise<Comment[]> }>();
    return { comments: (id: string) => {
      const n = now.current.find((t) => t.id === id)?.commentCount ?? 0, was = kept.get(id);
      if (was?.n === n) return was.rows;
      const rows = api.comments(id), row = { n, rows };
      kept.set(id, row);
      // The words are not kept for longer than two readers need to meet.
      const drop = () => { if (kept.get(id) === row) kept.delete(id); };
      rows.then(() => window.setTimeout(drop, 2000), drop);
      return rows;
    } };
  }, [api]);
}

/**
 * What the comments of the board's open tasks say. The number of comments comes with every task; a task is read once, and
 * again only when its number grew. What was read is kept on this device, without anybody's words.
 */
export function useBoardGoing(p: {
  on: boolean; store: KvStore; org: string | undefined; meId: string; boardId: string | undefined; api: BoardApi; reads: Pick<BoardApi, "comments">;
  tasks: readonly Task[]; columns: readonly Column[]; doneColumn: string | undefined; people: readonly Person[]; canWrite: boolean; onAsked: () => void;
}): BoardGoing {
  const { store, meId, boardId, tasks, columns, doneColumn, people, api, canWrite } = p, on = p.on && !!meId && !!boardId;
  const [tick, setTick] = useState(0);
  const latest = useRef(p);
  latest.current = p;
  const key = `teamboard.going.${bare(p.org)}.${bare(meId)}.${bare(boardId)}`;
  const kept = useMemo(() => ({ live: false, ready: false, changed: false, left: FIRST, rows: new Map<string, Row>(), reading: new Set<string>(), failed: new Map<string, number>(), asking: new Set<string>() }), [store, key]);
  const paint = () => { if (kept.live) setTick((n) => n + 1); };
  useEffect(() => {
    if (!on) return;
    kept.live = true;
    void (async () => {
      try { for (const [id, row] of Object.entries(parseRows(await store.get(key)))) if ((kept.rows.get(id)?.n ?? -1) < row.n) kept.rows.set(id, row); }
      catch { /* nothing kept here: the comments are read */ }
      kept.ready = true; paint();
    })();
    return () => { kept.live = false; };
  }, [on, kept]);

  const put = (id: string, n: number, rows: readonly Comment[]) => {
    const was = kept.rows.get(id);
    if (was && (was.n > n || (was.n === n && was.said.last?.words))) return;
    if (!was && !n) return;
    kept.rows.set(id, { n, said: saidOf(rows) });
    kept.changed = true;
    paint();
  };

  useEffect(() => {
    if (!on || !kept.ready || mini.visible === false) return;
    const now = Date.now(), here = new Set(people.map((x) => x.id));
    const wanted = tasks.filter((t) => {
      const who = assignedUserId(t);
      return !!who && here.has(who) && t.column !== doneColumn && t.commentCount > (kept.rows.get(t.id)?.n ?? 0) && !kept.reading.has(t.id) && now - (kept.failed.get(t.id) ?? 0) > AGAIN;
    });
    // First what changed since it was read here, then the tasks somebody worked on last.
    const known = (t: Task) => Number(kept.rows.has(t.id));
    const next = wanted.filter((t) => known(t) || kept.left > 0).sort((a, b) => known(b) - known(a) || b.updatedAt - a.updatedAt).slice(0, Math.max(0, AT_ONCE - kept.reading.size));
    for (const t of next) {
      if (!known(t)) kept.left--;
      kept.reading.add(t.id);
      latest.current.reads.comments(t.id).then((rows) => {
        if (!Array.isArray(rows)) throw new Error("incomplete");
        put(t.id, Math.max(rows.length, t.commentCount), rows);
      }).catch(() => { kept.failed.set(t.id, Date.now()); }).finally(() => { kept.reading.delete(t.id); paint(); });
    }
    if (!next.length && !kept.reading.size && kept.changed) {
      kept.changed = false;
      void (async () => { try { await store.set(key, packRows(kept.rows, new Set(tasks.map((t) => t.id)))); } catch { /* read again next time */ } })();
    }
  }, [on, tasks, people, doneColumn, tick, kept]);

  const ask = async (taskId: string) => {
    const { tasks: all, people: who, columns: cols, doneColumn: end, onAsked } = latest.current;
    const task = all.find((t) => t.id === taskId);
    const going = task && goingOf(task, kept.rows.get(taskId)?.said ?? NOTHING_SAID, { people: who, columns: cols, doneColumn: end, meId }, Date.now());
    if (!going || going.mine || going.asked || kept.asking.has(taskId)) return;
    kept.asking.add(taskId); paint();
    let r: Sent;
    try { r = await askOnce(api, { taskId, to: going.holder.id, meId }); } finally { kept.asking.delete(taskId); paint(); }
    if (!r.ok) { mini.ui.toastError(`${going.holder.name} was not asked. ${r.error}`); return; }
    put(taskId, r.rows.length, r.rows);
    if (kept.live) onAsked();
  };

  return useMemo(() => {
    if (!on) return QUIET;
    const now = Date.now(), facts = { people, columns, doneColumn, meId };
    const all = new Map(tasks.map((t) => [t.id, t]));
    return {
      facts, ask: canWrite && kept.ready ? (id) => void ask(id) : undefined, asking: (id) => kept.asking.has(id),
      of: (id) => { const t = all.get(id); return t ? goingOf(t, kept.rows.get(id)?.said ?? NOTHING_SAID, facts, now) : null; },
      heard: (id, rows) => put(id, rows.length, rows),
    };
  }, [on, tasks, people, columns, doneColumn, meId, canWrite, tick, kept]);
}

/** On a card: that somebody waits for this person's answer, or the latest answer. */
export function HowLine({ taskId }: { taskId: string }) {
  const by = useContext(GoingBy), going = by.of(taskId);
  if (!going) return null;
  const asks = going.mine ? going.asks : [], last = going.answer;
  if (asks.length) return <span class="t-how"><Icon name="chat" size={11} /> <span>{both(askers(asks).map((id) => nameIn(by.facts.people, id)))} asked how it's going</span></span>;
  return last ? <span class="t-how"><Icon name={SAY_ICON[last.say]} size={11} /> <span>{[answerWords(last, by.facts, Date.now()), helpLine(last, by.facts)].filter(Boolean).join(" · ")}</span></span> : null;
}

/** Under a card that went quiet: one press, or who asked. Nothing for a day after an answer: the card says it, and a new question so soon is a nag. */
export function AskQuiet({ task }: { task: Pick<Task, "id" | "title"> }) {
  const by = useContext(GoingBy), going = by.of(task.id), asked = going?.asked;
  const line = useRef<HTMLParagraphElement>(null), pressed = useRef(false);
  // The button goes with the question: the keyboard stays with the line that says it was asked.
  useEffect(() => { if (asked && pressed.current && document.activeElement === document.body) line.current?.focus({ preventScroll: true }); pressed.current = false; }, [asked?.at]);
  if (!going || going.mine || (!asked && going.answer && Date.now() - going.answer.at < AGAIN_MS)) return null;
  if (asked) return <p ref={line} class="t-ask-said" role="status" tabIndex={-1}><Icon name="chat" size={11} /> <span>{askedWords(asked, by.facts, when(asked.at))}</span></p>;
  return by.ask ? <Button size="sm" kind="ghost" class="t-ask" icon="chat" disabled={by.asking(task.id)} busy={by.asking(task.id)} label={`${ASK}: ${task.title}`} title={`${going.holder.name} will be told`} onClick={() => { pressed.current = true; by.ask?.(task.id); }}>{ASK}</Button> : null;
}
