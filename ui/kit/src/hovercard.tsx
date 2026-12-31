// The card a sidebar row opens when the pointer rests on it or keyboard focus stays (hoverIntent.ts decides when). It is
// a sibling of the tooltip: drawn in the overlay root through `Portal`, never takes focus, never swaps a page for a picture,
// and is placed where no native page is drawn (the tooltip's obstacles). The caller owns what it says.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Portal } from "./components";
import { createHoverIntent, type HoverHow } from "./hoverIntent";
import { getTooltipObstacles } from "./tooltip";

export interface CardRect { x: number; y: number; w: number; h: number }

export const CARD_WIDTH = 224;
const GAP = 8;
const EDGE = 8;

const overlaps = (a: CardRect, b: CardRect): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Where a card of `size` goes beside `anchor`: below it (left edges together), above, right, left. The first place that is inside
 *  `view` and clear of every obstacle; null when there is none (the card is then not shown, the row's own title stays).
 *  `beside`: right and left are tried first, for a list whose next rows the card would cover. */
export function placeCard(anchor: CardRect, size: { w: number; h: number }, obstacles: readonly CardRect[], view: { w: number; h: number }, beside = false): { x: number; y: number } | null {
  const clampX = (x: number): number => Math.min(Math.max(x, EDGE), Math.max(EDGE, view.w - size.w - EDGE));
  const candidates = [
    { x: clampX(anchor.x), y: anchor.y + anchor.h + GAP },
    { x: clampX(anchor.x), y: anchor.y - size.h - GAP },
    { x: anchor.x + anchor.w + GAP, y: Math.min(Math.max(anchor.y, EDGE), Math.max(EDGE, view.h - size.h - EDGE)) },
    { x: anchor.x - size.w - GAP, y: Math.min(Math.max(anchor.y, EDGE), Math.max(EDGE, view.h - size.h - EDGE)) },
  ];
  for (const c of beside ? [...candidates.slice(2), ...candidates.slice(0, 2)] : candidates) {
    const box = { x: c.x, y: c.y, w: size.w, h: size.h };
    if (box.x < EDGE || box.y < EDGE || box.x + box.w > view.w - EDGE || box.y + box.h > view.h - EDGE) continue;
    if (overlaps(box, anchor)) continue;
    if (obstacles.some((o) => overlaps(box, o))) continue;
    return c;
  }
  return null;
}

// One hover-intent instance for the window: only one card is ever open, and a row that closes hands over to the next.
const subscribers = new Set<() => void>();
let openKey: string | null = null;
let openEl: HTMLElement | null = null;
// The row element each row key last entered. A card anchors to the element of the row that opened it, never to a row the pointer
// has merely reached on its way (that one may still be pending, or may be left before it opens).
const entered = new Map<string, HTMLElement>();
const intent = createHoverIntent(
  { setTimeout: (run, ms) => window.setTimeout(run, ms), clearTimeout: (h) => window.clearTimeout(h as number), now: () => Date.now() },
  (key) => {
    openKey = key;
    openEl = key === null ? null : (entered.get(key) ?? null);
    if (key === null) {
      const next = intent.pendingKey();
      for (const k of [...entered.keys()]) if (k !== next) entered.delete(k);
      if (next === null) wireDismiss(false);
    }
    for (const s of [...subscribers]) s();
  },
);

/** Close any open card and cancel a pending one (a click, a drag, a menu, Escape elsewhere). */
export const dismissHoverCard = (): void => intent.dismiss();

const DISMISS_ON = ["keydown", "pointerdown", "dragstart", "contextmenu", "wheel", "scroll", "blur", "resize"] as const;
let dismissWired = false;
// One function for add and remove: a fresh closure per call would make `removeEventListener` match nothing.
const dismissOnEvent = (e?: Event): void => {
  // A card with something to press or scroll in it (`live`) is not put away by the press itself.
  if (e && ["pointerdown", "wheel", "scroll"].includes(e.type) && e.target instanceof Element && e.target.closest(".mini-hovercard[data-live]")) return;
  intent.dismiss();
  wireDismiss(false);
};
function wireDismiss(on: boolean): void {
  if (on === dismissWired) return;
  dismissWired = on;
  for (const t of DISMISS_ON) (on ? window.addEventListener : window.removeEventListener).call(window, t, dismissOnEvent, true);
}

export interface HoverCardHandle {
  /** True while this row's card is open: draw `<HoverCard>` then. */
  open: boolean;
  anchor: HTMLElement | null;
  /** `aria-describedby` for the row while its card is open. */
  describedBy: string | undefined;
  props: {
    onPointerEnter: (e: PointerEvent) => void;
    onPointerLeave: () => void;
    onFocus: (e: FocusEvent) => void;
    onBlur: () => void;
  };
}

export function useHoverCard(opts: { id: string; disabled: boolean }): HoverCardHandle {
  const { id, disabled } = opts;
  const [, tick] = useState(0);
  const idRef = useRef(id);
  idRef.current = id;
  useEffect(() => {
    // Only this row's own open state matters to it: opening or closing one card must not redraw every row in the list.
    let was = openKey === idRef.current;
    const s = (): void => {
      const now = openKey === idRef.current;
      if (now === was) return;
      was = now;
      tick((n) => n + 1);
    };
    subscribers.add(s);
    return () => {
      subscribers.delete(s);
      entered.delete(idRef.current);
      if (openKey === idRef.current) intent.dismiss();
      else intent.leave(idRef.current);
    };
  }, []);
  useEffect(() => {
    if (disabled) {
      if (openKey === id) intent.dismiss();
      else intent.leave(id);
    }
  }, [disabled, id]);
  const enter = (el: HTMLElement, how: HoverHow): void => {
    if (disabled) return;
    entered.set(id, el);
    wireDismiss(true);
    intent.enter(id, how);
  };
  const open = !disabled && openKey === id;
  return {
    open,
    anchor: open ? openEl : null,
    describedBy: open ? `mini-hovercard-${id}` : undefined,
    props: {
      onPointerEnter: (e) => {
        if (e.pointerType === "touch") return;
        enter(e.currentTarget as HTMLElement, "pointer");
      },
      onPointerLeave: () => intent.leave(id),
      onFocus: (e) => {
        if ((e.currentTarget as HTMLElement).matches(":focus-visible")) enter(e.currentTarget as HTMLElement, "focus");
      },
      onBlur: () => intent.leave(id),
    },
  };
}

/** The card itself: read-only (no buttons, never takes focus) but it does take the pointer. A card below a row sits over the next rows,
 *  so a pointer on its way to the card would otherwise land on one of them and swap the card; while the pointer is on the card it
 *  stays open (`enterCard`), and it closes after the pointer leaves it. `id` must be the row's `describedBy`. It is placed after it
 *  is measured, and dropped when there is no clear place. `fits` changes when what the card holds has another size: it is then placed
 *  again, so a card that grew never runs off the window or under a page. `live`: it holds buttons for the pointer; what they do must also
 *  be in the row's own menu, because a card never takes the keyboard. `wide`: room for a part of a page; it may lie over
 *  native pages, so its owner must raise the shell above them (the shell's `occlude`). `beside`: at the row's end before under it. */
export function HoverCard({ anchor, id, fits, live, wide, beside, children }: { anchor: HTMLElement; id: string; fits?: string; live?: boolean; wide?: boolean; beside?: boolean; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const placed = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const a = anchor.getBoundingClientRect();
    // A wide card is raised over the pages by its owner, so they are not in its way.
    const obstacles = (wide ? [] : getTooltipObstacles()?.() ?? []).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height }));
    // The row's own buttons (Close, Snooze) stand after the part that opened the card: its end is where they end, never under the card.
    const end = beside ? Math.max(a.right, anchor.closest("[data-rest-scope]")?.getBoundingClientRect().right ?? 0) : a.right;
    const spot = placeCard({ x: a.x, y: a.y, w: end - a.x, h: a.height }, { w: el.offsetWidth || CARD_WIDTH, h: el.offsetHeight }, obstacles, { w: window.innerWidth, h: window.innerHeight }, beside);
    if (spot) setAt(spot);
    // A card in view that grew past every clear place stays where it is, moved up into the window: it never vanishes as it fills.
    else if (placed.current === anchor) setAt((was) => was && { x: was.x, y: Math.max(EDGE, Math.min(was.y, window.innerHeight - el.offsetHeight - EDGE)) });
    else intent.dismiss();
    if (spot) placed.current = anchor;
  }, [anchor, fits, wide, beside]);
  return (
    <Portal>
      <div
        ref={ref}
        id={id}
        role="tooltip"
        class="mini-hovercard"
        data-live={live ? "" : undefined}
        data-wide={wide ? "" : undefined}
        data-ready={at ? "1" : "0"}
        onPointerEnter={(e) => { if (e.pointerType !== "touch") intent.enterCard(); }}
        onPointerLeave={() => intent.leaveCard()}
        style={{ left: `${at?.x ?? 0}px`, top: `${at?.y ?? 0}px` }}
      >
        {children}
      </div>
    </Portal>
  );
}
