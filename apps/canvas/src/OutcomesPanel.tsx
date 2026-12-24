// "What came of this board" beside the board (outcomes.ts): the count in words, the tasks made from it with who has each and where it
// stands, and the questions that wait or were answered. A row goes to its place on the board; Open goes to the task. The list can be
// copied, or put into the board's own chat as words the person changes first (ShareOutcomes). Someone who may only view the board
// reads and copies the same list, and is not offered to share it.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, EmptyState, ErrorNote, IconButton, LinkButton, Spinner } from "@mini/kit";
import { openTask, standing, useBoardReads, type TaskPlace } from "./boardTasks";
import type { ThreadId } from "./feedback";
import type { ShapeId } from "./model";
import { copyText } from "./navigation";
import { countWords, isWaiting, outcomesText, questionWords, taskRows, type MadeTask, type Question, type TaskRow } from "./outcomes";
import { ShareOutcomes, type ShareDraft, type ShareTo } from "./ShareOutcomes";
import { TaskStand } from "./TaskMark";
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
  const looked = ids.every(reads.tried);
  const tasks = taskRows(p.made, (task) => standing(reads.read, task));
  // Until the Board has answered, a count would say "not done" of tasks that are.
  const reading = p.reading || (!!p.place && ids.length > 0 && !looked);
  const waiting = p.questions.filter(isWaiting), over = p.questions.filter((q) => !isWaiting(q));
  const text = () => outcomesText(p.board, tasks, p.questions);
  const unread = !reading && tasks.some((t) => t.standing.is !== "gone") && !reads.read;
  const empty = !reading && !tasks.length && !p.questions.length;

  const copy = async () => {
    const mine = ++turn.current;
    setProblem(null);
    const ok = await copyText(text(), () => mine === turn.current);
    if (mine !== turn.current) return;
    if (!ok) { setProblem("The list could not be copied. Try again."); return; }
    setCopied(true);
    setTimeout(() => { if (mine === turn.current) setCopied(false); }, 2500);
  };
  const panel = useRef<HTMLElement>(null);
  const close = () => {
    const more = panel.current?.closest(".canvas-app")?.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]');
    p.onClose();
    more?.focus({ preventScroll: true });
  };
  const task = (t: TaskRow) => {
    const { from } = t, shape = from.is === "shape" ? from.shape : null;
    const go = from.is === "workshop" ? p.openWorkshop : shape ? () => p.goTo(shape) : null;
    return (
      <li key={t.task} class="oc-row" data-gone={t.standing.is === "gone" ? "" : undefined}>
        <Place title={t.title} where={from.is === "workshop" ? "Open the workshop" : "Show where it was made"} onGo={go}>
          <TaskStand standing={t.standing} was={from.is === "workshop" && from.was ? from.was : "Where it stands is not known"} />
          {from.is === "workshop" && <span>From the workshop “{from.name}”</span>}
          {from.is === "shape" && !shape && <span>What it was made from is no longer on the board</span>}
        </Place>
        {p.place && reads.installed && t.standing.is !== "gone" && <Button size="sm" kind="ghost" label={`Open “${t.title}” on the Board`} onClick={() => { if (p.place) setProblem(openTask(p.place, t.task)); }}>Open</Button>}
      </li>
    );
  };
  const question = (q: Question) => (
    <li key={q.thread} class="oc-row">
      <Place title={q.text} where="Open the comment" onGo={() => p.openThread(q.thread)}>
        <span data-mine={isWaiting(q) && q.to.id === p.me ? "" : undefined}>{questionWords(q, p.me)}</span>
        {q.orphan && <span>Its frame is no longer on the board</span>}
      </Place>
    </li>
  );

  return (<>
    <aside ref={panel} class="chat outcomes" aria-label="What came of this board" data-mini-region="inspector" data-mini-region-label="What came of this board"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !sharing) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <header class="chat-head">
        <h2 class="chat-title">What came of this board</h2>
        <IconButton icon="x" label="Close what came of this board" onClick={close} />
      </header>
      <div class="oc-body">
        {reading ? <p class="chat-note" role="status"><Spinner size={14} />Reading the tasks and questions…</p>
          : empty ? !p.problem && <div class="panel-empty"><EmptyState icon="list" title="Nothing yet" sub={p.readOnly ? "Tasks made from this board and questions asked in its comments show here." : "Make a task from a sticky, or ask someone in a comment. It shows here with where it stands."} /></div>
            : <p class="oc-count" role="status">{countWords(tasks, p.questions, p.me)}</p>}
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
          <Rows name={over.some((q) => q.state === "closed") ? "Answered or closed" : "Answered"} rows={over}>{question}</Rows>
        </>}
      </div>
    </aside>
    {/* Beside the panel and not in it: a panel holds what is laid over it to its own size. */}
    {sharing && p.share && <ShareOutcomes to={p.share} now={text()} draft={p.draft} onClose={() => setSharing(false)} onShared={() => { setSharing(false); setShared(true); }}
      onUnsure={() => setProblem("Mini could not confirm that the list was shared. Your words are kept: press Share again to see them.")} />}
  </>);
}
