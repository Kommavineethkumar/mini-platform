// The sketch knows its app (Trail, Labs; sketchMade.ts): a frame a Builder app was made from says so, quietly, just below its
// bottom-left corner: Builder's icon and "Made in Builder · Tally", in the muted meta type of the "Changed in Builder" mark
// (ChangedMark.tsx) and the kit's Trail chips. It is a real button, named for what it does ("Made in Builder · Tally, open it in
// Builder"), and opens the app in Builder through its way back (`{ project }`), checked again by Builder.
//
// The marks are placed by the board's draw loop beside the comment markers (useDrawLoop.ts `placePins`, the bottom-left corner),
// so they follow a pan, a zoom or a drag as it happens. A mark that arrives while the board is on screen fades in once, as the
// comment markers drop in; with reduced motion (the Settings choice, else the system's), or in a hidden frame, it simply
// appears. Marks that were there when the board opened do not move. With the lab off there are none.
//
// What a mark knows is kept on this device (Trail's book), so it shows where the app was made: on the device that told Canvas.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { frameHidden, Icon, motionLevel, TRAIL_APP_ICON } from "@mini/kit";
import type { Kv } from "@mini/sdk";
import type { Doc } from "./model";
import { madeMarks, onMade, type MadeMark } from "./sketchMade";
import { readBook, TRAIL_BOOK_KEY } from "./trail";
import "./madeMark.css";

/** The mark's words. */
export const madeWords = (app: string): string => `Made in Builder · ${app}`;
/** What the mark's button is called: its words, then what pressing it does. */
export const madeLabel = (app: string): string => `${madeWords(app)}, open it in Builder`;

/**
 * The frames on `board` that apps were made from, read from Trail's book on this device: when the lab is on, when the board
 * changes, and again whenever a frame is kept here (`onMade`). `doc` is the board's shapes now, so a mark goes with its frame.
 */
export function useMadeMarks(on: boolean, kv: Kv | undefined, board: string | null, doc: Doc): MadeMark[] | null {
  // Null until the book was read for this board, so marks already there when the board opens do not arrive.
  const [book, setBook] = useState<ReturnType<typeof readBook> | null>(null);
  useEffect(() => {
    setBook(null);
    if (!on || !kv || !board) return;
    let live = true;
    const read = () => { kv.get(TRAIL_BOOK_KEY).then((stored) => { if (live) setBook(readBook(stored)); }, () => {}); };
    read();
    const off = onMade(read);
    return () => { live = false; off(); };
  }, [on, kv, board]);
  return on && book ? madeMarks(book, board, doc) : on ? null : [];
}

export interface MadeMarksProps {
  /** Null while the book is still being read. */
  marks: readonly MadeMark[] | null;
  /** The layer the draw loop places (useDrawLoop.ts `placePins`). */
  layer: RefObject<HTMLDivElement>;
  /** Place the marks now: after they change, before the frame paints. */
  place: () => void;
  open: (project: string) => void;
}

/** The layer of marks over the board. Nothing at all when no frame here was made into an app. */
export function MadeMarks({ marks: read, layer, place, open }: MadeMarksProps) {
  // The frames whose mark was drawn before: a mark is arriving only when its frame had none at the last draw, after the first read.
  const had = useRef<Set<string> | null>(null);
  const marks = read ?? [];
  const first = had.current === null;
  const arriving = new Set(first || motionLevel() !== "full" || frameHidden() ? [] : marks.filter((m) => !had.current?.has(m.frame)).map((m) => m.frame));
  if (read) had.current = new Set(marks.map((m) => m.frame));
  const shown = marks.map((m) => `${m.frame}:${m.project}:${m.app}`).join("|");
  // Placed again whenever which marks show changes.
  useLayoutEffect(() => { place(); }, [shown]);
  if (!marks.length) return <div ref={layer} class="fb-pins made-pins" hidden />;
  return (
    <div ref={layer} class="fb-pins made-pins">
      {marks.map((m) => (
        <div key={m.frame} class="pin-at" data-frame={m.frame}>
          <button type="button" class="made-mark" aria-label={madeLabel(m.app)} title="Open it in Builder"
            data-arriving={arriving.has(m.frame) ? "" : undefined}
            onAnimationEnd={(e) => { if (e.target === e.currentTarget) e.currentTarget.removeAttribute("data-arriving"); }}
            onClick={() => open(m.project)}>
            <Icon name={TRAIL_APP_ICON.builder} size={12} /><span>{madeWords(m.app)}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
