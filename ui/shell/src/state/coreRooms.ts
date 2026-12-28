// Mini's own team rooms: what the shell itself shares in a workspace or project (who has what open, the index of discussions, the
// team shelf, who started the place with a set, what changed, what people say of themselves, what they picked of a question's answers), kept under the shell's app id `core`. No app's token reaches them (the host takes an app's id from its token). A
// teammate's shell can write them, so whoever reads an entry or a heartbeat checks it as someone else's word.
import type { CollabScope } from "@mini/types";
import { parseCoreDoc, type CoreAnswer, type CoreDoc, type CoreEntry, type CoreOp, type CoreRoom } from "@mini/types/coreRoom";
import { HostError, req } from "../api/client";
import { CORE } from "./layout";
import { readAnew, sameRead } from "./sameRead";

export { parseCoreDoc, type CoreAnswer, type CoreDoc, type CoreEntry, type CoreOp, type CoreRoom } from "@mini/types/coreRoom";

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

/** Any app's room as it is now, each entry with who wrote it. Nothing of a value is checked here. */
export const readTeamRoom = async (scope: CollabScope, app: string, room: string): Promise<CoreEntry[]> => { const path = teamRoomPath(scope, app, room); return path ? parseCoreDoc(await req<unknown>("GET", path)).entries : []; };

export async function readCoreRoom(scope: CollabScope, room: CoreRoom, since = 0): Promise<CoreDoc | null> {
  const path = coreRoomPath(scope, room, "", since ? { since: String(since) } : {});
  return path ? parseCoreDoc(await req<unknown>("GET", path)) : null;
}

/** What the room `starters` holds of a place, for the parts of Home that all look when it comes up: they share one read (sameRead.ts). */
export const startersIn = (scope: CollabScope): Promise<readonly CoreEntry[]> => sameRead(`starters ${coreRoomPath(scope, "starters")}`, async () => (await readCoreRoom(scope, "starters"))?.entries ?? []);

/** Writes entries of any app's room, as `writeCoreRoom` does of Mini's own. Only for what Mini itself keeps there, or changes for the person (recordLinks.ts). */
export async function writeTeamRoom(scope: CollabScope, app: string, room: string, session: string, ops: CoreOp[]): Promise<CoreAnswer | null> {
  const path = teamRoomPath(scope, app, room, "/ops");
  if (!path) return null;
  const r = await req<Partial<CoreAnswer> | null>("POST", path, { session, ops }).finally(readAnew);
  return { applied: Array.isArray(r?.applied) ? r.applied : [], rejected: Array.isArray(r?.rejected) ? r.rejected : [] };
}

/** The room is not this person's to see, or no longer, or the Portal has none. Any other error is a Portal that did not answer. */
export const roomClosed = (e: unknown): boolean => e instanceof HostError && (e.status === 403 || e.status === 404);

/** Writes entries. Conflicts (`ifSeq`) come back in `rejected`; a viewer or guest gets the Portal's 403 as a thrown error. */
export const writeCoreRoom = (scope: CollabScope, room: CoreRoom, session: string, ops: CoreOp[]): Promise<CoreAnswer | null> => writeTeamRoom(scope, CORE, room, session, ops);

/** One heartbeat: relayed to teammates, never stored. The Portal adds who sent it from the person's own token. `last` outlives the page. */
export async function beatCoreRoom(scope: CollabScope, room: CoreRoom, body: { session: string; live?: Record<string, unknown>; bye?: true }, last = false): Promise<void> {
  const path = coreRoomPath(scope, room, "/presence");
  if (path) await req("POST", path, body, last ? { keepalive: true } : undefined);
}
