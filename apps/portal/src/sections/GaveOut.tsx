// Home's "Work you gave out": the tasks this person handed to other people, where each one stands in words, and one press to
// ask how a quiet one is going. Nothing shows while there is nothing to say. The pure part is ../gaveOut.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, LinkButton, Section } from "@mini/kit";
import type { HandoverComment } from "@mini/briefs/handover";
import { useAskHow } from "@mini/briefs/use-ask-how";
import * as api from "../portal";
import { Async, useResource } from "../kitx";
import { useSession } from "../session";
import type { OrgTask } from "../types";
import { GAVE_LABEL, GAVE_LIMIT, NO_ANSWER, changedWords, commentsMark, gaveOut, gaveWords, inGroups, mayAsk, saidOf, whereOf, type GaveRow } from "../gaveOut";
import { useOnScreen } from "../onScreen";
import { dueText } from "../projects";
import { taskComments } from "../taskComments";
import { bare } from "../util";
import { answerKey } from "./answerParts";
import { goingPorts } from "./answerPorts";
import { openBoard } from "./Projects";
import { List } from "../moves";

// Comments already read, by person and task, so that coming back to Home reads nothing again until a task changed.
interface Kept { mark: string; comments: HandoverComment[] }
const kept = new Map<string, Kept>();
const KEPT_MAX = 60;
function keep(key: string, value: Kept) {
  kept.delete(key);
  kept.set(key, value);
  for (const old of kept.keys()) { if (kept.size <= KEPT_MAX) break; kept.delete(old); }
}
/** Test hook: forget the comments that were read. */
export function forgetSaid() { kept.clear(); }

/** The comments of these few tasks, read once for each state of a task and only while the list is on screen. */
export function useComments(account: string, meId: string, rows: readonly { task: OrgTask; holder: { local: boolean } }[], on: boolean, readOne = taskComments) {
  const [, redraw] = useState(0);
  const wanted = useRef(new Map<string, string>());
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const keyOf = (task: string) => JSON.stringify([account, meId, task]);
  const read = rows.filter((r) => r.holder.local);
  const marks = JSON.stringify(read.map((r) => [r.task.id, commentsMark(r.task)]));
  useEffect(() => {
    if (!on) return;
    for (const { task } of read) {
      const key = keyOf(task.id), mark = commentsMark(task);
      if (kept.get(key)?.mark === mark || wanted.current.get(key) === mark) continue;
      if (task.commentCount === 0) { keep(key, { mark, comments: [] }); redraw((n) => n + 1); continue; }
      wanted.current.set(key, mark);
      // A read that fails is tried again when the task changes: the row says less until then, and nothing untrue. An answer
      // for an earlier state of the task is not shown over a later one.
      readOne(account, task.id).then((comments) => {
        if (wanted.current.get(key) !== mark) return;
        keep(key, { mark, comments });
        if (live.current) redraw((n) => n + 1);
      }, () => {});
    }
  }, [on, marks, account, meId]);
  return {
    of: (task: string): HandoverComment[] | undefined => kept.get(keyOf(task))?.comments,
    /** Comments that a press just read. */
    put: (task: OrgTask, comments: HandoverComment[]) => {
      const key = keyOf(task.id), mark = commentsMark(task);
      wanted.current.delete(key);
      keep(key, { mark, comments });
      redraw((n) => n + 1);
    },
  };
}

export function GaveOut({ today }: { today: string }) {
  const s = useSession();
  return <GaveOutList key={JSON.stringify([s.account, s.me.user.id, s.org.id])} today={today} />;
}

function GaveOutList({ today }: { today: string }) {
  const s = useSession();
  const org = bare(s.org.id), me = bare(s.me.user.id);
  // Every task this person can read, as the Projects page asks for it; Home's other read is only of what is assigned to them.
  const tasks = useResource(() => api.orgTasks(org), [org], false, ["tasks"]);
  const now = Date.now();
  const rows = useMemo(() => gaveOut(tasks.data ?? [], me, today, now), [tasks.data, me, today]);
  const [all, setAll] = useState(false);
  const [seen, onScreen] = useOnScreen();
  const shown = rows.slice(0, all ? rows.length : GAVE_LIMIT), read = rows.slice(0, GAVE_LIMIT);
  const comments = useComments(s.account, me, read, onScreen);

  // A list that never loaded says nothing: this person may have given nothing out, and Your work already says what failed.
  if (!rows.length) return null;

  return (
    <Section title="Work you gave out" sub={gaveWords(rows)}>
      <Async res={tasks}>
        {() => (
          <div ref={seen} class="pt-gave">
            {inGroups(shown).map(({ group, rows: inGroup }) => (
              <div key={group}>
                <h4 class="muted">{GAVE_LABEL[group]}</h4>
                <List class="portal-list" aria-label={GAVE_LABEL[group]}>
                  {inGroup.map((r) => (
                    <Row key={r.task.id} row={r} comments={comments.of(r.task.id)} blind={!read.includes(r)} me={me} today={today} now={now} onRead={(said) => comments.put(r.task, said)}
                      onOpen={() => openBoard(s, { workspaceId: bare(r.task.workspaceId), projectId: r.task.projectId ? bare(r.task.projectId) : null, task: r.task.id })} />
                  ))}
                </List>
              </div>
            ))}
            {rows.length > GAVE_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
          </div>
        )}
      </Async>
    </Section>
  );
}

function Row({ row, comments, blind, me, today, now, onOpen, onRead }: {
  row: GaveRow; comments: HandoverComment[] | undefined;
  /** This list does not read the comments of this row before it is asked about. */
  blind: boolean;
  me: string; today: string; now: number; onOpen: () => void; onRead: (comments: HandoverComment[]) => void;
}) {
  const s = useSession(), { task: t, holder, late } = row, open = row.group !== "finished";
  const how = useAskHow({
    id: answerKey(s, `how:${t.id}`), task: t, meId: me, holder, comments: holder.local ? comments : undefined, blind, may: open && mayAsk(row, s.org.workspaces, s.role, s.isOperator),
    nameOf: (id) => (id === me ? "you" : id === holder.id ? holder.name : undefined), ports: goingPorts(s.account, t.id), seen: (r) => onRead(r.comments),
  });
  const { words: said, look } = saidOf(row, comments, me, now), quiet = how.words.startsWith("No news");
  // Quiet since it was given: that nobody answered at all is said as well.
  const words = !open || !how.words ? said : quiet && said === NO_ANSWER ? `${said}. ${how.words}` : how.words, asked = open && how.words.startsWith("You asked");
  // Finished, and it waits for this person's word, which is given on the task.
  const mayLook = !!look && mayAsk(row, s.org.workspaces, s.role, s.isOperator);
  // The button goes with its press: the keyboard goes to its row.
  const li = useRef<HTMLLIElement>(null), wasAsked = useRef(asked);
  useLayoutEffect(() => { if (asked && !wasAsked.current && document.activeElement === document.body) li.current?.querySelector("button")?.focus({ preventScroll: true }); wasAsked.current = asked; }, [asked]);
  const facts = [holder.name, whereOf(t), changedWords(t, now)].filter(Boolean);
  const due = !t.done && t.due ? dueText(t.due, today) : "";
  return (
    <li ref={li} class="portal-row pt-gave-row" data-gave={t.id}>
      <button type="button" class="portal-rowbtn" onClick={onOpen} aria-label={`${[t.title, ...facts, due].filter(Boolean).join(". ")}. Open on the board`}>
        <Avatar name={holder.name} size={26} />
        <span class="pt-gave-main">
          <span class="ell">{t.title}</span>
          <span class="muted portal-parts">{facts.map((f, i) => <span key={i}>{f}{i < facts.length - 1 ? " · " : ""}</span>)}</span>
        </span>
        {due && <span class={`num pt-gave-due${late ? " late" : ""}`}>{due}</span>}
      </button>
      {(words || mayLook || how.act || how.notice) && <div class="pt-gave-foot">
        {mayLook && <span>Finished. <LinkButton underline="always" label={`Look it over: ${t.title}`} onClick={onOpen}>Look it over</LinkButton></span>}
        {words && <span class="muted" role={asked ? "status" : undefined}>{words}</span>}
        {how.act && <LinkButton tone="muted" underline="always" disabled={how.sending} busy={how.sending} label={`${how.act.label}: ${t.title}`} onClick={how.act.press}>{how.act.label}</LinkButton>}
        {how.notice && <span class="pt-answer-notice" role="alert">{how.notice}</span>}
      </div>}
    </li>
  );
}
