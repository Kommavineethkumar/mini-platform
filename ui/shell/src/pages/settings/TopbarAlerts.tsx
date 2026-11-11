// Settings > Notifications > Top bar alerts (AK18): which apps may show an alert in the top bar when something happens, and the
// person's controls over them: Do Not Disturb, mute an app, allow its urgent alerts, switch single triggers off. The host enforces all of
// it (crates/mini-host/src/proactive.rs); this page reads `GET /api/v1/proactive` and writes the core settings.
import { useEffect } from "preact/hooks";
import { Locked, SettingRow, Toggle, textPx } from "@mini/kit";
import { dnd, overview, refreshOverview, setAppAlerts, setDnd, setTrigger, wireProactive } from "../../state/proactive";
import { describeTrigger, droppedLine } from "../../state/proactiveModel";

export function TopbarAlerts() {
  useEffect(() => { wireProactive(); void refreshOverview(); }, []);
  const o = overview.value;
  const on = dnd.value;
  return (
    <div class="card" style={{ padding: "2px 16px", marginTop: 14 }} data-testid="topbar-alerts">
      <div style={{ padding: "12px 0 0", fontSize: "var(--fs-body)", fontWeight: 600 }}>Alerts in the top bar</div>
      <div class="muted" style={{ padding: "2px 0 4px", fontSize: textPx(12.5) }}>
        An app may show a short alert in the top bar when something happens, such as a command that ended while you were elsewhere, if it asked when you added it. Each alert goes away by itself.
      </div>
      <SettingRow first title="Do Not Disturb"
        sub={on ? "On. Only urgent alerts come through. The button in the top bar turns it off." : "Off. Alerts show as they happen. The button in the top bar turns it on for an hour or more."}
        control={<Toggle label="Do Not Disturb" on={on} onChange={(v) => void setDnd(v)} />} />
      {o && !o.policyAllowed && (
        <div class="muted" style={{ padding: "6px 0 12px", fontSize: textPx(12.5) }}><Locked text="Your organization has turned alerts from apps off" /></div>
      )}
      {o && o.apps.length === 0 && <div class="muted" style={{ padding: "10px 0 14px", fontSize: textPx(12.5) }}>No app asks to show alerts yet.</div>}
      {o?.apps.map((a) => {
        const held = droppedLine(a.dropped);
        return (
          <div key={a.appId} data-app={a.appId} style={{ borderTop: "1px solid var(--hair)", padding: "10px 0" }}>
            <SettingRow first title={a.name}
              sub={a.muted ? "Muted. Nothing from this app shows in the top bar." : !a.consent ? "Not allowed. You did not allow alerts when you added it." : a.live ? `${a.live} showing now` : "Allowed"}
              control={<Toggle label={`Alerts from ${a.name}`} on={!a.muted} disabled={!a.consent || !o.policyAllowed} onChange={(v) => void setAppAlerts(a.appId, { muted: !v })} />} />
            {a.activities.map((x) => x.triggers.map((t) => (
              <SettingRow key={t.key} title={x.title}
                sub={`${describeTrigger(t)}${x.priority === "urgent" || x.priority === "high" ? ` · ${x.priority}` : ""}`}
                control={<Toggle label={`${x.title}: ${t.id}`} on={!t.off} disabled={a.muted || !a.consent || !o.policyAllowed} onChange={(v) => void setTrigger(a.appId, t.key, v)} />} />
            )))}
            {a.activities.some((x) => x.priority === "urgent") && (
              <SettingRow title="Let it show urgent alerts"
                sub={a.urgent.builtIn ? "Mini's own app: urgent alerts are allowed, and they come through Do Not Disturb." : "Urgent alerts come through Do Not Disturb. Without this they show as high priority."}
                control={a.urgent.builtIn ? <Locked text="Built in" /> : <Toggle label={`Urgent alerts from ${a.name}`} on={a.urgent.allowed} disabled={a.muted || !a.consent} onChange={(v) => void setAppAlerts(a.appId, { urgent: v })} />} />
            )}
            {held && <div class="muted" style={{ fontSize: textPx(11.5), padding: "2px 0 0" }}>Held back since Mini started: {held}.</div>}
          </div>
        );
      })}
    </div>
  );
}
