import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import { explain, type Task } from "./core";
import type { BoardApi, TaskReview } from "./portal";

const fields = ["title", "notes"] as const;
type Field = typeof fields[number];
type TextFields = Pick<Task, Field>;
type Draft = Partial<TextFields>;
type Decisions = Partial<Record<Field, "latest" | "mine">>;

const storedText = (field: Field, value: string) => field === "title"
  ? value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "")
  : value.replace(/\p{White_Space}+$/gu, "");

export function ReviewedTaskEdits({ api, base, draft, onClose, onFinishWithoutEdits, onSaved }: {
  api: BoardApi; base: Task; draft: Draft; onClose: () => void; onFinishWithoutEdits: () => void; onSaved: (task: Task) => void;
}) {
  const active = useRef(false);
  const busy = useRef(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [latest, setLatest] = useState<TaskReview & { reviewedRevision: string }>();
  const activeReview = useRef<typeof latest>();
  const [decisions, paintDecisions] = useState<Decisions>({});
  const currentDecisions = useRef(decisions);
  const applying = useRef(false);
  const heldChoices = useRef<{ revision: string; saved: TextFields; draft: Draft; choices: Decisions }>();
  const setChoices = (choices: Decisions) => { currentDecisions.current = choices; paintDecisions(choices); };
  const choose = (field: Field, value: NonNullable<Decisions[Field]>) => {
    if (!active.current || !latest || activeReview.current !== latest) return;
    setChoices({ ...currentDecisions.current, [field]: value });
  };
  const [error, setError] = useState<string>();

  const load = async () => {
    if (!active.current || busy.current) return;
    busy.current = true;
    activeReview.current = undefined;
    setLoading(true); setError(undefined); setLatest(undefined); setChoices({});
    try {
      const result = await api.readTaskReview?.(base.id);
      if (!active.current) return;
      if (!result || typeof result.reviewedRevision !== "string" || !/^[a-f0-9]{64}$/.test(result.reviewedRevision)) {
        setError("This Portal does not support reviewed task edits. Nothing was saved.");
        return;
      }
      if (result.task?.id !== base.id) { setError("Portal did not return the task you were reviewing. Nothing was saved."); return; }
      const review = { task: result.task, reviewedRevision: result.reviewedRevision };
      const held = heldChoices.current;
      heldChoices.current = undefined;
      if (held?.revision === review.reviewedRevision &&
          fields.every(field => held.saved[field] === review.task[field] && held.draft[field] === draft[field])) {
        setChoices(held.choices);
      }
      activeReview.current = review;
      setLatest(review);
    } catch (e) {
      const failure = e as { code?: string; status?: number } | null;
      if (failure?.code === "forbidden" || failure?.code === "not_found" || failure?.status === 401 || failure?.status === 403 || failure?.status === 404) {
        heldChoices.current = undefined;
      }
      if (active.current) setError(explain(e));
    } finally {
      busy.current = false;
      if (active.current) setLoading(false);
    }
  };
  useEffect(() => {
    active.current = true;
    void load();
    return () => { active.current = false; };
  }, []);

  const rows = latest ? fields.map(field => {
    const current = latest.task[field] ?? "";
    const original = base[field] ?? "";
    const staged = draft[field];
    // Portal may already show this wording after an unconfirmed save or another teammate's edit.
    const proposed = staged !== undefined && storedText(field, staged) !== current ? staged : undefined;
    const conflict = proposed !== undefined && current !== original;
    return { field, original, current, proposed, conflict, pick: decisions[field] };
  }) : [];
  const resolve = (choices: Decisions) => {
    const patch: Draft = {};
    let unresolved = false;
    for (const r of rows) {
      const pick = choices[r.field];
      if (r.conflict && !pick) unresolved = true;
      if (r.proposed !== undefined && (!r.conflict || pick === "mine")) patch[r.field] = r.proposed;
    }
    return { patch, unresolved };
  };
  const displayed = resolve(decisions);
  const canApply = !!latest && !displayed.unresolved && Object.keys(displayed.patch).length > 0;
  const canFinishWithoutEdits = !!latest && !displayed.unresolved && !canApply;
  const finishWithoutEdits = () => {
    if (!active.current || busy.current || !latest || activeReview.current !== latest) return;
    const { patch, unresolved } = resolve(currentDecisions.current);
    if (unresolved || Object.keys(patch).length) return;
    active.current = false;
    activeReview.current = undefined;
    onFinishWithoutEdits();
  };
  const apply = async () => {
    if (!active.current || busy.current || !latest || activeReview.current !== latest) return;
    const { patch, unresolved } = resolve(currentDecisions.current);
    if (unresolved || !Object.keys(patch).length) return;
    activeReview.current = undefined;
    busy.current = true; applying.current = true;
    setSaving(true); setError(undefined);
    try {
      const task = await api.updateTask(base.id, { ...patch, reviewedRevision: latest.reviewedRevision });
      if (!active.current) return;
      // Reviewed writes are not merged: Portal trims title and trailing note whitespace before returning the saved task.
      const title = patch.title === undefined ? undefined : storedText("title", patch.title);
      const notes = patch.notes === undefined ? undefined : storedText("notes", patch.notes);
      if (task?.id !== base.id || task.boardId !== latest.task.boardId ||
          (title !== undefined && task.title !== title) || (notes !== undefined && task.notes !== notes)) {
        throw new Error("Team Board could not confirm these edits. Your draft is still here.");
      }
      onSaved(task);
    } catch (e) {
      if (!active.current) return;
      const err = e as { code?: string; status?: number; detail?: { reason?: string } } | undefined;
      const conflict = err?.detail?.reason === "reviewed_task_changed" || err?.code === "conflict";
      if (!conflict && err?.code !== "forbidden" && err?.code !== "not_found" && ![401, 403, 404, 409].includes(err?.status ?? 0)) {
        heldChoices.current = { revision: latest.reviewedRevision, saved: { title: latest.task.title, notes: latest.task.notes },
          draft: { ...draft }, choices: { ...currentDecisions.current } };
      }
      setLatest(undefined); setChoices({});
      setError(conflict
        ? "The task changed after this review. Nothing was saved. Load the latest task to review again."
        : `${explain(e)} Load the latest task before trying again.`);
    } finally {
      busy.current = false;
      applying.current = false;
      if (active.current) setSaving(false);
    }
  };
  const close = () => { if (!applying.current && active.current) { active.current = false; onClose(); } };
  return <Dialog title="Review task edits" width={580} onClose={close}
    sub="Compare your draft with what teammates saved. Nothing changes until you apply it."
    footer={<>
      <Button onClick={close} disabled={saving}>Back to editing</Button>
      {canFinishWithoutEdits && <Button onClick={finishWithoutEdits}>Keep saved task and close</Button>}
      {!latest && !loading && <Button onClick={() => void load()} disabled={saving}>Load latest task</Button>}
      <Button kind="primary" disabled={!canApply || loading || saving} onClick={() => void apply()}>{saving ? "Applying…" : "Apply reviewed edits"}</Button>
    </>}>
    {loading && <p role="status">Loading the latest task…</p>}
    {error && <p role="alert">{error}</p>}
    {rows.map(r => {
      const label = r.field === "title" ? "Title" : "Notes";
      return <fieldset key={r.field} style={{ minWidth: 0, margin: "0 0 var(--sp-3)", borderColor: "var(--hair)" }}>
        <legend>{label}</legend>
        <Text label="Latest saved" value={r.current} />
        {r.proposed !== undefined && <Text label="Your draft" value={r.proposed} />}
        {r.conflict ? <>
          <Text label="When you opened the task" value={r.original} />
          <p>Both versions changed. Choose which to keep.</p>
          <label><input type="radio" name={`review-${base.id}-${r.field}`} checked={r.pick === "latest"} disabled={saving}
            onChange={() => choose(r.field, "latest")} /> Keep latest {label.toLowerCase()}</label>
          {" "}
          <label><input type="radio" name={`review-${base.id}-${r.field}`} checked={r.pick === "mine"} disabled={saving}
            onChange={() => choose(r.field, "mine")} /> Use my {label.toLowerCase()}</label>
        </> : draft[r.field] === undefined && r.current !== r.original ? <p>Teammate edit stays.</p> : null}
      </fieldset>;
    })}
    {canFinishWithoutEdits && <p role="status">There are no remaining edits to apply.</p>}
  </Dialog>;
}

function Text({ label, value }: { label: string; value: string }) {
  return <div style={{ marginBottom: "var(--sp-2)" }}>
    <strong>{label}</strong>
    <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{value || <span class="muted">Empty</span>}</div>
  </div>;
}
