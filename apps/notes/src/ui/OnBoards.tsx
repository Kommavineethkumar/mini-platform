// Which Canvas boards the open note is on, beside the Board tasks it is on (OnTasks.tsx): "On the board Launch plan" in the bar under it,
// which opens Canvas at its frame, and one row in More, "Lay out on a board…" while it is on none (Canvas, Labs "Boards as notes, tables
// and files"; docs/design/boards-out-and-back.md, "The way back"). Canvas alone knows it, in its own storage on this device: it is asked when
// the note opens and when the person comes back to this view, never on a timer, and nothing of the answer is kept. Until it answers, and
// where it does not (not installed, older, the switch off), nothing shows and no room is held. Only for the person's own notes.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, MenuItem, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import { LAY_OUT_LABEL, layOutParams, OPEN_BOARD_LABEL, onBoardsWords, onBoardSub, ON_BOARD_ICON, watchOnBoards, type OnBoard } from "@mini/sdk/onBoards";
import { CANVAS_APP } from "../surface";

const LIST_WIDTH = 300;

/** The boards of this note, the newest first; null while Canvas does not offer it. `noteId` is null for a note that cannot be on one. */
export function useOnBoards(noteId: string | null): OnBoard[] | null {
  const at = noteId && JSON.stringify([noteId, mini.context?.account, mini.context?.workspace, mini.context?.project]);
  const [said, setSaid] = useState<{ at: string; on: OnBoard[] | null } | null>(null);
  useEffect(() => (noteId && at ? watchOnBoards(mini, "note", noteId, (on) => setSaid({ at, on })) : undefined), [at]);
  return said && said.at === at ? said.on : null;
}

const openCanvas = (params: Record<string, unknown>) => { try { mini.ui.openView({ app: CANVAS_APP, view: "main", params }); } catch { mini.ui.toastError("Canvas could not be opened. Try again."); } };
const openOnBoard = (b: OnBoard) => openCanvas({ ...b.back });

/** The row in More: the board it is on, or laying it out on one. None while Canvas does not offer it, or with nothing under the title to lay out. */
export function layOutRow(noteId: string | null, on: readonly OnBoard[] | null, words: boolean, flush: () => Promise<boolean>, still: () => boolean): { label: string; sub?: string; run: () => void } | undefined {
  const [first] = on ?? [];
  if (!noteId || !on) return undefined;
  if (first) return { label: OPEN_BOARD_LABEL, sub: first.title, run: () => openOnBoard(first) };
  return words ? { label: LAY_OUT_LABEL, run: () => void layOutNote(noteId, flush, still) } : undefined;
}

/** Opens Canvas on what the note would look like there. What was typed last goes along, so it is saved first. */
async function layOutNote(noteId: string, flush: () => Promise<boolean>, still: () => boolean): Promise<void> {
  const saved = await flush();
  if (!still()) return;
  if (saved) openCanvas(layOutParams("note", noteId, Date.now()));
  else mini.ui.toastError("What you typed could not be saved first, so nothing was laid out. Save the note, then try again.");
}

export function OnBoardsChip({ on }: { on: readonly OnBoard[] | null }) {
  const box = useRef<HTMLSpanElement>(null);
  const [list, setList] = useState<{ x: number; y: number } | null>(null);
  const [one, more] = on ?? [];
  if (!on || !one) return null;
  const words = onBoardsWords(on);
  if (!more) return <Button class="on-tasks on-boards" kind="ghost" size="sm" icon={ON_BOARD_ICON} title={`${words}. ${onBoardSub(one) ? `${onBoardSub(one)}. ` : ""}Open it there.`} onClick={() => openOnBoard(one)}><span class="on-words">{words}</span></Button>;
  const toggle = () => {
    const r = box.current?.getBoundingClientRect();
    setList(list || !r ? null : { x: Math.max(8, Math.min(r.left, window.innerWidth - LIST_WIDTH - 8)), y: r.top - 4 });
  };
  return (
    <span ref={box} class="on-tasks on-boards">
      <Button kind="ghost" size="sm" icon={ON_BOARD_ICON} title="Boards that this note is on" haspopup="menu" expanded={!!list} onClick={toggle}><span>{words}</span></Button>
      {list && (
        <Popover up x={list.x} y={list.y} width={LIST_WIDTH} label="Boards this note is on" onClose={() => setList(null)}>
          {on.map((b) => <MenuItem key={JSON.stringify(b.back)} icon={ON_BOARD_ICON} sub={onBoardSub(b)} onClick={() => { setList(null); openOnBoard(b); }}>{b.title}</MenuItem>)}
        </Popover>
      )}
    </span>
  );
}
