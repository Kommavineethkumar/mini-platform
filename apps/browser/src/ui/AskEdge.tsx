// Labs, Ask from where it asked, round forty-eight: the pointer to an asking chip scrolled out of the Browser's own tab strip
// (core/askEdge.ts). It measures the strip while a background tab waits for the person's answer and draws a small pointer at the
// edge the chip is hidden past. A press only scrolls the strip to that chip and moves focus to it: it never activates the tab,
// answers nothing and changes no grant. With the switch off there is nothing waiting, so nothing is measured or drawn.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { Icon, reducedMotion } from "@mini/kit";
import { askEdges, edgesKey, revealDelta, type AskEdge as Edge, type ChipBox } from "../core/askEdge";

/** The pointer's width plus a little air, so a revealed chip is never left under it. */
const EDGE_PAD = 32;

type Edges = { left: Edge | null; right: Edge | null };
type VirtualAsks = { slots: ReadonlyMap<string, number>; width: number };
const NONE: Edges = { left: null, right: null };

const chipEls = (strip: HTMLElement): HTMLElement[] => [...strip.querySelectorAll<HTMLElement>("[data-tab-id]")];
/** The whole chip's place: its tab and the buttons beside it. */
const chipBox = (tab: HTMLElement) => (tab.closest(".br-chip") ?? tab).getBoundingClientRect();

function measure(strip: HTMLElement | null, lines: Readonly<Record<string, string>>, virtual?: VirtualAsks): Edges {
  if (!strip || Object.keys(lines).length === 0) return NONE;
  const v = strip.getBoundingClientRect();
  const chips: ChipBox[] = [];
  const measured = virtual ? new Set<string>() : undefined;
  for (const el of chipEls(strip)) {
    const id = el.dataset.tabId;
    if (!id || !Object.hasOwn(lines, id)) continue;
    const r = chipBox(el);
    chips.push({ id, left: r.left, right: r.right });
    measured?.add(id);
  }
  if (virtual && measured) {
    // The virtual gaps already use this slot width. Only fill in asking chips with no real box.
    const rtl = getComputedStyle(strip).direction === "rtl";
    for (const [id, index] of virtual.slots) {
      if (measured.has(id)) continue;
      const offset = index * virtual.width;
      const left = (rtl ? v.right - offset - virtual.width : v.left + offset) - strip.scrollLeft;
      chips.push({ id, left, right: left + virtual.width });
    }
  }
  return askEdges({ left: v.left, right: v.right }, chips, lines);
}

/**
 * The pointers for the strip at `ref`, for the chips in `lines` (only those whose mark the strip draws). Measured after every
 * render of the strip and on its scroll and resize, only while something waits.
 */
export function useAskEdges(ref: RefObject<HTMLElement>, lines: Readonly<Record<string, string>>, virtual?: VirtualAsks): Edges {
  const [edges, setEdges] = useState<Edges>(NONE);
  const keyRef = useRef("#");
  const input = useRef({ lines, virtual });
  input.current = { lines, virtual };
  const update = () => {
    const next = measure(ref.current, input.current.lines, input.current.virtual);
    const k = edgesKey(next);
    if (k === keyRef.current) return;
    keyRef.current = k;
    setEdges(next);
  };
  // After every render: a title, a new tab or a closed one moves the chips without a scroll or a resize.
  useLayoutEffect(update);
  const active = Object.keys(lines).length > 0;
  useEffect(() => {
    const strip = ref.current;
    if (!active || !strip) return;
    strip.addEventListener("scroll", update, { passive: true });
    globalThis.addEventListener?.("resize", update);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    ro?.observe(strip);
    return () => {
      strip.removeEventListener("scroll", update);
      globalThis.removeEventListener?.("resize", update);
      ro?.disconnect();
    };
  }, [active]);
  return edges;
}

/** Scroll the strip so the chip is wholly in view, then move focus to it without scrolling again. Activates nothing. */
export function revealChip(strip: HTMLElement, id: string): boolean {
  const el = chipEls(strip).find((c) => c.dataset.tabId === id);
  if (!el) return false;
  const v = strip.getBoundingClientRect();
  const r = chipBox(el);
  const dx = revealDelta({ left: v.left, right: v.right }, { left: r.left, right: r.right }, EDGE_PAD);
  if (dx !== 0) {
    if (typeof strip.scrollBy === "function") strip.scrollBy({ left: dx, behavior: reducedMotion() ? "auto" : "smooth" });
    else strip.scrollLeft += dx;
  }
  el.focus({ preventScroll: true });
  return true;
}

/**
 * The pointer itself: a small button that sits over one edge of the strip (sticky, so it stays at the edge while the strip
 * scrolls, and takes no room in the row). It names the asking tab, or how many ask on that side.
 */
export function AskEdgeButton({ edge, onReveal }: { edge: Edge; onReveal(id: string, from: HTMLButtonElement): void }) {
  const n = edge.ids.length;
  return (
    <span class={`br-strip-edge ${edge.side}`} data-ask-edge={edge.side}>
      <button type="button" aria-label={edge.label} title={edge.label} onClick={(e) => { e.stopPropagation(); onReveal(edge.reveal, e.currentTarget); }}>
        {edge.side === "left" && <Icon name="left" size={10} />}
        <span class="br-strip-edge-mark" aria-hidden="true"><Icon name="shield" size={10} /></span>
        {n > 1 && <span class="br-strip-edge-n" aria-hidden="true">{n}</span>}
        {edge.side === "right" && <Icon name="right" size={10} />}
      </button>
    </span>
  );
}
