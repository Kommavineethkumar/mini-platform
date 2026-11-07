import { IconButton } from "@mini/kit";
import { setMode, sidebarMode, sidebarSheet, sidebarCollapsed, layout, focused, titles, itemTitle, activeLabel, toggleAgentPanel, agentApp, connection, maxPanes, paletteOpen } from "../state/store";
import { columns } from "../state/layout";
import { IslandCard, IslandView } from "./Island";
import { VoiceIslandHost } from "./voice/VoiceIslandHost";
import { takeover } from "./voice/hostState";

export function toggleSidebar() {
  if (sidebarMode.value === "full") sidebarCollapsed.value = true;
  else if (sidebarMode.value === "rail" && window.innerWidth >= 1100) sidebarCollapsed.value = false;
  else sidebarSheet.value = !sidebarSheet.value;
}

export function TopBand() {
  const f = focused.value;
  const t = f ? itemTitle(f) : null;
  const live = f ? titles.value[f.id] : undefined;
  const title = live?.title || (t ? (t.title || t.app) : "Mini");
  const sub = live?.subtitle ?? (t && f ? [t.title ? t.app : "", activeLabel.value.workspace].filter(Boolean).join(" · ") : activeLabel.value.workspace);
  const mode = Math.min(layout.value.mode, maxPanes.value);
  const agentOpen = agentApp.value ? columns(layout.value).some((c) => c.appId === agentApp.value!.id) : false;
  void paletteOpen.value;
  // While Voice Island owns the band it covers it: nothing underneath may take focus (it is also hidden from screen readers).
  const covered = takeover.value !== "rest";
  return (
    <>
    <header class="topband" aria-label="Window" aria-hidden={covered ? "true" : undefined} {...({ inert: covered } as object)}>
      <IconButton icon="sidebar" label={sidebarMode.value === "full" ? "Hide sidebar" : "Show sidebar"} onClick={toggleSidebar} />
      <div class="tb-title" aria-live="off">
        <div class="a">{title}</div>
        {sub && <div class="b">{sub}</div>}
      </div>
      <div class="tb-center nodrag"><IslandView /></div>
      <span style={{ flex: 1 }} />
      {connection.value === "reconnecting" && <span class="conn" role="status">Reconnecting…</span>}
      <div class="tb-layouts" role="group" aria-label="Layout">
        {([1, 2, 3] as const).map((m) => (
          <button key={m} type="button" class="ib" aria-label={`${m} pane${m > 1 ? "s" : ""}`} aria-pressed={layout.value.mode === m} title={`${m} pane${m > 1 ? "s" : ""} (⌘${m})`}
            disabled={m > maxPanes.value} onClick={() => setMode(m)}
            style={{ background: mode === m ? "var(--raised)" : undefined, boxShadow: mode === m ? "var(--pill-shadow)" : undefined, color: mode === m ? "var(--ink)" : "var(--muted)", opacity: m > maxPanes.value ? 0.35 : undefined, borderRadius: 7 }}>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="2" y="3" width="12" height="10" rx="1.6" />{m >= 2 && <path d="M8 3v10" />}{m === 3 && <path d="M5 3v10M11 3v10" />}
            </svg>
          </button>
        ))}
      </div>
      <IconButton icon="agent" label={agentOpen ? "Close agent panel" : "Open agent panel"} color="var(--agent)" active={agentOpen} onClick={toggleAgentPanel} />
      <IslandCard />
    </header>
    <VoiceIslandHost />
    </>
  );
}
