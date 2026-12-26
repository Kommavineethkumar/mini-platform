// Spaces and folders in the sidebar (docs/design/spaces.md): the row of spaces, a folder's tile and the apps it opens on, their menus, and
// what follows the pointer while a tile is carried (spacesDrag.ts). What they show and do is state/spaces.ts; the app tiles themselves are the
// sidebar's own (Sidebar.tsx AppButton), handed in as `app`, so an app is the same button in a folder as beside it.
import { signal } from "@preact/signals";
import type { ComponentChildren, JSX, RefObject } from "preact";
import { createPortal } from "preact/compat";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Icon, MenuGroup, MenuItem, MenuSep, Popover, useMenuGroups, useRovingGrid, useTooltip } from "@mini/kit";
import { api, type ShellApp } from "../../api/client";
import { groupWords, waitsIn, type GroupWaits } from "../../state/appWaits";
import { categoryIcon, launcherApps } from "../../state/launcher";
import { chordLabel, keyShown } from "../../state/shortcuts";
import { spaceGoCommand } from "../../state/shortcutsModel";
import {
  canAddSpace, changeFolder, deleteSpace, folderOpen, goToSpace, homeOfTab, keepTabsIn, moveSpaceBy, naming, putApp, sendTo, setFolderOpen, spaceAsk, spaceHere, spaces, spacesNow, stepTile, switchedTo, takeApart, takeOut,
} from "../../state/spaces";
import { activeSpace, appsOf, foldersOf, folderWith, isFolder, itemId, MAX_SPACE_NAME, SPACE_COLORS, SPACE_JUMPS, type Folder, type Space, type SpaceItem } from "../../state/spacesModel";
import { colorOf, type SbEntry } from "../../state/sidebarModel";
import { appById, focused } from "../../state/store";
import { isRowMenuKey } from "../palette/pins";
import { GroupPeek, TileMarks, usePeek } from "./AppPeek";
import { canPin, endDrag, pinThese, sbDrag, sbDragAll } from "./dnd";
import { beginTileDrag, carrying, carryAt, carryOver, tileMarks } from "./spacesDrag";
import "./spaces.css";

const ink = (color: string) => ({ "--sp": colorOf("", color) });
const cap = (c: string) => c.charAt(0).toUpperCase() + c.slice(1);
/** The strip's columns (sidebar.css .sb-pins). */
export const TILE_COLS = 5;
/** A row's way in is its menu too, by the menu key at the button's lower left. */
const menuKey = (open: (x: number, y: number) => void) => (e: KeyboardEvent) => {
  if (!isRowMenuKey(e)) return false;
  e.preventDefault();
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  open(r.left, r.bottom);
  return true;
};
/** After a tile moved, the keyboard stays on it: it is drawn in a new place, also in or out of a folder. */
function keepOn(selector: string): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`.sidebar ${selector}`)?.focus({ preventScroll: false }));
}
const tileButton = (id: string) => `[data-tile="${CSS.escape(id)}"] [data-grid-focus], [data-tile="${CSS.escape(id)}"][data-grid-focus]`;
/** Alt with an arrow takes a tile one place on, as it does for a pinned tab beside it. */
export function tileKeys(id: string, e: KeyboardEvent): boolean {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return false;
  e.preventDefault();
  e.stopPropagation();
  const rtl = getComputedStyle(e.currentTarget as HTMLElement).direction === "rtl";
  if (stepTile(id, (e.key === "ArrowRight") !== rtl ? 1 : -1)) keepOn(tileButton(id));
  return true;
}

// ---------------------------------------------------------------- menus

/** Type a folder's name where it stands: it opens for it. */
function rename(id: string): void { setFolderOpen(id, true); naming.value = id; }

interface At { x: number; y: number }

/** The spaces to go to, and what to do with the one in front. */
export function SpacesMenu({ at, onClose }: { at: At; onClose: () => void }) {
  const s = spacesNow(), here = activeSpace(s);
  const run = (f: () => void) => () => { onClose(); f(); };
  return (
    <Popover x={at.x} y={at.y} width={236} onClose={onClose} label="Spaces">
      <div class="sb-mh">Spaces</div>
      {s.spaces.map((x, i) => (
        <MenuItem key={x.id} icon={x.icon} check={x.id === s.active} sub={x.id === s.active ? undefined : groupWords(waitsIn(appsOf(x.items))) || undefined} shortcut={i < SPACE_JUMPS ? chordLabel(spaceGoCommand(i + 1)) : undefined} onClick={run(() => goToSpace(x.id))}>{x.name}</MenuItem>
      ))}
      <MenuSep />
      {canAddSpace() && <MenuItem icon="plus" onClick={run(() => { spaceAsk.value = { kind: "space" }; })}>New space…</MenuItem>}
      <MenuItem icon="edit" onClick={run(() => { spaceAsk.value = { kind: "space", id: here.id }; })}>{`Edit ${here.name}…`}</MenuItem>
    </Popover>
  );
}

/** One space's own menu (right press, or the menu key). */
function SpaceMenu({ at, space, onClose }: { at: At; space: Space; onClose: () => void }) {
  const s = spacesNow(), i = s.spaces.findIndex((x) => x.id === space.id);
  const run = (f: () => void) => () => { onClose(); f(); };
  return (
    <Popover x={at.x} y={at.y} width={224} onClose={onClose} label={`${space.name} menu`}>
      <MenuItem icon="edit" onClick={run(() => { spaceAsk.value = { kind: "space", id: space.id }; })}>Name, icon and colour…</MenuItem>
      {i > 0 && <MenuItem icon="left" shortcut="Alt+ArrowLeft" onClick={run(() => moveSpaceBy(space.id, -1))}>Move earlier</MenuItem>}
      {i < s.spaces.length - 1 && <MenuItem icon="right" shortcut="Alt+ArrowRight" onClick={run(() => moveSpaceBy(space.id, 1))}>Move later</MenuItem>}
      {canAddSpace() && <><MenuSep /><MenuItem icon="plus" onClick={run(() => { spaceAsk.value = { kind: "space" }; })}>New space…</MenuItem></>}
      {s.spaces.length > 1 && <><MenuSep /><MenuItem icon="trash" danger onClick={run(() => deleteSpace(space.id))}>Remove space</MenuItem></>}
    </Popover>
  );
}

/** A folder's menu: open it, name it, its colour, where it is, and taking it apart. */
function FolderMenu({ at, f, onClose }: { at: At; f: Folder; onClose: () => void }) {
  const s = spacesNow(), open = folderOpen(f.id), groups = useMenuGroups("folder-tile");
  const run = (go: () => void) => () => { onClose(); go(); };
  const others = s.spaces.filter((x) => x.id !== s.active);
  return (
    <Popover x={at.x} y={at.y} width={224} onClose={onClose} label={`${f.name} menu`}>
      <MenuItem icon="folder" onClick={run(() => setFolderOpen(f.id, !open))}>{open ? "Close folder" : "Open folder"}</MenuItem>
      <MenuItem icon="edit" shortcut="F2" onClick={run(() => rename(f.id))}>Rename</MenuItem>
      <MenuItem icon="grid" onClick={run(() => { spaceAsk.value = { kind: "folder", id: f.id }; })}>Choose its apps…</MenuItem>
      {others.length > 0 && (
        <MenuGroup id="spaces" label="Move to a space" icon="move" groups={groups} flat={others.length === 1}>
          {others.map((x) => <MenuItem key={x.id} icon={x.icon} onClick={run(() => sendTo({ folder: f.id }, x.id))}>{others.length === 1 ? `Move to ${x.name}` : x.name}</MenuItem>)}
        </MenuGroup>
      )}
      <MenuSep />
      <fieldset class="sp-colors" aria-label="Colour">
        {SPACE_COLORS.map((c) => <button key={c} type="button" role="menuitemradio" aria-checked={f.color === c} aria-label={cap(c)} title={cap(c)} style={ink(c)} onClick={() => changeFolder(f.id, { color: c })} />)}
      </fieldset>
      <MenuSep />
      <MenuItem icon="layers" sub="Its apps stay in the sidebar" onClick={run(() => takeApart(f.id))}>Take folder apart</MenuItem>
    </Popover>
  );
}

/** In an app's own menu (AppSurfaceMenu.tsx): the folders and spaces it can go to. */
export function TileMoves({ a, onClose }: { a: ShellApp; onClose: () => void }) {
  const groups = useMenuGroups("app-tile");
  const s = spacesNow(), items = spaceHere().items, home = folderWith(items, a.id);
  const run = (f: () => void) => () => { onClose(); f(); };
  const others = s.spaces.filter((x) => x.id !== s.active);
  return (
    <MenuGroup id="places" label="Folders and spaces" icon="folder" groups={groups}>
      {home && <MenuItem icon="up" onClick={run(() => takeOut(a.id))}>{`Take out of ${home.name}`}</MenuItem>}
      {foldersOf(items).filter((f) => f !== home).map((f) => (
        <MenuItem key={f.id} icon="folder" onClick={run(() => { setFolderOpen(f.id, true); putApp(a.id, { kind: "folder", folder: f.id, before: null }); })}>{`Put in ${f.name}`}</MenuItem>
      ))}
      <MenuItem icon="plus" onClick={run(() => { spaceAsk.value = { kind: "folder", apps: [a.id] }; })}>New folder…</MenuItem>
      {others.map((x) => <MenuItem key={x.id} icon={x.icon} onClick={run(() => sendTo({ app: a.id }, x.id))}>{`Move to ${x.name}`}</MenuItem>)}
      {others.length === 0 && <MenuItem icon="layers" onClick={run(() => { spaceAsk.value = { kind: "space" }; })}>New space…</MenuItem>}
    </MenuGroup>
  );
}

/** In a pinned tab's menu: which space it stands in. Nothing while there is one space only. */
export function TabSpaces({ e, onClose }: { e: SbEntry; onClose: () => void }) {
  const groups = useMenuGroups("tab-space");
  const s = spaces.value, home = homeOfTab(e);
  if (!s || s.spaces.length < 2 || !e.pinned || e.redacted) return null;
  const run = (id: string | null) => () => { onClose(); keepTabsIn([e], id); };
  return (
    <MenuGroup id="tab-spaces" label={home ? `Only in ${home.name}` : "Shown in every space"} icon="layers" groups={groups}>
      <MenuItem icon="layers" check={!home} onClick={run(null)}>Every space</MenuItem>
      {s.spaces.map((x) => <MenuItem key={x.id} icon={x.icon} check={home?.id === x.id} onClick={run(x.id)}>{`Only ${x.name}`}</MenuItem>)}
    </MenuGroup>
  );
}

/** A tab carried over a space's button: dropped there, it is pinned and kept to that space. */
const tabOver = signal<string | null>(null);
function tabDrop(x: Space): Pick<JSX.HTMLAttributes<HTMLButtonElement>, "onDragOver" | "onDragLeave" | "onDrop"> {
  const rows = () => sbDragAll.value.filter((e) => canPin(e) || (e.pinned && e.kind === "tab" && !e.redacted));
  return {
    onDragOver: (ev) => { if (!rows().length) return; ev.preventDefault(); if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move"; tabOver.value = x.id; },
    onDragLeave: () => { if (tabOver.peek() === x.id) tabOver.value = null; },
    onDrop: (ev) => {
      const list = rows();
      tabOver.value = null;
      if (!list.length) return;
      ev.preventDefault();
      endDrag();
      void pinThese(list).then(() => keepTabsIn(list, x.id));
    },
  };
}

// ---------------------------------------------------------------- the row of spaces

/** What waits in the spaces that are not in front, together. */
const elsewhere = (s: { active: string; spaces: Space[] }) => waitsIn([...new Set(s.spaces.flatMap((x) => (x.id === s.active ? [] : appsOf(x.items))))]);
/** A space's button is small, so it has one mark in its corner: the raised hand goes before the count, which its card and its name also say. */
const ChipMark = ({ w }: { w: GroupWaits }) => <TileMarks w={{ needs: !!w.needs, count: w.needs ? 0 : w.count, fresh: w.fresh }} />;
/** A space's icon on its colour. */
const SpaceBadge = ({ x }: { x: Space }) => <span class="sp-badge" style={ink(x.color)} aria-hidden="true"><Icon name={x.icon} size={16} /></span>;

function SpaceButton({ x, on, n, tab }: { x: Space; on: boolean; n: number; tab: 0 | -1 }) {
  const [menu, setMenu] = useState<(At & { kind: "all" | "one" }) | null>(null);
  const key = n <= SPACE_JUMPS ? keyShown(spaceGoCommand(n)) : undefined;
  // The space in front shows its own apps; another says what waits in it, and a card lists the apps it is in.
  const inIt = on ? [] : appsOf(x.items), waits = waitsIn(inIt), said = groupWords(waits);
  const { hc, on: peeks } = usePeek(`space/${x.id}`, menu !== null || !said);
  const { anchor, tip } = useTooltip({ label: on ? "Spaces" : x.name, shortcut: key, disabled: peeks || menu !== null || carrying.value !== null });
  const over = carryOver.value;
  const one = (px: number, py: number) => setMenu({ kind: "one", x: px, y: py });
  return (
    <>
      <button type="button" class="sp-chip" {...(peeks ? { ...hc.props, "aria-describedby": hc.describedBy } : anchor)} style={ink(x.color)} data-space={x.id} data-on={on ? "" : undefined} data-over={over?.on === "space" && over.id === x.id ? over.side : tabOver.value === x.id && sbDrag.value ? "into" : undefined} {...tabDrop(x)} data-carried={carrying.value?.id === x.id ? "" : undefined}
        aria-label={on ? `Space: ${x.name}. Spaces menu` : `${x.name} space${said ? `, ${said}` : ""}`} aria-current={on ? "true" : undefined} aria-haspopup={on ? "menu" : undefined} aria-expanded={on ? menu?.kind === "all" : undefined} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
        tabIndex={tab} data-grid-cell="" data-grid-focus=""
        onPointerDown={(e) => beginTileDrag(e, { kind: "space", id: x.id, title: x.name })}
        onClick={(e) => { if (!on) { goToSpace(x.id); return; } const r = e.currentTarget.getBoundingClientRect(); setMenu({ kind: "all", x: r.left, y: r.bottom + 4 }); }}
        onContextMenu={(e) => { e.preventDefault(); one(e.clientX, e.clientY); }}
        onKeyDown={(e) => {
          if (menuKey(one)(e)) return;
          if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
            e.preventDefault();
            moveSpaceBy(x.id, e.key === "ArrowRight" ? 1 : -1);
            keepOn(`[data-space="${CSS.escape(x.id)}"]`);
          } else if (e.key === "F2") { e.preventDefault(); spaceAsk.value = { kind: "space", id: x.id }; }
        }}>
        <Icon name={x.icon} size={15} />{on && <span class="t">{x.name}</span>}<ChipMark w={waits} />
      </button>
      {tip}
      <GroupPeek hc={hc} face={<SpaceBadge x={x} />} name={x.name} ids={inIt} openIn={() => goToSpace(x.id)} foot={key && <kbd class="pk-key">{key}</kbd>} />
      {menu?.kind === "all" && <SpacesMenu at={menu} onClose={() => setMenu(null)} />}
      {menu?.kind === "one" && <SpaceMenu at={menu} space={x} onClose={() => setMenu(null)} />}
    </>
  );
}

/** The spaces side by side: the one in front by its name, the others by their icons. Shown from the second space on. */
export function SpacesRow() {
  const s = spaces.value;
  const grid = useRovingGrid(s?.spaces.length ?? 0);
  const { anchor, tip } = useTooltip({ label: "New space" });
  // The one in front is always in sight, also when many stand side by side.
  useLayoutEffect(() => { grid.props.ref.current?.querySelector<HTMLElement>("[data-on]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [s?.active]);
  if (!s || s.spaces.length < 2) return null;
  return (
    <div class="sp-row" data-rest-scope>
      <div {...grid.props} class="sp-chips" role="toolbar" aria-label="Spaces">
        {s.spaces.map((x, i) => <SpaceButton key={x.id} x={x} on={x.id === s.active} n={i + 1} tab={grid.tabIndex(i)} />)}
      </div>
      {canAddSpace() && <button type="button" class="sb-ib sp-add" data-rest="hover" aria-label="New space" {...anchor} onClick={() => { spaceAsk.value = { kind: "space" }; }}><Icon name="plus" size={15} /></button>}
      {tip}
    </div>
  );
}

/** In the icon rail: the space in front, and the way to the others. */
export function SpacesRail() {
  const s = spaces.value;
  const [menu, setMenu] = useState<At | null>(null);
  const here = s && activeSpace(s);
  const { anchor, tip } = useTooltip({ label: here ? `Space: ${here.name}` : "Spaces", disabled: !!menu });
  if (!s || !here || s.spaces.length < 2) return null;
  const waits = elsewhere(s), said = groupWords(waits);
  return (
    <>
      <button type="button" class="sp-chip sp-rail" data-on="" style={ink(here.color)} aria-label={`Space: ${here.name}. Spaces menu${said ? `. In the others: ${said}` : ""}`} aria-haspopup="menu" aria-expanded={!!menu} {...anchor}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right + 6, y: r.top }); }}><Icon name={here.icon} size={16} /><ChipMark w={waits} /></button>
      {tip}
      {menu && <SpacesMenu at={menu} onClose={() => setMenu(null)} />}
    </>
  );
}

// ---------------------------------------------------------------- folders

/** The first four apps of a folder, small, on its colour. */
export function FolderFace({ apps, color, size = 32 }: { apps: readonly string[]; color: string; size?: number }) {
  const by = appById.value;
  const small = Math.round(size * .37);
  return (
    <span class="sp-face" style={{ ...ink(color), "--sp-size": `${size}px` }} aria-hidden="true">
      {apps.slice(0, 4).map((id) => { const a = by.get(id); return a && <AppIcon key={id} src={api.iconUrl(id)} size={small} fallback={categoryIcon(a)} />; })}
    </span>
  );
}

export function FolderTile({ f, tab }: { f: Folder; tab: 0 | -1 }) {
  const [menu, setMenu] = useState<At | null>(null);
  const open = folderOpen(f.id), front = focused.value?.appId;
  // Open, its apps show their own marks.
  const waits = waitsIn(open ? [] : f.apps), said = groupWords(waits);
  const { hc, on: peeks } = usePeek(`folder/${f.id}`, !!menu || !said);
  const count = f.apps.length === 1 ? "1 app" : `${f.apps.length} apps`;
  const { anchor, tip } = useTooltip({ label: f.name, disabled: open || peeks || !!menu || !!carrying.value });
  const at = (x: number, y: number) => setMenu({ x, y });
  return (
    <span class="app-wrap sp-tile" data-grid-cell="" data-tile={f.id} data-tile-kind="folder" {...tileMarks(f.id)}>
      <button type="button" class="app-btn sb-pin sp-folder" {...(peeks ? { ...hc.props, "aria-describedby": hc.describedBy } : anchor)} aria-label={`${f.name}, folder, ${count}${said ? `, ${said}` : ""}`} aria-expanded={open} aria-current={!open && !!front && f.apps.includes(front) ? "true" : undefined}
        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight F2" tabIndex={tab} data-grid-focus="" style={ink(f.color)}
        onPointerDown={(e) => beginTileDrag(e, { kind: "folder", id: f.id, title: f.name })}
        onClick={() => setFolderOpen(f.id, !open)}
        onContextMenu={(e) => { e.preventDefault(); at(e.clientX, e.clientY); }}
        onKeyDown={(e) => {
          if (tileKeys(f.id, e) || menuKey(at)(e)) return;
          if (e.key === "F2") { e.preventDefault(); rename(f.id); }
          else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setFolderOpen(f.id, false); }
        }}>
        <FolderFace apps={f.apps} color={f.color} />
        <TileMarks w={{ ...waits, needs: !!waits.needs }} />
      </button>
      {tip}
      <GroupPeek hc={hc} face={<FolderFace apps={f.apps} color={f.color} size={28} />} name={f.name} ids={f.apps} />
      {menu && <FolderMenu at={menu} f={f} onClose={() => setMenu(null)} />}
    </span>
  );
}

type DrawApp = (a: ShellApp, tab: 0 | -1, inFolder?: string) => JSX.Element;

/** A folder's name as a field, where its name stands: Enter or leaving it keeps what was typed, Escape does not. */
function NameField({ f }: { f: Folder }) {
  const box = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useLayoutEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.select(); }, []);
  const end = (keep: boolean, back: boolean) => {
    if (done.current) return;
    done.current = true;
    const name = box.current?.value ?? "";
    naming.value = null;
    if (keep && name.trim() && name.trim() !== f.name) changeFolder(f.id, { name });
    if (back) keepOn(tileButton(f.id));
  };
  return (
    <input ref={box} class="sp-name" aria-label="Folder name" defaultValue={f.name} maxLength={MAX_SPACE_NAME} spellcheck={false} onBlur={() => end(true, false)}
      onKeyDown={(e) => {
        if (e.isComposing) return;
        if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); end(e.key === "Enter", true); }
        e.stopPropagation();
      }} />
  );
}

/** The apps of an open folder, across the strip under the line its tile is in. `col` is the tile's column, where the panel's point is. */
function FolderPanel({ f, col, tab, app }: { f: Folder; col: number; tab: (i: number) => 0 | -1; app: DrawApp }) {
  const by = appById.value, over = carryOver.value;
  return (
    <div class="sp-panel" role="group" aria-label={f.name} style={{ ...ink(f.color), "--sp-col": String(col) }} data-tile-panel={f.id} data-over={over?.on === "panel" && over.id === f.id ? "into" : undefined}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setFolderOpen(f.id, false); keepOn(tileButton(f.id)); } }}>
      <div class="sp-panel-head" data-rest-scope>
        {naming.value === f.id ? <NameField key={f.id} f={f} /> : <span class="t" title="Double-click to rename" onDblClick={() => { naming.value = f.id; }}>{f.name}</span>}
        <button type="button" class="sb-ib" data-rest="hover" data-grid-cell="" data-grid-focus="" tabIndex={tab(0)} aria-label={`Edit ${f.name}`} title="Name and apps…" onClick={() => { spaceAsk.value = { kind: "folder", id: f.id }; }}><Icon name="edit" size={13} /></button>
      </div>
      <div class="sp-panel-apps">{f.apps.map((id, i) => { const a = by.get(id); return a && app(a, tab(i + 1), f.id); })}</div>
    </div>
  );
}

type StripPart = { at: number; tile: number } | { at: number; panel: Folder; col: number };
/**
 * The tiles of the strip in the order they are drawn, with an open folder's apps after the line its tile stands in. `lead` are the keys of the
 * tiles before them (pinned tabs), `tail` of the ones after (All apps). `cells` counts what the arrows walk: every tile, and what is in an open folder.
 */
export function stripPlan(lead: readonly string[], items: readonly SpaceItem[], tail: readonly string[], isOpen: (id: string) => boolean): { cells: number; tiles: string[]; order: StripPart[] } {
  const keys = [...lead, ...items.map(itemId), ...tail];
  const order: StripPart[] = [], tiles: string[] = [];
  let at = 0;
  let waiting: { panel: Folder; col: number } | null = null;
  keys.forEach((key, i) => {
    order.push({ at: at++, tile: i });
    tiles.push(key);
    const it = items[i - lead.length];
    if (it !== undefined && isFolder(it) && isOpen(it.id)) waiting = { panel: it, col: i % TILE_COLS };
    if (waiting && ((i + 1) % TILE_COLS === 0 || i === keys.length - 1)) {
      order.push({ at, ...waiting });
      tiles.push(`panel:${waiting.panel.id}`);
      at += waiting.panel.apps.length + 1;
      waiting = null;
    }
  });
  return { cells: at, tiles, order };
}

/** Draws one part of `stripPlan`: a tile through `tile`, or the open folder. */
export function drawStrip(plan: ReturnType<typeof stripPlan>, tab: (i: number) => 0 | -1, tile: (i: number, tab: 0 | -1) => ComponentChildren, app: DrawApp): ComponentChildren {
  return plan.order.map((o) => ("panel" in o ? <FolderPanel key={`panel:${o.panel.id}`} f={o.panel} col={o.col} tab={(i) => tab(o.at + i)} app={app} /> : tile(o.tile, tab(o.at))));
}

/** The tiles of the strip come in from the side the person went to when the space changes. */
export function useSpaceGlide(strip: RefObject<HTMLElement>): void {
  const id = spaces.value?.active;
  const last = useRef(id);
  useLayoutEffect(() => {
    if (last.current === id) return;
    last.current = id;
    const el = strip.current, went = switchedTo.peek();
    if (!el || !went || went.id !== id) return;
    el.dataset.came = went.dir > 0 ? "after" : "before";
    el.scrollTop = 0;
    const t = setTimeout(() => { delete el.dataset.came; }, 400);
    return () => { clearTimeout(t); delete el.dataset.came; };
  }, [id]);
}

/** What is carried, under the pointer, while it is over the sidebar. */
export function TileGhost() {
  const c = carrying.value;
  if (!c) return null;
  const { x, y } = carryAt.value;
  const a = c.kind === "app" ? appById.value.get(c.id) : undefined;
  const f = c.kind === "folder" ? foldersOf(spaceHere().items).find((z) => z.id === c.id) : undefined;
  const s = c.kind === "space" ? spacesNow().spaces.find((z) => z.id === c.id) : undefined;
  return createPortal(
    <div class="sp-ghost" aria-hidden="true" style={{ transform: `translate(${x}px, ${y}px)` }}>
      <span class="sp-ghost-card">
        {a && <AppIcon src={api.iconUrl(a.id)} size={30} fallback={categoryIcon(a)} />}
        {f && <FolderFace apps={f.apps} color={f.color} />}
        {s && <span class="sp-badge" style={ink(s.color)}><Icon name={s.icon} size={16} /></span>}
      </span>
    </div>, document.body);
}

/** The ids that have a tile here now, for state/spaces.ts `shownItems`. */
export const appsHere = (list: readonly ShellApp[] = launcherApps.value): ReadonlySet<string> => new Set(list.map((a) => a.id));
