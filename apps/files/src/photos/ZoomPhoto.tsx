// Go through photos (Labs): one photo in a box, whole or at its real size. Several of them given one `view` move as one, so the same
// corner of each can be compared.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, Spinner } from "@mini/kit";
import type { Photo } from "./photo";
import type { Pictures } from "./pictures";
import { useLarge } from "./useLarge";

/** Where a photo is looked at closely: the point in the middle of the box, 0 to 1 across and down the photo. */
export interface View { close: boolean; x: number; y: number }
export const WHOLE: View = { close: false, x: 0.5, y: 0.5 };
const within = (at: number, full: number, box: number) => full <= box ? 0.5 : Math.min(1 - box / 2 / full, Math.max(box / 2 / full, at));
/** The view after moving `dx`, `dy` pixels over a photo drawn at `w` by `h`. Kept inside the photo. */
export const moved = (view: View, dx: number, dy: number, w: number, h: number, box: { w: number; h: number }): View => ({ ...view, x: within(within(view.x, w, box.w) - dx / w, w, box.w), y: within(within(view.y, h, box.h) - dy / h, h, box.h) });

/** How large a photo is drawn when it is looked at closely: dot for dot. In a small place beside others that would be a cheek and no face, so there it stops earlier. */
export const closeScale = (fit: number, dense: number, small = false): number => Math.max(fit * 2, small ? Math.min(1 / dense, fit * 4.5) : 1 / dense);

export function ZoomPhoto({ photo, pictures, name, view, onView, onPoint, side, small, facts, press }: {
  photo: Photo; pictures: Pictures; name: string; view: View; onView: (view: View) => void; onPoint?: (at: { x: number; y: number }) => void;
  /** Draw it at no more than this when it is looked at closely; without it, the file itself. */ side?: number;
  /** One of several: a small version is enough until it is looked at closely. */ small?: boolean;
  facts: (photo: Photo) => { w?: number; h?: number } | undefined;
  /** What a press that did not move does, when it is not "look closer". */ press?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 0, h: 0 }), drag = useRef<{ x: number; y: number; far: boolean }>();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => setSize((was) => was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight });
    look();
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const { shown, sharp, failed } = useLarge(photo, pictures, side, view.close || !small, Math.max(size.w, size.h));
  const known = facts(photo), pw = shown?.w || known?.w || 0, ph = shown?.h || known?.h || 0;
  if (failed && !shown) return <div ref={box} class="ph-zoom"><p class="ph-cant"><Icon name="image" size={20} /><strong>{photo.name}</strong><span>{failed.message}</span></p></div>;
  const dense = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const fit = pw && ph && size.w ? Math.min(size.w / pw, size.h / ph, 1 / dense) : 0, scale = view.close ? closeScale(fit, dense, small) : fit;
  const w = pw * scale, h = ph * scale;
  const x = view.close ? size.w / 2 - within(view.x, w, size.w) * w : (size.w - w) / 2, y = view.close ? size.h / 2 - within(view.y, h, size.h) * h : (size.h - h) / 2;
  const at = (e: { clientX: number; clientY: number }) => {
    const b = box.current?.getBoundingClientRect();
    return b && w && h ? { x: Math.min(1, Math.max(0, (e.clientX - b.left - x) / w)), y: Math.min(1, Math.max(0, (e.clientY - b.top - y) / h)) } : { x: 0.5, y: 0.5 };
  };
  // biome-ignore lint/a11y/useKeyWithClickEvents: the keys belong to the whole view (PhotosView): Space looks closer, and each shot has its own button
  // biome-ignore lint/a11y/noStaticElementInteractions: as above; this is the pointer's way to the same
  return <div ref={box} class={`ph-zoom${view.close ? " close" : ""}${press ? " pickable" : ""}`}
    onPointerDown={(e) => { if (e.button || !view.close) return; drag.current = { x: e.clientX, y: e.clientY, far: false }; e.currentTarget.setPointerCapture?.(e.pointerId); }}
    onPointerMove={(e) => {
      const from = drag.current;
      if (!from) { if (!view.close) onPoint?.(at(e)); return; }
      const dx = e.clientX - from.x, dy = e.clientY - from.y;
      if (!from.far && Math.hypot(dx, dy) < 4) return;
      drag.current = { x: e.clientX, y: e.clientY, far: true };
      onView(moved(view, dx, dy, w, h, size));
    }}
    onPointerUp={() => { if (!drag.current?.far) drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }}
    onWheel={(e) => { if (!view.close || e.ctrlKey) return; e.preventDefault(); onView(moved(view, -e.deltaX, -e.deltaY, w, h, size)); }}
    onClick={(e) => {
      if (drag.current?.far) { drag.current = undefined; return; }
      drag.current = undefined;
      if (press) press(); else onView(view.close ? { ...view, close: false } : { close: true, ...at(e) });
    }}>
    {shown && fit > 0 && <img class="ph-whole" src={shown.url} alt={name} draggable={false} data-sharp={sharp ? "" : undefined} style={{ width: `${w}px`, height: `${h}px`, transform: `translate(${Math.round(x)}px, ${Math.round(y)}px)` }} />}
    {!shown && <span class="ph-wait"><Spinner /></span>}
  </div>;
}
