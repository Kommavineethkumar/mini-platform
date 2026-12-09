import type { SeamCrossed } from "@mini/types/seam";
import { parseSeamCrossed } from "@mini/types/seam";

/**
 * Living seams (CONTRACT § 5, "Seam crossings"): tell the shell that something arrived in this app from outside it, so
 * it can draw the seam between the pane it came from and this one. Optional; nothing breaks without it.
 */
export interface SeamUi {
  /**
   * Call from your paste or drop handler when content arrives from outside the app: `mini.seam.crossed({ kind: "link" })`,
   * `mini.seam.crossed({ kind: "file", via: "drop" })`. Only the kind goes to the shell, never the content. At most one
   * call a second is sent (later ones in that second are dropped); the shell ignores it unless the Living seams lab is on.
   * Returns whether the message was sent.
   */
  crossed(c: SeamCrossed): boolean;
}

/** The fewest milliseconds between two messages a frame sends. The shell keeps the same limit. */
export const SEAM_CROSSED_INTERVAL_MS = 1000;

export function makeSeam(post: (payload: Record<string, unknown>) => void, now: () => number = Date.now): SeamUi {
  let last = -Infinity;
  return {
    crossed(c) {
      const m = parseSeamCrossed(c);
      if (!m) return false;
      const t = now();
      if (t - last < SEAM_CROSSED_INTERVAL_MS) return false;
      last = t;
      post(m.via === "paste" ? { kind: m.kind } : { kind: m.kind, via: m.via });
      return true;
    },
  };
}
