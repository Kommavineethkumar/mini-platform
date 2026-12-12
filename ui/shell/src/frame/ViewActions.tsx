// A view's own controls: Pop out and the View options menu. A pane's header carries them among other views; alone on
// the stage (store `soloPane`, the zero-redundancy frame) they move to the top band with the view's name.
import { useState } from "preact/hooks";
import { IconButton, MenuItem, MenuSep, Popover, formatShortcut } from "@mini/kit";
import type { ArrangeAction } from "../state/arrange";
import { CORE, columns, type ViewItem } from "../state/layout";
import { closeApp, closeView, dockSpan, itemTitle, layout, maxPanes, moveDialogFor, moveItem, openBeside, openView, peerWindows, popOut, slotsOf } from "../state/store";
import { arrange, arrangeOps } from "./Panes";
import { PaperMenuItems } from "./PassingPaper";
import { ChromeMenuItems } from "./ChromeMenu";
import { PaneTouchMenuItem } from "./PaneTouch";

const MENU_W = 252;

export function PaneMenu({ item, x, y, onClose }: { item: ViewItem; x: number; y: number; onClose: () => void }) {
  const slots = slotsOf(item);
  const run = (f: () => void) => () => { onClose(); f(); };
  const isApp = item.appId !== CORE;
  const l = layout.value;
  const cols = columns(l);
  const act = (a: ArrangeAction) => run(() => { arrange(a, item.id); });
  const why = (a: ArrangeAction) => { const c = arrangeOps.can(a, item.id); return c.ok ? undefined : c.reason; };
  const left: ArrangeAction = { kind: "movePane", dir: "left" }, right: ArrangeAction = { kind: "movePane", dir: "right" };
  const peers = peerWindows.value;
  return (
    <Popover x={x} y={y} width={MENU_W} onClose={onClose} label="View options">
      {slots.includes("full-page") && <MenuItem icon="window" onClick={run(() => openView({ appId: item.appId, viewId: item.viewId, slot: "full-page", params: item.params }))}>Open as full page</MenuItem>}
      <MenuItem icon="beside" onClick={run(() => openBeside(item.id))}>Open beside</MenuItem>
      {item.slot === "pane" && Math.min(l.mode, maxPanes.value) > 1 && (
        <>
          <MenuItem icon="left" disabled={!!why(left)} sub={why(left)} onClick={act(left)}>Move left</MenuItem>
          <MenuItem icon="right" disabled={!!why(right)} sub={why(right)} onClick={act(right)}>Move right</MenuItem>
        </>
      )}
      {item.slot !== "pane" && slots.includes("pane") && <MenuItem icon="columns" onClick={run(() => moveItem(item.id, { slot: "pane", index: columns(layout.value).length }))}>Move to a pane</MenuItem>}
      {item.slot !== "dock" && slots.includes("dock") && <MenuItem icon="dock" onClick={run(() => moveItem(item.id, { slot: "dock" }))}>Dock at the bottom</MenuItem>}
      {item.slot === "dock" && cols.length > 1 && (
        <MenuItem icon="dock" onClick={run(() => dockSpan(l.dockSpan === "all" ? "first" : "all"))}>{l.dockSpan === "all" ? "Dock under the first column" : "Dock under all columns"}</MenuItem>
      )}
      {item.slot !== "sidebar-panel" && slots.includes("sidebar-panel") && <MenuItem icon="sidepanel" onClick={run(() => moveItem(item.id, { slot: "sidebar-panel" }))}>Show in sidebar panel</MenuItem>}
      <MenuItem icon="popout" onClick={run(() => popOut({ appId: item.appId, viewId: item.viewId, params: item.params }))}>Open in new window</MenuItem>
      {peers.map((p) => (
        <MenuItem key={p.windowId} icon="window" onClick={act({ kind: "merge", into: p.windowId })}>Move to {p.title || "window"}{p.hidden ? " (hidden)" : ""}</MenuItem>
      ))}
      <PaperMenuItems item={item} onClose={onClose} />
      <ChromeMenuItems item={item} onClose={onClose} />
      <PaneTouchMenuItem item={item} onClose={onClose} />
      <MenuSep />
      <MenuItem icon="move" onClick={run(() => { moveDialogFor.value = item.id; })}>Move to workspace…</MenuItem>
      <MenuSep />
      <MenuItem icon="x" shortcut={formatShortcut("Mod+W")} onClick={run(() => closeView(item.id))}>Close view</MenuItem>
      {isApp && <MenuItem icon="trash" danger onClick={run(() => closeApp(item.appId))}>Close and stop the app</MenuItem>}
    </Popover>
  );
}

/** Pop out + View options, wherever the view's name is drawn. The menu opens under its button, kept inside the window.
 *  `popOutButton={false}` leaves out the Pop out icon where space is tight (the top band); the menu still has it as Open in new window. */
export function ViewActions({ item, popOutButton = true }: { item: ViewItem; popOutButton?: boolean }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      {popOutButton && <IconButton icon="popout" label="Pop out" onClick={() => popOut({ appId: item.appId, viewId: item.viewId, params: item.params })} />}
      <IconButton icon="more" label="View options" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - MENU_W), y: r.bottom + 4 }); }} />
      {menu && <PaneMenu item={item} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </>
  );
}

/** A lone view's controls in the top band, on the right after the band's drag space (frame/TopBand.tsx). Simple first: the band
 *  is busy, so only View options shows here; Pop out is its first item, Open in new window. */
export function PaneBandActions({ item }: { item: ViewItem }) {
  return <div class="tb-view nodrag" role="group" aria-label={`${itemTitle(item).app} view`}><ViewActions item={item} popOutButton={false} /></div>;
}
