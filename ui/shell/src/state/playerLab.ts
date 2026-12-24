// Whether Controls for what's playing (Labs, the Browser's `labsPlayer`) is on, for the shell. Like state/stainLab.ts it asks the
// host only once it could matter, here when a Browser tab makes a sound, and follows the Browser's settings from then on. All of the
// player loads with the first "on" (frame/player/store.ts).
import { computed, effect, signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { BROWSER_APP, labById, labOn, readLab } from "./labs";
import { sidebarEntries } from "./sidebar";
import { eventTaps } from "./store";

export const playerOn = signal(false);
/** A Browser tab sounds, as its row's mark says. */
export const tabSounds = computed(() => sidebarEntries.value.some((e) => e.appId === BROWSER_APP && e.state?.audible === true));

let undo: (() => void) | null = null;
/** Idempotent. Main window only. */
export function wirePlayerLab(): void {
  if (undo) return;
  let seq = 0, asked = false;
  const pull = () => {
    const lab = labById("player");
    if (!lab) return;
    const mine = ++seq;
    readLab(lab).then((v) => { if (mine === seq) playerOn.value = v; }, () => { asked = false; });
  };
  const tap = (ev: MiniEvent) => {
    if (!asked || ev.type !== "app.settings" || ev.appId !== BROWSER_APP) return;
    if (ev.settings && typeof ev.settings === "object") { seq++; playerOn.value = labOn((ev.settings as Record<string, unknown>).labsPlayer); } else pull();
  };
  eventTaps.add(tap);
  const offAsk = effect(() => { if (tabSounds.value && !asked) { asked = true; pull(); } });
  const offLoad = effect(() => { if (playerOn.value) void import("../frame/player/store").then((m) => m.startPlayer()).catch(() => {}); });
  undo = () => { offAsk(); offLoad(); eventTaps.delete(tap); };
}
export function resetPlayerLabForTest(): void { undo?.(); undo = null; playerOn.value = false; }
