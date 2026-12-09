import { useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, ErrorNote, Icon, Pill, Sheet } from "@mini/kit";
import { explain } from "./core";
import type { Milestone, Task } from "./core";
import type { BoardApi } from "./portal";
import { isDay, milestoneProgress, orderMilestones, shortDay } from "./plan";
import { focusOnMount, ProgressMark } from "./parts";

export { ProgressMark };

/**
 * Milestones of the board, in one sheet: the list, and a form to add or change one. `focus` opens a milestone (or "new")
 * straight away, for a click on the timeline.
 */
export function MilestoneManager({ milestones, tasks, doneColumn, api, canWrite, focus, onClose, onChanged, onOpenTask }: {
  milestones: Milestone[]; tasks: Task[]; doneColumn: string | undefined; api: BoardApi; canWrite: boolean; focus?: string | "new" | null;
  onClose: () => void; onChanged: () => void; onOpenTask: (t: Task) => void;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(focus ?? null);
  const current = editing && editing !== "new" ? milestones.find((m) => m.id === editing) ?? null : null;
  if (editing && (editing === "new" || current)) {
    return (
      <MilestoneForm key={editing} milestone={current} tasks={tasks} doneColumn={doneColumn} api={api} canWrite={canWrite}
        onBack={() => setEditing(null)} onClose={onClose} onChanged={onChanged} onOpenTask={onOpenTask} />
    );
  }
  const list = orderMilestones(milestones);
  return (
    <Sheet label="Milestones" title="Milestones" sub="Group tasks by what they are for, with a target date." width={440} onClose={onClose}
      footer={<><span class="grow" />{canWrite && <Button icon="plus" onClick={() => setEditing("new")}>New milestone</Button>}<Button onClick={onClose}>Close</Button></>}>
      <div class="sheet-body">
        {list.length === 0 && <EmptyPanel size="compact" icon={null} title="No milestones yet." body={canWrite ? "Add one to group tasks and see how far along they are." : undefined} />}
        <ul class="ms-list">
          {list.map((m) => {
            const p = milestoneProgress(m, tasks, doneColumn);
            return (
              <li key={m.id}>
                <button type="button" class="ms-row" onClick={() => setEditing(m.id)}>
                  <span class="ms-main">
                    <span class="ms-name ell">{m.title}</span>
                    <span class="ms-meta muted">{isDay(m.dueDate) ? `Target ${shortDay(m.dueDate)}` : "No target date"}</span>
                  </span>
                  {m.status === "closed" && <Pill kind="ok" icon="check">Closed</Pill>}
                  <ProgressMark done={p.done} total={p.total} />
                  <Icon name="right" size={13} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}

function MilestoneForm({ milestone, tasks, doneColumn, api, canWrite, onBack, onClose, onChanged, onOpenTask }: {
  milestone: Milestone | null; tasks: Task[]; doneColumn: string | undefined; api: BoardApi; canWrite: boolean;
  onBack: () => void; onClose: () => void; onChanged: () => void; onOpenTask: (t: Task) => void;
}) {
  const [title, setTitle] = useState(milestone?.title ?? "");
  const [description, setDescription] = useState(milestone?.description ?? "");
  const [due, setDue] = useState(milestone?.dueDate ?? "");
  const [status, setStatus] = useState<"open" | "closed">(milestone?.status ?? "open");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<symbol>();
  const operation = useRef<symbol | "write">();
  const openDelete = () => { if (!operation.current) { const token = Symbol(); operation.current = token; setConfirmDelete(token); } };
  const cancelDelete = () => {
    if (!confirmDelete || operation.current !== confirmDelete) return;
    operation.current = undefined;
    setConfirmDelete(undefined);
  };
  const begin = () => { operation.current = "write"; setSaving(true); setError(null); };
  const end = () => { operation.current = undefined; setSaving(false); };
  const [error, setError] = useState<string | null>(null);
  const mine = milestone ? tasks.filter((t) => t.milestoneId === milestone.id) : [];
  const p = milestone ? milestoneProgress(milestone, tasks, doneColumn) : null;

  const dirty = !milestone || title.trim() !== milestone.title || description !== (milestone.description ?? "") || (due || null) !== (milestone.dueDate ?? null) || status !== milestone.status;
  const ready = !!title.trim() && dirty && !saving;

  const save = async () => {
    if (!canWrite || !ready || operation.current) return;
    begin();
    try {
      if (milestone) await api.updateMilestone(milestone.id, { title: title.trim(), description, dueDate: due || null, status });
      else await api.createMilestone({ title: title.trim(), ...(description.trim() ? { description } : {}), ...(due ? { dueDate: due } : {}) });
      onChanged();
      onBack();
    } catch (e) { setError(explain(e)); } finally { end(); }
  };
  const remove = async () => {
    if (!canWrite || !milestone || !confirmDelete || operation.current !== confirmDelete) return;
    begin();
    setConfirmDelete(undefined);
    try { await api.deleteMilestone(milestone.id); onChanged(); onBack(); }
    catch (e) { setError(explain(e)); } finally { end(); }
  };

  return (
    <>
      <Sheet label={milestone ? `Milestone: ${milestone.title}` : "New milestone"} title={milestone ? "Milestone" : "New milestone"} width={440} onClose={() => { if (!operation.current) onClose(); }}
        sub={p ? <ProgressMark done={p.done} total={p.total} /> : undefined}
        footer={
          <>
            {milestone && canWrite && <Button kind="danger" icon="trash" onClick={openDelete} disabled={saving}>Delete</Button>}
            <span class="grow" />
            <Button onClick={() => { if (!operation.current) onBack(); }} disabled={saving}>Back</Button>
            {canWrite && <Button kind="primary" onClick={() => void save()} disabled={!ready || !!confirmDelete}>{saving ? "Saving…" : milestone ? "Save" : "Add milestone"}</Button>}
          </>
        }>
        <div class="sheet-body">
          <div class="kv">
            <label for="ms-title">Title</label>
            <input id="ms-title" class="inp" value={title} maxLength={120} readOnly={!canWrite} placeholder="Release 1.4" ref={milestone ? undefined : focusOnMount}
              onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
            <label for="ms-due">Target date</label>
            <div class="due-row">
              <input id="ms-due" class="inp" type="date" value={due} disabled={!canWrite} min="1970-01-01" max="2200-12-31" onInput={(e) => setDue((e.target as HTMLInputElement).value)} />
              {due && canWrite && <button type="button" class="btn ghost sm" onClick={() => setDue("")}>Clear</button>}
            </div>
            {milestone && (
              <>
                <label for="ms-status">Status</label>
                <select id="ms-status" class="inp" value={status} disabled={!canWrite} onChange={(e) => setStatus((e.target as HTMLSelectElement).value as "open" | "closed")}>
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                </select>
              </>
            )}
          </div>
          <div>
            <label class="lbl" for="ms-desc">Description</label>
            <textarea id="ms-desc" class="inp notes" rows={3} value={description} readOnly={!canWrite} maxLength={2000} placeholder={canWrite ? "What this milestone is for" : "No description"}
              onInput={(e) => setDescription((e.target as HTMLTextAreaElement).value)} />
          </div>
          <ErrorNote error={error} />
          {milestone && (
            <div class="blockers">
              <div class="cap">Tasks on this board · {mine.length}</div>
              {mine.length === 0 && <EmptyPanel size="compact" icon={null} title="No task on this board counts towards it yet." body="Set the milestone in a task to add it." />}
              <ul class="ms-tasks">{mine.map((t) => (
                <li key={t.id}><button type="button" class={`ms-task${t.column === doneColumn ? " done" : ""}`} onClick={() => onOpenTask(t)}>{t.title}</button></li>
              ))}</ul>
            </div>
          )}
        </div>
      </Sheet>
      {confirmDelete && milestone && (
        <Dialog title="Delete this milestone?" sub={milestone.title} width={380} onClose={cancelDelete}
          footer={<><Button onClick={cancelDelete}>Cancel</Button><Button kind="danger" icon="trash" onClick={() => void remove()}>Delete</Button></>}>
          <span class="muted">Its tasks stay on the board and simply lose the milestone.</span>
        </Dialog>
      )}
    </>
  );
}
