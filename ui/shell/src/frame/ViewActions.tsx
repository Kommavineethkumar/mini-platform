// A view's own controls: Pop out and the View options menu. A pane's header carries them among other views; alone on
// the stage (store `soloPane`, the zero-redundancy frame) they move to the top band with the view's name.
// Round two hundred and eleven (docs/dev/SIMPLE_FIRST.md, "A menu shows at most about 10 rows; longer lists open more rows in
// place with a More… row"): with a split pane open and the labs' rows added, the menu ran to 12 or 13 rows. When it would pass
// its budget, the rows that place the view and Close stay, and the less-used rows (Move to another window, Pass this pane…,
// What crossed, Band steps aside…, What Notes can touch, Trust ledger for Notes and Move to workspace…) wait behind one More…
// row, which shows them in place and puts the keyboard on the first of them. Nothing is removed, and a short menu is as before.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { IconButton, MenuItem, MenuSep, Popover, formatShortcut } from "@mini/kit";
import type { ArrangeAction } from "../state/arrange";
import { CORE, columns, type ViewItem } from "../state/layout";
import { closeApp, closeView, dockSpan, itemTitle, layout, maxPanes, moveDialogFor, moveItem, openBeside, openView, peerWindows, popOut, slotsOf } from "../state/store";
import { arrange, arrangeOps } from "./Panes";
import { PaperMenuItems, paperMenuRows } from "./PassingPaper";
import { ChromeMenuItems, chromeMenuRows } from "./ChromeMenu";
import { PaneTouchMenuItem, paneTouchMenuRows } from "./PaneTouch";

export const MENU_W = 252;

/** SIMPLE_FIRST's budget for a menu: about 10 rows. */
export const VIEW_MENU_BUDGET = 10;

/** The words of the row that shows the rest in place. */
export const VIEW_MENU_MORE = "More…";

/** Whether the less-used rows wait behind More…: only when the whole menu would pass its budget, and only when more than one
 *  row would wait (a More… row in place of one row saves nothing). */
export const viewMenuFolds = (core: number, rest: number): boolean => rest > 1 && core + rest > VIEW_MENU_BUDGET;

export function PaneMenu({ item, x, y, onClose }: { item: ViewItem; x: number; y: number; onClose: () => void }) {
  const slots = slotsOf(item);
  const run = (f: () => void) => () => { onClose(); f(); };
  const isApp = item.appId !== CORE;
  const l = layout.value;
  const cols = columns(l);
  const act = (a: ArrangeAction) => run(() => { arrange(a, item.id); });
  const why = (a: ArrangeAction) => { const c = arrangeOps.can(a, item.id); return c.ok ? undefined : c.reason; };
  const left: ArrangeAction = { kind: "movePane", dir: "left" }, right: ArrangeAction = { kind: "movePane", dir: "right" };
  const toPaneAct = { kind: "moveTo", target: { slot: "pane", index: cols.length } } as const;
  const toDockAct = { kind: "moveTo", target: { slot: "dock" } } as const;
  const toSideAct = { kind: "moveTo", target: { slot: "sidebar-panel" } } as const;
  const peers = peerWindows.value;
  const split = item.slot === "pane" && Math.min(l.mode, maxPanes.value) > 1;
  const toPane = item.slot !== "pane" && slots.includes("pane");
  const toDock = item.slot !== "dock" && slots.includes("dock");
  const span = item.slot === "dock" && cols.length > 1;
  const toSide = item.slot !== "sidebar-panel" && slots.includes("sidebar-panel");
  // The rows that place the view, Open in new window and the two ways to close it always show; the rest may wait behind More….
  const core = [slots.includes("full-page"), true, split, split, toPane, toDock, span, toSide, true, true, isApp].filter(Boolean).length;
  const rest = peers.length + paperMenuRows(item) + chromeMenuRows() + paneTouchMenuRows(item) + 1;
  const [more, setMore] = useState(false);
  const folded = !more && viewMenuFolds(core, rest);
  // After More…, the keyboard lands on the first row it showed, never on the page (the More… row itself is gone).
  const mark = useRef<HTMLSpanElement>(null);
  const landed = useRef(false);
  useLayoutEffect(() => {
    if (!more || landed.current) return;
    landed.current = true;
    for (let e = mark.current?.nextElementSibling; e; e = e.nextElementSibling) {
      if (e instanceof HTMLElement && e.getAttribute("role") === "menuitem" && !e.hasAttribute("disabled")) { e.focus({ preventScroll: true }); return; }
    }
  }, [more]);
  return (
    <Popover x={x} y={y} width={MENU_W} onClose={onClose} label="View options">
      {slots.includes("full-page") && <MenuItem icon="window" onClick={run(() => openView({ appId: item.appId, viewId: item.viewId, slot: "full-page", params: item.params }))}>Open as full page</MenuItem>}
      <MenuItem icon="beside" onClick={run(() => openBeside(item.id))}>Open beside</MenuItem>
      {split && (
        <>
          <MenuItem icon="left" disabled={!!why(left)} sub={why(left)} onClick={act(left)}>Move left</MenuItem>
          <MenuItem icon="right" disabled={!!why(right)} sub={why(right)} onClick={act(right)}>Move right</MenuItem>
        </>
      )}
      {toPane && <MenuItem icon="columns" disabled={!!why(toPaneAct)} sub={why(toPaneAct)} onClick={run(() => moveItem(item.id, toPaneAct.target))}>Move to a pane</MenuItem>}
      {toDock && <MenuItem icon="dock" disabled={!!why(toDockAct)} sub={why(toDockAct)} onClick={run(() => moveItem(item.id, toDockAct.target))}>Dock at the bottom</MenuItem>}
      {span && (
        <MenuItem icon="dock" onClick={run(() => dockSpan(l.dockSpan === "all" ? "first" : "all"))}>{l.dockSpan === "all" ? "Dock under the first column" : "Dock under all columns"}</MenuItem>
      )}
      {toSide && <MenuItem icon="sidepanel" disabled={!!why(toSideAct)} sub={why(toSideAct)} onClick={run(() => moveItem(item.id, toSideAct.target))}>Show in sidebar panel</MenuItem>}
      <MenuItem icon="popout" onClick={run(() => popOut({ appId: item.appId, viewId: item.viewId, params: item.params }))}>Open in new window</MenuItem>
      {folded ? <MenuItem icon="more" onClick={() => setMore(true)}>{VIEW_MENU_MORE}</MenuItem> : (
        <>
          <span ref={mark} hidden />
          {peers.map((p) => (
            <MenuItem key={p.windowId} icon="window" onClick={act({ kind: "merge", into: p.windowId })}>Move to {p.title || "window"}{p.hidden ? " (hidden)" : ""}</MenuItem>
          ))}
          <PaperMenuItems item={item} onClose={onClose} />
          <ChromeMenuItems item={item} onClose={onClose} />
          <PaneTouchMenuItem item={item} onClose={onClose} />
          <MenuSep />
          <MenuItem icon="move" onClick={run(() => { moveDialogFor.value = item.id; })}>Move to workspace…</MenuItem>
        </>
      )}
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
