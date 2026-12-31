// Activity (A5): the summary (an overview, one week beside the last, one day), saved views, filterable table, event sheet, export.
// docs/design/activity-page.md says how the parts go together.
// Round two hundred and ninety-two: with a thousand events loaded, each cell (`Kept`) is drawn again only when its event or what it
// reads besides changes, so a new event arriving draws the rows the log's head brought, not every row; the Time column's full date
// comes from a kept formatter (`fullTime`), and the search reads each event's words once (`applyFilter`).
// Round two hundred and ninety-five: new events are merged into the events the page holds (`mergeEvents`), so none it showed leaves
// the list until the page is opened again.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { memo } from "preact/compat";
import type { ActionInfo, ActivityEvent } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { Button, Empty, ErrorCard, ErrorNote, Field, HeatGrid, Icon, IconButton, KV, PageHead, Pill, SegBar, Segmented, Select, Sheet, Stat, Table, formatShortcut } from "@mini/kit";
import { api } from "../../api/client";
import { appWords } from "../../state/askWords";
import { actorGroup, actorIcon, actorLabel, actorSub } from "../common/actors";
import { appNames, useApps, useContexts } from "../common/data";
import { DenialCard } from "../common/DenialCard";
import { denialTarget, readDenial } from "../common/denial";
import { orgName, workspaceName } from "../common/scopes";
import { labCopyCall, labPremended } from "../../state/labSignals";
import { isWindowCall } from "../../state/windowCalls";
import { copyCallLine, toggleCalls, useCallsShown } from "../../frame/callView";
import { SHOW_CALLS_KEY } from "../../frame/palette/callToggle";
import { openLedgerLinkOr } from "../../frame/PaneTouch";
import { activityCall, callOrigin, type KnownAction } from "./calls";
import { SaidWhenSettled } from "../common/said";
import { clock, dayHeading, fullTime, plural } from "../common/format";
import { useLoad, useSettleSm, useVisiblePoll, useWatch } from "../common/hooks";
import { activityTick } from "../../state";
import { AppIcon, Body, ErrorState, Loading, Page } from "../common/ui";
import type { PageProps } from "../common/shell";
import "../common/techDetails.css";
import "./activity.css";
import "./when.css";
import { DayCard } from "./DayCard";
import { ExportMenu } from "./ExportMenu";
import { WeekCard } from "./WeekCard";
import { clockParam, dayKey, dayOf, dayShort, hourName, readDay, readRange } from "./day";
import { useOlderMatches } from "./older";
import { whyFailed } from "./whyFailed";
import { RowMenu, type RowAct } from "./RowMenu";
import { useRunMarks } from "./runTitles";
import { NewDot, Stories, storyTitle } from "./ByTask";
import { storiesOf } from "./stories";
import { copyWords } from "./around";
import { CatchUpCard } from "./CatchUpCard";
import { useNews } from "./seen";
import { EventAround, EventLately, EventSteps } from "./EventMore";
import { QuickFilters } from "./QuickFilters";
import { EVERYTHING, QUICK, WITHOUT_MAX, loadSaved, readResult, unquoted, type Picked, type ResultFilter } from "./views";
import { keepView, readView, type ActivityView } from "./view";
import { FALLBACK_POLL_MS, GAP_READS_MAX, applyFilter, boundsOf, busiestWeekday, callLineShown, eventDetailShown, eventWhatShown, exactly, externalAgents, finds, foldRepeats, gapFilled, headGapFrom, heatDays, heatTitles, isLookUp, isNewer, isNews, kindLabel, mergeEvents, mostActive, readWho, resultView, ruleFromEvent, summarize, whoOptions, whyShown, type ActorFilter, type RangeKey, eventLine } from "./logic";

const ACTIVITY_CHUNK_SIZE = 60;
/** Rows that fill the list on a tall window, and how many older chunks are read to get there past folded look-ups. */
const LIST_SCREENFUL = 25;
/** The same by task: a job stands for several rows. */
const JOBS_SCREENFUL = 12;
const READ_ON_MAX = 5;
const RANGES: { value: RangeKey; label: string }[] = [{ value: "today", label: "Today" }, { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }, { value: "90d", label: "Last 90 days" }];
/** The heat grid's weeks. */
const WEEKS = 20;

/**
 * Round two hundred and ninety-two: a cell drawn again only when its event, or something else it reads (`deps`), changes. An event
 * in the log is never changed, and a read of the log gives new objects only for the events it read, so the same object shows the
 * same words; `deps` names everything else `draw` reads (the day today, the app names, a lab's switch, Show calls). Round two hundred
 * and ninety-five: an event the page holds keeps its object until a read brings it again, so an event the host changed in place is
 * drawn again with the read that brings it.
 */
const Kept = memo(function Kept({ e, draw }: { e: ActivityEvent; deps: readonly unknown[]; draw: (e: ActivityEvent) => ComponentChildren }) {
  return <>{draw(e)}</>;
}, (a, b) => a.e === b.e && a.deps.length === b.deps.length && a.deps.every((d, i) => d === b.deps[i]));

export function ActivityPage(props: PageProps) {
  const events = useLoad(() => api.activity({ limit: ACTIVITY_CHUNK_SIZE }), [], { cacheKey: "activity:head" });
  const stats = useLoad(() => api.activityStats(WEEKS, { tz: clockParam(Date.now() - (WEEKS * 7 + 1) * 86_400_000) }), [], { cacheKey: "activity:stats:20" });
  // A host that counts in this computer's own days can also tell of one day and of one week beside another; an older one cannot.
  const tells = !!stats.data?.local;
  const apps = useApps();
  // Who (AGT-56): Mini's agent and each external agent by name. The connected list only adds names; it is read once.
  const connected = useLoad(() => api.agents().catch(() => []), [], { cacheKey: "activity:agents" });
  // Round two hundred and ninety-five: every event the page has shown, newest first, each once. Each read of the log (its newest
  // 60 when new events arrive, an older chunk as the person scrolls, the events between when more than 60 landed at once) is
  // merged in by id, so an event pushed out of the newest 60 stays in the list, and the next older chunk is read from the oldest
  // event held. A held event the read did not bring keeps its object, so its cells are not drawn again.
  const held = useRef<readonly ActivityEvent[]>([]);
  const gaps = useRef<ActivityEvent[]>([]);
  const [heldAt, setHeldAt] = useState(0);
  const [exhausted, setExhausted] = useState(false);
  const loadingOlder = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const hasMoreOlder = !exhausted && (events.data?.length ?? 0) >= ACTIVITY_CHUNK_SIZE;
  const all = useMemo(() => {
    const read = events.data ?? [];
    const from = headGapFrom(held.current, read, ACTIVITY_CHUNK_SIZE);
    if (from) gaps.current.push(from);
    held.current = mergeEvents(held.current, read);
    return held.current;
  }, [events.data, heldAt]);
  const take = (read: readonly ActivityEvent[]) => {
    const next = mergeEvents(held.current, read);
    if (next === held.current) return;
    held.current = next;
    setHeldAt((n) => n + 1);
  };
  // More than 60 landed since the last read: read on from the oldest of the newest 60 until the reads meet what is held.
  const fillGap = async (from: ActivityEvent) => {
    let at = from;
    for (let n = 0; n < GAP_READS_MAX; n++) {
      let read: ActivityEvent[];
      try {
        read = await api.activity({ before: at.at, beforeId: at.id, limit: ACTIVITY_CHUNK_SIZE });
      } catch {
        // Tried again with the next read of the log's newest events.
        if (alive.current) gaps.current.push(at);
        return;
      }
      if (!alive.current) return;
      const filled = gapFilled(held.current, at, read, ACTIVITY_CHUNK_SIZE);
      take(read);
      const last = read[read.length - 1];
      if (filled || !last || !isNewer(at, last)) return;
      at = last;
    }
  };
  useEffect(() => {
    for (const from of gaps.current.splice(0)) void fillGap(from);
  }, [events.data]);
  const loadOlder = async () => {
    if (loadingOlder.current || !hasMoreOlder || !all.length) return;
    const last = all[all.length - 1];
    if (!last) return;
    loadingOlder.current = true;
    try {
      const next = await api.activity({ before: last.at, beforeId: last.id, limit: ACTIVITY_CHUNK_SIZE });
      if (!next.length) {
        setExhausted(true);
        return;
      }
      take(next);
      if (next.length < ACTIVITY_CHUNK_SIZE) setExhausted(true);
    } catch {
      // Keep already-loaded rows intact; scrolling again retries automatically.
    } finally {
      loadingOlder.current = false;
    }
  };

  const routeWho = readWho(props.params?.who);
  const [actor, setActor] = useState<ActorFilter>(routeWho ?? "all");
  useEffect(() => { if (routeWho) setActor(routeWho); }, [routeWho]);
  const [app, setApp] = useState(typeof props.params?.app === "string" ? (props.params.app as string) : "");
  const [q, setQ] = useState("");
  const [range, setRangeKey] = useState<RangeKey>("30d");
  const [result, setResult] = useState<ResultFilter>(readResult(props.params?.result) ?? "all");
  const [hours, setHours] = useState<readonly [number, number] | undefined>();
  const [week, setWeek] = useState(false);
  const day = dayOf(range);
  // The range to go back to when a day is left.
  const lastRange = useRef<RangeKey>("30d");
  const setRange = (next: RangeKey) => { if (!dayOf(range)) lastRange.current = range; setHours(undefined); setRangeKey(next); };
  const goDay = (d: string) => setRange(`day:${d}`);
  const [without, setWithout] = useState<readonly string[]>([]);
  const out = without.join("\0");
  const picked: Picked = { actor, app, q, range, result, without };
  const pick = (p: Picked) => { setWithout(p.without ?? []); setActor(p.actor); setApp(p.app); setQ(p.q); setRange(p.range); setResult(p.result); };
  // A link: a saved view, or what it names one by one (`day`, `range`, `week`, `result`, `app`; `who` is above). `ask` is a row of the
  // command bar: it starts from everything, and tells one press from the same one again.
  const link = props.params;
  useEffect(() => {
    const saved = link?.saved ? loadSaved().find((v) => v.id === link.saved) : undefined;
    const linkedDay = readDay(link?.day), linkedRange = linkedDay ? `day:${linkedDay}` as const : readRange(link?.range), linkedResult = readResult(link?.result);
    if (saved || link?.ask !== undefined) pick(saved ?? EVERYTHING);
    if (linkedResult) setResult(linkedResult);
    if (linkedRange) setRange(linkedRange);
    if (link?.week) { setWeek(true); if (day && !linkedRange) setRange(lastRange.current); }
    if (typeof link?.app === "string") setApp(link.app);
  }, [link?.saved, link?.day, link?.range, link?.week, link?.result, link?.app, link?.ask, link?.at]);
  const [sel, setSel] = useState<string | undefined>();
  const [view, setView] = useState<ActivityView>(() => readView(props.params?.view));
  useEffect(() => { if (props.params?.view !== undefined) setView(readView(props.params.view)); }, [props.params?.view]);
  const byTask = view === "tasks";

  // New rows arrive with the host's `activity.appended` events (the shell bumps `activityTick`), so reload on the tick, not on a timer.
  // Several events can land together: reload once. A slow poll stays as the fallback for a dropped socket.
  const reloadTimer = useRef<ReturnType<typeof setTimeout>>();
  const [tick, setTick] = useState(0);
  const refresh = () => { void events.reload(); void stats.reload(); setTick((n) => n + 1); };
  useWatch(() => activityTick.value, () => { clearTimeout(reloadTimer.current); reloadTimer.current = setTimeout(refresh, 400); });
  useVisiblePoll(refresh, FALLBACK_POLL_MS);
  useEffect(() => () => clearTimeout(reloadTimer.current), []);
  // Copy as call (labs.copycall): the log is the call stream. Each action call can give its `mini call` line (placeholders from
  // the catalog's input schema, never what it was given) and says where it came from when Mini knows. Nothing here runs a call.
  const callOn = labCopyCall.value;
  const callsShown = useCallsShown();
  const catalog = useLoad(() => (callOn ? api.actions() : Promise.resolve([] as ActionInfo[])), [callOn, apps.data?.length]);
  const actionMap = useMemo(() => {
    const m = new Map<string, KnownAction>();
    for (const x of apps.data ?? []) {
      for (const a of x.manifest.actions ?? []) m.set(`${x.id}\0${a.id}`, a);
    }
    for (const a of catalog.data ?? []) m.set(`${a.appId}\0${a.id}`, a);
    return m;
  }, [catalog.data, apps.data]);
  const actionOf = (appId: string, id: string): KnownAction | undefined => actionMap.get(`${appId}\0${id}`);
  const callOf = (e: ActivityEvent) => (callOn ? activityCall(e, actionOf) : null);
  const originOf = (e: ActivityEvent) => (callOn ? callOrigin(e, isWindowCall) : null);
  const routeId = typeof props.params?.id === "string" && props.params.id ? (props.params.id as string) : typeof props.params?.sub === "string" && props.params.sub ? (props.params.sub as string) : undefined;
  useEffect(() => { if (routeId) setSel(routeId); }, [routeId]);

  const names = useMemo(() => appNames(apps.data), [apps.data]);
  const nameOf = (id: string) => names[id] ?? appWords(id);
  const tree = useContexts();
  const lineOf = (e: ActivityEvent) => eventLine(e, names, (id) => workspaceName(tree.data ?? undefined, id));
  // What happened since the person last looked (seen.ts), and the list with only that: on the overview, since a day or a week says its own.
  const news = useNews(all, take);
  const [onlyNew, setOnlyNew] = useState(false);
  const [reveal, setReveal] = useState<{ key: string; n: number }>();
  const after = onlyNew && news.sum && !day && !week ? news.from : undefined;
  const filter = { actor, app, q, range, result, hours, after, without };
  const near = useMemo(() => applyFilter(all, filter), [all, actor, app, q, range, result, hours, after, out]);
  // What the other filters leave, for the numbers on the quick filters.
  const within = useMemo(() => (result === "all" ? near : applyFilter(all, { ...filter, result: "all" })), [near]);
  // Once the page holds the log back to where the time picked begins, nothing older can match, so there is nothing more to read.
  const oldestHeld = all[all.length - 1];
  const unread = hasMoreOlder && (!oldestHeld || oldestHeld.at >= boundsOf(filter).since);
  // A search or a filter goes on through the events the page has not read (older.ts), so "No events match" is true of the log.
  const filtering = (!!q.trim() || actor !== "all" || !!app || result !== "all" || !!day || after !== undefined || !!out) && unread;
  const pickedKey = `${actor}\0${app}\0${range}\0${result}\0${hours ?? ""}\0${after ?? ""}\0${out}`;
  const older = useOlderMatches(filtering ? `${pickedKey}\0${q.trim().toLowerCase()}` : "", filter, oldestHeld, near.length, tells);
  const matching = useMemo(() => (older.found.length ? [...mergeEvents(near, older.found)] : near), [near, older.found]);
  const moreRows = filtering ? older.more : unread, readMore = filtering ? older.next : loadOlder;
  // Reads made in the person's own name are folded away until asked for. A search looks through them too.
  const [lookUps, setLookUps] = useState(false);
  const folding = !lookUps && !q.trim();
  const rows = useMemo(() => (folding ? matching.filter((e) => !isLookUp(e)) : matching), [matching, folding]);
  const folded = matching.length - rows.length;
  const { rows: listed, repeats } = useMemo(() => foldRepeats(rows, lineOf), [rows]);
  const stories = useMemo(() => (byTask ? storiesOf(rows) : []), [rows, byTask]);
  const tasks = useMemo(() => [...stories, ...(news.sum?.leads ?? [])].flatMap((s) => (s.task ? [s.task] : [])), [stories, news.sum]);
  const marks = useRunMarks(byTask || !!news.sum, tasks);
  const enough = byTask ? stories.length >= JOBS_SCREENFUL : !folded || listed.length >= LIST_SCREENFUL;
  // A chunk of the log can be look-ups alone, which adds no row to scroll to: read on until the list has a screenful, a few
  // chunks at most for each press or filter.
  const readOn = useRef(0);
  useEffect(() => { readOn.current = 0; }, [folding, pickedKey, byTask]);
  useEffect(() => {
    if ((!folding && !byTask) || enough || !moreRows || readOn.current >= READ_ON_MAX || loadingOlder.current || older.looking) return;
    readOn.current++;
    void readMore();
  }, [folding, enough, moreRows, older.looking, all]);
  const sum = useMemo(() => summarize(stats.data, all), [stats.data, all]);
  const top = useMemo(() => mostActive(lookUps ? all : all.filter((e) => !isLookUp(e)), range), [all, range, lookUps]);
  const grid = useMemo(() => heatDays(stats.data?.days ?? []), [stats.data?.days]);
  const gridTitles = useMemo(() => heatTitles(stats.data?.days ?? []), [stats.data?.days]);
  const busy = useMemo(() => busiestWeekday(stats.data?.days ?? []), [stats.data?.days]);
  // One opened from another's sheet can be in neither: its hour was read for that sheet alone.
  const [beside, setBeside] = useState<ActivityEvent>();
  const selected = useMemo(() => (sel ? all.find((e) => e.id === sel) ?? older.found.find((e) => e.id === sel) ?? (beside?.id === sel ? beside : undefined) : undefined), [all, sel, older.found, beside]);
  // Previous and next go as the list behind the sheet does: down its rows, or on through the steps of the job.
  const order = useMemo(() => {
    if (!sel) return [];
    const job = byTask ? stories.find((s) => s.events.some((e) => e.id === sel)) : undefined;
    return job ? job.events.map((e) => e.id).reverse() : listed.map((e) => e.id);
  }, [sel, byTask, stories, listed]);
  // Pre-mended, STA-07: a refused action says which rule stopped it and opens that rule in the Trust ledger.
  const denial = labPremended.value && selected?.result === "denied" ? readDenial(selected.detail?.error) : undefined;
  // Pre-mended (STA-14, STA-17, STA-21 in the record): a failed action says why, what is safe and the one thing to do. Its
  // one button only opens a page; nothing here runs the action again.
  // Round two hundred and sixty-six: shown with a card or routing number in the host's or app's own words masked.
  const whyFailedAt = labPremended.value && selected && !denial ? whyFailed(selected) : undefined;
  const why = whyFailedAt ? whyShown(whyFailedAt) : undefined;
  const whyFix = why?.fix;
  const total = sum.allowed + sum.denied;
  const selCall = selected ? callOf(selected) : null;
  const selOrigin = selected ? originOf(selected) : null;

  const who = useMemo(() => whoOptions(externalAgents(all, connected.data ?? [])), [all, connected.data]);
  // A link to one agent that the log and the list do not know yet still filters, under its id.
  const whoItems = useMemo(() => (who.some((o) => o.value === actor) ? who : [...who, { value: actor, label: actor === "agent" ? "Any agent" : actor.startsWith("ext:") ? actor.slice(4) : actor }]), [who, actor]);
  const appOptions = useMemo(() => [{ value: "", label: "Any app" }, ...[...new Set([...all, ...older.found].map((e) => e.appId).concat(app).filter(Boolean) as string[])].map((id) => ({ value: id, label: names[id] ?? appWords(id) }))], [all, older.found, app, names]);

  // Round two hundred and ninety-two: what each column's cells read besides their event; a change draws that column's cells again.
  // "Today" and "Yesterday" move at midnight, so the Time column reads the day itself.
  const premended = labPremended.value;
  // With one day picked the page says which, so a row gives the time alone.
  const timeDeps = [new Date().toDateString(), !!day, news.from];
  const whoDeps = [names, callOn];
  const whatDeps = [names, tree.data, callsShown, callOn, actionMap];
  const resultDeps = [premended];
  // Round two hundred and ninety-two: a new search or filter shows its first rows at once and the rest ahead of scroll, as the first
  // open does, instead of drawing at once every row the table had grown to (clearing a search with 1,000 loaded drew about 900).
  const filterKey = `${pickedKey}\0${q}\0${lookUps}`;
  // Another person, app or time picked settles the list into place; typing in the search and new events do not move it.
  const table = useRef<HTMLDivElement>(null);
  useSettleSm(table, `${pickedKey}\0${view}`);

  // The grid's cells in order: a Monday first, so the days begin after the ones that only fill the first week.
  const dates = useMemo(() => (stats.data?.days ?? []).map((d) => d.date).sort(), [stats.data?.days]);
  const dayCell = day ? dates.indexOf(day) : -1;
  const pad = grid.length - dates.length;
  const tab = day ? "day" : week ? "week" : "all";
  const fromGrid = useRef(false);
  const goTab = (t: "all" | "week" | "day") => {
    fromGrid.current = false;
    if (t === "day") { goDay(dayKey(Date.now())); return; }
    setWeek(t === "week");
    if (day) setRange(lastRange.current);
  };
  const ranges = [...RANGES, ...(day ? [{ value: range, label: dayShort(day) }] : []), ...(tells && !day ? [{ value: "one" as RangeKey, label: "One day…" }] : [])];
  // The filters in words, for the head of a report.
  const filterWords = [day ? dayShort(day) : undefined, hours ? `${hourName(hours[0])} to ${hourName(hours[1])}` : undefined, actor !== "all" ? whoItems.find((o) => o.value === actor)?.label : undefined, app ? names[app] ?? appWords(app) : undefined, QUICK.find((x) => x.id === result)?.label, after !== undefined ? "new since you last looked" : undefined, q.trim() ? `“${unquoted(q)}”` : undefined, out ? `without ${without.map(nameOf).join(", ")}` : undefined].filter(Boolean).join(", ");

  // The menu of a line. Only what narrows from here is offered: not the app that is picked already, and nothing twice.
  const actsOf = (e: ActivityEvent): RowAct[][] => {
    const own = e.appId ?? (e.actor.kind === "app" ? e.actor.appId : undefined), words = lineOf(e);
    const who: ActorFilter = e.actor.kind === "user" ? "you" : e.actor.kind === "agent" ? "mini-agent" : e.actor.kind === "external" ? `ext:${e.actor.agentId}` : e.actor.kind;
    const whoWords = whoItems.find((o) => o.value === who)?.label;
    return [
      [
        { icon: "eye", label: "Show details", run: () => setSel(e.id) },
        ...(e.task ? [{ icon: "agent", label: "Open run", run: () => props.openApp(MINI.agent, "main", { run: e.task }) }] : []),
      ],
      [
        ...(own && app !== own ? [{ icon: "filter", label: `Only ${nameOf(own)}`, run: () => pick({ ...picked, app: own, without: without.filter((x) => x !== own) }) }] : []),
        ...(whoWords && actor !== who && e.actor.kind !== "app" ? [{ icon: actorIcon(e.actor), label: `Only ${whoWords === "You" ? "what you did" : whoWords}`, run: () => pick({ ...picked, actor: who }) }] : []),
        ...(finds(e, words) && q.trim() !== exactly(words) ? [{ icon: "search", label: "More like this", run: () => pick({ ...picked, app: own ?? "", q: exactly(words), without: without.filter((x) => x !== own) }) }] : []),
        ...(own && app !== own && without.length < WITHOUT_MAX ? [{ icon: "eyeoff", label: `Leave out ${nameOf(own)}`, run: () => pick({ ...picked, without: [...without, own] }) }] : []),
      ],
      [{ icon: "shield", label: "Make a rule…", run: () => props.navigate("settings", { section: "agent", newRule: ruleFromEvent(e) }) }],
    ];
  };
  const eventById = (id: string) => all.find((e) => e.id === id) ?? older.found.find((e) => e.id === id);

  const nothing = <Empty icon="history" title={folded ? "Nothing but look-ups" : all.length ? "No events match" : "No activity yet"} sub={folded ? "Mini only read things in this time. Show the look-ups to see each one." : all.length ? "Try a wider time range or clear the search." : "Everything agents and apps do is recorded here."} action={all.length ? <Button onClick={() => { pick({ ...EVERYTHING, range: "90d" }); }}>Clear filters</Button> : undefined} />;

  return (
    <Page>
      <Body max={1180}>
        <PageHead icon="history" title="Activity" sub="Everything people, agents and apps did. Mini keeps 90 days."
          right={tells && all.length > 0 ? <Segmented label="How your time with Mini went" value={tab} onChange={goTab} items={[{ value: "all", label: "Overview" }, { value: "week", label: "Week by week" }, { value: "day", label: "One day" }]} /> : undefined} />
        {/* The summary shows once there is something to sum: an empty or loading log shows the list's own state alone. */}
        {all.length > 0 && (tells && day ? <DayCard takeFocus={fromGrid.current} day={day} onDay={goDay} names={names} filter={filter} tick={tick} onNarrow={(n) => { setActor(n.actor); setApp(n.app); setResult(n.result ?? "all"); setHours(n.hours); }} />
          : tells && week ? <WeekCard names={names} filter={filter} tick={tick} onPick={(n) => { if (n.actor !== undefined) setActor(n.actor); if (n.app !== undefined) setApp(n.app); if (range !== "7d") setRange("7d"); }} />
          : <div class="act-sum"><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: "var(--sp-3)" }}>
          <div class="card" style={{ padding: "var(--sp-4)" }}>
            <div class="act-h"><span>Actions</span><span class="muted">Last 20 weeks</span></div>
            <div style={{ marginTop: "var(--sp-2)" }}><Stat n={sum.actions.toLocaleString()} unit={sum.actions === 1 ? "action" : "actions"} label={busy ? `Busiest weekday: ${busy}` : "No busy weekday yet"} /></div>
            {/* Newest weeks last: where the card is narrower than the grid, the oldest weeks are the ones cut, never this week. */}
            <div style={{ marginTop: "var(--sp-3)", overflow: "hidden", ...(grid.length ? { display: "flex", justifyContent: "flex-end" } : {}) }}>{grid.length ? <HeatGrid days={grid} titles={gridTitles} label="Actions per day" picked={dayCell < 0 ? undefined : dayCell + pad} onPick={tells ? (i) => { const d = dates[i - pad]; if (d) { fromGrid.current = true; goDay(d); } } : undefined} /> : stats.loading ? <Loading rows={1} /> : <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>Nothing to show yet.</span>}</div>
          </div>
          {/* Counted from the events loaded below, in the time range picked there; a press narrows the list to that app, another lets go. */}
          <div class="card" style={{ padding: "var(--sp-4)" }}>
            <div class="act-h"><span>Most active apps</span><span class="muted">In the list below</span></div>
            {top.length ? <ul class="act-top" aria-label="Most active apps">
              {top.map((t) => <li key={t.appId}>
                <button type="button" aria-pressed={app === t.appId} aria-label={`${names[t.appId] ?? appWords(t.appId)}, ${plural(t.count, "event")}`} title={app === t.appId ? "Show every app again" : "Show only this app below"} onClick={() => setApp(app === t.appId ? "" : t.appId)}>
                  <AppIcon appId={t.appId} name={names[t.appId] ?? appWords(t.appId)} size={18} />
                  <span class="name">{names[t.appId] ?? appWords(t.appId)}</span>
                  <span class="count num">{t.count.toLocaleString()}</span>
                  <span class="bar" aria-hidden="true" style={{ "--share": `${Math.round(t.share * 100)}%` } as JSX.CSSProperties} />
                </button>
              </li>)}
            </ul> : <p class="muted" style={{ margin: "var(--sp-2) 0 0", fontSize: "var(--fs-sm)" }}>No app did anything in this time.</p>}
          </div>
          <div class="card act-pair" style={{ padding: "var(--sp-4)" }}>
            <div>
              <div class="act-h">Your decisions</div>
              <div style={{ marginTop: "var(--sp-2)" }}><Stat n={total} label={total ? `${sum.allowed} allowed · ${sum.denied} not allowed` : "Requests you answer are counted here"} /></div>
              {total > 0 && <div style={{ marginTop: "var(--sp-25)" }}><SegBar parts={[[sum.allowed, "var(--ink)"], [sum.denied, "var(--hair2)"]]} /></div>}
            </div>
            <div>
              <div class="act-h">Agent runs</div>
              <div style={{ marginTop: "var(--sp-2)" }}><Stat n={sum.runs} label="In the list below" /></div>
            </div>
          </div>
        </div></div>)}

        {tab === "all" && <CatchUpCard news={news} names={names} marks={marks} line={lineOf} only={onlyNew} onOnly={setOnlyNew}
          onJob={(s) => { const first = s.events[0]; if (!first) return; pick(EVERYTHING); if (s.events.length === 1 && !s.task) { setSel(first.id); return; } setView("tasks"); setReveal((r) => ({ key: s.task ?? first.id, n: (r?.n ?? 0) + 1 })); }} />}

        <div class="act-filters">
          <Field icon="search" value={q} onInput={setQ} placeholder="Search activity" />
          <Select<ActorFilter> ariaLabel="Who" value={actor} onChange={setActor} options={whoItems} />
          <Select ariaLabel="App" value={app} onChange={setApp} options={appOptions} />
          <Select<RangeKey> ariaLabel="Time range" value={range} onChange={(v) => ((v as string) === "one" ? goTab("day") : setRange(v))} options={ranges} />
          <span class="act-filters-end">
            {all.length > 0 && <Segmented<ActivityView> kind="choice" label="Show as" value={view} onChange={(v) => { setView(v); keepView(v); }} items={[{ value: "list", label: "List" }, { value: "tasks", label: "By task" }]} />}
            {callOn && <Button icon="term" pressed={callsShown} title={`Show each action's command line (${formatShortcut(SHOW_CALLS_KEY)})`} onClick={() => { toggleCalls(); }}>{callsShown ? "Hide commands" : "Show commands"}</Button>}
            <ExportMenu filter={filter} lookUps={!folding} filters={filterWords} disabled={!rows.length} toast={props.toast}
              words={{ names, line: lineOf, title: (s, m) => storyTitle(s, names, m), workspace: (id) => workspaceName(tree.data ?? undefined, id), marks }} />
          </span>
        </div>
        {all.length > 0 && <QuickFilters picked={picked} within={older.found.length ? [...within, ...older.found] : within} partly={filtering && result === "all" ? moreRows : unread} partlyOn={moreRows} whoLabel={whoItems.find((o) => o.value === actor)?.label ?? ""} appLabel={app ? names[app] ?? appWords(app) : ""}
          nameOf={nameOf} onPick={pick} onResult={setResult} onClear={() => pick(EVERYTHING)} hourly={!!hours} toast={props.toast} />}

        <SaidWhenSettled text={(q.trim() || actor !== "all" || app || result !== "all" || day || out) && events.data ? (rows.length ? `${rows.length} ${rows.length === 1 ? "event matches" : "events match"}${moreRows ? " so far" : ""}` : older.looking || older.failed ? "" : "No events match") : ""} />

        {(folded > 0 || lookUps) && !q.trim() && <div class="act-find"><div class="act-folded muted">
          <span>{lookUps ? "Look-ups made for you are in the list." : `${plural(folded, "look-up")} made for you, such as a search asking each app, ${folded === 1 ? "is" : "are"} left out. They changed nothing.`}</span>
          <Button size="sm" kind="ghost" onClick={() => setLookUps(!lookUps)}>{lookUps ? "Leave them out" : "Show them"}</Button>
        </div></div>}

        {/* A failed refresh is said above the list, where it is seen, not below the last row. */}
        {events.error && events.data && (labPremended.value
          ? <div class="hint" role="status" data-stale="true">Mini could not refresh the activity log, so the newest events may be missing. Nothing was changed, since Mini was only reading. It tries again by itself.</div>
          : <ErrorNote error={events.error} />)}
        {events.error && !events.data ? <ErrorState error={events.error} cause={events.cause} onRetry={events.reload} title="Mini cannot load activity" safe="Nothing was changed. Mini was only reading the activity log." />
          : events.loading && !events.data ? <Loading rows={6} />
          : filtering && !rows.length && older.looking ? <div><p class="muted" role="status" style={{ margin: "0 0 var(--sp-3)" }}>Looking through older activity…</p><Loading rows={6} /></div>
          : filtering && !rows.length && older.failed ? <Empty icon="history" title="No match in the newest events" sub="Mini could not read the older ones." action={<Button icon="refresh" onClick={() => void older.next()}>Try again</Button>} />
          : byTask ? <RowMenu boxRef={table} find={eventById} acts={actsOf} label={(e) => `Actions for ${lineOf(e)}`}><Stories stories={stories} names={names} marks={marks} line={lineOf} selected={sel} onStep={setSel} onOpenRun={(run) => props.openApp(MINI.agent, "main", { run })} hasMore={moreRows} onEndReached={readMore} resetKey={filterKey} empty={nothing} newFrom={news.from} reveal={reveal} /></RowMenu>
          : <RowMenu boxRef={table} class="act-list" find={eventById} acts={actsOf} label={(e) => `Actions for ${lineOf(e)}`}><Table<ActivityEvent> label="Events" rows={listed} rowKey={(e) => e.id} selected={(e) => e.id === sel} onRowClick={(e) => setSel(e.id)} hasMore={moreRows} onEndReached={readMore} resetKey={filterKey}
              empty={nothing}
              columns={[
                { key: "who", title: "Who", width: 190, render: (e) => <Kept e={e} deps={whoDeps} draw={(e) => {
                  const origin = originOf(e);
                  const tag = origin?.tag;
                  const name = actorLabel(e.actor, names);
                  return <span title={name} style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)", minWidth: 0 }}><span style={{ flex: "none", color: actorGroup(e.actor) === "agent" ? "var(--agent)" : "var(--muted)", display: "flex" }}>{e.actor.kind === "app" ? <AppIcon appId={e.actor.appId} name={actorLabel(e.actor, names)} size={24} /> : <span class="act-actor"><Icon name={actorIcon(e.actor)} size={14} /></span>}</span><span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>{tag && <span class="muted" data-call-origin={origin?.kind} style={{ fontSize: "var(--fs-meta)" }}>{tag}</span>}</span>;
                }} /> },
                { key: "what", title: "What", render: (e) => <Kept e={e} deps={[...whatDeps, repeats.get(e.id)?.times]} draw={(e) => {
                  const call = callsShown ? callOf(e) : null, again = repeats.get(e.id);
                  const line = again ? <span class="act-line"><span title={lineOf(e)}>{lineOf(e)}</span><span class="act-times num" title={`${again.times} times since ${clock(again.since)}`}>{again.times} times</span></span> : <span title={lineOf(e)}>{lineOf(e)}</span>;
                  if (!call) return line;
                  return (
                    <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                      {line}
                      <code class="mono" data-testid="activity-call-line" style={{ fontSize: "var(--fs-meta)", color: "var(--ink)", wordBreak: "break-all", whiteSpace: "normal" }}>{callLineShown(call.line)}</code>
                    </span>
                  );
                }} /> },
                { key: "dec", title: "Result", width: 130, render: (e) => <Kept e={e} deps={resultDeps} draw={(e) => {
                  const r = resultView(e);
                  // Pre-mended, STA-21: a read Mini refused while locked was not a failure, so the list says so.
                  const refused = premended ? whyFailed(e)?.pill : undefined;
                  return refused ? <Pill kind="warn">{refused}</Pill> : r.kind === "ok" ? <span class="act-ok"><Icon name="check" size={14} />{r.text}</span> : <Pill kind={r.kind}>{r.text}</Pill>;
                }} /> },
                { key: "t", title: "Time", width: 120, render: (e) => <Kept e={e} deps={timeDeps} draw={(e) => <span class="num muted" data-ev={e.id} title={fullTime(e.at)}>{news.from !== undefined && isNews(e, news.from) && <NewDot />}{day || dayHeading(e.at) === "Today" ? clock(e.at) : `${dayHeading(e.at)} ${clock(e.at)}`}</span>} /> },
              ]} /></RowMenu>}
      </Body>

      {selected && (
        <Sheet title={lineOf(selected)} sub={`${kindLabel(selected.kind)} · ${clock(selected.at)}`} width={440} onClose={() => setSel(undefined)}
          footer={<>
            <IconButton icon="copy" label="Copy details" title="Copy what this says as text" onClick={() => {
              const text = copyWords([["", lineOf(selected)], ["When", fullTime(selected.at)], ["Who", actorLabel(selected.actor, names)], ["App", selected.appId ? names[selected.appId] ?? appWords(selected.appId) : undefined], ["Result", why?.pill ?? resultView(selected).text], ["Why", why?.happened]]);
              navigator.clipboard.writeText(text).then(() => props.toast("Copied the details"), () => props.toast("Mini could not copy this.", undefined, "error"));
            }} />
            <Button onClick={() => props.navigate("settings", { section: "agent", newRule: ruleFromEvent(selected) })}>Make a rule…</Button>
            {selected.task && <Button kind="primary" onClick={() => props.openApp(MINI.agent, "main", { run: selected.task })}>Open run</Button>}
          </>}>
          <EventSteps ids={order} id={selected.id} onStep={setSel} onEnd={() => { if (!byTask && moreRows) void readMore(); }} />
          <KV keyWidth={110} rows={[
            ["When", fullTime(selected.at)],
            ...(repeats.get(selected.id) ? [["Times", `${repeats.get(selected.id)!.times}, since ${clock(repeats.get(selected.id)!.since)}`] as [string, any]] : []),
            ["Who", `${actorLabel(selected.actor, names)}${actorSub(selected.actor) ? ` · ${actorSub(selected.actor)}` : ""}`],
            ...(selected.appId ? [["App", <span class="act-app-row"><span>{nameOf(selected.appId)}</span>{actsOf(selected)[1]?.filter((x) => x.icon === "filter" || x.icon === "eyeoff").map((x) => <Button key={x.label} size="sm" kind="ghost" label={x.label} onClick={() => { setSel(undefined); x.run(); }}>{x.icon === "filter" ? "Only this" : "Leave out"}</Button>)}</span>] as [string, ComponentChildren]] : []),
            ["Result", why?.pill ?? resultView(selected).text],
            ...((repeats.get(selected.id)?.workspaces.length ?? 0) > 1 ? [["Workspaces", String(repeats.get(selected.id)!.workspaces.length)] as [string, any]] : workspaceName(tree.data ?? undefined, selected.context?.workspace) ? [["Workspace", workspaceName(tree.data ?? undefined, selected.context?.workspace)] as [string, any]] : []),
            ...(selOrigin ? [["Called from", <span data-call-origin={selOrigin.kind}>{selOrigin.words}</span>] as [string, ComponentChildren]] : []),
          ]} />
          {selCall && (
            <div data-testid="activity-call">
              <h3 class="cap" style={{ margin: "0 0 var(--sp-15)" }}>Run it from a terminal</h3>
              <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
                <code id="activity-call-line" class="mono" style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-sm)", wordBreak: "break-all", userSelect: "text" }}>{callLineShown(selCall.line)}</code>
                <Button size="sm" icon="copy" label={`Copy the call line for ${selCall.title}`} describedBy="activity-call-line" onClick={() => copyCallLine(selCall.line)}>Copy</Button>
              </div>
              <div class="muted" style={{ fontSize: "var(--fs-meta)", marginTop: "var(--sp-1)" }}>Values are placeholders, so the line holds nothing this call was given.</div>
            </div>
          )}
          {/* Round two hundred and seventeen: the card's link to one Trust line opens the pane's ledger sheet when it can. */}
          {denial && <DenialCard denial={denial} title="Why it was not allowed" level={3}
            onOpen={(line, to) => { const at = denialTarget({ line, to }); openLedgerLinkOr(at, () => props.navigate("settings", at)); }} orgNameOf={(id) => orgName(tree.data, id)} context={selected.context} />}
          {why && (
            <ErrorCard title="Why it did not work" level={3} tone={why.tone}
              happened={why.happened} safe={why.safe} todo={why.todo}
              action={whyFix && { label: whyFix.label, icon: "right", onClick: () => props.navigate(whyFix.page, whyFix.params) }}
              details={why.details}
              attrs={{ "data-why": why.kind }} />
          )}
          <EventAround e={selected} held={all} names={names} line={lineOf} onStep={(e) => { setBeside(e); setSel(e.id); }} />
          <EventLately e={selected} onAll={(() => {
            // Where a search for the line, or for how the log says it, would not find this event, there is no such button.
            const words = [lineOf(selected), eventWhatShown(selected)].find((w) => finds(selected, w));
            return words ? () => { setSel(undefined); setView("list"); setOnlyNew(false); pick({ ...EVERYTHING, app: selected.appId ?? "", q: exactly(words), range: "90d" }); } : undefined;
          })()} />
          {/* The exact record: ids and the event's own fields, one press away (SIMPLE_FIRST rule 4). */}
          <details class="act-tech tech-disc">
            <summary style={{ marginBottom: "var(--sp-2)" }}>Technical details</summary>
            <KV keyWidth={110} rows={[
              ...(selected.kind === "capability.call" ? [["As logged", <span style={{ overflowWrap: "anywhere" }}>{eventWhatShown(selected)}</span>] as [string, any]] : []),
              ...(selected.action ? [["Action", <span class="mono" style={{ overflowWrap: "anywhere" }}>{selected.action}</span>] as [string, any]] : []),
              ...(selected.actor.kind === "app" ? [["App id", <span class="mono" style={{ overflowWrap: "anywhere" }}>{selected.actor.appId}</span>] as [string, any]] : []),
              ...(selected.task ? [["Run", <span class="mono" style={{ overflowWrap: "anywhere" }}>{selected.task}</span>] as [string, any]] : []),
              ...(selected.context?.workspace ? [["Workspace", <span class="mono" style={{ overflowWrap: "anywhere" }}>{selected.context.workspace}</span>] as [string, any]] : []),
            ]} />
            <h3 class="cap" style={{ margin: "0 0 var(--sp-15)" }}>Detail</h3>
            <pre class="mono" style={{ margin: 0, fontSize: "var(--fs-sm)", whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: "var(--field)", borderRadius: "var(--r-md)", boxShadow: "var(--pill-shadow)", padding: "var(--sp-25)" }}>{eventDetailShown(selected)}</pre>
          </details>
        </Sheet>
      )}
    </Page>
  );
}
