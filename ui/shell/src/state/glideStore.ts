// Glide's live state (lab `labs.glide`, state/glide.ts has the pure part): the recent-first order of views, followed
// from focus while the lab is on, and a request to open Glide from the palette. Kept apart from frame/Glide.tsx so
// the command list can ask for Glide without loading the overlay.
import { effect, signal } from "@preact/signals";
import { labGlide } from "./labSignals";
import { focusedId } from "./store";
import { touchMru } from "./glide";

/** Views by when they were last focused, most recent first (ids only, this window only, never saved). */
export const glideMru = signal<string[]>([]);

/** Open Glide: `held` while a modifier is held (letting go lands), `step` the first move (1 next, -1 back). */
export interface GlideRequest { seq: number; held: boolean; step: number }
export const glideRequest = signal<GlideRequest | null>(null);
let seq = 0;

/** Ask for Glide (the palette's "Glide between apps"): opens with the next view chosen and stays until you land. */
export function requestGlide(step = 1, held = false): void {
  if (!labGlide.peek()) return; // nothing is queued with the lab off: a later switch-on must not replay it
  glideRequest.value = { seq: ++seq, held, step };
}

let stopMru: (() => void) | null = null;
/** Follow focus into the recent-first order while the lab is on. Idempotent. */
export function wireGlideMru(): void {
  if (stopMru) return;
  stopMru = effect(() => {
    if (!labGlide.value) return;
    const id = focusedId.value;
    if (id) glideMru.value = touchMru(glideMru.peek(), id);
  });
}

/** Test hook. */
export function resetGlideForTest(): void {
  stopMru?.();
  stopMru = null;
  glideMru.value = [];
  glideRequest.value = null;
  seq = 0;
}
