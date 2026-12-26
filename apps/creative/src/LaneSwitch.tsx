// A narrow window or a pane on a phone shows one lane at a time. A row of lane names with their counts (none for an
// empty lane) sits above it; pressing a name, or swiping the lane sideways with a finger, shows the next one.
//
// Wider windows keep all the lanes side by side and never see this row.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, motionLevel, peerHue, peerInitials, peerShape } from "@mini/kit";
import { LANE_ICON } from "./model";
import { freshLabel, type LaneLife, lifeWords } from "./laneLife";

/** The width at and under which lanes show one at a time (the same width styles.css stacks the session at). */
export const NARROW = "(max-width: 760px)";

/** How far a finger moves sideways before a swipe changes the lane, in CSS pixels. */
export const SWIPE_MIN = 48;

/** The lane one step away from `index`, kept within the lanes there are (no wrap: the ends stay ends). */
export function laneStep(index: number, count: number, step: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, index + step));
}

/**
 * Which way a finger's move changes the lane: 1 for the next lane, -1 for the one before, 0 for none. The move has to
 * go at least SWIPE_MIN sideways and be clearly more sideways than up or down, so scrolling a lane never switches it.
 * Moving the finger left shows the next lane (right in a right-to-left language).
 */
export function swipeStep(dx: number, dy: number, rtl = false): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  const next = rtl ? dx > 0 : dx < 0;
  return next ? 1 : -1;
}

/** Whether a media query matches now; follows it as the window or the devices change. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => {
    try { return typeof matchMedia === "function" && matchMedia(query).matches; } catch { return false; }
  });
  useEffect(() => {
    let mq: MediaQueryList | undefined;
    try { mq = typeof matchMedia === "function" ? matchMedia(query) : undefined; } catch { mq = undefined; }
    if (!mq) return;
    const change = () => setOn(mq.matches);
    change();
    mq.addEventListener?.("change", change);
    return () => mq.removeEventListener?.("change", change);
  }, [query]);
  return on;
}

/** Whether the window is narrow enough for one lane at a time; follows the window as it is resized. */
export function useNarrow(): boolean {
  return useMedia(NARROW);
}

/** A finger is the main pointer. */
export const COARSE = "(pointer: coarse)";
/** A mouse, a trackpad or a pen is there too (a touch laptop, a tablet with a keyboard and trackpad). */
export const ANY_FINE = "(any-pointer: fine)";

/**
 * Whether the only way to point is a finger. Dragging a card works with a mouse or a pen only (a browser on a phone
 * does not drag from touch, and a draggable card there turns a long press into a lift and blocks selecting its text),
 * so on such a device cards are not draggable and nothing speaks of dropping: the card's menu moves it.
 */
export function useTouchOnly(): boolean {
  const coarse = useMedia(COARSE);
  const fine = useMedia(ANY_FINE);
  return coarse && !fine;
}

/** Swiping across `el` with a finger: calls `onStep` with 1 or -1 once per swipe. Fields keep their own gestures. */
export function useSwipe(el: { current: HTMLElement | null }, on: boolean, onStep: (step: 1 | -1) => void): void {
  const step = useRef(onStep);
  step.current = onStep;
  useEffect(() => {
    const node = el.current;
    if (!on || !node) return;
    let start: { x: number; y: number } | null = null;
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      const field = (e.target as Element | null)?.closest?.("textarea, input, select, [contenteditable]");
      start = e.touches.length === 1 && t && !field ? { x: t.clientX, y: t.clientY } : null;
    };
    const up = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (!start || !t) return;
      // A card carried by a finger (Move cards by holding them, Labs) is not a swipe, wherever it is let go.
      if (node.hasAttribute("data-carrying")) { start = null; return; }
      const rtl = getComputedStyle(node).direction === "rtl";
      const s = swipeStep(t.clientX - start.x, t.clientY - start.y, rtl);
      start = null;
      if (s !== 0) step.current(s);
    };
    const cancel = () => { start = null; };
    node.addEventListener("touchstart", down, { passive: true });
    node.addEventListener("touchend", up, { passive: true });
    node.addEventListener("touchcancel", cancel, { passive: true });
    return () => {
      node.removeEventListener("touchstart", down);
      node.removeEventListener("touchend", up);
      node.removeEventListener("touchcancel", cancel);
    };
  }, [el, on]);
}

export interface LaneTab { /** Its own colour (laneItems.ts). */ color?: string; 
  id: string; title: string; count: number; panel: string;
  /** What is happening in this lane while it is out of sight (Life on the lane tabs, Labs; laneLife.ts). */
  life?: LaneLife;
}

/** Where the shown tab sits in the row, in CSS px from the row's edge: what the gliding indicator covers. */
export interface TabBox { x: number; y: number; w: number; h: number }

/** How far the row of tabs scrolls, in CSS px, to bring the shown tab to its middle; 0 where every tab is in sight already. */
export function tabScroll(tab: { left: number; width: number }, row: { left: number; width: number }, whole: number, view: number): number {
  return whole <= view + 1 ? 0 : Math.round(tab.left + tab.width / 2 - (row.left + row.width / 2));
}

/**
 * The lane names as tabs: each has the lane's own mark, its name and how many cards it holds; the one shown stands on a raised pill
 * in bold text, so it is not told by colour alone. When the names do not fit, the row scrolls sideways and the shown tab comes into sight. Arrow keys, Home and End move between them, as in any row of tabs.
 * The raised pill behind the shown tab glides to the next one (transform only, instant under reduced motion); it takes its
 * first place without moving, and until it is measured the shown tab draws its own pill.
 */
export function LaneSwitch({ lanes, active, onPick }: { lanes: LaneTab[]; active: number; onPick: (index: number) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<TabBox>();
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const node = row.current;
    if (!node) return;
    const measure = () => {
      const on = node.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (!on || on.offsetWidth === 0) { setBox(undefined); return; }
      const next = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
      setBox((b) => (b && b.x === next.x && b.y === next.y && b.w === next.w && b.h === next.h ? b : next));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [active, lanes.length]);
  // The shown tab comes into sight in a row longer than the pane, however it was chosen (a press, a swipe, a card moved there).
  const opened = useRef(true);
  useLayoutEffect(() => {
    const node = row.current, first = opened.current;
    opened.current = false;
    const on = node?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    // The row alone moves, never the page.
    const by = node && on ? tabScroll(on.getBoundingClientRect(), node.getBoundingClientRect(), node.scrollWidth, node.clientWidth) : 0;
    if (by !== 0) node?.scrollBy?.({ left: by, behavior: first || motionLevel() !== "full" ? "auto" : "smooth" });
  }, [active]);
  useEffect(() => { if (box && !ready) { const r = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(r); } }, [box, ready]);
  const pick = (i: number, focus: boolean) => {
    onPick(i);
    if (focus) row.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[i]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const rtl = row.current ? getComputedStyle(row.current).direction === "rtl" : false;
    const fwd = rtl ? "ArrowLeft" : "ArrowRight", back = rtl ? "ArrowRight" : "ArrowLeft";
    const to = e.key === fwd ? laneStep(active, lanes.length, 1) : e.key === back ? laneStep(active, lanes.length, -1)
      : e.key === "Home" ? 0 : e.key === "End" ? lanes.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    pick(to, true);
  };
  return (
    <div ref={row} class={`lane-switch${box ? " measured" : ""}${ready ? " ready" : ""}`} role="tablist" aria-label="Lanes" onKeyDown={onKeyDown}>
      {box && <span class="lane-thumb" aria-hidden="true" style={{ width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` }} />}
      {lanes.map((l, i) => {
        const on = i === active;
        return (
          <button
            key={l.id} type="button" role="tab" aria-selected={on} aria-controls={l.panel} tabIndex={on ? 0 : -1}
            class={on ? "on" : undefined} data-color={l.color} onClick={() => pick(i, false)}
          >
            <Icon name={LANE_ICON[l.id] ?? "list"} size={12} />
            <span class="lane-switch-name">{l.title}</span>
            {/* An empty lane shows no 0, as a lane's heading does on a wide window. */}
            {l.count > 0 && <span class="lane-switch-count">{l.count}<span class="sr-only">{l.count === 1 ? " card" : " cards"}</span></span>}
            {l.life && !on && <TabLife life={l.life} />}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Inside a hidden lane's tab: the faces of who is on a card there, and how many cards are new to you there. The faces
 * and the count are drawn for the eye; the tab's words say the same once (lifeWords).
 */
function TabLife({ life }: { life: LaneLife }) {
  return (
    <>
      {life.faces.length > 0 && (
        <span class="tab-faces" aria-hidden="true">
          {life.faces.map((f) => (
            <span key={f.id} class="tab-face" data-peer-hue={peerHue(f.hue)} title={f.name}>
              <span class="tab-face-glyph">{peerShape(f.hue)}</span>{peerInitials(f.name)}
            </span>
          ))}
          {life.more > 0 && <span class="tab-face tab-face-more">+{life.more}</span>}
        </span>
      )}
      {life.fresh > 0 && <span key={`n${life.fresh}`} class="tab-fresh" aria-hidden="true">+{freshLabel(life.fresh)}</span>}
      <span class="sr-only">{lifeWords(life)}</span>
    </>
  );
}
