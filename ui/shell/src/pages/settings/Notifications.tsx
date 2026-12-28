// Settings > Notifications (lane P3d): native operating-system notifications for things that need you when no Mini window has your
// attention (a request waiting, an app's alert, a long task that finished). Off by default; the first time it is turned on the
// system may ask for permission. The words and decisions are in state/notificationsLogic.ts; the host decides what is true.
import { useEffect } from "preact/hooks";
import { Button, ErrorNote, Icon, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { contexts, eventTaps } from "../../state/store";
import { DETAILS_KEY, DND_MIRROR_KEY, ENABLED_KEY, NOT_DESKTOP, ORG_DETAILS_LOCKED, WHAT_IS_SENT, notificationsOf, patchFor, platformLine } from "../../state/notificationsLogic";
import { useAction, useLoad } from "../common/hooks";
import { ErrorState } from "../common/ui";
import type { PageProps } from "../common/shell";
import "./notifications.css";
import { AgentSound } from "./AgentSound";
import { DoNotDisturb } from "./DoNotDisturb";
import { InboxApps } from "./InboxApps";
import { InboxBell } from "./InboxBell";
import { NotificationApps } from "./NotificationApps";
import { NotificationExample } from "./NotificationExample";
import { activeOrgName, Room, SectionHead, Setting, SettingGroup } from "./SettingsUi";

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

  const save = async (patch: Record<string, unknown>, done?: string) => {
    const ok = await act.run(() => api.saveCoreSettings(patch));
    await load.reload();
    if (ok !== undefined && done) props.toast(done);
  };
  const test = async () => {
    const ok = await act.run(() => api.notificationsTest());
    if (ok !== undefined) props.toast("A test notification was sent. Click it to come back here.");
  };
  const off = !info?.supported;

  return (
    <>
      <SectionHead title="Notifications" sub="Hear about what needs you when Mini is not in front of you." />
      <DoNotDisturb>
        {info && <Setting id="follow-dnd" title="Follow Do Not Disturb"
          sub={info?.dndMirror ? `On: only urgent things come through${info.miniDnd ? " (Do Not Disturb is on now)" : ""}.` : "Off: Mini's Do Not Disturb leaves notifications alone."}
          help={info?.dndMirror ? "While Mini's Do Not Disturb is on, only urgent things come through. Your computer's own Do Not Disturb is always respected." : "Mini's Do Not Disturb does not hold back notifications. Your computer's own Do Not Disturb still does."}
          control={<Toggle label="Follow Do Not Disturb" on={!!info?.dndMirror} disabled={!info || off || act.busy} onChange={(on) => void save(patchFor(DND_MIRROR_KEY, on))} />} />}
      </DoNotDisturb>
      {/* STA-14: settings Mini could not read are not drawn as "Off". */}
      {!info && load.error ? <ErrorState error={load.error} cause={load.cause} onRetry={load.reload} title="Mini cannot read its notification settings" safe="Your notification settings were not changed." /> : <SettingGroup id="notifications">
        <Setting id="show-notifications" title="Show notifications on this computer"
          sub={off && info ? NOT_DESKTOP : info?.enabled ? "On: requests and finished tasks reach you outside Mini." : "Off: nothing shows outside Mini's window."}
          help="Mini tells you when a request is waiting, an app needs you, or a long task finishes, and only when no Mini window has your attention."
          control={<Toggle label="Show notifications on this computer" on={!!info?.enabled} disabled={!info || off || act.busy} onChange={(on) => void save(patchFor(ENABLED_KEY, on), on ? "Notifications are on." : "Notifications are off.")} />} />
        <Setting id="notification-details" title="Show details"
          sub={info?.detailsLocked ? ORG_DETAILS_LOCKED : info?.details ? "On: notifications may include message text." : "Off: only the app and a short line."}
          help={info?.details ? "A notification may include the request or the message text. Anyone who can see your screen can read it." : "A notification shows the app and a short line, for example \"1 approval waiting\"."}
          lock={info?.detailsLocked ? { who: activeOrgName(contexts.value) } : undefined}
          control={<Toggle label="Show details" on={!!info?.details} disabled={!info || off || info.detailsLocked || act.busy} onChange={(on) => void save(patchFor(DETAILS_KEY, on))} />} />
        {info && !off && <NotificationExample details={info.details && !info.detailsLocked} />}
        {line && (
          <div class="ntf-note" data-tone={line.tone} role={line.tone === "warn" ? "note" : undefined}>
            <Icon name={line.tone === "warn" ? "warn" : line.tone === "ok" ? "check" : "info"} size={14} />
            <div class="ntf-note-tx">
              {line.text}
              {line.detail && <details class="ntf-tech"><summary>Technical details</summary><code>{line.detail}</code></details>}
            </div>
          </div>
        )}
        <Room shows={info?.supported && info.enabled ? "test" : ""}>{info?.supported && info.enabled && (
          <div style={{ padding: "0 0 var(--sp-35)" }}><Button onClick={() => void test()} disabled={act.busy}>Send a test notification</Button></div>
        )}</Room>
        <details class="set-disc">
          <summary>What a notification can say</summary>
          <ul class="ntf-what">{WHAT_IS_SENT.map((t) => <li key={t}>{t}</li>)}</ul>
        </details>
      </SettingGroup>}
      <NotificationApps info={info} reload={load.reload} toast={props.toast} />
      <InboxBell />
      <InboxApps />
      <AgentSound />
      <ErrorNote error={act.error ?? (info ? load.error : undefined)} />
    </>
  );
}
