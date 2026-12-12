// What the shell says after it brings a session back, and what it offers on the very first run. Pure: the store
// feeds it real data (pane names, pending-request count, whether anything was ever saved) and draws what it returns.

/** Real facts captured when the session came back. Nothing here is guessed. */
export interface ResumeInfo {
  paneNames: string[]; pendingRequests: number;
  /** The apps of the restored panes (UPD-06): the tabs their sidebar rows list are counted on the strip. */
  appIds?: string[];
}
export interface ResumeSummary { text: string; announcement: string }

const MAX_NAMES = 4;

/** "Browser, Editor ×2": duplicates folded, first-seen order kept, long lists cut with a count. */
export function listPaneNames(names: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const n of names) { const k = n.trim() || "Untitled"; counts.set(k, (counts.get(k) ?? 0) + 1); }
  const parts = [...counts].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n));
  return parts.length > MAX_NAMES ? `${parts.slice(0, MAX_NAMES).join(", ")} and ${parts.length - MAX_NAMES} more` : parts.join(", ");
}

/**
 * The strip's sentence, or null when nothing came back (so there is nothing to say). `tabs` (UPD-06) is how many tabs the
 * restored panes' apps list in the sidebar; it is said only when there are some.
 */
export function resumeSummary(info: ResumeInfo | null, tabs = 0): ResumeSummary | null {
  if (!info || info.paneNames.length === 0) return null;
  const n = info.paneNames.length;
  let text = `Restored ${n} ${n === 1 ? "pane" : "panes"}: ${listPaneNames(info.paneNames)}`;
  if (Number.isInteger(tabs) && tabs > 0) text += ` · ${tabs} ${tabs === 1 ? "tab" : "tabs"}`;
  if (info.pendingRequests > 0) text += ` · ${info.pendingRequests} ${info.pendingRequests === 1 ? "request is" : "requests are"} waiting for review`;
  return { text, announcement: `${text}.` };
}

/**
 * UPD-06: the tabs the restored panes' apps list in the sidebar, counted (no titles). A row the agent holds, a snoozed one and
 * a row of an app that came back with no pane are not counted.
 */
export function restoredTabCount(rows: readonly { appId: string; kind: string; snoozedUntil?: number; state?: { agent?: boolean } }[], appIds: readonly string[] | undefined, now = Date.now()): number {
  if (!appIds?.length) return 0;
  const apps = new Set(appIds);
  return rows.filter((r) => r.kind === "tab" && apps.has(r.appId) && !r.state?.agent && !(typeof r.snoozedUntil === "number" && r.snoozedUntil > now)).length;
}

export interface ResumeVisibility { enabled: boolean; dismissed: boolean; info: ResumeInfo | null }
export const resumeVisible = (v: ResumeVisibility): boolean => v.enabled && !v.dismissed && resumeSummary(v.info) !== null;

/**
 * Whether a focus change into an app frame is the person acting. Restoring focus onto the active pane is the shell's own
 * doing and lands inside the settle window, so it must not count as the first interaction.
 */
export const countsAsInteraction = (now: number, settleUntil: number): boolean => now >= settleUntil;

/** The very first run: nothing saved for this workspace, nothing ever opened, and the choice was never shown. */
export function isTrueFirstRun(a: { savedPanes: number; seen: boolean; hasRecents: boolean }): boolean {
  return a.savedPanes === 0 && !a.seen && !a.hasRecents;
}

/** `?firstrun=1` on the shell's address shows the first-run choice again for a demo or a screenshot, whatever this profile has seen. Saved panes still win. */
export function firstRunForced(search: string): boolean {
  return new URLSearchParams(search).get("firstrun") === "1";
}

/**
 * How an empty pane names a closed view of an installed app: the view's own title after the app's name, so two views of
 * one app tell apart, and the app's name alone when the view carries none. Null when the app or the view is gone.
 */
export function recentViewName(app: { name: string; views: readonly { id: string; title?: string }[] } | undefined, viewId: string): string | null {
  if (!app) return null;
  const view = app.views.find((v) => v.id === viewId);
  if (!view) return null;
  return view.title && view.title !== app.name ? `${app.name} · ${view.title}` : app.name;
}

export interface EmptyRecent { appId: string; viewId: string; params?: unknown; name: string }

/**
 * What an empty pane offers to bring back: recently closed views that can still be named (`nameOf` says null for an app
 * that is gone) and are not already open, newest first.
 */
export function emptyPaneRecents(
  recents: readonly { appId: string; viewId: string; params?: unknown }[],
  open: readonly { appId: string; viewId: string }[],
  nameOf: (appId: string, viewId: string) => string | null,
  limit = 3,
): EmptyRecent[] {
  const out: EmptyRecent[] = [];
  for (const r of recents) {
    if (open.some((o) => o.appId === r.appId && o.viewId === r.viewId)) continue;
    const name = nameOf(r.appId, r.viewId);
    if (!name) continue;
    out.push({ ...r, name });
    if (out.length >= limit) break;
  }
  return out;
}

export interface FirstRunChoice { appId: string; name: string }
const FIRST_RUN_ORDER = ["browser", "editor", "agent"] as const;

/** Browser, Editor and Agent, in that order, for whichever of them is installed and can be opened. */
export function firstRunChoices(apps: readonly { id: string; name: string }[]): FirstRunChoice[] {
  const out: FirstRunChoice[] = [];
  for (const key of FIRST_RUN_ORDER) {
    const a = apps.find((x) => x.id.split(".").pop() === key);
    if (a) out.push({ appId: a.id, name: a.name });
  }
  return out;
}

/** The Agent among the choices, when it can be opened: where a true first run lands. */
export function firstRunAgent(offer: readonly FirstRunChoice[]): FirstRunChoice | undefined {
  return offer.find((c) => c.appId.split(".").pop() === "agent");
}

/** Sentence for a saved layout that was just applied. */
export function appliedSummary(name: string, paneNames: readonly string[]): string {
  return paneNames.length ? `Applied layout “${name}”: ${listPaneNames(paneNames)}.` : `Applied layout “${name}”.`;
}
