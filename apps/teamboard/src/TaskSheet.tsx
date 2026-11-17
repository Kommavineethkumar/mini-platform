import { Fragment } from "preact";
import { mini, type CollabRoom } from "@mini/sdk";
import { viewClient } from "./api";
import { buildTaskPrompt } from "./handoff";
import { BOT_PREFIX, botKey, botLabel, loadBots, resolveBot, triggerBot } from "./bots";
import { applyDecisionTemplate, isDecision, parseReviewDate, reviewOverdue, withDecisionLabel } from "./decisions";
import type { BotInfo } from "./bots";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabAvatarStack, CollabFieldLock, useCollabRoom, Avatar, Button, Dialog, ErrorNote, Icon, Pill, Sheet, Skeleton, ago } from "@mini/kit";
import { assigneeFromValue, assigneeValue, explain, fieldsPatch, labelKind, parseLabels, visibleFields } from "./core";
import type { BlockedBy, BoardData, Comment, FieldValues, Milestone, Risk, Task } from "./core";
import type { BoardApi, TaskPatch } from "./portal";
import { AssigneeMark, BlockedPill, RiskPills, focusOnMount, notifyBotRun } from "./parts";
import { blockedByServer } from "./triage";
import { FieldControl, FieldReadout } from "./fields";
import { BlockedMoveDialog, DependencyPicker } from "./Blocked";
import { RISKS, agentGate, approvalError, approverName, blockedGate, milestoneOption, milestoneProgress, orderMilestones } from "./plan";

const NEW_AGENT = "agent:+new";

export function TaskSheet({ presenceRoom = null, task, data, meId, api, today, agents, milestones = [], canApprove = false, onClose, onSaved, onCommented, onDeleted, onRunWithAgent }: {
  presenceRoom?: CollabRoom<unknown, unknown> | null;
  task: Task; data: BoardData; meId: string; api: BoardApi; today: string; agents: string[];
  /** The board's milestones, for the picker. */
  milestones?: Milestone[];
  /** Whether to offer "Approve for Agent" on a high risk task (admins, managers, approvers). The portal still decides. */
  canApprove?: boolean;
  onClose: () => void; onSaved: (t: Task) => void; onCommented: (id: string) => void; onDeleted: (id: string) => void;
  /** "Run with Agent": hands the task as it is saved to the Agent. */
  onRunWithAgent?: (t: Task) => void;
}) {
  const baseTask=useRef(task).current;
  const presence = useCollabRoom(presenceRoom);
  useEffect(() => () => presenceRoom?.setPresence({editing:null}), [presenceRoom]);
  const canEdit = data.can.write;
  const canDelete = canEdit && (task.createdBy.id === meId || data.can.delete);
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [column, setColumn] = useState(task.column);
  const [assignee, setAssignee] = useState(assigneeValue(task.assignee));
  const [bots, setBots] = useState<BotInfo[]>([]);
  const [storedBotId, setStoredBotId] = useState<string | null>(null);
  const [agentName, setAgentName] = useState("");
  const [due, setDue] = useState(task.due ?? "");
  const [labels, setLabels] = useState(task.labels.join(", "));
  const [milestoneId, setMilestoneId] = useState(task.milestoneId ?? "");
  const [risk, setRisk] = useState<Risk | "">(task.risk ?? "");
  const [held, setHeld] = useState<BlockedBy[] | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const defs = data.board.fields ?? [];
  const shownFields = visibleFields(defs);
  const [values, setValues] = useState<FieldValues>({ ...(task.fields ?? {}) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [replyTo,setReplyTo] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [posting, setPosting] = useState(false);
  const listEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const [list, stored] = await Promise.all([loadBots(), Promise.resolve().then(() => mini.kv.get(botKey(task.id))).catch(() => null)]);
      if (!live) return;
      const sid = typeof stored === "string" ? stored : (stored as { botId?: string } | null)?.botId ?? null;
      setBots(list); setStoredBotId(sid);
      const hit = task.assignee?.kind === "agent" ? resolveBot(list, task.assignee.name, sid) : null;
      // show the id-based choice once the list is known, unless the person already picked something else
      if (hit) setAssignee((cur) => (cur === assigneeValue(task.assignee) ? `${BOT_PREFIX}${hit.id}` : cur));
    })().catch(() => {});
    return () => { live = false; };
  }, []);

  const fireAssignedEvent = async (t: Task) => {
    if (t.assignee?.kind !== "agent") return;
    try { await mini.call("recipes.trigger.event.v1", { event: "teamboard.task.assigned", payload: { taskId: t.id, title: t.title, assignee: `agent:${t.assignee.name}` } }); }
    catch (e) { if ((e as { code?: string })?.code !== "not_found") throw e; }
  };

  const chosenBotId = assignee.startsWith(BOT_PREFIX) ? assignee.slice(BOT_PREFIX.length) : null;
  const dispatch = async (t: Task) => {
    if (t.assignee?.kind !== "agent") throw new Error("Assign this task to a Bot first.");
    const bot = resolveBot(bots, t.assignee.name, chosenBotId ?? storedBotId);
    const out = await triggerBot(bot, t);
    if (out.kind === "unavailable") throw new Error(out.message);
    if (out.kind === "handed-off" && out.runId) { await mini.kv.set(`bot-run:${t.id}`, { runId: out.runId, conversationId: bot!.id }); notifyBotRun(t.id); }
    mini.ui.toast(out.message);
    setNote(out.message);
  };

  useEffect(() => {
    let live = true;
    const refresh=()=>api.comments(task.id).then(c=>{if(live)setComments(c);}).catch(e=>{if(live){setComments([]);setError(explain(e));}});
    void refresh();
    const off=mini.on("portal.invalidate",()=>{if(!data.board.personal)void refresh();});
    return () => { live = false; off(); };
  }, [task.id,task.commentCount]);

  // everything that is not "unchanged" goes into one patch
  const patch = useMemo(() => {
    const p: TaskPatch = {};
    if (title.trim() !== baseTask.title) p.title = title.trim();
    if (notes.trimEnd() !== baseTask.notes) p.notes = notes;
    if (column !== baseTask.column) p.column = column;
    const wantsAgent = assignee === NEW_AGENT;
    const picked = chosenBotId ? bots.find((b) => b.id === chosenBotId) : undefined;
    const a = picked ? ({ kind: "agent", name: picked.title } as const) : wantsAgent ? (agentName.trim() ? ({ kind: "agent", name: agentName.trim() } as const) : undefined) : assigneeFromValue(assignee);
    if (!(wantsAgent && !agentName.trim())) {
      const before = assigneeValue(baseTask.assignee);
      const now = a ? (a.kind === "user" ? `user:${a.id}` : `agent:${a.name}`) : "";
      if (now !== before) p.assignee = a ?? null;
    }
    if ((due || null) !== baseTask.due) p.due = due || null;
    if ((milestoneId || null) !== (baseTask.milestoneId ?? null)) p.milestoneId = milestoneId || null;
    if ((risk || null) !== (baseTask.risk ?? null)) p.risk = risk || null;
    const l = parseLabels(labels);
    if (l.join("\u0000") !== baseTask.labels.join("\u0000")) p.labels = l;
    const f = fieldsPatch(defs, baseTask.fields, values);
    if (Object.keys(f).length) p.fields = f;
    return p;
  }, [title, notes, column, assignee, agentName, bots, due, labels, milestoneId, risk, values, task]);
  const decision = isDecision({ labels: parseLabels(labels) });
  const toggleDecision = () => setLabels(withDecisionLabel(parseLabels(labels), !decision).join(", "));
  const reviewDate = decision ? parseReviewDate(notes) : null;
  const dirty = Object.keys(patch).length > 0;
  // a required value can be changed but not cleared (tasks made before the field existed may lack it and still be edited)
  const cleared = shownFields.filter((d) => d.required && d.type !== "checkbox" && patch.fields?.[d.id] === null);
  const invalid = !title.trim() || (assignee === NEW_AGENT && !agentName.trim()) || cleared.length > 0;

  const save = async (force = false) => {
    if (!dirty || invalid || saving) return;
    setSaving(true); setError(null); setHeld(null);
    try {
      const t = await api.updateTask(task.id, { ...patch, ...(!data.board.personal ? {base:baseTask}:{}), ...(force?{force:true}:{}) });
      onSaved(t);
      if (chosenBotId) await mini.kv.set(botKey(task.id), chosenBotId).catch(() => {});
      else if (patch.assignee !== undefined) await mini.kv.set(botKey(task.id), null).catch(() => {});
      if (patch.assignee?.kind === "agent" || (chosenBotId && t.assignee?.kind === "agent")) {
        if (chosenBotId) {
          try { await dispatch(t); } catch (e) { setError(`Task saved, but the hand-off did not happen: ${explain(e)}`); setSaving(false); return; }
        } else {
          await fireAssignedEvent(t).catch(() => {});
        }
      }
      onClose();
    } catch (e) {
      // a blocked task leaving the first column: ask before starting it anyway
      const gate = blockedGate(e);
      if (gate) setHeld(gate.blockers); else setError(explain(e));
      setSaving(false);
    }
  };

  const personal = !!data.board.personal;
  const gate = agentGate(task, personal);
  const decide = async (step: "request" | "approve" | "reject") => {
    if (deciding) return;
    setDeciding(true); setError(null); setNote(null);
    try {
      const done = await (step === "request" ? api.requestApproval(task.id) : step === "approve" ? api.approveTask(task.id) : api.rejectTask(task.id));
      const status = step === "request" ? "pending" : step === "approve" ? "approved" : "rejected";
      onSaved({ ...task, approvalStatus: status, ...(done ?? {}) });
      setNote(step === "request" ? "Approval requested. An approver will review it." : step === "approve" ? "Approved. An agent may run this task now." : "Rejected. An agent will not run this task.");
    } catch (e) { setError(approvalError(e, step)); }
    finally { setDeciding(false); }
  };
  const close = () => { if (dirty && canEdit && !discard) setDiscard(true); else onClose(); };
  const remove = async () => {
    setConfirmDelete(false);
    try { await api.deleteTask(task.id); onDeleted(task.id); } catch (e) { setError(explain(e)); }
  };
  const post = async () => {
    const body = text.trim();
    if (!body || posting) return;
    setPosting(true);
    try {
      const c = await api.addComment(task.id, body, undefined, replyTo ?? undefined);
      setComments((cur) => [...(cur ?? []), c]);
      setText(""); setReplyTo(null); onCommented(task.id);
      requestAnimationFrame(() => listEnd.current?.scrollIntoView({ block: "nearest" }));
    } catch (e) { setError(explain(e)); }
    finally { setPosting(false); }
  };

  const people = data.people;
  const knownIds = new Set(people.map((p) => p.id));
  const assigneeOptions = [
    { value: "", label: "Unassigned" },
    ...people.map((p) => ({ value: `user:${p.id}`, label: p.id === meId ? `${p.name} (you)` : p.name })),
    // a person who left the board (or is not on it any more) stays selectable so saving does not drop them silently
    ...(task.assignee?.kind === "user" && !knownIds.has(task.assignee.id) ? [{ value: `user:${task.assignee.id}`, label: `${task.assignee.name} (no longer on this board)` }] : []),
    ...bots.map((b) => ({ value: `${BOT_PREFIX}${b.id}`, label: botLabel(b, bots) })),
    ...agents.filter((a) => !bots.some((b) => b.title === a)).map((a) => ({ value: `agent:${a}`, label: `Agent: ${a}` })),
    // a task whose Bot is gone keeps its name so saving does not drop it
    ...(task.assignee?.kind === "agent" && !bots.some((b) => b.title === task.assignee?.name) && !agents.includes(task.assignee.name) ? [{ value: `agent:${task.assignee.name}`, label: `Agent: ${task.assignee.name}` }] : []),
    ...(canEdit ? [{ value: NEW_AGENT, label: "Another agent…" }] : []),
  ];
  const colName = data.board.columns.find((c) => c.id === task.column)?.name ?? task.column;
  const ready = orderMilestones(milestones.filter((m) => m.status === "open" || m.id === task.milestoneId));
  const msProgress = (m: Milestone) => milestoneProgress(m, data.tasks, data.board.columns[data.board.columns.length - 1]?.id);
  const isLocalBot = task.assignee?.kind === "agent" && (!!chosenBotId || !!storedBotId || bots.some((b) => b.title === (task.assignee as { name: string }).name));
  // a high risk task needs an approver's yes before an agent or bot runs it (organisation boards only)
  const run = gate === "open"
    ? (onRunWithAgent ? <Button icon="agent" onClick={() => onRunWithAgent(task)} title={dirty ? "Uses the task as last saved" : undefined}>Run with Agent</Button> : null)
    : canApprove
      ? (
        <>
          <Button icon="check" onClick={() => void decide("approve")} disabled={deciding}>Approve for Agent</Button>
          {task.approvalStatus !== "rejected" && <Button onClick={() => void decide("reject")} disabled={deciding}>Reject</Button>}
        </>
      )
      : gate === "pending"
        ? <Pill kind="warn" icon="clock">Approval pending</Pill>
        : canEdit
          ? <Button icon="shield" onClick={() => void decide("request")} disabled={deciding}>Request approval</Button>
          : null;

  return (
    <>
      <Sheet label={`Task: ${task.title}`} width={440} onClose={close}
        title={<input class="sheet-title" aria-label="Task title" value={title} readOnly={!canEdit} maxLength={200} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />}
        sub={<span class="sheet-sub"><AssigneeMark task={task} size={16} /> {colName}{data.board.project ? ` · ${data.board.project.name}` : data.board.workspace ? ` · ${data.board.workspace.name}` : ""}</span>}
        footer={
          discard ? (
            <><span class="grow muted">Discard your changes?</span><Button onClick={() => setDiscard(false)}>Keep editing</Button><Button kind="danger" onClick={onClose}>Discard</Button></>
          ) : canEdit ? (
            <>
              {canDelete && <Button kind="danger" icon="trash" onClick={() => setConfirmDelete(true)}>Delete</Button>}
              <span class="grow" />
              {run}
              {isLocalBot && gate === "open" && <Button disabled={saving || dirty} onClick={() => { setSaving(true); void dispatch(task).catch((e) => setError(explain(e))).finally(() => setSaving(false)); }}>Dispatch to Bot</Button>}
              <Button onClick={close}>{dirty ? "Cancel" : "Close"}</Button>
              <Button kind="primary" onClick={() => void save()} disabled={!dirty || invalid || saving}>{saving ? "Saving…" : "Save"}</Button>
            </>
          ) : (
            <><span class="grow muted"><Icon name="lock" size={12} /> You can read this task but not change it.</span>{run}<Button onClick={onClose}>Close</Button></>
          )
        }>
        <div class="sheet-body" onFocusCapture={e => { const el=e.target; if(el instanceof HTMLElement)presenceRoom?.setPresence({editing:`${task.id}:${el.getAttribute("aria-label")??el.id}`,selection:[task.id]}); }} onBlurCapture={()=>presenceRoom?.setPresence({editing:null})}>
          <CollabAvatarStack peers={presence.peers.filter(p=>p.selection?.includes(task.id))}/>
          <CollabFieldLock peers={presence.peers} field={`${task.id}:ts-notes`} />
          {(task.labels.length > 0 || blockedByServer(task)) && (
            <div class="t-labels">
              <BlockedPill task={task} />
              {(blockedByServer(task) ? task.labels.filter((l) => l.trim().toLowerCase() !== "blocked") : task.labels).map((l) => <Pill key={l} kind={labelKind(l)}>{l}</Pill>)}
            </div>
          )}
          {!personal && task.risk === "high" && (
            <div class={`approval ${gate === "open" ? "ok" : gate}`} role="status">
              <div class="t-labels"><RiskPills task={task} /></div>
              <span class="muted">
                {gate === "open" ? `Approved for an agent run${approverName(task.approvedBy) ? ` by ${approverName(task.approvedBy)}` : ""}.`
                  : gate === "pending" ? (canApprove ? "An agent run is waiting for your decision." : "Waiting for an approver to decide whether an agent may run this.")
                  : gate === "rejected" ? "An approver declined an agent run. Change the task, then ask again."
                  : "An agent can run this only after an approver says yes."}
              </span>
              {note && <span class="approval-note">{note}</span>}
            </div>
          )}
          <DependencyPicker task={task} tasks={data.tasks} api={api} canEdit={canEdit} onChanged={onSaved} />
          <div class="kv">
            <label for="ts-col">Status</label>
            <select id="ts-col" class="inp" value={column} disabled={!canEdit} onChange={(e) => setColumn((e.target as HTMLSelectElement).value)}>
              {data.board.columns.map((c) => <option value={c.id}>{c.name}</option>)}
            </select>
            <label for="ts-who">Assignee</label>
            <div class="stack">
              <select id="ts-who" class="inp" value={assignee} disabled={!canEdit} onChange={(e) => setAssignee((e.target as HTMLSelectElement).value)}>
                {assigneeOptions.map((o) => <option value={o.value}>{o.label}</option>)}
              </select>
              {assignee === NEW_AGENT && <input class="inp" aria-label="Agent name" placeholder="Agent name, e.g. Release agent" value={agentName} maxLength={60} ref={focusOnMount} onInput={(e) => setAgentName((e.target as HTMLInputElement).value)} />}
            </div>
            <label for="ts-due">Due</label>
            <div class="due-row">
              <input id="ts-due" class="inp" type="date" value={due} disabled={!canEdit} min="1970-01-01" max="2200-12-31" onInput={(e) => setDue((e.target as HTMLInputElement).value)} />
              {due && canEdit && <button type="button" class="btn ghost sm" onClick={() => setDue("")}>Clear</button>}
            </div>
            {(ready.length > 0 || task.milestoneId) && (
              <>
                <label for="ts-ms">Milestone</label>
                <select id="ts-ms" class="inp" value={milestoneId} disabled={!canEdit} onChange={(e) => setMilestoneId((e.target as HTMLSelectElement).value)}>
                  <option value="">No milestone</option>
                  {ready.map((m) => <option value={m.id}>{milestoneOption(m, msProgress(m))}</option>)}
                  {task.milestoneId && !ready.some((m) => m.id === task.milestoneId) && <option value={task.milestoneId}>Milestone no longer listed</option>}
                </select>
              </>
            )}
            <label for="ts-risk">Risk</label>
            <div class="fld-c">
              <select id="ts-risk" class="inp" value={risk} disabled={!canEdit} onChange={(e) => setRisk((e.target as HTMLSelectElement).value as Risk | "")}>
                <option value="">Not set</option>
                {RISKS.map((r) => <option value={r.value}>{r.label}</option>)}
              </select>
              {risk === "high" && !personal && task.risk !== "high" && <span class="hint">Save first. A high risk task needs an approval before an agent runs it.</span>}
            </div>
            <label for="ts-labels">Labels</label>
            <input id="ts-labels" class="inp" value={labels} disabled={!canEdit} placeholder="Docs, Bug" onInput={(e) => setLabels((e.target as HTMLInputElement).value)} />
            {shownFields.map((d) => {
              const id = `ts-f-${d.id}`;
              const bad = cleared.some((x) => x.id === d.id);
              return (
                <Fragment key={d.id}>
                  <label id={`${id}-l`} for={id} class="fld" title={d.description}>{d.name}{d.required ? <span class="req" aria-label="required"> *</span> : null}</label>
                  <div class="fld-c">
                    {canEdit
                      ? <FieldControl def={d} value={values[d.id]} onChange={(v) => setValues((cur) => ({ ...cur, [d.id]: v }))} people={people} agents={agents} meId={meId} id={id} invalid={bad} />
                      : <FieldReadout def={d} value={values[d.id]} people={people} today={today} />}
                    {bad && <span class="hint err">{d.name} is required.</span>}
                  </div>
                </Fragment>
              );
            })}
            <span class="k">Created by</span>
            <span class="v">{task.createdBy.name}{task.via ? <> <Pill kind="agent" icon="agent">via {task.via}</Pill></> : null} <span class="muted">· {ago(task.createdAt)}</span></span>
          </div>

          <div>
            {canEdit && (
              <div class="t-labels" role="group" aria-label="Decision record">
                <Button size="sm" icon="check" aria-pressed={decision} onClick={toggleDecision}>{decision ? "Unmark decision" : "Mark as decision"}</Button>
                <Button size="sm" onClick={() => setNotes((n) => applyDecisionTemplate(n))} disabled={!decision}>Insert decision template</Button>
              </div>
            )}
            {decision && reviewOverdue({ labels: parseLabels(labels), notes }, today) && <div class="approval pending" role="status">Review date {reviewDate} has passed. Revisit this decision.</div>}
            <label class="lbl" for="ts-notes">Notes</label>
            <textarea id="ts-notes" class="inp notes" rows={4} value={notes} readOnly={!canEdit} placeholder={canEdit ? "Add details, links or acceptance criteria" : "No notes"} maxLength={10000} onInput={(e) => setNotes((e.target as HTMLTextAreaElement).value)} />
          </div>

          <ErrorNote error={error} />

          <div class="comments">
            <div class="cap">Comments{comments && comments.length > 0 ? ` · ${comments.length}` : ""}</div>
            {comments === null && <div class="cm"><Skeleton width="60%" height={11} /><div style={{ height: 6 }} /><Skeleton width="90%" height={10} /></div>}
            {comments?.length === 0 && <div class="muted" style={{ fontSize: 12.5 }}>No comments yet.</div>}
            {comments?.map((c) => (
              <div class="cm" key={c.id}>
                <Avatar name={c.author.name} size={22} />
                <div class="cm-main">
                  <div class="cm-head"><b>{c.author.name}</b>{c.via && <Pill kind="agent" icon="agent">via {c.via}</Pill>}<span class="muted">{ago(c.createdAt)}</span></div>
                  {c.thread?.parentId && <small class="muted">Reply to {comments?.find(parent=>parent.id===c.thread?.parentId)?.author.name ?? "a comment"}</small>}
                  <div class="cm-body">{c.body.replace(/@\{([^}]+)\}/g,(_,id)=>`@${data.people.find(p=>p.id===id)?.name??id}`)}</div>
                  {!personal && canEdit && <div style={{display:"flex",gap:4}}><button class="btn ghost sm" onClick={()=>setReplyTo(c.id)}>Reply</button>{["👍","❤️","🎉","👀","✅"].map(emoji=><button class="btn ghost sm" aria-label={`React ${emoji}`} aria-pressed={c.thread?.reactions.some(r=>r.emoji===emoji&&r.userId===meId)} onClick={()=>{void viewClient(mini.context.account??"").request("POST",`/tasks/${encodeURIComponent(task.id)}/comments/${encodeURIComponent(c.id)}/reactions`,{emoji}).then(()=>api.comments(task.id)).then(setComments).catch(e=>setError(explain(e)));}}>{emoji} {c.thread?.reactions.filter(r=>r.emoji===emoji).length||""}</button>)}</div>}
                </div>
              </div>
            ))}
            <div ref={listEnd} />
            {canEdit && (
              <div><div class="cm-new">
                <input class="inp" aria-label="Write a comment" placeholder="Write a comment" value={text} maxLength={4000} disabled={posting}
                  onInput={(e) => setText((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void post(); } }} />
                <Button size="sm" icon="send" label="Post comment" onClick={() => void post()} disabled={!text.trim() || posting} />
              </div>{replyTo&&<p role="status">Replying to a comment <button class="btn ghost sm" onClick={()=>setReplyTo(null)}>Cancel reply</button></p>}{!personal&&<label class="muted">Mention a teammate <select aria-label="Mention teammate" value="" onChange={e=>{if(e.currentTarget.value)setText(value=>`${value} @{${e.currentTarget.value}} `);}}><option value="">Choose a person…</option>{data.people.map(person=><option value={person.id}>{person.name}</option>)}</select></label>}</div>
            )}
          </div>
        </div>
      </Sheet>
      {held && (
        <BlockedMoveDialog title={task.title} columnName={data.board.columns.find((c) => c.id === column)?.name ?? column} blockers={held}
          onCancel={() => setHeld(null)} onConfirm={() => void save(true)} />
      )}
      {confirmDelete && (
        <Dialog title="Delete this task?" sub={task.title} width={380} onClose={() => setConfirmDelete(false)}
          footer={<><Button onClick={() => setConfirmDelete(false)}>Cancel</Button><Button kind="danger" icon="trash" onClick={() => void remove()}>Delete</Button></>}>
          <span class="muted">{data.board.personal ? "It is removed from your personal board on this device, with its comments." : "It disappears from the board for everyone in the workspace, with its comments. This is recorded in your organisation's audit log."}</span>
        </Dialog>
      )}
    </>
  );
}
