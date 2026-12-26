// The sidebar's workspace menu renames or removes the open personal workspace with the dialogs Settings › Workspaces has, and
// "Bring something in" asks for its folder with the same one (`folder`: the dialog opens on that field).
// Which one is up lives here, so the menu does not pull the settings page in (frame/FrameOverlays.tsx loads it when asked).
import { signal } from "@preact/signals";

export interface WorkspaceEdit { id: string; kind: "rename" | "remove" | "folder"; /** What to go on with once the folder is chosen. */ then?: () => void }

export const workspaceEdit = signal<WorkspaceEdit | null>(null);
