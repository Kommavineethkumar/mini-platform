// No folder yet (flow APP-FILES-07). The host refuses every host.fs op with `forbidden` and `detail.reason:
// "no_workspace_folder"` when the workspace has no folder or its folder is gone (CONTRACT § 3.12). A Portal (team)
// workspace that has no folder on this device also carries `detail.unboundWorkspace`. This module turns that refusal
// into the empty state Files shows instead of the raw message: why there is nothing to show, in one plain sentence,
// and whether the person can choose a folder from here. Pure, so the three cases are tested without a host.

import { isPersonalWorkspaceId } from "@mini/types/workspace";

/** Files remembers, per workspace (storage.kv is namespaced per app and workspace), that it once listed the folder. */
export const FOLDER_SEEN_KEY = "files.folderSeen";

/** How often Files looks again while the empty state shows and the view is visible, so the tree loads without a reload. */
export const NO_FOLDER_RETRY_MS = 3000;

export type NoFolderKind = "never" | "gone" | "team";

export interface NoFolderReason { unboundWorkspace?: string }

export interface NoFolderView {
  kind: NoFolderKind;
  title: string;
  /** One plain sentence: why there is nothing to show (and, where the person cannot choose, who can). */
  body: string;
  /** Whether "Choose folder" is offered. Never a disabled button: where the person cannot choose, there is none. */
  canChoose: boolean;
}

type Wire = { code?: unknown; message?: unknown; detail?: unknown };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * The host's no-folder refusal, read from an error as it reaches the UI: the host's own detail, or the same detail wrapped
 * by a worker action (`detail.detail`), or, for an older host without the reason, its unchanged message. Anything else
 * (a missing file, a refused permission) is not a no-folder state and gives null.
 */
export function noFolderReason(error: unknown): NoFolderReason | null {
  if (!record(error)) return null;
  const e = error as Wire;
  const outer = record(e.detail) ? e.detail : undefined;
  const inner = outer && record(outer.detail) ? outer.detail : undefined;
  const detail = [outer, inner].find((d) => d?.reason === "no_workspace_folder");
  if (detail) return typeof detail.unboundWorkspace === "string" && detail.unboundWorkspace ? { unboundWorkspace: detail.unboundWorkspace } : {};
  if (e.code === "forbidden" && typeof e.message === "string" && /no folder is available for this app/i.test(e.message)) return {};
  return null;
}

/** A team workspace has the folder the person gave it on this computer (D104), or none. */
export const isTeamWorkspace = (workspace: string | undefined, reason: NoFolderReason) =>
  ((id) => !!id && !isPersonalWorkspaceId(id))(reason.unboundWorkspace ?? workspace);

/** What the empty state says. `hadFolder`: Files listed this workspace's folder before, so it was moved or removed since. */
export function noFolderView(input: { workspace?: string; reason: NoFolderReason; hadFolder: boolean }): NoFolderView {
  // The host names a workspace that has no folder at all, so one that is only missing reads as gone, below.
  if (isTeamWorkspace(input.workspace, input.reason) && (input.reason.unboundWorkspace || !input.hadFolder)) return {
    kind: "team",
    title: "No folder in this workspace",
    body: "This team workspace doesn't have a folder on this computer yet, so Files has nothing to show.",
    canChoose: true,
  };
  if (input.hadFolder && !input.reason.unboundWorkspace) return {
    kind: "gone",
    title: "This workspace's folder is missing",
    body: "The folder this workspace used was moved, renamed or removed, so Files can't find it.",
    canChoose: true,
  };
  return {
    kind: "never",
    title: "No folder in this workspace",
    body: "This workspace doesn't have a folder yet, so Files has nothing to show.",
    canChoose: true,
  };
}

/** Where "Choose folder" goes: the existing folder pick, Settings › Workspaces, opened on this workspace's folder field. */
export function chooseFolderTarget(workspace: string, now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the dialog opens it again.
  return { app: "core", view: "settings", params: { section: "workspaces", edit: workspace, focus: "folder", n: now } };
}
