// Task comments and mentions refetch when the host says tasks changed in this org, once per burst, and not while the frame is parked.
import { mini } from "@mini/sdk";
import { bare } from "./core";
import { liveHit, type LiveEvent } from "./live";

/** A burst of task events is one refetch, this long after its first event. */
export const TASK_REFRESH_MS = 300;

type Source = Pick<typeof mini, "on" | "onActive" | "visible" | "context">;

/**
 * Calls `refresh` once per burst of `portal.invalidate` events that carry the `tasks` scope (or a `portal.resync`) for this
 * account and org. Other scopes and other orgs are ignored. While the frame is parked an event only marks the view stale;
 * the refetch runs when it is shown again. Returns the stop function.
 */
export function onTaskChanges(refresh: () => void, opts: { account?: string; org?: string; delay?: number; source?: Source } = {}): () => void {
  const src = opts.source ?? mini;
  const ctx = src.context;
  const scope = { account: opts.account ?? ctx.account, orgId: bare(opts.org ?? ctx.org) };
  const delay = opts.delay ?? TASK_REFRESH_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stale = false;
  let dead = false;
  const arm = () => {
    if (timer !== undefined || dead) return;
    timer = setTimeout(() => { timer = undefined; if (src.visible) refresh(); else stale = true; }, delay);
  };
  const offs: (() => void)[] = [];
  for (const type of ["portal.invalidate", "portal.resync"]) {
    try {
      offs.push(src.on(type, (e) => {
        if (!liveHit({ ...(e as object), type } as LiveEvent, scope)) return;
        if (src.visible) arm(); else stale = true;
      }));
    } catch { /* no host event stream: the view refetches when it is opened */ }
  }
  offs.push(src.onActive((active) => { if (active && stale) { stale = false; arm(); } }));
  return () => { dead = true; clearTimeout(timer); timer = undefined; for (const off of offs) off(); };
}
