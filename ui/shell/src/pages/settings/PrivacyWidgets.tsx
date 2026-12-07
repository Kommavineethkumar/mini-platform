// Settings, Privacy and data: who can see widgets (AK9). Presenting mode and what the lock screen shows.
import { useEffect } from "preact/hooks";
import { Button, Select, Toggle } from "@mini/kit";
import type { WidgetsWhenLocked } from "@mini/types";
import { presenting, setPresenting, setWidgetsWhenLocked, widgetsWhenLocked } from "../../state/audience";
import { WHEN_LOCKED_CHOICES, WHEN_LOCKED_LABEL } from "../../state/audienceModel";
import { clearUsageCounters, setUsageSuggestions } from "../../state/suggestions";
import { loadUsage, usageInfo } from "../../state/usage";
import { Setting, SettingGroup } from "./SettingsUi";

export function WidgetsSection() {
  const cur = widgetsWhenLocked.value;
  useEffect(() => { void loadUsage(); }, []);
  const usage = usageInfo.value;
  const total = (usage?.apps ?? []).reduce((n, a) => n + a.opens + a.actions.reduce((m, x) => m + x.count, 0), 0);
  return (
    <SettingGroup id="widgets" title="Widgets and who can see them" sub="Private parts show as bars while presenting or locked."
    >
      <Setting id="presenting" title="Presenting" sub="Hides private details in widgets while you share your screen."
        help="Apps mark what is private in their widgets. Presenting mode and the lock screen show those parts as bars; secret widgets show only a short glance. The same switch is in the top band's Controls menu."
        control={<Toggle on={presenting.value} label="Presenting" onChange={(v) => setPresenting(v)} />} />
      <Setting id="widgets-locked" title="Widgets on the lock screen" sub={WHEN_LOCKED_LABEL[cur].sub}
        control={<Select<WidgetsWhenLocked> label="Widgets on the lock screen" value={cur} width={190} options={WHEN_LOCKED_CHOICES.map((v) => ({ value: v, label: WHEN_LOCKED_LABEL[v].title }))} onChange={(v) => setWidgetsWhenLocked(v)} />} />
      <Setting id="widget-suggestions" title="Suggest widgets from how I use Mini"
        sub={usage?.proactive === false ? "Your organization has turned widget suggestions off." : usage?.enabled === false ? "Off: nothing is counted." : `${total} ${total === 1 ? "use" : "uses"} counted in the last ${usage?.windowDays ?? 7} days.`}
        help="Mini counts which apps and actions you use, on this computer only: no titles, pages or documents, and nothing is sent anywhere."
        control={<div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
          {usage?.enabled !== false && total > 0 && <Button size="sm" kind="ghost" onClick={() => void clearUsageCounters()}>Clear counters</Button>}
          <Toggle on={usage?.enabled !== false} label="Suggest widgets from how I use Mini" onChange={(v) => void setUsageSuggestions(v)} />
        </div>} />
    </SettingGroup>
  );
}
