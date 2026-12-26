// The core sidebar (S1). Mini draws it; apps only publish entries (`shell.sidebar`, CONTRACT § 3.4).
// Layouts the person switches between from the sidebar's menu or Settings › General (`sidebar.layout`, per
// window): Thread (the default: Day, Stacks and Tabs lenses, adapting to the open app and the split panes), Arc-style
// ("Browser"), Day and Stacks, then To do (an inbox). Around them: the workspace switcher, search, apps, the sidebar
// panel slot and the footer. Styles: sidebar.css.
import { anchorOf, slowUse } from "../state/firstHints";
import { toggleSidebar } from "./TopBand";
import { sidebarGlidingOut } from "./sidebarSlide";
import { batch } from "@preact/signals";
import type { ComponentChildren, RefObject } from "preact";
import { UpdateButton } from "./UpdateButton";
import { SidebarStatus } from "./SidebarStatus";
import { EnvironmentBadge } from "./EnvironmentMenu";
import { MORE_LABEL, useMoreFold } from "./menuFold";
import { wireUpdates } from "../state/updates";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Icon, IconButton, MenuItem, MenuSep, Popover, RollingNumber, Spinner, formatShortcut, shortcutTitle, useBump, useExit, useFocusScope, useRovingGrid, useScrollEdges, useTooltip } from "@mini/kit";
import { api, type ShellApp } from "../api/client";
import { CORE, sidePanelOf } from "../state/layout";
import { toolsPlace } from "../state/toolsPanel";
import {
  activeLabel, activeWorkspaceId, badges, sidebarFocused, closeRuntimeWindow, contexts, isRuntimeWindow, dragging, focused, hideSidebarOnCollapse, islands, layout, openCore,
  paletteOpen, phoneMode, SIDEBAR_WIDTH_DEFAULT, dockSidebar, setSidebarCollapsed, sidebarCanDock, sidebarHidden, sidebarMode, sidebarResizing, sidebarSheet, sidebarTint, sidebarWidth, slotsOf, toggleAgentPanel as toAgent, winH,
} from "../state/store";
import { appSlots, categoryIcon, launcher, launcherApps, launcherOpen, openLauncher, wireLauncher } from "../state/launcher";
import { sidebarApps } from "../state/launcherModel";
import { offeredHere } from "../state/phoneShell";
import { needsComputer } from "@mini/types/needsComputer";
import { setupDraft, setupIsIn, type SetupApp } from "../state/setupDraft";
import { ViewBody, PaneHeader, dropHoverSignal } from "./Panes";
import { LAB_LAYOUTS, LAYOUTS, type SidebarLayout } from "../state/sidebarModel";
import { detachedSidebarScope, setDetachedSidebarScope, setSidebarLayout, sidebarAppScope, sidebarLayout, wireSidebar } from "../state/sidebar";
import { wireGravity } from "../state/gravity";
import { wireAttention } from "../state/attentionStore";
import { growTiles } from "../state/growStore";
import { closeMainWindow } from "./closeMain";
import { usePinch, useSwipe } from "./useShellGestures";
import { ArcList, PinButton, usePins } from "./sidebar/Arc";
import { DayHeader, DayList } from "./sidebar/Day";
import { StacksList } from "./sidebar/Stacks";
import { ThreadHeader, ThreadList } from "./sidebar/Thread";
import { RoomsList } from "./sidebar/Rooms";
import { JournalList } from "./sidebar/Journal";
import { AGENT_APP, BROWSER_APP, labJournal, labTape } from "../state/labs";
import { labPieces, labSiteCards } from "../state/labSignals";
import { CardOffer } from "./sidebar/CardOffer";
import { SidebarPieces } from "./sidebar/Pieces";
import { TapeList, TimeRibbon } from "./sidebar/Tape";
import { InboxList } from "./sidebar/Inbox";
import { packIcon } from "../state/iconPacks";
import { appRuns, sidebarLayoutEntries as entries, lensFor, lensIsAuto, now, rowShow } from "../state/sidebar";
import { horizontalTabApps, sidebarTabsFor, toolbarStates } from "../state/toolbar";
import { currentPeekEdge } from "../state/sidebarPeek";
import { keyOf, present, type SbEntry } from "../state/sidebarModel";
import { currentLanes } from "../state/lanesStore";
import { askingOf } from "../state/askPulse";
import { engineLine } from "../state/rowFacts";
import { keyFor } from "../state/shortcuts";
import { RailLanes } from "./sidebar/Lanes";
import { CurrentTabChip } from "./sidebar/CurrentTabChip";
import { OpenAppsAbove } from "./sidebar/OpenApps";
import { openRows, wireOpenApps } from "../state/openApps";
import { railApps } from "../state/openAppsModel";
import { useFrontReveal } from "./sidebar/useFrontReveal";
import { useFoldsMotion, useRowsMotion, useSettledPress, useTilesMotion } from "./sidebar/sidebarMotion";
import { stepSidebarWidth } from "./sidebar/widthVar";
import { useNewTabReveal } from "./sidebar/useNewTabReveal";
import { EntryIcon, onListKey, tileLabel } from "./sidebar/rows";
import { sidebarCommand } from "./sidebar/commands";
import { dropOnPinStrip, leave, overPinStrip, PIN_STRIP, sbDrop } from "./sidebar/dnd";
import { PinFirst } from "./sidebar/PinFirst";
import { useAttentionHold } from "./sidebar/attentionHold";
import { EntryMenu, SnoozeMenu, type MenuAt } from "./sidebar/rows";
import { SnoozePicker } from "./sidebar/SnoozePicker";
import { SidebarWidgets } from "./sidebar/Widgets";
import { wireWidgets } from "../state/widgets";
import { windowDrag } from "./windowDrag";
import { attention, useAppButton } from "./sidebar/appButton";
import { PHASE_WORDS, RunMark } from "./sidebar/RunMark";
import { AccountMenu } from "./sidebar/AccountMenu";
import { Grip, type GripProps } from "./sidebar/Grip";
import { MenuRoom } from "./sidebar/MenuRoom";
import { sidebarDetent } from "../state/sidebarDetents";
import { ProjectHead, ProjectList, projectRowKey, ProjectsRail, ProjectsShelf } from "./sidebar/Projects";
import { PinnedLayouts } from "./sidebar/PinnedLayouts";
import { AppPeek, hasPeek, usePeek } from "./sidebar/AppPeek";
import { appsHere, drawStrip, FolderTile, SpacesRail, SpacesRow, stripPlan, tileKeys, useSpaceGlide } from "./sidebar/Spaces";
import { carryOver, tileMarks } from "./sidebar/spacesDrag";
import { waitsOf } from "../state/appWaits";
import { canAddSpace, folderOpen, freeTabs, shownItems, spaceAsk, spaces, tabsHere, wireSpaces } from "../state/spaces";
import { isFolder, itemId } from "../state/spacesModel";
import { TeamMark } from "./sidebar/TeamMark";
import { WorkspaceMosaic } from "./sidebar/WorkspaceMosaic";
import { WorkspaceMenu } from "./sidebar/WorkspaceMenu";
import { workspaceMenuHost } from "./sidebar/workspaceMenuHost";
import { fullScreen } from "../state/fullScreen";
import { teamLook } from "../state/teamLook";
import { attachStage, enterSkin, enterStrip, exitSkin, openOnStage, shellSkin, shellStageMode, stagedSidebarMode, wireStageMode } from "../state/stageMode";
import { CairnChip } from "./Cairn";
import { RehearseChip } from "./Rehearse";
import { CueSheetChip } from "./CueSheet";
import { LooseHead, LooseList, looseShown } from "./sidebar/ProjectsLoose";
import { withSessions } from "../state/projectSessions";
import { currentProject } from "../state/projectsStore";
import { tideRoom } from "../state/tideRoom";

const MINI = (window as unknown as { __MINI__?: { desktop?: boolean; platform?: string } }).__MINI__;
/** The desktop window provides vibrancy on macOS: the sidebar is then transparent. */
const GLASS = !!(MINI?.desktop && MINI.platform === "macos");
/** A menu, or the snooze picker (a kit Popover drawn as a small dialog): focus in either is still the sidebar's, for peek. */
const POPOVER = "[role=menu], .mini-menu[role=dialog]";
/** macOS draws its window buttons over the header; the room for them is released in full screen, where they are hidden. */
const TRAFFIC = !!MINI?.desktop && MINI.platform === "macos";


// ---------------------------------------------------------------- sidebar menu (layouts)
/** The detached window's sidebar scope, offered as a row of the sidebar menu: its apps only, or the whole workspace. */
interface MenuScope { scoped: boolean; toggle: () => void }

// One row names the current layout; the layouts wait behind it and show in place (frame/menuFold.ts), so the menu stays short.
function LayoutMenu({ x, y, onClose, scope }: { x: number; y: number; onClose: () => void; scope?: MenuScope }) {
  const cur = sidebarLayout.value;
  const labs = LAB_LAYOUTS.filter((l) => (l.lab === "journal" && labJournal.value) || (l.lab === "tape" && labTape.value));
  const pick = (l: SidebarLayout) => () => { onClose(); setSidebarLayout(l, "window"); };
  const ICON: Record<SidebarLayout, string> = { thread: "branch", rooms: "columns", browser: "list", day: "clock", stacks: "layers", zero: "check", journal: "book", tape: "history" };
  const stage = shellStageMode.value;
  const strip = stage === "launcher-strip";
  const filled = shellSkin.value === "sidebar";
  const [layouts, showLayouts] = useMoreFold();
  const [moreOpen, showMore] = useMoreFold();
  const more = moreOpen || strip || filled;
  // A lab layout whose lab is off shows as Classic, as the sidebar draws it.
  const current = [...LAYOUTS, ...labs].find((l) => l.id === cur) ?? LAYOUTS.find((l) => l.id === "thread")!;
  // Once shown, the keyboard lands on the current layout (else the first), never on the page: the row that showed them is gone.
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!layouts) return;
    const rows: HTMLElement[] = [];
    for (let e = mark.current?.nextElementSibling; e && e.getAttribute("role") !== "separator"; e = e.nextElementSibling) {
      if (e instanceof HTMLElement && e.getAttribute("role") === "menuitem") rows.push(e);
    }
    (rows.find((e) => e.getAttribute("aria-current") === "true") ?? rows[0])?.focus({ preventScroll: true });
  }, [layouts]);
  // The same for More…: the keyboard lands on the first row it showed.
  const afterMore = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const first = moreOpen ? afterMore.current?.nextElementSibling : null;
    if (first instanceof HTMLElement) first.focus({ preventScroll: true });
  }, [moreOpen]);
  return (
    <Popover x={x} y={y} width={268} onClose={onClose} label="Sidebar">
      <MenuRoom shows={layouts}>{layouts ? (
        <>
          <span ref={mark} hidden />
          <div class="sb-mh">Sidebar layout</div>
          {LAYOUTS.map((l) => <MenuItem key={l.id} icon={ICON[l.id]} check={cur === l.id} sub={l.hint} onClick={pick(l.id)}>{l.label}</MenuItem>)}
          {labs.length > 0 && <div class="sb-mh">Labs</div>}
          {labs.map((l) => <MenuItem key={l.id} icon={ICON[l.id]} check={cur === l.id} sub={l.hint} onClick={pick(l.id)}>{l.label}</MenuItem>)}
          <MenuSep />
        </>
      ) : <MenuItem icon={ICON[current.id]} onClick={showLayouts}>{`Layout: ${current.label}…`}</MenuItem>}</MenuRoom>
      <MenuItem icon="plus" onClick={() => { onClose(); openCore("widgets"); }}>Add a widget…</MenuItem>
      <MenuItem icon="folder" onClick={() => { onClose(); spaceAsk.value = { kind: "folder" }; }}>New folder…</MenuItem>
      {canAddSpace() && <MenuItem icon="layers" onClick={() => { onClose(); spaceAsk.value = { kind: "space" }; }}>New space…</MenuItem>}
      {scope && (
        <MenuItem icon={scope.scoped ? "window" : "layers"} sub={scope.scoped ? "Choose to show everything" : "Choose to show this window's apps only"} onClick={() => { onClose(); scope.toggle(); }}>
          {scope.scoped ? "Show: This window's apps" : "Show: Everything"}
        </MenuItem>
      )}
      {!strip && !filled && <MenuItem icon="sidebar" shortcut={formatShortcut(keyFor("toggleSidebar") ?? "") || undefined} onClick={() => { onClose(); setSidebarCollapsed(true); }}>{hideWords()}</MenuItem>}
      <MenuItem icon="gear" onClick={() => { onClose(); openCore("settings", "appearance", { row: "sidebar-layout" }); }}>Sidebar settings…</MenuItem>
      {/* The two ways the sidebar takes the window, and closing it, are rare: they wait behind More… unless one is on now. */}
      <MenuRoom shows={moreOpen}>{more ? (
        <>
          <MenuSep />
          <span ref={afterMore} hidden />
          <MenuItem icon="sidebar" check={strip} sub={strip ? "Choose again to show the rest of the window" : "Opening an app brings the rest of the window back"} onClick={() => { onClose(); if (strip) attachStage(); else enterStrip(); }}>Sidebar only</MenuItem>
          <MenuItem icon="window" check={filled} sub={filled ? "Choose again to leave" : "The sidebar fills the window"} onClick={() => { onClose(); if (filled) exitSkin(); else enterSkin({ kind: "sidebar" }); }}>Fill window</MenuItem>
          <MenuSep />
          <MenuItem icon="x" onClick={() => { onClose(); if (isRuntimeWindow) closeRuntimeWindow(); else closeMainWindow(); }}>Close window</MenuItem>
        </>
      ) : <MenuItem icon="more" onClick={showMore}>{MORE_LABEL}</MenuItem>}</MenuRoom>
    </Popover>
  );
}

// ---------------------------------------------------------------- side panel
function SidePanel() {
  // On the right of the window (state/toolsPanel.ts) the panel is the frame's own column, shown or closed: not drawn here.
  const it = sidePanelOf(layout.value);
  // On the right of the window (state/toolsPanel.ts) the panel, and the place to drop a view into it, are the frame's.
  if (toolsPlace.value !== "left") return null;
  const drag = dragging.value ? layout.value.items.find((i) => i.id === dragging.value) : undefined;
  const canDrop = drag && slotsOf(drag).includes("sidebar-panel") && drag.slot !== "sidebar-panel";
  if (!it) {
    return canDrop ? <div class={`zone zone-side${dropHoverSignal.value === "side" ? " hot" : ""}`} data-drop="side" style={{ position: "relative" }} aria-hidden="true">Sidebar panel</div> : null;
  }
  return (
    <section class="sb-panel" data-pane={it.id} aria-label="Sidebar panel">
      <PaneHeader item={it} compact />
      <div class="pbody"><ViewBody item={it} /></div>
      {canDrop && <div class={`zone${dropHoverSignal.value === "side" ? " hot" : ""}`} data-drop="side" style={{ position: "absolute", inset: 0 }} aria-hidden="true">Sidebar panel</div>}
    </section>
  );
}

/** `tab`: the button's tabIndex in a strip that is one Tab stop (`RovingStrip`); its update corner follows it. */
/** `tile`: it stands among the tiles of a space, so it can be arranged (sidebar/spacesDrag.ts); `inFolder` is the open folder it is drawn in. */
function AppButton({ a, big, rail, tab, tile, inFolder }: { a: ShellApp; big?: boolean; rail?: boolean; tab?: 0 | -1; tile?: boolean; inFolder?: string }) {
  const focusApp = focused.value?.appId;
  const n = badges.value[a.id];
  const badge = useRef<HTMLSpanElement>(null);
  useBump(badge, n); // a count that changes pops once (kit bump.ts)
  const btn = useAppButton(a);
  // Apps that grow: a tiny size mark under the button, and the tile's sentence in its tooltip (empty with the lab off).
  const grow = growTiles.value.get(a.id);
  // The count or the dot drawn on the icon is said in the name, so the marks themselves are not read twice.
  const counted = !!((big || rail) && n);
  const waits = waitsOf(a.id);
  // An app at work, or waiting for the person's answer, has the same small mark its row has (sidebar/RunMark.tsx); the dot is for the rest.
  // Where the app has a row of its own in the sidebar, that row has the mark and the icon stays quiet.
  const kind = islands.value[a.id]?.kind;
  const rowed = !rail && openRows.value.some((r) => r.appId === a.id);
  const runs = appRuns.value.get(a.id);
  const at = waits.needs ? "needs" as const : kind === "working" || runs === "working" ? "working" as const : null;
  const phase = rowed || (counted && at !== "needs") ? null : at;
  const dot = !counted && !at && (attention(a.id) || (!rowed && waits.fresh));
  // A card with what is new or next stands in for the tooltip (sidebar/AppPeek.tsx).
  const { hc, on } = usePeek(`${inFolder ?? ""}/${a.id}`, !!btn.menu || !hasPeek(a));
  const name = counted ? `${a.manifest.name}, ${n} new${phase ? `, ${PHASE_WORDS[phase]}` : ""}` : phase ? `${a.manifest.name}, ${PHASE_WORDS[phase]}` : dot ? `${a.manifest.name}, needs attention` : a.manifest.name;
  return (
    <span class="app-wrap" data-grow={grow?.size} data-grow-stage={grow?.stage} data-grid-cell="" {...(tile ? { "data-tile": a.id, "data-tile-in": inFolder, ...tileMarks(a.id, inFolder) } : {})}>
      <button type="button" class={big ? "app-btn sb-pin" : "app-btn"} aria-label={name} title={on ? undefined : grow ? `${a.manifest.name}: ${grow.sentence}` : a.manifest.name} aria-describedby={hc.describedBy} aria-pressed={focusApp === a.id} data-working={islands.value[a.id]?.kind === "working" ? "" : undefined}
        tabIndex={tab} data-grid-focus="" {...btn.props} {...(on ? { onPointerEnter: (e) => { btn.props.onPointerEnter(); hc.props.onPointerEnter(e); }, onPointerLeave: hc.props.onPointerLeave, onFocus: (e) => { btn.props.onFocus(); hc.props.onFocus(e); }, onBlur: hc.props.onBlur } : {})} {...(tile ? { "aria-keyshortcuts": "Alt+ArrowLeft Alt+ArrowRight", onKeyDown: (e) => { if (!tileKeys(a.id, e)) btn.props.onKeyDown(e); } } : {})}>
        <AppIcon src={api.iconUrl(a.id)} size={big ? 28 : rail ? 24 : 18} fallback={categoryIcon(a)} />
        {counted ? <span ref={badge} class="sb-badge num" aria-hidden="true"><RollingNumber value={n > 99 ? "99+" : n} /></span> : dot && <span class="dot" aria-hidden="true" />}
        {phase && <span class="app-run"><RunMark phase={phase} agent={a.id === AGENT_APP} /></span>}
      </button>
      <UpdateButton appId={a.id} class="upd-corner" tabIndex={tab} />
      {btn.menu}
      <AppPeek a={a} hc={hc} beside={rail} more={grow?.sentence} />
    </span>
  );
}

/** An app first-run setup has picked (state/setupDraft.ts): it sits where the installed app will, with a download mark
 *  in the update badge's corner. It opens nothing: the sidebar is locked while a draft exists. */
function PendingAppButton({ a, big, tab }: { a: SetupApp; big?: boolean; tab?: 0 | -1 }) {
  const busy = a.state === "installing";
  return (
    <span class="app-wrap sb-pending" data-state={a.state} data-grid-cell="">
      <button type="button" class={big ? "app-btn sb-pin" : "app-btn"} aria-label={`${a.name}: ${busy ? "downloading" : "downloads when setup finishes"}`} title={a.name} aria-disabled="true" tabIndex={tab} data-grid-focus="">
        <AppIcon src={packIcon(a.id) ?? a.icon ?? ""} size={big ? 28 : 18} fallback={a.glyph ?? "box"} />
      </button>
      <span class="upd-btn upd-corner sb-pending-mark" data-state={busy ? "busy" : undefined} aria-hidden="true">
        {busy ? <Spinner size={10} /> : <Icon name="download" size={12} />}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------- the sidebar
/** The layouts that show pinned tabs as tiles above their list. */
const PINS_ABOVE: ReadonlySet<SidebarLayout> = new Set(["browser", "thread", "day", "stacks", "rooms"]);
type Menu = { kind: "ctx" | "acct" | "layout"; x: number; y: number } | null;

/** The "All apps" button of the rail, of the apps row and the last tile of the pinned row: the kit tooltip with its shortcut as keycaps (the OS `title` carries the same words in "native" mode). `tab`: its tabIndex in a `RovingStrip`. */
function AllAppsButton({ label, onClick, children, cls = "app-btn", tab }: { label: string; onClick: () => void; children: ComponentChildren; cls?: string; tab?: 0 | -1 }) {
  const { anchor, tip } = useTooltip({ label: "All apps", shortcut: "Mod+Shift+A" });
  return (
    <>
      <button type="button" class={cls} aria-label={label} {...anchor} aria-haspopup="dialog" aria-expanded={launcherOpen.value} onClick={onClick}
        tabIndex={tab} data-grid-cell="" data-grid-focus="">{children}</button>
      {tip}
    </>
  );
}

/**
 * A strip of pins or apps that is one Tab stop: the arrows move between its buttons, also across the rows of a grid that
 * wraps (kit grid.ts), and Alt or Shift with an arrow stays with the buttons' own keys (reordering a pin). `children` gets
 * each cell's tabIndex, in the order the cells are drawn. Its layout-edit region is passed as the plain data attributes.
 */
function RovingStrip({ tiles, cells = tiles.length, label, class: cls, pinDrop, arrange, children, ...region }: { /** What the arrows walk, when that is more than the tiles: an open folder's apps too. */ cells?: number; /** Its app tiles are the person's to arrange: a drop past the last one stands last. */ arrange?: boolean; /** The key of each tile, in the order they are drawn. */ tiles: readonly string[]; label: string; class: string; /** A tab dropped on the strip, beside its tiles, is pinned last. */ pinDrop?: boolean; "data-mini-region"?: string; "data-mini-region-label"?: string; children: (tab: (i: number) => 0 | -1) => ComponentChildren }) {
  const grid = useRovingGrid(cells);
  useTilesMotion(grid.props.ref, tiles);
  useSpaceGlide(grid.props.ref);
  return (
    <div {...grid.props} class={cls} role="toolbar" aria-label={label} {...region} {...(arrange ? { "data-tiles": "", "data-over": carryOver.value?.on === "strip" ? "end" : undefined } : {})} {...(pinDrop ? { onDragOver: overPinStrip, onDragLeave: (ev: DragEvent) => leave(PIN_STRIP, ev), onDrop: dropOnPinStrip, "data-drop": sbDrop.value?.key === PIN_STRIP ? "into" : undefined } : {})}>
      {children(grid.tabIndex)}
    </div>
  );
}

/** Keeps Tab inside the dimmed sheet while it is up (the kit's trap). The sidebar's own scope answers Escape and gives focus back. */
function SheetTrap({ root }: { root: RefObject<HTMLElement> }) {
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  return null;
}

/** The first apps in the usual order that stand in the rail while nothing is pinned, at most. */
const RAIL_PINS = 12;
/** The room the button of the spaces takes in the rail (sidebar/Spaces.tsx SpacesRail). */
const RAIL_SPACE_PX = 38;

/** The layouts with keys of their own over their rows; in the others the arrows walk the list (rows.tsx onListKey). */
const OWN_KEYS: ReadonlySet<SidebarLayout> = new Set<SidebarLayout>(["rooms", "journal", "tape"]);

/**
 * What has a menu of its own, or none on purpose: a right press there is not one on the sidebar's empty ground. The header is title bar,
 * whose right press Windows answers with the window's menu (windowDrag.ts).
 */
const NOT_GROUND = "button, a, input, textarea, [contenteditable], [role=slider], [role=separator], .sb-item, [data-entry], .sb-inbox-row, .drag, .sb-panel, .sw, .sb-pieces, .card-offer, .mini-menu, [role=dialog]";

/** What putting the sidebar away does here (Settings, Appearance): one name for it, on the button and in the menu. */
const hideWords = () => (hideSidebarOnCollapse.value ? "Hide sidebar" : "Show only icons");

function SidebarMenuButton({ open, onClick }: { open: boolean; onClick: (e: MouseEvent) => void }) {
  const { anchor, tip } = useTooltip({ label: "Sidebar layout" });
  return (
    <>
      <button type="button" class="sb-ib" data-rest="hover" aria-haspopup="menu" aria-expanded={open} aria-label="Sidebar menu: layout" {...anchor} onClick={onClick}><Icon name="more" size={18} /></button>
      {tip}
    </>
  );
}

/** The footer's free space. The missed notices count sits here (frame/TideLine.tsx), so it grows to that count's width and the account's
 *  name gives way. */
function FootRoom() {
  return <span class="grow sb-foot-room" style={tideRoom.value ? { minWidth: `${tideRoom.value}px` } : undefined} />;
}

/** The resize grip at the width it shows. A component of its own: a drag sets one width per frame, and that renders this, not the sidebar. */
function WidthGrip(props: Omit<GripProps, "width">) {
  return <Grip width={sidebarWidth.value} {...props} />;
}
export function Sidebar({ sheet, peek, onPeekEnter, onPeekCancel, onPeekLeave, onPeekBlur, detachedAppIds, locked }: { /** Set by a detached window: the apps open in it (frame/PopWindow.tsx). */ detachedAppIds?: readonly string[]; sheet?: boolean; peek?: boolean; onPeekEnter?: () => void; onPeekCancel?: () => void; onPeekLeave?: (event: MouseEvent, menuFocused?: boolean) => void; onPeekBlur?: (event: FocusEvent) => void; /** First-run setup (frame/Frame.tsx `Gate`): shown in full and inert, so it reacts to setup but takes no input until the apps in it are ready. */ locked?: boolean }) {
  useEffect(() => { wireSidebar(); wireGravity(); wireAttention(); wireLauncher(); wireSpaces(); wireUpdates(); wireWidgets(); wireStageMode(); }, []);
  // Before the first draw, so the rows do not move from their sections to their apps a moment later.
  useState(wireOpenApps);
  const detached = detachedAppIds !== undefined;
  const mode = sheet || detached || locked || sidebarGlidingOut.value ? "full" : stagedSidebarMode.value;
  const rail = mode === "rail";
  const strip = !sheet && !detached && !locked && shellStageMode.value === "launcher-strip";
  // A detached window lists only its own apps unless the person asked for the whole workspace (or it holds none).
  const scopeKey = detached && detachedSidebarScope.value === "app" && detachedAppIds.length ? [...new Set(detachedAppIds)].sort().join("\n") : "";
  const scoped = scopeKey ? scopeKey.split("\n") : null;
  useLayoutEffect(() => { sidebarAppScope.value = scopeKey ? scopeKey.split("\n") : null; return () => { sidebarAppScope.value = null; }; }, [scopeKey]);
  // A lab layout chosen earlier shows the default while its lab is off; the choice is kept for when it is on again.
  const lay: SidebarLayout = (sidebarLayout.value === "journal" && !labJournal.value) || (sidebarLayout.value === "tape" && !labTape.value) ? "thread" : sidebarLayout.value;
  const [menu, setMenu] = useState<Menu>(null);
  const [entryMenu, setEntryMenu] = useState<MenuAt | null>(null);
  const t = contexts.value;
  // A team's workspace wears its organisation's mark, when it has one; every other keeps its own mosaic.
  const team = teamLook(t?.active, t);
  const label = activeLabel.value;
  // First-run setup shows its choices here before applying them: the name as it is typed, the picked apps as downloads.
  const draft = locked ? setupDraft.value : null;
  const workspaceName = draft?.workspaceName?.trim() || label.workspace;
  const pending = draft?.apps ?? [];
  // An ordered tab list opts an app into a focused sidebar. Respect a manually chosen layout or lens.
  // A published New tab action keeps the controls available while the last tab is being replaced.
  const view = sidebarFocused.value;
  const appId = view?.appId;
  // The project this window is in (labs.projects) takes the list's place, whatever the layout.
  const project = rail || locked || strip || detached || !currentProject.value ? null : withSessions(currentProject.value);
  const loose = !(rail || locked || strip || detached) && looseShown();
  const placed = !!project || loose;
  const canFocusTabs = !placed && !rail && !locked && !strip && lay === "thread" && appId && (sheet || !horizontalTabApps.value.has(appId)) && lensIsAuto(appId)
    && lensFor(appId) === "tabs" && (entries.value.some((e) => e.appId === appId && e.kind === "tab" && e.order !== undefined)
      || toolbarStates.value[view.id]?.items.some((item) => item.id === "menu:newTab"));
  const [workspaceApp, setWorkspaceApp] = useState<string>();
  const tabScope = canFocusTabs && workspaceApp !== appId ? appId : undefined;
  // Keep a draft across title and icon updates, but never hide the tab selected by a shortcut.
  const [searchOrigin, setSearchOrigin] = useState<{ pane?: string; tab?: string }>();
  const activeTab = () => entries.value.find(e => e.appId === BROWSER_APP && e.kind === "tab" && e.selected)?.id;
  const searchOpen = !!searchOrigin && tabScope === BROWSER_APP && searchOrigin.pane === view?.id && searchOrigin.tab === activeTab();
  const searchButton = useRef<HTMLButtonElement>(null);
  const closeSearch = () => {
    setSearchOrigin(undefined);
    searchButton.current?.focus();
  };
  const tabSearch = tabScope === BROWSER_APP ? { open: searchOpen, show: () => setSearchOrigin({ pane: view?.id, tab: activeTab() }), close: closeSearch } : undefined;
  useLayoutEffect(() => { if (searchOrigin && !searchOpen) setSearchOrigin(undefined); }, [searchOrigin, searchOpen]);
  useLayoutEffect(() => {
    if (!tabScope || sheet || peek) return;
    sidebarTabsFor.value = tabScope;
    return () => { sidebarTabsFor.value = null; };
  }, [tabScope, sheet, peek]);
  const allPins = usePins(), pins = tabsHere(allPins);
  // A tab that was unpinned leaves the space it was kept to (state/spaces.ts freeTabs). One that was closed keeps it, for when it is opened again.
  const werePins = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const was = werePins.current, isNow = new Set(allPins.map(keyOf));
    werePins.current = isNow;
    freeTabs(entries.peek().filter((e) => !e.pinned && was.has(keyOf(e)) && !isNow.has(keyOf(e))));
  }, [allPins.map(keyOf).join()]);
  const root = useRef<HTMLElement>(null);
  // The palette's "Go to workspace…" opens the menu under the workspace button (or the rail's icon).
  useEffect(() => {
    const open = () => {
      const b = root.current?.querySelector<HTMLElement>("[aria-label^='Workspace:']");
      const r = b?.getBoundingClientRect();
      setMenu({ kind: "ctx", x: r ? r.left : 12, y: r ? r.bottom + 4 : 48 });
    };
    workspaceMenuHost.value = open;
    return () => { if (workspaceMenuHost.value === open) workspaceMenuHost.value = null; };
  }, []);
  const cancelResize = useRef<() => void>();
  const resizeFrom = useRef(sidebarWidth.peek());
  useLayoutEffect(() => () => cancelResize.current?.(), [rail, sheet]);
  useExit(root); // the floating sheet fades away when it closes (motion.css: only .sidebar.sheet opts in)
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  // The list is cut by the widgets below it: the row at a cut edge fades, so the list reads as longer than it shows.
  const listRef = useRef<HTMLElement>(null);
  // A tab that opens in the background scrolls into view; what the list shows (workspace, window scope, tab scope) re-takes the baseline.
  useFrontReveal(listRef);
  useNewTabReveal(listRef, `${activeWorkspaceId.value}\n${scopeKey}\n${tabScope ?? ""}`);
  useScrollEdges(listRef, entries.value.length);
  // What needs you, first (lab): the order holds while the pointer, the focus or a drag is on the list, whichever layout draws it.
  useAttentionHold(listRef);
  // What a press changes is followed by the eye: rows, folds, and another list as a whole (sidebar/sidebarMotion.ts). Between the full
  // sidebar and the rail the glide is the motion.
  const listView = [activeWorkspaceId.value, scopeKey, tabScope, project?.id, loose, lay, lay === "thread" ? lensFor(view && appId !== CORE ? appId : null) : ""].join("\n");
  const wasRail = useRef(rail);
  useLayoutEffect(() => { wasRail.current = rail; });
  useRowsMotion(listRef, entries.value, openRows.value, listView, rail || wasRail.current);
  useFoldsMotion(root, listView);
  const place = useRef<HTMLButtonElement>(null);
  useSettledPress(place, `${activeWorkspaceId.value}\n${label.project ?? ""}`);
  useEffect(() => {
    if (!peek || (!menu && !entryMenu)) return;
    const onMenuBlur = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.closest(POPOVER) && !(event.relatedTarget instanceof Element && event.relatedTarget.closest(POPOVER))) onPeekBlur?.(event);
    };
    document.addEventListener("focusout", onMenuBlur);
    return () => document.removeEventListener("focusout", onMenuBlur);
  }, [peek, menu, entryMenu, onPeekBlur]);
  // The floating sheet is a pop-up: Escape closes it, and focus goes back to the button that opened it.
  useFocusScope(root, { onEscape: sheet ? () => {
    // The sheet captures Escape before it reaches the field. Dismiss its search first.
    if (searchButton.current?.getAttribute("aria-expanded") === "true") { closeSearch(); return; }
    if (peek && root.current?.contains(document.activeElement) && previousFocus.current?.isConnected) previousFocus.current.focus();
    sidebarSheet.value = false;
  } : undefined, autofocus: !!sheet && !peek, restore: !!sheet && !peek });
  // The sheet over a dimmed page is modal: Tab stays in it and assistive tech leaves the page behind alone. A peek and the
  // Overlay host's sheet (both over a clear scrim, the host's kept mounted while it is closed: frame/Frame.tsx) stay non-modal.
  const [modal, setModal] = useState(false);
  useLayoutEffect(() => { setModal(!!sheet && !peek && !root.current?.closest(".sb-overlay-host")); }, [sheet, peek]);
  const at =(e: MouseEvent, dx = 0) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: r.left + dx, y: r.bottom + 4 }; };
  const upAt = (e: MouseEvent, w: number) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)), y: r.top - 6 }; };
  const acctLabel = t?.accounts.find((a) => a.id === t.active?.account)?.orgs.find((o) => o.id === t.active?.org)?.name ?? "Personal";
  const userName = t?.accounts[0]?.user.name ?? t?.accounts[0]?.user.email ?? "You";
  const onMenu = (m: MenuAt) => setEntryMenu(m);
  // Favourites: pinned entries, then the person's pinned apps, as many as the sidebar's height has room for (state/launcherModel.ts
  // `pinSlots`). Everything else is behind "All apps", whose count is the apps not shown here.
  const stored = launcher.pinned.value;
  // At phone widths (labs.phoneshell) an app that needs a computer is left out of the sidebar, not greyed (SYN-17). Only what is
  // drawn changes: the pins themselves are kept, so a wider window shows it where it was.
  const scopedApps = scoped ? launcherApps.value.filter((a) => scoped.includes(a.id)) : launcherApps.value;
  const apps_ = offeredHere(scopedApps, (a) => a.id, (id) => needsComputer(scopedApps.find((a) => a.id === id)?.manifest), phoneMode.value);
  const grid = sidebarApps(apps_, stored, Math.max(0, appSlots.value - pins.length));
  const row = sidebarApps(apps_, stored, 7);
  // The rail lists the tabs as icons; with the room you are in shown as lanes (labs.lanes), in its lanes first (RailLanes). The apps leave
  // half of its height to them. An open app that is not among the pinned icons has one of its own, so it can be switched back to.
  const railTabs = rail ? present(entries.value, now.value).filter((e) => e.kind === "tab") : [];
  const railPins = rail ? sidebarApps(apps_, stored, RAIL_PINS).pinned : [];
  const railFit = rail ? railApps(winH.value - ((spaces.value?.spaces.length ?? 0) > 1 ? RAIL_SPACE_PX : 0), railTabs.length, railPins.map((a) => a.id), openRows.value.filter((r) => apps_.some((a) => a.id === r.appId))) : undefined;
  const railShown = railFit ? [...railPins.slice(0, railFit.pins), ...railFit.open.flatMap((id) => apps_.find((a) => a.id === id) ?? [])] : [];
  const railHidden = apps_.length - railShown.length;
  // With folders or spaces (state/spaces.ts) the tiles are the ones of the space in front, all of them: past the lines there is room for they scroll.
  const spaced = !!spaces.value && !draft;
  const favItems = spaced ? shownItems(appsHere(apps_)) : grid.shown.map((a) => a.id);
  const emptySpace = spaced && favItems.length === 0;
  const plan = stripPlan(pins.map(keyOf), favItems, [...pending.map((a) => `pending/${a.id}`), ...(emptySpace ? ["empty"] : []), ...(apps_.length > 0 ? ["all"] : [])], folderOpen);
  const appOf = new Map(apps_.map((a) => [a.id, a]));
  const inStrip = new Set(favItems.flatMap((i) => (isFolder(i) ? i.apps : [i])));
  const stripHidden = spaced ? apps_.filter((a) => !inStrip.has(a.id)).length : grid.hidden.length;
  const allBtn = (hidden: number) => (
    <>
      <Icon name="grid" size={15} />
      {hidden > 0 && <span class="cnt num" aria-hidden="true">{hidden > 99 ? "99+" : hidden}</span>}
    </>
  );
  const hiddenLabel = (n: number) => (n > 0 ? `All apps, ${n} not pinned` : "All apps");

  // From the strip, anything that shows a view attaches the stage first (rows are drawn by frame/sidebar/*).
  const onStage = (ev: MouseEvent) => {
    if (!(ev.target instanceof Element)) return;
    if (strip && ev.target.closest(".sb-r, .app-btn")) attachStage();
    if (tabSearch?.open && !ev.ctrlKey && !ev.metaKey && ev.target.closest(".sb-item:is([data-entry], [data-closed]) > .sb-r")) setSearchOrigin(undefined);
  };

  // A sideways swipe (trackpad or touch) switches workspaces, as Arc's spaces do, or what the person set it to
  // (Settings › Shortcuts › Gestures). A pinch does nothing until it is assigned.
  const swipe = useSwipe(root, "sidebar.swipe");
  usePinch(root);

  // Docked, the sidebar is a Liquid Glass panel (liquid.css). The sheet is not: it floats over the panes, whose app
  // frames the webview draws above the native glass, so it keeps its own painted material.
  const keepOpen = () => {
    const hadFocus = !!root.current?.contains(document.activeElement);
    dockSidebar();
    // The floating copy goes with this press: the keyboard stays on the button that took its place.
    if (hadFocus) requestAnimationFrame(() => document.querySelector<HTMLElement>(".sidebar:not(.sheet) .sb-hide button")?.focus({ preventScroll: true }));
  };
  // A right press where there is nothing opens what ⋯ opens, under the pointer.
  const onGround = (ev: MouseEvent) => {
    if (rail || locked || !(ev.target instanceof Element) || ev.target.closest(NOT_GROUND)) return;
    ev.preventDefault();
    setMenu({ kind: "layout", x: ev.clientX, y: ev.clientY });
  };
  const railLanes = rail && !!currentLanes.value;
  const show = rowShow.value;
  const railBtn = (e: SbEntry) => (
    <button key={keyOf(e)} type="button" class={`app-btn${e.selected ? " sel" : ""}`} title={[e.title, engineLine(e)].filter(Boolean).join("\n")} aria-label={tileLabel(e, show, { asking: askingOf(e) })} aria-current={e.selected ? "true" : undefined} onClick={() => openOnStage(() => void sidebarCommand(e, "activate"))} onContextMenu={(event) => { event.preventDefault(); onMenu({ e, x: event.clientX, y: event.clientY }); }} onKeyDown={(event) => { if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) { event.preventDefault(); const r = event.currentTarget.getBoundingClientRect(); onMenu({ e, x: r.left, y: r.bottom }); } }}>
      <EntryIcon e={e} agentMark={show.agent && !!e.state?.agent} />{show.unread && e.state?.unread && <span class="dot" aria-hidden="true" />}{show.audio && e.state?.audible && <span class="sb-meta" aria-hidden="true"><Icon name="speaker" size={10} /></span>}
    </button>
  );
  return (
    <aside ref={root} data-mini-region="shell.sidebar" data-mini-region-label="Sidebar" {...swipe} onMouseEnter={rail || peek ? onPeekEnter : undefined} onMouseDown={rail ? onPeekCancel : undefined} onMouseLeave={rail || peek ? (event) => onPeekLeave?.(event, !!((menu || entryMenu) && document.activeElement?.closest(POPOVER))) : undefined} onFocusOut={peek ? (event) => { if (!((menu || entryMenu) && event.relatedTarget instanceof Element && event.relatedTarget.closest(POPOVER))) onPeekBlur?.(event); } : undefined} tabIndex={sheet ? -1 : undefined} data-tint={sidebarTint.value} data-edge={peek ? currentPeekEdge() : undefined} class={`sidebar l-${lay}${sheet ? " sheet" : ""}${rail ? " rail" : ""}${GLASS && !sheet ? " glass" : ""}`} onKeyDown={projectRowKey} onContextMenu={onGround} aria-label="Sidebar" role={modal ? "dialog" : undefined} aria-modal={modal ? "true" : undefined}
      data-covered={rail && sidebarSheet.value ? "" : undefined}
      data-glass={sheet ? undefined : ""} data-glass-id={sheet ? undefined : "sidebar"} data-glass-depth={sheet ? undefined : "1"} inert={(locked && !setupIsIn.value) || undefined} data-locked={locked ? "" : undefined}>
      <div class={`drag${TRAFFIC && !fullScreen.value ? " traffic" : ""}`} onMouseDown={windowDrag} data-mini-region="shell.sidebar.header" data-mini-region-label="Workspace header" data-rest-scope>
        {!rail && (
          <>
            <button ref={place} type="button" class="ctx-btn" aria-haspopup="menu" aria-expanded={menu?.kind === "ctx"} aria-label={label.project ? `Project: ${label.project} in ${workspaceName}. Switch workspace` : `Workspace: ${workspaceName}. Switch workspace`} onClick={(e) => setMenu({ kind: "ctx", ...at(e as any) })}>
              {team?.logoSvg || team?.color ? <TeamMark org={team} /> : <WorkspaceMosaic seed={t?.active?.workspace || label.workspace} />}<span class="t">{label.project ?? workspaceName}</span>{label.project && <span class="ctx-in">{workspaceName}</span>}<Icon name="down" size={12} color="var(--sb-label3)" />
            </button>
            <span class="grow window-drag-space" />
            <SidebarMenuButton open={menu?.kind === "layout"} onClick={(e) => setMenu({ kind: "layout", ...at(e as any, -230) })} />
            {/* The kit's IconButton takes no data attributes: a box of its own rests it until the header is reached. */}
            {(sidebarMode.value === "full" || sidebarGlidingOut.value) && <span class="sb-hide" data-rest="hover" style={{ display: "inline-flex" }}><IconButton icon="sidebar" size={18} label={hideWords()} shortcut={keyFor("toggleSidebar") ?? undefined} onClick={(e) => { toggleSidebar(); slowUse("sidebar", anchorOf(e.currentTarget as Element)); }} /></span>}
            {/* Floating over the page: the same place gives it back its own room beside the page. */}
            {sheet && sidebarCanDock.value && shellStageMode.value === "full-shell" && <IconButton icon="sidebar" size={18} label="Keep sidebar open" shortcut={sidebarHidden.value ? keyFor("focusMode") ?? undefined : undefined} onClick={keepOpen} />}
          </>
        )}
      </div>
      {!rail && <EnvironmentBadge />}

      {rail ? (
        <div class="sb-top" data-mini-region="shell.sidebar.top" data-mini-region-label="Search and apps">
          <IconButton icon="search" label="Search, open or ask" onClick={(e) => { paletteOpen.value = true; slowUse("palette", anchorOf(e.currentTarget as Element)); }} />
          <SpacesRail />
          <fieldset class="app-row" aria-label="Apps">
            {railShown.map((a) => <AppButton key={a.id} a={a} rail />)}
            <AllAppsButton label={hiddenLabel(railHidden)} onClick={openLauncher}>{allBtn(railHidden)}</AllAppsButton>
          </fieldset>
          <PinnedLayouts rail />
          <ProjectsRail />
          <IconButton icon="sidebar" label="Show sidebar" shortcut={keyFor("toggleSidebar") ?? undefined} expanded={!!sidebarSheet.value} onClick={() => { sidebarSheet.value = true; }} />
          <IconButton icon="layers" label={label.project ? `Project: ${label.project} in ${label.workspace}. Switch workspace` : `Workspace: ${label.workspace}. Switch workspace`} onClick={(e) => setMenu({ kind: "ctx", ...at(e as any, 40) })} />
        </div>
      ) : (
        <div class="sb-top" data-mini-region="shell.sidebar.top" data-mini-region-label="Search and apps">
          <button type="button" class="search-pill" onClick={(e) => {
            // From the floating sheet the pill leaves with the sheet, so there is nothing for a hint to stand by.
            const sheet = sidebarSheet.peek();
            sidebarSheet.value = false; paletteOpen.value = true;
            if (!sheet) slowUse("palette", anchorOf(e.currentTarget));
          }} aria-label={shortcutTitle("Search, open or ask", "Mod+K")} data-rest-scope>
            <Icon name="search" size={13} /><span class="t">Search, open or ask</span><span class="kbd" data-rest="hover">{formatShortcut("Mod+K")}</span>
          </button>
          {!placed && lay === "day" && <DayHeader />}
          {/* The focused tab list has the tabs' own buttons in the row where the lens stands. The rest of this block is the same in
              both, so the search and the app icons stay where they were when a browser comes to the front. */}
          {!placed && lay === "thread" && (tabScope ? (
            <ThreadHeader compact>
              {tabSearch && <button ref={searchButton} type="button" class="sb-ib th-tab-search" aria-label="Search tabs" title="Search tabs (/)"
                aria-keyshortcuts="/" aria-expanded={searchOpen} onClick={searchOpen ? closeSearch : tabSearch.show}
                onKeyDown={(e) => {
                  if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing) { e.preventDefault(); tabSearch.show(); }
                }}>
                <Icon name="search" size={15} />
              </button>}
            </ThreadHeader>
          ) : <ThreadHeader />)}
          {/* The spaces stand right over their tiles, in every layout. */}
          {!placed && !locked && <SpacesRow />}
          {/* Day, Stacks and Rooms list no pinned tab (they are not of an hour, a pile or a room), and their apps have a row of their own: only the pins. */}
          {!placed && (lay === "day" || lay === "stacks" || lay === "rooms") && pins.length > 0 && (
            <RovingStrip tiles={pins.map(keyOf)} class="sb-pins" label="Pinned" pinDrop>
              {(tab) => pins.map((e, i) => <PinButton key={keyOf(e)} e={e} tab={tab(i)} onMenu={onMenu} />)}
            </RovingStrip>
          )}
          {!placed && pins.length === 0 && PINS_ABOVE.has(lay) && <PinFirst />}
          {/* One row: the pins, then "All apps" as its last tile (the other pins wait in the launcher's Pinned section). */}
          {!placed && (lay === "browser" || lay === "thread") && (favItems.length + pins.length + pending.length + apps_.length > 0) && (
            <RovingStrip tiles={plan.tiles} cells={plan.cells} arrange={!detached} class={`sb-pins${spaced ? " sp-strip" : ""}`} label="Favourites and apps" pinDrop data-mini-region="shell.sidebar.pins" data-mini-region-label="Favourites">
              {(tab) => drawStrip(plan, tab, (i, t) => {
                const pin = pins[i], item = favItems[i - pins.length], at = i - pins.length - favItems.length;
                if (pin) return <PinButton key={`${pin.appId}/${pin.id}`} e={pin} tab={t} onMenu={onMenu} />;
                if (item !== undefined && isFolder(item)) return <FolderTile key={itemId(item)} f={item} tab={t} />;
                const app = item !== undefined ? appOf.get(item) : undefined;
                if (app) return <AppButton key={app.id} a={app} big tab={t} tile={!detached} />;
                const wait = pending[at];
                if (wait) return <PendingAppButton key={`pending/${wait.id}`} a={wait} big tab={t} />;
                if (emptySpace && at === pending.length) return <button key="empty" type="button" class="sp-empty" data-grid-cell="" data-grid-focus="" tabIndex={t} onClick={openLauncher}>Pin the apps you want here</button>;
                return <AllAppsButton key="all" cls="sb-allapps sb-allapps-tile" label={hiddenLabel(stripHidden)} onClick={openLauncher} tab={t}><Icon name="grid" size={16} /></AllAppsButton>;
              }, (a, t, folder) => <AppButton key={a.id} a={a} big tab={t} tile={!detached} inFolder={folder} />)}
            </RovingStrip>
          )}
        </div>
      )}

      {project && <ProjectHead key={project.team ?? project.id} p={project} />}
      {loose && <LooseHead />}
      {!placed && !rail && !locked && !strip && !detached && <ProjectsShelf compact={!!tabScope} />}
      {!placed && !rail && <PinnedLayouts />}
      {/* Going back to an open app is one press in every layout; the Browser layout has the same rows in its list, with their items. */}
      {!placed && !rail && !locked && lay !== "browser" && <OpenAppsAbove />}

      <div class="sb-listwrap" style={railFit ? { minHeight: `${railFit.tabsPx}px` } : undefined}>
        <nav ref={listRef} class="sb-scroll mini-scroll-fade" data-mini-region="shell.sidebar.list" data-mini-region-label="Sidebar list" onClick={onStage} data-arrows={placed || (!rail && !OWN_KEYS.has(lay)) ? "" : undefined} onKeyDown={placed || (!rail && !OWN_KEYS.has(lay)) ? onListKey : undefined} aria-label={project ? project.name : loose ? "Not in a project" : lay === "rooms" ? "Rooms" : lay === "journal" ? "Journal" : lay === "tape" ? "Desk history" : lay === "day" ? "Today" : lay === "stacks" ? "Groups" : "Tabs and items"}>
          {rail ? (railLanes ? <RailLanes button={railBtn} rest={railTabs} /> : railTabs.map(railBtn)) : project ? <ProjectList p={project} onMenu={onMenu} /> : loose ? <LooseList onMenu={onMenu} /> : lay === "thread" ? <ThreadList key={tabScope} onMenu={onMenu} tabScope={tabScope} search={tabSearch} /> : lay === "rooms" ? <RoomsList onMenu={onMenu} /> : lay === "journal" ? <JournalList /> : lay === "tape" ? <TapeList /> : lay === "day" ? <DayList onMenu={onMenu} /> : lay === "stacks" ? <StacksList onMenu={onMenu} /> : lay === "zero" ? <InboxList onMenu={onMenu} /> : <ArcList onMenu={onMenu} />}
        </nav>
        <CurrentTabChip list={listRef} rail={rail} />
      </div>

      {canFocusTabs && (
        <div class="th-workspace">
          {/* Not "Workspace": the workspace is the switcher at the top, and this only shows more, or less, of the sidebar.
              No tip: the words say it, and on Linux a tip closing as the button changes could leave the button blank. */}
          <button type="button" class="sb-allapps" onClick={() => setWorkspaceApp(tabScope)}>
            <Icon name={tabScope ? "layers" : "list"} size={15} /><span class="t">{tabScope ? "Show everything" : "Show only tabs"}</span>
          </button>
        </div>
      )}
      {!rail && !tabScope && <SidebarWidgets />}
      {!rail && !locked && !detached && labPieces.value && <SidebarPieces />}
      {!rail && <SidePanel />}

      {!rail && lay !== "browser" && lay !== "thread" && apps_.length + pending.length > 0 && (
        <RovingStrip tiles={[...row.shown.map((a) => a.id), ...pending.map((a) => `pending/${a.id}`), "all"]} class="sb-apps" label="Apps" data-mini-region="shell.sidebar.apps" data-mini-region-label="Apps">
          {(tab) => <>
            {row.shown.map((a, i) => <AppButton key={a.id} a={a} tab={tab(i)} />)}
            {pending.map((a, i) => <PendingAppButton key={`pending/${a.id}`} a={a} tab={tab(row.shown.length + i)} />)}
            <AllAppsButton label={hiddenLabel(row.hidden.length)} onClick={openLauncher} tab={tab(row.shown.length + pending.length)}><Icon name="grid" size={15} /></AllAppsButton>
          </>}
        </RovingStrip>
      )}

      {/* A live card Mini suggests (Labs, Live cards for websites): in the list's own room, so it covers nothing. */}
      {!rail && !locked && !detached && labSiteCards.value && <CardOffer />}

      {/* What is live sits in one stack above the footer (SidebarStatus folds its lines); a detached window's scope is a row of
          the sidebar menu. Status chips and the time ribbon share one row, so they read as one line of status rather than a stack. */}
      <div class="sb-status-stack">
        <div class="sb-chips">
          <CairnChip rail={rail} />
          <RehearseChip rail={rail} />
          <CueSheetChip rail={rail} />
          {!rail && lay !== "tape" && <TimeRibbon />}
        </div>
        <SidebarStatus rail={rail} />
      </div>
      <div class="sb-foot-sep" aria-hidden="true" />
      <div class="sb-foot" data-mini-region="shell.sidebar.footer" data-mini-region-label="Sidebar footer">
        {/* The Agent is the top bar's button; it stays here only where there is no top bar (Sidebar only, a detached window).
            The Library is in the All apps launcher's footer, the command bar and an empty pane. */}
        {(strip || detached) && <IconButton icon="agent" label="Agent" onClick={() => openOnStage(toAgent)} />}
        <IconButton icon="gear" label="Settings" onClick={() => openOnStage(() => openCore("settings"))} />
        {strip && <IconButton icon="sidebar" label="Show the rest of the window" onClick={attachStage} />}
        {!rail && <FootRoom />}
        <button type="button" class="acct-btn" aria-haspopup="menu" aria-expanded={menu?.kind === "acct"} aria-label={`Account and organisation: ${acctLabel}`} title={t?.active?.account ? undefined : "You"} onClick={(e) => setMenu({ kind: "acct", ...upAt(e as any, 290) })}>
          <Avatar name={userName} size={20} />
          {/* The workspace is named at the top: with no organisation the avatar alone stands for the person, never a second "Personal". */}
          {!rail && t?.active?.account && <><span class="t">{acctLabel}</span><Icon name="down" size={12} color="var(--sb-label3)" /></>}
        </button>
      </div>

      {!sheet && !rail && !strip && (
        <WidthGrip registerCancel={(fn) => { cancelResize.current = fn; }}
          onStart={() => { resizeFrom.current = sidebarWidth.peek(); sidebarResizing.value = true; }}
          onPreview={(w) => { sidebarWidth.value = w; }}
          onCommit={(action) => batch(() => { if (action === "hide") { sidebarWidth.value = resizeFrom.current; sidebarHidden.value = true; } sidebarResizing.value = false; })}
          onCancel={() => batch(() => { sidebarWidth.value = resizeFrom.current; sidebarResizing.value = false; })}
          onSet={stepSidebarWidth}
          onReset={() => stepSidebarWidth(SIDEBAR_WIDTH_DEFAULT)}
          onCollapse={() => { sidebarDetent.value = null; setSidebarCollapsed(true); }} />
      )}

      {/* Sidebar announcements (`sbAnnounce`) are the shell's polite region, mounted once in FrameOverlays: a second
          region here made every polite sentence be read twice. */}
      {menu?.kind === "ctx" && <WorkspaceMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
      {menu?.kind === "acct" && <AccountMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
      {menu?.kind === "layout" && <LayoutMenu x={Math.max(8, menu.x)} y={menu.y} onClose={() => setMenu(null)}
        scope={detached && detachedAppIds.length > 0 ? { scoped: !!scoped, toggle: () => setDetachedSidebarScope(scoped ? "workspace" : "app") } : undefined} />}
      {entryMenu && !entryMenu.snooze && <EntryMenu m={entryMenu} snooze={lay === "thread" || lay === "day" || lay === "zero"} onClose={() => setEntryMenu(null)} onSnooze={(m) => setEntryMenu(m)} />}
      {entryMenu?.snooze && !entryMenu.pick && <SnoozeMenu e={entryMenu.e} many={entryMenu.many} x={entryMenu.x} y={entryMenu.y} onClose={() => setEntryMenu(null)} onPick={() => setEntryMenu({ ...entryMenu, pick: true })} />}
      {entryMenu?.snooze && entryMenu.pick && <SnoozePicker e={entryMenu.e} many={entryMenu.many} x={entryMenu.x} y={entryMenu.y} onClose={() => setEntryMenu(null)} onBack={() => setEntryMenu({ ...entryMenu, pick: false })} />}
      {modal && <SheetTrap root={root} />}
    </aside>
  );
}
