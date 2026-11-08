// Downloads list for the popover: built from the desktop's `download` webview events.

export interface Download {
  id: string;
  name: string;
  url: string;
  path?: string;
  state: "started" | "completed" | "failed";
  startedAt: number;
  endedAt?: number;
  /** From a private tab: shown for this session only, never stored. */
  private?: boolean;
  tabId?: string;
  /** The organization's policy does not allow downloads (browser.downloads = block): the row says so. */
  blocked?: boolean;
}

export interface DownloadEvent { state?: string; url?: string; path?: string | null; filename?: string | null; name?: string | null }

export const MAX_DOWNLOADS = 30;

export function fileName(e: DownloadEvent): string {
  const given = (e.filename || e.name || "").trim();
  if (given) return given.slice(0, 200);
  const fromPath = e.path ? e.path.split(/[\\/]/).pop() : "";
  if (fromPath) return fromPath.slice(0, 200);
  try { const seg = decodeURIComponent((e.url ?? "").split(/[?#]/)[0]!.split("/").filter(Boolean).pop() ?? ""); if (seg && !/^https?:$/.test(seg)) return seg.slice(0, 200); } catch { /* malformed escape */ }
  return "Download";
}

/** Apply one event. `started` adds a row; `completed`/`failed` finish the newest unfinished row with the same address. */
export function applyDownload(list: Download[], e: DownloadEvent, ctx: { now: number; id: () => string; private?: boolean; tabId?: string; blocked?: boolean }): Download[] {
  const url = typeof e.url === "string" ? e.url.slice(0, 2000) : "";
  const state = e.state === "completed" ? "completed" : e.state === "failed" ? "failed" : "started";
  if (state === "started") {
    const row: Download = { id: ctx.id(), name: fileName(e), url, state, startedAt: ctx.now, ...(e.path ? { path: e.path } : {}), ...(ctx.private ? { private: true } : {}), ...(ctx.tabId ? { tabId: ctx.tabId } : {}), ...(ctx.blocked ? { blocked: true } : {}) };
    return [row, ...list].slice(0, MAX_DOWNLOADS);
  }
  const i = list.findIndex((d) => d.state === "started" && d.url === url);
  if (i < 0) {
    const row: Download = { id: ctx.id(), name: fileName(e), url, state, startedAt: ctx.now, endedAt: ctx.now, ...(e.path ? { path: e.path } : {}), ...(ctx.private ? { private: true } : {}), ...(ctx.tabId ? { tabId: ctx.tabId } : {}), ...(ctx.blocked ? { blocked: true } : {}) };
    return [row, ...list].slice(0, MAX_DOWNLOADS);
  }
  const next = list.slice();
  const d = list[i]!;
  next[i] = { ...d, state, endedAt: ctx.now, path: e.path ?? d.path, name: e.path || e.filename || e.name ? fileName({ ...e, filename: e.filename ?? d.name }) : d.name };
  return next;
}

export const inProgress = (list: Download[]) => list.filter((d) => d.state === "started").length;

/** What is shown under the file name. */
export function statusLine(d: Download, now: number): string {
  const secs = Math.max(0, Math.round(((d.endedAt ?? now) - d.startedAt) / 1000));
  if (d.blocked) return d.state === "completed" ? "Blocked by your organization. Delete the file if it was saved" : "Blocked by your organization";
  const took = secs < 2 ? "" : secs < 90 ? ` · ${secs} s` : ` · ${Math.round(secs / 60)} min`;
  if (d.state === "started") return `Downloading${took}`;
  if (d.state === "failed") return "Failed. Try the link again";
  return `Done${took}`;
}

/** Persisted list: never private downloads, and no in-progress rows (the app may have closed mid-way). */
export const storable = (list: Download[]): Download[] => list.filter((d) => !d.private).map((d) => (d.state === "started" ? { ...d, state: "failed" as const, endedAt: d.endedAt ?? d.startedAt } : d));

/** The top-bar status item while downloads run (CONTRACT § 5, `notify/status`), or null when none do. */
export function downloadStatus(list: Download[]): { icon: string; text: string; tooltip: string; tint: "accent" } | null {
  const running = list.filter((d) => d.state === "started");
  if (!running.length) return null;
  const tooltip = running.length === 1 ? `Downloading ${running[0]!.name}` : `${running.length} downloads in progress`;
  return { icon: "download", text: String(running.length), tooltip: tooltip.slice(0, 200), tint: "accent" };
}
