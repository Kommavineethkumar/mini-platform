// Labs: new ideas from the Mini design hub that are built but off until the person turns them on (Settings › Labs).
// Each lab has one switch. Shell-side labs are core settings (`labs.<id>`); a lab that lives inside an app (the Agent,
// the Browser) is that app's own manifest setting, so the app can read it without asking the shell. A switch is off
// by default unless its lab is marked `defaultOn` (fully working, nothing waiting on the host, and it never lets the
// Agent do more without asking); a missing or malformed value reads as that default, and the person can always turn
// it off in Settings › Labs.
import * as MINI from "@mini/types/appIds";
import {
  // sorted:begin
  SPOKEN_COMMANDS_KEY,
  labA11yPreview,
  labAcrossDay,
  labAddonPerf,
  labAgentIds,
  labAttention,
  labBackdrop,
  labBar,
  labBarAnswers,
  labBaton,
  labCables,
  labCairn,
  labChromeOnDemand,
  labCircleIt,
  labClosedTabs,
  labCommons,
  labCopyCall,
  labCueSheet,
  labCustoms,
  labDashWrite,
  labDeskHour,
  labDeskTab,
  labDoor,
  labDrift,
  labEngineSites,
  labFifteen,
  labFileDrag,
  labFledge,
  labFocusDim,
  labFork,
  labGlance,
  labGlide,
  labGravity,
  labGrow,
  labHyper,
  labIntentTile,
  labIslandControls,
  labJournal,
  labKeepWidget,
  labKeptOnHome,
  labKin,
  labKind,
  labLanes,
  labLeash,
  labLibBlocked,
  labLibRollBack,
  labMakeApp,
  labMaterials,
  labMise,
  labMolt,
  labMoving,
  labNextThing,
  labOpenLinks,
  labOtherSchedules,
  labPagesAcross,
  labPair,
  labPaper,
  labPhoneShell,
  labPhoneToday,
  labPieces,
  labPoint,
  labPointLive,
  labPointerTail,
  labPremended,
  labProjectDesk,
  labProjectEvents,
  labProjects,
  labQuiet,
  labRecall,
  labRecdo,
  labReceipt,
  labReel,
  labRehearse,
  labRemoteHand,
  labRim,
  labRunCard,
  labSayIt,
  labSayLand,
  labSeams,
  labSeasons,
  labSendPlace,
  labSiteCards,
  labSitesWait,
  labStreet,
  labSurface,
  labTabCards,
  labTabletRooms,
  labTalkpoint,
  labTape,
  labTide,
  labTideLine,
  labTideSnooze,
  labTilt,
  labTouch,
  labTypedFields,
  labUnfold,
  labWentTo,
  labWidgetGlance,
  labWinPicture,
  labWipe,
  labZoomOut,
  labsKnown,
  // sorted:end
} from "./labSignals";
import { formatShortcut } from "@mini/kit";
import { api } from "../api/client";
import type { LabGuestApp, LabPart } from "./labPlaces";
import { appById, appInventoryRefresh, boot, eventTaps, isAuxiliaryWindow, readSetting } from "./store";

// One id to a line and in order, so that two labs added at the same time merge without a clash (tools/sorted-lines.mjs).
export type LabId =
  // sorted:begin
  | "a11ypreview"
  | "acrossday"
  | "actionitems"
  | "activity"
  | "addonperf"
  | "afterfail"
  | "afterpull"
  | "afterwards"
  | "agentids"
  | "agree"
  | "annotate"
  | "another"
  | "appdates"
  | "appnotes"
  | "appopens"
  | "apppics"
  | "apprealpreview"
  | "appsends"
  | "appsources"
  | "askabout"
  | "askfolder"
  | "asknotes"
  | "asks"
  | "askwhere"
  | "attention"
  | "awayrecap"
  | "backdrop"
  | "bar"
  | "baranswers"
  | "baton"
  | "besthours"
  | "blockersstay"
  | "blockplan"
  | "boardkits"
  | "boardmap"
  | "boardpages"
  | "boardtalk"
  | "boardthings"
  | "boardtime"
  | "boardtimer"
  | "borrow"
  | "bothviews"
  | "branchwork"
  | "breakout"
  | "bring"
  | "bringback"
  | "buildalong"
  | "cables"
  | "cairn"
  | "calmboard"
  | "calmroom"
  | "capitalwords"
  | "cardlinks"
  | "catchUp"
  | "catchmeup"
  | "catchup"
  | "chaptertime"
  | "cheer"
  | "chromeond"
  | "circleit"
  | "cleanpapers"
  | "clearcopies"
  | "closedtabs"
  | "cmdlist"
  | "codeguides"
  | "codehelp"
  | "codeleftoff"
  | "codemap"
  | "codenotes"
  | "codetodos"
  | "coins"
  | "columnroom"
  | "comesround"
  | "commitfiles"
  | "commons"
  | "compare"
  | "comparefiles"
  | "comparepages"
  | "comparesources"
  | "cookienotices"
  | "copilot"
  | "copyacross"
  | "copycall"
  | "copytable"
  | "costsplit"
  | "coverpdf"
  | "coversecrets"
  | "creativecommands"
  | "creativefind"
  | "creativeprofile"
  | "creativesound"
  | "crew"
  | "crmotion"
  | "cuesheet"
  | "cursorchat"
  | "customs"
  | "cutout"
  | "darkpages"
  | "dashwrite"
  | "database"
  | "datedone"
  | "datetime"
  | "dayload"
  | "dayparts"
  | "daysaway"
  | "decide"
  | "designpick"
  | "deskhour"
  | "desktab"
  | "desktop"
  | "diagram"
  | "door"
  | "doorway"
  | "doorwaycreative"
  | "dotvote"
  | "draw"
  | "drift"
  | "droplet"
  | "dueahead"
  | "during"
  | "earliertimes"
  | "edgemarks"
  | "editpicture"
  | "edittogether"
  | "editwords"
  | "elsewhere"
  | "endearly"
  | "enginesites"
  | "eventtasks"
  | "everyonesday"
  | "faces"
  | "fanout"
  | "fanoutcreative"
  | "fifteen"
  | "filechanges"
  | "filecollections"
  | "filedrag"
  | "filefinder"
  | "fileflags"
  | "filehistory"
  | "filelines"
  | "filemake"
  | "filenames"
  | "fileovertime"
  | "filepreviews"
  | "fileproblems"
  | "filerules"
  | "filesgit"
  | "filespace"
  | "filestable"
  | "filestart"
  | "filestory"
  | "filetables"
  | "filetree"
  | "fileviews"
  | "filldetails"
  | "fillhours"
  | "fillsign"
  | "findSaid"
  | "findnames"
  | "findnote"
  | "findtime"
  | "firstlook"
  | "fittasks"
  | "fledge"
  | "floor"
  | "flow"
  | "focusdim"
  | "focusframe"
  | "focusgoal"
  | "focustasks"
  | "foldercheckpoint"
  | "foldernote"
  | "foldersetup"
  | "follow"
  | "followhost"
  | "followup"
  | "fork"
  | "formblanks"
  | "framehop"
  | "games"
  | "genui"
  | "getready"
  | "gitchanges"
  | "givefloor"
  | "glance"
  | "glide"
  | "gothrough"
  | "gravity"
  | "grid"
  | "grow"
  | "hands"
  | "healthweeks"
  | "heard"
  | "helper"
  | "helperstory"
  | "herealready"
  | "hideparts"
  | "holdfocus"
  | "holdmove"
  | "hostnotes"
  | "hostplan"
  | "hourtargets"
  | "huddle"
  | "hyper"
  | "ideas"
  | "inboxbrief"
  | "intenttile"
  | "invite"
  | "islandcc"
  | "journal"
  | "jsonview"
  | "keepdates"
  | "keepwidget"
  | "keptlists"
  | "keptonhome"
  | "keyfacts"
  | "kin"
  | "kind"
  | "kudos"
  | "lanelife"
  | "lanes"
  | "lantern"
  | "laser"
  | "launchcard"
  | "learnwords"
  | "leash"
  | "leftoff"
  | "libblocked"
  | "librollback"
  | "lightup"
  | "linecomments"
  | "linestory"
  | "lineup"
  | "listnotes"
  | "liveahead"
  | "liveboard"
  | "livecards"
  | "livedoor"
  | "livedraw"
  | "livemarks"
  | "livenotify"
  | "livewindow"
  | "livewindownotes"
  | "lobby"
  | "localsite"
  | "logview"
  | "look"
  | "lookcloser"
  | "lookphotos"
  | "loops"
  | "makeapp"
  | "mapfaces"
  | "marks"
  | "materials"
  | "measure"
  | "mediacards"
  | "messagesbrief"
  | "mise"
  | "moldtalk"
  | "molt"
  | "morekinds"
  | "movewords"
  | "moving"
  | "namesoff"
  | "newhere"
  | "newsshort"
  | "nextSteps"
  | "nextstep"
  | "nextthing"
  | "nexttotasks"
  | "nightcrew"
  | "nocode"
  | "notebook"
  | "notecards"
  | "notecomments"
  | "noteconnections"
  | "noteformat"
  | "notelook"
  | "noteparts"
  | "notepictures"
  | "notereads"
  | "notesteps"
  | "notetables"
  | "notetemplates"
  | "notetodos"
  | "occasions"
  | "openerrors"
  | "openlinks"
  | "otherschedules"
  | "otherways"
  | "outandback"
  | "outline"
  | "outputfilter"
  | "outsideboards"
  | "overdays"
  | "pageafter"
  | "pagebeside"
  | "pagechecks"
  | "pageguide"
  | "pagelinks"
  | "pagelook"
  | "pageoffers"
  | "pagesacross"
  | "pagewatch"
  | "pagewords"
  | "pair"
  | "paper"
  | "papertag"
  | "park"
  | "parkthought"
  | "partcode"
  | "parts"
  | "passon"
  | "pdfchanges"
  | "pdfechoes"
  | "pdfpages"
  | "pdfreferences"
  | "pdfreviewmarks"
  | "peek"
  | "phonepresent"
  | "phoneshell"
  | "phonetoday"
  | "picknotes"
  | "pickseveral"
  | "picturesready"
  | "pieces"
  | "pins"
  | "planactual"
  | "plandayhours"
  | "plannednext"
  | "plansmove"
  | "plansteps"
  | "plantoday"
  | "play"
  | "player"
  | "pocket"
  | "point"
  | "pointSets"
  | "pointat"
  | "pointers"
  | "pointertail"
  | "pointlive"
  | "policyread"
  | "pond"
  | "porthole"
  | "ports"
  | "pour"
  | "pourbuilder"
  | "pourcreative"
  | "practice"
  | "premended"
  | "present"
  | "printnote"
  | "projectdesk"
  | "projectevents"
  | "projects"
  | "pulledaway"
  | "quickinsert"
  | "quicklook"
  | "quiet"
  | "quietcards"
  | "quietdial"
  | "rapid"
  | "reactions"
  | "readaloud"
  | "readingtable"
  | "readinside"
  | "readto"
  | "recall"
  | "recdo"
  | "receipt"
  | "recipeideas"
  | "recipeshere"
  | "recipewhen"
  | "reel"
  | "rehearse"
  | "relatednotes"
  | "remix"
  | "remotehand"
  | "repeatrun"
  | "repeatweek"
  | "replacefiles"
  | "replay"
  | "restofday"
  | "reveal"
  | "review"
  | "reviewthrough"
  | "rewind"
  | "reword"
  | "rim"
  | "river"
  | "rollcall"
  | "round"
  | "roundup"
  | "routineweek"
  | "runandfix"
  | "runcard"
  | "rundetail"
  | "runerrors"
  | "runtime"
  | "saidanddone"
  | "sametab"
  | "sayedit"
  | "sayitshort"
  | "sayland"
  | "scripts"
  | "seams"
  | "seasons"
  | "secondclock"
  | "seevalue"
  | "sendplace"
  | "sentenceapp"
  | "sessionlooks"
  | "sessionnote"
  | "setuptalk"
  | "severaltasks"
  | "shades"
  | "sharedfiles"
  | "sharefree"
  | "sinceyou"
  | "sitecards"
  | "siteswait"
  | "smallpdf"
  | "sorttogether"
  | "speakernotes"
  | "spendpace"
  | "spotlight"
  | "sprout"
  | "stacks"
  | "stain"
  | "steady"
  | "stepfails"
  | "stepnarrate"
  | "stickers"
  | "stickycmd"
  | "stream"
  | "street"
  | "study"
  | "studyreview"
  | "surface"
  | "tabcards"
  | "tableask"
  | "tablemath"
  | "tabletrooms"
  | "tactile"
  | "tagbots"
  | "take"
  | "talkpoint"
  | "tallies"
  | "tape"
  | "taskcode"
  | "taskline"
  | "taskseverywhere"
  | "tasksfromlist"
  | "teammarks"
  | "teamnote"
  | "teamspace"
  | "templates"
  | "termatwork"
  | "termcard"
  | "termdrop"
  | "termsay"
  | "termsetups"
  | "termsexplained"
  | "testagent"
  | "testcompare"
  | "testpretend"
  | "testrows"
  | "testwatch"
  | "thumbreach"
  | "tide"
  | "tideline"
  | "tidesnooze"
  | "tidytags"
  | "tidyup"
  | "tilt"
  | "timesplit"
  | "tipscreative"
  | "todaynote"
  | "todos"
  | "todowho"
  | "together"
  | "togetherbuilder"
  | "touch"
  | "trailbuilder"
  | "trailcanvas"
  | "trailcreative"
  | "translate"
  | "turn"
  | "twofiles"
  | "typedfields"
  | "typedkept"
  | "typeevent"
  | "typeset"
  | "undotogether"
  | "unfold"
  | "versions"
  | "videonotes"
  | "voice"
  | "wakelater"
  | "walkboard"
  | "walkcheckin"
  | "warmups"
  | "watchwork"
  | "weekahead"
  | "weekboard"
  | "weekreview"
  | "weekwent"
  | "welcome"
  | "wentto"
  | "whatholds"
  | "wherechanged"
  | "whohasroom"
  | "whosin"
  | "widgetglance"
  | "winpicture"
  | "wipe"
  | "words"
  | "workhours"
  | "workspacehistory"
  | "worktreeseed"
  | "wrapup"
  | "wrapupcreative"
  | "xray"
  | "yourpage"
  | "zipfiles"
  | "zoom"
  | "zoomout"
  // sorted:end
;

export type LabSwitch =
  | { kind: "core"; key: string }
  | { kind: "app"; app: LabApp; key: string };

export interface Lab {
  id: LabId;
  /** What it is, in plain words. The design hub's own name for it stays a search word (pages/settings/search.ts). */
  name: string;
  /** One sentence: what turning it on does. Said here only by a lab with no line in state/labShort.ts; the others have it in state/labsTold.ts, read with `labTold`. */
  sentence?: string;
  /** Where to look once it is on. Said beside `sentence`. */
  where?: string;
  switch: LabSwitch;
  /**
   * The group it sits in on the Labs page: an app, or a part of Mini (state/labPlaces.ts). A lab with a core switch says it;
   * a lab kept in an app's settings is in that app's group without saying so, and says it only to sit somewhere else.
   */
  place?: LabPlace;
  /** On until the person turns it off. */
  defaultOn?: boolean;
  /** Older switches this one took the place of. Until the person moves this one it reads on while any of them is on; the app reads them the same way. */
  was?: readonly string[];
  /**
   * Another lab of the same app that brings this one: it follows that one until the person moves this switch, and keeps their
   * choice from then on. The app reads it the same way, and its manifest gives the setting no default.
   */
  comesWith?: LabId;
  /** Another lab this one builds on, in Mini or in another app: it does nothing until that one is on too, and Labs says so and offers to turn it on. */
  alsoNeeds?: LabId;
  /** Another lab that does as well as `alsoNeeds`: with either one on, this lab works. */
  orNeeds?: LabId;
  /** When only part of this lab builds on `alsoNeeds`, that part ("arrows and scribbles"): Labs says only it waits, and the rest works. */
  alsoNeedsFor?: string;
}

export const AGENT_APP = MINI.agent;
export const BROWSER_APP = MINI.browser;
export const CANVAS_APP = MINI.canvas;
export const BUILDER_APP = MINI.builder;
export const CREATIVE_APP = MINI.creative;
export const PORTAL_APP = MINI.portal;
export const TERMINAL_APP = MINI.terminal;
export const CAPITAL_APP = MINI.capital;
export const SCHEDULE_APP = MINI.schedule;
export const SYSMON_APP = MINI.sysmon;
export const MOLDABLE_APP = MINI.moldable;
export const REMOTE_APP = MINI.remote;
export const VOICE_APP = MINI.voice;
export const READER_APP = MINI.reader;
export const RECIPES_APP = MINI.recipes;
export const ARTICLES_APP = MINI.articles;
export const TESTING_APP = MINI.testing;
export const EDITOR_APP = MINI.editor;
export const FILES_APP = MINI.files;
export const NOTES_APP = MINI.notes;
export const FOCUS_APP = MINI.focus;
export const TEAMBOARD_APP = MINI.teamboard;
export const CHECKIN_APP = MINI.checkin;
export const DASHBOARD_APP = MINI.dashboard;

/** Builder's id under the name First look uses (FirstLook.tsx). */
export const BUILDER_LAB_APP = BUILDER_APP;

/**
 * The apps that own a lab switch, by the name Mini shows them under. A lab's switch can only name an app listed here
 * (`LabApp`), so a lab in a new app does not compile until the app has a name to show.
 */
export const LAB_APP_NAMES = { [AGENT_APP]: "Agent", [BROWSER_APP]: "Browser", [CANVAS_APP]: "Canvas", [BUILDER_APP]: "Builder", [CREATIVE_APP]: "Creative", [MOLDABLE_APP]: "Moldable", [PORTAL_APP]: "Portal", [TERMINAL_APP]: "Terminal", [CAPITAL_APP]: "Capital", [SCHEDULE_APP]: "Schedule", [SYSMON_APP]: "System Monitor", [REMOTE_APP]: "Remote", [VOICE_APP]: "Voice", [READER_APP]: "Reader", [EDITOR_APP]: "Editor", [FILES_APP]: "Files", [NOTES_APP]: "Notes", [FOCUS_APP]: "Focus", [TEAMBOARD_APP]: "Board", [CHECKIN_APP]: "Check-ins", [DASHBOARD_APP]: "Dashboard", [RECIPES_APP]: "Recipes", [ARTICLES_APP]: "Articles", [TESTING_APP]: "Tests" } as const;
export type LabApp = keyof typeof LAB_APP_NAMES;

/** A group on the Labs page: a part of Mini itself, or an app. */
export type LabPlace = LabPart | LabApp | LabGuestApp;
/** Where a lab sits on the Labs page. Undefined only for a core lab that forgot to say (the page still lists it; a test fails). */
export const labPlaceOf = (lab: Lab): LabPlace | undefined => lab.place ?? (lab.switch.kind === "app" ? lab.switch.app : undefined);

/**
 * The app a lab needs that is not installed here, by name, or null. An app lab keeps its switch in that app's settings,
 * so without the app there is nothing to read or turn on. `installed` is null while the app list has not loaded.
 */
export function labNeeds(lab: Lab, installed: ReadonlySet<string> | null): string | null {
  if (lab.switch.kind !== "app" || !installed || installed.has(lab.switch.app)) return null;
  return LAB_APP_NAMES[lab.switch.app];
}

/** In the order of the hub's final ranking (CRITIQUE.md §8.3). */
/** The most labs that may be on by default; docs/design/default-surface.md publishes the same number and a test pins both. */
export const DEFAULT_ON_LAB_CAP = 10;

export const LABS: readonly Lab[] = [
  {
    id: "stain",
    name: "Warn before web text is sent",
    switch: { kind: "app", app: AGENT_APP, key: "labsStain" },
  },
  {
    id: "hands",
    name: "Pause the Agent's pointer",
    switch: { kind: "app", app: BROWSER_APP, key: "labsHands" },
  },
  {
    id: "kin",
    name: "Related tabs",
    defaultOn: true,
    switch: { kind: "core", key: "labs.kin" },
    place: "sidebar",
  },
  {
    id: "point",
    name: "Change it by pointing",
    switch: { kind: "core", key: "labs.point" },
    place: "look",
    defaultOn: true,
  },
  // Change it by pointing, in place: its own switch, off, because it changes an app's settings from a new place and has not
  // been seen working in a running Mini yet (frame/layoutEdit/pointAppControls.ts). Needs "Change it by pointing" on.
  {
    id: "pointlive",
    name: "Change app settings by pointing",
    switch: { kind: "core", key: "labs.pointlive" },
    place: "look",
    alsoNeeds: "point",
  },
  {
    id: "paper",
    name: "Lend or copy a pane",
    switch: { kind: "core", key: "labs.paper" },
    place: "panes",
  },
  {
    id: "customs",
    name: "Keep each room's memory apart",
    switch: { kind: "core", key: "labs.customs" },
    place: AGENT_APP,
  },
  {
    id: "touch",
    name: "What an app can reach",
    switch: { kind: "core", key: "labs.touch" },
    place: "privacy",
    defaultOn: true,
  },
  {
    id: "bar",
    name: "App commands first in the command bar",
    switch: { kind: "core", key: "labs.bar" },
    place: "commands",
    defaultOn: true,
  },
  // Round twenty-one: a read-only action's answer stays under the app's commands in the bar. Off until it has been
  // seen working in a running Mini (frame/palette/barAnswers.ts). Needs "The bar knows the pane" on.
  {
    id: "baranswers",
    name: "Recent answers in the bar",
    switch: { kind: "core", key: "labs.baranswers" },
    place: "commands",
    alsoNeeds: "bar",
  },
  {
    id: "premended",
    name: "Errors in plain words",
    switch: { kind: "core", key: "labs.premended" },
    place: "notices",
    defaultOn: true,
  },
  {
    id: "recall",
    name: "Find an earlier layout",
    switch: { kind: "core", key: "labs.recall" },
    place: "history",
  },
  {
    id: "seams",
    name: "Remember what moved between panes",
    switch: { kind: "core", key: "labs.seams" },
    place: "panes",
  },
  // The hand-offs' own memory (state/wentTo.ts, CONTRACT § 3.8 "Went to"). Core, because only the shell sees who sent what where; it grew
  // from the seams' ledger, which is per pane and per session. Off by default: it keeps something between sessions.
  {
    id: "wentto",
    name: "Remember where you sent things",
    switch: { kind: "core", key: "labs.wentto" },
    place: "commands",
  },
  // frame/sendElsewhere.ts, CONTRACT § 3.8 "To another project". Core: only the shell knows the person's other places.
  {
    id: "sendplace",
    name: "Send to another project",
    switch: { kind: "core", key: "labs.sendplace" },
    place: "commands",
  },
  {
    id: "gravity",
    name: "Sort tabs by how much you use them",
    switch: { kind: "core", key: "labs.gravity" },
    place: "sidebar",
    defaultOn: true,
  },
  {
    id: "askwhere",
    name: "Answer a site under its address",
    switch: { kind: "app", app: BROWSER_APP, key: "labsAskWhere" },
  },
  {
    id: "replay",
    name: "Rewind an Agent chat",
    switch: { kind: "app", app: AGENT_APP, key: "labsReplay" },
  },
  {
    id: "tide",
    name: "Notices that wait while you read",
    defaultOn: true,
    switch: { kind: "core", key: "labs.tide" },
    place: "notices",
  },
  // Round twenty-two: a request's toast under Tide can only be answered or snoozed, with its wait shown. It takes away
  // the close button, so it is off until it has been seen in a running Mini (state/requestSnooze.ts). Needs Tide on.
  {
    id: "tidesnooze",
    name: "Requests wait for an answer",
    switch: { kind: "core", key: "labs.tidesnooze" },
    place: "notices",
    alsoNeeds: "tide",
  },
  {
    id: "tideline",
    name: "Missed notices",
    switch: { kind: "core", key: "labs.tideline" },
    place: "notices",
  },
  {
    id: "copycall",
    name: "See the command behind an action",
    switch: { kind: "core", key: "labs.copycall" },
    place: "commands",
  },
  {
    id: "hyper",
    name: "A spare key for shortcuts",
    switch: { kind: "core", key: "labs.hyper" },
    place: "commands",
  },
  {
    id: "cairn",
    name: "A note when you leave a pane",
    switch: { kind: "core", key: "labs.cairn" },
    place: "history",
  },
  {
    id: "journal",
    name: "A diary of your day",
    switch: { kind: "core", key: "labs.journal" },
    place: "sidebar",
  },
  {
    id: "receipt",
    name: "What Mini keeps on this device",
    switch: { kind: "core", key: "labs.receipt" },
    place: "privacy",
    defaultOn: true,
  },
  // Not from the hub's ranking: a design post's gesture (drag onto the tab in front to split, tap to go back to one pane).
  {
    id: "pair",
    name: "Drag two apps together",
    switch: { kind: "core", key: "labs.pair" },
    place: "sidebar",
  },
  {
    id: "stream",
    name: "Notes as one timeline",
    switch: { kind: "app", app: AGENT_APP, key: "labsStream" },
  },
  {
    id: "talkpoint",
    name: "Talk and point",
    switch: { kind: "core", key: "labs.talkpoint" },
    place: VOICE_APP,
  },
  {
    id: "mise",
    name: "Get panes ready for a meeting",
    switch: { kind: "core", key: "labs.mise" },
    place: "history",
  },
  {
    id: "moving",
    name: "Move in from another browser",
    switch: { kind: "core", key: "labs.moving" },
    place: "start",
  },
  {
    id: "tape",
    name: "Rewind the desk",
    switch: { kind: "core", key: "labs.tape" },
    place: "history",
  },
  // Not from the hub's ranking: a design post's "50 shades of composer" (one message box that changes shape with the run).
  {
    id: "shades",
    name: "Message box that shows the run",
    switch: { kind: "app", app: AGENT_APP, key: "labsShades" },
  },
  // Not from the hub's ranking: a post about agents that subscribe to a board and answer when tagged in a comment.
  {
    id: "tagbots",
    name: "Tag a bot on the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTagBots" },
  },
  {
    id: "crew",
    name: "See the Agent's helpers",
    switch: { kind: "app", app: AGENT_APP, key: "labsCrew" },
  },
  // Not from the hub's ranking: a post showing one helper of an agent session as a calm page (docs/design/agent-helper-story.md).
  // Off: an opened sub-agent is its pills, raw steps and report, and the strip keeps chips for working ones only.
  {
    id: "helperstory",
    name: "A helper's work, told in order",
    switch: { kind: "app", app: AGENT_APP, key: "labsHelperStory" },
  },
  // Not from the hub's ranking: a design canvas's gesture (a comment pinned on an element goes straight to the agent).
  {
    id: "annotate",
    name: "Comments to the Agent",
    switch: { kind: "app", app: CANVAS_APP, key: "labsAnnotate" },
  },
  // Not from the hub's ranking: a design post's before-and-after line that sweeps a redesign in (state/themeWipe.ts).
  {
    id: "wipe",
    name: "New themes sweep across",
    switch: { kind: "core", key: "labs.wipe" },
    place: "look",
  },
  // Not from the hub's ranking: a post about a team reviewing a live prototype together on one canvas.
  {
    id: "review",
    name: "Inspect and comment on shapes",
    switch: { kind: "app", app: CANVAS_APP, key: "labsReviewRound" },
  },
  // Not from the hub's ranking: a whiteboard that drafts a flowchart or mind map from a description.
  {
    id: "diagram",
    name: "Describe a diagram",
    switch: { kind: "app", app: CANVAS_APP, key: "labsDiagram" },
  },
  // The live board's small pill (BoardDock.tsx), on any board: the person's own model answers and does small jobs with the
  // notes (apps/canvas/src/boardAsk.ts). Off: no box, and nothing on a board is sent to a model by it.
  {
    id: "boardtalk",
    name: "Talk to the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsBoardTalk" },
  },
  // A diagram you can follow: select a shape and its arrows carry it forward, step by step (marked.dev, a triage graph).
  {
    id: "flow",
    name: "Follow the flow",
    switch: { kind: "app", app: CANVAS_APP, key: "labsFlow" },
  },
  // The board's dot grid wakes where people work: around your pointer, and around each collaborator (Dribbble, infinite canvases).
  {
    id: "lantern",
    name: "See where everyone points",
    switch: { kind: "app", app: CANVAS_APP, key: "labsLantern" },
  },
  {
    id: "ports",
    name: "Attach a line to a side",
    switch: { kind: "app", app: CANVAS_APP, key: "labsPorts" },
  },
  {
    id: "loops",
    name: "Lines that go back",
    switch: { kind: "app", app: CANVAS_APP, key: "labsLoops" },
  },
  {
    id: "tallies",
    name: "Frame tallies",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTallies" },
  },
  {
    id: "sprout",
    name: "Add the next shape",
    switch: { kind: "app", app: CANVAS_APP, key: "labsSprout" },
  },
  {
    id: "turn",
    name: "Turn by a corner",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTurn" },
  },
  {
    id: "borrow",
    name: "Borrow a look",
    switch: { kind: "app", app: CANVAS_APP, key: "labsBorrow" },
  },
  {
    id: "cursorchat",
    name: "Cursor chat",
    switch: { kind: "app", app: CANVAS_APP, key: "labsCursorChat" },
  },
  {
    id: "laser",
    name: "Laser",
    switch: { kind: "app", app: CANVAS_APP, key: "labsLaser" },
  },
  {
    id: "edgemarks",
    name: "Edge marks",
    switch: { kind: "app", app: CANVAS_APP, key: "labsEdgeMarks" },
  },
  {
    id: "follow",
    name: "Follow along",
    switch: { kind: "app", app: CANVAS_APP, key: "labsFollow" },
    alsoNeeds: "edgemarks",
    orNeeds: "rollcall",
  },
  {
    id: "spotlight",
    name: "Spotlight",
    switch: { kind: "app", app: CANVAS_APP, key: "labsSpotlight" },
  },
  {
    id: "rollcall",
    name: "Roll call",
    switch: { kind: "app", app: CANVAS_APP, key: "labsRollCall" },
  },
  {
    id: "framehop",
    name: "Frame hop",
    switch: { kind: "app", app: CANVAS_APP, key: "labsFrameHop" },
  },
  {
    id: "mapfaces",
    name: "People on the overview",
    switch: { kind: "app", app: CANVAS_APP, key: "labsMapFaces" },
  },
  {
    id: "cheer",
    name: "Quick reactions",
    switch: { kind: "app", app: CANVAS_APP, key: "labsCheer" },
  },
  {
    id: "peek",
    name: "Board peek",
    switch: { kind: "app", app: CANVAS_APP, key: "labsPeek" },
  },
  {
    id: "boardtimer",
    name: "Board timer",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTimer" },
  },
  {
    id: "measure",
    name: "Measure spacing",
    switch: { kind: "app", app: CANVAS_APP, key: "labsMeasure" },
  },
  {
    id: "focusframe",
    name: "Focus a frame",
    switch: { kind: "app", app: CANVAS_APP, key: "labsFocus" },
  },
  {
    id: "dotvote",
    name: "Dot vote",
    switch: { kind: "app", app: CANVAS_APP, key: "labsVote" },
  },
  {
    id: "tidyup",
    name: "Line up",
    switch: { kind: "app", app: CANVAS_APP, key: "labsLineUp" },
  },
  {
    id: "listnotes",
    name: "Notes from a list",
    switch: { kind: "app", app: CANVAS_APP, key: "labsListNotes" },
  },
  {
    id: "outandback",
    name: "Boards as notes, tables and files",
    switch: { kind: "app", app: CANVAS_APP, key: "labsOutAndBack" },
  },
  {
    id: "speakernotes",
    name: "Speaker notes",
    switch: { kind: "app", app: CANVAS_APP, key: "labsSpeakerNotes" },
  },
  {
    id: "boardtime",
    name: "Time on the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsBoardTime" },
  },
  {
    id: "boardthings",
    name: "Cards from your other apps",
    switch: { kind: "app", app: CANVAS_APP, key: "labsThings" },
  },
  {
    id: "boardpages",
    name: "Web pages on a board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsPages" },
  },
  // Not from the hub's ranking: a reference of an agent's background task shown as a card in chat.
  {
    id: "porthole",
    name: "A card for each run",
    switch: { kind: "app", app: AGENT_APP, key: "labsPorthole" },
  },
  // TRUST-SPEC.md 6.12 (step 9c). The host reads the core setting `labs.leash` and only then offers proposals; shortening
  // (a rewind, Not now, an end) works whether it is on or off. Off by default: it is the one lab that can widen a yes.
  {
    id: "leash",
    name: "Suggest more room for the Agent",
    switch: { kind: "core", key: "labs.leash" },
    place: AGENT_APP,
  },
  // host.desktop (crates/mini-desktop/src/desktop.rs, crates/mini-host/src/desktop_gate.rs): an app that declares the
  // programs it wants may read one of their windows through accessibility and press a control or set a field's text. The
  // host reads this switch itself and answers `lab_off` while it is off; a press or a typed value asks every time and
  // "always" is refused. Off by default: it is the first capability that reaches outside Mini's own windows.
  {
    id: "desktop",
    name: "Use other programs, with your OK",
    switch: { kind: "core", key: "labs.desktop" },
    place: "privacy",
  },
  // Not from the hub's ranking: a design post of glowing grain lit by a moving light, parting round a logomark.
  {
    id: "backdrop",
    name: "Theme backdrop",
    switch: { kind: "core", key: "labs.backdrop" },
    place: "look",
  },
  // Not from the hub's ranking: a design post's "Set up with Agent" (a chat that fills a live, editable form beside it).
  {
    id: "setuptalk",
    name: "Set up by talking",
    switch: { kind: "app", app: BUILDER_APP, key: "labsSetupTalk" },
  },
  {
    id: "a11ypreview",
    name: "Try accessibility settings first",
    switch: { kind: "core", key: "labs.a11ypreview" },
    place: "look",
    defaultOn: true,
  },
  {
    id: "seasons",
    name: "Seasons",
    switch: { kind: "core", key: "labs.seasons" },
    place: "topbar",
  },
  // Hub: "One glance, four audiences" (command.html#glance) with "Glance-safe lock" (shell.html#glance-lock) as one of its surfaces.
  {
    id: "glance",
    name: "Hide details when others can see",
    switch: { kind: "core", key: "labs.glance" },
    place: "privacy",
  },
  // Not from the hub's ranking: a post about a window manager whose windows stand on one canvas you glide across.
  {
    id: "glide",
    name: "Glide between apps",
    switch: { kind: "core", key: "labs.glide" },
    place: "panes",
  },
  // Not from the hub's ranking: a post of a "New" callout an app shows once; here an app published to the organisation introduces itself.
  {
    id: "nocode",
    name: "No-code view",
    switch: { kind: "app", app: BUILDER_LAB_APP, key: "labsNoCode" },
    defaultOn: true,
  },
  {
    id: "firstlook",
    name: "A note with a new app version",
    switch: { kind: "app", app: BUILDER_LAB_APP, key: "labsFirstLook" },
  },
  // Not from the hub's ranking: Workload Authorization Grants (an open OAuth profile Anthropic co-authored).
  {
    id: "agentids",
    name: "Agent IDs",
    switch: { kind: "core", key: "labs.agentids" },
    place: AGENT_APP,
  },
  // Not from the hub's ranking: a motion post (a search line whose one word rolls to pick where to look).
  {
    id: "reel",
    name: "Choose where to search",
    switch: { kind: "core", key: "labs.reel" },
    place: "commands",
  },
  // Not from the hub's ranking: a design post where a pinch shrinks a long text in place (semantic zoom). Both use the
  // host's `condense/text`, which only shortens text for display; one switch per app, as each app reads its own.
  {
    id: "zoom",
    name: "Pinch to shorten",
    switch: { kind: "app", app: AGENT_APP, key: "labsZoom" },
  },
  // Study (apps/reader/src/study/; docs/design/reader-study.md), after MarginNote: excerpts of a PDF become cards beside it,
  // under its chapters, and a mind map in Canvas whose nodes go back to their passage.
  {
    id: "study",
    name: "Study",
    switch: { kind: "app", app: READER_APP, key: "labsStudy" },
  },
  // Study review (apps/reader/src/study/recall.ts): MarginNote's flashcards, done on the page. Needs Study.
  {
    id: "studyreview",
    name: "Study review",
    switch: { kind: "app", app: READER_APP, key: "labsRecall" },
    alsoNeeds: "study",
  },
  {
    id: "pdfchanges",
    name: "What changed between two PDFs",
    switch: { kind: "app", app: READER_APP, key: "labsCompare" },
  },
  {
    id: "keyfacts",
    name: "Dates, amounts and duties",
    switch: { kind: "app", app: READER_APP, key: "labsKeyFacts" },
  },
  {
    id: "termsexplained",
    name: "Terms explained",
    switch: { kind: "app", app: READER_APP, key: "labsTerms" },
  },
  {
    id: "pagebeside",
    name: "Keep a page beside",
    switch: { kind: "app", app: READER_APP, key: "labsPageBeside" },
  },
  {
    id: "copytable",
    name: "Copy a table as cells",
    switch: { kind: "app", app: READER_APP, key: "labsCopyTable" },
  },
  {
    id: "pdfreferences",
    name: "See what a reference points to",
    switch: { kind: "app", app: READER_APP, key: "labsReferences" },
  },
  {
    id: "readaloud",
    name: "Read a PDF aloud",
    switch: { kind: "app", app: READER_APP, key: "labsReadAloud" },
  },
  {
    id: "formblanks",
    name: "Blanks in a form",
    switch: { kind: "app", app: READER_APP, key: "labsFormBlanks" },
  },
  {
    id: "chaptertime",
    name: "Time left in this chapter",
    switch: { kind: "app", app: READER_APP, key: "labsChapterTime" },
  },
  {
    id: "pdfreviewmarks",
    name: "Review notes on the page",
    switch: { kind: "app", app: READER_APP, key: "labsReviewMarks" },
  },
  {
    id: "teammarks",
    name: "Team highlights",
    switch: { kind: "app", app: READER_APP, key: "labsTeamMarks" },
  },
  {
    id: "phonepresent",
    name: "Present from your phone",
    switch: { kind: "app", app: READER_APP, key: "labsPhonePresent" },
  },
  {
    id: "passon",
    name: "Turn words into a task, event or card",
    switch: { kind: "app", app: READER_APP, key: "labsPassOn" },
  },
  {
    id: "readto",
    name: "Read to here",
    switch: { kind: "app", app: READER_APP, key: "labsReadTo" },
  },
  {
    id: "learnwords",
    name: "Learn a PDF's words",
    switch: { kind: "app", app: READER_APP, key: "labsLearnWords" },
  },
  {
    id: "pdfechoes",
    name: "Where your notes quote this PDF",
    switch: { kind: "app", app: READER_APP, key: "labsEchoes" },
  },
  {
    id: "tablemath",
    name: "Work with a table on the page",
    switch: { kind: "app", app: READER_APP, key: "labsTableMath" },
  },
  {
    id: "papertag",
    name: "Put a PDF where it belongs",
    switch: { kind: "app", app: READER_APP, key: "labsPaperTag" },
  },
  // Dates of a PDF (apps/reader/src/dates/), through `dates.items` in Schedule; brings Dates, amounts and duties along.
  {
    id: "keepdates",
    name: "Keep a PDF's dates",
    switch: { kind: "app", app: READER_APP, key: "labsKeepDates" },
  },
  {
    id: "reviewthrough",
    name: "See a review through",
    switch: { kind: "app", app: READER_APP, key: "labsReviewWork" },
  },
  {
    id: "cutout",
    name: "Cut out a figure",
    switch: { kind: "app", app: READER_APP, key: "labsCutOut" },
  },
  {
    id: "fillsign",
    name: "Fill in and sign",
    switch: { kind: "app", app: READER_APP, key: "labsFillSign" },
  },
  {
    id: "coverpdf",
    name: "Cover details in a PDF",
    switch: { kind: "app", app: READER_APP, key: "labsCoverPdf" },
  },
  // Frontier (frontier.html#quiet-hour): a timed Do Not Disturb with an honest account at the end.
  {
    id: "quiet",
    name: "Quiet hour",
    switch: { kind: "core", key: "labs.quiet" },
    place: "topbar",
  },
  // The shell hub's "Zoom out to the desk" (shell.html#zoom-desk), built on Rooms.
  {
    id: "zoomout",
    name: "Zoom out to the desk",
    switch: { kind: "core", key: "labs.zoomout" },
    place: "panes",
  },
  // Hub: "Ambient rim" (command.html#ambient). Per pane, in the shell's chrome around it, never over the page.
  {
    id: "rim",
    name: "Light on busy panes",
    switch: { kind: "core", key: "labs.rim" },
    place: "panes",
  },
  // Browse hub: Typeset Reader (browse.html#typeset-reader), built on the Browser's Reader and its kept highlights.
  {
    id: "typeset",
    name: "Reader extras",
    switch: { kind: "app", app: BROWSER_APP, key: "labsReaderExtras" },
    was: ["labsTypeset", "labsZoom", "labsRewrite"],
  },
  // Not from the hub's ranking: a post of a getting-started list whose steps play a clip of the step already done. Here Mini
  // rehearses each step on your own screen instead of in a clip (frame/Rehearse.tsx).
  {
    id: "rehearse",
    name: "Getting started list",
    switch: { kind: "core", key: "labs.rehearse" },
    place: "start",
  },
  // Not from the hub's ranking: a motion post (a team card whose people unfold, slide in and roll the count). Both use the
  // kit's doorway.tsx on the shared springs; one switch per app, as each app reads its own.
  {
    id: "doorway",
    name: "People arriving and leaving",
    switch: { kind: "app", app: CANVAS_APP, key: "labsDoorway" },
  },
  {
    id: "doorwaycreative",
    name: "People arriving and leaving in Creative",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsDoorway" },
  },
  // Creative: Live sessions at the top of Mini (apps/creative/src/liveDoor.ts, docs/design/live-door.md).
  {
    id: "livedoor",
    name: "Live sessions at the top of Mini",
    sentence: "While Creative is open but out of sight, the sessions on now wait as one calm entry at the top of Mini, with Join to step straight in, or Back to a session you stepped out of. Sessions that start together arrive together, and one that ends says so for a moment before the entry goes.",
    where: "The top of Mini, while Creative is open in another pane or window",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLiveDoor" },
  },
  // Creative: Invite people (apps/creative/src/invite.ts).
  {
    id: "invite",
    name: "Invite people to a session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsInvite" },
  },
  // Creative: Faces (apps/creative/src/faces.ts), from the "Apps made together" prototype's tonal avatars.
  {
    id: "faces",
    name: "Faces in Creative",
    sentence: "Everyone in a Creative session wears a pebble in their own colour, each colour with a shape of its own. A newcomer drops into the people row with a ripple and a short \"Ben is here\" tag, someone who leaves rolls away, and the cards each person wrote carry their colour. Someone who steps away settles quietly with a small moon, and hops back up with \"Ben is back\" when they return. Rest the pointer on a pebble to see who it is and what they are looking at.",
    where: "Creative, the people at the top of a session, the People list and the cards",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsFaces" },
  },
  // Creative: Team space (apps/creative/src/TeamSpace.tsx).
  {
    id: "teamspace",
    name: "Team space",
    sentence: "A Team button in Creative opens your team's own page: the sessions going right now and who is adding to them, what is coming up, what the team made lately, who has been around, and a four-week pulse of how lively the team has been. Reading it never shows you inside a session.",
    where: "Creative, the Team button at the top of the sessions list, in a workspace or project you share",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTeamSpace" },
  },
  // The five design revamps of Vinny's "Apps made together" prototype (midnight studio, gazette, sticker board, bubble float,
  // ascii aurora), taken further: a look is the room's mood, picked by whoever runs it and seen by everyone, made of Mini's tokens.
  {
    id: "sessionlooks",
    name: "Session looks",
    sentence: "Whoever runs a Creative session can give it a look for everyone: Night studio, Newspaper, Sticker board, Bubbles or Aurora. The new look sweeps across the board from where it was picked and says its name for a moment. Each look works in light and dark, and More contrast keeps the plain look.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLooks" },
  },
  // Creative: Light up (apps/creative/src/lightUp.ts).
  {
    id: "lightup",
    name: "Cards light up with votes",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLightUp" },
  },
  // Creative: Draw together (apps/creative/src/ink.ts), sketching from Vinny's "Apps made together" prototype taken onto the
  // cards: strokes travel live to everyone as they are drawn, and a sketch can become a card in one move.
  {
    id: "draw",
    name: "Draw together",
    sentence: "Draw on any Creative card with a pen that feels like one, or sketch a new card straight into a lane. In a live session everyone watches the strokes arrive as you draw, with a small dot and your name at the tip of the pen, and a faint card fills in where someone is sketching.",
    where: "Creative, a card's menu (Draw on this card) and Sketch beside a lane's add field",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsDraw" },
  },
  // Creative: Catch me up (apps/creative/src/catchMeUp.ts), from the "catch up" on the home of Vinny's "Apps made
  // together" prototype. Worked out on this device; nothing is sent.
  {
    id: "catchmeup",
    name: "Catch me up",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCatchMeUp" },
  },
  // Creative: Undo together (apps/creative/src/history.ts): Undo takes back only your own step and keeps what others did
  // after you; removed cards wait on a shelf in the session's own room for anyone to put back.
  {
    id: "undotogether",
    name: "Undo together",
    get sentence() { return `In a Creative session, ${formatShortcut("Mod+Z")} takes back only your own last change, and anything someone changed after you stays. Changes, in the session's More menu, lists what everyone did while you were there and lets anyone put back a card that was removed.`; },
    where: "Creative, the More menu of a session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsUndoTogether" },
  },
  // Creative: Catch up on a session (apps/creative/src/catchUp.ts); when you were last here is kept on this device only.
  {
    id: "catchup",
    name: "Catch up on a session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCatchUp" },
  },
  // Creative: What's happening (apps/creative/src/activity.ts, ActivityLine.tsx), from Vinny's "Apps made together" prototype.
  // Who is writing where rides on the session's own presence; nothing new is stored.
  {
    id: "activity",
    name: "What's happening in a session",
    sentence: "A calm line at the top of a Creative session says the newest thing someone else did there and counts a burst up in place; press it for the last few happenings. Kenji is writing shows under a lane while someone types in it, and coming back after a while says what happened meanwhile. On Creative's list, Live now shows who is in a session right now and what they are doing, with Hop in.",
    where: "Creative, the top of a session, under its lanes, and Live now on the list",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsActivity" },
  },
  // Live accessibility: a busy live session told to a screen reader in calm, short lines through one voice, with what
  // it said kept in Recently said (voice.ts and LiveVoice.tsx in the Creative app).
  {
    id: "voice",
    name: "Hear live sessions calmly",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsVoice" },
  },
  // Creative: How it went, for the host (apps/creative/src/hostNotes.ts), from the team pulse in Vinny's "Apps made together"
  // prototype, turned into the host's quiet reading after a session. Worked out and kept on the host's device only.
  {
    id: "hostnotes",
    name: "How it went, for the host",
    sentence: "Once a live Creative session ends, whoever hosted it can open a few notes from the recap: who took part, how evenly the cards came from the people here, which ideas drew the most people in, how the time flowed, and one or two things to try next time. Nobody is ranked or named as quiet, and hidden votes stay hidden.",
    where: "Creative, the recap of a session you hosted, once it has ended",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHostNotes" },
  },
  // "Apps made together" (Vinny's live-building prototype): comment pins on the board, taken further for Creative: pins on a
  // card follow it, close pins gather into one bubble, replies wiggle a pin, and resolving lets it go (pins.ts in Creative).
  {
    id: "pins",
    name: "Comment pins",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPins" },
  },
  // Creative: Card reactions (reactions.ts in the Creative app), from a marked.dev reference of reaction pills.
  {
    id: "reactions",
    name: "Card reactions",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsReactions" },
  },
  // "Apps made together" (Vinny's live-building prototype) has live rooms you hop into; Creative tells the people who care,
  // wherever they are in Mini, the moment one starts: a bell per session, Do Not Disturb kept, one tap to hop in.
  {
    id: "livenotify",
    name: "Tell me when it's live",
    sentence: "Ring the bell on a Creative session and Mini tells you, once and calmly, when someone starts it: a small note while you're in Creative, or a toast wherever else you are, with Hop in. Do Not Disturb holds it back, and you hear afterwards only about sessions still going.",
    where: "Creative, the bell on a session in the list",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLiveNotify" },
  },
  // Creative: Everyone's pointers (pointers.ts in the Creative app), from the live cursors of the "Apps made together"
  // prototype, placed by card so a pointer means the same card on every screen, and calm in a crowd.
  {
    id: "pointers",
    name: "Everyone's pointers",
    sentence: "In a Creative session you see where everyone else is on the board: each person's pointer with their name, landing on the same card on every screen. Press P, or use a card's menu, to point at a card for everyone. Press someone's name, or Shift+P, to follow their view until you move the board yourself.",
    where: "Creative, over a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPointers" },
  },
  // Creative: Card stacks (stacks.ts in the Creative app), from Dribbble shots of affinity mapping, where like notes pile up
  // into themes.
  {
    id: "stacks",
    name: "Card stacks",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsStacks" },
  },  // Creative: Sound for live moments (apps/creative/src/sound.ts): tones made on the spot, tuned to the session's kind, each
  // person with a two-note motif from their presence colour; calmer, not louder, as the room fills.
  {
    id: "creativesound",
    name: "Sound for live moments",
    sentence: "Creative plays small, soft sounds for what other people do in a live session: someone joining is heard as two notes of their own, cards land from the side of their lane, and votes shown, the start and the end each have a moment. Every sound is in the session's own key, and a busy room gets quieter, not louder. Loudness is in Creative's settings, and More › Play sounds in a session is the same switch.",
    where: "Creative, in a session (Quiet, Medium or Loud in Creative's settings)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsSound" },
  },
  // Creative: Your Creative profile (profile.ts in the Creative app), from the "Apps made together" prototype's profile page:
  // the sessions a person was in, what they made there, who they made it with, and remixes.
  {
    id: "creativeprofile",
    name: "Your Creative profile",
    sentence: "The avatar on Creative's list opens your profile: a sky with a star for each session you were in, what you made there, the people you made things with and the remixes of your work. Press someone you made things with to open theirs.",
    where: "Creative, the avatar on the list of sessions",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsProfile" },
  },
  // Creative: Stickers and stamps (stickers.ts in the Creative app), from the "Apps made together" prototype's playful room,
  // taken further: original Mini stickers and ink stamps that stay on a card, put on with a stamp motion everyone sees.
  {
    id: "stickers",
    name: "Stickers and stamps",
    sentence: "Put a sticker on a Creative card, a star, a heart or a question, or stamp it Ship it or Later. Stickers stay on the card for everyone and land with a little thump; pick up the sticker sheet to stamp card after card.",
    where: "Creative, in each card's menu and the session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsStickers" },
  },
  // Creative: Session marks (marks.ts in the Creative app), from vibrant.design's "ASCII Glow Focus Cards", whose generated
  // glyph art glows on each card.
  {
    id: "marks",
    name: "Session marks",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsMarks" },
  },
  // The "Apps made together" prototype's "what we leave with", taken past a list: any card becomes an action item with
  // who and by when, stamped on the card for everyone, and goes to the Board as a task that says where it came from.
  {
    id: "actionitems",
    name: "Action items to Tasks",
    sentence: "Any card in a Creative session can become an action item: who does it and by when, guessed from its words and set with a press. It shows as a small stamp on the card for everyone, and Send to Tasks puts the items on your Board, each saying which session it came from.",
    where: "Creative, a card's menu and the action items line in a session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsActionItems" },
  },
  // "Apps made together" (Vinny's live-building prototype) assumes everyone stays connected; a live session has to hold
  // up when someone's link drops. The room already keeps offline changes; this is how it feels: what is waiting and that
  // it is safe, each change ticking in when the link is back, and both versions shown when two people changed one card.
  {
    id: "steady",
    name: "Calm when the connection drops",
    sentence: "When your link to a live Creative session drops, a small pill says how many of your changes are kept on this device, and cards waiting to send have a dashed edge. Coming back, each one ticks in, cards others added glow once, and if someone changed the same card, both versions show side by side so you choose one.",
    where: "Creative, at the top of a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsSteady" },
  },
  // Creative: Present a board (present.ts in the Creative app). The host walks the room through the board one stop at a
  // time; everyone's view goes with them, and the room reacts while it plays.
  {
    id: "present",
    name: "Present a board",
    sentence: "Whoever runs a live Creative session can walk the room through the board one stop at a time: a card, a stack or a lane flies out of its place into the middle of everyone's window, and the next one slides in as they move on. People react as it plays, can step out to explore on their own and rejoin, and the show ends on the stops the room reacted to most.",
    where: "Creative, in a live session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPresent" },
  },
  // vibrant.design's "Letterfield Lamp-Lit Writing" (Anirudh Pareek), taken further for a group: a timed round of quiet writing
  // in which other people's cards wait face down and turn over together at the end.
  {
    id: "round",
    name: "Writing round",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsRound" },
  },
  // Vinny's own "Apps made together" prototype (a warm greeting, who is building now, live rooms to hop into), taken into
  // Creative's Home: a greeting that follows the hour, the sessions on now as tiles, and templates whose cards fan out.
  {
    id: "welcome",
    name: "Welcome home",
    sentence: "Creative's Home greets you for the time of day and says in one sentence what is going on. Sessions on now, just started or with people inside become tiles to hop into, sessions starting soon get a ring that fills as they near, and a deck of templates fans out the cards each one starts with, ready to open in one press.",
    where: "Creative, on the Home screen",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsWelcome" },
  },
  // Not from a reference on its own: the first minute of the "Apps made together" live rooms, taken into Creative as quick
  // games that run live for everyone and leave their result on the board as a card.
  {
    id: "warmups",
    name: "Warm-ups",
    sentence: "Whoever runs a Creative session can start a quick game for everyone: This or that, Quick poll, One word, a timed Idea sprint or Pass the pen. A prompt for the session is dealt and ready, everyone answers live above the board, and the result goes on the board as a card.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsWarmups" },
  },
  // Writing round taken further (Creative stream "private drafting, then reveal"): who is writing where, "I'm done", a
  // shared count before the cards turn over, and the cards written apart that turned out to say the same thing.
  {
    id: "reveal",
    name: "Reveal together",
    sentence: "During a writing round in Creative, everyone sees who is writing, in which lane, and who is done, but never a word. Anyone can say they are done, and when everyone is the round ends itself. Every ending counts down on every screen at once, and cards from different people that say the same thing light up together.",
    where: "Creative, during a writing round (needs Writing round on too)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsReveal" },
  },
  // "Apps made together" (Vinny's live-building prototype): waves, reactions that fly up, a room that feels alive, taken
  // further for Creative: reactions from where each person is, combos, a chorus when the room agrees, and waves back.
  {
    id: "play",
    name: "Playful sessions",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPlay" },
  },
  // "Apps made together" again: a room that marks the moments it gets to. Taken further for Creative: a few days in the year
  // that belong to everyone, where the decoration is the people in the room (a bulb each), and moments the board did not
  // mark before, all on Playful sessions' one moment line rather than a second one (occasions.ts).
  {
    id: "occasions",
    name: "Lights on special days",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsOccasions" },
  },
  // Vinny's "Apps made together" prototype catches people up on what shipped while they were away. Taken further for
  // Creative: a session that runs over days for people in different time zones, moving through its parts on a clock of its
  // own, with everyone who has been here riding a day arc at their own hour, and a note left for whoever comes next
  // (overDays.ts, OverDaysStrip.tsx).
  {
    id: "overdays",
    name: "Sessions over days",
    sentence: "Run a Creative session over a day, three days or a week, for people in different time zones. It moves through its parts on its own clock, shows everyone who has been here at their hour of the day, and lets you leave a note for whoever comes next. Coming back, you see who came by and what opened. Everyone in the session sees when you were last there and how far your clock is from theirs.",
    where: "Creative, in a session's More menu (Run over days)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsOverDays" },
  },
  // The helper beside the builders in Vinny's "Apps made together" prototype, taken into a Creative session as a bot the
  // group invites: it works on each device from the cards alone, with no model and no new permission (helper.ts).
  {
    id: "helper",
    name: "Session helper",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHelper" },
  },
  // Vinny's "Apps made together" prototype, taken further: a hosted session laid out as a path of steps, each as long as
  // its minutes and calling a lane of the board, moved on with one button that names the next step.
  {
    id: "hostplan",
    name: "Session plan",
    sentence: "Whoever runs a live Creative session can lay it out in a few steps. Everyone sees them as a path under the live bar that fills as each step's time goes, the lane a step calls is lit, and one button moves the room on to the next step.",
    where: "Creative, under the live bar of a running session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHostPlan" },
  },
  // From Vinny's "Apps made together" prototype (a host builds live while the others watch): the room's boards follow the
  // card the host is on, as a ring in the host's colour, and one press brings everyone to a card. Never a lock.
  {
    id: "followhost",
    name: "Follow the host",
    sentence: "Whoever runs a live Creative session can have everyone's board follow the card they are on, shown as a ring in their colour that glides from card to card, and can bring everyone to one card with a press. Anyone can step away to look around on their own and follow again.",
    where: "Creative, under the live bar of a running session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsFollowHost" },
  },
  // Give the floor: the host hands the floor to one person (raised hands first); everyone sees whose turn it is and for how
  // long, and the room can rest its reactions while they speak, then cheer them together when they pass it back.
  {
    id: "givefloor",
    name: "Give the floor",
    sentence: "Whoever runs a live Creative session can hand the floor to one person, raised hands first, and that hand goes down by itself. Everyone sees a banner in that person's colour with how long they have had it. With the room quiet, floating reactions rest while they speak and rise together for them when they pass the floor back.",
    where: "Creative, under the live bar of a running session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsGiveFloor" },
  },
  // "Apps made together" (Vinny's live-building prototype) asks for honest ideas from everyone in the room. Mini's take:
  // whoever runs a Creative session can take names off new cards entirely, so nobody, not even the host, can see who
  // wrote one, and live presence stops showing which card each person is on (namesOff.ts).
  {
    id: "namesoff",
    name: "Names off",
    sentence: "Whoever runs a Creative session can turn names off, so new cards go in without a name and people can say what they really think. A pill in the header shows it is on, and nobody can see who wrote an anonymous card, the host included; only its writer can put their name on it later.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsNamesOff" },
  },
  // The ready-to-remix spirit of Vinny's "Apps made together" prototype, taken to how a session is run: a gallery of
  // sessions drawn as the board they become, steps that refit to the time there is, and one step line over the board.
  {
    id: "templates",
    name: "Session templates",
    sentence: "Start a Creative session from a template, such as a retro, a design crit or a hack day. Each one is drawn as the board it becomes and plays through its steps as you point at it. It opens with cards in their lanes, a warm-up and its steps, refitted to the time you have, and one line over the board shows the step on now and the time left. A session that went well can be saved as a template for everyone in the workspace.",
    where: "Creative, the Templates button on the list of sessions",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTemplates" },
  },
  // Narrow windows and touch: HTML drag and drop does nothing under a finger, so on a touch screen Creative's cards could
  // not be moved at all. Holding one now lifts it into a ghost that follows the finger (holdMove.ts, HoldMove.tsx).
  {
    id: "holdmove",
    name: "Move cards by holding them",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHoldMove" },
  },
  // "Apps made together" (Vinny's live-building prototype): its publish flow turned into a launch card for a finished
  // session, drawn from the board itself and crediting everyone from what they did, on a Launches shelf of the workspace.
  {
    id: "launchcard",
    name: "Launch cards",
    sentence: "Turn a Creative session into a card that credits everyone who took part, worked out from who wrote, voted and reacted. The card's picture is the session drawn small, with its top pick as a sticker. Post it to the Launches shelf on Creative's Home, where everyone in the workspace sees it; nothing leaves Mini.",
    where: "Creative, in a session's recap (Make a launch card) and on Home",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLaunchCard" },
  },
  // Narrow windows and touch, part two: with one lane at a time the other lanes are out of sight, and so is what happens
  // in them. Their tabs say it instead (laneLife.ts, LaneLifeWatch.tsx).
  {
    id: "lanelife",
    name: "Who is on each lane",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLaneLife" },
  },
  {
    id: "thumbreach",
    name: "Buttons at the bottom on a phone",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsThumbReach" },
  },
  // Vinny's "Apps made together" prototype (build-alongs with a host, RSVPs, people hopping into a room), taken to the moment
  // before a live Creative session starts: a round table of who is here and who is on the way, a countdown, waves, and a
  // start that gathers everyone into the board.
  {
    id: "lobby",
    name: "Waiting room for live sessions",
    sentence: "A live Creative session opens on a waiting room until someone starts it: the people here sit round a table, the host is marked, and the people invited wait on an outer ring until they come in. A countdown runs to the start; you can wave at someone or say you're ready. Joining late, one line says who started it.",
    where: "Creative, a live session before it starts (Join in Mini from Schedule)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLobby" },
  },
  // One feel for everything that moves in a Creative session: each moment a live room has (something lands, makes room,
  // goes, is picked up or put down, asks for a look, or the room cheers) gets one curve sampled from a real spring, the same
  // springs the kit animates with in code (apps/creative/src/motion.ts, motion.css).
  {
    id: "crmotion",
    name: "Lively motion in Creative",
    sentence: "Everything that moves in a Creative session moves with one feel. New cards, pins and faces land with a soft bounce, a card you put down settles like paper on a table, a nudge wiggles, and the room's celebrations spring up. Each movement follows a real spring, so the same moment always moves the same way. Reduced motion turns it all into gentle fades.",
    where: "Creative, everywhere in a session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsMotion" },
  },
  // "Apps made together" (Vinny's live-building prototype), taken further: the group votes on what to build, one person steers
  // at a time, one person's Builder builds it live for everyone (planned steps, the part being changed, the screen growing)
  // over the work.together link (docs/design/creative-build-together.md).
  {
    id: "together",
    name: "Build an app together",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTogether" },
    alsoNeeds: "togetherbuilder",
  },
  // Sorting cards into groups together, from Vinny's "Apps made together" prototype (people's work shown as it happens:
  // "Kenji is wiring the RSVP table"). Brings Card stacks with it.
  {
    id: "sorttogether",
    name: "Sort together",
    sentence: "In a Creative session you see other people's hands as they sort: a card someone is dragging glides across the board in their colour with their name, its place stays outlined, and the card it is about to stack with is ringed. Find groups, in the session's More menu, offers the groups the board sees, named, and gathers each into a stack with one press. Card stacks come with it.",
    where: "Creative, on a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsSortTogether" },
  },
  // Creative: Wrap-up when a session ends (apps/creative/src/wrapUp.ts and WrapUpDialog.tsx).
  {
    id: "wrapupcreative",
    name: "Wrap-up when a session ends",
    sentence: "When a live Creative session ends, everyone still in it sees the top three cards revealed one after another, a credit for each person with what they brought and the kudos they were given, what happens next ready to send to Builder or Canvas or copy as a checklist, and the board filling up again over time, to play or scrub through.",
    where: "Creative, when a live session ends, and Wrap-up in the session's recap",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsWrapUp" },
  },
  // The "Apps made together" prototype's kudos wall, taken further: a thank-you with a reason lands for everyone in the room
  // and stays on a wall that outlives the session.
  {
    id: "kudos",
    name: "Kudos",
    sentence: "Thank someone in a Creative session for an idea, a question or a save, from their card or the kudos chip. It lands for everyone in the room with a small warm moment, and each thank-you stays on a kudos wall after the session ends.",
    where: "Creative, the kudos chip in a session's header and a card's menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsKudos" },
  },
  // The sticker-board revamp of Vinny's "Apps made together" prototype, taken further: a card is picked up, swings on the
  // pointer, and is pressed down where it lands, on springs (apps/creative/src/tactile.ts).
  {
    id: "tactile",
    name: "Cards you can pick up",
    sentence: "Creative's cards rest at a slight tilt like stickers on a board. Picking one up lifts it with a soft shadow and lets it swing with your hand; letting go flies it to where it lands and presses it down, and new cards stick on with a little bounce.",
    where: "Creative, the cards on a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTactile" },
  },
  // Vinny's "Apps made together" prototype, where a build-along is a session someone hosts and others join. Inside it is
  // Mini's own: a trail of steps with everyone's place on it, private tries shown when ready, and catching up in one press.
  {
    id: "buildalong",
    name: "Build-alongs",
    sentence: "Whoever runs a Creative session can lead the room through building something, one step at a time. Everyone ticks steps off at their own pace, sees where the room is on a trail of steps, writes their try privately and shows it when ready, and can catch up with the host in one press.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsBuildAlong" },
  },
  // "Apps made together" (Vinny's live-building prototype) shows the whole build at once with everyone on it; taken into
  // Creative as a board that zooms and pans as one plane, with a map of where people are and where things are happening.
  {
    id: "boardmap",
    name: "Zoom and board map",
    sentence: "A Creative session's board zooms and pans as one plane: pinch or drag to move around, and see the whole board at once. A small map shows where everyone is looking and glows where cards were just added or voted on; press a face to fly to that person's card, or Busiest to fly to where most is happening.",
    where: "Creative, a session's board (the zoom pill at the bottom left)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsBoardMap" },
  },
  // Pictures, links and files on the board: a board you can throw things at. Pictures are made small on the device (which drops
  // where and when they were taken), links are never fetched, and a file shares only its name, kind, size and first lines.
  {
    id: "mediacards",
    name: "Pictures, links and files on the board",
    sentence: "Paste or drop a picture, a link or a file onto a Creative session and it becomes a card everyone sees live. A picture is made small on your device first and develops on the card like an instant photo; a link shows its site and is never fetched; a file shows its name, kind and size.",
    where: "Creative, a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsMediaCards" },
  },
  // The "Apps made together" prototype's remixes, taken into Creative: a remix is an invitation that keeps credit to the people
  // who wrote the cards, and the family tree shows how a session travelled.
  {
    id: "remix",
    name: "Remix a session",
    sentence: "Take any Creative session into a new one of your own: pick which cards come along and what it becomes. Every card keeps who wrote it, the new session says where it came from, and a family tree shows every remix back to the first.",
    where: "Creative, under a session's title",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsRemix" },
  },
  // Open asks: a person posts what they need help with on Creative's home, others hop in, and the asker turns the ask into
  // a live session of the right kind with the people who answered.
  {
    id: "asks",
    name: "Open asks",
    sentence: "Say what you need help with on Creative's home, and others press to hop in. Once enough people are in, start a session of the right kind with the ask as its first question, and everyone who hopped in can join with one press.",
    where: "Creative, above the sessions on its home",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsAsks" },
  },
  // A voice huddle on the board, from Vinny's "Apps made together" prototype (people building while they talk): who is in,
  // who is talking and which card they mean, ringed on every screen, and what they said as short clips (huddle.ts).
  {
    id: "huddle",
    name: "Huddle",
    sentence: "Join a small huddle in a live Creative session to talk while you work. Hold Talk or the Space bar and your face lifts and ripples, everyone sees you're talking, and the card you're on is ringed in your colour on every screen. Let go and everyone else in the huddle hears what you said. Creative uses the microphone only while you hold Talk, once you allow it in the Library. Mute keeps you in with Talk locked.",
    where: "Creative, in a live session (More › Join the huddle)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHuddle" },
  },
  // Breakout groups from Vinny's "Apps made together" prototype: a host splits a session into small tables, each with its
  // own colour, patch of the board and timer, then brings everyone back with each table's cards landing in turn (breakout.ts).
  {
    id: "breakout",
    name: "Breakout groups",
    sentence: "Split a Creative session into small tables for a few minutes. People are dealt to tables with a shuffle, each table works on its own patch of the board against one timer, and the host can float between them, add time or send a note to every table. When everyone comes back, each table's cards land on the shared board in turn, still wearing their table's colour.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsBreakout" },
  },
  // From vibrant.design's "Earth Deep-Time Scroll Timeline" by manu (ideas only): a session's own rhythm as a line of ticks
  // that puts the board back as it was at any moment. Creative's own switch (rewind.ts).
  {
    id: "rewind",
    name: "Rewind a session",
    sentence: "Look back through a Creative session on a line of ticks, each as tall as the writing then. Your board goes back to that moment, read only and for you alone, and Play walks the whole session again in a few seconds.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsRewind" },
  },
  // From vibrant.design's "Sardine Tin Mini-Projects" by Anni Wang (ideas only): a session's parking lot, cards set aside
  // as numbered tickets that come back when their time comes. Creative's own switch (park.ts).
  {
    id: "park",
    name: "Parking lot",
    sentence: "Park a Creative card for later instead of deleting it. It waits as a numbered ticket under the lanes, votes and all, until you bring it back, and Surprise me brings one back at random.",
    where: "Creative, in a card's menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPark" },
  },
  // From vibrant.design's "Hold to Delete Confirmation" by aadi (ideas only): a hold button cut into segments, turned
  // into a group's agreement, one segment per person here. Creative's own switch (agree.ts).
  {
    id: "agree",
    name: "Agree together",
    sentence: "Put one Creative card on the table and let everyone here hold a button to agree, one segment each, so the room sees who is still to say. Decide moves it to Decided with the names of those who agreed.",
    where: "Creative, in a card's menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsAgree" },
  },
  // From vibrant.design's "Skeuomorphic Swipe Action Buttons" by Adi. (ideas only): a coin slid into a slot to pay,
  // turned into votes as coins a person spends, up to three on one card. Creative's own switch (coins.ts).
  {
    id: "coins",
    name: "Several votes on a card",
    sentence: "In a Creative session with a vote limit, put up to three of your votes on one card, so the board shows how strongly people feel as well as how many. Your votes show as coins.",
    where: "Creative, beside a card's vote",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCoins" },
  },
  // Moderation for a live Creative session (stream 48 of Vinny's "Apps made together" work): calm tools a host keeps out
  // of sight until something goes wrong. Each one is a courtesy every Creative screen honours (calm.ts), not a permission.
  {
    id: "calmroom",
    name: "Keep the room calm",
    sentence: "When a live Creative session gets out of hand, the host can pause the board or lock one lane while votes still count, pause one person's reactions, ask someone to step out, keep the session to the people already here, and hide a card from everyone. One press undoes each, and nobody is told who it was.",
    where: "Creative, in a session's More menu (host only)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCalmRoom" },
  },
  // Not from the hub's ranking: ways for a group to decide in Creative that are not voting (pros and cons on a balance, a
  // live impact and effort square, a decided moment with a record). One switch in Creative's own settings.
  {
    id: "decide",
    name: "Weigh up a choice",
    sentence: "Put a question to two to six cards in a Creative session and decide together without voting. Give reasons for and against each choice and watch its balance tip, drag each choice onto an impact and effort square with everyone at once, then decide: the session keeps a record of what was chosen and why.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsDecide" },
  },
  // An idea map made together: links drawn between cards that follow them as they move (the live board in Vinny's "Apps
  // made together" prototype, taken from building into thinking). Links are their own relation, beside stacks.
  {
    id: "cardlinks",
    name: "Idea maps",
    sentence: "Draw links between cards in a Creative session to show how the ideas hang together. Pull a thread from one card onto another, name the link in one press, and watch the lines follow the cards as they move. A link someone else makes draws itself on in their colour.",
    where: "Creative, on a session's cards (or Connect to… in a card's menu)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLinks" },
  },
  // Tips while you learn Creative (apps/creative/src/tips.ts, SessionTips.tsx): short, one-at-a-time tips beside the real control,
  // each shown once and gone when you do the thing. Not a tour; Don't show tips stops them all.
  {
    id: "tipscreative",
    name: "Tips while you learn Creative",
    sentence: "The first time you can add a card, move one, vote, react in a live session, put a card on everyone's screen or pile similar cards, a short tip appears beside that control with a small moving picture of the move. It goes as soon as you do it and is shown once. Don't show tips turns them all off.",
    where: "Creative, beside the control a tip is about",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTips" },
  },
  // Game modes from Vinny's "Apps made together" prototype, taken into a Creative session: whole-session ways for a room to
  // decide together (an idea battle, a bracket and a hot seat) over the session's own cards (games.ts).
  {
    id: "games",
    name: "Game modes",
    sentence: "Whoever runs a Creative session can turn it into a game over its cards. In an idea battle two cards face off at a time and everyone picks one; in a bracket cards knock each other out until one is left; in the hot seat each card gets a minute while everyone builds on it. Picks are never votes.",
    where: "Creative, in a session's More menu (Play a game)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsGames" },
  },
  // Not from the hub's ranking: a browser's hovering "+ Add" pill whose new panes pour out of it (Dia's Splits). One menu
  // in the kit (pour.tsx), built on the shared springs; one switch per app, as each app reads its own.
  {
    id: "pour",
    name: "Quick Add on a board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsPour" },
  },
  {
    id: "pourcreative",
    name: "Quick Add in Creative",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPour" },
  },
  // Mini's own ⌘K stays the shell's palette; a session gets its own bar on K that reaches what the session already does,
  // with the keys it teaches as it is used (commands.ts in Creative).
  {
    id: "creativecommands",
    name: "Session commands",
    sentence: "Press K in a Creative session to find any action, card or person by typing, or to write a card straight into a lane. 1 to 5 react and H raises your hand while the session runs, and each command shows its own key so the next time is one key away.",
    where: "Creative, in a session (press K, or More › Commands)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCommands" },
  },
  // Creative: Find on the board (find.ts, SessionFind.tsx in the Creative app). A session's cards found by their words, writer,
  // label or lane, lit where they are, walked in reading order, and live as new cards land.
  {
    id: "creativefind",
    name: "Find in a session",
    get sentence() { return `${formatShortcut("Mod+F")} in a Creative session finds cards by their words, who wrote them, their label or their lane. The matches come forward with the words lit, each lane counts its own, Enter walks through them, and a card someone writes that matches lands lit while you look.`; },
    get where() { return `Creative, in a session (${formatShortcut("Mod+F")}, or More › Find on the board)`; },
    switch: { kind: "app", app: CREATIVE_APP, key: "labsFind" },
  },
  {
    id: "pourbuilder",
    name: "Quick Add in Builder",
    switch: { kind: "app", app: BUILDER_APP, key: "labsPour" },
  },
  // Start hub: Fifteen seconds (start.html#fifteen), built on setup's Quick start, Rooms and Seasons.
  {
    id: "fifteen",
    name: "Set up from one sentence",
    switch: { kind: "core", key: "labs.fifteen" },
    place: "start",
  },
  // Shell hub: Intent tiling (shell.html#intent-tiling). A small rule-based reader of your words, on this device.
  {
    id: "intenttile",
    name: "Arrange panes by describing",
    switch: { kind: "core", key: "labs.intenttile" },
    place: "panes",
  },
  // Portal hub: Policy you can read (portal.html#policy). Lives in the Portal app, so the switch is the Portal's own setting.
  {
    id: "policyread",
    name: "Policy you can read",
    switch: { kind: "app", app: PORTAL_APP, key: "labsPolicyRead" },
  },
  // Settings hub: Kind failures, the copy rules under Pre-mended (settings.html#kind). One catalogue of plain sentences
  // (pages/common/kindFailures.ts) for the shell's error toasts (`failToast` in store.ts) and its error cards (ErrorState).
  {
    id: "kind",
    name: "Errors with a fix you can press",
    switch: { kind: "core", key: "labs.kind" },
    place: "notices",
  },
  // Browse hub: X-ray, first step. The engine counts the other origins a page's own requests reached, per document and in
  // memory only (CONTRACT origins); the Browser groups them by site in Site information.
  {
    id: "xray",
    name: "Other sites a page contacts",
    switch: { kind: "app", app: BROWSER_APP, key: "labsXray" },
  },
  // Frontier hub: Patch cables (frontier.html#patch-cables), the Wild form of Living seams. The shell carries what one pane
  // shows into another pane on this device while the person keeps a cable plugged in (state/cables.ts, cablesStore.ts).
  {
    id: "cables",
    name: "Connect two panes",
    switch: { kind: "core", key: "labs.cables" },
    place: "panes",
  },
  // Start hub: The next thing (start.html#mise, superseded there by Mise en place; built as its own lab). One suggestion on
  // the start page, the single next thing you are likely to want, computed on this device from what Mini already keeps.
  {
    id: "nextthing",
    name: "The next thing",
    switch: { kind: "core", key: "labs.nextthing" },
    place: "history",
  },
  // Browse hub: Co-pilot terminal (browse.html#copilot-terminal). Lives in the Terminal app (copilot.ts), so the switch is
  // Terminal's own setting. Built locally: history and a small catalogue, no network, no model; it never runs anything.
  {
    id: "copilot",
    name: "Finish commands as you type",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsCopilot" },
  },
  // Apps hub: Capital in plain sentences (apps.html#capital-sentences). Lives in the Capital app (sentences.ts), so the switch is
  // Capital's own setting. Fixed rules and templates over the weekly patterns Capital already counts on this device: no network, no
  // model; it only reads, never changes a record, and states facts rather than advice. The Sentences / Numbers switch, the narrow
  // fold and the sentence-to-row links live in Capital too (wordsView.ts, PatternsView.tsx, PlainSentences.tsx).
  {
    id: "capitalwords",
    name: "Capital in plain sentences",
    switch: { kind: "app", app: CAPITAL_APP, key: "labsCapitalWords" },
  },
  // Lives in Capital (planDay.ts, PlanDayPanel.tsx). The Board is only read, and only once the panel is open.
  {
    id: "plandayhours",
    name: "Plan the day in one go",
    switch: { kind: "app", app: CAPITAL_APP, key: "labsPlanDayHours" },
  },
  // Lives in Capital (fillDay.ts, FillHours.tsx, useDayTook.ts). Schedule, Focus and the Board are only read, and only with the switch on.
  {
    id: "fillhours",
    name: "Fill in hours from your day",
    switch: { kind: "app", app: CAPITAL_APP, key: "labsFillHours" },
  },
  // Lives in Capital (hourTargets.ts, WantedHours.tsx). The numbers are kept in Capital's own storage; nothing else is read.
  {
    id: "hourtargets",
    name: "Where you want your hours to go",
    switch: { kind: "app", app: CAPITAL_APP, key: "labsHourTargets" },
  },
  // Apps hub: The day as a river (apps.html, "The day as a river"). Lives entirely in Schedule (river.ts, RiverView.tsx), so the
  // switch is Schedule's own setting. It reads only Schedule's events and the Team board tasks Schedule already shows, and a
  // planned block is an Only me event on this device: nobody is invited, told or emailed, and events with guests are never changed.
  {
    id: "river",
    name: "The day at a glance",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsRiver" },
  },
  {
    id: "wrapup",
    name: "Wrap up the day",
    switch: { kind: "app", app: DASHBOARD_APP, key: "labsWrapup" },
  },
  {
    id: "lookcloser",
    name: "Look closer",
    switch: { kind: "app", app: DASHBOARD_APP, key: "labsLookcloser" },
  },
  {
    id: "calmboard",
    name: "Only what changed",
    switch: { kind: "app", app: DASHBOARD_APP, key: "labsCalmboard" },
  },
  {
    id: "dayparts",
    name: "A dashboard for each part of the day",
    switch: { kind: "app", app: DASHBOARD_APP, key: "labsDayparts" },
  },
  {
    id: "weekahead",
    name: "The week ahead",
    switch: { kind: "app", app: DASHBOARD_APP, key: "labsWeekahead" },
  },
  {
    id: "weekreview",
    name: "Your week in review",
    switch: { kind: "app", app: DASHBOARD_APP, key: "labsWeekreview" },
  },
  {
    id: "leftoff",
    name: "Pick up where you left off",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsLeftOff" },
  },
  {
    id: "blockersstay",
    name: "Blockers that stay",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsBlockersStay" },
  },
  {
    id: "healthweeks",
    name: "How it is going, week by week",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsHealthWeeks" },
  },
  {
    id: "roundup",
    name: "Weekly round-up",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsRoundUp" },
  },
  {
    id: "whosin",
    name: "Who has checked in",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsWhosIn" },
  },
  {
    id: "sayitshort",
    name: "Read it at a glance",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsAtAGlance" },
  },
  {
    id: "whatholds",
    name: "What is holding the release",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsWhatHolds" },
  },
  {
    id: "saidanddone",
    name: "What you said, what happened",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsSaidAndDone" },
  },
  {
    id: "nexttotasks",
    name: "Up next into tasks",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsNextToTasks" },
  },
  {
    id: "walkboard",
    name: "Walk the board",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsWalkBoard" },
  },
  {
    id: "whohasroom",
    name: "Who has room",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsWhoHasRoom" },
  },
  {
    id: "quietcards",
    name: "Cards gone quiet",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsQuietCards" },
  },
  {
    id: "sinceyou",
    name: "Since you last looked",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsSinceYou" },
  },
  {
    id: "tasksfromlist",
    name: "Tasks from a list",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsTasksFromList" },
  },
  {
    id: "taskline",
    name: "One line as a task",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsTaskLine" },
  },
  {
    id: "columnroom",
    name: "Room in a column",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsColumnRoom" },
  },
  {
    id: "severaltasks",
    name: "Change several tasks",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsSeveralTasks" },
  },
  {
    id: "dueahead",
    name: "Due dates ahead",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsDueAhead" },
  },
  {
    id: "plantoday",
    name: "Plan today",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsPlanToday" },
  },
  {
    id: "weekboard",
    name: "The week on the board",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsWeekBoard" },
  },
  {
    id: "taskseverywhere",
    name: "My tasks everywhere",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsEverywhere" },
  },
  {
    id: "inboxbrief",
    name: "Conversations as briefs",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsInboxBrief" },
  },
  {
    id: "walkcheckin",
    name: "Stand-up to check-in",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsWalkCheckin" },
    alsoNeeds: "walkboard",
  },
  {
    id: "herealready",
    name: "Is it here already?",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsHereAlready" },
  },
  {
    id: "comesround",
    name: "Tasks that come round",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsComesRound" },
  },
  {
    id: "messagesbrief",
    name: "Portal messages as briefs",
    switch: { kind: "app", app: PORTAL_APP, key: "labsMessagesBrief" },
  },
  {
    id: "focustasks",
    name: "Start from your tasks",
    switch: { kind: "app", app: FOCUS_APP, key: "labsFocusTasks" },
  },
  {
    id: "parkthought",
    name: "Park a thought",
    switch: { kind: "app", app: FOCUS_APP, key: "labsParkThought" },
  },
  {
    id: "besthours",
    name: "When you focus best",
    switch: { kind: "app", app: FOCUS_APP, key: "labsBestHours" },
  },
  {
    id: "nextstep",
    name: "Leave yourself a next step",
    switch: { kind: "app", app: FOCUS_APP, key: "labsNextStep" },
  },
  {
    id: "blockplan",
    name: "Plan a few blocks",
    switch: { kind: "app", app: FOCUS_APP, key: "labsBlockPlan" },
  },
  {
    id: "quietdial",
    name: "A calmer timer",
    switch: { kind: "app", app: FOCUS_APP, key: "labsQuietDial" },
  },
  // Two apps share it, so the switch is Mini's own: the shell tells both (frame/sitesWait.ts).
  {
    id: "siteswait",
    name: "Sites that wait while you focus",
    switch: { kind: "core", key: "labs.siteswait" },
    place: FOCUS_APP,
  },
  {
    id: "plannednext",
    name: "Start what you planned",
    switch: { kind: "app", app: FOCUS_APP, key: "labsPlannedNext" },
  },
  {
    id: "focusgoal",
    name: "A focus goal for the week",
    switch: { kind: "app", app: FOCUS_APP, key: "labsFocusGoal" },
  },
  {
    id: "pulledaway",
    name: "What pulled you away",
    switch: { kind: "app", app: FOCUS_APP, key: "labsPulledAway" },
  },
  {
    id: "findtime",
    name: "Find a time",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsFindTime" },
  },
  {
    id: "holdfocus",
    name: "Hold focus time",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsHoldFocus" },
  },
  {
    id: "secondclock",
    name: "Second clock",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsSecondClock" },
  },
  {
    id: "typeevent",
    name: "Type an event",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsTypeEvent" },
  },
  {
    id: "dayload",
    name: "How full each day is",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsDayLoad" },
  },
  {
    id: "endearly",
    name: "End a little early",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsEndEarly" },
  },
  {
    id: "sharefree",
    name: "Share when you are free",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsShareFree" },
  },
  {
    id: "everyonesday",
    name: "Everyone's day",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsEveryonesDay" },
  },
  {
    id: "notetodos",
    name: "To-dos from your notes",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsNoteTodos" },
  },
  // Articles (docs/design/articles.md, "The short version"): one `condense` call for each post, on a press, never several posts in one.
  {
    id: "newsshort",
    name: "The short version",
    switch: { kind: "app", app: ARTICLES_APP, key: "labsShort" },
  },
  {
    id: "fittasks",
    name: "Fit my tasks into the week",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsFitTasks" },
  },
  // Core, because an app's view knows only its own workspace: the shell reads the others and tells Schedule (frame/otherScheduleFrames.ts;
  // docs/design/other-schedules.md). Off by default: it shows titles of one workspace while another is in front.
  {
    id: "otherschedules",
    name: "Your events from other workspaces",
    switch: { kind: "core", key: "labs.otherSchedules" },
    place: SCHEDULE_APP,
  },
  {
    id: "repeatweek",
    name: "Repeat a week",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsRepeatWeek" },
  },
  {
    id: "appdates",
    name: "Dates from your apps",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsAppDates" },
  },
  {
    id: "datetime",
    name: "Time for your dates",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsDateTime" },
  },
  {
    id: "datedone",
    name: "Tick off from Schedule",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsDateDone" },
  },
  {
    id: "weekwent",
    name: "Where the week went",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsWeekWent" },
  },
  {
    id: "workhours",
    name: "My working hours",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsWorkHours" },
  },
  {
    id: "daysaway",
    name: "Days away",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsAway" },
  },
  {
    id: "bring",
    name: "Have things ready for a meeting",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsBring" },
  },
  {
    id: "getready",
    name: "Get ready for what is next",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsGetReady" },
  },
  {
    id: "earliertimes",
    name: "Earlier times of a meeting",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsEarlier" },
  },
  {
    id: "afterwards",
    name: "After a meeting",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsAfterwards" },
  },
  {
    id: "restofday",
    name: "Move the rest of the day",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsRestOfDay" },
  },
  {
    id: "plansmove",
    name: "Plans that move with the day",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsPlansMove" },
  },
  {
    id: "during",
    name: "While a meeting is on",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsDuring" },
  },
  {
    id: "nextSteps",
    name: "Your next steps",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsNextSteps" },
  },
  {
    id: "findSaid",
    name: "Find what was said",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsFindSaid" },
  },
  {
    id: "catchUp",
    name: "Catch up on meetings",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsCatchUp" },
  },
  {
    id: "eventtasks",
    name: "Meetings on Board tasks",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsEventTasks" },
  },
  {
    id: "pointSets",
    name: "Points to start from",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsPointSets" },
  },
  {
    id: "todos",
    name: "To-dos in one place",
    switch: { kind: "app", app: NOTES_APP, key: "labsTodos" },
  },
  {
    id: "todaynote",
    name: "A note for today",
    switch: { kind: "app", app: NOTES_APP, key: "labsToday" },
  },
  {
    id: "quickinsert",
    name: "Type / to add",
    switch: { kind: "app", app: NOTES_APP, key: "labsQuickInsert" },
  },
  {
    id: "outline",
    name: "Outline of a long note",
    switch: { kind: "app", app: NOTES_APP, key: "labsOutline" },
  },
  {
    id: "findnote",
    name: "Find and replace in a note",
    switch: { kind: "app", app: NOTES_APP, key: "labsFindInNote" },
  },
  {
    id: "relatednotes",
    name: "Notes that belong together",
    switch: { kind: "app", app: NOTES_APP, key: "labsRelated" },
  },
  {
    id: "noteconnections",
    name: "How your notes connect",
    switch: { kind: "app", app: NOTES_APP, key: "labsConnections" },
  },
  {
    id: "followup",
    name: "A follow-up from meeting notes",
    switch: { kind: "app", app: NOTES_APP, key: "labsFollowUp" },
  },
  {
    id: "notetables",
    name: "Tables that are easy to fill in",
    switch: { kind: "app", app: NOTES_APP, key: "labsNoteTables" },
  },
  {
    id: "tableask",
    name: "Ask a table in a note",
    switch: { kind: "app", app: NOTES_APP, key: "labsTableAsk" },
  },
  {
    id: "readingtable",
    name: "Compare papers and pages in a table",
    switch: { kind: "app", app: NOTES_APP, key: "labsReadingTable" },
  },
  {
    id: "asknotes",
    name: "Ask your notes",
    switch: { kind: "app", app: NOTES_APP, key: "labsAsk" },
  },
  {
    id: "notetemplates",
    name: "Your own templates",
    switch: { kind: "app", app: NOTES_APP, key: "labsTemplates" },
  },
  {
    id: "keptlists",
    name: "Lists you keep",
    switch: { kind: "app", app: NOTES_APP, key: "labsKeptLists" },
  },
  {
    id: "notepictures",
    name: "Pictures in notes",
    switch: { kind: "app", app: NOTES_APP, key: "labsPictures" },
  },
  {
    id: "picknotes",
    name: "Pick several notes",
    switch: { kind: "app", app: NOTES_APP, key: "labsPickNotes" },
  },
  {
    id: "tidytags",
    name: "Tidy your tags",
    switch: { kind: "app", app: NOTES_APP, key: "labsTags" },
  },
  {
    id: "noteparts",
    name: "Move and split parts of a note",
    switch: { kind: "app", app: NOTES_APP, key: "labsNoteParts" },
  },
  {
    id: "noteformat",
    name: "Format the words you choose",
    switch: { kind: "app", app: NOTES_APP, key: "labsFormat" },
  },
  {
    id: "livemarks",
    name: "Text that looks like what it means",
    switch: { kind: "app", app: NOTES_APP, key: "labsLiveMarks" },
  },
  {
    id: "bringback",
    name: "Bring a note back later",
    switch: { kind: "app", app: NOTES_APP, key: "labsBringBack" },
  },
  {
    id: "movewords",
    name: "Move words to another note",
    switch: { kind: "app", app: NOTES_APP, key: "labsMoveWords" },
  },
  {
    id: "notelook",
    name: "An icon and a cover for a note",
    switch: { kind: "app", app: NOTES_APP, key: "labsNoteLook" },
  },
  {
    id: "notecards",
    name: "See your notes as cards",
    switch: { kind: "app", app: NOTES_APP, key: "labsCards" },
  },
  {
    id: "gothrough",
    name: "Go through a checklist",
    switch: { kind: "app", app: NOTES_APP, key: "labsGoThrough" },
  },
  {
    id: "printnote",
    name: "Print a note",
    switch: { kind: "app", app: NOTES_APP, key: "labsPrint" },
  },
  {
    id: "teamnote",
    name: "A team note for today",
    switch: { kind: "app", app: NOTES_APP, key: "labsTeamToday" },
  },
  {
    id: "reword",
    name: "Reword what you choose",
    switch: { kind: "app", app: NOTES_APP, key: "labsReword" },
  },
  {
    id: "notecomments",
    name: "Comments on the text",
    switch: { kind: "app", app: NOTES_APP, key: "labsNoteComments" },
  },
  {
    id: "notereads",
    name: "Ask people to read this",
    switch: { kind: "app", app: NOTES_APP, key: "labsNoteReads" },
  },
  {
    id: "todowho",
    name: "Give a to-do to a teammate",
    switch: { kind: "app", app: NOTES_APP, key: "labsTodoWho" },
  },
  {
    id: "filepreviews",
    name: "See a folder's pictures as a grid",
    switch: { kind: "app", app: FILES_APP, key: "labsPreviews" },
  },
  {
    id: "filetables",
    name: "Sort and add up a table",
    switch: { kind: "app", app: FILES_APP, key: "labsTables" },
  },
  {
    id: "pickseveral",
    name: "Pick several files",
    switch: { kind: "app", app: FILES_APP, key: "labsPick" },
  },
  {
    id: "filespace",
    name: "Where the space goes",
    switch: { kind: "app", app: FILES_APP, key: "labsSpace" },
  },
  {
    id: "quicklook",
    name: "Quick look and details",
    switch: { kind: "app", app: FILES_APP, key: "labsLook" },
  },
  {
    id: "filerules",
    name: "Folder rules",
    switch: { kind: "app", app: FILES_APP, key: "labsRules" },
  },
  {
    id: "comparefiles",
    name: "Compare two files",
    switch: { kind: "app", app: FILES_APP, key: "labsCompare" },
  },
  {
    id: "foldernote",
    name: "A folder's own notes",
    switch: { kind: "app", app: FILES_APP, key: "labsFolderNote" },
  },
  {
    id: "filenames",
    name: "Names from what is inside",
    switch: { kind: "app", app: FILES_APP, key: "labsNames" },
  },
  {
    id: "filetree",
    name: "The whole folder tree",
    switch: { kind: "app", app: FILES_APP, key: "labsTree" },
  },
  {
    id: "filesgit",
    name: "What changed since your last commit",
    switch: { kind: "app", app: FILES_APP, key: "labsGitMarks" },
  },
  {
    id: "sharedfiles",
    name: "Shared files",
    switch: { kind: "app", app: FILES_APP, key: "labsShelf" },
  },
  {
    id: "clearcopies",
    name: "Clear out copies",
    switch: { kind: "app", app: FILES_APP, key: "labsCopies" },
  },
  {
    id: "askfolder",
    name: "Ask this folder",
    switch: { kind: "app", app: FILES_APP, key: "labsAskFolder" },
  },
  {
    id: "editpicture",
    name: "Crop and resize a picture",
    switch: { kind: "app", app: FILES_APP, key: "labsPictureEdit" },
  },
  {
    id: "morekinds",
    name: "See Word, Excel, sound and video",
    switch: { kind: "app", app: FILES_APP, key: "labsKinds" },
  },
  {
    id: "filefinder",
    name: "Find a file you half remember",
    switch: { kind: "app", app: FILES_APP, key: "labsFinder" },
  },
  {
    id: "fileflags",
    name: "Files to come back to",
    switch: { kind: "app", app: FILES_APP, key: "labsFlags" },
  },
  {
    id: "filecollections",
    name: "Collections of files",
    switch: { kind: "app", app: FILES_APP, key: "labsCollections" },
  },
  {
    id: "filehistory",
    name: "History of what was done",
    switch: { kind: "app", app: FILES_APP, key: "labsHistory" },
  },
  {
    id: "foldersetup",
    name: "Start a folder the way you always do",
    switch: { kind: "app", app: FILES_APP, key: "labsFolderSetup" },
  },
  {
    id: "filestart",
    name: "A start page for Files",
    switch: { kind: "app", app: FILES_APP, key: "labsStart" },
  },
  {
    id: "fileovertime",
    name: "How the space changed in Files",
    switch: { kind: "app", app: FILES_APP, key: "labsOverTime" },
  },
  {
    id: "fileviews",
    name: "Icons, columns and groups in Files",
    switch: { kind: "app", app: FILES_APP, key: "labsViews" },
  },
  {
    id: "newhere",
    name: "What is new here",
    switch: { kind: "app", app: FILES_APP, key: "labsNewHere" },
  },
  {
    id: "foldercheckpoint",
    name: "Keep a folder as it is now",
    switch: { kind: "app", app: FILES_APP, key: "labsFolderCheckpoint" },
  },
  {
    id: "filemake",
    name: "Make something from a file",
    switch: { kind: "app", app: FILES_APP, key: "labsMakeFrom" },
  },
  {
    id: "picturesready",
    name: "Pictures ready to send",
    switch: { kind: "app", app: FILES_APP, key: "labsSendReady" },
  },
  {
    id: "zipfiles",
    name: "Look inside a zip",
    switch: { kind: "app", app: FILES_APP, key: "labsZip" },
  },
  {
    id: "cleanpapers",
    name: "Photos of papers to a PDF",
    switch: { kind: "app", app: FILES_APP, key: "labsPapers" },
  },
  {
    id: "lookphotos",
    name: "Go through photos",
    switch: { kind: "app", app: FILES_APP, key: "labsPhotos" },
  },
  {
    id: "pdfpages",
    name: "Arrange PDF pages",
    switch: { kind: "app", app: FILES_APP, key: "labsPdfPages" },
  },
  {
    id: "copyacross",
    name: "Copy files to another workspace",
    switch: { kind: "app", app: FILES_APP, key: "labsOtherWorkspace" },
  },
  {
    id: "filestory",
    name: "About this file",
    switch: { kind: "app", app: FILES_APP, key: "labsFileStory" },
  },
  {
    id: "filestable",
    name: "Make a table from these files",
    switch: { kind: "app", app: FILES_APP, key: "labsFilesTable" },
  },
  {
    id: "smallpdf",
    name: "Make a PDF smaller",
    switch: { kind: "app", app: FILES_APP, key: "labsSmallPdf" },
  },
  {
    id: "grid",
    name: "Tables as a grid",
    switch: { kind: "app", app: EDITOR_APP, key: "labsGrid" },
  },
  {
    id: "parts",
    name: "Go to a part of the file",
    switch: { kind: "app", app: EDITOR_APP, key: "labsParts" },
  },
  {
    id: "bothviews",
    name: "Write beside the preview",
    switch: { kind: "app", app: EDITOR_APP, key: "labsBeside" },
  },
  {
    id: "filechanges",
    name: "See what you changed",
    switch: { kind: "app", app: EDITOR_APP, key: "labsChanges" },
  },
  {
    id: "gitchanges",
    name: "Changes since your last commit",
    switch: { kind: "app", app: EDITOR_APP, key: "labsGitChanges" },
  },
  {
    id: "codeleftoff",
    name: "Where you left off in the code",
    switch: { kind: "app", app: EDITOR_APP, key: "labsCodeLeftOff" },
  },
  {
    id: "branchwork",
    name: "Files for each branch",
    switch: { kind: "app", app: EDITOR_APP, key: "labsBranchWork" },
  },
  {
    id: "runerrors",
    name: "Errors from your last run, in the code",
    switch: { kind: "app", app: EDITOR_APP, key: "labsRunErrors" },
  },
  // The Editor's own setting: the pages from this computer that are open in the Browser tell their errors, which are marked on their
  // lines, and each save has them looked at again (apps/editor src/site, apps/browser src/sites, link `coding.page`). No model.
  {
    id: "yourpage",
    name: "Your page, checked as you save",
    switch: { kind: "app", app: EDITOR_APP, key: "labsYourPage" },
  },
  {
    id: "seevalue",
    name: "See a value when it runs",
    switch: { kind: "app", app: EDITOR_APP, key: "labsSeeValue" },
  },
  {
    id: "twofiles",
    name: "Keep a second file in view",
    switch: { kind: "app", app: EDITOR_APP, key: "labsTwoFiles" },
  },
  {
    id: "fileproblems",
    name: "Say what is wrong in this file",
    switch: { kind: "app", app: EDITOR_APP, key: "labsProblems" },
  },
  {
    id: "codenotes",
    name: "Code in your notes",
    switch: { kind: "app", app: EDITOR_APP, key: "labsCodeNotes" },
  },
  {
    id: "taskcode",
    name: "Work on a task",
    switch: { kind: "app", app: EDITOR_APP, key: "labsTask" },
  },
  {
    id: "linestory",
    name: "The story of a line",
    switch: { kind: "app", app: EDITOR_APP, key: "labsLineStory" },
  },
  {
    id: "codetodos",
    name: "To-dos in your code",
    switch: { kind: "app", app: EDITOR_APP, key: "labsCodeTodos" },
  },
  {
    id: "codemap",
    name: "A map of your code",
    switch: { kind: "app", app: EDITOR_APP, key: "labsCodeMap" },
  },
  {
    id: "codehelp",
    name: "Code help",
    switch: { kind: "app", app: EDITOR_APP, key: "labsCode" },
  },
  {
    id: "replacefiles",
    name: "Replace in every file",
    switch: { kind: "app", app: EDITOR_APP, key: "labsReplaceFiles" },
  },
  {
    id: "jsonview",
    name: "Read JSON as an outline",
    switch: { kind: "app", app: EDITOR_APP, key: "labsJsonView" },
  },
  {
    id: "logview",
    name: "Read a log file",
    switch: { kind: "app", app: EDITOR_APP, key: "labsLogView" },
  },
  {
    id: "database",
    name: "Look inside a database file",
    switch: { kind: "app", app: EDITOR_APP, key: "labsDatabase" },
  },
  {
    id: "filelines",
    name: "Lines you can work with",
    switch: { kind: "app", app: EDITOR_APP, key: "labsLines" },
  },
  {
    id: "linecomments",
    name: "Comments on a line",
    switch: { kind: "app", app: EDITOR_APP, key: "labsComments" },
  },
  {
    id: "edittogether",
    name: "Edit together",
    switch: { kind: "app", app: EDITOR_APP, key: "labsTogether" },
  },
  {
    id: "codeguides",
    name: "See how code is nested",
    switch: { kind: "app", app: EDITOR_APP, key: "labsGuides" },
  },
  {
    id: "commitfiles",
    name: "Review and commit",
    switch: { kind: "app", app: EDITOR_APP, key: "labsCommit" },
  },
  {
    id: "runandfix",
    name: "Run and fix",
    switch: { kind: "app", app: EDITOR_APP, key: "labsRun" },
  },
  {
    id: "findnames",
    name: "Go to where a name is defined",
    switch: { kind: "app", app: EDITOR_APP, key: "labsNames" },
  },
  {
    id: "sayedit",
    name: "Change code by saying so",
    switch: { kind: "app", app: EDITOR_APP, key: "labsSayEdit" },
  },
  // Agent hub: Memory as a notebook (agent.html). Lives in the Agent app (core/memory/notebook.ts, ui/Notebook.tsx), so the
  // switch is the Agent's own setting. It only narrows: lines whose words came from outside you wait until you keep them.
  {
    id: "notebook",
    name: "Memory as a notebook",
    switch: { kind: "app", app: AGENT_APP, key: "labsNotebook" },
  },
  // Start hub: The door (start.html#door). Joining an organisation by invite shows the door first: the organisation, who
  // invited you, and what it can manage, see and never see, from the invite preview and Portal's role matrix. Nothing is
  // joined until the person presses Accept, which runs the same join as the old button (state/door.ts, pages/settings/Door.tsx).
  {
    id: "door",
    name: "See an organisation before you join",
    switch: { kind: "core", key: "labs.door" },
    place: "start",
  },
  // Apps hub: Dashboard that writes itself (apps.html, CRITIQUE row "apps | Dashboard that writes itself"). The shell notices,
  // on this device, which apps you open and when, the rooms you enter, what is on Schedule and the tabs Gravity says you
  // return to (state/dashWrite.ts, dashWriteStore.ts); the Dashboard turns that into ghost widgets with a because line and
  // Add / Not now, and offers to remove a widget nobody has pressed in weeks (apps/dashboard/src/core/dashWrite.ts); each line
  // behind a suggestion is a switch, and the suggestion is reworked from the lines left on. It needs
  // both sides, so it is a core switch. Nothing is added, removed or moved until the person presses.
  {
    id: "dashwrite",
    name: "Widgets suggested from your use",
    switch: { kind: "core", key: "labs.dashwrite" },
    place: MINI.dashboard,
  },
  // Settings hub: Materials, not themes (settings.html#materials). Quick Style gets a tray of swatches (Paper, Slate, Linen) that
  // colour the shell's chrome (sidebar, top band, pane heads) as a second axis beside Light and Dark, by press or by dragging
  // a swatch onto the window, with Undo; and Theme from a photo, read on this device only, every text pair checked for
  // contrast before it can apply (state/materials.ts, materialsStore.ts, frame/MaterialTray.tsx). The same tray sits next to Look in
  // Settings › Appearance, and runtime and pop-out windows wear the material on their bar (frame/PopWindow.tsx).
  {
    id: "materials",
    name: "Paper, slate and linen colours",
    switch: { kind: "core", key: "labs.materials" },
    place: "look",
  },
  // Apps hub: Focus dims the world (apps.html#focus-dim; CRITIQUE: it owns the notification hold, Quiet focus is its "one pane lit"
  // setting). A shell scrim over every pane but the one you chose, and a hold on notices that ends in a digest. Local only: nothing
  // tells anyone you are heads-down, and nothing held is ever answered for you (state/focusDim.ts, frame/FocusDim.tsx).
  {
    id: "focusdim",
    name: "Dim everything but your focus",
    switch: { kind: "core", key: "labs.focusdim" },
    place: "topbar",
  },
  // Apps hub: System Monitor as a pond (apps.html, "System Monitor as a pond"; CRITIQUE row 3/1/4). Lives entirely in System
  // Monitor (core/pond.ts, ui/Pond.tsx), so the switch is its own setting. It only reads the process groups host.metrics
  // already reports; no network, no model, and no new way to stop or quit anything.
  {
    id: "pond",
    name: "See what is heavy in Mini",
    switch: { kind: "app", app: SYSMON_APP, key: "labsPond" },
  },
  // Sidebar hub: Lanes (sidebar.html#lanes; CRITIQUE: "Lanes should be a Rooms state"). Built as a way to show the room you
  // are in, not a second sidebar: its tabs, notes and runs sorted into a few named horizontal lanes you drag between, saved
  // with the room on this device. Opening a lane puts its items side by side. Nothing opens or closes (state/lanes.ts,
  // state/lanesStore.ts, frame/sidebar/Lanes.tsx).
  {
    id: "lanes",
    name: "A room in lanes",
    switch: { kind: "core", key: "labs.lanes" },
    place: "sidebar",
  },
  // Start hub: The desk at this hour (start.html#desk; CRITIQUE: "the desk scene is a skin of The next thing"). The home page
  // (the first empty pane, frame/Home.tsx) in the light of this device's clock, with the day's list: today's next Schedule events,
  // the pane the rim lights, a break, a kept Cairn stone, the season (state/deskHour.ts, deskHourStore.ts, frame/DeskHour.tsx).
  // Nothing is loaded or run. It was a drawn desk first; docs/design/home.md says why it is not one now.
  {
    id: "deskhour",
    name: "Start page that follows the day",
    switch: { kind: "core", key: "labs.deskhour" },
    place: "history",
  },
  // Portal hub: Apps that grow (portal.html "Apps that grow"; CRITIQUE row 2/2/4). Library › Installed shows each app as a tile
  // whose size follows how often it is opened and how long it has your focus on this device, fading after two unused weeks and
  // wilting after six, each with a sentence saying why (state/grow.ts, growStore.ts, pages/library/Garden.tsx). A wilted app offers
  // "Uninstall it?", which only opens its own Uninstall and confirmation. Nothing is removed, disabled or hidden on its own, and usage
  // stays on this device (the hub's org-wide admin view is not built).
  {
    id: "grow",
    name: "Apps sized by use",
    switch: { kind: "core", key: "labs.grow" },
    place: "library",
  },
  // Portal hub: The org at a glance (portal.html#floor; CRITIQUE row 3/2/2). Lives in the Portal app (apps/portal/src/floor.ts,
  // sections/Floor.tsx), so the switch is the Portal's own setting. A read-only view over data Portal already loads, each part
  // only where the viewer's role may already see it; pressing anything opens its existing Portal section. The draft-rule tray
  // (floorDryRun.ts, sections/FloorTray.tsx) dry-runs only; nothing in it saves, publishes or applies a rule.
  {
    id: "floor",
    name: "Your organisation as a floor plan",
    switch: { kind: "app", app: PORTAL_APP, key: "labsFloor" },
  },
  // Agent hub: Recipes by doing (agent.html#recipes-by-doing; CRITIQUE row 2/4/2: Chrome DevTools Recorder, Automator's record).
  // Core, because recording happens in the shell across apps; saving goes through the Recipes app's own recipes.save.v1 and a
  // saved recipe runs through Recipes' ordinary run and approval path (state/recdo.ts, recdoStore.ts, frame/Recdo.tsx). Apps describe
  // actions done in their own screen with `mini.actions.did` (@mini/types/actionDid; recdoStore.ts `noteAppDid`).
  {
    id: "recdo",
    name: "Make a recipe by doing it",
    switch: { kind: "core", key: "labs.recdo" },
    place: "commands",
  },
  {
    id: "routineweek",
    name: "Your week of routines",
    switch: { kind: "app", app: RECIPES_APP, key: "labsRoutineWeek" },
  },
  {
    id: "rundetail",
    name: "What this run found",
    switch: { kind: "app", app: RECIPES_APP, key: "labsRunDetail" },
  },
  {
    id: "stepfails",
    name: "When a step fails",
    switch: { kind: "app", app: RECIPES_APP, key: "labsStepRetry" },
  },
  {
    id: "recipeideas",
    name: "Ideas from what you repeat",
    switch: { kind: "app", app: RECIPES_APP, key: "labsRecipeIdeas" },
  },
  {
    id: "recipeshere",
    name: "Recipes for the app you're in",
    switch: { kind: "app", app: RECIPES_APP, key: "labsRecipesHere" },
  },
  {
    id: "pagewatch",
    name: "Check a web page by itself",
    switch: { kind: "app", app: RECIPES_APP, key: "labsPageWatch" },
  },
  {
    id: "recipewhen",
    name: "Start a recipe from a file, an event or a download",
    switch: { kind: "app", app: RECIPES_APP, key: "labsWhen" },
  },
  {
    id: "readinside",
    name: "Let a recipe read what a document says",
    switch: { kind: "app", app: RECIPES_APP, key: "labsReadInside" },
  },
  // Hub: "From sentence to app" (portal.html#sentence). It lives entirely in Builder, so its switch is Builder's own setting.
  {
    id: "sentenceapp",
    name: "Start an app from a sentence",
    switch: { kind: "app", app: BUILDER_LAB_APP, key: "labsSentenceApp" },
  },
  // Apps hub: One surface (apps.html "One surface"; CRITIQUE row 3/5/2). A note in Notes, a sticky on a Canvas board and a card
  // on the Team board's personal board are one object shown up to three ways: the shell keeps which items are the same object,
  // on this device (state/oneSurface.ts, oneSurfaceStore.ts), each app shows where else it lives, and any of them can be put in
  // the others from its own side.
  {
    id: "surface",
    name: "One note in several places",
    switch: { kind: "core", key: "labs.surface" },
    place: MINI.notes,
  },
  // Apps hub: Moldable by talking (apps.html, CRITIQUE row 3/4/2). Lives entirely in Moldable (core/molds.ts, ui/MoldTalk.tsx),
  // so the switch is Moldable's own setting. A request about a saved table, list, bar chart or tree view becomes separate changes
  // from a few fixed local rules (no network, no model); each is shown before and after and kept only when the person accepts it, every kept change
  // has its own Undo, and a change is data on that one view: it never runs code or reaches another app.
  {
    id: "moldtalk",
    name: "Change a view by describing it",
    switch: { kind: "app", app: MOLDABLE_APP, key: "labsMoldTalk" },
  },
  // Frontier hub: Fork the moment, desk scope (frontier.html#fork-moment, shell.html#rewind-desk; CRITIQUE "Time travel").
  // Built on Tape's record only: "Fork from here" in Rewind the desk opens a new Room laid out as the desk was, pages at
  // their address, everything else as it is now, with a note on each pane that could not be put back. The desk you are on
  // stays as it is; Rooms shows both side by side. No agent step is run and nothing is replayed (state/forkMoment.ts,
  // state/forkMomentStore.ts, frame/ForkBranch.tsx).
  {
    id: "fork",
    name: "Open an earlier moment as a room",
    switch: { kind: "core", key: "labs.fork" },
    place: "history",
    alsoNeeds: "tape",
  },
  {
    id: "wakelater",
    name: "Wake me later",
    switch: { kind: "app", app: AGENT_APP, key: "labsWakeLater" },
  },
  // Rooms on a tablet (mobile.html#tablet-rooms): at 640 to 1024 px, or on a touch-first device, Rooms work by touch. The
  // Rooms list opens as a bottom sheet of room cards, a two-finger or bottom-edge swipe moves between rooms, two panes
  // stand side by side and a third waits as a slide-over that can be pinned in, and controls grow to 44 px. Off: nothing
  // changes at any width (state/tabletRooms.ts, state/tabletRoomsStore.ts, frame/TabletRooms.tsx).
  {
    id: "tabletrooms",
    name: "Rooms on a tablet",
    switch: { kind: "core", key: "labs.tabletrooms" },
    place: "sidebar",
  },
  // Mobile hub: Say it, land it (mobile.html#say-it-land-it; CRITIQUE row "Say it, land it"). It spans the phone Companion
  // (apps/remote: ui/Capture.tsx, ui/sayLandQueue.ts, src/sayland.ts) and the shell (state/saylandStore.ts), so one core
  // switch gates both: with it off the Mac publishes no Rooms digest, so the phone shows no Capture tab, and the shell ignores
  // any capture. Matching is word rules on the phone, no model and no network; a capture travels only over the existing Remote
  // link to the paired Mac; it lands as a line in Notes, or as a draft in the Agent's message box that is never sent.
  {
    id: "sayland",
    name: "Send a thought from your phone",
    switch: { kind: "core", key: "labs.sayland" },
    place: REMOTE_APP,
  },
  {
    id: "pocket",
    name: "Phone button for commands",
    switch: { kind: "app", app: REMOTE_APP, key: "labsPocket" },
  },
  // frontier.html#night-crew: three named colleagues (researcher, bookkeeper, scribe) work through a board of tasks on this
  // device when the person presses Run the night, within a token budget, and leave a standup with the questions that need
  // them at the top. Each only reads, within what the person already lets the Agent read; what needs a yes becomes a
  // question, and nothing is sent (apps/agent/src/core/nightcrew.ts, ui/NightCrew.tsx). Lives entirely in the Agent.
  {
    id: "nightcrew",
    name: "Overnight tasks for helpers",
    switch: { kind: "app", app: AGENT_APP, key: "labsNightCrew" },
  },
  // A repository's own .mini/worktree.json (apps/agent/src/core/worktree-config.ts; host.git worktreeAdd `share` and
  // `copy`): what a new worktree thread should start with. Off by default because the file arrives with a clone: a linked
  // folder is shared with the main checkout and a copied file may hold secrets, so nothing in it acts unseen, and the
  // setup script needs its own yes for that exact text. Lives entirely in the Agent.
  {
    id: "worktreeseed",
    name: "Worktree setup file",
    switch: { kind: "app", app: AGENT_APP, key: "labsWorktreeSeed" },
  },
  // Shell hub: Chrome on demand (shell.html#chrome-on-demand; CRITIQUE row "Chrome on demand", once parked because Snap Layouts
  // needs the maximize button and people who cannot hover lost the chrome). After sustained typing or reading in the focused
  // pane, at that pane's own pace (Never until the person sets one), the band's paint settles into a thin seam; the window's
  // buttons stay in a corner tab and the band stays whole in the accessibility tree. Four ways back, none needing hover. App
  // frames say only that the person is typing or reading (`shell.busy`), and only while this is on; the pace is kept on this
  // device; nothing leaves it (state/chromeOnDemand.ts, frame/ChromeSeam.tsx).
  {
    id: "chromeond",
    name: "Hide the top bar while you work",
    switch: { kind: "core", key: "labs.chromeond" },
    place: "panes",
  },
  // Mobile hub: Phone as a remote hand (mobile.html#remote-hand; CRITIQUE row "Phone as a remote hand"). It spans the phone
  // Companion (apps/remote: ui/Hand.tsx, src/remotehand.ts) and the shell (state/remoteHandStore.ts, frame/RemoteHand.tsx), so one
  // core switch gates both: with it off the Mac publishes no hand state, the phone shows no Hand tab, and the shell ignores any move
  // or click. The cursor is the person's own (never a guest's, never the agent's). Before any remote click the shell checks the
  // target and refuses approval verbs (all but Don't allow) and anything that sends, pays, deletes, allows, grants, signs or submits
  // (@mini/types/remoteHand). Clicks reach only Mini's own window and panes; it goes over the existing Remote link only.
  {
    id: "remotehand",
    name: "Use your phone as a trackpad",
    switch: { kind: "core", key: "labs.remotehand" },
    place: REMOTE_APP,
  },
  // Mobile hub: Ink commands (mobile.html#ink-commands; CRITIQUE row "mobile#ink-commands"). With a pen (never a mouse or a
  // finger), a stroke over a pane is read as a command on the block under it: a loop picks a paragraph or list item in Notes,
  // a strike offers to cut it (with Undo), an arrow from a block into another pane offers to plug it in as a patch cable, and
  // a scribble across the seam offers to unplug the cable there. The reading is on this device and deterministic, and
  // nothing acts until the person presses Do it (state/circleit.ts, state/circleitStore.ts, frame/CircleIt.tsx; Notes'
  // src/ink.ts, the Editor's src/ink.ts; the SDK forwards pen points only, sdk/js/src/ink.ts). Arrows and scribbles need
  // Patch cables on. "Ask the Agent about this" only puts a draft in the Agent's message box (source "ink", never sent).
  {
    id: "circleit",
    name: "Pen strokes as commands",
    switch: { kind: "core", key: "labs.circleit" },
    place: MINI.notes,
    alsoNeeds: "cables",
    alsoNeedsFor: "arrows and scribbles",
  },
  // Moonshots hub, the grounded set: Baton, one writer per pane with agent edits held and rebased (moonshots.html). Lives in
  // Notes (apps/notes/src/baton.ts, BatonPanel.tsx); the shell only tells Notes frames the switch (state/baton.ts). It holds
  // and orders what the Agent already writes through `notes.update.v1`; it lets the Agent do nothing new.
  {
    id: "baton",
    name: "Hold Agent edits while you type",
    switch: { kind: "core", key: "labs.baton" },
    place: MINI.notes,
  },
  // Moonshots hub, the grounded set: Tab for the desk (moonshots.html, "Tab for the desk, finish what you just did across apps";
  // Excel Flash Fill and Cursor Tab are the same gesture). It reads only the shell's own record of what the person did (Recipes by
  // doing's action tap and desk watcher), keeps the session's last steps in memory, and never suggests or runs a step that sends,
  // posts, deletes or approves anything (state/deskTab.ts, state/deskTabStore.ts, frame/DeskTab.tsx).
  {
    id: "desktab",
    name: "Repeat your last move with Tab",
    switch: { kind: "core", key: "labs.desktab" },
    place: "panes",
  },
  // Frontier hub: Standing in the Commons (frontier.html#standing-room), its flat fallback, which the hub's "Bets worth placing"
  // says to prove first. The panes on screen stand around you as cards on an Arc, a Ring or a Wall; you turn with a slider, the
  // arrow keys or a drag, and the card you face is the focused pane (the shell's one focus signal, `focusView`). The pane in
  // front is the real pane, live; the others are labelled cards (with Zoom out to the desk's last picture of the page, when it
  // took one), and a split pair turns together as one card. Its own key is ⌘⇧H. Nothing about the layout changes; how the cards
  // stand is kept per Room on this device only, and nothing leaves it; no headset (state/commons.ts, state/commonsStore.ts,
  // frame/Commons.tsx, frame/commonsCommands.ts).
  {
    id: "commons",
    name: "Panes standing around you",
    switch: { kind: "core", key: "labs.commons" },
    place: "panes",
  },
  // Command hub, "Pointer tail" with "One island (for an unfocused window)" (command.html#pointer-tail). The tail shows the
  // island's own list (state/pointerTail.ts, pointerTailStore.ts, frame/PointerTail.tsx); its Stop is the sidebar's run Stop and
  // its Steer the Agent's own `agent.run.steer.v1`, run as the person, so the usual rules and approvals apply. It approves
  // nothing: a waiting approval is a mark that opens the shell's approval card.
  {
    id: "pointertail",
    name: "Running work beside the pointer",
    switch: { kind: "core", key: "labs.pointertail" },
    place: "look",
  },
  // Cue sheet (apps.html#cue-sheet): a meeting as a run of cues for your own desk, per Room. Next cue arranges the panes and
  // shows the cue's card, sticky or note; the scrub shows an earlier cue without moving the desk; minutes point at their
  // sources. The Agent is only handed a brief as a draft, or asked on a press to draft minutes in read mode; nothing else
  // (state/cueSheet.ts, state/cueSheetStore.ts, frame/CueSheet.tsx). No following other people's desks: that would send data.
  {
    id: "cuesheet",
    name: "Meeting plan",
    switch: { kind: "core", key: "labs.cuesheet" },
    place: "sidebar",
  },
  // Rooms spec, "Beyond v1: rooms that drift" (rooms-spec.html#later): the Room list ordered by Recency (today's order) or by
  // Pull. Rooms that need you (an approval, a run waiting on you, a reply, something due on Schedule that names the room) or
  // that you keep coming back to float up, and each row that moved says why. The order changes only when the list is opened
  // again or after you have been away from it (rows then slide to their places, or just appear there with motion reduced), placed rooms stay
  // put, and the reasons come only from what the shell already knows on this device: no model, nothing sent (state/drift.ts,
  // state/driftStore.ts, frame/sidebar/DriftOrder.tsx).
  {
    id: "drift",
    name: "Rooms that need you, first",
    switch: { kind: "core", key: "labs.drift" },
    place: "sidebar",
  },
  // What needs you, first (labs.attention): the Tabs and Stacks lists lift rows by what they ask of the person, in three steps:
  // waiting on you, finished or replied and not yet seen, still working. The unread dot is the shell's own latch here: an app
  // clears its unread when its tab becomes active even with the window behind another, so the shell keeps the mark until the
  // row was on screen with Mini's window in front and the person there. Off by default: it reorders the layout everyone sees,
  // and whether the window counts as in front while a native web view has the keyboard is not yet checked in the desktop
  // build (it fails toward "still unread"). On this device only: no model, nothing sent (state/attention.ts,
  // state/attentionStore.ts, frame/sidebar/attentionHold.ts).
  {
    id: "attention",
    name: "What needs you, first",
    switch: { kind: "core", key: "labs.attention" },
    place: "sidebar",
  },
  // Point it out to the Agent (design mode). Lives entirely in the Browser, so it is the Browser's own setting: with it on, the
  // Browser menu offers a pick of one part of the page, and the Agent gets the person's note with that part's HTML, styles,
  // nearby text and a picture as a draft to read before sending (apps/browser core/designPick.ts, designPick.ts,
  // ui/DesignPickDialog.tsx). Off, no menu entry is shown, no script is injected and nothing is read.
  {
    id: "designpick",
    name: "Point it out to the Agent",
    switch: { kind: "app", app: BROWSER_APP, key: "labsDesignPick" },
  },
  // Open the code for this part: the Browser's own setting. Only on a page served from this computer; the page is asked what one of
  // its parts is, and the Editor looks for the lines that draw it (apps/browser src/partcode, apps/editor src/frompage). No model.
  {
    id: "partcode",
    name: "Open the code for this part",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPartCode" },
  },
  {
    id: "editwords",
    name: "Change the words on your page",
    switch: { kind: "app", app: BROWSER_APP, key: "labsEditWords" },
  },
  {
    id: "pagelook",
    name: "Change how it looks",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPageLook" },
  },
  // Practice copy: the Browser's own setting too. A page's fields and buttons as an outline the person can use, to build an action
  // for the site and save it as a recipe (apps/browser core/practice.ts, practice.ts, ui/PracticeDialog.tsx). The site is asked
  // nothing. Off, no menu entry is shown and no page is read.
  {
    id: "practice",
    name: "Practice copy",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPractice" },
  },
  // Page checks: the Browser's own setting. What the person does on a page is recorded as steps and run again as a check, with no
  // model: a script in the page finds each element again, several ways, and says what was there instead when it can't
  // (apps/browser src/pagecheck). Off, no menu entry is shown, no page gets the script, and the three actions refuse.
  {
    id: "pagechecks",
    name: "Check your website",
    switch: { kind: "app", app: BROWSER_APP, key: "labsSiteChecks" },
    was: ["labsPageChecks", "labsPageCalls"],
  },
  // Run once for each row: Tests' own setting (apps/testing src/core/rows.ts, table.ts, src/ui/Rows.tsx). Off, no way to give a table is
  // shown, a table given before is not used, and a check compares with what is typed in it.
  {
    id: "testrows",
    name: "Run once for each row",
    switch: { kind: "app", app: TESTING_APP, key: "labsRows" },
  },
  // Compare two servers: Tests' own setting (apps/testing src/core/compare.ts, src/ui/Compare.tsx). Off, the view cannot be opened and
  // nothing is sent twice.
  {
    id: "testcompare",
    name: "Compare two servers",
    switch: { kind: "app", app: TESTING_APP, key: "labsCompare" },
  },
  // Tests that run by themselves: Tests' own setting (apps/testing src/core/watch.ts, src/watch.ts, src/ui/Watch.tsx). Off, no time is set, and
  // one that is left does nothing and is taken away the next time it comes.
  {
    id: "testwatch",
    name: "Tests that run by themselves",
    switch: { kind: "app", app: TESTING_APP, key: "labsWatchTests" },
  },
  // Pretend server: Tests' own setting (apps/testing src/core/pretend.ts, src/pretend.ts, src/ui/Pretend.tsx) over the host's `net.listen`
  // (crates/mini-caps/src/listen.rs). Off, no server can be started and one that runs stops.
  {
    id: "testpretend",
    name: "Pretend server",
    switch: { kind: "app", app: TESTING_APP, key: "labsPretend" },
  },
  // Let the Agent run your tests: Tests' own setting (apps/testing src/core/agentRun.ts). The host asks before every run and refuses
  // everyone but Mini's Agent in an attended chat (crates/mini-host/src/ask_every.rs). Off, the Agent is refused as before.
  {
    id: "testagent",
    name: "Let the Agent run your tests",
    switch: { kind: "app", app: TESTING_APP, key: "labsAgentRuns" },
  },
  // Compare pages (docs/design/compare-pages.md): the Browser's own setting (apps/browser compareOpen.ts, comparePages.ts, core/compare*.ts,
  // ui/ComparePages.tsx). Off, no menu row is offered, no page is read and nothing is kept.
  {
    id: "comparepages",
    name: "Compare pages",
    switch: { kind: "app", app: BROWSER_APP, key: "labsComparePages" },
  },
  // Open links together (docs/design/open-links.md): the links of a note, a meeting and so on open as one tab group that knows the
  // way back. Several apps share it, so the switch is Mini's own and the shell tells them (frame/openLinksApps.ts).
  {
    id: "openlinks",
    name: "Open links together",
    switch: { kind: "core", key: "labs.openlinks" },
    place: BROWSER_APP,
  },
  // What links to this page (docs/design/page-links.md): the Browser's own setting (apps/browser core/pageLinks.ts, pageLinks.ts,
  // ui/PageLinks.tsx). Off, no app is asked and nothing is shown.
  {
    id: "pagelinks",
    name: "What links to this page",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPageLinks" },
  },
  // Notes on a video (docs/design/video-notes.md): the Browser's own setting (apps/browser videoNotesGate.ts, videoNotes.ts,
  // core/videoNotes*, ui/VideoNotes.tsx). Off, no page is looked at for a video and nothing is kept.
  {
    id: "videonotes",
    name: "Notes on a video",
    switch: { kind: "app", app: BROWSER_APP, key: "labsVideoNotes" },
  },
  // A link goes to the page you already have open (docs/design/page-links.md): the Browser's own setting (apps/browser core/sameTab.ts,
  // sameTab.ts). Off, a link matches only a tab at the very same address, or opens one more.
  {
    id: "sametab",
    name: "A link goes to the page you already have open",
    switch: { kind: "app", app: BROWSER_APP, key: "labsSameTab" },
  },
  // Say no to cookie notices (docs/design/cookie-notices.md): the Browser's own setting (apps/browser noticesLab.ts, notices.ts,
  // core/notices*, ui/NoticeSection.tsx). Off by default: it presses a button in the person's pages.
  {
    id: "cookienotices",
    name: "Say no to cookie notices",
    switch: { kind: "app", app: BROWSER_APP, key: "labsNotices" },
  },
  // Dark websites (docs/design/dark-pages.md): the Browser's own setting (apps/browser darkPagesLab.ts, darkPages.ts). Off by
  // default: it changes how other people's pages look.
  {
    id: "darkpages",
    name: "Dark websites",
    switch: { kind: "app", app: BROWSER_APP, key: "labsDarkPages" },
  },
  // Fill in your details (docs/design/fill-details.md): the Browser's own setting (apps/browser detailsGate.ts, details.ts, core/details*.ts,
  // ui/Details*.tsx). Off, no field is looked at, nothing is offered and nothing new is kept.
  {
    id: "filldetails",
    name: "Fill in your details",
    switch: { kind: "app", app: BROWSER_APP, key: "labsDetails" },
  },
  // Keep what you type (docs/design/typed.md): the Browser's own setting (apps/browser typedGate.ts, typed.ts, core/typed*,
  // ui/Typed*.tsx). Off, nothing typed is read, nothing is offered and nothing is kept.
  {
    id: "typedkept",
    name: "Keep what you type",
    switch: { kind: "app", app: BROWSER_APP, key: "labsTyped" },
  },
  // Find pages by what they said (docs/design/find-by-words.md): the Browser's own setting (apps/browser pageWordsLab.ts, pageWords.ts,
  // core/pageWords*, ui/PageWords*.tsx). Off by default: it keeps the text of pages. Turning it off deletes what it kept.
  {
    id: "pagewords",
    name: "Find pages by what they said",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPageWords" },
  },
  // Hide parts of a site (docs/design/hide-parts.md): the Browser's own setting (apps/browser hidePartsLab.ts, hideParts.ts, hidePartsPick.ts,
  // core/hideParts*, ui/Hide*.tsx). Off by default: it changes how other people's pages look. Off, no page is touched.
  {
    id: "hideparts",
    name: "Hide parts of a site",
    switch: { kind: "app", app: BROWSER_APP, key: "labsHideParts" },
  },
  // History by workspace (docs/design/history-by-workspace.md): the Browser's own setting (apps/browser core/historyWhere.ts, historyWhere.ts,
  // ui/HistoryWhere.tsx). Off, History lists every workspace's pages together, no visit says its workspace, and the shell tells the
  // Browser no workspace's name (frame/workspaceNamesFrames.ts).
  {
    id: "workspacehistory",
    name: "History by workspace",
    switch: { kind: "app", app: BROWSER_APP, key: "labsWorkspaceHistory" },
  },
  // Lives entirely in the Browser (apps/browser src/guide/). Off, no menu entry is shown and no page is listened to.
  {
    id: "pageguide",
    name: "Make a how-to guide",
    switch: { kind: "app", app: BROWSER_APP, key: "labsGuide" },
  },
  // Add from a page (docs/design/page-offers.md): the Browser's own setting (apps/browser offersOpen.ts, pageOffers.ts,
  // core/pageOffers*.ts, ui/PageOffersDialog.tsx). Off, the same row takes only a page's dates and a booking.
  {
    id: "pageoffers",
    name: "Add from a page: events, people, recipes, bills",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPageOffers" },
  },
  // Command hub, "One island (for an unfocused window)" (command.html#island): the island is a controller, not only a status
  // light. A click still opens the card; a press and hold (or a held Enter, with a visible hint) turns the island into a small
  // control centre in its own place in the band, so it never covers a pane header. Every control is a switch the shell already
  // has: voice capture, Mini's Do Not Disturb, the Presenting switch, and Pause all through the Agent's own
  // `agent.run.pause.v1`, run as the person. Resume all brings back exactly the runs paused here; nothing is approved
  // (state/islandControls.ts, state/islandControlsStore.ts, frame/IslandControls.tsx).
  {
    id: "islandcc",
    name: "Controls in the island",
    switch: { kind: "core", key: "labs.islandcc" },
    place: "topbar",
  },
  // Widgets at a glance (state/widgetGlance.ts, frame/WidgetGlance.tsx): core, because the sidebar and the top bar are the shell's.
  // Off by default: it takes a key, in apps too, that Mini left alone until now.
  {
    id: "widgetglance",
    name: "Widgets at a glance",
    switch: { kind: "core", key: "labs.widgetglance" },
    place: "commands",
  },
  // Your work across workspaces (state/acrossDay.ts, state/acrossWork.ts and their stores, frame/HomeAcross.tsx): core, because it is on the
  // home page, which is the shell's. Off by default: it is the one part of that page that asks apps for something.
  {
    id: "acrossday",
    name: "Your work across workspaces",
    switch: { kind: "core", key: "labs.acrossDay" },
    place: "history",
  },
  // Keep things on Home (state/homeKept.ts, state/homeKeptStore.ts, frame/HomeKept.tsx): core, because the list is the shell's and
  // no app reads it. Off by default: it adds a row to every menu in the sidebar.
  {
    id: "keptonhome",
    name: "Keep things on Home",
    switch: { kind: "core", key: "labs.keptOnHome" },
    place: "history",
  },
  // Keep a widget on screen (state/keptWidgets.ts, frame/KeptWidgets.tsx): core, because the shell draws the card over its panes.
  // Off by default: a card over the work is something a person asks for, and it adds a row to every widget's menu.
  {
    id: "keepwidget",
    name: "Keep a widget on screen",
    switch: { kind: "core", key: "labs.keepwidget" },
    place: "sidebar",
  },
  // Mobile hub: The run on the phone (mobile.html#live-run; CRITIQUE row "The run as a Live Activity"), the Companion's web version:
  // the native Live Activity and ongoing notification need a native host. It spans the shell (state/runCard.ts, runCardStore.ts)
  // and the phone (apps/remote: src/runcard.ts, ui/RunCards.tsx), so one core switch gates both: with it off the Mac publishes no
  // cards and takes no Stop or Steer from the phone. Cards carry the run's title, the pane or app, step titles and progress, over
  // the existing Remote link. Stop is the sidebar's own Stop; Steer sends a fixed chip's words through the Agent's own
  // `agent.run.steer.v1` as the person, so rules and approvals still apply; it approves nothing.
  {
    id: "runcard",
    name: "Agent runs on your phone",
    switch: { kind: "core", key: "labs.runcard" },
    place: REMOTE_APP,
  },
  // Remote: what the day holds, on the paired phone's first screen. It spans the shell (state/phoneTodayStore.ts) and the phone
  // (apps/remote: src/today.ts, ui/Today.tsx), so one core switch gates both: with it off the computer asks no app about the day,
  // publishes nothing of it and takes no tick. It sends more to the phone than Remote does without it, so it is off by default.
  {
    id: "phonetoday",
    name: "Today on your phone",
    switch: { kind: "core", key: "labs.phonetoday" },
    place: REMOTE_APP,
  },
  // Portal hub: A street, not a store (portal.html "A street, not a store"). Core, not the Portal's own setting, because the Library
  // it changes is the shell's page (pages/library), like Apps that grow. A layout over the catalogue the Library already loads
  // (pages/library/street.ts, Street.tsx): Add is the Library's own Get, so the install review decides as it does today, and
  // nothing new is approved, requested or sent.
  {
    id: "street",
    name: "The Library as a street",
    switch: { kind: "core", key: "labs.street" },
    place: "library",
  },
  // The shell at phone widths (mobile.html#phone-shell, "Phone-sized shell: a Room is the unit"; with Pocket Mini's
  // one-thumb fan brought into the shell). Under 520 px (PHONE_BREAKPOINT) the shell shows one pane at a time, full width,
  // with a strip that says where you are; arrows or a swipe step through the room's panes; Rooms and the sidebar open as
  // sheets; and a fan under the thumb offers the focused pane's own commands and the bar, run through the palette's own
  // path (frame/paneRun.ts), so forms, the second press and refusals are the palette's. Off: nothing changes at any width
  // (state/phoneShell.ts, state/phoneShellStore.ts, frame/PhoneShell.tsx).
  {
    id: "phoneshell",
    name: "Mini in a phone-sized window",
    switch: { kind: "core", key: "labs.phoneshell" },
    place: "panes",
  },
  // Browse hub: Drop files to paste paths (APP-TERM-12, browse.html). Lives in the Terminal app (drop.ts), so the switch is
  // Terminal's own setting. Paths only: a dropped file's contents are never read, nothing is sent anywhere, and the paths go
  // in through Terminal's normal paste (bracketed paste, the multi-line question), never followed by Enter. Off by default:
  // where the engine gives a dropped file no path (WebKit on macOS, WebView2 on Windows) it needs the Rust host to hand the
  // path over, and a remote Terminal would get this computer's paths.
  {
    id: "termdrop",
    name: "Drop files to paste paths",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsTermDrop" },
  },
  {
    id: "cmdlist",
    name: "Commands in this session",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsCommandList" },
  },
  {
    id: "openerrors",
    name: "Errors you can open",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsOpenErrors" },
  },
  {
    id: "afterfail",
    name: "What to do after a command fails",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsAfterFail" },
  },
  {
    id: "afterpull",
    name: "What came in after a pull",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsAfterPull" },
  },
  {
    id: "stickycmd",
    name: "Keep the command in sight",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsStickyCommand" },
  },
  {
    id: "localsite",
    name: "Open what just started",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsLocalSite" },
  },
  {
    id: "outputfilter",
    name: "Only the lines that match",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsOutputFilter" },
  },
  {
    id: "coversecrets",
    name: "Cover secrets on screen",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsCoverSecrets" },
  },
  {
    id: "termsetups",
    name: "Project set-ups",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsSetups" },
  },
  {
    id: "sessionnote",
    name: "Save a session as a note",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsSessionNote" },
  },
  {
    id: "scripts",
    name: "Run a project's scripts",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsScripts" },
  },
  // Terminal: one command again after each save (apps/terminal/src/repeat*.ts), from one press until Stop. The Editor says that a file
  // was saved (`editor.saved`), and the host's watch says it for other editors.
  {
    id: "repeatrun",
    name: "Run again when you save",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsRepeat" },
  },
  // Terminal: a command from plain words, and plain words for a failure (apps/terminal/src/sayit). What it finds in the person's own
  // commands, and its answers to common failures, need no model. The model is asked only by a press, after saying once what is sent.
  {
    id: "termsay",
    name: "Say what you want done",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsSayIt" },
  },
  // Terminal: a session is called by what runs in it (apps/terminal/src/atwork). Read from the shell's own marks and the command's
  // output on this computer; the short names alone are kept, sealed with the app's other data, so the launcher has them too.
  {
    id: "termatwork",
    name: "Sessions by what they are doing",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsAtWork" },
  },
  {
    id: "runtime",
    name: "Time left, and a time to run it later",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsRunTime" },
  },
  {
    id: "notesteps",
    name: "Work through a note's commands",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsNoteSteps" },
  },
  // Terminal: what a finished command left behind, and where it can go on (apps/terminal/src/runcard). A table is written by Files as a
  // new file and opened in Tables; a run goes to Notes' own sheet. Both only by a press, with values that look like secrets covered.
  {
    id: "termcard",
    name: "A card for the last command",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsRunCard" },
  },
  // Portal flow LIB-23: App blocked by an admin or yanked (portal.html, FLOWS.md LIB-23). Core, not the Portal's own setting,
  // because the card it changes is the shell's Library (pages/library). Words only: who blocked or yanked it and when, and a
  // plain line in place of Get saying what that means for an installed copy (pages/library/blockLine.ts). Off by default: only
  // the portal operator's version block reaches the shell today; an organisation's listing block and a yanked version need
  // fields the host does not send yet, and nothing stops or rolls back an installed copy on a block.
  {
    id: "libblocked",
    name: "Why a version was blocked",
    switch: { kind: "core", key: "labs.libblocked" },
    place: "library",
  },
  // Portal flow LIB-15: Add-on performance warning (portal.html, FLOWS.md LIB-15, DECISIONS D32). Core, because the pages it
  // changes are the shell's Library and an app's settings (pages/library/AddOnLoad.tsx). The count is the shell's own frame
  // registry (frame/bridge.ts `liveFrames`), nothing is measured or sent, and turning an add-on off is the app's usual
  // Enabled switch. Off by default: the shell does not mount add-on frames in a host's slots yet (AK21, which needs the host to
  // mint each add-on frame its own token), so today only an add-on's own settings page is ever a mounted add-on frame.
  {
    id: "addonperf",
    name: "Add-on performance warning",
    switch: { kind: "core", key: "labs.addonperf" },
    place: "library",
  },
  // Browse flow ENG-07: Engine per site, listed in Settings (browse.html, FLOWS.md ENG-07). Core, because the page is the shell's
  // Settings › Browser engine (pages/settings/engineSites.ts). Off by default: to share one store with the Browser's site menu,
  // Settings asks the host for a Browser token and reads and edits the Browser's own storage.kv as the Browser. That is the
  // person's own on-device data and nothing leaves the device, but it is a new pattern (the shell acting inside an app's private
  // storage), so it waits for a look before it ships on. The old-engine warning (ENG-08) is on for everyone.
  {
    id: "enginesites",
    name: "Engine per site, in Settings",
    switch: { kind: "core", key: "labs.enginesites" },
    place: BROWSER_APP,
  },
  {
    id: "genui",
    name: "Answers you can press",
    switch: { kind: "app", app: AGENT_APP, key: "labsGenUi" },
  },
  // Watch answers being drawn (docs/design/agent-live-drawing.md): the same cards, from the first word the model writes of them.
  // Off: a card comes whole, as before (apps/agent/src/core/surface-draft.ts, ui/genui/src/live.ts and pen.ts). On, it brings
  // "Answers you can press" with it, since there is nothing to draw without it.
  {
    id: "livedraw",
    name: "Watch answers being drawn",
    switch: { kind: "app", app: AGENT_APP, key: "labsLiveUi" },
  },
  // Compare sources (docs/design/agent-compare-sources.md): a table over a message's attachments whose quotes are looked for
  // on the device. Off: nothing is offered and a message is only a message (apps/agent/src/core/compare.ts, src/ui/CompareCard.tsx).
  {
    id: "comparesources",
    name: "Compare sources",
    switch: { kind: "app", app: AGENT_APP, key: "labsCompare" },
  },
  // Live cards under answers (docs/CONTRACT.md § 3.7 "Under an answer"): the person puts an app's own widget under an answer about it.
  // Off: nothing is offered, read or drawn (apps/agent/src/core/liveCards.ts, src/ui/liveCards.tsx).
  {
    id: "livecards",
    name: "Live cards under answers",
    switch: { kind: "app", app: AGENT_APP, key: "labsLiveCards" },
  },
  {
    id: "rapid",
    name: "Several takes at once",
    switch: { kind: "app", app: BUILDER_APP, key: "labsRapid" },
  },
  // Point at your app (docs/design/builder-point.md): Builder's preview gets a Point button; a click on a part of the
  // app pins it to the next ask, with one-press changes for that kind of part. Off: no button, the preview loads no
  // pointer script and asks are sent as typed (apps/builder/src/core/point.ts).
  {
    id: "pointat",
    name: "Point at your app",
    switch: { kind: "app", app: BUILDER_APP, key: "labsPointAt" },
    comesWith: "nocode",
  },
  // Before and now (docs/design/builder-compare.md): a Compare button over Builder's preview lays the version before the last
  // change over the app, split by a line you drag. Off: no button and no second frame (apps/builder/src/core/compare.ts).
  {
    id: "compare",
    name: "Before and now",
    switch: { kind: "app", app: BUILDER_APP, key: "labsCompare" },
    comesWith: "nocode",
  },
  // Edit text in place (docs/design/builder-words.md): click any text in your Builder app and type over it; the page changes
  // with no AI run, saved as its own step. Off: no Edit text button and no editor in the preview (apps/builder/src/core/words.ts).
  {
    id: "words",
    name: "Edit text in place",
    switch: { kind: "app", app: BUILDER_APP, key: "labsWords" },
    comesWith: "nocode",
  },
  // Quick style (docs/design/builder-look.md): try another accent colour or typeface on your Builder app, shown live, kept as one
  // step with no AI run. Off: no Style button and nothing in the preview to show a style with (apps/builder/src/core/look.ts).
  {
    id: "look",
    name: "Quick style",
    switch: { kind: "app", app: BUILDER_APP, key: "labsLook" },
    comesWith: "nocode",
  },
  // Ideas from your app (docs/design/builder-ideas.md): the asks offered under a finished Builder turn are read from the app
  // itself, each with why it was offered. Off: the fixed list of follow-ups (apps/builder/src/core/ideas.ts).
  {
    id: "ideas",
    name: "Ideas from your app",
    switch: { kind: "app", app: BUILDER_APP, key: "labsIdeas" },
    comesWith: "nocode",
  },
  // Try another way (docs/design/builder-another.md): copy a Builder app from its current version, or any earlier one still kept,
  // into a new app with a direction to try, and the original stays as it was. Off: no such button (apps/builder/src/core/another.ts).
  {
    id: "another",
    name: "Try another way",
    switch: { kind: "app", app: BUILDER_APP, key: "labsAnother" },
  },
  // App pictures (docs/design/builder-pictures.md): Start's "Your apps" shows each app's own first screen, small, drawn in a sealed
  // frame with its scripts taken out. Off: each app shows its first letter (apps/builder/src/core/pictures.ts).
  {
    id: "apppics",
    name: "App pictures",
    switch: { kind: "app", app: BUILDER_APP, key: "labsAppPictures" },
  },
  // App notes (docs/design/builder-notes.md): a few short lines kept with one Builder app that every change keeps in mind, named
  // above the box you type in. Off: no notes line and nothing extra goes to the model (apps/builder/src/core/appnotes.ts).
  {
    id: "appnotes",
    name: "App notes",
    switch: { kind: "app", app: BUILDER_APP, key: "labsAppNotes" },
  },
  // Other ways kept together (docs/design/builder-ways.md): in Your apps, copies made with Try another way sit under the app they
  // came from behind one "2 other ways" button. Off: every copy is a card of its own (apps/builder/src/core/ways.ts).
  {
    id: "otherways",
    name: "Other ways kept together",
    switch: { kind: "app", app: BUILDER_APP, key: "labsOtherWays" },
  },
  // Versions in pictures (docs/design/builder-versions.md): above Builder's chat, a row of small pictures of each version of the
  // app; pressing one goes back (or forward) to it. Off: no row (apps/builder/src/core/versions.ts, src/ui/Versions.tsx).
  {
    id: "versions",
    name: "Versions in pictures",
    switch: { kind: "app", app: BUILDER_APP, key: "labsVersions" },
  },
  // Ask without changing (docs/design/builder-askabout.md): beside Send in Builder's chat, Ask sends the words as a question about
  // the app; the answer comes in plain words and nothing in the app changes. Off: no Ask button (apps/builder/src/core/askabout.ts).
  {
    id: "askabout",
    name: "Ask without changing",
    switch: { kind: "app", app: BUILDER_APP, key: "labsAskAbout" },
    comesWith: "nocode",
  },
  // Apps that add to your other apps (docs/design/builder-app-sends.md): Builder's model is told about `mini.send`, with which an app
  // hands a task, a note or an event to another app through this shell's own chooser. Off: a new app cannot have it, and one that
  // has it already keeps it (apps/builder/src/core/app/sends.ts).
  {
    id: "appsends",
    name: "Apps that add to your other apps",
    switch: { kind: "app", app: BUILDER_APP, key: "labsSends" },
  },
  // Open things in their own app (docs/design/builder-app-opens.md): Builder's model is told about `mini.show`, with which a made app
  // opens a note, a task, an event or a file where it lives, through this shell's own hand-off. Off: a new app cannot have it, and one
  // that has it already keeps it (apps/builder/src/core/app/shows.ts).
  {
    id: "appopens",
    name: "Open things in their own app",
    switch: { kind: "app", app: BUILDER_APP, key: "labsOpens" },
  },
  // Choose what an app reads (docs/design/builder-app-sources.md): an installed app made in Builder that reads other apps gets the
  // panel "From your other apps". Off: no new app gets it, and one that has a choice keeps both (apps/builder/src/core/app/sources.ts).
  {
    id: "appsources",
    name: "Choose what an app reads",
    switch: { kind: "app", app: BUILDER_APP, key: "labsSources" },
  },
  // Your own data in the preview (docs/design/builder-real-preview.md): on a press, Builder reads the actions the app was allowed to
  // read and hands the answers to its preview, whose page is locked first (apps/builder/src/core/app/realPreview.ts, lockPage.ts).
  {
    id: "apprealpreview",
    name: "Your own data in the preview",
    switch: { kind: "app", app: BUILDER_APP, key: "labsRealPreview" },
  },
  // Line up changes (docs/design/builder-lineup.md): while Builder makes one change, Enter lines up the next ones under it; they
  // start by themselves, one turn each, and a change that fails or is stopped holds the rest. Off: Enter waits as before
  // (apps/builder/src/core/lineUp.ts).
  {
    id: "lineup",
    name: "Line up changes",
    switch: { kind: "app", app: BUILDER_APP, key: "labsLineUp" },
    comesWith: "nocode",
  },
  // Show where it changed (docs/design/builder-where.md): when a change is kept, Builder's own pointer walks the new version
  // through each new or changed part and rings it, then fades; moving the pointer in the app ends it. A quiet line under the
  // change counts the places and offers Show me. Off: the new version simply shows (apps/builder/src/core/whereChanged.ts).
  {
    id: "wherechanged",
    name: "Show where it changed",
    switch: { kind: "app", app: BUILDER_APP, key: "labsWhereChanged" },
  },
  {
    id: "watchwork",
    name: "Watch it work",
    switch: { kind: "app", app: BUILDER_APP, key: "labsWatchWork" },
  },
  // Steps made for each build (docs/design/builder-plan-steps.md): the model plans each new app or change into its own short
  // steps (and a new app's name) and marks where each begins as it writes; the stage prints them out one by one, with Mini's
  // own Try it out last. Off: the three fixed steps (apps/builder/src/core/planSteps.ts, src/ui/Press.tsx).
  {
    id: "plansteps",
    name: "Steps made for each build",
    switch: { kind: "app", app: BUILDER_APP, key: "labsPlanSteps" },
  },
  // Where the time went (docs/design/agent-time-split.md): a strip above a run's trace in the Agent, coloured by what the run
  // was doing at each moment (thinking, using tools, waiting for you), with one sentence that says where the time went. Off:
  // the trace is as it was (apps/agent/src/ui/timeSplitModel.ts, src/ui/TimeSplit.tsx).
  {
    id: "timesplit",
    name: "Where the time went",
    switch: { kind: "app", app: AGENT_APP, key: "labsTimeSplit" },
  },
  // How the plan went (docs/design/agent-plan-actual.md): a run's checklist in the Agent shows what each item took, marks
  // the items added after the first plan, and says in one line how the plan went. Off: the checklist is as it was
  // (apps/agent/src/core/todoTimes.ts, src/ui/planActualModel.ts, src/ui/PlanActual.tsx).
  {
    id: "planactual",
    name: "How the plan went",
    switch: { kind: "app", app: AGENT_APP, key: "labsPlanActual" },
  },
  // Where the money went (docs/design/agent-cost-split.md): under the time strip in a run's details, a small waterfall of
  // the run's cost call by call, split by what it paid for (reading, reading from the cache, writing, helpers), and one
  // sentence on where it went. Off: nothing is drawn (apps/agent/src/ui/costSplitModel.ts, src/ui/CostSplit.tsx).
  {
    id: "costsplit",
    name: "Where the money went",
    switch: { kind: "app", app: AGENT_APP, key: "labsCostSplit" },
  },
  // While you were away (docs/design/agent-away-recap.md): when a live run's view comes back after it was hidden for a
  // while, one card says where the run stands now, the steps it took meanwhile and what else moved. "Got it" puts it away.
  // Off: nothing is drawn (apps/agent/src/ui/awayRecapModel.ts, src/ui/AwayRecap.tsx).
  {
    id: "awayrecap",
    name: "While you were away",
    switch: { kind: "app", app: AGENT_APP, key: "labsAwayRecap" },
  },
  // Where today's spending is heading (docs/design/agent-spend-pace.md): from affectUI's spend forecast. Under today's
  // background AI spend line, a sentence and a thin bar say where the day is heading at this pace (apps/agent/src/ui/spendPaceModel.ts).
  {
    id: "spendpace",
    name: "Where today's spending is heading",
    switch: { kind: "app", app: AGENT_APP, key: "labsSpendPace" },
  },
  // Live board (docs/superpowers/specs/2026-12-11-live-board-design.md): while the Agent works on a task it draws the
  // task's flow on a Canvas board (the chat's own, on this device, unless a shared one is picked: D82), in a pane beside the chat, and takes edits made there as steering. Off: no board is
  // drawn and the Agent's view shows none of its controls (apps/agent/src/core/liveboard/, src/ui/BoardStrip.tsx).
  {
    id: "liveboard",
    name: "Live board",
    switch: { kind: "app", app: AGENT_APP, key: "labsLiveBoard" },
  },
  // What a run did to the page the person is building: the Browser keeps how it looked and looks again (`coding.look`,
  // apps/agent/src/ui/pageafter, apps/browser/src/sites/looks.ts).
  {
    id: "pageafter",
    name: "Your page after a change",
    switch: { kind: "app", app: AGENT_APP, key: "labsPageAfter" },
  },
  // The same boards for agents that connect to Mini over MCP. A switch of Canvas's own: it answers them, and cannot read the Agent's settings
  // (apps/canvas/src/outside.ts).
  {
    id: "outsideboards",
    name: "Boards for outside agents",
    sentence: "Agents you connected, like Claude Code, Codex or Cursor, draw on a board of their own. They hear what you change there, and only you see it. On a team's shared board they draw only when it is open.",
    where: "Canvas, when a connected agent draws",
    switch: { kind: "app", app: CANVAS_APP, key: "labsOutsideBoards" },
  },
  // Making the objects, colours, words and starting boards those boards are drawn with. A switch of Builder's own
  // (docs/superpowers/specs/2026-12-24-board-kits-design.md).
  {
    id: "boardkits",
    name: "Board kits",
    sentence: "Make a kit for the Agent's boards: your colours, words, small objects and starting boards. Describe one and your model draws it. Use the kit on your boards, save it as a file, or share it with your workspace or project.",
    where: "Builder, New, Board kit",
    switch: { kind: "app", app: BUILDER_APP, key: "labsBoardKits" },
  },
  // Not from the hub's ranking: Projects, a named group inside a workspace that points at things from any app
  // (state/projects.ts, frame/sidebar/Projects.tsx; docs/design/projects.md).
  {
    id: "projects",
    name: "Projects",
    switch: { kind: "core", key: "labs.projects" },
    place: "sidebar",
  },
  // Core, because which project a thing is in is the shell's to know: it tells Schedule only its own events' ids (frame/projectFrames.ts). Off
  // by default: with it on, the shell asks Schedule when a project's events are, once a minute while that project is open.
  {
    id: "projectevents",
    name: "Events in projects",
    switch: { kind: "core", key: "labs.projectEvents" },
    place: "sidebar",
    alsoNeeds: "projects",
  },
  // On top of Projects: the Editor's and Terminal's tabs, kept apart by project (frame/projectDeskFrames.ts; docs/design/projects.md).
  {
    id: "projectdesk",
    name: "A project keeps its files and terminals",
    switch: { kind: "core", key: "labs.projectdesk" },
    place: "sidebar",
    alsoNeeds: "projects",
  },
  // Pages across workspaces (state/pagesAcross.ts, frame/sidebar/AcrossMenu.tsx; docs/design/pages-across-workspaces.md): core, because the
  // shell does both parts as the person. A Browser view only ever reaches its own workspace.
  {
    id: "pagesacross",
    name: "Pages across workspaces",
    switch: { kind: "core", key: "labs.pagesacross" },
    place: "sidebar",
  },
  // Flows TAB-33 and TAB-11: today's closed tabs in the sidebar (SHELL-IDEAS-BUILT.md "Closed tabs in Earlier today"). Core,
  // because the switch is the shell's and the Browser cannot read it: the shell tells Browser frames whether it is on
  // (frame/closedTabsBrowser.ts, the same path as Pre-mended), and the Browser publishes its `closed:` entries only while it
  // is. Off by default: those entries (titles and addresses) go out on the shell.sidebar channel, which a remote shell paired
  // through the relay reads too, so turning this on would newly show closed tabs on that other device; it waits for a look.
  // The ribbon scrub itself stays on for everyone, from live tabs only.
  {
    id: "closedtabs",
    name: "Closed tabs in the sidebar",
    switch: { kind: "core", key: "labs.closedtabs" },
    place: "sidebar",
  },
  // Controls for what's playing (docs/design/player.md): the Browser's own setting, because the Browser reads the page; the shell
  // draws it in the top bar (frame/player/) and learns of the switch in state/playerLab.ts. Off by default: it adds a control to
  // the top bar and reads the player of a page that sounds.
  {
    id: "player",
    name: "Controls for what's playing",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPlayer" },
  },
  // Live cards for websites (docs/design/live-cards.md): a card of facts a person picked from a site's page, or a ready-made one,
  // when the pointer rests on that site's tab. Core, because the sidebar is the shell's; the Browser hears it from
  // frame/siteCardsBrowser.ts. Off by default: it reads the open page of a tab you rest on, and adds a pop-up to every web tab.
  {
    id: "sitecards",
    name: "Live cards for websites",
    switch: { kind: "core", key: "labs.sitecards" },
    place: "sidebar",
  },
  // Take a file along (state/fileCarry.ts, frame/FileDrop.tsx; CONTRACT § 5, "Files dropped on a view"): the shell carries what is
  // dragged out of Files to another pane. Core, because the drag crosses apps; Files and Notes hear it as `labs.filedrag {on}`.
  {
    id: "filedrag",
    name: "Drag a file into another app",
    switch: { kind: "core", key: "labs.filedrag" },
    place: FILES_APP,
  },
  // Live pieces (docs/design/live-pieces.md): the real part of a page, used elsewhere. Core, because the sidebar and the windows are the
  // shell's; the Browser hears it from frame/piecesBrowser.ts. Off by default: each piece is a whole page kept open.
  {
    id: "pieces",
    name: "Live pieces of websites",
    switch: { kind: "core", key: "labs.pieces" },
    place: BROWSER_APP,
  },
  // Make an app from this (frame/makeApp.ts; sdk/js/src/makeApp.ts; apps/builder/src/core/seed.ts; docs/design/cross-app-flow.md).
  // One switch for every app that offers it: the shell tells each app, and only while Builder is here.
  {
    id: "makeapp",
    name: "Make an app from this",
    switch: { kind: "core", key: "labs.makeapp" },
    place: BUILDER_APP,
  },
  // Translate a page (apps/browser translateLab.ts, pageTranslate.ts, core/translatePage.page.js, ui/TranslateBar.tsx;
  // docs/design/translate-page.md): the page's own words change in place, through the host's `condense/translate`.
  {
    id: "translate",
    name: "Translate a page",
    switch: { kind: "app", app: BROWSER_APP, key: "labsTranslate" },
  },
  // Flow VOI-04: per-step narration (command.html#flow=VOI-04; SHELL-IDEAS-BUILT.md "Voice rim, barge-in, step narration and microphone
  // help"). In the Voice app, so its switch is Voice's own setting, and it only offers the "How much to say" choice (one line or each
  // step) in Voice's settings and Settings › Voice. Off by default: the step titles are new text spoken through the voice the person
  // speaks with, and when that voice is a speech provider they leave the device as text. The rim and barge-in are on for everyone.
  {
    id: "stepnarrate",
    name: "Narrate each step",
    switch: { kind: "app", app: VOICE_APP, key: "labsNarrateSteps" },
  },
  // Flow LIB-10: Probation and rollback (portal.html, FLOWS.md LIB-10; SHELL-IDEAS-BUILT.md "Library health"). Core, because the
  // page is the shell's Library (pages/library/ProbationNotes.tsx). The probation note itself is on for everyone; Roll back is
  // off by default. It asks the host for the version before (POST /apps/{id}/rollback), which records it as the person's choice.
  {
    id: "librollback",
    name: "Roll back a new version",
    switch: { kind: "core", key: "labs.librollback" },
    place: "library",
  },
  // Flow SET-34: typed fields in an app's settings (settings.html#flow=SET-34; SHELL-IDEAS-BUILT.md "Settings forms"). Core, because
  // the form is the shell's (pages/library/AppSettings.tsx). Off by default. The host checks a saved JSON
  // value's size and a number's range either way (CONTRACT.md § 2 "Settings"); off, a JSON setting is named but not edited here.
  {
    id: "typedfields",
    name: "JSON and number ranges in app settings",
    switch: { kind: "core", key: "labs.typedfields" },
    place: "library",
  },
  // Not from the hub's ranking: a post of a desktop app swapping in its new version mid-reply under a shader, with the
  // agents still running. Here an open app's new version takes its panes' place without a blank pane (state/molt.ts).
  {
    id: "molt",
    name: "Update open apps in place",
    switch: { kind: "core", key: "labs.molt" },
    place: "library",
  },
  // From a liquid-glass motion post (craft_120): a glass control that splits like a liquid and swells into a menu. The
  // kit's droplet.tsx on the shared springs; Canvas is the first app to use it, above a selection.
  {
    id: "droplet",
    name: "Liquid selection bar",
    switch: { kind: "app", app: CANVAS_APP, key: "labsDroplet" },
  },
  // Fan out (apps/builder/src/core/fanOut.ts, ui/FanOut.tsx): one thing per line, one app draft per line, side by side like
  // the panes of a workspace, with Builder's note floating over them. Creative's build sessions can send their To build cards.
  {
    id: "fanout",
    name: "Fan out",
    switch: { kind: "app", app: BUILDER_APP, key: "labsFanOut" },
  },
  {
    id: "fanoutcreative",
    name: "Fan out from Creative",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsFanOut" },
    alsoNeeds: "fanout",
  },
  // Creative: Live sessions from the Schedule (liveAhead.ts in the Creative app), from the "Apps made together" prototype's
  // build-alongs: a host, a time, who's going and an I'm in button. Schedule hands Creative its coming live events.
  {
    id: "liveahead",
    name: "Live sessions from the Schedule",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLiveAhead" },
  },
  // Creative: Sessions in your other projects (elsewhere.ts in the Creative app). Each place's heading comes from
  // vibrant.design's "Scrolling World Clock List" (Swami), where pointing at a place brings out what the time is there.
  {
    id: "elsewhere",
    name: "Sessions in your other projects",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsElsewhere" },
  },
  // Creative: Take to another project (state/takeStore.ts, frame/TakeDialog.tsx) and Bring cards from another project
  // (`places.look`, state/elsewhereStore.ts). The chooser's mark, which slides under the
  // pointer, comes from vibrant.design's "Playful Language Switcher Menu" (ozkan).
  {
    id: "take",
    name: "Take a session to another project",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCarry" },
  },
  {
    id: "togetherbuilder",
    name: "Build together from Creative",
    switch: { kind: "app", app: BUILDER_APP, key: "labsTogether" },
  },
  // Not from the hub's ranking: asking about what is on the screen, on Windows (D133; state/screenPictureLab.ts). A lab because it has
  // only been run apart from Mini, under Wine: it comes out of Labs once it has been tried on a Windows computer.
  {
    id: "winpicture",
    name: "Screen pictures on Windows",
    switch: { kind: "core", key: "labs.winpicture" },
    place: "commands",
  },
  // Creative: Everyone heard (HeardRing.tsx in the Creative app), from the "Apps made together" prototype's team pulse, turned
  // into something only the host sees: a ring of everyone here and a few kind ways to bring quieter people in.
  {
    id: "heard",
    name: "Everyone heard",
    sentence: "While you run a live Creative session, a small ring that only you see shows a dot for each person here: filled once they have added a card, open while they are quiet, with a soft halo on whoever is writing most of the cards. Open it for a few calm words and gentle ways to bring people in, like giving everyone two minutes to add a card or waving at someone quieter. Nobody is ranked or named to the room.",
    where: "Creative, beside the people in a live session you run",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHeard" },
  },
  // Live windows (docs/design/live-windows.md): a Creative session, alive inside a note. Creative serves the window
  // (work.glance.creative) and Notes draws it; each app has its own switch, and both are needed.
  {
    id: "livewindow",
    name: "Live windows",
    sentence: "A session's More menu gets Copy a live window. Paste the link on a line of its own in a note and the note shows the session as it fills: its lanes growing, new cards arriving as people write them, who is there, and Hop in. Who wrote a card and how people voted never leave the session.",
    where: "Creative, a session's More menu (turn on Live windows in Notes too)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLiveWindow" },
  },
  {
    id: "livewindownotes",
    name: "Live windows in Notes",
    sentence: "A Creative session's link on a line of its own in a note's preview becomes a small live window on the session, with Hop in to open it beside the note. When Creative is not running it shows the last look and when it was seen. The note's text never changes.",
    where: "Notes, the preview of a note with a session link",
    switch: { kind: "app", app: NOTES_APP, key: "labsLiveWindow" },
  },
  // Fledge (state/fledge.ts, frame/fledge.css, frame/Standalone.tsx; docs/design/fledge.md): like Open in new window, but the
  // app leaves Mini as an app of its own, with its own process, window and icon, borrowing the Mini that is running.
  {
    id: "fledge",
    name: "Open a pane as its own app",
    switch: { kind: "core", key: "labs.fledge" },
    place: "panes",
  },
  // affectUI's cards that lean toward the pointer, here on Mini's pinned app tiles in the launcher (frame/launcher/tilt.ts,
  // frame/launcher.css; docs/design/launcher-tilt.md). Only with full motion and a mouse or pen; touch and reduced motion stay still.
  {
    id: "tilt",
    name: "Tiles that lean",
    switch: { kind: "core", key: "labs.tilt" },
    place: "look",
  },
  // Not from the hub's ranking: an app icon on vibrant.design that leaves the Dock as glass and becomes its window. Here
  // Mini's own flower does it, once a launch (state/unfold.ts, frame/unfold.css, index.html; docs/design/unfold.md).
  {
    id: "unfold",
    name: "Opening and icon animation",
    switch: { kind: "core", key: "labs.unfold" },
    place: "look",
  },
  {
    // Wave 4, shell/tab-hover-card (Dia: "Keep Tab and Group Previews Open as You Approach"): a tab row at rest in the
    // sidebar opens a card with its title, site and picture. Core, because the sidebar is the shell's. Off by default:
    // it adds a pop-up that appears on its own to every tab row, and the pictures are of pages the person has open, so
    // it waits for a look.
    id: "tabcards",
    name: "Preview cards for tabs",
    switch: { kind: "core", key: "labs.tabcards" },
    place: "sidebar",
  },
  // Trail (ui/kit/src/trail.tsx and each app's trail.ts; docs/design/trail.md): work handed between Canvas, Creative and
  // Builder remembers every app it passed through. Each app has its own switch; an app whose switch is off ignores a trail.
  {
    id: "trailcanvas",
    name: "Where work has been",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTrail" },
  },
  {
    id: "trailcreative",
    name: "Where work has been in Creative",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTrail" },
  },
  {
    id: "trailbuilder",
    name: "Where work has been in Builder",
    switch: { kind: "app", app: BUILDER_APP, key: "labsTrail" },
  },
];

export const labById = (id: LabId): Lab | undefined => LABS.find((l) => l.id === id);

/** The lab this one builds on (`alsoNeeds`) when that one is off, so this one does nothing yet; null otherwise or before the switches are read. */
export function labWaitsOn(lab: Lab, on: Partial<Record<LabId, boolean>> | undefined): Lab | null {
  if (!lab.alsoNeeds || !on) return null;
  return on[lab.alsoNeeds] === true || (lab.orNeeds && on[lab.orNeeds] === true) ? null : labById(lab.alsoNeeds) ?? null;
}

/** A switch value as stored: a boolean is what the person chose; anything else reads as the lab's default. */
export const labOn = (v: unknown, dflt = false): boolean => (typeof v === "boolean" ? v : dflt);

/** An app lab's switch from its app's settings: the person's own choice, or else what the lab it comes with gives it. */
export function appLabOn(lab: Lab, settings: Record<string, unknown>): boolean {
  const base = lab.comesWith && labById(lab.comesWith);
  return labOn(settings[lab.switch.key], base ? appLabOn(base, settings) : lab.defaultOn === true || !!lab.was?.some((k) => settings[k] === true));
}

/** On when Mini came: a lab another one brings is on when that one is. */
export const labCameOn = (lab: Lab): boolean => (lab.comesWith ? labById(lab.comesWith) : lab)?.defaultOn === true;

/** Shell-side lab switches, followed from core settings (defined in labSignals.ts). */
export * from "./labSignals";

const CORE_SIGNALS: Partial<Record<LabId, typeof labKin>> = {
  // sorted:begin
  a11ypreview: labA11yPreview,
  acrossday: labAcrossDay,
  addonperf: labAddonPerf,
  agentids: labAgentIds,
  attention: labAttention,
  backdrop: labBackdrop,
  bar: labBar,
  baranswers: labBarAnswers,
  baton: labBaton,
  cables: labCables,
  cairn: labCairn,
  chromeond: labChromeOnDemand,
  circleit: labCircleIt,
  closedtabs: labClosedTabs,
  commons: labCommons,
  copycall: labCopyCall,
  cuesheet: labCueSheet,
  customs: labCustoms,
  dashwrite: labDashWrite,
  deskhour: labDeskHour,
  desktab: labDeskTab,
  door: labDoor,
  drift: labDrift,
  enginesites: labEngineSites,
  fifteen: labFifteen,
  filedrag: labFileDrag,
  fledge: labFledge,
  focusdim: labFocusDim,
  fork: labFork,
  glance: labGlance,
  glide: labGlide,
  gravity: labGravity,
  grow: labGrow,
  hyper: labHyper,
  intenttile: labIntentTile,
  islandcc: labIslandControls,
  journal: labJournal,
  keepwidget: labKeepWidget,
  keptonhome: labKeptOnHome,
  kin: labKin,
  kind: labKind,
  lanes: labLanes,
  leash: labLeash,
  libblocked: labLibBlocked,
  librollback: labLibRollBack,
  makeapp: labMakeApp,
  materials: labMaterials,
  mise: labMise,
  molt: labMolt,
  moving: labMoving,
  nextthing: labNextThing,
  openlinks: labOpenLinks,
  otherschedules: labOtherSchedules,
  pagesacross: labPagesAcross,
  pair: labPair,
  paper: labPaper,
  phoneshell: labPhoneShell,
  phonetoday: labPhoneToday,
  pieces: labPieces,
  point: labPoint,
  pointertail: labPointerTail,
  pointlive: labPointLive,
  premended: labPremended,
  projectdesk: labProjectDesk,
  projectevents: labProjectEvents,
  projects: labProjects,
  quiet: labQuiet,
  recall: labRecall,
  recdo: labRecdo,
  receipt: labReceipt,
  reel: labReel,
  rehearse: labRehearse,
  remotehand: labRemoteHand,
  rim: labRim,
  runcard: labRunCard,
  sayland: labSayLand,
  seams: labSeams,
  seasons: labSeasons,
  sendplace: labSendPlace,
  sitecards: labSiteCards,
  siteswait: labSitesWait,
  street: labStreet,
  surface: labSurface,
  tabcards: labTabCards,
  tabletrooms: labTabletRooms,
  talkpoint: labTalkpoint,
  tape: labTape,
  tide: labTide,
  tideline: labTideLine,
  tidesnooze: labTideSnooze,
  tilt: labTilt,
  touch: labTouch,
  typedfields: labTypedFields,
  unfold: labUnfold,
  wentto: labWentTo,
  widgetglance: labWidgetGlance,
  winpicture: labWinPicture,
  wipe: labWipe,
  zoomout: labZoomOut,
  // sorted:end
};

/** Read every core lab switch from a core settings object. */
export function coreLabsFrom(settings: Record<string, unknown> | undefined): Partial<Record<LabId, boolean>> {
  const out: Partial<Record<LabId, boolean>> = {};
  for (const l of LABS) if (l.switch.kind === "core") out[l.id] = labOn(readSetting<unknown>(settings ?? {}, l.switch.key, undefined), l.defaultOn === true);
  return out;
}

function applyCore(settings: Record<string, unknown>, saved: ReadonlySet<LabId>): void {
  const vals = coreLabsFrom(settings);
  for (const [id, sig] of Object.entries(CORE_SIGNALS)) if (sig && !saved.has(id as LabId)) sig.value = vals[id as LabId] === true;
  // Spoken commands left Labs and are on for everyone; whoever had turned the switch off keeps it off (Settings › General).
  labSayIt.value = labOn(readSetting<unknown>(settings, SPOKEN_COMMANDS_KEY, undefined), true);
  labsKnown.value = true;
}

// Only the latest read may initialize the shell. Skip switches saved locally since that read started.
let savedDuringRead: Set<LabId> | undefined;
let wired = false;
/** Follow the core lab switches. Idempotent. */
export function wireLabs(): void {
  if (wired) return;
  wired = true;
  const pull = async () => {
    const saved = new Set<LabId>();
    savedDuringRead = saved;
    try {
      const settings = await api.coreSettings();
      if (savedDuringRead === saved) applyCore(settings, saved);
    }
    catch { /* offline or an older host: labs stay as they are (off at start) */ }
    finally { if (savedDuringRead === saved) savedDuringRead = undefined; }
  };
  void pull();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => typeof k === "string" && (k === "labs" || k.startsWith("labs.")))) void pull();
  });
}

const followed = new Set<LabId>();
/**
 * A window that does not follow every lab (a runtime or pop-out window, which never calls `wireLabs`) follows just this one
 * core lab: read now, and again whenever the host says the labs changed. Every other lab stays as it was in that window.
 * Idempotent per lab; nothing to do where `wireLabs` already follows them all.
 */
export function followCoreLab(id: LabId): void {
  const sig = CORE_SIGNALS[id];
  if (!sig || wired || followed.has(id)) return;
  followed.add(id);
  let seq = 0;
  const pull = async () => {
    const mine = ++seq;
    try {
      const on = coreLabsFrom((await api.coreSettings()) as Record<string, unknown>)[id] === true;
      if (mine === seq) sig.value = on; // a newer read started meanwhile: its answer is the fresh one
    }
    catch { /* offline or an older host: the switch stays as it is (off at start) */ }
  };
  void pull();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => typeof k === "string" && (k === "labs" || k.startsWith("labs.")))) void pull();
  });
}

/** Read a lab's switch from the host. */
export async function readLab(lab: Lab): Promise<boolean> {
  const dflt = lab.defaultOn === true;
  if (lab.switch.kind === "core") return labOn(readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, lab.switch.key, undefined), dflt);
  // Notes and Editor may open without the Agent. Only a settled main-window inventory proves it is missing;
  // during boot, a refresh or a failed refresh, keep asking the host for the actual Stain setting.
  if (lab.id === "stain" && !isAuxiliaryWindow && boot.peek().state === "ready" &&
      !appInventoryRefresh.peek() && !appById.peek().has(AGENT_APP)) return false;
  return appLabOn(lab, await api.settings(lab.switch.app));
}

/** A core lab was just saved: its signal follows at once, and a read that started before the save does not undo it. */
export function noteCoreLab(lab: Lab, on: boolean): void {
  savedDuringRead?.add(lab.id);
  const sig = CORE_SIGNALS[lab.id];
  if (sig) sig.value = on;
}

/** Turn a lab on or off, or (null) let one that comes with another lab follow it again. Core labs also update their signal at once. */
export async function setLab(lab: Lab, to: boolean | null, saveCore: (key: string, value: unknown) => Promise<void>): Promise<void> {
  if (lab.switch.kind === "core") {
    const on = to ?? lab.defaultOn === true;
    await saveCore(lab.switch.key, on);
    noteCoreLab(lab, on);
    return;
  }
  await api.saveSettings(lab.switch.app, { [lab.switch.key]: to });
}

/** Test hook: forget wiring and turn every shell lab off. */
export function resetLabsForTest(): void {
  wired = false;
  savedDuringRead = undefined;
  followed.clear();
  for (const sig of Object.values(CORE_SIGNALS)) if (sig) sig.value = false;
  labSayIt.value = false;
  labsKnown.value = false;
}
