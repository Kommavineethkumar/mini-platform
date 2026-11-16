import { useEffect, useState } from "preact/hooks";
import { Icon, IconButton, MenuItem, MenuSep, Popover, formatShortcut } from "@mini/kit";
import { setMode, sidebarMode, sidebarSheet, sidebarCollapsed, sidebarHidden, layout, focused, activeLabel, toggleAgentPanel, agentApp, connection, maxPanes, paletteOpen, soloPane, islandEntries, islandOpen, peerWindows, winW } from "../state/store";
import { hasActivities } from "../state/islandActivities";
import { micActive } from "./micRuntime";
import { PaneHeader, startSoloMove } from "./Panes";
import { PaneBandActions } from "./ViewActions";
import { LayoutPickerButton } from "./LayoutPicker";
import { columns } from "../state/layout";
import { IslandCard, IslandView } from "./Island";
import { IslandHost } from "./voice/IslandHost";
import { takeover } from "./voice/hostState";
import { appName } from "../state/sidebar";
import { statusView, wireStatus, type ShownStatus } from "../state/status";
import { appCommand } from "./appCommand";
import { TopbarActions } from "./TopbarActions";
import { TopbarWidgets } from "./TopbarWidgets";
import { RelayIndicator } from "./RelayIndicator";
import { presenting, setPresenting } from "../state/audience";
import { dnd, dndEnds, setDnd, wireProactive } from "../state/proactive";
import { DND_DURATIONS } from "../state/proactiveModel";
import "./intents.css";
import { windowDrag } from "./windowDrag";
import { layoutMode, modeInfo, setLayoutMode } from "../state/layoutMode";
import { CollabStatusPill } from "@mini/kit";
import { focusedCollab, inTeamContext, setAppCollabMode } from "../state/collabScope";
import { shellSkin, shellStageMode } from "../state/stageMode";
import { openRuntimeSwitcher } from "./RuntimeSwitcher";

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
    <div class="tb-status nodrag" role="group" aria-label="Status">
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

/** The Presenting switch (AK9): screen sharing mode. While it is on, private details of widgets are hidden everywhere. */
function PresentingSwitch() {
  const on = presenting.value;
  return (
    <>
      {on && <span class="tb-pres-chip nodrag" role="status"><Icon name="eyeoff" size={12} />Presenting</span>}
      <button type="button" class="ib tb-pres" aria-pressed={on} aria-label={on ? "Stop presenting: show private details again" : "Presenting: hide private details"}
        title={on ? "Presenting: private details are hidden. Press to show them again." : "Presenting: hide private details while you share your screen"} onClick={() => setPresenting(!on)}>
        <Icon name={on ? "eyeoff" : "eye"} size={15} />
      </button>
    </>
  );
}

/**
 * Do Not Disturb (AK18): while it is on, apps' proactive alerts in the top bar stay quiet, except the urgent ones, and native
 * notifications follow if the person chose so. Off: a press asks for how long. On: a press turns it off.
 */
function DndSwitch() {
  useEffect(() => { wireProactive(); }, []);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const on = dnd.value;
  const until = dndEnds.value;
  const hm = until ? new Date(until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  const tip = on ? `Do Not Disturb is on${hm ? ` until ${hm}` : ""}. Only urgent alerts come through. Press to turn it off.` : "Do Not Disturb: hold back alerts from apps";
  return (
    <>
      {on && <span class="tb-dnd-chip nodrag" role="status"><Icon name="bell" size={12} />Do Not Disturb{hm ? ` · ${hm}` : ""}</span>}
      <button type="button" class="ib tb-dnd nodrag" data-testid="dnd-switch" aria-pressed={on} aria-haspopup={on ? undefined : "menu"} aria-label={on ? "Turn off Do Not Disturb" : "Do Not Disturb"} title={tip}
        onClick={(e) => { if (on) void setDnd(false); else { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 220, y: r.bottom + 6 }); } }}>
        <Icon name="bell" size={15} />
      </button>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} label="Do Not Disturb" onClose={() => setMenu(null)}>
          {DND_DURATIONS.map((d) => <MenuItem key={d.id} icon="bell" onClick={() => { setMenu(null); void setDnd(true, d.ms); }}>{d.label}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

export function toggleSidebar() {
  if (sidebarHidden.value) { sidebarHidden.value = false; sidebarSheet.value = sidebarMode.value === "hidden"; }
  else if (sidebarMode.value === "full") sidebarCollapsed.value = true;
  else if (sidebarMode.value === "rail" && window.innerWidth >= 1100) sidebarCollapsed.value = false;
  else sidebarSheet.value = !sidebarSheet.value;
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
  const agentOpen = agentApp.value ? columns(layout.value).some((c) => c.appId === agentApp.value!.id) : false;
  void paletteOpen.value;
  // While Voice Island owns the band it covers it: nothing underneath may take focus (it is also hidden from screen readers).
  // The strip and a view/sidebar skin hide the band (styles.css): it must not take focus or be read there either.
  const skin = shellSkin.value;
  const covered = takeover.value !== "rest" || shellStageMode.value === "launcher-strip" || skin === "view" || skin === "sidebar";
  const collab = focusedCollab.value;
  const others = peerWindows.value.length;
  // A single-surface layout mode (X8) keeps the band to the essentials and offers the way back.
  const lm = layoutMode.value;
  const focusMode = lm !== "shell";
  // Nothing for the island to say: it steps back until hovered or focused (styles.css `.tb-center.idle`).
  const islandIdle = !covered && !islandOpen.value && !micActive.value && !hasActivities.value && islandEntries.value.every((e) => e.kind === "rest");
  return (
    <>
    <header class="topband" onMouseDown={windowDrag} aria-label="Window" aria-hidden={covered ? "true" : undefined} {...({ inert: covered } as object)}>
      <IconButton icon="sidebar" label={sidebarMode.value === "full" ? "Hide sidebar" : "Show sidebar"} onClick={toggleSidebar} />
      {solo ? (
        <div class="tb-title solo" aria-live="off"><PaneHeader item={solo} band onPointerDown={(e) => startSoloMove(e, solo)} /></div>
      ) : title ? (
        <div class="tb-title" aria-live="off">
          <div class="a">{title}</div>
          {sub && <div class="b">{sub}</div>}
        </div>
      ) : null}
      <div class={`tb-center nodrag${islandIdle ? " idle" : ""}`}><IslandView /></div>
      <span class="window-drag-space" style={{ flex: 1 }} />
      {solo && <PaneBandActions item={solo} />}
      {connection.value === "reconnecting" && <span class="conn" role="status">Reconnecting…</span>}
      <TopbarActions />
      {focusMode && (
        <button type="button" class="tb-mode nodrag" onClick={() => setLayoutMode("shell")} aria-label={`${modeInfo(lm).label} mode. Show the workspace`} title={`Show the workspace (${formatShortcut("Mod+K")} for anything else)`}>
          <Icon name={modeInfo(lm).icon} size={13} /><span>{modeInfo(lm).label} mode</span><span class="sep" aria-hidden="true" />Show workspace
        </button>
      )}
      {!focusMode && <TopbarWidgets />}
      <RelayIndicator />
      {collab && (
        <span class="tb-collab nodrag">
          <CollabStatusPill scope={collab.scope} peers={collab.report.peers} status={collab.report.status} compact={winW.value < 1100} personalCopy={collab.personalCopy}
            onPersonalCopy={inTeamContext.value ? (on) => { setAppCollabMode(collab.appId, on ? "personal" : "team"); } : undefined} />
        </span>
      )}
      <StatusItems />
      <PresentingSwitch />
      <DndSwitch />
      {!focusMode && <div class="tb-layouts" role="group" aria-label="Layout">
        {([1, 2, 3] as const).map((m) => (
          <button key={m} type="button" class="ib" aria-label={`${m} pane${m > 1 ? "s" : ""}`} aria-pressed={layout.value.mode === m} title={`${m} pane${m > 1 ? "s" : ""} (${formatShortcut(`Mod+${m}`)})`}
            disabled={m > maxPanes.value} onClick={() => setMode(m)}
            style={{ background: mode === m ? "var(--raised)" : undefined, boxShadow: mode === m ? "var(--pill-shadow)" : undefined, color: mode === m ? "var(--ink)" : "var(--ink2)", opacity: m > maxPanes.value ? 0.35 : undefined, borderRadius: 7 }}>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="2" y="3" width="12" height="10" rx="1.6" />{m >= 2 && <path d="M8 3v10" />}{m === 3 && <path d="M5 3v10M11 3v10" />}
            </svg>
          </button>
        ))}
        <LayoutPickerButton />
      </div>}
      {!focusMode && (
        <span class="tb-win nodrag">
          <IconButton icon="columns" label={others ? `Windows and runtimes, ${others} other open` : "Windows and runtimes"} onClick={(e) => openRuntimeSwitcher(e.currentTarget as HTMLElement)} />
          {others > 0 && <span class="tb-act-n num" aria-hidden="true">{others > 9 ? "9+" : others}</span>}
        </span>
      )}
      <IconButton icon="agent" label={agentOpen ? "Close agent panel" : "Open agent panel"} color="var(--agent)" active={agentOpen} onClick={toggleAgentPanel} />
      <IslandCard />
    </header>
    <IslandHost />
    </>
  );
}
