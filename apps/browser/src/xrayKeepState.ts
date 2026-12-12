// Labs: X-ray, keep on (browse.html#xray, "Keep on (for touch and switch control)"). The tabs whose outlines the person
// chose to keep showing after site information closes. In its own file so the panel and the address field's mark can
// read it without loading the page events in xrayKeep.ts. In memory only: never stored, gone when the tab closes, the
// Browser closes or the Labs switch goes off.
import { signal } from "@preact/signals";

/** Tab ids whose pages keep the X-ray outlines on, each set by the person's own press. */
export const xrayKept = signal<ReadonlySet<string>>(new Set());

/** Keep the outlines on in this tab, or stop. Only the person's press calls this with `on`. */
export function keepXray(tabId: string, on: boolean): void {
  const now = xrayKept.peek();
  if (now.has(tabId) === on) return;
  const next = new Set(now);
  if (on) next.add(tabId); else next.delete(tabId);
  xrayKept.value = next;
}
