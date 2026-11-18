import { switchContext } from "./store";
import { adjacentWorkspace } from "./workspaceStepModel";

export { adjacentWorkspace, orderedWorkspaces, type WorkspaceTarget } from "./workspaceStepModel";

/** Switch to the next (+1) or previous (-1) workspace, if more than one exists. */
export function stepWorkspace(delta: -1 | 1): Promise<void> {
  return switchContext((tree) => adjacentWorkspace(tree, delta)?.context);
}
