// A workspace that has no folder yet (CONTRACT § 3.12, `no_workspace_folder`). An app with nothing to work on offers "Set up a
// folder" and asks Mini: a sheet comes up over the app, where the person presses "Make a folder for me" or names one of their
// own. The app cannot make it, and hears nothing back: it looks again when the keyboard comes back to it.
//
//   <Button kind="primary" onClick={() => askForFolder(mini)}>Set up a folder</Button>
//   useEffect(() => (noFolder ? lookForFolder(mini, () => void load("")) : undefined), [noFolder]);

/** Where "Set up a folder" goes. An older Mini opens Settings › Workspaces on that workspace's folder. */
export function folderTarget(workspace: string, now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing opens it again.
  return { app: "core", view: "settings", params: { section: "workspaces", edit: workspace, focus: "folder", n: now } };
}

interface Host {
  context?: { workspace?: string };
  ui: { openView: (req: { app: string; view: string; params: Record<string, unknown> }) => unknown };
  activeInterval?: (fn: () => void, ms: number, opts?: { resume?: "always" }) => () => void;
}

/** Ask the person for this workspace's folder. */
export function askForFolder(m: Host): void {
  const workspace = m.context?.workspace;
  m.ui.openView(workspace ? folderTarget(workspace) : { app: "core", view: "settings", params: { section: "workspaces" } });
}

/** How often to look while there is none and the view is in sight. The keyboard coming back is what usually finds it. */
export const FOLDER_LOOK_MS = 3000;

/** Call `look` when the folder may have come: the keyboard is back in the app, or a moment has passed. Gives back the way to stop. */
export function lookForFolder(m: Pick<Host, "activeInterval">, look: () => void): () => void {
  const off = m.activeInterval?.(look, FOLDER_LOOK_MS, { resume: "always" });
  window.addEventListener("focus", look);
  return () => { off?.(); window.removeEventListener("focus", look); };
}
