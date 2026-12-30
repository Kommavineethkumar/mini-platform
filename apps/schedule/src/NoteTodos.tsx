// The to-dos in Notes a block was set aside for, in the event dialog ("Fit my tasks", Labs): each with how it stands, its note at
// its line, and a press that ticks it there, with a way back. A tick is saved at once; it is no part of the form. What Notes does
// not say is not said here either: a to-do that was reworded or whose note is in Trash only keeps the way to its note.
import { mini } from "@mini/sdk";
import { Button, Icon, LinkButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Thing } from "./about";
import { NOTES_APP } from "./meetingNotes";
import type { ScheduleEvent } from "./model";
import { StartFocus } from "./StartFocus";
import { dueSaid } from "./taskBlocks";
import type { Fit } from "./useFitTasks";
import { LOCKED, lineOf } from "./useNoteTodos";

export const todosSaid = (n: number): string => (n === 1 ? "For a to-do in Notes:" : `For ${n} to-dos in Notes:`);

export function NoteTodos({ value, of, fit, now }: { value: ScheduleEvent; of: Thing[]; fit: Fit; now: number }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const known = new Map(fit.tasks.map((t) => [t.id, t]));
  const { tickOff } = fit;
  const press = async (key: string, done: boolean) => {
    if (busy !== null || !tickOff) return;
    setBusy(key); setProblem(null);
    const wrong = await tickOff(key, done);
    if (!alive.current) return;
    setBusy(null); setProblem(wrong);
  };
  const open = (t: Thing) => {
    const at = known.get(t.key)?.done === false ? known.get(t.key)?.note?.at : undefined;
    mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId: t.task, ...(at ? { todo: at } : {}) } });
  };
  // Without Notes there is no note to open: a press would only be refused.
  const gone = fit.notes === "missing";
  const allDone = of.every((t) => known.get(t.key)?.done);
  return (
    <div class="todo-block">
      <ul>
        {of.map((t) => {
          const k = known.get(t.key), done = k?.done === true, locked = !done && k?.note?.locked === true;
          return (
            <li key={t.key} class={done ? "todo-row done" : "todo-row"}>
              <span class="todo-text">
                <span class="todo-title" title={t.title}>{t.title}</span>
                <span class="todo-sub">{k && <span role="status">{done ? <><Icon name="check" size={12} />Done</> : dueSaid(k, now)}</span>}{!gone && <LinkButton size="inline" label={`Open the note of ${t.title}`} title={locked ? LOCKED : undefined} onClick={() => open(t)}>Open note</LinkButton>}</span>
              </span>
              {k && tickOff && !locked && lineOf(k.note?.at) && <Button size="sm" type="button" kind={done ? "ghost" : undefined} busy={busy === t.key} disabled={busy !== null && busy !== t.key}
                label={done ? `Undo: open ${t.title} again` : `Tick off ${t.title}`} title={done ? undefined : "Ticks it in its note now"} onClick={() => void press(t.key, !done)}>{done ? "Undo" : "Tick it off"}</Button>}
            </li>
          );
        })}
      </ul>
      {gone && <p class="fit-by" role="status">Notes is not installed or is turned off, so these cannot be opened or ticked here.</p>}
      {problem && <p class="todo-problem" role="alert">{problem}</p>}
      {fit.focusHere && !allDone && <div class="task-row"><StartFocus value={value} /></div>}
    </div>
  );
}
