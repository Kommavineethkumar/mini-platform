// Shared records for a page with no SDK of its own: an app Builder made (docs/design/builder-team-data.md). Built as one
// self-contained script (dist/team-records.iife.js, not committed), exported as `@mini/sdk/team-records.iife`. Builder puts
// it in the page of an app that keeps records. It holds no credential: the page's own boot hands it a bridge.
import { parseCollabScope, personalCollabScope, type CollabScope, type Context, type MiniEvent } from "@mini/types";
import { makeKv, type CapCaller } from "./caps";
import type { CollabHost } from "./collab";
import { errorFrom } from "./http";
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";
import { mountTeamBar } from "./teamBar";
import { openTeamRecords, type RecordStore, type TeamRecords } from "./teamRecords";

/** What the page's boot gives. `raw` answers with the status and body as they came; it takes team room paths only. */
export interface PageBridge {
  init(): { context: Context; appId: string; collab?: unknown };
  on(type: string, cb: (m: Record<string, unknown>) => void): void;
  post(type: string, payload: Record<string, unknown>): void;
  raw(method: string, path: string, body?: unknown): Promise<{ status: number; data: unknown; retryAfter?: string | null }>;
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
}

const EVENTS = ["portal.collab.ops", "portal.resync", "events.lagged"];

export function pageHost(bridge: PageBridge): CollabHost {
  const start = bridge.init();
  let context = start.context;
  const read = (x: unknown): CollabScope | null => { const r = parseCollabScope(x); return r.ok ? r.scope : null; };
  // Mini said nothing, or something this page cannot read: a workspace of one, where nothing can be shared.
  let scope = read(start.collab) ?? personalCollabScope(context.workspace);
  const scopeSubs = new Set<(s: CollabScope) => void>(), visSubs = new Set<(v: boolean) => void>();
  const localSubs = new Set<(m: { room: string; scopeKey: string; payload: unknown }) => void>();
  const eventSubs = new Map<string, Set<(e: MiniEvent) => void>>();
  const tell = <T>(subs: Iterable<(v: T) => void>, v: T) => { for (const cb of [...subs]) { try { cb(v); } catch (e) { console.error("[mini] shared records listener failed", e); } } };
  bridge.on("context", (m) => { if (isRecord(m.context) && typeof m.context.workspace === "string") context = m.context as unknown as Context; });
  bridge.on("collab.scope", (m) => { const next = read(m.scope); if (next) { scope = next; tell(scopeSubs, next); } });
  bridge.on("collab.local", (m) => { if (typeof m.room === "string" && typeof m.scopeKey === "string") tell(localSubs, { room: m.room, scopeKey: m.scopeKey, payload: m.payload }); });
  bridge.on("visibility", (m) => { if (typeof m.visible === "boolean") tell(visSubs, m.visible); });
  bridge.on("host.event", (m) => { const e = m.event; if (isRecord(e) && typeof e.type === "string") tell(eventSubs.get(e.type) ?? [], e as unknown as MiniEvent); });
  // Mini's own connection came back: anything said meanwhile was missed.
  bridge.on("events.status", (m) => { if (m.connected === true) tell(eventSubs.get("hello") ?? [], { type: "hello", at: Date.now() } as MiniEvent); });

  const request = async <R>(method: string, path: string, body?: unknown): Promise<R> => {
    let r: Awaited<ReturnType<PageBridge["raw"]>>;
    try { r = await bridge.raw(method, path, body); }
    catch (e) { throw new MiniApiError("network_error", e instanceof Error ? e.message : String(e)); }
    if (r.status >= 200 && r.status < 300) return r.data as R;
    throw errorFrom(r.status, "", r.data, r.retryAfter);
  };
  const caller = { cap: (c: string, op: string, args?: unknown) => bridge.cap(c, op, (args ?? {}) as Record<string, unknown>), request } as unknown as CapCaller;
  return {
    kv: makeKv(caller),
    scope: () => scope,
    workspace: () => context.workspace,
    appId: () => start.appId,
    onScope(cb) { scopeSubs.add(cb); return () => { scopeSubs.delete(cb); }; },
    request,
    post: (type, payload) => bridge.post(type, payload),
    onLocal(cb) { localSubs.add(cb); return () => { localSubs.delete(cb); }; },
    hostEvent(type, cb) {
      let subs = eventSubs.get(type);
      if (!subs) { eventSubs.set(type, (subs = new Set())); if (EVENTS.includes(type)) bridge.post("events.sub", { types: EVENTS }); }
      subs.add(cb);
      return () => { subs.delete(cb); };
    },
    onVisibility(cb) { visSubs.add(cb); return () => { visSubs.delete(cb); }; },
  };
}

/** Opens the app's shared records and draws the line that says who can see them. */
export async function openTeamPage(bridge: PageBridge, o: { key: string; tables: string[]; mine(table: string): RecordStore; doc?: Document }): Promise<TeamRecords> {
  const team = await openTeamRecords(pageHost(bridge), o);
  mountTeamBar(team, o.doc ?? document);
  return team;
}
