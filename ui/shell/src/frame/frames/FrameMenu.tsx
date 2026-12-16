// The frame menu: the controls the default chrome shows as buttons (the sidebar's workspace switcher and footer, the top bar's
// pane layouts, arrange, edit layout and agent panel, a pane's Pop out, the sidebar's Add widget) that a theme frame's mock has
// no place for. One button, drawn by each frame with its own class beside its account or tools, opens one kit menu; a frame
// leaves out what it already shows (`omit`). Each entry presses what the default chrome and the palette press (state/ modules,
// the shared workspace menu and the layout picker), so nothing here decides anything. Like the rest of frames/, it never
// imports Frame.tsx, Panes.tsx or `commands` (see registry.ts). When the whole list would pass a menu's budget, the 1 / 2 / 3
// pane rows (which also have Mod+1 to Mod+3 and sit at the top of "Arrange and saved layouts…") wait behind More… at the end
// (menuFold.ts).
import type { ComponentChildren, JSX } from "preact";
import { useState } from "preact/hooks";
import { formatShortcut, MenuItem, MenuSep, Popover } from "@mini/kit";
import { editShortcut, isEditing, toggleEditMode } from "../../state/layoutEdit";
import { openOnStage } from "../../state/stageMode";
import { activeLabel, agentPanelOpen, focused, layout, maxPanes, openCore, setMode, tearOff, toggleAgentPanel } from "../../state/store";
import { LayoutPicker } from "../LayoutPicker";
import { folds } from "../menuFold";
import { MoreFold } from "../MoreFold";
import { WorkspaceMenu } from "../sidebar/WorkspaceMenu";

/** What the menu can hold, in the order it lists them (the pane rows go last, behind More…, when the menu folds). */
export const FRAME_MENU_ENTRIES = ["workspace", "library", "settings", "panes", "arrange", "editLayout", "popOut", "agent", "widget"] as const;
export type FrameMenuEntry = (typeof FRAME_MENU_ENTRIES)[number];

/** The button's name, the same in every frame (tests and the browser checks find it by it). */
export const FRAME_MENU_LABEL = "Workspace, layout and panels";

const WIDTH = 260;

type Open = { kind: "menu" | "workspace" | "arrange"; x: number; y: number; up: boolean } | null;

/** Where a menu opens beside its button: below it, or above it when the button sits in the window's lower half (a rail's
 *  foot); from its left edge in the left half of the window, else ending at its right edge. */
export function anchorOf(r: { left: number; right: number; top: number; bottom: number }, width = WIDTH, win = { w: window.innerWidth, h: window.innerHeight }) {
  const up = r.top > win.h / 2;
  const x = Math.max(8, r.left < win.w / 2 ? r.left : r.right - width);
  return { x, y: up ? r.top - 6 : r.bottom + 6, up };
}

/** Whether the agent app's view is on the stage now, as the top bar's agent button reads it. */
function agentOpen(): boolean {
  return agentPanelOpen.value;
}

function MenuBody({ omit, close, to }: { omit: ReadonlySet<FrameMenuEntry>; close: () => void; to: (kind: "workspace" | "arrange") => void }) {
  const has = (e: FrameMenuEntry) => !omit.has(e);
  const run = (f: () => void) => () => { close(); f(); };
  const mode = Math.min(layout.value.mode, maxPanes.value);
  const f = focused.value;
  const { workspace, project } = activeLabel.value;
  const place = project ? project + " · " + workspace : workspace;
  // Keep the confirmed destination readable without giving this one menu a different width or another row.
  const here = place ? <span style={{ display: "block", whiteSpace: "normal", overflowWrap: "anywhere" }}>Now: {place}</span> : undefined;
  const agent = agentOpen();
  const sections: JSX.Element[][] = [];
  const top: JSX.Element[] = [];
  if (has("workspace")) top.push(<MenuItem key="ws" icon="layers" sub={here} onClick={() => to("workspace")}>Switch workspace…</MenuItem>);
  if (has("library")) top.push(<MenuItem key="lib" icon="grid" onClick={run(() => openOnStage(() => openCore("library")))}>Library</MenuItem>);
  if (has("settings")) top.push(<MenuItem key="set" icon="gear" onClick={run(() => openOnStage(() => openCore("settings")))}>Settings</MenuItem>);
  const counts: JSX.Element[] = [];
  if (has("panes")) {
    for (const m of [1, 2, 3] as const) {
      counts.push(
        <MenuItem key={`p${m}`} icon={m === 1 ? "window" : "columns"} check={mode === m} disabled={m > maxPanes.value} shortcut={formatShortcut(`Mod+${m}`)} onClick={run(() => setMode(m))}>
          {`${m} pane${m > 1 ? "s" : ""}`}
        </MenuItem>,
      );
    }
  }
  const panes: JSX.Element[] = [];
  if (has("arrange")) panes.push(<MenuItem key="arr" icon="split" onClick={() => to("arrange")}>Arrange and saved layouts…</MenuItem>);
  // The editor covers the window and brings its own bar (Cancel, Edit), so the menu only starts it.
  if (has("editLayout")) panes.push(<MenuItem key="edit" icon="edit" disabled={isEditing.value} shortcut={editShortcut()} onClick={run(toggleEditMode)}>Edit layout</MenuItem>);
  if (has("popOut")) panes.push(<MenuItem key="pop" icon="popout" disabled={!f} sub={f ? undefined : "Nothing open to pop out"} onClick={run(() => { if (f) tearOff([f.id]); })}>Pop pane out</MenuItem>);
  const more: JSX.Element[] = [];
  if (has("agent")) more.push(<MenuItem key="ag" icon="agent" agent check={agent} onClick={run(() => openOnStage(toggleAgentPanel))}>{agent ? "Close agent panel" : "Open agent panel"}</MenuItem>);
  if (has("widget")) more.push(<MenuItem key="wd" icon="plus" onClick={run(() => openCore("widgets"))}>Add a widget…</MenuItem>);
  // The pane rows are the rest: in their place while the menu fits its budget, else behind More… at the end.
  const fold = folds(top.length + panes.length + more.length, counts.length);
  if (!fold) panes.unshift(...counts);
  for (const s of [top, panes, more]) if (s.length) sections.push(s);
  return <>{sections.flatMap((s, i) => (i ? [<MenuSep key={`sep${i}`} />, ...s] : s))}{fold && <MoreFold>{counts}</MoreFold>}</>;
}

/**
 * The frame menu's button: a frame draws it with its own class and glyph (`children`) and names what it already shows elsewhere
 * in `omit`. The menu, the workspace switcher and the layout picker open beside it.
 */
export function FrameMenuButton({ class: cls, omit = [], children, tip }: { class: string; omit?: readonly FrameMenuEntry[]; children: ComponentChildren; tip?: boolean }) {
  const [open, setOpen] = useState<Open>(null);
  const skip = new Set(omit);
  const close = () => setOpen(null);
  const press = (e: JSX.TargetedMouseEvent<HTMLButtonElement>) => {
    if (open) { close(); return; }
    setOpen({ kind: "menu", ...anchorOf(e.currentTarget.getBoundingClientRect()) });
  };
  return (
    <>
      <button type="button" class={cls} aria-label={FRAME_MENU_LABEL} title={tip ? undefined : FRAME_MENU_LABEL} data-tip={tip ? FRAME_MENU_LABEL : undefined}
        aria-haspopup="menu" aria-expanded={!!open} data-frame-menu="" onClick={press}>
        {children}
      </button>
      {open?.kind === "menu" && (
        <Popover x={open.x} y={open.y} up={open.up} width={WIDTH} label={FRAME_MENU_LABEL} onClose={close}>
          <MenuBody omit={skip} close={close} to={(kind) => setOpen({ ...open, kind })} />
        </Popover>
      )}
      {open?.kind === "workspace" && <WorkspaceMenu x={open.x} y={open.y} up={open.up} onClose={close} />}
      {open?.kind === "arrange" && <LayoutPicker x={open.x} y={open.y} onClose={close} />}
    </>
  );
}
