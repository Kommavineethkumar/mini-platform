// Settings › Notifications › What each app may show: every app once, with a switch for notifications on this computer and one for its
// alerts in the top bar (AK18); what is rarer (details, single alerts, urgent alerts) opens under the row. The two are still kept
// apart, as the core settings `notifications.apps` and `topbar.alerts`, and the host enforces both.
import { useEffect, useState } from "preact/hooks";
import { Button, EmptyPanel, ErrorNote, IconButton, Locked, MenuItem, Popover, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { APPS_KEY, appRows, appsPatch, notificationsOf, ORG_DETAILS_LOCKED, type NotificationsInfo } from "../../state/notificationsLogic";
import { applyProactiveSettings, overview, refreshOverview, setAppAlerts, setTrigger, wireProactive } from "../../state/proactive";
import { ALERTS_KEY, alertsOf, describeTrigger, droppedLine, type AppRow as AlertApp } from "../../state/proactiveModel";
import { mayShow } from "../../state/inProgress";
import { apps } from "../../state/store";
import { useAction } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { AppIcon } from "../common/ui";
import { LongList } from "./LongList";
import type { ListFilter } from "./longListModel";
import { alertsChanged, noticeApps, noticeLine, showsAnything, type NoticeApp } from "./notificationAppsModel";
import { switchApps, switchBack, switchedLine, toChange } from "./notificationsBulk";
import { Room, Setting, SettingGroup } from "./SettingsUi";
import { activityLabel, alertsLine, alertsToChange, muteBack, triggerLine, withMuted } from "./topbarAlertsModel";

const APP_FILTERS: readonly ListFilter<NoticeApp>[] = [
  { id: "on", label: "On", keep: showsAnything },
  { id: "off", label: "Off", keep: (a) => !showsAnything(a) },
];

/** One change to many apps, in the menu at the top of the list. */
interface Bulk { text: string; run: () => void }

function ChangeAll({ items, disabled }: { items: readonly Bulk[]; disabled: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | undefined>();
  if (!items.length) return null;
  return (
    <>
      <Button size="sm" kind="ghost" haspopup="menu" expanded={!!at} disabled={disabled} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, r.right - 240), y: r.bottom + 4 }); }}>Change all…</Button>
      {at && <Popover x={at.x} y={at.y} width={240} label="Change all" onClose={() => setAt(undefined)}>
        {items.map((i) => <MenuItem key={i.text} onClick={() => { setAt(undefined); i.run(); }}>{i.text}</MenuItem>)}
      </Popover>}
    </>
  );
}

/** What is under an app's row once it is opened: details, each alert, urgent alerts, and what Mini held back. */
function AppMore({ app, info, allowed, busy, onDetails }: { app: NoticeApp; info?: NotificationsInfo; allowed: boolean; busy: boolean; onDetails: (on: boolean) => void }) {
  const { note, alerts: a, name } = app;
  const held = a ? droppedLine(a.dropped) : "";
  return (
    <div class="ntf-app-more" data-testid="ntf-app-more">
      <Setting title="Live activities" sub="What it is doing now, in the top bar and on the In progress page."
        control={<Toggle label={`Live activities from ${name}`} on={mayShow(app.appId)} onChange={(on) => void setAppAlerts(app.appId, { live: on })} />} />
      {note && <Setting title="Show details" sub={info?.detailsLocked ? ORG_DETAILS_LOCKED : "Its notifications may include message text."}
        control={<Toggle label={`Details for ${name}`} on={note.details} disabled={!note.enabled || !!info?.detailsLocked || busy} onChange={onDetails} />} />}
      {a?.activities.map((x) => x.triggers.map((t) => (
        <Setting key={t.key} title={activityLabel(x)}
          sub={<span title={describeTrigger(t)}>{triggerLine(t.minIntervalSec, x.priority)}</span>}
          control={<Toggle label={`${activityLabel(x)}: ${t.id}`} on={!t.off} disabled={a.muted || !a.consent || !allowed} onChange={(v) => void setTrigger(a.appId, t.key, v)} />} />
      )))}
      {a?.activities.some((x) => x.priority === "urgent") && (
        <Setting title="Let it show urgent alerts"
          sub={a.urgent.builtIn ? "Mini's own app: urgent alerts are allowed, and they come through Do Not Disturb." : "Urgent alerts come through Do Not Disturb. Without this they show as high priority."}
          control={a.urgent.builtIn ? <Locked text="Built in" /> : <Toggle label={`Urgent alerts from ${name}`} on={a.urgent.allowed} disabled={a.muted || !a.consent} onChange={(v) => void setAppAlerts(a.appId, { urgent: v })} />} />
      )}
      {held && <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-05) 0 var(--sp-2)" }}>Held back since Mini started: {held}.</div>}
    </div>
  );
}

export function NotificationApps({ info, reload, toast }: { /** Left out while it is read, and when it could not be. */ info?: NotificationsInfo; reload?: () => Promise<unknown> } & Partial<Pick<PageProps, "toast">>) {
  const act = useAction();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { wireProactive(); void refreshOverview(); }, []);
  const o = overview.value;
  const allowed = o?.policyAllowed !== false;
  const notes = info?.supported ? appRows(apps.value.map((a) => ({ id: a.manifest.id, name: a.manifest.name, category: a.manifest.category })), info) : [];
  const rows = noticeApps(notes, o?.apps ?? [], (id) => apps.value.find((x) => x.id === id)?.manifest.category);
  // With every app's alerts off, being off sets none of them apart: the list keeps its few rows instead of growing to all of them.
  const allOff = !!o?.apps.every((a) => a.muted || !a.consent);
  const stays = (r: NoticeApp) => !!r.alerts && alertsChanged(allOff ? { ...r.alerts, muted: false } : r.alerts);

  const saveApp = (id: string, change: { enabled?: boolean; details?: boolean }) => void act.run(async () => {
    await api.saveCoreSettings({ [APPS_KEY]: appsPatch(info?.apps ?? {}, id, change) });
  }).then(() => reload?.());

  // Several apps at once, over the choices as the host has them now, so one changed elsewhere since is not written over.
  const notesNow = async () => notificationsOf(await api.notifications()).apps;
  const allNotes = async (ids: string[], on: boolean) => {
    if (act.busy) return;
    const was = await act.run(async () => {
      const now = await notesNow();
      await api.saveCoreSettings({ [APPS_KEY]: switchApps(now, ids, on) });
      return now;
    });
    await reload?.();
    if (was) toast?.(switchedLine(ids.length, on), { label: "Undo", run: () => void act.run(async () => {
      await api.saveCoreSettings({ [APPS_KEY]: switchBack(await notesNow(), was, ids) });
      await reload?.();
    }) });
  };
  const writeAlerts = async (next: (now: ReturnType<typeof alertsOf>) => ReturnType<typeof alertsOf>) => {
    const settings = await api.coreSettings();
    const was = alertsOf(settings);
    const patch = { [ALERTS_KEY]: next(was) };
    await api.saveCoreSettings(patch);
    applyProactiveSettings({ ...settings, ...patch });
    await refreshOverview();
    return was;
  };
  const allAlerts = async (ids: string[], on: boolean) => {
    if (act.busy) return;
    const was = await act.run(() => writeAlerts((now) => withMuted(now, ids, () => !on)));
    if (was) toast?.(alertsLine(ids.length, on), { label: "Undo", run: () => void act.run(() => writeAlerts((now) => muteBack(now, was, ids))) });
  };
  /** Only what a press would change is offered. */
  const bulkFor = (kept: readonly NoticeApp[]): Bulk[] => {
    const n = kept.flatMap((r) => r.note ?? []), a = allowed ? kept.flatMap((r): AlertApp[] => (r.alerts ? [r.alerts] : [])) : [];
    return [
      ...[false, true].map((on) => ({ ids: toChange(n, on), text: `Turn notifications ${on ? "on" : "off"}`, go: (ids: string[]) => allNotes(ids, on) })),
      ...[false, true].map((on) => ({ ids: alertsToChange(a, on), text: `Turn top bar alerts ${on ? "on" : "off"}`, go: (ids: string[]) => allAlerts(ids, on) })),
    ].filter((b) => b.ids.length > 0).map((b) => ({ text: b.text, run: () => void b.go(b.ids) }));
  };
  const flip = (id: string) => setOpen((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });

  return (
    <SettingGroup id="notification-apps" data-testid="topbar-alerts" title="What each app may show"
      sub={info?.supported && !info.enabled ? "Notifications are off for this computer, so only alerts in the top bar show. Your choices are kept."
        : info?.supported ? "Notifications reach you outside Mini. Alerts in the top bar are short and go away by themselves."
        : "Alerts in the top bar are short and go away by themselves."}>
      {/* Links to the alerts land here too: they used to be a card of their own. */}
      <div data-setting="topbar-alerts">
        {!allowed && <div class="muted" style={{ padding: "var(--sp-15) 0 var(--sp-3)", fontSize: "var(--fs-sm)" }}><Locked text="Your organisation has turned alerts from apps off" /></div>}
        {o && rows.length === 0 && <EmptyPanel size="compact" icon={null} title="No app asks to show alerts yet." />}
        {rows.length > 0 && (
          <LongList rows={rows} idOf={(r) => r.appId} words={(r) => `${r.name} ${(r.alerts?.activities ?? []).map(activityLabel).join(" ")}`} noun={["app", "apps"]} stays={stays} filters={APP_FILTERS} bulkAll
            bulk={(kept) => <ChangeAll items={bulkFor(kept)} disabled={act.busy} />}>{(r) => {
            const { note, alerts } = r;
            const line = noticeLine(r, info?.enabled === true);
            return (
              <div data-app={r.appId} class="ntf-app">
                <div class="set-row set-app-row">
                  <AppIcon appId={r.appId} name={r.name} category={r.category} size={28} />
                  <div class="tx">
                    <div class="ti">{r.name}</div>
                    {line && <div class="su">{line}</div>}
                  </div>
                  {/* Two switches side by side say nothing on their own: each has its word in front of it, at every width. */}
                  <div class="ntf-ctl">
                    {alerts && <span class="ntf-sw" data-off={!alerts.consent || !allowed ? "" : undefined}><span aria-hidden="true">Top bar</span>
                      <Toggle label={`Alerts from ${r.name}`} on={alerts.consent && !alerts.muted} disabled={!alerts.consent || !allowed} onChange={(v) => void setAppAlerts(r.appId, { muted: !v })} /></span>}
                    {note && <span class="ntf-sw"><span aria-hidden="true">Notify</span>
                      <Toggle label={`Notifications from ${r.name}`} on={note.enabled} disabled={act.busy} onChange={(on) => saveApp(r.appId, { enabled: on })} /></span>}
                    <span class="ntf-open" data-open={open.has(r.appId) ? "" : undefined}><IconButton icon="down" label={`More for ${r.name}`} expanded={open.has(r.appId)} onClick={() => flip(r.appId)} /></span>
                  </div>
                </div>
                <Room shows={open.has(r.appId) ? "more" : ""}>{open.has(r.appId) && <AppMore app={r} info={info} allowed={allowed} busy={act.busy} onDetails={(on) => saveApp(r.appId, { details: on })} />}</Room>
              </div>
            );
          }}</LongList>
        )}
      </div>
      <ErrorNote error={act.error} />
    </SettingGroup>
  );
}
