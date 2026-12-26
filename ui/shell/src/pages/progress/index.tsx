// "In progress": every live activity in one place, most pressing first, with its own buttons, and what ended lately. The entries, their
// order and what a press does are the same as in the top band (state/islandActivities.ts, state/inProgress.ts); agents' runs come from
// the sidebar's rows, as in the menu bar. Not the activity log, which is what was done and by whom (pages/activity).
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Button, Dialog, Empty, Icon, IconButton, MenuItem, MenuSep, PageHead, Popover, ProgressLine, Toggle, useMakesRoom } from "@mini/kit";
import { KIND_ICON } from "@mini/sdk/activities";
import { api } from "../../api/client";
import { sidebarCommand } from "../../frame/sidebar/commands";
import { routeEnv } from "../../frame/voice/routeEnv";
import { audienceContext } from "../../state/audience";
import { workFrom } from "../../state/glanceRows";
import type { GlanceWork } from "../../state/glanceModel";
import { shields } from "../../state/glanceSafe";
import { glanceAudience } from "../../state/glanceSafeStore";
import { mayShow, pinnedKeys, pressing, shownLegacy, shownState } from "../../state/inProgress";
import { activityNow, activityState, buildPresented, catchUp, endedLately, routeAct, shellActivities, showClosed, startOf, type ShownEntry } from "../../state/islandActivities";
import type { EndedEntry } from "../../state/islandKept";
import { forGlance, nameOf } from "../../state/islandPresented";
import { setKept } from "../../state/nowPrefs";
import { setAppAlerts } from "../../state/proactive";
import { canStartTimers, startTimer } from "../../state/reminderTimers";
import { entries } from "../../state/sidebar";
import { keyOf } from "../../state/sidebarModel";
import { appById, apps, eventTaps, islandEntries, livePending } from "../../state/store";
import { plural } from "../common/format";
import { useAction, useNow, useRowMotion } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { AppIcon, Body, Page } from "../common/ui";
import { LongList } from "../settings/LongList";
import { cardsOf, figure, footOf, holdOrder, howEnded, layoutOf, percent, pinOfRun, ringLeft, stepNow, summary, ticks, whenEnded } from "./model";
import "./progress.css";

const act = (op: string, key: string, action?: string) => routeAct(routeEnv, op, key, action, activityState.peek(), islandEntries.peek(), audienceContext.peek());
const ENDED_FIRST = 6;

export function ProgressPage(props: PageProps) {
  // What ended is the host's list: read when the page opens, and again a moment after something ends.
  useEffect(() => {
    let soon: ReturnType<typeof setTimeout> | undefined;
    const read = () => void catchUp(api.liveActivities);
    const tap = (ev: { type: string; op?: unknown }) => {
      if (ev.type !== "island.activity" || ev.op !== "end") return;
      clearTimeout(soon);
      soon = setTimeout(read, 250);
    };
    read();
    eventTaps.add(tap as never);
    return () => { eventTaps.delete(tap as never); clearTimeout(soon); };
  }, []);
  // One that is given up on goes from the list by itself (`sweepNow`), without an event: the host has listed it by then.
  const up = Object.keys(activityState.value.items).length, was = useRef(up);
  useEffect(() => { if (up < was.current) void catchUp(api.liveActivities); was.current = up; }, [up]);

  // Whoever else may be looking gets the app and how far it is, never what it is (as in "Right now").
  const covered = shields(glanceAudience.value) || !!audienceContext.value.presenting;
  const pinned = pinnedKeys.value, ended = endedLately.value;
  const live = forGlance(pressing(buildPresented(shownState.value, shownLegacy.value, nameOf, activityNow.value, audienceContext.value), pinned), covered)
    // Its last words are in "Ended lately" by now: once is enough.
    .filter((a) => !(a.endedAt && ended.some((e) => e.key === a.key && Math.abs(e.endedAt - (a.endedAt ?? 0)) < 5_000)));
  const rows = entries.value.filter((e) => appById.value.get(e.appId)?.enabled);
  // A run that waits for an answer shows in any case, as a request does.
  const runs = workFrom(rows, nameOf).filter((w) => w.waiting || mayShow(w.appId)).map((w) => (covered ? { ...w, title: w.appName, line: w.waiting ? w.line : "Working…" } : w));
  // While the pointer or the keyboard is on the cards they keep their places; a pin is the person's own move.
  const [held, setHeld] = useState(false);
  const order = useRef<{ keys: string[]; pins: string }>({ keys: [], pins: "" }), pins = [...pinned].join(" ");
  const sorted = cardsOf(live, runs, pinned), cards = held && order.current.pins === pins ? holdOrder(sorted, order.current.keys) : sorted;
  order.current = { keys: cards.map((c) => c.key), pins };
  // The clock runs only while something on the page moves with it; a line like "5 min ago" needs no more than twice a minute.
  useNow(live.some(ticks) ? 1_000 : 30_000, cards.length > 0 || ended.length > 0);
  const now = Date.now();

  const [choosing, setChoosing] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  useRowMotion(grid, cards.map((c) => c.key), { selector: ":scope > [data-card]" });
  const waiting = livePending.value.length;
  const hidden = Object.keys(activityState.value.dismissed).filter((k) => !shellActivities.has(k.slice(0, k.indexOf("/"))) && startOf(k) !== undefined && mayShow(k.slice(0, k.indexOf("/")))).length;
  /** The card that was pressed is gone: the keyboard stays in the list. */
  const focusList = () => requestAnimationFrame(() => { if (document.activeElement === document.body || !document.activeElement) grid.current?.focus(); });

  const hide = (a: ShownEntry) => {
    const own = shellActivities.has(a.appId) || !!a.legacy;
    act("dismiss", a.key);
    focusList();
    if (!own) props.toast("Hidden until it starts again", { label: "Undo", run: () => void showClosed(api.liveActivities, a.key) });
  };
  const turnOff = (appId: string, name: string) => {
    void setAppAlerts(appId, { live: false });
    focusList();
    props.toast(`${name} no longer shows live activities`, { label: "Undo", run: () => void setAppAlerts(appId, { live: true }) });
  };

  return (
    <Page>
      <Body max={880} gap={20}>
        <PageHead icon="layers" title="In progress" sub={<span role="status">{summary(cards)}</span>}
          right={<Button size="sm" icon="sliders" onClick={() => setChoosing(true)}>Choose apps</Button>} />
        {waiting > 0 && (
          <div class="prg-waits">
            <span class="prg-waits-mark" aria-hidden="true"><Icon name="bell" size={15} /></span>
            <span class="tx">{waiting === 1 ? "1 request waits for your answer" : `${waiting} requests wait for your answer`}</span>
            <Button size="sm" kind="primary" onClick={() => props.navigate("requests")}>Review</Button>
          </div>
        )}
        {cards.length === 0 && (
          <Empty level={2} icon="clock" title="Nothing is going on right now" sub="Downloads, timers, recipes and agents at work show up here while they run."
            action={canStartTimers.value ? /* biome-ignore lint/a11y/useSemanticElements: a row of buttons, not a set of form fields */ <div class="prg-starts" role="group" aria-label="Start a timer">
              {[5, 10, 25].map((m) => <Button key={m} icon="clock" onClick={() => void startTimer(m)}>{m} min timer</Button>)}
            </div> : undefined} />
        )}
        {/* biome-ignore lint/a11y/useSemanticElements: a grid of articles, focusable as a whole */}
        <div ref={grid} class="prg-grid" tabIndex={-1} aria-label="In progress" role="list" hidden={cards.length === 0}
          onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(!!grid.current?.contains(document.activeElement) && document.activeElement !== grid.current)}
          onFocusIn={(e) => { if (e.target !== grid.current) setHeld(true); }} onFocusOut={(e) => { if (!grid.current?.contains(e.relatedTarget as Node | null) && !grid.current?.matches(":hover")) setHeld(false); }}>
          {cards.map((c, i) => (c.run
            ? <RunCard key={c.key} run={c.run} lead={i === 0} pinned={c.pinned} />
            : <EntryCard key={c.key} a={c.entry} now={now} lead={i === 0} pinned={c.pinned} covered={covered} onHide={() => hide(c.entry)} onTurnOff={() => turnOff(c.entry.appId, c.entry.appName ?? nameOf(c.entry.appId))} />))}
        </div>
        {hidden > 0 && <div class="prg-hidden"><span class="muted">{hidden} hidden</span><Button size="sm" kind="ghost" onClick={() => void showClosed(api.liveActivities)}>Show {hidden === 1 ? "it" : "them"}</Button></div>}
        <Ended list={ended.filter((e) => mayShow(e.appId))} now={now} covered={covered} props={props} />
      </Body>
      {choosing && <ChooseApps onClose={() => setChoosing(false)} onMore={() => { setChoosing(false); props.navigate("settings", { section: "notifications" }); }} />}
    </Page>
  );
}

const TONE: Record<string, string> = { ok: "var(--ok-ink)", warn: "var(--warn-ink)", danger: "var(--danger-ink)", accent: "var(--accent-text)", agent: "var(--agent-ink)" };
const LINE: Record<string, string> = { ok: "var(--ok)", warn: "var(--warn)", danger: "var(--danger)", accent: "var(--accent)", agent: "var(--agent)" };
/** The one colour of a card: what the app asked for, else its kind's. */
const hueOf = (a: ShownEntry) => a.tint ?? (a.kind === "recording" || a.kind === "call" ? "danger" : a.kind === "agent" || a.kind === "progress" ? "agent" : "accent");

function EntryCard({ a, now, lead, pinned, covered, onHide, onTurnOff }: { a: ShownEntry; now: number; lead: boolean; pinned: boolean; covered: boolean; onHide: () => void; onTurnOff: () => void }) {
  const id = useId();
  const own = a.appId.startsWith("core"), name = a.appName ?? nameOf(a.appId);
  const [menu, setMenu] = useState<{ x: number; y: number } | undefined>();
  const layout = layoutOf(a), hue = hueOf(a), foot = footOf(a, now);
  const actions = a.endedAt ? [] : a.actions ?? [];
  const canOpen = !!appById.value.get(a.appId);
  const close = (then: () => void) => () => { setMenu(undefined); then(); };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an article in the list of cards, which a grid lays out
    <article class="prg-card" role="listitem" data-card={a.key} data-kind={a.kind} data-layout={layout} data-lead={lead || undefined} data-stale={a.stale || undefined} aria-labelledby={`${id}-t`}
      style={{ "--hue": LINE[hue], "--hue-ink": TONE[hue] } as JSX.CSSProperties}>
      <header class="prg-top">
        <span class="prg-app">{own ? <span class="prg-own" aria-hidden="true"><Icon name={a.icon ?? KIND_ICON[a.kind]} size={13} /></span> : <AppIcon appId={a.appId} name={name} size={20} />}<span class="nm">{name}</span></span>
        {pinned && <span class="prg-pin"><Icon name="pin" size={12} /> Pinned</span>}
        <IconButton icon="more" label={`More for ${a.title}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 240), y: r.bottom + 4 }); }} />
      </header>
      <div class="prg-main">
        <div class="prg-words">
          <h2 id={`${id}-t`} class="prg-title" dir="auto">{a.title}</h2>
          {a.subtitle && <p class="prg-sub" dir="auto">{a.subtitle}</p>}
        </div>
        <Shape a={a} now={now} lead={lead} />
      </div>
      {a.steps && layout === "steps" && <Steps s={a.steps} stale={!!a.stale} said={a.subtitle} />}
      {layout === "bar" && <div class="prg-bar" data-still={a.stale || undefined}><ProgressLine value={a.progress ?? (a.stale ? 0 : undefined)} color="var(--hue)" label={`${a.title}, progress`} /></div>}
      {a.expanded && <Details a={a} />}
      <footer class="prg-foot">
        {/* biome-ignore lint/a11y/useSemanticElements: a row of buttons, not a set of form fields */}
        {actions.length > 0 && <span class="prg-acts" role="group" aria-label={`Buttons for ${a.title}`}>
          {actions.map((x) => <Button key={x.id} size="sm" disabled={x.disabled} title={x.disabled && covered ? "Off while others may be looking" : undefined} onClick={() => act("action", a.key, x.id)}>{x.label}</Button>)}
        </span>}
        {foot && <span class="prg-when">{a.stale && <Icon name="clock" size={12} />}{foot}</span>}
      </footer>
      {menu && <Popover x={menu.x} y={menu.y} width={240} label={`More for ${a.title}`} onClose={() => setMenu(undefined)}>
        {canOpen && <MenuItem icon="right" onClick={close(() => act("open", a.key))}>Open {name}</MenuItem>}
        {!a.legacy && !a.endedAt && <MenuItem icon="pin" check={pinned} sub="First here, and kept in the top bar" onClick={close(() => setKept(a.key, !pinned))}>Pin to the top</MenuItem>}
        {(!a.legacy || !own) && <><MenuSep /><MenuItem icon="eyeoff" onClick={close(onHide)}>{own ? "Close" : "Hide this one"}</MenuItem></>}
        {!own && <MenuItem icon="x" onClick={close(onTurnOff)}>Turn off for {name}</MenuItem>}
      </Popover>}
    </article>
  );
}

/** The large figure of a card, in the shape of its kind. */
function Shape({ a, now, lead }: { a: ShownEntry; now: number; lead: boolean }) {
  const layout = layoutOf(a), f = figure(a, now);
  if (layout === "ring") return <Ring left={a.stale && a.endsAt === undefined ? 0 : ringLeft(a, now)} text={a.endsAt === undefined && a.progress === undefined ? "" : f.text} said={f.said} size={lead ? 104 : 84} />;
  if (layout === "clock") return <span class="prg-fig num" data-live={a.stale ? undefined : ""}>{(a.kind === "recording" || a.kind === "call") && <i class="prg-dot" aria-hidden="true" />}<span aria-hidden="true">{f.text}</span><span class="sr-only">{f.said}</span></span>;
  if (layout === "ended") return <span class="prg-badge" data-tone={a.tint ?? "ok"} aria-hidden="true"><Icon name={a.icon ?? "check"} size={18} /></span>;
  if (layout === "bar" && a.progress !== undefined) return <span class="prg-fig num"><span aria-hidden="true">{percent(a.progress)}<small>%</small></span></span>;
  if (layout === "steps" && a.steps) return <span class="prg-fig num"><span aria-hidden="true">{a.steps.done}<small>/{a.steps.total}</small></span><span class="sr-only">{f.said}</span></span>;
  // An app's own short text ("Paused", "+3"), or the mark of its kind.
  return f.text ? <span class="prg-fig prg-fig-words">{f.text}</span> : <span class="prg-badge" data-tone="kind" aria-hidden="true"><Icon name={a.icon ?? KIND_ICON[a.kind]} size={18} /></span>;
}

function Ring({ left, text, said, size }: { left: number; text: string; said: string; size: number }) {
  const r = 44, round = 2 * Math.PI * r;
  return (
    <span class="prg-ring" role="img" aria-label={said} style={{ "--d": `${size}px` } as JSX.CSSProperties}>
      <svg viewBox="0 0 100 100" aria-hidden="true"><circle class="t" cx="50" cy="50" r={r} /><circle class="v" cx="50" cy="50" r={r} stroke-dasharray={round} stroke-dashoffset={round * (1 - left)} data-none={left <= 0.002 || undefined} /></svg>
      <span class="num" aria-hidden="true" data-long={text.length > 5 || undefined}>{text || <Icon name="pause" size={20} />}</span>
    </span>
  );
}

function Steps({ s, stale, said }: { s: NonNullable<ShownEntry["steps"]>; stale: boolean; /** The card says it already. */ said?: string }) {
  return (
    <div class="prg-steps">
      <ol class="prg-track" aria-hidden="true">
        {Array.from({ length: s.total }, (_, i) => <li key={i} data-is={i < s.done ? "done" : i === s.done ? (stale ? "paused" : "now") : "next"} title={s.labels?.[i]}>{i < s.done ? <Icon name="check" size={10} /> : <span>{i + 1}</span>}</li>)}
      </ol>
      {stepNow(s) !== said && <p class="prg-step-now"><b dir="auto">{stepNow(s)}</b>{s.labels?.[s.done + 1] && <span class="muted" dir="auto">Next: {s.labels[s.done + 1]}</span>}</p>}
    </div>
  );
}

function Details({ a }: { a: ShownEntry }) {
  return (
    <div class="prg-more">
      {a.expanded?.body && <p dir="auto">{a.expanded.body}</p>}
      {!!a.expanded?.rows?.length && <dl>{a.expanded.rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd dir="auto">{r.value}</dd></div>)}</dl>}
    </div>
  );
}

const rowOfRun = (key: string) => entries.peek().find((e) => keyOf(e) === key);
function RunCard({ run, lead, pinned }: { run: GlanceWork; lead: boolean; pinned: boolean }) {
  const id = useId(), { run: go, busy } = useAction();
  const open = () => {
    const row = rowOfRun(run.key), chat = row?.parentId ? entries.peek().find((e) => e.appId === row.appId && e.id === row.parentId) : undefined;
    if (row) void sidebarCommand(chat ?? row, "activate");
  };
  const stop = () => void go(async () => { const row = rowOfRun(run.key); if (row) await sidebarCommand(row, "action", { action: "stop" }); });
  return (
    // biome-ignore lint/a11y/useSemanticElements: an article in the list of cards, which a grid lays out
    <article class="prg-card" role="listitem" data-card={`run ${run.key}`} data-kind="agent" data-layout="run" data-lead={lead || undefined} data-waiting={run.waiting || undefined} aria-labelledby={`${id}-t`} style={{ "--hue": "var(--agent)", "--hue-ink": "var(--agent-ink)" } as JSX.CSSProperties}>
      <header class="prg-top"><span class="prg-app"><AppIcon appId={run.appId} name={run.appName} size={20} /><span class="nm">{run.appName}</span></span>
        {pinned && <span class="prg-pin"><Icon name="pin" size={12} /> Pinned</span>}
        <IconButton icon="pin" pressed={pinned} label={pinned ? `Unpin ${run.title}` : `Pin ${run.title} to the top`} onClick={() => setKept(pinOfRun(run), !pinned)} /></header>
      <div class="prg-main">
        <div class="prg-words"><h2 id={`${id}-t`} class="prg-title" dir="auto">{run.title}</h2><p class="prg-sub" dir="auto">{run.line}</p></div>
        <span class="prg-badge" data-tone="kind" aria-hidden="true"><Icon name={run.waiting ? "bell" : "agent"} size={18} /></span>
      </div>
      {!run.waiting && <div class="prg-bar"><ProgressLine color="var(--hue)" label={`${run.title}, working`} /></div>}
      <footer class="prg-foot"><span class="prg-acts">
        <Button size="sm" kind={run.waiting ? "primary" : undefined} onClick={open}>{run.waiting ? "Answer" : "Open"}</Button>
        {run.canStop && <Button size="sm" disabled={busy} label={`Stop: ${run.title}`} onClick={stop}>Stop</Button>}
      </span></footer>
    </article>
  );
}

function Ended({ list, now, covered, props }: { list: readonly EndedEntry[]; now: number; covered: boolean; props: PageProps }) {
  const [all, setAll] = useState(false);
  const { run, busy } = useAction();
  const box = useRef<HTMLUListElement>(null);
  const shown = all ? list : list.slice(0, ENDED_FIRST);
  useMakesRoom(box, all ? "all" : "", `:scope > :nth-child(n + ${ENDED_FIRST + 1})`);
  if (!list.length) return null;
  const clear = () => void run(async () => { await api.clearEnded(); endedLately.value = []; });
  return (
    <section class="prg-ended" aria-labelledby="prg-ended-h">
      <div class="prg-ended-h"><h2 id="prg-ended-h">Ended lately</h2><Button size="sm" kind="ghost" disabled={busy} onClick={clear}>Clear</Button></div>
      <ul ref={box}>
        {shown.map((e) => { const how = howEnded(e), name = nameOf(e.appId); return (
          <li key={`${e.key} ${e.endedAt}`}>
            <button type="button" class="prg-row" onClick={() => props.openApp(e.appId)} aria-label={`${covered ? name : `${e.title}, ${name}`}. ${how.text}, ${whenEnded(e.endedAt, now)}. Open ${name}`}>
              <span class="prg-mark" data-tone={how.tone}><Icon name={how.icon} size={14} /></span>
              <span class="tx"><span class="ti" dir="auto">{covered ? name : e.title}</span><span class="su" dir="auto">{covered ? how.text : `${name} · ${how.text}`}</span></span>
              <span class="when num">{whenEnded(e.endedAt, now)}</span>
            </button>
          </li>
        ); })}
      </ul>
      {!all && list.length > ENDED_FIRST && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show all {list.length}</Button>}
    </section>
  );
}

/** Which apps may show live activities, in every place at once. The same choice is under each app in Settings › Notifications. */
function ChooseApps({ onClose, onMore }: { onClose: () => void; onMore: () => void }) {
  // The ones with something on now come first, as it was when this opened: a row never moves from under the pointer.
  const [first] = useState(() => new Set(Object.values(activityState.peek().items).map((a) => a.appId)));
  const list = apps.value.filter((a) => a.enabled && (first.has(a.id) || a.manifest.capabilities?.some((c) => c.id === "notify")))
    .map((a) => ({ id: a.id, name: a.manifest.name, category: a.manifest.category }))
    .sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)) || a.name.localeCompare(b.name));
  const off = list.filter((a) => !mayShow(a.id)).length;
  return (
    <Dialog title="Choose apps" sub="An app that is off shows no live activities anywhere in Mini. It keeps working." width={460} onClose={onClose}
      footer={<><Button kind="ghost" onClick={onMore}>Notification settings</Button><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <LongList rows={list} idOf={(a) => a.id} words={(a) => a.name} noun={["app", "apps"]} stays={(a) => first.has(a.id) || !mayShow(a.id)}>{(a) => (
        <div class="set-row set-app-row">
          <AppIcon appId={a.id} name={a.name} category={a.category} size={28} />
          <div class="tx"><div class="ti">{a.name}</div>{first.has(a.id) && <div class="su">Something is going on</div>}</div>
          <Toggle label={`Live activities from ${a.name}`} on={mayShow(a.id)} onChange={(on) => void setAppAlerts(a.id, { live: on })} />
        </div>
      )}</LongList>
      {off > 0 && <p class="muted prg-off">{plural(off, "app")} turned off</p>}
    </Dialog>
  );
}
