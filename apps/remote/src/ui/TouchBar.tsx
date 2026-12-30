// The Touch Bar strip: focused-app selector and Needs You on the left, the focused app's live status and actions in
// a scrollable scrubber in the middle, and the top bar, deck and pairing controls on the right. In the dock a
// control's details replace the strip (like a Touch Bar's expanded control); elsewhere they open below it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Chip, EmptyPanel, Icon, IconButton, MenuItem, MenuSep, Popover, useRovingGrid } from "@mini/kit";
import type { RemoteActionSchema, RemoteAgentRun, RemoteAppDescriptor } from "../protocol";
import { AGENT_APP_ID, type ActionLayout, controllableApps, fmtCountdown, liveStatus, needsConfirm, prettyAction, requiredKeys, runsAtOnce, type Layout, type TopbarEntry } from "../model";
import { ActionSheet, FIRST_FIELD } from "./ActionSheet";
import { notePocketUse } from "./pocketUse";
import { AppGlyph, FeedbackIcon, FeedbackOver, Panel, Pops, focusFree, stripKeys, useNow } from "./bits";
import { useAbout } from "./motion";
import { QuickOffers, RequestCard, inAskedOrder } from "./Requests";
import { PagesStrip, StripButton } from "../pages/PagesStrip";
import type { Pages } from "../pages/usePages";
import type { RemoteCtl } from "./state";
import { TopbarList, alertCount } from "./Topbar";

// ---------------------------------------------------------------- shared launchers

/** Said in the bar while Mini has no other app with something to press. */
const NO_APP = "Add another app to Mini, and its buttons appear here.";

export interface LaunchOpts { action?: RemoteActionSchema; preset?: Record<string, unknown>; confirm?: string; title?: string; key?: string; onDone?: (output?: unknown) => void }

/** Press an action: run it at once, or open the sheet when it needs input or a confirmation. */
export function launch(ctl: RemoteCtl, app: RemoteAppDescriptor, actionId: string, o: LaunchOpts = {}) {
  const action = o.action ?? app.actions.find((a) => a.id === actionId);
  const title = o.title ?? action?.title ?? prettyAction(actionId);
  const key = o.key ?? `act:${actionId}`;
  const missing = requiredKeys(action?.input).filter((k) => !(o.preset && k in o.preset));
  const confirm = needsConfirm(action, o.confirm ? { confirm: o.confirm } : undefined);
  if (missing.length || confirm || (action && !o.preset && !runsAtOnce(action))) {
    ctl.haptic();
    ctl.setSheet({ appId: app.id, actionId, title, ...(action ? { action } : {}), ...(o.preset ? { preset: o.preset } : {}), confirm, key, ...(o.onDone ? { onDone: o.onDone } : {}) });
    return;
  }
  void ctl.run(app.id, actionId, o.preset ?? {}, key).then((r) => { if (r.ok && r.status !== "pending") o.onDone?.(r.output); });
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
  // With a second device the toggle also says which one it follows (the pill no longer carries an "Auto · …" chip).
  const where = ctl.snapshot.relayShell ? (ctl.target.source === "relay" ? " on your other device" : " on this computer") : "";
  const say = following ? `Following the active app${where}. Tap to stay on this app` : "Staying on this app. Tap to follow the active app";
  return (
    <button type="button" class={`tb-btn sm follow-toggle${following ? " on" : ""}`} aria-pressed={following}
      aria-label={say} title={say}
      disabled={following && !current} onClick={toggle}>
      <Icon name={following ? "sync" : "pin"} size={12} />{following ? "Following" : "Follow"}
    </button>
  );
}

// ---------------------------------------------------------------- app switcher

/** "All apps" shows this many before a "Show all {n} apps" chip opens the rest in place. */
const SWITCHER_MAX = 8;

export function AppSwitcher({ ctl, onPick, compact }: { ctl: RemoteCtl; onPick?: () => void; compact?: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const apps = controllableApps(ctl.snapshot);
  const relay = ctl.snapshot.relayShell ?? null;
  const sourceViews = ctl.target.source === "relay" && relay ? relay.openViews : ctl.snapshot.shell.openViews;
  const openIds = [...new Set(sourceViews.map((v) => v.appId))].filter((id) => apps.some((a) => a.id === id));
  const current = ctl.target.app?.id;
  const pick = (id: string | null) => { ctl.haptic(); ctl.focusOn(id); onPick?.(); };
  const pickSource = (source: "host" | "relay") => { ctl.haptic(); ctl.setFollowSource(source); onPick?.(); };
  const rest = apps.filter((a) => !openIds.includes(a.id));
  const listed = showAll ? rest : rest.slice(0, SWITCHER_MAX);
  const lead = relay ? 3 : 1;
  // In a panel the chips are one Tab stop worked with the arrows; in the strip the bar's own keys walk them.
  const grid = useRovingGrid<HTMLDivElement>(lead + openIds.length + listed.length + (listed.length < rest.length ? 1 : 0), { cell: "button" });
  const stop = (i: number) => (compact ? undefined : grid.tabIndex(i));
  // Show all goes with what it did: on to the first app it showed.
  const shownAll = useRef(false);
  useLayoutEffect(() => {
    if (!showAll || shownAll.current) return;
    shownAll.current = true;
    grid.props.ref.current?.querySelectorAll<HTMLElement>("button")[lead + openIds.length + SWITCHER_MAX]?.focus();
  }, [showAll]);
  const chip = (a: RemoteAppDescriptor, i: number) => (
    <button type="button" role="option" tabIndex={stop(lead + i)} aria-selected={a.id === current && !ctl.target.following} class={`chip app-chip${a.id === current ? " on" : ""}`} onClick={() => pick(a.id)}>
      <AppGlyph app={a} size={14} via={ctl.via} /><span class="chip-name">{a.name}</span>
    </button>
  );
  return (
    <div class={`switcher${compact ? " compact" : ""}`} role="listbox" aria-label="Apps to control" {...(compact ? { ref: grid.props.ref } : grid.props)}>
      {relay ? (
        <>
          <button type="button" role="option" tabIndex={stop(0)} aria-selected={ctl.target.following && ctl.target.source === "host"} class={`chip follow${ctl.target.following && ctl.target.source === "host" ? " on" : ""}`} onClick={() => pickSource("host")}>
            <Icon name="laptop" size={14} />Follow this computer
          </button>
          <button type="button" role="option" tabIndex={stop(1)} aria-selected={ctl.target.following && ctl.target.source === "relay"} class={`chip follow${ctl.target.following && ctl.target.source === "relay" ? " on" : ""}`} onClick={() => pickSource("relay")}>
            <Icon name="globe" size={14} />Follow your other device
          </button>
          <Chip
            pressed={relay.followHostApps} tabIndex={stop(2)}
            title="When on, Mini on your other device opens or switches apps whenever this computer does"
            lead={<FeedbackIcon state={ctl.feedback["relay:follow"]} icon="sync" size={14} />}
            onClick={() => { void ctl.setRelayFollowHostApps(!relay.followHostApps); }}
          >Match this computer's apps</Chip>
        </>
      ) : (
        <button type="button" role="option" tabIndex={stop(0)} aria-selected={ctl.target.following} class={`chip follow${ctl.target.following ? " on" : ""}`} onClick={() => pick(null)}>
          <Icon name="cursor" size={14} />Follow active app
        </button>
      )}
      {openIds.length > 0 && <span class="group-label">{relay && ctl.target.source === "relay" ? "Open on your other device" : "Open"}</span>}
      {openIds.map((id, i) => chip(apps.find((a) => a.id === id)!, i))}
      <span class="group-label">All apps</span>
      {listed.map((a, i) => chip(a, openIds.length + i))}
      {!showAll && rest.length > SWITCHER_MAX && (
        <button type="button" class="chip" tabIndex={stop(lead + openIds.length + listed.length)} onClick={() => setShowAll(true)}>Show all {rest.length} apps</button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the bar's actions

/** The scrubber shows at most this many action buttons after the live group; the rest are in the bar's More menu. */
export const SCRUB_MAX = 4;

export type ScrubItem =
  | { kind: "topbar"; entry: TopbarEntry }
  | { kind: "pin" | "quick" | "input"; action: RemoteActionSchema };

/**
 * The bar's actions, split into what the scrubber shows and the rest: the top bar's and the pinned ones, then what a person would
 * start with (`everyday`, ../model.ts), such as "Add a bill". What needs an item's id, what only reads and what deletes is in More.
 */
export function splitScrub(layout: ActionLayout, max = SCRUB_MAX): { shown: ScrubItem[]; more: ScrubItem[] } {
  const all: ScrubItem[] = [
    ...layout.topbar.map((entry) => ({ kind: "topbar" as const, entry })),
    ...layout.pinned.map((action) => ({ kind: "pin" as const, action })),
    ...layout.everyday.map((action) => ({ kind: runsAtOnce(action) ? "quick" as const : "input" as const, action })),
  ];
  const inBar = new Set(layout.everyday);
  const rest: ScrubItem[] = [
    ...layout.quick.filter((a) => !inBar.has(a)).map((action) => ({ kind: "quick" as const, action })),
    ...layout.inputs.filter((a) => !inBar.has(a)).sort((a, b) => Number(a.sideEffect === "none") - Number(b.sideEffect === "none")).map((action) => ({ kind: "input" as const, action })),
  ];
  // Readers are never on the bar: they wait at the end of More, and a pinned one shows as any pin does.
  return { shown: all.slice(0, max), more: [...all.slice(max), ...rest, ...layout.readers.map((action) => ({ kind: "quick" as const, action }))] };
}

/** The room the app's page leaves the bar's own actions: the person's buttons come first. */
const scrubRoom = (pages: Pages | undefined) => Math.max(0, SCRUB_MAX - (pages?.tied?.buttons.length ?? 0));

const scrubKey = (it: ScrubItem) => (it.kind === "topbar" ? `tb:${it.entry.topbar.id}` : `act:${it.action.id}`);
const scrubTitle = (it: ScrubItem) => (it.kind === "topbar" ? it.entry.topbar.title : it.action.title);
const scrubDanger = (it: ScrubItem) => (it.kind === "topbar" ? it.entry.action : it.action)?.sideEffect === "destructive";
const scrubIcon = (it: ScrubItem) =>
  it.kind === "topbar" ? it.entry.topbar.icon : it.kind === "pin" ? "pin" : it.kind === "input" ? "edit" : it.action.sideEffect === "destructive" ? "trash" : "zap";

/** Press one of the bar's actions, from the scrubber or from More. */
function pressScrub(ctl: RemoteCtl, app: RemoteAppDescriptor, it: ScrubItem, onDone?: () => void) {
  const key = scrubKey(it);
  // Labs, Pocket Mini: with it on, a press here counts towards the fan's order for this app (on this device, counts only).
  if (ctl.settings.labsPocket) notePocketUse(app.id, key);
  if (it.kind !== "topbar") { launch(ctl, app, it.action.id, { action: it.action, ...(onDone ? { onDone } : {}) }); return; }
  const { topbar: t, action } = it.entry;
  launch(ctl, app, t.action, { ...(action ? { action } : {}), ...(t.input ? { preset: t.input } : {}), ...(t.confirm ? { confirm: t.confirm } : {}), title: t.title, key });
}

// ---------------------------------------------------------------- keep on the bar

/** How long "Keep on the bar" stays after an action run from More. With the keyboard on it, it stays until that leaves. */
export const KEEP_MS = 8000;

interface KeepOffer { appId: string; actionId: string; title: string }

/** What was offered already, for as long as this Remote is open: an action is offered once. */
const offeredIn = new WeakMap<RemoteCtl["source"], Set<string>>();

/**
 * After an action from More went well, the bar offers to keep it there, since the pin itself is only in the larger list.
 * It is offered only where a pin would show: the top bar's actions and earlier pins may fill the bar already.
 */
function useKeepOffer(ctl: RemoteCtl) {
  const [offer, setOffer] = useState<KeepOffer | null>(null);
  const now = useRef(ctl);
  now.current = ctl;
  const button = useRef<HTMLButtonElement>(null);
  const over = useRef(false);
  const held = useRef<Element | null>(null);
  const pinnedAt = useRef<string | null>(null);
  const appId = ctl.target.app?.id;
  const shown = offer && offer.appId === appId && !ctl.isPinned(offer.appId, offer.actionId) ? offer : null;

  const suggest = (o: KeepOffer) => {
    const c = now.current;
    const seen = offeredIn.get(c.source) ?? new Set<string>();
    offeredIn.set(c.source, seen);
    const id = `${o.appId} ${o.actionId}`;
    if (seen.has(id) || c.target.app?.id !== o.appId || c.isPinned(o.appId, o.actionId)) return;
    if (c.layout.topbar.length + c.layout.pinned.length >= SCRUB_MAX) return;
    seen.add(id);
    setOffer(o);
  };

  // Another app in front ends it, so it does not come back with the first one.
  useEffect(() => { setOffer((o) => (o && o.appId !== appId ? null : o)); }, [appId]);
  useEffect(() => {
    over.current = false;
    if (!offer) return;
    const t = setTimeout(() => {
      over.current = true;
      if (!button.current || document.activeElement !== button.current) { held.current = null; setOffer(null); }
    }, KEEP_MS);
    return () => clearTimeout(t);
  }, [offer]);
  // The button goes with its press (or with its app): the keyboard goes to the action now on the bar, else to More.
  useLayoutEffect(() => {
    if (!held.current || held.current.isConnected) return;
    held.current = null;
    if (!focusFree()) return;
    const bar = document.querySelector(".tb"), at = pinnedAt.current;
    (at ? bar?.querySelector<HTMLElement>(`.tb-scrub [data-opens="${CSS.escape(`act:act:${at}`)}"]`) : null)?.focus();
    if (focusFree()) bar?.querySelector<HTMLElement>('[aria-label="More"], .app-pill')?.focus();
  });

  const keep = () => {
    if (!shown) return;
    ctl.haptic();
    pinnedAt.current = shown.actionId;
    ctl.togglePin(shown.appId, shown.actionId, true);
    setOffer(null);
  };
  const el = shown && (
    <button ref={button} type="button" class="tb-btn sm keep-offer" aria-label={`Keep on the bar: ${shown.title}`} title={`Keep ${shown.title} on the bar`} onClick={keep}
      onFocus={(e) => { held.current = e.currentTarget; pinnedAt.current = null; }}
      onBlur={(e) => { if (over.current && e.currentTarget.isConnected) { held.current = null; setOffer(null); } }}>
      <Icon name="pin" size={12} />Keep on the bar
    </button>
  );
  const said = <span class="sr-only" role="status">{shown ? `${shown.title} is done. You can keep it on the bar.` : ""}</span>;
  return { shown, el, said, suggest };
}

// ---------------------------------------------------------------- the strip

type Open = null | "apps" | "needs" | "topbar" | "more" | "pages";

/** A row of the bar's More menu, or a separator between groups. */
type MoreRow = { key: string; icon?: string; label: string; onClick: () => void; danger?: boolean } | "sep";

/** More lists this many overflowed actions before "More actions…" shows the rest in place. */
const MORE_FIRST = 4;
const MORE_WIDTH = 240;

export interface TouchBarProps {
  ctl: RemoteCtl;
  layout: Layout;
  onPair?: () => void;
  /** Dock / strip: open the full deck (a window). Deck: switch to the strip. A row in More. */
  onExpand?: () => void;
  expandLabel?: string;
  /** A row in More: "Open in a window". */
  onDetach?: () => void;
  /** The person's own pages: the one of the app in front stands first on the bar. */
  pages?: Pages;
}

export function TouchBar({ ctl, layout, onPair, onExpand, expandLabel, onDetach, pages }: TouchBarProps) {
  const [open, setOpen] = useState<Open>(null);
  const [anchor, setAnchor] = useState({ x: 0, y: 0 });
  const [allActions, setAllActions] = useState(false);
  const close = useCallback(() => { setOpen(null); setAllActions(false); }, []);
  const strip = layout === "strip";
  const app = ctl.target.app;
  const keep = useKeepOffer(ctl);
  const pill = useRef<HTMLButtonElement>(null);
  useAbout(pill, app?.id ?? "", ":scope > :not(:last-child)");
  // The host lists the newest first: here the one that has waited longest keeps the buttons when others arrive.
  const reqs = inAskedOrder(ctl.snapshot.requests);
  const toggle = (o: Open) => { ctl.haptic(); setAllActions(false); setOpen((x) => (x === o ? null : o)); };
  const alerts = ctl.settings.showTopbarActivities ? alertCount(ctl.snapshot) : 0;
  const { dnd, presenting } = ctl.snapshot.shell;
  // Calm at rest: the alerts pill only when something is live, Do Not Disturb is on or Mini is presenting.
  const showAlerts = alerts > 0 || dnd.enabled || presenting;
  const paired = (ctl.pairing?.devices.length ?? 0) > 0;
  // With room and no phone yet, the button says in words what it is for; once one is paired it is a quiet mark.
  const named = layout !== "mobile" && !!ctl.pairing && !paired;

  // More: the actions the scrubber has no room for (destructive ones last), then the top-bar panel when its pill is
  // hidden, and how this Remote is shown.
  const overflow = app ? splitScrub(ctl.layout, scrubRoom(pages)).more : [];
  const ordered = [...overflow.filter((it) => !scrubDanger(it)), ...overflow.filter(scrubDanger)];
  const cut = !allActions && ordered.length > MORE_FIRST;
  const listed = cut ? ordered.slice(0, MORE_FIRST) : ordered;
  const rows: MoreRow[] = [];
  listed.forEach((it, i) => {
    const prev = listed[i - 1];
    if (prev && scrubDanger(it) && !scrubDanger(prev)) rows.push("sep");
    rows.push({ key: scrubKey(it), icon: scrubIcon(it), label: it.kind === "input" ? `${scrubTitle(it)}…` : scrubTitle(it), danger: scrubDanger(it),
      onClick: () => { close(); if (!app) return;
        const a = it.kind === "topbar" || scrubDanger(it) ? null : it.action;
        pressScrub(ctl, app, it, a ? () => keep.suggest({ appId: app.id, actionId: a.id, title: a.title }) : undefined);
      } });
  });
  if (cut) rows.push({ key: "all-actions", icon: "more", label: "More actions…", onClick: () => setAllActions(true) });
  const system: MoreRow[] = [];
  if (ctl.target.following && app && !ctl.snapshot.relayShell) system.push({ key: "stay", icon: "pin", label: `Stay on ${app.name}`, onClick: () => { close(); ctl.haptic(); ctl.focusOn(app.id); } });
  // Where the bar is all there is, the pages open along it. The deck and the phone draw them.
  if (strip && pages?.page) system.push({ key: "pages", icon: "dock", label: "My buttons", onClick: () => { setAllActions(false); setOpen("pages"); } });
  if (!showAlerts) system.push({ key: "topbar", icon: "bell", label: "Top bar and system", onClick: () => { setAllActions(false); setOpen("topbar"); } });
  if (onExpand) system.push({ key: "expand", icon: strip ? "popout" : "minus", label: expandLabel ?? "Show more", onClick: () => { close(); onExpand(); } });
  if (onDetach) system.push({ key: "detach", icon: "window", label: "Open in a window", onClick: () => { close(); onDetach(); } });
  if (rows.length && system.length) rows.push("sep");
  rows.push(...system);
  const menu = rows.map((r, i) => (r === "sep" ? <MenuSep key={`sep-${i}`} /> : <MenuItem key={r.key} icon={r.icon} danger={r.danger} onClick={r.onClick}>{r.label}</MenuItem>));
  const moreOpen = open === "more" && rows.length > 0;

  // In the strip, a sheet or an open control takes the whole bar, so the button that was pressed is gone. Focus goes into what
  // came (after its Close), and back to that button when the bar returns.
  const sub = !strip ? null : ctl.sheet ? `act:${ctl.sheet.key}` : open && (open !== "more" || moreOpen) ? open : null;
  const from = useRef<string | null>(null);
  useLayoutEffect(() => {
    const now = document.activeElement, was = from.current;
    from.current = sub;
    if (sub === was || !document.hasFocus() || (now && now !== document.body)) return;
    if (sub) {
      const bar = document.querySelector(".tb.sub");
      (bar?.querySelector<HTMLElement>(FIRST_FIELD) ?? bar?.querySelector<HTMLElement>(":is(.tb-scrub, form) :is(button, input, select, textarea):not([disabled])") ?? bar?.querySelector<HTMLElement>(".close"))?.focus();
    } else if (was) {
      const bar = document.querySelector(".tb");
      (bar?.querySelector<HTMLElement>(`[data-opens="${CSS.escape(was)}"]`) ?? bar?.querySelector<HTMLElement>('[aria-label="More"], .app-pill'))?.focus();
    }
  }, [sub]);

  // A request answered in the strip takes its buttons with it: the keyboard goes to the strip's Close, with the next one after it.
  const inStrip = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (sub && inStrip.current && !inStrip.current.isConnected && focusFree()) document.querySelector<HTMLElement>(".tb.sub .close")?.focus();
  });

  // In the strip, a sheet or an open control takes the whole bar.
  if (strip && ctl.sheet) {
    return (
      <div class="tb sub" role="toolbar" aria-label="Run action" onKeyDown={(e) => { if (e.key === "Escape") ctl.setSheet(null); }}>
        <button type="button" class="tb-btn icon close" aria-label="Close" title="Close" onClick={() => ctl.setSheet(null)}><Icon name="x" size={14} /></button>
        <ActionSheet ctl={ctl} req={ctl.sheet} compact />
      </div>
    );
  }
  if (strip && open && (open !== "more" || moreOpen)) {
    return (
      <div class="tb sub" role="toolbar" aria-label={open === "apps" ? "Choose an app" : open === "needs" ? "Needs you" : open === "more" ? "More" : open === "pages" ? "My buttons" : "Top bar"} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
        <button type="button" class="tb-btn icon close" aria-label="Close" title="Close" onClick={close}><Icon name="x" size={14} /></button>
        {open === "more" ? (
          <div class="tb-scrub tb-menu" role="menu" aria-label="More" onKeyDown={stripKeys}>{menu}</div>
        ) : (
          <div role="group" aria-label={open === "apps" ? "Apps" : open === "needs" ? "Needs you" : open === "pages" ? "My buttons" : "Top bar"} class="tb-scrub" onKeyDown={stripKeys} onFocusIn={(e) => { inStrip.current = e.target as Element; }}>
            {open === "apps" && <AppSwitcher ctl={ctl} onPick={close} compact />}
            {open === "needs" && reqs.map((r, i) => <RequestCard key={r.id} ctl={ctl} req={r} compact place={i} />)}
            {open === "needs" && !reqs.length && <span class="muted">Nothing needs you.</span>}
            {open === "topbar" && <TopbarList ctl={ctl} compact />}
            {open === "pages" && pages && <PagesStrip ctl={ctl} pages={pages} />}
          </div>
        )}
      </div>
    );
  }

  const first = reqs[0];
  return (
    <div class={`tb-wrap tb-${layout}`}>
      {keep.said}
      {/* A phone's bar has no room beside the actions, so there it is a line of its own over the bar. */}
      {layout === "mobile" && keep.shown && <div class="keep-row"><span class="muted">{keep.shown.title}</span>{keep.el}</div>}
      <div class="tb" role="toolbar" aria-label="Remote Touch Bar" onKeyDown={stripKeys}>
        <div class="tb-left" data-mini-region="bar/app" data-mini-region-label="Focused app">
          <button ref={pill} type="button" class="tb-pill app-pill" data-opens="apps" data-panel-toggle aria-haspopup="dialog" aria-expanded={open === "apps"} aria-label={`Focused app: ${app?.name ?? "none"}. Change`} onClick={() => toggle("apps")}>
            <AppGlyph app={app} size={16} via={ctl.via} />
            <span class="app-name">{app?.name ?? "No app"}</span>
            <Icon name="down" size={12} />
          </button>
          {/* Following is how it starts and how it mostly is, so it is on the bar only when it is off, or when it could be another
              device's app that is followed; More has the way to stay on an app. */}
          {app && (!ctl.target.following || ctl.snapshot.relayShell) && <FollowToggle ctl={ctl} />}
          {reqs.length > 0 && layout !== "mobile" && (
            <span class="needs-group">
              <button type="button" class="tb-pill needs" data-opens="needs" data-panel-toggle aria-expanded={open === "needs"} onClick={() => toggle("needs")}>
                <span class="pulse" aria-hidden="true" />Needs you<Pops n={reqs.length} />
              </button>
              {first && !strip ? null : first && first.kind !== "question" ? (
                <QuickOffers key={first.id} ctl={ctl} req={first} />
              ) : first ? (
                <button type="button" class="tb-btn sm ok" onClick={() => toggle("needs")}><Icon name="info" size={12} />Answer</button>
              ) : null}
            </span>
          )}
        </div>

        <Scrubber ctl={ctl} app={app} pages={pages} />
        {layout !== "mobile" && keep.el}

        <div class="tb-right">
          {showAlerts && (
            <button type="button" class={`tb-pill alerts${dnd.enabled ? " dnd" : ""}`} data-opens="topbar" data-mini-region="bar/alerts" data-mini-region-label="Top-bar alerts" data-panel-toggle aria-expanded={open === "topbar"} aria-label={`Top bar: ${alerts} live`} title={`Top bar: ${alerts} live`} onClick={() => toggle("topbar")}>
              <Icon name={dnd.enabled ? "eyeoff" : presenting ? "eye" : "bell"} size={14} />
              {alerts > 0 && <span class="num">{alerts}</span>}
            </button>
          )}
          {onPair && (
            <button type="button" class={`tb-btn pair${paired ? " icon live" : named ? "" : " icon"}`} data-mini-region="bar/pair" data-mini-region-label="Connect a phone" aria-label={paired ? "Connected phones" : "Connect a phone"} title={paired ? "Connected phones" : "Connect a phone"} onClick={onPair}>
              <Icon name="qr" size={14} />{named && <span class="pair-word">Connect a phone</span>}{paired && <span class="live-dot" aria-hidden="true" />}
            </button>
          )}
          {rows.length > 0 && (
            <IconButton icon="more" label="More" haspopup="menu" expanded={moreOpen} onClick={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setAnchor({ x: r.right - MORE_WIDTH, y: layout === "mobile" ? r.top - 4 : r.bottom + 4 });
              toggle("more");
            }} />
          )}
        </div>
      </div>
      {!strip && open && open !== "more" && (
        <Panel label={open === "apps" ? "Choose an app" : open === "needs" ? "Needs you" : "Top bar"} onClose={close} class={`tb-panel p-${open}`}>
          {open === "apps" && <AppSwitcher ctl={ctl} onPick={close} />}
          {open === "needs" && (reqs.length ? reqs.map((r) => <RequestCard key={r.id} ctl={ctl} req={r} />) : <p class="muted">Nothing needs you.</p>)}
          {open === "topbar" && <TopbarList ctl={ctl} />}
        </Panel>
      )}
      {!strip && moreOpen && (
        <Popover role="menu" label="More" width={MORE_WIDTH} x={anchor.x} y={anchor.y} up={layout === "mobile"} onClose={close}>{menu}</Popover>
      )}
    </div>
  );
}

/** The middle of the strip: live status, then up to `SCRUB_MAX` top-bar, pinned, one-tap and input actions. */
export function Scrubber({ ctl, app, pages }: { ctl: RemoteCtl; app: RemoteAppDescriptor | null; pages?: Pages }) {
  const live = liveStatus(ctl.snapshot, app, ctl.target.source);
  // The app in front changed, here or on the computer: its buttons fade in where the last one's stood.
  const box = useRef<HTMLDivElement>(null);
  useAbout(box, app?.id ?? "", ":scope > *");
  const now = useNow(ctl.visible && !!live?.endsAt, 1000);
  const fb = (k: string) => ctl.feedback[k];
  if (!app) return <div class="tb-scrub empty"><EmptyPanel size="inline" icon={null} title={NO_APP} /></div>;
  const { shown } = splitScrub(ctl.layout, scrubRoom(pages));
  // A view that only gives the app's own name would say it a second time, right beside the app's button.
  const named = live?.kind === "view" && ctl.target.following && live.text === app.name;
  return (
    // Keyed by app, so another app's actions start from the first one, however far the last app's were scrolled.
    <div ref={box} key={app.id} class="tb-scrub" role="group" aria-label={`${app.name} actions`}>
      {live && !named && (
        <span class={`live live-${live.kind}`} style={{ "--tint": live.tint ? `var(--${live.tint === "warn" ? "warn-ink" : live.tint})` : undefined } as never}>
          <button type="button" class="tb-btn live-main" onClick={() => (live.activity ? void ctl.send({ op: "activity_open", key: live.activity.key }, "live") : void focusOnDesktop(ctl, app.id, undefined, ctl.target.source === "relay" ? "relay" : undefined))}>
            <Icon name={live.icon} size={14} /><span>{live.text}</span>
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
              <FeedbackOver state={fb(`actv:${live.activity!.key}:${b.id}`)} />{b.label}
            </button>
          ))}
        </span>
      )}
      {pages?.tied?.buttons.slice(0, SCRUB_MAX).map((b) => <StripButton key={b.id} ctl={ctl} runs={pages.runs} b={b} />)}
      {shown.map((it) => it.kind === "topbar" ? (
        <button key={scrubKey(it)} type="button" data-opens={`act:${scrubKey(it)}`} class={`tb-btn act topbar${it.entry.topbar.hidden ? " hidden-tb" : ""}`} title={it.entry.topbar.shortcut ? `${it.entry.topbar.title} (${it.entry.topbar.shortcut})` : it.entry.topbar.title}
          onClick={() => pressScrub(ctl, app, it)}>
          <FeedbackIcon state={fb(scrubKey(it))} icon={scrubIcon(it)} size={14} /><span>{it.entry.topbar.title}</span>
        </button>
      ) : (
        <button key={scrubKey(it)} type="button" data-opens={`act:${scrubKey(it)}`} class={`tb-btn act ${it.kind}`} title={it.action.description ?? it.action.title} onClick={() => pressScrub(ctl, app, it)}>
          <FeedbackIcon state={fb(scrubKey(it))} icon={scrubIcon(it)} size={14} />
          <span>{it.action.title}</span>{it.kind === "input" && <span class="more" aria-label="needs input">…</span>}
        </button>
      ))}
      {(!live || named) && !shown.length && !pages?.tied?.buttons.length && <span class="muted">{app.name} has no quick actions.</span>}
    </div>
  );
}
