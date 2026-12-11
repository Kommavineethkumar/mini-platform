import type { ComponentChildren, JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { BTN, GAP } from "@mini/types/toolbar";
import type { ViewItem } from "../../state/layout";
import { hostedBands, wireToolbar, type BandView } from "../../state/toolbar";
import { BandLeft, BandRight, useBandFit, type BandFit, type BandVariant } from "../BrowserBand";

/** Shares of its own width the field gives the left group (navigation and address) and the right group (page items, tabs, more). */
const LEFT_SHARE = 0.6;
const RIGHT_SHARE = 0.4;

/** The room the band's fit sets aside for back, (forward,) reload and the gap before the pill; see `fitBand`. */
/**
 * A pane narrower than this has no room for forward and reload beside the address and the right-hand buttons: with `collapseBelow` set
 * to it a frame moves them into More. Measured in Tint: a 424px pane's strip is 22px too wide at rest with both in it, and fits at 464.
 */
export const NAV_COLLAPSE_BELOW = 460;

const navRoom = (tier: BandView["tier"]) => (tier === "full" ? 3 * BTN + 2 * GAP : 2 * BTN + GAP) + 8;

/**
 * Draws BandLeft and BandRight for one pane inside its own box; measures room from that box with a ResizeObserver. Renders
 * `fallback` when the pane has no hosted band. `variant` "bare" drops the address pill's own box (default "filled", the band's
 * look), for a frame that draws its field as a line.
 *
 * `nav`: when given, back, forward and reload draw in a box of their own with this class, a sibling before the field's box, so the
 * frame can place them apart from the address; they always show forward, as the box is the frame's to size. Default: one box, as
 * the band draws it. `tabChip`: false drops the band's tab chip, for a frame that lists the tabs itself (default: the band decides).
 * `collapseBelow`: with `nav` given, a pane narrower than this many px drops Forward and Reload from the navigation box and lists them in More
 * (default 0: never; a frame opts in with `NAV_COLLAPSE_BELOW`). `keepItems`: true fits the page items (the star and the like) by the room
 * the field's own box has, as the band does at its "full" width tier, not by the window's tier: under 1000 px the band folds them all
 * into "More" to leave the island its room (BRW-04), which a frame that draws its own field does not need (default false: the band's own fit).
 * `between`: with `nav` given, the frame's own controls drawn between the navigation box and the field's box, so DOM and Tab order
 * run navigation, frame controls, address (default: nothing).
 * `items`: when given, the page items (the star and the like) draw in a box of their own with this class (and `frame-items`), a sibling
 * right after the field's box, so the address alone is the field's box and the frame can centre it; `itemsEnd` is the frame's own controls
 * drawn after the page items inside that box (default: nothing). Default: the page items draw inside the field's box.
 */
export function FrameField({ item, fallback, class: cls, variant = "filled", nav, between, items, itemsEnd, tabChip = true, keepItems = false, collapseBelow = 0 }: {
  item: ViewItem; fallback?: ComponentChildren; class?: string; variant?: BandVariant; nav?: string; between?: ComponentChildren;
  items?: string; itemsEnd?: ComponentChildren; tabChip?: boolean; keepItems?: boolean; collapseBelow?: number;
}): JSX.Element {
  // The toolbar's messages are wired by Classic's TopBand; a window that starts in a theme frame never mounts it, so the
  // field wires them itself (once per window) or no view would ever be hosted here.
  useLayoutEffect(() => { wireToolbar(); }, []);
  const hostedView = hostedBands.value.get(item.id) ?? null;
  const view = hostedView && !tabChip && hostedView.tabChip ? { ...hostedView, tabChip: false } : hostedView;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [paneW, setPaneW] = useState(Infinity);
  const hosted = !!view;
  const split = nav !== undefined;

  // `split` is a dependency: with the navigation given or dropped the field's box is a new element, which the observer must follow.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !hosted) return;
    const pane = el.closest<HTMLElement>(".pane");
    const measure = () => { setWidth(Math.floor(el.getBoundingClientRect().width)); const pw = pane ? Math.floor(pane.getBoundingClientRect().width) : 0; setPaneW(pw > 0 ? pw : Infinity); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (pane) ro.observe(pane);
    return () => ro.disconnect();
  }, [hosted, split]);

  // With the navigation in its own box, the field's box holds only the address and the page items: the pill gets the left share.
  const extra = nav !== undefined && view ? navRoom(view.tier) : 0;
  const measured = useBandFit(view, { left: Math.floor(width * LEFT_SHARE) + extra, right: Math.floor(width * RIGHT_SHARE) }, keepItems ? "full" : undefined);
  const collapsed = nav !== undefined && collapseBelow > 0 && paneW < collapseBelow;
  const fit: BandFit | null = measured && nav !== undefined ? { ...measured, forward: !collapsed, reload: !collapsed } : measured;

  if (!view) return <>{fallback}</>;
  const field = cls ? `frame-field ${cls}` : "frame-field";
  const apart = items !== undefined;
  const right = <BandRight view={view} fit={fit} hidden={false} pane={null} />;
  const itemsBox = apart ? <div class={`frame-items ${items}`} data-testid="frame-items">{right}{itemsEnd}</div> : null;
  if (nav === undefined) {
    return (
      <>
        <div ref={box} class={field} data-testid="frame-field">
          <BandLeft view={view} fit={fit} hidden={false} variant={variant} />
          {!apart && right}
        </div>
        {itemsBox}
      </>
    );
  }
  return (
    <>
      <div class={nav} data-testid="frame-nav">
        <BandLeft view={view} fit={fit} hidden={false} variant={variant} part="nav" />
      </div>
      {between}
      <div ref={box} class={field} data-testid="frame-field">
        <BandLeft view={view} fit={fit} hidden={false} variant={variant} part="address" />
        {!apart && right}
      </div>
      {itemsBox}
    </>
  );
}
