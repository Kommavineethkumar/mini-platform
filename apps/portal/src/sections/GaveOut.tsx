// Home's "Work you gave out": the tasks this person handed to other people, where each one stands in words, and one press to
// ask how a quiet one is going. Nothing shows while there is nothing to say. The pure part is ../gaveOut.ts.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, LinkButton, Section } from "@mini/kit";
import type { HandoverComment } from "@mini/briefs/handover";
import { useAskHow } from "@mini/briefs/use-ask-how";
import * as api from "../portal";
import { Async, useResource } from "../kitx";
import { useSession } from "../session";
import { GAVE_LABEL, GAVE_LIMIT, NO_ANSWER, changedWords, gaveOut, gaveWords, inGroups, mayAsk, saidOf, whereOf, type GaveRow } from "../gaveOut";
import { useOnScreen } from "../onScreen";
import { dueText } from "../projects";
import { useSaid } from "../useSaid";
import { bare } from "../util";
import { answerKey } from "./answerParts";
import { goingPorts } from "./answerPorts";
import { openBoard } from "./Projects";
import { List } from "../moves";

export { forgetSaid } from "../useSaid";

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
  const comments = useSaid(s.account, me, read.filter((r) => r.holder.local).map((r) => r.task), onScreen);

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
