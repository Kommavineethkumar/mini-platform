// Settings > Diagnostics > Widgets (AK19): what each running widget costs, why one was slowed down or paused, and Resume. The numbers are
// the host runtime's own measurements (processor time per refresh, payload size), so a widget that misbehaves is visible here.
import { useEffect } from "preact/hooks";
import { Button, Pill, Table, textPx } from "@mini/kit";
import { CellName, SettingGroup, SettingsSubsection } from "./SettingsUi";
import "./settingsPages.css";
import type { WidgetUsageRow } from "@mini/types";
import { api } from "../../api/client";
import { visibleInterval } from "../../state/visibleInterval";
import { bytes } from "../common/format";
import { useAction, useLoad } from "../common/hooks";
import { usageRows } from "./widgetCostsModel";

export function WidgetCosts() {
  const usage = useLoad(() => api.widgetUsage(), []);
  const resume = useAction();
  // Not while the window is hidden; on show it asks at once if a period went by.
  useEffect(() => visibleInterval(() => void usage.reload(), 5000), []);
  const rows = usageRows(usage.data);
  const act = async (r: WidgetUsageRow) => { await resume.run(() => api.widgetResume(r.appId, r.widget)); void usage.reload(); };
  const lim = usage.data?.limits;
  return (
    <SettingsSubsection title="Widgets" sub={lim ? `Each refresh may use ${lim.cpuMsPerRefresh} ms of processor time and ${Math.round(lim.payloadBytes / 1024)} KB of data. A widget over its limit refreshes every ${Math.round(lim.throttledRefreshSec / 60)} minutes, and is paused after ${lim.pauseAfterOverruns} overruns in a row.` : "What running widgets cost."}>
      <SettingGroup><div class="set-table" data-empty={rows.length ? undefined : ""}><Table rows={rows} empty={<span class="muted" style={{ fontSize: textPx(12.5) }}>No widgets are running. A widget runs only while it is on screen.</span>}
        columns={[
          { key: "w", title: "Widget", render: (r) => <span><b style={{ fontWeight: "var(--fw-semibold)" }}>{r.title}</b><span class="muted" style={{ display: "block", fontSize: textPx(11.5) }}>{r.appName}</span></span> },
          { key: "s", title: "State", render: (r) => <Pill kind={r.throttled && r.status !== "paused" && r.status !== "error" ? "warn" : r.status === "ok" ? "ok" : r.status === "paused" || r.status === "error" ? "warn" : "neutral"}>{r.status === "paused" ? (r.reason ?? "Paused") : r.status === "error" ? "Failing" : r.throttled ? "Slowed down" : r.status === "stale" ? "Out of date" : r.status === "ok" ? "Running" : r.status}</Pill> },
          { key: "r", title: "Refresh", render: (r) => <span class="num"><CellName>Refresh</CellName>{r.effectiveRefreshSec >= 120 ? `${Math.round(r.effectiveRefreshSec / 60)} min` : `${r.effectiveRefreshSec} s`}</span> },
          { key: "c", title: "CPU", render: (r) => <span class="num" title={r.throttledBecause ?? r.pausedBecause ?? undefined}><CellName>CPU</CellName>{r.cpuAvgMs} ms avg, {r.cpuMaxMs} ms max</span> },
          { key: "b", title: "Data", render: (r) => <span class="num"><CellName>Data</CellName>{bytes(r.bytes)}</span> },
          { key: "a", title: "", align: "right", render: (r) => r.status === "paused" ? <Button size="sm" disabled={resume.busy} onClick={() => void act(r)}>Resume</Button> : null },
        ]} /></div></SettingGroup>
    </SettingsSubsection>
  );
}
