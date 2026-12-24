// Mark up a page (Labs, `labsMarkup`): a whole-page picture for engines that only picture what shows (WebKit on macOS). The page is scrolled a
// screen at a time and the pictures are put together. What stays in place while a page scrolls (a bar at its top) would be in every one, so
// it is hidden in all but the first. The page is always put back: its scroll place and everything hidden. Pure: the scripts and the plan.
export const MAX_STITCH = 16_000;

/** Go to `y` with bars hidden (`first`: only those stuck to the bottom), and say where the page really is. */
export function stepScript(y: number, first: boolean): string {
  return `(() => {
  const K = Symbol.for("mini.wholepage"), S = (window[K] ||= { y: scrollY, x: scrollX, hid: [] });
  for (const [e, v, p] of S.hid) e.style.setProperty("visibility", v, p);
  S.hid = [];
  scrollTo({ left: S.x, top: ${Math.max(0, Math.round(y))}, behavior: "instant" });
  for (const e of document.querySelectorAll("body *")) {
    const st = getComputedStyle(e);
    if (st.position !== "fixed" && st.position !== "sticky") continue;
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight) continue;
    const top = Math.abs(r.top - parseFloat(st.top)) < 2, low = Math.abs(innerHeight - r.bottom - parseFloat(st.bottom)) < 2;
    if (${first ? `(r.top + r.height / 2 > innerHeight / 2) && (st.position === "fixed" || low)` : `st.position === "fixed" || top || low`}) {
      S.hid.push([e, e.style.getPropertyValue("visibility"), e.style.getPropertyPriority("visibility")]);
      e.style.setProperty("visibility", "hidden", "important");
    }
  }
  return JSON.stringify({ y: scrollY, vw: innerWidth, vh: innerHeight, dw: Math.max(document.documentElement.scrollWidth, innerWidth), dh: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0) });
})()`;
}
/** Put the page back as it was. */
export const BACK_SCRIPT = `(() => {
  const K = Symbol.for("mini.wholepage"), S = window[K];
  if (!S) return true;
  for (const [e, v, p] of S.hid) { if (v) e.style.setProperty("visibility", v, p); else e.style.removeProperty("visibility"); }
  scrollTo({ left: S.x, top: S.y, behavior: "instant" });
  delete window[K];
  return true;
})()`;

export interface Step { y: number; vw: number; vh: number; dw: number; dh: number }
export function readStep(raw: unknown): Step | null {
  try {
    const v = (typeof raw === "string" ? JSON.parse(raw) : raw) as Step;
    return v && [v.y, v.vw, v.vh, v.dw, v.dh].every((n) => typeof n === "number" && Number.isFinite(n)) && v.vh > 0 && v.vw > 0 ? v : null;
  } catch { return null; }
}
/** Where to scroll for each picture, the first at the top. */
export function stops(dh: number, vh: number): number[] {
  const tall = Math.min(dh, MAX_STITCH), out = [0];
  for (let y = vh; y < tall - 1; y += vh) out.push(Math.min(y, Math.max(0, dh - vh)));
  return [...new Set(out)];
}
