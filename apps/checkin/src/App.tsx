import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { saveMarkdown } from "@mini/bring/save";
import { dayStamp } from "@mini/bring/text";
import { mini } from "@mini/sdk";
import { AutoChunkSentinel, Avatar, Button, Checkbox, Chip, ChipGroup, Disclosure, Empty, ErrorNote, Field, formatShortcut, Kbd, IconButton, inShell, LinkButton, mayShareHere, mayWriteHere, MenuItem, Pill, Popover, Segmented, Select, TextArea, useAutoChunk, useListMotion, useSettle, SETTLE_SM } from "@mini/kit";
import { bare, composeDraft, selectedByDefault, type Bucket, explain, sourceLabel, type Candidate, type SourceId, healthLabel, markdown, personal, readiness, type Context, type Draft, type Health, type Milestone, type Signoff, type Task, type Update } from "./core";
import { CalendarPage, CheckPanel, SharePage, HighlightsPage, GoalsPage } from "./later";
import type { Place } from "./CalendarPage";
import { addedLines, addLines, sameText, taskBase, unsaid, wordsOf, type Kept, type Step, type Words } from "./draftStep";
import { EXAMPLE, HINTS, ONLY_YOU, ONLY_YOU_HERE } from "./example";
import { EditCheckin } from "./EditCheckin";
import { EntryMore, EntryWent } from "./EntryMore";
import { boxesOf, changeOwn } from "./ownEdit";
import { useDeleted } from "./Deleted";
import { checkinsMarkdown, ownCheckins } from "./ownCheckins";
import { pastOwn } from "./pastOwn";
import { useKeepFocus } from "./keepFocus";
import { blank, UNREAD, useKeptDraft } from "./keptDraft";
import { healthCounts, matches, timeAgo } from "./recent";
import { diaryWords } from "./spoken";
import { deleteOwn } from "./deleteOwn";
import { useLabs } from "./labs";
import { ownCount, whenWords } from "./remind";
import { RemindDialog, RemindLine } from "./RemindDialog";
import { useRemind } from "./useRemind";
import { oneReminder } from "./oneReminder";
import { authorId, parseCheckin, signedBy } from "./checkinBody";
import { LeftOffCard, useLeftOff } from "./LeftOffCard";
import { useLastOwn } from "./useLastOwn";
import { SaidDoneCard, useSaidDone } from "./SaidDoneCard";
import { OwnReminder } from "./OwnReminder";
import { GateGone, type Gone } from "./GateGone";
import { putBackMilestone, removeOwnMilestone } from "./ownMilestones";
import { goOnWithList } from "./listKeys";
import { NextToTasks } from "./NextToTasks";
import { dayString, dayWords as dayOf } from "./days";
import { BlockersStay, useMarkedEntry } from "./BlockersStay";
import { HealthWeeks, useWeekFilter } from "./HealthWeeks";
import { RoundUpPage } from "./RoundUpPage";
import { placeAsked, type Way } from "./places";
import { goalAsked, type Other } from "./otherGoals";
import { SumUp } from "./SummaryPage";
import { CatchUpLine, NewMark } from "./CatchUpLine";
import { useCatchUp } from "./useCatchUp";
import { WhoLine } from "./WhoLine";
import { GlanceBody, WrittenBody, type DrawBlockers, type DrawDone } from "./GlanceBody";
import { BlockerLines } from "./BlockerLines";
import { dayAsked, dayWords, finishedSince } from "./fromDay";
import { lastOwn as ownIn } from "./leftOff";
import { feedNews } from "./feedNews";
import { DoneLines } from "./DoneLines";
import { EntryFoot } from "./EntryHighlights";
import { EntryGoals, GoalSays } from "./GoalSays";
import { QuietGoal } from "./QuietGoal";
import { tiedIn, type Saying } from "./goals";
import { useGoals } from "./useGoals";
import { ThanksCard } from "./ThanksCard";
import { useHighlights } from "./useHighlights";
import { useTalk } from "./useTalk";
import { useAround } from "./useAround";
import { lineCount, putMoved, withoutSaid, type MovedLine } from "./moved";
import { MovedOffer } from "./MovedOffer";
import { useMoved } from "./useMoved";
import { AskFor } from "./AskFor";
import { followed, typedBlockers, type Asking } from "./askHelp";
import { BlockerList } from "./BlockerList";
import { RECENT_MS } from "./openBlockers";
import { useOpenBlockers } from "./useOpenBlockers";
import { Needs } from "./Needs";
import { useNeeds } from "./useNeeds";
import { SortedOut, useSorted } from "./SortedOut";
import { useLooked } from "./useLooked";
import { GONE, useWaitLink } from "./useWaitLink";
import { waitId } from "./waits";
import { DaysLine } from "./DaysLine";
import { Earlier } from "./Earlier";
import { useCheckinDays } from "./useCheckinDays";
import { useStreak } from "./useStreak";
import { QuestionFields } from "./QuestionFields";
import { QuestionsLine } from "./QuestionsLine";
import { inOrder, saysSomething, type Question } from "./questions";
import { useQuestions } from "./useQuestions";
import { releaseKey, releaseOf, useShownRelease } from "./sharedRelease";
import { checkinOf } from "./DecideButton";
import { WorkToGo, WorkWith } from "./ShownWorkParts";
import { linesOf } from "./workShown";
import { useWorkDraft } from "./useWorkDraft";
import { useShownWork } from "./useShownWork";
import { RoundLine, RoundPage, RoundStart } from "./RoundPage";
import { useDaysAway } from "./useDaysAway";
import { useRound } from "./useRound";
import { callsForMe, waitsForMe } from "./handover";
import { HandoverList, HandoverTop } from "./Handovers";
import { useHandovers } from "./useHandovers";
import { HoldingList } from "./HoldingList";
import { OwnChecklist, SignoffList } from "./SignoffList";
import { canShareSignoffs, useSignoffs } from "./useSignoffs";
import { followAppNames } from "@mini/sdk/appNamesNow";
import { notShared } from "./signoffs";
import { useOwnChoice } from "./ownChoice";
import { checkReceipt, postReceipt, probeReceipt, receiptScope, wasRefused, type ReceiptScope } from "./checkinReceipt";
import { checkinJournal, type PendingCheckin } from "./checkinJournal";
import { addLocalMilestone, board, gather, guardedInvoke, isUnlistedAction, noBoardHere, key, makeDraft, type Gathered, milestones, post, inPlace, reachesBack, readSigns, snapshot, updates, type Client, FEED_FIRST, FEED_MOST, signedIn } from "./service";

function clientFor(account?: string): Client {
  return {
    history: (op, args) => mini.cap("storage.kv", op, args),
    get: async <T,>(key: string) => (await mini.cap<{ value?: T }>("storage.kv", "get", { key })).value ?? null,
    set: async (key, value) => { await mini.cap("storage.kv", "set", { key, value }); },
    request: (method, path, body) => mini.portal.request(account ?? "", method, path, body) as Promise<any>,
    invoke: guardedInvoke(() => mini.cap("actions.invoke", "list", {}), (action, input) => mini.call(action, input) as Promise<any>),
  };
}
/** The check-in being written. */
type Form = Draft & Pick<Words, "answers"> & { asking?: Asking[]; /** What is said of goals with it (goals.ts). */ goals?: Saying[] };
/** Several events of one change to the check-ins are one read. */
const NEWS_MS = 250;
const empty: Form = { done: "", next: "", blockers: "", suggestedHealth: "on_track" };
export const APP_NAME = "Check-ins";
/** When a check-in was posted. On your own it is what tells one from the next, so it heads the card in place of "You" on every one. */
const whenLine = (u: Update, heads = false) => {
  const own = heads ? diaryWords(u.createdAt) : null;
  return <><time class={own ? undefined : "muted"} dateTime={new Date(u.createdAt).toISOString()} title={new Date(u.createdAt).toLocaleString()}>{own ? own.day : timeAgo(u.createdAt)}</time>{own?.ago && <span class="entry-ago muted">{own.ago}</span>}</>;
};
const POSTED = "Check-in posted.";
const ASK_WORDS = "Write a line in one of the boxes, or choose how it is going. Nothing was posted.";
/** The past check-ins drawn at first; half as many more come with each step further down. */
const ENTRIES_FIRST = 20;
/** How many of the newest check-ins say where they went. */
const WENT_NEAR = 6;
const BODY_MAX = 10_000;
const MODES = [{ value: "checkins", label: "Check-ins" }, { value: "calendar", label: "Calendar" }, { value: "goals", label: "Goals" }, { value: "highlights", label: "Highlights" }, { value: "gates", label: "Milestones" }, { value: "page", label: "Page to share" }, { value: "check", label: "Weekly check" }] as const;
/** What is opened now and then waits behind "More views", and is a view like the others while it is open. */
const LATER: readonly Mode[] = ["page", "check"];
type Mode = (typeof MODES)[number]["value"];
/** Name the active view for the shell's title band; the app name rides along unless it would just repeat the title. */
function setTitle(title: string): void {
  try { mini.ui?.setTitle?.(title, title === APP_NAME ? undefined : APP_NAME); } catch { /* not hosted */ }
}
const updateOf = (params: unknown): string | null => {
  const id = (params as { update?: unknown } | null | undefined)?.update;
  return typeof id === "string" && id.length <= 200 && id ? id : null;
};

export function App() {
  const [ctx, setCtx] = useState<Context>(mini.context as Context);
  // What people show with a check-in says which app it is in, by the name the app has now.
  const [, setNamed] = useState(0);
  useEffect(() => followAppNames(mini, () => setNamed((n) => n + 1)), []);
  const activeContext = useRef(ctx);
  const labs = useLabs();
  const [mode, setMode] = useState<Mode>("checkins");
  /** The calendar shows the same check-ins as the list and a goal says which of them moved it, so what reads them again does it for all three. */
  const reads = mode === "checkins" || mode === "calendar" || mode === "goals" || mode === "page", calendar = useRef<Place>({});
  // Another view picked: it settles into place below the view switcher.
  const view = useRef<HTMLDivElement>(null);
  useSettle(view, mode, SETTLE_SM);
  const [form, paintForm] = useState<Form>(empty), [health, paintHealth] = useState<Health>("on_track"), [share, paintShare] = useState(false);
  const currentForm = useRef(form), currentHealth = useRef(health), currentShare = useRef(share);
  const composingDraft = useRef(new Set<string>());
  useLayoutEffect(() => () => { composingDraft.current.clear(); }, [mode, ctx]);
  const setForm = (next: Form | ((current: Form) => Form)) => {
    currentForm.current = typeof next === "function" ? next(currentForm.current) : next;
    paintForm(currentForm.current);
  };
  /** The project's own questions, and the form as it is posted: its answers in their order, each under the words it was given to. */
  const asked = useRef<Question[] | null>(null);
  const written = (f: Form) => ({ ...wordsOf(f), answers: inOrder(asked.current, f.answers ?? []) });
  const setHealth = (next: Health) => { currentHealth.current = next; paintHealth(next); };
  const setShare = (next: boolean) => { currentShare.current = next; paintShare(next); };
  const feedWrites = useRef(0);
  const [feedError, setFeedError] = useState<string | null>(null);
  const feedRetry = useRef<Context>();
  const [retryingFeed, setRetryingFeed] = useState<Context>();
  /** Asks the people who were chosen for its blockers, once the check-in is there. Nothing waits for it: offline it goes out later. */
  const askAbout = async (confirmed: Update, author: string | undefined, asking: readonly Asking[] | undefined) => {
    if (!asking?.length) return;
    const revision = contextRevision.current, failed = await latestWay.current.askAbout(signedBy(confirmed, author), asking);
    if (!failed || revision !== contextRevision.current) return;
    setNotice("");
    setError(had => `${had ? `${had} ` : "Check-in posted. "}${failed} You can ask again under What is in the way.`);
  };
  /** What was said of goals while it was written goes with the check-in, once that is there. Offline it goes out later. */
  const sayOfGoals = async (confirmed: Update, author: string | undefined, f: Form) => {
    if (!f.goals?.length) return;
    const revision = contextRevision.current, failed = await latestGoals.current.sayWith(signedBy(confirmed, author), f.goals, { done: tiedIn(f.done), blockers: tiedIn(f.blockers) });
    if (!failed || revision !== contextRevision.current) return;
    setNotice("");
    setError(had => `${had ? `${had} ` : "Check-in posted. "}${failed} You can say it again on the goal’s page.`);
  };
  const showConfirmedCheckin = (confirmed: Update, author?: string) => {
    const u = signedBy(confirmed, author);
    lastOwn.posted(u.id);
    remind.posted(ownCount([u, ...(feed ?? []).filter(x => x.id !== u.id)], sharedFeed ? author ?? authorId(u) ?? "" : "only-me"));
    setPosted(labs.nextToTasks ? u : null); setNextShown(false);
    showConfirmedUpdate(u);
  };
  /** Something this person just posted, on top of the list and hidden by no filter. */
  const showConfirmedUpdate = (u: Update) => {
    feedWrites.current++;
    weeks.pick(null); setOnlyHealth(null);
    setFeed(f => f?.some(x => x.id === u.id) ? f : inPlace(f ?? [], u));
  };
  const [search, setSearch] = useState(""), [onlyHealth, setOnlyHealth] = useState<Health | null>(null);
  const searchBox = useRef<HTMLDivElement>(null);
  // "/" jumps to the check-in search from anywhere that isn't already a text box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return; // the search is behind it
      const input = searchBox.current?.querySelector("input");
      if (!input) return;
      e.preventDefault();
      input.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useLayoutEffect(() => { setSearch(""); setOnlyHealth(null); }, [ctx]);
  const [feed, setFeed] = useState<Update[] | null>(null), [list, setList] = useState<Milestone[]>([]), [selected, setSelected] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]), [doneColumn, setDoneColumn] = useState("done"), [checklist, setChecklist] = useState<Signoff[]>([]);
  const [loadingSigns, setLoadingSigns] = useState(false);
  const loadedSigns = useRef<{ key: string; snapshot: Signoff[] | null; entries: Signoff[] } | null>(null);
  const writingSigns = useRef(false);
  const [gatesLoaded, setGatesLoaded] = useState(false), [signsLoaded, setSignsLoaded] = useState(false);
  const [gathered, setGathered] = useState<Gathered | null>(null), [picked, paintPicked] = useState<Set<string>>(new Set()), [moved, paintMoved] = useState<Record<string, Bucket>>({});
  const sourceChoices = useRef(new Map<string, { title: string; picked: boolean; bucket?: Bucket }>());
  const currentMoved = useRef(moved);
  const healthTouched = useRef(false);
  /** The check-in just posted, while its Up next lines can still go on the board (Labs). */
  const [posted, setPosted] = useState<Update | null>(null), [nextShown, setNextShown] = useState(false);
  /** The same, with its words, on one's own: it can still be taken back. */
  const [justPosted, setJustPosted] = useState<{ ctx: Context; update: Update; words: Kept; goals?: Saying[] } | null>(null);
  const setMoved = (next: Record<string, Bucket>) => { currentMoved.current = next; paintMoved(next); };
  const currentPicked = useRef(picked);
  const setPicked = (next: Set<string> | ((current: Set<string>) => Set<string>)) => {
    currentPicked.current = typeof next === "function" ? next(currentPicked.current) : next;
    paintPicked(currentPicked.current);
  };
  const chooseSource = (item: Candidate, next: boolean) => {
    if (activeContext.current !== ctx) return;
    const previous = sourceChoices.current.get(item.key);
    sourceChoices.current.set(item.key, { title: item.title, picked: next, ...(previous?.title === item.title ? { bucket: previous.bucket } : {}) });
    setPicked(p => { const nx = new Set(p); if (next) nx.add(item.key); else nx.delete(item.key); return nx; });
  };
  const moveSource = (item: Candidate, bucket: Bucket) => {
    if (activeContext.current !== ctx || !currentPicked.current.has(item.key)) return;
    sourceChoices.current.set(item.key, { title: item.title, picked: true, bucket });
    setMoved({ ...currentMoved.current, [item.key]: bucket });
  };
  /** The sources whose less likely items are shown too. */
  const [unfolded, setUnfolded] = useState<ReadonlySet<SourceId>>(new Set());
  const [, paintMilestoneDrafts] = useState(0);
  const milestoneDrafts = useRef(new Map<string, { text: string; pending?: Milestone }>());
  const composingMilestone = useRef(false);
  const [unfinishedMilestone, setUnfinishedMilestone] = useState(false);
  const composeMilestone = (unfinished: boolean) => {
    composingMilestone.current = unfinished;
    setUnfinishedMilestone(unfinished);
  };
  useLayoutEffect(() => {
    composeMilestone(false);
  }, [ctx, mode]);
  const milestoneScope = key(ctx, "milestones");
  const newMilestone = milestoneDrafts.current.get(milestoneScope)?.text ?? "";
  const setNewMilestone = (text: string) => {
    if (activeContext.current !== ctx || !personal(ctx)) return;
    milestoneDrafts.current.set(milestoneScope, { ...milestoneDrafts.current.get(milestoneScope), text });
    paintMilestoneDrafts(n => n + 1);
  };
  const [, paintSignoffDrafts] = useState(0);
  const signoffDrafts = useRef(new Map<string, string>());
  const newItem = signoffDrafts.current.get(selected) ?? "";
  const composingSignoff = useRef(false);
  useLayoutEffect(() => () => { composingSignoff.current = false; }, [ctx, mode, selected]);
  const setNewItem = (text: string) => {
    if (activeContext.current !== ctx || signView.current.mode !== "gates" || signView.current.selected !== selected) return;
    if (text) signoffDrafts.current.set(selected, text);
    else signoffDrafts.current.delete(selected);
    paintSignoffDrafts(n => n + 1);
  };
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [milestoneOpen, setMilestoneOpen] = useState(false), [views, setViews] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => { setMenu(null); setViews(null); }, [ctx, mode]);
  /** The milestone or sign-off of one's own that was just removed. */
  const [gone, setGone] = useState<Gone | null>(null);
  useLayoutEffect(() => { setGone(null); }, [ctx, mode]);
  const draftRevision = useRef(0), contextRevision = useRef(0);
  const [signReadError, setSignReadError] = useState<string | null>(null);
  const [signReadAttempt, setSignReadAttempt] = useState(0);
  const [heldCheckin, setHeldCheckin] = useState<{ scope: ReceiptScope; entry: PendingCheckin; canRetry?: boolean; confirmed?: boolean } | null>(null);
  const posting = useRef(false);
  const capturingRelease = useRef(false);
  const seenSent = useRef(new Set<string>()), generation = useRef(0), visible = useRef(true), meCache = useRef<{ account?: string; name: string } | null>(null);
  const [milestonesLoaded, setMilestonesLoaded] = useState(false);
  const confirmedMilestonesRead = useRef<number>();
  const addingMilestone = useRef(false);
  const confirmedGatesRead = useRef<number>();
  /** One's own milestones, in a Mini without the Board: only what is checked off by hand counts. */
  const [withoutBoard, setWithoutBoard] = useState(false);
  const [gatesReadError, setGatesReadError] = useState<string | null>(null);
  /** A teammate's release checklist that was asked for and is not open yet: it waits for the milestones to be read. */
  const wantedRelease = useRef<string | null>(null);
  const gatesReading = useRef<{ ctx: Context; seq: number }>();
  const [checkingGates, setCheckingGates] = useState(false);
  const client = useMemo(() => clientFor(ctx.account), [ctx.account]);
  /** Earlier check-ins were asked for, here; and how many were read, when that is as many as were asked for: there may be more. */
  const [further, setFurther] = useState<Context | null>(null), [readTo, setReadTo] = useState(0);
  const most = further === ctx ? FEED_MOST : undefined;
  const reload = useCallback(async () => {
    const seq = ++generation.current;
    if (mode === "check" || mode === "highlights") { setError(null); return; }
    if (reads) {
      const writes = feedWrites.current;
      const current = () => activeContext.current === ctx && generation.current === seq && feedWrites.current === writes;
      try {
        const u = await updates(client, ctx, most);
        if (!current()) return;
        setFeed(u); setReadTo(u.length >= (most ?? FEED_FIRST) ? most ?? FEED_FIRST : 0);
        setFeedError(null);
        // Who has checked in this week and what is in their way go back seven days. In a large team the first ones do not.
        if (most === undefined && !personal(ctx) && ctx.project && u.length >= FEED_FIRST && !reachesBack(u, Date.now() - RECENT_MS)) setFurther(ctx);
        // Opening the project's updates here counts as seeing them (Prompt 34); the portal ignores the author's own.
        if (mode !== "goals" && !personal(ctx) && ctx.project) for (const x of u.slice(0, FEED_FIRST)) {
          const receipt = JSON.stringify([ctx.account, ctx.org, ctx.workspace, ctx.project, x.id]);
          if (seenSent.current.has(receipt)) continue;
          seenSent.current.add(receipt);
          void client.request("POST", `project-updates/${encodeURIComponent(x.id)}/seen`, {}).catch(() => seenSent.current.delete(receipt));
        }
      } catch (e) {
        if (current()) setFeedError(explain(e));
      }
      return;
    }
    // Lazy-load Release gates data only when `mode === "gates"`; each source loads independently so a missing board
    // does not hide milestones or saved check-ins (Task 10, ruling 23).
    const read = { ctx, seq };
    gatesReading.current = read;
    setCheckingGates(true);
    setGatesLoaded(false);
    setMilestonesLoaded(false);
    const [fm, fb] = await Promise.allSettled([milestones(client, ctx), board(client, ctx)]);
    if (gatesReading.current === read) gatesReading.current = undefined;
    if (generation.current !== seq) return;
    setCheckingGates(false);
    confirmedMilestonesRead.current = fm.status === "fulfilled" ? seq : undefined;
    setMilestonesLoaded(fm.status === "fulfilled");
    if (fm.status === "fulfilled") { const m = fm.value; setList(m); setSelected(s => [wantedRelease.current, s].find(id => m.some(x => x.id === id)) ?? m[0]?.id ?? ""); }
    if (fb.status === "fulfilled") { setTasks(fb.value.tasks); setDoneColumn(fb.value.doneColumn); }
    // On one's own a milestone is ready by hand too, so a Mini without the Board is no fault there and nothing to try again.
    const alone = personal(ctx) && fm.status === "fulfilled" && fb.status === "rejected" && noBoardHere(fb.reason);
    setWithoutBoard(alone);
    if (alone) setTasks([]);
    const failed = alone ? undefined : [fm, fb].find((r): r is PromiseRejectedResult => r.status === "rejected");
    confirmedGatesRead.current = failed ? undefined : seq;
    setGatesLoaded(!failed);
    setGatesReadError(failed ? explain(failed.reason) || "Milestones are unavailable." : null);
  }, [client, ctx, mode, most]);
  const retryFeed = async () => {
    if (activeContext.current !== ctx || !reads || feedRetry.current === ctx) return;
    feedRetry.current = ctx;
    setRetryingFeed(ctx);
    try { await reload(); }
    finally {
      if (feedRetry.current === ctx) {
        feedRetry.current = undefined;
        if (activeContext.current === ctx) setRetryingFeed(undefined);
      }
    }
  };
  useEffect(() => { void reload(); return () => { generation.current++; }; }, [reload]);
  useEffect(() => {
    const a = mini.on("context", c => {
      const next = c as Context, previous = activeContext.current;
      if (next.account === previous.account && next.org === previous.org
        && next.workspace === previous.workspace && next.project === previous.project) return;
      activeContext.current = next;
      calendar.current = {};
      signoffDrafts.current.clear();
      sourceChoices.current.clear();
      contextRevision.current++;
      generation.current++;
      setFeed(null);
      setFeedError(null);
      setGatesReadError(null);
      setCheckingGates(false);
      setError(null);
      setNotice("");
      setStep(null); setPosted(null); setAskWords(false);
      setHeldCheckin(null); setShare(false); setForm(empty); setHealth("on_track"); setSelected(""); setList([]); setMilestonesLoaded(false); setTasks([]); setGatesLoaded(false); setSignsLoaded(false); setChecklist([]); setGathered(null); setDayAsk(null); setPicked(new Set()); setMoved({}); healthTouched.current = false;
      setCtx(next);
    });
    const b = mini.on("visibility", v => { visible.current = v; if (v) void reload(); });
    // A teammate's check-in shows as it is written. Several events of one change are one read. The release page asks again by itself
    // or on a press: it would say "checking" each time somebody touches a task.
    let soon: ReturnType<typeof setTimeout> | undefined;
    const d = mini.on("portal.invalidate", (e: unknown) => {
      if (!visible.current || !feedNews(e, activeContext.current)) return;
      if (!Array.isArray((e as { scopes?: unknown } | null)?.scopes)) { void reload(); return; }
      if (!reads) return;
      clearTimeout(soon);
      soon = setTimeout(() => { if (visible.current) void reload(); }, NEWS_MS);
    });
    // One's own check-ins are kept here, and the Agent, a shortcut or another window can add to them or change them.
    const s = mini.on("storage.changed", (e: unknown) => {
      const c = e as { workspace?: string; key?: string } | null, now = activeContext.current;
      if (!reads || !personal(now) || c?.key !== key(now, "updates") || (c.workspace && c.workspace !== now.workspace)) return;
      clearTimeout(soon);
      soon = setTimeout(() => void reload(), NEWS_MS);
    });
    // Mini lost the thread of what happened and starts again: so does the page.
    const r = mini.on("portal.resync", () => { if (visible.current) void reload(); });
    return () => { a(); b(); d(); r(); s(); clearTimeout(soon); };
  }, [reload]);
  useEffect(() => {
    setSignsLoaded(false);
    setSignReadError(null);
    loadedSigns.current = null;
    if (mode !== "gates" || !selected) { setChecklist([]); setLoadingSigns(false); return; }
    let active = true;
    setChecklist([]);
    setLoadingSigns(true);
    const k = key(ctx, `signoffs:${selected}`);
    void client.get<unknown>(k).then(readSigns).then(snapshot => {
      if (!active) return;
      const entries = snapshot ?? [];
      loadedSigns.current = { key: k, snapshot, entries };
      setChecklist(entries);
      setSignsLoaded(true);
      setLoadingSigns(false);
    })
      .catch(e => { if (active) { setSignReadError(explain(e)); setLoadingSigns(false); } });
    return () => { active = false; };
  }, [client, mode, selected, ctx.org, ctx.workspace, ctx.project, signReadAttempt]);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); setNotice(""); try { await fn(); } catch (e) { setError(explain(e)); } finally { setBusy(false); } };
  // What went wrong with a post is said beside its button: the top of the page can be out of sight from there.
  const [postError, setPostError] = useState<string | null>(null), [sending, setSending] = useState(false);
  const errorAtPost = error !== null && error === postError;
  const [askWords, setAskWords] = useState(false);
  /** Who is signed in to this shared project: their unposted check-in is theirs alone. */
  const [draftOwner, setDraftOwner] = useState<{ ctx: Context; author: string } | null>(null);
  const sharedProject = !personal(ctx) && !!ctx.project && !!ctx.org;
  const getScope = useCallback(async () => {
    if (!sharedProject || !mini.kv) return undefined;
    const me = await client.request<{ user?: { id?: string } }>("GET", "me");
    const scope = receiptScope(ctx, me.user?.id ?? "");
    if (!scope) throw new Error("Mini could not verify who is signed in.");
    return scope;
  }, [client, sharedProject, ctx]);
  useEffect(() => {
    if (mode !== "checkins" || !sharedProject || !mini.kv) return;
    let live = true;
    const revision = contextRevision.current;
    void getScope().then(async scope => {
      if (!scope) return;
      if (live) setDraftOwner({ ctx, author: scope.author });
      const entry = await checkinJournal(mini.kv, scope).read();
      if (live && !posting.current && revision === contextRevision.current) setHeldCheckin(entry ? { scope, entry } : null);
    }, () => {}).catch(() => {});
    return () => { live = false; };
  }, [getScope, mode, sharedProject]);

  /** What to do with a check-in whose post was never confirmed: only look, send the same one again, or let it go. The last two once it is known that it was not recorded. */
  const checkSavedCheckin = (go: "check" | "retry" | "discard" = "check") => {
    const pending = heldCheckin, revision = contextRevision.current, retry = go === "retry";
    if (!pending || posting.current || (go !== "check" && !pending.canRetry)) return;
    if (go !== "check") setHeldCheckin({ ...pending, canRetry: false });
    posting.current = true;
    void run(async () => {
      try {
        const scope = await getScope();
        if (!scope || revision !== contextRevision.current) return;
        if (scope.author !== pending.scope.author) {
          setHeldCheckin(null);
          throw new Error("The signed-in person changed. The earlier check-in was left untouched.");
        }
        const journal = checkinJournal(mini.kv, scope);
        const entry = await journal.read();
        if (revision !== contextRevision.current) return;
        if (!entry || entry.operation !== pending.entry.operation) {
          setHeldCheckin(entry ? { scope, entry } : null);
          return;
        }
        let receipt = await checkReceipt(client, scope, entry.operation);
        if (revision !== contextRevision.current) return;
        let sent = false;
        if (receipt.state === "not_recorded") {
          if (pending.confirmed) throw new Error("Could not check the posted check-in again. Nothing was sent.");
          if (go === "check") {
            setHeldCheckin({ scope, entry, canRetry: true });
            setNotice("This check-in was not recorded. Nothing new was posted.");
            return;
          }
          if (go === "discard") {
            if (!await journal.clear(entry)) throw new Error("The saved check-in changed. Check it again.");
            if (revision !== contextRevision.current) return;
            setHeldCheckin(null);
            setNotice("The saved check-in was discarded. It was not posted.");
            return;
          }
          if (entry.payload.body !== pending.entry.payload.body || entry.payload.health !== pending.entry.payload.health) {
            setHeldCheckin({ scope, entry });
            throw new Error("The saved check-in changed. Check it again before retrying.");
          }
          try { receipt = await postReceipt(client, scope, entry.operation, entry.payload); }
          catch (e) {
            // Turned down again: with the same words in the form there is nothing left to keep. Else they stay in sight here.
            if (wasRefused(e) && revision === contextRevision.current) {
              const inForm = markdown(written(currentForm.current)) === entry.payload.body, cleared = inForm && await journal.clear(entry).catch(() => false);
              if (revision === contextRevision.current) setHeldCheckin(cleared ? null : { scope, entry, canRetry: true });
            }
            throw e;
          }
          sent = true;
        }
        if (revision !== contextRevision.current || receipt.state === "not_recorded") return;
        setHeldCheckin({ scope, entry, confirmed: true });
        if (receipt.state === "recorded") {
          showConfirmedCheckin(receipt.update, scope.author);
          const { asking } = currentForm.current, mine = currentForm.current;
          // The words that were posted leave the form (they came back with the kept draft); newer ones stay.
          if (markdown(written(currentForm.current)) === entry.payload.body) { draftRevision.current++; setForm(empty); void sayOfGoals(receipt.update, scope.author, mine); }
          setNotice(sent ? "The reviewed check-in is recorded." : "Your original check-in was recorded. Nothing was sent again.");
          void askAbout(receipt.update, scope.author, asking);
        } else setNotice("This check-in was recorded but has since been removed. Nothing was posted again.");
        const cleared = await journal.clear(entry).catch(() => false);
        if (cleared && revision === contextRevision.current) setHeldCheckin(null);
      } catch (e) {
        if (revision === contextRevision.current) throw e;
      } finally { posting.current = false; }
    });
  };

  const signView = useRef({ mode, selected });
  useLayoutEffect(() => { signView.current = { mode, selected }; }, [mode, selected]);
  const signScope = contextRevision.current;
  const runSigns = (fn: () => Promise<void>) => {
    if (busy || capturingRelease.current || writingSigns.current || !signsLoaded || loadingSigns) return;
    writingSigns.current = true;
    void run(async () => { try { await fn(); } finally { writingSigns.current = false; } });
  };
  const saveSigns = async (next: Signoff[], onSaved?: () => void) => {
    const isCurrent = () => signScope === contextRevision.current && signView.current.mode === "gates" && signView.current.selected === selected;
    const k = key(ctx, `signoffs:${selected}`);
    const shown = loadedSigns.current;
    if (!isCurrent() || shown?.key !== k || shown.entries !== checklist) return;
    try {
      const result = await mini.cap<{ swapped: boolean }>("storage.kv", "compareExchange", {
        key: k,
        expectedWorkspace: ctx.workspace,
        expected: shown.snapshot === null ? { present: false } : { present: true, value: shown.snapshot },
        replacement: { present: true, value: next },
      });
      if (!isCurrent()) return;
      if (result.swapped === false) {
        setSignsLoaded(false);
        const snapshot = await client.get<unknown>(k).then(readSigns).catch(error => {
          if (isCurrent()) setSignReadError(explain(error));
          return undefined;
        });
        if (!isCurrent() || snapshot === undefined) return;
        const entries = snapshot ?? [];
        loadedSigns.current = { key: k, snapshot, entries };
        setChecklist(entries);
        setSignsLoaded(true);
        setNotice("Checklist changed in another Mini window. Review the latest items before trying again.");
        return;
      }
      if (result.swapped !== true) throw new Error("Mini could not confirm this sign-off. Reopen Milestones before trying again.");
    } catch (error) {
      if (isCurrent()) throw error;
      return;
    }
    if (!isCurrent()) return;
    loadedSigns.current = { key: k, snapshot: next, entries: next };
    setChecklist(next);
    onSaved?.();
  };
  const viewerName = async () => {
    if (personal(ctx)) return "You";
    if (meCache.current && meCache.current.account === ctx.account) return meCache.current.name;
    const name = (await client.request<{ user: { name: string } }>("GET", "me")).user.name;
    meCache.current = { account: ctx.account, name };
    return name;
  };
  // Before the first check-in: an example to read, and who will see what is posted.
  const [example, setExample] = useState(false);
  const firstCheckin = feed?.length === 0 && !feedError, showExample = firstCheckin && example;
  const chosen = list.find(m => m.id === selected);
  // In a shared project the checklist is everyone's (useSignoffs.ts). What this person kept here before is only offered to it.
  const sharedSigns = !personal(ctx) && canShareSignoffs();
  // A chosen release is one of the team's shared items (sharedRelease.ts): only the checklist everyone in a project has.
  /** A check-in the team discusses or decided something about, asked for from there: the calendar goes to its day. */
  const [sought, setSought] = useState<{ ctx: Context; id: string; at: number } | null>(null);
  useShownRelease(mode === "gates" && sharedSigns && sharedProject && milestonesLoaded && wantedRelease.current === null && chosen ? { key: releaseKey(chosen.id), title: chosen.title } : null, shared => {
    const id = releaseOf(shared), now = activeContext.current, day = checkinOf(shared);
    setNotice("");
    if (day && !personal(now) && now.project) { setError(null); round.stepAside(); setSought({ ctx: now, ...day }); setMode("calendar"); return; }
    if (day) { setError("That check-in belongs to a team’s project. Open that project, then open it again."); return; }
    if (!id || personal(now) || !now.project) { setError(id ? "That release checklist belongs to a team’s project. Open that project, then open it again." : "That is not something Check-ins can open."); return; }
    setError(null);
    wantedRelease.current = id;
    round.stepAside();
    if (mode !== "gates") setMode("gates");
    // It may be newer than the milestones shown here, so they are read again.
    else void reload();
  });
  useEffect(() => {
    const id = wantedRelease.current;
    if (id === null || mode !== "gates" || !milestonesLoaded || confirmedMilestonesRead.current !== generation.current) return;
    wantedRelease.current = null;
    if (list.some(m => m.id === id)) setSelected(id);
    else setError("That release is not among this project’s open milestones any more. Someone may have closed or removed it.");
    paintMilestoneDrafts(n => n + 1);
  });
  const openMilestones = useMemo(() => milestonesLoaded ? list.map(m => m.id) : null, [milestonesLoaded, list]);
  const signs = useSignoffs({ on: sharedSigns && mode === "gates" && !!selected, ctx, client, feed, milestone: selected, milestones: openMilestones, giveBack: (milestone, title) => {
    if (signoffDrafts.current.get(milestone)?.trim()) return;
    signoffDrafts.current.set(milestone, title);
    paintSignoffDrafts(n => n + 1);
  } });
  const ownTitles = sharedSigns && signsLoaded && signs.ready ? notShared(checklist, signs.lines) : [];
  const ownChoice = useOwnChoice(sharedSigns && ownTitles.length > 0, client, ctx, selected);
  const counted = sharedSigns ? signs.signoffs : checklist;
  const writeShared = (go: () => Promise<string | null>, done: () => void) => {
    if (busy || capturingRelease.current) return;
    const isCurrent = () => signScope === contextRevision.current;
    void run(async () => {
      const failed = await go();
      if (!isCurrent()) return;
      if (failed) throw new Error(failed);
      done();
    });
  };
  const addSharedLine = (text: string) => writeShared(() => signs.add(text), () => {
    if (signoffDrafts.current.get(selected) === text) { signoffDrafts.current.delete(selected); paintSignoffDrafts(n => n + 1); }
  });
  const dropMilestone = (m: Milestone) => run(async () => {
    const at = list.indexOf(m), next = await removeOwnMilestone(client, ctx, m.id);
    if (activeContext.current !== ctx) return;
    setList(next); setSelected((next[at] ?? next.at(-1))?.id ?? "");
    setGone({ kind: "milestone", item: m, at });
  });
  const dropSignoff = (item: Signoff) => runSigns(() => saveSigns(checklist.filter(x => x.id !== item.id), () => setGone({ kind: "signoff", item, at: checklist.indexOf(item), in: selected })));
  const undoGone = () => {
    if (gone?.kind === "signoff") {
      if (gone.in === selected && !checklist.some(s => s.id === gone.item.id)) runSigns(() => saveSigns([...checklist.slice(0, gone.at), gone.item, ...checklist.slice(gone.at)], () => setGone(null)));
    } else if (gone) void run(async () => {
      const next = await putBackMilestone(client, ctx, gone.item, gone.at);
      if (activeContext.current !== ctx) return;
      setList(next); setSelected(gone.item.id); setGone(null);
    });
  };
  const signoffOff = busy || (!sharedSigns && (loadingSigns || !signsLoaded));
  /** Add the line typed under Sign-offs: its button, or Enter in the field. */
  const addSignoff = () => {
    const text = signoffDrafts.current.get(selected) ?? "";
    if (signoffOff || composingSignoff.current || !text.trim()) return;
    if (sharedSigns) { addSharedLine(text); return; }
    runSigns(() => saveSigns([...checklist, { id: crypto.randomUUID(), title: text.trim(), reviewedAt: null }], () => {
      if (signoffDrafts.current.get(selected) === text) setNewItem("");
    }));
  };
  const shareOwn = () => writeShared(() => signs.share(ownTitles), () => {
    ownChoice.choose("shared");
    setNotice(`Shared. Everyone in ${signs.place} sees these lines now.`);
  });
  const signsKnown = sharedSigns ? signs.known : signsLoaded && !loadingSigns, checkingSigns = sharedSigns ? signs.opening : loadingSigns;
  const milestoneTasks = personal(ctx) ? tasks : tasks.filter(t => t.milestoneId === selected);
  useKeepFocus(view, busy || checkingSigns);
  // One "today" for the counts and for the list of what is behind them.
  const today = dayString(Date.now());
  const byBoard = readiness(milestoneTasks, counted, doneColumn, today), ready = withoutBoard ? { ...byBoard, ready: counted.length > 0 && !byBoard.unsigned } : byBoard;
  const gatesKnown = gatesLoaded && signsKnown && (sharedSigns || loadedSigns.current?.key === key(ctx, `signoffs:${selected}`));
  const reviewedGatesRead = confirmedGatesRead.current;
  const edit = (change: (draft: Form) => Form) => {
    if (activeContext.current !== ctx || composingDraft.current.size > 0) return false;
    draftRevision.current++;
    setForm(change);
    return true;
  };
  const lastOwn = useLastOwn(labs.leftOff || labs.saidAndDone, ctx, client, feed);
  const leftOff = useLeftOff({ on: labs.leftOff, last: lastOwn, form, edit });
  const said = useSaidDone({ on: labs.saidAndDone, ctx, client, last: lastOwn, feed, form, edit });
  // Both start from the last check-in, so one shows. What happened comes first once the Board knows any of its lines; a list
  // someone has already pressed in stays.
  const saidFirst = said.first && !leftOff.view?.held.size;
  const kept = useKeptDraft({ ctx, owner: personal(ctx) ? "" : draftOwner?.ctx === ctx ? draftOwner.author : null, kv: mini.kv, form, health, restore: draft => {
    if (activeContext.current !== ctx || composingDraft.current.size > 0 || !blank(currentForm.current)) return false;
    draftRevision.current++;
    setForm({ ...currentForm.current, done: draft.done, next: draft.next, blockers: draft.blockers, answers: draft.answers, asking: draft.asking, goals: draft.goals });
    healthTouched.current = true;
    setHealth(draft.health);
    return true;
  }, heard: look => {
    const a = mini.on("storage.changed", (e: unknown) => { const c = e as { workspace?: string; key?: string } | null; if (c?.key && (!c.workspace || c.workspace === ctx.workspace)) look(c.key); });
    const b = mini.on("visibility", v => { if (v) look(); });
    return () => { a(); b(); };
  }, follow: draft => {
    if (activeContext.current !== ctx || composingDraft.current.size > 0 || posting.current) return false;
    draftRevision.current++;
    setForm(draft ? { ...empty, done: draft.done, next: draft.next, blockers: draft.blockers, answers: draft.answers, asking: draft.asking, goals: draft.goals } : empty);
    healthTouched.current = !!draft;
    setHealth(draft?.health ?? "on_track");
    return true;
  } });
  // Words of one's own from an earlier day, posted now, can still count for the day they were written on: midnight came while they
  // were being written, or Mini was closed over them. In a project the Portal says when something was posted.
  const writtenOn = personal(ctx) && kept.from !== null && kept.from > 0 && dayString(kept.from) < dayString(Date.now()) ? kept.from : null;
  const [forThen, setForThen] = useState<number | null>(null), countAt = writtenOn !== null && forThen === writtenOn ? writtenOn : undefined;
  const sharedFeed = !personal(ctx) && !!ctx.project;
  // "Remind me to check in". Its card's Write it opens the form with the draft in it, once the words that were kept are back.
  const [reminding, setReminding] = useState(false), [toWrite, setToWrite] = useState<Context | null>(null);
  const ownRemind = useRemind({ ctx, client, onWrite: () => { setMode("checkins"); setToWrite(ctx); } });
  useEffect(() => { setReminding(false); }, [ctx, mode]);
  useEffect(() => {
    if (!toWrite || mode !== "checkins") return;
    const go = () => { setToWrite(null); if (toWrite === activeContext.current) void draftFromTasks().then(firstBox); };
    if (kept.settled || toWrite !== ctx) { go(); return; }
    const late = setTimeout(go, 4000);
    return () => clearTimeout(late);
  }, [toWrite, mode, kept.settled, ctx]);
  // The blockers of the person's own latest check-in can be made into tasks; in a shared project anyone can, under each check-in.
  const latest = useMemo(() => (sharedFeed ? null : ownIn(feed ?? [], "only-me")), [feed, sharedFeed]);
  const drawBlockers = (u: Update): DrawBlockers | undefined => u.id !== latest?.id || !parseCheckin(u.body)?.blockers.length ? undefined
    : (plain, glance) => <BlockerLines key={`${key(ctx, "blockers")}:${u.id}`} body={u.body} ctx={ctx} client={client} fresh={feed} glance={glance} plain={plain} />;
  const talk = useTalk({ on: sharedFeed, ctx, client, feed });
  const [onScreen, setOnScreen] = useState(true);
  // "Just now" and "Yesterday" go on with the clock in a window that stays open.
  const [, setMinute] = useState(0);
  useEffect(() => mini.activeInterval?.(() => setMinute(n => n + 1), 60_000), []);
  const good = useHighlights({ on: sharedFeed, ctx, client, feed }), thanked = good.news.length > 0;
  const work = useShownWork({ on: sharedFeed, ctx, client, feed }), toShow = useWorkDraft({ ctx, client, work });
  /** The way to add to it stands under one's newest check-in, and in the calendar under each of one's own. */
  const newestOwn = useMemo(() => feed?.find(u => work.mayAdd(u) && !!parseCheckin(u.body))?.id, [feed, work.ready, work.shared, work.entries]);
  const drawDone = (u: Update): DrawDone => (plain, mark, glance) => <DoneLines u={u} good={good} glance={glance} mark={mark} plain={plain} onNotice={setNotice} />;
  useEffect(() => mini.on("visibility", setOnScreen), []);
  // Schedule is asked who is away only once something here would wait for them.
  const [waited, setWaited] = useState({ me: "me", on: false });
  const out = useDaysAway({ on: sharedFeed, need: waited.on, seen: onScreen, ctx, client, feed, me: waited.me });
  const round = useRound({ on: sharedFeed, ctx, feed, out, refresh: () => { void reload(); } });
  const roundSays = sharedFeed && (round.aside || (round.going && !round.inside));
  const way = useOpenBlockers({ on: sharedFeed, ctx, client, feed, typing: !!form.blockers.trim(), refresh: () => { void reload(); } });
  const latestWay = useRef(way);
  latestWay.current = way;
  const goals = useGoals({ on: sharedFeed, ctx, client, feed, way }), latestGoals = useRef(goals);
  latestGoals.current = goals;
  /** The goal whose page is open; `say`: opened to say where it is. */
  const [goalAt, setGoalAt] = useState<{ ctx: Context; id: string | null; say?: true } | null>(null);
  /** A goal handed over on Home, to use in this project (otherGoals.ts). */
  const [handed, setHanded] = useState<{ ctx: Context; goal: Other } | null>(null), lastHanded = useRef<number>();
  useEffect(() => {
    try { return mini.onViewParams(p => { const got = goalAsked(p, Date.now()); if (!got || got.at === lastHanded.current) return; lastHanded.current = got.at; setHanded({ ctx: activeContext.current, goal: got.goal }); setGoalAt(null); setMode("goals"); }); } catch { return undefined; }
  }, []);
  /** A row of the launcher or of a widget names where to go (places.ts). A window that is put back was there once: that is no press. */
  const [sent, setSent] = useState<{ ctx: Context; way: Way } | null>(null);
  useEffect(() => { try { return mini.onViewParams((p, handoff) => { const way = placeAsked(p); if (way && !handoff?.resume) setSent({ ctx: activeContext.current, way }); }); } catch { return undefined; } }, []);
  useEffect(() => {
    if (!sent) return;
    setSent(null);
    const { place, goal } = sent.way;
    if (place === "goals") { openGoal(goal ?? null); return; }
    if (place === "page" && !sharedFeed) { goTo("checkins"); setNotice("A page to share is made in a project. Switch to one, then try again."); return; }
    goTo(place === "write" ? "checkins" : place);
    if (place === "write") requestAnimationFrame(firstBox);
  }, [sent]);
  const openGoal = (id: string | null, say?: true) => { setError(null); setNotice(""); setGoalAt({ ctx, id, ...(say ? { say } : {}) }); setMode("goals"); };
  const writingNow = () => !!document.activeElement?.closest(".composer");
  const needs = useNeeds(way, writingNow), sorted = useSorted(way, writingNow);
  const days = useCheckinDays({ on: sharedFeed, ctx, client, feed, out, refresh: () => { void reload(); } });
  const inARow = useStreak(ctx, client, feed);
  const waits = !!days.plan || !!round.value;
  useEffect(() => setWaited({ me: way.me, on: waits }), [way.me, waits]);
  const asks = useQuestions({ on: sharedFeed, ctx, client, feed });
  asked.current = asks.list;
  // The Portal takes no check-in from someone who can only look, so they are told before they write one. What is written already stays in reach.
  const lookOnly = sharedFeed && asks.ready && !asks.offline && !asks.canWrite && blank(form) && !heldCheckin;
  const feedHeading = useRef<HTMLHeadingElement>(null);
  // One reminder for a project: the picked time, or the one before its check-in days (oneReminder.ts).
  const reminders = oneReminder(ownRemind, days), { remind } = reminders;
  const hands = useHandovers({ on: sharedFeed, seen: mode === "checkins" && onScreen, ctx, client, feed, way, busy: writingNow });
  const handsSay = sharedFeed && (!!hands.draft || !!hands.offer || hands.top.some(callsForMe));
  // The widget goes by what this page leaves behind, and leads back to one line of it.
  const waiting = [...way.needs.map(n => waitId("need", n.b.key)), ...hands.list.filter(h => !h.mine && callsForMe(h)).map(h => `${waitId("hand", h.who)}:${waitsForMe(h).length}`), ...way.open.filter(b => b.mine && way.where(b).over).map(b => waitId("sorted", b.key)), days.status?.me ?? ""].join(" ");
  useLooked({ live: sharedFeed && way.ready && !way.offline && hands.ready && !hands.offline && days.ready && !days.offline, seen: onScreen, ctx, client, waiting,
    is: { who: way.me, canWrite: way.canWrite, zone: days.zone, ...(days.status?.me === "none" ? { uncounted: true } : {}), ...(round.known ? { round: round.known } : {}) } });
  useWaitLink({ view, ready: mode === "checkins" && !!feed && (!sharedFeed || (way.ready && hands.ready && days.ready)),
    open: ({ kind }) => { setError(null); setNotice(""); setMode("checkins"); if (kind !== "round") round.stepAside(); },
    raise: ({ kind, of }) => { if (kind === "need") needs.raise(of); else if (kind === "hand") hands.raise(of); else if (kind === "sorted") sorted.raise(of); },
    at: ({ kind, of }) => { const id = CSS.escape(of); return kind === "need" ? `.need-row[data-row="${id}"]` : kind === "hand" ? `[data-hand="${id}"] .hand-body:not([hidden]) [data-asks]` : kind === "sorted" ? `[data-sorted="${id}"]` : kind === "round" ? ".round-line" : days.status?.me === "open" ? ".composer textarea" : null; },
    onGone: () => setNotice(GONE) });
  const me = sharedFeed && draftOwner?.ctx === ctx ? draftOwner.author : null;
  const around = useAround({ on: mode === "checkins" && sharedFeed, ctx, client, feed, talk, me, own: useMemo(() => (me ? ownIn(feed ?? [], me)?.id : undefined), [feed, me]), seen: onScreen });
  /** This person's newest check-in, whose lines a goal can be tied to. */
  const mineLast = useMemo(() => ownIn(feed ?? [], sharedFeed ? goals.me : "only-me"), [feed, goals.me, sharedFeed]);
  const movedOffer = useMoved({ on: mode === "checkins" && sharedFeed, ctx, client, feed, me });
  const catching = useCatchUp({ on: mode === "checkins" && sharedFeed, ctx, me, feed, way, visible: onScreen });
  // A check-in is marked by the blockers list (Labs), and by the way back below whether that is on or not.
  const [led, setLed] = useState(false);
  const marked = useMarkedEntry(labs.blockersStay || led, ctx, view);
  const weeks = useWeekFilter(labs.healthWeeks, ctx, feed, sharedFeed), inWeek = weeks.within(feed);
  // The health chips count what the week holds; a kind that is no longer there is not kept as a filter.
  const healthChips = healthCounts(inWeek ?? []), health1 = healthChips.some(c => c.health === onlyHealth) ? onlyHealth : null;
  const shown = health1 ? inWeek?.filter(u => u.health === health1) : inWeek, found = shown?.filter(u => matches(u, search));
  // The first check-ins at once, the rest as the page is scrolled: every key typed in the form above draws the list again.
  const chunk = useAutoChunk(found?.length ?? 0, { initial: ENTRIES_FIRST, step: ENTRIES_FIRST / 2, resetKey: `${milestoneScope}|${search}|${health1}|${weeks.picked?.start}`, minShown: 1 + (found?.findIndex(u => marked.is(u.id) || catching.here(u.id)) ?? -1) });
  const rows = found?.slice(0, chunk.shown);
  // `{ update }` in the view params: the way back to a check-in that was sent to another app (EntryMore.tsx).
  const [wanted, setWanted] = useState<string | null>(() => updateOf(mini.view?.params));
  useEffect(() => mini.on("command", ({ name, args }) => { const id = name === "view.params" ? updateOf(args) : null; if (id) setWanted(id); }), []);
  useEffect(() => {
    if (!wanted || !feed) return;
    setWanted(null);
    if (!feed.some(u => u.id === wanted)) { setNotice("That check-in is not in this list any more."); return; }
    setMode("checkins"); setSearch(""); setOnlyHealth(null); weeks.pick(null);
    setLed(true); marked.open(wanted);
  }, [wanted, feed]);
  // The check-in just posted settles in on top and the earlier ones make room; another health or week is another list. The first read moves nothing.
  const clearSearch = () => { setSearch(""); searchBox.current?.querySelector("input")?.focus(); };
  const stack = useRef<HTMLElement>(null), feedRead = useRef(false);
  const [entries] = useState<RefObject<HTMLElement | null>>(() => ({ get current() { return feedRead.current ? stack.current : null; } }));
  useListMotion(entries, rows?.map(u => u.id) ?? [], { selector: ":scope > .entry", view: `${health1 ?? ""}|${weeks.picked?.start ?? ""}|${search.trim()}` });
  useLayoutEffect(() => { feedRead.current = feed !== null; });
  const patch = (field: "done" | "next" | "blockers", value: string) => { draftRevision.current++; setForm(f => ({ ...f, [field]: value, ...(field === "blockers" && f.asking ? { asking: followed(f.asking, f.blockers, value) } : {}) })); };
  // One press takes back what a button just did to the form, for as long as nothing was written since.
  const [step, setStep] = useState<Step | null>(null);
  useEffect(() => { setStep(s => s && !sameText(s.after, form) ? null : s); }, [form]);
  const firstBox = () => (view.current?.querySelector(".composer textarea") as HTMLTextAreaElement | null)?.focus();
  const applyStep = (kind: Step["kind"], after: Kept, said: string, more?: string[]) => {
    const before = { ...wordsOf(currentForm.current), health: currentHealth.current };
    // Drafting from tasks twice in a row is one step: Undo goes back to what was written before the first.
    const first = kind === "tasks" && step?.kind === "tasks" && sameText(before, step.after) ? step.before : before;
    draftRevision.current++;
    setForm(f => ({ ...f, ...wordsOf(after) }));
    setHealth(after.health);
    setStep({ kind, before: first, after, said, ...(more ? { more } : {}), ...(kind === "rest" && step ? { back: step } : {}) });
  };
  /** Lines from "Between you and others". Right after a draft from tasks they are part of it, so one Undo takes both back. */
  const addMoved = (lines: MovedLine[]) => {
    if (activeContext.current !== ctx || composingDraft.current.size > 0) return;
    const before = wordsOf(currentForm.current), { words, added } = putMoved(before, lines);
    const start = step?.kind === "tasks" && sameText(before, step.after) ? step.before : null;
    movedOffer.close();
    applyStep("tasks", { ...words, health: currentHealth.current }, addedLines(start ? lineCount(words) - lineCount(start) : added, "your tasks"));
    firstBox();
  };
  const undoStep = () => {
    if (!step || activeContext.current !== ctx || composingDraft.current.size > 0 || !sameText(currentForm.current, step.after)) return;
    draftRevision.current++;
    setForm(f => ({ ...f, ...wordsOf(step.before) }));
    setHealth(step.before.health);
    healthTouched.current ||= step.kind === "cleared";
    setStep(step.back ?? null);
    movedOffer.close();
    setNotice(step.kind === "cleared" ? "Your words are back." : "Taken back.");
    firstBox();
  };
  // One of the person's own check-ins open for a change, as it read when it was opened. Focus goes back to its Edit after.
  const [editing, setEditing] = useState<{ ctx: Context; update: Update } | null>(null);
  const edited = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = edited.current;
    if (editing || id === null) return;
    edited.current = null;
    [...(view.current?.querySelectorAll<HTMLElement>("[data-edit]") ?? [])].find(e => e.dataset.edit === id)?.querySelector("button")?.focus();
  }, [editing]);
  /** Takes back the check-in just posted on one's own, and puts its words in the form again. Only while nothing new is written there. */
  const unpost = () => {
    const last = justPosted;
    if (!last || last.ctx !== ctx || !blank(currentForm.current) || composingDraft.current.size > 0) return;
    return run(async () => {
      const shown = work.of(last.update);
      await deleteOwn(client, ctx, last.update);
      toShow.takeBack(shown);
      for (const s of shown) await work.remove(s.id);
      if (last.goals?.length) await goals.unsayWith(last.update.id).catch(() => { /* without its check-in it no longer counts */ });
      if (activeContext.current !== ctx) return;
      feedWrites.current++;
      setFeed(f => f?.filter(u => u.id !== last.update.id) ?? f);
      setJustPosted(null); setPosted(null);
      if (blank(currentForm.current)) {
        draftRevision.current++;
        setForm(f => ({ ...f, ...wordsOf(last.words), goals: last.goals })); setHealth(last.words.health);
        healthTouched.current = true;
      }
      setNotice("Taken back. Your words are in the form.");
      firstBox();
    });
  };
  const saveEdit = async (was: Update, words: Pick<Draft, "done" | "next" | "blockers">, next: Health) => {
    // Refused: the list is read again, so what is there now shows once the editor is closed.
    const saved = await changeOwn(client, ctx, was, words, next).catch(e => { void reload(); throw e; });
    if (activeContext.current !== ctx) return;
    feedWrites.current++;
    setFeed(f => f?.map(u => (u.id === saved.id ? saved : u)) ?? f);
    good.reworded(was, saved);
    setNotice("Check-in changed.");
  };
  const deleted = useDeleted({ ctx, client, kv: mini.kv, onNotice: setNotice, edit: change => { feedWrites.current++; setFeed(f => f && change(f)); },
    focusEntry: id => { ([...(view.current?.querySelectorAll<HTMLElement>("[data-delete]") ?? [])].find(e => e.dataset.delete === id)?.querySelector("button") ?? feedHeading.current)?.focus({ preventScroll: true }); } });
  const exportOwn = (all: Update[]) => run(async () => {
    const me = sharedFeed ? await signedIn(client) : "only-me";
    if (activeContext.current !== ctx) return;
    if (!me) throw new Error("Could not tell which check-ins are yours. Try again.");
    const first = all.reduce<Update | null>((o, u) => !o || u.createdAt < o.createdAt ? u : o, null);
    const own = ownCheckins(!sharedFeed && first ? [...all, ...await pastOwn(client, ctx, first)] : all, me);
    if (!own.length) { setNotice("None of these check-ins is yours."); return; }
    const saved = saveMarkdown(`Check-ins ${dayStamp()}.md`, checkinsMarkdown(own, at => new Date(at).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })));
    setNotice(saved ? `Saved ${own.length} ${own.length === 1 ? "check-in" : "check-ins"} as a Markdown file.` : "The file could not be saved.");
  });
  const draftFromTasks = () => {
    const revision = draftRevision.current, scope = contextRevision.current;
    return run(async () => {
      const draft = await makeDraft(client, ctx).catch(error => {
        if (scope !== contextRevision.current) return null;
        throw new Error(isUnlistedAction(error)
          ? "Board tasks aren’t available here. Your draft is unchanged."
          : "Could not read your Board tasks. Your draft is unchanged.");
      });
      if (!draft || scope !== contextRevision.current) return;
      if (revision !== draftRevision.current) { setNotice("Your draft has changed. The task draft was not applied."); return; }
      movedOffer.look();
      const base = taskBase(currentForm.current, step), fresh = withoutSaid(base, draft), { words, added } = addLines(base, fresh, true), now = { ...wordsOf(currentForm.current), health: currentHealth.current };
      if (sameText(words, now)) {
        const said = !blank(draft) ? "Your tasks are already in this check-in." : draft.more.length ? `Nothing new in your tasks ${draft.from}.` : "You have no tasks on the Board to add.";
        if (!step && unsaid(fresh.more, words).length) setStep({ kind: "tasks", before: now, after: now, said, more: fresh.more });
        else setNotice(said);
        return;
      }
      applyStep("tasks", { ...words, health: healthTouched.current ? currentHealth.current : draft.suggestedHealth }, addedLines(added, `your tasks ${draft.from}`), fresh.more);
    });
  };
  const pullSources = (today = false) => {
    const scope = contextRevision.current;
    return run(async () => {
      const sources = await gather(client, ctx, Date.now(), today);
      if (scope !== contextRevision.current) return;
      const selected = new Set<string>();
      const buckets: Record<string, Bucket> = {};
      for (const item of sources.items) {
        const choice = sourceChoices.current.get(item.key);
        // A renamed item is not the same text the person opted into or moved.
        if (choice ? choice.title === item.title && choice.picked : today ? finishedSince(item) : selectedByDefault(item)) selected.add(item.key);
        if (choice?.title === item.title && choice.bucket) buckets[item.key] = choice.bucket;
      }
      setGathered(sources);
      setPicked(selected);
      setMoved(buckets);
      setPickedDay(today ? { some: selected.size > 0 } : null);
    });
  };
  /** The open tasks a draft did not list, while the check-in still does not say them. */
  const rest = unsaid(step?.more ?? [], form);
  const askNow = askWords && blank(form) && !healthTouched.current && !form.goals?.length;
  const addRest = () => {
    if (activeContext.current !== ctx || composingDraft.current.size > 0 || !step) return;
    const { words, added } = addLines(currentForm.current, { ...wordsOf(empty), next: rest.join("\n") }, true);
    applyStep("rest", { ...words, health: currentHealth.current }, addedLines(added, "your other open tasks"));
    firstBox();
  };
  // Opened from the Dashboard's wrap-up to write today's check-in (fromDay.ts): once the check-ins are read, which say what was told already.
  const [dayAsk, setDayAsk] = useState<number | null>(null), [pickedDay, setPickedDay] = useState<{ some: boolean } | null>(null);
  const lastAsk = useRef<number>(), gatheringDay = useRef<number>();
  useEffect(() => {
    try {
      return mini.onViewParams(p => {
        const at = dayAsked(p, Date.now());
        if (at === null || at === lastAsk.current) return;
        lastAsk.current = at;
        setMode("checkins");
        setDayAsk(at);
      });
    } catch { return undefined; }
  }, []);
  useEffect(() => {
    if (dayAsk === null || gatheringDay.current === dayAsk || mode !== "checkins" || busy || (feed === null && !feedError)) return;
    gatheringDay.current = dayAsk;
    void pullSources(true).finally(() => setDayAsk(ask => (ask === dayAsk ? null : ask)));
  }, [dayAsk, mode, busy, feed, feedError]);
  const shell = inShell();
  const viewTitle = mode === "gates" ? (chosen ? `Milestones · ${chosen.title}` : "Milestones") : mode === "check" ? "Weekly check" : mode === "calendar" ? "Calendar" : mode === "goals" ? "Goals" : mode === "highlights" ? "Highlights" : mode === "page" ? "Page to share" : APP_NAME;
  useEffect(() => { setTitle(viewTitle); }, [viewTitle]);
  /** Add the milestone typed: its button, or Enter in the field. `first`: from the page that has none yet. */
  const addMilestone = (first: boolean) => {
        if (busy) return;
        const draft = milestoneDrafts.current.get(milestoneScope);
        if (composingMilestone.current || !draft?.text.trim() || !milestonesLoaded || confirmedMilestonesRead.current !== generation.current || activeContext.current !== ctx || addingMilestone.current) return;
        addingMilestone.current = true;
        void run(async () => {
          const isCurrent = () => activeContext.current === ctx && mini.context?.workspace === ctx.workspace;
          const title = draft.text.trim();
          const m = draft.pending?.title === title ? draft.pending : { id: crypto.randomUUID(), title };
          milestoneDrafts.current.set(milestoneScope, { ...draft, pending: m });
          try {
            const next = await addLocalMilestone(client, ctx, m, isCurrent);
            if (!next || !isCurrent()) return;
            setList(next); setSelected(m.id);
            // Adding the first milestone from the open empty state keeps the fold open, so focus stays on the button.
            if (first) setMilestoneOpen(true);
            const latest = milestoneDrafts.current.get(milestoneScope)?.text ?? "";
            milestoneDrafts.current.set(milestoneScope, { text: latest.trim() === m.title ? "" : latest });
            paintMilestoneDrafts(n => n + 1);
          } catch (e) { if (isCurrent()) throw e; }
          finally { addingMilestone.current = false; }
        });
  };
  const milestoneForm = (primary: boolean) => <div class="actions"><Field label="Name" placeholder="Spring release" value={newMilestone} onInput={setNewMilestone} onEnter={() => addMilestone(primary)}
        onCompositionStart={() => { if (activeContext.current === ctx) composeMilestone(true); }}
        onCompositionEnd={text => {
          if (activeContext.current !== ctx || !composingMilestone.current) return;
          setNewMilestone(text);
          composeMilestone(false);
        }} /><Button kind={primary ? "primary" : undefined} disabled={busy || unfinishedMilestone || !milestonesLoaded || !newMilestone.trim()} onClick={() => addMilestone(primary)}>Add milestone</Button></div>;
  const goTo = (value: Mode) => { wantedRelease.current = null; setSought(null); setGatesLoaded(false); setSignsLoaded(false); setError(null); setNotice(""); setGoalAt(null); setMode(value); };
  return <main class={`mini-root page${shell ? " in-shell" : ""}`}>
    {shell ? <h1 class="sr-only">{viewTitle}</h1> : <h1>{APP_NAME}</h1>}
    <div class="viewbar" data-mini-region="mode-switch" data-mini-region-label="Views"><Segmented label="Check-ins views" value={mode} onChange={goTo} items={MODES.filter(m => !LATER.includes(m.value) || mode === m.value)} />
      {!personal(ctx) && <IconButton icon="more" label="More views" haspopup="menu" expanded={!!views} onClick={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setViews(views ? null : { x: Math.max(8, r.right - 200), y: r.bottom + 4 }); }} />}
      {views && <Popover x={views.x} y={views.y} width={200} label="More views" onClose={() => setViews(null)}>
        {MODES.filter(m => LATER.includes(m.value) && m.value !== mode && (m.value !== "page" || sharedFeed)).map(m => <MenuItem key={m.value} icon={m.value === "page" ? "file" : "history"} onClick={() => { setViews(null); goTo(m.value); }}>{m.label}</MenuItem>)}</Popover>}</div>
    {mode !== "check" && <><ErrorNote error={errorAtPost && mode === "checkins" && !lookOnly ? null : error} /><p class="muted"><span aria-live="polite">{notice}</span>{mode === "checkins" && notice === POSTED && justPosted?.ctx === ctx && blank(form) && <> <LinkButton onClick={() => void unpost()}>Undo</LinkButton></>}</p></>}
    <div ref={view} class="mode-view">
    {mode === "check" ? <CheckPanel ctx={ctx} /> : mode === "calendar" ? <CalendarPage key={milestoneScope} ctx={ctx} client={client} feed={feed} shared={sharedFeed} me={me ?? days.me} canWrite={sharedFeed && days.canWrite} offline={sharedFeed && days.offline}
      plan={days.plan} dayEntries={days.entries} wayEntries={way.entries} readTo={readTo} asked={!!most} onEarlier={() => setFurther(ctx)} error={feedError} retrying={retryingFeed === ctx} onRetry={() => void retryFeed()} place={calendar}
      sought={sought?.ctx === ctx ? sought : null} onSought={there => { setSought(null); if (!there) setNotice("That check-in is not here any more. This is the day it was from."); }} onNotice={setNotice}
      talk={(u, past) => <><WorkWith u={u} work={work} draft={toShow} offer={!!parseCheckin(u.body)} onNotice={setNotice} /><EntryGoals u={u} goals={goals} onOpen={openGoal} />{sharedFeed && <EntryFoot u={u} talk={past ? { ...talk, canWrite: false } : talk} good={past ? { ...good, canWrite: false } : good} ctx={ctx} client={client} visible={onScreen} onNotice={setNotice} stands={around.stands(u)} />}</>} onList={setWanted} onWrite={lookOnly ? null : () => { setMode("checkins"); requestAnimationFrame(firstBox); }} />
      : mode === "goals" ? <GoalsPage key={`${milestoneScope}:goals`} goals={goals} ctx={ctx} client={client} feed={feed} opened={goalAt?.ctx === ctx ? goalAt.id : null} latest={mineLast} start={goalAt?.say ? "say" : undefined} handed={sharedFeed && handed?.ctx === ctx ? handed.goal : null} onHanded={() => setHanded(null)} onOpened={id => setGoalAt({ ctx, id })} onOpenCheckin={setWanted} />
      : mode === "page" ? <SharePage key={milestoneScope} ctx={ctx} client={client} feed={feed} goals={goals} good={good} way={way} me={me} place={way.place} readTo={readTo} asked={!!most} onEarlier={() => setFurther(ctx)} kept={calendar} />
      : mode === "highlights" ? <HighlightsPage key={milestoneScope} good={good} work={work} onNotice={setNotice} ctx={ctx} client={client} onOpen={setWanted} onBack={() => setMode("checkins")} /> : mode === "checkins" ? <section ref={stack} class="stack">
      {sharedFeed && <RoundLine round={round} onAside={() => firstBox()} />}
      {sharedFeed && <><span class="sr-only" role="status">{needs.heard}</span><Needs key={milestoneScope} rows={needs.top} way={way} away={out} card /></>}
      {sharedFeed && <HandoverTop key={`${milestoneScope}:hands`} hands={hands} quiet={roundSays || needs.top.length > 0 || sorted.top.length > 0} />}
      {sharedFeed && <SortedOut key={`${milestoneScope}:sorted`} rows={sorted.top} way={way} />}
      {/* One thing above the form at a time: a round that is going on and what a teammate asks or hands over come before what is new, and that before what the last check-in left. */}
      {sharedFeed && !roundSays && !needs.top.length && !sorted.top.length && !handsSay && <ThanksCard key={`${milestoneScope}:thanks`} good={good} visible={onScreen} onOpen={() => { good.putAway(); setNotice(""); setMode("highlights"); }} onClose={() => feedHeading.current?.focus({ preventScroll: true })} />}
      {!thanked && !roundSays && !needs.top.length && !sorted.top.length && !handsSay && <CatchUpLine catching={catching} visible={onScreen} root={stack} onStep={() => { setSearch(""); setOnlyHealth(null); weeks.pick(null); }} />}
      {!thanked && !roundSays && !needs.top.length && !sorted.top.length && !handsSay && !catching.news && (leftOff.view && !saidFirst ? <LeftOffCard key={leftOff.view.key} view={leftOff.view} />
        : said.view && <SaidDoneCard key={said.view.key} view={said.view} onProblem={setNotice} />)}
      {!thanked && !roundSays && !needs.top.length && !sorted.top.length && !handsSay && !catching.news && !(leftOff.view && !saidFirst) && !said.view && <QuietGoal goals={goals} visible={onScreen} now={Date.now()} onSay={id => openGoal(id, true)} onOpen={openGoal} onClose={() => feedHeading.current?.focus({ preventScroll: true })} />}
      {lookOnly ? <p class="muted">You can read the check-ins here, but not post one. Your access to this project is view only. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></p>
      : <div class="composer stack" data-mini-region="composer" data-mini-region-label="Check-in form" onKeyDown={e => {
        // Enter goes on with a list. Ctrl/Cmd+Enter in a box posts, the same as pressing Post check-in.
        if (goOnWithList(e)) return;
        if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.isComposing || !(e.target instanceof HTMLTextAreaElement)) return;
        e.preventDefault();
        (e.currentTarget.querySelector(".post-checkin") as HTMLButtonElement | null)?.click();
      }}>
      <div class="actions"><Button disabled={busy} onClick={() => void draftFromTasks()}>Draft from my tasks</Button>
        {firstCheckin && <Button kind="ghost" pressed={example} onClick={() => setExample(v => !v)}>{example ? "Hide the example" : "See an example"}</Button>}
      <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={e => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setMenu(menu ? null : { x: r.right - 240, y: r.bottom + 4 });
      }} /></div>
      {menu && <Popover x={menu.x} y={menu.y} width={240} label="More for check-ins" onClose={() => setMenu(null)}>
        <MenuItem icon="sliders" disabled={busy} onClick={() => { setMenu(null); void pullSources(); }}>Pick what to include</MenuItem>
        {sharedFeed && hands.canWrite && !hands.own && !hands.draft && <MenuItem icon="users" onClick={() => { setMenu(null); hands.begin(); }}>Hand over before you are away</MenuItem>}
        {!blank(form) && <MenuItem icon="agent" onClick={() => {
        setMenu(null);
        if (activeContext.current !== ctx || composingDraft.current.size > 0) return;
        mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: `Refine this check-in while preserving its meaning:\n\n${markdown(written(currentForm.current))}`, send: false, source: "checkin" } });
      }}>Ask Agent to refine</MenuItem>}
        {remind.known && !personal(ctx) && <MenuItem icon="bell" sub={remind.reminder ? whenWords(remind.reminder) : undefined} onClick={() => { setMenu(null); setReminding(true); }}>Remind me to check in</MenuItem>}
        {!!feed?.length && <MenuItem icon="download" onClick={() => { setMenu(null); void exportOwn(feed); }}>Export my check-ins</MenuItem>}
      </Popover>}
      {dayAsk !== null && <p class="muted" role="status">Gathering your day…</p>}
      {gathered ? <section class="stack" aria-label="Draft sources">
        <div class="entry-head"><p class="muted">{pickedDay ? dayWords(pickedDay.some, !blank(form)) : `${gathered.since}. Nothing is shared unless you pick it.`}</p><IconButton icon="x" label="Close" onClick={() => setGathered(null)} /></div>
        {gathered.items.length === 0 && !Object.values(gathered.state).includes("unavailable") && <p role="status" class="muted">Nothing to pick from right now.</p>}
        {(Object.keys(sourceLabel) as SourceId[]).map(id => {
          const items = gathered.items.filter((i: Candidate) => i.source === id), n = items.filter(i => picked.has(i.key)).length;
          if (!items.length && gathered.state[id] !== "unavailable") return null;
          // To-dos say more than the notes they are in, and likely tasks more than every other open one, so those wait behind a press.
          const later = items.filter(i => (i.rest || (i.whole && !items.every(x => x.whole))) && !sourceChoices.current.has(i.key));
          const open = unfolded.has(id), shown = open ? items : items.filter(i => !later.includes(i)), k = later.length;
          return <div role="group" aria-label={`${sourceLabel[id]}, ${shown.length} ${shown.length === 1 ? "item" : "items"}, ${n} selected`} class="stack" key={id}>
          <h3>{sourceLabel[id]} <span class="muted">({shown.length})</span></h3>
          {gathered.state[id] === "unavailable" ? <p role="status" class="muted">{sourceLabel[id]} is unavailable right now.</p> : shown.map((i: Candidate) => <div class="entry-head" key={i.key}>
            <Checkbox checked={picked.has(i.key)} label={i.title} sub={i.detail} onChange={v => chooseSource(i, v)} />
            {picked.has(i.key) ? <Select<Bucket> ariaLabel={`Move ${i.title} to`} value={moved[i.key] ?? i.bucket} onChange={v => moveSource(i, v)} options={[{ value: "done", label: "Done" }, { value: "today", label: "Today" }, { value: "blockers", label: "Blockers" }]} /> : null}
          </div>)}
          {k > 0 && <Button size="sm" kind="ghost" class="lab-fold" expanded={open} onClick={() => setUnfolded(all => { const next = new Set(all); if (!next.delete(id)) next.add(id); return next; })}>{id === "notes" ? open ? "Hide whole notes" : `Show ${k} whole ${k === 1 ? "note" : "notes"}`
            : open ? "Show fewer" : `Show ${k} more open ${k === 1 ? "task" : "tasks"}`}</Button>}
        </div>; })}
        <div class="actions"><Button disabled={picked.size === 0} onClick={() => { const chosen = gathered.items.filter((i: Candidate) => currentPicked.current.has(i.key)).map((i: Candidate) => ({ ...i, bucket: currentMoved.current[i.key] ?? i.bucket })); if (!chosen.length) return; const d = composeDraft(chosen), { words, added } = addLines(currentForm.current, d); if (!added) { setNotice("Those lines are already in your draft."); return; } applyStep("picked", { ...words, health: healthTouched.current ? currentHealth.current : d.suggestedHealth }, addedLines(added, "what you picked")); }}>Add to draft</Button></div>
      </section> : null}
      {/* One line at a time: what was just done, with its Undo, comes before the note on where the words came from. */}
      {kept.from !== null && !step && <p class="muted kept-draft" role="status">Your unposted check-in{timeAgo(kept.from) && ` from ${timeAgo(kept.from).toLowerCase()}`} is back. <LinkButton onClick={() => {
        if (activeContext.current !== ctx || composingDraft.current.size > 0) return;
        healthTouched.current = false;
        applyStep("cleared", { ...wordsOf(empty), health: "on_track" }, "Your words were cleared.");
        firstBox();
      }}>Start over</LinkButton></p>}
      {writtenOn !== null && <Checkbox checked={countAt !== undefined} onChange={yes => setForThen(yes ? writtenOn : null)} label={`Post it for ${dayOf(writtenOn, Date.now())}, when you wrote it`} />}
      {kept.unread && <p class="muted kept-draft" role="status">{UNREAD} <LinkButton onClick={() => void kept.unread?.().catch(() => {})}>Remove the old one</LinkButton></p>}
      {step && <p class="muted kept-draft"><span>{step.said}</span>{!sameText(step.before, step.after) && <> <LinkButton onClick={undoStep}>Undo</LinkButton></>}{rest.length > 0
        && <span class="draft-rest"> {rest.length} more open {rest.length === 1 ? "task" : "tasks"}. <LinkButton onClick={addRest}>{rest.length === 1 ? "Add it" : "Add them"}</LinkButton></span>}</p>}
      <MovedOffer moved={movedOffer} form={form} busy={busy} onAdd={addMoved} />
      {/* Each box says what goes in it, so an empty check-in is easy to start. */}
      {showExample && <p class="muted kept-draft" role="status">This is an example to read. It goes as you write, and it is never posted.</p>}
      {([["done", "Completed"], ["next", "Up next"], ["blockers", "Blockers"]] as const).map(([field, label]) => (
        <div key={field} onCompositionStart={() => { if (activeContext.current === ctx) composingDraft.current.add(field); }}
          onCompositionEnd={event => {
            if (activeContext.current !== ctx || !(event.target instanceof HTMLTextAreaElement)) return;
            patch(field, event.target.value);
            composingDraft.current.delete(field);
          }}>
          <TextArea label={label} value={form[field]} onInput={value => patch(field, value)} rows={Math.min(8, Math.max(3, form[field].split("\n").length))} placeholder={(showExample ? EXAMPLE : HINTS)[field]} />
        </div>
      ))}
      {sharedFeed && <AskFor key={`${milestoneScope}:ask`} text={form.blockers} asking={form.asking} way={way} away={out} writing={!blank(form)}
        onChoose={change => { if (activeContext.current !== ctx) return; draftRevision.current++; setForm(f => ({ ...f, asking: change(f.asking) })); }}
        onAgain={b => {
          if (activeContext.current !== ctx || composingDraft.current.size > 0) return;
          const had = currentForm.current.blockers.trimEnd(), line = typedBlockers(had).length && !/^\s*[-*•+]\s/.test(had) ? b.text : `- ${b.text}`;
          patch("blockers", had ? `${had}\n${line}` : line);
        }} />}
      {sharedFeed && (asks.canWrite || form.answers?.some(saysSomething)) && <QuestionFields key={milestoneScope} list={asks.canWrite ? asks.list : null} answers={form.answers ?? []}
        onType={change => { if (activeContext.current !== ctx) return; draftRevision.current++; setForm(f => ({ ...f, answers: change(f.answers ?? []) })); }}
        composing={(id, yes) => { if (yes && activeContext.current === ctx) composingDraft.current.add(`answer:${id}`); else composingDraft.current.delete(`answer:${id}`); }} />}
      <WorkToGo key={`${milestoneScope}:shown`} lines={linesOf({ body: markdown(written(form)) })} work={work} draft={toShow} onNotice={setNotice} />
      <GoalSays key={`${milestoneScope}:goals`} goals={goals} says={form.goals ?? []} from={{ done: tiedIn(form.done), blockers: tiedIn(form.blockers) }} onAdd={() => openGoal(null)}
        onChange={next => { if (activeContext.current !== ctx) return; draftRevision.current++; setForm(f => ({ ...f, goals: next })); }} />
      {heldCheckin && <div class="stack">
        <p class="muted">{heldCheckin.confirmed
          ? "Your check-in was posted. Check once more to finish up; nothing is posted again."
          : "A check-in is waiting to be verified. Checking it will not post again."}</p>
        <Button disabled={busy} onClick={() => checkSavedCheckin()}>Check saved check-in</Button>
        {heldCheckin.canRetry && <>
          <p class="muted">Review the saved text before trying this same check-in again. Your new draft won't be used.</p>
          <p class="body">{heldCheckin.entry.payload.body}</p>
          <div class="actions"><Button disabled={busy} onClick={() => checkSavedCheckin("retry")}>Retry reviewed check-in</Button>
            <Button kind="ghost" disabled={busy} onClick={() => checkSavedCheckin("discard")}>Discard it</Button></div>
        </>}
      </div>}
      {firstCheckin && personal(ctx) && <p class="muted kept-draft">{ONLY_YOU}</p>}
      {!personal(ctx) && !sharedFeed && !share && <p class="muted kept-draft">{ONLY_YOU_HERE}</p>}
      <div class="actions composer-foot">
      {(() => { const n = [form.done, form.next, form.blockers, ...(form.answers ?? []).map(a => a.text)].join(" ").split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length; return n > 0 && <span class="muted">{n} {n === 1 ? "word" : "words"}</span>; })()}
      <Select<Health> label="How is it going?" value={health} onChange={v => { draftRevision.current++; healthTouched.current = true; setHealth(v); }} options={(["on_track", "at_risk", "off_track"] as Health[]).map(value => ({ value, label: healthLabel(value) }))} />
      {!personal(ctx) && ctx.org && mayShareHere(mini) && <Checkbox checked={share} onChange={setShare} label="Also share with my organisation" />}
      <div class="post-end"><Button kind="primary" class="post-checkin" disabled={busy || !!heldCheckin} onClick={() => {
        if (posting.current || activeContext.current !== ctx || composingDraft.current.size > 0) return;
        // Like a change to one, a check-in says something: an empty one would only tell everyone "None". A health somebody chose is something.
        if (blank(currentForm.current) && !healthTouched.current && !currentForm.current.goals?.length) { setAskWords(true); firstBox(); return; }
        posting.current = true;
        setSending(true); setAskWords(false);
        const submitted = { ...written(currentForm.current), health: currentHealth.current }, { asking } = currentForm.current, whole = currentForm.current;
        const shareSnapshot = currentShare.current;
        const revision = draftRevision.current, scope = contextRevision.current;
        const isCurrent = () => scope === contextRevision.current;
        void run(async () => {
          try {
            const identity = await getScope();
            if (!isCurrent()) return;
            let u: Update;
            if (!identity) {
              u = await post(client, ctx, submitted, countAt);
            } else {
              const journal = checkinJournal(mini.kv, identity);
              const held = await journal.read();
              if (!isCurrent()) return;
              if (held) { setHeldCheckin({ scope: identity, entry: held }); return; }
              // With answers a check-in grows more easily past what the Portal and the held copy take.
              if ([...markdown(submitted)].length > BODY_MAX) throw new Error(`This check-in is longer than the ${BODY_MAX.toLocaleString()} characters a project takes. Shorten it, then post again. Nothing was posted.`);
              const operation = crypto.randomUUID();
              const capability = await probeReceipt(client, identity, operation);
              if (!isCurrent()) return;
              if (capability.state === "unsupported") {
                try { u = await post(client, ctx, submitted); }
                catch (e) { throw new Error(`Could not confirm the check-in. Review recent posts before trying again. ${explain(e)}`); }
              } else {
                if (capability.state !== "not_recorded") throw new Error("This check-in was already sent once. Check recent check-ins before trying again.");
                const payload = { body: markdown(submitted), health: submitted.health };
                const saved = await journal.hold(operation, payload);
                if (!isCurrent()) return;
                if (!saved) {
                  const winning = await journal.read();
                  if (isCurrent() && winning) setHeldCheckin({ scope: identity, entry: winning });
                  return;
                }
                setHeldCheckin({ scope: identity, entry: saved });
                const activeIdentity = await getScope();
                if (!isCurrent() || activeIdentity?.author !== identity.author) return;
                const savedReceipt = await postReceipt(client, identity, operation, payload).catch(async e => {
                  // Turned down for certain: its words are still in the form, to put right and post again.
                  if (wasRefused(e) && await journal.clear(saved).catch(() => false) && isCurrent()) setHeldCheckin(null);
                  throw e;
                });
                if (savedReceipt.state !== "recorded") throw new Error("The reviewed check-in was not confirmed.");
                u = savedReceipt.update;
                if (!isCurrent()) return;
                // The private marker is cleanup, not part of Portal's confirmed post.
                setHeldCheckin({ scope: identity, entry: saved, confirmed: true });
                const cleared = await journal.clear(saved).catch(() => false);
                if (cleared && isCurrent()) setHeldCheckin(null);
              }
            }
            if (shareSnapshot && identity && isCurrent()) {
              try {
                const activeIdentity = await getScope();
                if (!isCurrent()) return;
                if (activeIdentity?.author !== identity.author) throw new Error("The signed-in person changed.");
              } catch (e) {
                // The post was already recorded. Clear only that unchanged draft, but don't
                // show its contents or publish a snapshot when the reader cannot be verified.
                if (isCurrent() && revision === draftRevision.current) setForm(empty);
                throw new Error(`Check-in posted, but the snapshot was not shared. ${explain(e)}`);
              }
            }
            if (isCurrent()) {
              showConfirmedCheckin(u, identity?.author);
              void askAbout(u, identity?.author, asking);
              void sayOfGoals(u, identity?.author, whole);
              void toShow.send(signedBy(u, identity?.author));
              // The next check-in starts fresh: its health is suggested again until the person picks one.
              if (revision === draftRevision.current) { healthTouched.current = false; setForm(empty); }
              else setForm(f => ({ ...f, goals: f.goals?.filter(g => !whole.goals?.includes(g)), asking: f.asking?.filter(a => !asking?.some(b => b.words === a.words && b.to.length === a.to.length)) }));
            }
            if (shareSnapshot && isCurrent()) {
              try { await snapshot(client, ctx, "note", "Project check-in", `Health: ${healthLabel(u.health)}\n\n${u.body}`); }
              catch (e) { throw new Error(`Check-in posted, but the snapshot was not shared. ${explain(e)}`); }
            }
            if (isCurrent()) { setNotice(POSTED); setJustPosted(personal(ctx) ? { ctx, update: u, words: { done: submitted.done, next: submitted.next, blockers: submitted.blockers, health: submitted.health }, goals: whole.goals } : null); }
          } catch (e) {
            if (isCurrent()) { setPostError(explain(e)); throw e; }
          } finally { posting.current = false; }
        }).finally(() => setSending(false));
      }}>{sending ? "Posting…" : "Post check-in"}</Button><span class="muted post-hint"><Kbd>{formatShortcut("Mod+Enter")}</Kbd> to post</span></div></div>
      {askNow && <p class="muted">{ASK_WORDS}</p>}
      {/* What a press did comes on the page with its words, which is not read out: these two lines are always here. */}
      <span class="sr-only" role="status">{gathered && `${gathered.items.length || "No"} ${gathered.items.length === 1 ? "thing" : "things"} to pick from, above the boxes.`}</span>
      <span class="sr-only" role="status">{askNow ? ASK_WORDS : step?.said}</span>
      {errorAtPost && <ErrorNote error={error} />}
      </div>}
      {!nextShown && !personal(ctx) && <RemindLine remind={remind} onOpen={() => setReminding(true)} />}
      {reminding && !personal(ctx) && <RemindDialog remind={remind} start={reminders.start} replaces={reminders.replaces} onClose={() => setReminding(false)} />}
      {posted && labs.nextToTasks && <NextToTasks key={posted.id} posted={posted} ctx={ctx} client={client} fresh={feed} onShown={() => { setNextShown(true); setNotice(text => (text === POSTED ? "" : text)); }} onClose={() => {
        setPosted(null); setNextShown(false);
        (view.current?.querySelector(".composer textarea") as HTMLTextAreaElement | null)?.focus();
      }} />}
      {sharedFeed && <HandoverList hands={hands} list={hands.below} card />}
      {sharedFeed && <BlockerList key={milestoneScope} way={way} away={out} needs={needs} above={sorted.keys} talk={talk} onGone={() => feedHeading.current?.focus({ preventScroll: true })} />}
      {labs.blockersStay && feed && <BlockersStay key={milestoneScope} feed={feed} cleared={way.cleared} above={way} shared={sharedFeed} brief={!!leftOff.view || !!weeks.weeks || (way.ready && way.open.length > 0)} onNotice={setNotice} onOpen={id => { setSearch(""); setOnlyHealth(null); weeks.pick(null); marked.open(id); }} />}
      <div class="feed-head"><h2 ref={feedHeading} tabIndex={-1}>Recent check-ins</h2>{feed && !feedError && inARow >= 2 && <span class="muted streak" role="status">{inARow} days in a row</span>}{labs.roundUp && feed && <RoundUpPage key={milestoneScope} feed={feed} shared={sharedFeed} />}{sharedFeed && feed && <SumUp key={`${milestoneScope}:sum`} feed={feed} ctx={ctx} client={client} way={way} good={good} work={work} goals={goals.goals} me={me} picked={weeks.picked} onPage={() => goTo("page")} onPosted={(u, place) => { showConfirmedUpdate(u); setNotice(`Summary posted. Everyone in ${place} can read it among the check-ins.`); }} />}{sharedFeed && <RoundStart key={milestoneScope} round={round} />}</div>
      {sharedFeed && !!feed && (feed.length > 0 || !!days.plan || !!asks.list?.length) && <div class="who-lines">
        {(feed.length > 0 || !!days.plan) && <DaysLine key={milestoneScope} days={reminders.days} told={!!hands.own?.over || !!catching.news || !!catching.walk} onWrite={firstBox} />}
        {(feed.length > 0 || !!asks.list?.length) && <QuestionsLine key={`${milestoneScope}:asks`} questions={asks} feed={feed} />}
      </div>}
      {personal(ctx) && <OwnReminder key={milestoneScope} ctx={ctx} />}
      {sharedFeed && <HandoverList hands={hands} list={hands.others} />}
      {labs.whosIn && sharedFeed && !!feed?.length && <WhoLine key={milestoneScope} feed={feed} ctx={ctx} client={client} />}
      {feedError && <div class="actions">
        <ErrorNote error={feedError} />
        <Button disabled={retryingFeed === ctx} onClick={() => void retryFeed()}>
          {retryingFeed === ctx ? "Checking recent check-ins…" : "Retry recent check-ins"}
        </Button>
      </div>}
      {talk.problem && !!feed?.length && <div class="actions"><p class="muted">{talk.problem}</p><Button size="sm" kind="ghost" onClick={() => { talk.retry(); if (way.problem) way.retry(); if (days.problem) days.retry(); if (asks.problem) asks.retry(); if (hands.problem) hands.retry(); }}>Retry replies</Button></div>}
      {way.problem && !talk.problem && <div class="actions"><p class="muted">{way.problem}</p><Button size="sm" kind="ghost" onClick={() => { way.retry(); if (days.problem) days.retry(); if (asks.problem) asks.retry(); if (hands.problem) hands.retry(); }}>Try again</Button></div>}
      {days.problem && !!feed?.length && !talk.problem && !way.problem && <div class="actions"><p class="muted">{days.problem}</p><Button size="sm" kind="ghost" onClick={() => { days.retry(); if (asks.problem) asks.retry(); if (hands.problem) hands.retry(); }}>Try again</Button></div>}
      {asks.problem && !!feed?.length && !talk.problem && !way.problem && !days.problem && <div class="actions"><p class="muted">{asks.problem}</p><Button size="sm" kind="ghost" onClick={() => { asks.retry(); if (hands.problem) hands.retry(); }}>Try again</Button></div>}
      {good.lost && <p class="muted" role="alert">{good.lost}</p>}
      {work.lost && <p class="muted" role="alert">{work.lost}</p>}
      {work.problem && !!feed?.length && !talk.problem && !way.problem && <div class="actions"><p class="muted">{work.problem}</p><Button size="sm" kind="ghost" onClick={work.retry}>Try again</Button></div>}
      {goals.lost && <p class="muted" role="alert">{goals.lost}</p>}
      {hands.problem && !talk.problem && !way.problem && !days.problem && !asks.problem && <div class="actions"><p class="muted">{hands.problem}</p><Button size="sm" kind="ghost" onClick={hands.retry}>Try again</Button></div>}
      {feed?.length === 0 && !feedError && <Empty icon="check" title="No check-ins yet" sub={lookOnly ? "What your team posts shows up here." : sharedFeed ? "What you and your team post shows up here." : "Your check-ins show up here once you post one."} />}
      {feed === null && !feedError && <p class="muted" role="status">Loading check-ins…</p>}
      {weeks.weeks && <HealthWeeks key={milestoneScope} filter={weeks} />}
      {feed && feed.length > 3 && (
        // biome-ignore lint/a11y/noStaticElementInteractions: watches Escape from the box and button inside, which stay the keyboard path
        <div class="feed-search" ref={searchBox} onKeyDown={e => { if (e.key !== "Escape" || !search || e.isComposing) return; e.preventDefault(); e.stopPropagation(); setSearch(""); }}><Field ariaLabel="Search check-ins" placeholder="Search check-ins" icon="search" value={search} onInput={setSearch} trailing={search ? <IconButton icon="x" label="Clear search" onClick={clearSearch} /> : <Kbd>/</Kbd>} /></div>)}
      {/* Always here: the list below changes while the keyboard stays in the box or on a chip, and nothing said so. */}
      {feed && feed.length > 3 && <span class="sr-only" role="status">{!found || !(search.trim() || health1) ? "" : found.length ? `${found.length} ${found.length === 1 ? "check-in" : "check-ins"} found` : "No check-ins match"}</span>}
      {feed && feed.length > 3 && healthChips.length > 0 && <ChipGroup label="Show check-ins by health">
        <Chip pressed={!health1} onClick={() => setOnlyHealth(null)}>All</Chip>
        {healthChips.map(c => <Chip key={c.health} pressed={health1 === c.health} count={c.count} onClick={() => setOnlyHealth(health1 === c.health ? null : c.health)}>{healthLabel(c.health)}</Chip>)}
      </ChipGroup>}
      {found && search.trim() && !found.length && <Empty icon="search" title="No check-ins match" sub={`Nothing ${health1 ? `${healthLabel(health1).toLowerCase()} ` : ""}${weeks.picked ? "in this week " : ""}mentions “${search.trim()}”.`} action={<Button onClick={clearSearch}>Clear search</Button>} />}
      {deleted.place(rows, rows?.map((u, i) => <article class={catching.here(u.id) ? "entry entry-marked" : "entry"} key={u.id} data-flip-key={u.id} data-row={u.id} {...marked.props(u.id)}><div class="entry-head">{personal(ctx) ? <strong>{whenLine(u, true)}</strong> : <span class="entry-by"><Avatar name={u.author?.name ?? "?"} size={22} /><span class="entry-by-words"><strong>{u.author?.name ?? u.title ?? "Check-in"}</strong><span>{whenLine(u)}{catching.isNew(u.id) && <NewMark />}</span></span></span>}{u.health === "on_track" ? <span class="sr-only">On track</span> : <Pill kind={u.health === "at_risk" ? "warn" : "danger"} dot>{healthLabel(u.health)}</Pill>}<span class="entry-copy">{personal(ctx) && editing?.update.id !== u.id && boxesOf(u.body) && <span data-edit={u.id}><IconButton icon="edit" label="Edit this check-in" onClick={() => { setNotice(""); setEditing({ ctx, update: u }); }} /></span>}<EntryMore u={u} onNotice={setNotice} />{personal(ctx) && editing?.update.id !== u.id && <span data-delete={u.id}><IconButton icon="trash" label="Delete this check-in" onClick={() => deleted.remove(u)} /></span>}</span></div>{personal(ctx) && catching.isNew(u.id) && <NewMark />}{editing?.ctx === ctx && editing.update.id === u.id
        ? <EditCheckin ctx={ctx} update={editing.update} was={boxesOf(editing.update.body) ?? wordsOf(empty)} onSave={(words, next) => saveEdit(editing.update, words, next)} onClose={() => { edited.current = u.id; setEditing(null); }} />
        : labs.atAGlance ? <GlanceBody body={u.body} query={search} marked={marked.is(u.id) || catching.here(u.id)} blockers={drawBlockers(u)} done={drawDone(u)} /> : <WrittenBody body={u.body} blockers={drawBlockers(u)} done={drawDone(u)} />}<EntryGoals u={u} goals={goals} onOpen={openGoal} /><WorkWith u={u} work={work} draft={toShow} offer={u.id === newestOwn} onNotice={setNotice} /><EntryWent id={u.id} near={i < WENT_NEAR || marked.is(u.id)} />{sharedFeed && <EntryFoot u={u} talk={talk} good={good} ctx={ctx} client={client} visible={onScreen} onNotice={setNotice} stands={around.stands(u)} />}</article>))}
      <AutoChunkSentinel enabled={chunk.hasMore} onReach={chunk.loadMore} />
      {sharedFeed && feed && readTo > 0 && !chunk.hasMore && <Earlier readTo={readTo} asked={!!most} failed={!!feedError} searching={!!(search.trim() || health1)}
        onAsk={() => { if (most) void retryFeed(); else setFurther(ctx); }} />}
    </section> : <section class="stack">
      {gatesReadError && <div class="actions">
        <ErrorNote error={`${list.length ? "Showing the last confirmed milestones. " : ""}${gatesReadError}`} />
        <Button disabled={checkingGates} onClick={() => {
          if (activeContext.current === ctx && signView.current.mode === "gates" && gatesReading.current?.ctx !== ctx) void reload();
        }}>{checkingGates ? "Checking milestones…" : "Retry milestones"}</Button>
      </div>}
      {withoutBoard && <p class="muted">Only what you check off by hand counts here: the Board app isn't in Mini, so there are no tasks to count. You can add it from the Library.</p>}
      {!gatesReadError && !milestonesLoaded && <p role="status">Checking active milestones…</p>}
      {list.length ? <Select label="Milestone" value={selected} onChange={value => {
        wantedRelease.current = null;
        signView.current = { mode, selected: value };
        setSignsLoaded(false); setSelected(value);
      }} options={list.map(m => ({ value: m.id, label: m.title }))} /> : milestonesLoaded ? <Empty icon="flag" title="No active milestones" sub={personal(ctx) ? "A milestone is something to finish, like a release or an event. Add one to see what still stands in its way." : lookOnly ? "The ones your team adds on the Board show up here, with what still stands in their way." : "Add one on the Board to see here what still stands in its way."}
        action={personal(ctx) || lookOnly ? undefined : <Button onClick={() => {
          setError(null);
          try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { milestones: true } }); }
          catch (e) { setError(`Could not open the Board. ${explain(e)}`); }
        }}>Add a milestone on the Board</Button>} /> : null}
      {gone?.kind === "milestone" && <GateGone gone={gone} busy={busy} onUndo={undoGone} />}
      {chosen && <><h2>Readiness</h2><Pill kind={gatesLoaded && signsKnown && ready.ready ? "ok" : "warn"}>{checkingSigns ? "Checking sign-offs" : !gatesLoaded || !signsKnown ? "Readiness not confirmed" : ready.ready ? "Ready for release" : "Not ready"}</Pill>
        {/* A sign-off can make the release ready while the keyboard is further down, on its button. */}
        <span class="sr-only" role="status">{gatesLoaded && signsKnown && !checkingSigns ? ready.ready ? "Ready for release" : "Not ready for release" : ""}</span>
        <ul class="checks">{withoutBoard ? counted.length > 0 && <li><span class="num">{counted.length - ready.unsigned} / {counted.length}</span> signed off</li> : <li><span class="num">{ready.done} / {ready.total}</span> tasks complete</li>}{ready.blocked > 0 && <li><span class="num">{ready.blocked}</span> blocked {ready.blocked === 1 ? "task" : "tasks"}</li>}{ready.overdue > 0 && <li><span class="num">{ready.overdue}</span> overdue {ready.overdue === 1 ? "task" : "tasks"}</li>}{ready.unapproved > 0 && <li><span class="num">{ready.unapproved}</span> unapproved high-risk {ready.unapproved === 1 ? "task" : "tasks"}</li>}{sharedSigns && signs.ready && counted.length > 0 && <li><span class="num">{counted.length - ready.unsigned} / {counted.length}</span> lines signed</li>}</ul>
        {!personal(ctx) && <p class="muted">{sharedSigns ? `This counts the checklist everyone in ${signs.place} shares.` : "This counts the sign-offs kept only on this computer."}</p>}
        {ready.unapproved > 0 && <p class="muted">High-risk tasks require human approval on the Board before release.</p>}
        {labs.whatHolds && <HoldingList key={`${milestoneScope}:${selected}`} known={gatesKnown} checking={!gatesReadError && (sharedSigns ? !signs.problem : signReadError === null) && (checkingGates || checkingSigns)}
          tasks={milestoneTasks} signoffs={counted} doneColumn={doneColumn} today={today} milestone={chosen.title} onNotice={setNotice} />}
        <h2>Sign-offs</h2>
        {sharedSigns && <>
          {signs.problem && <div class="actions"><ErrorNote error={signs.problem} /><Button onClick={signs.retry}>Try the checklist again</Button></div>}
          <SignoffList key={`${milestoneScope}:${selected}`} signs={signs} />
        </>}
        {!sharedSigns && signReadError !== null && <div class="actions"><ErrorNote error={signReadError} /><Button disabled={busy || loadingSigns} onClick={() => {
          setSignReadError(null);
          setLoadingSigns(true);
          setSignReadAttempt(attempt => attempt + 1);
        }}>Reload sign-offs</Button></div>}
        {!sharedSigns && signsLoaded && checklist.length === 0 && <p class="muted">Things to check off by hand before it counts as ready.</p>}
        {!sharedSigns && checklist.map(s => <div class="signoff" key={s.id}><Checkbox checked={!!s.reviewedAt} label={s.title} sub={s.reviewedAt ? `Reviewed by ${s.reviewer} · ${new Date(s.reviewedAt).toLocaleString()}` : undefined} disabled={busy || loadingSigns || !signsLoaded} onChange={v => runSigns(async () => { const reviewer = v ? await viewerName() : undefined; await saveSigns(checklist.map(x => x.id === s.id ? { ...x, reviewedAt: v ? Date.now() : null, reviewer } : x)); })} /><IconButton icon="trash" label={`Remove ${s.title}`} disabled={busy || loadingSigns || !signsLoaded} onClick={() => dropSignoff(s)} /></div>)}
        {!sharedSigns && gone?.kind === "signoff" && gone.in === selected && <GateGone gone={gone} busy={busy} onUndo={undoGone} />}
        {(!sharedSigns || (signs.ready && signs.canWrite)) && <div class="actions"><Field label={sharedSigns ? "Something to sign off" : "Sign-off item"} value={newItem} onInput={setNewItem} placeholder="Checked on a phone" onEnter={addSignoff}
          onCompositionStart={() => { composingSignoff.current = true; }}
          onCompositionEnd={text => {
            if (activeContext.current !== ctx || !composingSignoff.current) return;
            setNewItem(text);
            composingSignoff.current = false;
          }} /><Button disabled={signoffOff || !newItem.trim()} onClick={addSignoff}>{sharedSigns ? "Add to the checklist" : "Add sign-off"}</Button></div>}
        {sharedSigns && ownChoice.known && <OwnChecklist titles={ownTitles} ticked={checklist.some(s => !!s.reviewedAt)} folded={ownChoice.folded} signs={signs}
          onShare={shareOwn} onKeep={() => { ownChoice.choose("own"); setNotice("Your own checklist stays on this computer."); }} onOpen={ownChoice.open} />}
        {/* In a project it is posted to the project too, which needs more than reading. */}
        {!personal(ctx) && ctx.org && mayShareHere(mini) && (!ctx.project || mayWriteHere(mini)) && <Button kind="primary" disabled={busy || !gatesLoaded || !signsKnown || (sharedSigns && signs.saving)} onClick={() => {
          const signoffs = loadedSigns.current;
          if (capturingRelease.current || writingSigns.current || activeContext.current !== ctx
            || !gatesLoaded || reviewedGatesRead !== generation.current
            || signView.current.mode !== "gates" || signView.current.selected !== selected
            || (sharedSigns ? !signs.known || signs.saving : signoffs?.key !== key(ctx, `signoffs:${selected}`) || signoffs.entries !== checklist)) return;
          capturingRelease.current = true;
          const scope = contextRevision.current;
          const isCurrent = () => scope === contextRevision.current;
          void run(async () => {
            const title = `Release · ${chosen.title}`;
            try {
              await snapshot(client, ctx, "report", title, [
                ready.ready ? "Ready for release" : "Not ready",
                `${ready.done} / ${ready.total} tasks complete`,
                `${ready.blocked} blocked tasks`, `${ready.overdue} overdue tasks`,
                `${ready.unapproved} unapproved high-risk tasks`,
                ...counted.map(s => s.title + (s.reviewedAt && s.reviewer ? ` (reviewed by ${s.reviewer})` : s.waits ? ` (not reviewed: ${s.waits})` : " (not reviewed)")),
              ].join("\n"));
              if (!isCurrent()) return;
              if (ctx.project) {
                try {
                  await client.request("POST", `projects/${encodeURIComponent(bare(ctx.project))}/updates`, {
                    health: ready.ready ? "on_track" : "at_risk", title, syncProjectHealth: false,
                    body: `Release snapshot captured. ${ready.done} of ${ready.total} tasks complete; ${ready.blocked} blocked, ${ready.overdue} overdue, ${ready.unapproved} unapproved high-risk, ${ready.unsigned} unsigned.`,
                  });
                } catch (e) { throw new Error(`Release snapshot captured, but the project update was not posted. ${explain(e)}`); }
              }
              if (isCurrent()) setNotice("Release snapshot captured.");
            } catch (e) { if (isCurrent()) throw e; }
          }).finally(() => { capturingRelease.current = false; });
        }}>Capture release snapshot</Button>}
      </>}
      {personal(ctx) && chosen && <div class="actions"><Button size="sm" kind="ghost" icon="trash" disabled={busy} onClick={() => void dropMilestone(chosen)}>Remove this milestone</Button></div>}
      {personal(ctx) && <Disclosure title="Add a milestone" sub={withoutBoard ? "Kept on this computer." : "Kept on this computer. It counts every task on your personal board."} open={milestoneOpen || !list.length || !!newMilestone.trim()} onToggle={setMilestoneOpen}>{milestoneForm(!list.length)}</Disclosure>}
    </section>}
    </div>
    <RoundPage round={round} talk={talk} feed={feed} visible={onScreen} onNotice={setNotice} />
  </main>;
}
