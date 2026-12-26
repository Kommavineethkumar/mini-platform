import { contexts, dismissToast, switchContext, toast } from "./store";
import { keyFor, shortcutOs } from "./shortcuts";
import { formatChord } from "./shortcutsModel";
import { adjacentWorkspace, backCommand, jumpedWords, noWorkspaceWords, orderedWorkspaces, switchedWords, type WorkspaceTarget } from "./workspaceStepModel";

export { adjacentWorkspace, orderedWorkspaces, type WorkspaceTarget } from "./workspaceStepModel";

/** The last step's toast, so quick steps replace it rather than stack one per workspace passed. */
let lastToast: number | null = null;

/**
 * Switch to the next (+1) or previous (-1) workspace, if more than one exists (the shortcut, the palette, the switcher
 * menu and the sidebar swipe all come here). Once the switch has landed, a toast names the workspace now open and the key
 * that goes back (flow ACC-10). Toasts sit in a polite live region, so a screen reader hears it without being cut off.
 */
export async function stepWorkspace(delta: -1 | 1): Promise<void> {
  let target: WorkspaceTarget | null = null;
  await switchContext((tree) => {
    target = adjacentWorkspace(tree, delta);
    return target?.context;
  });
  const went = target as WorkspaceTarget | null;
  const tree = contexts.peek();
  // A refused or failed switch already said why (failToast); say nothing about a workspace that is not open.
  if (!went || tree?.active?.workspace !== went.context.workspace) return;
  const label = orderedWorkspaces(tree).find((w) => w.context.workspace === went.context.workspace)?.label ?? went.label;
  const back = keyFor(backCommand(delta));
  if (lastToast !== null) dismissToast(lastToast);
  lastToast = toast(switchedWords(label, delta, back ? formatChord(back, shortcutOs) : null), { icon: "layers" });
}

/**
 * Switch to the Nth workspace of the switcher's order (the Ctrl+N and Alt+N keys). A number past the end says so and changes
 * nothing; the workspace already open stays as it is, with no notice. Like `stepWorkspace`, the notice follows a switch that
 * landed and replaces the one before it.
 */
export async function goToWorkspace(n: number): Promise<void> {
  const list = orderedWorkspaces(contexts.peek());
  const target = list[n - 1];
  if (!target) {
    if (lastToast !== null) dismissToast(lastToast);
    lastToast = toast(noWorkspaceWords(n, list.length), { icon: "layers" });
    return;
  }
  if (contexts.peek()?.active?.workspace === target.context.workspace) return;
  await switchContext(() => target.context);
  if (contexts.peek()?.active?.workspace !== target.context.workspace) return;
  if (lastToast !== null) dismissToast(lastToast);
  lastToast = toast(jumpedWords(target.label, n), { icon: "layers" });
}
