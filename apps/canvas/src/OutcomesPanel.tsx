// "What came of this board" beside the board (outcomes.ts): the count in words, the tasks made from it with who has each and where it
// stands, the questions that wait or were answered, what people voted for that came to nothing yet (LooseEnds.tsx), and where the frames
// stand. A row goes to its place on the board and has at most one action, the one that ties it up: give the task to someone
// (GiveTask.tsx), answer the question, or ask it again; else Open goes to the task. The list can be copied, or put into the board's own chat as words the person changes first (ShareOutcomes). Someone who may only view the board
// reads and copies the same list, and is not offered to share or change anything.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, EmptyState, ErrorNote, Icon, IconButton, LinkButton, MenuItem, Popover, Spinner } from "@mini/kit";
import { mayAskAgain } from "./asks";
import { useAnchored } from "./boardMenus";
import { openTask, standing, useBoardReads, type TaskPlace } from "./boardTasks";
import type { ThreadId } from "./feedback";
import { when } from "./FrameState";
import { groupStates, shownIcon, shownWords, type ShownState } from "./frameStands";
import { GiveTaskDialog, type GiveTo } from "./GiveTask";
import { LooseEnds, useLooseEnds, type MakeOne } from "./LooseEnds";
import type { Lead } from "./voteLeads";
import type { ShapeId } from "./model";
import { copyText } from "./navigation";
import { countWords, framesWords, isAgreed, isWaiting, outcomesText, questionWords, taskRows, type MadeTask, type Question, type TaskRow } from "./outcomes";
import { ShareOutcomes, type ShareDraft, type ShareTo } from "./ShareOutcomes";
import { TaskStand } from "./TaskMark";
import type { Session } from "./workshop";
import { usePanelLeaves } from "./panelLeaves";
import "./outcomes.css";
import "./taskMark.css";

export interface OutcomesProps {
  /** The canvas as people call it. */
  board: string;
  made: readonly MadeTask[]; questions: readonly Question[]; place: TaskPlace | undefined;
  /** The links or the comments are still being read. */
  reading: boolean;
  /** The comments could not be opened: what the list leaves out, and the way to try again. */
  problem: { text: string; retry?: (() => void) | undefined } | null;
  me: string; readOnly: boolean;
  /** The board's chat, while it can be written to. */
  share: ShareTo | null; draft: ShareDraft;
  /** The board's workspace or project, as people call it. */
  where: string;
  leads: readonly Lead[]; makeOne: MakeOne | null;
  /** The workshop whose vote is closed and whose decision is not published. */
  deciding: Session | null;
  frames: readonly ShownState[];
  /** Giving a task that nobody has; null for someone who may not. */
  give: GiveTo | null;
  /** What can be done about a question; null for someone who may only view. */
  ask: {
    answer(id: ThreadId): void;
    /** Someone can be told now: the board's chat is open and this window is online. */
    can: boolean;
    again(id: ThreadId): Promise<"told" | "not" | "changed" | "offline">;
    /** This person asked, and the notice of it did not go. */
    untold(id: ThreadId): boolean; tell(id: ThreadId): Promise<void>;
  } | null;
  say(text: string, ok: boolean): void;
  goTo(shape: ShapeId): void; openThread(id: ThreadId): void; openWorkshop(): void; openChat(): void;
  onClose(): void;
}

/** A list never pushes the ones below it out of reach: past this many the rest wait behind a button. */
const FIRST = 8;
function Rows<T>({ name, rows, children }: { name: string; rows: readonly T[]; children: (row: T) => ComponentChildren }) {
  const [all, setAll] = useState(false), list = useRef<HTMLUListElement>(null);
  // The button goes as the rest come: the keyboard goes on at the first of them.
  useLayoutEffect(() => { if (all) list.current?.children[FIRST]?.querySelector<HTMLButtonElement>("button")?.focus(); }, [all]);
  if (!rows.length) return null;
  const shown = all || rows.length <= FIRST + 1 ? rows : rows.slice(0, FIRST);
  return (
    <section class="oc-part" aria-label={name}>
      <h3>{name}</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
      <ul ref={list} class="oc-list" role="list">{shown.map(children)}</ul>
      {shown.length < rows.length && <Button size="sm" kind="ghost" class="flush" onClick={() => setAll(true)}>Show all {rows.length}</Button>}
    </section>
  );
}

/** Whoever has a task keeps it: the row's one action is to give it, and Open waits in its menu. */
function OpenMenu({ title, open }: { title: string; open(): void }) {
  const [at, toggle, close] = useAnchored();
  return <>
    <IconButton icon="more" label={`More for “${title}”`} title="More" haspopup="menu" expanded={at !== null} onClick={toggle} />
    {at && <Popover x={at.x} y={at.y} width={180} label={`More for “${title}”`} onClose={close}><MenuItem icon="kanban" onClick={() => { close(); open(); }}>Open on the Board</MenuItem></Popover>}
  </>;
}

function Place({ title, where, children, onGo }: { title: string; where: string; children: ComponentChildren; onGo: (() => void) | null }) {
  const words = <><span class="oc-title">{title}</span><span class="oc-meta">{children}</span></>;
  return onGo ? <button type="button" class="oc-go" title={where} onClick={onGo}>{words}</button> : <div class="oc-go">{words}</div>;
}

export function OutcomesPanel(p: OutcomesProps) {
  const ids = useMemo(() => p.made.map((m) => m.task), [p.made]);
  const reads = useBoardReads(p.place, ids, true);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false), turn = useRef(0);
  const [sharing, setSharing] = useState(false), [shared, setShared] = useState(false);
  const looked = ids.every(reads.tried), last = useRef<readonly MadeTask[] | null>(null);
  if (looked && !p.reading) last.current = p.made;
  // A task made while the list is up joins it once the Board has said where it stands: the list never goes blank for it.
  const tasks = taskRows(last.current ?? p.made, (task) => standing(reads.read, task));
  // Until the Board has answered, a count would say "not done" of tasks that are.
  const reading = p.reading || (!!p.place && ids.length > 0 && !looked && !last.current);
  const waiting = p.questions.filter(isWaiting), over = p.questions.filter((q) => !isWaiting(q));
  const whole = !p.problem && !p.deciding;
  const text = () => outcomesText(p.board, tasks, p.questions, { frames: p.frames, leads: p.leads, whole });
  const unread = !reading && tasks.some((t) => t.standing.is !== "gone") && !reads.read;
  const empty = !reading && !tasks.length && !p.questions.length && !p.leads.length && !p.deciding && !p.frames.length;

  const copy = async () => {
    const mine = ++turn.current;
    setProblem(null);
    const ok = await copyText(text(), () => mine === turn.current);
    if (mine !== turn.current) return;
    if (!ok) { setProblem("The list could not be copied. Try again."); return; }
    setCopied(true);
    setTimeout(() => { if (mine === turn.current) setCopied(false); }, 2500);
  };
  const panel = useRef<HTMLElement>(null), leaves = usePanelLeaves(panel);
  const close = () => {
    const more = panel.current?.closest(".canvas-app")?.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]');
    p.onClose();
    more?.focus({ preventScroll: true });
  };
  const now = useRef(p);
  now.current = p;
  // The button that was pressed goes with what it did: the keyboard stays with its row, or with the list.
  const at = useRef<string | null>(null), [, settle] = useState(0);
  const stay = (row: string) => { at.current = row; settle((n) => n + 1); };
  useLayoutEffect(() => {
    if (!at.current || document.activeElement !== document.body || !panel.current) return;
    const row = panel.current.querySelector<HTMLElement>(`[data-row="${CSS.escape(at.current)}"] button`);
    (row ?? panel.current.querySelector<HTMLElement>(".oc-count"))?.focus({ preventScroll: true });
    at.current = null;
  });

  const [giving, setGiving] = useState<string | null>(null);
  const given = tasks.find((t) => t.task === giving);
  const late = (t: TaskRow): string | null => { const s = t.standing; return s.is === "gone" ? "This task is no longer on the Board." : s.is !== "known" ? null : s.state.done ? "This task is done now." : s.state.holder ? `${s.state.holder} has this task now.` : null; };

  const loose = useLooseEnds(p.leads, p.makeOne, ({ text, problem }) => { stay("made"); if (text) p.say(text, true); setProblem(problem); if (problem && !panel.current) p.say(problem, false); });

  const [asking, setAsking] = useState<ThreadId | null>(null), sending = useRef(false);
  const tellThem = async (q: Question, again: boolean) => {
    if (sending.current || !p.ask) return;
    const who = q.to.name.trim() || "Someone", { ask } = p;
    sending.current = true;
    setAsking(q.thread); setProblem(null);
    const out = again ? await ask.again(q.thread).catch(() => "offline" as const) : await ask.tell(q.thread).then(() => null, () => null);
    sending.current = false;
    stay(q.thread);
    setAsking(null);
    if (out === "told") p.say(`${who} was asked again.`, true);
    else if (out === "changed") setProblem(`Somebody answered, closed or asked this again meanwhile, so ${who} was not told now.`);
    else if (out === "offline") setProblem(`Mini could not reach the board, so ${who} was not asked again. Try again.`);
    else if (out === "not" || now.current.ask?.untold(q.thread)) setProblem(`The notice to ${who} did not go. Press Tell ${who} to send it again.`);
  };
  /** The one thing that moves a question on: answer it when it waits for the reader, else tell the one it waits for. */
  const act = (q: Question) => {
    if (!p.ask || !isWaiting(q)) return null;
    const { ask } = p, who = q.to.name.trim() || "them", busy = asking === q.thread;
    if (q.to.id === p.me) return <Button size="sm" label={`Answer “${q.text}”`} onClick={() => ask.answer(q.thread)}>Answer</Button>;
    if (!ask.can) return null;
    if (ask.untold(q.thread) && !busy) return <Button size="sm" title={`${who} gets a notice with this question`} onClick={() => void tellThem(q, false)}><span class="ell">Tell {who}</span></Button>;
    return mayAskAgain(q, Date.now()) || busy ? <Button size="sm" busy={busy} disabled={busy} label={`Ask ${who} again: “${q.text}”`} title={`${who} gets a notice with this question, from you`} onClick={() => void tellThem(q, true)}>Ask again</Button> : null;
  };
  const task = (t: TaskRow) => {
    const { from } = t, shape = from.is === "shape" ? from.shape : null;
    const free = t.standing.is === "known" && !t.standing.state.done && !t.standing.state.holder;
    const open = () => { if (p.place) setProblem(openTask(p.place, t.task)); };
    const go = from.is === "workshop" ? p.openWorkshop : shape ? () => p.goTo(shape) : null;
    return (
      <li key={t.task} data-row={t.task} class="oc-row" data-gone={t.standing.is === "gone" ? "" : undefined}>
        <Place title={t.title} where={from.is === "workshop" ? "Open the workshop" : "Show where it was made"} onGo={go}>
          <TaskStand standing={t.standing} was={from.is === "workshop" && from.was ? from.was : "Where it stands is not known"} />
          {from.is === "workshop" && <span>{from.name ? `From the workshop “${from.name}”` : "From a workshop"}</span>}
          {from.is === "shape" && !shape && <span>What it was made from is no longer on the board</span>}
        </Place>
        {p.place && reads.installed && t.standing.is !== "gone" && (p.give && free
          ? <><Button size="sm" label={`Give “${t.title}” to someone`} onClick={() => { setProblem(null); setGiving(t.task); }}>Give it to…</Button><OpenMenu title={t.title} open={open} /></>
          : <Button size="sm" kind="ghost" label={`Open “${t.title}” on the Board`} onClick={open}>Open</Button>)}
      </li>
    );
  };
  const question = (q: Question) => (
    <li key={q.thread} data-row={q.thread} class="oc-row">
      <Place title={q.text} where="Open the comment" onGo={() => p.openThread(q.thread)}>
        <span data-mine={isWaiting(q) && q.to.id === p.me ? "" : undefined}>{questionWords(q, p.me)}</span>
        {isWaiting(q) && <span>{q.to.id === p.me && q.by.id !== p.me ? `Asked by ${q.by.name.trim() || "someone"}, ${when(q.at)}` : `Asked ${when(q.at)}`}</span>}
        {q.orphan && <span>Its frame is no longer on the board</span>}
      </Place>
      {act(q)}
    </li>
  );
  const frame = (f: ShownState) => (
    <li key={f.frame} class="oc-row">
      <Place title={f.name} where="Show it on the board" onGo={() => p.goTo(f.frame)}>
        <span class="task-stand" data-done={isAgreed(f) ? "" : undefined}><Icon name={shownIcon(f)} size={12} /><span>{shownWords(f)}</span></span>
      </Place>
    </li>
  );
  const count = countWords(tasks, p.questions, p.me, whole) || (p.frames.length ? `${framesWords(p.frames)}.` : "No tasks and no questions yet.");

  return (<>
    <aside ref={leaves} class="chat outcomes" aria-label="What came of this board" data-mini-region="inspector" data-mini-region-label="What came of this board"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !sharing) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <header class="chat-head">
        <h2 class="chat-title">What came of this board</h2>
        <IconButton icon="x" label="Close what came of this board" onClick={close} />
      </header>
      <div class="oc-body">
        {reading ? <p class="chat-note" role="status"><Spinner size={14} />Reading the tasks and questions…</p>
          : empty ? !p.problem && <div class="panel-empty"><EmptyState icon="list" title="Nothing yet" sub={p.readOnly ? "Tasks made from this board and questions asked in its comments show here." : "Make a task from a sticky, or ask someone in a comment. It shows here with where it stands."} /></div>
            : <p class="oc-count" role="status" tabIndex={-1}>{count}</p>}
        {unread && <p class="chat-note"><span>The Board could not be read, so where the tasks stand is not shown. <LinkButton size="inline" onClick={reads.again}>Try again</LinkButton></span></p>}
        {p.problem && <p class="chat-note"><span>{p.problem.text}{p.problem.retry && <> <LinkButton size="inline" onClick={p.problem.retry}>Try again</LinkButton></>}</span></p>}
        {!reading && !empty && (
          <div class="oc-acts">
            <Button size="sm" icon={copied ? "check" : "copy"} onClick={() => void copy()}>{copied ? "Copied" : "Copy as text"}</Button>
            {p.share && <Button size="sm" icon="share" onClick={() => { setShared(false); setSharing(true); }}>Share with the {p.share.kind}…</Button>}
          </div>
        )}
        <span class="sr-only" role="status">{copied ? "The list was copied." : ""}</span>
        {shared && <p class="chat-note" role="status"><span>Shared in this canvas’s chat. <LinkButton size="inline" onClick={p.openChat}>Open the chat</LinkButton></span></p>}
        <ErrorNote error={problem} />
        {!reading && <>
          <Rows name="Waiting for an answer" rows={waiting}>{question}</Rows>
          <Rows name="Tasks" rows={tasks}>{task}</Rows>
          <Rows name="Still to decide" rows={p.deciding ? [p.deciding] : []}>{(s) => (
            <li key={s.id} class="oc-row"><Place title={s.title} where="Open the workshop" onGo={p.openWorkshop}>
              {s.facilitator.id === p.me ? "The vote is closed. Choose what comes of it in the workshop." : `The vote is closed. ${s.facilitator.name} chooses what comes of it.`}
            </Place></li>)}</Rows>
          <LooseEnds leads={p.leads} make={p.place && reads.installed ? p.makeOne : null} where={p.where} state={loose}
            row={(l, words) => <Place title={l.title} where={l.workshop === null ? "Show it on the board" : "Open the workshop"} onGo={l.workshop === null ? () => p.goTo(l.key) : p.openWorkshop}>{words}</Place>} />
          <Rows name={`Frames, ${framesWords(p.frames).replace(/ frames? /, " ")}`} rows={groupStates(p.frames).flatMap((g) => g.frames)}>{frame}</Rows>
          <Rows name={over.some((q) => q.state === "closed") ? "Answered or closed" : "Answered"} rows={over}>{question}</Rows>
        </>}
      </div>
    </aside>
    {given && p.give && <GiveTaskDialog key={given.task} to={p.give} task={given.task} title={given.title} me={p.me} now={late(given)} onClose={() => setGiving(null)}
      onGiven={(who) => { stay(given.task); setGiving((was) => (was === given.task ? null : was)); reads.again(); p.say(who.id === p.me ? "The task is yours now." : `${who.name} has the task now and will be told.`, true); }}
      onChanged={reads.again} onLate={p.say} />}
    {/* Beside the panel and not in it: a panel holds what is laid over it to its own size. */}
    {sharing && p.share && <ShareOutcomes to={p.share} now={text()} draft={p.draft} onClose={() => setSharing(false)} onShared={() => { setSharing(false); setShared(true); }}
      onUnsure={() => setProblem("Mini could not confirm that the list was shared. Your words are kept: press Share again to see them.")} />}
  </>);
}
