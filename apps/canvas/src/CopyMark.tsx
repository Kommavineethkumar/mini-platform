// A frame that is a note or a table too (Labs, `labsOutAndBack`; useCopies.tsx) says so below its bottom-left corner: an icon and "In
// Notes", "In Tables" or both in one mark, and how many changes there are when they differ. It is the quiet pill of the "Made in Builder"
// mark (madeMark.css), placed by the board's draw loop the same way; where a frame has that mark too, this one stands in a row under it.
// Only this device knows of the note and the file, so nobody else on the board sees the mark.
//
// Pressing it opens one small panel: the name, one sentence, one main button (what changed, when anything did, else the note), and the
// rest quiet; with a note and a table a short section for each, and still one main button. One that is gone says so there and offers a new one.
//
// CopyLineNote is the whole board's: it has no corner to stand at, so it is the quiet line of the board's notice place (SessionNews.tsx),
// there only while there is something to bring over.
import type { RefObject } from "preact";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, frameHidden, Icon, linkButtonClass, motionLevel, Popover } from "@mini/kit";
import type { KeptCopy } from "./copies";
import type { OtherLook } from "./copyWay";
import { markLabel, markWords, sinceWords, type KindWords } from "./copyWords";
import type { ShapeId } from "./model";
import { WORDS_ZOOM } from "./TaskMark";
import "./madeMark.css";
import "./copies.css";

/** One thing the frame became. */
export interface ShownSide {
  copy: KeptCopy; words: KindWords;
  /** What reading it gave; undefined until it was read. */
  look: OtherLook | undefined;
  /** Changes worth telling of, and whether there is any difference at all. */
  count: number; differs: boolean;
}
export interface ShownCopy {
  frame: ShapeId; name: string;
  /** The note, then the table. */
  sides: ShownSide[];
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
  open(copy: KeptCopy): void; see(copy: KeptCopy): void; stop(copy: KeptCopy): void;
  /** Make a new one in place of one that is gone. */
  again(copy: KeptCopy): void;
  /** Read it again. */
  look(copy: KeptCopy): void;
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
type Acts = Pick<CopyMarksProps, "open" | "see" | "stop" | "again" | "look">;
const goneOf = (s: ShownSide) => (s.look?.is === "gone" ? s.words.gone(s.look.trash) : null);
/** Worth the panel's one main button before a side that only opens. */
const asks = (s: ShownSide): boolean => s.count > 0 || s.look?.is === "gone" || s.look?.is === "unknown";

/** What one side says and offers. `main` holds the panel's one main button. */
function Side({ side: s, name, main, two, act, acts }: { side: ShownSide; name: string; main: boolean; two: boolean; act(run: (copy: KeptCopy) => void): () => void; acts: Acts }) {
  const says = useId(), { words: w, look } = s, gone = goneOf(s), title = (look?.is === "read" && look.now.title) || s.copy.title || name, kind = main ? "primary" : "ghost";
  const sentence = gone ? gone.says : look?.is === "away" || look?.is === "closed" ? look.why : look?.is === "unknown" ? `The ${w.one} could not be read just now.`
    : !look ? `Reading the ${w.one}…` : sinceWords(s.count, s.copy.at, Date.now());
  return (
    <>
      <p class="copy-panel-title"><Icon name={w.icon} size={14} /><strong>{title}</strong></p>
      <p class="copy-panel-says" id={says} role="status">{sentence}</p>
      <div class="copy-panel-acts">
        {gone ? <Button kind={kind} size="sm" describedBy={says} onClick={act(acts.again)}>{`Make a new ${w.one}`}</Button>
          : look?.is === "unknown" ? <Button kind={kind} size="sm" describedBy={says} onClick={() => acts.look(s.copy)}>Try again</Button>
            : s.count > 0 ? <Button kind={kind} size="sm" describedBy={says} onClick={act(acts.see)}>See the changes</Button>
              : look?.is !== "away" && <Button kind={kind} size="sm" describedBy={says} onClick={act(acts.open)}>{`Open the ${w.one}`}</Button>}
        {!gone && s.count > 0 && <Button kind="ghost" size="sm" onClick={act(acts.open)}>{`Open the ${w.one}`}</Button>}
        {/* What is only in the note, or was left the last time, is not counted, and can still be looked at. */}
        {!gone && s.count === 0 && s.differs && <Button kind="ghost" size="sm" onClick={act(acts.see)}>See what differs</Button>}
        {look?.is === "closed" && <Button kind="ghost" size="sm" onClick={act(acts.again)}>{`Make a new ${w.one}`}</Button>}
        <Button kind="ghost" size="sm" {...(two ? { describedBy: says } : {})} onClick={act(acts.stop)}>{two ? `Stop keeping the ${w.one} in step` : "Stop keeping in step"}</Button>
      </div>
    </>
  );
}

function CopyMark({ shown: c, arriving, onOpen, ...acts }: { shown: ShownCopy; arriving: boolean; onOpen: CopyMarksProps["onOpen"] } & Acts) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), btn = useRef<HTMLButtonElement>(null);
  const { sides } = c, two = sides.length > 1, marks = sides.map((s) => ({ w: s.words, count: s.count, gone: goneOf(s)?.mark ?? null })), main = sides.find(asks) ?? sides[0];
  const press = () => {
    if (at) { setAt(null); return; }
    const r = btn.current?.getBoundingClientRect();
    onOpen?.();
    setAt({ x: Math.round(r?.left ?? 0), y: Math.round(r?.bottom ?? 0) + 4 });
  };
  const close = (back = false) => { setAt(null); if (back) btn.current?.focus({ preventScroll: true }); };
  const act = (copy: KeptCopy) => (run: (copy: KeptCopy) => void) => () => { close(); run(copy); };
  return (
    <>
      <button ref={btn} type="button" class="made-mark copy-mark" data-low={c.low ? "" : undefined} data-changes={marks.some((m) => m.count > 0 || m.gone !== null) ? "" : undefined} data-arriving={arriving ? "" : undefined}
        aria-label={markLabel(c.name, marks)} title="See what this frame became" aria-haspopup="dialog" aria-expanded={at ? "true" : "false"} onClick={press}
        onAnimationEnd={(e) => { if (e.target === e.currentTarget) e.currentTarget.removeAttribute("data-arriving"); }}>
        <Icon name={main?.words.icon ?? "note"} size={12} /><span>{markWords(marks)}</span>
      </button>
      {at && (
        <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label={`${c.name}, ${sides.map((s) => `a ${s.words.one}`).join(" and ")}`} modal onClose={() => close(true)}>
          {sides.map((s) => <section key={s.copy.kind} class="copy-panel" {...(two ? { "aria-label": s.words.One } : {})}><Side side={s} name={c.name} main={s === main} two={two} act={act(s.copy)} acts={acts} /></section>)}
        </Popover>
      )}
    </>
  );
}

export function CopyLineNote({ icon, text, onSee }: { icon: KindWords["icon"]; text: string; onSee(): void }) {
  const id = useId();
  return (
    <div role="status" class="mini-toast session-news" data-mini-region="copy-line" data-mini-region-label="Changes between the board and what it became">
      <span class="ti"><Icon name={icon} size={15} /></span>
      <span class="tt"><span id={id}>{text}</span><span aria-hidden="true"> · </span><button type="button" class={linkButtonClass("accent", "inline", "hover")} aria-describedby={id} onClick={onSee}>See them</button></span>
    </div>
  );
}
