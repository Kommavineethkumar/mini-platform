// The workspace switcher: this Mac's environments, local workspaces, each organisation's workspaces and projects, a new local
// workspace and joining an organisation. The sidebar's workspace button opens it, and so does the theme frames' menu
// (frames/FrameMenu.tsx), which cannot import Sidebar.tsx: it reaches Panes, which imports the frame registry.
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { EnvironmentList } from "../EnvironmentMenu";
import { contextFor, contexts, newWorkspaceOpen, openCore, switchContext } from "../../state/store";
import { WorkspaceMenuItem } from "./WorkspaceMosaic";
import { keyFor, shortcutOs } from "../../state/shortcuts";
import { formatChord } from "../../state/shortcutsModel";
import { orderedWorkspaces, stepWorkspace } from "../../state/workspaceStep";

/** A command's key as the shortcuts sheet writes it, or nothing when the person removed it. */
const keyOf = (cmd: string): string | undefined => { const k = keyFor(cmd); return k ? formatChord(k, shortcutOs) : undefined; };

/** `up`: (x, y) is the menu's bottom-left corner, for a button low in the window. */
export function WorkspaceMenu({ x, y, up, onClose }: { x: number; y: number; up?: boolean; onClose: () => void }) {
  const t = contexts.value;
  const act = t?.active;
  const go = (c: Parameters<typeof contextFor>[0]) => () => { onClose(); if (c.workspace !== act?.workspace || c.project !== act?.project) void switchContext(contextFor(c)); };
  return (
    <Popover x={x} y={y} up={up} width={284} onClose={onClose} label="Switch workspace">
      <EnvironmentList onClose={onClose} />
      <div class="sb-mh">Local</div>
      {t?.local.map((w) => <WorkspaceMenuItem key={w.id} seed={w.id} check={act?.workspace === w.id} onClick={go({ workspace: w.id })}>{w.name}</WorkspaceMenuItem>)}
      {t?.accounts.map((a) => (
        <div key={a.id}>
          <MenuSep />
          <div class="sb-mh"><span class="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.user.email}</span>{a.status && a.status !== "ok" && a.status !== "connected" && <span style={{ color: "var(--warn-ink)", fontWeight: "var(--fw-medium)" }}>{a.status}</span>}</div>
          {a.orgs.map((o) => (
            <div key={o.id}>
              <div style={{ padding: "var(--sp-15) var(--sp-2) var(--sp-05)", fontSize: "var(--fs-sm)", display: "flex", alignItems: "center", gap: "var(--sp-15)" }}><Icon name="org" size={13} /><b style={{ fontWeight: "var(--fw-semibold)" }}>{o.name}</b><span class="muted">{o.role}</span></div>
              {o.workspaces.map((w) => (
                <div key={w.id}>
                  <WorkspaceMenuItem seed={w.id} indent={10} check={act?.workspace === w.id && !act?.project} onClick={go({ account: a.id, org: o.id, workspace: w.id })}>{w.name}</WorkspaceMenuItem>
                  {w.projects.map((p) => <MenuItem key={p.id} icon="flag" indent={26} check={act?.workspace === w.id && act?.project === p.id} onClick={go({ account: a.id, org: o.id, workspace: w.id, project: p.id })}>{p.name}</MenuItem>)}
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
      <MenuSep />
      {/* Flow ACC-10: step through the workspaces from here too; the toast after it names where you landed. */}
      {orderedWorkspaces(t).length > 1 && <>
        <MenuItem icon="right" shortcut={keyOf("workspaceNext")} onClick={() => { onClose(); void stepWorkspace(1); }}>Next workspace</MenuItem>
        <MenuItem icon="left" shortcut={keyOf("workspacePrev")} onClick={() => { onClose(); void stepWorkspace(-1); }}>Previous workspace</MenuItem>
        <MenuSep />
      </>}
      <MenuItem icon="plus" onClick={() => { onClose(); newWorkspaceOpen.value = true; }}>New local workspace…</MenuItem>
      <MenuItem icon="org" onClick={() => { onClose(); openCore("settings", "accounts"); }}>Join an organisation…</MenuItem>
    </Popover>
  );
}
