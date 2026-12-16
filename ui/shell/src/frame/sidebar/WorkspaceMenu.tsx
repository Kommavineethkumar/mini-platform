// The workspace switcher: local workspaces, each organisation's workspaces and projects, and a new local workspace. The
// sidebar's workspace button opens it, and so does the theme frames' menu (frames/FrameMenu.tsx), which cannot import
// Sidebar.tsx: it reaches Panes, which imports the frame registry. The environments and joining an organisation live in the
// account menu (AccountMenu.tsx). A long list shows the open workspace and the next few, and the rest wait behind More….
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { contextFor, contexts, newWorkspaceOpen, switchContext } from "../../state/store";
import { WorkspaceMenuItem } from "./WorkspaceMosaic";
import { keyFor, shortcutOs } from "../../state/shortcuts";
import { formatChord } from "../../state/shortcutsModel";
import { orderedWorkspaces, stepWorkspace } from "../../state/workspaceStep";
import { MORE_LABEL, useMoreFold } from "../menuFold";
import { useRevealFocus } from "./revealFocus";

/** How many workspaces besides the open one show before More…. Mini keeps no record of when a workspace was last used, so
 *  these are the ones that follow it in the menu's own order. */
export const WORKSPACE_ROWS = 5;

/** A command's key as the shortcuts sheet writes it, or nothing when the person removed it. */
const keyOf = (cmd: string): string | undefined => { const k = keyFor(cmd); return k ? formatChord(k, shortcutOs) : undefined; };

const readableName = (value: string): string => value.trim().normalize("NFC").toLowerCase();

/** Only add a scope to a repeated project name; choose the shortest qualifier that distinguishes its row. */
function projectQualifier(scope: readonly string[], matches: readonly (readonly string[])[] | undefined): string | undefined {
  if (!matches || matches.length < 2) return;
  const keys = scope.map(readableName);
  for (let length = 1; length <= keys.length; length++) {
    const prefix = keys.slice(0, length);
    if (prefix.some((key) => !key)) continue;
    if (matches.filter((peer) => prefix.every((key, i) => key === readableName(peer[i]))).length === 1) {
      return scope.slice(0, length).join(" · ");
    }
  }
}

/** `up`: (x, y) is the menu's bottom-left corner, for a button low in the window. */
export function WorkspaceMenu({ x, y, up, onClose }: { x: number; y: number; up?: boolean; onClose: () => void }) {
  const t = contexts.value;
  const act = t?.active;
  // Compare all known choices, including the ones behind More…, so a row keeps its name when expanded.
  const projectScopes = new Map<string, string[][]>();
  for (const a of t?.accounts ?? []) for (const o of a.orgs) for (const w of o.workspaces) for (const p of w.projects) {
    const key = readableName(p.name);
    const peers = projectScopes.get(key) ?? [];
    peers.push([w.name, o.name, a.user.email]);
    projectScopes.set(key, peers);
  }
  const go = (c: Parameters<typeof contextFor>[0]) => () => { onClose(); if (c.workspace !== act?.workspace || c.project !== act?.project) void switchContext(contextFor(c)); };
  const [all, showAll] = useMoreFold();
  const keepPlace = useRevealFocus();
  const order = orderedWorkspaces(t).map((w) => w.context.workspace);
  // A More… row in place of one workspace saves nothing (menuFold.ts): it only folds when two or more would wait.
  const fold = !all && order.length - (WORKSPACE_ROWS + 1) > 1;
  const onAt = Math.max(0, order.indexOf(act?.workspace ?? ""));
  const near = new Set(fold ? Array.from({ length: WORKSPACE_ROWS + 1 }, (_, i) => order[(onAt + i) % order.length]) : order);
  const shows = (id: string) => near.has(id);
  const local = t?.local.filter((w) => shows(w.id)) ?? [];
  return (
    <Popover x={x} y={y} up={up} width={284} onClose={onClose} label="Switch workspace">
      {local.length > 0 && <div class="sb-mh">Local</div>}
      {local.map((w) => <WorkspaceMenuItem key={w.id} seed={w.id} check={act?.workspace === w.id} onClick={go({ workspace: w.id })}>{w.name}</WorkspaceMenuItem>)}
      {t?.accounts.filter((a) => a.orgs.length === 0 || a.orgs.some((o) => o.workspaces.some((w) => shows(w.id)))).map((a, i) => (
        <div key={a.id}>
          {(local.length > 0 || i > 0) && <MenuSep />}
          <div class="sb-mh"><span class="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.user.email}</span>{a.status && a.status !== "ok" && a.status !== "connected" && <span style={{ color: "var(--warn-ink)", fontWeight: "var(--fw-medium)" }}>{a.status}</span>}</div>
          {a.orgs.filter((o) => !fold || o.workspaces.some((w) => shows(w.id))).map((o) => (
            <div key={o.id}>
              <div style={{ padding: "var(--sp-15) var(--sp-2) var(--sp-05)", fontSize: "var(--fs-sm)", display: "flex", alignItems: "center", gap: "var(--sp-15)" }}><Icon name="org" size={13} /><b style={{ fontWeight: "var(--fw-semibold)" }}>{o.name}</b><span class="muted">{o.role}</span></div>
              {o.workspaces.filter((w) => shows(w.id)).map((w) => (
                <div key={w.id}>
                  <WorkspaceMenuItem seed={w.id} indent={10} check={act?.workspace === w.id && !act?.project} onClick={go({ account: a.id, org: o.id, workspace: w.id })}>{w.name}</WorkspaceMenuItem>
                  {w.projects.map((p) => (
                    <MenuItem key={p.id} icon="flag" indent={26} check={act?.workspace === w.id && act?.project === p.id}
                      sub={projectQualifier([w.name, o.name, a.user.email], projectScopes.get(readableName(p.name)))}
                      onClick={go({ account: a.id, org: o.id, workspace: w.id, project: p.id })}>{p.name}</MenuItem>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
      {fold && <MenuItem icon="more" sub={`${order.length - near.size} more workspaces`} onClick={() => { keepPlace(); showAll(); }}>{MORE_LABEL}</MenuItem>}
      <MenuSep />
      {/* Flow ACC-10: step through the workspaces from here too; the toast after it names where you landed. */}
      {order.length > 1 && <>
        <MenuItem icon="right" shortcut={keyOf("workspaceNext")} onClick={() => { onClose(); void stepWorkspace(1); }}>Next workspace</MenuItem>
        <MenuItem icon="left" shortcut={keyOf("workspacePrev")} onClick={() => { onClose(); void stepWorkspace(-1); }}>Previous workspace</MenuItem>
        <MenuSep />
      </>}
      <MenuItem icon="plus" onClick={() => { onClose(); newWorkspaceOpen.value = true; }}>New local workspace…</MenuItem>
    </Popover>
  );
}
