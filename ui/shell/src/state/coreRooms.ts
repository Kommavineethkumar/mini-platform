// Mini's own team rooms: what the shell itself shares in a workspace or project (who has what open, the index of discussions, the
// team shelf, who started the place with a set), kept under the shell's app id `core`. No app's token reaches them (the host takes an app's id from its token). A
// teammate's shell can write them, so whoever reads an entry or a heartbeat checks it as someone else's word.
import type { CollabScope } from "@mini/types";
import { req } from "../api/client";
import { CORE } from "./layout";

export type CoreRoom = "people" | "items" | "shelf" | "starters";

/** An entry as the Portal answers it. Its value was written by a teammate: check it before use. */
export interface CoreEntry { id: string; value: unknown; seq: number; by: string; at: number }
export interface CoreDoc { head: number; entries: CoreEntry[]; /** Ids that were deleted. */ gone: string[]; /** The room from its start; false when these are only the changes. */ whole: boolean }
export type CoreOp = { op: "set"; id: string; value: unknown; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };
export interface CoreAnswer { applied: { i: number; seq: number }[]; rejected: { i: number; code: string; current?: unknown }[] }

/** The room's address on the host, or null for a scope no teammate is in. */
export const coreRoomPath = (scope: CollabScope, room: CoreRoom, action = "", extra: Record<string, string> = {}): string | null => teamRoomPath(scope, CORE, room, action, extra);

/** The address of any app's room in a team's scope. The shell may name the app; an app's own token cannot. */
export function teamRoomPath(scope: CollabScope, app: string, room: string, action = "", extra: Record<string, string> = {}): string | null {
  if (scope.kind === "personal" || !scope.account || !scope.orgId) return null;
  const id = scope.kind === "project" ? scope.projectId : scope.workspaceId;
  if (!id) return null;
  const q = new URLSearchParams({ account: scope.account, org: scope.orgId, app_id: app, ...extra });
  return `/api/v1/collab/${scope.kind}/${encodeURIComponent(id)}/${room}${action}?${q.toString()}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

const entryOf = (id: string, e: Record<string, unknown>): CoreEntry => ({ id, value: e.value, seq: num(e.seq), by: typeof e.by === "string" ? e.by : "", at: num(e.at) });

/** The room as a whole (`entries`), or what changed after `since` (`ops`, also the `data` of a `portal.collab.ops` event). */
export function parseCoreDoc(raw: unknown): CoreDoc {
  const r = isObj(raw) ? raw : {};
  const entries: CoreEntry[] = [], gone: string[] = [];
  if (Array.isArray(r.ops)) {
    for (const o of r.ops) {
      if (!isObj(o) || typeof o.id !== "string") continue;
      if (o.op === "set") entries.push(entryOf(o.id, o)); else if (o.op === "del") gone.push(o.id);
    }
    return { head: num(r.head), entries, gone, whole: false };
  }
  for (const [id, e] of Object.entries(isObj(r.entries) ? r.entries : {})) if (isObj(e) && e.tomb !== true) entries.push(entryOf(id, e));
  return { head: num(r.head), entries, gone, whole: true };
}

export async function readCoreRoom(scope: CollabScope, room: CoreRoom, since = 0): Promise<CoreDoc | null> {
  const path = coreRoomPath(scope, room, "", since ? { since: String(since) } : {});
  return path ? parseCoreDoc(await req<unknown>("GET", path)) : null;
}

/** Writes entries. Conflicts (`ifSeq`) come back in `rejected`; a viewer or guest gets the Portal's 403 as a thrown error. */
export async function writeCoreRoom(scope: CollabScope, room: CoreRoom, session: string, ops: CoreOp[]): Promise<CoreAnswer | null> {
  const path = coreRoomPath(scope, room, "/ops");
  if (!path) return null;
  const r = await req<Partial<CoreAnswer> | null>("POST", path, { session, ops });
  return { applied: Array.isArray(r?.applied) ? r.applied : [], rejected: Array.isArray(r?.rejected) ? r.rejected : [] };
}

/** One heartbeat: relayed to teammates, never stored. The Portal adds who sent it from the person's own token. `last` outlives the page. */
export async function beatCoreRoom(scope: CollabScope, room: CoreRoom, body: { session: string; live?: Record<string, unknown>; bye?: true }, last = false): Promise<void> {
  const path = coreRoomPath(scope, room, "/presence");
  if (path) await req("POST", path, body, last ? { keepalive: true } : undefined);
}
