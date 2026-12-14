import { stageInstant } from "./instantSidebar";
import { BandRim } from "./Rim";
import { anchorOf, slowUse } from "../state/firstHints";
import { batch, effect } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, IconButton, MenuItem, MenuSep, Popover, formatShortcut, useTooltip } from "@mini/kit";
import { hideSidebarOnCollapse, sidebarMode, sidebarSheet, setSidebarCollapsed, sidebarCollapsed, sidebarHidden, sidebarToggleStyle, layout, focused, activeLabel, toggleAgentPanel, agentPanelOpen, connection, maxPanes, soloPane, islandEntries, islandOpen, peerWindows, winW, relaySessionId } from "../state/store";
import { sidebarGlidingIn, sidebarGlidingOut } from "./sidebarSlide";
import { hasActivities } from "../state/islandActivities";
import { micActive } from "./micRuntime";
import { PaneHeader, startSoloMove } from "./Panes";
import { PaneBandActions } from "./ViewActions";
import { LayoutPickerButton } from "./LayoutPicker";
import { PaneCountButton } from "./PaneCount";
import { IslandCard, IslandView } from "./Island";
import { IslandHost } from "./voice/IslandHost";
import { takeover } from "./voice/hostState";
import { appName } from "../state/sidebar";
import { statusView, wireStatus, type ShownStatus } from "../state/status";
import { appCommand } from "./appCommand";
import { TopbarActions } from "./TopbarActions";
import { TopbarInbox } from "./Inbox";
import { OfflineChip } from "./OfflineChip";
import { AppUpdateBand } from "./AppUpdateBand";
import { BandLeft, BandRight, useBandFit, useBandRooms } from "./BrowserBand";
import { bandHidesLayouts, bandView, pageCardInk, wireToolbar } from "../state/toolbar";
import { wireCardInk } from "../state/cardInk";
import { strip as topbarStrip } from "../state/topbarActions";
import { TopbarWidgets } from "./TopbarWidgets";
import { RelayIndicator } from "./RelayIndicator";
import { RecdoPill } from "./Recdo";
import { lockedNow, presenting, setPresenting } from "../state/audience";
import { labGlance } from "../state/labSignals";
import { GlanceChip } from "./GlanceSafe";
import { dnd, dndEnds, setDnd, setDndUntil, wireProactive } from "../state/proactive";
import { dndChoices, dndEndText } from "../state/proactiveModel";
import { QuietChip, QuietMenuItems } from "./QuietHour";
import { FocusChip, FocusMenuItems } from "./FocusDim";
import { focusDimActive } from "../state/focusDimSignals";
import { quietActive } from "../state/quietSignals";
import "./intents.css";
import { windowDrag } from "./windowDrag";
import { WindowCaption } from "./WindowCaption";
import { layoutMode, modeInfo, setLayoutMode } from "../state/layoutMode";
import { CollabStatusPill } from "@mini/kit";
import { focusedCollab, inTeamContext, setAppCollabMode } from "../state/collabScope";
import { shellSkin, shellStageMode } from "../state/stageMode";
import { openRuntimeSwitcher } from "./RuntimeSwitcher";
import { useRelayStatus } from "../pages/relay/useRelayStatus";
import { navigate, paletteOpen, toast, topbarRelayChip, topbarSearchEntry } from "../state/store";
import { packById, themePackPref } from "../state/themePack";
import { frameSupports } from "./frames/capabilities";
import { isEditing, toggleEditMode } from "../state/layoutEdit";
import { EdIcon } from "./layoutEdit/icons";
import { centredRoom } from "./voice/geometry";
import { SeasonChip } from "./SeasonChip";
import { TabletRoomsButton } from "./TabletRooms";

// ---------------------------------------------------------------- status items (CONTRACT § 5)

function StatusIcon({ icon }: { icon: string }) {
  return icon.startsWith("data:") ? <img class="tb-st-img" src={icon} alt="" aria-hidden="true" /> : <Icon name={icon} size={15} />;
}

const label = (i: ShownStatus) => [appName(i.appId), i.tooltip ?? i.text].filter(Boolean).join(": ");
const activate = (i: ShownStatus, menuId?: string) => void (menuId ? appCommand(i.appId, "status.menu", { id: menuId }) : appCommand(i.appId, "status.click", {}));

type Open = { x: number; y: number; items: ShownStatus[]; overflow: boolean } | null;

/** The top band's status items: at most 4, most recent first, the rest behind "More". */
function StatusItems() {
  useEffect(() => { wireStatus(); }, []);
  const [menu, setMenu] = useState<Open>(null);
  const { shown, more } = statusView.value;
  if (!shown.length) return null;
  const at = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: r.right - 240, y: r.bottom + 6 }; };
  const click = (i: ShownStatus, e: MouseEvent) => { if (i.menu?.length) setMenu({ ...at(e), items: [i], overflow: false }); else activate(i); };
  return (
    <div class="tb-status nodrag" role="group" aria-label="Status" data-mini-region="shell.topband.status" data-mini-region-label="Status">
      {shown.map((i) => (
        <button key={i.appId} type="button" class="tb-st" data-tint={i.tint} aria-label={label(i)} title={label(i)} aria-haspopup={i.menu?.length ? "menu" : undefined} onClick={(e) => click(i, e as unknown as MouseEvent)}>
          <StatusIcon icon={i.icon} />
          {i.text && <span class="tb-st-t">{i.text}</span>}
          {i.progress !== undefined && <span class="tb-st-bar" aria-hidden="true"><i style={{ width: `${Math.round(i.progress * 100)}%` }} /></span>}
        </button>
      ))}
      {more.length > 0 && (
        <button type="button" class="tb-st" aria-label={`${more.length} more status item${more.length > 1 ? "s" : ""}`} title="More" aria-haspopup="menu" onClick={(e) => setMenu({ ...at(e as unknown as MouseEvent), items: more, overflow: true })}>
          <Icon name="more" size={15} /><span class="tb-st-t">{more.length}</span>
        </button>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={240} label="Status" onClose={() => setMenu(null)}>
          {menu.items.map((i, n) => (
            <div key={i.appId}>
              {n > 0 && <MenuSep />}
              {menu.overflow || !i.menu?.length
                ? <MenuItem icon={i.icon.startsWith("data:") ? "box" : i.icon} sub={i.tooltip ?? i.text} onClick={() => { setMenu(null); if (!i.menu?.length) activate(i); }}>{appName(i.appId)}</MenuItem>
                : null}
              {i.menu?.map((m) => <MenuItem key={m.id} indent={menu.overflow ? 18 : 0} onClick={() => { setMenu(null); activate(i, m.id); }}>{m.label}</MenuItem>)}
            </div>
          ))}
        </Popover>
      )}
    </div>
  );
}

/**
 * Active-state chips (AK9, AK18). A secondary switch lives in the Controls menu while it is off; the moment it is on, the band
 * says so with a chip that also turns it off, so Presenting or Do Not Disturb can never be forgotten.
 */
function ActiveChips() {
  useEffect(() => { wireProactive(); }, []);
  const presentingOn = presenting.value;
  const dndOn = dnd.value;
  const until = dndEnds.value;
  const hm = until ? new Date(until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  // Glance-safe (Labs) draws its own audience chip, which says "Sharing" while Presenting is on, so the Presenting chip steps aside.
  const glance = labGlance.value;
  // A running quiet hour (labs.quiet) is a timed Do Not Disturb: its chip stands in for the Do Not Disturb one.
  const quiet = quietActive.value;
  // A running focus block (labs.focusdim) has its own chip, with the soft dot for what waits for you.
  const focusOn = focusDimActive.value;
  if (!glance && !presentingOn && !dndOn && !focusOn) return null;
  return (
    <>
      {focusOn && <FocusChip />}
      {glance && <GlanceChip />}
      {presentingOn && !glance && (
        <button type="button" class="tb-chip tb-pres-chip nodrag" aria-pressed="true" title="Presenting: private details are hidden. Press to show them again." aria-label="Stop presenting: show private details again" onClick={() => setPresenting(false)}>
          <Icon name="eyeoff" size={12} />Presenting
        </button>
      )}
      {quiet && <QuietChip />}
      {dndOn && !quiet && (
        <button type="button" class="tb-chip tb-dnd-chip nodrag" data-testid="dnd-switch" aria-pressed="true" title={`Do Not Disturb is on ${dndEndText(until, Date.now())}. Only urgent alerts come through. Press to turn it off.`} aria-label="Turn off Do Not Disturb" onClick={() => void setDnd(false)}>
          <Icon name="bell" size={12} />Do Not Disturb{hm ? ` · ${hm}` : ""}
        </button>
      )}
    </>
  );
}

/**
 * One calm Controls button for the band's secondary switches: Presenting, Do Not Disturb, windows and runtimes, the relay when it
 * is idle or its chip is hidden. Each shows its state inside the menu; the ones that are on also show as a chip in the band (ActiveChips), and a dot on
 * the button says something inside is on.
 */
function TopbarControls({ focusMode, others, relayInMenu }: { focusMode: boolean; others: number; relayInMenu: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [dndPick, setDndPick] = useState(false);
  const [quietPick, setQuietPick] = useState(false);
  const presentingOn = presenting.value;
  const dndOn = dnd.value;
  const live = presentingOn || dndOn;
  const close = () => { setAt(null); setDndPick(false); setQuietPick(false); };
  const open = (e: MouseEvent) => {
    if (at) { close(); return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: r.right - 248, y: r.bottom + 6 });
  };
  return (
    <span class="tb-ctl nodrag">
      <button type="button" class="ib tb-controls" data-testid="topbar-controls" aria-label="Controls" aria-haspopup="menu" aria-expanded={!!at} title="Controls: presenting, Do Not Disturb, windows" onClick={(e) => open(e as unknown as MouseEvent)}>
        <Icon name="more" size={18} />
        {live && <span class="tb-ctl-dot" aria-hidden="true" />}
        {others > 0 && !live && <span class="tb-act-n num" aria-hidden="true">{others > 9 ? "9+" : others}</span>}
      </button>
      {at && (
        <Popover x={at.x} y={at.y} width={248} label="Controls" onClose={close}>
          <MenuItem icon={presentingOn ? "eyeoff" : "eye"} check={presentingOn} sub={presentingOn ? "On: private details are hidden" : "Hide private details while you share your screen"} onClick={() => { close(); setPresenting(!presentingOn); }}>Presenting</MenuItem>
          {dndOn
            ? <MenuItem icon="bell" check sub={`On ${dndEndText(dndEnds.value, Date.now())}: only urgent alerts come through`} onClick={() => { close(); void setDnd(false); }}>Do Not Disturb</MenuItem>
            : dndPick
              ? dndChoices(Date.now()).map((d) => <MenuItem key={d.id} icon="bell" indent={12} onClick={() => { close(); void setDndUntil(d.until); }}>{d.label}</MenuItem>)
              : <MenuItem icon="bell" sub="Hold back alerts from apps" onClick={() => setDndPick(true)}>Do Not Disturb…</MenuItem>}
          {!dndPick && <QuietMenuItems close={close} pick={quietPick} onPick={() => setQuietPick(true)} />}
          {!dndPick && !quietPick && <FocusMenuItems close={close} />}
          {!focusMode && <MenuSep />}
          {!focusMode && <MenuItem icon="columns" sub={others ? `${others} other open` : undefined} onClick={() => { close(); openRuntimeSwitcher(); }}>Windows and runtimes</MenuItem>}
          {relayInMenu && <MenuItem icon="link" onClick={() => { close(); navigate("relay"); }}>Mini Relay</MenuItem>}
        </Popover>
      )}
    </span>
  );
}

/**
 * The band's Search entry (Settings › Appearance › Top bar, SET-09): opens the bar, as ⌘K does. Off unless the person turns it
 * on, since the sidebar's search pill already does the same.
 */
export function BandSearch() {
  if (!topbarSearchEntry.value) return null;
  return (
    <button type="button" class="tb-st tb-search nodrag" data-testid="band-search" aria-label={`Search, open or ask (${formatShortcut("Mod+K")})`} title={`Search, open or ask (${formatShortcut("Mod+K")})`}
      onClick={() => { paletteOpen.value = true; }}>
      <Icon name="search" size={15} /><span class="tb-st-t">Search {formatShortcut("Mod+K")}</span>
    </button>
  );
}

const isMacKeys = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The Edit layout button: the kit tooltip with its shortcut as keycaps (the OS `title` carries the same words in "native" mode). */
function EditLayoutButton() {
  const label = isEditing.value ? "Stop editing the layout" : "Edit layout";
  const { anchor, tip } = useTooltip({ label, shortcut: "Mod+Shift+E" });
  return (
    <>
      <button type="button" class="ib tb-edit nodrag" data-mini-edit-keep="" aria-label={label} aria-pressed={isEditing.value}
        aria-keyshortcuts={isMacKeys ? "Meta+Shift+E" : "Control+Shift+E"} {...anchor} onClick={toggleEditMode}
        style={isEditing.value ? { background: "color-mix(in srgb, var(--guide) 12%, transparent)", color: "var(--guide)" } : undefined}>
        <EdIcon name="layout" size={18} />
      </button>
      {tip}
    </>
  );
}

export function toggleSidebar() {
  const mode = sidebarMode.peek();
  const target = sidebarToggleStyle.peek() !== "instant" || window.innerWidth < 1100 ? null
    : mode === "full" ? (hideSidebarOnCollapse.peek() ? "hidden" : "rail") : "full";
  if (stageInstant(target, () => {
    if (sidebarMode.peek() === mode && sidebarToggleStyle.peek() === "instant") applySidebarToggle();
  })) return;
  applySidebarToggle();
}

function applySidebarToggle() {
  // Sub-microsecond Overlay hot path: when already in Overlay mode on Classic, flip the single signal
  // directly (0 pack scans, 0 batch overhead, 0 Preact renders on Frame/TopBand/Sidebar/Panes/FrameLayer).
  const pref = themePackPref.peek();
  if ((!pref || pref === "classic") && sidebarToggleStyle.peek() === "overlay" && sidebarHidden.peek()) {
    sidebarSheet.value = !sidebarSheet.peek();
    return;
  }
  // A theme pack's frame draws its own side surface and has no hidden state (frames/capabilities.ts): say so rather
  // than doing nothing, so Mod+\ and the palette command are never silent.
  const pack = packById(pref);
  if (pack && pack.frame !== "classic" && !frameSupports(pack.frame, "collapse")) {
    toast(`${pack.name} keeps its sidebar in view. Switch to the Classic look to hide it.`, { icon: "sidebar" });
    return;
  }
  batch(() => {
    const style = sidebarToggleStyle.peek();
    if (style === "overlay") {
      if (sidebarMode.value !== "hidden") {
        sidebarHidden.value = true;
        sidebarCollapsed.value = false;
        sidebarSheet.value = false;
      } else {
        sidebarSheet.value = !sidebarSheet.value;
      }
      return;
    }
    if (sidebarHidden.value) {
      if (style === "slide") { sidebarGlidingIn.value = true; sidebarGlidingOut.value = false; }
      sidebarHidden.value = false;
      sidebarSheet.value = sidebarMode.value === "hidden";
    } else if (sidebarMode.value === "full") {
      if (style === "slide" && hideSidebarOnCollapse.peek()) { sidebarGlidingOut.value = true; sidebarGlidingIn.value = false; }
      setSidebarCollapsed(true);
    } else if (sidebarMode.value === "rail" && window.innerWidth >= 1100) {
      sidebarCollapsed.value = false;
    } else {
      sidebarSheet.value = !sidebarSheet.value;
    }
  });
}

/** Isolated sidebar toggle button: syncs `aria-expanded` directly via signal effect so Overlay Cmd+S triggers 0 Preact renders. */
function ShowSidebarButton({ hidden }: { hidden: boolean }) {
  const slotRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!hidden) return;
    return effect(() => {
      const btn = slotRef.current?.firstElementChild;
      if (btn) btn.setAttribute("aria-expanded", String(sidebarSheet.value));
    });
  }, [hidden]);
  return (
    <span ref={slotRef} class="tb-sb-slot">
      <IconButton icon="sidebar" size={18} label="Show sidebar" expanded={hidden ? sidebarSheet.peek() : undefined} onClick={(e) => { toggleSidebar(); slowUse("sidebar", anchorOf(e.currentTarget as Element)); }} />
    </span>
  );
}

export function TopBand() {
  // Zero redundancy: a view is named once. Alone on the stage (store `soloPane`) the band names it and carries its
  // controls; among others each pane names itself, so the band only says what nothing else on screen does: the
  // workspace when the sidebar is not showing it, or the product while nothing is open.
  const solo = soloPane.value;
  const workspace = sidebarMode.value === "full" ? "" : activeLabel.value.workspace;
  const title = focused.value ? workspace : "Mini";
  const sub = focused.value ? "" : workspace;
  const mode = Math.min(layout.value.mode, maxPanes.value);
  const agentOpen = agentPanelOpen.value;
  // While Voice Island owns the band it covers it: nothing underneath may take focus (it is also hidden from screen readers).
  // The strip and a view/sidebar skin hide the band (styles.css): it must not take focus or be read there either.
  const skin = shellSkin.value;
  // Voice up: the island app covers the whole band (IslandHost passes `keep: 0`), sidebar button and title included. So the
  // whole bar steps out, like a covered one: inert, unread, and hidden (voice.css) so nothing ghosts through the Voice glass.
  const voiceUp = takeover.value !== "rest";
  const covered = shellStageMode.value === "launcher-strip" || skin === "view" || skin === "sidebar";
  const collab = focusedCollab.value;
  const others = peerWindows.value.length;
  // A single-surface layout mode (X8) keeps the band to the essentials and offers the way back.
  const lm = layoutMode.value;
  const focusMode = lm !== "shell";
  // Nothing for the island to say: it steps back until hovered or focused (styles.css `.tb-center.idle`).
  const islandIdle = !covered && !voiceUp && !islandOpen.value && !micActive.value && !hasActivities.value && islandEntries.value.every((e) => e.kind === "rest");
  const [windowVisible, setWindowVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const visibility = () => setWindowVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", visibility);
    visibility();
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  const relay = useRelayStatus(lockedNow.value || !windowVisible || covered || voiceUp || relaySessionId.value !== null, { idlePollMs: 60_000 });
  // Idle Relay moves into Controls; the chip and menu share the band's single status request.
  const relayIdle = !lockedNow.value && !relay.unavailable && !relay.error
    && relay.data?.status.state === "running" && !(relay.data.status.sessions && relay.data.status.sessions > 0);
  // The person hid the Relay chip (Settings › Appearance › Top bar): Mini Relay stays one press away in Controls.
  const relayChip = topbarRelayChip.value;
  const relayLive = !lockedNow.value && !relay.unavailable && !relay.error && !!relay.data?.status && relay.data.status.state !== "stopped";
  const relayInMenu = relayIdle || (!relayChip && relayLive);
  const rightRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const spaceRef = useRef<HTMLSpanElement>(null);
  // The Browser's bar in the band (state/toolbar.ts): navigation and the domain pill take the title's place, page items join the right group.
  useEffect(() => { wireToolbar(); }, []);
  // The page's own colour in the card's strip (state/cardInk.ts): three variables on the root, only while a Browser is hosted.
  useEffect(() => wireCardInk(document.documentElement, pageCardInk), []);
  const bv = bandView.value;
  const workspaceNamed = sidebarMode.value === "full" || (!bv && !solo && !!workspace);
  const bandRoom = useBandRooms(headerRef, !!bv);
  const bandFit = useBandFit(bv, bandRoom);
  const hideLayouts = bandHidesLayouts.value;
  const stripApp = topbarStrip.value?.appId;
  // The shell's microphone chip sits left of the band's right-hand controls, wherever they end up (voice/voice.css `.vi-mic`).
  useEffect(() => {
    const el = rightRef.current;
    if (!el) return;
    const root = document.documentElement;
    const free = spaceRef.current, band = headerRef.current;
    let lastRight = -1;
    let lastRoom = -1;
    const write = (entries?: ResizeObserverEntry[]) => {
      if (band?.parentElement?.classList.contains("sb-anim")) return;
      const checkRight = !entries || entries.some((e) => e.target === el);
      if (checkRight) {
        const rw = Math.round(el.getBoundingClientRect().width);
        if (rw !== lastRight) {
          lastRight = rw;
          root.style.setProperty("--tb-right-w", `${rw}px`);
        }
      }
      // The widest pill that fits in the middle of the band without covering the buttons either side (styles.css `.island-wrap`).
      // Written on the band itself (not :root) so resizing the band during sidebar transitions never invalidates the whole shell's styles.
      if (free && band) {
        const room = centredRoom(band.getBoundingClientRect(), free.getBoundingClientRect());
        if (room !== lastRoom) {
          lastRoom = room;
          band.style.setProperty("--tb-room-w", `${room}px`);
        }
      }
    };
    write();
    // The measure leaves with the band: a theme whose frame draws no top band must not keep Classic's width on the root.
    const clear = () => { root.style.removeProperty("--tb-right-w"); band?.style.removeProperty("--tb-room-w"); };
    const onSettled = () => write();
    window.addEventListener("mini:sidebar-settled", onSettled);
    if (typeof ResizeObserver === "undefined") return () => { window.removeEventListener("mini:sidebar-settled", onSettled); clear(); };
    const ro = new ResizeObserver((entries) => write(entries));
    ro.observe(el);
    if (free) ro.observe(free);
    return () => { window.removeEventListener("mini:sidebar-settled", onSettled); ro.disconnect(); clear(); };
  }, []);
  return (
    <>
    <header ref={headerRef} class="topband" data-mini-region="shell.topband" data-mini-region-label="Top bar" onMouseDown={windowDrag} aria-label="Window" data-voice={voiceUp ? "up" : undefined} aria-hidden={covered || voiceUp ? "true" : undefined} {...({ inert: covered || voiceUp } as object)}>
      {/* No box under Classic (display: contents); Liquid Glass makes it the band's leading capsule (liquid.css). */}
      <div class="tb-lead" data-glass="" data-glass-id="band-lead" data-glass-depth="1">
        {/* With the sidebar full the toggle lives in the sidebar's own top row (Sidebar.tsx); here only for a rail or hidden sidebar (smoothly folded via --sb-p during Slide). */}
        {(sidebarMode.value !== "full" || sidebarGlidingIn.value) && (
          <ShowSidebarButton hidden={sidebarMode.value === "hidden"} />
        )}
        {/* Rooms on a tablet (labs.tabletrooms): the Rooms sheet's way in, only in the tablet mode. */}
        <TabletRoomsButton />
        {bv ? (
          <BandLeft key={bv.itemId} view={bv} fit={bandFit} hidden={voiceUp} snug />
        ) : solo ? (
          <div class="tb-title solo" aria-live="off" data-mini-region="shell.topband.title" data-mini-region-label="Title"><PaneHeader item={solo} band onPointerDown={(e) => startSoloMove(e, solo)} /></div>
        ) : title ? (
          <div class="tb-title" aria-live="off" data-mini-region="shell.topband.title" data-mini-region-label="Title">
            <div class="a">{title}</div>
            {sub && <div class="b">{sub}</div>}
          </div>
        ) : null}
      </div>
      {/* Ambient rim (labs.rim) for the one view on the stage: it has no header, so the bar's bottom edge carries its light. */}
      {solo && <BandRim id={solo.id} />}
      <div class={`tb-center nodrag${islandIdle ? " idle" : ""}`} data-mini-region="shell.topband.centre" data-mini-region-label="Island"><IslandView /></div>
      <span ref={spaceRef} class="window-drag-space" style={{ flex: 1 }} />
      <div ref={rightRef} class="tb-right" data-glass="" data-glass-id="band-right" data-glass-depth="1" data-mini-region="shell.topband.right" data-mini-region-label="Top-bar controls">
      {bv && <BandRight key={bv.itemId} view={bv} fit={bandFit} hidden={voiceUp} pane={solo && solo.id === bv.itemId ? solo : null} />}
      {solo && !bv && <PaneBandActions item={solo} />}
      {connection.value === "reconnecting" && <span class="conn" role="status">Reconnecting…</span>}
      <OfflineChip />
      <BandSearch />
      {!(bv && stripApp === bv.appId) && <TopbarActions />}
      {focusMode && (
        <button type="button" class="tb-mode nodrag" onClick={() => setLayoutMode("shell")} aria-label={`${modeInfo(lm).label} mode. Show the workspace`} title={`Show the workspace (${formatShortcut("Mod+K")} for anything else)`}>
          <Icon name={modeInfo(lm).icon} size={13} /><span>{modeInfo(lm).label} mode</span><span class="sep" aria-hidden="true" />Show workspace
        </button>
      )}
      {!focusMode && <TopbarWidgets visible={windowVisible && !covered && !voiceUp} />}
      <TopbarInbox />
      <AppUpdateBand />
      {!relayIdle && relayChip && <RelayIndicator load={relay} />}
      {/* Recipes by doing (labs.recdo): the recording pill, here because no page ever covers the top bar. */}
      <RecdoPill />
      {collab && (
        <span class="tb-collab nodrag">
          <CollabStatusPill scope={collab.scope} peers={collab.report.peers} status={collab.report.status} compact={winW.value < 1100} personalCopy={collab.personalCopy}
            readOnly={collab.report.readOnly} workspaceLabel={workspaceNamed ? "icon" : "name"}
            onPersonalCopy={inTeamContext.value ? (on) => { setAppCollabMode(collab.appId, on ? "personal" : "team"); } : undefined} />
        </span>
      )}
      <StatusItems />
      <SeasonChip />
      <ActiveChips />
      {!focusMode && !hideLayouts && <div class="tb-layouts" role="group" aria-label="Layout" data-mini-region="shell.topband.layouts" data-mini-region-label="Layout buttons">
        {/* Simple first: one button splits or joins the window, and the layout menu holds the rest (1, 2 or 3 panes, arrangements,
            saved layouts). Mod+1, Mod+2 and Mod+3 still work everywhere. */}
        <PaneCountButton m={mode === 1 ? 2 : 1} on={false} />
        <LayoutPickerButton />
      </div>}
      {/* The layout editor's way in and out: never inside a region that can be hidden (state/layoutEdit.ts PROTECTED_SHELL). */}
      <EditLayoutButton />
      <TopbarControls focusMode={focusMode} others={others} relayInMenu={relayInMenu} />
      <IconButton icon="agent" size={18} label={agentOpen ? "Close agent panel" : "Open agent panel"} color={agentOpen ? "var(--agent-mark, var(--agent))" : "var(--card-ink-muted, var(--muted))"} active={agentOpen} onClick={toggleAgentPanel} />
      </div>
      <IslandCard />
      <WindowCaption />
    </header>
    <IslandHost />
    </>
  );
}
