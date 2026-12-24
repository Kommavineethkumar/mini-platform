// Is it here already? (Labs): under the box a new task's title is typed in, the tasks on this board that may be the same one.
// It looks once the typing pauses and keeps what it found until then, so nothing flickers. Nothing is held back: Enter adds.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { assignedUserId, assigneeKind, assigneeName, dayString, isBotTask } from "./core";
import type { Column, Task } from "./core";
import { hereAlready, hereIndex, hereWords } from "./hereAlready";
import type { Here, HereIndex } from "./hereAlready";
import { shortDay } from "./plan";

/** How long the typing rests before it looks. */
export const HERE_PAUSE_MS = 350;

export function HereAlreadyList({ text, composing, tasks, columns, doneColumn, meId, onOpen }: {
  text: string;
  /** Characters are still being put together: what is in the box is not a word yet. */
  composing: boolean;
  tasks: Task[]; columns: Column[]; doneColumn: string | undefined; meId: string; onOpen: (id: string) => void;
}) {
  const [settled, setSettled] = useState("");
  const none = !text.trim();
  useEffect(() => {
    if (none) { setSettled(""); return; }
    if (composing) return;
    const t = window.setTimeout(() => setSettled(text), HERE_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [text, none, composing]);
  const looking = !none && !!settled;
  const last = useRef<HereIndex>();
  const index = useMemo(() => (looking ? hereIndex(tasks, doneColumn, Date.now(), last.current) : undefined), [looking, tasks, doneColumn]);
  if (index) last.current = index;
  const found = useMemo(() => (index ? hereAlready(index, settled) : []), [index, settled]);

  const where = ({ task, done }: Here): string => {
    const who = !assigneeKind(task) ? "" : assignedUserId(task) === meId ? "with you" : isBotTask(task) ? `with the bot ${assigneeName(task)}` : `with ${assigneeName(task)}`;
    const place = done ? `Finished, last changed ${shortDay(dayString(new Date(task.updatedAt)))}` : `In ${columns.find((c) => c.id === task.column)?.name ?? "another column"}`;
    return [place, who].filter(Boolean).join(", ");
  };
  // Said once each time other tasks are found, not when one of them only moves.
  const ids = found.map((f) => f.task.id).join(" ");
  const said = useMemo(() => hereWords(found, found[0] ? where(found[0]) : ""), [ids]);
  // The list opens under the box: it comes into sight in a full column, and what is typed stays where it is.
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (ids) box.current?.scrollIntoView?.({ block: "nearest" }); }, [!!ids]);

  return (
    <>
      <span class="tb-sr" role="status">{said}</span>
      {found.length > 0 && (
        <section ref={box} class="here mini-settle-sm" aria-label="Is it here already?">
          <span class="here-cap" title="It compares the words of the titles on this board. You can add yours all the same.">Is it here already?</span>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
          <ul role="list">{found.map((f) => (
            <li key={f.task.id}><button type="button" class="here-row" onClick={() => onOpen(f.task.id)}>
              <span class="here-t">{f.task.title}</span><span class="tb-sr">. </span><span class="here-w">{where(f)}</span>
            </button></li>
          ))}</ul>
        </section>
      )}
    </>
  );
}
