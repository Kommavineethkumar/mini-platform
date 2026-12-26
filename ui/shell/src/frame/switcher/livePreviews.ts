// The pictures on the switcher's cards are the apps themselves. Every app's frame lives in one layer and is only ever placed with a
// transform (frame/layer/FrameLayer.tsx), so while the switcher is up each frame is drawn small over its card and goes back when it
// closes. Nothing is loaded again, resized or told: a frame that waits hidden is only looked at. It takes no pointer and no keyboard.
import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { reducedMotion } from "@mini/kit";

/** The card's place for a frame: `data-live` names the view. */
export const LIVE = "data-live";
const TRAVEL_MS = 240;
const hostOf = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`.frame-layer > .fl-host[data-frame="${CSS.escape(id)}"]`);
/** Whether there is a frame to draw for this view. */
export const hasFrame = (id: string): boolean => !!hostOf(id)?.querySelector("iframe");

export interface Box { left: number; top: number; right: number; bottom: number }
/**
 * How a frame of `w` by `h` is drawn in `slot`, seen through `port` (the part of the list on screen): as wide as the slot, from its top,
 * and cut where the slot or the list ends. Null when none of it shows. `at` is where the layer begins. Pure.
 */
export function placeSmall(slot: Box, port: Box, w: number, h: number, radius: number, at: { x: number; y: number }): { transform: string; clip: string } | null {
  const sw = slot.right - slot.left, sh = slot.bottom - slot.top;
  if (sw < 2 || sh < 2 || w < 2 || h < 2) return null;
  // A tall, narrow frame (one side of a split) fills the card by its width; one that would not reach the bottom is drawn by its height.
  const k = Math.max(sw / w, sh / h), x = slot.left + (sw - w * k) / 2;
  const cut = { l: Math.max(slot.left, port.left), t: Math.max(slot.top, port.top), r: Math.min(slot.right, port.right), b: Math.min(slot.bottom, port.bottom) };
  if (cut.r - cut.l < 2 || cut.b - cut.t < 2) return null;
  const n = (v: number) => Math.round(v * 100) / 100;
  const inset = [cut.t - slot.top, x + w * k - cut.r, slot.top + h * k - cut.b, cut.l - x].map((v) => `${n(Math.max(0, v) / k)}px`).join(" ");
  return { transform: `translate(${n(x - at.x)}px, ${n(slot.top - at.y)}px) scale(${Math.round(k * 10000) / 10000})`, clip: `inset(${inset} round ${n(radius / k)}px)` };
}

/** Put a frame back: from its card to its place on the stage when it has one, else at once out of sight. */
function release(host: HTMLElement): void {
  const done = () => { for (const a of ["data-small", "data-small-in", "data-small-out"]) host.removeAttribute(a); for (const p of ["--small-t", "--small-c"]) host.style.removeProperty(p); };
  if (reducedMotion()) { done(); return; }
  host.setAttribute("data-small-out", "");
  // Two frames: the layer has placed what the press opened by then, so a frame that is on its way to the stage goes there.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (host.hasAttribute("data-hidden") || !host.isConnected) { done(); return; }
    host.removeAttribute("data-small");
    setTimeout(done, TRAVEL_MS + 40);
  }));
}

/** Draw the frames named in `root` over their places while it is mounted, and follow them as the list scrolls or changes. */
export function useLivePreviews(root: RefObject<HTMLElement>, list: RefObject<HTMLElement>): void {
  useLayoutEffect(() => {
    const drawn = new Map<string, { host: HTMLElement; sig: string }>();
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const layer = document.querySelector<HTMLElement>(".frame-layer")?.getBoundingClientRect(), port = list.current?.getBoundingClientRect();
      if (!layer || !port) return;
      const wanted = new Map<string, HTMLElement>();
      for (const el of root.current?.querySelectorAll<HTMLElement>(`[${LIVE}]`) ?? []) wanted.set(el.getAttribute(LIVE) as string, el);
      for (const [id, d] of drawn) if (!wanted.has(id)) { drawn.delete(id); d.host.removeAttribute("data-small"); }
      for (const [id, el] of wanted) {
        const host = drawn.get(id)?.host.isConnected ? drawn.get(id)?.host : hostOf(id);
        if (!host) continue;
        const at = placeSmall(el.getBoundingClientRect(), port, host.offsetWidth, host.offsetHeight, 8, { x: layer.left, y: layer.top });
        const sig = at ? `${at.transform}|${at.clip}` : "";
        const was = drawn.get(id);
        if (was?.sig === sig) continue;
        drawn.set(id, { host, sig });
        if (at) {
          host.style.setProperty("--small-t", at.transform);
          host.style.setProperty("--small-c", at.clip);
        }
        host.removeAttribute("data-small-out");
        // The one on the stage travels to its card; after that it follows the list without a delay.
        if (!was && at && !host.hasAttribute("data-hidden") && !reducedMotion()) { host.setAttribute("data-small-in", ""); setTimeout(() => host.removeAttribute("data-small-in"), TRAVEL_MS); }
        if (at) host.setAttribute("data-small", ""); else host.setAttribute("data-small", "off");
        el.setAttribute("data-drawn", "");
      }
    };
    draw();
    return () => { cancelAnimationFrame(raf); for (const { host } of drawn.values()) release(host); };
  }, []);
}
