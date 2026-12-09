// Visible hands (Labs, agent.html#hands): where the agent's cursor is on each page and where it pointed before, kept by the
// Browser beside the engine's overlay (overlay.ts), plus the moment the person grabbed it. The rules are in core/hands.ts; the
// layer the person presses is ui/HandsLayer.tsx. With the Labs switch (`labsHands`) off nothing here is recorded or drawn.
import { computed, signal } from "@preact/signals";
import { emptyTrack, moveCursor, type HandsTarget, type HandsTrack } from "./core/hands";
import { settings } from "./state";
import type { Tab } from "./core/types";

/** The Browser app's own Labs switch (manifest setting `labsHands`, off by default). */
export const handsOn = computed(() => settings.value.labsHands === true);

/** The cursor and its trail per page (webview id). */
export const handsTracks = signal<Record<string, HandsTrack>>({});
/** When the person last grabbed the cursor, per tab id: the hint by the cursor shows for a moment after it. */
export const grabbedAt = signal<Record<string, number>>({});

/** overlay.ts pointed the cursor at a new target: record it (only with the switch on). */
export function noteTarget(wvId: string, target: HandsTarget | undefined): void {
  if (!handsOn.value || !target) return;
  const prev = handsTracks.value[wvId] ?? emptyTrack();
  handsTracks.value = { ...handsTracks.value, [wvId]: moveCursor(prev, target) };
}

/** The engine's layer went (cleared, idle, navigated, page closed): the Browser's cursor and trail go with it. */
export function clearHands(wvId: string): void {
  if (!(wvId in handsTracks.value)) return;
  const { [wvId]: _gone, ...rest } = handsTracks.value;
  handsTracks.value = rest;
}

/** Remember the grab for the hint. */
export function markGrabbed(tabId: string, at = Date.now()): void {
  grabbedAt.value = { ...grabbedAt.value, [tabId]: at };
}

export function forgetGrab(tabId: string): void {
  if (!(tabId in grabbedAt.value)) return;
  const { [tabId]: _gone, ...rest } = grabbedAt.value;
  grabbedAt.value = rest;
}

let grabHandler: ((tab: Tab) => Promise<boolean>) | undefined;
/** ui/HandsLayer.tsx hands over its grab (pause through the control bar's own Pause), so a press in a native page does the same. */
export function setGrabHandler(fn: (tab: Tab) => Promise<boolean>): void { grabHandler = fn; }
/** A press on the cursor of a page the engine draws in place (overlay.ts `onEngineGrab`): the same grab, or nothing before the layer loads. */
export const runGrab = (tab: Tab): Promise<boolean> => grabHandler ? grabHandler(tab) : Promise.resolve(false);
