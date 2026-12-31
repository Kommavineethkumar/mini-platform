// The Control Deck: what the strip shows, with room — Needs you, the focused app's live status (views, sessions, agent
// runs, routines, its widget), all its actions, sending to the desktop, the open views, its options, and the top bar.
import { LiveOutput, canSend } from "./LiveOutput";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Badge, Chip, EmptyPanel, Field, Icon, IconButton, LinkButton, MenuItem, Popover, Toggle, ago, useListMotion, useMakesRoom } from "@mini/kit";
import type { RemoteAppDescriptor, RemoteSettingField } from "../protocol";
import { AGENT_APP_ID, activeRuns, isFeedAction, isObj, runsAtOnce, plural, controllableApps } from "../model";
import { AppGlyph, FeedbackIcon, FeedbackOver, agoWithin, sentence, useHoldFocus } from "./bits";
import { useNoFiles } from "./fileDrop";
import { useAbout, useCame } from "./motion";
import { type Answer, answerOf } from "../answer";
import { PagesSection } from "../pages/PagesSection";
import type { Pages } from "../pages/usePages";
import { NeedsList } from "./Requests";
import { useKept } from "./kept";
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

/** A view's place in plain words: "Pane", "Sidebar", … Unknown places say nothing. */
const SLOT_WORDS: Record<string, string> = { pane: "Pane", "sidebar-panel": "Sidebar", "full-page": "Full page", window: "Window", dock: "Dock" };

/** The views open on the followed shell (this computer, or the other device), without Remote's own. */
function railViews(ctl: RemoteCtl) {
  const relay = ctl.snapshot.relayShell ?? null;
  const inRelayMode = ctl.target.source === "relay" && !!relay;
  return { relay, inRelayMode, views: (inRelayMode ? relay.openViews : ctl.snapshot.shell.openViews).filter((v) => v.appId !== "dev.mini.remote") };
}

/** The follow choices and app chips, then the open views. `chips={false}` (the deck) leaves the chips to the bar's app pill. */
export function AppRail({ ctl, chips = true }: { ctl: RemoteCtl; chips?: boolean }) {
  const { relay, inRelayMode, views } = railViews(ctl);
  const apps = controllableApps(ctl.snapshot);
  const current = ctl.target.app?.id;
  return (
    <div class="rail" data-mini-region="rail" data-mini-region-label="Apps to control">
      {chips && <div class="chips" role="listbox" aria-label="Apps to control">
        {relay ? (
          <>
            <button type="button" role="option" aria-selected={ctl.target.following && ctl.target.source === "host"} class={`chip follow${ctl.target.following && ctl.target.source === "host" ? " on" : ""}`} onClick={() => { ctl.haptic(); ctl.setFollowSource("host"); }}>
              <Icon name="laptop" size={14} />Follow this computer
            </button>
            <button type="button" role="option" aria-selected={ctl.target.following && ctl.target.source === "relay"} class={`chip follow${ctl.target.following && ctl.target.source === "relay" ? " on" : ""}`} onClick={() => { ctl.haptic(); ctl.setFollowSource("relay"); }}>
              <Icon name="globe" size={14} />Follow your other device
            </button>
            <Chip
              pressed={relay.followHostApps}
              title="When on, Mini on your other device opens or switches apps whenever this computer does"
              lead={<FeedbackIcon state={ctl.feedback["relay:follow"]} icon="sync" size={14} />}
              onClick={() => { void ctl.setRelayFollowHostApps(!relay.followHostApps); }}
            >Match this computer's apps</Chip>
          </>
        ) : (
          <button type="button" role="option" aria-selected={ctl.target.following} class={`chip follow${ctl.target.following ? " on" : ""}`} onClick={() => { ctl.haptic(); ctl.focusOn(null); }}>
            <Icon name="cursor" size={14} />Follow active app
          </button>
        )}
        {apps.map((a) => (
          <button key={a.id} type="button" role="option" aria-selected={!ctl.target.following && a.id === current} class={`chip app-chip${a.id === current ? " on" : ""}`} onClick={() => { ctl.haptic(); ctl.focusOn(a.id); }}>
            <AppGlyph app={a} size={14} via={ctl.via} /><span class="chip-name">{a.name}</span>
          </button>
        ))}
      </div>}
      {views.length > 0 && (
        <ul class="views" aria-label={inRelayMode ? "Open in Relay" : "Open in Mini"}>
          {views.map((v) => {
            const app = apps.find((a) => a.id === v.appId);
            const slot = SLOT_WORDS[v.slot];
            const where = v.subtitle ?? [app?.name ?? v.appId, slot].filter(Boolean).join(" · ");
            return (
              <li key={v.id} class={`view-row${v.focused ? " focused" : ""}${v.appId === current ? " current" : ""}`}>
                <button type="button" class="view-pick" onClick={() => ctl.focusOn(v.appId)} aria-label={`Control ${app?.name ?? v.appId}`}>
                  <AppGlyph app={app} size={16} via={ctl.via} />
                  <span class="view-text"><strong>{v.title || app?.name || v.appId}</strong><span class="muted">{where}</span></span>
                </button>
                <button type="button" class="tb-btn sm" onClick={() => void ctl.send({ op: "focus_app", appId: v.appId, viewId: v.viewId, slot: v.slot, ...(inRelayMode ? { target: "relay" as const } : {}) }, `focus:${v.id}`)}>
                  <FeedbackIcon state={ctl.feedback[`focus:${v.id}`]} icon="popout" size={12} />{inRelayMode ? "Show on your other device" : "Show on computer"}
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

const MENU_WIDTH = 220;

export function FocusedApp({ ctl, askOpen: askOpenInit = false }: { ctl: RemoteCtl; askOpen?: boolean }) {
  const app = ctl.target.app;
  const [askOpen, setAskOpen] = useState(askOpenInit);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const head = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  const s = ctl.snapshot;
  // A run that is stopped here leaves, and the ones under it close up. One that starts by itself fades in at its place.
  const going = !app ? [] : [...(app.id === AGENT_APP_ID ? activeRuns(s).map((r) => `run:${r.id}`) : []), ...s.sessions.filter((x) => x.appId === app.id).map((x) => `session:${x.id}`)];
  const about = app?.id ?? "", last = useRef(about);
  useListMotion(box, going, { selector: ".run-row, .sess-row", still: last.current !== about });
  useEffect(() => { last.current = about; }, [about]);
  useCame(box, going, ".run-row, .sess-row", about);
  useAbout(box, about);
  if (!app) return null;
  const relay = s.relayShell ?? null;
  const inRelayMode = ctl.target.source === "relay" && !!relay;
  const views = (inRelayMode ? relay.openViews : s.shell.openViews).filter((v) => v.appId === app.id);
  const sessions = s.sessions.filter((x) => x.appId === app.id);
  const viewCount = views.length > 1 ? `Open in ${views.length} places` : views.length ? "Open" : "Not open";
  const sessionCount = sessions.length ? plural(sessions.filter((x) => x.status === "running").length, "running session") : "";
  // Following the other device changes which views the deck describes, not the desktop's running sessions.
  const viewStatus = inRelayMode ? `${viewCount} on your other device` : viewCount;
  const sessionStatus = inRelayMode && sessionCount ? `${sessionCount} on the host computer` : sessionCount;
  const routines = s.routines.filter((r) => r.appId === app.id);
  const isAgent = app.id === AGENT_APP_ID;
  const runs = isAgent ? activeRuns(s) : [];
  const fb = (k: string) => ctl.feedback[k];
  // One visible button; the rest of the head's choices are in its More menu. Following or staying on this app is the
  // bar's Follow toggle.
  const more: { key: string; icon: string; label: string; onClick: () => void }[] = [
    ...(isAgent ? [{ key: "focus", icon: "popout", label: "Show on computer", onClick: () => void focusOnDesktop(ctl, app.id) }] : []),
    ...(relay ? [{ key: "relay", icon: "globe", label: "Open on your other device", onClick: () => void focusOnDesktop(ctl, app.id, undefined, "relay") }] : []),
    ...(!isAgent ? [{ key: "ask", icon: "agent", label: askOpen ? "Hide the ask box" : "Ask the agent", onClick: () => setAskOpen(!askOpen) }] : []),
  ];
  return (
    <div ref={box} class="focused">
      <div class="focused-head" ref={head}>
        <AppGlyph app={app} size={22} via={ctl.via} />
        <div class="focused-title">
          <strong>{app.name}</strong>
          <span class="muted">{[viewStatus, sessionStatus].filter(Boolean).join(" · ")}</span>
        </div>
        {isAgent ? (
          <button type="button" class="tb-btn sm" onClick={() => void newChat(ctl)}><FeedbackIcon state={fb("agent:new")} icon="plus" size={12} />New chat</button>
        ) : (
          <button type="button" class="tb-btn sm" onClick={() => void focusOnDesktop(ctl, app.id)}><FeedbackIcon state={fb(`focus:${app.id}`)} icon="popout" size={12} />Show on computer</button>
        )}
        {more.length > 0 && (
          <IconButton icon="more" label={`More for ${app.name}`} haspopup="menu" expanded={!!menu} onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setMenu(menu ? null : { x: r.right - MENU_WIDTH, y: r.bottom + 4 });
          }} />
        )}
        {menu && (
          <Popover role="menu" label={`More for ${app.name}`} width={MENU_WIDTH} x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
            {more.map((m) => <MenuItem key={m.key} icon={m.icon} onClick={() => { setMenu(null); m.onClick(); }}>{m.label}</MenuItem>)}
          </Popover>
        )}
      </div>

      {(isAgent || askOpen) && <AskBar ctl={ctl} context={isAgent ? undefined : app}
        onClose={isAgent ? undefined : () => { setAskOpen(false); head.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus(); }} />}

      {runs.length > 0 && (
        <ul class="runs" aria-label="Agent runs">
          {runs.map((r) => {
            const paused = r.paused || r.status === "paused";
            return (
              <li key={r.id} class="run-row">
                <span class={`run-dot ${paused ? "paused" : r.status}`} aria-hidden="true" />
                <span class="run-text"><strong>{r.title || "Agent run"}</strong><span class="muted">{r.steps ? `Step ${r.steps} · ` : ""}{paused ? "Paused" : sentence(r.status)}{r.updatedAt ? ` · ${agoWithin(r.updatedAt)}` : ""}</span></span>
                <button type="button" class="tb-btn sm" onClick={() => void pauseRun(ctl, r)}><FeedbackIcon state={fb(`run:${r.id}:pause`)} icon={paused ? "play" : "pause"} size={12} />{paused ? "Resume" : "Pause"}</button>
                <button type="button" class="tb-btn sm danger" onClick={() => void stopRun(ctl, r)}><FeedbackIcon state={fb(`run:${r.id}:stop`)} icon="stop" size={12} />Stop</button>
              </li>
            );
          })}
        </ul>
      )}
      {sessions.length > 0 && (
        <ul class="sessions" aria-label={inRelayMode ? "Sessions on the host computer" : "Sessions"}>
          {sessions.map((x) => (
            <li key={x.id} class="sess-row">
              <Icon name={x.kind === "pty" || app.id === "dev.mini.terminal" ? "term" : "server"} size={14} />
              <span class="sess-text"><strong>{x.title}</strong><span class="muted">{sentence(x.status)}{x.startedAt ? ` · started ${agoWithin(x.startedAt)}` : ""}</span></span>
            </li>
          ))}
        </ul>
      )}

      {routines.length > 0 && (
        <ul class="routines" aria-label="Routines">
          {routines.map((r) => (
            <li key={`${r.kind}:${r.id}`} class="rout-row">
              <Icon name={r.kind === "schedule" ? "clock" : "server"} size={14} />
              <span class="rout-text"><strong>{r.label}</strong><span class="muted">{r.describe ?? sentence(r.kind)}{r.lastStatus ? ` · last ${r.lastStatus}` : ""}{r.nextAt ? ` · next ${new Date(r.nextAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}</span></span>
              {!r.enabled && <Badge>Off</Badge>}
              <button type="button" class="tb-btn sm" onClick={() => { ctl.haptic(); void ctl.send({ op: "run_routine", appId: r.appId, kind: r.kind, id: r.id }, `rout:${r.id}`); }}>
                <FeedbackIcon state={fb(`rout:${r.id}`)} icon="play" size={12} />Run now
              </button>
            </li>
          ))}
        </ul>
      )}

      {app.widgets.length > 0 && <LiveWidget ctl={ctl} app={app} />}
    </div>
  );
}

/** `onClose`: the box was asked for in More, so it opens with the keyboard in it, and Escape in an empty one puts it away. */
function AskBar({ ctl, context, onClose }: { ctl: RemoteCtl; context?: RemoteAppDescriptor; onClose?: () => void }) {
  const [text, setText] = useKept("ask", "");
  const box = useRef<HTMLInputElement>(null);
  useNoFiles(box, (words) => ctl.say(words, "info"));
  useEffect(() => {
    if (!onClose) return;
    // After the menu it was chosen in has given the keyboard back.
    const t = setTimeout(() => box.current?.focus(), 0);
    return () => clearTimeout(t);
  }, []);
  const sending = useRef(false);
  const submit = async (e: Event) => {
    e.preventDefault();
    const p = text.trim();
    if (!p || sending.current) return;
    sending.current = true;
    const r = await askAgent(ctl, context ? `${p}\n\n(About ${context.name})` : p);
    sending.current = false;
    // What was typed since is the next question.
    if (r.ok) { setText((now) => (now === text ? "" : now)); ctl.say("Sent to the Agent", "ok"); }
  };
  return (
    <form class="ask" onSubmit={(e) => void submit(e)} aria-label="Ask the agent">
      <Icon name="agent" size={14} />
      <input ref={box} type="text" aria-label="Ask the Agent" onKeyDown={(e) => { if (e.key === "Escape" && onClose && !text && !e.isComposing) { e.preventDefault(); onClose(); } }} placeholder={context ? `Ask the Agent about ${context.name}…` : "Ask the Agent…"} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      <button type="submit" class="tb-btn sm ok" disabled={!text.trim()}><FeedbackIcon state={ctl.feedback["agent:ask"]} icon="send" size={12} />Ask</button>
    </form>
  );
}

// ---------------------------------------------------------------- widget

interface WidgetState { status: "loading" | "ok" | "error"; data?: Record<string, any>; error?: string }

function LiveWidget({ ctl, app }: { ctl: RemoteCtl; app: RemoteAppDescriptor }) {
  const w = app.widgets[0];
  const [st, setSt] = useState<WidgetState>({ status: "loading" });
  const [asked, setAsked] = useState(0), askedRef = useRef(0);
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
    void load(asked !== askedRef.current);
    askedRef.current = asked;
    const t = setInterval(() => void load(), Math.max(30, w.refreshSec ?? 60) * 1000);
    return () => { live = false; clearInterval(t); };
  }, [widgetKey, app.id, w.id, w.refreshSec, ctl.source, ctl.visible, asked]);
  return (
    <div class="widget card" aria-label={`${w.title} widget`} aria-busy={st.status === "loading"}>
      <div class="widget-head"><strong>{(st.data?.title as string) || w.title}</strong>{headWords(st.data) && <span class="muted">{headWords(st.data)}</span>}</div>
      {st.status === "loading" && <div class="skel" />}
      {st.status === "error" && <p class="muted">{st.error} <LinkButton onClick={() => { setSt({ status: "loading" }); setAsked((n) => n + 1); }}>Try again</LinkButton></p>}
      {st.status === "ok" && st.data && <WidgetBody ctl={ctl} app={app} d={st.data} />}
    </div>
  );
}

/** Beside a card's name: its figure with the words that belong to it ("25 min to go"), as the desktop's card has it. */
function headWords(d: Record<string, any> | undefined): string {
  const list = d?.kind === "list" || d?.kind === "timeline";
  const figure = list && (typeof d.value === "number" || (typeof d.value === "string" && d.value)) ? String(d.value) : "";
  return [figure, figure && typeof d?.unit === "string" ? d.unit : "", typeof d?.subtitle === "string" ? d.subtitle : ""].filter(Boolean).join(" ");
}

export function WidgetBody({ ctl, app, d }: { ctl: RemoteCtl; app: RemoteAppDescriptor; d: Record<string, any> }) {
  switch (d.kind) {
    case "metric":
      return (
        <div class="w-metric">
          <span class="w-value num">{String(d.value)}{d.unit && <small>{d.unit}</small>}</span>
          {isObj(d.delta) && typeof d.delta.value === "number" && <span class={`w-delta ${(d.delta.good ?? d.delta.value >= 0) ? "good" : "bad"}`}><Icon name={d.delta.value >= 0 ? "up" : "down"} size={12} /><span class="sr-only">{d.delta.value >= 0 ? "Up " : "Down "}</span>{Math.abs(d.delta.value)}</span>}
          {d.caption && <span class="muted">{d.caption}</span>}
        </div>
      );
    case "list":
    case "timeline":
      return (
        <ul class={`w-list${d.kind === "timeline" ? " timeline" : ""}`}>
          {(Array.isArray(d.items) ? d.items : []).slice(0, 8).map((it, i) => (
            <li key={it.id ?? i}>
              {it.icon && <Icon name={it.icon} size={14} />}
              <span class="w-item"><span>{it.title}</span>{it.subtitle && <span class="muted">{it.subtitle}</span>}</span>
              {d.kind === "timeline" && typeof it.time === "number" && <span class="muted num">{ago(it.time)}</span>}
              {it.badge && <Badge>{it.badge}</Badge>}
              {isObj(it.action) && typeof it.action.id === "string" && (
                <button type="button" class="tb-btn sm" onClick={() => launch(ctl, app, it.action.id, { ...(isObj(it.action.input) ? { preset: it.action.input } : {}), title: it.action.label, key: `w:${it.action.id}` })}>
                  <FeedbackOver state={ctl.feedback[`w:${it.action.id}`]} />{it.action.label}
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
        <EmptyPanel size="compact" icon={null} title={d.empty?.text ?? "Nothing to show."}
          action={isObj(d.empty?.action) ? { label: d.empty.action.label, onClick: () => launch(ctl, app, d.empty.action.id, { ...(isObj(d.empty.action.input) ? { preset: d.empty.action.input } : {}), title: d.empty.action.label }) } : undefined} />
      );
  }
}

// ---------------------------------------------------------------- actions

/** A list this long gets a search field over it, and shows its first few until asked for all of them. */
const FIND_FROM = 9;
const FEW = 6;

export function ActionsList({ ctl }: { ctl: RemoteCtl }) {
  const app = ctl.target.app;
  const [query, setQuery] = useState("");
  const [every, setEvery] = useState(false);
  const find = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  useAbout(box, app?.id ?? "");
  // What a reading action gave back, under it, until another is run or it is closed.
  const [answer, setAnswer] = useState<{ id: string; said: Answer } | null>(null);
  // On a phone the keyboard takes the lower half: the search goes to the top as it is used, and stays there however few are found.
  const [finding, setFinding] = useState(false);
  const phone = ctl.via !== "mini";
  useLayoutEffect(() => { if (finding) box.current?.scrollIntoView?.({ block: "start" }); }, [finding]);
  // What was looked for in one app says nothing about the next.
  useEffect(() => { setQuery(""); setEvery(false); setAnswer(null); setFinding(false); }, [app?.id]);
  if (!app) return null;
  // The app's top-bar actions are first in the bar's scrubber, right above, so they are not repeated here.
  const { all } = ctl.layout;
  const feeds = app.actions.filter((a) => isFeedAction(app, a));
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  // What is called by the words comes before what only mentions them in what it does.
  const named = (a: { title: string }) => { const t = a.title.toLowerCase(); return words.every((w) => t.includes(w)) ? (t.startsWith(words[0] ?? "") ? 0 : 1) : 2; };
  const hits = all.filter((a) => { const text = `${a.title} ${a.description ?? ""}`.toLowerCase(); return words.every((w) => text.includes(w)); });
  const found = words.length ? [...hits].sort((a, b) => named(a) - named(b)) : hits;
  const listed = every || words.length || all.length < FIND_FROM ? found : found.slice(0, FEW);
  return (
    <div ref={box} class="actions" data-finding={phone && (finding || query) ? "" : undefined}>
      {all.length >= FIND_FROM &&
        // biome-ignore lint/a11y/noStaticElementInteractions: Escape in the search box inside empties it
        <div ref={find} onFocusIn={() => { if (phone) setFinding(true); }} onFocusOut={() => setFinding(false)} onKeyDown={(e) => { if (e.key === "Escape" && query && !e.isComposing) { e.preventDefault(); e.stopPropagation(); setQuery(""); } }}>
        <Field placeholder={`Search ${plural(all.length, "action")}`} icon="search" value={query} onInput={setQuery} />
      </div>}
      {words.length > 0 && <p class={found.length ? "sr-only" : "act-none"}>
        <span class="muted" role="status">{found.length ? plural(found.length, "action") : "No actions match."}</span>
        {!found.length && <>{" "}<LinkButton onClick={() => { setQuery(""); find.current?.querySelector("input")?.focus(); }}>Clear search</LinkButton></>}
      </p>}
      <p class="sr-only" role="status">{answer ? [...answer.said.lines, ...(answer.said.more ? [`And ${answer.said.more} more`] : [])].join(". ") : ""}</p>
      <ul class="act-list">
        {listed.map((a) => {
          const pinned = ctl.isPinned(app.id, a.id);
          return (
            <li key={a.id} class={`act-row${answer?.id === a.id ? " answered" : ""}`}>
              <span class="act-text"><strong>{a.title}</strong>{a.description && <span class="muted">{a.description}</span>}</span>
              {a.sideEffect === "destructive" && <Badge kind="danger">Can't be undone</Badge>}
              <button type="button" class={`star${pinned ? " on" : ""}`} aria-pressed={pinned} aria-label={`${pinned ? "Unpin" : "Pin"} ${a.title}`} title={pinned ? "Unpin from the bar" : "Pin to the bar"} onClick={() => { ctl.haptic(); ctl.togglePin(app.id, a.id); }}>
                <Icon name="pin" size={14} />
              </button>
              <button type="button" class="tb-btn sm" aria-label={`Run ${a.title}`} title={a.sideEffect === "external" ? "Reaches outside Mini" : undefined} onClick={() => { setAnswer(null); launch(ctl, app, a.id, { action: a, ...(a.sideEffect === "none" ? { onDone: (out) => { const said = answerOf(out); if (said) setAnswer({ id: a.id, said }); } } : {}) }); }}>
                <FeedbackIcon state={ctl.feedback[`act:${a.id}`]} icon={runsAtOnce(a) ? "play" : "edit"} size={12} />{runsAtOnce(a) ? "Run" : "Run…"}
              </button>
              {answer?.id === a.id && <AnswerBox title={a.title} answer={answer.said} onClose={() => setAnswer(null)} />}
            </li>
          );
        })}
        {!all.length && <li class="muted">{app.name} has no actions to run{feeds.length ? " (only widgets)" : ""}.</li>}
      </ul>
      {listed.length < found.length && <button type="button" class="tb-btn sm act-all" onClick={() => setEvery(true)}>Show all {all.length} actions</button>}
    </div>
  );
}

/** What came back, under the action that was run. It is said, and closed by hand: nothing takes it away while it is read. */
function AnswerBox({ title, answer, onClose }: { title: string; answer: Answer; onClose: () => void }) {
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { box.current?.scrollIntoView?.({ block: "nearest" }); }, [answer]);
  const close = () => { const run = box.current?.closest(".act-row")?.querySelector<HTMLElement>(".tb-btn"); onClose(); run?.focus(); };
  return (
    <section ref={box} class="act-answer mini-settle-sm" aria-label={`Answer of ${title}`}>
      {answer.lines.length === 1 ? <p>{answer.lines[0]}</p> : <ul>{answer.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
      {answer.more > 0 && <p class="muted">And {answer.more} more</p>}
      <button type="button" class="tb-btn sm" onClick={close}>Close</button>
    </section>
  );
}

// ---------------------------------------------------------------- options

/** The focused app's options, folded under "App options" until one differs from its default (then it opens by itself). */
export function AppOptions({ ctl }: { ctl: RemoteCtl }) {
  const app = ctl.target.app;
  const changed = !!app && app.settingsSchema.some((f) => app.settingsValues[f.key] !== undefined && app.settingsValues[f.key] !== f.default);
  const [open, setOpen] = useState(changed);
  // Opens when a value differs; never closed for the person.
  useEffect(() => { if (changed) setOpen(true); }, [changed]);
  if (!app?.settingsSchema.length) return null;
  const set = (key: string, value: unknown) => {
    ctl.haptic();
    const prev = app.settingsValues[key];
    const patch = (v: unknown) => ctl.patchSnapshot((s) => ({ ...s, apps: s.apps.map((a) => (a.id === app.id ? { ...a, settingsValues: { ...a.settingsValues, [key]: v } } : a)) }));
    patch(value);
    void ctl.send({ op: "update_app_settings", appId: app.id, patch: { [key]: value } }, `set:${app.id}:${key}`).then((r) => { if (!r.ok) patch(prev); });
  };
  return (
    <details class="set-disc app-options" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>App options</summary>
      <ul class="options">
        {app.settingsSchema.map((f) => <OptionRow key={f.key} ctl={ctl} f={f} value={app.settingsValues[f.key] ?? f.default} onSet={(v) => set(f.key, v)} appId={app.id} />)}
      </ul>
    </details>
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
    const was = Number.isFinite(n) ? String(n) : "";
    // What is no number goes back to what is kept.
    const keepNumber = () => {
      const typed = draft.trim() ? Number(draft.trim().replace(",", ".")) : NaN;
      const next = Number.isFinite(typed) ? clamp(f.type === "integer" ? Math.round(typed) : typed) : n;
      setDraft(String(next));
      if (next !== n) onSet(next);
    };
    control = (
      <span class="stepper">
        <button type="button" aria-label={`Decrease ${f.title}`} onClick={() => onSet(clamp(n - step))}><Icon name="minus" size={14} /></button>
        {/* Typed as well as stepped: thousands of lines are not reached one press at a time. */}
        <input class="num" type="text" inputMode={f.type === "integer" ? "numeric" : "decimal"} aria-label={f.title} value={draft} style={{ width: `${Math.max(3, draft.length + 1)}ch` }}
          onInput={(e) => setDraft(e.currentTarget.value)} onFocus={(e) => e.currentTarget.select()} onBlur={keepNumber}
          onMouseDown={(e) => { if (document.activeElement !== e.currentTarget) { e.preventDefault(); e.currentTarget.focus(); } /* else the press ends the selection, and what is typed lands inside the old number */ }}
          onKeyDown={(e) => { if (e.isComposing) return; if (e.key === "Enter") keepNumber(); else if (e.key === "Escape" && draft !== was) { e.preventDefault(); e.stopPropagation(); setDraft(was); } }} />
        <button type="button" aria-label={`Increase ${f.title}`} onClick={() => onSet(clamp(n + step))}><Icon name="plus" size={14} /></button>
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

const NEEDS_SEC = ":scope > .deck-sec:has(> .sec-head > #needs-h)";

/** `top`: what was sent to the phone (SentToPhone), above the rest. */
export function Deck({ ctl, top, pages }: { ctl: RemoteCtl; top?: ComponentChildren; pages?: Pages }) {
  const app = ctl.target.app;
  const needs = ctl.snapshot.requests.length;
  // The bar's app pill picks the app, so the deck shows only the open views, and only when there are some.
  const hasViews = railViews(ctl).views.length > 0;
  const deck = useRef<HTMLDivElement>(null);
  useHoldFocus(deck);
  // "Needs you" stands over everything: when the last one is answered here the page comes up into its room, and when the first one
  // comes by itself it fades in.
  useMakesRoom(deck, needs > 0 ? "needs" : "", NEEDS_SEC);
  useCame(deck, needs > 0 ? ["needs"] : [], NEEDS_SEC);
  return (
    <div class="deck" ref={deck}>
      {top}
      {needs > 0 && <Section id="needs" title="Needs you" icon="bell" right={<Badge kind="warn">{needs}</Badge>}><NeedsList ctl={ctl} /></Section>}
      {pages && <PagesSection ctl={ctl} pages={pages} />}
      {/* Its own head names the app, so the section has no title that says it again. */}
      {app && <section class="deck-sec" aria-label={app.name}><FocusedApp ctl={ctl} /></section>}
      {app && <Section id="actions" title="Actions" icon="zap"><ActionsList ctl={ctl} /></Section>}
      {canSend(ctl) && <LiveOutput ctl={ctl} />}
      {hasViews && <Section id="apps" title="Apps" icon="grid"><AppRail ctl={ctl} chips={false} /></Section>}
      {app && app.settingsSchema.length > 0 && <section class="deck-sec"><AppOptions ctl={ctl} /></section>}
      <Section id="topbar" title="Top bar and system" icon="bell"><TopbarList ctl={ctl} /></Section>
    </div>
  );
}
