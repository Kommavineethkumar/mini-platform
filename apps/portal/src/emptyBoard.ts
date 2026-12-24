// The row a workspace's sheet opens on while its own board has no task. The Projects page has a card for a workspace only once its
// board has one, but Mini's search and the list of workspaces open any workspace. Pure: sections/Projects.tsx reads and draws.
import { rollupProjects, type ProjectRow, type RollupInput } from "./projects";
import type { OrgTask } from "./types";
import { bare } from "./util";

/** As `rollupProjects` makes it for a board with one finished task, less that task. Undefined for a workspace the person does not have. */
export function emptyBoardRow(input: Omit<RollupInput, "tasks" | "extra" | "summaries">, workspaceId: string): ProjectRow | undefined {
  const workspaces = input.workspaces.filter((w) => bare(w.id) === workspaceId);
  if (!workspaces.length) return undefined;
  const stand: OrgTask = { id: "", title: "", workspaceId, projectId: null, done: true };
  const row = rollupProjects({ ...input, workspaces, tasks: [stand] }).find((r) => r.kind === "workspace");
  return row && { ...row, total: 0, done: 0, pct: 0 };
}
