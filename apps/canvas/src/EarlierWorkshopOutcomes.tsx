import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, ErrorNote } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { openTask, standing, taskPlace, useBoardReads } from "./boardTasks";
import { TaskStand } from "./TaskMark";
import { ownSession, readSession, sessionId, WORKSHOP_ROOM, type Session, type Stored, type TaskRef } from "./workshop";
import type { WorkshopRoom } from "./panelHooks";
import { isBeside } from "./teamBoards";

const identity = (scope: CollabScope | undefined) => scope && scope.kind !== "personal" &&
  scope.account && scope.orgId && scope.self?.id && scope.capabilities.canRead
  ? JSON.stringify([scope.kind, scope.key, scope.account, scope.orgId, scope.workspaceId, scope.projectId, scope.self.id, scope.role])
  : undefined;
const numbered = (row: Stored<unknown>) => !row.pending && Number.isSafeInteger(row.seq) && row.seq > 0;
type Choice = { entry: string; session: string; seq: number };
const publishedSession = (row: Stored<unknown> | undefined) => {
  const value = row && numbered(row) && ownSession(row);
  return value && value.stage === "published" && value.publication?.state === "published" && value.decision ? value : undefined;
};

/** An earlier outcome's follow-ups: where they stand on the Board now, or as they were published when that cannot be read. */
function EarlierFollowUps({ scope, tasks, current }: { scope: CollabScope; tasks: readonly TaskRef[]; current(): boolean }) {
  const place = useMemo(() => taskPlace(scope), [scope]), reads = useBoardReads(place, tasks.map(t => t.id), true);
  const [problem, setProblem] = useState<string | null>(null);
  const stands = tasks.map(task => ({ task, standing: standing(reads.read, task.id) })), known = stands.filter(s => s.standing.is !== "unknown").length;
  return <>
    <p class="chat-note">{!known ? "Follow-ups as published, not their current status."
      : known === tasks.length ? "Where each follow-up stands now, from the Board."
      : "Where each follow-up stands now, from the Board. Those it does not list are shown as published."}</p>
    <ul class="wk-list">{stands.map(({ task, standing: s }) => s.is === "unknown" && !reads.installed
      ? <li key={task.id}>{task.title}{task.assignee ? ` · ${task.assignee.name}` : ""}</li>
      : <li key={task.id} class="wk-item"><div class="wk-idea"><span class="chat-body">{task.title}</span><span class="chat-meta"><TaskStand standing={s} was={task.assignee?.name ?? "Unassigned"} /></span></div>
        {place && s.is !== "gone" && <Button size="sm" kind="ghost" label={`Open “${task.title}” on the Board`} onClick={() => { if (current()) setProblem(openTask(place, task.id)); }}>Open</Button>}
      </li>)}</ul>
    <ErrorNote error={problem} />
  </>;
}

export function EarlierWorkshopOutcomes({ room, active, me, isOpen, readScope }: {
  room: WorkshopRoom; active: Session; me: string; isOpen(): boolean; readScope(): CollabScope | undefined;
}) {
  const scope = identity(room.scope);
  const binding = useMemo(() => ({}), [room, scope, active.id]);
  const currentBinding = useRef<object>();
  currentBinding.current = binding;
  const section = useRef<HTMLElement>(null);
  const visibleDisclosure = useRef<{ room: WorkshopRoom; scope: string | undefined; generation: number }>();
  const epoch = useRef(0);
  const generation = epoch.current;
  const [view, setView] = useState<{ binding: object; generation: number; choice?: Choice }>();
  useLayoutEffect(() => {
    currentBinding.current = binding;
    const retire = () => { epoch.current++; setView(undefined); };
    const offReplace = room.subscribe("replaced", retire);
    const offStatus = room.subscribe("status", () => { if (room.status !== "live") retire(); });
    const offAccess = room.subscribe("access", retire);
    return () => { currentBinding.current = undefined; offReplace(); offStatus(); offAccess(); };
  }, [room]);
  const current = () => currentBinding.current === binding && epoch.current === generation && isOpen() &&
    !!scope && isBeside(WORKSHOP_ROOM, room.name) && room.status === "live" && room.capabilities.canRead &&
    room.scope.self?.id === me && identity(room.scope) === scope && identity(readScope()) === scope;

  // Teammates can retire a published outcome while its exact choice owns keyboard focus.
  const previous = visibleDisclosure.current;
  const pane = section.current;
  const focused = pane?.ownerDocument.activeElement;
  const retiredChoice = view && previous?.room === room && previous.scope === scope &&
    previous.generation === generation && focused?.matches(".wk-earlier-choice") &&
    pane?.contains(focused) ? focused : undefined;
  useLayoutEffect(() => {
    visibleDisclosure.current = { room, scope, generation };
    if (!retiredChoice || retiredChoice.isConnected || !pane?.isConnected || section.current !== pane || !current()) return;
    const { activeElement, body } = pane.ownerDocument;
    if (!activeElement || activeElement === body || activeElement === retiredChoice)
      pane.querySelector<HTMLButtonElement>(".wk-earlier-toggle")?.focus({ preventScroll: true });
  });

  if (!current()) return null;
  const entries = room.entries(), exactActive = room.get(sessionId(active.facilitator.id));
  if (!exactActive || !numbered(exactActive) || ownSession(exactActive)?.id !== active.id || readSession(entries)?.id !== active.id) return null;
  const earlier = entries.flatMap(row => {
    const outcome = publishedSession(row);
    return outcome && outcome.id !== active.id ? [{ row, outcome }] : [];
  }).sort((a, b) => b.row.seq - a.row.seq);
  const opened = view?.binding === binding && view.generation === generation ? view : undefined;
  const selected = opened?.choice;
  const exact = (choice: Choice) => {
    const row = room.get(choice.entry), outcome = publishedSession(row);
    return outcome && outcome.id === choice.session && row?.seq === choice.seq &&
      outcome.id !== active.id && readSession(room.entries())?.id === active.id ? outcome : undefined;
  };
  const outcome = selected ? exact(selected) : undefined;
  if (!earlier.length && !opened) return null;
  return <section ref={section} class="wk-section" aria-label="Earlier workshop outcomes">
    <Button kind="ghost" size="sm" class="flush wk-earlier-toggle" aria-expanded={!!opened}
      onClick={() => { if (current()) setView(opened ? undefined : { binding, generation }); }}>
      {opened ? "Hide earlier outcomes" : "View earlier outcomes"}
    </Button>
    {opened && <>
      <p class="chat-note">Only outcomes still stored in this workshop are listed here. This is not the full history.</p>
      <ul class="wk-list" aria-label="Retained published outcomes">
        {earlier.map(({ row, outcome }) => <li key={JSON.stringify([row.id, outcome.id, row.seq])}>
          <Button kind="ghost" size="sm" class="wk-earlier-choice" pressed={selected?.entry === row.id && selected.seq === row.seq}
            onClick={() => {
              if (!current()) return;
              const choice = { entry: row.id, session: outcome.id, seq: row.seq };
              if (exact(choice)) setView({ binding, generation, choice });
            }}>{outcome.title} · {outcome.facilitator.name}</Button>
        </li>)}
      </ul>
      {selected && !outcome && <p class="chat-note" role="status">That published outcome is no longer available here.</p>}
      {outcome?.decision && outcome.publication && <section aria-label="Published decision and follow-ups">
        <h3>{outcome.decision.title}</h3>
        {outcome.decision.rationale && <p>{outcome.decision.rationale}</p>}
        <EarlierFollowUps key={outcome.id} scope={room.scope} tasks={outcome.publication.tasks ?? []} current={current} />
      </section>}
    </>}
  </section>;
}
