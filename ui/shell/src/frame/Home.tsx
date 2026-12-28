// The home page: what the first empty pane shows. A greeting, a line to ask the Agent, what is going on now, where to pick
// up, and the apps. Every row is something Mini already has (state/home.ts says which); a section with nothing in it is not
// drawn (what teammates did, frame/HomeTeam.tsx, is one of them), so a new person sees the greeting, the question and the apps and nothing that looks broken. The other empty panes
// of a split keep to "Open something here" and the apps (`EmptyPaneApps`).
//
// With "The desk at this hour" on (labs.deskhour), the page also carries the light of the hour, the sun or moon on its arc
// and the day's list (frame/DeskHour.tsx). The proposals other labs make on the start page (Seasons, Mise en place, The next
// thing) sit under the question, one card at most.
//
// While the window is in a project (labs.projects) the page is the project's: its head, what to start in it, its part of "Right
// now" and its things (frame/HomeProject.tsx). The question and the apps stay where they are.
import * as MINI from "@mini/types/appIds";
import { AppIcon, Button, Icon, IconButton, MenuItem, MenuSep, Popover, ago, formatShortcut, useKeepFocus } from "@mini/kit";
import type { ApprovalRequest } from "@mini/types";
import { sharedKeyOf } from "@mini/types/sharedItem";
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api } from "../api/client";
import { useMoreRows, useRowMotion } from "../pages/common/hooks";
import { acrossListed } from "../state/acrossDayStore";
import { audienceContext, lockedNow } from "../state/audience";
import { deskHourOn, listedAbove } from "../state/deskHourStore";
import { glanceRequest, shields } from "../state/glanceSafe";
import { glanceAudience } from "../state/glanceSafeStore";
import { entryDoing, entryTitle, greetingLine, NOW_SHOWN, nextStop, nowRows, recentRows, STATE_WORDS, type NowRow, type RecentRow } from "../state/home";
import { appsInOrder, appsShown, blocksOf, FIRST_MAX, moved, orderFirst, setFirstApps } from "../state/homeArrange";
import { arrange, arrangingHome, canArrange, homeView, openArrange } from "../state/homeArrangeStore";
import { homeIdeas, homeIdeasOff } from "../state/homeIdeas";
import { isKept } from "../state/homeKeptStore";
import type { HomePartId } from "../state/homeParts";
import { newsOfProjects } from "../state/homeProjectsNewsStore";
import { showHomeRequests } from "../state/homeShown";
import { outsideWords, ownFirst, projectNow } from "../state/homeProject";
import { sameThing, shelfShown, type Thing } from "../state/homeTeam";
import { teamPlace } from "../state/homeTeamStore";
import { labAcrossDay, labKeptOnHome, labProjects } from "../state/labSignals";
import { columns, CORE } from "../state/layout";
import { openList } from "../state/openApps";
import { pageIcon, resolvePage } from "../state/pages";
import { appsOf } from "../state/projects";
import { currentProject, leaveProject, onlyYou } from "../state/projectsStore";
import { waitText } from "../state/requestSnooze";
import { keyOf } from "../state/sidebarModel";
import { emptyPaneRecents, recentViewName, type EmptyRecent } from "../state/resumeModel";
import { appName, entries, now, wireSidebar } from "../state/sidebar";
import { shelfRows } from "../state/teamShelf";
import { askSentence } from "../state/askWords";
import { activeContext, activeWorkspaceId, agentApp, appById, launchable, layout, openCore, openView, pendingRequests, recents, reviewRequestId } from "../state/store";
import { framesOf, post } from "./bridge";
import { useFittingPlaceholder } from "./paletteFit";
import { DeskToday, HourArc, HourLight } from "./DeskHour";
import { HomeAcross } from "./HomeAcross";
import { HomeArrange } from "./HomeArrange";
import { CoverArt } from "./HomeCover";
import { HomeGoals } from "./HomeGoals";
import { HomePolls } from "./HomePolls";
import { HomeLookBacks } from "./HomeLookBacks";
import { HomeAhead } from "./HomeAhead";
import { HomeIdeas } from "./HomeIdeas";
import { HomeKept, KeepHere } from "./HomeKept";
import { InProject, ProjectHello, ProjectPageLine, ProjectStart } from "./HomeProject";
import { ElsewhereLine, YourProjects } from "./HomeProjects";
import { HomeColumn, useHomeRows } from "./homeMoves";
import { HomePartMenu, type PartMenuAt } from "./HomePartMenu";
import { HomeSection, menuAt, menuProps, PartMenu, type OnMenu } from "./HomeSection";
import { InviteCard } from "./InviteCard";
import { HomeShelf } from "./HomeShelf";
import { WithTeam, useTeamNews } from "./HomeTeam";
import { MiseCard } from "./MiseCard";
import { ComingCard } from "./ComingCard";
import { CoverCard } from "./CoverCard";
import { FirstDayCard } from "./FirstDayCard";
import { FirstStepsCard } from "./FirstStepsCard";
import { FinishedCard, ReadyCard } from "./FinishedCard";
import { KickOffCard, KickReadyCard } from "./KickOffCard";
import { HandedWorkCard } from "./HandedWorkCard";
import { WorkLeftCard } from "./WorkLeftCard";
import { TeamAppsCard } from "./TeamAppsCard";
import { WeekCard } from "./WeekCard";
import { WeekInCard } from "./WeekInCard";
import { TEAMBOARD_APP } from "../state/inboxLogic";
import { handed } from "../state/handWorkStore";
import { newHere } from "../state/newHereStore";
import { NewHereCard } from "./NewHereCard";
import { NextThingCard } from "./NextThingCard";
import { SeasonCard } from "./SeasonCard";
import { StarterCard } from "./StarterCard";
import { sidebarCommand } from "./sidebar/commands";
import { EntryIcon, EntryMenu, SnoozeMenu, type MenuAt } from "./sidebar/rows";
import { SnoozePicker } from "./sidebar/SnoozePicker";
import { askerName } from "./tideAsks";
import { frameUserName } from "./frames/model";
import "./home.css";

/** Opens a view in the empty pane's own column, never over another one; an app already on screen gets a second pane here. */
function openHere(column: number, appId: string, viewId?: string, params?: unknown) {
  const shown = columns(layout.peek()).some((c) => c.appId === appId && (!viewId || c.viewId === viewId));
  return openView({ appId, ...(viewId ? { viewId } : {}), ...(params !== undefined ? { params } : {}), slot: "pane", placement: "replace", column, newInstance: shown });
}

// ------------------------------------------------------------------ the question

/**
 * Asks the Agent what was typed, in this pane; an Agent already on screen takes it where it is. The words go with the open, as
 * the command bar's do (`askAgent`, frame/commands.ts), and `openView` hands them to a view that is already running: sending them
 * again would ask Mini's Agent twice. Another agent app may know only `palette.ask`.
 */
function askHere(column: number, text: string): boolean {
  const agent = agentApp.peek();
  if (!agent) return false;
  const shown = columns(layout.peek()).some((c) => c.appId === agent.id);
  const id = openView({
    appId: agent.id, params: { prompt: text, source: "palette" },
    ...(shown ? { placement: "beside" as const } : { slot: "pane" as const, placement: "replace" as const, column }),
  });
  if (id === null) return false;
  if (agent.id !== MINI.agent) for (const f of framesOf(agent.id)) if (f.ready) post(f, { type: "command", name: "palette.ask", args: { text } });
  return true;
}

/** A plain letter, number or mark: not a chord, Space (it scrolls), or a key something else has used. */
const startsQuestion = (e: KeyboardEvent) => !e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && [...e.key].length === 1 && e.key.trim() !== "";

/** What is typed and not asked yet, by workspace: the page goes when an app opens over it, and the words wait for it to come back. */
const unasked = new Map<string, string>();

function AskLine({ column }: { column: number }) {
  const ws = activeWorkspaceId.value;
  const [text, keep] = useState(() => unasked.get(ws) ?? "");
  const setText = (t: string) => { if (t) unasked.set(ws, t); else unasked.delete(ws); keep(t); };
  const box = useRef<HTMLTextAreaElement>(null);
  // As tall as what is typed, up to the most home.css allows; from there it scrolls.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => { el.style.height = "auto"; if (text) el.style.height = `${el.scrollHeight}px`; };
    measure();
    // A pane that gets narrower breaks the words onto more lines.
    let width = el.clientWidth;
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; measure(); } });
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [text]);
  // With nothing focused, typing starts the question: the box takes the focus as the key goes down, so the letter lands in it.
  useEffect(() => {
    const onType = (e: KeyboardEvent) => {
      const el = box.current;
      if (el && startsQuestion(e) && document.activeElement === document.body && !document.querySelector("[aria-modal=true], dialog[open]")) el.focus();
    };
    document.addEventListener("keydown", onType);
    return () => document.removeEventListener("keydown", onType);
  }, []);
  const agent = agentApp.value;
  // Mini's own is "the Agent"; another goes by its name.
  const name = !agent || agent.manifest.name === "Agent" ? "the Agent" : agent.manifest.name;
  // In a narrow pane the short one, whole, and not the long one cut off.
  const placeholder = useFittingPlaceholder(box, [`Ask ${name} to do something`, `Ask ${name}`]);
  if (!agent) return null;
  const ready = text.trim() !== "";
  const ask = () => { if (ready && askHere(column, text.trim())) setText(""); };
  return (
    <form class="home-ask" onSubmit={(e) => { e.preventDefault(); ask(); }}>
      <span class="home-ask-icon"><AppIcon src={api.iconUrl(agent.id)} size={18} fallback="agent" /></span>
      <textarea ref={box} class="home-ask-input" rows={1} value={text} aria-label={`Ask ${name}`} placeholder={placeholder} autocomplete="off" enterkeyhint="send"
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.isComposing) { e.preventDefault(); ask(); } }} />
      <Button type="submit" kind={ready ? "primary" : ""} size="sm" class="home-ask-go" disabled={!ready}>Ask</Button>
    </form>
  );
}

// ------------------------------------------------------------------ sections

const review = (r: ApprovalRequest) => { reviewRequestId.value = r.id; };

/** The second line after the app's name: the step, the kind of session and the time left, or how long ago it finished. */
function nowLine(row: Exclude<NowRow, { kind: "request" }>): string {
  const says = row.kind === "done" ? row.at && ago(row.at, now.value)
    : row.kind === "live" ? [row.entry.subtitle, row.words].filter(Boolean).join(" · ") : row.kind === "soon" ? row.entry.subtitle : entryDoing(row.entry, now);
  return [appName(row.entry.appId), says].filter(Boolean).join(" · ");
}
/** The words at the end of a row. What is about to start says when there, so the line above does not say it as well. */
const nowState = (row: Exclude<NowRow, { kind: "request" }>): string => (row.kind === "live" ? "Join" : row.kind === "soon" ? row.words : STATE_WORDS[row.kind]);

function NowItem({ row, onMenu }: { row: NowRow; onMenu: OnMenu }) {
  if (row.kind === "request") {
    const r = row.request;
    const from = r.actor.kind === "agent" || r.actor.kind === "app" ? r.actor.appId : null;
    const who = r.actor.kind === "agent" ? appName(r.actor.appId) : askerName(r.actor);
    const seen = glanceRequest({ summary: askSentence(r), actor: who, kindLabel: "Request" }, glanceAudience.value);
    return (
      <li data-flip-key={row.key}>
        <button type="button" class="home-row" data-state="needs" onClick={() => review(r)}>
          <span class="home-row-icon">{from ? <AppIcon src={api.iconUrl(from)} size={18} fallback="shield" /> : <Icon name="shield" size={18} />}</span>
          <span class="home-row-text">
            <span class="home-row-title">{seen.text}</span>
            <span class="home-row-sub">{seen.reduced ? waitText(now.value - row.at) : `${who} · ${waitText(now.value - row.at)}`}</span>
          </span>
          <span class="home-state">Review</span>
        </button>
      </li>
    );
  }
  const e = row.entry;
  return (
    <li data-flip-key={row.key}>
      <button type="button" class="home-row" data-state={row.kind} onClick={() => void sidebarCommand(e, "activate")} {...menuProps(e, onMenu)}>
        <span class="home-row-icon"><EntryIcon e={e} size={18} agentMark={false} /></span>
        <span class="home-row-text">
          <span class="home-row-title">{entryTitle(e)}</span>
          <span class="home-row-sub">{nowLine(row)}</span>
        </span>
        <span class="home-state">{nowState(row)}</span>
      </button>
    </li>
  );
}

function RightNow({ rows, outside = 0, onMenu }: { rows: readonly NowRow[]; /** Rows left out because they are not the project's. */ outside?: number; onMenu: OnMenu }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, NOW_SHOWN);
  useEffect(() => { showHomeRequests(shown.flatMap((r) => (r.kind === "request" ? [r.request.id] : []))); });
  useEffect(() => () => showHomeRequests([]), []);
  const list = useRef<HTMLUListElement>(null);
  // One that was answered fades where it stood. Which rows there are is told whole, so "Show more" is no change of theirs.
  useHomeRows("now", rows.map((r) => r.key));
  useMoreRows(list, all, NOW_SHOWN);
  if (!rows.length && !outside) return null;
  const more = rows.length - NOW_SHOWN;
  return (
    <HomeSection title="Right now" name="now" more={(more > 0 || outside > 0) && (
      <div class="home-sec-more">
        {more > 0 && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${more} more`}</Button>}
        {outside > 0 && <Button size="sm" kind="ghost" title="Show everything" onClick={leaveProject}>{outsideWords(outside, rows.length)}</Button>}
      </div>
    )}>
      {rows.length > 0 && <ul ref={list} class="home-list">{shown.map((r) => <NowItem key={r.key} row={r} onMenu={onMenu} />)}</ul>}
    </HomeSection>
  );
}

/** The second line: where it is, what it came to unless somebody else may be looking, and how long ago. */
const recentLine = (row: Extract<RecentRow, { kind: "entry" }>): string =>
  [row.where, shields(glanceAudience.value) ? "" : row.came, row.at ? ago(row.at, now.value) : ""].filter(Boolean).join(" · ");

function RecentItem({ row, column, onMenu }: { row: RecentRow; column: number; onMenu: OnMenu }) {
  return (
    <li>
      <button type="button" class="home-row" onClick={() => { if (row.kind === "entry") void sidebarCommand(row.entry, "activate"); else openHere(column, row.view.appId, row.view.viewId, row.view.params); }}
        {...(row.kind === "entry" ? menuProps(row.entry, onMenu) : {})}>
        <span class="home-row-icon">
          {row.kind === "entry" ? <EntryIcon e={row.entry} size={18} agentMark={false} />
            : row.view.appId === CORE ? <Icon name={pageIcon(row.view.viewId)} size={18} /> : <AppIcon src={api.iconUrl(row.view.appId)} size={18} fallback="box" />}
        </span>
        <span class="home-row-text">
          <span class="home-row-title">{row.title}</span>
          <span class="home-row-sub">{row.kind === "entry" ? recentLine(row) : openList.value.some((o) => o.appId === row.view.appId) ? "Still open" : "Closed lately"}</span>
        </span>
      </button>
    </li>
  );
}

function Recent({ rows, column, onMenu }: { rows: readonly RecentRow[]; column: number; onMenu: OnMenu }) {
  if (!rows.length) return null;
  return (
    <HomeSection title="Pick up where you left off" name="recent">
      <ul class="home-list home-pairs">{rows.map((r) => <RecentItem key={r.key} row={r} column={column} onMenu={onMenu} />)}</ul>
    </HomeSection>
  );
}

/** Tiles on the page before Library, until the person chooses how many ("Arrange Home"). */
const APPS_MAX = 8;

/** How many tiles stand in a row of the grid now. 0 until it was measured. */
function useAcross(box: { current: HTMLElement | null }, on: boolean): number {
  const [cols, setCols] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !on) return undefined;
    const measure = () => setCols(getComputedStyle(el).gridTemplateColumns.split(" ").filter((w) => /^[\d.]+px$/.test(w)).length);
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [on]);
  return cols;
}

/** `own`: the page the person arranges. Elsewhere (a project's page, a pane beside others) there are eight, and `first` says which lead. */
function Apps({ column, first = [], own = false }: { column: number; /** Apps that come before the others. */ first?: readonly string[]; own?: boolean }) {
  const view = homeView.value, box = useRef<HTMLUListElement>(null), refocus = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const show = own ? view.apps : "few", across = useAcross(box, show === "one" || show === "two");
  const all = own ? appsInOrder(launchable.value, view.first) : ownFirst(launchable.value, first);
  const shown = all.slice(0, appsShown(show, across, APPS_MAX));
  useRowMotion(box, shown.map((a) => a.id));
  useLayoutEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    if (id) box.current?.querySelector<HTMLElement>(`[data-flip-key="${id}"] .home-app`)?.focus();
  });
  const lead = view.first.filter((id) => all.some((a) => a.id === id)), can = own && canArrange.value;
  const step = (id: string, dir: -1 | 1) => {
    const next = moved(lead, id, dir), name = all.find((a) => a.id === id)?.manifest.name ?? "App";
    refocus.current = id;
    if (!arrange((r) => orderFirst(r, next), `Moved ${name}, ${next.indexOf(id) + 1} of ${next.length}`)) refocus.current = null;
  };
  const m = menu && all.find((a) => a.id === menu.id), at = m ? lead.indexOf(m.id) : -1;
  const pick = (act: () => void) => () => { setMenu(null); act(); };
  return (
    <>
      <ul ref={box} class="home-apps">
        {shown.map((a) => {
          const keys = own ? menuAt((x, y) => setMenu({ id: a.id, x, y })) : undefined, moves = can && lead.includes(a.id);
          return (
            <li key={a.id} data-flip-key={a.id}>
              <button type="button" class="home-app" onClick={() => openHere(column, a.id)} {...keys} aria-keyshortcuts={moves ? "Alt+ArrowLeft Alt+ArrowRight" : undefined}
                onKeyDown={(e) => {
                  if (moves && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); step(a.id, e.key === "ArrowLeft" ? -1 : 1); } else keys?.onKeyDown(e);
                }}>
                <span class="home-app-icon"><AppIcon src={api.iconUrl(a.id)} size={28} fallback="box" /></span>
                <span class="home-app-name">{a.manifest.name}</span>
              </button>
            </li>
          );
        })}
        <li data-flip-key="library">
          <button type="button" class="home-app" onClick={() => openCore("library")}>
            <span class="home-app-icon home-app-plain"><Icon name="grid" size={20} /></span>
            <span class="home-app-name">Library</span>
          </button>
        </li>
      </ul>
      {menu && m && (
        <Popover x={menu.x} y={menu.y} width={210} onClose={() => setMenu(null)} label={m.manifest.name}>
          <MenuItem icon="popout" onClick={pick(() => openHere(column, m.id))}>Open</MenuItem>
          {can && <MenuSep />}
          {can && at > 0 && <MenuItem icon="left" shortcut={formatShortcut("Alt+ArrowLeft")} onClick={pick(() => step(m.id, -1))}>Move left</MenuItem>}
          {can && at >= 0 && at < lead.length - 1 && <MenuItem icon="right" shortcut={formatShortcut("Alt+ArrowRight")} onClick={pick(() => step(m.id, 1))}>Move right</MenuItem>}
          {can && (at < 0 ? lead.length < FIRST_MAX && <MenuItem icon="pin" onClick={pick(() => { refocus.current = m.id; arrange((r) => setFirstApps(r, [m.id, ...view.first]), `${m.manifest.name} comes first`); })}>Put first</MenuItem>
            : <MenuItem icon="x" onClick={pick(() => { refocus.current = m.id; arrange((r) => setFirstApps(r, view.first.filter((id) => id !== m.id)), `${m.manifest.name} no longer comes first`); })}>Don't put first</MenuItem>)}
          <MenuItem icon="edit" onClick={pick(() => openArrange("apps"))}>Arrange Home…</MenuItem>
        </Popover>
      )}
    </>
  );
}

// ------------------------------------------------------------------ the page

/** The arrow keys go between the question, the rows and the tiles by where they are; a key something else used is left alone. */
function onPageKey(ev: KeyboardEvent): void {
  if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.isComposing || !ev.key.startsWith("Arrow")) return;
  const page = ev.currentTarget as HTMLElement;
  const stops = [...page.querySelectorAll<HTMLElement>(".home-ask-input, .home-idea, .ha-stop, .home-row, .hkw-open, .hk-more > button, .home-app")];
  const at = stops.indexOf(ev.target as HTMLElement);
  if (at < 0) return;
  // In the question the arrows are the caret's, until it is at the end it is going to.
  const box = stops[at];
  if (box instanceof HTMLTextAreaElement && box.selectionStart !== (ev.key === "ArrowDown" ? box.value.length : ev.key === "ArrowUp" ? 0 : -1)) return;
  const to = nextStop(stops.map((el) => el.getBoundingClientRect()), at, ev.key);
  if (to === null) return;
  ev.preventDefault();
  stops[to]?.focus();
}

/** Views closed lately that can still be named and are not open. */
function closedViews(): EmptyRecent[] {
  return emptyPaneRecents(recents.value, layout.value.items, (appId, viewId) => (appId === CORE ? (resolvePage(viewId).def?.title ?? null) : recentViewName(appById.value.get(appId)?.manifest, viewId)));
}

const dateOf = (t: number) => new Date(t).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });

/** An empty pane beside others: the apps, and nothing else to read. */
export function EmptyPaneApps({ column, note }: { column: number; note?: ComponentChildren }) {
  return (
    <div class="home" data-home-size="small">
      <div class="home-col">
        {note}
        <p class="home-open">Open something here</p>
        <Apps column={column} />
      </div>
    </div>
  );
}

/** Home pages on screen in this window. */
let homes = 0;

export function Home({ column, note }: { column: number; /** A line about this pane itself, above everything (ForkBranch.tsx). */ note?: ComponentChildren }) {
  // The rows are the sidebar's, which a narrow or popped-out window does not mount.
  useEffect(() => { wireSidebar(); }, []);
  const page = useRef<HTMLDivElement>(null), col = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = page.current;
    el?.addEventListener("keydown", onPageKey);
    return () => el?.removeEventListener("keydown", onPageKey);
  }, []);
  // A row that goes while it has the keyboard (pressed and read, or a teammate left) hands it to the one next to it.
  useKeepFocus(page);
  const t = now.value;
  // Titles stay off the page while Mini is locked or the person is presenting; the page itself stays.
  const quiet = lockedNow.value || audienceContext.value.presenting;
  // The project's page only while nobody else may be looking; its things then are as they are in the sidebar.
  const p = !quiet && onlyYou.value ? currentProject.value : null;
  // How the person arranged the page (state/homeArrange.ts). A project's page keeps its own order.
  const view = homeView.value, shows = (id: HomePartId) => !!p || !view.hidden.has(id);
  // The team's news and shelf belong to the place the window is in, which is the project only in the team's own space for it.
  const team = !quiet && (!p || (!!p.team && activeContext.value?.project === p.team));
  const live = quiet ? null : nowRows(entries.value, pendingRequests.value, t, new Set(layout.value.items.map((i) => i.appId)));
  const mine = p && live && projectNow(p, live.rows);
  const atWork = live ? entries.value.filter((e) => live.covers.has(keyOf(e))) : [];
  const working = (thing: Thing) => atWork.some((e) => sameThing(thing, { ...e, title: entryTitle(e) }));
  // The welcome and a teammate's handed over work say who gave this person a task, and the welcome lists the first things of the shelf.
  const welcome = team ? newHere.value?.things ?? [] : [], over = team ? handed.value?.overs ?? [] : [];
  const givenAbove = new Set([...welcome.flatMap((w) => (w.kind === "task" && w.given ? [w.taskId] : [])), ...over.flatMap((o) => o.tasks.map((task) => task.id))]);
  // What "Your work across workspaces" lists is not said again under it.
  const listed = !p && !quiet && shows("across") ? acrossListed.value : null;
  const news = useTeamNews(team && (!!p || shows("team")), working, t, page, (thing) => givenAbove.has(thing.key) && thing.appId === TEAMBOARD_APP, listed?.works);
  // One thing, one row: what "With your team" shows is not on the shelf here, and what either shows is not in "Pick up" as well, and neither is
  // what the next thing's card or the day's list shows, or what the person keeps on Home (state/homeKeptStore.ts).
  // A part the person hid takes nothing from the others.
  const above = listedAbove(shows("next"), shows("today"));
  const shelf = shelfShown(team && shows("shelf") ? shelfRows.value : [], (r) => working(r) || welcome.some((w) => w.kind === "shelf" && w.entryId === r.id) || news.things.some((n) => n.appId === r.appId && n.key === r.key));
  const things: readonly Thing[] = [...news.things, ...shelf.rows];
  const withTeam = (row: Parameters<typeof sameThing>[1], key?: string) => things.some((thing) => (thing.appId === row.appId && thing.key === key) || sameThing(thing, row));
  const covers = live && new Set([...live.covers, ...entries.value.filter((e) => !e.private && !e.redacted && (withTeam(e) || (e.appId === TEAMBOARD_APP && listed?.tasks.has(e.id)) || above.entry(e) || (shows("kept") && isKept(e)))).map(keyOf)]);
  const recent = covers && !p ? recentRows(entries.value, closedViews().filter((v) => !above.view(v) && !withTeam({ appId: v.appId, id: "", title: v.name }, sharedKeyOf(v.params) ?? undefined)), covers, t, appName) : [];
  const waits = (mine ?? live)?.rows.filter((r) => r.kind === "request" || r.kind === "needs").length ?? 0;
  // What is new in the person's projects, since they were last in each.
  const projectNews = live ? newsOfProjects(live, t) : [];
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [partMenu, setPartMenu] = useState<(PartMenuAt & { drawn: string[] }) | null>(null);
  const user = frameUserName.value;
  const desk = deskHourOn.value;
  // Sections that change place slide there, and one that is hidden fades: an answer to a press, here or in the panel.
  useRowMotion(col, view.order.filter((id) => !view.hidden.has(id)), { selector: '[data-flip-key^="part:"]' });
  const arranging = !p && !!arrangingHome.value, tune = useRef<HTMLSpanElement>(null);
  // The panel goes with the page. The page may be drawn anew (another workspace, a pane that was just put away): then it stays.
  useEffect(() => { homes++; return () => { homes--; setTimeout(() => { if (!homes) arrangingHome.value = null; }); }; }, []);
  useEffect(() => { if (p) arrangingHome.value = null; }, [!!p]);
  const closeArrange = () => { arrangingHome.value = null; tune.current?.querySelector("button")?.focus(); };
  const openPartMenu = (part: string, title: string, x: number, y: number) =>
    setPartMenu({ part, title, x, y, drawn: [...(col.current?.querySelectorAll<HTMLElement>(".home-ideas, [data-home]") ?? [])].map((el) => el.dataset.home ?? "ideas") });
  // What there is to arrange for this person, here: a part of a lab that is off, or of a team in a personal workspace, is not named.
  const inTeam = team && !!teamPlace(), isHere: Partial<Record<HomePartId, boolean>> = {
    ideas: agentApp.value?.id === MINI.agent && homeIdeas(launchable.value.map((a) => a.id), entries.value, homeIdeasOff.value).length > 0,
    across: labAcrossDay.value, kept: labKeptOnHome.value, projects: labProjects.value, today: desk,
    team: inTeam, polls: inTeam, looks: inTeam, goals: inTeam, shelf: inTeam,
  };
  // Every part by its id (state/homeParts.ts). One with nothing in it draws nothing.
  const parts: Record<HomePartId, () => ComponentChildren> = {
    ideas: () => <HomeIdeas ask={(text) => { askHere(column, text); }} />,
    next: () => <><SeasonCard /><MiseCard /><NextThingCard /><StarterCard /><InviteCard quiet={quiet === true} /></>,
    across: () => <HomeAcross open={(appId, params, view) => openHere(column, appId, view, params)} />,
    kept: () => <HomeKept />,
    now: () => live && <RightNow rows={live.rows} onMenu={setMenu} />,
    team: () => <WithTeam news={news} />,
    polls: () => <HomePolls quiet={!team} />,
    looks: () => <HomeLookBacks quiet={!team} />,
    goals: () => <HomeGoals quiet={!team} />,
    projects: () => <YourProjects news={projectNews} />,
    shelf: () => <HomeShelf {...shelf} />,
    today: () => desk && <DeskToday column={column} />,
    recent: () => <Recent rows={recent} column={column} onMenu={setMenu} />,
    apps: () => <HomeSection title="Apps" name="apps"><Apps column={column} own /></HomeSection>,
  };
  const draw = (id: HomePartId) => <Fragment key={id}>{parts[id]()}</Fragment>;
  const blocks = blocksOf(view), leads = blocks[0]?.kind === "wide" && blocks[0].id === "ideas", firstLists = blocks.findIndex((b) => b.kind === "lists");
  return (
    <>
    <div ref={page} class="home" data-home-size="full" data-in-project={p ? "" : undefined}>
      {desk && <HourLight />}
      <HomeColumn.Provider value={col}>
      <PartMenu.Provider value={p || quiet ? null : { on: partMenu?.part ?? null, open: openPartMenu }}>
      <div ref={col} class="home-col">
        {p ? <ProjectHello p={p} /> : (
          <header class={`home-head${view.cover ? " home-covered" : ""}`} data-cover={view.cover ?? undefined} data-cover-size={view.cover ? (view.tall ? "tall" : "small") : undefined}>
            {view.cover && <span class="home-cover"><CoverArt id={view.cover} /></span>}
            <div class="home-hello">
              <h2 class="home-hi">{greetingLine(t, user === "You" ? null : user)}</h2>
              <p class="home-date"><time>{dateOf(t)}</time></p>
              {!quiet && <ProjectPageLine />}
            </div>
            {desk && <HourArc />}
            <span ref={tune} class="home-tune"><IconButton icon="edit" size={15} label="Arrange Home" expanded={arranging} onClick={() => { if (arranging) closeArrange(); else openArrange(); }} /></span>
          </header>
        )}
        {note}
        <AskLine key={`${activeWorkspaceId.value}:${agentApp.value?.id}`} column={column} />
        {!p && leads && draw("ideas")}
        {/* What belongs to the place the window is in: also in a team's project, in the team's own space for it. */}
        {(!p || team) && (
          <>
            <NewHereCard quiet={quiet === true} />
            <CoverCard quiet={quiet === true} />
            <HandedWorkCard quiet={quiet === true} />
            <FinishedCard quiet={quiet === true} />
            <KickOffCard quiet={quiet === true} />
            <FirstStepsCard quiet={quiet === true} />
            <FirstDayCard quiet={quiet === true} />
            <WorkLeftCard quiet={quiet === true} />
            <ReadyCard quiet={quiet === true} />
            <ComingCard quiet={quiet === true} />
            <WeekCard quiet={quiet === true} />
            <WeekInCard quiet={quiet === true} />
            <TeamAppsCard quiet={quiet === true} />
            <KickReadyCard quiet={quiet === true} />
          </>
        )}
        {p ? (
          <>
            <div class="home-startline"><ProjectStart p={p} /><ElsewhereLine news={projectNews} here={p.id} /></div>
            {mine && <RightNow key={`now:${p.id}`} rows={mine.rows} outside={mine.outside} onMenu={setMenu} />}
            <HomeAhead key={`ahead:${p.id}`} p={p} page={page} open={(appId, params) => openHere(column, appId, undefined, params)} />
            <InProject key={`in:${p.id}`} p={p} onMenu={setMenu} />
            <WithTeam news={news} />
            <HomePolls quiet={!team} />
            <HomeLookBacks quiet={!team} />
            <HomeGoals quiet={!team} />
            <HomeShelf {...shelf} />
            <HomeSection title="Apps" name="apps"><Apps column={column} first={appsOf(p)} /></HomeSection>
          </>
        ) : blocks.slice(leads ? 1 : 0).map((b, i) => (b.kind === "wide" ? draw(b.id) : (
          <Fragment key={`lists:${i}`}>
            {shows("kept") && i + (leads ? 1 : 0) === firstLists && <KeepHere />}
            {/* What is going on beside where to pick up, when there is both and the pane is wide enough (home.css). */}
            <div class="home-main">
              <div class="home-side">{b.left.map(draw)}</div>
              {b.right.length > 1 || b.left[0] === "recent" ? <div class="home-side" data-second="">{b.right.map(draw)}</div> : b.right.map(draw)}
            </div>
          </Fragment>
        )))}
        <div class="sr-only" role="status">{waits ? `${waits} waiting on you` : ""}</div>
      </div>
      </PartMenu.Provider>
      </HomeColumn.Provider>
      {menu && !menu.snooze && <EntryMenu m={menu} onClose={() => setMenu(null)} onSnooze={setMenu} />}
      {menu?.snooze && !menu.pick && <SnoozeMenu e={menu.e} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onPick={() => setMenu({ ...menu, pick: true })} />}
      {menu?.snooze && menu.pick && <SnoozePicker e={menu.e} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onBack={() => setMenu({ ...menu, pick: false })} />}
      {partMenu && <HomePartMenu m={partMenu} drawn={partMenu.drawn} onClose={() => setPartMenu(null)} />}
    </div>
    {arranging && <HomeArrange page={col} listed={view.order.filter((id) => isHere[id] !== false)} onClose={closeArrange} />}
    </>
  );
}
