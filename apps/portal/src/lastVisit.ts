// What changed in a project since the person last had it open. The time of a visit is kept in this app's kv, on this
// device, per account and project; nobody else sees it. `sinceVisit` and `nextVisit` are pure, tested in lastVisit.ui.test.tsx.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { OrgTask, ProjectUpdate, SnapshotMeta } from "./types";
import { bare, plural } from "./util";

/** The latest look at the project, and the one before it: what "since your last visit" counts from. */
export interface Visit { last: number; before?: number }

/** Coming back within this long is the same visit, so closing the project and opening it again does not use up its news. */
export const SAME_VISIT_MS = 30 * 60_000;

export const visitKey = (account: string, project: string) => `portal.visit.${account}.${bare(project)}`;

/** The visit to store when the project is opened at `now`. */
export function nextVisit(kept: Visit | undefined, now: number): Visit {
  if (!kept || kept.last > now) return { last: now };
  if (now - kept.last < SAME_VISIT_MS) return { ...kept, last: now };
  return { last: now, before: kept.last };
}

const asVisit = (v: unknown): Visit | undefined => {
  const { last, before } = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return typeof last === "number" && Number.isFinite(last) ? { last, ...(typeof before === "number" && Number.isFinite(before) ? { before } : {}) } : undefined;
};

// This session's visits: they answer when kv is missing or fails.
const known = new Map<string, Visit>();
/** Test hook: forget this session's visits. */
export function forgetVisits() { known.clear(); }

/** When the person had this project open before now, or undefined on a first visit and until that is known. Opening it is the visit. */
export function useLastVisit(account: string, project: string): number | undefined {
  const [since, setSince] = useState<{ key: string; at?: number }>();
  const key = project ? visitKey(account, project) : "";
  useEffect(() => {
    if (!key) return;
    let live = true;
    void (async () => {
      let kept = known.get(key);
      if (!kept) try { kept = asVisit(await mini.kv.get(key)); } catch { /* kv unavailable: this session's own visits stand */ }
      const visit = nextVisit(kept, Date.now());
      known.set(key, visit);
      if (live) setSince({ key, at: visit.before });
      try { await mini.kv.set(key, visit); } catch { /* as above */ }
    })();
    return () => { live = false; };
  }, [key]);
  return since?.key === key ? since.at : undefined;
}

/** "2 new tasks, 1 task changed and a new check-in": what others did since then, in the words of the page. "" when nothing did. */
export function sinceVisit(at: number, now: { tasks: readonly OrgTask[]; shared: readonly SnapshotMeta[]; checkIn?: ProjectUpdate | null; meId: string }): string {
  const mine = (id: string | null | undefined) => !!id && bare(id) === bare(now.meId);
  const after = (t: number | null | undefined): boolean => typeof t === "number" && t > at;
  const fresh = now.tasks.filter((t) => after(t.createdAt) && !mine(t.createdBy?.id)).length;
  // The portal does not say who changed a task, so this counts the person's own changes too.
  const changed = now.tasks.filter((t) => !after(t.createdAt) && after(t.updatedAt)).length;
  const shared = now.shared.filter((m) => after(m.createdAt) && !mine(m.authorId)).length;
  const parts = [
    fresh ? plural(fresh, "new task") : "",
    changed ? `${plural(changed, "task")} changed` : "",
    shared ? plural(shared, "new shared item") : "",
    now.checkIn && after(now.checkIn.createdAt) && !mine(now.checkIn.author?.id ?? now.checkIn.authorId) ? "a new check-in" : "",
  ].filter(Boolean);
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
