// A project's own board, live (Labs: Projects; docs/design/projects.md, "On a board"; projectBoard.ts has the rules). Mini hands this view a
// project on the person's press of "Lay out on a board", and a board of their own is made of it. While that board is the one open here, Mini
// says what is in the project, and one quiet line offers what is new. Nothing goes on the board without the person's press.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, frameHidden, Icon, onFrameHidden, type LabCommandSource } from "@mini/kit";
import { mini, type Kv } from "@mini/sdk";
import { BOARD_LAY, BOARD_MADE, BOARD_TOLD, parseBoardLay, parseBoardWord, type BoardWord } from "@mini/types/projectBoard";
import { contextNow } from "./boardTasks";
import { COORDS, type CanvasOp } from "./collab";
import { newClientId, type DocOp, type ShapeId } from "./model";
import { addOps, fresh, layOut, memoKey, moved, offerWords, readMemo, remember, type Memo } from "./projectBoard";
import { pagesLab } from "./pages/useBoardPages";
import type { Layout } from "./spatial";
import type { ThingPlace } from "./things";

/** Where Canvas is, which is where the project's things are: kept on their cards, as the ones from "Add from your apps" keep it. */
function placeNow(): ThingPlace | undefined {
  const c = contextNow();
  return c?.workspace ? { workspace: c.workspace, ...(c.project ? { project: c.project } : {}) } : undefined;
}

/** The person made `board` with New board here: Mini puts it in the project its window is in, if it is in one. */
export const tellBoardMade = (board: string): void => { if (window.parent !== window) window.parent.postMessage({ mini: 1, type: BOARD_MADE, board }, "*"); };

/** What Mini said last of the project whose board is open here, or null for nothing. */
let told: BoardWord | null = null;
const listening = new Set<(w: BoardWord | null) => void>();
/** Listen for Mini. Call before the handshake, so nothing said right after it is missed. */
export const watchProjectBoard = (m: LabCommandSource): (() => void) =>
  m.on("command", (c) => { if (c?.name !== BOARD_TOLD) return; told = parseBoardWord(c.args); for (const fn of [...listening]) fn(told); });

/** Labs "Web pages on a board": the pages of a project are pages there. */
const pagesHere = (): boolean => { try { return pagesLab(mini.settings); } catch { return false; } };

export interface ProjectBoardHost {
  /** These are the person's own pages from now on: they are opened for their picture. */
  mine?: (urls: readonly string[]) => void;
  kv: Kv | undefined;
  /** The person's own board on screen once it can be changed: null on a shared one, while it opens, view only, presenting or an earlier version. */
  board: string | null;
  layout: () => Layout;
  nextId: () => ShapeId;
  fits: (more: number) => boolean;
  commit: (ops: DocOp[]) => boolean;
  /** The cards just added: selected, and brought into view when they are out of it. */
  show: (ids: ShapeId[]) => void;
  say: (text: string) => void;
  /** Back to the board: the line goes with the button that had the keyboard. */
  focus: () => void;
  /** Make a board of the person's own with these shapes, and open it (useBoards.ts `lay`). */
  lay: (title: string, ops: CanvasOp[], before: (board: string) => Promise<unknown>) => Promise<string>;
}

export interface ProjectOffer { board: string; text: string; names: string; onAdd: () => void; onNotNow: () => void }

export function useProjectBoard(host: ProjectBoardHost): ProjectOffer | null {
  const live = useRef(host);
  live.current = host;
  const [word, setWord] = useState<BoardWord | null>(told);
  const [memo, setMemo] = useState<{ board: string; memo: Memo } | null>(null);
  const busy = useRef(false);

  useEffect(() => { setWord(told); listening.add(setWord); return () => { listening.delete(setWord); }; }, []);
  useEffect(() => {
    const handle = (() => { try { return (mini as { handle?: typeof mini.handle }).handle?.bind(mini); } catch { return undefined; /* not hosted yet */ } })();
    return handle?.(BOARD_LAY, async (input: unknown) => {
      const lay = parseBoardLay(input), { kv, lay: make } = live.current;
      if (!lay || !kv) throw new Error("Canvas could not read that project.");
      const client = newClientId();
      let n = 0;
      const { doc, memo: kept } = layOut(lay, () => `${client}:${++n}` as ShapeId, placeNow(), pagesHere());
      if (pagesHere()) live.current.mine?.(lay.things.flatMap((t) => (t.url ? [t.url] : [])));
      const ops = [...doc].map(([id, value]): CanvasOp => ({ op: "set", id, value }));
      return { board: await make(lay.name, [{ op: "arr", key: COORDS, value: { relativeAfter: 0 } }, ...ops], (board) => kv.set(memoKey(board), kept)) };
    });
  }, []);

  const { board, kv } = host;
  /** The memo as it is kept now: another pane may have changed it. A board without one has nothing new until the next thing comes. */
  const read = async (of: BoardWord, k: Kv): Promise<Memo> => {
    const had = readMemo(await k.get(memoKey(of.board)));
    if (had) return had;
    const all = remember({ v: 1, seen: [], frames: {} }, of.things);
    await k.set(memoKey(of.board), all);
    return all;
  };
  const mine = word && word.board === board ? word : null;
  useEffect(() => {
    if (!mine || !kv) return;
    let here = true;
    const look = () => void read(mine, kv).then(async (m) => {
      const again = moved(mine, m), next = again.length ? remember(m, again) : m;
      if (next !== m) await kv.set(memoKey(mine.board), next);
      if (here) setMemo({ board: mine.board, memo: next });
    }).catch(() => { /* no storage: nothing is offered */ });
    look();
    const off = onFrameHidden((hidden) => { if (!hidden) look(); });
    return () => { here = false; off(); };
  }, [mine, kv]);

  const things = mine && memo?.board === mine.board ? fresh(mine, memo.memo, host.layout().doc) : [];
  if (!mine || !things.length) return null;

  /** On a press: what is still new by the memo as it is kept, so that two panes never add one thing twice. */
  const act = async (add: boolean) => {
    if (busy.current || !kv) return;
    busy.current = true;
    try {
      const m = await read(mine, kv), h = live.current;
      if (h.board !== mine.board || frameHidden()) return;
      const now = fresh(mine, m, h.layout().doc);
      let next = m;
      if (now.length && add) {
        const made = addOps(h.layout(), m, now, h.nextId, placeNow());
        if (!h.fits(made.ops.length) || !h.commit(made.ops)) return;
        next = remember(m, now, made.frames);
        h.show(made.ids);
        h.say(now.length === 1 ? `${now[0]?.title} is on the board.` : `${now.length} are on the board.`);
      } else {
        if (now.length) next = remember(m, now);
        h.focus();
      }
      setMemo({ board: mine.board, memo: next });
      await kv.set(memoKey(mine.board), next);
    } catch { /* what was pressed holds until this pane closes */ } finally { busy.current = false; }
  };
  return { board: mine.board, ...offerWords(things, mine.name), onAdd: () => void act(true), onNotNow: () => void act(false) };
}

/** The offer: what is new, one press to add it, and one to pass. */
export function ProjectBoardLine({ text, names, onAdd, onNotNow }: Omit<ProjectOffer, "board">): ComponentChildren {
  const id = useId();
  return (
    <div role="status" class="mini-toast project-offer" data-mini-region="project-offer" data-mini-region-label="New in the project">
      <span class="ti"><Icon name="folder" size={15} /></span>
      <span class="tt"><span id={id}>{text}</span><span class="ts" title={names}>{names}</span></span>
      <span class="ta">
        <Button size="sm" describedBy={id} onClick={onAdd}>Add</Button>
        <Button size="sm" kind="ghost" describedBy={id} onClick={onNotNow}>Not now</Button>
      </span>
    </div>
  );
}
