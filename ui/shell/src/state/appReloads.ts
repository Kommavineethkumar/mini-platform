// Reload of an open app view after `mini app dev` links the same folder again. The host announces it as
// `apps.changed {appId, change: "relinked"}`; every frame of that app counts the reloads it has seen and replaces its
// iframe when the count moves (AppFrame adds the count to its retry counter, which already keys the iframe).
// Other apps' frames, the layout and the panes' places are untouched.
import { signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { eventTaps } from "./store";
import { moltRelink } from "./moltShell";

/** How many times each app was relinked since this window opened. Only apps that were relinked appear. */
export const appReloads = signal<Readonly<Record<string, number>>>({});

/** Count one relink of `appId`. */
export function noteRelink(appId: string) {
  appReloads.value = { ...appReloads.value, [appId]: (appReloads.value[appId] ?? 0) + 1 };
}

let wired = false;
export function wireAppReloads() {
  if (wired) return;
  wired = true;
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type === "apps.changed" && ev.change === "relinked" && typeof ev.appId === "string" && ev.appId) {
      const appId = ev.appId;
      // Molt (labs.molt): the panes reload under the veil instead of going blank; with the lab off, at once.
      moltRelink(appId, () => noteRelink(appId));
    }
  });
}
