// Finish the task from Focus: under a block that came from a board task, move the task to done (and back), go on with it, or open
// it. Focus asks the board where the task stands first, and changes it only on a press.
import { mini } from "@mini/sdk";
import { Icon, LinkButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { changedAt, READ_MAX, taskNow, TASKS_ACTION, untouched, UPDATE_ACTION, type Place, type TaskNow } from "./taskStanding";
import { actionIds, placeOf, samePlace, type TaskLink } from "./focusTasks";
import { openTask } from "./FocusTasksView";
import { answerTo, ASK_MS } from "./hostHelp";
import { readFailure, readMade } from "./parkedThoughts";

const UNSURE = "Mini could not confirm it. Open the task to see where it is.";
type Moved = { ok: true; at?: number } | { ok: false; why: string };

const here = () => placeOf(mini.context);
const board = (id: string): Promise<TaskNow> => mini.call<unknown>(TASKS_ACTION, { limit: READ_MAX }).then((a) => taskNow(a, id), () => ({ is: "unknown" }) as const);

/** Move the task. When a rule of the person's asks first, it waits for their answer in Requests and then goes on. */
async function move(link: TaskLink, column: string, onAsk: () => void): Promise<Moved> {
  const until = Date.now() + ASK_MS, still = () => samePlace(link.place, here());
  for (let tries = 0; tries < 3 && still(); tries++) {
    let output: unknown;
    const got = await mini.cap<{ output?: unknown }>("actions.invoke", "invoke", { action: UPDATE_ACTION, input: { id: link.taskId, column }, waitMs: 0 })
      .then((a) => { output = a?.output; return readMade(a); }, readFailure);
    if (got.is === "made") { const at = changedAt(output); return { ok: true, ...(at === undefined ? {} : { at }) }; }
    if (got.is === "refused") return { ok: false, why: got.message };
    if (got.is !== "ask") {
      // The answer was lost on the way back, so the board says whether it was moved.
      const now = await board(link.taskId), at = now.is === "done" ? now.done.id : now.is === "open" ? now.from.id : undefined;
      return at === column ? { ok: true, ...("updatedAt" in now && now.updatedAt !== undefined ? { at: now.updatedAt } : {}) } : { ok: false, why: UNSURE };
    }
    onAsk();
    const answer = await answerTo(got.request, () => still() && Date.now() < until);
    if (answer !== "allowed") return { ok: false, why: answer === "denied" ? "You did not allow it." : "It was not answered in time." };
  }
  return { ok: false, why: still() ? UNSURE : "You went to another board before it was answered." };
}

export function FinishTask(props: {
  link: TaskLink;
  disabled: boolean;
  /** Another block for the same task. */
  onKeep: () => void;
  /** The task was moved, or moved back. */
  onMoved: (done: boolean) => void;
}) {
  const { link } = props;
  const [now, setNow] = useState<TaskNow>();
  const [busy, setBusy] = useState<"moving" | "asking">();
  const [moved, setMoved] = useState<{ from: Place; to: Place; at?: number }>();
  const [line, setLine] = useState("");
  const [problem, setProblem] = useState("");
  const alive = useRef(true), turn = useRef(0), box = useRef<HTMLDivElement>(null), goTo = useRef<string>();

  const look = async () => {
    const mine = ++turn.current;
    const current = () => alive.current && turn.current === mine;
    // The board's actions change the board in front, so a task on another one is only opened.
    const ids = samePlace(link.place, here()) ? await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null) : null;
    if (!current()) return;
    const both = !!ids?.has(TASKS_ACTION) && ids.has(UPDATE_ACTION);
    const got: TaskNow = both ? await board(link.taskId) : { is: "unknown" };
    if (current()) setNow(got);
  };
  useEffect(() => {
    alive.current = true;
    void look();
    // Moved, the row keeps what it says and its undo; anything else is asked again when Focus is opened or the board changes.
    const again = () => { if (!moved && !busy) void look(); };
    const offVisible = mini.on("visibility", (v: boolean) => { if (v) again(); });
    const offContext = mini.on("context", again);
    return () => { turn.current++; offVisible(); offContext(); };
  }, [!moved, !busy]);
  useEffect(() => () => { alive.current = false; }, []);
  // The button that was pressed leaves, so focus goes to the one that takes it back, or to the first that is there again.
  useLayoutEffect(() => {
    const el = goTo.current && box.current?.querySelector<HTMLElement>(goTo.current);
    if (el) { goTo.current = undefined; el.focus(); }
  });

  const run = async (column: string, then: (r: { at?: number }) => void, failed: string) => {
    const r = await move(link, column, () => { if (alive.current) setBusy("asking"); });
    if (r.ok) then(r);
    if (!alive.current) return;
    setBusy(undefined);
    if (!r.ok) setProblem(`${failed} ${r.why}`);
  };
  const finish = () => {
    if (busy || now?.is !== "open") return;
    const { from, done } = now;
    setBusy("moving"); setProblem(""); setLine("");
    void run(done.id, ({ at }) => {
      props.onMoved(true);
      if (!alive.current) return;
      goTo.current = "[data-undo] button";
      setMoved({ from, to: done, ...(at === undefined ? {} : { at }) });
    }, "The task was not moved.");
  };
  const undo = async () => {
    if (busy || !moved) return;
    setBusy("moving"); setProblem("");
    const seen = await board(link.taskId);
    if (!untouched(seen, moved.at)) {
      if (!alive.current) return;
      setBusy(undefined);
      setProblem(seen.is === "unknown" ? "The board could not be read, so the task stays where it is." : "The task has changed since, so it stays where it is.");
      return;
    }
    await run(moved.from.id, () => {
      props.onMoved(false);
      if (!alive.current) return;
      goTo.current = "[data-done]";
      setNow({ is: "open", from: moved.from, done: moved.to });
      setLine(`Back in ${moved.from.name}.`); setMoved(undefined);
    }, "The task was not moved back.");
  };

  // Nothing until the board has answered, so no button moves under the pointer; and nothing for a task that is not there any more.
  if (!now || now.is === "gone") return null;
  const off = props.disabled || !!busy;
  return <div class="finish-task" ref={box}>
    <div class="done-row">
      {!moved && now.is === "open" && <button type="button" class="sec-btn" data-done disabled={off} title={`Move this block's task to ${now.done.name} on the Team board`} onClick={finish}><Icon name="check" size={13} />{busy === "moving" ? "Moving the task…" : "Done with this task"}</button>}
      {!moved && now.is !== "done" && <button type="button" class="sec-btn quiet" disabled={off} title="Start another block for the same task" onClick={props.onKeep}><Icon name="play" size={13} />Keep going</button>}
      <button type="button" class="sec-btn quiet" disabled={props.disabled} title="Open this block's task on the Team board" onClick={() => openTask(link)}><Icon name="kanban" size={13} />Open task</button>
    </div>
    <p class="lab-line finish-line" data-undo>
      <span role="status">{busy === "asking" ? "Mini needs your yes first. Allow it in Requests and the task moves." : moved ? `The task is in ${moved.to.name}.` : line}</span>
      {moved && <> <LinkButton size="inline" busy={busy === "moving"} label={`Undo, and move the task back to ${moved.from.name}`} onClick={() => void undo()}>Undo</LinkButton></>}
      {!moved && now.is === "done" && !line && `This task is in ${now.done.name}.`}
      {now.is === "review" && "This board reviews a task before it is done. Open it to send it on."}
    </p>
    {problem && <p class="lab-line" role="alert">{problem}</p>}
  </div>;
}
