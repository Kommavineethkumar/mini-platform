import type { FsChange } from "@mini/sdk";
import { WORKSPACE } from "./policy";

/** Quiet time after the last change before the listing is read again: one save can raise several events, one agent turn many. */
export const FOLLOW_SETTLE_MS = 300;

export interface FollowFolder {
  /** Ask the host to report changes in this workspace folder (`""` is the root). Resolves with the function that ends the watch. */
  watch(hostPath: string, onChange: (changes: FsChange[]) => void): Promise<() => void>;
  /** Read the listing again. */
  refresh(): void;
  /** True while a listing is already being read; the refresh waits for it so it cannot overwrite a navigation that just started. */
  listing(): boolean;
}

/**
 * Keeps the folder on screen current while something else (the agent, a terminal) adds, changes and removes files in it.
 * Returns the function that stops following. A host that cannot watch is left to the person's own refresh.
 */
export function followFolder(folder: string, io: FollowFolder, settleMs = FOLLOW_SETTLE_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, stopped = false, off: (() => void) | null = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(settle, settleMs); };
  const settle = () => { if (stopped) return; if (io.listing()) later(); else io.refresh(); };
  (async () => io.watch(folder ? `${WORKSPACE}/${folder}` : WORKSPACE, later))().then(
    (stop) => { if (stopped) stop(); else off = stop; },
    () => {},
  );
  return () => { stopped = true; clearTimeout(timer); off?.(); off = null; };
}
