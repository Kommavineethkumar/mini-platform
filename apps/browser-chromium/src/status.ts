// What the pack's status view says about the engine, as plain functions (tested without a DOM).

export interface StartError { message: string; cause?: string; at?: number }
export interface Status {
  downloaded: boolean; available: boolean; reason?: string | null; local?: boolean; downloadBytes?: number | null; selected: boolean;
  download?: { phase: string; received: number; total: number; error?: string | null } | null;
  startError?: StartError | null;
}

export const downloadActive = (d?: Status["download"]) => !!d && ["downloading", "verifying", "unpacking", "warming"].includes(d.phase);
export const phaseLabel = (phase: string) => ({ downloading: "Downloading", verifying: "Checking", unpacking: "Unpacking", warming: "Warming" }[phase] ?? phase);

export function formatBytes(n: number | null | undefined): string {
  if (!n) return "0 MB";
  return n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : `${Math.max(1, Math.round(n / (1 << 20)))} MB`;
}

/** The host's sentence for the engine's last failed start, only while there is a downloaded engine it applies to. */
export function problemOf(e: Pick<Status, "downloaded" | "available" | "startError">): string | undefined {
  const m = e.startError?.message;
  return e.downloaded && e.available && typeof m === "string" && m.trim() ? m.trim() : undefined;
}

/** The "Status" line. A start that failed is said first: a downloaded engine that cannot run is not "Downloaded". */
export function statusLine(e: Status): string {
  const d = e.download;
  if (d?.phase === "error") return d.error ? `Download failed: ${d.error}` : "Download failed";
  if (d && downloadActive(d)) {
    // Until the size is known, and in the steps after the download, there is nothing to count.
    return d.total ? `${phaseLabel(d.phase)} ${formatBytes(d.received)} of ${formatBytes(d.total)}` : phaseLabel(d.phase);
  }
  const p = problemOf(e);
  if (p) return `Cannot start. ${p}`;
  if (!e.available) return e.reason ?? "Not available";
  if (e.downloaded) return e.local ? "Using an engine already on this computer" : "Downloaded";
  return "Not downloaded";
}

/** The few words that follow the name in a tab or a header; the page itself has the whole sentence. */
export function statusShort(e: Status): string {
  if (e.download?.phase === "error") return "Download failed";
  if (downloadActive(e.download)) return statusLine(e);
  if (problemOf(e)) return "Can't start";
  return e.available ? statusLine(e) : "Not available";
}

export type Tone = "ok" | "progress" | "danger" | "idle";
/** The status dot: a tone for its colour and the word in its tooltip (the status line keeps the full sentence). */
export function statusTone(e: Status & { running?: unknown[] | null }): { tone: Tone; label: string } {
  const d = e.download;
  if (d && !["ready", "error", "cancelled"].includes(d.phase)) return { tone: "progress", label: d.phase === "downloading" ? "Downloading" : d.phase === "verifying" ? "Checking" : d.phase === "warming" ? "Warming" : "Unpacking" };
  if (problemOf(e)) return { tone: "danger", label: "Can't start" };
  if (!e.available) return { tone: "idle", label: "Unavailable" };
  if (!e.downloaded) return { tone: "idle", label: "Not downloaded" };
  return e.running?.length ? { tone: "ok", label: "Running" } : { tone: "ok", label: "Ready" };
}

/** "About 2 min left" from how fast the download has gone so far; undefined until there is enough to judge by. */
export function timeLeft(received: number, total: number, elapsedMs: number): string | undefined {
  if (!total || received <= 0 || received >= total || elapsedMs < 3000) return undefined;
  const seconds = ((total - received) / received) * (elapsedMs / 1000);
  if (!Number.isFinite(seconds)) return undefined;
  if (seconds < 60) return "Less than a minute left";
  const minutes = Math.round(seconds / 60);
  return minutes >= 60 ? `About ${Math.round(minutes / 60)} h left` : `About ${minutes} min left`;
}

/** The download speed so far, like "12 MB/s"; undefined in the first second. */
export function rate(received: number, elapsedMs: number): string | undefined {
  if (received <= 0 || elapsedMs < 1000) return undefined;
  const perSecond = received / (elapsedMs / 1000);
  return perSecond >= 1 << 20 ? `${(perSecond / (1 << 20)).toFixed(perSecond >= 10 * (1 << 20) ? 0 : 1)} MB/s` : `${Math.max(1, Math.round(perSecond / 1024))} KB/s`;
}
