import { Button, EmptyPanel } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatBytes } from "../core";
import { MAX_PICTURE_BYTES, pictureLine, scrollTo } from "./pictures";
import { usePicture } from "./usePicture";
import "./previews.css";

/**
 * A picture file, drawn (`held`: its bytes, when they are not in the workspace). The Editor shows one the same way. `turn` changes to read it again.
 * `edit` opens the editor, where there is one (pictureedit/).
 */
export function PictureView({ path, size, held, edit, turn: from = 0, action }: { path: string; size: number; held?: { blob: Blob; measured: boolean }; edit?: () => void; turn?: number; /** One more button beside the measurements. */ action?: ComponentChildren }) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const [turn, setTurn] = useState(0);
  const [state, undrawable] = usePicture(path, size, { turn: turn + from, held });
  const line = (dims?: { w: number; h: number }) => pictureLine(path, formatBytes(size), state.kind === "ready" && state.measured ? dims : undefined);
  if (state.kind === "ready") return <PictureStage name={name} url={state.url} line={line} onBroken={undrawable} action={<>{edit && <Button size="sm" kind="ghost" onClick={edit}>Edit picture…</Button>}{action}</>} />;
  return <div class="pv">
    <div class="preview-meta"><span class="pv-line">{line()}</span><span class="pv-acts">{edit && <Button size="sm" kind="ghost" onClick={edit}>Edit picture…</Button>}{action}</span></div>
    {state.kind === "waiting" ? <EmptyPanel fill kind="loading" title={`Reading ${name}`} />
      : <EmptyPanel fill icon="image" title={size > MAX_PICTURE_BYTES ? "Too large to show" : "This picture can't be shown"} body={state.message} announce
        action={state.retry ? { label: "Try again", icon: "refresh", onClick: () => setTurn(turn + 1) } : undefined} />}
  </div>;
}

/** The picture at `url`. It fits the pane; when it is larger than the pane, a press shows it at its actual size and back. */
export function PictureStage({ name, url, line, onBroken, action }: { name: string; url: string; line: (dims?: { w: number; h: number }) => string; onBroken: () => void; action?: ComponentChildren }) {
  const [dims, setDims] = useState<{ w: number; h: number }>();
  const [actual, setActual] = useState(false);
  const [larger, setLarger] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number }>();

  // Whether fitting makes it smaller: only then is there a second size to show.
  useLayoutEffect(() => {
    const box = stage.current;
    if (!box || !dims) { setLarger(false); return; }
    const measure = () => setLarger(dims.w > box.clientWidth - 32 || dims.h > box.clientHeight - 32);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, [dims]);

  const full = actual && larger;
  useLayoutEffect(() => {
    const box = stage.current, at = press.current;
    press.current = undefined;
    if (!full || !box) return;
    box.scrollLeft = scrollTo(at?.x ?? 0.5, box.scrollWidth, box.clientWidth);
    box.scrollTop = scrollTo(at?.y ?? 0.5, box.scrollHeight, box.clientHeight);
  }, [full]);

  return <div class="pv">
    <div class="preview-meta"><span class="pv-line">{line(dims)}</span>
      <span class="pv-acts">{larger && <Button size="sm" kind="ghost" onClick={() => setActual(!full)}>{full ? "Fit" : "Actual size"}</Button>}{action}</span></div>
    <div ref={stage} class={`pv-stage${full ? " full" : ""}`}>
      {/* The press lies over the picture rather than around it, so the picture is not drawn anew when the pane's size changes. */}
      <div class="pv-frame"><img src={url} alt={name} draggable={false} onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} onError={onBroken} />
        {larger && <button type="button" class="pv-press" aria-label={full ? `Fit ${name} to the pane` : `Show ${name} at actual size`} onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          // A key press has no place in the picture: it goes to the middle.
          press.current = e.detail && box.width && box.height ? { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height } : undefined;
          setActual(!full);
        }} />}</div>
    </div>
  </div>;
}
