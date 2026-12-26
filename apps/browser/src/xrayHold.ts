// Labs: X-ray, hold to see (browse.html#xray). With the switch on, every page the engine draws in place is armed so that
// holding Option (Alt) on it, with no other key, outlines what the page loads from other sites until the key is let go.
// The engine's page layer does the holding (CONTRACT § 3.1.1 `overlay` `xrayHold`): nothing goes back and forth while a
// key is held, the page sees no difference, and each new document is armed again on load. Off, every page is disarmed.
import { effect } from "@preact/signals";
import { pages } from "./pages";
import { settings } from "./state";
import { wv, type WebviewEvent } from "./webview";

let started = false;
let armed = false;

const pageIds = () => [...new Set(Object.values(pages.peek()).map((p) => p.wvId).filter((id): id is string => !!id))];
const send = (id: string, on: boolean) => { void wv.overlay(id, { xrayHold: on }).catch(() => {}); };

function onPageEvent(e: WebviewEvent) {
  if (!armed) return;
  // Each new document starts unarmed; arming one twice is harmless.
  if (e.event !== "loaded" && !(e.event === "loading" && e.loading === false)) return;
  if (pageIds().includes(e.id)) send(e.id, true);
}

/** Arm or disarm the open pages as the Labs switch changes, and arm each page again as it loads. */
export function startXrayHold(): void {
  if (started) return;
  started = true;
  wv.onEvent(onPageEvent);
  effect(() => {
    const on = settings.value.labsXray === true;
    // Pages that load later are armed by their load event; this covers the pages already open.
    if (on === armed) return;
    armed = on;
    for (const id of pageIds()) send(id, on);
  });
}

/** Tests: start over. */
export function resetXrayHoldForTests(): void { started = false; armed = false; }
