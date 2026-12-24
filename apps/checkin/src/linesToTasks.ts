// "Up next into tasks" (Labs, this app's `labsNextToTasks` setting, off by default): which lines of a posted check-in's Up next are
// offered to the Board, the ones that match no open task. Pure: NextToTasks.tsx draws, and useLineTasks.ts makes the tasks.
import { parseCheckin, withoutNote, type Entry } from "./checkinBody";
import { stateOf, taskFor, type BoardTasks } from "./boardTasks";

/** The lines as the tasks they would become, without the note a draft adds after a task's name. */
export function linesToAdd(body: string, board: BoardTasks): Entry[] {
  const open = board.tasks.filter(t => stateOf(t, board) !== "done");
  return (parseCheckin(body)?.next ?? []).flatMap(e => (taskFor(e.lines[0] ?? e.text, open) ? [] : [{ ...e, text: withoutNote(e.text) }]));
}
