import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, ErrorNote, Icon, IconButton, useListMotion } from "@mini/kit";
import { explain } from "./core";
import type { BlockedBy, Column, Task } from "./core";
import type { BoardApi } from "./portal";
import { MAX_DEPENDENCIES, blockerCandidates } from "./plan";
import { openBlockers } from "./triage";
import { BlockerHolder, type AskContext } from "./TaskWaits";

/** The calm question asked before a blocked task is started anyway. Without `onConfirm` (the reader does not run the
 *  board, so the portal would refuse the override) it only says why the card stays and what it waits on. */
export function BlockedMoveDialog({ title, columnName, blockers, onCancel, onConfirm, holder }: {
  title: string; columnName: string; blockers: BlockedBy[]; onCancel: () => void; onConfirm?: () => void;
  /** Who has a blocker, in words; undefined when this person cannot see it. */
  holder?: (id: string) => string | undefined;
}) {
  const reviewed = useRef(true);
  const cancel = () => {
    reviewed.current = false;
    onCancel();
  };
  const confirm = () => {
    if (!reviewed.current || !onConfirm) return;
    reviewed.current = false;
    onConfirm();
  };
  return (
    <Dialog title={onConfirm ? "Move a blocked task?" : "This task is blocked"} sub={title} width={420} onClose={cancel}
      footer={onConfirm
        ? <><Button onClick={cancel}>Cancel</Button><Button kind="primary" icon="right" onClick={confirm}>Move anyway</Button></>
        : <Button kind="primary" onClick={cancel}>Close</Button>}>
      <div class="gate">
        {onConfirm
          ? <p class="gate-p">This task is still waiting on unfinished work. Moving it to <b>{columnName}</b> starts it before that work is done.</p>
          : <p class="gate-p">This task is still waiting on unfinished work, so it cannot move to <b>{columnName}</b> yet. A project manager or admin can start it before then.</p>}
        {blockers.length > 0 ? (
          <>
            <div class="cap">Waiting on</div>
            <ul class="gate-list">{blockers.map((b, i) => <li key={b.id || i}>{b.title}{holder?.(b.id) && <span class="muted"> · {holder(b.id)}</span>}</li>)}</ul>
          </>
        ) : <p class="gate-p muted">Some of what it waits on is not visible to you.</p>}
      </div>
    </Dialog>
  );
}

/** "Blocked by": the tasks this one waits on, with a way to add and remove them. Changes are saved at once, like comments. */
export function DependencyPicker({ task, tasks, api, canEdit, onChanged, onOpenTask, confirmedColumns, doneColumn, ask }: {
  task: Task; tasks: Task[]; api: Pick<BoardApi, "addDependency" | "removeDependency">; canEdit: boolean; onChanged: (t: Task) => void;
  /** Opens a blocker. Offered only for one on this board the reader can see (the portal lists no other). */
  onOpenTask?: (id: string) => void;
  /** Present only with the mounted Board's confirmed, non-optimistic task list. */
  confirmedColumns?: Column[];
  /** A team board: says who has each blocker, and lets a person ask them about it. */
  ask?: AskContext | undefined;
  /** Where finished work sits: it is offered last. */
  doneColumn?: string | undefined;
}) {
  const onBoard = useMemo(() => new Set(tasks.map((t) => t.id)), [tasks]);
  const [query, setQuery] = useState("");
  const composingQuery = useRef(false);
  const [queryComposing, setQueryComposing] = useState(false);
  const queryRevision = useRef(0);
  const shownQuery = queryRevision.current;
  const changeQuery = (next: string) => { queryRevision.current++; setQuery(next); };
  const startQueryComposition = () => {
    composingQuery.current = true;
    queryRevision.current++;
    setQueryComposing(true);
  };
  const finishQueryComposition = (value: string) => {
    if (!composingQuery.current) return;
    composingQuery.current = false;
    changeQuery(value);
    setQueryComposing(false);
  };
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [supersededRemoval, setSupersededRemoval] = useState<Task>();
  const blockers = task.blockedBy ?? [];
  const [finderExpanded, setFinderExpanded] = useState(false);
  const hasBlockers = blockers.length > 0;
  const finderAvailable = hasBlockers || finderExpanded;
  const open = openBlockers(task);
  const statusOf = (id: string) => {
    if (!confirmedColumns || !id || id === task.id || blockers.filter(b => b.id === id).length !== 1 ||
        tasks.filter(t => t.id === task.id).length !== 1) return;
    const matches = tasks.filter(t => t.id === id);
    const b = matches[0];
    if (matches.length !== 1 || !b) return;
    if (b.boardId !== task.boardId || b.workspaceId !== task.workspaceId || b.projectId !== task.projectId) return;
    const column = confirmedColumns.filter(c => c.id === b.column && c.name?.trim());
    if (column.length !== 1) return;
    const { due } = b;
    if (due !== null) {
      if (typeof due !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return;
      const date = new Date(due);
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== due) return;
    }
    return { column: column[0].name, due };
  };
  const matches = useMemo(() => blockerCandidates(tasks, task, query)
    .sort((a, b) => Number(a.column === doneColumn) - Number(b.column === doneColumn)).slice(0, 6), [tasks, task, query, doneColumn]); // finished work holds nothing up: it comes last
  const full = blockers.length >= MAX_DEPENDENCIES;
  const latestTask = useRef(task);
  latestTask.current = task;
  const showConfirmation = (reply: Task) => {
    const current = latestTask.current;
    // The reply contains the whole task, not just its blockers. A newer board refresh wins.
    if (reply.id === current.id && reply.updatedAt >= current.updatedAt) onChanged(reply);
  };

  const add = async (other: Task) => {
    if (pending.current || composingQuery.current || queryRevision.current !== shownQuery) return;
    pending.current = true;
    setBusy(true); setError(null); setSupersededRemoval(undefined);
    const reviewedSearch = queryRevision.current;
    try {
      const t = await api.addDependency(task.id, other.id);
      if (t?.id !== task.id || !Array.isArray(t.blockedBy) || !t.blockedBy.some(blocker => blocker?.id === other.id)) {
        setError("Board could not confirm this blocker. Check the task before trying again.");
        return;
      }
      const current = latestTask.current;
      if (current.id === task.id && current.boardId === task.boardId && current.updatedAt > t.updatedAt &&
          !current.blockedBy?.some(blocker => blocker.id === other.id)) {
        // A later teammate update can remove the confirmed blocker before its original reply arrives.
        setError("The latest board does not show this blocker. Your search is still here.");
        return;
      }
      showConfirmation(t);
      if (queryRevision.current === reviewedSearch) changeQuery("");
    }
    catch (e) { setError(explain(e)); }
    finally { pending.current = false; setBusy(false); }
  };
  const remove = async (b: BlockedBy) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError(null); setSupersededRemoval(undefined);
    try {
      const t = await api.removeDependency(task.id, b.id);
      // An absent list is not proof of an empty list. Accept the exact task's remaining blockers.
      if (t?.id !== task.id || t.boardId !== task.boardId || !Array.isArray(t.blockedBy) ||
          !t.blockedBy.every(blocker => typeof blocker?.id === "string" && blocker.id.trim() &&
            blocker.id !== b.id && typeof blocker.title === "string")) {
        setError("Board could not confirm removing this blocker. Check the task before trying again.");
        return;
      }
      const current = latestTask.current;
      if (current.id === task.id && current.boardId === task.boardId &&
          current.workspaceId === task.workspaceId && current.projectId === task.projectId &&
          t.workspaceId === task.workspaceId && t.projectId === task.projectId &&
          Number.isSafeInteger(t.updatedAt) && Number.isSafeInteger(current.updatedAt) &&
          t.updatedAt >= task.updatedAt && current.updatedAt > t.updatedAt &&
          current.blockedBy?.some(blocker => blocker.id === b.id)) {
        // The earlier removal was acknowledged, but don't overwrite a later re-add by a teammate.
        setSupersededRemoval(current);
        return;
      }
      showConfirmation(t);
    }
    catch (e) { setError(explain(e)); }
    finally { pending.current = false; setBusy(false); }
  };

  const listRef = useRef<HTMLUListElement>(null);
  useListMotion(listRef, blockers.map((b) => b.id));
  if (!canEdit && blockers.length === 0) return null;
  const finder = canEdit && !full && (
    <div class="dep-add">
      <span class="tb-ctl dep-find">
        <Icon name="search" size={14} />
        <input class="inp sm" type="search" aria-label="Find a task that blocks this one" placeholder="Add a blocker: search tasks" value={query} maxLength={80} disabled={!finderAvailable}
          onInput={(e) => changeQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            // Enter takes the first task found; Down goes into the list
            if (e.isComposing || queryComposing || (e.key !== "Enter" && e.key !== "ArrowDown") || !query.trim()) return;
            e.preventDefault();
            const first = matches[0];
            if (e.key === "ArrowDown") e.currentTarget.closest(".dep-add")?.querySelector<HTMLElement>(".dep-opt")?.focus();
            else if (first && !busy && !e.repeat) void add(first);
          }}
          onCompositionStart={startQueryComposition} onCompositionEnd={(e) => finishQueryComposition(e.currentTarget.value)} />
      </span>
      <span class="sr-only" role="status">{queryComposing || !query.trim() ? "" : matches.length ? `${matches.length} ${matches.length === 1 ? "task" : "tasks"} to choose from` : "No other task matches"}</span>
      {!queryComposing && query.trim() && (
        matches.length > 0
          ? <ul class="dep-pick" aria-label="Tasks you can add as a blocker">{matches.map((m) => (
              <li key={m.id}><button type="button" class="dep-opt" disabled={busy || !finderAvailable} onClick={() => void add(m)}><Icon name="plus" size={12} /><span class="ell">{m.title}</span></button></li>
            ))}</ul>
          : <EmptyPanel size="inline" icon={null} class="tb-flush" title="No other task matches" />
      )}
    </div>
  );
  return (
    <div class="blockers" role="group" aria-label="Blocked by">
      {blockers.length > 0 && <div class="cap">{open.length ? "Blocked by" : "Was blocked by"}</div>}
      {blockers.length > 0 && (
        <ul ref={listRef} class="dep-list">
          {blockers.map((b) => {
            const status = statusOf(b.id);
            return (
            <li key={b.id} data-flip-key={b.id} class={b.done ? "done" : ""}>
              {onOpenTask && onBoard.has(b.id)
                ? <button type="button" class="dep-t dep-open" title={`Open ${b.title}`} onClick={() => onOpenTask(b.id)}>{b.title}{b.done ? <span class="muted"> · done</span> : null}</button>
                : <span class="dep-t">{b.title}{b.done ? <span class="muted"> · done</span> : null}</span>}
              {status && <details class="set-disc dep-status">
                <summary>Why it is waiting</summary>
                <span>Last confirmed on this board: {status.column} · {status.due ? `Due ${status.due}` : "No due date"}</span>
              </details>}
              {canEdit && <IconButton icon="x" label={`Remove blocker ${b.title}`} size={12} disabled={busy} onClick={() => void remove(b)} />}
              {ask && <BlockerHolder task={task} blocker={b} tasks={tasks} ask={ask} canAsk={canEdit} />}
            </li>
          ); })}
        </ul>
      )}
      {/* Keep the finder mounted so it retains its text. Closed controls must not win the task sheet's initial focus. */}
      <details class="set-disc" open={hasBlockers || undefined} onToggle={(event) => setFinderExpanded(event.currentTarget.open)}>
        <summary hidden={hasBlockers}>Add a blocker</summary>
        {blockers.length === 0 && <EmptyPanel size="inline" icon={null} class="tb-flush" title="Nothing is holding this task up" />}
        {finder}
      </details>
      {canEdit && full && <div class="muted dep-none">A task can wait on at most {MAX_DEPENDENCIES} others.</div>}
      {supersededRemoval === task && <p class="muted" role="status">The removal was confirmed, but the latest board still shows this blocker.</p>}
      <ErrorNote error={error} />
    </div>
  );
}
