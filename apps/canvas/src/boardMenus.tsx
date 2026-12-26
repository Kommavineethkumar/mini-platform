// The board toolbar's three small menus (docs/dev/SIMPLE_FIRST.md): the shape picker beside the tool tabs, Arrange for a
// selection, and More, the last control, which holds everything a person needs now and then. Nothing here does any work
// itself: each row calls back into the board, and every row is also a command (Mod+J) and, where it has one, a key.
import { Fragment, type ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { hintText } from "./CommandMenu";
import type { ToolEntry } from "./kinds";
import { ToolIcon } from "./toolIcons";
import { TIDY_ITEMS, TIDY_UP_KEY, needsFor, type TidyAction } from "./Tidy";

type At = { x: number; y: number } | null;

/** A menu that opens under the button that was pressed, and closes when a row is chosen or the kit says so. */
export function useAnchored(): [at: At, toggle: (e: MouseEvent) => void, close: () => void] {
  const [at, setAt] = useState<At>(null);
  const toggle = (e: MouseEvent) => {
    if (at) { setAt(null); return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: r.left, y: r.bottom + 4 });
  };
  return [at, toggle, () => setAt(null)];
}

/** The shape tools that are not tabs: one menu of them, each with its one-key shortcut. `onApps` (Labs) adds things of other apps (ThingPicker.tsx), the last row. */
export function ShapePicker({ tool, shapes, onPick, onApps = null, onMore = null }: { tool: string; shapes: readonly ToolEntry[]; onPick: (value: ToolEntry["value"]) => void; onApps?: (() => void) | null; /** Opens the library (LibraryPanel.tsx). */ onMore?: (() => void) | null }) {
  const [at, toggle, close] = useAnchored();
  return (
    <>
      <IconButton icon="down" label="Pick a shape" active={shapes.some((s) => s.value === tool)} title={`Pick a shape (${shapes.map((s) => s.key.toUpperCase()).join(", ")})`} haspopup="menu" expanded={at !== null} onClick={toggle} />
      {at && (
        <Popover x={at.x} y={at.y} width={220} onClose={close} label="Shapes">
          {shapes.map((s) => (
            <MenuItem key={s.value} check={tool === s.value} selected={tool === s.value} shortcut={s.key.toUpperCase()} onClick={() => { close(); onPick(s.value); }}><span class="shape-pick"><ToolIcon tool={s.value} />{s.label}</span></MenuItem>
          ))}
          {(onMore || onApps) && <MenuSep />}
          {onMore && <MenuItem icon="grid" onClick={() => { close(); onMore(); }}>More shapes and stickers…</MenuItem>}
          {onApps && <><MenuItem icon="plus" onClick={() => { close(); onApps(); }}>Add from your apps…</MenuItem></>}
        </Popover>
      )}
    </>
  );
}

/**
 * Order and tidy the selection: front and back for any selection, tidy up and align for two or more top-level shapes. Distribute
 * needs three, and waits behind "More…", shown in place.
 */
export function ArrangeMenu({ count, loose = count, onOrder, onTidy, onLineUp = null, onStack = null }: { count: number; /** How many shapes Tidy up would move: with one frame selected, those in it. */ loose?: number; onOrder: (side: "front" | "back") => void; onTidy: (a: TidyAction) => void; /** Makes the selection a stack that keeps its spacing; absent when it can't be one. */ onStack?: (() => void) | null; onLineUp?: (() => void) | null }) {
  const [at, toggle, shut] = useAnchored();
  const [showAll, setShowAll] = useState(false);
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { if (showAll) (mark.current?.nextElementSibling as HTMLElement | null)?.focus(); }, [showAll]);
  const close = () => { shut(); setShowAll(false); };
  const tidy = (list: readonly (typeof TIDY_ITEMS)[number][]) => list.map((it) => <MenuItem key={it.label} shortcut={it.keys} onClick={() => { close(); onTidy(it.action); }}>{it.label}</MenuItem>);
  const far = TIDY_ITEMS.filter((it) => "distribute" in it.action && count >= needsFor(it.action));
  return (
    <>
      <IconButton icon="move" label="Arrange" title="Arrange the selected shapes" haspopup="menu" expanded={at !== null} onClick={(e) => { setShowAll(false); toggle(e); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={260} onClose={close} label="Arrange selected shapes">
          <MenuItem icon="up" shortcut="]" onClick={() => { close(); onOrder("front"); }}>Bring to front</MenuItem>
          <MenuItem icon="down" shortcut="[" onClick={() => { close(); onOrder("back"); }}>Send to back</MenuItem>
          {(count >= 2 || (loose >= 2 && onLineUp) || onStack) && <MenuSep />}
          {loose >= 2 && onLineUp && <MenuItem icon="grid" shortcut={TIDY_UP_KEY} onClick={() => { close(); onLineUp(); }}>{count === 1 ? "Tidy up this frame" : "Tidy up"}</MenuItem>}
          {onStack && <MenuItem icon="columns" shortcut="Shift+A" onClick={() => { close(); onStack(); }}>Make a stack</MenuItem>}
          {count >= 2 && tidy(TIDY_ITEMS.filter((it) => "align" in it.action))}
          <span ref={mark} hidden />
          {far.length > 0 && (showAll ? tidy(far) : <MenuItem icon="more" onClick={() => setShowAll(true)}>More…</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

/** One row of the board's More menu. `check` makes it a toggle that shows its state. */
export interface MoreRow { label: string; icon: string; run: () => void; check?: boolean; sub?: ComponentChildren; shortcut?: string; disabled?: boolean; /** The last of its group: a line follows it. */ last?: boolean }

/**
 * "More…" shows the rest of a menu in its place, and the rows take its place for the keyboard too: focus goes to the first of them that
 * can be pressed. `mark` stands right before them.
 */
export function useRestInPlace() {
  const [all, setAll] = useState(false), mark = useRef<HTMLSpanElement>(null), pressed = useRef(false);
  useLayoutEffect(() => {
    if (!all || !pressed.current) return;
    pressed.current = false;
    let el = mark.current?.nextElementSibling ?? null;
    while (el && !el.matches('[role="menuitem"]:not(:disabled)')) el = el.nextElementSibling;
    (el as HTMLElement | null)?.focus();
  }, [all]);
  return { all, mark, show: () => { pressed.current = true; setAll(true); }, fold: () => setAll(false) };
}

/** The board's More menu: the daily rows, a line, the command menu, then "More…" for the rest, shown in place. */
export function BoardMoreMenu({ daily, menu, rest }: { daily: readonly MoreRow[]; menu: MoreRow; rest: readonly MoreRow[] }) {
  const [at, toggle, close] = useAnchored();
  const { all: showAll, mark, show, fold } = useRestInPlace();
  const done = () => { close(); fold(); };
  // A teammate's change can retire the daily action under the keyboard. Close this exact menu instead of
  // leaving it over page focus or moving to a different action. The opener is the way into a fresh menu.
  const opener = useRef<HTMLButtonElement>(null);
  const menuNode = mark.current?.closest('[role="menu"]');
  const owner = menuNode?.ownerDocument;
  const active = owner?.hasFocus() ? owner.activeElement : null;
  const dailyKey = active?.previousElementSibling?.getAttribute("data-canvas-daily");
  const retired = active instanceof HTMLButtonElement && menuNode?.contains(active) &&
    dailyKey !== undefined && dailyKey !== null && !daily.some(d => d.label === dailyKey) ? active : null;
  useLayoutEffect(() => {
    if (!at || !retired || retired.isConnected || !owner?.hasFocus() || owner.activeElement !== owner.body ||
        mark.current?.closest('[role="menu"]') !== menuNode) return;
    // Restore focus while the same document still owns it. The Kit's ordinary popup cleanup then leaves it alone.
    const button = opener.current;
    if (button?.isConnected && button.ownerDocument === owner) button.focus({ preventScroll: true });
    done();
  });
  const row = (r: MoreRow) => (
    <MenuItem key={r.label} icon={r.icon} check={r.check} sub={r.sub} shortcut={r.shortcut} disabled={r.disabled} onClick={() => { done(); r.run(); }}>{r.label}</MenuItem>
  );
  return (
    <>
      <IconButton icon="more" label="More" haspopup="menu" expanded={at !== null} onClick={(e) => {
        if (at) { done(); return; }
        if (e.currentTarget instanceof HTMLButtonElement) opener.current = e.currentTarget;
        toggle(e);
      }} />
      {at && (
        <Popover x={at.x} y={at.y} width={260} onClose={done} label="More">
          {daily.map(r => <Fragment key={r.label}><span hidden data-canvas-daily={r.label} />{row(r)}{r.last && <MenuSep />}</Fragment>)}
          {daily.length > 0 && <MenuSep />}
          {row(menu)}
          <span ref={mark} hidden />
          {rest.length > 0 && (showAll ? rest.map(row) : <MenuItem icon="more" onClick={show}>More…</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

export interface ZoomMenuProps {
  zoom: number;
  /** The zoom is changing (zoomReadout.ts): a thin line under the figure. */
  stirring: boolean;
  /** Something is selected, so "Zoom to selection" applies. */
  selection: boolean;
  onFit: () => void;
  onActual: () => void;
  onSelection: () => void;
  onIn: () => void;
  onOut: () => void;
}

/** The zoom figure in the toolbar, as a menu: fit the board, 100%, the selection, and a step in or out. */
export function ZoomMenu(p: ZoomMenuProps) {
  const [at, toggle, close] = useAnchored();
  const pct = Math.round(p.zoom * 100);
  const run = (fn: () => void) => () => { close(); fn(); };
  return (
    <>
      <Button size="sm" kind="ghost" class="zoom-btn" label={`Zoom, now ${pct}%`} title="Zoom" haspopup="menu" expanded={at !== null} onClick={toggle}>
        <span class="num zoom-readout" data-stirring={p.stirring ? "" : undefined}>{pct}%</span>
        <Icon name="down" size={12} />
      </Button>
      {at && (
        <Popover x={at.x} y={at.y} width={260} onClose={close} label="Zoom">
          <MenuItem icon="fit" shortcut={hintText("Shift+1")} onClick={run(p.onFit)}>Zoom to fit</MenuItem>
          <MenuItem icon="search" shortcut={hintText("Shift+0")} check={pct === 100} onClick={run(p.onActual)}>Zoom to 100%</MenuItem>
          {p.selection && <MenuItem icon="eye" shortcut={hintText("Shift+2")} onClick={run(p.onSelection)}>Zoom to selection</MenuItem>}
          <MenuSep />
          <MenuItem icon="plus" shortcut={hintText("Mod+=")} onClick={run(p.onIn)}>Zoom in</MenuItem>
          <MenuItem icon="minus" shortcut={hintText("Mod+-")} onClick={run(p.onOut)}>Zoom out</MenuItem>
        </Popover>
      )}
    </>
  );
}
