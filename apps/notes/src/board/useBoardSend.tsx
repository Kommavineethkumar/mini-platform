// "Add to-dos to Board": the way in from the note's More menu, offered while Board is installed and the note has open to-dos
// or decisions,
// and its sheet (BoardSheet.tsx). The note's own place decides the board: a personal workspace has the board on this device,
// a team's project or workspace its own. Nothing leaves Notes but what the sheet lists, on the person's press.
import { mini } from "@mini/sdk";
import { mayWriteHere, Portal } from "@mini/kit";
import { isTeamWorkspace } from "@mini/types";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { extractActionItemLines } from "../core";
import type { Todo } from "../todos/model";
import { collabApi } from "../ui/collabApi";
import { focusMore } from "../ui/EditorMenus";
import type { Ref, Sel } from "../ui/types";
import { BoardSheet } from "./BoardSheet";
import { onBoardAsk, takeBoardAsk } from "./ask";
import { boardWords, decisionLines } from "./decided";
import { CREATE, type BoardDeps } from "./send";

/** Whether an installed app adds tasks to a board, and the person may; null until that is known. Asked once for a workspace, and again when the apps change. */
function useBoardHere(want: boolean, workspace: string | undefined): boolean | null {
  const [known, setKnown] = useState<{ workspace: string | undefined; yes: boolean } | null>(null);
  const asked = known?.workspace === workspace;
  useEffect(() => {
    if (!want) return;
    let live = true;
    const ask = () => void Promise.resolve().then(() => mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}))
      .then((r) => Array.isArray(r?.actions) && r.actions.some((a) => a?.id === CREATE) && mayWriteHere(mini), () => false)
      .then((yes) => { if (live) setKnown({ workspace, yes }); });
    if (!asked) ask();
    const off = mini.on("apps.changed", ask);
    return () => { live = false; off(); };
  }, [want, workspace]);
  if (!want) return false;
  return known && asked ? known.yes : null;
}

/** When the note was made and last changed. */
interface Dates { createdAt: number; updatedAt: number }

/** Every call names the place it was begun in, so a task never lands on the board of a workspace shown since. */
export const boardDeps = (at: typeof mini.context): BoardDeps => ({
  call: (action, input, waiting, signal) => mini.invokeOrWait(action, input, { context: at, ...(signal ? { signal } : {}), ...(waiting ? { onPending: () => waiting(true), onAllowed: () => waiting(false) } : {}) }),
  kv: {
    get: (key) => mini.kv.get(key, at?.workspace),
    swap: async (key, was, next) => mini.kv.compareExchange?.(key, was, next, at?.workspace),
    set: (key, value) => mini.kv.set(key, value, at?.workspace),
  },
});
/** The person among a board's people. */
export const boardMe = (personal: boolean): string | null => { try { return personal ? "me" : collabApi()?.scope().self?.id ?? null; } catch { return null; } };

export const placeNow = (): string => { const c = mini.context; return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]); };

export function useBoardSend({ sel, note, draft, text, count, readOnly, workspace, flush, tick }: {
  sel: Sel; note: Dates | undefined; draft: string;
  /** The note as it was a moment ago: what its decisions are read from while it is typed in. */
  text: string;
  /** Open to-dos in the note. */
  count: number; readOnly: boolean; workspace: Ref<string | undefined>;
  flush: () => Promise<boolean>; tick: (todo: Todo, done: boolean) => Promise<string | null>;
}): { /** `button`: the one pressed, where it stays on screen. */ start?: (button?: HTMLElement) => void; /** Whether Board is here to add to; null while that is not known. */ here: boolean | null; words: string; sheet: ComponentChildren } {
  const noteId = sel.kind === "note" ? sel.id : null;
  const decisions = useMemo(() => (noteId ? decisionLines(text).length : 0), [noteId, text]), any = count + decisions > 0;
  const here = useBoardHere(noteId !== null && any, workspace.current);
  const [open, setOpen] = useState<{ noteId: string; place: string } | null>(null);
  // Closed for good when another note or place is shown, so coming back does not open it again.
  const gone = !!open && (open.noteId !== noteId || open.place !== placeNow());
  useEffect(() => { if (gone) setOpen(null); }, [gone]);
  // Another app opened this note for what it holds (ask.ts). With nothing to add, or no Board, the ask is over: it never opens later.
  const [asks, heardAsk] = useState(0);
  useEffect(() => onBoardAsk(() => heardAsk((n) => n + 1)), []);
  useEffect(() => {
    // What the note holds follows the words a moment later, so a note just opened is looked at itself.
    const known = here || (here === false && (any || !(extractActionItemLines(draft).length + decisionLines(draft).length)));
    if (known && noteId && takeBoardAsk(noteId) && here) setOpen({ noteId, place: placeNow() });
  }, [asks, here, noteId, any]);
  // Closed, the keyboard is back on the button that opened it, or on More when a row of that menu did.
  const from = useRef<HTMLElement | null>(null);
  const close = () => { setOpen(null); setTimeout(() => { const b = from.current; from.current = null; if (b?.isConnected) b.focus({ preventScroll: true }); else focusMore(); }, 0); };
  return {
    words: boardWords(count > 0, decisions > 0),
    here: any ? here : null,
    start: here && noteId ? (button) => { from.current = button ?? null; setOpen({ noteId, place: placeNow() }); } : undefined,
    sheet: open && !gone && <Portal><Opened key={open.noteId} noteId={open.noteId} place={open.place} note={note} draft={draft} readOnly={readOnly} workspace={workspace} flush={flush} tick={tick} onClose={close} /></Portal>,
  };
}

function Opened({ noteId, place, note, draft, readOnly, workspace, flush, tick, onClose }: {
  noteId: string; place: string; note: Dates | undefined; draft: string; readOnly: boolean; workspace: Ref<string | undefined>;
  flush: () => Promise<boolean>; tick: (todo: Todo, done: boolean) => Promise<string | null>; onClose: () => void;
}) {
  const at = useRef(mini.context).current;
  const deps = useMemo(() => boardDeps(at), []);
  const personal = !isTeamWorkspace(at);
  const me = useMemo(() => boardMe(personal), []);
  return <BoardSheet noteId={noteId} text={draft} createdAt={note?.createdAt} updatedAt={note?.updatedAt} at={at} personal={personal} me={me} readOnly={readOnly} deps={deps} onClose={onClose}
    here={() => placeNow() === place && workspace.current === at?.workspace} save={flush} tick={tick}
    openBoard={(task) => void mini.ui.openView({ app: "dev.mini.teamboard", view: "main", ...(task ? { params: { task } } : {}) })}
    onVisible={(cb) => mini.on("visibility", (v) => { if (v) cb(); })} />;
}
