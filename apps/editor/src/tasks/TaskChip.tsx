// The code of a task (Labs, `labsTask`) in the status bar: the task in hand, or, lighter, the one the caret's line is from. A leaf, so
// typing never draws the Editor again for it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { openOnBoard } from "./board";
import type { Snap, TaskDesk } from "./desk";
import { hueOf, placesWords, taskOf } from "./model";

export function useSnap(desk: TaskDesk): Snap {
  const [snap, set] = useState(desk.snap);
  useEffect(() => { set(desk.snap); return desk.subscribe(() => set(desk.snap)); }, [desk]);
  return snap;
}
/** A task's dot. Its colour is never the only word for it: the title stands beside it. */
export const Dot = ({ id }: { id: string }) => <span class="tk-dot" data-peer-hue={hueOf(id)} aria-hidden="true" />;

/** Where a task stands: its column, or that it is done or gone. */
export function standing(desk: TaskDesk, id: string): string {
  const { column, is } = desk.about(id);
  return is === "gone" ? "Not on the Board any more" : is === "done" ? "Done on the Board" : column;
}

export function TaskChip({ desk }: { desk: TaskDesk }) {
  const { now, here, kept, pulse } = useSnap(desk), [at, setAt] = useState<{ x: number; y: number } | null>(null), button = useRef<HTMLButtonElement>(null);
  const task = now ?? here?.task;
  useEffect(() => { if (!now) setAt(null); }, [now]);
  if (!task) return null;
  const places = taskOf(kept, task.id)?.places ?? [], words = places.length ? placesWords(places) : "No code kept yet";
  const press = () => {
    const r = button.current?.getBoundingClientRect();
    if (!r) return;
    if (now) setAt(at ? null : { x: Math.max(8, Math.min(r.left, window.innerWidth - 288)), y: r.top - 6 }); else desk.cardHere(r.left, r.top);
  };
  const run = (fn: () => void) => () => { setAt(null); fn(); };
  const { is } = desk.about(task.id), stands = standing(desk, task.id);
  const stop = <MenuItem key="stop" icon="x" onClick={run(() => desk.take(null))}>Stop working on it</MenuItem>;
  return (
    <>
      <button ref={button} type="button" class={`sb ed-task${now ? "" : " from"}`} aria-haspopup={now ? "menu" : "dialog"} aria-expanded={now ? !!at : undefined}
        title={now ? task.title : `This line is from “${task.title}”`} aria-label={now ? `Working on ${task.title}` : `This line is from ${task.title}`} onClick={press}>
        <span key={now ? pulse : -1} class={now && pulse ? "tk-pulse" : undefined}><Dot id={task.id} /></span><span class="ed-task-t">{task.title}</span>
      </button>
      {at && now && (
        <Popover up x={at.x} y={at.y} width={280} label={[task.title, stands, words].filter(Boolean).join(". ")} onClose={() => setAt(null)}>
          <div class="tk-head" role="presentation">
            <div class="tk-title"><Dot id={task.id} /><b>{task.title}</b></div>
            <div class="tk-sub">{stands && <>{is === "done" && <Icon name="check" size={12} />}{stands}. </>}{words}</div>
          </div>
          <MenuSep />
          {is !== "open" && stop}
          <MenuItem icon="code" onClick={run(() => desk.openList(task))}>Show its code</MenuItem>
          {is !== "gone" && <MenuItem icon="kanban" onClick={run(() => openOnBoard(task.id))}>Open on Board</MenuItem>}
          <MenuItem icon="list" onClick={run(() => desk.openPicker())}>Change task…</MenuItem>
          {is === "open" && stop}
        </Popover>
      )}
    </>
  );
}
