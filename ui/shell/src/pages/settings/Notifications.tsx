// Settings > Notifications (lane P3d): native operating-system notifications for things that need you when no Mini window has your
// attention (a request waiting, an app's alert, a long task that finished). Off by default; the first time it is turned on the
// system may ask for permission. The words and decisions are in state/notificationsLogic.ts; the host decides what is true.
import { useEffect } from "preact/hooks";
import { Button, ErrorNote, Icon, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { apps, contexts, eventTaps } from "../../state/store";
import { APPS_KEY, DETAILS_KEY, DND_MIRROR_KEY, ENABLED_KEY, NOT_DESKTOP, ORG_DETAILS_LOCKED, WHAT_IS_SENT, appRowLine, appRows, appsPatch, notificationsOf, patchFor, platformLine, type AppRow } from "../../state/notificationsLogic";
import { useAction, useLoad } from "../common/hooks";
import { AppIcon, ErrorState } from "../common/ui";
import type { PageProps } from "../common/shell";
import "./notifications.css";
import { AgentSound } from "./AgentSound";
import { InboxBell } from "./InboxBell";
import { LongList } from "./LongList";
import type { ListFilter } from "./longListModel";
import { switchApps, switchBack, switchedLine, toChange } from "./notificationsBulk";
import { TopbarAlerts } from "./TopbarAlerts";
import { activeOrgName, SectionHead, Setting, SettingGroup } from "./SettingsUi";

const APP_FILTERS: readonly ListFilter<AppRow>[] = [
  { id: "on", label: "On", keep: (r) => r.enabled },
  { id: "off", label: "Off", keep: (r) => !r.enabled },
];

export function Notifications(props: PageProps) {
  const load = useLoad(async () => notificationsOf(await api.notifications()), []);
  const act = useAction();
  // The desktop reports the system's answer after the permission prompt, and Do Not Disturb can change: refresh when either is said.
  useEffect(() => {
    const tap = (ev: { type: string; keys?: unknown }) => {
      if (ev.type !== "settings.changed") return;
      const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
      if (!keys.length || keys.some((k) => typeof k === "string" && (k.startsWith("notifications.") || k.startsWith("dnd.")))) void load.reload();
    };
    eventTaps.add(tap as never);
    return () => { eventTaps.delete(tap as never); };
  }, []);
  const info = load.data;
  const line = info ? platformLine(info) : undefined;
  const rows = info ? appRows(apps.value.map((a) => ({ id: a.manifest.id, name: a.manifest.name, category: a.manifest.category })), info) : [];

  const save = async (patch: Record<string, unknown>, done?: string) => {
    const ok = await act.run(() => api.saveCoreSettings(patch));
    await load.reload();
    if (ok !== undefined && done) props.toast(done);
  };
  // Several apps at once, over the choices as the host has them now, so one changed elsewhere since is not written over.
  const appsNow = async () => notificationsOf(await api.notifications()).apps;
  const turnAll = async (kept: readonly AppRow[], on: boolean) => {
    const ids = toChange(kept, on);
    if (!ids.length || act.busy) return;
    const was = await act.run(async () => {
      const apps = await appsNow();
      await api.saveCoreSettings({ [APPS_KEY]: switchApps(apps, ids, on) });
      return apps;
    });
    await load.reload();
    if (!was) return;
    props.toast(switchedLine(ids.length, on), { label: "Undo", run: () => void act.run(async () => {
      await api.saveCoreSettings({ [APPS_KEY]: switchBack(await appsNow(), was, ids) });
      await load.reload();
    }) });
  };
  const test = async () => {
    const ok = await act.run(() => api.notificationsTest());
    if (ok !== undefined) props.toast("A test notification was sent. Click it to come back here.");
  };
  const off = !info?.supported;

  return (
    <>
      <SectionHead title="Notifications" sub="Hear about what needs you when Mini is not in front of you." />
      {/* STA-14: settings Mini could not read are not drawn as "Off". */}
      {!info && load.error ? <ErrorState error={load.error} cause={load.cause} onRetry={load.reload} title="Mini cannot read its notification settings" safe="Your notification settings were not changed." /> : <>
      <SettingGroup id="notifications">
        <Setting id="show-notifications" title="Show notifications on this computer"
          sub={off && info ? NOT_DESKTOP : info?.enabled ? "On: requests and finished tasks reach you outside Mini." : "Off: nothing shows outside Mini's window."}
          help="Mini tells you when a request is waiting, an app needs you, or a long task finishes, and only when no Mini window has your attention."
          control={<Toggle label="Show notifications on this computer" on={!!info?.enabled} disabled={!info || off || act.busy} onChange={(on) => void save(patchFor(ENABLED_KEY, on), on ? "Notifications are on." : "Notifications are off.")} />} />
        <Setting id="notification-details" title="Show details"
          sub={info?.detailsLocked ? ORG_DETAILS_LOCKED : info?.details ? "On: notifications may include message text." : "Off: only the app and a short line."}
          help={info?.details ? "A notification may include the request or the message text. Anyone who can see your screen can read it." : "A notification shows the app and a short line, for example \"1 approval waiting\"."}
          lock={info?.detailsLocked ? { who: activeOrgName(contexts.value) } : undefined}
          control={<Toggle label="Show details" on={!!info?.details} disabled={!info || off || info.detailsLocked || act.busy} onChange={(on) => void save(patchFor(DETAILS_KEY, on))} />} />
        <Setting id="follow-dnd" title="Follow Do Not Disturb"
          sub={info?.dndMirror ? `On: only urgent things come through${info.miniDnd ? " (Do Not Disturb is on now)" : ""}.` : "Off: Mini's Do Not Disturb leaves notifications alone."}
          help={info?.dndMirror ? "While Mini's Do Not Disturb is on, only urgent things come through. Your computer's own Do Not Disturb is always respected." : "Mini's Do Not Disturb does not hold back notifications. Your computer's own Do Not Disturb still does."}
          control={<Toggle label="Follow Do Not Disturb" on={!!info?.dndMirror} disabled={!info || off || act.busy} onChange={(on) => void save(patchFor(DND_MIRROR_KEY, on))} />} />
        {line && (
          <div class="ntf-note" data-tone={line.tone} role={line.tone === "warn" ? "note" : undefined}>
            <Icon name={line.tone === "warn" ? "warn" : line.tone === "ok" ? "check" : "info"} size={14} />
            <div class="ntf-note-tx">
              {line.text}
              {line.detail && <details class="ntf-tech"><summary>Technical details</summary><code>{line.detail}</code></details>}
            </div>
          </div>
        )}
        {info?.supported && info.enabled && (
          <div style={{ padding: "0 0 var(--sp-35)" }}><Button onClick={() => void test()} disabled={act.busy}>Send a test notification</Button></div>
        )}
        <details class="set-disc">
          <summary>What a notification can say</summary>
          <ul class="ntf-what">{WHAT_IS_SENT.map((t) => <li key={t}>{t}</li>)}</ul>
        </details>
      </SettingGroup>
      {info?.supported && rows.length > 0 && (
        <SettingGroup id="notification-apps" title="Notifications from each app"
          sub={info.enabled ? "Mini's own apps are on; others stay off until you allow them. Requests are always included." : "Notifications are off for this computer, so none of these show yet. Your choices here are kept."}>
          <LongList rows={rows} idOf={(r) => r.appId} words={(r) => r.name} noun={["app", "apps"]} filters={APP_FILTERS}
            bulk={(kept) => [false, true].filter((on) => toChange(kept, on).length > 0).map((on, place) => (
              // Keyed by its place, so the keyboard stays on the button when its word turns round.
              <Button key={place} size="sm" kind="ghost" onClick={(e) => { if (e.detail < 2) void turnAll(kept, on); }}>{on ? "Turn all on" : "Turn all off"}</Button>
            ))}>{(r) => (
            <div class="set-row set-app-row">
              <AppIcon appId={r.appId} name={r.name} category={r.category} size={28} />
              <div class="tx">
                <div class="ti">{r.name}</div>
                <div class="su">{appRowLine(r, info.enabled)}</div>
              </div>
              {/* Two switches side by side say nothing on their own: each has its word in front of it, at every width. */}
              <div class="ntf-ctl">
                <span class="ntf-sw" data-off={!r.enabled ? "" : undefined}><span aria-hidden="true">Details</span>
                  <Toggle label={`Details for ${r.name}`} on={r.details} disabled={!r.enabled || !!info.detailsLocked || act.busy} onChange={(on) => void save({ [APPS_KEY]: appsPatch(info.apps, r.appId, { details: on }) })} /></span>
                <span class="ntf-sw"><span aria-hidden="true">Notify</span>
                  <Toggle label={`Notifications from ${r.name}`} on={r.enabled} disabled={act.busy} onChange={(on) => void save({ [APPS_KEY]: appsPatch(info.apps, r.appId, { enabled: on }) })} /></span>
              </div>
            </div>
          )}</LongList>
        </SettingGroup>
      )}
      </>}
      <InboxBell />
      <AgentSound />
      <TopbarAlerts toast={props.toast} />
      <ErrorNote error={act.error ?? (info ? load.error : undefined)} />
    </>
  );
}
