// The open note and its tasks on Board, joined line by line: what each to-do's task says (useLineTasks.tsx), one press that makes
// a line a task (makeOne.ts), and a tick in either place offered in the other (OnTasks.tsx "Tick it here", finish.ts).
import { mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types";
import type { ComponentChildren } from "preact";
import { useMemo, useRef } from "preact/hooks";
import { dayOf, type Todo } from "../todos/model";
import { OnTasks, openOnBoard, useOnBoard } from "../ui/OnTasks";
import type { Mode, Ref } from "../ui/types";
import { finishThere, reopenThere } from "./finish";
import { makeOne } from "./makeOne";
import { taskLines, tasksOnLines } from "./model";
import { boardKey } from "./send";
import { boardDeps, boardMe, placeNow } from "./useBoardSend";
import { FinishOnBoard, useLineTasks } from "./useLineTasks";

export function useNoteTasks({ noteId, createdAt, text, draft, mode, taRef, fixed, flush, tick, sheet }: {
  /** The open note, or null for one that cannot be on a task here. */
  noteId: string | null; createdAt: number | undefined; text: string; draft: string; mode: Mode; taRef: Ref<HTMLTextAreaElement | null>;
  /** The note cannot be changed now. */
  fixed: boolean; flush: () => Promise<boolean>; tick: (todo: Todo, done: boolean) => Promise<string | null>;
  /** Opens "Add to-dos to Board". Absent without Board, or with nothing open in the note. */
  sheet?: (() => void) | undefined;
}): { lineEnd?: (line: number) => ComponentChildren; /** Open to-dos that are no task yet. */ unsent: number; foot: ComponentChildren } {
  const { said, look } = useOnBoard(noteId);
  const now = useRef({ draft, noteId });
  now.current = { draft, noteId };
  const personal = !isTeamWorkspace(mini.context);

  const make = async (line: number, words: string): Promise<void> => {
    const at = mini.context, place = placeNow(), id = noteId;
    if (!id || !at) return;
    const here = () => placeNow() === place && now.current.noteId === id;
    if (!await flush()) { mini.ui.toastError("What you typed could not be saved first, so nothing was added."); return; }
    if (!here()) return;
    const got = await makeOne(boardDeps(at), { noteId: id, board: boardKey(at), personal, me: boardMe(personal), today: dayOf(new Date()), made: createdAt ? dayOf(new Date(createdAt)) : undefined, text: now.current.draft, line, words });
    if (!here()) return;
    if (got.is === "failed") mini.ui.toastError(`Not added. ${got.why}`);
    else if (got.is === "look") sheet?.();
    else await look();
  };
  const lines = useLineTasks({ said, noteId, text, draft, mode, taRef, openTask: (id) => openOnBoard({ task: id }), ...(sheet && !fixed ? { make } : {}) });

  // Each call says its own trouble; what moved is answered, so that Undo is about that alone.
  const move = async (run: () => ReturnType<typeof finishThere>) => { const { moved, no } = await run(); if (no) mini.ui.toastError(no); await look(); return moved; };
  const ticked = said && new Set(taskLines(draft).flatMap((l) => (l.done ? [l.line] : [])));
  const open = said && ticked?.size ? [...tasksOnLines(draft, said.on.tasks, said.sent, dayOf(new Date()))].flatMap(([line, t]) => (!t.done && ticked.has(line) ? [t] : [])) : [];
  // `text` stands still while the person types, so a long note is not read through again at each letter.
  const todo = useMemo(() => taskLines(text).filter((l) => !l.done), [text]), onBoard = said && todo.length ? tasksOnLines(text, said.on.tasks, said.sent, dayOf(new Date())) : null;
  return {
    unsent: todo.filter((l) => !onBoard?.has(l.line)).length,
    ...(lines.draw ? { lineEnd: lines.draw } : {}),
    foot: noteId && <>
      <OnTasks noteId={noteId} said={said} draft={draft} tick={fixed ? undefined : async (t, done) => (await flush() ? tick(t, done) : "What you typed could not be saved first, so nothing was ticked.")} />
      {said && <FinishOnBoard key={noteId} open={open} show={(task) => openOnBoard(task ? { task } : {})}
        {...(personal ? { finish: (ids: string[]) => move(() => finishThere(boardDeps(mini.context).call, ids)) } : {})}
        reopen={async (were) => { await move(() => reopenThere(boardDeps(mini.context).call, were)); }} />}
      {lines.bar}
    </>,
  };
}
