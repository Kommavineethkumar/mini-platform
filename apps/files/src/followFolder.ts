import type { FsChange } from "@mini/sdk";
import { WORKSPACE } from "./policy";

/** Quiet time after the last change before the listing is read again: one save can raise several events, one agent turn many. */
export const FOLLOW_SETTLE_MS = 300;
/** A watch that could not start is tried once more after this long (the host may not have been ready yet). */
export const FOLLOW_RETRY_MS = 3000;

export interface FollowFolder {
  /** Ask the host to report changes in this workspace folder (`""` is the root). Resolves with the function that ends the watch. */
  watch(hostPath: string, onChange: (changes: FsChange[]) => void): Promise<() => void>;
  /** Read the listing again. */
  refresh(): void;
  /** Calls back when changes may have been missed: Mini started again, or could not be reached (`mini.onResync`). Returns what stops it. */
  missed?(cb: () => void): (() => void) | undefined;
  /** True while a listing is already being read; the refresh waits for it so it cannot overwrite a navigation that just started. */
  listing(): boolean;
}

/**
 * Keeps the folder on screen current while something else (the agent, a terminal) adds, changes and removes files in it.
 * Returns the function that stops following. A host that cannot watch is left to the person's own refresh.
 */
export function followFolder(folder: string, io: FollowFolder, settleMs = FOLLOW_SETTLE_MS, retryMs = FOLLOW_RETRY_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, retry: ReturnType<typeof setTimeout> | undefined, stopped = false, off: (() => void) | null = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(settle, settleMs); };
  const settle = () => { if (stopped) return; if (io.listing()) later(); else io.refresh(); };
  const start = (again: boolean) => {
    let failed = false;
    const changed = () => { if (!stopped && !failed) later(); };
    (async () => io.watch(folder ? `${WORKSPACE}/${folder}` : WORKSPACE, changed))().then(
      (stop) => {
        if (stopped) { stop(); return; }
        off = stop;
        // A recovered watch cannot report changes made before it was installed.
        if (!again) later();
      },
      () => {
        failed = true;
        clearTimeout(timer);
        if (again && !stopped) retry = setTimeout(() => start(false), retryMs);
      },
    );
  };
  start(true);
  const offMissed = io.missed?.(() => { if (!stopped) later(); });
  return () => { stopped = true; clearTimeout(timer); clearTimeout(retry); offMissed?.(); off?.(); off = null; };
}
