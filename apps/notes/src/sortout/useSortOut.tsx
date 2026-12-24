// "Sort this out…" (labs, `labsSortOut`): the way in from a note's More menu, offered while Board or Schedule is here to take
// something, and its sheet. Nothing is made before the press in the sheet, and nothing in the note is changed.
import { Portal } from "@mini/kit";
import { mini, type Context } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CREATE } from "../board/send";
import { boardDeps, boardMe, placeNow } from "../board/useBoardSend";
import { useLabSwitch } from "../labSwitch";
import { focusMore } from "../ui/EditorMenus";
import { openOnBoard } from "../ui/OnTasks";
import type { Sel } from "../ui/types";
import { ADD_EVENT, undoMade, type Made } from "./make";
import { madeWords } from "./model";
import { SortSheet } from "./SortSheet";
import { keepSortUndo } from "./undo";

export const SORT_LAB = "labsSortOut";
interface Has { board: boolean; schedule: boolean }

/** Which of the two can take something; null until that is known. Asked once the lab is on, and again when the apps change. */
function useTakers(want: boolean, workspace: string | undefined): Has | null {
  const [has, setHas] = useState<(Has & { workspace: string | undefined }) | null>(null);
  useEffect(() => {
    if (!want) { setHas(null); return; }
    let live = true;
    const ask = () => void Promise.resolve().then(() => mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}))
      .then((r) => new Set((Array.isArray(r?.actions) ? r.actions : []).map((a) => a?.id)), () => new Set<unknown>())
      .then((ids) => { if (live) setHas({ board: ids.has(CREATE), schedule: ids.has(ADD_EVENT), workspace }); });
    ask();
    const off = mini.on("apps.changed", ask);
    return () => { live = false; off(); };
  }, [want, workspace]);
  return has?.workspace === workspace ? has : null;
}

async function takeBack(at: Context, made: Made, personal: boolean, after: () => void): Promise<void> {
  const u = await undoMade(boardDeps(at), made, personal), back = madeWords(u.tasks, u.events);
  after();
  const stays = u.left ? personal ? `${u.left} changed since, or could not be taken back, and ${u.left === 1 ? "was" : "were"} left.` : `${u.left} left where ${u.left === 1 ? "it is" : "they are"}. A team's tasks are deleted on Board.` : "";
  const said = [back ? `${back} taken back.` : "", stays, u.no ?? ""].filter(Boolean).join(" ");
  if (back && !u.no) mini.ui.toast(said); else mini.ui.toastError(said || "Nothing was taken back.");
}

export function useSortOut({ sel, draft, written, updated, workspace, flush, toBoard, blocked, onChanged }: {
  sel: Sel; draft: string; written: number | undefined; updated: number | undefined; workspace: string | undefined; blocked: boolean;
  flush: () => Promise<boolean>; toBoard?: (() => void) | undefined;
  /** Something on Board was made or taken back: the note's lines say so. */
  onChanged: () => void;
}): { start?: () => void; sheet: ComponentChildren } {
  const on = useLabSwitch(SORT_LAB), noteId = sel.kind === "note" ? sel.id : null;
  const has = useTakers(on && noteId !== null, workspace);
  const [open, setOpen] = useState<{ noteId: string; place: string; text: string } | null>(null);
  const now = useRef({ noteId, draft }); now.current = { noteId, draft };
  // Closed for good when another note or place is shown.
  const gone = !!open && (open.noteId !== noteId || open.place !== placeNow());
  useEffect(() => { if (gone) setOpen(null); }, [gone]);
  const close = () => { setOpen(null); setTimeout(focusMore, 0); };
  const start = async () => {
    if (!noteId) return;
    if (!await flush()) { mini.ui.toastError("What you typed could not be saved first. Try again."); return; }
    if (now.current.noteId === noteId) setOpen({ noteId, place: placeNow(), text: now.current.draft });
  };
  const at = useMemo(() => mini.context, [open]), personal = !isTeamWorkspace(at), me = useMemo(() => boardMe(personal), [open]);
  const deps = useMemo(() => boardDeps(at), [open]);
  return {
    ...(has && (has.board || has.schedule) && noteId && !blocked && draft.trim() ? { start: () => void start() } : {}),
    sheet: open && !gone && has && at && <Portal><SortSheet key={open.noteId} noteId={open.noteId} text={open.text} written={written ?? Date.now()} updated={updated} at={at} personal={personal} me={me} deps={deps} has={has}
      here={() => placeNow() === open.place && now.current.noteId === open.noteId} onClose={close}
      toBoard={toBoard && (() => { setOpen(null); toBoard(); })}
      open={(what) => { if ("task" in what) openOnBoard({ task: what.task }); else mini.ui.openView({ app: "dev.mini.schedule", view: "main", params: { day: what.day, at: Date.now() } }); }}
      onMade={(made, said) => { keepSortUndo(() => takeBack(at, structuredClone(made), personal, onChanged)); mini.ui.toast(said, "Undo"); onChanged(); }} /></Portal>,
  };
}
