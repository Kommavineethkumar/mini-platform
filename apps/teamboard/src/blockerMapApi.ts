import { mini } from "@mini/sdk";
import { bare } from "./core";

export interface BlockerMapRequest {
  /** These are the exact mounted Host context ids, not another account's bare ids. */
  account: string; org: string; workspace: string; project: string;
  boardId: string; taskId: string;
}

export interface BlockerMapNode {
  id: string;
  title: string;
  columnLabel: string | null;
  state: "done" | "notDone" | "unknown";
}

interface BlockerMap {
  source: BlockerMapNode;
  blockers: BlockerMapNode[];
}

const exactObject = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const text = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.length <= limit && !!value.trim();

function node(value: unknown): BlockerMapNode | undefined {
  if (!exactObject(value, ["id", "title", "columnLabel", "state"])) return;
  const { id, title, columnLabel, state } = value;
  if (!text(id, 128) || !text(title, 400) ||
      (state !== "done" && state !== "notDone" && state !== "unknown")) return;
  if (columnLabel !== null && !text(columnLabel, 80)) return;
  if (columnLabel === null && state !== "unknown") return;
  return { id, title, columnLabel, state };
}

export async function readVisibleBlockerMap(request: BlockerMapRequest): Promise<BlockerMap | undefined> {
  const scope = { orgId: bare(request.org), workspaceId: bare(request.workspace), projectId: bare(request.project), boardId: request.boardId };
  if (!request.account || !request.taskId || Object.values(scope).some(id => !id)) return;
  const query = new URLSearchParams(scope);
  const route = "/api/v1/portal/" + encodeURIComponent(request.account) + "/tasks/" + encodeURIComponent(request.taskId) + "/visible-blockers?" + query;
  const value = await mini.request<unknown>("GET", route, undefined, { cache: "no-store" });
  if (!exactObject(value, ["scope", "source", "blockers"])) return;
  const returned = value.scope;
  if (!exactObject(returned, Object.keys(scope)) || Object.entries(scope).some(([key, id]) => returned[key] !== id)) return;
  const source = node(value.source);
  if (source?.id !== request.taskId || !Array.isArray(value.blockers) || value.blockers.length > 25) return;
  const blockers: BlockerMapNode[] = [];
  const seen = new Set([source.id]);
  for (const raw of value.blockers) {
    const blocker = node(raw);
    if (!blocker || seen.has(blocker.id)) return;
    seen.add(blocker.id);
    blockers.push(blocker);
  }
  return { source, blockers };
}
