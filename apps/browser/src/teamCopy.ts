// The team's room as this device last read it, for Mini's search and an agent: a worker can not open a room, but the SDK keeps a copy
// of each one in the app's own storage. The copy does not say who this person is there, nor what the place is called, so the view
// keeps that beside it when the room opens (as Chores and Bills do).
import { collabScopeKey } from "@mini/types/collab";
import { isObj } from "./core/teamPages";
import type { Copied, TeamCopy } from "./core/teamAnswer";

/** Who I am in a workspace or project, by its key, what it is called, and when its list was last opened here. */
const ME = "team.me:";
/** A list nobody opened here for this long says nothing any more: the person may have left, and what it says is old. */
const STALE_MS = 30 * 86_400_000;

type Cap = (capability: string, op: string, args?: Record<string, unknown>) => Promise<unknown>;
export interface CopyCtx { cap: Cap; context?: { account?: string; org?: string; workspace: string; project?: string } }

export const keepMe = (cap: Cap, scope: string, id: string, name: string, now = Date.now()): Promise<unknown> => cap("storage.kv", "set", { key: ME + scope, value: { v: 1, id, at: now, in: name } });

/** The copy of the workspace or project in front. "none" in a personal workspace; null when it was not opened here lately, or was closed to this person. */
export async function readTeamCopy(ctx: CopyCtx, room: string, problemOf: (id: string, value: unknown) => string | null, now = Date.now()): Promise<TeamCopy | "none" | null> {
  const { account, org, workspace, project } = ctx.context ?? { workspace: "" };
  if (!account) return "none";
  const scope = collabScopeKey(project ? "project" : "workspace", { account, ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}) });
  const at = `collab/v1/t/${scope}/${room}`;
  const [{ values }, { entries: kept }] = await Promise.all([
    ctx.cap("storage.kv", "getMany", { keys: [ME + scope, `${at}/meta`, `${at}/access-removed`] }) as Promise<{ values: Record<string, unknown> }>,
    ctx.cap("storage.kv", "getPrefix", { prefix: `${at}/e/`, limit: 2000 }) as Promise<{ entries: { key: string; value: unknown }[] }>,
  ]);
  const place = values[ME + scope];
  if (!isObj(place) || typeof place.id !== "string" || !place.id || typeof place.at !== "number" || place.at < now - STALE_MS || !values[`${at}/meta`] || values[`${at}/access-removed`] === true) return null;
  const entries = kept.flatMap(({ key, value: e }): Copied[] => {
    const id = key.slice(at.length + 3);
    return isObj(e) && e.tomb !== true && typeof e.seq === "number" && typeof e.by === "string" && typeof e.at === "number" && problemOf(id, e.value) === null
      ? [{ id, value: e.value, seq: e.seq, by: e.by, at: e.at }] : [];
  });
  // The room goes on being read while the Browser is open, so a change that is here says more than when it was opened.
  const readAt = Math.min(now, Math.max(place.at, ...entries.map((e) => e.at)));
  return { me: place.id, place: typeof place.in === "string" && place.in ? place.in : "your team", readAt, entries };
}
