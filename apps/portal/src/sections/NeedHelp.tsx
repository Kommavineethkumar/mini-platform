// A project's Home, "Where help is needed": the open tasks whose holder said that they are stuck, in their words, who is helping
// already, and "I can help" for everybody else who may write here. It shows only when there is one, and says nothing about the
// tasks it did not read. The pure part is ../stuckTasks.ts; the press is @mini/briefs/help, the same as in Board's task sheet.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, LinkButton, Section } from "@mini/kit";
import { saidDay, type HandoverComment } from "@mini/briefs/handover";
import { useHelp } from "@mini/briefs/help";
import { toast } from "../kitx";
import { plainLine } from "../gaveOut";
import { List } from "../moves";
import { useOnScreen } from "../onScreen";
import { isClosed, type ProjectRow } from "../projects";
import { useSession } from "../session";
import { AT_ONCE, STUCK_LIMIT, inTurn, mayBeStuck, stuckRows, type StuckRow } from "../stuckTasks";
import { taskComments } from "../taskComments";
import type { OrgTask } from "../types";
import { bare } from "../util";
import { mayWriteTasks } from "../answerHere";
import { answerKey, meOf } from "./answerParts";
import { goingPorts, namesOf } from "./answerPorts";
import { useComments } from "./GaveOut";
import "./needHelp.css";

const readFew = inTurn(taskComments, AT_ONCE);

export function NeedHelp({ row, tasks, onOpen }: { row: ProjectRow; tasks: OrgTask[] | undefined; onOpen: (t: OrgTask) => void }) {
  const s = useSession(), me = bare(s.me.user.id), pid = row.projectId ? bare(row.projectId) : "", on = !!pid && !isClosed(row);
  const wanted = useMemo(() => (on ? mayBeStuck(tasks ?? [], pid) : []), [on, tasks, pid]);
  const [seen, onScreen] = useOnScreen(), [all, setAll] = useState(false);
  const comments = useComments(s.account, me, wanted.map((task) => ({ task, holder: { local: true } })), onScreen, readFew);
  const rows = stuckRows(wanted, comments.of, Date.now());
  // Nothing shows until something was read, so an unseen mark says when this part of the page is on screen.
  if (!rows.length) return wanted.length ? <span ref={seen} class="pt-help-mark" aria-hidden="true" /> : null;
  const may = mayWriteTasks(meOf(s), row.workspaceId, row.projectId);
  return (
    <Section title="Where help is needed" sub={rows.length > STUCK_LIMIT ? `${rows.length} tasks` : undefined}>
      {may && rows.some((r) => r.stuck.by.id !== me) && <p class="muted pt-help-note">“I can help” tells the person who has the task. Everyone on the board can read it.</p>}
      <div ref={seen}>
        <List class="portal-list" aria-label={`Where help is needed in ${row.name}`}>
          {rows.slice(0, all ? rows.length : STUCK_LIMIT).map((r) => <Row key={r.task.id} r={r} me={me} may={may} onOpen={() => onOpen(r.task)} onRead={(said) => comments.put(r.task, said)} />)}
        </List>
        {rows.length > STUCK_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
      </div>
    </Section>
  );
}

function Row({ r: { task: t, stuck }, me, may, onOpen, onRead }: { r: StuckRow; me: string; may: boolean; onOpen: () => void; onRead: (comments: HandoverComment[]) => void }) {
  const s = useSession(), mine = stuck.by.id === me, name = mine ? "You" : stuck.by.name, since = `stuck since ${saidDay(stuck.at, Date.now())}`;
  const help = useHelp<OrgTask>(answerKey(s, `help:${t.id}`), { stuck, meId: me, may, ports: goingPorts(s.account, t.id), seen: (x) => onRead(x.comments), over: (words) => toast(words) });
  const named = namesOf(s, [stuck.by, ...stuck.helpers]), words = stuck.words && plainLine(stuck.words, named);
  // The button goes with its press: the keyboard goes to the words that say who is helping.
  const said = useRef<HTMLSpanElement>(null), had = useRef(!!help.act);
  useLayoutEffect(() => { if (had.current && !help.act && document.activeElement === document.body) said.current?.focus({ preventScroll: true }); had.current = !!help.act; }, [!!help.act]);
  return (
    <li class="portal-row pt-gave-row" data-stuck={t.id}>
      <button type="button" class="portal-rowbtn" onClick={onOpen} aria-label={`${[t.title, `${name}, ${since}`, words].filter(Boolean).join(". ")}. Open on the board`}>
        <Avatar name={stuck.by.name} size={26} />
        <span class="pt-gave-main">
          <span class="ell">{t.title}</span>
          <span class="muted portal-parts">{name} · {since}</span>
        </span>
      </button>
      <div class="pt-gave-foot pt-help-foot">
        {words && <span class="pt-help-words">{words}</span>}
        <span class="pt-help-acts">
          {help.words && <span ref={said} class="muted" role="status" tabIndex={-1}>{help.words}</span>}
          {help.act && <Button size="sm" disabled={help.sending} busy={help.sending} label={`${help.act.label} with ${t.title}, tell ${stuck.by.name}`} onClick={help.act.press}>{help.act.label}</Button>}
        </span>
        {help.notice && <span class="pt-answer-notice" role="alert">{help.notice}</span>}
      </div>
    </li>
  );
}
