// Live sync: the host follows the org's change feed (docs/PORTAL_API.md § Org events) and tells open apps through
// `portal.invalidate` / `portal.event` / `portal.resync`. A board reloads when something changed that it shows.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { bare } from "./core";

/** What a view shows: an organisation, and optionally one workspace or project board in it. Bare ids. */
export interface LiveScope { account?: string; orgId: string; workspaceId?: string; projectId?: string }

/** The parts of a host event this file reads. The shell sends them flat (`{type, orgId, scopes, ...}`). */
export interface LiveEvent {
  type?: string;
  account?: string;
  orgId?: string;
  scopes?: unknown;
  workspaceIds?: unknown;
  projectIds?: unknown;
  action?: unknown;
  workspaceId?: unknown;
  projectId?: unknown;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => bare(String(x))) : []);
const one = (v: unknown): string => (typeof v === "string" ? bare(v) : "");

/** Where an event happened is a hit for a board when it is that board's workspace or project, or is not narrowed to one. */
function where(s: LiveScope, workspaces: string[], projects: string[]): boolean {
  if (!s.workspaceId && !s.projectId) return true; // an org-wide view (My tasks) follows every board
  if (!workspaces.length && !projects.length) return true; // the host did not say where: refresh to be safe
  if (s.projectId) return projects.includes(s.projectId) || (projects.length === 0 && workspaces.includes(s.workspaceId ?? ""));
  return workspaces.includes(s.workspaceId ?? "");
}

/** Whether a host event means the tasks or setup on this view may have changed. */
export function liveHit(e: LiveEvent, s: LiveScope): boolean {
  if (e.account && s.account && e.account !== s.account) return false;
  if (e.orgId && s.orgId && bare(e.orgId) !== bare(s.orgId)) return false;
  switch (e.type) {
    case "portal.resync": return true;
    case "portal.invalidate": {
      const scopes = Array.isArray(e.scopes) ? e.scopes.map(String) : null;
      if (scopes && !scopes.includes("tasks")) return false;
      return where(s, strings(e.workspaceIds), strings(e.projectIds));
    }
    case "portal.event": {
      const a = typeof e.action === "string" ? e.action : "";
      if (!(a.startsWith("task.") || a.startsWith("board.") || a.startsWith("appconfig."))) return false;
      const w = one(e.workspaceId), p = one(e.projectId);
      return where(s, w ? [w] : [], p ? [p] : []);
    }
    default: return false;
  }
}

/** Fallback polling while events are flowing, and without them. */
export const POLL_LIVE_MS = 30_000;
export const POLL_PLAIN_MS = 10_000;
const COALESCE_MS = 200;
const MAX_COALESCE_MS = 1_000;

/**
 * Calls `onChange` (once per burst) when the host reports a change this view cares about. Returns whether the subscription is up,
 * so the caller can slow its own polling. A hidden view ignores events: it reloads when it becomes visible.
 */
export function useLiveSync(opts: { enabled: boolean; scope: LiveScope; onChange: () => void }): boolean {
  const [live, setLive] = useState(false);
  const cb = useRef(opts.onChange);
  cb.current = opts.onChange;
  const scopeRef = useRef(opts.scope);
  scopeRef.current = opts.scope;
  useEffect(() => {
    if (!opts.enabled) { setLive(false); return; }
    let timer = 0;
    let burstStarted: number | undefined;
    const hit = (ev: unknown) => {
      if (document.visibilityState !== "visible") return;
      if (!liveHit(ev as LiveEvent, scopeRef.current)) return;
      window.clearTimeout(timer);
      const now = Date.now();
      burstStarted ??= now;
      // Continuous team traffic must not keep postponing this board's refresh.
      const delay = Math.max(0, Math.min(COALESCE_MS, burstStarted + MAX_COALESCE_MS - now));
      timer = window.setTimeout(() => {
        burstStarted = undefined;
        cb.current();
      }, delay);
    };
    const offs: (() => void)[] = [];
    try {
      for (const t of ["portal.invalidate", "portal.event", "portal.resync"]) offs.push(mini.on(t, hit));
      setLive(true);
    } catch {
      setLive(false); // the host event socket is not ready: polling carries on at its normal pace
    }
    return () => { window.clearTimeout(timer); for (const o of offs) o(); setLive(false); };
  }, [opts.enabled]);
  return live;
}
