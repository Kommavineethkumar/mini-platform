// Puts what the Editor sent (arrive.ts) on the board it is for: a new one of the person's own, one of theirs it was sent to before, or the
// board of this workspace or project. Once: its id is kept with the other hand-offs', so a reload changes nothing.
import { useRef } from "preact/hooks";
import type { Kv } from "@mini/sdk";
import { capacity } from "../collab";
import { addSeen, HANDOFF_SEEN_KEY, readSeen, sentRefusal } from "../handoff";
import type { DocOp, Rect, ShapeId } from "../model";
import { codeOps, codeSentence, codeSize, readCodeArrival, type CodeArrival, type CodeTarget } from "./arrive";

export interface CodeArrivalHost {
  kv: Kv | undefined;
  /** The board on screen is the one asked for and can be written. */
  ready(): boolean;
  /** The person's own board on screen, or null for the one of this place. */
  board: string | null;
  openBoard(board: string | null): void;
  boards: { can: boolean; make(title: string, id?: string): Promise<string | null> };
  boardReady(): Promise<unknown>;
  status: string; readOnly: boolean; past: boolean; presenting: boolean;
  /** Finish what is typed; false when something else is in hand. */
  settle(): boolean;
  target(): CodeTarget;
  commit(ops: DocOp[]): boolean;
  /** Settled in, selected, in view, with the notice that says where it came from. */
  show(placed: { top: ShapeId[]; bounds: Rect }, text: string, sub: string): void;
  toast(text: string): void;
}
const WAIT_MS = 50, WAITS = 200;
const pause = () => new Promise((ok) => setTimeout(ok, WAIT_MS));

/** Returns what takes view params: true when they were the Editor's. */
export function useCodeArrival(host: CodeArrivalHost): (params: unknown) => boolean {
  const live = useRef(host), here = useRef(new Set<string>());
  live.current = host;
  const put = async ({ id, own, what }: CodeArrival): Promise<void> => {
    const { kv } = live.current;
    let seen: string[] = [];
    try { seen = readSeen(await kv?.get(HANDOFF_SEEN_KEY)); } catch { /* this pane's own memory still holds it */ }
    if (seen.includes(id)) return;
    await live.current.boardReady();
    let board: string | null = null;
    if (own) {
      if (!live.current.boards.can) { live.current.toast("Boards of your own can't be made here, so nothing was added. Update Mini, or choose the other canvas in the Editor."); return; }
      board = await live.current.boards.make(own.title, own.board);
      if (board === null) return; // said by the list of boards
    } else if (live.current.board !== null) live.current.openBoard(null);
    for (let i = 0; i < WAITS && !(live.current.ready() && live.current.board === board); i++) await pause();
    const h = live.current;
    if (h.board !== board) return;
    const t = h.target(), no = sentRefusal({ status: h.ready() ? h.status : "none", readOnly: h.readOnly, past: h.past, presenting: h.presenting, fits: capacity(t.doc.size + codeSize(what) - 1).state !== "full" }, "the Editor");
    if (no) { h.toast(no); return; }
    if (!h.settle()) { h.toast("Finish what you are doing on the board, then try again from the Editor."); return; }
    const placed = codeOps(what, t);
    if (!h.commit(placed.ops)) { h.toast("The board did not take what the Editor sent."); return; }
    void kv?.set(HANDOFF_SEEN_KEY, addSeen(seen, id)).catch(() => { /* this pane still remembers it */ });
    h.show(placed, `From Editor: ${what.title}`, codeSentence(what));
  };
  return useRef((params: unknown): boolean => {
    const read = readCodeArrival(params, Date.now());
    if (!read) return false;
    if (!read.ok) { live.current.toast(read.reason); return true; }
    if (here.current.has(read.value.id)) return true;
    here.current.add(read.value.id);
    put(read.value).catch(() => live.current.toast("The board could not be opened, so nothing was added. Try again from the Editor."));
    return true;
  }).current;
}
