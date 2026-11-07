// Compact horizontal tab strip, shown by the main view only when the sidebar tab list is not on screen.
import { Icon, IconButton } from "@mini/kit";
import { mini } from "../mini";
import { activeTab, tabs } from "../state";
import { activate, closeTab, newTab } from "../tabActions";
import { SiteTile, titleOf } from "./common";

export function TabStrip() {
  const cur = activeTab.value?.id;
  return (
    <div class="br-strip" role="tablist" aria-label="Tabs">
      {tabs.value.tabs.map((t) => (
        <div key={t.id} role="tab" aria-selected={t.id === cur} class={`br-chip ${t.private ? "private" : ""}`} title={t.url} onClick={() => activate(t.id)} tabIndex={0}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void activate(t.id); } }}
          onAuxClick={(e: MouseEvent) => { if (e.button === 1) void closeTab(t.id); }}>
          {t.private ? <Icon name="eyeoff" size={12} /> : <SiteTile url={t.url} title={t.title} size={14} />}
          <span class="t" style={{ opacity: t.sleeping ? 0.55 : 1 }}>{titleOf(t)}</span>
          {t.agent && <span style={{ color: "var(--agent)", display: "flex" }}><Icon name="agent" size={12} /></span>}
          <button type="button" class="x" aria-label={`Close ${titleOf(t)}`} onClick={(e) => { e.stopPropagation(); void closeTab(t.id); }}><Icon name="x" size={10} /></button>
        </div>
      ))}
      <IconButton icon="plus" label="New tab" onClick={() => newTab()} />
      <span style={{ flex: 1 }} />
      <IconButton icon="sidebar" label="Show the tab list in the sidebar" onClick={() => mini.ui.openView({ view: "sidebar", slot: "sidebar-panel" })} />
    </div>
  );
}
