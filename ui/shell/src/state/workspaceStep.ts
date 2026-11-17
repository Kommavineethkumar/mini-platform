import { contexts, switchContext } from "./store";
import { adjacentWorkspace, orderedWorkspaces, type WorkspaceTarget } from "./workspaceStepModel";

export { adjacentWorkspace, orderedWorkspaces, type WorkspaceTarget };

/** Switch to the next (+1) or previous (-1) workspace, if more than one exists. */
export function stepWorkspace(delta: -1 | 1): WorkspaceTarget | null {
  const next = adjacentWorkspace(contexts.value, delta);
  if (next) void switchContext(next.context);
  return next;
}
