// A room of the team workspace or project in front as this device last read it, for the names of linked items: a worker can not open
// a room, but the SDK keeps a copy of each one in the app's own storage, and marks it once the person was taken off the team.
import type { WorkerCtx } from "@mini/sdk/worker";
import { collabScopeKey } from "@mini/types";

export interface Copied { id: string; by: string; value: unknown }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** `place` as a page's `scope.key` has it. Null in a personal workspace, without a copy, and for someone who may not open the room any more. */
export async function roomHere(ctx: WorkerCtx, room: string, problemOf: (id: string, value: unknown) => string | null): Promise<{ place: string; entries: Copied[] } | null> {
  const { account, org, workspace, project } = ctx.context;
  if (!account) return null;
  const place = collabScopeKey(project ? "project" : "workspace", { account, ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}) });
  const at = `collab/v1/t/${place}/${room}`, [{ values }, { entries }] = await Promise.all([
    ctx.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys: [`${at}/meta`, `${at}/access-removed`] }),
    ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: `${at}/e/`, limit: 2000 }),
  ]);
  if (!values[`${at}/meta`] || values[`${at}/access-removed`] === true) return null;
  return { place, entries: entries.flatMap(({ key, value: e }) => {
    const id = key.slice(at.length + 3);
    return isObj(e) && e.tomb !== true && typeof e.by === "string" && problemOf(id, e.value) === null ? [{ id, by: e.by, value: e.value }] : [];
  }) };
}
