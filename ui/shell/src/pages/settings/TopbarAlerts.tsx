// Settings > Notifications > Top bar alerts (AK18): which apps may show an alert in the top bar when something happens, and the
// person's controls over them: Do Not Disturb, mute an app, allow its urgent alerts, switch single triggers off. The host enforces all of
// it (crates/mini-host/src/proactive.rs); this page reads `GET /api/v1/proactive` and writes the core settings.
import { useEffect } from "preact/hooks";
import { api } from "../../api/client";
import { Banner, Button, EmptyPanel, ErrorNote, Locked, Select, Toggle, textPx } from "@mini/kit";
import { LongList } from "./LongList";
import type { ListFilter } from "./longListModel";
import { MoreOptions, Setting, SettingGroup } from "./SettingsUi";
import { applyProactiveSettings, dnd, dndEnds, dndNow, overview, refreshOverview, setAppAlerts, setDnd, setDndUntil, setTrigger, wireProactive } from "../../state/proactive";
import { ALERTS_KEY, alertsOf, describeTrigger, dndChoices, dndEndText, droppedLine, type DndChoiceId } from "../../state/proactiveModel";
import { useAction } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { AppIcon } from "../common/ui";
import { apps } from "../../state/store";
import { activityLabel, alertsLine, alertsToChange, muteBack, triggerLine, withMuted } from "./topbarAlertsModel";

type AlertApp = NonNullable<typeof overview.value>["apps"][number];
/** Something about this app's alerts is not as it came, or Mini held some back: its row stays in sight. */
const isChanged = (a: AlertApp): boolean => a.muted || (!a.urgent.builtIn && a.urgent.allowed) || !!droppedLine(a.dropped) || a.activities.some((x) => x.triggers.some((t) => t.off));
const APP_FILTERS: readonly ListFilter<AlertApp>[] = [
  { id: "allowed", label: "Allowed", keep: (a) => a.consent && !a.muted },
  { id: "muted", label: "Muted", keep: (a) => a.muted },
];

type DndPick = DndChoiceId | "off" | "now";

/**
 * Do Not Disturb with a length (NTF-08): for an hour, until this evening, until tomorrow or until turned off. While it runs, a
 * banner says until when, with Turn off. The choice is Mini's own `dnd.enabled` / `dnd.until`, as the Controls menu writes it.
 */
function DndSetting() {
  const on = dnd.value;
  const now = dndNow.value;
  const ends = dndEnds.value;
  const choices = dndChoices(Date.now());
  const endText = dndEndText(ends, now);
  const options: { value: DndPick; label: string }[] = on
    ? [{ value: "now", label: `On ${endText}` }, ...choices.map((c) => ({ value: c.id as DndPick, label: c.label })), { value: "off", label: "Turn off" }]
    : [{ value: "off", label: "Off" }, ...choices.map((c) => ({ value: c.id as DndPick, label: c.label }))];
  const pick = (v: DndPick) => {
    if (v === "now") return;
    if (v === "off") { void setDnd(false); return; }
    // Read the choices again at the moment of the pick, so "For 1 hour" is an hour from now.
    void setDndUntil(dndChoices(Date.now()).find((c) => c.id === v)?.until);
  };
  return (
    <>
      {on && (
        <Banner icon="bell" title={`Do Not Disturb is on ${endText}`} action={<Button size="sm" onClick={() => void setDnd(false)}>Turn off</Button>} attrs={{ "data-testid": "dnd-banner" }}>
          Only urgent alerts come through until then.
        </Banner>
      )}
      <Setting id="dnd" title="Do Not Disturb"
        sub={on ? `On ${endText}: only urgent alerts come through.` : "Off: alerts show as they happen."}
        help="For an hour, until this evening (6:00 pm), until tomorrow (8:00 am) or until you turn it off. The Controls menu in the top bar offers the same, and a chip there turns it off."
        control={<Select<DndPick> ariaLabel="Do Not Disturb" value={on ? "now" : "off"} options={options} onChange={pick} width={220} />} />
    </>
  );
}

export function TopbarAlerts({ toast }: Partial<Pick<PageProps, "toast">>) {
  const act = useAction();
  useEffect(() => { wireProactive(); void refreshOverview(); }, []);
  const o = overview.value;
  // Simple first: the per-app switches wait under "More options", which opens by itself once one of them was changed (an app
  // muted, a single alert switched off, urgent alerts allowed) or Mini held alerts back.
  const changed = !!o?.apps.some(isChanged);
  // With every app off, being off sets none of them apart: the list keeps its few rows instead of growing to all of them.
  const allOff = !!o?.apps.every((a) => a.muted || !a.consent);
  const stays = (a: AlertApp) => isChanged(allOff ? { ...a, muted: false } : a);
  // Several apps at once, over the choices as the host has them now, so one changed elsewhere since is not written over.
  const write = async (next: (now: ReturnType<typeof alertsOf>) => ReturnType<typeof alertsOf>) => {
    const settings = await api.coreSettings();
    const was = alertsOf(settings);
    const patch = { [ALERTS_KEY]: next(was) };
    await api.saveCoreSettings(patch);
    applyProactiveSettings({ ...settings, ...patch });
    await refreshOverview();
    return was;
  };
  const turnAll = async (kept: readonly AlertApp[], on: boolean) => {
    const ids = alertsToChange(kept, on);
    if (!ids.length || act.busy) return;
    const was = await act.run(() => write((now) => withMuted(now, ids, () => !on)));
    if (was) toast?.(alertsLine(ids.length, on), { label: "Undo", run: () => void act.run(() => write((now) => muteBack(now, was, ids))) });
  };
  return (
    <SettingGroup id="topbar-alerts" data-testid="topbar-alerts" title="Alerts in the top bar" sub="Short alerts from apps that asked when you added them. Each goes away by itself.">
      <DndSetting />
      {o && !o.policyAllowed && (
        <div class="muted" style={{ padding: "var(--sp-15) 0 var(--sp-3)", fontSize: textPx(12.5) }}><Locked text="Your organisation has turned alerts from apps off" /></div>
      )}
      {o && o.apps.length === 0 && <EmptyPanel size="compact" icon={null} title="No app asks to show alerts yet." />}
      {o && o.apps.length > 0 && <MoreOptions name="topbar-alert-apps" summary={`More options · top-bar alerts from each app (${o.apps.length})`} open={changed}>
      <LongList rows={o.apps} idOf={(a) => a.appId} words={(a) => `${a.name} ${a.activities.map(activityLabel).join(" ")}`} noun={["app", "apps"]} stays={stays} filters={APP_FILTERS} bulkAll
        bulk={o.policyAllowed ? (kept) => [false, true].filter((on) => alertsToChange(kept, on).length > 0).map((on, place) => (
          // Keyed by its place, so the keyboard stays on the button when its word turns round.
          <Button key={place} size="sm" kind="ghost" onClick={(e) => { if (e.detail < 2) void turnAll(kept, on); }}>{on ? "Turn all on" : "Turn all off"}</Button>
        )) : undefined}>{(a) => {
        const held = droppedLine(a.dropped);
        return (
          <div data-app={a.appId} class="ntf-alert-app">
            <div class="set-row set-app-row">
              <AppIcon appId={a.appId} name={a.name} category={apps.value.find((x) => x.id === a.appId)?.manifest.category} size={28} />
              <div class="tx">
                <div class="ti">{a.name}</div>
                <div class="su">{a.muted ? "Muted. Nothing from this app shows in the top bar." : !a.consent ? "Not allowed. You did not allow alerts when you added it." : a.live ? `${a.live} showing now` : "Allowed"}</div>
              </div>
              <Toggle label={`Alerts from ${a.name}`} on={!a.muted} disabled={!a.consent || !o.policyAllowed} onChange={(v) => void setAppAlerts(a.appId, { muted: !v })} />
            </div>
            <div class="ntf-alert-kinds">
            {a.activities.map((x) => x.triggers.map((t) => (
              <Setting key={t.key} title={activityLabel(x)}
                sub={<span title={describeTrigger(t)}>{triggerLine(t.minIntervalSec, x.priority)}</span>}
                control={<Toggle label={`${activityLabel(x)}: ${t.id}`} on={!t.off} disabled={a.muted || !a.consent || !o.policyAllowed} onChange={(v) => void setTrigger(a.appId, t.key, v)} />} />
            )))}
            {a.activities.some((x) => x.priority === "urgent") && (
              <Setting title="Let it show urgent alerts"
                sub={a.urgent.builtIn ? "Mini's own app: urgent alerts are allowed, and they come through Do Not Disturb." : "Urgent alerts come through Do Not Disturb. Without this they show as high priority."}
                control={a.urgent.builtIn ? <Locked text="Built in" /> : <Toggle label={`Urgent alerts from ${a.name}`} on={a.urgent.allowed} disabled={a.muted || !a.consent} onChange={(v) => void setAppAlerts(a.appId, { urgent: v })} />} />
            )}
            </div>
            {held && <div class="muted" style={{ fontSize: textPx(11.5), padding: "var(--sp-05) 0 0" }}>Held back since Mini started: {held}.</div>}
          </div>
        );
      }}</LongList>
      </MoreOptions>}
      <ErrorNote error={act.error} />
    </SettingGroup>
  );
}
