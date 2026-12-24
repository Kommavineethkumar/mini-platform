// In the task sheet, for whoever asked something and got nothing back: "Ben has not looked yet. Asked on Monday", one press
// that reminds Ben, and the way to ask somebody else. It says nothing until the ask has been quiet for a while. The reminder is
// one comment under the ask (@mini/briefs/remind): once a day at most, never twice, and nobody is told without the press.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, ErrorNote, Icon, Listbox } from "@mini/kit";
import { openAsk, readyBody, readyNote, waitWords, type OpenAsk } from "@mini/briefs/handover";
import { useRemind, type RemindPorts } from "@mini/briefs/remind";
import { assignedUserId, boardDoneColumn, explain, type BoardData, type Comment, type Task } from "./core";
import { approverName } from "./plan";
import { reviewColumnOf, whoReviews } from "./reviewAsk";
import { tellOnce } from "./tellOnce";
import type { Teller } from "./whoWaits";
import type { BoardApi } from "./portal";
import "./remind.css";

export type RemindApi = Pick<BoardApi, "task" | "comments" | "addComment">;
export interface RemindCtx {
  task: Task; data: BoardData; meId: string; api: RemindApi;
  /** The comments as they are now; `sent` when one of them was written here. */
  onRows: (rows: Comment[], sent: boolean) => void;
}
const ports = (api: RemindApi, id: string): RemindPorts<Task> => ({
  read: () => api.task(id), comments: () => api.comments(id), comment: (body, parentId) => api.addComment(id, body, undefined, parentId), reason: explain,
});

/** Why the task, as it was just read, waits for nobody any more. */
function overNow(ask: OpenAsk, data: BoardData, t: Task): string | undefined {
  if (ask.about === "look") return t.column === reviewColumnOf(data.board, boardDoneColumn(data.board)) ? undefined : "This task is not in review any more";
  if (ask.about === "decision") return t.approvalStatus === "pending" ? undefined : `${approverName(t.approvedBy) || "Somebody"} decided this already`;
  if (t.column === boardDoneColumn(data.board)) return "This task is finished";
  return assignedUserId(t) === ask.to ? undefined : "Somebody else has this task now";
}

/** The ask of this kind that this person made and that has been quiet long enough to say so. */
export function lateAsk(comments: readonly Comment[] | null, about: OpenAsk["about"], task: Pick<Task, "due">, meId: string): OpenAsk | undefined {
  const ask = comments ? openAsk(comments, about) : undefined;
  return ask && ask.by.id === meId && waitWords(ask, { name: "", due: task.due, now: Date.now() }).late ? ask : undefined;
}

/** `to`: who is told, the person asked where nobody else is given. `children`: what else can be done about it. */
export function RemindRow({ ask, to, task, data, meId, api, onRows, children }: RemindCtx & { ask: OpenAsk; to?: string | undefined; children?: ComponentChildren }) {
  const via = useMemo(() => ports(api, task.id), [api, task.id]);
  const known = data.people.find((p) => p.id === (to ?? ask.to)), asked = data.people.find((p) => p.id === ask.to);
  const row = useRef<HTMLDivElement>(null);
  const r = useRemind<Task>({
    id: JSON.stringify(["remind", meId, task.id, ask.id]), ask, to: known && { id: known.id, name: known.name }, name: asked?.name ?? "A teammate", due: task.due, meId, may: data.can.write, ports: via,
    over: (t) => overNow(ask, data, t), seen: (now) => onRows(now.comments as Comment[], false), sent: () => onRows([], true),
  });
  // The button goes with its press: the keyboard stays with the line that says so.
  const offered = !!r.act, was = useRef(offered);
  useEffect(() => { if (was.current && !offered && document.activeElement === document.body) row.current?.focus({ preventScroll: true }); was.current = offered; }, [offered]);
  return (
    <div ref={row} class="rm" tabIndex={-1}>
      <p class="ho-line" role="status"><Icon name="clock" size={12} /><span>{r.words}</span></p>
      {(r.act || (!!children && data.can.write)) && <div class="ho-acts">
        {r.act && <Button size="sm" disabled={r.sending} busy={r.sending} title={known && `${known.name} will be told`} onClick={r.act.press}>{r.act.label}</Button>}
        {data.can.write && children}
      </div>}
      <ErrorNote error={r.notice} />
    </div>
  );
}

/** The same ask, in the same words, for another person of the board. The newest request is the one that counts, so the first one waits for nobody. */
export function AskElse({ ask, task, data, meId, api, onRows }: RemindCtx & { ask: OpenAsk }) {
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState("");
  const [now, setNow] = useState<{ sending?: boolean; error?: string; /** It may have been posted: when it was first tried. */ since?: number | undefined }>({});
  const busy = useRef(false);
  const choices: Teller[] = useMemo(() => whoReviews(task, data.board, data.people, meId).choices.filter((p) => p.id !== ask.to), [task, data, meId, ask.to]);
  const to = choices.find((p) => p.id === who), sure = now.since === undefined;
  if (!choices.length) return null;
  const send = async () => {
    if (busy.current || !to) return;
    busy.current = true;
    const since = now.since ?? Date.now();
    setNow({ sending: true, since: now.since });
    try {
      const rows = await api.comments(task.id), mine = rows.find((c) => c.id === ask.id);
      onRows(rows, false);
      if (sure && openAsk(rows, "look")?.id !== ask.id) { setNow({ error: `There is an answer now, so ${to.name} was not asked.` }); return; }
      const told = await tellOnce(api, { taskId: task.id, body: readyBody(to.id, mine ? readyNote(mine) : ""), meId, since, check: !sure });
      setNow(told.ok ? {} : { error: told.error, since: told.unsure ? since : undefined });
      if (told.ok) onRows([], true);
    } catch (e) { setNow({ error: explain(e), since: now.since }); }
    finally { busy.current = false; }
  };
  return (
    <>
      <Button size="sm" kind="ghost" expanded={open} onClick={() => setOpen((v) => !v)}>Ask somebody else…</Button>
      {open && <div class="rm-else">
        <Listbox ariaLabel="Who to ask instead" placeholder="Choose a person" value={who} options={choices.map((p) => ({ value: p.id, label: p.name }))} disabled={!!now.sending || !sure} onChange={setWho} />
        {to && <Button size="sm" kind="primary" busy={!!now.sending} disabled={!!now.sending} onClick={() => void send()}>{now.sending ? `Asking ${to.name}…` : sure ? `Ask ${to.name}` : "Try again"}</Button>}
        {to && <p class="ho-note" role="status">{to.name} will be told, with the same words. Everyone on this board can read them.</p>}
        <ErrorNote error={now.error} />
      </div>}
    </>
  );
}

/** Under an approval that waits, for whoever asked for it with a line: any approver this board knows can be reminded, one at a time. */
export function ApprovalWait({ comments, ...ctx }: RemindCtx & { comments: readonly Comment[] | null }) {
  const { task, data, meId } = ctx;
  const [who, setWho] = useState("");
  const ask = useMemo(() => lateAsk(comments, "decision", task, meId), [comments, task, meId]);
  if (!ask || task.approvalStatus !== "pending") return null;
  const may = data.people.filter((p) => p.id !== meId && ["owner", "admin", "approver"].includes(p.role)), only = may.length === 1 ? may[0]?.id : undefined;
  const again = waitWords(ask, { name: "", due: task.due, now: Date.now() }).remind;
  return (
    <RemindRow {...ctx} ask={ask} to={only ?? (who || undefined)}>
      {again && !only && may.length > 1 && <Listbox ariaLabel="Who to remind" placeholder="Choose who to remind" value={who} options={may.map((p) => ({ value: p.id, label: p.name }))} onChange={setWho} />}
    </RemindRow>
  );
}
