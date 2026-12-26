// The two kinds of workspace, and the one way to tell them apart (docs/design/workspaces.md). The Rust side is
// crates/mini-contract/src/workspace.rs; both run sdk/js/contract/workspace.cases.json. Change the three together.
//
// A workspace is a place to work. It is `personal` (the person's own, on this computer, never shared) or `team` (an
// organisation's, on its portal, with members). A project is a part of a team workspace. An agent has no kind of its own: its
// session works inside one of these two.
//
// This says where the person is. Where an app keeps its data can differ: a "personal copy" works on the person's own data
// while the window stays in the team workspace. An app that reads or writes shared data asks `mini.collab.scope()`.
//
// Pure, and imports nothing, so workers can bundle it.

export type WorkspaceKind = "personal" | "team";

/** The parts of a `Context` the kind depends on. */
export interface WorkspaceAt { account?: string | null; workspace?: string | null }

/** The account Mini keeps on its own portal for personal workspaces (mail for the person's bots). It is never a team. */
export const PERSONAL_ACCOUNT_ID = "acct_personal";
/** How long a workspace's name may be, in characters as people count them (code points). */
export const WORKSPACE_NAME_MAX = 80;

/** Whether an id alone names a personal workspace. With a context in hand, ask `workspaceKind`. */
export const isPersonalWorkspaceId = (id: string | null | undefined): boolean => !!id && id.startsWith("local:");

/** In a team workspace: signed in to an organisation's portal, and in one of its workspaces. */
export function isTeamWorkspace<T extends WorkspaceAt>(at: T | null | undefined): at is T & { account: string; workspace: string } {
  return !!at?.account && at.account !== PERSONAL_ACCOUNT_ID && !!at.workspace && !isPersonalWorkspaceId(at.workspace);
}

/** The kind of workspace a context is in. Anything that is not surely a team's is personal, so nothing is shared by mistake. */
export const workspaceKind = (at: WorkspaceAt | null | undefined): WorkspaceKind => (isTeamWorkspace(at) ? "team" : "personal");

/** A name as it is kept: trimmed, 1 to `WORKSPACE_NAME_MAX` characters. Null when it cannot be one. */
export function workspaceName(name: string): string | null {
  const n = name.trim();
  return n && [...n].length <= WORKSPACE_NAME_MAX ? n : null;
}
