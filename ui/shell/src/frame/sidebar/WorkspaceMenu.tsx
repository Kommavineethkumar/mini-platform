// The workspace switcher: personal workspaces, each organisation's workspaces and projects, and a new personal workspace. The
// sidebar's workspace button opens it, and so does the theme frames' menu (frames/FrameMenu.tsx), which cannot import
// Sidebar.tsx: it reaches Panes, which imports the frame registry. The environments and joining an organisation live in the
// account menu (AccountMenu.tsx). The open workspace can be renamed or removed here when it is a personal one: a team's is managed
// by its organisation, and in its place the menu has the team's shelf (docs/design/collaboration-framework.md, "Team shelf"). A long
// list shows the open workspace and the few used last, and the rest wait behind More….
import { useLayoutEffect, useRef } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { contextFor, contexts, navigate, newWorkspaceOpen, switchContext } from "../../state/store";
import { openShelf, placeName } from "../../state/teamShelf";
import { openProjectPage, projectHere } from "../../state/projectPage";
import { hasShelf } from "../../state/teamSize";
import { activeTeamScope } from "../../state/itemDiscussions";
import { TeamMark } from "./TeamMark";
import { WorkspaceMenuItem } from "./WorkspaceMosaic";
import { keyFor, shortcutOs } from "../../state/shortcuts";
import { formatChord, workspaceGoCommand, WORKSPACE_JUMPS } from "../../state/shortcutsModel";
import { canSplitWorkspaces, openOtherWorkspace, otherWorkspaces } from "../../state/otherWorkspace";
import { accountStatus } from "../../pages/settings/accountsLogic";
import { workspaceEdit, type WorkspaceEdit } from "../../state/workspaceEdit";
import { orderedWorkspaces, stepWorkspace } from "../../state/workspaceStep";
import { nearWorkspaces, recentWorkspaces } from "../../state/workspaceRecent";
import { MORE_LABEL, useMoreFold } from "../menuFold";
import { MenuRoom } from "./MenuRoom";

/** How many workspaces besides the open one show before More…: the ones used last, then the ones that follow it in the menu's own order. */
export const WORKSPACE_ROWS = 5;

/** A command's key as the shortcuts sheet writes it, or nothing when the person removed it. */
const keyOf = (cmd: string): string | undefined => { const k = keyFor(cmd); return k ? formatChord(k, shortcutOs) : undefined; };
/** The key that jumps to a workspace, by its place in the switcher (the first nine have one). */
const jumpKey = (order: readonly string[], id: string): string | undefined => {
  const i = order.indexOf(id);
  return i >= 0 && i < WORKSPACE_JUMPS ? keyOf(workspaceGoCommand(i + 1)) : undefined;
};
const workspaceItems = (menu: Element) => [...menu.querySelectorAll<HTMLButtonElement>('button.ws-mi[role="menuitem"]:not(:disabled):not([aria-disabled="true"])')];

/** `up`: (x, y) is the menu's bottom-left corner, for a button low in the window. */
export function WorkspaceMenu({ x, y, up, onClose }: { x: number; y: number; up?: boolean; onClose: () => void }) {
  const t = contexts.value;
  const act = t?.active;
  const go = (c: Parameters<typeof contextFor>[0]) => () => { onClose(); if (c.workspace !== act?.workspace || c.project !== act?.project) void switchContext(contextFor(c)); };
  const [all, showAll] = useMoreFold();
  const moreLabel = useRef<HTMLSpanElement>(null);
  const revealFocus = useRef<{ menu: Element; visible: Set<HTMLButtonElement> }>();
  const reveal = () => {
    const trigger = moreLabel.current?.closest('button[role="menuitem"]');
    const menu = trigger?.closest('[role="menu"]');
    if (menu && trigger === menu.ownerDocument.activeElement) {
      revealFocus.current = { menu, visible: new Set(workspaceItems(menu)) };
    }
    showAll();
  };
  useLayoutEffect(() => {
    const saved = revealFocus.current;
    revealFocus.current = undefined;
    // The visible window can wrap, so the newly revealed rows may precede More's old position.
    // Do not take focus back if a newer interaction has already placed it elsewhere.
    if (!saved?.menu.isConnected || saved.menu.ownerDocument.activeElement !== saved.menu.ownerDocument.body) return;
    workspaceItems(saved.menu).find((row) => !saved.visible.has(row))?.focus();
  }, [all]);
  const order = orderedWorkspaces(t).map((w) => w.context.workspace);
  // A More… row in place of one workspace saves nothing (menuFold.ts): it only folds when two or more would wait.
  const fold = !all && order.length - (WORKSPACE_ROWS + 1) > 1;
  const here = act?.workspace ?? "";
  const near = new Set(fold ? nearWorkspaces(order, here, recentWorkspaces.value, WORKSPACE_ROWS + (order.includes(here) ? 0 : 1)) : order);
  if (fold && order.includes(here)) near.add(here);
  const shows = (id: string) => near.has(id);
  const local = t?.local.filter((w) => shows(w.id)) ?? [];
  const mine = t?.local.find((w) => w.id === act?.workspace);
  const team = hasShelf.value ? activeTeamScope.value : null;
  const project = projectHere.value;
  const edit = (kind: WorkspaceEdit["kind"]) => () => { onClose(); if (mine) workspaceEdit.value = { id: mine.id, kind }; };
  return (
    <Popover x={x} y={y} up={up} width={284} onClose={onClose} label="Switch workspace">
      <MenuRoom shows={all}>
      {local.length > 0 && <div class="sb-mh">Personal</div>}
      {local.map((w) => <WorkspaceMenuItem key={w.id} seed={w.id} check={act?.workspace === w.id} shortcut={jumpKey(order, w.id)} onClick={go({ workspace: w.id })}>{w.name}</WorkspaceMenuItem>)}
      {t?.accounts.filter((a) => a.orgs.length === 0 || a.orgs.some((o) => o.workspaces.some((w) => shows(w.id)))).map((a, i) => (
        <div key={a.id}>
          {(local.length > 0 || i > 0) && <MenuSep />}
          <div class="sb-mh"><span class="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.user.email}</span>{a.status && a.status !== "ok" && accountStatus(a.status).kind === "warn" && <span style={{ color: "var(--warn-ink)", fontWeight: "var(--fw-medium)" }}>{accountStatus(a.status).label}</span>}</div>
          {a.orgs.filter((o) => !fold || o.workspaces.some((w) => shows(w.id))).map((o) => (
            <div key={o.id}>
              <div style={{ padding: "var(--sp-15) var(--sp-2) var(--sp-05)", fontSize: "var(--fs-sm)", display: "flex", alignItems: "center", gap: "var(--sp-15)" }}><TeamMark org={o} /><b style={{ fontWeight: "var(--fw-semibold)" }}>{o.name}</b><span class="muted">{o.role}</span></div>
              {o.workspaces.filter((w) => shows(w.id)).map((w) => (
                <div key={w.id}>
                  <WorkspaceMenuItem seed={w.id} indent={10} shortcut={jumpKey(order, w.id)} check={act?.workspace === w.id && !act?.project} onClick={go({ account: a.id, org: o.id, workspace: w.id })}>{w.name}</WorkspaceMenuItem>
                  {w.projects.map((p) => <MenuItem key={p.id} icon="flag" indent={26} sub={p.sharedFrom ? `Shared by ${p.sharedFrom}` : undefined} check={act?.workspace === w.id && act?.project === p.id} onClick={go({ account: a.id, org: o.id, workspace: w.id, project: p.id })}>{p.name}</MenuItem>)}
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
      {fold && <MenuItem icon="more" sub={`${order.length - near.size} more workspaces`} onClick={reveal}><span ref={moreLabel}>{MORE_LABEL}</span></MenuItem>}
      </MenuRoom>
      <MenuSep />
      {/* Flow ACC-10: step through the workspaces from here too; the toast after it names where you landed. */}
      {order.length > 1 && <>
        <MenuItem icon="right" shortcut={keyOf("workspaceNext")} onClick={() => { onClose(); void stepWorkspace(1); }}>Next workspace</MenuItem>
        <MenuItem icon="left" shortcut={keyOf("workspacePrev")} onClick={() => { onClose(); void stepWorkspace(-1); }}>Previous workspace</MenuItem>
        <MenuItem icon="map" onClick={() => { onClose(); navigate("map"); }}>See them all on the map</MenuItem>
        {canSplitWorkspaces.value && <MenuItem icon="beside" onClick={() => { onClose(); openOtherWorkspace(order.length === 2 ? { context: otherWorkspaces.peek()[0]?.context } : {}); }}>Show another workspace beside this</MenuItem>}
        <MenuSep />
      </>}
      {project && <MenuItem icon="flag" sub={`Everything about ${project.name} in one place`} onClick={() => { onClose(); openProjectPage(); }}>Project page</MenuItem>}
      {team && <MenuItem icon="bookmark" sub={`What people in ${placeName(team)} are working from`} onClick={() => { onClose(); openShelf(); }}>Team shelf</MenuItem>}
      <MenuItem icon="plus" onClick={() => { onClose(); newWorkspaceOpen.value = true; }}>New personal workspace…</MenuItem>
      {mine && <MenuItem icon="edit" onClick={edit("rename")}>Rename this workspace…</MenuItem>}
      {mine && (t?.local.length ?? 0) > 1 && <MenuItem icon="trash" danger onClick={edit("remove")}>Remove this workspace…</MenuItem>}
    </Popover>
  );
}
