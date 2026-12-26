// Quick look (Labs): one picture, whole or close. A press, the wheel with a pinch, the buttons and the keys all go through zoom.ts.
import type { JSX } from "preact";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "preact";
import { EmptyPanel, IconButton, Spinner } from "@mini/kit";
import { MAX_PICTURE_BYTES } from "../previews/pictures";
import { nameOf, type LookItem } from "./item";
import { usePic } from "./usePic";
import { closer, fitScale, moved, placed, scaleOf, WHOLE, zoomed, type Box, type View } from "./zoom";

export interface Zoomer { /** Answers whether the key was one of its own. */ key: (e: KeyboardEvent) => boolean }
const STEP = 1.4, MOVE = 120;

export function ZoomPicture({ item, hand }: { item: LookItem; hand: Ref<Zoomer> }): JSX.Element {
  const name = nameOf(item.path), [turn, setTurn] = useState(0), pic = usePic(item, { turn });
  const root = useRef<HTMLDivElement>(null), [box, setBox] = useState<Box>({ w: 0, h: 0 }), [own, setOwn] = useState<Box>(), [view, setView] = useState<View>(WHOLE), [bad, setBad] = useState(false);
  const drag = useRef<{ x: number; y: number; far: boolean }>();
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const look = () => setBox((was) => was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight });
    look();
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const fit = own ? fitScale(own, box) : 0, scale = scaleOf(view, fit), close = view.scale > 0;
  const by = (n: number, at?: { x: number; y: number }) => { if (own) setView((was) => zoomed(was, n, own, box, at)); };
  const at = (e: { clientX: number; clientY: number }) => { const b = root.current?.getBoundingClientRect(); return b ? { x: e.clientX - b.left, y: e.clientY - b.top } : undefined; };
  const flip = (e?: MouseEvent) => { if (close) setView(WHOLE); else if (own && fit) by(closer(fit) / fit, e ? at(e) : undefined); };
  useImperativeHandle(hand, () => ({
    key(e) {
      if (!own) return false;
      const way = ({ ArrowLeft: [MOVE, 0], ArrowRight: [-MOVE, 0], ArrowUp: [0, MOVE], ArrowDown: [0, -MOVE] } as Record<string, [number, number]>)[e.key];
      if (way && close && e.shiftKey) setView((was) => moved(was, way[0], way[1], own, box));
      else if (e.key === "+" || e.key === "=") by(STEP); else if (e.key === "-" || e.key === "_") by(1 / STEP);
      else if (e.key === "0") setView(WHOLE); else if (e.key === "1") by(1 / (scale || 1));
      else return false;
      return true;
    },
  }), [own, box, close, scale]);
  // Heard without waiting (not passive), so a pinch makes the picture larger and not all of Files.
  const now = useRef({ by, close, own, box });
  now.current = { by, close, own, box };
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const { by, close, own, box } = now.current;
      if (!own) return;
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); by(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.012), at(e)); }
      else if (close) { e.preventDefault(); setView((was) => moved(was, -e.deltaX, -e.deltaY, own, box)); }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const spot = own && fit ? placed(view, own, box) : undefined;
  const failed = pic.kind === "failed" || bad;
  return <div ref={root} class={`look-pic${close ? " close" : ""}`}>
    {failed ? <EmptyPanel fill icon="image" title={item.size > MAX_PICTURE_BYTES ? "Too large to show" : "This picture can't be shown"} body={pic.kind === "failed" ? pic.message : "The file may be damaged, or in a format Mini can't draw."} announce
      action={pic.kind === "failed" && pic.retry ? { label: "Try again", icon: "refresh", onClick: () => setTurn(turn + 1) } : undefined} />
      : pic.kind === "waiting" ? <span class="look-wait"><Spinner size={18} label={`Reading ${name}`} /></span>
      // biome-ignore lint/a11y/useKeyWithClickEvents: the keys + and - and the buttons under it do the same (QuickLook)
      : <img src={pic.url} alt={name} draggable={false} data-in={spot ? "" : undefined} style={spot ? { left: `${spot.left}px`, top: `${spot.top}px`, width: `${spot.w}px`, height: `${spot.h}px` } : undefined}
        onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; setOwn(pic.measured && w && h ? { w, h } : { w: Math.max(w, 1) * 4, h: Math.max(h, 1) * 4 }); }} onError={() => setBad(true)}
        onPointerDown={(e) => { if (e.button || !close) return; drag.current = { x: e.clientX, y: e.clientY, far: false }; e.currentTarget.setPointerCapture?.(e.pointerId); }}
        onPointerMove={(e) => {
          const from = drag.current;
          if (!from || !own) return;
          const dx = e.clientX - from.x, dy = e.clientY - from.y;
          if (!from.far && Math.hypot(dx, dy) < 4) return;
          drag.current = { x: e.clientX, y: e.clientY, far: true };
          setView((was) => moved(was, dx, dy, own, box));
        }}
        onPointerCancel={() => { drag.current = undefined; }}
        onClick={(e) => { const far = drag.current?.far; drag.current = undefined; if (!far && e.detail < 2) flip(e); }} />}
    {own && !failed && <fieldset class="look-zoom" aria-label="Zoom">
      <IconButton icon="minus" label="Smaller" shortcut="-" disabled={!close} onClick={() => by(1 / STEP)} />
      <button type="button" class="look-percent" aria-label={`${pic.kind === "ready" && pic.measured ? `${Math.round(scale * 100)}%. ` : ""}${close ? "Show the whole picture" : "Look closer"}`} title={close ? "Whole picture (0)" : "Look closer"} onClick={() => flip()}>{pic.kind === "ready" && pic.measured ? `${Math.round(scale * 100)}%` : close ? "Close" : "Whole"}</button>
      <IconButton icon="plus" label="Larger" shortcut="+" disabled={scale >= 7.99} onClick={() => by(STEP)} />
    </fieldset>}
  </div>;
}
