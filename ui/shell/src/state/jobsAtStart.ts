// A job of the Agent's that Mini was closed on goes on when an Agent view opens (apps/agent core/after-restart.ts). When the
// person comes back to another app there is none, so the job would stand still with "Working…" beside it. Then the Agent is
// opened out of sight, once, as a view that left the layout is kept; opening the Agent brings that one to the front.
import { parked, mountedFrames, type Mounted } from "./frames";
import { sidebarEntries, sidebarLoaded } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { activeContext, agentApp, newItemId, windowMode } from "./store";

/** Past the 30 seconds after which the Agent takes a silent owner for gone: before that, opening it would find nothing to do. */
export const JOBS_WAIT_MS = 35_000;

/** Whether the Agent's last word on some job here was that it is under way. */
export const jobUnderWay = (entries: readonly SbEntry[], agentId: string): boolean =>
  entries.some((e) => e.appId === agentId && e.kind === "run" && e.state?.agent === true);

/** Whether a view that runs jobs is there already, on screen or not. */
export const agentThere = (mounted: ReadonlyMap<string, Pick<Mounted, "item">>, agentId: string): boolean =>
  [...mounted.values()].some(({ item }) => item.appId === agentId && (item.viewId === "main" || item.viewId === "panel"));

export function openAgentForJobs(): boolean {
  const app = agentApp.peek();
  if (windowMode.kind !== "main" || !app?.enabled || !sidebarLoaded.peek()) return false;
  if (!app.manifest.views.some((v) => v.id === "main") || agentThere(mountedFrames.peek(), app.id) || !jobUnderWay(sidebarEntries.peek(), app.id)) return false;
  const context = activeContext.peek();
  parked.value = [...parked.peek(), { item: { id: newItemId(), appId: app.id, viewId: "main", slot: "pane" }, lastActive: Date.now(), app, ...(context ? { context } : {}) }];
  return true;
}

let started = false;
/** Idempotent; the frame layer calls it once. */
export function startJobsAtStart(): void {
  if (started) return;
  started = true;
  setTimeout(openAgentForJobs, JOBS_WAIT_MS);
}
