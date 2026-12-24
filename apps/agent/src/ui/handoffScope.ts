import type { Context } from "@mini/types";
import { isTeamWorkspace } from "@mini/types/workspace";
import type { HandoffScope } from "../core/task-graph";

export function activeHandoffScope(c?: Context): HandoffScope | undefined {
  if (!isTeamWorkspace(c) || !c.org || !c.project) return undefined;
  const bare = (id: string) => id.split("/").at(-1) ?? "";
  const org = bare(c.org), project = bare(c.project);
  return org && project ? { account: c.account, workspace: c.workspace, org, project } : undefined;
}
