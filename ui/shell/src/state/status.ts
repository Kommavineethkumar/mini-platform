// Top-bar status items (CONTRACT § 5, "Top-bar status items"): one small item per app, set with `notify/status`
// and delivered as the host event `status {appId, item | null}`. At most 4 show, most recent first; the rest go
// behind an overflow menu. Items of an app that is stopped, turned off or removed go away. Model: statusModel.ts.
import { computed, signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { appById, eventTaps } from "./store";
import { applyStatus, splitStatus, type ShownStatus } from "./statusModel";

export * from "./statusModel";
export const statusItems = signal<Record<string, ShownStatus>>({});
export const statusView = computed(() => splitStatus(statusItems.value, (id) => !!appById.value.get(id)?.enabled));

let wired = false;
export function wireStatus() {
  if (wired) return;
  wired = true;
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type === "status") statusItems.value = applyStatus(statusItems.value, ev);
    else if (ev.type === "apps.changed" && typeof ev.appId === "string" && ["stopped", "disabled", "uninstalled"].includes(String(ev.change))) {
      statusItems.value = applyStatus(statusItems.value, { appId: ev.appId, item: null });
    }
  });
}
