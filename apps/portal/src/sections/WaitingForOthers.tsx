// Home's "Waiting for others": this person's own tasks that a teammate was asked to look at and has not yet, with one press
// that reminds them once a day at most. What they handed to others is in "Work you gave out". Nothing shows while nobody is
// waited for. The pure part is ../waitingFor.ts.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, LinkButton, Section } from "@mini/kit";
import type { HandoverComment } from "@mini/briefs/handover";
import { useRemind } from "@mini/briefs/remind";
import { mayWriteTasks } from "../answerHere";
import { GAVE_LIMIT, whereOf } from "../gaveOut";
import { List } from "../moves";
import { useOnScreen } from "../onScreen";
import { useSession } from "../session";
import type { OrgTask } from "../types";
import { useSaid } from "../useSaid";
import { FORMER, bare } from "../util";
import { mayWait, waitingFor, type WaitRow } from "../waitingFor";
import { answerKey, meOf } from "./answerParts";
import { goingPorts } from "./answerPorts";
import { openBoard } from "./Projects";

/** `tasks`: this person's own, as Home read them. */
export function WaitingForOthers({ tasks }: { tasks: readonly OrgTask[] | undefined }) {
  const s = useSession();
  return <Waiting key={JSON.stringify([s.account, s.me.user.id, s.org.id])} tasks={tasks} />;
}

function Waiting({ tasks }: { tasks: readonly OrgTask[] | undefined }) {
  const s = useSession(), me = bare(s.me.user.id);
  const mine = useMemo(() => mayWait(tasks ?? [], me), [tasks, me]);
  const [here, onScreen] = useOnScreen();
  const said = useSaid(s.account, me, mine, onScreen);
  const [all, setAll] = useState(false);
  const rows = waitingFor(mine, said.of, me);
  if (!mine.length) return null;
  return (
    <div ref={here} class="pt-wait">
      {rows.length > 0 && <Section title="Waiting for others" sub={`${rows.length}`}>
        <List class="portal-list" aria-label="Waiting for others">
          {rows.slice(0, all ? rows.length : GAVE_LIMIT).map((r) => <Row key={r.ask.id} row={r} me={me} onRead={(c) => said.put(r.task, c)} />)}
        </List>
        {rows.length > GAVE_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
      </Section>}
    </div>
  );
}

function Row({ row, me, onRead }: { row: WaitRow; me: string; onRead: (comments: HandoverComment[]) => void }) {
  const s = useSession(), { task: t, ask, to } = row, name = s.nameOf(to);
  // "Someone" is a name that is still being read, or that this person may not see.
  const known = name !== "Someone" && name !== FORMER;
  const r = useRemind({
    id: answerKey(s, `remind:${ask.id}`), ask, to: known ? { id: to, name } : undefined, name, due: t.due, meId: me,
    may: mayWriteTasks(meOf(s), t.workspaceId, t.projectId ?? null), ports: goingPorts(s.account, t.id),
    over: (now) => (now.column === t.column ? undefined : "This task was moved"), seen: (read) => onRead(read.comments),
  });
  // The button goes with its press: the keyboard goes to its row.
  const li = useRef<HTMLLIElement>(null), offered = !!r.act, was = useRef(offered);
  useLayoutEffect(() => { if (was.current && !offered && document.activeElement === document.body) li.current?.querySelector("button")?.focus({ preventScroll: true }); was.current = offered; }, [offered]);
  const where = whereOf(t);
  return (
    <li ref={li} class="portal-row pt-gave-row" data-wait={t.id}>
      <button type="button" class="portal-rowbtn" onClick={() => openBoard(s, { workspaceId: bare(t.workspaceId), projectId: t.projectId ? bare(t.projectId) : null, task: t.id })}
        aria-label={`${[t.title, where].filter(Boolean).join(". ")}. Open on the board`}>
        <Avatar name={name} size={26} />
        <span class="pt-gave-main">
          <span class="ell">{t.title}</span>
          {where && <span class="muted ell">{where}</span>}
        </span>
      </button>
      <div class="pt-gave-foot">
        <span class="muted" role={r.act ? undefined : "status"}>{r.words}</span>
        {r.act && <LinkButton tone="muted" underline="always" disabled={r.sending} busy={r.sending} label={`${r.act.label}: ${t.title}`} onClick={r.act.press}>{r.act.label}</LinkButton>}
        {r.notice && <span class="pt-answer-notice" role="alert">{r.notice}</span>}
      </div>
    </li>
  );
}
