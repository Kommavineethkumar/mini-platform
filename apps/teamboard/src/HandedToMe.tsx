// "Asha handed you 4 tasks" at the top of My tasks: what one person handed the reader with a note and is still waiting to hear
// about, answered together. One person at a time, and gone once it is answered. A single task is answered on its own sheet.
//
// Portal cannot say what was answered, so the comments of the likely tasks are read: those somebody else assigned in the last
// month, where there are at least two from the same person.
import { useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Avatar, Button, Icon } from "@mini/kit";
import { takeBody, type Handover } from "@mini/briefs/handover";
import type { Ctx, MyTask } from "./core";
import { groupsFor, inTurn, MOST, sayOne, tasksWord, type Step } from "./handSeveral";
import { useMayWrite, useSaid } from "./handReads";
import { standing } from "./handing";
import type { BoardApi } from "./portal";
import "./handOver.css";
import "./handMany.css";

const SHOWN = 4;
interface Waiting { task: MyTask; note: Handover }

export function HandedToMe({ api, ctx, meId, tasks, asked, onOpen }: { api: BoardApi; ctx: Ctx; meId: string; tasks: readonly MyTask[]; asked: number; onOpen: (t: MyTask) => void }) {
  const likely = useMemo(() => groupsFor(tasks, meId, Date.now()).flat().slice(0, MOST), [tasks, meId]);
  const said = useSaid(api, `${ctx.account} ${meId}`, likely, likely.length > 0, asked);
  /** Why a task was not answered, by task. A task that is here stays in the group, even alone. */
  const [failed, setFailed] = useState<Readonly<Record<string, string>>>({});
  /** While the answers go out: the group as it was when the button was pressed, and which one is being sent. */
  const [run, setRun] = useState<{ group: Waiting[]; n: number } | null>(null);
  const [all, setAll] = useState(false);
  const busy = useRef(false), tried = useRef(new Map<string, number>()), card = useRef<HTMLElement>(null);

  const waiting = likely.flatMap((task): Waiting[] => {
    const comments = said.of(task.id), s = comments && standing(task, comments);
    return s?.handover && s.answer === "waiting" && s.to === meId ? [{ task, note: s.handover }] : [];
  });
  const may = useMayWrite(ctx, waiting.map((w) => w.task), waiting.length > 0);
  const mine = waiting.filter((w) => may(w.task));
  const givers = [...new Set(mine.map((w) => w.note.by.id))].map((id) => mine.filter((w) => w.note.by.id === id))
    .filter((g) => g.length > 1 || g.some((w) => failed[w.task.id])).sort((a, b) => Math.max(...b.map((w) => w.note.at)) - Math.max(...a.map((w) => w.note.at)));
  const group = run?.group ?? givers[0], first = group?.[0]?.note;
  if (!group || !first) return null;

  const giver = first.by.name || "A teammate";
  const know = group.every((w) => w.note.know === first.know) ? first.know : undefined;
  const missed = run ? 0 : group.filter((w) => failed[w.task.id]).length;
  const more = givers.filter((g) => g[0]?.note.by.id !== first.by.id);
  const answer = async () => {
    if (busy.current) return;
    busy.current = true;
    const why: Record<string, string> = {};
    let n = 0;
    const say = (id: string, step: Step) => {
      if (step.at === "working") setRun({ group, n: ++n });
      else if (step.at === "kept") why[id] = step.why;
      else if (step.at === "done") said.add(id, meId, takeBody(first.by.id));
    };
    await inTurn(group.map((w) => w.task.id), async (id) => {
      const since = tried.current.get(id);
      tried.current.set(id, since ?? Date.now());
      return sayOne(api, { id, holder: meId, me: meId, body: takeBody(first.by.id), since: since ?? Date.now(), again: since !== undefined,
        there: (task, comments) => standing(task, comments)?.answer !== "waiting" }, () => "Somebody else");
    }, say, async () => true);
    busy.current = false;
    setRun(null);
    setFailed(why);
    if (Object.keys(why).length) requestAnimationFrame(() => card.current?.focus({ preventScroll: true }));
    else mini.ui.toast(`${giver} knows that you have ${group.length === 1 ? "it" : group.length === 2 ? "both" : `all ${group.length}`}.`);
  };
  const list = all || group.length <= SHOWN + 1 ? group : group.slice(0, SHOWN);

  return (
    <section ref={card} tabIndex={-1} class="ho ho-card hm-card" aria-label={`${giver} handed you ${tasksWord(group.length)}`}>
      <div class="ho-head"><Avatar name={giver} size={22} /><b class="ho-title">{giver} handed you {tasksWord(group.length)}</b></div>
      {know && <p class="ho-words">{know}</p>}
      {missed > 0 && <p class="ho-words" role="alert">{missed === group.length ? `${giver} was not told about ${missed === 1 ? "this one" : "these"} yet.` : `${giver} was not told about ${missed} of them yet.`}</p>}
      <ul class="hm-list">{list.map(({ task, note }) => (
        <li key={task.id}><button type="button" class="mine" onClick={() => onOpen(task)}>
          <span class="mine-main">
            <span class="mine-title" title={task.title}>{task.title}</span>
            {(failed[task.id] || note.stands || note.next) && <span class="hm-said">{failed[task.id] ?? (note.stands || `Next: ${note.next}`)}</span>}
          </span>
          <Icon name="right" size={12} />
        </button></li>
      ))}</ul>
      {list.length < group.length && <div><Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show {group.length - list.length} more</Button></div>}
      <div class="ho-acts"><Button kind="primary" size="sm" disabled={!!run} busy={!!run} onClick={() => void answer()}>
        {run ? `Telling ${giver}, ${run.n} of ${group.length}…` : missed ? "Try again" : group.length === 2 ? "I have both of these" : "I have all of these"}</Button></div>
      <p class="ho-note">{giver} will be told. To give one back or ask about it, open it.</p>
      {more.map((g) => <p key={g[0]?.note.by.id} class="ho-note">{g[0]?.note.by.name || "A teammate"} handed you {tasksWord(g.length)} too.</p>)}
    </section>
  );
}
