// Labs: Ask from where it asked (browse.html#ask-where), the engine anchor. With the switch on, every page the engine draws in
// place is armed so its page layer remembers the control the person last pressed, and when (CONTRACT § 3.1.1 `anchor`): read in
// the page's isolated world from trusted presses only, so the page can neither see the listening nor fake a press, and nothing
// is kept but the element and the time. The permission card then asks the engine what asked (ui/Prompts.tsx). Each new
// document is armed again on load; off, every page is disarmed.
import { effect } from "@preact/signals";
import { pages } from "./pages";
import { settings } from "./state";
import { wv, type WebviewEvent } from "./webview";

let started = false;
let armed = false;

const pageIds = () => [...new Set(Object.values(pages.peek()).map((p) => p.wvId).filter((id): id is string => !!id))];
const send = (id: string, on: boolean) => { void wv.anchor(id, { arm: on }).catch(() => {}); };

function onPageEvent(e: WebviewEvent) {
  if (!armed) return;
  // Each new document starts unarmed; arming one twice is harmless.
  if (e.event !== "loaded" && !(e.event === "loading" && e.loading === false)) return;
  if (pageIds().includes(e.id)) send(e.id, true);
}

/** Arm or disarm the open pages as the Labs switch changes, and arm each page again as it loads. */
export function startAskArm(): void {
  if (started) return;
  started = true;
  wv.onEvent(onPageEvent);
  effect(() => {
    const on = settings.value.labsAskWhere === true;
    if (on === armed) return;
    armed = on;
    for (const id of pageIds()) send(id, on);
  });
}

/** Tests: start over. */
export function resetAskArmForTests(): void { started = false; armed = false; }
