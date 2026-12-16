// A hand-off from the store to the frame: "a session or layout just came back; say so once and put focus on the active
// pane" (accessibility finding F-9). The frame's <ResumeStrip> reacts to `restoreEvent`; the state layer never touches the DOM.
import { signal } from "@preact/signals";

export interface RestoreEvent { seq: number; announcement: string }
export const restoreEvent = signal<RestoreEvent | null>(null);
/** This window has left its launch scope; the strip must not come back on a return visit. */
export const launchRestoreRetired = signal(false);
let seq = 0;

export function noteRestore(announcement: string): void {
  restoreEvent.value = { seq: ++seq, announcement };
}

/** Retire only the launch presentation, not the historical fact that a session came back. */
export function retireLaunchRestore(): void {
  if (!restoreEvent.peek()) return;
  launchRestoreRetired.value = true;
  restoreEvent.value = null;
}
