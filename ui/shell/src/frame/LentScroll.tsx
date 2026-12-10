// Passing paper (Labs, `labs.paper`): reading a pane lent view only. Its frame and body take no input (state/paneLocks.ts), so
// without this the holder could not even scroll a long note. `LentScroll` lies over the pane's body and turns the wheel, the
// scroll keys (arrows, Page Up and Page Down, Space, Home, End) and a touch drag into scrolling only (frame/paperScroll.ts):
// nothing is clicked, typed or selected, and the owner's pane does not move. An app that cannot be scrolled this way (an older
// SDK) gets one notice that says so. Drawn only while the lab is on and the pane is locked; "Can edit" lends take input anyway.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { labPaper } from "../state/labs";
import { CORE, type ViewItem } from "../state/layout";
import { lockedPanes } from "../state/paneLocks";
import { itemTitle, toast } from "../state/store";
import { keyDelta, scrollApp, scrollCore, wheelDelta, type ScrollResult } from "./paperScroll";
import { holderScrolled } from "./paperFollow";

/** Panes this session already said cannot be scrolled, so the notice shows once. */
const told = new Set<string>();

export function LentScroll({ item }: { item: ViewItem }) {
  if (!labPaper.value || !lockedPanes.value.has(item.id)) return null;
  return <ScrollShield item={item} />;
}

type Box = { top: number; left: number; width: number; height: number };

function ScrollShield({ item }: { item: ViewItem }) {
  const ref = useRef<HTMLElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  // One scroll in flight at a time; what arrives meanwhile adds up and goes next.
  const pump = useRef({ dx: 0, dy: 0, cx: 0, cy: 0, busy: false, cannot: false, gone: false });
  const latest = useRef(item);
  latest.current = item;

  const body = (): HTMLElement | null => ref.current?.parentElement?.querySelector<HTMLElement>(":scope > .pbody") ?? null;

  // Lie exactly over the body, which moves when the header or the band changes height.
  useLayoutEffect(() => {
    const b = body();
    if (!b) return;
    const place = () => setBox({ top: b.offsetTop, left: b.offsetLeft, width: b.offsetWidth, height: b.offsetHeight });
    place();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(place);
    ro.observe(b);
    if (b.parentElement) ro.observe(b.parentElement);
    return () => ro.disconnect();
  }, []);

  const run = async () => {
    const p = pump.current;
    while (!p.busy && !p.gone && !p.cannot && (p.dx !== 0 || p.dy !== 0)) {
      const { dx, dy, cx, cy } = p;
      p.dx = 0; p.dy = 0;
      const it = latest.current;
      const b = body();
      if (!b) return;
      let result: ScrollResult;
      if (it.appId === CORE) result = scrollCore(b, cx, cy, dx, dy);
      else {
        const slot = [...b.querySelectorAll<HTMLElement>("[data-frame-slot]")].find((el) => el.dataset.frameSlot === it.id);
        const view = (slot ?? b).getBoundingClientRect();
        p.busy = true;
        try { result = await scrollApp(it.id, it.appId, cx - view.left, cy - view.top, dx, dy); } finally { p.busy = false; }
      }
      // The lend ended, or the lab was turned off, while the app was answering: say nothing about a pane that is no longer lent.
      if (p.gone) return;
      if (result === "cannot") {
        p.cannot = true;
        if (!told.has(it.id)) {
          told.add(it.id);
          toast(`${itemTitle(it).app} can't be scrolled while it's lent view only. Ask its owner for "Can edit" to read further.`, { icon: "users" });
        }
      }
    }
  };
  useEffect(() => () => { pump.current.gone = true; }, []);

  const add = (dx: number, dy: number, cx: number, cy: number) => {
    // The holder's own scrolling wins over following the owner's (frame/paperFollow.ts).
    if (dx !== 0 || dy !== 0) holderScrolled(latest.current.id);
    const p = pump.current;
    p.dx += dx; p.dy += dy; p.cx = cx; p.cy = cy;
    void run();
  };
  const centre = () => {
    const el = ref.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, h: r.height };
  };

  // The wheel needs a listener that may cancel, so the shell behind does not scroll instead.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { dx, dy } = wheelDelta(e, el.clientHeight || 400);
      if (dx || dy) add(dx, dy, e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const c = centre();
    if (!c) return;
    const d = keyDelta(e, c.h || 400);
    if (!d) return;
    e.preventDefault();
    add(d.dx, d.dy, c.cx, c.cy);
  };

  // A touch or pen drag scrolls the other way the finger moves; a mouse press does nothing here.
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse") return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* not capturable here */ }
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    add(d.x - e.clientX, d.y - e.clientY, e.clientX, e.clientY);
    d.x = e.clientX; d.y = e.clientY;
  };
  const endDrag = (e: PointerEvent) => { if (drag.current?.id === e.pointerId) drag.current = null; };

  const name = itemTitle(item).app;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: the lent view is a scrollable region that only the arrow, Page Up and Page Down keys move, so it must take focus for a keyboard user to scroll it (no interactive role fits a plain scroll view)
    <section ref={ref} class="pp-scroll" data-pp-scroll="" tabIndex={0}
      aria-label={`${name}, lent view only. Scroll with the arrow keys, Page Up and Page Down.`}
      style={box ? { top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` } : { display: "none" }}
      onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} />
  );
}
