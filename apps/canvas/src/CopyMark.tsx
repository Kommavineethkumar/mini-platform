// A frame that is a note too (Labs, `labsOutAndBack`; useCopies.tsx) says so below its bottom-left corner: a note's icon and "In Notes",
// and how many changes there are when the two differ. It is the quiet pill of the "Made in Builder" mark (madeMark.css), placed by the
// board's draw loop the same way; where a frame has that mark too, this one stands in a row under it. Only this device knows of the note,
// so nobody else on the board sees the mark.
//
// Pressing it opens one small panel: the note's name, one sentence, one main button (what changed, when anything did, else the note), and
// the rest quiet. A note that was deleted, or is in Trash, says so there and offers a new one.
//
// CopyLineNote is the whole board's: it has no corner to stand at, so it is the quiet line of the board's notice place (SessionNews.tsx),
// there only while there is something to bring over.
import type { RefObject } from "preact";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, frameHidden, Icon, linkButtonClass, motionLevel, Popover } from "@mini/kit";
import type { BoardCopy } from "./copies";
import { markLabel, markWords, sinceWords } from "./copyWords";
import type { ShapeId } from "./model";
import type { NoteLook } from "./notesLink";
import { WORDS_ZOOM } from "./TaskMark";
import "./madeMark.css";
import "./copies.css";

export interface ShownCopy {
  copy: BoardCopy; frame: ShapeId; name: string;
  /** What reading the note gave; undefined until it was read. */
  look: NoteLook | undefined;
  /** Changes worth telling of, and whether there is any difference at all. */
  count: number; differs: boolean;
  /** Another mark stands at this corner: this one goes in the row under it. */
  low: boolean;
}

export interface CopyMarksProps {
  /** Null while the book is still being read. */
  copies: readonly ShownCopy[] | null;
  /** The layer the draw loop places (useDrawLoop.ts `placePins`). */
  layer: RefObject<HTMLDivElement>;
  /** Place the marks now: after they change, before the frame paints. */
  place(): void;
  zoom: number;
  open(copy: BoardCopy): void; see(copy: BoardCopy): void; stop(copy: BoardCopy): void;
  /** Make a new note in place of one that is gone. */
  again(copy: BoardCopy): void;
  /** Read the note again. */
  look(copy: BoardCopy): void;
  onOpen?(): void;
}

export function CopyMarks({ copies, layer, place, zoom, onOpen, ...acts }: CopyMarksProps) {
  // A mark arrives only when its frame had none at the last draw, after the first read (as MadeMark.tsx).
  const had = useRef<ReadonlySet<ShapeId> | null>(null), still = had.current === null || motionLevel() !== "full" || frameHidden();
  const arriving = new Set(still ? [] : (copies ?? []).filter((c) => !had.current?.has(c.frame)).map((c) => c.frame));
  if (copies) had.current = new Set(copies.map((c) => c.frame));
  const small = zoom < WORDS_ZOOM;
  useLayoutEffect(() => { place(); }, [`${small}|${(copies ?? []).map((c) => c.frame).join("|")}`]);
  if (!copies?.length) return null;
  return (
    <div ref={layer} class="fb-pins made-pins copy-pins" data-small={small ? "" : undefined}>
      {copies.map((c) => <div key={c.frame} class="pin-at" data-frame={c.frame}><CopyMark shown={c} arriving={arriving.has(c.frame)} onOpen={onOpen} {...acts} /></div>)}
    </div>
  );
}

const WIDTH = 280;
function CopyMark({ shown: c, arriving, open, see, stop, again, look, onOpen }: { shown: ShownCopy; arriving: boolean } & Pick<CopyMarksProps, "open" | "see" | "stop" | "again" | "look" | "onOpen">) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), btn = useRef<HTMLButtonElement>(null), says = useId();
  const gone = c.look?.is === "gone", state = { count: c.count, gone, trash: c.look?.is === "gone" && c.look.trash };
  const press = () => {
    if (at) { setAt(null); return; }
    const r = btn.current?.getBoundingClientRect();
    onOpen?.();
    setAt({ x: Math.round(r?.left ?? 0), y: Math.round(r?.bottom ?? 0) + 4 });
  };
  const close = (back = false) => { setAt(null); if (back) btn.current?.focus({ preventScroll: true }); };
  const act = (run: (copy: BoardCopy) => void) => () => { close(); run(c.copy); };
  const title = (c.look?.is === "read" && c.look.note.title) || c.copy.title || c.name;
  const sentence = c.look?.is === "gone" ? (c.look.trash ? "This note is in Trash. Restore it in Notes, or make a new one." : "This note was deleted.")
    : c.look?.is === "away" || c.look?.is === "unknown" ? (c.look.is === "away" ? c.look.why : "The note could not be read just now.")
      : !c.look ? "Reading the note…" : sinceWords(c.count, c.copy.at, Date.now());
  return (
    <>
      <button ref={btn} type="button" class="made-mark copy-mark" data-low={c.low ? "" : undefined} data-changes={c.count > 0 || gone ? "" : undefined} data-arriving={arriving ? "" : undefined}
        aria-label={markLabel(c.name, state)} title="See what this frame became" aria-haspopup="dialog" aria-expanded={at ? "true" : "false"} onClick={press}
        onAnimationEnd={(e) => { if (e.target === e.currentTarget) e.currentTarget.removeAttribute("data-arriving"); }}>
        <Icon name="note" size={12} /><span>{markWords(state)}</span>
      </button>
      {at && (
        <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label={`${title}, a note`} modal onClose={() => close(true)}>
          <div class="copy-panel">
            <p class="copy-panel-title"><Icon name="note" size={14} /><strong>{title}</strong></p>
            <p class="copy-panel-says" id={says} role="status">{sentence}</p>
            <div class="copy-panel-acts">
              {gone ? <Button kind="primary" size="sm" describedBy={says} onClick={act(again)}>Make a new note</Button>
                : c.look?.is === "unknown" ? <Button kind="primary" size="sm" describedBy={says} onClick={() => look(c.copy)}>Try again</Button>
                  : c.count > 0 ? <Button kind="primary" size="sm" describedBy={says} onClick={act(see)}>See the changes</Button>
                    : c.look?.is !== "away" && <Button kind="primary" size="sm" describedBy={says} onClick={act(open)}>Open the note</Button>}
              {!gone && c.count > 0 && <Button kind="ghost" size="sm" onClick={act(open)}>Open the note</Button>}
              {/* What is only in the note, or was left the last time, is not counted, and can still be looked at. */}
              {!gone && c.count === 0 && c.differs && <Button kind="ghost" size="sm" onClick={act(see)}>See what differs</Button>}
              <Button kind="ghost" size="sm" onClick={act(stop)}>Stop keeping in step</Button>
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}

export function CopyLineNote({ text, onSee }: { text: string; onSee(): void }) {
  const id = useId();
  return (
    <div role="status" class="mini-toast session-news" data-mini-region="copy-line" data-mini-region-label="Changes between the board and its note">
      <span class="ti"><Icon name="note" size={15} /></span>
      <span class="tt"><span id={id}>{text}</span><span aria-hidden="true"> · </span><button type="button" class={linkButtonClass("accent", "inline", "hover")} aria-describedby={id} onClick={onSee}>See them</button></span>
    </div>
  );
}
