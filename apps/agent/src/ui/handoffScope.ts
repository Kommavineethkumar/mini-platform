import type { Context } from "@mini/types";
import type { HandoffScope } from "../core/task-graph";

export function activeHandoffScope(c?: Context): HandoffScope | undefined {
  if (!c?.account || !c.org || !c.project || !c.workspace || c.workspace.startsWith("local:")) return undefined;
  const bare = (id: string) => id.split("/").at(-1) ?? "";
  const org = bare(c.org), project = bare(c.project);
  return org && project ? { account: c.account, workspace: c.workspace, org, project } : undefined;
}
