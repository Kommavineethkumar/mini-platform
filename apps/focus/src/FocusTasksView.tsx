// Start from your tasks (Labs): the list under the Start button. And the link from a block to the task it came from, picked
// from that list or handed over by another app, which works whether or not the lab is on.
import { mini } from "@mini/sdk";
import { Disclosure, LinkButton, listStep } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { actionIds, dueWords, FIRST_TASKS, LINK_KEY, linkOf, linkTo, MORE_TASKS, offeredTasks, parseLink, placeOf, samePlace, personalPlace, TASKS_ACTION, type OfferedTask, type TaskLink, type TaskPlace } from "./focusTasks";
import { changeKey, readKey } from "./store";

export const here = (): TaskPlace | undefined => placeOf(mini.context);

type Read = { kind: "none" } | { kind: "failed" } | { kind: "tasks"; tasks: OfferedTask[]; place: TaskPlace };

/** The person's own open tasks. Mounted only while no block runs, so nothing is asked during one. */
export function FocusTasks(props: { pickedId?: string; disabled: boolean; /** One row until it is opened: something else speaks under the timer (underTimer.ts). */ folded?: boolean; /** Tasks another card shows already. */ hidden?: (task: OfferedTask) => boolean; /** Another number after Focus changed a task: the list is read again. */ changed?: number; onPick: (task: OfferedTask, place: TaskPlace) => void }) {
  const [read, setRead] = useState<Read>({ kind: "none" });
  const [shown, setShown] = useState(FIRST_TASKS);
  const turn = useRef(0);
  const list = useRef<HTMLUListElement>(null);
  /** The task Tab comes to: the list is one stop, and the arrow keys go from task to task. */
  const [at, setAt] = useState<string>();
  // "Show more" may leave with the press, so focus goes to the first task it brought in.
  const focusAt = useRef<number>();
  useLayoutEffect(() => {
    if (focusAt.current === undefined) return;
    list.current?.querySelectorAll<HTMLButtonElement>("button")[focusAt.current]?.focus();
    focusAt.current = undefined;
  }, [shown]);
  const load = async () => {
    const mine = ++turn.current, place = here();
    const current = () => turn.current === mine && samePlace(place, here());
    if (!place) { setRead({ kind: "none" }); return; }
    // Which actions are here is asked first, so a board that is not installed is never asked. Without that answer nothing is.
    const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null);
    if (!current()) return;
    if (!ids?.has(TASKS_ACTION)) { setRead({ kind: "none" }); return; }
    const personal = personalPlace(place);
    try {
      const tasks = offeredTasks(await mini.call<unknown>(TASKS_ACTION, { ...(personal ? {} : { assignee: "me" }), limit: 500 }), Date.now(), personal);
      if (current()) setRead(tasks ? { kind: "tasks", tasks, place } : { kind: "failed" });
    } catch { if (current()) setRead({ kind: "failed" }); }
  };
  useEffect(() => {
    void load();
    let at = here();
    const offContext = mini.on("context", () => {
      if (samePlace(at, here())) return;
      at = here();
      setRead({ kind: "none" }); setShown(FIRST_TASKS);
      void load();
    });
    const offVisible = mini.on("visibility", (v: boolean) => { if (v) void load(); });
    return () => { turn.current++; offContext(); offVisible(); };
  }, []);

  const seen = useRef(props.changed);
  useEffect(() => { if (seen.current !== props.changed) { seen.current = props.changed; void load(); } }, [props.changed]);

  if (read.kind === "none") return null;
  if (read.kind === "failed") return <p class="lab-line">Your Team board tasks could not be read. <LinkButton size="inline" onClick={() => void load()}>Try again</LinkButton></p>;
  if (read.tasks.length === 0) return <p class="lab-line">{personalPlace(read.place) ? "No open tasks on your board." : "No open tasks are assigned to you on the Team board."}</p>;
  const tasks = props.hidden ? read.tasks.filter((t) => !props.hidden?.(t)) : read.tasks;
  if (tasks.length === 0) return null;
  const now = Date.now(), rest = tasks.length - shown;
  const drawn = tasks.slice(0, shown), stop = [at, props.pickedId].find((id) => drawn.some((t) => t.id === id)) ?? drawn[0]?.id;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])], to = listStep(e.key, rows.indexOf(e.target as HTMLElement), rows.length);
    if (to === null) return;
    e.preventDefault();
    rows[to]?.focus();
  };
  const showMore = () => { focusAt.current = shown; setShown(shown + MORE_TASKS); };
  const body = <>
    <ul ref={list} onKeyDown={onKeyDown}>
      {drawn.map((t) => <li key={t.id}>
        <button type="button" class="lab-task" tabIndex={t.id === stop ? 0 : -1} onFocus={() => setAt(t.id)} disabled={props.disabled} aria-pressed={props.pickedId === t.id} title={t.title} onClick={() => props.onPick(t, read.place)}>
          <span class="lab-task-t">{t.title}</span>
          <span class="lab-task-m">{[t.due ? dueWords(t.due, now) : "", t.column].filter(Boolean).join(" · ")}</span>
        </button>
      </li>)}
    </ul>
    {rest > 0 && <LinkButton tone="muted" onClick={showMore}>Show more</LinkButton>}
  </>;
  if (props.folded) return <Disclosure class="lab-tasks-fold" title={<>Your open tasks <span class="planned-count">{tasks.length}</span></>}><div class="lab-tasks">{body}</div></Disclosure>;
  return <section class="lab-tasks" aria-labelledby="focus-tasks-h">
    <h3 id="focus-tasks-h">Your open tasks</h3>
    {body}
  </section>;
}

type Block = { startedAt?: string; status: string; linkedTaskId?: string; linkedPlace?: unknown };

/**
 * The task the current block came from. `pick` notes the task whose title fills the intention; `fromPick` gives it back at the
 * start if that is still the intention; `started` ties it to the block that start made. The link is kept on this device under
 * that block's own start time, and forgotten once the block is cancelled or a later one starts.
 */
export function useTaskLink(workspace: string | undefined, block: Block | undefined) {
  const [picked, setPicked] = useState<{ title: string; taskId: string; place: TaskPlace }>();
  const writes = useRef(0);
  const [held, setHeld] = useState<{ workspace: string; link: TaskLink }>();
  useEffect(() => {
    if (!workspace) { setHeld(undefined); return; }
    let alive = true;
    const load = () => {
      const seen = writes.current;
      return readKey(mini, LINK_KEY, workspace).then((v) => {
        const link = parseLink(v);
        if (alive && seen === writes.current) setHeld(link && { workspace, link });
      }, () => { /* no link to offer */ });
    };
    void load();
    const off = mini.on("storage.changed", (e) => { if (e.appId === "dev.mini.focus" && e.workspace === workspace && e.key === LINK_KEY) void load(); });
    // What was picked names its own workspace, so it stays: a hand-off may arrive with the move to that workspace.
    return () => { alive = false; off(); setHeld(undefined); };
  }, [workspace]);

  const link = held && held.workspace === workspace ? held.link : undefined;
  const state = link && linkTo(link, block);
  useEffect(() => {
    if (state !== "over" || !link || !workspace) return;
    setHeld(undefined);
    changeKey(mini, LINK_KEY, workspace, (v) => (parseLink(v)?.startedAt === link.startedAt ? undefined : v)).catch(() => { /* asked again next time */ });
  }, [state, link?.startedAt, workspace]);

  return {
    pick: (task: Pick<OfferedTask, "id" | "title">, place: TaskPlace) => setPicked({ title: task.title, taskId: task.id, place }),
    fromPick: (intention: string) => (picked?.title === intention && picked.place.workspace === workspace ? picked : undefined),
    started: (answer: unknown, from: { taskId: string; place: TaskPlace } | undefined) => {
      const startedAt = (answer as { session?: { startedAt?: unknown } } | null | undefined)?.session?.startedAt;
      if (!workspace || !from || typeof startedAt !== "string") return;
      const next: TaskLink = { startedAt, taskId: from.taskId, place: from.place };
      writes.current++;
      setHeld({ workspace, link: next });
      changeKey(mini, LINK_KEY, workspace, () => next).catch(() => { /* offered while Focus stays open */ });
    },
    /** The task of the block that just finished: the one picked here, else the one the block was started with. */
    finished: block?.status === "completed" ? (link && state === "yours" ? link : linkOf(block, workspace ? here() : undefined)) : undefined,
  };
}

/** Opens the task on its board, which may be another project's than the one in front now. */
export function openTask(link: TaskLink): void {
  mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { task: link.taskId }, ...(samePlace(link.place, here()) ? {} : { context: link.place }) });
}
