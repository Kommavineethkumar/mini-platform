// Home's "Work you gave out": the tasks this person handed to other people, where each one stands in words, and one line to
// ask how a quiet one is going. Nothing shows while there is nothing to say. The pure part is ../gaveOut.ts.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, Field, LinkButton, Section } from "@mini/kit";
import type { HandoverComment } from "@mini/briefs/handover";
import * as api from "../portal";
import { plainError, toPortalError } from "../host";
import { Async, toast, useResource } from "../kitx";
import { useSession } from "../session";
import { ASK_MAX, GAVE_LABEL, GAVE_LIMIT, askBody, changedWords, commentsMark, gaveOut, gaveWords, inGroups, isQuiet, mayAsk, saidOf, whereOf, type GaveRow, type Said } from "../gaveOut";
import { dueText } from "../projects";
import { addTaskComment, maybeSent, taskComments } from "../taskComments";
import { bare } from "../util";
import { openBoard } from "./Projects";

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
function useComments(account: string, meId: string, rows: readonly GaveRow[], on: boolean) {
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
      taskComments(account, task.id).then((comments) => {
        if (wanted.current.get(key) !== mark) return;
        keep(key, { mark, comments });
        if (live.current) redraw((n) => n + 1);
      }, () => {});
    }
  }, [on, marks, account, meId]);
  return {
    of: (task: string): HandoverComment[] | undefined => kept.get(keyOf(task))?.comments,
    /** What was just sent, until the task is read again. */
    add: (task: string, comment: HandoverComment) => {
      const key = keyOf(task), had = kept.get(key);
      wanted.current.delete(key);
      keep(key, { mark: had?.mark ?? "", comments: [...(had?.comments ?? []), comment] });
      redraw((n) => n + 1);
    },
  };
}

/** True from the first time the element is on screen. */
function useOnScreen() {
  const [node, ref] = useState<HTMLElement | null>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver !== "function");
  useEffect(() => {
    if (seen || !node) return;
    const io = new IntersectionObserver((all) => { if (all.some((e) => e.isIntersecting)) setSeen(true); });
    io.observe(node);
    return () => io.disconnect();
  }, [node, seen]);
  return [ref, seen] as const;
}

interface Ask { task: string; text: string; error?: string; sending?: boolean }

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
  const [ask, setAsk] = useState<Ask | null>(null);
  const [seen, onScreen] = useOnScreen();
  const shown = rows.filter((r, i) => all || i < GAVE_LIMIT || r.task.id === ask?.task);
  const comments = useComments(s.account, me, rows.filter((r, i) => i < GAVE_LIMIT || r.task.id === ask?.task), onScreen);
  const sending = useRef(false);
  const list = useRef<HTMLDivElement | null>(null);
  const place = useCallback((el: HTMLDivElement | null) => { list.current = el; seen(el); }, [seen]);

  // A list that never loaded says nothing: this person may have given nothing out, and Your work already says what failed.
  if (!rows.length) return null;

  const backTo = (task: string) => requestAnimationFrame(() => [...(list.current?.querySelectorAll<HTMLElement>("li[data-gave]") ?? [])]
    .find((el) => el.dataset.gave === task)?.querySelector<HTMLElement>("button")?.focus());
  const close = (task: string) => { setAsk(null); backTo(task); };
  const send = async (row: GaveRow) => {
    const text = ask?.text.trim() ?? "", id = row.task.id;
    if (sending.current || ask?.task !== id || !text) return;
    sending.current = true;
    setAsk({ task: id, text: ask.text, sending: true });
    try {
      const body = askBody(row.holder.id, text);
      const written = await addTaskComment(s.account, id, body);
      comments.add(id, written ?? { id: `sent:${id}`, author: { id: me, name: s.me.user.name }, body, createdAt: Date.now() });
      toast(`Asked ${row.holder.name}`);
      close(id);
    } catch (e) {
      setAsk({ task: id, text: ask.text, error: whyNot(e, row.holder.name) });
      // The field was off while it was being sent, which took the keyboard out of it: the words are still there to send again.
      requestAnimationFrame(() => { const at = document.activeElement; if (!at || at === document.body) list.current?.querySelector<HTMLElement>(".pt-gave-ask input")?.focus(); });
    } finally { sending.current = false; }
  };

  return (
    <Section title="Work you gave out" sub={gaveWords(rows)}>
      <Async res={tasks}>
        {() => (
          <div ref={place} class="pt-gave">
            {inGroups(shown).map(({ group, rows: inGroup }) => (
              <div key={group}>
                <h4 class="muted">{GAVE_LABEL[group]}</h4>
                <ul class="portal-list" aria-label={GAVE_LABEL[group]}>
                  {inGroup.map((r) => {
                    const said = saidOf(r, comments.of(r.task.id), me, now), open = ask?.task === r.task.id;
                    return (
                      <Row key={r.task.id} row={r} said={said} today={today} now={now}
                        onOpen={() => openBoard(s, { workspaceId: bare(r.task.workspaceId), projectId: r.task.projectId ? bare(r.task.projectId) : null, task: r.task.id })}
                        onAsk={!open && !ask?.text.trim() && isQuiet(r, said, now) && mayAsk(r, s.org.workspaces, s.role, s.isOperator) ? () => setAsk({ task: r.task.id, text: "" }) : undefined}>
                        {open && <AskBox ask={ask} name={r.holder.name} onText={(text) => setAsk((a) => (a && !a.sending ? { task: a.task, text } : a))} onSend={() => void send(r)} onCancel={() => close(r.task.id)} />}
                      </Row>
                    );
                  })}
                </ul>
              </div>
            ))}
            {rows.length > GAVE_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
          </div>
        )}
      </Async>
    </Section>
  );
}

function whyNot(e: unknown, name: string): string {
  if (maybeSent(e)) return "Mini could not confirm that this was sent. Open the task and look at its comments before you send it again.";
  const { code, status } = toPortalError(e);
  if (code === "forbidden" || status === 403) return `${name} was not asked. You can no longer comment on this task.`;
  if (code === "not_found" || status === 404) return `${name} was not asked. This task is not there any more, or you can no longer see it.`;
  return `${name} was not asked. ${plainError(e)}`;
}

function Row({ row, said, today, now, onOpen, onAsk, children }: { row: GaveRow; said: Said; today: string; now: number; onOpen: () => void; onAsk?: (() => void) | undefined; children?: ComponentChildren }) {
  const { task: t, holder, late } = row;
  const facts = [holder.name, whereOf(t), changedWords(t, now)].filter(Boolean);
  const due = !t.done && t.due ? dueText(t.due, today) : "";
  return (
    <li class="portal-row pt-gave-row" data-gave={t.id}>
      <button type="button" class="portal-rowbtn" onClick={onOpen} aria-label={`${[t.title, ...facts, due].filter(Boolean).join(". ")}. Open on the board`}>
        <Avatar name={holder.name} size={26} />
        <span class="pt-gave-main">
          <span class="ell">{t.title}</span>
          <span class="muted portal-parts">{facts.map((f, i) => <span key={i}>{f}{i < facts.length - 1 ? " · " : ""}</span>)}</span>
        </span>
        {due && <span class={`num pt-gave-due${late ? " late" : ""}`}>{due}</span>}
      </button>
      {(said.words || onAsk) && <div class="pt-gave-foot">
        {said.words && <span class="muted">{said.words}</span>}
        {onAsk && <LinkButton tone="muted" underline="always" label={`Ask how it is going: ${t.title}`} onClick={onAsk}>Ask how it is going</LinkButton>}
      </div>}
      {children}
    </li>
  );
}

/** One line to the person who has the task. Their name is on it, and on the button, before anything is sent. */
function AskBox({ ask, name, onText, onSend, onCancel }: { ask: Ask; name: string; onText: (text: string) => void; onSend: () => void; onCancel: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector("input")?.focus(); }, []);
  const long = ask.text.length > ASK_MAX, ready = !!ask.text.trim() && !long && !ask.sending;
  return (
    <div class="pt-gave-ask" ref={box}>
      <Field label={`Ask ${name}`} value={ask.text} disabled={!!ask.sending} onInput={onText} onEnter={() => { if (ready) onSend(); }} placeholder="How is it going?"
        error={ask.error ?? (long ? `Keep it under ${ASK_MAX} characters.` : undefined)} hint={`${name} is told, and it stays with the task's comments.`} />
      <div class="pt-gave-acts">
        <Button size="sm" disabled={!!ask.sending} onClick={onCancel}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={!ready} onClick={onSend}>{ask.sending ? "Sending…" : `Send to ${name}`}</Button>
      </div>
    </div>
  );
}
