import type { ComponentChildren, JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ViewItem } from "../../state/layout";
import { hostedBands } from "../../state/toolbar";
import { BandLeft, BandRight, useBandFit, type BandVariant } from "../BrowserBand";

/** Shares of its own width the field gives the left group (navigation and address) and the right group (page items, tabs, more). */
const LEFT_SHARE = 0.6;
const RIGHT_SHARE = 0.4;

/**
 * Draws BandLeft and BandRight for one pane inside its own box; measures room from that box with a ResizeObserver. Renders
 * `fallback` when the pane has no hosted band. `variant` "bare" drops the address pill's own box (default "filled", the band's
 * look), for a frame that draws its field as a line.
 */
export function FrameField({ item, fallback, class: cls, variant = "filled" }: { item: ViewItem; fallback?: ComponentChildren; class?: string; variant?: BandVariant }): JSX.Element {
  const view = hostedBands.value.get(item.id) ?? null;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const hosted = !!view;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !hosted) return;
    const measure = () => setWidth(Math.floor(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hosted]);

  const fit = useBandFit(view, { left: Math.floor(width * LEFT_SHARE), right: Math.floor(width * RIGHT_SHARE) });

  if (!view) return <>{fallback}</>;
  return (
    <div ref={box} class={cls ? `frame-field ${cls}` : "frame-field"} data-testid="frame-field">
      <BandLeft view={view} fit={fit} hidden={false} variant={variant} />
      <BandRight view={view} fit={fit} hidden={false} pane={null} />
    </div>
  );
}
