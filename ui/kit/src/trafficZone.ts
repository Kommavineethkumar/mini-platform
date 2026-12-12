// macOS draws its window buttons over the window's top-left corner, and nothing interactive may sit under them. The shell
// says so on <html> (`data-traffic-room`, set while it keeps room for them: not on Windows or Linux, not in full screen)
// and publishes the size of that corner as --traffic-w / --traffic-h (styles.css). Anything the kit places by hand reads it here.

/** The attribute on <html> that says the window buttons are shown. */
export const TRAFFIC_ROOM_ATTR = "data-traffic-room";

/** The corner the window buttons need, or null when they are not shown. */
export function trafficZone(): { w: number; h: number } | null {
  if (typeof document === "undefined") return null;
  const root = document.documentElement;
  if (!root.hasAttribute(TRAFFIC_ROOM_ATTR)) return null;
  const css = getComputedStyle(root);
  const w = Number.parseFloat(css.getPropertyValue("--traffic-w"));
  const h = Number.parseFloat(css.getPropertyValue("--traffic-h"));
  return { w: w > 0 ? w : 80, h: h > 0 ? h : 40 };
}

/**
 * The lowest `top` a box at `left` and `width` may have: the margin, or just under the window buttons when the box's
 * horizontal span reaches into their corner. A box clear of the corner on the right keeps the margin.
 */
export function minTopBelowTraffic(left: number, width: number, margin = 8): number {
  const z = trafficZone();
  return z && left < z.w && left + width > 0 ? Math.max(margin, z.h + margin) : margin;
}
