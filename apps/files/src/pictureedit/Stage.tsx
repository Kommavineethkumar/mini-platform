// Crop and resize a picture (Labs): the picture and the crop on it. The picture is a small drawing of the whole; only the crop
// moves, so dragging stays light however large the file is.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { drawView } from "./draw";
import { count, growCrop, HANDLES, LEAST, moveCrop, pullCrop, ratioOf, viewOf, type Dims, type Edit, type Handle, type Rect } from "./model";

/** A picture is shown at most this much larger than it is, but an icon large enough to take hold of. */
const mostZoom = (view: Dims) => Math.max(2, 320 / Math.max(view.w, view.h));
/** Handles of a crop smaller than this on screen would lie over each other. */
const LEAST_ON_SCREEN = 28;
/** After the last arrow press the thirds stay this long. */
const THIRDS_MS = 700;

interface Drag { pointer: number; from: Rect; x: number; y: number; at?: Handle; tag: string }
let runs = 0;

export function Stage({ small, source, edit, white, name, still, onCrop, drawn }: {
  small: HTMLCanvasElement; source: Dims; edit: Edit; /** What is see-through becomes white in the copy, so it is white here. */ white: boolean; name: string; still: boolean;
  onCrop: (crop: Rect, tag?: string) => void; drawn: (canvas: HTMLCanvasElement) => void;
}) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [dragging, setDragging] = useState(false);
  const [keyed, setKeyed] = useState(false);
  const drag = useRef<Drag>(), run = useRef({ tag: "", at: 0 }), thirds = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(thirds.current), []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => { const s = getComputedStyle(el), pad = (a: string, b: string) => (Number.parseFloat(a) || 0) + (Number.parseFloat(b) || 0);
      setRoom({ w: Math.max(0, el.clientWidth - pad(s.paddingLeft, s.paddingRight)), h: Math.max(0, el.clientHeight - pad(s.paddingTop, s.paddingBottom)) }); };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  useLayoutEffect(() => { if (canvas.current) { drawView(canvas.current, small, edit); drawn(canvas.current); } }, [small, edit.turn, edit.flip]);

  const view = viewOf(source, edit.turn), crop = edit.crop, ratio = ratioOf(edit, view);
  const k = room.w && room.h ? Math.min(mostZoom(view), room.w / view.w, room.h / view.h) : 0;
  const smallest = k ? Math.max(LEAST, LEAST_ON_SCREEN / k) : LEAST;

  const down = (e: PointerEvent) => {
    if (still || e.button !== 0 || drag.current || !k) return;
    const at = (e.target as Element).closest<HTMLElement>("[data-handle]")?.dataset.handle as Handle | undefined;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { pointer: e.pointerId, from: crop, x: e.clientX, y: e.clientY, at, tag: `drag:${++runs}` };
    setDragging(true);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const dx = (e.clientX - d.x) / k, dy = (e.clientY - d.y) / k;
    onCrop(d.at ? pullCrop(d.from, d.at, dx, dy, view, ratio, smallest) : moveCrop(d.from, dx, dy, view), d.tag);
  };
  const letGo = useRef(() => {});
  letGo.current = () => { const d = drag.current; drag.current = undefined; setDragging(false); if (d) onCrop(d.from, d.tag); };
  useEffect(() => {
    if (!dragging) return;
    // Escape lets go of the drag, not of the picture: heard ahead of the dialog, which would close.
    const stop = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); letGo.current(); } };
    window.addEventListener("keydown", stop, true);
    return () => window.removeEventListener("keydown", stop, true);
  }, [dragging]);
  const up = (e: PointerEvent) => { if (drag.current?.pointer === e.pointerId) { drag.current = undefined; setDragging(false); } };
  const key = (e: KeyboardEvent) => {
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (!way || still || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    e.preventDefault(); e.stopPropagation();
    const by = Math.max(1, Math.round(Math.max(view.w, view.h) / 100)), dx = way[0] * by, dy = way[1] * by;
    const kind = e.shiftKey ? "grow" : "move", now = Date.now();
    // Presses that follow each other closely are one step to undo.
    if (!run.current.tag.startsWith(kind) || now - run.current.at > 1200) run.current.tag = `${kind}:${++runs}`;
    run.current.at = now;
    onCrop(e.shiftKey ? growCrop(crop, dx, dy, view, ratio, smallest) : moveCrop(crop, dx, dy, view), run.current.tag);
    setKeyed(true);
    clearTimeout(thirds.current);
    thirds.current = setTimeout(() => setKeyed(false), THIRDS_MS);
  };

  const W = view.w * k, H = view.h * k, at = { x: crop.x * k, y: crop.y * k, w: crop.w * k, h: crop.h * k };
  return <div ref={box} class="pe-stage">
    <div class={`pe-paper${white ? " white" : ""}`} style={{ width: W, height: H }}>
      <canvas ref={canvas} data-pixels={k >= 4 ? "" : undefined} role="img" aria-label={name} />
      <svg class="pe-dim" width={W} height={H} aria-hidden="true"><path fill-rule="evenodd" d={`M0 0H${W}V${H}H0ZM${at.x} ${at.y}v${at.h}h${at.w}v${-at.h}Z`} /></svg>
      {/* Arrow keys belong to the crop here, which is what "application" tells a screen reader. */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the crop is moved with the keyboard */}
      <div class="pe-crop" role="application" aria-roledescription="crop" tabIndex={0} aria-label={`Crop, ${count(crop.w)} by ${count(crop.h)}`} aria-describedby="pe-keys"
        data-active={dragging || keyed ? "" : undefined} style={{ left: at.x, top: at.y, width: at.w, height: at.h }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onKeyDown={key}>
        <span class="pe-thirds" aria-hidden="true"><i /><i /><i /><i /></span>
        {HANDLES.map((h) => <span key={h} class="pe-handle" data-handle={h} aria-hidden="true" />)}
      </div>
    </div>
    <p id="pe-keys" class="sr-only">Arrow keys move the crop. With Shift they make it larger or smaller.</p>
  </div>;
}
