// The Control Deck: what the strip shows, with room — app switcher and open views, Needs You, the focused app's live
// status (views, sessions, agent runs, routines, its widget), all its actions, its options, and the top bar.
import { LiveOutput } from "./LiveOutput";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Badge, Icon, Toggle, ago } from "@mini/kit";
import type { RemoteAppDescriptor, RemoteSettingField } from "../protocol";
import { AGENT_APP_ID, activeRuns, isFeedAction, isObj, isZeroInput, plural } from "../model";
import { AppGlyph, FeedbackIcon } from "./bits";
import { NeedsList } from "./Requests";
import type { RemoteCtl } from "./state";
import { TopbarList } from "./Topbar";
import { askAgent, focusOnDesktop, launch, newChat, pauseRun, stopRun } from "./TouchBar";

export function Section({ title, icon, right, children, id }: { title: string; icon: string; right?: ComponentChildren; children?: ComponentChildren; id?: string }) {
  return (
    <section class="deck-sec" aria-labelledby={id ? `${id}-h` : undefined}>
      <header class="sec-head"><Icon name={icon} size={14} /><h2 id={id ? `${id}-h` : undefined}>{title}</h2><span class="sec-right">{right}</span></header>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------- app rail

export function AppRail({ ctl }: { ctl: RemoteCtl }) {
  const relay = ctl.snapshot.relayShell ?? null;
  const inRelayMode = ctl.target.source === "relay" && !!relay;
  const views = (inRelayMode ? relay.openViews : ctl.snapshot.shell.openViews).filter((v) => v.appId !== "dev.mini.remote");
  const apps = ctl.snapshot.apps.filter((a) => a.id !== "dev.mini.remote");
  const current = ctl.target.app?.id;
  return (
    <div class="rail">
      <div class="chips" role="listbox" aria-label="Apps to control">
        {relay ? (
          <>
            <button type="button" role="option" aria-selected={ctl.target.following && ctl.target.source === "host"} class={`chip follow${ctl.target.following && ctl.target.source === "host" ? " on" : ""}`} onClick={() => { ctl.haptic(); ctl.setFollowSource("host"); }}>
              <Icon name="laptop" size={14} />Follow Host
            </button>
            <button type="button" role="option" aria-selected={ctl.target.following && ctl.target.source === "relay"} class={`chip follow${ctl.target.following && ctl.target.source === "relay" ? " on" : ""}`} onClick={() => { ctl.haptic(); ctl.setFollowSource("relay"); }}>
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
          <button type="button" role="option" aria-selected={ctl.target.following} class={`chip follow${ctl.target.following ? " on" : ""}`} onClick={() => { ctl.haptic(); ctl.focusOn(null); }}>
            <Icon name="cursor" size={14} />Follow Active
          </button>
        )}
        {apps.map((a) => (
          <button key={a.id} type="button" role="option" aria-selected={!ctl.target.following && a.id === current} class={`chip app-chip${a.id === current ? " on" : ""}`} onClick={() => { ctl.haptic(); ctl.focusOn(a.id); }}>
            <AppGlyph app={a} size={14} via={ctl.via} />{a.name}
          </button>
        ))}
      </div>
      {views.length > 0 && (
        <ul class="views" aria-label={inRelayMode ? "Open in Relay" : "Open in Mini"}>
          {views.map((v) => {
            const app = apps.find((a) => a.id === v.appId);
            return (
              <li key={v.id} class={`view-row${v.focused ? " focused" : ""}${v.appId === current ? " current" : ""}`}>
                <button type="button" class="view-pick" onClick={() => ctl.focusOn(v.appId)} aria-label={`Control ${app?.name ?? v.appId}`}>
                  <AppGlyph app={app} size={16} via={ctl.via} />
                  <span class="view-text"><strong>{v.title || app?.name || v.appId}</strong><span class="muted">{v.subtitle ?? `${app?.name ?? v.appId} · ${v.slot}`}</span></span>
                </button>
                <button type="button" class="tb-btn sm" onClick={() => void ctl.send({ op: "focus_app", appId: v.appId, viewId: v.viewId, slot: v.slot, ...(inRelayMode ? { target: "relay" as const } : {}) }, `focus:${v.id}`)}>
                  <FeedbackIcon state={ctl.feedback[`focus:${v.id}`]} icon="popout" size={12} />{inRelayMode ? "Focus in Relay" : "Focus on Desktop"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- focused app

export function FocusedApp({ ctl, askOpen: askOpenInit = false }: { ctl: RemoteCtl; askOpen?: boolean }) {
  const app = ctl.target.app;
  const [askOpen, setAskOpen] = useState(askOpenInit);
  if (!app) return <p class="muted empty-line">No app to control yet. Open one in Mini.</p>;
  const s = ctl.snapshot;
  const relay = s.relayShell ?? null;
  const inRelayMode = ctl.target.source === "relay" && !!relay;
  const views = (inRelayMode ? relay.openViews : s.shell.openViews).filter((v) => v.appId === app.id);
  const sessions = s.sessions.filter((x) => x.appId === app.id);
  const routines = s.routines.filter((r) => r.appId === app.id);
  const isAgent = app.id === AGENT_APP_ID;
  const runs = isAgent ? activeRuns(s) : [];
  const fb = (k: string) => ctl.feedback[k];
  const autoBadge = relay ? (ctl.target.source === "relay" ? "Auto · Relay" : "Auto · Host") : "Auto";
  return (
    <div class="focused">
      <div class="focused-head">
        <AppGlyph app={app} size={22} via={ctl.via} />
        <div class="focused-title">
          <strong>{app.name}</strong>
          <span class="muted">{[views.length ? plural(views.length, "open view") : "Not open", sessions.length ? plural(sessions.filter((x) => x.status === "running").length, "running session") : ""].filter(Boolean).join(" · ")}</span>
        </div>
        {ctl.target.following ? <Badge kind="ok">{autoBadge}</Badge> : (
          <button type="button" class="tb-btn sm" onClick={() => ctl.focusOn(null)} title="Follow the active app again"><Icon name="pin" size={12} />Pinned · Unpin</button>
        )}
        {ctl.target.following && <button type="button" class="tb-btn sm" onClick={() => ctl.focusOn(app.id)} title="Keep Remote on this app"><Icon name="pin" size={12} />Pin</button>}
        <button type="button" class="tb-btn sm" onClick={() => void focusOnDesktop(ctl, app.id)}><FeedbackIcon state={fb(`focus:${app.id}`)} icon="popout" size={12} />Focus on Desktop</button>
        {relay && <button type="button" class="tb-btn sm" onClick={() => void focusOnDesktop(ctl, app.id, undefined, "relay")}><FeedbackIcon state={fb(`focus:relay:${app.id}`)} icon="globe" size={12} />Open in Relay</button>}
        {!isAgent && <button type="button" class={`tb-btn sm${askOpen ? " on" : ""}`} aria-pressed={askOpen} onClick={() => setAskOpen(!askOpen)}><Icon name="agent" size={12} />Ask Agent</button>}
      </div>

      {(isAgent || askOpen) && <AskBar ctl={ctl} context={isAgent ? undefined : app} />}

      {runs.length > 0 && (
        <ul class="runs" aria-label="Agent runs">
          {runs.map((r) => {
            const paused = r.paused || r.status === "paused";
            return (
              <li key={r.id} class="run-row">
                <span class={`run-dot ${paused ? "paused" : r.status}`} aria-hidden="true" />
                <span class="run-text"><strong>{r.title || "Agent run"}</strong><span class="muted">{r.steps ? `Step ${r.steps} · ` : ""}{paused ? "Paused" : r.status}{r.updatedAt ? ` · ${ago(r.updatedAt)}` : ""}</span></span>
                <button type="button" class="tb-btn sm" onClick={() => void pauseRun(ctl, r)}><FeedbackIcon state={fb(`run:${r.id}:pause`)} icon={paused ? "play" : "pause"} size={12} />{paused ? "Resume" : "Pause"}</button>
                <button type="button" class="tb-btn sm danger" onClick={() => void stopRun(ctl, r)}><FeedbackIcon state={fb(`run:${r.id}:stop`)} icon="stop" size={12} />Stop</button>
              </li>
            );
          })}
        </ul>
      )}
      {isAgent && <div class="row-btns"><button type="button" class="tb-btn sm" onClick={() => void newChat(ctl)}><FeedbackIcon state={fb("agent:new")} icon="plus" size={12} />New Chat</button></div>}

      {sessions.length > 0 && (
        <ul class="sessions" aria-label="Sessions">
          {sessions.map((x) => (
            <li key={x.id} class="sess-row">
              <Icon name={x.kind === "pty" || app.id === "dev.mini.terminal" ? "term" : "server"} size={14} />
              <span class="sess-text"><strong>{x.title}</strong><span class="muted">{x.status}{x.startedAt ? ` · started ${ago(x.startedAt)}` : ""}</span></span>
              <Badge kind={x.status === "running" ? "ok" : "neutral"}>{x.status}</Badge>
            </li>
          ))}
        </ul>
      )}

      {routines.length > 0 && (
        <ul class="routines" aria-label="Routines">
          {routines.map((r) => (
            <li key={`${r.kind}:${r.id}`} class="rout-row">
              <Icon name={r.kind === "schedule" ? "clock" : "server"} size={14} />
              <span class="rout-text"><strong>{r.label}</strong><span class="muted">{r.describe ?? r.kind}{r.lastStatus ? ` · last ${r.lastStatus}` : ""}{r.nextAt ? ` · next ${new Date(r.nextAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}</span></span>
              {!r.enabled && <Badge>Off</Badge>}
              <button type="button" class="tb-btn sm" onClick={() => { ctl.haptic(); void ctl.send({ op: "run_routine", appId: r.appId, kind: r.kind, id: r.id }, `rout:${r.id}`); }}>
                <FeedbackIcon state={fb(`rout:${r.id}`)} icon="play" size={12} />Run Now
              </button>
            </li>
          ))}
        </ul>
      )}

      {app.widgets.length > 0 && <LiveWidget ctl={ctl} app={app} />}
    </div>
  );
}

function AskBar({ ctl, context }: { ctl: RemoteCtl; context?: RemoteAppDescriptor }) {
  const [text, setText] = useState("");
  const submit = async (e: Event) => {
    e.preventDefault();
    const p = text.trim();
    if (!p) return;
    const r = await askAgent(ctl, context ? `${p}\n\n(About ${context.name})` : p);
    if (r.ok) { setText(""); ctl.say("Sent to the Agent", "ok"); }
  };
  return (
    <form class="ask" onSubmit={(e) => void submit(e)} aria-label="Quick Ask Agent">
      <Icon name="agent" size={14} />
      <input type="text" aria-label="Ask the Agent" placeholder={context ? `Ask the Agent about ${context.name}…` : "Ask the Agent…"} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      <button type="submit" class="tb-btn sm ok" disabled={!text.trim()}><FeedbackIcon state={ctl.feedback["agent:ask"]} icon="send" size={12} />Ask</button>
    </form>
  );
}

// ---------------------------------------------------------------- widget

interface WidgetState { status: "loading" | "ok" | "error"; data?: Record<string, any>; error?: string }

function LiveWidget({ ctl, app }: { ctl: RemoteCtl; app: RemoteAppDescriptor }) {
  const w = app.widgets[0]!;
  const [st, setSt] = useState<WidgetState>({ status: "loading" });
  const widgetKey = `${app.id}:${w.id}`;
  const keyRef = useRef(widgetKey);
  useEffect(() => {
    if (keyRef.current !== widgetKey) {
      keyRef.current = widgetKey;
      setSt({ status: "loading" });
    }
    if (!ctl.visible) return;
    let live = true;
    const load = async (force = false) => {
      const r = await ctl.source.send({ op: "read_widget", appId: app.id, widgetId: w.id, ...(force ? { force } : {}) });
      if (!live) return;
      const data = r.widget?.data ?? (r.ok ? r.output : undefined);
      if (r.ok && isObj(data)) setSt({ status: "ok", data });
      else setSt({ status: "error", error: r.widget?.error ?? r.error?.message ?? "Could not read this widget." });
    };
    void load();
    const t = setInterval(() => void load(), Math.max(30, w.refreshSec ?? 60) * 1000);
    return () => { live = false; clearInterval(t); };
  }, [widgetKey, app.id, w.id, w.refreshSec, ctl.source, ctl.visible]);
  return (
    <div class="widget card" aria-label={`${w.title} widget`} aria-busy={st.status === "loading"}>
      <div class="widget-head"><strong>{(st.data?.title as string) || w.title}</strong>{st.data?.subtitle && <span class="muted">{st.data.subtitle}</span>}</div>
      {st.status === "loading" && <div class="skel" />}
      {st.status === "error" && <p class="muted">{st.error}</p>}
      {st.status === "ok" && st.data && <WidgetBody ctl={ctl} app={app} d={st.data} />}
    </div>
  );
}

export function WidgetBody({ ctl, app, d }: { ctl: RemoteCtl; app: RemoteAppDescriptor; d: Record<string, any> }) {
  switch (d.kind) {
    case "metric":
      return (
        <div class="w-metric">
          <span class="w-value num">{String(d.value)}{d.unit && <small>{d.unit}</small>}</span>
          {isObj(d.delta) && typeof d.delta.value === "number" && <span class={`w-delta ${(d.delta.good ?? d.delta.value >= 0) ? "good" : "bad"}`}>{d.delta.value >= 0 ? "▲" : "▼"} {Math.abs(d.delta.value)}</span>}
          {d.caption && <span class="muted">{d.caption}</span>}
        </div>
      );
    case "list":
    case "timeline":
      return (
        <ul class={`w-list${d.kind === "timeline" ? " timeline" : ""}`}>
          {(Array.isArray(d.items) ? d.items : []).slice(0, 8).map((it, i) => (
            <li key={it.id ?? i}>
              {it.icon && <Icon name={it.icon} size={13} />}
              <span class="w-item"><span>{it.title}</span>{it.subtitle && <span class="muted">{it.subtitle}</span>}</span>
              {d.kind === "timeline" && typeof it.time === "number" && <span class="muted num">{ago(it.time)}</span>}
              {it.badge && <Badge>{it.badge}</Badge>}
              {isObj(it.action) && typeof it.action.id === "string" && (
                <button type="button" class="tb-btn sm" onClick={() => launch(ctl, app, it.action.id, { ...(isObj(it.action.input) ? { preset: it.action.input } : {}), title: it.action.label, key: `w:${it.action.id}` })}>
                  <FeedbackIcon state={ctl.feedback[`w:${it.action.id}`]} />{it.action.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      );
    case "progress": {
      const p = isObj(d.progress) ? d.progress : { value: 0, max: 1 };
      const pct = p.max ? Math.max(0, Math.min(1, Number(p.value) / Number(p.max))) : 0;
      return <div class="w-progress"><span class="bar"><span style={{ width: `${pct * 100}%` }} /></span><span class="muted">{p.label ?? `${p.value} of ${p.max}`}</span></div>;
    }
    case "table":
      return (
        <table class="w-table">
          <thead><tr>{(d.columns ?? []).map((c: string, i: number) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>{((d.rows ?? []) as unknown[][]).slice(0, 8).map((r, ri) =><tr key={ri}>{r.map((c, ci) => <td key={ci}>{String(c)}</td>)}</tr>)}</tbody>
        </table>
      );
    case "markdown":
      return <div class="w-md">{String(d.markdown ?? "").split(/\n{2,}/).slice(0, 6).map((p, i) => <p key={i}>{p.replace(/[*_`#>]/g, "")}</p>)}</div>;
    case "chart": {
      const pts: number[] = (Array.isArray(d.series?.[0]?.points) ? d.series[0].points : []).map((p: any) => Number(p?.[1]) || 0);
      const max = Math.max(1, ...pts);
      return <div class="w-chart" aria-label={d.series?.[0]?.name ?? "Chart"}>{pts.slice(-24).map((v, i) => <span key={i} style={{ height: `${(v / max) * 100}%` }} />)}</div>;
    }
    case "empty":
    default:
      return (
        <div class="w-empty">
          <span class="muted">{d.empty?.text ?? "Nothing to show."}</span>
          {isObj(d.empty?.action) && <button type="button" class="tb-btn sm" onClick={() => launch(ctl, app, d.empty.action.id, { ...(isObj(d.empty.action.input) ? { preset: d.empty.action.input } : {}), title: d.empty.action.label })}>{d.empty.action.label}</button>}
        </div>
      );
  }
}

// ---------------------------------------------------------------- actions

export function ActionsList({ ctl }: { ctl: RemoteCtl }) {
  const app = ctl.target.app;
  if (!app) return null;
  const { topbar, all } = ctl.layout;
  const feeds = app.actions.filter((a) => isFeedAction(app, a));
  return (
    <div class="actions">
      {topbar.length > 0 && (
        <div class="chips" aria-label="Top-bar actions">
          {topbar.map(({ topbar: t, action }) => (
            <button key={t.id} type="button" class="chip" onClick={() => launch(ctl, app, t.action, { ...(action ? { action } : {}), ...(t.input ? { preset: t.input } : {}), ...(t.confirm ? { confirm: t.confirm } : {}), title: t.title, key: `tb:${t.id}` })}>
              <FeedbackIcon state={ctl.feedback[`tb:${t.id}`]} icon={t.icon} size={13} />{t.title}
            </button>
          ))}
        </div>
      )}
      <ul class="act-list">
        {all.map((a) => {
          const pinned = ctl.isPinned(app.id, a.id);
          return (
            <li key={a.id} class="act-row">
              <button type="button" class={`star${pinned ? " on" : ""}`} aria-pressed={pinned} aria-label={`${pinned ? "Unpin" : "Pin"} ${a.title}`} title={pinned ? "Unpin from the Touch Bar" : "Pin to the Touch Bar"} onClick={() => { ctl.haptic(); ctl.togglePin(app.id, a.id); }}>
                <Icon name="star" size={13} />
              </button>
              <span class="act-text"><strong>{a.title}</strong><span class="muted">{a.description ?? a.id}</span></span>
              {a.sideEffect !== "none" && a.sideEffect !== "local" && <Badge kind={a.sideEffect === "destructive" ? "danger" : "warn"}>{a.sideEffect}</Badge>}
              <button type="button" class="tb-btn sm" aria-label={`Run ${a.title}`} onClick={() => launch(ctl, app, a.id, { action: a })}>
                <FeedbackIcon state={ctl.feedback[`act:${a.id}`]} icon={isZeroInput(a) ? "play" : "edit"} size={12} />{isZeroInput(a) ? "Run" : "Run…"}
              </button>
            </li>
          );
        })}
        {!all.length && <li class="muted">{app.name} has no actions to run{feeds.length ? " (only widgets)" : ""}.</li>}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- options

export function AppOptions({ ctl }: { ctl: RemoteCtl }) {
  const app = ctl.target.app;
  if (!app || !app.settingsSchema.length) return null;
  const set = (key: string, value: unknown) => {
    ctl.haptic();
    const prev = app.settingsValues[key];
    const patch = (v: unknown) => ctl.patchSnapshot((s) => ({ ...s, apps: s.apps.map((a) => (a.id === app.id ? { ...a, settingsValues: { ...a.settingsValues, [key]: v } } : a)) }));
    patch(value);
    void ctl.send({ op: "update_app_settings", appId: app.id, patch: { [key]: value } }, `set:${app.id}:${key}`).then((r) => { if (!r.ok) patch(prev); });
  };
  return (
    <ul class="options">
      {app.settingsSchema.map((f) => <OptionRow key={f.key} ctl={ctl} f={f} value={app.settingsValues[f.key] ?? f.default} onSet={(v) => set(f.key, v)} appId={app.id} />)}
    </ul>
  );
}

function OptionRow({ ctl, f, value, onSet, appId }: { ctl: RemoteCtl; f: RemoteSettingField; value: unknown; onSet: (v: unknown) => void; appId: string }) {
  const [draft, setDraft] = useState(value === undefined || value === null ? "" : String(value));
  useEffect(() => setDraft(value === undefined || value === null ? "" : String(value)), [value]);
  let control: ComponentChildren;
  if (f.type === "boolean") control = <Toggle on={value === true} onChange={onSet} label={f.title} />;
  else if (f.type === "enum") control = <select aria-label={f.title} value={String(value ?? "")} onChange={(e) => onSet(e.currentTarget.value)}>{(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</select>;
  else if (f.type === "number" || f.type === "integer") {
    const n = typeof value === "number" ? value : Number(value ?? 0);
    const step = f.type === "integer" || Number.isInteger(n) ? 1 : 0.5;
    const clamp = (x: number) => Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, x));
    control = (
      <span class="stepper">
        <button type="button" aria-label={`Decrease ${f.title}`} onClick={() => onSet(clamp(n - step))}>−</button>
        <span class="num">{Number.isFinite(n) ? n : "—"}</span>
        <button type="button" aria-label={`Increase ${f.title}`} onClick={() => onSet(clamp(n + step))}>+</button>
      </span>
    );
  } else {
    control = <input type="text" aria-label={f.title} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} onBlur={() => draft !== String(value ?? "") && onSet(draft)} onKeyDown={(e) => { if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur(); }} />;
  }
  return (
    <li class="opt-row">
      <span class="opt-text"><strong>{f.title}</strong>{f.description && <span class="muted">{f.description}</span>}</span>
      <FeedbackIcon state={ctl.feedback[`set:${appId}:${f.key}`]} size={12} />
      {control}
    </li>
  );
}

// ---------------------------------------------------------------- the deck

export function Deck({ ctl }: { ctl: RemoteCtl }) {
  const app = ctl.target.app;
  const needs = ctl.snapshot.requests.length;
  return (
    <div class="deck">
      {needs > 0 && <Section id="needs" title="Needs You" icon="bell" right={<Badge kind="warn">{needs}</Badge>}><NeedsList ctl={ctl} /></Section>}
      <Section id="apps" title="Apps" icon="grid"><AppRail ctl={ctl} />
      <LiveOutput ctl={ctl} /></Section>
      <Section id="focused" title={app ? app.name : "Focused app"} icon="cursor"><FocusedApp ctl={ctl} /></Section>
      {app && <Section id="actions" title="Quick Actions" icon="zap" right={<span class="muted">Star to pin to the Touch Bar</span>}><ActionsList ctl={ctl} /></Section>}
      {app && app.settingsSchema.length > 0 && <Section id="options" title="App Options" icon="gear"><AppOptions ctl={ctl} /></Section>}
      <Section id="topbar" title="Top Bar & System" icon="bell"><TopbarList ctl={ctl} /></Section>
    </div>
  );
}
