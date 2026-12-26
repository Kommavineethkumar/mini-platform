import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, DateField, Dialog, EmptyPanel, ErrorNote, Icon, Pill, Sheet } from "@mini/kit";
import { dayString, daysUntil, explain } from "./core";
import type { Milestone, Task } from "./core";
import type { BoardApi, MilestonePatch } from "./portal";
import { newerValues } from "@mini/types/newerValues";
import { isDay, milestoneProgress, orderMilestones, shortDay } from "./plan";
import { focusOnMount, ProgressMark } from "./parts";

export { ProgressMark };

/**
 * Milestones of the board, in one sheet: the list, and a form to add or change one. `focus` opens a milestone (or "new")
 * straight away, for a click on the timeline.
 */
export function MilestoneManager({ milestones, readError, retrying, onRetry, tasks, doneColumn, api, canWrite, focus, onClose, onChanged, onOpenTask }: {
  milestones: Milestone[]; readError?: string | null; retrying?: boolean; onRetry?: () => void; tasks: Task[]; doneColumn: string | undefined; api: BoardApi; canWrite: boolean; focus?: string | "new" | null;
  onClose: () => void; onChanged: () => void; onOpenTask: (t: Task) => void;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(focus ?? null);
  // Back put the keyboard on the first milestone, whichever one was looked at.
  const last = useRef(focus ?? null);
  if (editing) last.current = editing;
  // Going between the list and a milestone is a step inside one sheet: the sheet stays where it is and what it holds
  // settles (styles.css, .mini-sheet[data-step]). The marker sits just before the sheet, to find it by.
  const at = useRef<HTMLSpanElement>(null);
  const marker = <span ref={at} hidden />;
  const stepped = useRef(false);
  const go = (to: string | "new" | null) => {
    stepped.current = true;
    at.current?.nextElementSibling?.setAttribute("data-step", "out");
    setEditing(to);
  };
  useLayoutEffect(() => {
    if (stepped.current) at.current?.nextElementSibling?.setAttribute("data-step", "in");
    stepped.current = false;
  }, [editing]);
  const current = editing && editing !== "new" ? milestones.find((m) => m.id === editing) ?? null : null;
  const opened = useRef<{ id: string; api: BoardApi }>();
  const missing = !current && !!opened.current && opened.current.id === editing && opened.current.api === api;
  useLayoutEffect(() => {
    if (current) opened.current = { id: current.id, api };
    else if (!missing) opened.current = undefined;
  }, [api, current, missing]);
  if (editing && (editing === "new" || current || missing)) {
    return (
      <>{marker}<MilestoneForm key={editing} milestone={current} missing={missing} tasks={tasks} doneColumn={doneColumn} api={api} canWrite={canWrite}
        onBack={() => go(null)} onClose={onClose} onChanged={onChanged} onOpenTask={onOpenTask} /></>
    );
  }
  const list = orderMilestones(milestones);
  return (
    <>{marker}<Sheet label="Milestones" title="Milestones" sub="Group tasks by what they are for, with a target date." width={440} onClose={onClose}
      footer={<>{canWrite && <Button icon="plus" onClick={() => go("new")}>New milestone</Button>}<span class="grow" /><Button onClick={onClose}>Close</Button></>}>
      <div class="sheet-body">
        {readError && <div>
          <ErrorNote error={`${list.length ? "Showing the last confirmed milestones. " : ""}Could not load milestones: ${readError}`} />
          {onRetry && <Button size="sm" disabled={retrying} onClick={onRetry}>{retrying ? "Checking milestones…" : "Retry milestones"}</Button>}
        </div>}
        {!readError && list.length === 0 && <EmptyPanel size="compact" icon={null} title="No milestones yet" body={canWrite ? "Add one to group tasks and see how far along they are." : undefined} />}
        <ul class="ms-list">
          {list.map((m) => {
            const p = milestoneProgress(m, tasks, doneColumn);
            const late = m.status !== "closed" && (p.total === 0 || p.done < p.total) ? -(daysUntil(m.dueDate ?? null, dayString(new Date())) ?? 0) : 0;
            return (
              <li key={m.id}>
                {/* biome-ignore lint/a11y/noAutofocus: Back goes to the milestone that was left, not to the first. */}
                <button type="button" class="ms-row" autoFocus={m.id === last.current} onClick={() => go(m.id)}>
                  <span class="ms-main">
                    <span class="ms-name">{m.title}</span>
                    <span class="ms-meta muted">{isDay(m.dueDate) ? `Target ${shortDay(m.dueDate)}` : "No target date"}{late > 0 && <span class="ms-late"> · {late} {late === 1 ? "day" : "days"} late</span>}</span>
                  </span>
                  {m.status === "closed" && <Pill kind="ok" icon="check">Closed</Pill>}
                  <ProgressMark done={p.done} total={p.total} />
                  <Icon name="right" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet></>
  );
}

function MilestoneForm({ milestone, missing, tasks, doneColumn, api, canWrite, onBack, onClose, onChanged, onOpenTask }: {
  milestone: Milestone | null; missing: boolean; tasks: Task[]; doneColumn: string | undefined; api: BoardApi; canWrite: boolean;
  onBack: () => void; onClose: () => void; onChanged: () => void; onOpenTask: (t: Task) => void;
}) {
  const [draft, setDraft] = useState(() => ({
    title: milestone?.title ?? "", description: milestone?.description ?? "", due: milestone?.dueDate ?? "",
    status: milestone?.status ?? "open",
  }));
  const targetMissing = useRef(missing);
  targetMissing.current = missing;
  const initialDraft = useRef(draft);
  const currentDraft = useRef(draft);
  const edit = (patch: Partial<typeof draft>) => {
    if (!active.current || !canWrite || targetMissing.current || operation.current) return;
    currentDraft.current = { ...currentDraft.current, ...patch };
    setDraft(currentDraft.current);
  };
  type TextField = "title" | "description";
  const composing = useRef<TextField>();
  const [composingField, showComposing] = useState<TextField>();
  const startComposition = (field: TextField) => {
    if (!active.current || !canWrite || targetMissing.current || operation.current) return;
    composing.current = field;
    showComposing(field);
  };
  const finishComposition = (field: TextField, value: string) => {
    if (composing.current !== field) return;
    edit({ [field]: value });
    composing.current = undefined;
    showComposing(undefined);
  };
  const { title, description, due, status } = draft;
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{ token: symbol; review: string; title: string }>();
  const operation = useRef<symbol | "write">();
  const writeActive = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => () => { active.current = false; }, []);
  type Destination = () => (() => void) | undefined;
  const [discard, setDiscard] = useState<{ token: symbol; destination: Destination }>();
  const finishLeaving = (destination: Destination) => {
    const open = destination();
    if (!open) return;
    active.current = false;
    open();
  };
  const leave = (destination: Destination) => {
    const pending = operation.current;
    if (!active.current || composing.current || (pending && !(targetMissing.current && pending === "write"))) return;
    if (Object.keys(changes(currentDraft.current)).length) {
      const token = Symbol();
      operation.current = token;
      setDiscard({ token, destination });
      return;
    }
    finishLeaving(destination);
  };
  const settleDiscard = (leaveNow: boolean) => {
    if (!active.current || !discard || operation.current !== discard.token) return;
    operation.current = writeActive.current ? "write" : undefined;
    setDiscard(undefined);
    if (leaveNow) finishLeaving(discard.destination);
  };
  const draftTarget = useRef({ api, id: milestone?.id });
  useLayoutEffect(() => {
    if (!active.current || !milestone || missing || operation.current ||
        draftTarget.current.api !== api || draftTarget.current.id !== milestone.id) return;
    const baseline = initialDraft.current;
    const latest = currentDraft.current;
    // Refresh untouched fields together with their baseline so an unrelated edit never resends them.
    const confirmed: Partial<typeof draft> = {};
    const description = milestone.description ?? "";
    if (composing.current !== "title" && latest.title === baseline.title && latest.title !== milestone.title)
      confirmed.title = milestone.title;
    if (composing.current !== "description" && latest.description === baseline.description && latest.description !== description)
      confirmed.description = description;
    const due = milestone.dueDate ?? "";
    if (latest.due === baseline.due && latest.due !== due) confirmed.due = due;
    if (latest.status === baseline.status && latest.status !== milestone.status) confirmed.status = milestone.status;
    if (Object.keys(confirmed).length === 0) return;
    initialDraft.current = { ...baseline, ...confirmed };
    currentDraft.current = { ...latest, ...confirmed };
    setDraft(currentDraft.current);
  }, [api, milestone, missing, saving, confirmDelete, discard, composingField]);
  const deleteReview = (m: Milestone) => JSON.stringify([m.id, m.title, m.description ?? "", m.dueDate ?? null, m.status]);
  const openDelete = () => {
    if (!active.current || !milestone || targetMissing.current || operation.current) return;
    operation.current = Symbol();
    setConfirmDelete({ token: operation.current, review: deleteReview(milestone), title: milestone.title });
  };
  const cancelDelete = () => {
    if (!confirmDelete || operation.current !== confirmDelete.token) return;
    operation.current = undefined;
    setConfirmDelete(undefined);
  };
  useLayoutEffect(() => { if (missing && confirmDelete) cancelDelete(); }, [missing, confirmDelete]);
  const begin = () => {
    writeActive.current = true; operation.current = "write"; setSaving(true); setError(null); setComparing(false);
  };
  const end = () => {
    writeActive.current = false;
    if (operation.current === "write") operation.current = undefined;
    if (active.current) setSaving(false);
  };
  const finish = () => {
    if (!active.current) return;
    active.current = false;
    onChanged();
    onBack();
  };
  const [error, setError] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const mine = milestone ? tasks.filter((t) => t.milestoneId === milestone.id) : [];
  const linked = useRef({ api, mine, onOpenTask });
  linked.current = { api, mine, onOpenTask };
  const openLinked = (reviewed: Task) => leave(() => {
    // Do not retire the draft if the Board no longer shows the reviewed task linked here.
    const latest = linked.current;
    const task = latest.api === api && latest.mine.find(t => t.id === reviewed.id && t.boardId === reviewed.boardId &&
      t.workspaceId === reviewed.workspaceId && t.projectId === reviewed.projectId && t.milestoneId === reviewed.milestoneId);
    if (!task) {
      setError("That task is no longer linked to this milestone. Your draft is still here.");
      return;
    }
    return () => latest.onOpenTask(task);
  });
  const p = milestone ? milestoneProgress(milestone, tasks, doneColumn) : null;

  const changes = ({ title, description, due, status }: typeof draft): MilestonePatch => {
    const initial = initialDraft.current;
    return {
      ...(title.trim() !== initial.title.trim() ? { title: title.trim() } : {}),
      ...(description !== initial.description ? { description } : {}),
      ...(due !== initial.due ? { dueDate: due || null } : {}),
      ...(status !== initial.status ? { status } : {}),
    };
  };
  // What the portal said a teammate had saved, until the board itself shows it.
  const [newer, setNewer] = useState<Partial<Milestone>>({});
  useLayoutEffect(() => setNewer({}), [milestone]);
  const conflicts = (patch: MilestonePatch, now: Partial<Milestone> = newer) => {
    if (!milestone) return [];
    const initial = initialDraft.current, latest = { ...milestone, ...now };
    const changed = (field: string, submitted: string | null | undefined, original: string | null, latest: string | null) =>
      submitted !== undefined && original !== latest && submitted !== latest ? { field, submitted, original, latest } : null;
    return [
      changed("title", patch.title, initial.title.trim(), latest.title),
      changed("description", patch.description, initial.description, latest.description ?? ""),
      changed("target date", patch.dueDate, initial.due || null, latest.dueDate ?? null),
      changed("status", patch.status, initial.status, latest.status),
    ].filter(row => row !== null);
  };
  // Saving again after the comparison uses the draft, over the values that were shown and no newer ones.
  const compared = useRef("");
  const compare = (rows: ReturnType<typeof conflicts>) => {
    compared.current = JSON.stringify(rows.map(row => [row.field, row.latest]));
    setError(null);
    setComparing(true);
  };
  const comparison = comparing && canWrite ? conflicts(changes(draft)) : [];
  const fieldValue = (value: string | null, field: string) => value || (field === "target date" ? "No target date" : "Empty");
  const canSave = (value: typeof draft) => !!value.title.trim() && (!milestone || Object.keys(changes(value)).length > 0);
  const fieldsLocked = missing || !canWrite || saving || !!confirmDelete || !!discard;
  const ready = !missing && canSave(draft) && !saving && !composingField;

  const save = async () => {
    const submitted = currentDraft.current;
    if (!active.current || !canWrite || targetMissing.current || composing.current || !canSave(submitted) || operation.current) return;
    const patch = changes(submitted);
    const met = conflicts(patch);
    if (met.length && compared.current !== JSON.stringify(met.map(row => [row.field, row.latest]))) {
      compare(met);
      return;
    }
    const shown = (field: string, first: string | null) => { const row = met.find(r => r.field === field); return row ? row.latest : first; };
    const initial = initialDraft.current;
    const base = {
      ...(patch.title !== undefined ? { title: shown("title", initial.title) } : {}),
      ...(patch.description !== undefined ? { description: shown("description", initial.description) } : {}),
      ...(patch.dueDate !== undefined ? { dueDate: shown("target date", initial.due || null) } : {}),
      ...(patch.status !== undefined ? { status: shown("status", initial.status) } : {}),
    } as MilestonePatch;
    const { title, description, due } = submitted;
    begin();
    try {
      if (milestone) {
        const saved = await api.updateMilestone(milestone.id, patch, base);
        // Confirm only submitted fields. Personal boards keep description whitespace; Portal trims it.
        const savedDescription = patch.description === undefined || saved?.description === patch.description ||
          saved?.description === patch.description.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
        if (saved?.id !== milestone.id || (patch.title !== undefined && saved.title !== patch.title) ||
          !savedDescription || (patch.dueDate !== undefined && saved.dueDate !== patch.dueDate) ||
          (patch.status !== undefined && saved.status !== patch.status)) {
          if (active.current) setError("Board could not confirm this save. Your draft is still here. Check the milestone before saving again.");
          return;
        }
      } else {
        const name = title.trim(), details = description.trim();
        const saved = await api.createMilestone({ title: name, ...(details ? { description } : {}), ...(due ? { dueDate: due } : {}) });
        const echoed = saved?.description;
        const matchesDescription = echoed == null ? !details : typeof echoed === "string" && echoed.trim() === details;
        if (!saved || typeof saved.id !== "string" || !saved.id.trim() || saved.title !== name ||
          saved.dueDate !== (due || null) || saved.status !== "open" || !matchesDescription) {
          if (active.current) setError("Board could not confirm milestone creation. Your draft is still here. Check the milestone list before trying again.");
          return;
        }
      }
      if (!targetMissing.current && operation.current === "write") finish();
    } catch (e) {
      const now = newerValues(e) as Partial<Milestone> | null, rows = now ? conflicts(patch, { ...newer, ...now }) : [];
      if (active.current && now && rows.length) { setNewer(was => ({ ...was, ...now })); compare(rows); }
      else if (active.current) setError(explain(e));
    } finally { end(); }
  };
  const remove = async () => {
    if (!active.current || !canWrite || !milestone || targetMissing.current || !confirmDelete || operation.current !== confirmDelete.token) return;
    if (deleteReview(milestone) !== confirmDelete.review) {
      cancelDelete();
      setError("Milestone changed. Review it again before deleting.");
      return;
    }
    begin();
    setConfirmDelete(undefined);
    try {
      const reply = await api.deleteMilestone(milestone.id);
      if (!reply || typeof reply !== "object" || !("ok" in reply) || reply.ok !== true) {
        throw new Error("Board could not confirm this milestone deletion. Your draft is still here. Check the milestones before trying again.");
      }
      finish();
    } catch (e) { if (active.current) setError(explain(e)); } finally { end(); }
  };

  return (
    <>
      <Sheet label={missing ? "Milestone unavailable" : milestone ? `Milestone: ${milestone.title}` : "New milestone"} title={milestone || missing ? "Milestone" : "New milestone"} width={440} onClose={() => leave(() => onClose)}
        sub={p ? <ProgressMark done={p.done} total={p.total} /> : undefined}
        footer={
          <>
            {milestone && canWrite && <Button kind="danger" icon="trash" onClick={openDelete} disabled={saving || !!discard}>Delete</Button>}
            <span class="grow" />
            <Button onClick={() => leave(() => onBack)} disabled={(saving && !missing) || !!discard}>Back</Button>
            {canWrite && <Button kind="primary" onClick={() => void save()} disabled={!ready || !!confirmDelete || !!discard}>{saving ? "Saving…" : milestone || missing ? "Save" : "Add milestone"}</Button>}
          </>
        }>
        <div class="sheet-body">
          {missing && <p role="status">This milestone is no longer on the board. You can copy your draft before leaving.</p>}
          <div class="kv">
            <label for="ms-title">Title</label>
            <input id="ms-title" class="inp" value={title} maxLength={120} readOnly={fieldsLocked} placeholder="Release 1.4" ref={milestone || missing ? undefined : focusOnMount}
              onInput={(e) => edit({ title: e.currentTarget.value })} onCompositionStart={() => startComposition("title")}
              onKeyDown={(e) => { if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return; e.preventDefault(); if (!e.repeat && ready) void save(); }}
              onCompositionEnd={(e) => finishComposition("title", e.currentTarget.value)} />
            <span class="k">Target date</span>
            <div class="due-row">
              <DateField ariaLabel="Target date" value={due} disabled={fieldsLocked} min="1970-01-01" max="2200-12-31" onInput={due => edit({ due })} />
              {due && canWrite && <button type="button" class="btn ghost sm" disabled={fieldsLocked} onClick={() => edit({ due: "" })}>Clear</button>}
            </div>
            {(milestone || missing) && (
              <>
                <label for="ms-status">Status</label>
                <select id="ms-status" class="inp" value={status} disabled={fieldsLocked} onChange={(e) => edit({ status: e.currentTarget.value === "closed" ? "closed" : "open" })}>
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                </select>
              </>
            )}
          </div>
          <div>
            <label class="lbl" for="ms-desc">Description</label>
            <textarea id="ms-desc" class="inp notes" rows={3} value={description} readOnly={fieldsLocked} maxLength={2000} placeholder={canWrite ? "What this milestone is for" : "No description"}
              onInput={(e) => edit({ description: e.currentTarget.value })} onCompositionStart={() => startComposition("description")}
              onCompositionEnd={(e) => finishComposition("description", e.currentTarget.value)} />
          </div>
          <ErrorNote error={error ?? (comparison.length
            ? `Milestone changed since you opened it: ${comparison.map(row => row.field).join(", ")}. Your draft is still here. Save again to use it instead.` : null)} />
          {comparison.length > 0 && <section aria-label="Conflicting milestone fields">
            {comparison.map(row => <div key={row.field}>
              <div class="cap">{row.field}</div>
              <dl class="kv" aria-label={`Compare ${row.field}`} style={{ alignItems: "start" }}>
                <dt class="k">Original</dt>
                <dd class="fld-c" style={{ margin: 0 }}><span class="pre">{fieldValue(row.original, row.field)}</span></dd>
                <dt class="k">Your draft</dt>
                <dd class="fld-c" style={{ margin: 0 }}><span class="pre">{fieldValue(row.submitted, row.field)}</span></dd>
                <dt class="k">Last seen on board</dt>
                <dd class="fld-c" style={{ margin: 0 }}><span class="pre">{fieldValue(row.latest, row.field)}</span></dd>
              </dl>
            </div>)}
          </section>}
          {milestone && (
            <div class="blockers">
              <div class="cap">Tasks on this board · {mine.length}</div>
              {mine.length === 0 && <EmptyPanel size="compact" icon={null} title="No task on this board counts towards it yet" body="Set the milestone in a task to add it." />}
              <ul class="ms-tasks">{mine.map((t) => (
                <li key={t.id}><button type="button" class={`ms-task${t.column === doneColumn ? " done" : ""}`}
                  disabled={saving || !!confirmDelete || !!discard} onClick={() => openLinked(t)}>{t.title}</button></li>
              ))}</ul>
            </div>
          )}
        </div>
      </Sheet>
      {discard && (
        <Dialog title="Discard milestone changes?" width={380} onClose={() => settleDiscard(false)}
          footer={<><Button onClick={() => settleDiscard(false)}>Keep editing</Button><Button kind="danger" onClick={() => settleDiscard(true)}>Discard changes</Button></>}>
          <span class="muted">Your milestone draft has not been saved.</span>
        </Dialog>
      )}
      {confirmDelete && milestone && (
        <Dialog title="Delete this milestone?" sub={confirmDelete.title} width={380} onClose={cancelDelete}
          footer={<><Button onClick={cancelDelete}>Cancel</Button><Button kind="danger" icon="trash" onClick={() => void remove()}>Delete</Button></>}>
          <span class="muted">Its tasks stay on the board and simply lose the milestone.</span>
        </Dialog>
      )}
    </>
  );
}
