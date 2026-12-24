// A goal that counts itself, opened: which tasks are left and who has each, and what was finished in the last seven days. Every
// task opens on Board. What is listed is this person's own read of the board: who may not see it reads one sentence instead.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Icon, LinkButton, useKeepFocus } from "@mini/kit";
import { LISTED, listsOf, lookWords, type BoardTask, type TaskRule } from "../core/goalTasks";
import { sharedKey, whoDid, type Goal } from "../core/goals";
import { dayShown } from "../core/dates";
import { BOARD_APP } from "../core/settle";
import { dayWords } from "../core/teamLinks";
import { boardTask } from "../goalTasksState";
import type { TeamGoals } from "../goalsState";
import { modal, useStore } from "./ctx";
import { GoalBar, GoalWords } from "./GoalWay";

const close = () => { modal.value = null; };

export function GoalTasks({ team, g, rule }: { team: TeamGoals; g: Goal; rule: TaskRule }) {
  const store = useStore();
  const now = store.minute.value, writes = team.canWrite.value, look = g.look ?? { state: "reading" as const };
  const board = team.tasks.board(rule.project), read = look.state === "count" ? board?.read : undefined;
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box); // a task that somebody finishes leaves the list, also from under the keyboard
  useEffect(() => { mini.shared?.show?.({ key: sharedKey(g.key), title: g.title }); }, [g.key, g.title]);
  useEffect(() => () => mini.shared?.show?.(null), []);

  const there = rule.project ? team.tasks.place(rule.project) : undefined;
  const lists = read ? listsOf(read, rule, now) : null, count = look.state === "count" ? look.count : null;
  const more = (n: number, of: number, atLeast: boolean) => (of > n || atLeast) && (
    <LinkButton onClick={() => store.open({ app: BOARD_APP, view: "main" }, there)}>{atLeast ? "More on Board" : `${of - n} more on Board`}</LinkButton>
  );
  const row = (t: BoardTask, note: string) => (
    <li key={t.id}>
      <button type="button" class="wu-line gt-line" onClick={() => store.open(boardTask(t.id), there)}>
        <span class="wu-line-t" dir="auto">{t.title}</span>{" "}
        <span class="gt-note num" dir="auto">{note}</span>
      </button>
    </li>
  );
  const line = lookWords(rule, look, now), says = `${line}${line.endsWith(".") ? "" : "."}${count && board?.state === "failed" ? " Board could not be read since." : ""}`;
  const due = (t: BoardTask) => (t.due ? `, due ${dayShown(t.due, now)}` : "");
  return (
    <Dialog title={<bdi>{g.title}</bdi>} label={g.title} width={480} onClose={close}
      sub="It counts itself from tasks on Board and moves when one is finished there. Everyone sees the count their own access gives."
      footer={<Button kind="primary" onClick={close}>Close</Button>}>
      <div class="nd gp" ref={box}>
        <div class="gp-way"><GoalWords g={g} now={now} id="gp-where" /><GoalBar g={g} /></div>
        <p class="nd-say" role="status" dir="auto">{says}</p>
        {(look.state === "failed" || board?.state === "failed") && <span class="nd-add"><Button size="sm" kind="ghost" icon="refresh" onClick={() => team.tasks.again(rule.project)}>Read again</Button></span>}
        {writes && look.state === "closed" && <span class="nd-add"><Button size="sm" kind="ghost" onClick={() => { modal.value = { t: "goal-edit", key: g.key }; }}>Choose other tasks…</Button></span>}
        {lists && read && (
          <>
            <section class="gp-log" aria-labelledby="gt-left">
              <h3 id="gt-left" class="wu-h">Left</h3>
              {lists.left.length > 0
                ? <ul class="wu-lines">{lists.left.slice(0, LISTED).map((t) => row(t, `${t.who || "Nobody yet"}${due(t)}`))}</ul>
                : <p class="nd-say">{count && count.done > 0 ? <><Icon name="check" size={13} /> Nothing is left.</> : rule.label ? `No task has the label “${rule.label}” yet.` : "There are no tasks yet."}</p>}
              {more(LISTED, lists.left.length, read.moreOpen)}
            </section>
            {/* Board keeps no time of finishing: when a finished task last changed is what there is, and it is called that. */}
            {lists.week.length > 0 && (
              <section class="gp-log" aria-labelledby="gt-week">
                <h3 id="gt-week" class="wu-h" dir="auto">{`In ${read.doneName}, changed in the last 7 days`}</h3>
                <ul class="wu-lines">{lists.week.slice(0, LISTED).map((t) => row(t, [t.who, dayWords(t.changed, now)].filter(Boolean).join(", ")))}</ul>
                {more(LISTED, lists.week.length, read.moreDone)}
              </section>
            )}
          </>
        )}
        <p class="nd-say">{`${whoDid(g, team.me(), now)}.`}</p>
      </div>
    </Dialog>
  );
}
