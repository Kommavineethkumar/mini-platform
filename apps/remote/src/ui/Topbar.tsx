// The desktop's top bar, from Remote: live activities (progress, countdowns, buttons), status items, and the
// system switches (Do Not Disturb, Presenting, Agent mode).
import { useRef } from "preact/hooks";
import { Badge, Icon, Segmented, useListMotion } from "@mini/kit";
import type { RemoteLiveActivity, RemoteSnapshot, RemoteStatusItem } from "../protocol";
import { activityClock, clockMoves } from "../model";
import { FeedbackIcon, FeedbackOver, useNow } from "./bits";
import { useCame } from "./motion";
import type { RemoteCtl } from "./state";

const TINT: Record<string, string> = { ok: "var(--ok)", warn: "var(--warn-ink)", danger: "var(--danger)", agent: "var(--agent)", accent: "var(--accent)" };
export const tintColor = (t?: string) => (t ? TINT[t] : undefined);

export function alertCount(s: RemoteSnapshot): number {
  return s.shell.activities.length + s.shell.statusItems.length;
}

export function ActivityRow({ ctl, a, compact }: { ctl: RemoteCtl; a: RemoteLiveActivity; compact?: boolean }) {
  const now = useNow(ctl.visible && clockMoves(a), 1000);
  const fb = (k: string) => ctl.feedback[`actv:${a.key}:${k}`];
  const pct = typeof a.progress === "number" ? Math.max(0, Math.min(1, a.progress)) : null;
  // The compact row's title is the paused time already.
  const clock = compact && a.compact?.text ? null : activityClock(a, now);
  const act = (op: "activity_action" | "activity_open" | "activity_dismiss", action?: string) => {
    ctl.haptic();
    const cmd = op === "activity_action" ? { op, key: a.key, action: action! } : { op, key: a.key };
    void ctl.send(cmd as never, `actv:${a.key}:${action ?? op}`);
  };
  return (
    <div class={`actv${compact ? " compact" : " card"}${a.stale ? " stale" : ""} prio-${a.priority ?? "normal"}`} role="group" aria-label={a.title}>
      <button type="button" class="actv-main" onClick={() => act("activity_open")} title={`Open ${a.appName}`}>
        <span class="actv-ic" style={{ color: tintColor(a.compact?.tint ?? a.tint) }}><Icon name={a.compact?.icon ?? a.icon ?? "zap"} size={14} /></span>
        <span class="actv-text">
          <span class="actv-title">{compact ? a.compact?.text || a.title : a.title}</span>
          {!compact && (a.subtitle || a.appName) && <span class="muted">{a.subtitle ?? a.appName}</span>}
        </span>
        {pct !== null && !compact && clock === null && <span class="num actv-pct" aria-hidden="true">{Math.round(pct * 100)}%</span>}
        {clock !== null && <span class="num actv-cd">{clock}</span>}
        {a.stale && <Badge>Out of date</Badge>}
        {a.proactive && <Badge kind="agent">Proactive</Badge>}
      </button>
      {pct !== null ? <span class="bar" aria-label={`${Math.round(pct * 100)}%`}><span style={{ width: `${pct * 100}%` }} /></span> : a.kind === "progress" ? <span class="bar indet" aria-hidden="true"><span /></span> : null}
      {!compact && a.expanded?.body && <p class="muted actv-body">{a.expanded.body}</p>}
      {!compact && a.expanded?.rows?.length ? <dl class="actv-rows">{a.expanded.rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl> : null}
      <span class="actv-btns">
        {(a.actions ?? []).map((b) => <button type="button" class="tb-btn sm" onClick={() => act("activity_action", b.id)}><FeedbackOver state={fb(b.id)} />{b.label}</button>)}
        {/* A timer's Cancel says it; a cross beside it would look like the same thing and leave the timer running. */}
        {!(a.kind === "timer" && a.actions?.length) && <button type="button" class="tb-btn sm icon" aria-label={`Dismiss ${a.title}`} title="Dismiss" onClick={() => act("activity_dismiss")}><FeedbackIcon state={fb("activity_dismiss")} icon="x" size={12} /></button>}
      </span>
    </div>
  );
}

export function StatusItemRow({ ctl, it }: { ctl: RemoteCtl; it: RemoteStatusItem }) {
  const fb = (k: string) => ctl.feedback[`stat:${it.appId}:${k}`];
  const press = (menuId?: string) => { ctl.haptic(); void ctl.send({ op: "status_act", appId: it.appId, ...(menuId ? { menuId } : {}) }, `stat:${it.appId}:${menuId ?? "click"}`); };
  return (
    <div class="stat-item" role="group" aria-label={`${it.appName} status`}>
      <button type="button" class="tb-btn" title={it.tooltip ?? it.appName} onClick={() => press()}>
        <span style={{ color: tintColor(it.tint) }}><FeedbackIcon state={fb("click")} icon={it.icon} /></span>
        {it.text && <span class="num">{it.text}</span>}
        <span class="muted">{it.appName}</span>
      </button>
      {(it.menu ?? []).map((m) => <button type="button" class="tb-btn sm" onClick={() => press(m.id)}><FeedbackOver state={fb(m.id)} />{m.label}</button>)}
    </div>
  );
}

export function SystemToggles({ ctl, compact }: { ctl: RemoteCtl; compact?: boolean }) {
  const { shell } = ctl.snapshot;
  const toggle = (op: "set_dnd" | "set_presenting", on: boolean) => {
    ctl.haptic();
    ctl.patchSnapshot((s) => ({ ...s, shell: { ...s.shell, ...(op === "set_dnd" ? { dnd: { enabled: on } } : { presenting: on }) } }));
    void ctl.send(op === "set_dnd" ? { op, enabled: on } : { op, presenting: on }, op).then((r) => {
      if (!r.ok) ctl.patchSnapshot((s) => ({ ...s, shell: { ...s.shell, ...(op === "set_dnd" ? { dnd: { enabled: !on } } : { presenting: !on }) } }));
    });
  };
  const mode = (m: "read" | "ask" | "full") => {
    ctl.haptic();
    const prev = shell.agentMode;
    ctl.patchSnapshot((s) => ({ ...s, shell: { ...s.shell, agentMode: m } }));
    void ctl.send({ op: "set_agent_mode", mode: m }, "agent_mode").then((r) => { if (!r.ok) ctl.patchSnapshot((s) => ({ ...s, shell: { ...s.shell, agentMode: prev } })); });
  };
  return (
    <div class={`sys${compact ? " compact" : ""}`} role="group" aria-label="System controls">
      <button type="button" class={`tb-btn${shell.dnd.enabled ? " on" : ""}`} aria-pressed={shell.dnd.enabled} onClick={() => toggle("set_dnd", !shell.dnd.enabled)}>
        <FeedbackIcon state={ctl.feedback.set_dnd} icon="bell" />Do Not Disturb
      </button>
      <button type="button" class={`tb-btn${shell.presenting ? " on" : ""}`} aria-pressed={shell.presenting} onClick={() => toggle("set_presenting", !shell.presenting)}>
        <FeedbackIcon state={ctl.feedback.set_presenting} icon="eyeoff" />Presenting
      </button>
      {!compact && <span class="muted sys-label" aria-hidden="true">What the agent may do</span>}
      <Segmented kind="choice" label="What the agent may do" value={shell.agentMode} onChange={mode}
        items={[{ value: "read", label: "Look only" }, { value: "ask", label: "Ask first" }, { value: "full", label: "Make changes" }]} />
    </div>
  );
}

export function TopbarList({ ctl, compact }: { ctl: RemoteCtl; compact?: boolean }) {
  const { activities, statusItems } = ctl.snapshot.shell;
  const show = ctl.settings.showTopbarActivities;
  // One that is dismissed here leaves, and the others close up. One that starts by itself fades in at its place.
  const box = useRef<HTMLDivElement>(null);
  const keys = show ? [...activities.map((a) => a.key), ...statusItems.map((it) => `status:${it.appId}`)] : [];
  useListMotion(box, keys, { selector: ":scope > :not(.sys)" });
  useCame(box, keys, ":scope > :not(.sys)");
  return (
    <div ref={box} class={`topbar-list${compact ? " compact" : ""}`} data-mini-region="topbar" data-mini-region-label="Top bar and system">
      <SystemToggles ctl={ctl} compact={compact} />
      {show && activities.map((a) => <ActivityRow key={a.key} ctl={ctl} a={a} compact={compact} />)}
      {show && statusItems.map((it) => <StatusItemRow key={it.appId} ctl={ctl} it={it} />)}
    </div>
  );
}
