// Settings, Privacy and data: who can see widgets (AK9). Presenting mode and what the lock screen shows.
import { useEffect } from "preact/hooks";
import { Button, Select, Toggle } from "@mini/kit";
import type { WidgetsWhenLocked } from "@mini/types";
import { presenting, setPresenting, setWidgetsWhenLocked, widgetsWhenLocked } from "../../state/audience";
import { WHEN_LOCKED_CHOICES, WHEN_LOCKED_LABEL } from "../../state/audienceModel";
import { clearUsageCounters, setUsageSuggestions } from "../../state/suggestions";
import { loadUsage, usageInfo } from "../../state/usage";

export function WidgetsSection({ Card }: { Card: (p: { title: string; sub?: string; children?: any }) => any }) {
  const cur = widgetsWhenLocked.value;
  useEffect(() => { void loadUsage(); }, []);
  const usage = usageInfo.value;
  const total = (usage?.apps ?? []).reduce((n, a) => n + a.opens + a.actions.reduce((m, x) => m + x.count, 0), 0);
  return (
    <Card title="Widgets and who can see them" sub="Apps mark what is private in their widgets. Presenting mode and the lock screen show those parts as bars; secret widgets show only a short glance.">
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: "var(--fs-body)", fontWeight: 600 }}>Presenting</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Hides private details in widgets while you share your screen. The same switch is in the top band.</div></div>
        <Toggle on={presenting.value} label="Presenting" onChange={(v) => setPresenting(v)} />
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: "var(--fs-body)", fontWeight: 600 }}>Widgets on the lock screen</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{WHEN_LOCKED_LABEL[cur].sub}</div></div>
        <Select<WidgetsWhenLocked> value={cur} width={190} options={WHEN_LOCKED_CHOICES.map((v) => ({ value: v, label: WHEN_LOCKED_LABEL[v].title }))} onChange={(v) => setWidgetsWhenLocked(v)} />
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "var(--fs-body)", fontWeight: 600 }}>Suggest widgets from how I use Mini</div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
            {usage?.proactive === false ? "Your organization has turned widget suggestions off."
              : `Mini counts which apps and actions you use, on this computer only: no titles, pages or documents, and nothing is sent anywhere. ${usage?.enabled === false ? "Off: nothing is counted." : `${total} ${total === 1 ? "use" : "uses"} counted in the last ${usage?.windowDays ?? 7} days.`}`}
          </div>
        </div>
        {usage?.enabled !== false && total > 0 && <Button size="sm" kind="ghost" onClick={() => void clearUsageCounters()}>Clear counters</Button>}
        <Toggle on={usage?.enabled !== false} label="Suggest widgets from how I use Mini" onChange={(v) => void setUsageSuggestions(v)} />
      </div>
    </Card>
  );
}
