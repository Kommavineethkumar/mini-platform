import { stageInstant } from "./instantSidebar";
import { BandRim } from "./Rim";
import { anchorOf, slowUse } from "../state/firstHints";
import { keyShown } from "../state/shortcuts";
import { batch, effect, signal } from "@preact/signals";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, IconButton, MenuItem, MenuSep, Popover, Spinner, ariaKeyShortcuts, arrive, formatShortcut, useBump, useLeaving, useTooltip, useMakesRoom } from "@mini/kit";
import { hideSidebarOnCollapse, sidebarMode, sidebarSheet, setSidebarCollapsed, sidebarCollapsed, sidebarHidden, sidebarToggleStyle, layout, focused, activeLabel, toggleAgentPanel, agentPanelOpen, connection, maxPanes, soloPane, itemTitle, islandEntries, islandOpen, peerWindows, winW, relaySessionId } from "../state/store";
import { alone } from "../state/teamSize";
import { openWhoSees } from "../state/whoCanSeeStore";
import { sidebarGlidingIn, sidebarGlidingOut } from "./sidebarSlide";
import { hasActivities } from "../state/islandActivities";
import { micActive } from "./micRuntime";
import { PaneHeader, startSoloMove } from "./Panes";
import { paneMotionOn } from "./paneSettle";
import { usePinch, useSwipe } from "./useShellGestures";
import { PaneBandActions, PaneMenu } from "./ViewActions";
import { TopbarMenu, onBareBand } from "./TopbarMenu";
import { LayoutPickerButton } from "./LayoutPicker";
import { BAND_ICON, PaneCountButton } from "./PaneCount";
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
import { lazyComponent } from "./lazy";
import { playerOn } from "../state/playerLab";
import { lockedNow, presenting, setPresenting } from "../state/audience";
import { labPremended } from "../state/labSignals";
import { hostQuiet } from "../state/hostQuiet";
import { offlineSince } from "../state/offline";
import { appUpdate } from "../state/appUpdate";
import { GlanceChip } from "./GlanceSafe";
import { useBandSlide } from "./bandSlide";
import { dnd, dndEnds, setDnd, setDndUntil, wireProactive } from "../state/proactive";
import { dndChoices, dndEndText } from "../state/proactiveModel";
import { QuietMenuItems } from "./QuietHour";
import { FocusMenuItems } from "./FocusDim";
import { focusDimActive } from "../state/focusDimSignals";
import { quietActive } from "../state/quietSignals";
import "./intents.css";
import { windowDrag } from "./windowDrag";
import { windowChromePlatform } from "../state/windowOps";
import { WindowCaption } from "./WindowCaption";
import { layoutMode, modeInfo, setLayoutMode } from "../state/layoutMode";
import { CollabStatusPill } from "@mini/kit";
import { focusedCollab, inTeamContext, setAppCollabMode } from "../state/collabScope";
import { shellSkin, shellStageMode } from "../state/stageMode";
import { openRuntimeSwitcher } from "./RuntimeSwitcher";
import { useRelayStatus } from "../pages/relay/useRelayStatus";
import { REMOTE_LABEL } from "../pages";
import { navigate, paletteOpen, toast, topbarRelayChip, topbarSearchEntry } from "../state/store";
import { packById, themePackPref } from "../state/themePack";
import { frameSupports } from "./frames/capabilities";
import { isEditing, toggleEditMode } from "../state/layoutEdit";
import { EdIcon } from "./layoutEdit/icons";
import { TITLE_NAME_MAX, centredRoom, pillShift, titleTaken } from "./voice/geometry";
import { SeasonChip } from "./SeasonChip";
import { TabletRoomsButton } from "./TabletRooms";
import { TipButton } from "./TipButton";
import { SwitcherButton, TrailButtons } from "./TrailButtons";

/** Controls for what's playing (Labs, the Browser's `labsPlayer`): loads with the switch (docs/design/player.md). */
const PlayerPill = lazyComponent(() => import("./player/PlayerPill").then((m) => m.PlayerPill));

// ---------------------------------------------------------------- status items (CONTRACT § 5)

function StatusIcon({ icon }: { icon: string }) {
  return icon.startsWith("data:") ? <img class="tb-st-img" src={icon} alt="" aria-hidden="true" /> : <Icon name={icon} size={BAND_ICON} />;
}

const label = (i: ShownStatus) => [appName(i.appId), i.tooltip ?? i.text].filter(Boolean).join(": ");
const activate = (i: ShownStatus, menuId?: string) => void (menuId ? appCommand(i.appId, "status.menu", { id: menuId }) : appCommand(i.appId, "status.click", {}));

/** What may hold the band's one status slot, most urgent first. Only the most urgent live thing shows; the rest wait in
 *  Controls › Now (docs/dev/SIMPLE_FIRST.md: show it when it applies, one thing at a time). */
export const STATUS_RANK = ["offline", "presenting", "asks", "update", "relay", "collab", "app"] as const;
export type StatusKind = (typeof STATUS_RANK)[number];

/** The slot's candidates, most urgent first. The sort is stable, so items of one kind keep their order (app items: newest first). */
export function rankStatus<T extends { kind: StatusKind }>(items: readonly T[]): T[] {
  return items.map((it, n) => ({ it, n }))
    .sort((a, b) => STATUS_RANK.indexOf(a.it.kind) - STATUS_RANK.indexOf(b.it.kind) || a.n - b.n)
    .map((x) => x.it);
}

/** The app status item the slot shows (none while something more urgent already shows in the band), and every other item,
 *  which waits in Controls › Now. `above` is what the band already shows on its own: Offline, an update, the Relay chip, a collaborator. */
export function slotStatus(all: readonly ShownStatus[], above: readonly StatusKind[]): { slot: ShownStatus | null; now: ShownStatus[] } {
  const top = rankStatus([...above.map((kind) => ({ kind, item: null })), ...all.map((item) => ({ kind: "app" as const, item }))])[0]?.item ?? null;
  return { slot: top, now: all.filter((i) => i !== top) };
}

/** "N more" asks Controls to open at its Now section. A count, so a second press asks again. */
const controlsAtNow = signal(0);

/** The top band's status slot: one item, and "N more" for the rest, which opens Controls at Now. */
function StatusItems({ slot, more }: { slot: ShownStatus | null; more: number }) {
  useEffect(() => { wireStatus(); }, []);
  const [menu, setMenu] = useState<{ x: number; y: number; item: ShownStatus } | null>(null);
  const count = useRef<HTMLSpanElement>(null);
  useBump(count, more);
  if (!slot && !more) return null;
  const click = (i: ShownStatus, e: MouseEvent) => {
    if (!i.menu?.length) { activate(i); return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ x: r.right - 240, y: r.bottom + 6, item: i });
  };
  // A slot that opens a menu says whether it is expanded (as Controls and the layout menu do).
  const expanded = (i: ShownStatus) => (i.menu?.length ? !!menu && menu.item.appId === i.appId : undefined);
  return (
    <div class="tb-status nodrag" role="group" aria-label="Status" data-mini-region="shell.topband.status" data-mini-region-label="Status">
      {slot && (
        <TipButton key={slot.appId} class="tb-st" data-tint={slot.tint} aria-label={label(slot)} tip={label(slot)} aria-haspopup={slot.menu?.length ? "menu" : undefined} aria-expanded={expanded(slot)} onClick={(e) => click(slot, e as unknown as MouseEvent)}>
          <StatusIcon icon={slot.icon} />
          {slot.text && <span class="tb-st-t">{slot.text}</span>}
          {slot.progress !== undefined && <span class="tb-st-bar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.round(slot.progress * 100) / 100})` }} /></span>}
        </TipButton>
      )}
      {more > 0 && (
        <TipButton class="tb-st" aria-label={`${more} more status item${more > 1 ? "s" : ""}`} tip="Show them in Controls" aria-haspopup="menu" onClick={() => { controlsAtNow.value += 1; }}>
          <span ref={count} class="quiet-n">{more} more</span>
        </TipButton>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={240} label="Status" onClose={() => setMenu(null)}>
          {menu.item.menu?.map((m) => <MenuItem key={m.id} onClick={() => { setMenu(null); activate(menu.item, m.id); }}>{m.label}</MenuItem>)}
        </Popover>
      )}
    </div>
  );
}

/** Controls › Now: the status items that wait behind the slot's "N more", one row each, with their own menu rows under them. */
function NowItems({ items, close }: { items: readonly ShownStatus[]; close: () => void }) {
  if (!items.length) return null;
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: a labelled group of menu rows, not a form; a fieldset would bring form chrome into the menu */}
      <div role="group" aria-label="Now">
        {items.map((i) => (
          <div key={i.appId}>
            <MenuItem icon={i.icon.startsWith("data:") ? "box" : i.icon} sub={i.tooltip ?? i.text} onClick={() => { close(); if (!i.menu?.length) activate(i); }}>{appName(i.appId)}</MenuItem>
            {i.menu?.map((m) => <MenuItem key={m.id} indent={18} onClick={() => { close(); activate(i, m.id); }}>{m.label}</MenuItem>)}
          </div>
        ))}
      </div>
      <MenuSep />
    </>
  );
}

/** What is on, in a sentence: "Do Not Disturb is on until 6:00 PM", "Presenting and Do Not Disturb are on". */
export function controlsTip(on: readonly string[], dndEnd: string): string {
  if (on.length === 1) return `${on[0]} is on${on[0] === "Do Not Disturb" && dndEnd ? ` ${dndEnd}` : ""}`;
  return `${on.slice(0, -1).join(", ")} and ${on[on.length - 1]} are on`;
}

/**
 * One calm Controls button for the band's secondary switches: Presenting, Do Not Disturb, windows and runtimes, remote access
 * when it is idle or its chip is hidden, and (Now) the status items the slot folded. Each shows its state inside the menu; while
 * one is on, a dot on the button and its name say so ("Controls: Presenting on"), so it can never be forgotten.
 */
function TopbarControls({ focusMode, others, relayInMenu, now }: { focusMode: boolean; others: number; relayInMenu: boolean; now: readonly ShownStatus[] }) {
  useEffect(() => { wireProactive(); }, []);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [dndPick, setDndPick] = useState(false);
  const [quietPick, setQuietPick] = useState(false);
  // A row that asks "for how long" makes room for its choices: they fade in where it stood, and what is under them slides down.
  const picks = useRef<HTMLDivElement>(null);
  useMakesRoom(picks, dndPick ? "dnd" : quietPick ? "quiet" : "", dndPick ? undefined : ":scope > :not(:first-child)");
  const btn = useRef<HTMLButtonElement>(null);
  const dot = useLeaving<HTMLSpanElement>();
  const presentingOn = presenting.value;
  const dndOn = dnd.value;
  // What is on, in the button's name. A running quiet hour or focus block is a timed Do Not Disturb: it counts too.
  const on = [presentingOn && "Presenting", dndOn && "Do Not Disturb", quietActive.value && "Quiet hour", focusDimActive.value && "Focus block"].filter((w): w is string => !!w);
  const live = on.length > 0;
  // The window count is drawn for the eye only; the same news reaches assistive tech as the button's description.
  const note = !live && others > 0 ? `${others} other window${others === 1 ? "" : "s"} open` : "";
  const noteId = useId();
  // The kit's tip, as on the buttons beside it: the system's own came up over the open menu.
  // While something is on, the tip says what the dot stands for, and until when.
  const { anchor: { ref: tipRef, ...anchor }, tip } = useTooltip({ label: live ? controlsTip(on, dndOn ? dndEndText(dndEnds.value, Date.now()) : "") : "Controls: presenting, Do Not Disturb, windows" });
  const close = () => { setAt(null); setDndPick(false); setQuietPick(false); };
  const place = (el: HTMLElement) => { const r = el.getBoundingClientRect(); setAt({ x: r.right - 248, y: r.bottom + 6 }); };
  const open = (e: MouseEvent) => {
    if (at) { close(); return; }
    place(e.currentTarget as HTMLElement);
  };
  // The slot's "N more": open here, at Now (the menu's first section).
  const ask = controlsAtNow.value;
  const seen = useRef(ask);
  useEffect(() => {
    if (ask === seen.current) return;
    seen.current = ask;
    if (btn.current) place(btn.current);
  }, [ask]);
  return (
    <span class="tb-ctl nodrag">
      <button ref={(el) => { btn.current = el; tipRef(el); }} type="button" class="ib tb-controls" data-testid="topbar-controls" aria-label={live ? `Controls: ${on.join(", ")} on` : "Controls"} aria-haspopup="menu" aria-expanded={!!at} {...anchor} aria-describedby={note ? noteId : undefined} onClick={(e) => open(e as unknown as MouseEvent)}>
        <Icon name="sliders" size={BAND_ICON} />
        {live && <span ref={dot} class="tb-ctl-dot" aria-hidden="true" />}
        {others > 0 && !live && <span class="quiet-n" aria-hidden="true">{others > 9 ? "9+" : others}</span>}
      </button>
      {tip}
      {note && <span id={noteId} hidden>{note}</span>}
      {at && (
        <Popover x={at.x} y={at.y} width={248} label="Controls" onClose={close}>
          <NowItems items={now} close={close} />
          <MenuItem icon={presentingOn ? "eyeoff" : "eye"} check={presentingOn} sub={presentingOn ? "On: private details are hidden" : "Hide private details while you share your screen"} onClick={() => { close(); setPresenting(!presentingOn); }}>Presenting</MenuItem>
          <div ref={picks} class="tb-ctl-picks">
            {dndOn
              ? <MenuItem icon="bell" check sub={`On ${dndEndText(dndEnds.value, Date.now())}: only urgent alerts come through`} onClick={() => { close(); void setDnd(false); }}>Do Not Disturb</MenuItem>
              : dndPick
                ? dndChoices(Date.now()).map((d) => <MenuItem key={d.id} icon="bell" indent={12} onClick={() => { close(); void setDndUntil(d.until); }}>{d.label}</MenuItem>)
                : <MenuItem icon="bell" sub="Hold back alerts from apps" onClick={() => setDndPick(true)}>Do Not Disturb…</MenuItem>}
            {!dndPick && <QuietMenuItems close={close} pick={quietPick} onPick={() => setQuietPick(true)} />}
            {!dndPick && !quietPick && <FocusMenuItems close={close} />}
          </div>
          {/* With no other window there is nothing to switch to: the key and the command still open it. */}
          {!focusMode && (others > 0 || relayInMenu) && <MenuSep />}
          {!focusMode && others > 0 && <MenuItem icon="window" sub={`${others} other ${others === 1 ? "window is" : "windows are"} open`} onClick={() => { close(); openRuntimeSwitcher(); }}>Windows…</MenuItem>}
          {relayInMenu && <MenuItem icon="link" onClick={() => { close(); navigate("relay"); }}>{REMOTE_LABEL}</MenuItem>}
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
  return topbarSearchEntry.value ? <BandSearchButton /> : null;
}

function BandSearchButton() {
  const key = keyShown("togglePalette"), label = "Search, open or ask";
  const { anchor, tip } = useTooltip({ label, shortcut: key });
  return (
    <>
      <button type="button" class="tb-st tb-search nodrag" data-testid="band-search" aria-label={key ? `${label} (${formatShortcut(key)})` : label} {...anchor}
        onClick={() => { paletteOpen.value = true; }}>
        <Icon name="search" size={BAND_ICON} /><span class="tb-st-t">Search{key ? ` ${formatShortcut(key)}` : ""}</span>
      </button>
      {tip}
    </>
  );
}

/** The Edit layout button: the kit tooltip with its shortcut as keycaps (the OS `title` carries the same words in "native" mode). */
function EditLayoutButton() {
  const label = isEditing.value ? "Stop editing the layout" : "Edit layout";
  const key = keyShown("layoutEdit.toggle");
  const { anchor, tip } = useTooltip({ label, shortcut: key });
  return (
    <>
      <button type="button" class="ib tb-edit nodrag" data-mini-edit-keep="" aria-label={label} aria-pressed={isEditing.value}
        aria-keyshortcuts={key && ariaKeyShortcuts(key)} {...anchor} onClick={toggleEditMode}
        style={isEditing.value ? { background: "color-mix(in srgb, var(--guide) 12%, transparent)", color: "var(--guide)" } : undefined}>
        <EdIcon name="layout" size={BAND_ICON} />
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
      // Out of the way as the person chose (gone, or a strip of icons). From there it floats: only its own "Keep sidebar
      // open" (or Focus mode's key) gives it back its place, so the page is never resized by this key.
      if (sidebarMode.value === "full") {
        setSidebarCollapsed(true);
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
      <IconButton icon="sidebar" size={BAND_ICON} label="Show sidebar" shortcut={keyShown("toggleSidebar")} expanded={hidden ? sidebarSheet.peek() : undefined} onClick={(e) => { toggleSidebar(); slowUse("sidebar", anchorOf(e.currentTarget as Element)); }} />
    </span>
  );
}

/**
 * Where the band writes what the card and the voice chip read. On the shell, never the root: a value on the root made the browser
 * work out and draw the whole window again, every row of the sidebar with it, at each switch between apps (restyleCost.test.ts).
 */
const shellOf = (el: HTMLElement | null): HTMLElement => el?.closest<HTMLElement>(".shell") ?? document.documentElement;

export function TopBand() {
  // Zero redundancy: a view is named once. Alone on the stage (store `soloPane`) the band names it and carries its
  // controls; among others each pane names itself, so the band only says what nothing else on screen does: the
  // workspace when the sidebar is not showing it, or the product while nothing is open.
  const solo = soloPane.value;
  const workspace = sidebarMode.value === "full" ? "" : [activeLabel.value.project, activeLabel.value.workspace].filter(Boolean).join(" · ");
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
  const paletteKey = keyShown("togglePalette");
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
  // Idle remote access moves into Controls; the chip and menu share the band's single status request.
  const relayIdle = !lockedNow.value && !relay.unavailable && !relay.error
    && relay.data?.status.state === "running" && !(relay.data.status.sessions && relay.data.status.sessions > 0);
  // The person hid the Relay chip (Settings › Appearance › Top bar): remote access stays one press away in Controls.
  const relayChip = topbarRelayChip.value;
  const relayLive = !lockedNow.value && !relay.unavailable && !relay.error && !!relay.data?.status && relay.data.status.state !== "stopped";
  const relayInMenu = relayIdle || (!relayChip && relayLive);
  // One status slot: an app's status item shows only while nothing more urgent already shows in the band; the rest wait in
  // Controls › Now behind "N more".
  const above = ([
    (connection.value === "reconnecting" || hostQuiet.value || (labPremended.value && offlineSince.value != null)) && "offline",
    !!appUpdate.value?.available && "update",
    !relayIdle && relayChip && relayLive && "relay",
    !!collab && "collab",
  ] as const).filter((k): k is "offline" | "update" | "relay" | "collab" => !!k);
  const { shown: statusShown, more: statusMore } = statusView.value;
  const status = slotStatus([...statusShown, ...statusMore], above);
  const rightRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  useBandSlide(rightRef);
  // Settings › Shortcuts › Gestures: neither does anything until the person assigns it.
  const swipe = useSwipe(headerRef, "topbar.swipe");
  usePinch(headerRef);
  const spaceRef = useRef<HTMLSpanElement>(null);
  // The Browser's bar in the band (state/toolbar.ts): navigation and the domain pill take the title's place, page items join the right group.
  useEffect(() => { wireToolbar(); }, []);
  // The page's own colour in the card's strip (state/cardInk.ts): three variables on the shell, only while a Browser is hosted.
  useEffect(() => wireCardInk(document.documentElement, pageCardInk, undefined, shellOf(headerRef.current)), []);
  const bv = bandView.value;
  const workspaceNamed = sidebarMode.value === "full" || (!bv && !solo && !!workspace);
  const bandRoom = useBandRooms(headerRef, !!bv);
  const bandFit = useBandFit(bv, bandRoom);
  const hideLayouts = bandHidesLayouts.value;
  const stripApp = topbarStrip.value?.appId;
  const measureTitle = useRef<(() => void) | null>(null);
  // The shell's microphone chip sits left of the band's right-hand controls, wherever they end up (voice/voice.css `.vi-mic`).
  useEffect(() => {
    const el = rightRef.current;
    if (!el) return;
    const shell = shellOf(el);
    const free = spaceRef.current, band = headerRef.current;
    let lastRight = -1;
    let lastRoom = -1;
    let lastTitle = "";
    let lastShift = 0;
    const pill = band?.querySelector<HTMLElement>(".tb-center > *");
    const write = (entries?: ResizeObserverEntry[]) => {
      if (band?.parentElement?.classList.contains("sb-anim")) return;
      const checkRight = !entries || entries.some((e) => e.target === el);
      if (checkRight) {
        const rw = Math.round(el.getBoundingClientRect().width);
        if (rw !== lastRight) {
          lastRight = rw;
          shell.style.setProperty("--tb-right-w", `${rw}px`);
        }
      }
      // The widest pill that fits in the middle of the band without covering the buttons either side (styles.css `.island-wrap`).
      // Written on the band itself (not :root) so resizing the band during sidebar transitions never invalidates the whole shell's styles.
      if (free && band) {
        const b = band.getBoundingClientRect(), f = free.getBoundingClientRect();
        // The title takes all the band has left of the pill (styles.css `.tb-title`), but the pill's own room only leaves it the
        // view's name: otherwise a long title would hold the pill at the width it has now.
        const title = band.querySelector<HTMLElement>(".tb-title");
        let left = f.left;
        if (title && b.width > 0 && title.getClientRects().length) {
          const t = title.getBoundingClientRect(), after = f.left - t.right;
          const name = title.querySelector<HTMLElement>(".app, .a");
          const named = name ? Math.min(TITLE_NAME_MAX, Math.ceil(name.getBoundingClientRect().left - t.left + name.scrollWidth) + 1) : 0;
          left = Math.min(f.left, t.left + named + after);
          const taken = titleTaken({ lead: t.left - b.left, after, pill: pill?.getBoundingClientRect().width ?? 0 });
          // Half the band is a percentage, so the title follows a gliding sidebar or a resize without another measure. Under Liquid
          // Glass the title's box is its own capsule, not the band, so there it is written out.
          const cs = getComputedStyle(band), pads = (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.paddingRight) || 0);
          const boxed = title.parentElement !== band && getComputedStyle(title.parentElement!).display !== "contents";
          const most = boxed ? `${Math.floor(b.width / 2 - taken)}px` : `calc(50% - ${Math.ceil(taken - pads / 2)}px)`;
          const next = `max(${named}px, ${most})`;
          if (next !== lastTitle) { lastTitle = next; band.style.setProperty("--tb-title-w", next); }
        }
        const room = centredRoom(b, { left, right: f.right });
        if (room !== lastRoom) {
          lastRoom = room;
          band.style.setProperty("--tb-room-w", `${room}px`);
        }
        // Beside a long row of an app's own buttons the band's middle is taken: the pill then stands just before them.
        const c = pill?.parentElement?.getBoundingClientRect();
        const shift = c && pill ? pillShift(c.left + c.width / 2, f, pill.getBoundingClientRect().width) : 0;
        if (shift !== lastShift) {
          lastShift = shift;
          if (shift) band.style.setProperty("--tb-pill-x", `${shift}px`);
          else band.style.removeProperty("--tb-pill-x");
        }
      }
    };
    write();
    measureTitle.current = () => write([]);
    // The measure leaves with the band: a theme whose frame draws no top band must not keep Classic's width on the shell.
    const clear = () => { shell.style.removeProperty("--tb-right-w"); band?.style.removeProperty("--tb-room-w"); band?.style.removeProperty("--tb-pill-x"); band?.style.removeProperty("--tb-title-w"); measureTitle.current = null; };
    const onSettled = () => write();
    window.addEventListener("mini:sidebar-settled", onSettled);
    if (typeof ResizeObserver === "undefined") return () => { window.removeEventListener("mini:sidebar-settled", onSettled); clear(); };
    const ro = new ResizeObserver((entries) => write(entries));
    ro.observe(el);
    if (free) ro.observe(free);
    if (pill) ro.observe(pill);
    return () => { window.removeEventListener("mini:sidebar-settled", onSettled); ro.disconnect(); clear(); };
  }, []);
  // Another view may have a longer name while its title keeps the same width, which no observer sees.
  const named = solo ? itemTitle(solo).app : title;
  useLayoutEffect(() => { measureTitle.current?.(); }, [named, solo?.id, bv?.itemId]);
  // Another view in front: its name and its own buttons come in together, standing still, and the app's buttons with them when it is
  // another app's. Never as the window starts.
  const front = bv?.itemId ?? solo?.id ?? "";
  const was = useRef({ front, stripApp });
  useLayoutEffect(() => {
    const from = was.current;
    was.current = { front, stripApp };
    if (!paneMotionOn()) return;
    const parts = [from.front !== front && ".tb-title, .tb-view, .bb-left, .bb-right", from.stripApp !== stripApp && ".tb-acts"].filter(Boolean).join(", ");
    if (parts) for (const el of headerRef.current?.querySelectorAll<HTMLElement>(parts) ?? []) arrive(el);
  }, [front, stripApp]);
  // A right click: on the view's name its own menu, the ▾'s; on the bar's bare ground the bar's.
  const [menu, setMenu] = useState<{ x: number; y: number; of: "view" | "bar" } | null>(null);
  const onContextMenu = (e: MouseEvent) => {
    // (`defaultPrevented` says nothing: the desktop prevents every context menu before the page sees it.)
    if (!(e.target instanceof Element)) return;
    const of = solo && !bv && e.target.closest(".tb-crumb") ? "view" : windowChromePlatform() !== "windows" && onBareBand(e.target) ? "bar" : null;
    if (!of) return;
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, of });
  };
  // The view it was opened for has gone, or Mini was locked: the menu goes too.
  const viewMenu = menu?.of === "view" ? solo : null;
  return (
    <>
    <header ref={headerRef} class="topband" data-menu-bar="" onContextMenu={onContextMenu} data-mini-region="shell.topband" data-mini-region-label="Top bar" {...swipe} onMouseDown={windowDrag} aria-label="Window" data-voice={voiceUp ? "up" : undefined} aria-hidden={covered || voiceUp ? "true" : undefined} {...({ inert: covered || voiceUp } as object)}>
      {/* No box under Classic (display: contents); Liquid Glass makes it the band's leading capsule (liquid.css). */}
      <div class="tb-lead" data-glass="" data-glass-id="band-lead" data-glass-depth="1">
        {/* With the sidebar full the toggle lives in the sidebar's own top row (Sidebar.tsx); here only for a rail or hidden sidebar (smoothly folded via --sb-p during Slide). */}
        {(sidebarMode.value !== "full" || sidebarGlidingIn.value) && (
          <ShowSidebarButton hidden={sidebarMode.value === "hidden"} />
        )}
        {/* Rooms on a tablet (labs.tabletrooms): the Rooms sheet's way in, only in the tablet mode. */}
        <TabletRoomsButton />
        {/* Back and Forward between places in any app. The Browser's own Back and Forward stand here while it has the bar. */}
        {!bv && !focusMode && <TrailButtons />}
        {bv ? (
          <BandLeft key={bv.itemId} view={bv} fit={bandFit} hidden={voiceUp} snug />
        ) : solo ? (
          <>
            <div class="tb-title solo" aria-live="off" data-mini-region="shell.topband.title" data-mini-region-label="Title"><PaneHeader item={solo} band onPointerDown={(e) => startSoloMove(e, solo)} /></div>
            {/* The title ▾: the lone view's own menu (View options), right after its name. */}
            <PaneBandActions item={solo} />
          </>
        ) : title ? (
          <div class="tb-title" aria-live="off" data-mini-region="shell.topband.title" data-mini-region-label="Title">
            <div class="a" dir="auto">{title}</div>
            {sub && <div class="b" dir="auto">{sub}</div>}
          </div>
        ) : null}
      </div>
      {/* Ambient rim (labs.rim) for the one view on the stage: it has no header, so the bar's bottom edge carries its light. */}
      {solo && <BandRim id={solo.id} />}
      <div class={`tb-center nodrag${islandIdle ? " idle" : ""}`} data-rest-scope="" data-mini-region="shell.topband.centre" data-mini-region-label="Island"><IslandView /></div>
      <span ref={spaceRef} class="window-drag-space" style={{ flex: 1 }} />
      <div ref={rightRef} class="tb-right" data-rest-scope="" data-glass="" data-glass-id="band-right" data-glass-depth="1" data-mini-region="shell.topband.right" data-mini-region-label="Top-bar controls">
      {/* First in the group, so nothing in it moves when a tab starts to play. */}
      {playerOn.value && !voiceUp && <PlayerPill />}
      {bv && <BandRight key={bv.itemId} view={bv} fit={bandFit} hidden={voiceUp} pane={solo && solo.id === bv.itemId ? solo : null} />}
      {connection.value === "reconnecting" && <span class="conn" role="status" title="Mini on this computer is not answering. This window connects again by itself."><Spinner size={10} color="currentColor" label="" />Reconnecting…</span>}
      {connection.value === "online" && hostQuiet.value && <span class="conn host-quiet" role="status" title="What you do now waits until Mini answers. This goes away by itself.">Mini is not answering</span>}
      <OfflineChip />
      <BandSearch />
      {!(bv && stripApp === bv.appId) && <TopbarActions />}
      {focusMode && (
        <button type="button" class="tb-mode nodrag" onClick={() => setLayoutMode("shell")} aria-label={`${modeInfo(lm).label} mode. Show the workspace`} title={paletteKey ? `Show the workspace (${formatShortcut(paletteKey)} for anything else)` : "Show the workspace"}>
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
          <CollabStatusPill scope={collab.scope} peers={collab.report.peers} status={collab.report.status} waiting={collab.waiting} compact={winW.value < 1100} personalCopy={collab.personalCopy}
            readOnly={collab.report.readOnly} workspaceLabel={workspaceNamed ? "icon" : "name"}
            onWho={alone.value ? undefined : () => openWhoSees(collab.scope)}
            onPersonalCopy={inTeamContext.value ? (on) => { setAppCollabMode(collab.appId, on ? "personal" : "team"); } : undefined} />
        </span>
      )}
      <StatusItems slot={status.slot} more={status.now.length} />
      <SeasonChip />
      {/* Presenting, Do Not Disturb, a quiet hour and a focus block show as the Controls dot and name; Glance-safe (Labs) keeps its
          chip, which is its only way in. */}
      <GlanceChip />
      {!focusMode && <SwitcherButton />}
      {!focusMode && !hideLayouts && <div class="tb-layouts" role="group" aria-label="Layout" data-mini-region="shell.topband.layouts" data-mini-region-label="Layout buttons">
        {/* Simple first: one button splits or joins the window, and the layout menu holds the rest (1, 2 or 3 panes, arrangements,
            saved layouts). Mod+1, Mod+2 and Mod+3 still work everywhere. */}
        {/* Rests quiet until the band is hovered or focused, unless the window is split. */}
        <span data-rest={mode > 1 ? undefined : "hover"}><PaneCountButton m={mode === 1 ? 2 : 1} on={false} /></span>
        <LayoutPickerButton />
      </div>}
      {/* The layout editor's way in and out: never inside a region that can be hidden (state/layoutEdit.ts PROTECTED_SHELL). */}
      {/* While editing, or when the layout buttons beside it are hidden or away; otherwise their menu has Edit layout (Mod+Shift+E),
          so the band says it once. */}
      {(isEditing.value || focusMode || hideLayouts || winW.value <= 720) && <EditLayoutButton />}
      <TopbarControls focusMode={focusMode} others={others} relayInMenu={relayInMenu} now={status.now} />
      <IconButton icon="agent" size={BAND_ICON} label={agentOpen ? "Close agent panel" : "Open agent panel"} color={agentOpen ? "var(--agent-mark, var(--agent))" : "var(--card-ink-muted, var(--muted))"} active={agentOpen} onClick={toggleAgentPanel} />
      </div>
      <IslandCard />
      <WindowCaption />
    </header>
    {/* The ▾ opens the same menu: it shows as open, and the keyboard comes back to it. */}
    {menu && viewMenu && <PaneMenu key={viewMenu.id} item={viewMenu} x={menu.x} y={menu.y} from={headerRef.current?.querySelector<HTMLElement>('.tb-view [aria-label="View options"]')} onClose={() => setMenu(null)} />}
    {menu?.of === "bar" && <TopbarMenu x={menu.x} y={menu.y} relay={relayLive || !relayChip} from={headerRef.current} onClose={() => setMenu(null)} />}
    <IslandHost />
    </>
  );
}
