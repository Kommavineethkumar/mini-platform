// Settings > Notifications > Top bar alerts (AK18): which apps may show an alert in the top bar when something happens, and the
// person's controls over them: Do Not Disturb, mute an app, allow its urgent alerts, switch single triggers off. The host enforces all of
// it (crates/mini-host/src/proactive.rs); this page reads `GET /api/v1/proactive` and writes the core settings.
import { useEffect } from "preact/hooks";
import { EmptyPanel, Locked, Toggle, textPx } from "@mini/kit";
import { Setting, SettingGroup } from "./SettingsUi";
import { dnd, overview, refreshOverview, setAppAlerts, setDnd, setTrigger, wireProactive } from "../../state/proactive";
import { describeTrigger, droppedLine } from "../../state/proactiveModel";
import { activityLabel } from "./topbarAlertsModel";

export function TopbarAlerts() {
  useEffect(() => { wireProactive(); void refreshOverview(); }, []);
  const o = overview.value;
  const on = dnd.value;
  return (
    <SettingGroup id="topbar-alerts" data-testid="topbar-alerts" title="Alerts in the top bar" sub="Short alerts from apps that asked when you added them. Each goes away by itself.">
      <Setting id="dnd" title="Do Not Disturb"
        sub={on ? "On: only urgent alerts come through." : "Off: alerts show as they happen."}
        help="The Controls menu in the top bar turns Do Not Disturb on for an hour or more, and a chip there turns it off."
        control={<Toggle label="Do Not Disturb" on={on} onChange={(v) => void setDnd(v)} />} />
      {o && !o.policyAllowed && (
        <div class="muted" style={{ padding: "var(--sp-15) 0 var(--sp-3)", fontSize: textPx(12.5) }}><Locked text="Your organization has turned alerts from apps off" /></div>
      )}
      {o && o.apps.length === 0 && <EmptyPanel size="compact" icon={null} title="No app asks to show alerts yet." />}
      {o?.apps.map((a) => {
        const held = droppedLine(a.dropped);
        return (
          <div key={a.appId} data-app={a.appId} style={{ borderTop: "1px solid var(--hair)" }}>
            <Setting title={a.name}
              sub={a.muted ? "Muted. Nothing from this app shows in the top bar." : !a.consent ? "Not allowed. You did not allow alerts when you added it." : a.live ? `${a.live} showing now` : "Allowed"}
              control={<Toggle label={`Alerts from ${a.name}`} on={!a.muted} disabled={!a.consent || !o.policyAllowed} onChange={(v) => void setAppAlerts(a.appId, { muted: !v })} />} />
            {a.activities.map((x) => x.triggers.map((t) => (
              <Setting key={t.key} title={activityLabel(x)}
                sub={`${describeTrigger(t)}${x.priority === "urgent" || x.priority === "high" ? ` · ${x.priority}` : ""}`}
                control={<Toggle label={`${activityLabel(x)}: ${t.id}`} on={!t.off} disabled={a.muted || !a.consent || !o.policyAllowed} onChange={(v) => void setTrigger(a.appId, t.key, v)} />} />
            )))}
            {a.activities.some((x) => x.priority === "urgent") && (
              <Setting title="Let it show urgent alerts"
                sub={a.urgent.builtIn ? "Mini's own app: urgent alerts are allowed, and they come through Do Not Disturb." : "Urgent alerts come through Do Not Disturb. Without this they show as high priority."}
                control={a.urgent.builtIn ? <Locked text="Built in" /> : <Toggle label={`Urgent alerts from ${a.name}`} on={a.urgent.allowed} disabled={a.muted || !a.consent} onChange={(v) => void setAppAlerts(a.appId, { urgent: v })} />} />
            )}
            {held && <div class="muted" style={{ fontSize: textPx(11.5), padding: "var(--sp-05) 0 0" }}>Held back since Mini started: {held}.</div>}
          </div>
        );
      })}
    </SettingGroup>
  );
}
