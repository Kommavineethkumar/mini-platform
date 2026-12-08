// Compact horizontal tab strip inside the Browser. Shown only when Mini's own sidebar is not showing the tabs (see Main).
import { memo } from "preact/compat";
import { useState } from "preact/hooks";
import { Icon, IconButton, MenuItem, MenuSep } from "@mini/kit";
import { tabActions } from "../core/sidebar";
import { handleSidebarCommand } from "../sidebar";
import { activeTab, instanceId, tabs } from "../state";
import { allowTabDrop, dropTab, endTabDrag, startTabDrag } from "../tabDrag";
import { audible, engineOfTab, owners, retryTabMute, setTabMuted, tabMuteStatus } from "../pages";
import type { Group, Tab } from "../core/types";
import { engines, menuCtx } from "../engines/registry";
import { activate, closeTab, newTab } from "../tabActions";
import { Popup, SiteTile, titleOf } from "./common";

type StripMenu = { id: string; x: number; y: number };

/**
 * The strip takes no props and reads its own signals, so `memo` keeps it out of the shell's re-renders; each chip is
 * memoised too, so a change to one tab re-renders that chip only (perf plan #3).
 */
export const TabStrip = memo(function TabStrip() {
  const cur = activeTab.value?.id;
  const [menu, setMenu] = useState<StripMenu | null>(null);
  const groups = new Map(tabs.value.groups.map((g) => [g.id, g]));
  const shown = tabs.value.tabs.filter((t) => !t.snoozedUntil && (!owners.value[t.id] || owners.value[t.id].instance === instanceId() || Date.now() - owners.value[t.id].at >= 8000 || t.id === cur));
  const mt = menu ? tabs.value.tabs.find((t) => t.id === menu.id) : undefined;
  return (
    <div class="br-strip" role="tablist" aria-label="Tabs" data-mini-region="tab-strip" data-mini-region-label="Tab strip" onDragOver={allowTabDrop} onDrop={(e) => void dropTab(e)}>
      {shown.map((t) => <TabChip key={t.id} tab={t} selected={t.id === cur} group={t.group ? groups.get(t.group) : undefined} onMenu={setMenu} />)}
      <IconButton icon="plus" label="New tab" onClick={() => newTab()} />
      {menu && mt && (
        <Popup label="Tab options" x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)}>
          {tabActions(mt, tabs.value, engines.value.length > 1 ? menuCtx(engineOfTab) : undefined).map((a, i, all) => (
            <div key={a.id}>
              {(a.id === "close" || (i > 0 && all[i - 1]!.id.startsWith("snooze:") && !a.id.startsWith("snooze:")) || (a.id.startsWith("snooze:") && !all[i - 1]!.id.startsWith("snooze:") && i > 0)) && <MenuSep />}
              <MenuItem danger={a.destructive} onClick={() => { setMenu(null); void handleSidebarCommand("sidebar.action", { id: mt.id, action: a.id }).catch(() => {}); }}>{a.label}</MenuItem>
            </div>
          ))}
        </Popup>
      )}
    </div>
  );
});

const TabChip = memo(function TabChip({ tab: t, selected, group: g, onMenu }: { tab: Tab; selected: boolean; group?: Group; onMenu(m: StripMenu): void }) {
  return (
    <div role="tab" aria-selected={selected} class={`br-chip ${t.private ? "private" : ""}`} title={t.private ? "Private tab" : t.url} onClick={() => activate(t.id)} tabIndex={0} draggable={true}
      onDragStart={(e) => startTabDrag(e, t)} onDragEnd={endTabDrag} onDragOver={allowTabDrop} onDrop={(e) => void dropTab(e, t.id)}
      onContextMenu={(e: MouseEvent) => { e.preventDefault(); onMenu({ id: t.id, x: e.clientX, y: e.clientY }); }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || e.isComposing || e.keyCode === 229 || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        if (!e.repeat) void activate(t.id);
      }}
      onAuxClick={(e: MouseEvent) => { if (e.button === 1) void closeTab(t.id); }}>
      {g && <span class="br-chip-g" style={{ background: g.color }} title={g.name} />}
      {t.private ? <Icon name="eyeoff" size={12} /> : <SiteTile url={t.url} title={t.title} size={14} />}
      <span class="t" style={{ opacity: t.sleeping ? 0.55 : 1 }}>{t.private ? "Private tab" : titleOf(t)}</span>
      <MuteButton tab={t} />
      {t.agent && <span style={{ color: "var(--agent)", display: "flex" }}><Icon name="agent" size={12} /></span>}
      <button type="button" class="x" aria-label={`Close ${titleOf(t)}`} onClick={(e) => { e.stopPropagation(); void closeTab(t.id); }}><Icon name="x" size={10} /></button>
    </div>
  );
});

/**
 * The tab's sound control. While the host has not confirmed a mute it shows the request as pending (the page may still
 * play); when the host refused it, it says so and a click asks again for the same state instead of toggling.
 */
function MuteButton({ tab: t }: { tab: Tab }) {
  // Wherever the page runs: a view without it shows (and retries through) the holder's request.
  const status = tabMuteStatus.value[t.id];
  if (!t.muted && !audible.value.has(t.id) && !status) return null;
  const verb = (muted: boolean) => (muted ? "mute" : "unmute");
  if (status?.state === "failed") {
    return (
      <button type="button" class="x mute-failed" style={{ opacity: 1, width: 22, color: "var(--danger-ink)" }} title={`Couldn't ${verb(status.muted)} this tab${status.error ? `: ${status.error}` : ""}. Click to try again.`}
        aria-label={`Couldn't ${verb(status.muted)} tab. Try again`} onClick={(e) => { e.stopPropagation(); void retryTabMute(t.id); }}>
        <Icon name="speaker" size={12} /><span aria-hidden="true">!</span>
      </button>
    );
  }
  const pending = status?.state === "pending";
  return (
    <button type="button" class={`x${pending ? " mute-pending" : ""}`} style={{ opacity: pending ? 0.55 : 1, width: 22 }} aria-label={t.muted ? "Unmute Tab" : "Mute Tab"} aria-pressed={!!t.muted} aria-busy={pending}
      title={pending ? (status.muted ? "Muting…" : "Unmuting…") : undefined} onClick={(e) => { e.stopPropagation(); void setTabMuted(t.id); }}>
      <Icon name="speaker" size={12} />{t.muted && <span aria-hidden="true">×</span>}
    </button>
  );
}
