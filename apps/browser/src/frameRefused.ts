// Flow SET-39, the live half (Labs, the Browser's own switch `labsFrameRefused`, off by default): which framed tab a site refused
// to be embedded in, so the page shows "This site does not allow embedding" with Open in a new tab instead of a blank frame. The
// rules are core/frameRefused.ts. Nothing is fetched or sent: the frame is only read for its own address after it loads, and with
// the switch off nothing is read or kept.
import { computed, effect, signal } from "@preact/signals";
import { frameRefused } from "./core/frameRefused";
import { settings } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsFrameRefused`, off by default). */
export const frameRefusedOn = computed(() => settings.value.labsFrameRefused === true);

/** Per tab: the address a site refused to be shown in a frame. Memory only. */
export const refusedFrames = signal<Readonly<Record<string, string>>>({});

// Re-enabling starts with new observations, not refusals retained while the Lab was off.
effect(() => {
  if (!frameRefusedOn.value && Object.keys(refusedFrames.peek()).length) refusedFrames.value = {};
});

/** In Mini's opaque sandbox, WebKit reports even a caught document probe as a blocked frame access. */
export function readFrameDocument(frame: HTMLIFrameElement | undefined): Document | null {
  if (!frame || window.origin === "null") return null;
  try { return frame.contentDocument; } catch { return null; }
}

/** After a frame loads: note or clear a refusal for that tab. `src` is what the frame was asked to show. */
export function noteFrameLoad(tabId: string, src: string | undefined, href: string | null): void {
  const cur = refusedFrames.value[tabId];
  if (!frameRefusedOn.value || !src) { if (cur !== undefined) forgetFrame(tabId); return; }
  // The Browser's own reload blanks the frame for a moment; that is not a refusal and keeps what was noted.
  if (src === "about:blank") return;
  if (frameRefused(src, href)) { if (cur !== src) refusedFrames.value = { ...refusedFrames.value, [tabId]: src }; }
  else if (cur !== undefined) forgetFrame(tabId);
}

/** The refused address of a tab, only while its frame is still asked for that address. */
export function refusedFor(tabId: string, src: string | undefined): string | undefined {
  const url = refusedFrames.value[tabId];
  return frameRefusedOn.value && url && url === src ? url : undefined;
}

export function forgetFrame(tabId: string): void {
  if (!(tabId in refusedFrames.value)) return;
  const { [tabId]: _gone, ...rest } = refusedFrames.value;
  refusedFrames.value = rest;
}

/** Open the page in a new tab of the browser Mini is shown in. */
export function openRefusedOutside(url: string): void {
  window.open(url, "_blank", "noopener");
}
