// Glide's live state (lab `labs.glide`, state/glide.ts has the pure part): the recent-first order of views, followed
// from focus while the lab is on, and a request to open Glide from the palette or from an app frame that heard the
// chord. Kept apart from frame/Glide.tsx so the command list can ask for Glide without loading the overlay.
import { effect, signal } from "@preact/signals";
import type { GlideAct } from "@mini/types/shellKeys";
import { labGlide } from "./labSignals";
import { focusedId } from "./store";
import { touchMru } from "./glide";

/** Views by when they were last focused, most recent first (ids only, this window only, never saved). */
export const glideMru = signal<string[]>([]);

/** Open Glide, or move on when it is open: `held` while a modifier is held (letting go lands), `step` the move (1 next, -1 back). */
export interface GlideRequest { seq: number; held: boolean; step: number }
export const glideRequest = signal<GlideRequest | null>(null);
let seq = 0;

/** Ask for Glide (the palette's "Glide between apps"): opens with the next view chosen and stays until you land. */
export function requestGlide(step = 1, held = false): void {
  if (!labGlide.peek()) return; // nothing is queued with the lab off: a later switch-on must not replay it
  glideRequest.value = { seq: ++seq, held, step };
}

/** Counts each time a frame said Control was let go (0: never). Glide lands a held session on a new count. */
export const glideRelease = signal(0);

/**
 * The chord as an app frame heard it (`shell.glide`): keyboard focus in a frame keeps the key from the shell's own
 * listener, so the frame's SDK runtime forwards it. A Tab opens Glide held, or moves on when it is open; Control let go
 * in the frame (a quick tap ends before the shell has taken the keyboard) lands. Nothing happens with the lab off,
 * whatever a frame sends.
 */
export function glideFromFrame(act: GlideAct): void {
  if (!labGlide.peek()) return;
  if (act === "release") glideRelease.value = glideRelease.peek() + 1;
  else requestGlide(act === "back" ? -1 : 1, true);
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
  glideRelease.value = 0;
  seq = 0;
}
