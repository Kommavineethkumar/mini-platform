// An open project is a shared item (docs/design/collaboration-framework.md, "Shared items"): Mini shows who else has it open, its
// discussion and "Hand to a teammate" in the view's own menu.
//
// Its name is seen by everyone in the workspace or project this view works in. Everyone in a workspace can see its projects, so a
// project is named only where that holds: in its own workspace, or in itself. The other pages of the Portal are the person's own
// view of the organisation, and pages under Shared have readers of their own, so neither is named here.
import { useEffect } from "preact/hooks";
import type { Context } from "@mini/types";
import type { SharedItem } from "@mini/types/sharedItem";
import { mini } from "./host";
import type { ProjectRow } from "./projects";
import type { Session } from "./session";
import { bare } from "./util";

const PREFIX = "project:";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** What the team sees of an open project, or null where it must not be named. */
export function sharedProject(row: Pick<ProjectRow, "kind" | "projectId" | "workspaceId" | "name">, s: { account: string; org: { id: string } }, at: Context | undefined): SharedItem | null {
  if (row.kind !== "project" || !row.projectId || !ID.test(bare(row.projectId))) return null;
  if (!at || at.account !== s.account || !at.org || bare(at.org) !== bare(s.org.id) || bare(at.workspace) !== bare(row.workspaceId)) return null;
  if (at.project && bare(at.project) !== bare(row.projectId)) return null;
  return { key: PREFIX + bare(row.projectId), title: row.name };
}

/** The project a teammate's key names, or null. Whether it exists, and is the person's to see, the Portal says. */
export function projectOfKey(key: string): string | null {
  const id = key.startsWith(PREFIX) ? key.slice(PREFIX.length) : "";
  return ID.test(id) ? id : null;
}

/** Where this view works now, or undefined before Mini has said. */
function here(): Context | undefined {
  try { return mini.context; } catch { return undefined; }
}

/**
 * The person changed the open project, for "What changed": said once the Portal has taken it. Mini hears nothing when no project is
 * named (`sharedProject`). What a check-in or milestone says stays out of it.
 */
export const projectDid = (words: string): void => { mini.shared?.did?.(words); };

/** Tell Mini which project is open, for as long as it is. */
export function useSharedProject(row: ProjectRow, s: Pick<Session, "account" | "org">): void {
  useEffect(() => {
    const say = () => mini.shared?.show(sharedProject(row, s, here()));
    say();
    return mini.on?.("context", say);
  }, [row.kind, row.projectId, row.workspaceId, row.name, s.account, s.org.id]);
  useEffect(() => () => mini.shared?.show(null), []);
}
