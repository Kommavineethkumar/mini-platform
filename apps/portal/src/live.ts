// Live sync: the host turns the org's change feed into `portal.invalidate` / `portal.resync` events (PORTAL_API.md
// § Org events). This module decides which of them concern the open org, coalesces bursts, holds them while the view
// is hidden, and fans them out to the sections. Pure apart from timers (unit-tested in live.test.ts).
import { bare } from "./util";

export type LiveScope = "tasks" | "snapshots" | "members" | "catalog" | "tree" | "policy";
export const LIVE_SCOPES: LiveScope[] = ["tasks", "snapshots", "members", "catalog", "tree", "policy"];
const isScope = (x: unknown): x is LiveScope => typeof x === "string" && (LIVE_SCOPES as string[]).includes(x);

export interface HostPortalEvent { type?: string; account?: string; orgId?: string; scopes?: unknown; seq?: number }

/** The scopes an event asks this org to refresh, or null when it is about another account or org. A resync refreshes everything. */
export function scopesOf(e: HostPortalEvent, account: string, orgId: string): LiveScope[] | null {
  if (!e || typeof e !== "object") return null;
  if (e.account && account && e.account !== account) return null;
  if (!e.orgId || bare(e.orgId) !== bare(orgId)) return null;
  if (e.type === "portal.resync") return [...LIVE_SCOPES];
  const list = Array.isArray(e.scopes) ? e.scopes.filter(isScope) : [];
  return list.length ? [...new Set(list)] : null;
}

// ---------------------------------------------------------------- bus (session -> sections)

type Sub = (scopes: ReadonlySet<LiveScope>) => void;
const subs = new Set<Sub>();
export function subscribeLive(fn: Sub): () => void { subs.add(fn); return () => { subs.delete(fn); }; }
export function publishLive(scopes: ReadonlySet<LiveScope>) { for (const f of [...subs]) { try { f(scopes); } catch { /* one section failing does not stop the others */ } } }
export const touches = (got: ReadonlySet<LiveScope>, wanted: readonly LiveScope[]) => wanted.some((s) => got.has(s));

// ---------------------------------------------------------------- coalescer

export interface Coalescer { add(scopes: Iterable<LiveScope>): void; setVisible(v: boolean): void; dispose(): void; readonly pending: ReadonlySet<LiveScope> }

type Timer = ReturnType<typeof setTimeout>;
export interface CoalescerTimers { set(fn: () => void, ms: number): Timer; clear(t: Timer): void }

/**
 * The real timers, wrapped. `{ set: setTimeout }.set(fn, ms)` calls setTimeout with `this` = that object, which
 * browsers reject (Chrome: "Illegal invocation"; WebKit: "Can only call Window.setTimeout on instances of Window").
 * Node and fake timers accept it, so only the browser saw this; live.test.ts checks for it with a browser-strict stub.
 */
const realTimers: CoalescerTimers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) };

/**
 * Merges scopes that arrive within `delay` ms into one flush, so a burst of task moves is one refetch. While hidden
 * nothing flushes and no timer runs; becoming visible flushes what piled up.
 */
export function createCoalescer(flush: (scopes: ReadonlySet<LiveScope>) => void, delay = 400, timers: CoalescerTimers = realTimers): Coalescer {
  let pending = new Set<LiveScope>();
  let timer: Timer | null = null;
  let visible = true;
  let dead = false;
  const fire = () => {
    timer = null;
    if (dead || !visible || pending.size === 0) return;
    const out = pending;
    pending = new Set();
    flush(out);
  };
  const arm = () => { if (!timer && visible && !dead && pending.size) timer = timers.set(fire, delay); };
  return {
    add(scopes) { for (const s of scopes) pending.add(s); arm(); },
    setVisible(v) {
      visible = v;
      if (!v && timer) { timers.clear(timer); timer = null; }
      if (v) arm();
    },
    dispose() { dead = true; if (timer) timers.clear(timer); timer = null; pending.clear(); },
    get pending() { return pending; },
  };
}

// ---------------------------------------------------------------- "Updated just now" (PTL-48)

/**
 * How long ago the coalescer last applied an org change, for the indicator beside "Live": "Updated just now" under 10 s,
 * then seconds, minutes and hours. `null` before any change arrived (there is nothing to date yet). A
 * clock that runs backwards reads as just now.
 */
export function updatedWords(at: number, now: number): string | null {
  if (!(at > 0)) return null;
  const s = Math.floor((now - at) / 1000);
  if (s < 10) return "Updated just now";
  if (s < 60) return `Updated ${s} s ago`;
  if (s < 3600) return `Updated ${Math.floor(s / 60)} min ago`;
  return `Updated ${Math.floor(s / 3600)} h ago`;
}
