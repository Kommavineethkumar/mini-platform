// The Touch Bar strip: focused-app selector and Needs You on the left, the focused app's live status and actions in
// a scrollable scrubber in the middle, and the top bar, deck and pairing controls on the right. In the dock a
// control's details replace the strip (like a Touch Bar's expanded control); elsewhere they open below it.
import { useCallback, useState } from "preact/hooks";
import { EmptyPanel, Icon } from "@mini/kit";
import type { RemoteActionSchema, RemoteAgentRun, RemoteAppDescriptor } from "../protocol";
import { AGENT_APP_ID, controllableApps, fmtCountdown, liveStatus, needsConfirm, prettyAction, requiredKeys, type Layout } from "../model";
import { ActionSheet } from "./ActionSheet";
import { AppGlyph, FeedbackIcon, Panel, stripKeys, useNow } from "./bits";
import { RequestCard, decide } from "./Requests";
import type { RemoteCtl } from "./state";
import { TopbarList, alertCount } from "./Topbar";

// ---------------------------------------------------------------- shared launchers

export interface LaunchOpts { action?: RemoteActionSchema; preset?: Record<string, unknown>; confirm?: string; title?: string; key?: string }

/** Press an action: run it at once, or open the sheet when it needs input or a confirmation. */
export function launch(ctl: RemoteCtl, app: RemoteAppDescriptor, actionId: string, o: LaunchOpts = {}) {
  const action = o.action ?? app.actions.find((a) => a.id === actionId);
  const title = o.title ?? action?.title ?? prettyAction(actionId);
  const key = o.key ?? `act:${actionId}`;
  const missing = requiredKeys(action?.input).filter((k) => !(o.preset && k in o.preset));
  const confirm = needsConfirm(action, o.confirm ? { confirm: o.confirm } : undefined);
  if (missing.length || confirm) {
    ctl.haptic();
    ctl.setSheet({ appId: app.id, actionId, title, ...(action ? { action } : {}), ...(o.preset ? { preset: o.preset } : {}), confirm, key });
    return;
  }
  void ctl.run(app.id, actionId, o.preset ?? {}, key);
}

const isPaused = (r: RemoteAgentRun) => !!r.paused || r.status === "paused";
export const pauseRun = (ctl: RemoteCtl, r: RemoteAgentRun) => ctl.run(AGENT_APP_ID, "agent.run.pause.v1", { task: r.id, ...(isPaused(r) ? { resume: true } : {}) }, `run:${r.id}:pause`);
export const stopRun = (ctl: RemoteCtl, r: RemoteAgentRun) => ctl.run(AGENT_APP_ID, "agent.run.cancel.v1", { task: r.id }, `run:${r.id}:stop`);
export async function newChat(ctl: RemoteCtl) {
  const r = await ctl.run(AGENT_APP_ID, "agent.chat.new.v1", {}, "agent:new");
  if (!r.ok) await ctl.send({ op: "focus_app", appId: AGENT_APP_ID, viewId: "main", openIfClosed: true, params: { newChat: true, source: "remote" } }, "agent:new");
}
export function askAgent(ctl: RemoteCtl, prompt: string) {
  ctl.haptic();
  return ctl.send({ op: "focus_app", appId: AGENT_APP_ID, viewId: "main", openIfClosed: true, params: { prompt, send: true, source: "remote" } }, "agent:ask");
}
export function focusOnDesktop(ctl: RemoteCtl, appId: string, viewId?: string, target?: "host" | "relay") {
  ctl.haptic();
  return ctl.send(
    { op: "focus_app", appId, ...(viewId ? { viewId } : {}), ...(target ? { target } : {}), openIfClosed: true },
    target === "relay" ? `focus:relay:${appId}` : `focus:${appId}`,
  );
}

/**
 * One tap between following the desktop's active app and staying on the app shown now (pinned). Pinning keeps the app
 * that is in view; following goes back to whichever app is active on the followed shell.
 */
export function FollowToggle({ ctl }: { ctl: RemoteCtl }) {
  const following = ctl.target.following;
  const current = ctl.target.app?.id ?? null;
  const toggle = () => { ctl.haptic(); ctl.focusOn(following ? current : null); };
  return (
    <button type="button" class={`tb-btn sm follow-toggle${following ? " on" : ""}`} aria-pressed={following}
      aria-label={following ? "Following the active app. Tap to stay on this app" : "Staying on this app. Tap to follow the active app"}
      title={following ? "Following the active app. Tap to stay on this app" : "Staying on this app. Tap to follow the active app"}
      disabled={following && !current} onClick={toggle}>
      <Icon name={following ? "sync" : "pin"} size={12} />{following ? "Following" : "Follow"}
    </button>
  );
}

// ---------------------------------------------------------------- app switcher

export function AppSwitcher({ ctl, onPick, compact }: { ctl: RemoteCtl; onPick?: () => void; compact?: boolean }) {
  const apps = controllableApps(ctl.snapshot);
  const relay = ctl.snapshot.relayShell ?? null;
  const sourceViews = ctl.target.source === "relay" && relay ? relay.openViews : ctl.snapshot.shell.openViews;
  const openIds = [...new Set(sourceViews.map((v) => v.appId))].filter((id) => apps.some((a) => a.id === id));
  const current = ctl.target.app?.id;
  const pick = (id: string | null) => { ctl.haptic(); ctl.focusOn(id); onPick?.(); };
  const pickSource = (source: "host" | "relay") => { ctl.haptic(); ctl.setFollowSource(source); onPick?.(); };
  const chip = (a: RemoteAppDescriptor) => (
    <button type="button" role="option" aria-selected={a.id === current && !ctl.target.following} class={`chip app-chip${a.id === current ? " on" : ""}`} onClick={() => pick(a.id)}>
      <AppGlyph app={a} size={14} via={ctl.via} />{a.name}
    </button>
  );
  return (
    <div class={`switcher${compact ? " compact" : ""}`} role="listbox" aria-label="Apps to control">
      {relay ? (
        <>
          <button type="button" role="option" aria-selected={ctl.target.following && ctl.target.source === "host"} class={`chip follow${ctl.target.following && ctl.target.source === "host" ? " on" : ""}`} onClick={() => pickSource("host")}>
            <Icon name="laptop" size={14} />Follow Host
          </button>
          <button type="button" role="option" aria-selected={ctl.target.following && ctl.target.source === "relay"} class={`chip follow${ctl.target.following && ctl.target.source === "relay" ? " on" : ""}`} onClick={() => pickSource("relay")}>
            <Icon name="globe" size={14} />Follow Relay
          </button>
          <button
            type="button"
            aria-pressed={relay.followHostApps}
            class={`chip sync-follow${relay.followHostApps ? " on" : ""}`}
            title="When on, Mini Relay opens or switches apps whenever the host machine changes apps"
            onClick={() => { void ctl.setRelayFollowHostApps(!relay.followHostApps); }}
          >
            <FeedbackIcon state={ctl.feedback["relay:follow"]} icon="sync" size={14} />Follow App Opens
          </button>
        </>
      ) : (
        <button type="button" role="option" aria-selected={ctl.target.following} class={`chip follow${ctl.target.following ? " on" : ""}`} onClick={() => pick(null)}>
          <Icon name="cursor" size={14} />Follow Active App
        </button>
      )}
      {openIds.length > 0 && <span class="group-label">{relay && ctl.target.source === "relay" ? "Open in Relay" : "Open"}</span>}
      {openIds.map((id) => chip(apps.find((a) => a.id === id)!))}
      <span class="group-label">All apps</span>
      {apps.filter((a) => !openIds.includes(a.id)).map(chip)}
    </div>
  );
}

// ---------------------------------------------------------------- the strip

type Open = null | "apps" | "needs" | "topbar";

export interface TouchBarProps {
  ctl: RemoteCtl;
  layout: Layout;
  onPair?: () => void;
  /** Dock / strip: open the full deck (a window). Deck: switch to the strip. */
  onExpand?: () => void;
  expandLabel?: string;
  onDetach?: () => void;
}

export function TouchBar({ ctl, layout, onPair, onExpand, expandLabel, onDetach }: TouchBarProps) {
  const [open, setOpen] = useState<Open>(null);
  const close = useCallback(() => setOpen(null), []);
  const strip = layout === "strip";
  const app = ctl.target.app;
  const reqs = ctl.snapshot.requests;
  const toggle = (o: Open) => { ctl.haptic(); setOpen((x) => (x === o ? null : o)); };
  const alerts = ctl.settings.showTopbarActivities ? alertCount(ctl.snapshot) : 0;
  const paired = (ctl.pairing?.devices.length ?? 0) > 0 || !!ctl.pairing?.relayConnected;

  // In the strip, a sheet or an open control takes the whole bar.
  if (strip && ctl.sheet) {
    return (
      <div class="tb sub" role="toolbar" aria-label="Run action" onKeyDown={(e) => { if (e.key === "Escape") ctl.setSheet(null); }}>
        <button type="button" class="tb-btn icon close" aria-label="Close" onClick={() => ctl.setSheet(null)}><Icon name="x" size={14} /></button>
        <ActionSheet ctl={ctl} req={ctl.sheet} compact />
      </div>
    );
  }
  if (strip && open) {
    return (
      <div class="tb sub" role="toolbar" aria-label={open === "apps" ? "Choose an app" : open === "needs" ? "Needs you" : "Top bar"} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
        <button type="button" class="tb-btn icon close" aria-label="Close" onClick={close}><Icon name="x" size={14} /></button>
        <div class="tb-scrub" onKeyDown={stripKeys}>
          {open === "apps" && <AppSwitcher ctl={ctl} onPick={close} compact />}
          {open === "needs" && reqs.map((r) => <RequestCard key={r.id} ctl={ctl} req={r} compact />)}
          {open === "needs" && !reqs.length && <span class="muted">Nothing needs you.</span>}
          {open === "topbar" && <TopbarList ctl={ctl} compact />}
        </div>
      </div>
    );
  }

  const first = reqs[0];
  const autoLabel = ctl.snapshot.relayShell ? (ctl.target.source === "relay" ? "Auto · Relay" : "Auto · Host") : "Auto";
  return (
    <div class={`tb-wrap tb-${layout}`}>
      <div class="tb" role="toolbar" aria-label="Remote Touch Bar">
        <div class="tb-left">
          <button type="button" class="tb-pill app-pill" data-panel-toggle aria-haspopup="dialog" aria-expanded={open === "apps"} aria-label={`Focused app: ${app?.name ?? "none"}. Change`} onClick={() => toggle("apps")}>
            <AppGlyph app={app} size={16} via={ctl.via} />
            <span class="app-name">{app?.name ?? "No app"}</span>
            {ctl.target.following ? <span class="tag auto">{autoLabel}</span> : <span class="tag pinned"><Icon name="pin" size={10} />Pinned</span>}
            <Icon name="down" size={11} />
          </button>
          <FollowToggle ctl={ctl} />
          {reqs.length > 0 && (
            <span class="needs-group">
              <button type="button" class="tb-pill needs" data-panel-toggle aria-expanded={open === "needs"} onClick={() => toggle("needs")}>
                <span class="pulse" aria-hidden="true" />{reqs.length} Need You
              </button>
              {first && !strip ? null : first && first.kind !== "question" ? (
                <>
                  <button type="button" class="tb-btn sm ok" aria-label={`Approve: ${first.summary}`} onClick={() => void decide(ctl, first, "allow_once")}><FeedbackIcon state={ctl.feedback[`req:${first.id}:allow_once`]} icon="check" size={12} />Approve</button>
                  <button type="button" class="tb-btn sm danger" aria-label={`Deny: ${first.summary}`} onClick={() => void decide(ctl, first, "deny")}><FeedbackIcon state={ctl.feedback[`req:${first.id}:deny`]} icon="x" size={12} />Deny</button>
                </>
              ) : first ? (
                <button type="button" class="tb-btn sm ok" onClick={() => toggle("needs")}><Icon name="info" size={12} />Answer</button>
              ) : null}
            </span>
          )}
        </div>

        <Scrubber ctl={ctl} app={app} />

        <div class="tb-right">
          {(alerts > 0 || ctl.snapshot.shell.dnd.enabled || ctl.snapshot.shell.presenting) || layout !== "deck" ? (
            <button type="button" class={`tb-pill alerts${ctl.snapshot.shell.dnd.enabled ? " dnd" : ""}`} data-panel-toggle aria-expanded={open === "topbar"} aria-label={`Top bar: ${alerts} live`} onClick={() => toggle("topbar")}>
              <Icon name={ctl.snapshot.shell.dnd.enabled ? "eyeoff" : ctl.snapshot.shell.presenting ? "eye" : "bell"} size={14} />
              {alerts > 0 && <span class="num">{alerts}</span>}
            </button>
          ) : null}
          {onExpand && <button type="button" class="tb-btn icon" aria-label={expandLabel ?? "Expand"} title={expandLabel ?? "Expand"} onClick={onExpand}><Icon name={strip ? "popout" : "minus"} size={14} /></button>}
          {onDetach && <button type="button" class="tb-btn icon" aria-label="Detach window" title="Detach window" onClick={onDetach}><Icon name="window" size={14} /></button>}
          {onPair && (
            <button type="button" class={`tb-btn icon pair${paired ? " live" : ""}`} aria-label={paired ? "Paired phones" : "Pair a phone"} title={paired ? "Paired phones" : "Pair a phone"} onClick={onPair}>
              <Icon name="qr" size={14} />{paired && <span class="live-dot" aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>
      {!strip && open && (
        <Panel label={open === "apps" ? "Choose an app" : open === "needs" ? "Needs you" : "Top bar"} onClose={close} class={`tb-panel p-${open}`}>
          {open === "apps" && <AppSwitcher ctl={ctl} onPick={close} />}
          {open === "needs" && (reqs.length ? reqs.map((r) => <RequestCard key={r.id} ctl={ctl} req={r} />) : <p class="muted">Nothing needs you.</p>)}
          {open === "topbar" && <TopbarList ctl={ctl} />}
        </Panel>
      )}
    </div>
  );
}

/** The middle of the strip: live status, then top-bar, pinned, one-tap and input actions. */
export function Scrubber({ ctl, app }: { ctl: RemoteCtl; app: RemoteAppDescriptor | null }) {
  const live = liveStatus(ctl.snapshot, app, ctl.target.source);
  const now = useNow(ctl.visible && !!live?.endsAt, 1000);
  const { topbar, pinned, quick, inputs } = ctl.layout;
  const fb = (k: string) => ctl.feedback[k];
  if (!app) return <div class="tb-scrub empty"><EmptyPanel size="inline" icon={null} title="Open an app in Mini to control it here." /></div>;
  const btn = (a: RemoteActionSchema, kind: "pin" | "quick" | "input") => (
    <button type="button" class={`tb-btn act ${kind}`} title={a.description ?? a.title} onClick={() => launch(ctl, app, a.id, { action: a })}>
      <FeedbackIcon state={fb(`act:${a.id}`)} icon={kind === "pin" ? "star" : kind === "input" ? "edit" : a.sideEffect === "destructive" ? "trash" : "zap"} size={13} />
      <span>{a.title}</span>{kind === "input" && <span class="more" aria-label="needs input">…</span>}
    </button>
  );
  return (
    <div class="tb-scrub" role="group" aria-label={`${app.name} actions`} onKeyDown={stripKeys}>
      {live && (
        <span class={`live live-${live.kind}`} style={{ "--tint": live.tint ? `var(--${live.tint === "warn" ? "warn-ink" : live.tint})` : undefined } as never}>
          <button type="button" class="tb-btn live-main" onClick={() => (live.activity ? void ctl.send({ op: "activity_open", key: live.activity.key }, "live") : void focusOnDesktop(ctl, app.id, undefined, ctl.target.source === "relay" ? "relay" : undefined))}>
            <Icon name={live.icon} size={13} /><span>{live.text}</span>
            {live.endsAt && <span class="num">{fmtCountdown(live.endsAt - now)}</span>}
            {typeof live.progress === "number" && <span class="mini-bar"><span style={{ width: `${Math.round(live.progress * 100)}%` }} /></span>}
          </button>
          {live.run && (
            <>
              <button type="button" class="tb-btn sm" onClick={() => void pauseRun(ctl, live.run!)}><FeedbackIcon state={fb(`run:${live.run.id}:pause`)} icon={isPaused(live.run) ? "play" : "pause"} size={12} />{isPaused(live.run) ? "Resume" : "Pause"}</button>
              <button type="button" class="tb-btn sm danger" onClick={() => void stopRun(ctl, live.run!)}><FeedbackIcon state={fb(`run:${live.run.id}:stop`)} icon="stop" size={12} />Stop</button>
            </>
          )}
          {live.activity?.actions?.map((b) => (
            <button type="button" class="tb-btn sm" onClick={() => void ctl.send({ op: "activity_action", key: live.activity!.key, action: b.id }, `actv:${live.activity!.key}:${b.id}`)}>
              <FeedbackIcon state={fb(`actv:${live.activity!.key}:${b.id}`)} />{b.label}
            </button>
          ))}
        </span>
      )}
      {topbar.map(({ topbar: t, action }) => (
        <button type="button" class={`tb-btn act topbar${t.hidden ? " hidden-tb" : ""}`} title={t.shortcut ? `${t.title} (${t.shortcut})` : t.title}
          onClick={() => launch(ctl, app, t.action, { ...(action ? { action } : {}), ...(t.input ? { preset: t.input } : {}), ...(t.confirm ? { confirm: t.confirm } : {}), title: t.title, key: `tb:${t.id}` })}>
          <FeedbackIcon state={fb(`tb:${t.id}`)} icon={t.icon} size={13} /><span>{t.title}</span>
        </button>
      ))}
      {pinned.map((a) => btn(a, "pin"))}
      {quick.map((a) => btn(a, "quick"))}
      {inputs.map((a) => btn(a, "input"))}
      {!live && !topbar.length && !pinned.length && !quick.length && !inputs.length && <span class="muted">{app.name} has no quick actions.</span>}
    </div>
  );
}
