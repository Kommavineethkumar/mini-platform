// A picture of a message on its own, as large as the window lets it be, or at its own size to read what is small in it. The look
// and the keys are those of a picture in a note (apps/notes/src/pictures/PictureViews.tsx).
import { Button, Dialog, IconButton, Portal } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Picture } from "./Pictures";
import "./largePicture.css";

export function LargePicture({ pictures, at, onMove, onClose }: { pictures: readonly Picture[]; at: number; onMove: (to: number) => void; onClose: () => void }) {
  const [full, setFull] = useState(false);
  /** It is larger than the room it has here. */
  const [larger, setLarger] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const pressed = useRef<{ x: number; y: number }>();
  // The keyboard stays on the button it pressed, so the picture that came is said.
  const [said, setSaid] = useState("");
  const shown = pictures[at], many = pictures.length > 1;
  const move = (to: number) => {
    const next = pictures[to];
    if (!next) return;
    setFull(false);
    setSaid(`${next.label}, ${to + 1} of ${pictures.length}`);
    onMove(to);
  };
  const look = () => {
    const img = stage.current?.querySelector("img");
    if (img && !full) setLarger(img.naturalWidth > img.clientWidth + 1);
  };
  useLayoutEffect(() => {
    const el = stage.current;
    look();
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => ro.disconnect();
  }, [at, full]);
  // At its own size, the place that was pressed stays under the pointer's part of the window.
  useLayoutEffect(() => {
    const el = stage.current, to = pressed.current ?? { x: 0.5, y: 0 };
    pressed.current = undefined;
    if (el && full) { el.scrollLeft = to.x * el.scrollWidth - el.clientWidth / 2; el.scrollTop = to.y * el.scrollHeight - el.clientHeight / 2; }
  }, [full]);
  if (!shown) return null;
  const onKeyDown = (e: KeyboardEvent) => {
    if (full || e.metaKey || e.ctrlKey || e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    move(at + (e.key === "ArrowLeft" ? -1 : 1));
  };
  return (
    <Portal>
      <Dialog class="ag-large-picture" width={1200} title={shown.label} onClose={onClose} sub={many ? `${at + 1} of ${pictures.length}` : undefined}
        footer={many || larger ? <>
          <span style={{ flex: 1 }} />
          {larger && <Button onClick={() => setFull(!full)}>{full ? "Fit" : "Actual size"}</Button>}
          {many && <>
            <IconButton icon="left" label="Previous picture" disabled={at <= 0} onClick={() => move(at - 1)} />
            <IconButton icon="right" label="Next picture" disabled={at >= pictures.length - 1} onClick={() => move(at + 1)} />
          </>}
        </> : undefined}>
        <div class="sr-only" role="status">{said}</div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys are a shortcut for the two buttons under the picture */}
        <div ref={stage} class={`ag-picture-stage${full ? " full" : ""}${larger ? " larger" : ""}`} onKeyDown={onKeyDown} {...(full ? { tabIndex: 0, role: "group", "aria-label": `${shown.label} at actual size` } : {})}>
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: the button under it does the same from the keyboard */}
          <img src={shown.src} alt={shown.label} draggable={false} onLoad={look} onClick={(e) => {
            if (!larger) return;
            const r = e.currentTarget.getBoundingClientRect();
            pressed.current = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
            setFull(!full);
          }} />
        </div>
      </Dialog>
    </Portal>
  );
}
