// Settings, Privacy and data: who can see widgets (AK9). Presenting mode and what the lock screen shows.
import { Select, Toggle } from "@mini/kit";
import type { WidgetsWhenLocked } from "@mini/types";
import { presenting, setPresenting, setWidgetsWhenLocked, widgetsWhenLocked } from "../../state/audience";
import { WHEN_LOCKED_CHOICES, WHEN_LOCKED_LABEL } from "../../state/audienceModel";

export function WidgetsSection({ Card }: { Card: (p: { title: string; sub?: string; children?: any }) => any }) {
  const cur = widgetsWhenLocked.value;
  return (
    <Card title="Widgets and who can see them" sub="Apps mark what is private in their widgets. Presenting mode and the lock screen show those parts as bars; secret widgets show only a short glance.">
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600 }}>Presenting</div><div class="muted" style={{ fontSize: 12 }}>Hides private details in widgets while you share your screen. The same switch is in the top band.</div></div>
        <Toggle on={presenting.value} label="Presenting" onChange={(v) => setPresenting(v)} />
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600 }}>Widgets on the lock screen</div><div class="muted" style={{ fontSize: 12 }}>{WHEN_LOCKED_LABEL[cur].sub}</div></div>
        <Select<WidgetsWhenLocked> value={cur} width={190} options={WHEN_LOCKED_CHOICES.map((v) => ({ value: v, label: WHEN_LOCKED_LABEL[v].title }))} onChange={(v) => setWidgetsWhenLocked(v)} />
      </div>
    </Card>
  );
}
