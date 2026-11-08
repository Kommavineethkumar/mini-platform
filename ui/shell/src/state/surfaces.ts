// Surfaces in the shell (CONTRACT § 3.14, AK7): the list the host reports with the person's choices applied, kept fresh by the
// `surfaces.changed` and `apps.changed` host events. The pure parts are in surfacesModel.ts.
import { computed, signal } from "@preact/signals";
import type { AppSurfaces, MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { eventTaps } from "./store";
import { applyChange } from "./surfacesModel";

export * from "./surfacesModel";

export const surfaces = signal<AppSurfaces[]>([]);
export const surfacesLoaded = signal(false);
export const surfacesOf = (appId: string) => computed(() => surfaces.value.find((a) => a.appId === appId));

let seq = 0;
/** Ask the host. A host without surfaces (older) answers 404: the list stays empty. */
export async function loadSurfaces(): Promise<void> {
  const my = ++seq;
  try {
    const list = await api.surfaces();
    if (my === seq) surfaces.value = Array.isArray(list) ? list : [];
  } catch {
    if (my === seq) surfaces.value = [];
  } finally {
    if (my === seq) surfacesLoaded.value = true;
  }
}

/** The person's switch or placement. The list is updated from the host's answer, so the picker never lies about what is on. */
export async function setSurface(appId: string, surface: string, body: { on?: boolean; placement?: string }): Promise<void> {
  const next = await api.setSurface(appId, surface, body);
  surfaces.value = applyChange(surfaces.value, appId, next);
}

let wired = false;
export function wireSurfaces(): void {
  if (wired) return;
  wired = true;
  void loadSurfaces();
  let later: ReturnType<typeof setTimeout> | undefined;
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type !== "surfaces.changed" && ev.type !== "apps.changed" && ev.type !== "context.changed") return;
    // A burst (an app installed, several switches) is one look.
    clearTimeout(later);
    later = setTimeout(() => { void loadSurfaces(); }, 80);
  });
}
