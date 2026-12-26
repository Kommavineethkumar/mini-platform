// The top of a note: its cover from edge to edge and its icon, half on it, where the words begin. A press on the icon opens the
// panel; the cover's own buttons show with the pointer or the keyboard. A picture is moved in its frame by dragging it or with
// the arrow keys, and nothing is saved before Done.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import type { NoteView } from "../core";
import { usePicture } from "../pictures/shown";
import { coverName } from "./catalog";
import { Cover } from "./Cover";
import { isPictureCover, lookOf } from "./model";
import type { Look } from "./useLook";
import "./look.css";

const STEP = 4;
const within = (n: number): number => Math.min(100, Math.max(0, n));

export function NoteTop({ note, look }: { note: NoteView; /** Left out where it can only be looked at. */ look?: Look | undefined }) {
  const { icon, cover, at = 50 } = lookOf(note), start = look?.start;
  const box = useRef<HTMLDivElement>(null);
  const [moving, setMoving] = useState<number | null>(null);
  const [under, setUnder] = useState(false);
  // The icon hangs over the blank space above the words. Once they are scrolled into it, it steps up out of their way.
  const stand = useRef(() => {});
  stand.current = () => setUnder([...(box.current?.parentElement?.querySelectorAll("textarea.body, .preview") ?? [])].some((el) => el.scrollTop > 2));
  useEffect(() => { stand.current(); });
  useEffect(() => {
    const around = box.current?.parentElement, on = () => stand.current();
    around?.addEventListener("scroll", on, { capture: true, passive: true });
    return () => around?.removeEventListener("scroll", on, { capture: true });
  }, [note.id, !icon && !cover]);
  useEffect(() => { setMoving(null); }, [note.id, cover]);
  if (!icon && !cover) return null;
  const picture = isPictureCover(cover), move = picture && moving !== null;
  // Back to the button it began with, which is there again after this.
  const done = (keep: boolean) => {
    if (keep && moving !== null && moving !== at) look?.change(note, { at: Math.round(moving) }, "The cover's position is saved.");
    setMoving(null);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[data-act-slot] button')?.focus());
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled group; a fieldset would bring a form's box
    <div ref={box} class="note-top" role="group" aria-label="Icon and cover" data-cover={cover ? "" : undefined} data-moving={move ? "" : undefined} data-under={under ? "" : undefined} data-mini-region="editor/look" data-mini-region-label="Icon and cover">
      {cover && (
        <div class="note-top-cover">
          {picture ? <TopPicture path={cover} at={moving ?? at} /> : <Cover cover={cover} />}
          {move && <Mover box={box} at={moving} set={setMoving} done={done} />}
          {start && <div class="note-top-tools">
            {move ? <><Button size="sm" kind="ghost" onClick={() => done(false)}>Cancel</Button><Button size="sm" kind="primary" onClick={() => done(true)}>Done</Button></> : <>
              <Button size="sm" kind="ghost" icon="image" haspopup="dialog" onClick={(e) => start(note, e.currentTarget as HTMLElement, "cover")}>Change cover</Button>
              {picture && <span data-act-slot=""><Button size="sm" kind="ghost" icon="move" onClick={() => setMoving(at)}>Move</Button></span>}
              <IconButton icon="x" label={`Remove cover${coverName(cover) ? ` ${coverName(cover)}` : ""}`} size={13} onClick={() => look?.change(note, { cover: null }, "Cover removed.")} />
            </>}
          </div>}
        </div>
      )}
      {icon && (start ? <button type="button" class="note-top-icon" aria-label={`Change icon, now ${icon}`} aria-haspopup="dialog" title="Change icon" onClick={(e) => start(note, e.currentTarget, "icon")}><span class="look-icon" aria-hidden="true">{icon}</span></button>
        : <span class="note-top-icon"><span class="look-icon" role="img" aria-label={`Icon ${icon}`}>{icon}</span></span>)}
    </div>
  );
}

/** The whole picture, as wide as the pane: a small copy would be soft here. */
function TopPicture({ path, at }: { path: string; at: number }) {
  const [shown, again] = usePicture(path);
  return <>
    <span class={`look-cover look-picture ${shown.kind}`}>{shown.kind === "ready" && <img src={shown.url} alt="" draggable={false} decoding="async" style={{ objectPosition: `50% ${at}%` }} />}</span>
    {shown.kind === "gone" && <div class="note-top-gone"><span>{shown.words}</span>{shown.retry && <Button size="sm" onClick={again}>Try again</Button>}</div>}
  </>;
}

/** Over the picture while it is moved: drag, or Up and Down. */
function Mover({ box, at, set, done }: { box: { current: HTMLDivElement | null }; at: number; set: (at: number) => void; done: (keep: boolean) => void }) {
  const own = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; at: number; room: number } | null>(null);
  useLayoutEffect(() => { own.current?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={own} class="note-top-move" role="slider" tabIndex={0} aria-orientation="vertical" aria-label="Which part of the picture shows" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at)} aria-valuetext={`${Math.round(at)}% from the top`}
      onPointerDown={(e) => {
        const img = box.current?.querySelector("img");
        if (e.button !== 0 || !img?.naturalWidth) return;
        // How far the picture goes past its frame: the pointer and the picture move as one.
        const room = (img.naturalHeight * img.clientWidth) / img.naturalWidth - img.clientHeight;
        if (room < 1) return;
        drag.current = { y: e.clientY, at, room };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => { const d = drag.current; if (d) set(within(d.at - ((e.clientY - d.y) / d.room) * 100)); }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(e) => {
        const to = e.key === "ArrowUp" || e.key === "ArrowLeft" ? at - STEP : e.key === "ArrowDown" || e.key === "ArrowRight" ? at + STEP : e.key === "PageUp" ? at - 20 : e.key === "PageDown" ? at + 20 : e.key === "Home" ? 0 : e.key === "End" ? 100 : null;
        if (to !== null) { e.preventDefault(); set(within(to)); return; }
        if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(e.key === "Enter"); }
      }}><span>Drag the picture, or use the arrow keys</span></div>
  );
}
