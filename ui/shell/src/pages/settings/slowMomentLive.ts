// The one recorder behind Settings › Diagnostics › "Record a slow moment" (./slowMoment.ts holds the logic). It lives at module
// level, not in the row, so leaving Settings in the middle of a recording does not end it and coming back shows the countdown.
import { api } from "../../api/client";
import { frameOpens } from "../../state/frameTiming";
import { liveFrames } from "../../state/liveFrames";
import { mini } from "../../state/mini";
import { status } from "../../state/store";
import { engineFamily } from "./diagnosticsReport";
import { heapBytes } from "./DiagnosticsSummary";
import { createRecorder, snapshotOutcome } from "./slowMoment";

export const SNAPSHOT_ACTION = "sysmon.snapshot.v1";

/** Hands a text file to the person's downloads (the same anchor-and-blob way the backup file is saved). Throws when it cannot. */
export function downloadText(name: string, text: string, mime = "application/json"): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  try {
    const a = document.createElement("a");
    a.href = url; a.download = name; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
}

export const slowMoment = createRecorder({
  now: () => Date.now(),
  setTimer: (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  snapshot: () => snapshotOutcome(() => api.invoke({ action: SNAPSHOT_ACTION, input: {} })),
  frameOpens: () => frameOpens.peek(),
  env: () => {
    const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
    const platform = mini()?.platform ?? (typeof navigator === "undefined" ? "" : navigator.platform);
    return { mini: { version: status.peek()?.version, platform: platform || "unknown", engine: engineFamily(ua) }, heapBytes: heapBytes(), liveFrames: liveFrames.peek().size };
  },
  save: (name, text) => downloadText(name, text),
});
