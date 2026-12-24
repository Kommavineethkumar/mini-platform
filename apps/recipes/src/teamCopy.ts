// The team's room "recipe-library" as this device last read it: a worker can not open a room, but the SDK keeps a copy of each in the app's own
// storage (sdk/js/src/collab.ts). Only the workspace or project that is asked about, and nothing once the person was taken off it.
import type { WorkerCtx } from "@mini/sdk/worker";
import { collabScopeKey, type CollabEntry } from "@mini/types";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export async function entriesHere(ctx: WorkerCtx, room: string): Promise<CollabEntry<unknown>[]> {
  const { account, org, workspace, project } = ctx.context;
  if (!account) return [];
  const at = `collab/v1/t/${collabScopeKey(project ? "project" : "workspace", { account, ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}) })}/${room}`;
  const [{ values }, { entries }] = await Promise.all([
    ctx.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys: [`${at}/meta`, `${at}/access-removed`] }),
    ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: `${at}/e/`, limit: 2000 }),
  ]);
  if (!values[`${at}/meta`] || values[`${at}/access-removed`] === true) return [];
  return entries.flatMap(({ key, value: e }) => (isObj(e) && e.tomb !== true && typeof e.seq === "number" && typeof e.by === "string" && typeof e.at === "number"
    ? [{ id: key.slice(at.length + 3), value: e.value, seq: e.seq, by: e.by, at: e.at }] : []));
}
