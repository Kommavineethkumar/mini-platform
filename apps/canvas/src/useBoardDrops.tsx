// Dropping a link, a tab or some words on the board (linkCards.ts): what was dropped is put down where it was let go, selected, as one
// step of Undo. While an agent runs on this board a drop is for the agent (useRun.tsx) and nothing here listens. A drop the board
// cannot take now (view only, an earlier version, presenting, a shape being typed in or drawn) shows that it cannot, rather than
// letting the page it sits in open the address.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mayTake, readDrop, type Dropped } from "./linkCards";
import { mayHoldPictures, pictureFiles } from "./pictures";
import { pastePoint } from "./boardClipboard";
import { looksLikeBoard } from "./bring/read";
import type { Pt, Viewport } from "./tools";
import "./run.css";

export interface BoardDropsHost {
  stage: { current: HTMLElement | null };
  viewport: () => Viewport;
  /** The board can take something now: open, editable and idle. */
  ready: () => boolean;
  /** An agent is running on this board: a drop is its. */
  running: boolean;
  put: (dropped: Dropped, at: Pt) => void;
  /** Picture files dropped from the computer (pictures.ts). */
  putPictures?: (files: readonly File[], at: Pt) => void;
  /** A board saved by Canvas or another tool (bring/read.ts): its import window opens. */
  putBoard?: (file: File) => void;
  say: (text: string, ok: boolean) => void;
}

/** Words dragged into a box to type in are for that box. */
const forBox = (e: Event): boolean => e.target instanceof Element && !!e.target.closest("input, textarea, [contenteditable]");
const takes = (d: DataTransfer): boolean => mayHoldPictures(d) || mayTake([...d.types]);
/** The effect the drag allows: a copy where it may, since nothing leaves where it came from. A tab allows only a move. */
const effectFor = (allowed: string): "copy" | "link" | "move" => (allowed === "move" ? "move" : allowed === "link" || allowed === "linkMove" ? "link" : "copy");

export function useBoardDrops(host: BoardDropsHost): ComponentChildren {
  const live = useRef(host);
  live.current = host;
  const [over, setOver] = useState(false);
  const { running } = host, stage = host.stage.current;
  useEffect(() => {
    if (!stage || running) return;
    const drag = (e: DragEvent) => {
      const d = e.dataTransfer;
      if (e.defaultPrevented || forBox(e) || !d || !takes(d)) return;
      e.preventDefault();
      const ready = live.current.ready();
      d.dropEffect = ready ? effectFor(d.effectAllowed) : "none";
      setOver(ready);
    };
    const leave = (e: DragEvent) => { if (!stage.contains(e.relatedTarget as Node | null)) setOver(false); };
    const drop = (e: DragEvent) => {
      setOver(false);
      const d = e.dataTransfer;
      if (e.defaultPrevented || forBox(e) || !d || !takes(d)) return;
      e.preventDefault();
      const h = live.current;
      if (!h.ready()) return;
      const files = pictureFiles(d), at = pastePoint(stage, h.viewport(), { x: e.clientX, y: e.clientY });
      if (files.length && h.putPictures) { h.putPictures(files, at); return; }
      const board = d.files.length === 1 && h.putBoard && looksLikeBoard(d.files[0]?.name ?? "") ? d.files[0] : undefined;
      if (board) { h.putBoard?.(board); return; }
      const dropped = readDrop({ types: [...d.types], getData: (t) => d.getData(t) });
      if (!dropped && d.types.includes("Files")) { h.say("Of the files on your computer, a board takes pictures, and boards saved by other tools.", false); return; }
      if (!dropped) { h.say("There is nothing in that drag the board can hold.", false); return; }
      h.put(dropped, at);
    };
    stage.addEventListener("dragover", drag); stage.addEventListener("dragleave", leave); stage.addEventListener("drop", drop);
    return () => { stage.removeEventListener("dragover", drag); stage.removeEventListener("dragleave", leave); stage.removeEventListener("drop", drop); setOver(false); };
  }, [stage, running]);
  return over ? <div class="run-drop" data-all="" aria-hidden="true" /> : null;
}
