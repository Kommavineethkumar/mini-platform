import { tablesOf } from "../core/app/records";
import { sampleAsk, sampleSaid } from "../core/sampleAsk";
import { SAMPLES_ASKED } from "../core/app/sampleRecords";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Chip, EmptyPanel, formatShortcut, Icon, Kbd, keepTrail, ListRow, pourLab, Segmented, Skeleton, Spinner, ToastStack, Trail, TRAIL_APP_ICON, TrailArrive, TRAIL_APP_NAME, TRAIL_HERE_WHERE, trailFor, armTrailSendOff, trailSendOff, useProjectHere, useTrailHere, useUnsaved, withTrail, withTrailFrom, type TrailArrival, type TrailEntry, type TrailHere, type TrailHereOpen, type TrailHereSource, type TrailStop, markActed } from "@mini/kit";
import { DEFAULT_BLUEPRINT, blueprint } from "../core/blueprints";
import { manifestJson, slugify } from "../core/generate";
import { toggleSurface } from "../core/edit";
import { previewTabs } from "../core/preview";
import { applyFix, validateDraft } from "../core/validate";
import type { Fix, FileKey, Draft, SentTo } from "../core/types";
import { FIELDS_SAY, readFields } from "../core/fieldsEdit";
import { readScreens } from "../core/screensRead";
import { givenVersion, keptAfter, lossesIn, liveLine, livePage, liveVersion, markedOut, peopleUse, putBack } from "../core/published";
import { keepAsk } from "../core/app/keeps";
import { History, newProject, type KvLike, type ProjectInfo, type Removed, type Store } from "../core/persist";
import { VisualStudio } from "./VisualStudio";
import { WidgetDesigner } from "./WidgetDesign";
import { useEdgeCue } from "./edgeCue";
import { uniqueId, type InstalledAction } from "../core/visual";
import { CopyButton } from "./CopyButton";
import type { WorkshopStore } from "../core/workshopStore";
import { Problems } from "./Problems";
import { ReadinessCard } from "./Readiness";
import { ImprovementsCard } from "./Improvements";
import { DraftBar, type Ask } from "./DraftBar";
import { readiness } from "../core/readiness";
import { applyImprovement, improvements, pageOf, type ImprovementId } from "../core/improve";
import { rapidOn } from "../core/rapid";
import { fanOutOn } from "../core/fanOut";
import type { FanOutStart } from "./FanOut";
import { setupTalkOn } from "../core/setupTalk";
import { sentenceAppOn } from "../core/sentenceApp";
import type { HandHeld } from "./HandPanel";
import { foldPointed, listFull, notePin, onOneLine, pinNext, pinOfComment, pointOn, pointedPaths, relocate, splitPointed, withPointed, type Pointed } from "../core/point";
import { beforeOf, compareOn } from "../core/compare";
import { testsRetold } from "../core/app/jobTests";
import { RETEXT_SAY, retext, retextAsk, retextPointed, wordsOn, type Retext } from "../core/words";
import { type Idea, ideasOn, MAX_IDEAS } from "../core/ideas";
import { MAX_PASSED, nextIdeas } from "../core/nextIdeas";
import type { StarterChoices } from "../core/starterChoices";
import { READY_SAY, READY_SAY_EMPTY, makeReady, readyAsk, readyFrom, readyName } from "../core/ready";
import type { Renewed } from "../core/ready/renew";
import { freshFollowUps } from "../core/examples";
import { noCodeOn, withNoCode } from "../core/noCode";
import { keptThings, screensOf } from "../core/appDetails";
import { screenLinks, screensSeen, type Views } from "../core/screens";
import "./AppFirst.css";
import { useScreenFocus } from "./keepFocus";
import { ScreenMap, ScreenRail, useScreenPictures } from "./ScreenPictures";
import { carryOn } from "../core/carried";
import { useMovedApps } from "./useMovedApps";
import type { CarryParcel } from "../core/carry";
import { type Direction, anotherDraft, asOwn, anotherOn, canBranch } from "../core/another";
import { AnotherDialog, type TypedAnother } from "./AnotherDialog";
import { MAX_NOTES, type Minded, type TypedNotes, cleanNotes, hasNote, notesLine, notesOn, standingNote } from "../core/appnotes";
import { NotesDialog } from "./NotesDialog";
import { waysOn } from "../core/ways";
import { versionsOf, versionsOn } from "../core/versions";
import { type Asked, askAbout, askOn } from "../core/askabout";
import { Versions } from "./Versions";
import { type AwayNote, type AwayWhat, awayNote, awayWhat } from "../core/awayNote";
import { afterTurn } from "../core/afterTurn";
import { bothSides } from "../core/bothSides";
import { type AppMark, faceOf, markOf } from "../core/appIcon";
import { type AppPicture, MAX_MARKS, MAX_PICTURES, pictureOf, picturesOn } from "../core/pictures";
import { LOOK_SAY, applyLook, lookAsk, lookModelAsk, lookOn, type Look } from "../core/look";
import type { FsApi, FsState } from "./Ship";
import { readCatalog, usesLine } from "../core/app/crossApp";
import { changeCatalog } from "../core/app/crossChange";
import { readRecordSets } from "../core/app/recordsPrompt";
import type { ListedSharedSet } from "../core/app/sharedData";
import { readSiteCalls, type SiteCall } from "../core/app/siteCalls";
import { readWebSources, webIdOk, type WebSource } from "../core/app/webData";
import type { HostModel, ModelStatus } from "../core/app/model";
import { previewAnswerWith } from "../core/app/reach";
import { sendsOn } from "../core/app/sends";
import { onSourcesPackaging, sourcesOn } from "../core/app/sourcesSwitch";
import { showsOn } from "../core/app/shows";
import { dayOf, ideasFrom } from "../core/appIdeas";
import { type RealRead, realPreviewOn, realReads } from "../core/app/realPreview";
import { StorageNote } from "./StorageNote";
import { duplicateName } from "../core/duplicateName";
import { StartScreen, appName, hasRecentWork } from "./StartScreen";
import { useScreens } from "./motion";
import { useNaming } from "./useNaming";
import { useUsedRows } from "./useUsedRows";
import { readStartPrefs, withPin } from "../core/startPrefs";
import { type PrefsStore, useStartPrefs } from "./useStartPrefs";
import { type TypedStore, useTypedWords } from "./useTypedWords";
import { THREAD_WIDTH } from "../core/chatWidth";
import { type ChatWidthStore, useChatWidth } from "./useChatWidth";
import { DownloadToast, useDownload } from "./useDownload";
import { useSideRows, type SideHost } from "./useSideRows";
import { Thread, type ThreadRun } from "./Thread";
import { useFeedbackHome, type FeedbackHost } from "./FeedbackHome";
import { useBoardInStep } from "./BoardInStep";
import { AppDetails } from "./AppDetails";
import { AroundThisApp } from "./AroundThisApp";
import { useAskSession } from "./AskSession";
import { outlineNow } from "../core/inStep";
import { changeRequest, type HomeNote } from "../core/feedback";
import { movedTo, renameInPage } from "../core/naming";
import { canGoForwardTo, canGoTo, canRedo, canUndo, commit, goForwardTo, goTo, numberAt, redo, undo, versionNow, withApp } from "../core/app/history";
import { failedWords } from "../core/app/failedWords";
import { noAnswerWords } from "../core/app/noAnswer";
import { withAnswer } from "../core/app/planread";
import { answerText, askedText, type PlanQuestion } from "../core/app/questions";
import { BuildStage, CutStage, EmptyStage, FailedStage, StageBusy, stepOf } from "./BuildProgress";
import { ChangesSheet, KeysDialog } from "./WorkingSheets";
import { Header, type MoreTarget } from "./Header";
import { forLocalInstall, PublishMenu, type InstalledApp, randomHex } from "./PublishMenu";
import { ShareButton, type SharePackage } from "./ShareButton";
import { useShortcuts } from "./useShortcuts";
import { useVersionHistory } from "./useVersionHistory";
import { useTourEditor } from "./useTourEditor";
import type { SmokeResult } from "../core/app/smoke";
import type { StageData, StageWidth } from "./PreviewPane";
import { FOLDER_CAP, cameBack, libraryTarget, nextTaken, type AccessWord } from "../core/accessTaken";
import { partsOf } from "../core/app/changes";
import { AGENT_SETUP_START } from "../core/app/agentSetup";
import { COMMAND_BAR_TARGET, EDITOR_TARGET, discoverExtensionTargets, type AddonTarget } from "../core/addonApp";
import { listSavedThemes } from "../core/themeStore";
import { makerStartParam, setupStartParam, type MakerStart } from "../core/handoff";
import { askedArrival } from "../core/draftCreate";
import type { TaskLink } from "@mini/sdk/taskLink";
import { askTitle, givenBefore, neverBuilt, neverMade, wantedArrival } from "../core/neverMade";
import { buildingIn } from "../core/sideRows";
import { cutWords, keepable, type KeptWork, type Unfinished } from "../core/app/unfinished";
import { useUnfinished } from "./useUnfinished";
import {
  APP_ID as HANDOFF_APP, APP_NAME, addSeen, changeAppParam, changeWordsParam, suggestParam, teamAppParam, handoffId, fixVibeParam, nameAppParam, thenShareParam, nameProjectParam, projectParam, readyParam, startParam, readPromptArrival, readSeen, screenOf, sendTo, toCanvas, toCreative, toTask, type Back, type PromptArrival,
} from "../core/handoff";
import { type ForProject, forProjectParam, projectBackground } from "../core/forProject";
import { rowOf } from "../core/sideRows";
import { LIST_WORDS, START_WORDS } from "../core/typedWords";
import { promptTrail, readBook, trailOn } from "../core/trail";
import type { SketchRecord } from "../core/arrivedSketch";
import { ArrivedSketch } from "./ArrivedSketch";
import { KIND_WORD, originFor, originOf, seedOffers, senderOf, type AppSeed, type Origin } from "../core/seed";
import { MAKE_APP_INTENT, readAppSeed, type WorkBlueprint } from "@mini/sdk";
import { SeedCard } from "./SeedCard";
import { SeedSheet } from "./SeedSheet";
import { OriginRow, useOrigins, type OriginStore } from "./origins";
import { appPlace, backArrived, promptArrived, promptBox, workScreen } from "./trailArrive";
import { useSketchBook, useSketchNotes, useTellMade } from "./sketchHome";
import { useReviewLive, useTellReviewMade } from "./reviewHome";
import { useWhereItIs } from "./WhereItIs";
import { useTalkHere } from "./talkHome";
import { useSketchBeside } from "./SketchBeside";
import { wherePlaces, type NotesFrom } from "../core/whereItIs";
import { sketchFor } from "../core/arrivedSketch";
import { askOf, dropLined, type LineHold, type LinedUp, lineUp, lineUpOn, MAX_LINED_UP, toFront, together } from "../core/lineUp";
import { claimsAfter, forFrame, leftSearches, toggleLeft, type Tracked, type WatchPhase, watchOn } from "../core/watchWork";
import { type Toured, whereOn, whereWords } from "../core/whereChanged";
import { NO_STEPS, planStepsOn } from "../core/planSteps";
import { madeTogetherText, type MiniLink, serveWorkTogether, type TogetherAnswer, type TogetherBuild, type TogetherCredit } from "@mini/sdk";
import {
  BEAT_MS, creditFor, cutShort, type KeptTogether, projectForSession, projectForTurn, type PublishGate, type TogetherEnd, type TogetherRun, publishGate, readTogether, togetherAsk, togetherOn, togetherState,
  withBeat, withCredit, withEnd, withProject, withTurn,
} from "../core/together";
import { boardKitsOn, type KitShelf } from "../core/kitShelf";
import type { KitTeam } from "../core/kitTeam";
import type { TeamApp, TeamApps, TeamComment, TeamPage } from "../core/teamApps";
import { type AboutApp, askLine, changesFor, type TeamAsk } from "../core/teamAsks";
import type { OwnVersion } from "./TeamAppView";
import { beforePublish } from "../core/teamAnswers";
import { askedSince, changeAsk, openComments, wasAsked } from "../core/teamTodo";
import { reworded, type TeamWords, wordsAsk } from "../core/teamWords";
import { withoutHanded } from "../core/teamHand";
import { teamKeyFor } from "../core/app/team";
import { otherPreferred } from "../core/teamPicks";
import { inLineWith, keepsLine } from "../core/teamRules";
import { colourName, inTeamColour, otherwise, takesColour, withColour } from "../core/teamHabits";
import type { PlaceHost } from "../core/vibe/place";
import { fixOf, lookTurn } from "../core/vibe/fix";
import { type PutRight, useStyles } from "./useStyles";
import { useStarters } from "./useStarters";
import type { TeamStarterHost } from "../core/teamStarters";
import { composeMoldableApp, MOLDABLE_EXPORT_INTENT, readMoldableExport } from "../core/moldableExport";
import { inLineAsk, restyled, type HouseStyle } from "../core/vibe/styles";
import { applyStyle, readStyle } from "../core/app/look";
import { aheadOf, baseOf, keptPage, newSince, suggestTo, takenOut, whatChanged, withNewer, withSuggested } from "../core/teamSuggest";
import type { AppHeader } from "../core/app/format";
import type { OwnApp } from "../core/ready/own";
import type { SheetPlan, SheetRows } from "../core/fromSheet";
import type { HeldRows } from "../core/keptRows";
import { trialStore } from "../core/keptTrial";
import { type RowsHost, useKeptRows } from "./useKeptRows";
import { isRenewed, useGained } from "./useGained";
import { useLazy } from "./useLazy";
import { useJobTests, withTestsRun } from "./useJobTests";
import { type TeamHost, useTeamApps } from "./useTeamApps";
import { type HeldAsk, useOwnCopy } from "./useOwnCopy";
import { useTeamBuild } from "./useTeamBuild";

/** The Builder's tools, in the order of the side nav. */
export const PANES = ["compose", "code", "widget", "visual", "problems", "readiness", "bot", "ship", "workshop"] as const;
export type Pane = (typeof PANES)[number];
/** A pane named by a deep link (`?open=<pane>`), or undefined when the word is not one of Builder's panes. */
export function paneFrom(value: unknown): Pane | undefined {
  return typeof value === "string" && (PANES as readonly string[]).includes(value) ? (value as Pane) : undefined;
}
/** The tool pages' names, the same words in the side list, on the page and in More (Header.tsx `moreRows`). */
const PANE_TITLE: Record<Pane, string> = { compose: "Set up your app", code: "Code", widget: "Home widget", visual: "Edit the page", problems: "What it can access", readiness: "Check before sharing", bot: "Try the bot", ship: "Export a copy", workshop: "Project reviews" };
/**
 * The side list, everyday pages first and the ones for developers under their own heading (docs/dev/SIMPLE_FIRST.md). The bot page
 * waits for an app with a bot (turn Bot on under Where it shows up), and the reviews are an everyday page only in an organisation project.
 * An app made in the chat (`made`) has no page of blocks: it is changed there and under Edit.
 */
function sideTools(at: { made: boolean; bot: boolean; workshop: boolean; org: boolean; pane: Pane }): { everyday: Pane[]; dev: Pane[] } {
  const reviews = at.workshop || at.pane === "workshop";
  const everyday: Pane[] = at.made ? ["compose", "widget"] : ["compose", "visual", "widget"];
  if (at.bot || at.pane === "bot") everyday.push("bot");
  everyday.push("readiness", "problems", "ship");
  if (reviews && at.org) everyday.push("workshop");
  return { everyday, dev: reviews && !at.org ? ["code", "workshop"] : ["code"] };
}
type Lens = "build" | "manifest";

const loadWorkshopUI = () => import("./Workshop");
const loadCompose = () => import("./Compose");
const loadCodeEditor = () => import("./CodeEditor");
const loadPreviewPane = () => import("./PreviewPane");
const loadShip = () => import("./Ship");
const loadSetupTalk = () => import("./SetupTalk");
const loadSentenceApp = () => import("./SentenceApp");
const loadRapid = () => import("./Rapid");
const loadFanOut = () => import("./FanOut");
const loadRenew = () => import("./RenewDialog");
const loadTeamShelf = () => import("./TeamShelf");
const loadTeamAsks = () => import("./TeamAsks");
const loadTeamSame = () => import("./TeamSame");
const loadTeamRules = () => import("./TeamRules");
const loadTeamView = () => import("./TeamAppView");
const loadTeamDialog = () => import("./TeamDialog");
const loadBuildTogether = () => import("./BuildTogether");
// The html app engine and the smoke run load on the first ask, not with Builder's first frame.
const loadEngine = () => import("../core/app/engine");
const loadSmoke = () => import("./usePreview");
/** Below this width the working screen is one column: the app on top, the chat under it (plan §2 Working screen). */
const NARROW_PX = 720;
/** Under this, at the usual text size, the box to ask and the buttons on both its sides don't fit in one row under the app. */
const TIGHT_PX = 900;
/** Said under a change that was asked for with no model set up. */
const NEEDS_MODEL = "Asking for a change needs an AI model, and none is set up yet. Your app works without one.";

/** What a narrow working screen shows above the box: the app or the chat. */
type WorkSide = "app" | "chat";

/** The version of the app a draft shows, by its turn; undefined while there is no app. */
const versionOf = (d: Draft | null): string | undefined => (d?.app ? `${d.projectId ?? ""}:${d.app.turns[d.app.head]?.id ?? ""}` : undefined);
const NO_VIEWS: Views = { names: [], at: -1 };
/** How much larger than usual the person has Mini's text. */
const textScale = (): number => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-scale")) || 1;
/** Whether the window is narrower than this, kept up to date as it is resized. `text`: it grows with the text size. */
function useNarrow(px: number, text = false): boolean {
  const under = () => window.innerWidth < px * (text ? textScale() : 1);
  const [narrow, setNarrow] = useState(under);
  useEffect(() => {
    const measure = () => setNarrow(under());
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return narrow;
}

/** Keeps what was typed for an app, or lets it go. */
function keepTyped<T>(all: Map<string, T>, key: string, typed: T | undefined) {
  if (typed === undefined) all.delete(key); else all.set(key, typed);
}

/** A part of the studio that is still loading: the kit's spinner and the words, as one polite status line. */
function Loading({ what = "Loading…" }: { what?: string }) {
  return <p class="muted pad bd-loading" role="status"><Spinner size={12} color="var(--muted)" />{what}</p>;
}

/**
 * `value` as the work derived from it should see it while someone types. The first change after a quiet spell of `ms` comes through
 * at once (a single edit, a click, an undo look exactly as before). Further changes inside the burst are folded into one, `ms` after
 * the last of them. `now(shown, next)` lets a change through at once regardless (a fix, another project).
 */
export function useSettled<T>(value: T, ms: number, now: (shown: T, next: T) => boolean): T {
  const s = useRef({ shown: value, seen: value, at: Number.NEGATIVE_INFINITY }).current;
  const [, wake] = useState(0);
  if (value !== s.seen) {
    const t = Date.now();
    if (t - s.at >= ms || now(s.shown, value)) s.shown = value;
    s.seen = value;
    s.at = t;
  }
  useEffect(() => {
    if (s.shown === value) return;
    const timer = setTimeout(() => { s.shown = value; wake((n) => n + 1); }, ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return s.shown;
}

export interface Host extends TeamHost {
  store: Store;
  fs: FsApi | null;
  fsState: Promise<FsState>;
  theme: () => "light" | "dark";
  onTheme: (f: (t: "light" | "dark") => void) => void;
  setTitle: (t: string, sub?: string) => void;
  /** Where the place's app styles are kept (core/vibe/place.ts), and what the places are called. Absent outside Mini. */
  styles?: PlaceHost;
  placeNames?: () => { org?: string; workspace?: string; project?: string } | undefined;
  /** Says which app is open, by its id and name, to an Agent beside Builder (CONTRACT § 5, `beside.item`). Absent outside Mini. */
  besideItem?: (item: { kind: "app"; id: string; title: string } | null) => () => void;
  /** Canvas's board kits (Labs). Absent outside Mini. */
  kits?: KitShelf | null;
  /** The kits that the workspace or project Builder is open in shares; null in a person's own copy. */
  kitTeam?: () => Promise<KitTeam | null>;
  /** Ask Mini's agent (agent.ask.v1). Absent outside Mini; it rejects when Agent is not installed. */
  ask?: Ask | null;
  /** Import a `.bot.json` pack straight into Agent (`agent.bot.import.v1`). Absent outside Mini. */
  importBot?: (botJson: string) => Promise<import("../core/botImport").BotImportResult>;
  /** Hosted in Mini's shell, whose header already shows the app's icon and name and the title set here. */
  embedded?: boolean;
  actions?: InstalledAction[];
  /** Non-blocking loader for installed actions (only needed in Visual studio) so Builder's first frame never waits on GET /actions. */
  actionsPromise?: Promise<InstalledAction[]>;
  /** Lazy loader for the workshop store so initial boot doesn't block on or bundle Workshop. */
  loadWorkshop?: () => Promise<WorkshopStore>;
  /** Builder's own settings (its Labs switches), as they are now. Absent outside Mini, where every lab is off. */
  settings?: () => Record<string, unknown> | null | undefined;
  /** Called whenever Builder's settings change. */
  onSettings?: (f: (s: Record<string, unknown>) => void) => void;
  /** A sentence Builder was opened with (a suggestion on the Dashboard). It starts in the sentence box and nothing is made from it until the person asks. */
  prefill?: string;
  /** Lines another app sent to fan out (intent `builder.fanout`), when Builder was opened with them. */
  fanOut?: FanOutStart | null;
  /** Lines another app sent while Builder was already open. */
  onFanOut?: (f: (start: FanOutStart) => void) => void;
  /** What it can touch: the person took one of Builder's areas back on Mini's map, or put it back (`mini.on("access")`). Returns a way to stop listening. */
  onAccess?: (f: (change: AccessWord) => void) => () => void;
  /** Whether the workspace folder can be written now: the same check Builder makes when it opens. */
  probeFs?: () => Promise<FsState>;
  /** Called when Builder's view is shown again after being hidden. Returns a way to stop listening. */
  onShown?: (f: () => void) => () => void;
  /** Called when Mini puts Builder's view out of sight: it may be dropped from then on. Returns a way to stop listening. */
  onHidden?: (f: () => void) => () => void;
  /** Open a view in Mini: Builder's page in the Library ("Open in Library", "Open permissions") or the ways to a model ("Connect a model"). */
  openView?: (target: { app: string; view: string; params?: Record<string, unknown> }) => void;
  /** Hand a link to one of the person's apps to Board ("Add to a task…"). Rejects when it could not be sent. */
  addToTask?: (link: TaskLink) => Promise<unknown>;
  /** Labs, Live cards for websites (`labs.sitecards`): whether the shell says it is on, now and later. */
  onLiveCards?: (f: (on: boolean) => void) => () => void;
  /** The person's model (`mini.model`), for the html app engine. Absent outside Mini. */
  model?: HostModel | null;
  /** Reads one action of another app for the person (Labs, core/app/realPreview.ts). Absent outside Mini. */
  readApp?: RealRead;
  /** Website data the person saved in the Browser (core/app/webData.ts): the list, and one's own description. No rows. Absent outside Mini. */
  webApi?: { list(): Promise<unknown> };
  /** What other apps share: which kinds of record they keep, so that an app made here can use them. Names, never a record. */
  sharedSets?: { list(): Promise<unknown> };
  webData?: { list(): Promise<unknown>; describe(id: string): Promise<Record<string, unknown>> };
  /** The smoke run of an html app (§1.10). Absent: `runSmokeInFrame`, in hidden frames. Tests pass a fake. */
  smoke?: (html: string, signal: AbortSignal) => Promise<SmokeResult>;
  /** Your apps in Mini's sidebar (ui/useSideRows.ts). Absent outside Mini. */
  side?: SideHost;
  /** Open another view of Builder in Mini, so a build here goes on. Absent outside Mini. */
  another?: (params: Record<string, unknown>) => void;
  /** Send an app package (base64) to Mini's own install review, the shell's, never one Builder draws. Absent outside Mini. */
  install?: (name: string, base64: string, how?: { appId?: string; naming?: true; /** The app's row in the sidebar, for the projects that hold it. */ row?: string }) => void;
  /** Projects (Labs): an app made here goes in a project: the one named, or the one the person is in. Absent outside Mini. */
  keepInProject?: (row: string, project?: string) => void;
  /** Mini's installed apps (`GET /api/v1/apps`), to see when the person added the app. Absent outside Mini. */
  installed?: () => Promise<InstalledApp[]>;
  /** Asks Mini's own window what an added app can do in the person's day (docs/design/builder-settle-in.md). Absent outside Mini. */
  settle?: (appId: string) => void;
  /** Where the rows of a spreadsheet an app was made from are kept, and how they get into the app (ui/useKeptRows.tsx). Absent outside Mini. */
  rows?: RowsHost;
  /** Hands the app to Mini's Share window, which asks who gets it. Absent outside Mini. */
  share?: (pkg: SharePackage) => void;
  /** Hands an app to Mini's window that takes it to another workspace, which asks where. Absent outside Mini. */
  carry?: (parcel: CarryParcel) => void;
  /** An ask about an app, by its id in Mini, was answered in the team's room: Mini writes to whoever asked. */
  answered?: (appId: string, ask: string) => void;
  /** Whether the person has another workspace, now and later: yes or no, never which. */
  onOtherWorkspace?: (f: (on: boolean, look?: boolean, away?: string) => void) => () => void;
  /** An app that is not here was asked for: Mini says where it is when it was moved. Absent outside Mini. */
  whereIs?: (project: string) => void;
  /** Mini says where a version went once the person pressed there: shared, or saved as a file. Returns a way to stop listening. */
  onSent?: (f: (appId: string, version: string, to: SentTo) => void) => () => void;
  /** Builder is open in an organisation project, whose apps are reviewed in the Workshop. */
  inProject?: boolean;
  /** The view params Builder is opened with, now and later (`mini.onViewParams`): hand-offs and `{ project }`. Absent outside Mini. */
  onViewParams?: (f: (params: unknown) => void | Promise<void>) => () => void;
  /** Make an app from this (Labs, core/seed.ts): what another app hands over (`make.app`), now and later. Absent outside Mini. */
  onHanded?: (f: (i: { intent: string; data: unknown; from?: string }) => void) => () => void;
  /** What each app was made from, kept on this device. Absent outside Mini. */
  origins?: OriginStore;
  /** The ids of hand-offs already offered on this device (core/handoff.ts), kept so a reload does not offer one again. */
  handoffsSeen?: { get(): Promise<unknown>; set(ids: string[]): Promise<void> };
  /** The order and the pins of Start's "Your apps" (core/startPrefs.ts). Absent outside Mini. */
  startPrefs?: PrefsStore;
  /** Where the person's own starters are kept (core/starters.ts). Absent outside Mini, where they last while Builder is open. */
  starters?: KvLike;
  /** Organisation-shared starters feed (core/teamStarters.ts). Absent outside an organisation. */
  teamStarters?: TeamStarterHost;
  /** The words typed and not sent, kept on this device (core/typedWords.ts). Absent outside Mini. */
  typedWords?: TypedStore;
  /** How wide the person made the chat (core/chatWidth.ts). Absent outside Mini, where it lasts as long as Builder is open. */
  chatWidth?: ChatWidthStore;
  /** App first: whether the person keeps the chat beside the app. Read before the first frame, like the width. */
  chatOpen?: { kept: unknown; set(on: boolean): Promise<void> };
  /** Whether there was no model when Start was last here: without one it is another page, and asking takes a moment, so it opens as it was. */
  noModel?: { kept: unknown; set(none: boolean): Promise<void> };
  /** Trail (Labs, core/trail.ts): the trails this device keeps of the apps made from a hand-off. Absent outside Mini. */
  trails?: { get(): Promise<unknown>; set(book: TrailEntry[]): Promise<void> };
  /**
   * Trail (Labs): who is working at a stop right now, asked of Canvas and Creative over `work.here` (docs/design/trail.md "Who
   * is there now"), and the frame's on-screen state, so it is asked only while the trail is on screen. Absent outside Mini.
   */
  trailHere?: { source: () => TrailHereSource | null; onActive?: (cb: (active: boolean) => void) => () => void };
  /**
   * Feedback comes home (Trail, Labs; core/feedback.ts): what people said about this app on a board or in a review session,
   * asked of Canvas and Creative over `work.feedback` while the working screen is on screen. Absent outside Mini.
   */
  feedback?: FeedbackHost;
  /** Tell Mini how a build is going when Builder is not on screen (core/awayNote.ts). Absent outside Mini. */
  away?: { now(): boolean; tell(note: AwayNote): void };
  /** Ask Mini (`mini.request`): which apps are installed, before a hand-off opens one. Absent outside Mini. */
  request?: (method: string, path: string) => Promise<unknown>;
  /**
   * Build an app together (Labs, core/together.ts): the frame link a Creative session on this device asks Builder over,
   * which app that link last built, and who made each such app (`credits`, work.together 1.1), kept on this device. Absent
   * outside Mini.
   */
  together?: {
    link: () => Pick<MiniLink, "provide"> | null;
    last: { get(): Promise<unknown>; set(v: unknown): Promise<void> };
    credits?: { get(): Promise<unknown>; set(v: unknown): Promise<void> };
  };
}

/** The studio. It is alive from the first frame: a blueprint is already open, the preview is running, and nothing waits on a permission. */
/** Words that fill Start's box: a prompt from Canvas or Creative, or an app an agent asked for (`project`: built in that draft). */
/** How many of the newest apps are looked through for a copy of a teammate's. */
const COPIES_LOOKED_AT = 30;
/** The longest a build waits to hear what website data the person has. */
const WEB_LIST_MS = 4000;
/** Someone else's app, or one's own from somewhere else. */
const NOT_LOADED = "Builder could not load the part that makes this. Nothing was changed. Try again; if it stays like this, close Builder and open it again.";
const NOT_HERE = "That app isn't among your apps here. A teammate made it, or you did in another workspace or on another computer.";
type Arrival = Omit<PromptArrival, "from"> & { from: PromptArrival["from"] | "agent" | "team" | "seed"; project?: string; /** The app that a teammate asked for (core/teamAsks.ts), by its id. */ asked?: string; quiet?: true; trail?: TrailStop[];
  /** Make an app from this (core/seed.ts): what came, and the app Mini says it came from. Only with `from` "seed". */
  seed?: { seed: AppSeed; app: string; appName?: string; /** The person would rather say what it should do in words. */ inWords?: true };
};

export function App({ initial, host, forceOpen }: { initial: Draft; host: Host; forceOpen?: Pane }) {
  const [draft, setDraft] = useState<Draft>(initial);
  // A deep link opens its pane; the Workshop only when this copy has one.
  const [pane, setPane] = useState<Pane>(() => (forceOpen && (forceOpen !== "workshop" || host.loadWorkshop) ? forceOpen : "compose"));
  // Every Labs switch is read through this: the no-code view brings the ways to change an app by hand with it (core/noCode.ts).
  const labs = () => withNoCode(host.settings?.());
  const [noCode, setNoCode] = useState(() => { try { return noCodeOn(labs()); } catch { return false; } });
  // No-code opens Start even with a saved draft. Explicit pane links still open the studio.
  const [atStart, setAtStart] = useState(() => Boolean(host.model) && !forceOpen && (noCode || (!initial.app && !initial.visual)));
  const keptRows = useKeptRows({ rows: host.rows, installed: host.installed, onShown: host.onShown, load: (id) => host.store.project(id) }, draft);
  // The person's own rows are what they want to see the app with.
  const hasRows = keptRows.sample !== undefined;
  useEffect(() => { if (hasRows) setStageData("sample"); }, [hasRows, draft.projectId]);
  const [startPrefs, changeStartPrefs] = useStartPrefs(host.startPrefs, atStart);
  const [modelStatus, setModelStatus] = useState<ModelStatus | null>(() => (host.model && host.noModel?.kept === true ? { access: "none" } : null));
  const noModelKept = useRef(host.noModel?.kept === true);
  const keepNoModel = (none: boolean) => { if (none !== noModelKept.current) { noModelKept.current = none; void host.noModel?.set(none).catch(() => { /* Start waits for the answer next time, as it did */ }); } };
  const modelAccess = useRef<ModelStatus["access"]>();
  modelAccess.current = modelStatus?.access;
  // The working screen (plan §2): the chat beside the live app, for an html app inside Mini. A deep link opens the studio instead.
  const [working, setWorking] = useState(() => Boolean(host.model) && !forceOpen && !atStart && Boolean(initial.app));
  // The turn in flight, the first thing still wrong after the last one, and an ask that came to nothing (with why).
  const [running, setRunning] = useState<ThreadRun | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [unsent, setUnsent] = useState<{ ask: string; message: string } | null>(null);
  /** The new app whose first version the person stopped, so the empty stage says that and not that nothing was asked. */
  const [stoppedFirst, setStoppedFirst] = useState<string | undefined>(undefined);
  /** The version whose change the person stopped: the chat says so while that version is on show and nothing else was asked. */
  const [stoppedAt, setStoppedAt] = useState<string | undefined>(undefined);
  /** The version whose last checks were left out, because the AI model stopped answering. */
  const [cutShortAt, setCutShortAt] = useState<string | undefined>(undefined);
  /** What Builder has of an app or a change it was cut off from, and the way on (ui/useUnfinished.ts). */
  const unfinished = useUnfinished(host.store, draft, running !== undefined, async (id) => buildingIn(await host.side?.api.list().catch(() => []) ?? [], Date.now()).has(id));
  const cutOff = unfinished.left;
  /** The test is on show (ui/TestFix.tsx), and the last change came from it: what it did is said there. */
  const [testing, setTesting] = useState(false);
  const [byTest, setByTest] = useState(false);
  const [newChat, setNewChat] = useState<{ id: string; project?: string } | null>(null);
  // A question first: what Builder asked in place of making the app, with the answers tapped so far. What is sent next answers it too.
  const [planAsk, setPlanAsk] = useState<{ ask: string; questions: PlanQuestion[]; picks: (string | undefined)[]; project?: string } | null>(null);
  // Projects (Labs): the project the next app is for, from a press in it, else the one Mini says the person is in. The note by the box can
  // be dismissed for one app. What the project is for waits by the new app's id until its first version is kept.
  const [startedFor, setStartedFor] = useState<ForProject | null>(null);
  const [notHere, setNotHere] = useState(false);
  const projectHere = useProjectHere();
  useEffect(() => { setNotHere(false); }, [projectHere?.name, projectHere?.color]);
  const backgrounds = useRef(new Map<string, string>());
  const runCtl = useRef<AbortController | null>(null);
  const answer = useRef<((ok: boolean) => void) | null>(null);
  const [stageData, setStageData] = useState<StageData>("empty");
  const [stageWidth, setStageWidth] = useState<StageWidth>("wide");
  const [sample, setSample] = useState<Record<string, string> | undefined>(undefined);
  const chatWidth = useChatWidth(host.chatWidth);
  // Start's "Your apps" (null while read), a problem with that list, the turn whose changes are open, and the shortcuts dialog.
  const [apps, setApps] = useState<ProjectInfo[] | null>(null);
  const [appsNotice, setAppsNotice] = useState<string | undefined>(undefined);
  // What Start just deleted or cleared, kept in memory for a few seconds so its toast's Undo can put it back.
  const [deleted, setDeleted] = useState<{ drafts: Draft[]; had: Record<string, Removed>; rows?: { id: string; held: HeldRows }; trial?: { id: string; had: [string, Record<string, unknown>][] }; text: string } | null>(null);
  // The copy Start's Duplicate just made, for its toast's Open.
  // A teammate's app that is looked at (ui/TeamAppView.tsx), and the project whose "With the team" dialog is open.
  const [teamKey, setTeamKey] = useState<string | null>(null);
  const [teamDialog, setTeamDialog] = useState<string | null>(null);
  /** An app in Mini that someone else keeps in their Builder: the person may suggest a change to it, and `open` when they do. */
  const [others, setOthers] = useState<(AboutApp & { open: boolean }) | null>(null);
  /** The changes that teammates suggest to the open app which the person put away for now, by the ask's id. */
  const [ideasLater, setIdeasLater] = useState<readonly string[]>([]);
  // An app of the person's own that they look at as the team has it, for the comments on it.
  const [teamLook, setTeamLook] = useState<string | null>(null), [teamWith, setTeamWith] = useState(false);
  useEffect(() => { if (teamKey === null) { setTeamLook(null); setTeamWith(false); } }, [teamKey]);
  const [duplicated, setDuplicated] = useState<{ id: string; name: string } | null>(null);
  const [changesAt, setChangesAt] = useState<number | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  // More › About this app.
  const [aboutOpen, setAboutOpen] = useState(false);
  // Its Download a copy: how it went is said over the screen, so it is still said when the sheet is closed meanwhile.
  const copyFile = useDownload();
  // Everything laid over the working screen is about one app: opening another (a row in the sidebar, Start) closes it.
  useEffect(() => { setAboutOpen(false); setChangesAt(null); setAnotherAt(null); setNotesOpen(false); setRulesOpen(false); }, [draft.projectId, atStart]);
  // A prompt another app sent (Make an app from this, core/handoff.ts): it fills Start's box with a note of where it came
  // from; a send that could not be used is said on Start instead. A hand-off from here that did not open says why.
  // An app an agent asked for (core/draftCreate.ts `askedArrival`) arrives the same way, and is built in the project it was kept in.
  const [arrival, setArrival] = useState<Arrival | null>(() => (host.model && !forceOpen ? askedArrival(initial) ?? wantedArrival(initial) : null));
  const [arrivalProblem, setArrivalProblem] = useState<string | undefined>(undefined);
  /** Leave as one motion (Labs, Trail; ui/trailArrive.ts): a way back that opened an app and said where it came from. */
  const [backArrival, setBackArrival] = useState<TrailArrival | null>(null);
  const [sendNote, setSendNote] = useState<string | null>(null);
  const narrow = useNarrow(NARROW_PX), tight = useNarrow(TIGHT_PX, true);
  // A narrow window shows the app or the chat. It opens on the app, and turns to the chat when only the person can go on: a
  // question, something to allow, or a change that came to nothing (with no app yet, the stage says so).
  const [side, setSide] = useState<WorkSide>("app");
  // The newest change shows less of what people put in than the version they have: the chat says so under it, with a way to keep it.
  const theirLosses = draft.app?.turns[draft.app.head]?.said?.goes ? lossesIn(draft, givenVersion(draft)) : [];
  // An ask that waits in a copy of an app that others have too, with what to know first (useOwnCopy.ts).
  const [heldAsk, setHeldAsk] = useState<HeldAsk | null>(null), waits = heldAsk !== null && heldAsk.project === draft.projectId && !running;
  const needsAnswer = Boolean((planAsk && !draft.app && planAsk.project === draft.projectId) || running?.uses || running?.approval?.length || running?.saidAsks || waits);
  useEffect(() => { if (needsAnswer || ((unsent || stoppedAt || cutOff) && !(testing && byTest) && currentDraft.current?.app)) setSide("chat"); }, [needsAnswer, unsent, stoppedAt, cutOff]);
  useEffect(() => { if (running?.ask) setSide("app"); }, [running?.ask]);
  // What a change means for the people who use the app is said in the chat; the app comes back once the change is made.
  const saidNow = Boolean(running?.said);
  useEffect(() => { if (saidNow) { setSide("chat"); return () => setSide("app"); } }, [saidNow]);
  const [lens, setLens] = useState<Lens>("build");
  const [file, setFile] = useState<FileKey>("view");
  const [theme, setTheme] = useState<"light" | "dark">(host.theme());
  const [fsState, setFsState] = useState<FsState>("probing");
  const [loadedActions, setLoadedActions] = useState<InstalledAction[] | undefined>(host.actions);
  // Choose what an app reads (Labs): asked when an app is packaged, so it is the switch as it is then.
  onSourcesPackaging(() => ({ offer: sourcesOn(labs()), catalog: readCatalog(loadedActions) }));
  useEffect(() => {
    if (host.actions) { setLoadedActions(host.actions); return; }
    if (!host.actionsPromise) return;
    let live = true;
    void host.actionsPromise.then((list) => { if (live) setLoadedActions(list); }, () => {});
    return () => { live = false; };
  }, [host.actions, host.actionsPromise]);
  // Asked again each time it is needed: the person may save some while Builder is open. A Mini or a Browser without it, or one that is
  // slow to answer, has none.
  const webSaved = useCallback(async (): Promise<WebSource[]> => {
    const late = new Promise<null>((done) => { setTimeout(() => done(null), WEB_LIST_MS); });
    return host.webData ? readWebSources(await Promise.race([host.webData.list(), late]).catch(() => null)) : [];
  }, [host]);
  /** The calls of the website APIs the person made, the same way. */
  const siteCalls = useCallback(async (): Promise<SiteCall[]> => {
    const late = new Promise<null>((done) => { setTimeout(() => done(null), WEB_LIST_MS); });
    return host.webApi ? readSiteCalls(await Promise.race([host.webApi.list(), late]).catch(() => null)) : [];
  }, [host]);
  /** Which kinds of record the person's other apps keep, the same way. */
  const recordSets = useCallback(async (but: string): Promise<ListedSharedSet[]> => {
    const late = new Promise<null>((done) => { setTimeout(() => done(null), WEB_LIST_MS); });
    return host.sharedSets ? readRecordSets(await Promise.race([host.sharedSets.list(), late]).catch(() => null), but) : [];
  }, [host]);
  const [webAtStart, setWebAtStart] = useState<WebSource[]>([]);
  const [firstLook, setFirstLook] = useState(() => { try { return labs()?.labsFirstLook === true; } catch { return false; } });
  const [storage, setStorage] = useState(() => ({
    durable: host.store.durable,
    error: host.store.persistenceError,
    unsaved: host.store.unsaved,
  }));
  const [workshopStore, setWorkshopStore] = useState<WorkshopStore | null>(null);
  const history = useRef(new History(initial));
  const edited = useRef(false);
  // The draft as it was last read from or written to storage. One that has not changed since is not written again when it is
  // left: another view of Builder may have saved a newer version of the same app.
  const stored = useRef<Draft>(initial);
  const currentDraft = useRef<Draft | null>(initial);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const switchSeq = useRef(0);
  // ⌘S: keep the draft now (not after the pause in typing) and rebuild the preview now. `saved` is the draft that was kept.
  const [saves, setSaves] = useState(0);
  const [saved, setSaved] = useState<Draft | null>(null);
  // How long the preview took to rebuild for a save, once it has: the Saved pill then reads "Saved · Reloaded in N ms".
  const [saveReload, setSaveReload] = useState<{ saves: number; ms: number } | null>(null);
  // Labs: Set up by talking. Off unless the Builder setting `labsSetupTalk` is on.
  const [talkLab, setTalkLab] = useState(() => { try { return setupTalkOn(labs()); } catch { return false; } });
  const [talking, setTalking] = useState(false);
  const [talked, setTalked] = useState(false);
  // Labs: From sentence to app. Off unless the Builder setting `labsSentenceApp` is on.
  const [sentenceLab, setSentenceLab] = useState(() => { try { return sentenceAppOn(labs()); } catch { return false; } });
  const [sentencing, setSentencing] = useState(false);
  const [published, setPublished] = useState("");
  // Labs: Live cards for websites, a core setting: the shell says when it is on.
  const [liveCards, setLiveCards] = useState(false);
  useEffect(() => host.onLiveCards?.(setLiveCards), [host]);
  // Move or copy an app to another workspace: on unless the Builder setting `labsCarry` is off, and offered only to someone with another workspace.
  const [carryLab, setCarryLab] = useState(() => { try { return carryOn(labs()); } catch { return false; } });
  const [otherWorkspace, setOtherWorkspace] = useState(false);
  // `look`: Mini's window has just brought an app here to a version from there, maybe the open one. `away`: it took this one from here.
  useEffect(() => host.onOtherWorkspace?.((on, look, away) => { setOtherWorkspace(on); if (away) void movedAway.current(away); if (look) { void catchUp.current(); refreshApps(); } }), [host]);
  const canCarry = carryLab && otherWorkspace && Boolean(host.carry);
  // Labs: Rapid. Off unless the Builder setting `labsRapid` is on.
  const [rapidLab, setRapidLab] = useState(() => { try { return rapidOn(labs()); } catch { return false; } });
  const [rapiding, setRapiding] = useState(() => rapidLab && Boolean(host.prefill));
  const [picked, setPicked] = useState("");
  // Labs: Fan out. Off unless the Builder setting `labsFanOut` is on. Lines another app sends wait here until it is.
  const [fanOutLab, setFanOutLab] = useState(() => { try { return fanOutOn(labs()); } catch { return false; } });
  const [fanStart, setFanStart] = useState<{ n: number; start: FanOutStart } | null>(() => (host.fanOut ? { n: 1, start: host.fanOut } : null));
  const [fanning, setFanning] = useState(() => fanOutLab && Boolean(host.fanOut));
  const [fanSaid, setFanSaid] = useState("");
  // BLD-01: the "What are you making?" sheet, opened from Compose's New… button or via deep link (`makerStartParam`).
  const [starting, setStarting] = useState(false);
  const [makerStart, setMakerStart] = useState<MakerStart | null>(null);
  const [makerBlueprint, setMakerBlueprint] = useState<WorkBlueprint | null>(null);
  const [addonTargets, setAddonTargets] = useState<AddonTarget[]>([COMMAND_BAR_TARGET, EDITOR_TARGET]);
  const fromStart = useRef(false);
  useEffect(() => {
    if (!starting || !host.request) return;
    let live = true;
    host.request("GET", "/api/v1/apps").then(
      (rows) => { if (live) setAddonTargets(discoverExtensionTargets(rows)); },
      () => { /* built-in command bar + Editor targets remain available */ },
    );
    return () => { live = false; };
  }, [starting]);
  // Labs: Point at your app. Off unless the Builder setting `labsPointAt` is on.
  const [pointLab, setPointLab] = useState(() => { try { return pointOn(labs()); } catch { return false; } });
  const [pointing, setPointing] = useState(false);
  // Labs: Your own data in the preview. Off unless the Builder setting `labsRealPreview` is on.
  const [realLab, setRealLab] = useState(() => { try { return realPreviewOn(labs()); } catch { return false; } });
  // Labs: Before and now. Off unless the Builder setting `labsCompare` is on.
  const [compareLab, setCompareLab] = useState(() => { try { return compareOn(labs()); } catch { return false; } });
  // Labs: Change the words. Off unless the Builder setting `labsWords` is on.
  const [ideasLab, setIdeasLab] = useState(() => { try { return ideasOn(labs()); } catch { return false; } });
  const [wordsLab, setWordsLab] = useState(() => { try { return wordsOn(labs()); } catch { return false; } });
  const [editingWords, setEditingWords] = useState(false);
  // Labs: Quick style. Off unless the Builder setting `labsLook` is on.
  const [lookLab, setLookLab] = useState(() => { try { return lookOn(labs()); } catch { return false; } });
  // Labs: Try another way. Off unless the Builder setting `labsAnother` is on. `anotherAt` is the turn the copy would start from.
  const [anotherLab, setAnotherLab] = useState(() => { try { return anotherOn(labs()); } catch { return false; } });
  const [anotherAt, setAnotherAt] = useState<number | null>(null);
  // Labs: App pictures. Off unless the Builder setting `labsAppPictures` is on.
  const [picturesLab, setPicturesLab] = useState(() => { try { return picturesOn(labs()); } catch { return false; } });
  // Labs: App notes. Off unless the Builder setting `labsAppNotes` is on. `notesSkipped` is the turn whose offer was turned down.
  const [notesLab, setNotesLab] = useState(() => { try { return notesOn(labs()); } catch { return false; } });
  const [notesOpen, setNotesOpen] = useState(false);
  // The styles of the place that apps are made in, and the vibe check (useStyles.tsx).
  const putRight = useRef<PutRight>(() => {});
  const styles = useStyles(host, () => host.placeNames?.(), putRight, Boolean(running));
  const [rulesOpen, setRulesOpen] = useState(false);
  /** What Builder keeps in mind with an ask in this app: the person's own notes for it, and their team's rules. */
  const minded = (d: Draft): Minded | undefined => {
    const notes = notesLab ? d.notes ?? [] : [], rules = d.noTeamRules ? [] : (teamNow.current?.rules() ?? []).map((r) => r.text);
    const calls = d.noTeamRules ? [] : (teamNow.current?.calls() ?? []).map(({ say, not }) => ({ say, not })), colour = d.app || !styles.of(d).fit ? undefined : teamNow.current?.colour()?.hex;
    const style = styles.minded(d);
    return rules.length || calls.length || colour || style ? { notes, rules, ...(calls.length ? { calls } : {}), ...(colour ? { colour } : {}), ...(style ? { style } : {}) } : notes.length ? notes : undefined;
  };
  const [notesSkipped, setNotesSkipped] = useState<string | null>(null);
  // Labs: Ask without changing. Off unless the Builder setting `labsAskAbout` is on. Questions and answers live only while the app
  // is open; nothing in the app changes.
  const [askLab, setAskLab] = useState(() => { try { return askOn(labs()); } catch { return false; } });
  // Labs: Line up changes. Off unless the Builder setting `labsLineUp` is on. The line lives only while this app is open.
  const [lineLab, setLineLab] = useState(() => { try { return lineUpOn(labs()); } catch { return false; } });
  const [lined, setLined] = useState<readonly LinedUp[]>([]);
  const [lineHold, setLineHold] = useState<LineHold | undefined>(undefined);
  const [lifted, setLifted] = useState(false);
  const lineSeq = useRef(0);
  // Labs: Show where it changed. Off unless the Builder setting `labsWhereChanged` is on. After a kept change, Builder's pointer
  // walks the new version through what changed; `tour` asks the stage for a walk (a new key asks again), `toured` is what it found.
  const [whereLab, setWhereLab] = useState(() => { try { return whereOn(labs()); } catch { return false; } });
  const [tour, setTour] = useState<{ key: number; before: string; sha: string } | undefined>(undefined);
  const [toured, setToured] = useState<{ sha: string; t: Toured } | undefined>(undefined);
  // Labs: Watch it work. Off unless the Builder setting `labsWatchWork` is on. While a change is written, the live app shows
  // where each edit lands; Leave it on a place drops that edit. `watched` is what the stage draws, `watchRef` the same for
  // the engine, which reads what was left out when it puts the change together.
  const [watchLab, setWatchLab] = useState(() => { try { return watchOn(labs()); } catch { return false; } });
  const [watched, setWatched] = useState<{ claims: readonly Tracked[]; phase: WatchPhase }>({ claims: [], phase: "running" });
  const watchRef = useRef<readonly Tracked[]>([]);
  const watchDone = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showWatch = (claims: readonly Tracked[], phase: WatchPhase) => {
    watchRef.current = claims;
    setWatched((w) => (w.phase === phase && w.claims === claims ? w : { claims, phase }));
  };
  useEffect(() => () => clearTimeout(watchDone.current), []);
  // Labs: Steps made for each build. Off unless the Builder setting `labsPlanSteps` is on: the model plans each build's or
  // change's own steps and the stage prints them out as they are really written (core/planSteps.ts, ui/Press.tsx).
  const [stepsLab, setStepsLab] = useState(() => { try { return planStepsOn(labs()); } catch { return false; } });
  // Labs: Board kits. New… also offers a kit for the boards that agents draw.
  const [kitLab, setKitLab] = useState(() => { try { return boardKitsOn(labs()); } catch { return false; } });
  // Labs: Build together from Creative. Off unless the Builder setting `labsTogether` is on: Builder serves
  // `work.together.builder`, so a Creative session on this device can ask it to build what the group chose, and tells the
  // session how that turn goes (core/together.ts). `tg` is the session's latest turn.
  const [togetherLab, setTogetherLab] = useState(() => { try { return togetherOn(labs()); } catch { return false; } });
  const togetherLabNow = useRef(togetherLab);
  togetherLabNow.current = togetherLab;
  const tg = useRef<(TogetherRun & { ctl: AbortController; project?: string }) | null>(null);
  const tgGate = useRef<PublishGate | null>(null);
  // Which app each session builds and how its last turn stands, kept on this device. Read and written one after the other, and
  // read again each time, since another Builder window keeps the same record.
  const tgKept = useRef<Promise<unknown>>(Promise.resolve());
  const togetherBook = (): Promise<KeptTogether> => tgKept.current.then(() => host.together?.last.get()).then(readTogether, () => readTogether(null));
  const keepTogether = (change: (k: KeptTogether) => KeptTogether) => {
    const last = host.together?.last;
    if (last) tgKept.current = tgKept.current.then(async () => { await last.set(change(readTogether(await last.get()))); }).catch(() => {});
  };
  // Made together (work.together 1.1): who made the app on screen, when a session finished it here. Only with the lab on.
  const [madeBy, setMadeBy] = useState<{ project: string; names: string[] } | null>(null);
  // How the last turn ended, read once when it is over: a kept change lets the line move on, anything else holds it.
  const outcome = useRef<"ok" | LineHold | null>(null);
  const declined = useRef(false);
  const [asked, setAsked] = useState<(Asked & { after: number })[]>([]);
  const [answering, setAnswering] = useState<{ q: string; soFar: string } | undefined>(undefined);
  const [askProblem, setAskProblem] = useState<string | undefined>(undefined);
  // What only the chat says: an answer being written or why there is none, what is still wrong, and why the line waits.
  const saysInChat = Boolean(answering || askProblem || problem || lineHold);
  useEffect(() => { if (saysInChat) setSide("chat"); }, [saysInChat]);
  const askCtl = useRef<AbortController | null>(null);
  // Labs: Other ways kept together. Off unless the Builder setting `labsOtherWays` is on.
  const [waysLab, setWaysLab] = useState(() => { try { return waysOn(labs()); } catch { return false; } });
  // Labs: Versions in pictures. Off unless the Builder setting `labsVersions` is on.
  const [versionsLab, setVersionsLab] = useState(() => { try { return versionsOn(labs()); } catch { return false; } });
  const [pins, setPins] = useState<Pointed[]>([]);
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  /** A part in the list that is picked again on the stage. */
  const [openPin, setOpenPin] = useState<{ key: number; path: string } | undefined>(undefined);
  // With two or more ways to change the app by hand, Edit is a mode the person leaves (PreviewPane.tsx), so a change does not end it.
  const editMode = [pointLab, wordsLab, lookLab].filter(Boolean).length >= 2;
  const [glow, setGlow] = useState<{ key: number; paths: string[] } | undefined>(undefined);
  // Labs: Pour in from the top. Off unless the Builder setting `labsPour` is on.
  const [pourOn, setPourOn] = useState(() => { try { return pourLab(labs()); } catch { return false; } });
  // Labs: Trail. Off unless the Builder setting `labsTrail` is on. On, an app made from a hand-off keeps the path the work came
  // by (on this device), shows it, and Send to… carries it on; a prompt's trail waits for Make it before it is kept.
  const [trailLab, setTrailLab] = useState(() => { try { return trailOn(labs()); } catch { return false; } });
  const trailLabNow = useRef(trailLab);
  trailLabNow.current = trailLab;
  useEffect(() => { if (trailLab) armTrailSendOff(); }, [trailLab]);
  const [trailBook, setTrailBook] = useState<TrailEntry[]>([]);
  const pendingTrail = useRef<TrailStop[] | null>(null);
  // Make an app from a sketch (Labs, Trail; core/arrivedSketch.ts): the sketch a prompt came with waits for Make it, then is kept.
  const sketches = useSketchBook(trailLab, host.feedback?.sketches);
  // Make an app from this (Labs, core/seed.ts): what the next app is made from, and what each kept one was.
  const pendingSeed = useRef<Arrival["seed"] | null>(null);
  const origins = useOrigins(host.origins);
  /** The team's ask that the app being started is for (core/teamAsks.ts), until the app has a project. */
  const pendingAsked = useRef<string | null>(null);
  /** The team, for a build that outlives the render it started in. */
  const teamNow = useRef<TeamApps | null>(null);
  const pendingSketch = useRef<Omit<SketchRecord, "project"> | null>(null);
  useEffect(() => {
    if (!trailLab || !host.trails) return;
    let live = true;
    host.trails.get().then((stored) => { if (live) setTrailBook(readBook(stored)); }, () => {});
    return () => { live = false; };
  }, [trailLab, host.trails]);
  // One listener for Builder's Labs switches (Set up by talking, First look, From sentence to app, Rapid): a host may keep only the last one it was given.
  useEffect(() => { host.onSettings?.((now) => {
    const s = withNoCode(now);
    const on = setupTalkOn(s); setTalkLab(on); if (!on) setTalking(false); setFirstLook(s?.labsFirstLook === true);
    setNoCode(noCodeOn(s));
    setPourOn(pourLab(s));
    const said = sentenceAppOn(s); setSentenceLab(said); if (!said) { setSentencing(false); setPublished(""); }
    const rapid = rapidOn(s); setRapidLab(rapid); if (!rapid) { setRapiding(false); setPicked(""); }
    const point = pointOn(s); setPointLab(point); if (!point) { setPointing(false); setPins([]); }
    setCompareLab(compareOn(s));
    setRealLab(realPreviewOn(s));
    const fan = fanOutOn(s); setFanOutLab(fan); if (!fan) { setFanning(false); setFanSaid(""); }
    setIdeasLab(ideasOn(s));
    const words = wordsOn(s); setWordsLab(words); if (!words) setEditingWords(false);
    setLookLab(lookOn(s));
    setTrailLab(trailOn(s));
    setCarryLab(carryOn(s));
    const another = anotherOn(s); setAnotherLab(another); if (!another) setAnotherAt(null);
    setPicturesLab(picturesOn(s));
    setWaysLab(waysOn(s));
    setVersionsLab(versionsOn(s));
    setAskLab(askOn(s));
    const line = lineUpOn(s); setLineLab(line); if (!line) { setLined([]); setLineHold(undefined); }
    const where = whereOn(s); setWhereLab(where); if (!where) { setTour(undefined); setToured(undefined); }
    const watch = watchOn(s); setWatchLab(watch); if (!watch) { watchRef.current = []; setWatched({ claims: [], phase: "running" }); }
    setStepsLab(planStepsOn(s));
    setTogetherLab(togetherOn(s));
    setKitLab(boardKitsOn(s));
    const appNotes = notesOn(s); setNotesLab(appNotes); if (!appNotes) setNotesOpen(false);
  }); }, []);
  // Lines that waited while the switch was off open as soon as it is turned on.
  useEffect(() => { if (fanOutLab && fanStart) setFanning(true); }, [fanOutLab]);
  // Lines sent from another app (Creative's "Fan out in Builder"): they open Fan out with the lines made at once.
  useEffect(() => { host.onFanOut?.((start) => {
    // The shell may hand the lines Builder was opened with to this listener too; the same lines still waiting are not sent twice.
    setFanStart((prev) => (prev && JSON.stringify(prev.start) === JSON.stringify(start) ? prev : { n: (prev?.n ?? 0) + 1, start }));
    setFanSaid(""); setTalking(false); setSentencing(false); setRapiding(false); setFanning(true);
  }); }, []);
  // What was pointed at belongs to one app; opening another, or going to Start, starts from trying it.
  // What a teammate asked for may go into the list as their app's copy opens: that list is for the app that is there then.
  const pinsFor = useRef(draft.projectId);
  useEffect(() => { setOpenPin(undefined); if (pinsFor.current !== draft.projectId) setPins([]); pinsFor.current = draft.projectId; }, [draft.projectId]);
  useEffect(() => { setPointing(false); setEditingWords(false); }, [draft.projectId, atStart]);
  // Esc stops pointing or editing text from anywhere in Builder (inside the app the frame says so itself).
  useEffect(() => {
    if (!pointing && !editingWords) return;
    const off = (e: KeyboardEvent) => { if (e.key === "Escape") { setPointing(false); setEditingWords(false); } };
    window.addEventListener("keydown", off);
    return () => window.removeEventListener("keydown", off);
  }, [pointing, editingWords]);

  // What it can touch (core/accessTaken.ts): the workspace folder the person took back on Mini's map. While it is taken Ship
  // offers only the download and says why, and a write under way stops at the next file. Put back (or found allowed again when
  // Builder is shown), the folder is checked again; nothing is written until the person presses Write to workspace.
  const takenRef = useRef<string[]>([]);
  const fsSeq = useRef(0);
  const takeFolder = useCallback(() => {
    takenRef.current = nextTaken(takenRef.current, { lost: [FOLDER_CAP], back: [] });
    fsSeq.current += 1;
    setFsState((s) => (s === "standalone" ? s : "taken"));
  }, []);
  /** This view is on screen again (ui/useSideRows.ts). */
  const seen = useRef<() => void>(() => {});
  const recheckFolder = useCallback((onlyIfReady: boolean) => {
    const seq = ++fsSeq.current;
    const probe = host.probeFs?.() ?? Promise.resolve<FsState>(host.fs ? "ready" : "denied");
    void probe.then((s) => {
      if (seq !== fsSeq.current || (onlyIfReady && s !== "ready")) return;
      takenRef.current = [];
      setFsState(s);
    }, () => {});
  }, [host]);
  useEffect(() => {
    host.onTheme(setTheme);
    // The first check stands only if no word about the folder came while it ran.
    void host.fsState.then((s) => { if (fsSeq.current === 0) setFsState(s); });
  }, []);
  useEffect(() => {
    const offAccess = host.onAccess?.((c) => {
      const prev = takenRef.current;
      const next = nextTaken(prev, c);
      if (next.includes(FOLDER_CAP)) { takeFolder(); return; }
      takenRef.current = next;
      if (cameBack(prev, c, FOLDER_CAP)) recheckFolder(false);
    });
    // Allowed again some way that sends no word (the lab off): looked at again only when Builder is shown and it is taken.
    const offShown = host.onShown?.(() => { seen.current(); void catchUp.current().then(() => lookForChange.current()); if (takenRef.current.includes(FOLDER_CAP)) recheckFolder(true); });
    return () => { offAccess?.(); offShown?.(); };
  }, [host, takeFolder, recheckFolder]);
  const openLibrary = useMemo(() => (host.openView ? () => host.openView?.(libraryTarget()) : undefined), [host]);
  useEffect(() => {
    const sync = () =>
      setStorage((prev) =>
        prev.durable === host.store.durable && prev.error === host.store.persistenceError && prev.unsaved === host.store.unsaved
          ? prev
          : { durable: host.store.durable, error: host.store.persistenceError, unsaved: host.store.unsaved },
      );
    sync();
    return host.store.subscribe(sync);
  }, [host.store]);

  const cancelPendingSave = useCallback(() => {
    if (saveTimer.current !== null) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
  }, []);

  /** Keeps the draft, with what another view of Builder or Mini's Agent did to the app since this one last read or saved it: that shows here then. */
  const keepNow = useCallback(async (d: Draft): Promise<void> => {
    const was = stored.current;
    stored.current = d;
    const kept = await host.store.save(d, was);
    if (stored.current === currentDraft.current) setUnkept(false);
    if (!kept || kept === d) return;
    if (stored.current === d) stored.current = kept;
    const now = currentDraft.current;
    if (!now || now.projectId !== kept.projectId) return;
    const next = history.current.note(now === d ? kept : bothSides(d, now, kept));
    currentDraft.current = next;
    setDraft(next);
  }, [host.store]);

  // Mini can put Builder out of sight in the pause below, and drop it soon after: what waits is kept at once then, and so is what was
  // changed by hand and is not a version yet. Before that effect, so that this one goes first when both end. While something waits,
  // Mini holds on to the view (docs/CONTRACT.md § 5, `unsaved`): one that is closed right after the last key goes once it is kept.
  const [unkept, setUnkept] = useState(false);
  useUnsaved(unkept || storage.unsaved);
  useEffect(() => {
    const flush = () => {
      const d = currentDraft.current;
      if (!edited.current || !d || stored.current === d) return;
      cancelPendingSave();
      void keepNow(d);
    };
    const leave = () => { if (heldByHand.current) void heldByHand.current.keep().then(flush); else flush(); };
    const hidden = () => { if (document.visibilityState === "hidden") leave(); };
    document.addEventListener("visibilitychange", hidden);
    const off = host.onHidden?.(leave);
    return () => { document.removeEventListener("visibilitychange", hidden); off?.(); flush(); };
  }, [host, keepNow, cancelPendingSave]);

  // Keep the draft: after a pause in typing, never on every keystroke.
  useEffect(() => {
    if (!edited.current) { setUnkept(false); return; }
    cancelPendingSave();
    if (stored.current !== draft) setUnkept(true);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      void keepNow(draft);
    }, 400);
    return cancelPendingSave;
  }, [draft, keepNow, cancelPendingSave]);

  const save = useCallback(() => {
    const d = currentDraft.current;
    if (!d) return;
    cancelPendingSave();
    void keepNow(d);
    setSaved(d);
    setSaves((n) => n + 1);
  }, [keepNow, cancelPendingSave]);
  const onCodeKey = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
  };

  const update = useCallback((d: Draft) => {
    switchSeq.current += 1;
    if (currentDraft.current?.projectId !== d.projectId) history.current.reset(d);
    else history.current.push(d);
    currentDraft.current = d;
    edited.current = true;
    setDraft(d);
  }, []);
  /** What the person changes on the studio's pages. The first change to a template makes it an app of theirs, which Start lists. */
  const edit = useCallback((d: Draft) => {
    const was = currentDraft.current;
    if (!was || was.projectId || d.projectId || d.blueprint !== was.blueprint) { update(d); return; }
    const projectId = uniqueId();
    update({ ...was, projectId }); // Undo comes back to this
    update({ ...d, projectId });
  }, [update]);
  useEffect(() => {
    if (pane !== "workshop" || workshopStore || !host.loadWorkshop) return;
    let cancelled = false;
    void host.loadWorkshop().then((ws) => { if (!cancelled) setWorkshopStore(ws); });
    return () => { cancelled = true; };
  }, [pane, host.loadWorkshop, workshopStore]);

  const showCompose = pane === "compose";
  const showCode = pane === "code";
  const showWidget = pane === "widget";
  const showBot = pane === "bot";
  const showPreview = showCompose || showCode || showWidget || showBot;
  const showReadiness = pane === "readiness";
  const showShip = pane === "ship";

  const workshopMod = useLazy(loadWorkshopUI, pane === "workshop");
  const composeMod = useLazy(loadCompose, showCompose || pane === "problems");
  const codeMod = useLazy(loadCodeEditor, showCode && lens === "build");
  const previewMod = useLazy(loadPreviewPane, (working && Boolean(draft.app)) || showPreview || (talkLab && talking) || (sentenceLab && sentencing) || (rapidLab && rapiding) || (fanOutLab && fanning));
  const shipMod = useLazy(loadShip, showShip);
  const talkMod = useLazy(loadSetupTalk, talkLab && talking);
  const sentenceMod = useLazy(loadSentenceApp, sentenceLab && sentencing);
  const rapidMod = useLazy(loadRapid, rapidLab && rapiding);
  const fanOutMod = useLazy(loadFanOut, fanOutLab && fanning);

  // Validation, readiness and the manifest each rebuild the manifest and scaffold. A burst of typing runs them twice (its first key
  // and once after it), not per key. A fix, or another project or blueprint, is checked at once so no stale fix is offered.
  const fixed = useRef<Draft | null>(null);
  const settled = useSettled(draft, 150, (shown, next) => next === fixed.current || shown.projectId !== next.projectId || shown.blueprint !== next.blueprint);
  const issues = useMemo(() => validateDraft(settled), [settled]);
  const ready = useMemo(() => (showReadiness ? readiness(settled) : null), [settled, showReadiness]);
  const better = useMemo(() => (showReadiness ? improvements(settled) : null), [settled, showReadiness]);
  const offered = useMemo(() => (showWidget || showBot ? previewTabs(settled) : []), [settled, showWidget, showBot]);
  const manifestText = useMemo(() => (showCode && lens === "manifest" ? manifestJson(settled) : ""), [settled, showCode, lens]);
  // The Code page shows these and takes no typing: the manifest, and the page of an app made in the chat (its files are the template's).
  const onlyRead = lens === "manifest" ? { name: "manifest.json", text: manifestText, copy: "Copy manifest", says: "Built from your choices. It is what Mini reads." }
    : draft.app ? { name: "index.html", text: draft.app.html, copy: "Copy code", says: "The app's page. Change it in the chat, or by hand under Edit." } : null;
  const onFix = useCallback((f: Fix) => {
    const next = applyFix(draft, f);
    fixed.current = next;
    edit(next);
  }, [draft, edit]);
  const onImprove = useCallback((id: ImprovementId) => {
    const next = applyImprovement(draft, id);
    if (next === draft) return;
    fixed.current = next;
    edit(next);
  }, [draft, edit]);
  const onFixAll = useCallback((fs: Fix[]) => {
    const next = fs.reduce(applyFix, draft);
    fixed.current = next;
    edit(next);
  }, [draft, edit]);
  // A drafted project opens as its blueprint's draft. What was open is saved first, under its own blueprint.
  const applyDrafted = async (next: Draft, base: Draft): Promise<boolean> => {
    if (currentDraft.current !== base) return false;
    // It takes the place of the project it was drafted for, or is one of its own. Kept as neither, it was in no list.
    const inPlace = next.blueprint === base.blueprint && !base.app ? base.projectId : undefined;
    const own = next.projectId ? next : { ...next, projectId: inPlace ?? uniqueId() };
    if (own.projectId !== base.projectId) {
      cancelPendingSave();
      await keepNow(base);
    }
    if (currentDraft.current !== base) return false;
    update(own);
    setFile(next.surfaces.includes("main") ? "view" : "worker");
    return true;
  };
  const createTalked = async (next: Draft, base: Draft): Promise<boolean> => {
    const ok = await applyDrafted(next, base);
    if (ok) { setTalking(false); setTalked(true); setPane("compose"); }
    return ok;
  };
  // BLD-01: a new project from the start sheet. What was open is saved first, as it is, then the new one opens beside it.
  const createNew = async (next: Draft, base: Draft): Promise<boolean> => {
    if (currentDraft.current !== base) return false;
    cancelPendingSave();
    await keepNow(base);
    // Created: the new project stays on screen, so closing the sheet does not go back to Start.
    fromStart.current = false;
    const ok = await applyDrafted(next, base);
    if (ok && next.app) { setAtStart(false); setWorking(true); }
    return ok;
  };
  // Fan out keeps the drafts it made as projects; the one on screen stays the one on screen.
  const keepFanned = async (drafts: (Draft & { projectId: string })[]): Promise<boolean> => {
    const stay = currentDraft.current;
    try {
      for (const d of drafts) await host.store.save(d);
      if (stay && currentDraft.current === stay) await keepNow(stay);
      return true;
    } catch {
      return false;
    }
  };
  const pick = async (id: string) => {
    if (id === draft.blueprint) return;
    const seq = ++switchSeq.current;
    const leaving = currentDraft.current;
    currentDraft.current = null;
    cancelPendingSave();
    if (leaving) await keepNow(leaving);
    const next = await host.store.load(id);
    if (switchSeq.current !== seq) return;
    update(next);
    setFile("view");
  };
  const b = blueprint(draft.blueprint);
  const embedded = host.embedded === true;
  const hasWorkshop = Boolean(host.loadWorkshop);
  // The live title is the app being built (or its blueprint); the shell pairs it with Builder's own name.
  // While a first build runs with the planned steps on, the name the model planned stands in until the app has its own.
  const activeTitle = draft.name.trim() || draft.app?.header.name || (working ? (running?.steps?.plan?.name || askTitle(draft.wanted ?? running?.ask ?? "") || "New app") : b.title);
  // Typing the name posts the title to the shell twice a burst (its first key and after it), not per key.
  // Start is not one app's screen, so it does not carry the name of the last one.
  const shownTitle = useSettled(atStart ? "Your apps" : activeTitle, 300, () => false);
  useEffect(() => { host.setTitle(shownTitle, "Builder"); }, [shownTitle]);
  const besideId = atStart ? undefined : draft.projectId;
  useEffect(() => host.besideItem?.(besideId ? { kind: "app", id: besideId, title: shownTitle } : null), [besideId, shownTitle]);

  const problems = useMemo(() => issues.filter((i) => i.severity !== "hint").length, [issues]);
  const step = (dir: "undo" | "redo") => { switchSeq.current += 1; const d = history.current[dir](); currentDraft.current = d; edited.current = true; setDraft(d); };
  const tools = sideTools({ made: Boolean(draft.app), bot: draft.surfaces.includes("bot"), workshop: hasWorkshop, org: Boolean(host.inProject), pane });
  const sideRef = useRef<HTMLElement>(null);
  useEdgeCue(sideRef, pane, !atStart && !working);
  // Another tool is another page: it opens at its top, not where the last one was scrolled to.
  useEffect(() => { const page = document.scrollingElement; if (page && pane) page.scrollTop = 0; }, [pane]);

  useEffect(() => {
    if (!(atStart || working) || !host.model) return;
    let live = true;
    const ask = () => { host.model?.catalog().then((st) => { if (live) { setModelStatus(st); keepNoModel(st.access === "none"); } }, () => { if (live) setModelStatus({ access: "none" }); }); };
    ask();
    // The notice sends the person to Settings; it goes by itself when they come back with a model chosen.
    const back = () => { if (modelAccess.current !== "ready") ask(); };
    window.addEventListener("focus", back);
    return () => { live = false; window.removeEventListener("focus", back); };
  }, [atStart, working, host.model]);

  // An app that uses the AI model (the person allowed it) gets its questions answered in the preview by Builder's own model.
  const previewAnswer = useMemo(() => (host.model ? previewAnswerWith(host.model.complete) : undefined), [host.model]);
  const smokeRun = useCallback(async (html: string, signal: AbortSignal): Promise<SmokeResult> =>
    host.smoke ? host.smoke(html, signal) : (await loadSmoke()).runSmokeInFrame(html, signal), [host]);
  // The last smoke run and the html it ran on: Publish runs a new one only when the app changed since.
  const smoked = useRef<{ html: string; result: SmokeResult } | null>(null);
  const smokeOnce = useCallback(async (html: string, signal: AbortSignal): Promise<SmokeResult> => {
    const last = smoked.current;
    if (last?.html === html) return last.result;
    const result = await smokeRun(html, signal);
    smoked.current = { html, result };
    return result;
  }, [smokeRun]);

  // Build together (Labs): what the session sees of its turn. Details go only while the app on screen is the session's app (or
  // it is still being made); with another app open the session is told idle, so nothing of that app leaves Builder.
  const screenFor = (html: string) => screenOf({ parts: partsOf(html) });
  const pushTogether = () => {
    const gate = tgGate.current;
    if (!gate) return;
    const r = tg.current;
    const d = currentDraft.current;
    const here = !r?.project || d?.projectId === r.project;
    const app = r?.project && d?.projectId === r.project ? d.name.trim() || d.app?.header.name || r.read?.plan?.name : r?.read?.plan?.name;
    gate.push(togetherState(r && { ...r, ...(app ? { app } : {}) }, here, Date.now()));
  };
  const endTogether = (r: TogetherRun | null | undefined, end: TogetherEnd) => {
    if (!r || r.end) return;
    r.end = end;
    r.waiting = false;
    keepTogether((k) => withEnd(k, r.turn, end));
    pushTogether();
  };
  /** Keeps a draft that is not the one on screen, and leaves the one on screen as the app Builder opens on next. */
  const keepElsewhere = async (d: Draft) => {
    await host.store.save(!d.name.trim() && d.app ? { ...d, name: d.app.header.name } : d);
    const stay = currentDraft.current;
    if (stay?.projectId) await keepNow(stay);
  };
  /** What Publish made of the app: its id, its version and what was sent. Only those are kept, whatever else changed meanwhile. */
  const keepPublished = async (d: Draft) => {
    const only = (now: Draft): Draft => keptAfter(now, d);
    const now = currentDraft.current;
    if (now && now.projectId === d.projectId) { update(only(now)); save(); return; }
    if (!d.projectId) return;
    try { await keepElsewhere(only(await host.store.project(d.projectId))); } catch { /* deleted meanwhile: nothing to keep it with */ }
  };
  /** A version is known to have gone out: Mini has it, or the person shared it or saved it as a file. */
  const keepOut = async (appId: string, version: string, to: SentTo) => {
    await catchUp.current();
    const now = currentDraft.current;
    if (now?.id === appId) {
      const next = markedOut(now, version, to);
      if (next !== now) { update(next); save(); }
      return;
    }
    const id = await host.store.projectOf(appId).catch(() => null);
    const d = id ? await host.store.project(id).catch(() => null) : null;
    const next = d && markedOut(d, version, to);
    if (next && next !== d) await keepElsewhere(next).catch(() => {});
  };
  const outNow = useRef(keepOut);
  outNow.current = keepOut;
  useEffect(() => host.onSent?.((appId, version, to) => { void outNow.current(appId, version, to); }), [host]);
  /** A published version on screen again (core/published.ts), as a step of its own. Nothing is sent. */
  const putBackVersion = async (version: string) => {
    const base = currentDraft.current;
    if (!base?.app || runCtl.current) return;
    try {
      const next = await putBack(base, version);
      if (next === base || currentDraft.current !== base) return;
      update(next); save();
      setProblem(undefined);
    } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
  };
  const ownReads = useMemo(() => {
    const reads = realLab && host.readApp ? realReads(draft, readCatalog(loadedActions)) : null;
    return reads && host.readApp ? { ...reads, read: host.readApp } : undefined;
  }, [realLab, draft.app, draft.fromTeam, loadedActions, host]);
  useEffect(() => {
    if (!atStart || !host.webData) return;
    let live = true;
    void webSaved().then((all) => { if (live) setWebAtStart(all); });
    return () => { live = false; };
  }, [atStart, host, webSaved]);
  const appIdeas = useMemo(() => (atStart ? ideasFrom(readCatalog(loadedActions), dayOf(new Date()), webAtStart) : []), [atStart, loadedActions, webAtStart]);
  // One turn of the html app engine (plan §1.12): send → runTurn → the smoke run → commit. Its result is dropped when the turn
  // was stopped or another one started meanwhile.
  // `from`: what an earlier turn of the same ask had when it was cut off (core/app/unfinished.ts); this one goes on from there.
  const runAsk = async (ask: string, base: Draft, ctl = new AbortController(), answered?: { question?: string }, from?: Unfinished) => {
    const model = host.model;
    if (!model) return;
    if (runCtl.current !== ctl) runCtl.current?.abort();
    runCtl.current = ctl;
    const live = () => runCtl.current === ctl;
    setRunning({ ask });
    setByTest(false);
    setUnsent(null);
    setStoppedFirst(undefined);
    setStoppedAt(undefined);
    setCutShortAt(undefined);
    setPlanAsk(null);
    outcome.current = null;
    declined.current = false;
    const ready = await Promise.all([loadEngine(), webSaved(), siteCalls(), recordSets(base.id)]).catch(() => null);
    if (!live()) return;
    if (!ready) {
      // A part of Builder did not load: Mini was updated or lost touch while Builder was open. Without this the line would go on for ever.
      if (tg.current?.ctl === ctl) endTogether(tg.current, "failed");
      outcome.current = "unsent";
      runCtl.current = null;
      setRunning(undefined);
      setUnsent({ ask, message: NOT_LOADED });
      return;
    }
    const [engine, web, calls, sharedSets] = ready;
    const catalog = readCatalog(loadedActions, base.id), changes = changeCatalog(loadedActions, base.id);
    // Make an app from this: what the app is made from goes along until its first version is there, also after a reload.
    const material = base.app ? undefined : (await origins.find(base.projectId))?.material;
    // Watch it work: a new turn starts with no places; the file the edits are read against is the version being changed.
    clearTimeout(watchDone.current);
    if (watchLab) showWatch([], "running");
    const watchSource = base.app?.html ?? "";
    let watchShown = "";
    let watchKept = false;
    // Build together (Labs): this turn is the one a Creative session sent when it runs under that turn's controller. A turn of
    // the person's own that takes over ends the session's turn, so the stage does not wait on it.
    const tgRun = tg.current?.ctl === ctl ? tg.current : null;
    if (!tgRun) endTogether(tg.current, "stopped");
    // A session's turn belongs to its group, which asks again itself: nothing of it waits here.
    const keeps = tgRun ? undefined : unfinished.begin(base, ask, { ...(answered?.question ? { answered: answered.question } : {}), ...(from ? { from } : {}) });
    // Until the change is made, or what there is of it can be gone on with, its words are kept as those in the box are: with Mini closed,
    // or another app opened, they are in the box again.
    const place = base.app && !tgRun ? base.projectId : undefined, said = splitPointed(ask).said.trim();
    const holdWords = () => { if (place && said && !keptWords.of(place)) keptWords.put(place, said); };
    const letGoWords = () => { if (place && said && keptWords.of(place)?.trim() === said) keptWords.put(place, ""); };
    holdWords();
    let tgEnd: TogetherEnd = "stopped";
    if (tgRun) {
      tgRun.fresh = !base.app;
      tgRun.screen = base.app ? screenFor(base.app.html) : undefined;
      if (base.projectId) {
        tgRun.project = base.projectId;
        const project = base.projectId;
        keepTogether((k) => withProject(k, tgRun.turn, project));
      }
      pushTogether();
    }
    // The person may be elsewhere by now: Mini says that the app is ready, or that Builder waits for them (core/awayNote.ts).
    const began = Date.now();
    let asked = false;
    const tellAway = (what: AwayWhat | null) => { const note = awayNote(what, host.away?.now() === true, Date.now() - began); if (note) host.away?.tell(note); };
    const beat = tgRun ? setInterval(() => keepTogether((k) => withBeat(k, tgRun.turn, Date.now())), BEAT_MS) : undefined;
    try {
      if (!live()) return;
      const result = await engine.runTurn({
        ...(watchLab || tgRun ? {
          onReply: (text: string, round: number) => {
            if (!live()) return;
            if (watchLab) {
              const next = claimsAfter(watchRef.current, round, text, watchSource);
              const key = JSON.stringify(forFrame(next));
              if (key === watchShown) watchRef.current = next;
              else { watchShown = key; showWatch(next, "running"); }
            }
            // Build together: the session's one line of what Builder is changing comes from the same reading, without the
            // overlay (and with what the person said to leave, when Watch it work is on).
            if (tgRun) { tgRun.claims = watchLab ? watchRef.current : claimsAfter(tgRun.claims ?? [], round, text, watchSource); pushTogether(); }
          },
        } : {}),
        ...(watchLab ? { leave: () => leftSearches(watchRef.current) } : {}),
        draft: base,
        ask,
        // The person's own lines for this app (App notes, Labs) and their team's rules for all of its apps go below the ask.
        ...(minded(base) ? { appNotes: minded(base) } : {}),
        ...(material ? { material } : {}),
        ...(!base.app && base.projectId && backgrounds.current.has(base.projectId) ? { background: backgrounds.current.get(base.projectId) } : {}),
        ...(!base.app ? { house: inTeamColour(styles.of(base), teamNow.current?.colour()?.hex) } : {}),
        model: model.complete,
        // Plan first: a new app is written from a full brief the model works out from the person's sentence.
        plan: true,
        // A name the person gave it before it was made is on its page too.
        named: !base.app && base.name.trim() !== "",
        // Mini draws the app's icon and pictures itself, and looks at them, while the app is written.
        draw: true,
        drawIcon: true,
        // One or two questions when the request says too little to build it well; never again once they are answered or skipped.
        // Never for a session's turn: the group is watching the stage, so Builder chooses.
        clarify: !answered && !tgRun,
        ...(answered?.question ? { answered: answered.question } : {}),
        // The finished app is read once against the plan's "done when" list.
        review: true,
        ...(from ? { resume: from } : {}),
        ...(keeps ? { onKeep: (work: KeptWork) => { if (live()) { keeps.onKeep(work); if (keepable(work)) letGoWords(); } } } : {}),
        onDone: (line) => { if (live()) setRunning((r) => r && { ...r, done: [...(r.done ?? []), line] }); },
        onPlan: (plan) => { if (live()) setRunning((r) => r && { ...r, plan }); },
        // Other people use the app, also when it was shared from the Builder of a teammate it is built with: what the change means for
        // them is said first. It waits only when some of what they put in would
        // go, and never in a session, where the group is watching the stage.
        ...(peopleUse(base) || usedThere.current ? { sayFirst: (said) => {
          if (!live()) return;
          setRunning((r) => r && { ...r, said });
          if (!said.goes || tgRun) return;
          return new Promise<boolean>((resolve) => {
            const settle = (ok: boolean) => {
              answer.current = null;
              ctl.signal.removeEventListener("abort", refuse);
              if (live()) setRunning((r) => r && { ...r, saidAsks: false });
              resolve(ok);
            };
            const refuse = () => settle(false);
            ctl.signal.addEventListener("abort", refuse, { once: true });
            answer.current = settle;
            setRunning((r) => r && { ...r, saidAsks: true });
            tellAway("asks");
          });
        } } : {}),
        onQuiet: (quiet) => { if (live()) setRunning((r) => r && { ...r, quiet }); },
        // Steps made for each build (Labs): what the writing reply says of its own steps, as it streams. A session's turn always
        // asks for them, so the stage has the steps; Builder's own stage shows them only with that lab on.
        ...(stepsLab || tgRun ? { steps: (read) => {
          if (!live()) return;
          if (stepsLab) setRunning((r) => r && { ...r, steps: read });
          if (tgRun) { tgRun.read = read; pushTogether(); }
        } } : {}),
        signal: ctl.signal,
        emit: (line) => {
          if (!live()) return;
          const step = stepOf(line);
          setRunning((r) => r && { ...r, progress: line, ...(step ? { step } : {}) });
          if (tgRun && step && step !== tgRun.step) { tgRun.step = step; pushTogether(); }
        },
        smoke: async (html, signal, aside) => {
          // The version before the change, run to compare with: nothing on screen is about it.
          if (aside) { const r = await smokeRun(html, signal); return { problems: r.problems, ...(r.ease ? { ease: r.ease } : {}) }; }
          // The smoke run is the "Try it out" step: the stage's checklist hears it here, where it really starts.
          if (live()) setRunning((r) => r && { ...r, step: "checking", ...(/^(Reading|Writing)/.test(r.progress ?? "") ? { progress: "Trying it out…" } : {}) });
          // Build together: the stage's sketch follows each version Builder tries.
          if (tgRun && live()) { tgRun.step = "checking"; tgRun.screen = screenFor(html); pushTogether(); }
          const r = await smokeRun(html, signal);
          smoked.current = { html, result: r };
          if (live()) setSample(r.sample);
          return { problems: r.problems, ...(r.seen ? { seen: r.seen } : {}), ...(r.ease ? { ease: r.ease } : {}), ...(r.tests ? { tests: r.tests } : {}) };
        },
        // Allow / Not now in the thread answer; a Stop counts as Not now, so the engine never waits on an answer that cannot come.
        approve: (added, asks) => new Promise<boolean>((resolve) => {
          const settle = (ok: boolean) => {
            answer.current = null;
            ctl.signal.removeEventListener("abort", refuse);
            if (tgRun && !tgRun.end) { tgRun.waiting = false; pushTogether(); }
            if (live()) setRunning((r) => r && { ask: r.ask, ...(r.said ? { said: r.said } : {}), ...(r.done ? { done: r.done } : {}), ...(r.progress ? { progress: r.progress } : {}), ...(r.step ? { step: r.step } : {}), ...(r.plan ? { plan: r.plan } : {}), ...(r.steps ? { steps: r.steps } : {}) });
            resolve(ok);
          };
          const refuse = () => settle(false);
          ctl.signal.addEventListener("abort", refuse, { once: true });
          answer.current = settle;
          if (tgRun) { tgRun.waiting = true; pushTogether(); }
          setRunning((r) => r && { ...r, approval: added, asks });
          tellAway("asks");
        }),
        // Cross-app data: the other apps' read-only actions on this Mini, and the same Allow / Not now before an app that
        // reads from them is kept.
        ...(catalog.length ? { actions: catalog } : {}),
        ...(changes.length ? { changes } : {}),
        // Website data the person saved, asked about the same way.
        ...(web.length ? { web } : {}),
        ...(calls.length ? { calls } : {}),
        ...(sharedSets.length ? { sharedSets } : {}),
        ...(host.webData ? { webRecipe: host.webData.describe } : {}),
        // Apps that add to your other apps (Labs): the models hear about `mini.send` only with the switch on.
        sends: sendsOn(labs()),
        shows: showsOn(labs()),
        mine: !tgRun,
        approveUses: (added) => new Promise<boolean>((resolve) => {
          const settle = (ok: boolean) => {
            answer.current = null;
            ctl.signal.removeEventListener("abort", refuse);
            if (tgRun && !tgRun.end) { tgRun.waiting = false; pushTogether(); }
            if (live()) setRunning((r) => r && { ask: r.ask, ...(r.said ? { said: r.said } : {}), ...(r.done ? { done: r.done } : {}), ...(r.progress ? { progress: r.progress } : {}), ...(r.step ? { step: r.step } : {}), ...(r.steps ? { steps: r.steps } : {}) });
            resolve(ok);
          };
          const refuse = () => settle(false);
          ctl.signal.addEventListener("abort", refuse, { once: true });
          answer.current = settle;
          if (tgRun) { tgRun.waiting = true; pushTogether(); }
          setRunning((r) => r && { ...r, uses: usesLine(added), usesWeb: added.some((u) => webIdOk(u.id)) });
          tellAway("asks");
        }),
        ...(modelStatus?.contextWindow ? { contextWindow: modelStatus.contextWindow } : {}),
      });
      if (!live()) return;
      keeps?.end();
      if (result.questions) {
        setPlanAsk({ ask, questions: result.questions, picks: [], ...(base.projectId ? { project: base.projectId } : {}) });
        outcome.current = "unsent";
        asked = true;
      } else if (result.committed) {
        letGoWords();
        if (material && base.projectId) origins.built(base.projectId);
        if (base.projectId) backgrounds.current.delete(base.projectId);
        // What was pointed at is done with: the pins come off and the places glow once the new version shows.
        const lit = pointedPaths(ask);
        if (lit.length > 0) {
          // With Show where it changed on, Builder's own walk lights the places, so they are not lit twice.
          if (!whereLab) setGlow((g) => ({ key: (g?.key ?? 0) + 1, paths: lit }));
          setPins((now) => now.filter((p) => p.said || !lit.includes(p.path)));
          if (!editMode) setPointing(false);
        }
        const next = afterTurn(base, result.draft, currentDraft.current);
        if (!next) {
          // Another app was opened meanwhile (outside Mini, where it cannot open in a view of its own): the change is kept with
          // the app it was made for, and nothing on screen moves.
          await keepElsewhere(result.draft);
          return;
        }
        const kept = next.app?.turns[next.app.head];
        const was = kept?.parent && kept.parent !== kept.sha ? next.app?.snapshots[kept.parent] : undefined;
        if (whereLab && kept && typeof was === "string") setTour((t) => ({ key: (t?.key ?? 0) + 1, before: was, sha: kept.sha }));
        // Watch it work: each place rings once on the new version with what really happened to it, then the dots settle. A
        // Leave it pressed too late to count shows as changed. With Show where it changed on, its walk does this instead.
        if (watchLab) {
          watchKept = true;
          const leftOut = new Set(result.leftOut ?? []);
          const told = watchRef.current.map((c) => (c.left && !leftOut.has(c.search) ? { ...c, left: false } : c));
          if (whereLab || !told.length) showWatch([], "running");
          else {
            showWatch(told.map((c) => ({ ...c, state: "written" as const })), "done");
            watchDone.current = setTimeout(() => showWatch([], "running"), 4000);
          }
        }
        const named = next.app?.header.name;
        update(!next.name.trim() && named ? { ...next, name: named } : next);
        setProblem(result.status === "failed" ? result.problems[0]?.message : undefined);
        if (result.cutShort) setCutShortAt(versionOf(next));
        outcome.current = result.status === "failed" ? "failed" : declined.current ? "declined" : "ok";
        if (tgRun) { tgRun.screen = next.app ? screenFor(next.app.html) : tgRun.screen; tgEnd = result.status === "failed" ? "failed" : "done"; }
      } else if (result.status === "failed") {
        setUnsent({ ask, message: failedWords(result.problems[0], Boolean(currentDraft.current?.app)) });
        holdWords();
        outcome.current = declined.current ? "declined" : "unsent";
        tgEnd = "failed";
      } else {
        outcome.current = declined.current ? "declined" : "unsent";
      }
    } catch (e) {
      if (!live()) return;
      outcome.current = "unsent";
      tgEnd = "failed";
      // The model may not be used: Builder says so at the top, and what there is waits until it may.
      const refused = e instanceof engine.ModelAccessError, message = noAnswerWords(e);
      if (refused) setModelStatus({ access: "denied", message: e.message });
      if (!keeps?.end("failed", refused ? undefined : message)) {
        if (!refused) setUnsent({ ask, message });
        holdWords();
      }
    } finally {
      clearInterval(beat);
      if (live()) {
        // A stop ends a session's turn in `stop`, where the controller is let go; here it ends as the turn came out.
        endTogether(tgRun, tgEnd);
        runCtl.current = null;
        setRunning(undefined);
        tellAway(awayWhat({ outcome: outcome.current, asked, first: !base.app }));
        // Anything but a kept change (a stop, Not now, a failure, a question) leaves the app as it was: the places fade.
        if (watchLab && !watchKept && watchRef.current.length) {
          showWatch(watchRef.current, "stopped");
          watchDone.current = setTimeout(() => showWatch([], "running"), 900);
        }
      }
    }
  };
  // An ask from Start makes a new project, so whatever was open stays as it was, saved first.
  const startApp = async (ask: string, ctl = new AbortController(), into?: string, madeFor?: Partial<ForProject>) => {
    if (runCtl.current !== ctl) runCtl.current?.abort();
    runCtl.current = ctl;
    const chat = `new-${Date.now()}`;
    setNewChat({ id: chat });
    setAtStart(false);
    setWorking(true);
    setRunning({ ask });
    setProblem(undefined);
    setSample(undefined);
    try {
      const base = currentDraft.current ?? draft;
      cancelPendingSave();
      if (stored.current !== base) await keepNow(base);
      const was = into ? await host.store.project(into).catch(() => null) : null, given = was ? givenBefore(was) : {};
      const empty = await host.store.create("", undefined, into);
      // The words stay with an agent's draft until it is built, so a build that came to nothing can be started again from Start.
      // A person's own words stay too, so a row with no app says what it was for (core/neverMade.ts).
      const fresh = { ...empty, ...given, style: styles.next(ask).id, wanted: ask, ...(was?.asked ? { asked: ask } : {}) };
      await host.store.save(fresh);
      if (keptWords.of(START_WORDS)?.trim() === ask) keptWords.put(START_WORDS, "");
      // Said as soon as the app is kept, not when it is built: by then the person may be in another project.
      if (madeFor && fresh.projectId) {
        host.keepInProject?.(rowOf(fresh.projectId), madeFor.id);
        const background = madeFor.about && projectBackground({ name: madeFor.name ?? "", about: madeFor.about });
        if (background) backgrounds.current.set(fresh.projectId, background);
      }
      // Trail (Labs): the new app keeps the path its words came by. Kept on this device; the app is made either way.
      const trail = pendingTrail.current;
      pendingTrail.current = null;
      if (trail?.length && trailLabNow.current && fresh.projectId) {
        const id = fresh.projectId;
        setTrailBook((b) => { const next = keepTrail(b, { key: id, trail }); void host.trails?.set(next).catch(() => {}); return next; });
      }
      const seed = pendingSeed.current;
      pendingSeed.current = null;
      if (seed && fresh.projectId) origins.keep(originOf(fresh.projectId, seed.seed, seed.app, seed.appName ?? "", Date.now()));
      // The team hears who makes what it asked for; the app is made either way.
      const asked = pendingAsked.current;
      pendingAsked.current = null;
      if (asked && fresh.projectId) void teamNow.current?.making(asked, fresh.projectId).catch(() => {});
      const sketch = pendingSketch.current;
      pendingSketch.current = null;
      if (sketch && trailLabNow.current && fresh.projectId) sketches.keep({ project: fresh.projectId, ...sketch });
      if (runCtl.current !== ctl) return;
      update(fresh);
      setNewChat({ id: chat, ...(fresh.projectId ? { project: fresh.projectId } : {}) });
      await runAsk(ask, fresh, ctl);
    } catch (e) {
      if (runCtl.current !== ctl) return;
      if (tg.current?.ctl === ctl) endTogether(tg.current, "failed");
      runCtl.current = null;
      setRunning(undefined);
      setUnsent({ ask, message: e instanceof Error ? e.message : String(e) });
    }
  };
  // The list of all ready-made apps over Start, opened from Mini's launcher or on a starter that was just kept.
  const [readyShelf, setReadyShelf] = useState<{ key: number; id?: string } | undefined>();
  const starters = useStarters(host.starters ?? null, theme, atStart, (id) => {
    openMore("start");
    setReadyShelf((s) => ({ key: (s?.key ?? 0) + 1, id }));
  }, host.teamStarters);
  // Start › Use this app: a ready-made app (core/ready) as a new app of the person's own, at version 1. No model takes part, so it is
  // there at once; its plan is kept with it, so a later change by asking knows what the app is.
  // `choices`: what the person made their own in the gallery (core/starterChoices.ts), on the page as it was tried there.
  const madeHere = (html: string) => (styles.of(null).fit ? withColour(styles.made(html), teamNow.current?.colour()?.hex) : styles.made(html));
  const useReady = async (id: string, choices?: StarterChoices) => {
    try {
      // Personal and team-shared starters keep the look they were kept with; built-in ready-made ones take that of the place and the team.
      const mine = starters.open(id), { plan, ...made } = await (mine ?? makeReady(id)), page = mine ? made : { ...made, html: madeHere(made.html) };
      const { starterOffers, withChoices } = await import("../core/starterChoices");
      const got = choices ? withChoices(page, choices) : page;
      if ("problem" in got) throw new Error(got.problem);
      const fromTeam = id.startsWith("team:");
      await openMade({ ...got, plan }, { ask: mine ? (fromTeam ? `Start from shared starter ${made.header.name}` : `Start from my starter ${made.header.name}`) : readyAsk(made.header.name), say: starterOffers(got).examples ? READY_SAY : READY_SAY_EMPTY, dressed: true });
    } catch (e) { setArrivalProblem(`This app could not be opened. ${e instanceof Error ? e.message : String(e)}`); }
  };
  /** Opens an app that Builder wrote by itself as a new app of the person's own. `rows`: what is kept beside it before it shows. */
  const openMade = async ({ html, header, plan }: { html: string; header: AppHeader; plan: string }, how: { ask: string; say: string; dressed?: true; rows?: HeldRows; from?: Arrival["seed"]; origin?: Omit<Origin, "project"> }) => {
    const base = currentDraft.current ?? draft;
    stop();
    cancelPendingSave();
    if (stored.current !== base) await keepNow(base);
    const name = readyName(header.name, (apps ?? []).map((a) => a.name));
    const app = await commit(undefined, { html: renameInPage(how.dressed ? html : madeHere(html), [header.name], name), header: { ...header, name }, ask: how.ask, say: how.say, status: "done", plan, mine: true });
    const fresh = withApp({ ...await host.store.create(name), name }, app);
    await host.store.save(fresh);
    if (how.rows && fresh.projectId) await keptRows.keep(fresh.projectId, how.rows);
    // No model wrote it, so nothing of what it came from is kept but its name and the way back.
    if (how.from && fresh.projectId) {
      const { material: _, ...from } = originOf(fresh.projectId, how.from.seed, how.from.app, how.from.appName ?? "", Date.now());
      origins.keep(from);
      setArrival(null);
    } else if (how.origin && fresh.projectId) {
      origins.keep({ ...how.origin, project: fresh.projectId });
      setArrival(null);
    }
    setArrivalProblem(undefined); setProblem(undefined); setUnsent(null); setPlanAsk(null); setNewChat(null); setSample(undefined);
    update(fresh);
    setAtStart(false);
    setWorking(true);
    setSide("app");
  };
  /** Start › Make the app, from a spreadsheet (core/fromSheet.ts). Its rows are kept beside the draft and are no part of the app. */
  const useSheet = async (plan: SheetPlan, rows: SheetRows, from?: Arrival["seed"]) => {
    const [{ appOf }, { ownApp }, { composeApp, planOf }, { holdRows, partsOf: inParts }] = await Promise.all([import("../core/fromSheet"), import("../core/ready/own"), import("../core/ready/compose"), import("../core/keptRows")]);
    const spec = ownApp(appOf({ ...plan, name: readyName(plan.name.trim(), (apps ?? []).map((a) => a.name)) }));
    const parts = inParts(rows) ?? [];
    const many = spec.tables[spec.main]?.many ?? "rows";
    const count = parts.reduce((n, x) => n + x.records.length, 0);
    await openMade({ ...composeApp(spec), plan: planOf(spec) }, {
      ask: from ? `Make an app from my ${KIND_WORD[from.seed.kind]} “${from.seed.title}”` : `Make an app from my spreadsheet: ${spec.name}`,
      say: count ? `Your app is ready, with your ${count.toLocaleString()} rows in it. They are not part of the app: they stay on this device, and go in when you add it to your Mini.` : "Your app is ready. Add your first one, or bring rows in once it is in your Mini.",
      ...(count ? { rows: holdRows(parts, spec.main, many, `sheet-${uniqueId()}`) } : {}),
      ...(from ? { from } : {}),
    });
  };
  /** Start › Your own list (core/ownList.ts). */
  const useOwnList = async (list: OwnApp) => {
    const [{ ownApp }, { composeApp, planOf }, { ownListAsk, OWN_LIST_SAY }] = await Promise.all([import("../core/ready/own"), import("../core/ready/compose"), import("../core/ownList")]);
    const spec = ownApp({ ...list, name: readyName(list.name, (apps ?? []).map((a) => a.name)) });
    await openMade({ ...composeApp(spec), plan: planOf(spec) }, { ask: ownListAsk(list), say: OWN_LIST_SAY });
  };
  const sendWithModel = async (ask: string) => {
    // What the app can do already needs no model (core/sampleAsk.ts). The person's own rows on the stage stay there.
    const page = (currentDraft.current ?? draft).app;
    const samples = page && !keptRows.sample ? sampleAsk(ask) : null;
    if (page && samples && tablesOf(page.html).length > 0) {
      setStageData(samples === "fill" ? "sample" : "empty");
      setUnsent(null);
      setAsked((now) => [...now, { q: ask, say: sampleSaid(samples), told: true, after: page.turns.length }]);
      return;
    }
    // With no model a change cannot be made. The words stay in the chat, with the way to a model beside them; the app is as it was.
    if (modelStatus?.access === "none" && host.model) {
      const now = await host.model.catalog().catch((): ModelStatus => ({ access: "none" }));
      setModelStatus(now);
      if (now.access === "none") { setUnsent({ ask, message: NEEDS_MODEL }); return; }
    }
    await ownCopy.ready();
    if (!holdAsk.current(ask)) send(ask);
  };
  /** In a copy of an app that others have too: keeps the ask back while there is something to know first. */
  const usedThere = useRef(false);
  const holdAsk = useRef<(ask: string) => boolean>(() => false);
  /** Goes on with what was cut off, where it stopped. */
  const goOn = async () => {
    const d = currentDraft.current;
    if (!cutOff || !d) return;
    if (modelStatus?.access === "none" && host.model) {
      const now = await host.model.catalog().catch((): ModelStatus => ({ access: "none" }));
      setModelStatus(now);
      if (now.access === "none") { connectModel?.(); return; }
    }
    void runAsk(cutOff.ask, d, undefined, cutOff.answered ? { question: cutOff.answered } : undefined, cutOff);
  };
  const send = (ask: string) => {
    // With a question waiting, what is sent is its answer.
    const now = currentDraft.current ?? draft;
    if (planAsk && !now.app && planAsk.project === now.projectId) answerFirst(planAsk.picks, ask);
    else void runAsk(ask, now);
  };
  /** The answers go with the first words, and no second question may come. With no answer at all Builder decides. */
  const answerFirst = (picks: readonly (string | undefined)[], typed = "") => {
    if (!planAsk) return;
    const answers = answerText(planAsk.questions, picks, typed);
    void runAsk(answers ? withAnswer(planAsk.ask, answers) : planAsk.ask, currentDraft.current ?? draft, undefined, answers ? { question: askedText(planAsk.questions) } : {});
  };
  /** A tapped answer. The one that leaves nothing open makes the app; until then another tap changes it. */
  const pickAnswer = (at: number, choice: string) => {
    if (!planAsk) return;
    const picks = planAsk.questions.map((_, i) => (i === at ? choice : planAsk.picks[i]));
    if (picks.every(Boolean)) answerFirst(picks);
    else setPlanAsk({ ...planAsk, picks });
  };
  // The chat's own sends carry what is pinned on the stage (Point at your app); a fix or a retry is sent as it was.
  // What was changed by hand and not kept yet is kept first, so the change is made on the app as it looks.
  const sendPointed = (ask: string) => {
    const now = withPointed(ask, pointLab ? pinsRef.current : []);
    // What was said about each part is in the change now: only their places stay, as when the words were in the box.
    if (pinsRef.current.some((p) => p.said)) { pinsRef.current = foldPointed(ask, pinsRef.current).pins; setPins(pinsRef.current); }
    if (heldByHand.current) void heldByHand.current.keep().then(() => sendWithModel(now)); else void sendWithModel(now);
  };
  /** What the team asks for, ready to send: comments on a part go in the list with their part, the others in the box. */
  const askComments = (list: readonly TeamComment[]) => {
    setSide("chat");
    if (list.length === 0) return;
    let next: readonly Pointed[] = pinsFor.current === currentDraft.current?.projectId ? pinsRef.current : [];
    const rest = list.filter((c) => {
      const part = c.part;
      if (!pointLab || !part || (listFull(next) && !next.some((p) => p.said && p.path === part.path))) return true;
      next = notePin(next, pinOfComment({ text: c.text, by: c.by, part }), c.text.replace(/\s+/g, " "), true);
      return false;
    });
    if (rest.length < list.length) { pinsFor.current = currentDraft.current?.projectId; pinsRef.current = [...next]; setPins(pinsRef.current); }
    if (rest.length > 0) fillBox(changeAsk(rest));
  };
  // What a vibe check found, put right: the look by code, as a step of its own, and the rest as one change. Once that is kept the
  // app is checked again, one time: what is still found then is the person's to press for.
  putRight.current = async (house, found) => {
    const base = currentDraft.current ?? draft;
    if (!base.app || runCtl.current) return;
    const fix = fixOf(base.app.html, house, found);
    if (fix.html !== base.app.html) {
      try {
        const app = await commit(base.app, { ...lookTurn(house), html: fix.html });
        if ((currentDraft.current ?? draft) !== base) return;
        setProblem(undefined);
        update(withApp(base, app));
      } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); return; }
    }
    if (!fix.ask) { styles.again(currentDraft.current ?? draft); return; }
    setSide("chat");
    await runAsk(fix.ask, currentDraft.current ?? draft);
    const now = currentDraft.current, made = now?.app?.turns[now.app.head];
    if (now && made?.ask === fix.ask && made.status === "done") styles.again(now);
  };
  // Line up changes (Labs): when a change is over and was kept, the first one in line starts by itself; anything else holds
  // the line until the person says Go on. Each lined-up change runs as its own turn, so each has its own Undo step.
  useEffect(() => {
    if (running || waits) return;
    const out = outcome.current;
    outcome.current = null;
    if (!lineLab || lined.length === 0 || lineHold) { setLifted(false); return; }
    if (out !== null && out !== "ok") { setLineHold(out); setLifted(false); return; }
    const [next, ...rest] = lined;
    if (!next || !(currentDraft.current ?? draft).app) return;
    setLined(rest);
    if (holdAsk.current(askOf(next))) { setLifted(false); return; }
    setLifted(true);
    send(askOf(next));
  }, [running, lined, lineHold, lineLab, waits]);
  // A line belongs to the app it was typed for: opening another app clears it. A new app made from Start keeps it, since the
  // changes were typed for that app while its first version was being made (a turn is in flight then).
  useEffect(() => { if (runCtl.current) return; setLined([]); setLineHold(undefined); }, [draft.projectId]);
  const lineUpChange = (said: string) => {
    if (lined.length >= MAX_LINED_UP) return;
    const pins = pointLab ? pinsRef.current : [];
    setLined((l) => lineUp(l, said, pins, `line-${++lineSeq.current}`));
    // What was pointed at goes with the change in line; the box is free for the next thing.
    if (pins.length > 0) { setPins([]); if (!editMode) setPointing(false); }
  };
  // Change the words: typed-over text is changed in the page itself and saved as its own step, with no model run. When the words
  // are not written once in the page (the script makes them, or they repeat), the model gets the change with the place clicked.
  // Quick style: a kept accent or typeface is written into the page's own style as one step, with no model run. When the page
  // keeps its colours or type some other way, the model gets the same change spelled out.
  const lookApp = async (look: Look) => {
    const base = currentDraft.current ?? draft;
    if (!base.app || runCtl.current) return;
    const got = applyLook(base.app.html, look);
    if (!("html" in got)) { send(lookModelAsk(look)); return; }
    try {
      const app = await commit(base.app, { html: got.html, ask: lookAsk(look), say: LOOK_SAY, status: "done", mine: true });
      if ((currentDraft.current ?? draft) !== base) return;
      setProblem(undefined);
      update(withApp(base, app));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  // Another style for the open app: its colours, size and headings change at once, as one step, and the ask that brings its words
  // and workings in line waits in the box.
  const restyleApp = async (house: HouseStyle) => {
    const base = currentDraft.current ?? draft;
    if (!base.app || runCtl.current) return;
    try {
      const app = await commit(base.app, { html: applyStyle(base.app.html, restyled(readStyle(base.app.html), house)), ask: `Use the style “${house.name}”`, say: `Changed the colours, size and headings to ${house.name}.`, status: "done", mine: true });
      if ((currentDraft.current ?? draft) !== base) return;
      setProblem(undefined);
      update(withApp(base, app));
      if (house.rules.length) { setSide("chat"); fillBox(inLineAsk(house)); }
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  // The colour that the team's apps have, for one made before it: one step, like another style.
  const useTeamColour = async () => {
    const base = currentDraft.current ?? draft, colour = teamNow.current?.colour()?.hex;
    if (!base.app || runCtl.current || !takesColour(base.app.html, colour)) return;
    try {
      const app = await commit(base.app, { html: withColour(base.app.html, colour), ask: "Use our team's colour", say: `Changed the colour to ${colourName(colour).toLowerCase()}, as in the team's other apps.`, status: "done", mine: true });
      if ((currentDraft.current ?? draft) !== base) return;
      setProblem(undefined);
      update(withApp(base, app));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  // Fields: what the app keeps, changed by hand in the page's own declaration (core/fieldsEdit.ts), as one step.
  const keepFields = async (html: string, ask: string) => {
    const base = currentDraft.current ?? draft;
    if (!base.app || runCtl.current || html === base.app.html) return;
    try {
      const app = await commit(base.app, { html, ask, say: FIELDS_SAY, status: "done" });
      if ((currentDraft.current ?? draft) !== base) return;
      setProblem(undefined);
      update(withApp(base, app));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  /** What is new in the ready-made app this one began as, as one step (core/ready/renew.ts). What it may use can change with it. */
  const renewNow = async ({ html, header }: Renewed, ready: string) => {
    const base = currentDraft.current ?? draft;
    if (!base.app || runCtl.current || base.app.html === html) return;
    try {
      const { renewAsk } = await import("../core/ready/renew");
      const app = await commit(base.app, { html, header, ask: renewAsk(ready), say: "Done. What people put in, and what you changed in it before, stays.", status: "done", mine: true });
      if ((currentDraft.current ?? draft) !== base) return;
      setProblem(undefined);
      update(withApp(base, app));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  // Click to edit: what was changed by hand on the stage (ui/HandPanel.tsx), as one step. `from`: the page it was changed on.
  const heldByHand = useRef<HandHeld | null>(null);
  const keepHand = async (from: string, html: string, ask: string, say: string): Promise<boolean> => {
    const base = currentDraft.current ?? draft;
    if (!base.app || runCtl.current || base.app.html !== from) return false;
    try {
      const app = await commit(base.app, { html, ask, say, status: "done", mine: true });
      if ((currentDraft.current ?? draft) !== base) return false;
      setProblem(undefined);
      update(withApp(base, app));
      return true;
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      return false;
    }
  };
  // Test and fix (ui/useTestFix.ts): a fix that was tried on a copy first, kept as a version; and one change by Builder for what a test
  // found. Each answers with the page that is on show after it, null when the app is as it was,
  // or false when the person stopped it.
  const keepTested = async (html: string, ask: string, say: string): Promise<string | null> => {
    const base = currentDraft.current ?? draft;
    if (!base.app || runCtl.current || html === base.app.html) return null;
    const app = await commit(base.app, { html, ask, say, status: "done" });
    if ((currentDraft.current ?? draft) !== base) return null;
    setProblem(undefined);
    setByTest(true);
    update(withApp(base, app));
    return app.html;
  };
  const askTested = async (ask: string): Promise<string | null | false> => {
    const base = currentDraft.current ?? draft;
    if (!base.app || runCtl.current) return null;
    const ctl = new AbortController();
    const stopped = new Promise<void>((done) => ctl.signal.addEventListener("abort", () => done(), { once: true }));
    const run = runAsk(ask, base, ctl);
    setByTest(true);
    await Promise.race([run, stopped]);
    if (ctl.signal.aborted) { setStoppedAt(undefined); return false; }
    const now = currentDraft.current;
    return now?.app && now.projectId === base.projectId && now.app.html !== base.app.html ? now.app.html : null;
  };
  const retextApp = async (r: Retext) => {
    const base = currentDraft.current ?? draft;
    if (!base.app || runCtl.current) return;
    const got = retext(base.app.html, r.before, r.after);
    if (!("html" in got)) { send(withPointed(retextAsk(r), [retextPointed(r)])); return; }
    try {
      const app = await commit(base.app, { html: testsRetold(got.html, r.before, r.after), ask: retextAsk(r), say: RETEXT_SAY, status: "done", mine: true });
      if ((currentDraft.current ?? draft) !== base) return;
      setProblem(undefined);
      // The part that was pressed to type over is selected too: its chip says what stands there now.
      setPins((now) => now.map((p) => (p.path === r.path ? { ...p, text: retextPointed({ ...r, before: r.after }).text, ...(p.words ? { words: r.after } : {}) } : p)));
      update(withApp(base, app));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  /** Words that a teammate suggests go into the page as they are, one after the other when several are pressed. False: the page has no
   *  such words any more, or a change is being made to it. */
  const wordsLast = useRef<Promise<unknown>>(Promise.resolve());
  const putWords = (w: TeamWords): Promise<boolean> => {
    const put = async () => {
      const base = currentDraft.current, html = base?.app && !runCtl.current ? reworded(base.app.html, w) : null;
      if (!base?.app || html === null) return false;
      const app = await commit(base.app, { html, ask: wordsAsk(w), say: RETEXT_SAY, status: "done" });
      if (currentDraft.current !== base || runCtl.current) return false;
      setProblem(undefined);
      update(withApp(base, app));
      return true;
    };
    const next = wordsLast.current.then(put, put);
    wordsLast.current = next;
    return next;
  };
  const stop = () => {
    const ctl = runCtl.current;
    runCtl.current = null;
    ctl?.abort();
    if (ctl) { outcome.current = "stopped"; unfinished.end("stopped"); }
    if (ctl && !currentDraft.current?.app) setStoppedFirst(currentDraft.current?.projectId);
    if (ctl) setStoppedAt(versionOf(currentDraft.current));
    setRunning(undefined);
    // Build together: a stop of the session's turn, from Builder's own Stop or from the stage, tells the session.
    if (ctl && tg.current?.ctl === ctl) endTogether(tg.current, "stopped");
  };
  const moveTurn = (dir: "undo" | "redo") => {
    const d = currentDraft.current;
    if (!d?.app) return;
    // On the stage by hand and not a version yet: the last of those changes goes first.
    if (dir === "undo" && heldByHand.current?.undo()) return;
    update(movedTo(d, (dir === "undo" ? undo : redo)(d.app)));
    setProblem(undefined);
  };
  const undoTurn = () => moveTurn("undo");
  /** Back to turn `i`'s version (Go back to this version): the later turns stay, undone, and Redo brings them back. */
  const goToTurn = (i: number) => {
    const d = currentDraft.current;
    if (!d?.app || running || !canGoTo(d.app, i)) return;
    update(movedTo(d, goTo(d.app, i)));
    setProblem(undefined);
    setChangesAt(null);
  };
  // Ask without changing (Labs): one question about the app as it is on show. A new app, or a new question, stops the last one.
  const askedFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (askedFor.current === draft.projectId) return;
    askedFor.current = draft.projectId;
    askCtl.current?.abort();
    setAsked([]); setAnswering(undefined); setAskProblem(undefined);
  }, [draft.projectId]);
  useEffect(() => () => askCtl.current?.abort(), []);
  const askQuestion = async (q: string) => {
    const d = currentDraft.current;
    const model = host.model;
    if (!d?.app || !model) return;
    askCtl.current?.abort();
    const ctl = new AbortController();
    askCtl.current = ctl;
    setAskProblem(undefined);
    setAnswering({ q, soFar: "" });
    try {
      const a = await askAbout(model.complete, d.app.html, q, {
        signal: ctl.signal, asked,
        ...(minded(d) ? { notes: minded(d) } : {}),
        onText: (soFar) => { if (askCtl.current === ctl) setAnswering({ q, soFar }); },
      });
      if (askCtl.current !== ctl) return;
      setAsked((now) => [...now, { ...a, after: d.app?.turns.length ?? 0 }]);
    } catch (e) {
      if (askCtl.current !== ctl || ctl.signal.aborted) return;
      setAskProblem(`That question got no answer: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (askCtl.current === ctl) { askCtl.current = null; setAnswering(undefined); }
    }
  };
  const stopAsking = () => { askCtl.current?.abort(); askCtl.current = null; setAnswering(undefined); };
  /** Versions in pictures (Labs): back to an earlier version, or forward to an undone one. */
  const versionTo = (i: number) => {
    const d = currentDraft.current;
    if (!d?.app || running) return;
    if (canGoForwardTo(d.app, i)) { update(movedTo(d, goForwardTo(d.app, i))); setProblem(undefined); setChangesAt(null); return; }
    goToTurn(i);
  };
  /**
   * Try another way (Labs): copy the open app from turn `at` into a new project and open it, then send `ask` there when one was
   * given. What was open is saved first and not changed. The copy keeps the turns up to `at`, so its own Undo still works.
   */
  /** Answers true once the copy is made and open. */
  const makeAnother = async (at: number, ask: string, direction?: Direction): Promise<true | undefined> => {
    const from = currentDraft.current;
    setAnotherAt(null);
    setChangesAt(null);
    if (!from?.app || running || !canBranch(from.app, at)) return;
    const seq = ++switchSeq.current;
    try {
      cancelPendingSave();
      await keepNow(from);
      const fresh = await host.store.create("", from.blueprint);
      const copy = anotherDraft(from, fresh, at, direction);
      if (!copy || switchSeq.current !== seq) return;
      await host.store.save(copy);
      if (switchSeq.current !== seq) return;
      update(copy);
      setProblem(undefined);
      setUnsent(null);
      setPins([]);
      setSendNote(null);
      if (ask) void runAsk(ask, copy);
      return true;
    } catch {
      if (switchSeq.current === seq) setSendNote("Builder couldn't make the copy, so nothing changed. Try again in a moment.");
    }
  };
  // The header's Undo and Redo are off while a turn runs and at the ends of the history; the shortcuts follow them.
  const turnUndoable = !running && Boolean(draft.app && canUndo(draft.app));
  const turnRedoable = !running && Boolean(draft.app && canRedo(draft.app));
  const versionHistory = useVersionHistory({ draft, now: () => currentDraft.current, keep: (d) => { update(d); save(); setProblem(undefined); }, busy: running !== undefined, theme, sample: keptRows.few ?? sample });
  const tourEditor = useTourEditor({ draft, now: () => currentDraft.current, keep: (d) => { update(d); save(); }, theme, sample: keptRows.few ?? sample });
  useShortcuts(working && !atStart && !teamKey, {
    save,
    undo: () => { if (turnUndoable) moveTurn("undo"); },
    redo: () => { if (turnRedoable) moveTurn("redo"); },
    focus: () => { document.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea")?.focus(); },
    help: () => setKeysOpen(true),
    history: versionHistory.show,
  });
  // A More row leaves the working screen for the studio at that pane; "Back to chat" returns. Keyboard shortcuts stays here.
  // Move or copy to another workspace: the app as it is now goes to Mini's own window, which asks where.
  const carryApp = async (of: Draft | string) => {
    try {
      // What is not saved yet is saved first: the window may bring this very app to a version from the other workspace.
      const open = currentDraft.current;
      if (open && saveTimer.current !== null) { cancelPendingSave(); await keepNow(open); }
      await catchUp.current();
      const d = typeof of === "string" ? await host.store.project(of) : currentDraft.current ?? of;
      const { parcelOf } = await import("../core/carry");
      const team = teamNow.current, key = team && d.projectId ? team.keyOf(d.projectId) : null;
      const parcel = await parcelOf(d, Boolean(team && key && team.list().some((a) => a.key === key)), Boolean(runCtl.current && d.projectId === currentDraft.current?.projectId));
      if (!parcel) throw new Error("There is no app to copy yet.");
      host.carry?.(parcel);
    } catch (e) { setAppsNotice(e instanceof Error ? e.message : "The app could not be read. Try again."); }
  };
  // It is in the other workspace now. The open one closes, as a deleted one does, so that nothing saves it here again.
  const movedAway = useRef(async (_id: string) => {});
  movedAway.current = async (id) => {
    if (currentDraft.current?.projectId !== id) return;
    stop(); cancelPendingSave();
    update(await host.store.load(DEFAULT_BLUEPRINT));
    edited.current = false; setUnsent(null); toStart(); refreshApps();
  };
  const openMore = (to: MoreTarget) => {
    if (to === "keys") { setKeysOpen(true); return; }
    if (to === "about") { setAboutOpen(true); return; }
    if (to === "history") { versionHistory.show(); return; }
    if (to === "team") { setTeamDialog(currentDraft.current?.projectId ?? null); return; }
    if (to === "origin") { if (madeFrom) openOrigin(madeFrom)?.(); return; }
    if (to === "send") return;
    if (to === "starter") { if (currentDraft.current) starters.keep(currentDraft.current); return; }
    if (to === "carry") { if (currentDraft.current) void carryApp(currentDraft.current); return; }
    // A build goes on where it is: a new app starts in another view of Builder.
    if (to === "start" && runCtl.current && host.another) { host.another({ start: true }); return; }
    setWorking(false);
    if (to === "start") setAtStart(true);
    else setPane(to);
  };

  // Start's "Your apps": every kept project, newest first, with the open app among them (Start puts it first). An open draft with
  // no app of its own yet is left out: Start offers it as Continue. Old blueprint drafts (the studio's own,
  // listed as legacy:<blueprint>) stay in the studio's lists.
  const building = Boolean(running);
  const refreshApps = useCallback(() => {
    // The open draft has no card while its first version is being made, or when it is a setup: Continue goes back to it.
    const now = currentDraft.current, open = now?.app || (now?.wanted && !runCtl.current) ? undefined : now?.projectId;
    host.store.projects().then(
      (list) => setApps(list.filter((a) => !a.id.startsWith("legacy:") && a.id !== open).sort((a, b) => b.updatedAt - a.updatedAt)),
      () => setApps([]),
    );
  }, [host.store]);
  useEffect(() => { if (atStart) refreshApps(); }, [atStart, refreshApps, building]);
  const away = useMovedApps(host.rows?.kv, apps, refreshApps);
  // Storage failed: Start and the working screen say so, since what was made since is only in this window.
  const storageNote = storage.error !== null
    ? <StorageNote error={storage.error} unsaved={storage.unsaved} onRetry={async () => { await host.store.retry(); if (atStart) refreshApps(); }} />
    : null;
  // Each app on Start shows its own icon, and with App pictures (Labs) its first screen, drawn small in a sealed frame.
  // Both come from the kept app, which is read again only when it has changed since (the list's `updatedAt`).
  const [marks, setMarks] = useState<Record<string, AppMark>>({});
  const [pictures, setPictures] = useState<Record<string, AppPicture>>({});
  // The id each kept app is installed under, and which of them this Mini has: Start says so and offers to open them.
  const [appIds, setAppIds] = useState<Record<string, string>>({});
  const [installedIds, setInstalledIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!atStart || !host.installed) return;
    let live = true;
    host.installed().then((rows) => { if (live) setInstalledIds(new Set(rows.map((r) => r.id))); }, () => {});
    return () => { live = false; };
  }, [atStart, host.installed]);
  const readAt = useRef(new Map<string, string>());
  useEffect(() => {
    if (!atStart || !apps?.length) return;
    const stamp = (a: ProjectInfo, i: number) => `${a.updatedAt}${picturesLab && i < MAX_PICTURES ? " picture" : ""}`;
    const want = apps.slice(0, MAX_MARKS).map((a, i) => ({ a, at: stamp(a, i) })).filter(({ a, at }) => readAt.current.get(a.id) !== at);
    if (!want.length) return;
    let live = true;
    void Promise.all(want.map(async ({ a, at }) => {
      try {
        const kept = await host.store.project(a.id);
        const { app, id } = kept;
        return { a, at, id, mark: app ? markOf(kept) : undefined, pic: at.endsWith(" picture") ? pictureOf(app?.html) : undefined };
      } catch { return { a, at, id: undefined, mark: undefined, pic: undefined }; }
    })).then((got) => {
      if (!live) return;
      for (const { a, at } of got) readAt.current.set(a.id, at);
      const put = <T,>(of: (g: (typeof got)[number]) => T | undefined) => (now: Record<string, T>) => {
        const next = { ...now };
        for (const g of got) {
          const v = of(g);
          if (v) next[g.a.id] = v;
          else delete next[g.a.id];
        }
        return next;
      };
      setMarks(put((g) => g.mark));
      setAppIds(put((g) => g.id));
      setPictures(put((g) => g.pic));
      // Apps kept before the list noted icons: note theirs once, so the sidebar's rows have them too.
      const lacking = got.filter((g) => g.mark && !g.a.mark);
      if (lacking.length) void host.store.noteMarks(Object.fromEntries(lacking.map((g) => [g.a.id, g.mark as AppMark]))).then(refreshApps, () => {});
    });
    return () => { live = false; };
  }, [picturesLab, atStart, apps, host.store, refreshApps]);
  const openApp = async (id: string) => {
    // What was changed by hand on the stage and is not a version yet belongs to the app that is leaving.
    await heldByHand.current?.keep();
    const seq = ++switchSeq.current;
    setAppsNotice(undefined);
    try {
      const leaving = currentDraft.current;
      cancelPendingSave();
      if (leaving && stored.current !== leaving && hasRecentWork(leaving)) await keepNow(leaving);
      const next = await host.store.project(id);
      // Cut off while it was made: it opens where it stopped, with Go on, and not with its words on Start.
      const kept = host.model && !next.app && !next.visual ? await unfinished.look(next) : null, cut = kept !== "elsewhere" && kept;
      if (switchSeq.current !== seq) return;
      stored.current = next;
      // A change that did not go through, or waits in the box: its words are there again.
      const waits = next.app && next.projectId && !runCtl.current ? keptWords.of(next.projectId) : undefined;
      if (waits && next.projectId && !typed.current.get(next.projectId)) typed.current.set(next.projectId, waits);
      setNewChat((c) => (c?.project ? c : null));
      update(next);
      setProblem(undefined);
      setUnsent(null);
      setSample(undefined);
      setStageData("empty");
      setAtStart(false);
      const asked = host.model && !cut ? askedArrival(next) ?? wantedArrival(next) : null;
      if (!asked) setArrival((a) => (a?.from === "agent" ? null : a));
      if (next.app || cut) setWorking(true);
      else {
        if (asked) { setArrival(asked); setArrivalProblem(undefined); }
        setWorking(false);
        setPane(next.visual ? "visual" : "compose");
        if (asked) setAtStart(true);
      }
    } catch (e) {
      if (switchSeq.current === seq) setAppsNotice(e instanceof Error ? e.message : "This app could not be opened.");
    }
  };
  const toStart = () => { setWorking(false); setAtStart(true); };
  // Show an app to the team while it is still being made (docs/design/builder-team-apps.md).
  const openTeamOwn = async (is: (projectId: string) => boolean): Promise<boolean> => {
    const mine = (await host.store.projects().catch(() => [])).find((a) => is(a.id));
    if (!mine) return false;
    if (currentDraft.current?.projectId !== mine.id || !working) await openApp(mine.id);
    setTeamDialog(mine.id);
    return true;
  };
  const teamUi = useTeamApps(host, working && draft.app ? draft.projectId : undefined, teamKey, setTeamKey, openTeamOwn, teamLook);
  const { team } = teamUi;
  teamNow.current = team;
  const origin = team && !draft.visual ? suggestTo(draft, team.list()) : undefined;
  // A copy, and the version of the maker's app that it has everything of; `originNewer` when the maker shows another by now. Once
  // the maker used what the copy suggested, it can be ahead of what the team has: then there is nothing to bring into it.
  const originBase = origin && baseOf(draft, teamUi.card), originBehind = Boolean(origin && aheadOf(draft, origin, teamUi.card)), originNewer = Boolean(origin && !originBehind && originBase?.version !== origin.version && draft.app?.turns[draft.app.head]?.sha !== origin.version);
  // What the person said they would do about that app, in a copy of it.
  const doing = origin && team ? team.comments(origin.key).filter((c) => c.work?.mine) : [];
  const showToTeam = async (question: string, suggest: boolean, changed: string, answered: string[], beside?: number): Promise<string | undefined> => {
    const d = currentDraft.current;
    if (!team || !d?.app || !d.projectId) throw new Error("There is no app to show yet.");
    const { header, html, head } = d.app, of = suggest ? baseOf(d, teamUi.card) : undefined;
    const second = beside === undefined ? undefined : beside > head ? goForwardTo(d.app, beside) : goTo(d.app, beside), other = second && second.head === beside ? { number: numberAt(d.app, beside), page: { header: second.header, html: second.html } } : undefined;
    await team.show({ ...(of ? { of } : {}), projectId: d.projectId, name: header.name || d.name, about: header.description || d.description, number: versionNow(d.app), mark: markOf(d), question, ...(changed && !suggest ? { changed } : {}), ...(other ? { other } : {}), page: { header, html } });
    const has = suggest && answered.length ? team.list().find((a) => a.key === team.keyOf(d.projectId ?? "")) : undefined;
    if (has) try { await team.madeWork(doing.filter((c) => answered.includes(c.id)), has); } catch { return "Your version is suggested, but which comments it answers did not go along. Say it in a reply."; }
    // A version that the maker used and undid since is one to try and use again: what the team has now is without it.
    if (!suggest) for (const a of team.suggested(team.keyOf(d.projectId))) if (a.used && takenOut(d.app, a.used)) void team.dropUsed(a).catch(() => { /* said as before, until the next version is shown */ });
    // Said once the team has the version, so nobody reads of one that did not go. The version is there, whatever happens to these.
    if (!suggest) try { for (const id of answered) await team.setDone(id, true, versionNow(d.app)); } catch { return `Version ${versionNow(d.app)} is shown, but not every comment it answers could be marked as done. Mark them below.`; }
    return undefined;
  };
  const copyTeamApp = async (from: TeamApp, page: TeamPage, carry?: { records?: string }) => {
    if (runCtl.current) throw new Error("Builder is still making a change to your own app. Make the copy when that is done.");
    const [{ teamCopy }, kept] = await Promise.all([import("../core/teamCopy"), host.store.projects()]);
    // What is carried on with keeps its name, since the team finds it in the place of the one before.
    const taken = !carry && kept.map((a) => a.name.trim().toLowerCase()).includes(from.name.toLowerCase());
    const fresh = await host.store.create(taken ? duplicateName(from.name, kept.map((a) => a.name)) : from.name);
    if (!fresh.projectId) throw new Error("Builder couldn't make the copy. Try again in a moment.");
    // An app that is handed over goes to one person: nothing stays behind here for someone who was not the first.
    if (carry) try { await team?.takeHand(from.key, fresh.projectId); } catch (e) { await host.store.remove(fresh.projectId).catch(() => {}); throw e; }
    await host.store.save(await teamCopy(fresh, from, page, carry));
    setTeamKey(null);
    await openApp(fresh.projectId);
  };
  /** In the maker's place: what the team still wants from it waits in the box, to read before it is sent. */
  const carryTeamApp = async (from: TeamApp, page: TeamPage) => {
    const records = team?.hand(from.key)?.records, open = openComments(team?.comments(from.key) ?? []);
    await copyTeamApp(from, page, records ? { records } : {});
    if (open.length) askComments(open);
  };
  /** What a comment on a teammate's app asks for, in the person's own copy: the one that is open, the newest that they have, or a new one. */
  const doComment = async (from: TeamApp, page: TeamPage, c: TeamComment) => {
    if (runCtl.current) throw new Error("Builder is still making a change to your own app. Do this when that is done.");
    const first = !c.work?.mine;
    await team?.takeWork(c);
    try {
      let copy = currentDraft.current?.fromTeam?.app === from.key ? currentDraft.current.projectId : undefined;
      if (!copy) for (const a of [...await host.store.projects()].sort((x, y) => y.updatedAt - x.updatedAt).slice(0, COPIES_LOOKED_AT)) {
        const kept = await host.store.project(a.id).catch(() => undefined);
        if (kept?.app && kept.fromTeam?.app === from.key) { copy = a.id; break; }
      }
      if (copy) {
        if (currentDraft.current?.projectId !== copy || !working) await openApp(copy);
        setTeamKey(null);
      } else await copyTeamApp(from, page);
    } catch (e) { if (first) await team?.leaveWork(c.id).catch(() => {}); throw e; }
    const asked = currentDraft.current?.app;
    // Gone on with: what was asked for already is not asked for twice.
    if (first && c.words && await putWords(c.words)) { setSide("chat"); return; }
    if (first || !askedSince(asked, { number: 1, version: "" }, [c]).size) askComments([c]);
  };
  /** A comment on the person's own app goes into the box, as a change to ask for. */
  const changeTeam = (c: TeamComment) => { setTeamKey(null); setTeamDialog(null); askComments([c]); };
  /** What it suggests to say goes straight in. Where that isn't in the page as it was, it is a change like any other. */
  const wordsIn = async (c: TeamComment) => {
    if (runCtl.current) throw new Error("Builder is still making a change to this app. Do this when that is done.");
    if (!c.words || !(await putWords(c.words))) changeTeam(c);
  };
  /** The comments whose words the app has, since the version that the team knows. */
  const worded = teamUi.card ? askedSince(draft.app, teamUi.card, teamUi.comments.filter((c) => c.words && !c.done)) : undefined;
  const handOver = async (note: string) => {
    const d = currentDraft.current, key = teamUi.card?.key;
    if (key && d?.app) await team?.offerHand(key, note, teamKeyFor(d, (await import("../core/app/surfaces")).surfacesOf(d.app.html)));
  };
  const ownOf = async (key: string) => (await host.store.projects()).find((a) => team?.keyOf(a.id) === key);
  /** The version that the person's own app is at, for one that a teammate suggests a version for; and that app with what the teammate
   *  changed, where the person went on after the version that the teammate started from. */
  const ownVersion = async (key: string, theirs?: { since: string; page: TeamPage }): Promise<OwnVersion | null> => {
    // The app itself where the person makes it, or the copy of it that is open.
    const open = currentDraft.current, mine = await ownOf(key), copy = !mine && open?.fromTeam?.app === key ? open : undefined;
    if (!mine && !copy) return null;
    const d = copy ?? (open?.projectId === mine?.id && open ? open : await host.store.project(mine?.id ?? ""));
    const version = d.app?.turns[d.app.head]?.sha;
    if (!version || !d.app) return null;
    const now = { version, page: { header: d.app.header, html: d.app.html } };
    return theirs && version !== theirs.since ? { ...now, both: (await import("../core/teamMerge")).together(d.app, theirs.since, theirs.page, keptPage(d, theirs.since)) } : now;
  };
  /** The maker's newer version, into the copy that is open. */
  const takeNewer = async (from: TeamApp, page: TeamPage, both: boolean) => {
    if (runCtl.current) throw new Error("Builder is still making a change to your copy. Use this version when that is done.");
    const base = currentDraft.current, since = base && baseOf(base, teamUi.card)?.version;
    if (!base?.app || base.fromTeam?.app !== from.key || !since) throw new Error("Open your copy again, then use this version.");
    const put = both ? (await import("../core/teamMerge")).together(base.app, since, page, keptPage(base, since)) : { page };
    if (typeof put === "string") throw new Error("Your copy was changed just now. Open this version again.");
    const next = await withNewer(base, from, page, put.page, both);
    if (currentDraft.current !== base || runCtl.current) throw new Error("Your copy was changed just now. Try again.");
    setProblem(undefined);
    update(next);
    setTeamKey(null);
  };
  const takeSuggested = async (from: TeamApp, page: TeamPage, both: boolean) => {
    if (runCtl.current) throw new Error("Builder is still making a change to your app. Use this version when that is done.");
    const mine = from.of && await ownOf(from.of.app);
    if (!team || !mine) throw new Error("This app isn't on this device. Open Builder where you make it.");
    if (currentDraft.current?.projectId !== mine.id || !working) await openApp(mine.id);
    const base = currentDraft.current;
    if (base?.projectId !== mine.id || !base.app) throw new Error("Builder couldn't open your app. Try again in a moment.");
    // Put together again from the app as it is now, which may have gone on in another window.
    const put = both && from.of ? (await import("../core/teamMerge")).together(base.app, from.of.version, page) : { page };
    if (typeof put === "string") throw new Error("Your app was changed just now. Open the suggested version again.");
    const next = await withSuggested(base, from, put.page, both);
    if (currentDraft.current !== base || runCtl.current) throw new Error("Your app was changed just now. Try again.");
    setProblem(undefined);
    update(next);
    setTeamKey(null);
    // The app has it, whether or not its maker's thanks arrives.
    void team.setUsed(from, (next.app?.head ?? 0) + 1, both).catch(() => {});
  };
  // One app that several people build: what the others added or made, and this person's own, between their app and the one they all have.
  const teamBuild = useTeamBuild({ team, ...(working && draft.app ? { draft } : {}), now: () => ({ draft: currentDraft.current, busy: Boolean(runCtl.current) }), ...(running && working ? { asking: running.ask } : {}), used: peopleUse(draft), update: (d) => { setProblem(undefined); update(d); }, store: host.store });
  // Before a change takes this app away from the one that the others have, that is said (core/ownCopy.ts).
  const copied = origin && originBase && !originBehind && team ? { app: origin, base: originBase.number, newer: originNewer, suggested: team.suggested(origin.key) } : undefined;
  const built = teamBuild.standing && teamBuild.build && !teamBuild.ended && !teamBuild.build.offline() ? { standing: teamBuild.standing, changes: teamBuild.changes, here: teamBuild.here, canAdd: teamBuild.build.canWrite() } : undefined;
  const ownCopy = useOwnCopy({
    draft, ...(!working || !draft.app ? {} : built ? { around: { built } } : copied ? { around: { copy: copied } } : {}),
    held: heldAsk, setHeld: setHeldAsk, busy: Boolean(running), send: (ask) => send(ask), toBox: (words) => fillBox(words), onLeft: () => { if (lined.length) setLineHold("stopped"); },
    see: (at) => { if ("app" in at) setTeamKey(at.app); else teamBuild.onLook({ kind: "change", owner: at.owner }); },
    bringIn: async () => {
      if (!origin || built) return teamBuild.bringIn();
      const mine = currentDraft.current, page = await team?.page(origin), since = mine && baseOf(mine, teamUi.card)?.version;
      if (!mine?.app || !page || !since) throw new Error("Open your copy again, then try once more.");
      const put = (await import("../core/teamMerge")).together(mine.app, since, page, keptPage(mine, since));
      // Both changed the same part: the person looks at the two, and chooses there.
      if (typeof put === "string") { setTeamKey(origin.key); return false; }
      // With nothing of the person's own in it, it is the teammate's version as it is.
      await takeNewer(origin, page, put.page.html !== page.html);
      return true;
    },
  });
  holdAsk.current = ownCopy.hold;
  usedThere.current = Boolean(built && teamBuild.used);
  const buildMaker = built && team?.list().find((a) => a.key === draft.build?.app && !a.mine)?.by;
  const [builders, setBuilders] = useState(false);
  const buildMod = useLazy(loadBuildTogether, teamBuild.on);
  /** Opens this person's own of an app that is built together, or makes it. */
  const buildWith = async (app: TeamApp) => { const id = await teamBuild.join(app); setTeamKey(null); if (currentDraft.current?.projectId !== id || !working) await openApp(id); };
  // Nothing that was open for one workspace or project stays open for another.
  const hadTeam = useRef(false);
  useEffect(() => {
    if (team) { hadTeam.current = true; return; }
    setTeamDialog(null); setBuilders(false);
    // The change being written for a teammate's app is for the team that has the app, not for the next one.
    if (hadTeam.current) setOthers(null);
    hadTeam.current = false;
  }, [team]);
  // From a suggested version the way back is the app it is for, unless that is the person's own.
  const teamFrom = teamKey ? team?.list().find((a) => a.key === teamKey)?.of?.app : undefined;
  const teamParent = teamFrom ? team?.list().find((a) => a.key === teamFrom && !a.mine) : undefined;
  const teamOpen = teamDialog !== null && teamDialog === draft.projectId && working && !teamKey;
  useEffect(() => { if (teamOpen && teamUi.card) teamUi.read(teamUi.card.key); }, [teamOpen, teamUi.card?.key, teamUi.comments.length, teamUi.answers.at(-1)?.at, teamUi.suggested[0]?.at, teamUi.card?.used?.at, teamUi.picks.map((p) => p.at).join(), teamUi.hand?.next?.at]);
  // A teammate's app is seen while it is on screen, with whatever is said there meanwhile.
  useEffect(() => { if (teamKey && team) teamUi.read(teamKey); });
  const teamShelfMod = useLazy(loadTeamShelf, atStart && Boolean(team?.list().length));
  // Asked for by the team: once there is something, or someone may ask.
  const teamAsksMod = useLazy(loadTeamAsks, atStart && Boolean(team && (team.canWrite() || team.asks().length)));
  const teamRules = team?.rules() ?? [], teamCalls = team?.calls() ?? [];
  // Nothing about rules while nobody there has shown an app.
  const rulesHere = atStart && Boolean(teamRules.length || teamCalls.length || team?.colour() || (team?.canWrite() && team.list().length));
  const teamRulesMod = useLazy(loadTeamRules, rulesOpen || rulesHere);
  const openShown = (a: TeamApp) => {
    if (!a.mine) { setTeamKey(a.key); return; }
    void openTeamOwn((id) => team?.keyOf(id) === a.key).then((here) => { if (!here) setTeamKey(a.key); });
  };
  // Mini's page of the apps this team made sends people here for one in the making. It waits until the team's apps are open.
  const [teamAsked, setTeamAsked] = useState<string | null>(null);
  useEffect(() => {
    if (!teamAsked || !team) return;
    setTeamAsked(null);
    void openTeamOwn((id) => team.keyOf(id) === teamAsked).then((here) => { if (!here) setTeamKey(teamAsked); });
  }, [teamAsked, team]);
  const makeAsked = (a: TeamAsk) => {
    setArrivalProblem(undefined);
    setArrival({ id: `team-${a.id}`, from: "team", title: a.by, prefill: a.text, asked: a.id });
  };
  /** A change that a teammate suggests to an app that the person keeps: that app opens, with the words in its box. */
  const changeAsked = async (a: TeamAsk) => {
    const id = a.about && await host.store.projectOf(a.about.app).catch(() => null);
    if (!id) { setAppsNotice("That app isn't on this device. Open Builder where you make it."); return; }
    if (currentDraft.current?.projectId !== id || !working) {
      if (runCtl.current) { setAppsNotice("Builder is still making a change to another app. Do this when that is done."); return; }
      await openApp(id);
    }
    if (currentDraft.current?.projectId !== id) return;
    setIdeasLater((l) => [...l, a.id]);
    setSide("chat"); fillBox(a.text);
    // Whoever asked sees that somebody is on it. The words are in the box either way.
    if (!(a.answer?.is === "doing" && a.answer.mine)) void team?.tell(a.id, id, { doing: true }).catch(() => {});
  };
  /** It is in the app, or not now and why; whoever asked hears it. */
  const answerAsked = async (a: TeamAsk, no?: string) => {
    const id = a.about && await host.store.projectOf(a.about.app).catch(() => null);
    if (!id || !a.about) return;
    await team?.tell(a.id, id, no ? { no } : { in: true });
    host.answered?.(a.about.app, a.id);
  };
  // In the app that a change is suggested to: first what is in it now and nobody was told, then what is still to be read.
  /** The teammate's app that a change is being written for, once their team can read it. */
  const suggesting = others?.open && team?.canWrite() ? others : null;
  const changes = team?.canWrite() && working && !atStart && draft.app ? changesFor(team.asks(), draft.id) : [];
  const ideaIn = changes.find((a) => wasAsked(draft.app, a.text) && !ideasLater.includes(`in ${a.id}`)), idea = ideaIn ?? changes.find((a) => !wasAsked(draft.app, a.text) && !ideasLater.includes(a.id));
  // What is new from the team about the open app, and at most one thing to do about it. It goes away once it is read or done.
  const teamLine = teamUi.news && !teamOpen ? (
    <Banner tone="info" role="status" title={teamUi.news}
      action={<Button size="sm" onClick={() => openMore("team")}>Read</Button>} />
  ) : origin && originNewer && !teamOpen && !ownCopy.view && teamUi.unopened(origin) ? (
    <Banner tone="info" role="status" title={`${origin.by} shows version ${origin.number} of ${origin.name}, which you copied.`}
      action={<Button size="sm" onClick={() => setTeamKey(origin.key)}>See it</Button>}>{origin.changed}</Banner>
  ) : idea && !teamOpen && !running ? (
    <Banner key={idea.id} tone="info" role="status" title={ideaIn ? `The ${idea.problem ? `fix that ${idea.by} asked for` : `change that ${idea.by} suggested`} is in the app.` : idea.problem ? `${idea.by} reports a problem in this app.` : `${idea.by} suggests a change to this app.`} onDismiss={() => setIdeasLater((l) => [...l, ideaIn ? `in ${idea.id}` : idea.id])} dismissLabel="Not now"
      action={ideaIn ? <Button size="sm" onClick={() => { void answerAsked(idea).catch((e: unknown) => setSendNote(e instanceof Error ? e.message : "That didn't work. Try again in a moment.")); }}>Tell them</Button> : <Button size="sm" onClick={() => { void changeAsked(idea); }}>Change this</Button>}>
      {idea.text}{!ideaIn && askLine(idea) ? ` (${askLine(idea)}.)` : ""}
    </Banner>
  ) : null;
  // Two people don't make the same app without knowing it: what a teammate shows or asked for that is like the words being typed.
  const teamSame = team ? { apps: withoutHanded(team.list(), team).filter((a) => !a.mine), asks: team.asks().filter((a) => !a.mine && !a.about) } : undefined;
  const teamSameMod = useLazy(loadTeamSame, atStart && Boolean(teamSame && teamSame.apps.length + teamSame.asks.length));
  const sameLine = (text: string, more: { onMake?: (a: TeamAsk) => void; done?: () => void }) => team && teamSame && teamSameMod
    && <teamSameMod.TeamSame text={text} {...teamSame} canWrite={team.canWrite()} onOpen={openShown} {...(more.onMake ? { onMake: more.onMake } : {})}
      onWant={(a) => { void team.want(a.id, more.done ? true : !a.wanted).then(() => more.done?.()).catch((e: unknown) => setArrivalProblem(e instanceof Error ? e.message : "That didn't work. Try again in a moment.")); }} />;
  const teamViewMod = useLazy(loadTeamView, teamKey !== null);
  const teamDialogMod = useLazy(loadTeamDialog, teamOpen);
  seen.current = useSideRows(host.side, host.store, {
    ...(!atStart && draft.projectId ? { project: draft.projectId } : {}), name: activeTitle, ...(draft.app ? { mark: markOf(draft) } : {}), building: Boolean(running), asks: Boolean(running?.approval || running?.uses || running?.saidAsks || waits),
    apps, pins: startPrefs.pins, readPins: async () => (host.startPrefs ? readStartPrefs(await host.startPrefs.get()).pins : []),
    onPin: (id, on) => changeStartPrefs((now) => withPin(now, id, on)),
    onName: (id) => host.openView?.({ app: HANDOFF_APP.builder, view: "main", params: { nameProject: id } }),
    open: (id) => { void openApp(id); }, start: () => { if (host.model) toStart(); },
  });
  // Another Builder view may have changed this app while this one was out of sight: it goes on from what is kept, not from its old
  // copy. A view with something not saved yet keeps its own.
  const catchUp = useRef(async () => {});
  catchUp.current = async () => {
    const mine = currentDraft.current;
    if (!mine?.projectId || runCtl.current || saveTimer.current !== null || stored.current !== mine) return;
    const seq = switchSeq.current;
    const kept = await host.store.newerThan(mine).catch(() => null);
    if (!kept || switchSeq.current !== seq || currentDraft.current !== mine || runCtl.current) return;
    history.current.reset(kept);
    stored.current = kept; currentDraft.current = kept; edited.current = false;
    setDraft(kept);
  };
  useEffect(() => {
    const look = () => { void catchUp.current(); };
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, []);
  // Hand-offs (core/handoff.ts). Make an app from this in Canvas or Creative opens Start with its words in the box, focused,
  // and a note of where they came from; nothing is made until the person presses Make it. `{ project }` opens one of the
  // person's apps (the way back from a board or a session it was sent to). A hand-off is offered once: its id is kept.
  const onParams = useRef<(params: unknown) => Promise<void>>(async () => {});
  const handedIn = useRef(new Set<string>());
  onParams.current = async (params: unknown) => {
    // Deep link straight into a guided maker (Add-on, Theme, Agent setup, Widget, Board kit), e.g. from Shell, Settings, or Agent.
    const maker = makerStartParam(params);
    if (maker) {
      if (runCtl.current && host.another) { host.another(params as Record<string, unknown>); return; }
      setMakerStart(maker);
      setAtStart(false);
      setWorking(false);
      setPane("compose");
      setStarting(true);
      fromStart.current = true;
      return;
    }
    // The view another Builder that is building asked for (ui/useSideRows.ts): Start, with nothing made until the person asks.
    if (startParam(params)) {
      if (!host.model) {
        if (setupStartParam(params)) {
          setAtStart(false);
          setWorking(false);
          setPane("compose");
          setMakerStart({ kind: "agentsetup" });
          setStarting(true);
          fromStart.current = false;
        }
        return;
      }
      const project = forProjectParam(params);
      if (runCtl.current) { if (project) host.another?.({ start: true, forProject: project }); return; }
      setStartedFor(project);
      setNotHere(false);
      if (project) setTeamKey(null);
      if (setupStartParam(params)) { setArrivalProblem(undefined); setArrival({ id: `agent-setup-${Date.now()}`, from: "seed", title: "", prefill: AGENT_SETUP_START, quiet: true }); }
      toStart();
      return;
    }
    // "Make an app" in Mini's launcher: the ready-made apps, over Start.
    const ready = readyParam(params);
    if (ready) {
      if (!host.model) return;
      if (runCtl.current && host.another) { host.another({ ready }); return; }
      toStart();
      setReadyShelf((s) => ({ key: (s?.key ?? 0) + 1, ...(ready === true ? {} : { id: ready }) }));
      return;
    }
    // An app's row in the sidebar: Name and icon, over what is on screen here. Start comes first from elsewhere in the studio.
    const named = nameProjectParam(params);
    if (named) {
      if (host.model && !atStart && !working) setAtStart(true);
      await naming.open(named);
      return;
    }
    // Mini's own menu for an installed app: Name and icon. An app that is not kept here has nothing to change it with.
    const asked = nameAppParam(params);
    if (asked) {
      if (runCtl.current && host.another) { host.another({ nameApp: asked }); return; }
      // The dialog is drawn over Start and over an open app; from anywhere else in the studio, Start comes first.
      if (host.model && !atStart && !working) setAtStart(true);
      if (await naming.openInstalled(asked, thenShareParam(params))) return;
      if (host.model) { setWorking(false); setAtStart(true); }
      setAppsNotice("That app isn't kept in this Builder, so its name and icon can't be changed here.");
      return;
    }
    // Mini's own menu for an installed app: Change in Builder. It opens where the app is made, on the version last worked on.
    // The line in a shared app sends its people here too, to say what they would change. Whoever makes it goes on building it.
    const shown = teamAppParam(params);
    if (shown) {
      if (runCtl.current && host.another) { host.another({ teamApp: shown }); return; }
      if (host.model) toStart();
      setTeamAsked(shown);
      return;
    }
    // From the list of what people ask of it, the words of one come along, for the box. Mini has the change noted as worked on.
    const wants = suggestParam(params), change = wants ?? changeAppParam(params), wordsFor = changeWordsParam(params);
    if (change) {
      await catchUp.current();
      const put = async () => {
        if (!wordsFor || currentDraft.current?.id !== change || handedIn.current.has(wordsFor.once)) return;
        handedIn.current.add(wordsFor.once);
        let seen: string[] = [];
        try { seen = readSeen(await host.handoffsSeen?.get()); } catch { /* this view still remembers it */ }
        if (seen.includes(wordsFor.once) || currentDraft.current?.id !== change) return;
        void host.handoffsSeen?.set(addSeen(seen, wordsFor.once)).catch(() => {});
        const { ask } = wordsFor;
        if (ask) setIdeasLater((l) => [...l, ask]);
        setSide("chat"); fillBox(wordsFor.words);
      };
      if (currentDraft.current?.id === change && currentDraft.current.projectId) { if (atStart) await openApp(currentDraft.current.projectId); else if (!working && currentDraft.current.app) setWorking(true); await put(); return; }
      if (runCtl.current && host.another) { host.another(wants || wordsFor ? params as Record<string, unknown> : { changeApp: change }); return; }
      const id = await host.store.projectOf(change).catch(() => null);
      if (id) { await openApp(id); await put(); return; }
      if (host.model) { setWorking(false); setAtStart(true); }
      const theirs = (await host.installed?.().catch(() => []))?.find((r) => r.id === change);
      setOthers(theirs?.name ? { app: change, name: theirs.name, open: wants !== null } : null);
      setAppsNotice(NOT_HERE);
      return;
    }
    // Mini's Share window, where only apps that pass the vibe check are shared: Fix it. The app opens, is checked, and what is
    // found is put right.
    const fix = fixVibeParam(params), fixed = fix?.app;
    if (fix && fixed) {
      let seen: string[] = [];
      try { seen = readSeen(await host.handoffsSeen?.get()); } catch { /* this view still remembers it */ }
      const again = handedIn.current.has(fix.once) || seen.includes(fix.once);
      await catchUp.current();
      if (currentDraft.current?.id !== fixed || atStart || !working) {
        if (runCtl.current && host.another) { host.another({ fixVibe: fixed, once: fix.once }); return; }
        const id = currentDraft.current?.id === fixed ? currentDraft.current.projectId : await host.store.projectOf(fixed).catch(() => null);
        if (id) await openApp(id);
      }
      if (currentDraft.current?.id === fixed) {
        if (again || runCtl.current) return;
        handedIn.current.add(fix.once);
        void host.handoffsSeen?.set(addSeen(seen, fix.once)).catch(() => {});
        styles.check(currentDraft.current, { fix: true });
        return;
      }
      if (host.model) { setWorking(false); setAtStart(true); }
      setAppsNotice(NOT_HERE);
      return;
    }
    const project = projectParam(params);
    if (project) {
      const back = backArrived(params, trailLabNow.current);
      await catchUp.current();
      if (currentDraft.current?.projectId === project && !atStart) { setBackArrival(back); return; }
      if (runCtl.current && host.another) { host.another({ project }); return; }
      await openApp(project);
      // Not opened (deleted since, or not on this device): Start says so under Your apps.
      if (currentDraft.current?.projectId !== project) host.whereIs?.(project);
      if (currentDraft.current?.projectId !== project && host.model) { setWorking(false); setAtStart(true); return; }
      setBackArrival(back);
      return;
    }
    const read = readPromptArrival(params, Date.now(), { screen: trailLabNow.current });
    if (!read) return;
    if (!host.model) return;
    // A build here goes on: the words open Start in a view of their own.
    if (runCtl.current && host.another) { host.another(params as Record<string, unknown>); return; }
    if (!read.ok) { setArrival(null); setArrivalProblem(read.reason); setWorking(false); setAtStart(true); return; }
    const h = read.value;
    if (handedIn.current.has(h.id)) return;
    handedIn.current.add(h.id);
    let seen: string[] = [];
    try { seen = readSeen(await host.handoffsSeen?.get()); } catch { /* this view still remembers it */ }
    if (seen.includes(h.id)) return;
    void host.handoffsSeen?.set(addSeen(seen, h.id)).catch(() => {});
    setArrivalProblem(undefined);
    const trail = trailLabNow.current ? promptTrail(params) : null;
    setArrival(trail ? { ...h, trail } : h);
    setWorking(false);
    setAtStart(true);
  };
  useEffect(() => host.onViewParams?.((params) => onParams.current(params)), [host]);
  // Make an app from this (Labs, core/seed.ts): another app hands over one thing. Start opens with it, and words that suit it in the
  // box; nothing is made until the person presses Make it. Offered once, as a hand-off is.
  const onHanded = useRef<(i: { intent: string; data: unknown; from?: string }) => Promise<void>>(async () => {});
  onHanded.current = async ({ intent, data, from }) => {
    if (intent === MOLDABLE_EXPORT_INTENT) {
      if (runCtl.current && host.another) { host.another({ intent, data, ...(from ? { from } : {}) }); return; }
      const exp = readMoldableExport(data);
      if (!exp || exp === "old") {
        if (!exp) { setArrival(null); setArrivalProblem("Builder could not read what was sent from Moldable. Try exporting again."); setWorking(false); setAtStart(true); }
        return;
      }
      if (handedIn.current.has(exp.id)) return;
      handedIn.current.add(exp.id);
      let seen: string[] = [];
      try { seen = readSeen(await host.handoffsSeen?.get()); } catch { /* this view still remembers it */ }
      if (seen.includes(exp.id)) return;
      void host.handoffsSeen?.set(addSeen(seen, exp.id)).catch(() => {});
      try {
        const made = composeMoldableApp(exp);
        await openMade(made, {
          ask: `Promote Moldable ${exp.kind} “${exp.title}”`,
          say: `Promoted your Moldable ${exp.kind} into a ready-to-use Mini app. Try it in the preview, edit it here, or publish and package it.`,
          dressed: true,
          ...(exp.back ? {
            origin: {
              at: Date.now(),
              app: from || "dev.mini.moldable",
              appName: senderOf(from || "dev.mini.moldable").name,
              kind: exp.kind === "page" ? "page" : "file",
              title: exp.title,
              back: exp.back,
            },
          } : {}),
        });
      } catch (e) {
        setArrival(null);
        setArrivalProblem(`Builder could not package that Moldable ${exp.kind}. ${e instanceof Error ? e.message : String(e)}`);
        setWorking(false);
        setAtStart(true);
      }
      return;
    }
    if (intent !== MAKE_APP_INTENT || !host.model) return;
    if (runCtl.current && host.another) { host.another({ intent, data, ...(from ? { from } : {}) }); return; }
    const app = from ?? "";
    const seed = readAppSeed(data);
    if (!seed || seed === "old") {
      // A layout put back with an old hand-off in it says nothing; one that cannot be read was pressed just now.
      if (!seed) { setArrival(null); setArrivalProblem(`Builder could not read what was sent. Try again from ${senderOf(app).name}.`); setWorking(false); setAtStart(true); }
      return;
    }
    if (handedIn.current.has(seed.id)) return;
    handedIn.current.add(seed.id);
    let seen: string[] = [];
    try { seen = readSeen(await host.handoffsSeen?.get()); } catch { /* this view still remembers it */ }
    if (seen.includes(seed.id)) return;
    void host.handoffsSeen?.set(addSeen(seen, seed.id)).catch(() => {});
    const appName = (await host.installed?.().catch(() => []))?.find((a) => a.id === app)?.name;
    setArrivalProblem(undefined);
    setArrival({ id: seed.id, from: "seed", title: seed.title, prefill: seed.sheet ? "" : seedOffers(seed)[0]?.words ?? "", seed: { seed, app, ...(appName ? { appName } : {}) } });
    setWorking(false);
    setAtStart(true);
  };
  useEffect(() => host.onHanded?.((i) => { void onHanded.current(i); }), [host]);
  /** Start's box with words for a table that was handed over, as for anything else that is. Its rows stay out of it. */
  const inWords = (a: Arrival) => { if (a.seed) setArrival({ ...a, id: `${a.id}-words`, prefill: seedOffers(a.seed.seed)[0]?.words ?? "", seed: { ...a.seed, inWords: true } }); };
  const openOrigin = (o: Pick<Origin, "app" | "back">) => (o.back && host.openView ? () => { if (o.back) host.openView?.({ app: o.app, view: o.back.view, params: o.back.params }); } : undefined);
  // Build together (Labs, core/together.ts): a Creative session on this device sends what the group chose, after the bench
  // person pressed Build it there. It is built like an ask typed in the chat: in a new app, or in the app the session built
  // last (kept on this device) when that app is still here. The answer comes as soon as the build has started; the stage then
  // follows it through what Builder publishes.
  const togetherBuild = useRef<(b: TogetherBuild) => TogetherAnswer>(() => ({ ok: false, reason: "off" }));
  togetherBuild.current = (b) => {
    if (!togetherLabNow.current) return { ok: false, reason: "off" };
    if (!host.model) return { ok: false, reason: "unavailable" };
    if (runCtl.current) return { ok: false, reason: "busy" };
    const ctl = new AbortController();
    runCtl.current = ctl;
    const ask = togetherAsk(b);
    tg.current = { turn: b.turn, fresh: b.fresh, ctl };
    setRunning({ ask });
    setUnsent(null);
    setPlanAsk(null);
    pushTogether();
    void (async () => {
      const kept = await togetherBook();
      let project = b.fresh ? null : projectForSession(kept, b.session);
      // Gone since (deleted, or another device's list): the session's next app is a new one.
      if (project) { try { if (!(await host.store.projects()).some((a) => a.id === project)) project = null; } catch { project = null; } }
      if (runCtl.current !== ctl) return;
      keepTogether((k) => withTurn(k, { session: b.session, turn: b.turn, project, at: Date.now() }));
      if (project) {
        if (currentDraft.current?.projectId !== project) await openApp(project);
        const d = currentDraft.current;
        if (runCtl.current !== ctl) return;
        if (d?.projectId === project && d.app) {
          setAtStart(false);
          setWorking(true);
          setProblem(undefined);
          await runAsk(ask, d, ctl);
          return;
        }
      }
      await startApp(ask, ctl);
    })();
    return { ok: true };
  };
  // Made together (work.together 1.1): the bench person pressed Finish in Creative. The names are kept with the app the session
  // built here last, which must still be here; never while a build runs, and never with the lab off.
  const togetherCredit = useRef<(c: TogetherCredit) => Promise<TogetherAnswer>>(async () => ({ ok: false, reason: "off" }));
  togetherCredit.current = async (c) => {
    const kept = host.together?.credits;
    if (!togetherLabNow.current) return { ok: false, reason: "off" };
    if (!kept) return { ok: false, reason: "refused" };
    if (runCtl.current) return { ok: false, reason: "busy" };
    const project = projectForTurn(await togetherBook(), c.turn);
    if (!project) return { ok: false, reason: "refused" };
    try { if (!(await host.store.projects()).some((a) => a.id === project)) return { ok: false, reason: "refused" }; } catch { return { ok: false, reason: "refused" }; }
    try { await kept.set(withCredit(await kept.get(), project, c, Date.now())); } catch { return { ok: false, reason: "refused" }; }
    if (togetherLabNow.current) setMadeBy({ project, names: [...c.names] });
    return { ok: true };
  };
  // The app on screen's credit, read again whenever another app opens or the lab turns on.
  useEffect(() => {
    const kept = host.together?.credits;
    const project = draft.projectId;
    if (!togetherLab || !kept || !project) { setMadeBy(null); return; }
    let live = true;
    kept.get().then((v) => { if (live) { const names = creditFor(v, project); setMadeBy(names ? { project, names } : null); } }, () => { if (live) setMadeBy(null); });
    return () => { live = false; };
  }, [togetherLab, draft.projectId, host.together]);
  // Stop, from the stage: only the session's own turn, while it runs, the same way Builder's Stop does.
  const togetherStop = useRef<(turn: string) => boolean>(() => false);
  togetherStop.current = (turn) => {
    const r = tg.current;
    if (!r || r.turn !== turn || r.end || runCtl.current !== r.ctl) return false;
    stop();
    return true;
  };
  useEffect(() => {
    if (!togetherLab || !host.together) return;
    let served: ReturnType<typeof serveWorkTogether>;
    try {
      const link = host.together.link();
      if (!link) return;
      served = serveWorkTogether(link, {
        build: (b) => togetherBuild.current(b), stop: (turn) => togetherStop.current(turn),
        ...(host.together.credits ? { credit: (c: TogetherCredit) => togetherCredit.current(c) } : {}),
      });
    } catch { return; /* a host without links: no session can reach this Builder */ }
    const gate = publishGate((s) => served.publish(s));
    tgGate.current = gate;
    pushTogether();
    // A turn that was going when Builder last went away: nobody ends it any more, so its session is told that it stopped.
    let open = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const settle = async () => {
      const left = cutShort(await togetherBook(), Date.now());
      if (!open || tg.current) return; // a turn sent meanwhile speaks for itself
      if (left.waitMs !== undefined) { again = setTimeout(() => void settle(), left.waitMs); return; }
      if (!left.turn) return;
      const r = { turn: left.turn, fresh: false, ctl: new AbortController() };
      tg.current = r;
      endTogether(r, "stopped");
    };
    void settle();
    return () => {
      open = false;
      clearTimeout(again);
      gate.close();
      if (tgGate.current === gate) tgGate.current = null;
      served.close();
    };
  }, [togetherLab, host.together]);
  // Another app opened here, or the session's app opened again: the session hears idle, or its turn as it last stood.
  useEffect(() => { pushTogether(); }, [draft.projectId, draft.name]);
  /** Open the app a prompt came from, where it came from (only the view params the sender gave for that). */
  const openBack = async (back: Back | { app: TrailStop["from"]; params: Record<string, unknown> }, say: (message: string) => void = setArrivalProblem) => {
    if (!host.openView) return;
    const open = host.openView;
    // Leave as one motion (Labs, Trail; ui/trailArrive.ts): the send-off on the press, and the open app's name for the arrival there.
    const leaving = trailLabNow.current ? trailSendOff(back.app) : null;
    const params = trailLabNow.current ? withTrailFrom(back.params, "builder", appPlace(currentDraft.current, atStart)) : back.params;
    const sent = await sendTo(back.app, params, { request: host.request ?? (async () => null), openView: (o) => open(o) });
    if (!sent.ok) { leaving?.cancel(); say(sent.message); }
  };
  // Keeping the board and session in step (Labs, Trail; core/inStep.ts): what the app would send now, against what it last did.
  const appHtml0 = draft.app?.html, appName0 = draft.name.trim() || draft.app?.header.name || "";
  const parts0 = useMemo(() => (trailLab && appHtml0 !== undefined ? partsOf(appHtml0) : null), [trailLab, appHtml0]);
  const outline = useMemo(() => (parts0 ? outlineNow({ name: appName0, parts: parts0 }) : null), [parts0, appName0]);
  // A sketch of the screen: the same parts in page order go along with the board's Update, where its Canvas takes them.
  const screen0 = useMemo(() => (parts0 ? screenOf({ parts: parts0 }) : null), [parts0]);
  const boardInStep = useBoardInStep(working && !atStart ? draft.projectId : null, trailLab, outline, host.feedback, screen0);
  // Get feedback in a session, Put on a board: the open app's name, the person's first ask and its headings, buttons and
  // fields, to Creative or Canvas. Its code, data and later turns stay here.
  const sendApp = async (to: "creative" | "canvas") => {
    const d = currentDraft.current ?? draft;
    if (!d.app || !host.openView) return;
    const open = host.openView;
    const leaving = trailLab ? trailSendOff(to) : null;
    const summary = { name: d.name.trim() || d.app.header.name, ask: d.app.turns[0]?.ask ?? "", parts: partsOf(d.app.html), ...(d.projectId ? { project: d.projectId } : {}) };
    const made0 = to === "creative" ? toCreative(summary, handoffId(), Date.now(), { sketch: trailLab }) : toCanvas(summary, handoffId(), Date.now(), { sketch: trailLab });
    // Keeping the session in step (Labs, core/inStep.ts): the session is told what the app is now, so an update can say what changed.
    const made = to === "creative" && trailLab ? { handoff: { ...made0.handoff, outline: outlineNow(summary) } } : made0;
    const params = withTrail<{ handoff: object }>(made, trailLab ? trailFor(trailBook, d.projectId) : null);
    const sent = await sendTo(to, params as unknown as Record<string, unknown>, { request: host.request ?? (async () => null), openView: (o) => open(o) });
    setSendNote(sent.ok ? null : sent.message);
    if (!sent.ok) leaving?.cancel();
    if (sent.ok) boardInStep.sent(d.projectId, outlineNow(summary), to, trailLab ? screenOf(summary) : null);
  };
  /** Mini itself says when no app takes it: only a send that broke is said here. */
  const appOnTask = async () => {
    const d = currentDraft.current ?? draft;
    if (!d.projectId) return;
    setSendNote(null);
    try { await host.addToTask?.(toTask(d.name.trim() || (d.app?.header.name ?? ""), d.projectId)); } catch { setSendNote("This app could not be handed over. Try again."); }
  };
  // Name and icon (ui/useNaming.tsx): one dialog for the open app, an app on Start and an app the person pointed at in Mini.
  const naming = useNaming({
    current: () => currentDraft.current,
    load: (id) => host.store.project(id),
    projectOf: (appId) => host.store.projectOf(appId),
    keep: async (d) => {
      if (currentDraft.current && currentDraft.current.projectId === d.projectId) { update(d); save(); setProblem(undefined); }
      else await keepElsewhere(d);
      refreshApps();
    },
    keepSent: async (d) => { await keepPublished(d); refreshApps(); },
    ...(host.installed ? { installed: host.installed } : {}),
    ...(host.install ? { install: host.install } : {}),
    share: (d) => (d.projectId === currentDraft.current?.projectId && shareGo.current ? () => shareGo.current?.() : undefined),
  }, Boolean(running));
  // Start › an app's More › Duplicate: a new app with the same app, history and look, under "<name> copy". The original stays as it is.
  const duplicateApp = async (id: string) => {
    setAppsNotice(undefined);
    try {
      const from = await host.store.project(id);
      const taken = (apps ?? []).map((a) => a.name);
      const fresh = await host.store.create(duplicateName(from.name, taken), from.blueprint);
      const { copyOf: _c, ...copy } = asOwn(from, fresh);
      await host.store.save({ ...copy, name: fresh.name });
      if (fresh.projectId) await keptRows.copy(id, fresh.projectId);
      if (fresh.projectId) setDuplicated({ id: fresh.projectId, name: fresh.name });
    } catch (e) { setAppsNotice(e instanceof Error ? e.message : "The app could not be duplicated."); }
    refreshApps();
  };
  const deletedOrigin = useRef<Origin | null>(null);
  const deleteApp = async (id: string) => {
    setAppsNotice(undefined);
    let kept: Draft | null = null;
    const open = currentDraft.current;
    // The open app can be deleted here too: what was running for it stops, and nothing saves it again behind the delete.
    if (open?.projectId === id) { stop(); cancelPendingSave(); kept = open; }
    else try { kept = await host.store.project(id); } catch { /* deleted all the same; there is just nothing to put back */ }
    try {
      const had = await host.store.remove(id);
      deletedOrigin.current = origins.drop(id);
      const rows = await keptRows.drop(id);
      const trial = host.rows ? await trialStore(host.rows.kv).remove(id) : [];
      if (open?.projectId === id) { update(await host.store.load(DEFAULT_BLUEPRINT)); edited.current = false; setUnsent(null); setWorking(false); }
      setDeleted(kept && { drafts: [kept], had: { [id]: had }, ...(rows ? { rows: { id, held: rows } } : {}), trial: { id, had: trial }, text: `Deleted ${appName({ name: kept.name, ask: askTitle(kept.wanted ?? "") })}${team && withoutHanded(team.list(), team).some((a) => a.key === team.keyOf(id)) ? `. It is still shown in ${team.name}: open it there to stop that` : ""}` });
    } catch (e) { setAppsNotice(e instanceof Error ? e.message : "The app could not be deleted."); }
    refreshApps();
  };
  /** Start › Clear: every kept row with no app behind it goes at once. One that is being made, here or in another view, stays. */
  const clearNeverMade = async () => {
    setAppsNotice(undefined);
    const gone: Draft[] = [], had: Record<string, Removed> = {};
    try {
      const busy = buildingIn(await host.side?.api.list().catch(() => []) ?? [], Date.now());
      const rows = (await host.store.projects()).filter((p) => neverMade(p) && !busy.has(p.id)).sort((a, b) => a.updatedAt - b.updatedAt);
      for (const { id } of rows) {
        const kept = await host.store.project(id).catch(() => null);
        const open = currentDraft.current, here = open?.projectId === id;
        if (!kept || !neverBuilt(kept) || (here && (runCtl.current || !neverBuilt(open)))) continue;
        if (here) cancelPendingSave();
        had[id] = await host.store.remove(id);
        gone.push(kept);
        if (here) { update(await host.store.load(DEFAULT_BLUEPRINT)); edited.current = false; setUnsent(null); setArrival(null); }
      }
    } catch (e) { setAppsNotice(e instanceof Error ? e.message : "These could not be cleared."); }
    if (gone.length) setDeleted({ drafts: gone, had, text: gone.length === 1 ? `Cleared ${appName({ name: "", ask: askTitle(gone[0]?.wanted ?? "") })}` : `Cleared ${gone.length} that were never made` });
    refreshApps();
  };
  const undoDelete = async () => {
    const back = deleted, from = deletedOrigin.current;
    deletedOrigin.current = null;
    setDeleted(null);
    if (!back) return;
    try { if (back.trial && host.rows) await trialStore(host.rows.kv).putBack(back.trial.id, back.trial.had); if (back.rows) await keptRows.putBack(back.rows.id, back.rows.held); for (const d of back.drafts) await host.store.putBack({ ...d, projectId: d.projectId as string }, back.had[d.projectId as string] ?? {}); if (from && back.drafts.some((d) => d.projectId === from.project)) origins.keep(from); } catch (e) { setAppsNotice(e instanceof Error ? e.message : "The app could not be put back."); }
    refreshApps();
  };
  /** Mini's own "Connect a model" sheet over Builder; an older Mini opens Settings › Models. */
  const openCore = host.openView;
  const connectModel = openCore && (() => openCore({ app: "core", view: "settings", params: { section: "models", row: "add-provider", connect: "found" } }));
  // Start › Start from a template: the studio's "What are you making?" sheet, over Compose.
  const openTemplates = () => {
    setMakerStart(null);
    setMakerBlueprint(null);
    setAtStart(false);
    setWorking(false);
    setPane("compose");
    setStarting(true);
    fromStart.current = true;
  };
  // Start › one of the other ways to begin (Labs): its page, over a new project of its own, so the app that was open stays as it
  // is. The project is kept once something is made in it; closed before that, it is gone and Start is back.
  const wayBlank = useRef<string | null>(null);
  const openWay = async (show: (on: boolean) => void) => {
    const base = currentDraft.current ?? draft;
    cancelPendingSave();
    if (edited.current && stored.current !== base) await keepNow(base);
    if ((currentDraft.current ?? draft) !== base) return;
    const blank = newProject("", DEFAULT_BLUEPRINT, uniqueId());
    wayBlank.current = blank.projectId;
    update(blank);
    edited.current = false;
    setPublished(""); setPicked(""); setFanSaid(""); setTalked(false);
    setAtStart(false); setWorking(false); setPane("compose");
    show(true);
  };
  const closeWay = async (hide: () => void) => {
    hide();
    const open = currentDraft.current, id = wayBlank.current;
    wayBlank.current = null;
    if (!id || open?.projectId !== id || !neverBuilt(open)) return;
    const seq = switchSeq.current, before = await host.store.load(DEFAULT_BLUEPRINT);
    if (switchSeq.current !== seq) return;
    update(before);
    edited.current = false;
    setAtStart(true);
  };
  // Its switch turned off while its page is open closes the page, which is the same as closing it by hand.
  const wayLabs = `${talkLab} ${sentenceLab} ${rapidLab} ${fanOutLab}`, wayOpen = talking || sentencing || rapiding || fanning;
  const wayWas = useRef({ labs: wayLabs, open: wayOpen });
  useEffect(() => {
    const was = wayWas.current;
    wayWas.current = { labs: wayLabs, open: wayOpen };
    if (was.open && !wayOpen && was.labs !== wayLabs) void closeWay(() => {});
  }, [wayLabs, wayOpen]);
  const moreWays = [
    ...(talkLab ? [{ label: "Set up by talking", icon: "chat", open: () => void openWay(setTalking) }] : []),
    ...(sentenceLab ? [{ label: "From a sentence", icon: "edit", open: () => void openWay(setSentencing) }] : []),
    ...(rapidLab ? [{ label: "Rapid", icon: "layers", open: () => void openWay(setRapiding) }] : []),
    ...(fanOutLab ? [{ label: "Fan out", icon: "split", open: () => void openWay(setFanning) }] : []),
  ];
  const openBlueprintSetup = (bp: WorkBlueprint) => {
    setMakerBlueprint(bp);
    setMakerStart({ kind: "agentsetup" });
    setAtStart(false);
    setWorking(false);
    setPane("compose");
    setStarting(true);
    fromStart.current = true;
  };
  // Cancelling the sheet goes back to where it was opened from: Start, or the Compose page.
  const closeStarting = () => {
    setMakerStart(null);
    setMakerBlueprint(null);
    setStarting(false);
    if (fromStart.current) setAtStart(true);
    fromStart.current = false;
  };
  const fixAsk = problem ? `Fix this: ${problem}` : "Fix what is still wrong with the app.";
  useEffect(() => () => runCtl.current?.abort(), []);
  // "With sample data" before any smoke run this session (a draft opened from storage): run one to get the records.
  const appHtml = draft.app?.html;
  // Ideas for this app (Labs): read again only when the app, what was asked, or how it is used changes.
  const turnAsks = draft.app?.turns.map((t) => splitPointed(t.ask).said).join("\n") ?? "";
  const firstPlan = draft.app?.turns[0]?.plan;
  const used = useUsedRows(ideasLab && !running, { rows: host.rows, installed: host.installed, onShown: host.onShown }, { project: draft.projectId, id: draft.id, html: appHtml, live: livePage(draft) });
  // An app that began ready-made has asks of its own to go on with (core/ready).
  const gained = useGained(running ? undefined : draft.app, draft.passed);
  // One that changes the page is looked at first (RenewDialog.tsx), and it closes when the app under it is another.
  const [renewing, setRenewing] = useState<Renewed | null>(null);
  const renewMod = useLazy(loadRenew, renewing !== null);
  const renewOpen = renewing && renewing === gained ? renewing : null;
  const ownIdeas = useMemo(() => {
    const next = freshFollowUps(readyFrom(draft.app?.turns ?? [])?.next ?? [], turnAsks.split("\n"));
    if (!ideasLab) return next.length > 0 ? next.filter((ask) => !draft.passed?.includes(ask)).map((ask) => ({ key: ask, id: "follow-up" as const, ask, why: "" })) : undefined;
    if (!appHtml) return [];
    return nextIdeas({
      html: appHtml, asked: turnAsks.split("\n"), ready: next, passed: draft.passed ?? [], ...(firstPlan ? { plan: firstPlan } : {}),
      ...(used ? { rows: used } : {}), today: new Date(dayOf(new Date()) * 86_400_000).toISOString().slice(0, 10), sends: sendsOn(labs()),
      // Mini's calendar is offered only where an app here can read it.
      calendar: readCatalog(loadedActions).some((a) => a.id === "schedule.events.list.v1"),
    });
  }, [ideasLab, appHtml, turnAsks, firstPlan, used, draft.passed, loadedActions]);
  const ideas = useMemo(() => (gained ? [gained.idea, ...(ownIdeas ?? [])].slice(0, MAX_IDEAS) : ownIdeas), [gained, ownIdeas]);
  /** What needs no model is done at once, as a step of its own; anything else is asked for like a change the person types. */
  const makeIdea = (idea: Idea): boolean => {
    if (!gained || idea.key !== gained.idea.key) return false;
    if (isRenewed(gained)) { setRenewing(gained); return true; }
    void keepFields(gained.html, idea.ask);
    return true;
  };
  /** An idea turned down stays away from this app, also after Builder was closed. */
  const passIdea = (key: string, down: boolean) => {
    const d = currentDraft.current;
    if (!d) return;
    const { passed: was = [], ...rest } = d;
    const passed = [...was.filter((k) => k !== key), ...(down ? [key] : [])].slice(-MAX_PASSED);
    update(passed.length > 0 ? { ...rest, passed } : rest);
    save();
  };
  // App notes (Labs): after a change that worked and is on show, an ask that reads like a wish for every change ("From now on…")
  // is offered as a note, once, unless it is kept already or the app has all the notes it keeps.
  const lastIndex = (draft.app?.turns.length ?? 0) - 1;
  const lastTurn = draft.app?.turns[lastIndex];
  const noteOffer = notesLab && !running && lastTurn && lastTurn.status === "done" && draft.app?.head === lastIndex
    && notesSkipped !== lastTurn.id && (draft.notes?.length ?? 0) < MAX_NOTES
    ? standingNote(splitPointed(lastTurn.ask).said) : undefined;
  const offeredNote = noteOffer && !hasNote(draft.notes, noteOffer) ? noteOffer : undefined;
  const keepRules = (keeps: boolean) => {
    const d = currentDraft.current;
    if (!d) return;
    const { noTeamRules: _was, ...rest } = d;
    update(keeps ? rest : { ...rest, noTeamRules: true });
  };
  const keepNotes = (notes: readonly string[]) => {
    const d = currentDraft.current;
    if (!d) return;
    const kept = cleanNotes(notes);
    const { notes: _old, ...rest } = d;
    update(kept.length > 0 ? { ...rest, notes: kept } : rest);
    save();
  };
  // An app that keeps records fills itself with ones that are marked as samples (core/app/sampleRecords.ts).
  const keepsRecords = useMemo(() => appHtml !== undefined && tablesOf(appHtml).length > 0, [appHtml]);
  const [sampleFailed, setSampleFailed] = useState<string | undefined>(undefined);
  const samplePictures = noCode && !atStart && !running;
  useEffect(() => {
    if (!working || (stageData !== "sample" && !samplePictures) || sample || appHtml === undefined) return;
    const ctl = new AbortController();
    smokeRun(appHtml, ctl.signal).then((r) => { if (ctl.signal.aborted) return; smoked.current = { html: appHtml, result: r }; setSample(r.sample); }, () => { if (!ctl.signal.aborted) setSampleFailed(appHtml); });
    return () => ctl.abort();
  }, [working, stageData, samplePictures, sample, appHtml, smokeRun]);

  // The app's own tests, for a version that Builder's steps did not try them on. No step to undo: the app itself is as it was.
  useJobTests({ app: draft.app, idle: working && !atStart && !running && !testing, run: async (html, signal) => (host.smoke ? [...((await host.smoke(html, signal)).tests ?? [])] : (await loadSmoke()).runTestsInFrame(html, signal)),
    onDone: (html, results) => {
      const d = currentDraft.current, app = d?.app && withTestsRun(d.app, html, results);
      if (!d || !app || app === d.app) return;
      const next = history.current.note({ ...d, app });
      currentDraft.current = next;
      setDraft(next);
      save();
    } });

  /** Trail (Labs): the chips of a path, each earlier stop opening the work there again by that app's own way back. */
  const trailView = (stops: readonly TrailStop[], here: string, people: readonly (TrailHere | undefined)[] = [], open?: TrailHereOpen) => (
    <Trail stops={stops.map((s, i) => ({ app: TRAIL_APP_NAME[s.from], icon: TRAIL_APP_ICON[s.from], title: s.title, where: TRAIL_HERE_WHERE[s.from], ...(people[i] ? { here: people[i] } : {}), ...(s.back && host.openView ? { onOpen: () => { const b = s.back; if (b) void openBack({ app: s.from, params: b }, atStart ? setArrivalProblem : setSendNote); } } : {}) }))}
      here={{ app: "Builder", icon: TRAIL_APP_ICON.builder, title: here, ...(open ? { open } : {}) }} />
  );
  const keptTrail = trailLab ? trailFor(trailBook, draft.projectId) : [];
  const arrivalTrail = trailLab && arrival?.trail && arrival.trail.length > 1 ? arrival.trail : null;
  // Trail (Labs): who is at the earlier stops of the trail on screen now. Builder keeps no room, so it only asks.
  const hereSource = useMemo(() => (trailLab ? host.trailHere?.source() ?? null : null), [trailLab, host.trailHere]);
  const shownTrail = atStart ? (arrival && !arrival.quiet ? arrivalTrail : null) : keptTrail.length ? keptTrail : null;
  const shownHere = useTrailHere(shownTrail, hereSource, { onActive: host.trailHere?.onActive });
  // Feedback comes home (Labs, Trail): notes left on this app's board frames or in its review session, on its working screen.
  // Make an app from a sketch: while the app lacks parts its sketch has, one note says which, among the others.
  const sketchNotes = useSketchNotes(trailLab && working && !atStart, sketches.book, draft.projectId, parts0);
  // The sketch knows its app (Labs, Trail): once the app is built and named, Canvas hears which frame became it, once.
  useTellMade(trailLab && working && !atStart, sketches.book, draft.projectId, appName0, parts0 !== null && !running, host.feedback?.source, sketches.told);
  // The review follows the sketch into the app (Labs, Trail; ui/reviewHome.ts): Creative hears once which reviewed sketch became
  // this app, and its review session then counts as a place the app was sent to, as Get feedback's does.
  useTellReviewMade(trailLab && working && !atStart, sketches.book, draft.projectId, appName0, screen0, parts0 !== null && !running, host.feedback?.source,
    sketches.reviewTold, (p) => { if (outline) boardInStep.sent(p, outline, "creative", screen0); });
  const feedbackHome = useFeedbackHome(working && !atStart ? draft.projectId : null, trailLab, host.feedback, sketchNotes);
  // Point at the part (Trail, Labs; core/pointAt.ts): the part a note in the list is about, while it has the pointer or focus.
  const [pointedPart, setPointedPart] = useState<string | null>(null);
  // Ask the board and the session (Labs, Trail; ui/AskSession.tsx): one question to the app's board and review session, from the
  // top of the notes list.
  const askSession = useAskSession(working && !atStart ? draft.projectId : null, feedbackHome.source, feedbackHome.hasSession, host.feedback?.asks, feedbackHome.notes,
    feedbackHome.hasBoard);
  const [fillAsk, setFillAsk] = useState<{ ask: string; key: number; project?: string }>();
  const fillBox = (ask: string) => setFillAsk((f) => ({ ask, key: (f?.key ?? 0) + 1, ...(currentDraft.current?.projectId ? { project: currentDraft.current.projectId } : {}) }));
  // A change an agent wrote for this app (core/appChange.ts) waits in the box for the person to read and send. Looked for when
  // the app opens and when Builder is shown again; not while a change runs, when the box is for lining up the next one.
  const [changeNote, setChangeNote] = useState<string | null>(null);
  useEffect(() => { if (running) setChangeNote(null); }, [running]);
  const kept = useMemo(() => (noCode && draft.app ? readFields(draft.app.html) : null), [noCode, draft.app?.html]);
  const handScreens = useMemo(() => (noCode && draft.app ? readScreens(draft.app.html) : null), [noCode, draft.app?.html]);
  const [screensOpen, setScreensOpen] = useState<{ key: number; name?: string; add?: boolean } | undefined>(undefined);
  const [fieldsOpen, setFieldsOpen] = useState<{ key: number; table?: string } | undefined>(undefined);
  const lookForChange = useRef(() => {});
  lookForChange.current = () => {
    const id = draft.projectId;
    if (!id || !working || atStart || !draft.app || running) return;
    void host.store.takeChange(id).then((text) => {
      if (!text || currentDraft.current?.projectId !== id) return;
      setSide("chat"); fillBox(text); setChangeNote(id);
    });
  };
  useEffect(() => { lookForChange.current(); }, [draft.projectId, working, atStart, Boolean(running)]);
  // The last words the box took, so coming back to the chat does not put them in again.
  const filledKey = useRef(0);
  // The chat of an app being started exists a moment before the app does, and stays the same chat once it has one.
  const chatKey = newChat && (!newChat.project || newChat.project === draft.projectId) ? newChat.id : (draft.projectId ?? "");
  // What is typed and not sent yet, by app: it waits in that app's box, never in another's.
  const typed = useRef(new Map<string, string>());
  // And for the Notes and Try another way dialogs, closed by Escape or a press outside.
  const notesTyped = useRef(new Map<string, TypedNotes>());
  const anotherTyped = useRef(new Map<string, TypedAnother>());
  // The same for Start's box: a look at another app does not cost the person their description. Words another app sent (an
  // arrival) have a place of their own, so what was typed before they came is there again once they are used.
  const startTyped = useRef(new Map<string, string>());
  const startKey = arrival?.id ?? "start";
  // They are there again after Mini was closed, too (core/typedWords.ts): Start's own, and each app's.
  const keptWords = useTypedWords(host.typedWords);
  const madeFrom = originFor(origins.book, draft.projectId);
  // Where this app is (Labs, Trail; ui/WhereItIs.tsx): the app's own chip opens the places it has gone to, one row each.
  const placesOn = trailLab && working && !atStart;
  // The talk in Where this app is (ui/talkHome.ts): a talk in Creative about the frame this app was made from.
  const talkHere = useTalkHere(placesOn, draft.projectId, sketchFor(sketches.book, draft.projectId), host.feedback?.source);
  // Live in the review too (ui/reviewHome.ts): who is in the review the app's sketch had, asked while the sheet is open.
  const reviewLive = useReviewLive(placesOn, draft.projectId, sketchFor(sketches.book, draft.projectId), host.feedback?.source);
  const placesNow = useMemo(() => (placesOn ? wherePlaces({
    board: { sent: boardInStep.sentTo.includes("canvas"), behind: boardInStep.to.includes("canvas"), answer: feedbackHome.answers.canvas },
    session: { sent: boardInStep.sentTo.includes("creative"), behind: boardInStep.to.includes("creative"), answer: feedbackHome.answers.creative },
    talk: talkHere.talk, sketch: sketchFor(sketches.book, draft.projectId), notes: feedbackHome.notes, questions: askSession.questions,
  }) : []), [placesOn, boardInStep.sentTo.join(), boardInStep.to.join(), feedbackHome.answers, talkHere.talk, sketches.book, draft.projectId, feedbackHome.notes, askSession.questions]);
  // Notes from one place: a row's count opens the strip's list showing that place's notes (view state, for this app only).
  const [notesFrom, setNotesFrom] = useState<(NotesFrom & { at: number; project: string | null | undefined }) | null>(null);
  const whereIs = useWhereItIs({ on: placesOn, name: activeTitle, places: placesNow, busy: boardInStep.busy,
    onUpdate: (to) => boardInStep.update(to).then((r) => r?.[to]), onOpen: (b) => { void openBack(b, setSendNote); }, onShow: talkHere.ask,
    ...(talkHere.live ? { live: talkHere.live } : {}), ...(reviewLive ? { reviewLive } : {}),
    ...(talkHere.live || reviewLive ? { onActive: host.feedback?.onActive } : {}),
    trail: keptTrail, sketch: sketchFor(sketches.book, draft.projectId), sent: boardInStep.times,
    onNotes: (kind, name) => setNotesFrom((f) => ({ kind, name, at: (f?.at ?? 0) + 1, project: draft.projectId })) });
  // The sketch beside the app (Labs, Trail; ui/SketchBeside.tsx): an app made from a sketch shows it, part for part, beside the preview.
  const sketchBeside = useSketchBeside({ on: placesOn, sketch: sketchFor(sketches.book, draft.projectId)?.screen, parts: parts0, project: draft.projectId,
    onPoint: setPointedPart, onAdd: (ask) => fillBox(ask) });

  // App first (docs/design/builder-no-code.md): in the no-code view the app has the window, with the box to ask under it, its
  // screens down the side and on a map, and the chat a press away. A narrow window keeps one thing at a time.
  const appFirst = noCode && !narrow;
  const [chatOpen, setChatOpenState] = useState(host.chatOpen?.kept === true);
  const setChatOpen = (on: boolean) => { setChatOpenState(on); void host.chatOpen?.set(on).catch(() => { /* it still holds until Builder closes */ }); };
  const [modeSlot, setModeSlot] = useState<HTMLElement | null>(null);
  const [toolsSlot, setToolsSlot] = useState<HTMLElement | null>(null);
  const [views, setViews] = useState<Views>(NO_VIEWS);
  const [openView, setOpenView] = useState<{ key: number; name: string } | undefined>(undefined);
  const [mapOn, setMapOn] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  /** What Share does, for the Publish panel to offer too. */
  const shareGo = useRef<(() => void) | null>(null);
  useEffect(() => { setViews(NO_VIEWS); setOpenView(undefined); setMapOn(false); }, [draft.projectId, atStart]);
  useEffect(() => { if (views.names.length < 2) setMapOn(false); }, [views.names.length]);
  const manyScreens = noCode && working && !atStart && Boolean(draft.app) && views.names.length > 1;
  /** The box to ask is under the app, not in the chat beside it. */
  const docked = appFirst && !chatOpen;
  // The map takes the list's place while it is on: both show the same screens.
  const screensShown = docked && !mapOn && manyScreens;
  // Pictures are of the app with sample data in it, so a screen looks like itself before anything has been kept.
  // Publish and About this app show them too, also of an app with one screen.
  const wantPictures = noCode && working && !atStart && Boolean(draft.app) && (appFirst || mapOn || aboutOpen || publishOpen);
  const pictures0 = useScreenPictures(wantPictures ? appHtml : undefined, theme, keptRows.few ?? sample, keptRows.few !== undefined || sample !== undefined || sampleFailed === appHtml);
  const planned = useMemo(() => (mapOn && draft.app ? screensOf(draft.app) : []), [mapOn, appHtml]);
  const links = useMemo(() => (mapOn && appHtml ? screenLinks(views.names, appHtml) : []), [mapOn, appHtml, views.names.join("\n")]);
  const keeps = useMemo(() => (mapOn && draft.app ? keptThings(draft.app) : []), [mapOn, appHtml]);

  // Another screen, a page of the studio, the chat or the app in a narrow window: what the person opened settles (ui/motion.ts).
  const screenRef = useRef<HTMLDivElement | null>(null);
  const onScreen = useScreenFocus(screenRef);
  const partRef = useRef<HTMLDivElement>(null);
  useScreens(screenRef, atStart ? "start" : working ? `app:${chatKey}` : "studio", partRef,
    atStart ? "" : working ? (narrow ? side : "") : `${pane} ${fanning || rapiding || sentencing || talking}`);

  const inMini = useMemo(() => new Set(Object.keys(appIds).filter((id) => installedIds.has(appIds[id] ?? ""))), [appIds, installedIds]);
  if (teamKey !== null) {
    return (
      <div ref={screenRef} class={`bd bd-working${embedded ? " embedded" : ""}`}>
        {teamViewMod && team
          ? <teamViewMod.TeamAppView key={teamKey} team={team} appKey={teamKey} onBuild={buildWith} together={teamWith && teamKey === teamLook} theme={theme} back={teamParent?.name ?? (atStart ? "Apps" : "Back")} onBack={() => setTeamKey(teamParent?.key ?? null)} onCopy={copyTeamApp} onCarry={carryTeamApp} onDo={doComment} onOpen={setTeamKey} own={ownVersion} {...(!atStart && originBase && !originBehind && originBase.app === teamKey ? { copy: originBase } : {})} {...(apps && !apps.some((a) => team.keyOf(a.id) === teamKey) ? { onStop: (a: TeamApp) => team.takeBack(a.key) } : {})} onUse={(from, page, both) => (from.of ? takeSuggested : takeNewer)(from, page, both)}
              {...(!atStart && working && teamUi.card?.key === teamKey ? { onChange: changeTeam, onWords: wordsIn, worded } : {})} />
          : <Loading what="Getting your team's apps…" />}
      </div>
    );
  }

  if (!atStart && working && teamBuild.look && buildMod && draft.app) {
    const shownAs = team?.list().find((a) => a.key === draft.build?.app);
    return (
      <div ref={screenRef} class={`bd bd-working${embedded ? " embedded" : ""}`}>
        <buildMod.BuildLook key={JSON.stringify(teamBuild.look)} ui={teamBuild} look={teamBuild.look} card={{ key: draft.build?.app ?? "", name: shownAs?.name ?? activeTitle }} theme={theme} onBack={() => teamBuild.onLook(null)} />
      </div>
    );
  }

  // What the open app still says in other words than the team, read only for the window that says so.
  const appSays = rulesOpen && !atStart && draft.app && team ? otherwise(draft.app.html, team.calls()) : [];
  const rulesWindow = rulesOpen && teamRulesMod && team && (
    <teamRulesMod.TeamRulesDialog team={team.name} rules={team} canWrite={team.canWrite()} onClose={() => setRulesOpen(false)}
      {...(!atStart && draft.app ? { app: { name: activeTitle, keeps: !draft.noTeamRules, onKeep: keepRules, says: appSays, onInLine: () => { setRulesOpen(false); setSide("chat"); fillBox(inLineWith(appSays)); }, ...(running ? {} : takesColour(draft.app.html, team.colour()?.hex) ? { onColour: () => { setRulesOpen(false); void useTeamColour(); } } : {}) } } : {})} />
  );
  if (atStart) {
    const view = host.openView;
    // One note by the box at a time: words from another app win, and then no project goes with them.
    const madeFor: Partial<ForProject> & { name: string; color: string } | null = arrival && !arrival.quiet ? null : startedFor ?? (notHere ? null : projectHere);
    return (
      <div ref={onScreen} class={`bd bd-at-start${embedded ? " embedded" : ""}`}>
        <StartScreen key={startKey} initial={arrival?.prefill ?? host.prefill}
          words={{ get: () => startTyped.current.get(startKey), set: (t) => { startTyped.current.set(startKey, t); if (!arrival) keptWords.put(START_WORDS, t); }, kept: arrival ? undefined : keptWords.before(START_WORDS) }}
          listWords={{ get: () => keptWords.of(LIST_WORDS), set: (t) => keptWords.put(LIST_WORDS, t) }} recent={hasRecentWork(draft) && (running || !draft.wanted || draft.app) ? activeTitle : undefined} openId={draft.app && draft.projectId} model={modelStatus}
          {...(arrival?.seed && !arrival.quiet ? { seed: {
            offers: seedOffers(arrival.seed.seed),
            ...(arrival.seed.seed.sheet && !arrival.seed.inWords ? { table: <SeedSheet key={arrival.id} {...arrival.seed} onMake={(plan, rows) => useSheet(plan, rows, arrival.seed)}
              onClose={() => setArrival((a) => a && { ...a, quiet: true, seed: undefined })} onFail={() => inWords(arrival)}
              {...(modelStatus?.access === "ready" ? { onDescribe: () => inWords(arrival) } : {})} /> } : {}),
            // Left out, the words stay in the box, and what is made from them then is a new app like any other.
            card: <SeedCard key={arrival.id} {...arrival.seed} onDismiss={() => setArrival((a) => a && { ...a, quiet: true, seed: undefined })}
              {...(openOrigin({ app: arrival.seed.app, back: arrival.seed.seed.back }) ? { onOpen: openOrigin({ app: arrival.seed.app, back: arrival.seed.seed.back }) } : {})} />,
          } } : {})}
          origin={arrival && arrival.from !== "seed" && !arrival.quiet ? {
            text: arrival.from === "agent" ? "An agent wrote this for you. Change what you like, then press Make it." : arrival.from === "team" ? `${arrival.title} asked the team for this. Change what you like, then press Make it.` : `From ${APP_NAME[arrival.from]}: ${arrival.title}`,
            icon: arrival.from === "agent" ? "sparkles" : arrival.from === "canvas" ? "note" : "users",
            ...(arrivalTrail ? { trail: trailView(arrivalTrail, "New app", shownHere) } : {}),
            ...(arrival.from !== "agent" && arrival.from !== "team" && arrival.back && view && !arrivalTrail ? { back: `Open in ${APP_NAME[arrival.back.app]}`, onBack: () => { const b = arrival.back; if (b) void openBack(b); } } : {}),
            ...((arrival.blueprint?.stages?.length ?? 0) >= 2 ? { action: { label: "Open as Agent setup", onClick: () => { if (arrival.blueprint) openBlueprintSetup(arrival.blueprint); } } } : {}),
            // The words stay in the box; only the note goes. What is made from them then is a new app, as from any words typed here.
            onDismiss: () => setArrival((a) => a && { ...a, quiet: true, project: undefined, asked: undefined }),
          } : undefined}
          {...(madeFor ? { forProject: {
            name: madeFor.name, color: madeFor.color, ...(startedFor?.about ? { about: startedFor.about, onLeaveOut: () => setStartedFor((p) => { if (!p) return p; const { about: _about, ...rest } = p; return rest; }) } : {}),
            onDismiss: () => { setStartedFor(null); setNotHere(true); },
          } } : {})}
          {...(trailLab && arrival?.screen ? { sketch: <ArrivedSketch screen={arrival.screen} /> } : {})}
          {...(cutOff && cutOff.why !== "stopped" && !running && (!arrival || arrival.quiet) ? { cutOff: {
            text: draft.app ? `A change to ${activeTitle} isn't finished: ${onOneLine(splitPointed(cutOff.ask).said)}` : `Builder was cut off while it made this: ${askTitle(cutOff.ask)}`,
            onGoOn: () => { setArrival(null); setAtStart(false); setWorking(true); void goOn(); }, onDiscard: unfinished.letGo,
          } } : {})}
          problem={arrivalProblem} onDismissProblem={() => setArrivalProblem(undefined)}
          onSend={async (ask) => {
            // With no model nothing can be made: the words stay in the box and connecting one is next, not an empty app.
            if (modelStatus?.access === "none" && host.model) {
              const now = await host.model.catalog().catch((): ModelStatus => ({ access: "none" }));
              setModelStatus(now);
              if (now.access === "none") { connectModel?.(); return; }
            }
            if (arrival) startTyped.current.delete(startKey);
            // What is written down of them goes when the app they became is kept (startApp): Mini may close before that.
            else startTyped.current.set(startKey, "");
            pendingSeed.current = arrival?.seed ?? null;
            pendingTrail.current = trailLab ? arrival?.trail ?? null : null;
            pendingSketch.current = trailLab && arrival?.screen ? {
              at: Date.now(), title: arrival.title, screen: arrival.screen, ...(arrival.back?.app === "canvas" ? { back: arrival.back.params } : {}),
              // The review follows the sketch into the app (core/reviewFollows.ts): the review the sketch had in Creative.
              ...(arrival.review ? { review: arrival.review } : {}),
            } : null;
            pendingAsked.current = arrival?.asked ?? null;
            const into = arrival?.project; setArrival(null); setStartedFor(null); setNotHere(false);
            void startApp(ask, undefined, into, madeFor ? { name: madeFor.name, ...(startedFor ? { id: startedFor.id, ...(startedFor.about ? { about: startedFor.about } : {}) } : {}) } : undefined);
          }}
          onContinue={() => { setAtStart(false); setWorking(Boolean(draft.app || running)); }}
          onUseReady={useReady} dress={styles.made} {...(starters.own ? { starters: starters.own } : {})} {...(starters.team ? { teamStarters: starters.team } : {})} onKeepStarter={(id) => { host.store.project(id).then(starters.keep, () => setAppsNotice("The app could not be read. Try again.")); }} onUseSheet={useSheet} onUseOwn={useOwnList} appIdeas={appIdeas} theme={theme} {...(readyShelf ? { shelf: readyShelf } : {})} onShelf={() => setReadyShelf(undefined)} onChooseModel={connectModel}
          onOpenPermissions={openLibrary}
          apps={apps} marks={marks} inMini={inMini} {...(host.openView ? { onOpenInMini: (id: string) => { const app = appIds[id]; if (app) host.openView?.({ app, view: "main" }); } } : {})} notice={suggesting && appsNotice === NOT_HERE ? undefined : appsNotice} {...(others && !others.open && appsNotice === NOT_HERE && team?.canWrite() ? { noticeAct: { label: "Suggest a change…", run: () => { setAppsNotice(undefined); setOthers({ ...others, open: true }); } } } : {})} {...(picturesLab ? { pictures } : {})} {...(waysLab ? { ways: true } : {})} onOpenApp={(id) => { if (runCtl.current && host.another) host.another({ project: id }); else void openApp(id); }}
          {...(away ? { away } : {})} onNameApp={(id) => { void naming.open(id); }} onDuplicateApp={(id) => { void duplicateApp(id); }} {...(canCarry ? { onCarryApp: (id: string) => { void carryApp(id); } } : {})} onDeleteApp={(id) => { void deleteApp(id); }} onClearNeverMade={() => { void clearNeverMade(); }}
          {...(!arrival?.asked && teamSameMod ? { same: (text: string) => sameLine(text, arrival ? {} : { onMake: (a) => {
            // The person's own words stay: they are for a teammate now, too.
            const id = `team-${a.id}`;
            startTyped.current.set(startKey, ""); startTyped.current.set(id, text); keptWords.put(START_WORDS, "");
            setArrivalProblem(undefined); setArrival({ id, from: "team", title: a.by, prefill: text, asked: a.id });
          } }) } : {})}
          {...(team && (teamShelfMod || teamAsksMod || teamRulesMod) ? { team: <>{teamShelfMod && <teamShelfMod.TeamShelf team={team.name} built={(key) => Boolean(team.built(key))} canWrite={team.canWrite()} waits={(key) => { const h = team.hand(key); return Boolean(h && !h.next); }} apps={withoutHanded(team.list(), team).filter((a) => !a.of || !team.list().some((b) => b.key === a.of?.app))} said={(key) => ({ versions: team.suggested(key).filter((x) => !x.used).length, all: team.comments(key).length, fresh: teamUi.fresh(key), since: teamUi.since(key), good: team.answers(key).filter((x) => x.good && x.version === team.list().find((y) => y.key === key)?.version).length })} onOpen={openShown} {...(host.openView ? { onAll: () => host.openView?.({ app: "core", view: "library", params: { made: "all", at: Date.now() } }) } : {})} />}
            {teamAsksMod && <teamAsksMod.TeamAsks team={team.name} asks={team} canWrite={team.canWrite()} onMake={makeAsked} onOpen={openShown} keeps={(app) => Object.values(appIds).includes(app)} onChange={(a) => { void changeAsked(a); }} onAnswer={answerAsked}
              about={suggesting ? { app: suggesting.app, name: suggesting.name } : null} onAboutEnd={() => { setOthers(null); setAppsNotice((n) => n === NOT_HERE ? undefined : n); }} {...(teamSameMod ? { same: (text: string, done: () => void) => sameLine(text, { done }) } : {})} />}
            {rulesHere && teamRulesMod && <teamRulesMod.TeamRulesNote team={team.name} rules={team} canWrite={team.canWrite()} onOpen={() => setRulesOpen(true)} />}</> } : {})}
          {...(storageNote ? { trouble: storageNote } : {})} prefs={startPrefs} onPrefs={changeStartPrefs} style={styles.start} moreWays={moreWays} onTemplate={openTemplates} />
        {/* Arrive where you were sent (Labs, Trail; ui/trailArrive.ts): the prompt settles into Start's box, and the note over it says where it came from. */}
        <TrailArrive line={false} arrival={!arrival || arrival.from === "agent" || arrival.from === "team" || arrival.from === "seed" ? null : promptArrived({ ...arrival, from: arrival.from }, trailLab)} target={promptBox} />
        {naming.view}
        {starters.view}
        {keptRows.view}
        {rulesWindow}
        {styles.windows}
        {deleted && (
          <ToastStack label="Deleted app" center items={[{
            id: `deleted-${deleted.drafts[0]?.projectId ?? ""}`, icon: "trash", text: deleted.text, duration: 8000,
            actions: [{ label: "Undo", run: () => { void undoDelete(); } }],
          }]} onDismiss={() => setDeleted(null)} pauseOnHover />
        )}
        {duplicated && !deleted && (
          <ToastStack label="Duplicated app" center items={[{
            id: `duplicated-${duplicated.id}`, icon: "copy", text: `Made ${duplicated.name}`, duration: 6000,
            actions: [{ label: "Open", run: () => { const id = duplicated.id; setDuplicated(null); void openApp(id); } }],
          }]} onDismiss={() => setDuplicated(null)} pauseOnHover />
        )}
      </div>
    );
  }

  if (working) {
    const versionNow = (draft.app?.head ?? -1) + 1;
    const live = liveLine(draft);
    // What the team thinks of the version on screen, for the person about to publish it.
    const teamWord = beforePublish(teamUi.answers, draft.app?.turns[draft.app.head]?.sha ?? "") ?? otherPreferred(teamUi.picks, draft.app?.turns[draft.app.head]?.sha, teamUi.card);
    const askInBox = (ask: string) => { setSide("chat"); fillBox(ask); };
    const versions = draft.app?.turns.length ?? 0;
    const askFor = (words: string) => { fillBox(words); };
    // A page Mini did not compose is changed by the model, so without one there is nothing to offer for it.
    const fields = noCode && draft.app && kept && (kept.byHand || (host.model && modelStatus?.access !== "none")) ? kept : null;
    const openFields = (list: string) => { setMapOn(false); setSide("app"); setFieldsOpen((o) => ({ key: (o?.key ?? 0) + 1, table: fields?.tables.find((t) => t.many.toLowerCase() === list.toLowerCase())?.name })); };
    // Screens of a page Mini composed are changed by hand; for any other page the sentence starts in the chat, as before.
    const openScreens = (at: { name?: string; add?: boolean }) => { setMapOn(false); setSide("app"); setScreensOpen((o) => ({ key: (o?.key ?? 0) + 1, ...at })); };
    const addScreen = () => { if (handScreens) openScreens({ add: true }); else askFor("Add a screen that shows "); };
    const changeScreen = (name: string) => { if (handScreens) openScreens({ name }); else askFor(`On the ${name} screen, `); };
    const showScreen = (name: string) => { setMapOn(false); setOpenView((o) => ({ key: (o?.key ?? 0) + 1, name })); };
    const view = host.openView;
    const access = modelStatus?.access;
    const style = { "--bd-thread-w": `${chatWidth.width}px` };
    return (
      <div ref={onScreen} class={`bd bd-working${embedded ? " embedded" : ""}${narrow ? " bd-narrow" : ""}`} style={appFirst ? { ...style, "--bd-tint": faceOf(draft).colour } : style}
        {...(narrow ? { "data-side": side } : {})} {...(appFirst ? { "data-room": chatOpen ? "chat" : "app", ...(tight ? { "data-tight": "" } : {}) } : {})}>
        <Header name={activeTitle} {...(appFirst && draft.app ? { middle: setModeSlot } : {})} {...(versionNow > 0 ? { version: `Version ${versionNow}` } : {})} {...(live ? { live } : {})} {...(draft.app || draft.icon ? { face: faceOf(draft) } : {})} onName={() => { void naming.open(); }}
          canUndo={turnUndoable} canRedo={turnRedoable}
          onUndo={() => moveTurn("undo")} onRedo={() => moveTurn("redo")} {...(draft.app ? { onVersion: versionHistory.show } : {})}
          scope={{ ...(madeFrom && openOrigin(madeFrom) ? { from: KIND_WORD[madeFrom.kind] } : {}), visual: Boolean(draft.visual), bot: draft.surfaces.includes("bot"), org: hasWorkshop && Boolean(host.inProject), send: Boolean(draft.app && view), carry: canCarry && Boolean(draft.projectId), starter: Boolean(draft.app && draft.projectId), app: Boolean(draft.app) && !draft.visual, ...(team && draft.app && draft.projectId ? { team: teamUi.card ? "shown" as const : "show" as const, ...(origin ? { suggestTo: origin.by } : {}) } : {}), empty: !draft.app && !draft.visual }}
          onOpen={openMore} onSend={(to) => { void sendApp(to); }} {...(host.addToTask && draft.projectId ? { onToTask: () => { void appOnTask(); } } : {})}
          {...(draft.app && host.model ? { vibe: styles.button(draft) } : {})}
          {...(host.share ? { share: <ShareButton draft={draft} busy={Boolean(running)} check={smokeOnce} keep={(d) => { void keepPublished(d); }} share={host.share} onFix={send} onAsk={askInBox} onMove={(html, ask) => { void keepFields(html, ask); }} go={shareGo} onTour={tourEditor.show} /> } : {})}
          publish={<PublishMenu draft={draft} {...(teamWord ? { team: teamWord } : {})} {...(noCode && draft.app ? { pictures: pictures0, at: views.at, onShow: setPublishOpen } : {})} busy={Boolean(running)} check={smokeOnce} keep={(d) => { void keepPublished(d); }}
            install={host.install && ((name, base64, how) => host.install?.(name, base64, { ...how, ...(draft.projectId ? { row: rowOf(draft.projectId) } : {}) }))} installed={host.installed} {...(host.settle ? { settle: host.settle } : {})} onFix={send} onAsk={askInBox} onMove={(html, ask) => { void keepFields(html, ask); }} onPutBack={putBackVersion}
            onOut={(version, to) => { void keepOut(draft.id, version, to); if (to === "mini") void keptRows.bring(currentDraft.current ?? draft); }} onName={() => { void naming.open(); }} {...(host.share ? { onShare: () => shareGo.current?.() } : {})}
            open={view ? (app, v) => view({ app, view: v }) : undefined} />} />
        {/* Build together (Labs, work.together 1.1): who made this app, when a Creative session finished it here. */}
        {togetherLab && madeBy && madeBy.project === draft.projectId && <MadeTogether names={madeBy.names} />}
        {buildMod && teamBuild.on && <buildMod.BuildBar ui={teamBuild} busy={Boolean(running)} {...(ownCopy.view ? { asked: true } : {})} onPeople={() => setBuilders(true)} onEnd={() => { void teamBuild.stop(); }} />}
        {/* Trail (Labs): one calm strip under the app's name: where its work has been, and at most one thing to do about it
            (an older version on the board or in the review session, else notes that came back). ui/AroundThisApp.tsx. */}
        {trailLab && <AroundThisApp narrow={narrow} path={keptTrail.length > 0 || whereIs.chip ? trailView(keptTrail, activeTitle, shownHere, whereIs.chip) : null}
          notes={feedbackHome.notes} onDone={feedbackHome.done} onLater={feedbackHome.later}
          after={feedbackHome.after} onUndo={feedbackHome.undo} onHold={feedbackHome.hold}
          onPoint={(n) => setPointedPart(n?.part ?? null)}
          onChange={(n) => fillBox(changeRequest(n))}
          {...(view ? { onOpen: (n: HomeNote) => { const b = n.place.back; if (b) void openBack(b, setSendNote); } } : {})}
          inStep={{ behind: boardInStep.behind, to: boardInStep.to, said: boardInStep.said, busy: boardInStep.busy, onUpdate: () => { void boardInStep.update(); } }}
          ask={askSession.canAsk ? { busy: askSession.busy, onAsk: askSession.send, places: askSession.places, chosen: askSession.chosen, onToggle: askSession.toggle } : null}
          questions={askSession.questions} asked={askSession.said} notesFrom={notesFrom?.project === draft.projectId ? notesFrom : null} />}
        {whereIs.sheet}
        {/* One banner at a time. An ask that came to nothing is said in the chat, where its words are. News from the team comes before what
            stays as it is: a Mini without a model says so all day, and would never tell that somebody suggests a version. */}
        {storageNote ? storageNote : (access === "none" || access === "denied") && draft.app && teamLine ? teamLine : access === "none" ? (
          <Banner tone="info" role="status" title={draft.app ? "Changing this app in words needs a model." : "Builder needs a model to write apps."}
            action={connectModel && <Button size="sm" onClick={connectModel}>Connect a model</Button>} />
        ) : access === "denied" ? (
          <Banner tone="warn" role="status" title="Builder isn't allowed to use a model yet."
            action={openLibrary && <Button size="sm" onClick={openLibrary}>Open permissions</Button>}>
            {modelStatus?.message}
          </Banner>
        ) : sendNote ? (
          <Banner tone="warn" role="status" title={sendNote}
            action={<Button size="sm" onClick={() => setSendNote(null)}>Dismiss</Button>} />
        ) : changeNote && changeNote === draft.projectId ? (
          <Banner tone="info" role="status" title="An agent wrote this change for you. Read it in the box, then send it."
            action={<Button size="sm" onClick={() => setChangeNote(null)}>Dismiss</Button>} />
        ) : teamLine}
        {narrow && (
          <div class="bd-work-side">
            <Segmented<WorkSide> label="Show" value={side} onChange={setSide}
              items={[{ value: "app", label: "App" }, { value: "chat", label: needsAnswer ? "Chat, answer needed" : "Chat" }]} />
            {/* The ways to work with the app and how it is shown, on the same row (as the header and the row under it have them in a wider window). */}
            {noCode && draft.app && <><span class="bd-side-tools" ref={setModeSlot} /><span class="grow" /><span class="bd-side-tools" ref={setToolsSlot} /></>}
          </div>
        )}
        <div ref={partRef} class="bd-work">
          {screensShown && (
            <ScreenRail names={views.names} at={views.at} pictures={pictures0} onOpen={showScreen} onAdd={addScreen} byHand={Boolean(handScreens)} />
          )}
          <Thread key={chatKey} docked={docked} told={testing && byTest} apart={narrow && side === "app"} {...(madeFrom ? { origin: <OriginRow origin={madeFrom} {...(openOrigin(madeFrom) ? { onOpen: openOrigin(madeFrom) } : {})} /> } : {})} turns={draft.app?.turns ?? []} head={draft.app?.head ?? -1} running={running} problem={problem}
            {...(planAsk && !draft.app && planAsk.project === draft.projectId
              ? { question: { ask: planAsk.ask, questions: planAsk.questions, picks: planAsk.picks, onPick: pickAnswer, onSkip: () => answerFirst(planAsk.picks) } }
              : {})}
            {...(unsent && !running ? { unsent: { ask: unsent.ask, message: unsent.message, ...(draft.app ? { onRetry: () => void sendWithModel(unsent.ask) } : {}) } } : {})}
            {...(stoppedAt !== undefined && stoppedAt === versionOf(draft) ? { stopped: true } : {})}
            {...(cutOff && !unsent && !planAsk ? { cutOff: { ask: cutOff.ask, ...(cutOff.why ? { why: cutOff.why } : {}), ...(draft.app ? { words: cutWords(cutOff, false), onGoOn: () => void goOn(), onDiscard: unfinished.letGo } : {}) } } : {})}
            {...(cutShortAt !== undefined && cutShortAt === versionOf(draft) ? { cutShort: true } : {})}
            onSend={sendPointed} {...(ideas ? { ideas } : {})} onMakeIdea={makeIdea} {...(ideasLab || gained ? { onPass: passIdea } : {})} {...(pointLab ? { pins, onUnpin: (path: string) => setPins((now) => now.filter((p) => p.path !== path)), onPin: (path: string) => { setSide("app"); setOpenPin((o) => ({ key: (o?.key ?? 0) + 1, path })); } } : {})} onStop={stop} {...(draft.app && canUndo(draft.app) ? { onUndo: undoTurn } : {})} onFix={() => send(fixAsk)} onFixLeft={send}
            onShowChanges={(t) => { const i = draft.app?.turns.findIndex((x) => x.id === t.id) ?? -1; if (i >= 0) setChangesAt(i); }}
            published={liveVersion(draft)?.turn} canGoTo={(i) => Boolean(draft.app && (canGoTo(draft.app, i) || canGoForwardTo(draft.app, i)))} onGoTo={versionTo}
            onAllow={() => answer.current?.(true)} onNotNow={() => { declined.current = true; answer.current?.(false); }}
            {...(ownCopy.view && !running ? { waiting: ownCopy.view } : {})} {...(ownCopy.only ? { only: ownCopy.only } : {})}
            {...(built && !peopleUse(draft) ? { saidFoot: `Only your app changes now. ${buildMaker ? `People get this once you add it and ${buildMaker} shares the next version.` : "People get this once you add it and the next version is shared."}` } : {})}
            {...(origin && !originNewer && !built && ownCopy.firstOwn && team?.canWrite() && teamUi.card?.version !== draft.app?.turns[draft.app.head]?.sha ? { offer: { text: `Only your copy has this. ${origin.by} can have it too.`, label: `Suggest it to ${origin.by}…`, onPress: () => openMore("team") } } : {})}
            {...(theirLosses.length > 0 ? { keepTheirs: keepAsk(theirLosses) } : {})}
            {...(lineLab && (draft.app || running) ? { lineUp: {
              waiting: lined, ...(lineHold ? { hold: lineHold } : {}), lifted,
              onLineUp: lineUpChange,
              onRemove: (id: string) => setLined((l) => dropLined(l, id)),
              onFront: (id: string) => setLined((l) => toFront(l, id)),
              onTogether: () => setLined((l) => { const t = together(l, `line-${++lineSeq.current}`); return t ? [t] : l; }),
              onGoOn: () => setLineHold(undefined),
              onClear: () => { setLined([]); setLineHold(undefined); },
            } } : {})}
            {...(anotherLab && draft.app && canBranch(draft.app) ? { onAnother: () => setAnotherAt(draft.app?.head ?? null) } : {})}
            style={styles.line(draft, (house) => { void restyleApp(house); }, Boolean(running))}
            {...(team && teamRules.length + teamCalls.length ? { rules: { line: keepsLine(team.name, teamRules.length + teamCalls.length, Boolean(draft.noTeamRules)), on: !draft.noTeamRules, onOpen: () => setRulesOpen(true) } } : {})}
            {...(notesLab ? { notes: {
              line: notesLine(draft.notes), count: draft.notes?.length ?? 0, onOpen: () => setNotesOpen(true),
              ...(offeredNote && lastTurn ? { offer: { note: offeredNote, onKeep: () => keepNotes([...(draft.notes ?? []), offeredNote]), onSkip: () => setNotesSkipped(lastTurn.id) } } : {}),
            } } : {})}
            {...(fillAsk && fillAsk.project === draft.projectId && fillAsk.key !== filledKey.current ? { fill: fillAsk } : {})} onFilled={(key) => { filledKey.current = key; }}
            words={{ get: () => typed.current.get(chatKey) ?? "", set: (t) => { typed.current.set(chatKey, t); if (draft.projectId) keptWords.put(draft.projectId, t); }, kept: draft.projectId ? keptWords.before(draft.projectId) : undefined }}
            {...(asked.some((a) => a.told) ? { atOnce: asked.filter((a) => a.told) } : {})}
            {...(askLab && draft.app && host.model ? { ask: {
              asked, ...(answering ? { answering } : {}), ...(askProblem ? { problem: askProblem } : {}),
              onAsk: (q: string) => { void askQuestion(q); }, onStop: stopAsking,
            } } : {})}
            {...(whereLab && toured && whereWords(toured.t) ? { where: {
              sha: toured.sha, words: whereWords(toured.t) ?? "",
              onShow: () => setTour((t) => (t && t.sha === toured.sha ? { ...t, key: t.key + 1 } : t)),
            } } : {})}
            {...(versionsLab && draft.app ? { top: <Versions row={versionsOf(draft.app)} onGoTo={versionTo} busy={running !== undefined} /> } : {})} />
          {!narrow && !(appFirst && !chatOpen) && (
            // biome-ignore lint/a11y/useSemanticElements: a focusable, valued separator is the ARIA window-splitter pattern; <hr> cannot be one
            <div class="bd-work-split" role="separator" aria-orientation="vertical" aria-label="Chat width" tabIndex={0}
              aria-valuemin={THREAD_WIDTH.min} aria-valuemax={chatWidth.max} aria-valuenow={chatWidth.width} aria-valuetext={`${chatWidth.width} pixels wide`}
              title="Drag to change the chat's width. Double-click for the usual width."
              onKeyDown={chatWidth.onKeyDown} onPointerDown={chatWidth.onPointerDown} onDblClick={chatWidth.reset} />
          )}
          <div class="bd-work-stage">
            {draft.app
              ? (previewMod
                ? <previewMod.AppStage key={draft.projectId} draft={draft} theme={theme} data={stageData} onData={setStageData} width={stageWidth}
                    onWidth={setStageWidth} sample={keptRows.sample ?? (keepsRecords ? SAMPLES_ASKED : sample)} {...(keptRows.sample ? { dataName: keptRows.records ? "With its records" : "With your rows" } : {})}
                    {...(previewAnswer ? { answer: previewAnswer } : {})}
                    {...(ownReads ? { real: ownReads } : {})}
                    {...(compareLab ? { compare: { before: beforeOf(draft.app) } } : {})}
                    test={{ smoke: smokeOnce, onKeep: keepTested, onAsk: askTested, onUndo: undoTurn, onStop: stop, onShow: setTesting, model: Boolean(host.model) && modelStatus?.access !== "none", busy: Boolean(running) }}
                    {...(pointLab ? { hand: {
                      onKeep: keepHand, busy: Boolean(running), held: heldByHand,
                      onList: (ask: string, about: Pointed) => { markActed(); setPins((now) => notePin(now, about, ask)); },
                      onAsk: (ask: string, about: Pointed) => {
                        // With changes in the list, this is the last of them: all go as one.
                        if (pinsRef.current.some((p) => p.said) && !(listFull(pinsRef.current) && !pinsRef.current.some((p) => p.said && p.path === about.path))) {
                          pinsRef.current = notePin(pinsRef.current, about, ask); setPins(pinsRef.current); setSide("chat");
                          if (!running) sendPointed(""); else if (lineLab) lineUpChange("");
                          return;
                        }
                        const words = withPointed(ask, [about]); setSide("chat"); if (running && lineLab) setLined((l) => lineUp(l, ask, [about], `line-${++lineSeq.current}`)); else void sendWithModel(words);
                      },
                    } } : {})}
                    // Select a part changes words too, so typing over them has no button of its own beside it.
                    {...(wordsLab && !pointLab ? { words: { on: editingWords, onToggle: setEditingWords, onRetext: (r: Retext) => { void retextApp(r); }, busy: Boolean(running) } } : {})}
                    {...(lookLab ? { look: { onKeep: (l: Look) => { void lookApp(l); }, busy: Boolean(running) } } : {})}
                    {...(fields ? { fields: {
                      html: draft.app.html, pages: () => Object.values((currentDraft.current ?? draft).app?.snapshots ?? {}), live: livePage(draft), open: fieldsOpen,
                      onKeep: keepFields, onAsk: (ask: string) => { setSide("chat"); fillBox(ask); }, busy: Boolean(running),
                    } } : {})}
                    {...(host.rows ? { keptTrial: trialStore(host.rows.kv) } : {})}
                    {...(host.installed && host.rows ? { saved: {
                      id: draft.id, live: livePage(draft), installed: host.installed, call: host.rows.call,
                      ...(host.openView ? { onOpen: () => host.openView?.({ app: draft.id, view: "main" }) } : {}),
                    } } : {})}
                    {...(handScreens ? { screens: {
                      html: draft.app.html, open: screensOpen, onKeep: keepFields, busy: Boolean(running),
                      ...(host.model && modelStatus?.access !== "none" ? { onAsk: (ask: string) => { setSide("chat"); fillBox(ask); } } : {}),
                    } } : {})}
                    {...(whereLab ? { where: {
                      ...(tour ? { tour: { key: tour.key, before: tour.before } } : {}),
                      onToured: (key: number, t: Toured) => { if (tour && tour.key === key) setToured({ sha: tour.sha, t }); },
                    } } : {})}
                    {...(watchLab ? { watch: {
                      claims: forFrame(watched.claims),
                      phase: watched.phase,
                      onLeave: (id: string) => { if (running) showWatch(toggleLeft(watchRef.current, id), "running"); },
                    } } : {})}
                    {...(noCode ? { slots: { mode: modeSlot, tools: toolsSlot, ...(narrow ? { narrow } : {}) } } : {})}
                    {...(noCode ? { views: { onViews: setViews, ...(openView ? { open: openView } : {}) } } : {})}
                    {...(noCode && views.names.length > 1 ? { map: { on: mapOn, onToggle: setMapOn, node: (
                      <ScreenMap screens={screensSeen(planned, views.names)} at={views.at} pictures={pictures0} links={links} keeps={keeps}
                        onOpen={showScreen} onChange={changeScreen} onAdd={addScreen} screensByHand={Boolean(handScreens)} onKeep={(list) => { if (fields) openFields(list); else askFor(`In ${list}, also keep `); }} byHand={Boolean(fields)} />
                    ) } } : {})}
                    {...(trailLab ? { pointAt: { words: running ? null : pointedPart } } : {})}
                    {...(sketchBeside ? { beside: sketchBeside } : {})}
                    {...(pointLab ? { point: { on: pointing, onToggle: setPointing, pins, glow, onPointed: (p: Pointed, add: boolean) => { markActed(); setPins((now) => pinNext(now, p, add)); }, onLocated: (asked, found) => setPins((now) => relocate(now, asked, found) as Pointed[]), ...(openPin ? { open: openPin } : {}) } } : {})}
                    // The docked box says how far a change is, so the app under it need not move down for a second line.
                    busy={running && !running.approval && !running.uses && !running.saidAsks && (!docked || watchLab || stepsLab) ? <StageBusy step={running.step} quiet={narrow && running.quiet === true} watching={watchLab && watched.claims.length > 0} {...(stepsLab ? { press: running.steps ?? NO_STEPS } : {})} /> : undefined} />
                : <div class="bd-build" role="status" aria-label="Loading your app"><Skeleton height={32} /><Skeleton height={240} /></div>)
              : running
                ? <BuildStage step={running.step} quiet={narrow && running.quiet === true} detail={running.progress} plan={running.plan} {...(stepsLab ? { press: running.steps ?? NO_STEPS } : {})} />
                : cutOff && !unsent && !planAsk
                  ? <CutStage words={cutWords(cutOff, true)} failed={cutOff.why === "failed"} goOn={() => void goOn()} {...(cutOff.why === "stopped" ? { startOver: () => send(cutOff.ask) } : { edit: () => fillBox(splitPointed(cutOff.ask).said) })} />
                : unsent
                  ? <FailedStage message={unsent.message} retry={() => send(unsent.ask)}
                      edit={() => fillBox(splitPointed(unsent.ask).said)} />
                  : <EmptyStage asked={planAsk?.questions.length} stopped={stoppedFirst !== undefined && stoppedFirst === draft.projectId} docked={docked} />}
          </div>
          {/* App first: the row under the app. The box to ask is in the middle of it (Thread, docked). */}
          {appFirst && versions > 0 && (
            <div class="bd-under-start">
              <Button size="sm" icon="history" pressed={chatOpen} onClick={() => setChatOpen(!chatOpen)}
                title={chatOpen ? "Give your app the whole window" : versions === 1 ? "What you asked for, and the version it made" : `What you asked for, and the ${versions} versions it made`}>
                {chatOpen ? "Hide the chat" : "Chat and versions"}
              </Button>
            </div>
          )}
          {appFirst && <div class="bd-under-end" ref={setToolsSlot} />}
        </div>
        {changesAt !== null && draft.app?.turns[changesAt] && (
          <ChangesSheet app={draft.app} index={changesAt} onClose={() => setChangesAt(null)}
            onGoTo={!running && canGoTo(draft.app, changesAt) ? () => goToTurn(changesAt) : undefined}
            {...(anotherLab && !running && canBranch(draft.app, changesAt) ? { onAnother: () => { setAnotherAt(changesAt); setChangesAt(null); } } : {})} />
        )}
        {renewOpen && renewMod && appHtml && (
          <renewMod.RenewDialog key={renewOpen.idea.key} html={appHtml} name={draft.name} ready={readyFrom(draft.app?.turns ?? [])?.name ?? ""} renewed={renewOpen} theme={theme} tryOut={smokeRun}
            onClose={() => setRenewing(null)} onUpdate={() => { setRenewing(null); void renewNow(renewOpen, readyFrom(draft.app?.turns ?? [])?.name ?? ""); }} />
        )}
        {anotherAt !== null && draft.app?.turns[anotherAt] && (
          <AnotherDialog name={draft.name} busy={Boolean(running)}
            {...(anotherAt !== draft.app.turns.length - 1 ? { from: splitPointed(draft.app.turns[anotherAt].ask).said } : {})}
            typed={{ get: () => anotherTyped.current.get(chatKey), set: (t) => keepTyped(anotherTyped.current, chatKey, t) }}
            onClose={() => setAnotherAt(null)} onMake={(ask, direction) => {
              // The words are done with once there is a copy; when it could not be made, they are still in the dialog.
              void makeAnother(anotherAt, ask, direction).then((made) => { if (made) anotherTyped.current.delete(chatKey); });
            }} />
        )}
        {notesLab && notesOpen && (
          <NotesDialog name={draft.name} notes={draft.notes ?? []} typed={{ get: () => notesTyped.current.get(chatKey), set: (t) => keepTyped(notesTyped.current, chatKey, t) }} onClose={() => setNotesOpen(false)}
            onSave={(notes) => { keepNotes(notes); setNotesOpen(false); }} />
        )}
        {keptRows.view}
        {rulesWindow}
        {styles.windows}
        {teamOpen && teamDialogMod && team && (
          <teamDialogMod.TeamDialog key={teamDialog} name={activeTitle} team={team.name} number={versionNow} waiting={draft.projectId ? team.waitingFor(draft.projectId) : []} {...(teamUi.card ? { shown: teamUi.card } : {})}
            behind={Boolean(teamUi.card && draft.app?.turns[draft.app.head]?.sha !== teamUi.card.version)} {...(teamUi.card ? { since: newSince(draft.app, teamUi.card) } : {})} {...(draft.app ? { app: draft.app } : {})} comments={teamUi.comments} answers={teamUi.answers} picks={teamUi.picks} onGoTo={(i) => { setTeamDialog(null); versionTo(i); }} suggested={teamUi.suggested} {...(teamUi.hand ? { hand: teamUi.hand } : {})} {...(teamUi.carries ? { carries: teamUi.carries } : {})}
            onHand={handOver} given={Boolean(givenVersion(draft))} onKeep={() => (teamUi.card ? team.keepHand(teamUi.card.key) : Promise.resolve())} {...(origin ? { origin: { app: origin, note: whatChanged(draft.app), ...(originNewer && originBase ? { behind: originBase.number } : {}) }, doing } : {})} onTry={(a) => { setTeamDialog(null); if (a.key !== teamUi.card?.key) setTeamKey(a.key); }} canWrite={team.canWrite()} busy={Boolean(running)}
            {...(!draft.build || teamBuild.on ? { building: teamBuild.on, onBuild: async () => { if (teamBuild.on) { setTeamDialog(null); setBuilders(true); } else await teamBuild.start(); } } : {})}
            onShow={showToTeam} {...(teamUi.tell ? { onTell: () => { setTeamDialog(null); teamUi.tell?.(); } } : {})} onSee={(together) => { const key = teamUi.card?.key ?? null; setTeamDialog(null); setTeamLook(key); setTeamWith(Boolean(together)); setTeamKey(key); }} onStop={() => (teamUi.card ? team.takeBack(teamUi.card.key) : Promise.resolve())}
            onChange={(list: TeamComment[]) => { setTeamDialog(null); askComments(list); }} onWords={wordsIn} worded={worded}
            onDone={(c, done) => team.setDone(c.id, done)} onReply={(c, text) => (teamUi.card ? team.reply(teamUi.card, c, text) : Promise.resolve())} onClose={() => setTeamDialog(null)} />
        )}
        {builders && buildMod && teamBuild.on && !teamBuild.ended && <buildMod.BuildPeople ui={teamBuild} name={activeTitle} maker={Boolean(teamUi.card && teamUi.card.key === draft.build?.app)} busy={Boolean(running)} onClose={() => setBuilders(false)} />}
        {keysOpen && <KeysDialog onClose={() => setKeysOpen(false)} />}
        {aboutOpen && draft.app && (
          <AppDetails {...(madeFrom ? { origin: <OriginRow origin={madeFrom} {...(openOrigin(madeFrom) ? { onOpen: openOrigin(madeFrom) } : {})} /> } : {})} name={activeTitle} face={faceOf(draft)} onName={() => { void naming.open(); }} version={`Version ${versionNow}`} description={draft.app.header.description || draft.description} app={draft.app} check={smokeOnce} {...(noCode ? { pictures: pictures0, names: views.names, onScreen: showScreen } : {})}
            onAsk={(ask) => { setSide("chat"); fillBox(ask); }} {...(fields ? { onFields: openFields } : {})} {...(handScreens ? { onScreens: openScreens } : {})}
            {...(draft.tour ? { tour: draft.tour } : {})} onTour={tourEditor.show}
            // A copy to give away is a version like one that is shared: its own number, and kept, so a later one is an update to it.
            onDownload={() => {
              const d = currentDraft.current;
              if (d) void copyFile.start(`${slugify(d.name)}.minipkg`, async () => {
                const { sendingOf } = await import("../core/sending");
                const out = await sendingOf(d, forLocalInstall(d, randomHex()));
                await keepPublished(markedOut(out.draft, out.draft.version, "file"));
                return Uint8Array.from(atob(out.base64), (c) => c.charCodeAt(0));
              });
            }}
            downloading={copyFile.busy} downloaded={copyFile.said}
            onClose={() => setAboutOpen(false)} />
        )}
        <DownloadToast said={copyFile.said} quiet={aboutOpen} onGone={copyFile.clear} />
        {naming.view}
        {versionHistory.view}
        {tourEditor.view}
        {starters.view}
        {/* Leave as one motion (Labs, Trail; ui/trailArrive.ts): a way back arrives at the app's screen, saying where it came from. */}
        <TrailArrive arrival={trailLab ? backArrival : null} target={workScreen} edge />
      </div>
    );
  }

  // One name in the list and on the page: an app made in the chat exports its project, a draft exports a copy.
  const paneName = (p: Pane) => (p === "ship" && draft.app ? "Export the project" : PANE_TITLE[p]);
  const toolRow = (p: Pane) => (
    <ListRow
      key={p}
      class="bd-n"
      size="sm"
      title={paneName(p)}
      selected={pane === p}
      current="page"
      onClick={() => setPane(p)}
      meta={p === "problems" && problems > 0 ? <span class="badge-n num">{problems}</span> : undefined}
      aria-label={p === "problems" && problems > 0 ? `${paneName(p)}, ${problems} ${problems === 1 ? "problem" : "problems"}` : undefined}
    />
  );

  return (
    <div ref={onScreen} class={`bd${embedded ? " embedded" : ""}`}>
      <nav class="bd-side" ref={sideRef} aria-label="Builder tools">
        <div class="bd-org"><span class="bd-av" aria-hidden="true">{(activeTitle[0] ?? "B").toUpperCase()}</span><b class="ell">{activeTitle}</b></div>
        {tools.everyday.map(toolRow)}
        <div class="bd-side-cap">For developers</div>
        {tools.dev.map(toolRow)}
        <div class="bd-me" title={`${draft.id}, package ${draft.version}`}><span>Draft<small class="num">Version {draft.app ? versionNow(draft.app) : draft.version}</small></span></div>
      </nav>
      <div class="bd-main">
        <header class="bd-head">
          <div>
            <h2 class="bd-title">{paneName(pane)}</h2>
          </div>
          <div class="bd-act">
            {draft.app && !(showCompose && noCode && host.model) && <Button onClick={() => setWorking(true)}>Back to chat</Button>}
            {pane === "code" && lens === "build" && !draft.app && (
              <>
                {saved === draft && <span role="status"><Chip tone="ok" size="sm">Saved{saveReload?.saves === saves ? ` · Reloaded in ${saveReload.ms} ms` : ""} <Kbd>{formatShortcut("Mod+S")}</Kbd></Chip></span>}
                <Button onClick={save}>Save</Button>
              </>
            )}
            {showCompose && noCode && host.model && (
              <Button kind="primary" title="Chat beside the live app" onClick={() => setWorking(true)}>Change it by chatting</Button>
            )}
            <Button disabled={!history.current.canUndo} onClick={() => step("undo")}>Undo</Button>
            <Button disabled={!history.current.canRedo} onClick={() => step("redo")}>Redo</Button>
          </div>
        </header>
        <div ref={partRef} class="bd-body">
          {fanOutLab && fanning
            ? (fanOutMod
              ? <fanOutMod.FanOut key={fanStart?.n ?? 0} draft={draft} start={fanStart?.start ?? null} newId={uniqueId}
                  onApply={applyDrafted} onKeep={keepFanned} onClose={() => void closeWay(() => { setFanning(false); setFanStart(null); })}
                  onUsed={(said) => { setFanning(false); setFanStart(null); setFanSaid(said); setPane("compose"); }}
                  preview={previewMod ? (d) => <previewMod.PreviewPane draft={d} theme={theme} onTheme={setTheme} active only={previewTabs(d)[0]} /> : undefined} />
              : <Loading />)
            : rapidLab && rapiding
            ? (rapidMod
              ? <rapidMod.Rapid draft={draft} initial={host.prefill} onApply={applyDrafted} onClose={() => void closeWay(() => setRapiding(false))}
                  onUsed={(v) => { setRapiding(false); setPicked(`${v.title}, ${v.page.charAt(0).toLowerCase()}${v.page.slice(1)}`); setPane("compose"); }}
                  preview={previewMod ? (d) => <previewMod.PreviewPane draft={d} theme={theme} onTheme={setTheme} active only={previewTabs(d)[0]} /> : undefined} />
              : <Loading />)
            : sentenceLab && sentencing
            ? (sentenceMod
              ? <sentenceMod.SentenceApp draft={draft} ask={host.ask ?? null} fs={host.fs} fsState={fsState} onApply={applyDrafted} onTaken={takeFolder}
                  onPublished={(said) => { setSentencing(false); setPublished(said); setPane("compose"); }} onClose={() => void closeWay(() => setSentencing(false))}
                  preview={previewMod ? (d) => <previewMod.PreviewPane draft={d} theme={theme} onTheme={setTheme} active /> : undefined} />
              : <Loading />)
            : talkLab && talking
            ? (talkMod
              ? <talkMod.SetupTalk draft={draft} ask={host.ask ?? null} onCreate={createTalked} onClose={() => void closeWay(() => setTalking(false))}
                  preview={previewMod ? (d) => <previewMod.PreviewPane draft={d} theme={theme} onTheme={setTheme} active /> : undefined} />
              : <Loading />)
            : <DraftBar quiet={pane !== "compose" || Boolean(draft.app)} draft={draft} ask={host.ask ?? null} initial={host.prefill} onApply={applyDrafted}
                extra={talkLab || sentenceLab || rapidLab || fanOutLab ? (
                  <>
                    {fanOutLab && <Button onClick={() => { setFanSaid(""); setTalking(false); setSentencing(false); setRapiding(false); setFanning(true); }}>Fan out</Button>}
                    {rapidLab && <Button onClick={() => { setPicked(""); setTalking(false); setSentencing(false); setRapiding(true); }}>Rapid</Button>}
                    {sentenceLab && <Button onClick={() => { setPublished(""); setTalking(false); setRapiding(false); setSentencing(true); }}>From a sentence</Button>}
                    {talkLab && <Button onClick={() => { setTalked(false); setSentencing(false); setRapiding(false); setTalking(true); }}>Set up by talking</Button>}
                  </>
                ) : undefined} />}
          {published && pane === "compose" && !sentencing && (
            <Banner class="note" tone="ok" role="status" title="Published for you"
              action={<Button size="sm" onClick={() => setPublished("")}>Done</Button>}>
              {published}
            </Banner>
          )}
          {fanSaid && pane === "compose" && !fanning && (
            <Banner class="note" tone="info" role="status" title="From Fan out"
              action={<Button size="sm" onClick={() => setFanSaid("")}>Done</Button>}>
              {fanSaid}
            </Banner>
          )}
          {!fanOutLab && fanStart && pane === "compose" && (
            <Banner class="note" tone="info" role="status" title={`${fanStart.start.lines.length === 1 ? "A line" : `${fanStart.start.lines.length} lines`} to make, from ${fanStart.start.from?.title || "another app"}`}
              action={<Button size="sm" onClick={() => setFanStart(null)}>Not now</Button>}>
              Fan out makes an app for each line, side by side. It's in Labs and off: turn on Fan out in Settings › Advanced › Labs and they'll be made here.
            </Banner>
          )}
          {picked && pane === "compose" && !rapiding && (
            <Banner class="note" tone="info" role="status" title="This take is now your draft"
              action={<Button size="sm" onClick={() => setPicked("")}>Done</Button>}>
              {picked}. Change anything here, or describe a change above.
            </Banner>
          )}
          {talked && pane === "compose" && !talking && (
            <Banner class="note" tone="info" role="note" title="Set up in the conversation"
              action={<Button size="sm" onClick={() => setTalked(false)}>Looks right</Button>}>
              The template, the name, where it shows up and what it may use come from what you said. Check them here and change anything before you publish.
            </Banner>
          )}
          {!storage.durable && (
            <p class="strip" role="status">
              {storage.error
                ? `Could not save to storage (${storage.error}). Drafts are kept for this session only until a save succeeds.`
                : "Drafts are kept for this session only: storage is not available here."}
            </p>
          )}

          {pane === "visual" && draft.app && <EmptyPanel title="This app is changed in the chat" body="Say what should change, or press Edit above the app to change a part by hand." action={{ label: "Back to chat", onClick: () => setWorking(true) }} />}
          {pane === "visual" && !draft.app && <VisualStudio draft={draft} set={edit} store={host.store} actions={loadedActions} onPreview={() => setPane("code")} pour={pourOn} />}

          {pane === "workshop" && hasWorkshop && (
            workshopMod && workshopStore
              ? <workshopMod.Workshop store={workshopStore} firstLook={firstLook} />
              : <Loading what="Loading workshop…" />
          )}

          {showCompose && (
            <section class="bd-cols" aria-label="Set up your app">
              {composeMod ? (
                <>
                  <div class="bd-col">
                    {!draft.app && <div class="panel">
                      <div class="ph"><h2 class="cap-t">Template</h2><span class="grow" /><Button size="sm" onClick={() => { setMakerStart(null); fromStart.current = false; setStarting(true); }}>New…</Button></div>
                      <composeMod.BlueprintPicker current={draft.blueprint} onPick={pick} />
                      <ul class="hl" aria-label="What this template does">{b.highlights.map((h) => <li key={h}><Icon name="check" size={12} />{h}</li>)}</ul>
                    </div>}
                    <div class="panel"><h2 class="cap-t">App</h2><composeMod.Details draft={draft} set={edit} issues={issues} /></div>
                    {!draft.app && <div class="panel"><h2 class="cap-t">Where it shows up</h2><composeMod.Surfaces draft={draft} set={edit} /></div>}
                  </div>
                  <div class="bd-col">
                    <div class="panel">
                      <div class="ph"><h2 class="cap-t">Preview</h2><span class="grow" /><span class="muted small bd-ver">{draft.app ? `Version ${versionNow(draft.app)}` : draft.version} · draft</span></div>
                      {previewMod
                        ? <previewMod.PreviewPane draft={draft} theme={theme} onTheme={setTheme} active saves={saves} onSaveReload={setSaveReload} />
                        : <Loading what="Loading preview…" />}
                    </div>
                  </div>
                  <div class="bd-col">
                    <div class="panel">
                      <div class="ph"><h2 class="cap-t">What it can access</h2></div>
                      {!draft.app && <composeMod.Permissions draft={draft} set={edit} />}
                      <composeMod.ReviewCard draft={draft} />
                    </div>
                    <div class="row-gap"><span class="grow" /><Button size="sm" onClick={() => setPane("ship")}>Export a copy…</Button></div>
                  </div>
                </>
              ) : <div class="panel"><Loading what="Loading composer…" /></div>}
              {starting && composeMod && (
                <composeMod.StartNew
                  draft={draft}
                  onCreate={createNew}
                  onClose={closeStarting}
                  model={host.model}
                  themeNow={theme}
                  onTheme={host.onTheme}
                  addonTargets={addonTargets}
                  initialKind={makerStart?.kind ?? null}
                  initialBlueprint={makerBlueprint}
                  {...(makerStart?.app || makerStart?.point ? { initialTarget: { ...(makerStart.app ? { app: makerStart.app } : {}), ...(makerStart.point ? { point: makerStart.point } : {}) } } : {})}
                  {...(makerStart?.theme ? { initialThemeId: makerStart.theme } : {})}
                  {...(host.starters ? { savedThemes: () => listSavedThemes(host.starters!) } : {})}
                  {...(liveCards && host.openView ? { liveCard: (t) => host.openView?.(t) } : {})}
                  {...(kitLab || host.kits ? { boardKits: { shelf: host.kits ?? null, ...(host.kitTeam ? { team: host.kitTeam } : {}), ...(kitLab ? {} : { off: true }) } } : {})}
                />
              )}
            </section>
          )}

          {showCode && (
            <div class="bd-split" onKeyDown={onCodeKey}>
              <section class="panel grow-p" aria-label="Code">
                <div class="ph">
                  <h2 class="cap-t">{lens === "build" ? "Code" : "manifest.json"}</h2>
                  <span class="grow" />
                  <Segmented<Lens> label="Show" value={lens} onChange={setLens} items={[{ value: "build", label: "Code" }, { value: "manifest", label: "Manifest" }]} />
                </div>
                {onlyRead
                  ? (
                    <div class="editor">
                      <div class="ed-bar"><span class="muted">{onlyRead.says}</span><CopyButton text={() => onlyRead.text} label={`Copy ${onlyRead.name}`} word={onlyRead.copy} /></div>
                      <pre class="code mono ro" tabIndex={0} aria-label={`${onlyRead.name}, read only`}>{onlyRead.text}</pre>
                    </div>
                  )
                  : codeMod
                    ? <codeMod.CodeEditor draft={draft} set={edit} issues={issues} file={file} onFile={setFile} />
                    : <Loading what="Loading editor…" />}
                {draft.app?.lastReply !== undefined && (
                  <details class="bd-last">
                    <summary>Last reply</summary>
                    <pre class="code mono ro" tabIndex={0} aria-label="Last reply, read only">{draft.app.lastReply}</pre>
                  </details>
                )}
              </section>
              <div class="panel">
                {previewMod
                  ? <previewMod.PreviewPane draft={draft} theme={theme} onTheme={setTheme} active saves={saves} onSaveReload={setSaveReload} />
                  : <Loading what="Loading preview…" />}
              </div>
            </div>
          )}

          {showWidget && (draft.app
            ? <EmptyPanel title="Its widget is made in the chat" body="Say what the Dashboard should show of this app. About this app lists what it shows there now." action={{ label: "Back to chat", onClick: () => setWorking(true) }} />
            : offered.includes("widget")
            ? <div class="panel"><WidgetDesigner draft={draft} set={edit} />{previewMod ? <previewMod.PreviewPane draft={draft} theme={theme} onTheme={setTheme} active only="widget" /> : <Loading what="Loading preview…" />}</div>
            : <EmptyPanel title="This app has no widget yet" body={b.offers.includes("widget") ? "A widget is the small tile the Dashboard draws from your app's data." : `${b.title} does not offer a widget. Pick a template that does in Set up your app.`} action={b.offers.includes("widget") ? { label: "Add a widget", onClick: () => edit(toggleSurface(draft, "widget", true)) } : undefined} />)}

          {showBot && (offered.includes("simulator")
            ? <div class="panel">{previewMod ? <previewMod.PreviewPane draft={draft} theme={theme} onTheme={setTheme} active only="simulator" /> : <Loading what="Loading preview…" />}</div>
            : <EmptyPanel title="This app has no bot yet" body={b.offers.includes("bot") ? "Turn the bot on to try its conversation here." : `${b.title} does not offer a bot. Pick a template that does in Set up your app.`} action={b.offers.includes("bot") ? { label: "Add a bot", onClick: () => edit(toggleSurface(draft, "bot", true)) } : undefined} />)}

          {pane === "problems" && <div class="panel">
            {composeMod && <composeMod.ReviewCard draft={draft} />}
            <Problems issues={issues} onFix={onFix} onFixAll={onFixAll} />
          </div>}

          {showReadiness && <div class="panel">{ready && <ReadinessCard result={ready} onFix={onFix} />}{better && (better.length > 0 || pageOf(settled) !== null) && <ImprovementsCard found={better} onFix={onImprove} />}</div>}

          {showShip && (
            <div class="panel">
              {shipMod
                ? <shipMod.Ship draft={draft} settled={settled} issues={issues} fs={host.fs} fsState={fsState} set={firstLook ? edit : undefined}
                    onTaken={takeFolder} openLibrary={openLibrary} onImportBot={host.importBot}
                    openAgent={host.openView ? () => host.openView?.({ app: "dev.mini.agent", view: "main", params: { tab: "bots" } }) : undefined} />
                : <Loading what="Loading export…" />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** "Made together by Ana, Kenji and Jun": one quiet line under the app's name; every name in its title when it says "and 3 more". */
function MadeTogether({ names }: { names: readonly string[] }) {
  const all = madeTogetherText(names, names.length);
  const shown = madeTogetherText(names);
  return (
    <p class="bd-made-together muted small" title={all}>
      <Icon name="users" size={12} />
      {shown === all ? <span class="bd-made-together-words">{all}</span> : <><span class="bd-made-together-words" aria-hidden="true">{shown}</span><span class="sr-only">{all}</span></>}
    </p>
  );
}
