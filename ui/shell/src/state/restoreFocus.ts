// A hand-off from the store to the frame: "a session or layout just came back; say so once and put focus on the active
// pane" (accessibility finding F-9). The frame's <ResumeStrip> reacts to `restoreEvent`; the state layer never touches the DOM.
import { signal } from "@preact/signals";

export interface RestoreEvent { seq: number; announcement: string }
export const restoreEvent = signal<RestoreEvent | null>(null);
let seq = 0;

export function noteRestore(announcement: string): void {
  restoreEvent.value = { seq: ++seq, announcement };
}
