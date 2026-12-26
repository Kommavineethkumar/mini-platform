// Command palette (S4). One field, scopes, results from actions / apps / views / core pages, schema-driven forms.
// On top: the calculator and unit converter (P3) and quicklinks (P5, `palette.quicklinks`); below: clipboard history,
// window tiling, installed OS apps, system commands, and open tabs/bookmarks/history/agent chats from installed apps (P6).
// Supports both in-window modal (`Palette`) and standalone floating native window (`<Palette standalone />`).
// WAI-ARIA combobox + listbox (Z1).
import { effect } from "@preact/signals";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Banner, BotAvatar, Button, Icon, IconButton, Kbd, MenuItem, Pill, Popover, Segmented, Tile, formatShortcut, modPressed, platformKind, popups, spokenKeys, useExit, useFocusScope, longTip, enterWord, isApplePlatform } from "@mini/kit";
import { useSettlePicked } from "../pages/common/hooks";
import { useSettledText } from "../pages/common/said";
import { LeadTile } from "./LeadTile";
import type { ActionInfo, MiniEvent } from "@mini/types";
import type { TextInsertKeep } from "@mini/types/textInsert";
import { needsComputer } from "@mini/types/needsComputer";
import { loadUsage, recordAction, usageInfo } from "../state/usage";
import { protection, showsLock } from "../state/lock";
import { activeChordHints, rowWantsKey, shortcutOs } from "../state/shortcuts";
import { DEFAULT_KEYS, GO_TO_OPEN, formatChord, platformKeys } from "../state/shortcutsModel";
import { api } from "../api/client";
import { frameById, framesOf } from "./bridge";
import { SCOPE_KINDS, groupByKind, namedCommandFirst, namedInFull, pinCommandTitleMatch, rankItems, recentItems, scoreItem, usageCounts, type PaletteItem, type PaletteKind, type Scope } from "../state/rank";
import { humanize, initialValues, schemaToFields, type Field, type FormValues } from "../state/schema";
import { getPages } from "../state/pages";
import { activeWorkspaceId, agentApp, appById, catalogVersion, contexts, focused, focusView, itemTitle, layout, maxPanes, navigate, openCore, openView, paletteOpen, palettePress, paletteRow, paletteSeed, recents, resolvedTheme, failToast, toast, apps, phoneMode, winH, winW } from "../state/store";
import { leftOutLine, offeredHere } from "../state/phoneShell";
import { CORE } from "../state/layout";
import { isTeamFrameReader } from "../state/teamFrameRoute";
import { labBar, labBarAnswers, labCairn, labCopyCall, labKin, labRecall, labReel, labSayIt } from "../state/labs";
import { sectionEntries, type NavFlags } from "../pages/settings/nav";
import { openSayIt } from "../state/sayItStore";
import { voiceAvailable } from "./voice/start";
import { barAnchorPane, paneAnchorRect } from "./Panes";
import { OWN_GROUP_KEY, barPlacement, leadWithApp, type BarPlacement, type PaletteGroup } from "./palette/bar";
import { confirmWhy, fullAction, ownCommands, planRun, runAction, runsAsLine } from "./paneRun";
import { FieldInput } from "./PaneField";
import { ANSWER_PREFIX, ANSWERS_GROUP_KEY, answerCopy, answerItems, answerOfItem, answersFor, barAnswers, forgetBarAnswer, type BarAnswer } from "./palette/barAnswers";
import { appUndoOf, changesIn, forgetChange, launcherChanges, takesBack } from "../state/launcherUndo";
import { changeItems, changeOf, placeChanges, readUndoAsk } from "./palette/undoTyped";
import { UNDO_GROUP_KEY, UNDO_PREFIX, barUndo, barUndoAsk, forgetBarUndo, isUndoKey, undoAction, undoItem, undoOfItem } from "./palette/barUndo";
import { barWholeWindow, dimBoxes, nextBarPane, readPaneBoxes, type PaneBox } from "./palette/barPanes";
import { barPreview, readPreviewContext, rowCommand, type BarPreview } from "./palette/preview";
import { callLine } from "./palette/call";
import { PASTED_GROUP_KEY, PASTED_ID, PASTED_MISS_ID, isPastedRow, parseCallLine, pastedValues, type PastedCall } from "./palette/pasteCall";
import { SHOW_CALLS_KEY, ariaShowCalls, copyCallKey, holdShowsCalls, isCopyCallKey } from "./palette/callToggle";
import { callsToggled, copyCallLine, hideCalls, toggleCalls, useCallsShown } from "./callView";
import { findControl, showPastedHand } from "./PastedHand";
import { performPasted } from "./PastedPerform";
import { probeDash } from "./pastedDash";
import { openedFrom } from "./callOpen";
import { controlSentence } from "./palette/pastedControl";
import { paintSmoothly, themePillText, themeRows, themeSwatch, tryOn, type ThemeRow } from "./palette/reelThemes";
import { galleryList } from "../pages/themes/themesModel";
import { wipeToTarget } from "../state/themeWipe";
import { shellThemeHooks } from "../state/themeWipeShell";
import { BUILTIN_PACKS, applyThemePack, installedPacks, isUserPack, packById, themePackPref, userPacks } from "../state/themePack";
import { drawnPack } from "../state/packStrength";
import { reelDelay, reelKinds, reelOwner, reelPhase, reelPillText, reelStops, reelWindow, rollReel, type ReelSource, type ReelStop } from "./palette/reel";
import { ghostLineBox, rowAppPreview, type AppPreview } from "./palette/appPreview";
import { askPanePreview, endPanePreview, panePreviewAsk, panePreviewShown, undoPanePreviewAsk } from "./palette/panePreview";
import { BAR_DETAIL_MIN_W, applyPaneFill, askPaneFill, endPaneFill, filledFromPane, paneFillAsk, paneFillLine, paneFillShown } from "./palette/paneFill";
import { refreshWeek, theWeekStep } from "../state/firstWeek";
import { FIRST_WEEK_DO, FIRST_WEEK_OWN, FIRST_WEEK_SKIP, SUGGESTED_GROUP_KEY } from "./firstWeekCommands";
import { goalPaletteItems, readForGoals, withGoals } from "./goalCommands";
import { bundledApps } from "../state/bundledApps";
import { PINNED_GROUP_KEY, PIN_KEY, isPinKey, isPinnable, isRowMenuKey, palettePins, pinMenuLabel, pinnedLead, reloadPalettePins, togglePalettePin, usedLine } from "./palette/pins";
import { whyHere } from "./palette/barWhy";
import { WORDS_GROUP_KEY, isWordsRow, seededValues, wordsItems, wordsLine, wordsSeed } from "./palette/barWords";
import { SELECTION_GROUP_KEY, SEL_FIND_ID, SEL_OPEN_ID, becomeItems, cleanSelection, commandAskSentence, commandAsks, digitPick, isRisky, noMatchOrder, nothingMatches, riskSentence, selectionItems, selectionUrl, shortSelection, unquoted, webItem, type BarSelection } from "./palette/barRows";
import { attachStage, shellStageMode } from "../state/stageMode";
import { isPinned, launcherApps, togglePin } from "../state/launcher";
import { actionSource } from "./palette/actionSource";
import { commandFor, pluginCommands } from "../state/contributions";
import { addOnReadFailed, READ_RETRY_MS, refreshAddOnHosts } from "../state/addOnLoad";
import { occlude } from "../state/occlusion";
import { useFittingPlaceholder, useScrollCue, useVScrollCue } from "./paletteFit";
import { askAgent, paletteCommands, runCommand } from "./commands";
import { checkKinClosedTargets, checkKinFileTargets, kinFocusName, kinOneRowsCapped } from "./roomsCommands";
import { kinKeptAtOpen, kinThereAtOpen } from "./sidebar/kinReopen";
import { KIN_FOCUS_GROUP_KEY, holdFoundFocus, releaseFoundFocus } from "./sidebar/kinFoundFocus";
import { commandQuestion } from "./paneCommands";
import { focusFrontView, returnFocus } from "./focusReturn";
import { barOrigin, barPicked, forgetBarOrigin } from "./palette/early";
import { MoreFields, focusField, foldFields } from "./palette/MoreFields";
import type { CalcResult } from "../state/calc";
import { matchQuicklinks, parseQuicklinks, QUICKLINKS_KEY, type Quicklink, type QuicklinkMatch } from "../state/quicklinks";
import { botPictures, clearBotPictures, loadBotPictures } from "../state/botPictures";
import { calmRows, exactFirst, insteadWords } from "../state/calmRows";
import { AGENT_APP, CROSS_MIN_CHARS, botTriggerInput, checkHit, currentHits, hitTarget, matches, type CrossHit, type CrossKind, type CrossResult } from "../state/crossSearch";
import { activeTeamScope } from "../state/itemDiscussions";
import { titleOfLink } from "../state/itemLinks";
import { openLink, openUrl } from "../state/openUrl";
import { ADDRESS_GROUP_KEY, ADDRESS_ID, WATCH_PLAN, getFromForm, getQuestion, isLinkRow, linkMade, linkMore, linkOf, linkRows, linkVerb, pickForm, readLink, rowFromPick, snoozeRows, wantForm, wantRows, watchForm, watchFromForm, watchQuestion, watchRows, type WatchPlan, type WatchRow } from "./palette/linkChoices";
import { LINK_GROUP_KEY, LINK_GROUP_TITLE, LINK_MISS_ID, LINK_ROW_ID, linkRow } from "./palette/linkRow";
import { eventTaps, readSetting, readWhere, paletteScoped, peerWindows } from "../state/store";
import { orderedWorkspaces } from "../state/workspaceStepModel";
import { MORE_ICON, MORE_KINDS, opensWords } from "./palette/moreKinds";
import { RECALL_SCOPE_GROUP_KEY, groupByApp, isScopeGroup, scopeGroupLabel, scopedEmpty, scopedLabel, withScopedRecall } from "./palette/scope";
import { scopedRecallLabel, scopedRecallTitle } from "../state/recallWorkspace";
import { BROWSE_ROW_ID, SKILLS_GROUP_KEY, browsePaneSkills, browseRow, isSkillRow, loadPaneSkills, pickAgentFrame, placeSkills, skillRows, startPaneSkill, type PaneSkill } from "./palette/agentSkills";
import { forgetOpened, liftOpened, noteOpened, openedIn, openedList, openedOn as keepsOpened, reloadOpened } from "../state/openedLately";
import { checkOpened } from "../state/openedCheck";
import { pickUpItems, pickUpOf, placePickUp } from "./palette/pickUp";
import { RECIPES_HERE_ID, namesRecipes, placeRecipesHere, useRecipesHere } from "./palette/recipesHere";
import { currentRecipes, placeSaid, withoutSaid } from "./palette/recipeRows";
import { PlaceChip, usePlaceFilter } from "./palette/PlaceFilter";
import { PLACES_GROUP_KEY, PLACE_ROWS, WIDEN_ID, offerRows, offeredBy, offeredPlaces, placeSays, widenRow } from "./palette/typedPlace";
import { liveAppOn } from "../state/liveSessions";
import { entries as sidebarEntries, freshSearchRows, searchRows, sidebarEntries as allRows } from "../state/sidebar";
import { sidebarCommand } from "./sidebar/commands";
import { BUILTIN_SNIPPETS, SYMBOLS, expandSnippet, latestClipboard, readSnippets, saveSnippets, snippetFields, symbolMatches, type Snippet, type SymbolEntry } from "./palette/content";
import { codePoint, symbolWords } from "./palette/symbols";
import { caretSpot, deliverText, snippetSaid, spotForAppText, symbolSaid, type CaretSpot, type Said } from "./palette/insert";
import { SnippetFill } from "./palette/SnippetFill";
import { buildSystemItems, buildTilingItems, formatRelativeTime, type SystemCommandId } from "./palette/system";
import { RECALL_CLUE, RECALL_PREFIX, isRecallRow, isRecallThingRow, recallClueItems, recallHereCommand, recallPaletteItems, recallRowForget, recallThingItems, recallThingRowNotIt } from "./recallCommands";
import { intentTilePaletteItems } from "./intentTileCommands";
import { labPaletteItems } from "./labsPalette";
import { settingPlaceItems } from "./settingPlaces";
import { RecallNarrowHint } from "./RecallNarrowHint";
import "./recallClue.css";
import { RecallForgotLine, RecallRowForgetButton, alreadyGoneLine, forgetFromPalette, isRecallForgetKey, undoPaletteForget, type PaletteForgot } from "./recallPaletteForget";
import { RecallNotItButton, RecallNotItOffer, RecallNotItSaidLine, RecallThingNotItButton, RecallThingNotItOffer, isRecallNotItKey, notItFromPalette, recallHiddenHere, recallRowNotIt, recallThingsHiddenHere, resetRecallNotIt, takeBackFromPalette, takeBackThingFromPalette, thingNotItFromPalette, undoNotItFromPalette, type PaletteNotItChange } from "./recallPaletteNotIt";
import { refreshRecallForFloating } from "../state/layoutRecallStore";
import {
  clearClipboardHistory, clipboardHeld, clipboardKeep, shownClipboard,
  launchSystemApp, paletteFits, paletteSession, requestPaletteReady, sendMenubarAction, systemAppIcons, systemApps,
  tileActiveWindow, type ClipboardEntry, type SystemApp, type TileOp,
} from "../state/desktopBridge";
import { closeFloating as closeFloatingPalette, handOver as dispatchPalettePayload, holdFloating } from "./palette/floating";
import { FloatSaid } from "./palette/FloatSaid";
import { useFloating } from "./palette/useFloating";
import { isWayBack } from "../state/backstage";
import { heldLine } from "../state/clipKeep";
import { loadClipKeep, setKeepClipboard } from "../state/clipKeepStore";
import { mayRun, runnable, usableAppActions } from "../state/teamWrites";
import { isDesktop } from "../state/popWindows";
import { changeLauncherSettings, forgetLauncherRow, launcherSettings, loadLauncherSettings, wireLauncherSettings } from "../state/launcherSettings";
import { foundWords, reloadFoundWords } from "../state/foundWords";
import { checkWord, foundByWord, hitOfRow, hitWordActions, OWN_WORD_TITLE, wordHitOf, wordOfRow, type WordMenu } from "./palette/ownWords";
import { exampleOf, examplesNow, fittingExample, LEAD_ID, placeSheet, SHEET_COMMAND, SHEET_KEY, SHEET_LINE, showsSheet, type Example } from "./palette/typeSheet";
import { ExampleDetail, TryHint } from "./palette/SheetBits";
import { openViews } from "./palette/openNowLive";
import { ActionsMenu, type RowAction } from "./picker/Actions";
import { useHeldHeight } from "./palette/heldHeight";
import { LayersContext, composing, heldOn, keyIs, type Layers } from "./picker/keys";
import { groupStarts, listJump } from "./picker/listKeys";
import { kindWord, needsNoHeading } from "./picker/kind";
import { LOOK_ID, isElsewhere, isElsewhereGroup, useElsewhere } from "./palette/elsewhere";
import { WorkspaceMosaic } from "./sidebar/WorkspaceMosaic";
import { launcher } from "./picker/launch";
import { overList, useShownList } from "./picker/shown";
import { hitMenu } from "./palette/hitMenu";
import { groupMenu } from "./palette/groupMenu";
import { pointerRests } from "./palette/pickState";
import { PickMark, PicksFoot, PicksStrip, keepField, usePicks } from "./palette/Picks";
import type { Place, PlaceHost } from "./picker/Place";
import { lateParts, loadLateParts } from "./palette/late";
import { liftNamed, understoodFirst } from "./picker/named";
import { appSearches, splitThings, thingsInstead, useAppThings } from "./picker/appThings";
import { FoundStrip, useFoundIn } from "./palette/FoundStrip";
import { InstantCard, PastCard } from "./palette/InstantCard";
import { KeptDetail } from "./palette/KeptDetail";
import { keptOf } from "./palette/keptRows";
import { ANSWER_ICON, moreIdOf, pastOf } from "./palette/instant";
import { askedAs, useInstant } from "./palette/useInstant";
import { useOpening, wantsLastOpen } from "./palette/useOpening";
import { leftOut as offAgain, openingLayout } from "../state/openingView";
import { KEEP_KEY, useKeptSearches } from "./palette/useKeptSearches";
import { thingMenu } from "./picker/thingMenu";
import { ThingDetail, thingChanges, thingMark } from "./picker/ThingParts";
import { typedOf, typedRows } from "./picker/typedRows";
import { ALIAS_GROUP_KEY, ASKED_GROUP_KEY, aliasMatch, appCommandRows, doubled, launchOf, leadRow, NAMED_GROUP_KEY, namedOwn, ownCommandRows, saidBack, screenActions, shownRows, withScreenUse } from "./picker/rows";
import { LongText } from "./palette/LongText";
import { Peek, lineOverPeek, scrollPeek, usePeekMemory } from "./palette/Peek";
import { GlanceDetail } from "./palette/GlanceDetail";
import { glanceOf, glanceVerb, placeGlance } from "./palette/glance";
import { runGlance } from "./palette/glanceRun";
import { bothFailed, useGlance } from "./palette/useGlance";
import { byTeamOf, byTeamVerb } from "./palette/byTeam";
import { useByTeam } from "./palette/useByTeam";
import { byTimeOf, byTimeVerb } from "./palette/byTime";
import { useByTime } from "./palette/useByTime";
import { SEND_TO_KEY, sendToAction } from "./palette/sendTo";
import { addItems, addTo } from "./palette/addTo";
import { readFor } from "./palette/hitRun";
import { wentRows } from "./wentToOpen";
import { cityMade, cityOfferOf, placeCityOffer, useCityOffer } from "./palette/clockOffer";
import { placeQuickAdd, quickAddItems, quickForm, quickFromForm, quickInput, quickOf, quickRow, quickVerb } from "./palette/quickAdd";
import { QuickAddDetail } from "./palette/QuickAddDetail";
import { everydayWords } from "../state/appWords";
import { getIcon, isFoundApp } from "./palette/getApps";
import { useFoundApps } from "./palette/useFoundApps";
import { nowNewActions, nowNewVerb, runNowNew, useNowNew } from "./palette/nowNew";
import { foundOf, openNowItems } from "./palette/openNow";
import { InProjectDetail, inProjectActions, inProjectVerb, runInProject, useInProjects } from "./palette/useInProjects";
import { foundWords as wordsToFind, useLead } from "./palette/leadUse";
import { searchFound } from "../state/foundSlips";
import { lettingGo } from "../state/letGo";
import { keptLists } from "../state/keptLists";
import { personOf } from "./palette/people";
import { PersonDetail } from "./palette/PersonDetail";
import { usePeople, type PeopleDeps } from "./palette/usePeople";
import { usePathWalk } from "./palette/usePathWalk";
import { useLines } from "./palette/useLines";
import { lineOf } from "./palette/lines";
import { LineMark, LineText } from "./palette/LineParts";
import { foldFound, rankTeam, sameItem, teamOf, teamRows, type TeamRowData } from "../state/teamFind";
import { loadTeamItems, teamItems } from "../state/teamFindLive";
import { shelfRowOf, teamActions, teamCommand, teamOpens, withoutShelfRows, withoutThings } from "./palette/teamRows";
import { useReminders, type ReminderDeps } from "./palette/useReminders";
import { withoutPrivate } from "./palette/onlyYours";
import { useOthersLook } from "./palette/othersLook";
import { useNextUp } from "./palette/useNextUp";
import { NextDetail } from "./palette/NextDetail";
import { nextEventOf } from "./palette/reminders";
import { useNeedsYou, type NeedsDeps } from "./palette/useNeedsYou";
import { needFace } from "./palette/needsYou";
import { NeedsDetail } from "./palette/NeedsDetail";
import { GO_TO_WORDS } from "./openAppsCommands";
import { placeSettings, settingOf } from "./palette/settingWords";
import { SettingDetail } from "./palette/SettingDetail";
import { WidgetBeside } from "./palette/WidgetBeside";
import { WidgetFound } from "./palette/WidgetFound";
import { widgetOfCommand } from "./widgetGlanceCommands";
import { settingMenu, uncovered, useSettingRows } from "./palette/settingUse";
import { ASK_ID } from "./palette/mention";
import { ANSWER_KEY, answerSays, askedOf, isAnswerRow } from "./palette/answerHere";
import { useAnswerHere } from "./palette/answerOpen";
import { useMention } from "./palette/useMention";
import { MentionStrip, mentionDetail } from "./palette/MentionParts";
import { placeTextTools, textRowOf, withOffers } from "./palette/textToolRows";
import { runTextTool, textActions, textVerb, useTextTools, type TextRunDeps } from "./palette/textTools";
import { TextToolDetail } from "./palette/TextToolDetail";
import { clipName, plainWords, readsAsCode, shortAddress, sizeWords } from "./palette/plainWords";
import "./palette.css";
import "./palette/bar.css";
import "./palette/call.css";
import "./palette/preview.css";
import "./palette/reel.css";
import { SortDetail, sortOf, sortVerb, useSort } from "./palette/sortOpen";
import "./palette/quickAdd.css";
import "./picker/picker.css";

/** For the names of its rows elsewhere (pages/settings/launcherTitles.ts). */
export { SETTINGS } from "./palette/settingRows";

/** The most hints the foot shows beside Return, Actions and Esc. */
const FOOT_TIPS = 2;
/** Rows of each kind with nothing typed; typing looks through all of them. */
const CALM_EACH = 3;

type PaletteScope = Scope | "clipboard" | "windows" | "snippets" | "emoji";
/** The field's placeholder, longest first: the longest that fits the field is shown (paletteFit.ts). */
const PLACEHOLDERS = ["Search apps, actions, clipboard, or ask", "Search apps, actions, or ask", "Search or ask"] as const;
/** With a pane in focus the anchor pill already names it, so the hint only says what the field does, in the longest words that fit. */
const PLACE_PLACEHOLDERS = ["Do something here, or search everything", "Act here, or search everything", "Act here or search"] as const;

const SCOPES: { value: PaletteScope; label: string }[] = [
  { value: "all", label: "All" },
  { value: "actions", label: "Actions" },
  { value: "apps", label: "Apps" },
  { value: "views", label: "Views" },
  { value: "settings", label: "Settings" },
  { value: "clipboard", label: "Clipboard" },
  { value: "windows", label: "Windows" },
  { value: "snippets", label: "Snippets" },
  { value: "emoji", label: "Emoji" },
];
/** How many of them show before More. palette.css hides the rest: change both. */
const SCOPES_SHOWN = 5;
/** One entry per Settings section, read from the Settings nav model (pages/settings/nav.ts): every section is offered,
 *  titled by where it is ("Agent › Models"), and found by its tab's name, its item's name and the nav's own keywords. */
export function settingsSectionItems(flags: NavFlags): PaletteItem[] {
  return sectionEntries(flags).map((e) => ({ id: `page:settings/${e.section}`, kind: "setting", title: `Settings · ${e.path}`, keywords: [...e.names, ...e.keywords, e.section], icon: e.icon, data: { route: `settings/${e.section}` } }));
}
const CROSS_ICON: Record<CrossKind, string> = { ...MORE_ICON, tab: "globe", bookmark: "bookmark", teampage: "users", history: "history", recent: "code", chat: "agent", note: "note", file: "file", task: "kanban", recipe: "wand", bot: "cpu", folder: "folder" };
/** Kinds whose app did the searching (body text, file contents): its answer for the current query is shown as it is. */
const APP_SEARCHED: ReadonlySet<CrossKind> = new Set<CrossKind>(["note", "file", "task", "notebook", "recipe"]);
/** Rows that are a web page. */
const WEB_KINDS: ReadonlySet<string> = new Set(["tab", "bookmark", "teampage", "history"]);
/** How long after the last key an answer may still change which row is first and selected. Later, the selected row stays selected. */
const SETTLED_MS = 700;
/** Rows for when nothing is found: something found takes their place whenever it comes. */
const LAST_RESORT: ReadonlySet<string> = new Set(["typed", "verb", "agent", "web"]);
const OPEN_KINDS: ReadonlySet<string> = new Set(["quicklink", "web", "tab", "bookmark", "teampage", "history", "recent", "chat", "note", "file", "folder", "task", "recipe", "bot", "shared", ...MORE_KINDS]);
const NOTE_CREATE = "notes.create.v1", TASK_CREATE = "teamboard.task.create.v1", RECIPE_RUN = "recipes.run.v1", BOT_TRIGGER = "agent.bot.trigger.v1";
/** How long a key bound to a row waits for the launcher to list it (its own set-up and the apps are read as it opens). */
const PRESS_WAIT_MS = 3000;
const NO_ANSWERS: BarAnswer[] = [];
/** One list for no pins: a new one each time would rank every row again on each arrow key. */
const NO_PINS: string[] = [];
const NO_PLACES: Place[] = [];
/** The text size in use, as a multiplier (the kit writes it on <html>; a phone's own size may be there too). */
const textScaleNow = (): number => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-scale")) || 1;
// The bar switched off: its one undo goes with it.
effect(() => { if (!labBar.value) forgetBarUndo(); });
/** A DOM id for a result (ids may hold URLs). */
export const optionId = (id: string) => `pal-${id.replace(/[^\w:.-]/g, "_")}`;

/** Rows that lead the list: the calculation, then matching quicklinks. */
export function topItems(calc: CalcResult | null, links: readonly QuicklinkMatch[]): PaletteItem[] {
  const out: PaletteItem[] = [];
  if (calc) out.push({ id: "calc", kind: "calc", title: calc.display, sub: calc.kind === "math" ? `${calc.detail} =` : calc.detail, icon: ANSWER_ICON[calc.kind], data: calc });
  links.forEach((m, i) => out.push({
    id: `quicklink:${i}`, kind: "quicklink",
    title: m.needsQuery && m.query ? `${m.link.title}: ${m.query}` : m.link.title,
    sub: m.needsQuery && !m.query ? `Type what to search for after "${m.link.title}"` : m.url,
    icon: m.link.icon ?? "link", data: m,
  }));
  return out;
}

/** A row's second line is code (an action or view id, a path, a link) when it is one unbroken token with a dot, slash, colon or
 * underscore in it, and is set in the mono face. Words (an app's name, a description, a hint) stay in the UI face. */
export const subIsCode = (sub: string): boolean => !/\s/.test(sub) && /[./:_]/.test(sub);
const NO_HITS: readonly CrossHit[] = [];
/** The word at the end of a row that is new in a search the person kept: "New note". */
const newWord = (kind: string | null): string => (kind ? `New ${kind === "PDF" ? kind : kind.toLowerCase()}` : "New");
export const crossItems = (hits: readonly CrossHit[]): PaletteItem[] => hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, sub: h.sub, icon: CROSS_ICON[h.kind], data: h }));

/** Rows that do something with the typed text: save it as a note, add it to the board. Only for apps that are installed. */
export function verbItems(text: string, actions: readonly ActionInfo[]): PaletteItem[] {
  const t = text.trim();
  if (!t) return [];
  const short = shortSelection(unquoted(t), 40);
  const out: PaletteItem[] = [];
  const note = actions.find((a) => a.id === NOTE_CREATE);
  if (note) out.push({ id: "verb:note", kind: "verb", title: `Save as a note: "${short}"`, sub: `In ${note.appName || "Notes"}`, icon: "note", data: { action: note, input: { text: t } } });
  const task = actions.find((a) => a.id === TASK_CREATE);
  if (task) out.push({ id: "verb:task", kind: "verb", title: `Add a board task: "${short}"`, sub: `In ${task.appName || "Board"}`, icon: "kanban", data: { action: task, input: { title: t.slice(0, 200) } } });
  return out;
}

/** Copy a recent answer from the bar (labs.bar): its line and the items it listed. */
function copyAnswer(ans: BarAnswer) {
  void navigator.clipboard.writeText(answerCopy(ans)).then(
    () => toast("Copied the answer.", { icon: "copy" }),
    () => toast("Mini could not copy that. Select the answer and copy it.", { icon: "warn" }),
  );
}

async function copyText(text: string, showToast = true) {
  try {
    await navigator.clipboard.writeText(text);
    if (showToast) toast(`Copied ${text}`, { private: true, icon: "copy" });
  } catch {
    if (showToast) toast("Mini could not copy that. Select the result and copy it.", { icon: "warn" });
  }
}

const SIDE_LABEL: Record<string, string> = { none: "Read only", local: "Local change", external: "Sends data out", destructive: "Destructive" };
const SIDE_KIND: Record<string, "ok" | "neutral" | "warn" | "danger"> = { none: "ok", local: "neutral", external: "warn", destructive: "danger" };

/** A palette row for one symbol: found by its name, aliases, group and code point (SRC-11). */
export const symbolItem = (s: SymbolEntry): PaletteItem => ({
  id: `symbol:${s.name}`, kind: "view", title: `${s.value} ${s.name}`, sub: s.group,
  keywords: symbolWords(s).slice(1), data: { symbol: s.value },
});

/** The key a command carries that no binding does (`shortcut`: F11 for Full screen); a bound command follows its binding, so a rebind shows. */
const carriedKey = (c: { name: string; shortcut?: string }): string | undefined => (c.name in DEFAULT_KEYS || c.name in platformKeys(shortcutOs) ? undefined : c.shortcut);

/**
 * The chord that runs a row on its own, as the person has it now: a shell command's, an app's (`open:<appId>`), or the one given
 * to that row (`row:<id>`). Null with no key.
 * A key the command itself carries (`data.key`, its `shortcut`: F11 for Full screen, which is no binding) stands in when the
 * bindings have none.
 */
export function rowKeyHint(it: PaletteItem, hints: ReadonlyMap<string, string>): string | null {
  const data = (it.kind === "view" || it.kind === "setting") && it.id.startsWith("command:") ? (it.data as { command?: string; key?: string } | undefined) : undefined;
  const app = it.kind === "app" ? (it.data as { appId?: string } | undefined)?.appId : undefined;
  const chord = (data?.command ? hints.get(data.command) ?? data.key : app ? hints.get(`open:${app}`) : undefined) ?? hints.get(`row:${it.id}`);
  return chord ? formatChord(chord, shortcutOs) : null;
}

/** Does this installed app say it needs a computer (its manifest's `needsComputer`)? An app the shell does not know does not. */
function needsComputerApp(appId: string): boolean {
  return needsComputer((apps.value.find((a) => a.id === appId) ?? launcherApps.value.find((a) => a.id === appId))?.manifest);
}

/** The apps the bar leaves out here, by name: only at phone widths (labs.phoneshell), and only those that need a computer. */
export function phoneLeftOut(): string[] {
  if (!phoneMode.value) return [];
  return [...new Set(launcherApps.value.filter((a) => needsComputer(a.manifest)).map((a) => a.manifest.name))];
}

/** Everything the palette can search, derived from the store (pure given its inputs). */
export function buildItems(actions: ActionInfo[]): PaletteItem[] {
  const out: PaletteItem[] = [];
  // At phone widths (labs.phoneshell) an app that needs a computer is not offered: its commands, its views and the app itself
  // are left out, and the footer says so (`phoneLeftOut`). With the lab off `phoneMode` is false and every row is kept.
  const phone = phoneMode.value;
  const needs = (appId: string) => needsComputerApp(appId);
  const commandApps = offeredHere(apps.value, (x) => x.id, needs, phone);
  out.push(...appCommandRows(commandApps), ...ownCommandRows(launcherSettings.value.commands));
  const screens = screenActions(commandApps);
  for (const a of offeredHere(actions, (x) => x.appId, needs, phone)) {
    if (screens.has(`action:${a.id}`) || isWayBack(a)) continue;
    const source = actionSource(a.appId, apps.value);
    const named = commandFor(a.appId, a.id);
    const unread = addOnReadFailed.peek().has(a.appId);
    // The row names the app, never the action's id (SIMPLE_FIRST); the id stays searchable for people who know it.
    const owner = a.appName || a.appId;
    out.push({ id: `action:${a.id}`, kind: "action", title: named?.title ?? a.title, sub: [source ? `${source} · ${owner}` : owner, unread ? "its commands could not be read" : ""].filter(Boolean).join(" · "), keywords: [named?.description ?? a.description ?? "", a.appName ?? "", source ?? "", ...(named ? [a.title] : []), a.id].filter(Boolean), icon: "zap", data: a });
  }
  for (const a of offeredHere(launcherApps.value, (x) => x.id, needs, phone)) {
    out.push({ id: `app:${a.id}`, kind: "app", title: a.manifest.name, sub: a.manifest.description ?? a.id, keywords: [a.id, a.manifest.category ?? "", ...everydayWords(a.id)], data: { appId: a.id } });
    const views = a.manifest.views.filter(v => !isTeamFrameReader(a.id, v.id));
    for (const v of views) {
      if (v.title === a.manifest.name && views.length === 1) continue;
      // A view that only makes sense opened by an app with params (`unlisted`, CONTRACT § 5) is not a command of its own.
      if (v.unlisted === true) continue;
      out.push({ id: `view:${a.id}/${v.id}`, kind: "view", title: `${a.manifest.name} · ${v.title === a.manifest.name ? humanize(v.id) : v.title}`, keywords: [`${a.id}/${v.id}`, v.title].filter(Boolean), data: { appId: a.id, viewId: v.id } });
    }
  }
  for (const c of paletteCommands()) if (c.available()) out.push({ id: `command:${c.name}`, kind: "view", title: c.title, sub: c.sub, keywords: c.keywords, icon: c.icon, data: { command: c.name, key: carriedKey(c) } });
  const pages = getPages().filter((p) => p.palette);
  const have = new Set(pages.map((p) => p.id));
  for (const p of pages) {
    const isSetting = p.group === "settings" || p.id === "settings";
    out.push({ id: `page:${p.id}`, kind: isSetting ? "setting" : "view", title: p.id.startsWith("settings/") ? `Settings · ${p.title}` : p.title, sub: isSetting ? (p.id === "settings" ? SETTINGS_ALL_SUB : undefined) : "Mini", keywords: p.keywords, icon: p.icon, data: { route: p.id } });
  }
  // Sections of the Settings page (route "settings/<section>").
  if (pages.some((p) => p.id === "settings") || !have.has("settings")) {
    for (const it of settingsSectionItems({ cairn: labCairn.value })) if (!have.has(`settings/${it.id.slice("page:settings/".length)}`)) out.push(it);
  }
  if (!have.has("settings")) out.push({ id: "page:settings", kind: "setting", title: "Settings", sub: SETTINGS_ALL_SUB, keywords: ["preferences", "appearance", "theme"], icon: "gear", data: { route: "settings" } });
  if (!have.has("library")) out.push({ id: "page:library", kind: "view", title: "Library", sub: "Mini", keywords: ["apps", "install", "catalog"], icon: "grid", data: { route: "library" } });
  return out;
}

/**
 * The text selected when the bar opens (labs.bar, SRC-16): what the focused pane's app reported (the SDK reports a
 * frame's own selection, never a password field's or a private tab's), else a selection on a page of Mini's own.
 */
export function readBarSelection(focusedId: string | null | undefined): BarSelection | null {
  const ls = barPicked();
  if (ls?.kind === "text" && (!ls.item || ls.item === focusedId)) {
    const t = cleanSelection(ls.text);
    if (t) return { text: t, from: ls.appName ?? "an app", appId: ls.app, ...(ls.editable ? { editable: true } : {}) };
  }
  try {
    const s = typeof window === "undefined" ? null : window.getSelection?.();
    const node = s?.anchorNode ?? null;
    const el = node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null;
    if (s && !s.isCollapsed && !el?.closest(".palette")) {
      const t = cleanSelection(s.toString());
      if (t) return { text: t, from: "Mini" };
    }
  } catch { /* no selection API */ }
  return null;
}

/** An application of this computer: its own picture once that has been read, the plain tile until then and for one without. */
function SystemAppMark({ path, size, radius }: { path: string; size: number; radius: number }) {
  const src = systemAppIcons.value[path];
  return src ? <img class="pal-sysapp" src={src} alt="" aria-hidden="true" draggable={false} width={size} height={size} /> : <Tile icon="laptop" size={size} radius={radius} />;
}

/** What stands beside a result: a bot's own avatar in the state it is in, the kind's tile for everything else. */
export function ItemMark({ it, size, radius = 8, lead = false }: { it: PaletteItem; size: number; radius?: number; lead?: boolean }) {
  const hit = it.kind === "bot" ? (it.data as CrossHit | undefined) : undefined;
  // The name is on the row beside it, so the avatar carries no label of its own.
  // The picture is read after the rows are up (`loadBotPictures`); until it comes, and when it cannot be read, the face is drawn from the look.
  if (hit?.look) return <BotAvatar seed={hit.look.seed} hue={hit.look.hue} glyph={hit.look.glyph} icon={hit.look.icon} drawn={hit.look.drawn} src={hit.ref ? botPictures.value[hit.ref] : undefined} state={hit.state} size={size} />;
  const who = personOf(it)?.person.name ?? needFace(it);
  if (who) return <Avatar name={who} size={size} />;
  const offered = getIcon(it);
  if (offered) return <span style={{ width: size, height: size, flex: "none", display: "grid", placeItems: "center" }}><AppIcon src={offered} size={size} fallback="box" /></span>;
  // An app, one of its views, a thing it found, or a team's item in it, is known by the app's own icon.
  const app = (it.kind === "app" || it.kind === "view" || it.kind === "shared") && !it.icon ? (it.data as { appId?: string } | undefined)?.appId : undefined;
  if (app) return <span style={{ width: size, height: size, flex: "none", display: "grid", placeItems: "center" }}><AppIcon src={api.iconUrl(app)} size={size} fallback="box" /></span>;
  if (it.kind === "sysapp") return <SystemAppMark path={(it.data as SystemApp | undefined)?.path ?? ""} size={size} radius={radius} />;
  const mark = thingMark(it, size);
  if (mark) return mark;
  const colour = textRowOf(it)?.colour;
  if (colour) return <span class={`pal-tt-swatch${size > 24 ? " big" : ""}`} style={{ "--tt-colour": colour }} aria-hidden="true" />;
  const tile = <Tile icon={it.icon ?? (it.kind === "app" ? "box" : "doc")} size={size} radius={radius} />;
  // Only the row of a thing that opens a feature leads with the accent tile; the preview beside the list, and rows for content or other programs, keep the plain tile.
  return lead && LEAD_KINDS.has(it.kind) ? <LeadTile>{tile}</LeadTile> : tile;
}
/** The kinds whose row is an entry point into Mini: an app, one of its views, a setting, an action, a quick action or the agent. */
export const LEAD_KINDS: ReadonlySet<PaletteKind> = new Set<PaletteKind>(["launch", "app", "view", "setting", "action", "typed", "verb", "agent"]);

function TilePreview({ op }: { op: TileOp }) {
  const style =
    op === "left" ? { gridColumn: "1 / 2", gridRow: "1 / 3" }
    : op === "right" ? { gridColumn: "2 / 3", gridRow: "1 / 3" }
    : op === "top" ? { gridColumn: "1 / 3", gridRow: "1 / 2" }
    : op === "bottom" ? { gridColumn: "1 / 3", gridRow: "2 / 3" }
    : op === "maximize" ? { gridColumn: "1 / 3", gridRow: "1 / 3" }
    : op === "center" ? { gridColumn: "1 / 3", gridRow: "1 / 3", margin: "5px 10px" }
    : { gridColumn: "2 / 3", gridRow: "1 / 3" };
  return (
    <div class="pal-tile-preview" aria-hidden="true">
      <div class="pal-tile-box" style={style} />
    </div>
  );
}

/** The rolling first word (Labs: Reel): where the search looks, with its neighbours blurred above and below. */
function ReelWord({ stops, source, dir, onRoll }: { stops: readonly ReelStop[]; source: ReelSource; dir: 1 | -1; onRoll: (dir: 1 | -1) => void }) {
  const w = reelWindow(stops, source);
  const wheel = useRef(0);
  return (
    <button type="button" class="pal-reel" data-dir={dir > 0 ? "down" : "up"} tabIndex={-1}
      aria-label={`Look in: ${w.on.label}. Press to roll to the next place; ${isApplePlatform() ? "Option Up and Option Down" : "Alt Up and Alt Down"} roll it from the search field.`}
      title={`Where to look · ${formatShortcut("Alt+Up")} ${formatShortcut("Alt+Down")}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => onRoll(e.shiftKey ? -1 : 1)}
      onWheel={(e) => {
        e.preventDefault();
        wheel.current += e.deltaY;
        if (Math.abs(wheel.current) >= 30) { onRoll(wheel.current > 0 ? 1 : -1); wheel.current = 0; }
      }}>
      <span class="pal-reel-win" aria-hidden="true">
        {w.above && <span class="pal-reel-ghost up">{w.above.label}</span>}
        <span key={w.on.id} class="pal-reel-on"><Icon name={w.on.icon} size={12} />{w.on.label}</span>
        {w.below && <span class="pal-reel-ghost down">{w.below.label}</span>}
      </span>
    </button>
  );
}

/** What the palette did with a pasted line: where it came from, and anything in it that the form does not show or use. */
function PastedNote({ call, fields, form, from }: { call: PastedCall; fields: Field[]; form: { unfilled: string[]; left: string[] } | null; from: string | null }) {
  const label = (k: string) => fields.find((f) => f.key === k)?.label ?? k;
  return (
    <div class="pal-pasted muted" role="note">
      <div>{from ? `From a line in ${from === "Agent" || from === "Terminal" ? `the ${from}` : from}.` : "From a pasted line."} Check the values below and change any; Mini asks before it runs, even for something you could run without asking.</div>
      {form && form.unfilled.length > 0 && <div>Fill in: {form.unfilled.map(label).join(", ")}.</div>}
      {call.asAgent && <div>The line asks to run as {call.asAgent}. From here it runs as you.</div>}
      {form && form.left.length > 0 && <div>Left out, since this action does not take them: {form.left.join(", ")}.</div>}
      {call.ignored.length > 0 && <div>Not used here: {call.ignored.join(" ")}.</div>}
    </div>
  );
}

/** An app preview's sentence: what was typed stands out; a placeholder with nothing typed yet reads as its key, muted. */
function PreviewText({ p }: { p: AppPreview }) {
  return <>{p.filled.parts.map((part, i) => ("text" in part ? part.text : part.value !== null ? <b key={i} class="pal-app-preview-val">{part.value}</b> : <span key={i} class="pal-app-preview-gap">‹{part.key}›</span>))}</>;
}

/** The Settings row's second line. A section's row, and a view's, has none: its title already says where it is. */
const SETTINGS_ALL_SUB = "Everything you can change in Mini";
/** The ask's second line, in words (it used to be the action's id). */
const ASK_SUB = "In the Agent";
/** What a built-in blank fills with, for a snippet that is only that; a snippet of the person's own shows its text. */
const SNIPPET_LINES: Record<string, string> = { "{date}": "Fills in today's date", "{datetime}": "Fills in the date and time now", "{clipboard}": "Fills in what you copied last" };
export const snippetLine = (text: string): string => SNIPPET_LINES[text.trim()] ?? text.replace(/\s+/g, " ").trim();
/** The symbol a row stands for, or null. */
const symbolOf = (it: PaletteItem | undefined): string | null => (it?.id.startsWith("symbol:") ? (it.data as { symbol: string }).symbol : null);
/** A row's name on screen. A symbol's own glyph is its picture, so its name does not repeat it. */
const rowName = (it: PaletteItem): string => { const s = symbolOf(it); return s && it.title.startsWith(`${s} `) ? it.title.slice(s.length + 1) : it.title; };
const SYMBOL_GROUP_KEY = "symbols", SNIPPET_GROUP_KEY = "snippets";
/** Snippets and symbols are "views" to the ranking; on screen they get headings of their own. With the Emoji tab open and
 *  nothing typed, each family of symbols is its own section. */
export function splitViews(gs: PaletteGroup[], bySymbolGroup = false): PaletteGroup[] {
  return gs.flatMap((g) => {
    if (g.kind !== "view" || g.key) return [g];
    const symbols = g.items.filter((i) => symbolOf(i)), snips = g.items.filter((i) => i.id.startsWith("snippet:"));
    if (!symbols.length && !snips.length) return [g];
    const views = g.items.filter((i) => !symbols.includes(i) && !snips.includes(i));
    const families = bySymbolGroup ? [...new Set(symbols.map((i) => i.sub ?? ""))] : [];
    return [
      { ...g, items: views },
      { kind: g.kind, key: SNIPPET_GROUP_KEY, title: "Snippets", items: snips },
      ...(families.length ? families.map((f) => ({ kind: g.kind, key: `${SYMBOL_GROUP_KEY}:${f}`, title: f, items: symbols.filter((i) => i.sub === f) })) : [{ kind: g.kind, key: SYMBOL_GROUP_KEY, title: "Emoji and symbols", items: symbols }]),
    ].filter((x) => x.items.length);
  });
}
/** A field that takes the keyboard when it appears, and only then. */
const focusOnce = (el: HTMLElement | null) => el?.focus();
/** What a snippet will put in, shown before it is used; its blanks are asked for after Return. */
function SnippetPreview({ text, clipboard, inserts }: { text: string; clipboard: string | null; inserts: boolean }) {
  const asks = snippetFields(text, clipboard !== null);
  return (
    <>
      <div class="pal-fill-preview"><div class="lbl">Preview</div><div class="pal-fill-text">{expandSnippet(text, new Date(), clipboard ?? "")}</div></div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{asks.length ? `Press ${enterWord()} to fill in the blanks.` : inserts ? `Press ${enterWord()} to put it where you were typing.` : `Press ${enterWord()} to copy it.`}</div>
    </>
  );
}
/** A typed query, quoted in a sentence: one line, cut so a long paste never fills the bar. */
const quoted = (q: string) => shortSelection(unquoted(q), 60);

const TOO_LONG = "That is too long to send from here. Open Mini and paste it there.";

export function Palette({ standalone = false }: import("preact").RenderableProps<{ standalone?: boolean }>) {
  const [q, setQ] = useState(standalone ? "" : paletteSeed.value);
  // Kin (labs.kin, round two hundred and twenty-two): the found row the sidebar's focus is on as the palette opens, noted once,
  // before the field takes the focus and before the list is built; its open action leads the list (below). Nothing with the lab off.
  // Round two hundred and forty-three: then the Agent is asked whether the files the palette lists are still there.
  // Round two hundred and seventy-six: and the Browser which of the closed tabs it lists to reopen it still keeps.
  useState(() => { if (!standalone) { holdFoundFocus(barOrigin()); checkKinFileTargets(); checkKinClosedTargets(); } return null; });
  useEffect(() => () => { releaseFoundFocus(); }, []);
  const [scope, setScope] = useState<PaletteScope>("all");
  // Pick up again: read before the list is built, so its rows are there at once.
  useState(() => { reloadOpened(); return null; });
  // Reel (labs.reel): where the search looks, and which way the word last rolled (for its motion).
  const [reel, setReel] = useState<ReelSource>("everywhere");
  const [rollDir, setRollDir] = useState<1 | -1>(1);
  const [snippets, setSnippets] = useState<Snippet[]>(readSnippets);
  const [editingSnippet, setEditingSnippet] = useState(false);
  const [snippetTitle, setSnippetTitle] = useState("");
  const [snippetText, setSnippetText] = useState("");
  // A snippet's blanks (SRC-11), asked for in place of the list before it is used.
  const [filling, setFilling] = useState<{ snippet: Snippet; fields: string[] } | null>(null);
  const [sel, setSel] = useState(0);
  // Half-remembered's clue form (labs.recall), open in place of the list.
  const [clue, setClue] = useState(false);
  // The host's full list (descriptions and input schemas, which the palette's search and forms need; slim app rows carry
  // neither) replaces the slim rows once it arrives, so app actions show on the first render with no request in the way.
  const [fetched, setFetched] = useState<ActionInfo[] | null>(null);
  const slimActions = usableAppActions.value;
  // Without what the person may not do here (state/teamWrites.ts): every row that makes, changes or sends something looks in this list for its action.
  const actions = useMemo(() => (fetched ? runnable(fetched) : slimActions), [fetched, slimActions]);
  // Refetch when the catalog changes or the set of app actions does (install, uninstall, enable): an app that carries no
  // actions (or a count change that leaves the actions alone) changes nothing the host's list would add.
  const actionKey = useMemo(() => slimActions.map((a) => `${a.appId}/${a.id}`).join("\n"), [slimActions]);
  const [draftValues, setValues] = useState<FormValues>({});
  const [touchedFields, setTouchedFields] = useState<ReadonlySet<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const scopesRef = useRef<HTMLDivElement>(null);
  const placeholder = useFittingPlaceholder(input, PLACEHOLDERS);
  const placePlaceholder = useFittingPlaceholder(input, PLACE_PLACEHOLDERS);
  // Five scopes show; the rest are behind More, and come out by themselves while one of them is on.
  const [allScopes, setAllScopes] = useState(false);
  const fewScopes = !allScopes && SCOPES.findIndex((s) => s.value === scope) < SCOPES_SHOWN;
  useScrollCue(scopesRef, 'button[aria-selected="true"]', `${scope} ${fewScopes}`);
  const listRef = useRef<HTMLDivElement>(null);
  useVScrollCue(listRef);
  // Another place to search, picked with a press, brings its list; what typing changes stays still.
  useSettlePicked(listRef, scope);
  const firstField = useRef<HTMLElement | null>(null);

  const session = paletteSession.value;
  const locked = standalone && session.locked;
  // Clipboard history (SRC-10): only once "Keep clipboard history" is read and on; secret-looking copies never get here.
  const clipEntries = shownClipboard.value;
  const clipOff = clipboardKeep.value?.keep === false;
  const clipHeld = clipboardHeld.value;
  const osApps = systemApps.value;

  const close = () => {
    if (standalone) {
      setQ("");
      setScope("all");
      setReel("everywhere");
      setSel(0);
      setEditingSnippet(false);
      setFilling(null);
      setClue(false);
      placeFilter.reset();
      hideCalls();
      closeFloatingPalette();
      return;
    }
    endPanePreview(); // a dry run in the pane goes before anything runs
    paletteOpen.value = false;
    paletteSeed.value = "";
    paletteScoped.value = false;
  };
  // With the bar's lab on, Escape first backs out of a confirm step, then clears what was typed, and only then closes
  // (SRC-17). The focus scope keeps its first handler, so it calls through this ref.
  const escape = useRef<() => void>(close);
  // Where a row was stepped into (frame/picker/Place.tsx), the Actions menu of the selected row, and what Escape closes first.
  const [places, setPlaces] = useState<Place[]>([]);
  const [rowActions, setRowActions] = useState<{ title: string; find?: string; actions: RowAction[] } | null>(null);
  const copying = useRef(false);
  const launching = useRef(false);
  const pressing = useRef(new Set<string>());
  const layers = useRef<Layers>([]);
  // Drawn only once picked, so read after the launcher itself (palette/late.ts); until it is here the list stays as it is.
  const late = lateParts.value, waits = !late && (places.length > 0 || clue);
  const stepped = late ? places : NO_PLACES;
  useEffect(() => { if (waits) loadLateParts().catch((e) => { setPlaces([]); setClue(false); failToast(e); }); }, [waits]);
  const push = (p: Place) => { if (!locked) setPlaces((l) => (late || !l.length ? [...l, p] : l)); };
  const pop = () => setPlaces((l) => l.slice(0, -1));
  const inFront = stepped.length > 0 || !!rowActions;
  const wasInFront = useRef(false);
  const cameFrom = useRef<HTMLElement | null>(null);
  useEffect(() => { if (wasInFront.current && !inFront) { (cameFrom.current?.isConnected ? cameFrom.current : input.current)?.focus(); cameFrom.current = null; } wasInFront.current = inFront; }, [inFront]);
  const custom = launcherSettings.value;
  const mine = foundWords.value;
  useEffect(() => { reloadFoundWords(); }, [session.seq]);
  useEffect(() => { if (!standalone) wireLauncherSettings(); }, [standalone]);
  // The floating palette's window hears no settings change, so it reads the person's set-up each time it is shown.
  useEffect(() => { if (standalone) { setPlaces([]); setRowActions(null); void loadLauncherSettings(true); } }, [standalone, session.seq, locked]);
  // Focus goes back to what had it before ⌘K (see the layout effect below), not to what useFocusScope would see first:
  // by the time its effect runs, the field already has focus.
  useFocusScope(root, { onEscape: () => escape.current(), trap: true, autofocus: false, restore: false });
  // Closing leaves a fading copy behind (kit exit.ts; motion.css says how far it travels). The palette itself is gone at once.
  const scrim = useRef<HTMLDivElement>(null);
  useExit(root);
  useExit(scrim);
  // Native pages are drawn above the shell: swap them for pictures while the inline palette is open.
  // A layout effect: the hold is asked for before the palette is first painted, not a frame after.
  useLayoutEffect(() => (standalone ? undefined : occlude("palette")), [standalone]);
  // openWorkspaceSearch(query) while the palette is already open: search that, in the "All" scope.
  const seed = standalone ? "" : paletteSeed.value;
  useEffect(() => { if (seed) { placeFilter.reset(); setQ(seed); setScope("all"); } }, [seed]);

  useEffect(() => {
    if (isDesktop()) requestPaletteReady();
  }, []);

  // "Keep clipboard history" is read each time the palette is shown: the floating palette's window stays alive while hidden
  // and hears no settings change, so it skips the settings cache.
  useEffect(() => { void loadClipKeep(standalone); }, [standalone, session.seq]);

  // Re-opening the floating palette clears previous query and focuses the search bar immediately.
  useEffect(() => {
    if (!standalone) return;
    setQ("");
    setScope("all");
    setReel("everywhere");
    setSel(0);
    setEditingSnippet(false);
    setFilling(null);
    setClue(false);
    setRecallLine(null);
    resetRecallNotIt();
    placeFilter.reset();
    reloadOpened();
    if (session.seq > 1) void readWhere(); // The first time, the window has just asked (state/store.ts initAuxiliary).
    hideCalls();
    // Half-remembered (labs.recall) in the floating palette: the switch, the record and "Not it" are read afresh each time
    // it is shown, since this window stays alive while hidden and the main window is the one that records.
    void refreshRecallForFloating();
    requestAnimationFrame(() => input.current?.focus());
  }, [standalone, session.seq]);

  // Quicklinks (P5) come from core settings each time the palette opens.
  const [links, setLinks] = useState<Quicklink[]>([]);
  useEffect(() => {
    if (locked) { setLinks([]); return; }
    api.coreSettings().then((cs) => setLinks(parseQuicklinks(readSetting<unknown>(cs as Record<string, unknown>, QUICKLINKS_KEY, [])))).catch(() => {});
  }, [locked]);

  // Other apps' things (P6), a moment after typing stops, from the workspace in front only (P8). Disabled while Mini is locked.
  const ws = activeWorkspaceId.value;
  // "Search this workspace" (SRC-20): only the workspace's own things, grouped by app, until the person widens.
  const scopedOn = !standalone && !locked && paletteScoped.value && scope === "all";
  const wsName = scopedOn ? orderedWorkspaces(contexts.value).find((w) => w.context.workspace === ws)?.label : undefined;
  // Half-remembered's clue form opens from a layout row; in the scoped search it starts limited to this workspace (a sure
  // clue the person can loosen there), and a "Things I had" row does not open it, since the sketch reads every workspace.
  const canNarrow = (it: PaletteItem | undefined): boolean => isRecallRow(it) && (!scopedOn || !isRecallThingRow(it));
  const scopedClue = scopedOn ? { id: ws, name: wsName?.trim() || "this workspace" } : undefined;
  // A palette that goes away (closed by anything, not only its own close) is never scoped the next time it opens.
  useEffect(() => (standalone ? undefined : () => { paletteScoped.value = false; }), [standalone]);
  // Follow a selected row across pin changes and arriving result groups.
  const follow = useRef<string | null>(null);
  const searchSelection = useRef<string | null>(null);
  /** The row Return would run now, and when the words last changed: an answer that comes late must not put another row under it. */
  const onReturn = useRef<string | null>(null);
  const typedAt = useRef(0);
  /** Before an answer comes in: a new result group can move the row selected with the arrow keys. */
  const keepSelected = () => { follow.current ??= searchSelection.current ?? (Date.now() - typedAt.current > SETTLED_MS ? onReturn.current : null); };
  const [crossGot, setCross] = useState<CrossResult & { q: string; source?: ReelSource; place?: string }>({ q: "", workspace: ws, hits: [], failed: [] });
  // Somebody else may see the screen: what only the person may see stays out of every list (palette/onlyYours.ts).
  const othersLook = useOthersLook(standalone, session.seq);
  const cross = useMemo(() => (othersLook ? withoutPrivate(crossGot) : crossGot), [crossGot, othersLook]);
  // What was found everywhere, so that a place picked under the field shows its part of it at once, before its app has said more.
  const wide = useRef(cross);
  if (cross.place === undefined) wide.current = cross;
  // Reel: on only in the "All" scope and while Mini is unlocked; a stop whose app has gone reads as Everywhere.
  const reelOn = labReel.value && scope === "all" && !locked && !scopedOn;
  // The Themes stop paints this window, so the floating palette (a window of its own) leaves it out.
  const stops = useMemo(() => (reelOn ? reelStops(actions).filter((st) => !(standalone && st.id === "themes")) : []), [reelOn, actions, standalone]);
  const source: ReelSource = reelOn && stops.some((st) => st.id === reel) ? reel : "everywhere";
  const reelFocus = source !== "everywhere";
  // "in notes budget" (palette/typedPlace.ts): the place typed in front of the words is the only one looked in. The Reel and
  // the search of one workspace already say where to look, so it is off with them.
  const placeFilter = usePlaceFilter({ on: !locked && !scopedOn && !labReel.value, scope, actions, setScope, setQ });
  const only = placeFilter.only;
  // The lines of files and notes with these words: "terrace" in quotes, "lines with terrace", "in files terrace" (palette/lines.ts).
  const lines = useLines({ on: scope === "all" && !locked && !scopedOn && source === "everywhere", q, actions, workspace: ws, context: contexts.value?.active, place: only?.word, opening: session.seq, before: keepSelected, follow: (id) => { follow.current = id; } });
  const offers = useMemo(() => offeredPlaces(q, placeFilter.places), [q, placeFilter.places]);
  useEffect(() => { void loadUsage(); }, []);
  // First week: which step, if any, to suggest. Not in a window of its own, which never shows the group.
  useEffect(() => { if (!standalone) void refreshWeek(); }, [standalone]);
  // Creative's sessions are found among the sidebar's rows. Where this window does not follow those (the floating launcher), they
  // are read as it is shown, and what is typed by then is looked for once more, by name and by when. "Pick up again" lists some too.
  const [rowsRead, setRowsRead] = useState(0);
  const isOn = (id: string) => appById.value.get(id)?.enabled === true, sessionsOn = !locked && liveAppOn(isOn), readRows = sessionsOn || (!locked && wantsLastOpen(isOn));
  useEffect(() => {
    if (!readRows) return;
    let live = true;
    const had = allRows.peek();
    void freshSearchRows().then(() => { if (live && allRows.peek() !== had) setRowsRead((n) => n + 1); });
    return () => { live = false; };
  }, [readRows, ws, session.seq]);
  // What an app answers whatever is typed is not asked for again at each pause (state/keptLists.ts).
  const lists = useState(() => keptLists())[0];
  useEffect(() => {
    const tap = (ev: MiniEvent) => { lists.heard(ev, actions); };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); };
  }, [lists, actions]);
  useEffect(() => { lists.forget(); }, [lists, ws, session.seq, locked]);
  useEffect(() => {
    const query = q.trim();
    if (locked || scope !== "all" || query.length < CROSS_MIN_CHARS || !actions.length || source === "themes") { setCross((c) => (!c.q && c.workspace === ws && !c.hits.length && !c.failed.length ? c : { q: "", workspace: ws, hits: [], failed: [] })); return; }
    let live = true;
    // An answer for a workspace the person has since left is dropped (here and in `currentHits` below).
    // On a Reel stop, only that place's apps are asked.
    const kinds = only?.kinds ? new Set(only.kinds) : source !== "everywhere" ? reelKinds(stops, source) : undefined;
    const accept = (r: CrossResult) => {
      if (!live || r.workspace !== activeWorkspaceId.value) return;
      keepSelected();
      setCross({ ...r, q: query, source, place: only?.word });
    };
    const asked = lettingGo(api.invoke);
    const t = setTimeout(() => { void searchFound(lines.phrase ?? query, actions, lists.through(asked.invoke), contexts.value?.active, kinds, accept, only ? PLACE_ROWS : undefined, lines.phrase ? { meant: () => null } : wordsToFind(query, !!only || reelFocus || scopedOn, all, opened, actions, ws), searchRows()).then(accept); }, 180);
    return () => { live = false; clearTimeout(t); asked.stop(); };
  }, [q, scope, actions, locked, ws, source, stops, only, rowsRead]);
  // Bots' own pictures, once their rows are shown. They are kept while the palette is open (a picture is asked for once, not
  // per keystroke) and forgotten when it closes or the workspace changes.
  useEffect(() => {
    if (cross.workspace !== ws) return;
    void loadBotPictures(cross.hits, actions, api.invoke, contexts.value?.active);
  }, [cross, actions, ws]);
  useEffect(() => { clearBotPictures(); return clearBotPictures; }, [ws]);
  usePeekMemory(`${ws} ${session.seq}`, locked);
  // "today", "what's next", "free friday": the whole of what is typed asks about the days ahead (palette/glance.ts).
  const glance = useGlance({ on: scope === "all" && !only && !locked && !scopedOn && !reelFocus, q, actions, workspace: ws, context: contexts.value?.active, opening: session.seq, hide: othersLook, before: () => { follow.current ??= searchSelection.current; } });
  // "notes from last week", "done yesterday", "my tasks": things found by when, not by name (palette/byTime.ts).
  const everything = scope === "all" && !only && !locked && !scopedOn && !reelFocus;
  // "what Priya shared last week", "from the team": what the team did, from what this window holds (palette/byTeam.ts).
  const fill = (words: string) => { setQ(words); setSel(0); input.current?.focus(); };
  const byTeam = useByTeam({ on: everything, q, opening: session.seq, type: fill });
  const byTime = useByTime({ on: everything && !byTeam.asked, q, actions, workspace: ws, context: contexts.value?.active, opening: session.seq, hide: othersLook, before: keepSelected, make: crossItems, sessions: sessionsOn ? { rows: searchRows, read: rowsRead } : null, type: fill });
  // Reminders and running timers, by their words or by name (palette/reminders.ts), and the one thing worth saying with nothing typed.
  const reminders = useReminders({ on: everything && !showsLock(protection.value), q, actions, workspace: ws, context: contexts.value?.active, opening: session.seq, before: keepSelected });
  const nextUp = useNextUp({ on: everything && !q.trim(), hide: othersLook, actions, workspace: ws, context: contexts.value?.active, opening: session.seq, selected: () => searchSelection.current ?? onReturn.current, later: openingLayout.value.on && !openingLayout.value.hidden.includes("later") });
  // What apps find among their own things, for those the person lets see what is typed (picker/appThings.ts).
  const searches = useMemo(() => appSearches(offeredHere(apps.value, (x) => x.id, needsComputerApp, phoneMode.value), actions, custom), [apps.value, actions, custom, phoneMode.value]);
  const oneApp = only?.things, asksOne = useMemo(() => (oneApp ? searches.filter((s) => s.appId === oneApp) : searches), [oneApp, searches]);
  const things = useAppThings({ on: (everything || !!oneApp) && !showsLock(protection.value), q, searches: asksOne, workspace: ws, context: contexts.value?.active, opening: session.seq, before: keepSelected, most: oneApp ? PLACE_ROWS : undefined });
  // The searches the person kept, and what is new in them (palette/useKeptSearches.ts).
  const kept = useKeptSearches({ on: (everything || !!only) && !showsLock(protection.value), q, place: only, places: placeFilter.here, searches, actions, workspace: ws, context: contexts.value?.active, opening: session.seq, hide: othersLook, rows: searchRows, make: crossItems, say: (t) => setSaid(t), push, pop,
    fill: (words, at) => { setSel(0); if (at) placeFilter.take(at, words); else { if (placeFilter.place) placeFilter.off(words); setQ(words); } input.current?.focus(); } });
  const notice = !locked && scope === "all" && cross.q === q.trim() && cross.workspace === ws && cross.place === only?.word ? bothFailed([...cross.failed, ...byTime.failed, ...things.failed], glance) ?? lines.notice : null;

  // The palette is a lens on the focused pane (vision, command screen 07): the head names the pane it acts on. With the lab
  // "The bar knows the pane" on (`labs.bar`), it also opens over that pane and lists that app's own commands first. The
  // floating palette (the global hotkey) is never anchored.
  const pane = standalone ? null : focused.value;
  const paneApp = pane ? itemTitle(pane).app : "";
  // The Agent's skills as rows (SRC-21): asked of the focused pane when it is the Agent, else of the first Agent view that
  // is open, once per pane while open. With no Agent view open there are no skill rows (the Browse skills row still works).
  const agentId = agentApp.value?.id;
  const focusedAgent = !!pane && !!agentId && pane.appId === agentId;
  const skillPane = locked || !agentId ? null : focusedAgent && pane ? pane.id : pickAgentFrame(framesOf(agentId), null);
  const [paneSkills, setPaneSkills] = useState<{ itemId: string; skills: PaneSkill[] } | null>(null);
  useEffect(() => {
    if (!skillPane) { setPaneSkills(null); return; }
    let live = true;
    void loadPaneSkills(skillPane).then((skills) => { if (live) setPaneSkills({ itemId: skillPane, skills }); });
    return () => { live = false; };
  }, [skillPane]);
  const barOn = !standalone && labBar.value;
  // Half-remembered's switch: its rows join the list once the floating palette has read it (refreshRecallForFloating).
  const recallOn = labRecall.value;
  // Copy as call the other way round (labs.copycall): a pasted `mini call` line becomes one row that opens its action's own form
  // with the line's values, and always waits for the confirm step's own press, since the line came from outside Mini
  // (palette/pasteCall.ts). A line Mini cannot use gets a row that says why and runs nothing.
  const pasteOn = labCopyCall.value && !locked && scope === "all";
  const pasted = useMemo<PastedCall | null>(() => (pasteOn ? parseCallLine(q) : null), [pasteOn, q]);
  const pastedAction = pasted && !pasted.error ? actions.find((a) => a.id === pasted.actionId) ?? null : null;
  const pastedRow = useMemo<PaletteItem | null>(() => {
    if (!pasted) return null;
    if (pastedAction) return { id: `${PASTED_ID}${pastedAction.id}`, kind: "action", title: `Run the pasted line: ${pastedAction.title}`, sub: [actionSource(pastedAction.appId, apps.value), pastedAction.appName ? `${pastedAction.id} · ${pastedAction.appName}` : pastedAction.id].filter(Boolean).join(" · "), icon: "term", data: pastedAction };
    return { id: PASTED_MISS_ID, kind: "view", title: pasted.error ?? `No app in Mini offers ${pasted.actionId}`, sub: "From a pasted line. Nothing runs.", icon: "term", data: {} };
  }, [pasted, pastedAction, apps.value]);
  // A Mini deep link in the field (`mini://open?app=…`, state/openLink.ts): one leading row that opens what it names,
  // or says why Mini cannot use it. Not a lab: a link a teammate sent has to open.
  const installedApps = appById.value;
  const linkItem = useMemo<PaletteItem | null>(() => (locked ? null : linkRow(q, installedApps, titleOfLink)), [locked, q, installedApps]);
  // In-window ⇧⌘K (lab on): the bar for the whole window, not a pane: window-centred, no app leads, the window dims as
  // today. Tab with nothing typed brings it down onto the focused pane.
  const wholeWindow = barOn && barWholeWindow.value;
  const barApp = barOn && !wholeWindow && !locked && pane && pane.appId !== CORE ? pane.appId : null;
  /** The app's own commands lead only where its actions are listed. */
  const ownLead = barApp && (scope === "all" || scope === "actions") ? barApp : null;
  // The rest of the search flows around the bar (lab on, never in the floating palette): pinned commands lead (SRC-15),
  // the text selected when the bar opened rides along (SRC-16), no results offer the agent and the web (SRC-18), ⌘1 to ⌘9
  // pick a row and Escape clears before it closes (SRC-17). A risky row waiting for a second press (SRC-06) is not the lab's:
  // it holds in every bar, the floating one too.
  const pinsOn = barOn && !locked;
  const pinIds = pinsOn ? palettePins.value : NO_PINS;
  useEffect(() => { if (pinsOn) reloadPalettePins(); }, [pinsOn]);
  const [seedState, setSeedSel] = useState<BarSelection | null>(() => (barOn && !locked && !paletteSeed.peek() ? readBarSelection(focused.peek()?.id) : null));
  // The lab going off while the bar is open takes the attachment (and its rows) away with it.
  const seedSel = barOn ? seedState : null;
  const [confirm, setConfirm] = useState<{ itemId: string; action: ActionInfo; input: Record<string, unknown> } | null>(null);
  // A row that is not an action's form but still asks once before it runs (SRC-06): a command of Mini's own or a system
  // command the shell marks as throwing something away, a quick verb or a hit's own Run whose action sends data out or
  // deletes. `go` is exactly what the first press would have done; only the confirm step's own press calls it.
  // `question`: the sentence is already the question (flow SHL-22's "Put the panes back to the default? …"), so no "Run it?";
  // `name` is the row's title, for the step's accessible name, when the button says something shorter.
  const [ask, setAsk] = useState<{ itemId: string; sentence: string; label: string; danger: boolean; go: () => void; question?: boolean; name?: string } | null>(null);
  const confirmBox = useRef<HTMLElement | null>(null);
  /** One stable ref callback for both confirm steps: a div in the run row, a fieldset under the bar's undo. */
  const keepConfirmBox = useRef((el: HTMLElement | null) => { confirmBox.current = el; }).current;
  // What the bar last did that the list does not show by itself (a pin), for screen readers.
  const [said, setSaid] = useState("");
  // The hotkey palette hands picks to the main window in one small message; a bigger paste is refused out loud, never cut.
  const [refusedLong, setRefusedLong] = useState(false);
  const tooLong = (payload: Record<string, unknown>) => {
    if (!standalone || paletteFits(payload)) return false;
    setSaid(TOO_LONG);
    setRefusedLong(true);
    return true;
  };
  // Half-remembered's Forget on a typed row (frame/recallPaletteForget.tsx): what went, with Undo while this stays open
  // (memory only); `recallRev` reads the rows again after a Forget or its Undo. A Not it or Take back on a typed row keeps
  // its `change` the same way, so Undo can set the mark back (frame/recallPaletteNotIt.tsx).
  const [recallLine, setRecallLine] = useState<{ text: string; forgot?: PaletteForgot; change?: PaletteNotItChange } | null>(null);
  const [recallRev, setRecallRev] = useState(0);
  // Not it said on a typed row hides that layout only for this search: a palette that opens anew hides nothing.
  useEffect(() => { resetRecallNotIt(); }, []);
  /** A row that moved (pinned or unpinned): the selection follows it to its new place. */
  /** A pinnable row's menu (SRC-15): a right click on the row, or the menu key / Shift+F10 on the selected one. */
  const [rowMenu, setRowMenu] = useState<{ item: PaletteItem; x: number; y: number } | null>(null);
  /** Pin or unpin a row: it moves under "Pinned" (or back), the selection follows it, and a screen reader hears what happened. */
  const flipPin = (item: PaletteItem) => {
    const now = togglePalettePin(item.id);
    follow.current = item.id;
    setSaid(now ? `Pinned ${item.title}. It now leads the bar.` : `Unpinned ${item.title}.`);
  };

  // Focus before the first paint so keys typed right after ⌘K / ⇧⌘K are not lost. What had focus first gets it back when
  // the palette closes (Escape, ⌘K again, or a command that opens nothing); a result that opens a view moves focus into
  // that view afterwards (`focusFrontView`), and a dialog a command opens returns focus there when it is cancelled.
  // Once Tab has moved the bar to another pane (lab on), that pane has the focus, so closing puts the keyboard in it.
  const tabbed = useRef(false);
  // Where the person was typing when the palette opened (SRC-11): a picked snippet or symbol goes in there, at the caret.
  const typingSpot = useRef<CaretSpot | null>(null);
  useLayoutEffect(() => {
    const opener = standalone ? null : barOrigin();
    forgetBarOrigin();
    typingSpot.current = caretSpot(opener);
    input.current?.focus();
    // Once Tab has moved the bar to another pane, that pane has the keyboard: closing puts it there.
    // A pop-up that replaced the palette (D-30: the two never share the screen) has the keyboard now: leave it there.
    // The pop-up was opened from the palette, whose field it recorded as its opener: it gives focus back to where the person was.
    return () => {
      if (tabbed.current) { focusFrontView(); return; }
      const m = popups();
      if (m?.count) m.adoptTrigger(opener, (t) => !!root.current?.contains(t as unknown as Node));
      else returnFocus(opener);
    };
  }, []);
  // The whole-window request lasts while this bar is open.
  useEffect(() => (standalone ? undefined : () => { barWholeWindow.value = false; }), [standalone]);
  // The one in-flight (or last) full-list request: a slim row picked before the list lands waits on it instead of asking again.
  const fullList = useRef<Promise<ActionInfo[]> | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  // When the host cannot be asked for the full list, the palette goes on with what the shell already knows and says so (a quiet
  // line in its footer, with Retry): the results may be missing the actions' details, and the other apps' things.
  const [incomplete, setIncomplete] = useState(false);
  const loadFull = () => {
    const p = api.actions();
    fullList.current = p;
    p.then((list) => { if (fullList.current === p && mounted.current) { setFetched(list); setIncomplete(false); } }, () => { if (fullList.current === p && mounted.current) setIncomplete(true); });
  };
  useEffect(loadFull, [catalogVersion.value, actionKey]);

  // Plugins name commands for the palette in their manifests; the slim app rows leave those out, so read them once per version.
  useEffect(() => {
    void refreshAddOnHosts(apps.value, (id) => api.app(id));
    // A failed read is retried once its wait is over, even if no app changes meanwhile.
    if (!addOnReadFailed.value.size) return;
    const t = setTimeout(() => { void refreshAddOnHosts(apps.value, (id) => api.app(id)); }, READ_RETRY_MS + 50);
    return () => clearTimeout(t);
  }, [apps.value, addOnReadFailed.value]);
  const phone = phoneMode.value;
  // Kin (round two hundred and seventy-six): built again once the Browser answers which closed tabs it still keeps (null and
  // never changed with the lab off), so a "Reopen …" row it no longer keeps goes while the palette is open.
  const keptAtOpen = kinKeptAtOpen.value;
  // Round two hundred and eighty-two: and once Notes answers which closed notes Open would still find.
  const thereAtOpen = kinThereAtOpen.value;
  // Round two hundred and eighty-five: and when another window opens, closes or changes its views, so a "Show the window with …"
  // row comes and goes with it. Only with Kin on: with it off the other windows are not read here.
  const peersNow = labKin.value ? peerWindows.value : null;
  // First week: built again once the bar has worked out which step to suggest.
  const weekStep = theWeekStep.value;
  // Recipes' lab "Recipes for the app you're in" (palette/recipesHere.ts): one row for the app the launcher is open over; null with it off.
  const front = standalone || focused.value?.appId === CORE ? null : focused.value;
  const recipesHere = useRecipesHere({ on: !standalone, appId: front?.appId, name: paneApp, actions, before: () => { follow.current ??= searchSelection.current; } });
  const built = useMemo(() => [...buildItems(actions).filter((it) => { const d = launchOf(it); return d?.from !== "app" || !d.command.action || mayRun({ id: d.command.action }); }), ...(recipesHere ? [recipesHere] : [])], [recipesHere, custom.commands, actions, apps.value, catalogVersion.value, pluginCommands.value, addOnReadFailed.value, phone, keptAtOpen, thereAtOpen, peersNow, weekStep]);
  // Settings that change right here, each with its present value (palette/settingRows.ts).
  const settingRows = useSettingRows({ query: q, standalone, locked, seq: session.seq });
  const every = useMemo(() => [...uncovered(built, settingRows.items, [...custom.pins, ...Object.keys(custom.aliases), ...palettePins.value, paletteRow.value]), ...settingRows.items], [built, settingRows.items, custom, palettePins.value, paletteRow.value]);
  const [all, twice] = useMemo(() => {
    const rows = shownRows(every, custom);
    // In the Actions tab every action is listed as itself.
    const same = scope !== "all" ? new Map<string, string>() : doubled(rows, [...custom.pins, ...Object.keys(custom.aliases), ...palettePins.value, ...(paletteRow.value ? [paletteRow.value] : [])]);
    return [same.size ? rows.filter((r) => !same.has(r.id)) : rows, same] as const;
  }, [every, custom, scope, palettePins.value, paletteRow.value]);
  // "what needs me", "approvals", "unread": what waits on the person, from what the shell holds already (palette/useNeedsYou.ts).
  const needs = useNeedsYou({ on: everything && !showsLock(protection.value), standalone, q, opening: session.seq, before: keepSelected, all });
  const usage = useMemo(() => withScreenUse(usageCounts(usageInfo.value), all, twice), [usageInfo.value, all, twice]);
  const leftOut = phone ? leftOutLine(phoneLeftOut()) : "";
  const tilingItems = useMemo(() => (isDesktop() || standalone ? buildTilingItems() : []), [standalone]);
  const systemItems = useMemo(() => (isDesktop() || standalone ? uncovered(buildSystemItems(!locked), settingRows.items) : []), [standalone, locked, settingRows.items]);
  const agent = locked ? null : agentApp.value;
  // What is worked out from the words alone, what more there is to it, and the answers before it (palette/useInstant.ts).
  const instant = useInstant({ on: scope === "all" && !only, remembers: !showsLock(protection.value) && !othersLook, q, opening: session.seq, fill, copy: (text) => { close(); void holdFloating(copyText(text)); }, say: (t) => setSaid(t) }), { calc } = instant;
  const linkHits = useMemo(() => (scope === "all" && !locked ? matchQuicklinks(links, q) : []), [links, q, scope, locked]);

  // The people of this workspace, and of Keep in touch, by name (palette/people.ts); "task for Sam: …" is one of the rows below.
  const people = usePeople({ on: scope === "all" && !only && !locked && !showsLock(protection.value) && !scopedOn && !reelFocus && !pasted, standalone, q, actions, context: contexts.value?.active, session: session.seq, before: keepSelected });
  // A web link in the field, alone, after what to do with it ("snooze https://… friday") or in a message that was pasted.
  const webLink = useMemo(() => (scope === "all" && !locked && !reelFocus ? readLink(q) : null), [q, scope, locked, reelFocus]);
  // A sentence that asks to make something ("lunch with Sam tomorrow 1pm"), read on this device; rows of their own (palette/quickAdd.ts).
  // Several things at once, or lines pasted from a message, sorted into the apps they belong in (palette/sortOpen.tsx).
  const makes = scope === "all" && !only && !locked && !scopedOn && !reelFocus && !calc && !pasted && !webLink?.job && !settingRows.typed;
  const sort = useSort({ on: makes, q, actions, agentId: agent?.id });
  const quick = useMemo(() => (makes ? (people.tasks.length ? people.tasks : [...sort.lead, ...(sort.several ? [] : quickAddItems(q, actions, Date.now()))]) : []), [people.tasks, q, makes, actions, sort.lead, sort.several]);

  // Text tools (palette/textTools.ts): change, count, convert or make text, on the words typed, the selected text or the last copy.
  const tools = useTextTools({ on: scope === "all" && !only && !locked && !scopedOn && !reelFocus && !pasted, standalone, typed: q, copies: clipEntries, read: () => readBarSelection(focused.peek()?.id), chips: barOn, chip: seedSel, seq: session.seq });

  // Recent answers from the pane (lab on): read only while the lab is on, so a palette with it off renders as before.
  const answerList = barOn && labBarAnswers.value ? barAnswers.value : NO_ANSWERS;
  // The bar's one undo (lab on), or the one a toast's Undo opened the launcher for, to ask first.
  const undoAsk = barUndoAsk.value;
  const undoNow = (undoAsk ? appUndoOf(undoAsk) : null) ?? (barOn ? barUndo.value : null);
  // What was just copied elsewhere, and what the main window can take back: only in the floating launcher (palette/useFloating.ts).
  const floating = useFloating({ standalone, on: scope === "all" && !only && !locked && !reelFocus && !pasted, q, seq: session.seq, workspace: ws, copies: clipEntries, actions, answers: agent?.id === AGENT_APP });
  // "undo", "what did I just do": what was changed from here, each with its way back (palette/undoTyped.ts). The floating launcher
  // is a window of its own: it lists what the main one changed too.
  const ownChanges = launcherChanges.value;
  const changes = useMemo(() => (floating.far.length ? [...ownChanges, ...floating.far].sort((a, b) => b.at - a.at) : ownChanges), [ownChanges, floating.far]);
  const taking = useMemo(() => (scope === "all" && !locked && !only && !scopedOn && !reelFocus && !pasted ? changeItems(changesIn(changes, ws, (id) => appById.value.get(id)?.enabled === true), readUndoAsk(q), actions, Date.now()) : []), [changes, ws, q, actions, scope, locked, only, scopedOn, reelFocus, pasted]);
  // "@bud" in a question: a thing of the person's own goes with it (palette/mention.ts).
  const mention = useMention({ on: everything && !pasted && agent?.id === AGENT_APP, standalone, q, setQ, field: input, actions, workspace: ws, context: contexts.value?.active, opening: session.seq, make: crossItems, say: setSaid });
  // "Answer here" beside the ask, for words that read as a question (palette/answerHere.ts). Nothing is sent before a press on it.
  const here = useAnswerHere({ locked, offer: !calc && !pasted, standalone, agentId: agent?.id, q, selection: seedSel ?? floating.selection, things: mention.held });
  // Pick up again: what was opened from here in this workspace. Nothing of it while Mini is locked.
  const opened = useMemo(() => (locked ? [] : openedIn(openedList.value, ws)), [locked, openedList.value, ws]);
  // The team's shared items (state/teamFind.ts), from what is in memory: asked for once as the launcher opens, never as one types.
  const teamOn = scope === "all" && !locked && !only && !scopedOn && !reelFocus;
  useEffect(() => { if (!locked) loadTeamItems(standalone); }, [standalone, session.seq, locked, activeTeamScope.value?.key]);
  const team = teamOn && q.trim().length >= CROSS_MIN_CHARS ? teamItems.value : null;
  // An alias beats every other match: the row it names leads, and takes what is typed after it. So does the row the launcher
  // was opened at (an app or the agent showed it), while nothing is typed.
  const named = useMemo(() => saidBack(namedOwn(all, q), Date.now()), [all, q]);
  const alias = useMemo(() => (scope === "all" && !locked && !scopedOn && !only ? saidBack(aliasMatch(all, custom.aliases, q), Date.now()) ?? named ?? foundByWord(mine, q, ws, (id) => { const a = appById.value.get(id); return a?.enabled ? a.manifest.name : null; }, crossItems) : null), [all, custom, mine, named, ws, q, scope, locked, scopedOn, only]);
  // "open budget", "find budget note": what the sentence is about, looked for by its own words (palette/leadWords.ts).
  const city = useCityOffer({ calc, actions, workspace: ws, context: contexts.value?.active, opening: session.seq, before: keepSelected });
  const lead = useLead({ on: !locked && !scopedOn && !only && !reelFocus && !calc && !pasted && !quick.length && !glance.items.length, scope, q, all, usage, cross, ws, rows: crossItems });
  // What is in the projects the words name, and the project each row is in (labs.projects, palette/useInProjects.tsx).
  const inProjects = useInProjects({ on: everything && !calc && !pasted, locked, standalone, q, rows: all, settled: cross.q === q.trim() && cross.workspace === ws && !people.items.length, opening: session.seq });
  // The apps that come with Mini, read once when the words mean a goal, so one whose app is not installed yet can be offered and add it.
  const bundled = bundledApps.value;
  useEffect(() => { if (!locked && !standalone) readForGoals(q); }, [q, locked, standalone]);
  // With nothing typed: what was open last, what is still to come today and what is usual now, in the person's own order (palette/opening.ts).
  const opening = useOpening({ on: everything && !q.trim(), opening: session.seq, all, today: nextUp.today, shownNext: nextUp.shown, late: nextUp.late, selected: () => searchSelection.current ?? onReturn.current, rows: () => searchRows(!othersLook), rowsRead,
    isOpen: (appId, viewId) => layout.peek().items.some((i) => i.appId === appId && i.viewId === viewId),
    arrangeAll: () => { close(); if (standalone) dispatchPalettePayload({ kind: "route", route: "settings/general", row: "launcher-opening" }); else openCore("settings", "general", { row: "launcher-opening", rowAt: Date.now() }); } });
  const ranked = useMemo(() => {
    const query = q.trim();
    const got = only && cross.place !== only.word ? wide.current : cross;
    const shownCross = !locked && scope === "all" && query.length >= CROSS_MIN_CHARS
      ? liftOpened(exactFirst(currentHits(got, ws).filter((h) => (((APP_SEARCHED.has(h.kind) || h.close) && got.q === query) || lines.phrase || matches(query, h.title, h.url, h.sub, h.hay)) && lines.keeps(h)), lines.phrase ?? query), query, opened)
      : [];
    const last = !query && everything ? opening.again(opened, ws) : { things: opened, apps: [] };
    const again = !query && scope === "all"
      ? [...pickUpItems(only ? opened.filter((o) => only.kinds?.includes(o.kind)) : last.things, (id) => { const a = appById.value.get(id); return a?.enabled === true ? a.manifest.name : null; }, crossItems), ...last.apps]
      : [];
    // Only one place: what its app found, and the last things opened there while nothing is typed.
    if (only) {
      if (only.things) return { items: things.rows, own: undefined, found: things.rows.length, again, instead: thingsInstead(things.rows) };
      const found = shownCross.filter((h) => only.kinds?.includes(h.kind));
      return { items: crossItems(found), own: undefined, found: found.length, again, instead: found[0]?.close };
    }

    // Reel on Themes: every theme the query finds, as cards that try themselves on (see the try-on effect below).
    if (source === "themes") {
      const builtin = new Set(BUILTIN_PACKS.map((p) => p.id));
      const own = new Set(userPacks.value.map((p) => p.id));
      const list = galleryList(BUILTIN_PACKS, installedPacks.value.filter((p) => !isUserPack(p.id)), userPacks.value);
      const rows = themeRows(list, query, { inUse: themePackPref.value, builtin, own });
      const items: PaletteItem[] = rows.map((row) => ({ id: `theme:${row.id ?? "mini"}`, kind: "view", title: row.name, sub: row.idea, icon: "layers", data: { reelTheme: row } }));
      return { items, own: undefined, found: rows.length };
    }
    // Reel on a stop: only what that place found, as cards (and the ask, as ever). An answer for another stop waits.
    if (reelFocus) {
      const keep = reelKinds(stops, source);
      const found = (cross.source ?? "everywhere") === source ? shownCross.filter((h) => !keep || keep.has(h.kind)) : [];
      const r = crossItems(found);
      if (query && agent) r.push({ id: "agent:ask", kind: "agent", title: `Ask the agent: “${shortSelection(unquoted(q), 40)}”`, sub: ASK_SUB, icon: "agent", data: { text: q } });
      return { items: r, own: undefined, found: found.length };
    }
    // Scoped to the workspace (SRC-20): only what its apps found, grouped by app below. Nothing else joins the list but,
    // with Half-remembered on, the layouts and things recorded in this same workspace (state/recallWorkspace.ts), in a
    // group of their own after the apps. Nothing opens until a row is pressed.
    if (scopedOn) {
      const recall = recallOn && query.length >= CROSS_MIN_CHARS
        ? [...recallThingItems(query, undefined, { hidden: recallThingsHiddenHere.value.keys, workspace: ws }), ...recallPaletteItems(query, undefined, { hidden: recallHiddenHere.value.sigs, workspace: ws })]
        : [];
      return { items: crossItems(shownCross), own: undefined, found: shownCross.length, recall };
    }

    // The row for the front app's recipes is found by words for recipes, not by the app's name (palette/recipesHere.ts).
    let pool = recipesHere && query && !pinIds.includes(RECIPES_HERE_ID) && !namesRecipes(query) ? all.filter((i) => i.id !== RECIPES_HERE_ID) : all;
    if (!query) {
      const recent = recentItems(all, usage, all.length);
      const seen = new Set(recent.map((i) => i.id));
      pool = [...recent, ...all.filter((i) => !seen.has(i.id))];
    }
    const standardScope = scope === "clipboard" || scope === "windows" || scope === "snippets" || scope === "emoji";
    // Pinned rows (lab on) come out of the pool and lead under "Pinned": all of them with nothing typed, the ones that
    // match every word well while typing.
    let pinned: PaletteItem[] = [];
    if (pinIds.length && !standardScope) {
      const kinds = SCOPE_KINDS[scope as Scope];
      pinned = pinnedLead(pool.filter((i) => !kinds || kinds.includes(i.kind)), pinIds, query);
      const ids = new Set(pinned.map((i) => i.id));
      pool = pool.filter((i) => !ids.has(i.id));
    }
    // First week (state/firstWeek.ts): with nothing typed, its one step and "Not now" lead under "Suggested". Typed, they are
    // ordinary rows that "first steps" or the step's own words find.
    let suggested: PaletteItem[] = [];
    if (!query && scope === "all" && !locked && !standalone && !reelFocus) {
      suggested = [FIRST_WEEK_DO, SHEET_COMMAND, FIRST_WEEK_SKIP].flatMap((n) => pool.filter((i) => i.id === `command:${n}`));
      if (suggested.length < 2) suggested = []; // No step now: what one can type is then found by its name or "?".
      if (suggested.length) { const ids = new Set(suggested.map((i) => i.id)); pool = pool.filter((i) => !ids.has(i.id)); }
    }
    // The selection's rows lead with nothing typed; while typing they sit with the other quick rows and the ask.
    // With nothing typed, the rows of what the selection can become follow (the pane's own actions that take it, its
    // address, a search for it in Mini and on the web).
    const selRows = seedSel && scope === "all" && !locked
      ? [...selectionItems(seedSel, query, actions, !!agent), ...(query ? [] : [...addItems(seedSel, actions), ...becomeItems(seedSel, actions, barApp || null)])]
      : [];
    // With nothing typed, the focused app's own commands (most used first) come out of the pool and lead the list, so the
    // per-kind cap below still leaves room for everyone else's.
    let own: PaletteItem[] | undefined;
    if (ownLead && !query) {
      own = ownCommands(pool, ownLead, suggested.length ? Math.min(FIRST_WEEK_OWN, CALM_EACH) : CALM_EACH);
      const ids = new Set(own.map((i) => i.id));
      pool = pool.filter((i) => !ids.has(i.id));
    }

    const extra: PaletteItem[] = query && scope === "all" && !locked ? addItems(seedSel, actions) : [];
    // Simple first: with nothing typed, All shows what was used last and a few of each kind of thing in Mini. What was copied, moving
    // the window, the computer's own apps and commands, and snippets come with the first letter, or from their own tab.
    const calm = scope === "all" && !query;
    if (((scope === "all" && !calm) || scope === "clipboard") && !locked) {
      for (const entry of clipEntries) {
        const rel = formatRelativeTime(entry.copiedAt);
        extra.push({
          id: `clip:${entry.id}`,
          kind: "clipboard",
          title: selectionUrl(entry.text) ? shortAddress(entry.preview.trim()) : entry.preview.trim() || "Blank space",
          sub: rel ? `${rel} · ${sizeWords(entry.text)}` : sizeWords(entry.text),
          keywords: ["clipboard", "copy", "paste", ...(selectionUrl(entry.text) ? ["link", entry.preview.trim()] : [])],
          icon: selectionUrl(entry.text) ? "link" : "copy",
          data: entry,
        });
      }
    }
    if ((scope === "all" && !calm) || scope === "windows") {
      extra.push(...tilingItems);
    }
    if (((scope === "all" && !calm) || scope === "apps") && !locked) {
      for (const sys of osApps) {
        extra.push({
          id: `sysapp:${sys.path}`,
          kind: "sysapp",
          title: sys.name,
          // What the system says the app is; where it is kept is beside the list, once.
          sub: sys.about,
          keywords: ["app", "application", sys.bundleId ?? "", ...(sys.keywords ?? [])],
          icon: "laptop",
          data: sys,
        });
      }
    }
    if ((scope === "all" && !calm) || scope === "actions") {
      extra.push(...systemItems);
    }
    // "Layouts I had" (labs.recall): recorded layouts this query finds; none with the lab off or nothing typed.
    // The floating palette lists them too; picking one restores it in the main window (a `command` dispatch).
    if (scope === "all" && !locked) extra.push(...recallThingItems(query, undefined, { hidden: recallThingsHiddenHere.value.keys }), ...recallPaletteItems(query, undefined, { hidden: recallHiddenHere.value.sigs }), ...recallClueItems(query));
    // Intent tiling (labs.intenttile): "Arrange for …" when the words read as an arrangement; none with the lab off.
    if (scope === "all" && !locked && !standalone) extra.push(...intentTilePaletteItems(query));
    // Labs by name: a row opens its switch in Settings › Labs (labsPalette.ts). The floating palette cannot name a row, so not there.
    if (scope === "all" && !locked && !standalone) extra.push(...settingPlaceItems(query), ...labPaletteItems(query)); // and settings by theirs (settingPlaces.ts)
    if (scope === "all" && !locked && query) extra.push(...sort.last);
    if ((scope === "all" && !calm) || scope === "snippets") {
      for (const snippet of [...BUILTIN_SNIPPETS, ...snippets]) {
        extra.push({ id: `snippet:${snippet.id}`, kind: "view", title: snippet.title, sub: snippetLine(snippet.text), keywords: ["snippet", snippet.text], data: { snippet } });
      }
    }
    // Emoji and symbols (SRC-11): the Emoji scope lists all of them; the All scope only a few strong matches for what is typed,
    // so a few hundred symbols never crowd out the rest.
    if (scope === "emoji") extra.push(...SYMBOLS.map(symbolItem));
    else if (scope === "all" && query) extra.push(...symbolMatches(query).map(symbolItem));

    // Kin (labs.kin, round two hundred and eighty-eight): at most four rows that act on one related thing at once, the first as
    // ranked, so a word like "related" stays inside the menu budget (roomsCommands.ts `kinOneRowsCapped`); as before with it off.
    const mine = standardScope ? [] : rankItems(locked ? pool.filter((i) => i.kind !== "action" && i.kind !== "launch") : pool, q, scope, calm ? CALM_EACH : 6, usage);
    // Read together: a row by name anywhere silences mere mentions and guesses at a slip (state/calmRows.ts).
    const { lists: [standardRows = [], rankedExtra = [], teamFound = []], found: crossFound, instead: calmInstead } = calmRows([mine, rankItems(extra, q, "all", query || scope !== "all" ? extra.length : 3), team ? rankTeam(team, query) : []], query, shownCross, !!calc || !!linkHits.length || !!quick.length || lead.any || (!!things.rows.length && !thingsInstead(things.rows)));
    // An app's things that were found but for a slip are for when nothing else was found.
    const thingsNear = thingsInstead(things.rows), thingsHere = thingsNear && !calmInstead && (crossFound.length || standardRows.length || rankedExtra.length || teamFound.length) ? [] : things.rows, instead = calmInstead ?? (thingsHere.length ? thingsNear : undefined);
    // One row for each of the team's items: a pinned one and one called by its alias have theirs, and what an app or the shelf's
    // own command found of the same item stands behind it.
    const theirs = team ? teamRows(team, teamFound, Date.now(), (i) => { const row = shelfRowOf(i); return alias?.item.id === row || pinned.some((p) => p.id === row); }) : [];
    const ownWord = hitOfRow(alias?.item);
    const said = currentRecipes(thingsHere, query); // recipes by typing them (palette/recipeRows.ts)
    const { rows: teamShown, hits: crossShown } = foldFound(theirs, crossFound, crossItems);
    const standard = kinOneRowsCapped(withoutShelfRows(standardRows, teamShown));
    const r = [...topItems(calc, linkHits), ...instant.rows, ...standard, ...rankedExtra, ...crossItems(withoutSaid(crossShown, said)), ...withoutThings(said, teamShown), ...teamShown.filter((t) => !(ownWord && sameItem(ownWord, (t.data as TeamRowData).team)))];
    // What takes any words: commands that say so, and the apps that are looked in only when asked to. One of them that does what
    // a quick row of Mini's does stands in for it.
    const typed = everything ? typedRows({ query, rows: all, listed: [...pinned, ...standard], aliases: custom.aliases, searches, actions, usage }) : [];
    const does = new Set(typed.map((t) => typedOf(t)?.action?.id));
    r.push(...typed);
    if (scope === "all" && !locked) r.push(...verbItems(query, actions).filter((v) => !does.has((v.data as { action: ActionInfo }).action.id)));
    // With a selection attached, its own ask (the question and the selection) takes the plain ask's place.
    if (q.trim() && agent && scope === "all" && !selRows.length) r.push({ id: "agent:ask", kind: "agent", title: `Ask the agent: “${shortSelection(unquoted(q), 40)}”`, sub: ASK_SUB, icon: "agent", data: { text: q } });
    if (query) r.push(...selRows);
    if (scope === "all") r.push(...here.items, ...sort.after);
    // The focused Agent's skills (SRC-21), in their own group (placed below). A skill that matches is a match.
    const skills = scope === "all" && !locked && paneSkills && paneSkills.itemId === skillPane && (query || focusedAgent) ? skillRows(paneSkills.skills, query, paneSkills.itemId) : [];
    // One row that opens the Agent's Skills sheet: found by typing skills, browse or try, and last in the idle skills list.
    if (scope === "all" && !locked && agent) {
      const browse = browseRow(skills.length && !query ? "skills" : query, true);
      if (browse) { if (query) skills.unshift(browse); else skills.push(browse); }
    }
    // Nothing in Mini matches (lab on): say so, ask the agent first, and offer the web.
    // Plain words for the pane's verbs (lab on, over a pane): "search ring" fills Search notes with "ring" (barWords.ts).
    const words = barApp && scope === "all" && !locked && query ? wordsItems(query, actions, barApp) : [];
    // Start by goal (goalCommands.ts): "plan week" is a thing to get done, not the name of a row.
    const goals = scope === "all" && !locked && !standalone ? goalPaletteItems(query) : [];
    const noMatch = barOn && scope === "all" && !locked && !!query && !pinned.length && !skills.length && !words.length && !goals.length && !quick.length && !glance.items.length && !byTime.items.length && !byTeam.items.length && !reminders.items.length && !needs.items.length && !tools.found.rows.length && !offers.length && !lead.any && !lines.any && !people.items.length && !kept.items.length && !instant.any && !inProjects.any && nothingMatches(r);
    if (noMatch) r.push(webItem(query));
    // With nothing typed over an app's pane, what its actions answered lately from the bar (this session only).
    const now = Date.now();
    const answers = barApp && !query && scope === "all" && !locked ? answerItems(answersFor(answerList, barApp, ws, now), now) : [];
    // With nothing typed (lab on), the bar's one undo, while its app still lists the action that takes the change back.
    const undoAct = !query && scope === "all" && !locked ? undoAction(undoNow, actions, ws, now) : null;
    const undo = undoNow && undoAct ? [undoItem(undoNow, undoAct, now)] : [];
    return { items: r, own, found: shownCross.length, hits: shownCross, pinned, suggested, sel: query ? [] : withOffers(selRows, tools.offers), noMatch, answers, undo, skills, words, again, instead, goals };
  }, [inProjects.any, all, bundled, recipesHere, q, scope, agent, calc, instant.rows, instant.any, linkHits, cross, ws, usage, actions, snippets, locked, clipEntries, tilingItems, osApps, systemItems, ownLead, reelFocus, source, stops, pinIds, seedSel, barOn, recallOn, recallRev, barApp, answerList, undoNow, scopedOn, paneSkills, skillPane, only, opened, offers, installedApps, quick, sort.after, glance.items, byTime.items, byTeam.items, reminders.items, needs.items, here.items, tools.found, tools.offers, lead, lines.any, people.items, things.rows, kept.items, searches, custom, everything, team, alias, session.seq, rowsRead, openingLayout.value, offAgain.value, keepsOpened.value, recents.value, othersLook]);

  // "/", "plans/", "docs/no": that folder's own list in place of the search (palette/pathWalk.ts).
  const walk = usePathWalk({ on: scope === "all" && !only && !locked && !scopedOn && !reelFocus && !calc && !pasted, q, actions, workspace: ws, context: contexts.value?.active, opening: session.seq, setQ });
  // What the rows were found by, when a slip was forgiven: the title rules below go by it too.
  const instead = mention.on ? null : (!walk.shown && "instead" in ranked ? ranked.instead ?? null : null) ?? lead.instead;
  // Its apps have answered for these words, and there was nothing: the one way on is to look everywhere.
  const placeMiss = !!only && q.trim().length >= CROSS_MIN_CHARS && cross.q === q.trim() && cross.place === only.word && (!only.things || things.answered) && !ranked.found && !lines.any && !lines.looking;
  const listed = useMemo(() => {
    if (only) return placeMiss ? [{ kind: "view", key: PLACES_GROUP_KEY, title: "Everywhere", items: [widenRow(q.trim())] } as PaletteGroup] : placePickUp(splitThings(groupByKind(ranked.items)), "again" in ranked ? ranked.again ?? [] : []);
    if (scopedOn) return withScopedRecall(groupByApp(ranked.items, (id) => installedApps.get(id)?.manifest.name), "recall" in ranked ? ranked.recall ?? [] : [], scopedRecallTitle(wsName));
    let gs: PaletteGroup[] = groupByKind(ranked.items);
    const noMatch = "noMatch" in ranked && ranked.noMatch;
    // With nothing matching, Return asks the agent: the pane's app does not lead with its quick rows then.
    if (noMatch) gs = noMatchOrder(gs);
    if (ownLead && !reelFocus && !noMatch) gs = leadWithApp(gs, { appId: ownLead, title: `In ${paneApp}`, own: ranked.own, score: (i) => scoreItem(i, instead ?? q, usage) });
    const byTitle = pinCommandTitleMatch(gs, instead ?? q);
    const named = byTitle !== gs;
    gs = splitThings(splitViews(byTitle, scope === "emoji" && !q.trim()));
    // Recent answers follow the app's own commands ("In Notes"), or lead after the calculation when it has none listed.
    if ("answers" in ranked && ranked.answers?.length) {
      const ans: PaletteGroup = { kind: "view", key: ANSWERS_GROUP_KEY, title: `Recent answers in ${paneApp}`, items: ranked.answers };
      const own = gs.findIndex((g) => g.key === OWN_GROUP_KEY);
      const at = own >= 0 ? own + 1 : gs.findIndex((g) => g.kind !== "calc" && g.kind !== "quicklink");
      gs = at < 0 ? [...gs, ans] : [...gs.slice(0, at), ans, ...gs.slice(at)];
    }
    // The one undo follows the app's own commands and answers; opened from the toast's Undo, it leads.
    if ("undo" in ranked && ranked.undo?.length) {
      const und: PaletteGroup = { kind: "view", key: UNDO_GROUP_KEY, title: "Undo", items: ranked.undo };
      const answersAt = gs.findIndex((g) => g.key === ANSWERS_GROUP_KEY);
      const after = answersAt >= 0 ? answersAt : gs.findIndex((g) => g.key === OWN_GROUP_KEY);
      const at = after >= 0 ? after + 1 : gs.findIndex((g) => g.kind !== "calc" && g.kind !== "quicklink");
      gs = at < 0 ? [...gs, und] : [...gs.slice(0, at), und, ...gs.slice(at)];
    }
    if ("skills" in ranked && ranked.skills?.length) gs = placeSkills(gs, { kind: "agent", key: SKILLS_GROUP_KEY, title: focusedAgent ? `Skills in ${paneApp || "Agent"}` : skillPane ? "Skills in Agent" : "Skills", items: ranked.skills }, q);
    // An open tab, file, note or chat named by what was typed is one of the first rows, not under every command that matches a little.
    if (!reelFocus) gs = understoodFirst(placeSaid(liftNamed(gs, instead ?? q, named), q));
    if ("again" in ranked && ranked.again?.length) gs = placePickUp(gs, ranked.again);
    if ("goals" in ranked && ranked.goals?.length) gs = withGoals(gs, ranked.goals, q);
    // The selection's rows, then the pinned ones, lead after the calculation and quicklinks.
    const lead: PaletteGroup[] = offers.length ? [{ kind: "view", key: PLACES_GROUP_KEY, title: "Look in one place", items: offerRows(offers) }] : [];
    // Plain words for the pane's verbs lead: what was typed names one of the pane's own verbs and what it acts on. When it is
    // some row's whole title ("open trash" in the Editor is Files' Open Trash, "new space in the sidebar" in Notes is Mini's own command), that row leads and these follow it.
    if ("words" in ranked && ranked.words?.length) {
      const words: PaletteGroup = { kind: "action", key: WORDS_GROUP_KEY, title: `In ${paneApp}, with your words`, items: ranked.words };
      const led = namedCommandFirst(gs, q) ?? (namedInFull(gs[0]?.items[0], q) ? gs : null);
      if (led) gs = [led[0], words, ...led.slice(1)];
      else lead.push(words);
    }
    if ("sel" in ranked && ranked.sel?.length) lead.push({ kind: "agent", key: SELECTION_GROUP_KEY, title: "With the selected text", items: ranked.sel });
    const suggestedFirst = "suggested" in ranked ? ranked.suggested?.[0] : undefined;
    if (suggestedFirst && "suggested" in ranked && ranked.suggested) lead.push({ kind: suggestedFirst.kind, key: SUGGESTED_GROUP_KEY, title: "Suggested", items: ranked.suggested });
    if ("pinned" in ranked && ranked.pinned?.length) lead.push({ kind: ranked.pinned[0].kind, key: PINNED_GROUP_KEY, title: "Pinned", items: ranked.pinned });
    // A pasted call line leads everything: the field holds a command, not a search.
    // So does a Mini link: the field holds a place to go.
    // So does a web address, which used to be offered only as words to ask about or search for.
    // With it stands the best thing to do with the page without opening it (palette/linkChoices.ts); the rest are in its Actions.
    // Words that say what to make, or that Mini reads as something else, come before a link that stands among them.
    const linkGroup: PaletteGroup | null = webLink && !(webLink.amongWords && (linkItem || pastedRow)) ? { kind: "web", key: ADDRESS_GROUP_KEY, title: webLink.amongWords ? "Link in this text" : "Address", items: linkRows(webLink, actions, Date.now(), usage) } : null;
    const linkLater = !!webLink?.amongWords && quick.length > 0;
    const pastedLead: PaletteGroup[] = linkGroup && !linkLater
      ? [linkGroup]
      : linkItem
      ? [{ kind: linkItem.kind, key: LINK_GROUP_KEY, title: LINK_GROUP_TITLE, items: [linkItem] }]
      : pastedRow ? [{ kind: pastedRow.kind, key: PASTED_GROUP_KEY, title: "From a pasted line", items: [pastedRow] }] : [];
    const at = gs.findIndex((g) => g.kind !== "calc" && g.kind !== "quicklink");
    const laid = !lead.length ? [...pastedLead, ...gs] : [...pastedLead, ...(at < 0 ? [...gs, ...lead] : [...gs.slice(0, at), ...lead, ...gs.slice(at)])];
    const out = linkGroup && linkLater ? [...laid.slice(0, 1), linkGroup, ...laid.slice(1)] : laid;
    // Opened from the toast's Undo: that undo leads, so it is the row the bar opens on.
    const asked = undoAsk !== null ? out.findIndex((g) => g.key === UNDO_GROUP_KEY && g.items[0]?.id === `${UNDO_PREFIX}${undoAsk}`) : -1;
    const first = asked > 0 ? out[asked] : undefined;
    const ordered = first ? [first, ...out.slice(0, asked), ...out.slice(asked + 1)] : out;
    // Kin (labs.kin, round two hundred and twenty-two): opened while a found row had the sidebar's focus, that row's open action
    // leads with nothing typed (after an undo the toast asked for), so Return opens it; it is listed once.
    const kinName = !q.trim() && scope === "all" && !locked && !standalone && !reelFocus ? kinFocusName() : null;
    const kinItem = kinName ? all.find((i) => i.id === `command:${kinName}`) : undefined;
    if (!kinItem) return ordered;
    const rest = ordered.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== kinItem.id) })).filter((g) => g.items.length);
    const kinGroup: PaletteGroup = { kind: kinItem.kind, key: KIN_FOCUS_GROUP_KEY, title: "From the sidebar", items: [kinItem] };
    return first ? [rest[0] ?? first, kinGroup, ...rest.slice(1)] : [kinGroup, ...rest];
  }, [ranked, q, ownLead, paneApp, usage, reelFocus, pastedRow, linkItem, webLink, quick, actions, undoAsk, scopedOn, installedApps, wsName, all, scope, locked, standalone, only, placeMiss, offers]);

  const askedFor = standalone || locked || only ? null : paletteRow.value;
  // What is open already, by its name, and what "new" can make here (palette/nowNew.ts).
  const nowNew = useNowNew({ on: (scope === "all" || scope === "views") && !locked && !scopedOn && !only && !reelFocus && !calc && !pasted, standalone, q: lead.go(listed), actions, all, usage, quick });
  const elsewhere = useElsewhere({
    on: !standalone && !locked && scope === "all" && !only && !reelFocus && !calc && !pasted && !linkItem, answered: !actions.length || cross.q === q.trim(), q, workspace: ws, say: setSaid,
    arrived: (first) => { const at = searchSelection.current ?? onReturn.current; follow.current = at === LOOK_ID ? first ?? at : at; },
  });
  // "What you can type", for "?" or a question for it, and one of its examples where nothing is found (palette/typeSheet.ts).
  const sheetOn = scope === "all" && !locked && !scopedOn && !only && !reelFocus && !!q.trim();
  const canUndo = changesIn(changes, ws, (id) => appById.value.get(id)?.enabled === true).length > 0;
  const examples = useMemo(() => (sheetOn ? examplesNow({ actions, now: Date.now(), agent: !!agent, standalone, team: byTeam.here, undo: canUndo, open: !standalone && openNowItems(openViews.peek(), GO_TO_WORDS).length > 0 }) : []), [sheetOn, actions, agent, standalone, byTeam.here, canUndo]);
  const sheet = showsSheet(q, examples);
  const placeHere = (gs: PaletteGroup[]) => (recipesHere && !q.trim() && scope === "all" && !scopedOn && !only && !reelFocus ? placeRecipesHere(gs, all.find((i) => i.id === RECIPES_HERE_ID), paneApp) : gs);
  // Apps found by what they are for, and the ones to add from the Library (palette/getApps.ts).
  const withApps = useFoundApps({ on: (scope === "all" || scope === "apps") && !locked && !scopedOn && !only && !reelFocus && !calc && !pasted && !linkItem && !alias, q, all, before: keepSelected });
  const ranks = useMemo((): PaletteGroup[] => needs.place(placeChanges(walk.place(nextUp.place(lines.place(people.place(placeSheet(inProjects.place(placeHere(elsewhere.place(nowNew(reminders.place(byTeam.place(byTime.place(withApps(((): PaletteGroup[] => {
    const set = { keep: alias ? 1 : 0, all: scope === "all" };
    if (alias) return placeGlance(placeSettings(placeQuickAdd(leadRow(listed, alias.item, alias === named ? NAMED_GROUP_KEY : ALIAS_GROUP_KEY, alias === named ? "Your command" : OWN_WORD_TITLE), quick, q, 1), q, set), glance.glance, glance.items, 1);
    if (tools.found.rows.length) return placeTextTools(placeQuickAdd(listed, quick, q), tools.found, q);
    const row = askedFor && !q.trim() ? every.find((i) => i.id === askedFor) : undefined;
    return row ? leadRow(listed, row, ASKED_GROUP_KEY, "Shown to you") : placeGlance(placeSettings(placeQuickAdd(placeCityOffer(lead.place(listed), city), quick, q), q, set), glance.glance, glance.items);
  })()), alias ? 1 : 0), alias ? 1 : 0), glance.items.length > 0, alias ? 1 : 0))))), q, examples), alias ? 1 : 0), alias ? 1 : 0))), taking, alias ? 1 : 0), alias ? 1 : 0), [inProjects.place, taking, listed, recipesHere, all, alias, askedFor, every, q, quick, glance, byTime, byTeam, nowNew, withApps, scope, tools.found, lead, people.place, lines, walk.place, reminders.place, needs.place, nextUp, examples, city, elsewhere.place]);
  const groups = floating.place(mention.place(walk.shown || pasted ? ranks : opening.place(instant.place(kept.place(ranks))), here.items));
  // Where what is typed was found, as chips under the field (palette/foundIn.ts). The Reel has a way of its own to say where to look.
  const foundPlaces = useFoundIn({ on: (everything || !!only) && !reelOn && !walk.shown && !mention.on && !pasted, q, answered: cross.q === q.trim() && cross.workspace === ws && cross.place === undefined, hits: "hits" in ranked ? ranked.hits ?? NO_HITS : NO_HITS, things: things.rows, place: only, take: placeFilter.take, off: placeFilter.off, say: setSaid, opening: session.seq });
  useEffect(() => { if (askedFor) follow.current = askedFor; }, [askedFor]);

  // Where the bar opens (lab on): over the focused pane, read from its box on screen; window-centred (null) without a
  // pane on screen or when the pane is too narrow (`BAR_MIN_PANE`). It follows focus, layout and window size.
  const barPaneId = barOn && !wholeWindow ? pane?.id ?? null : null;
  // Read only while the lab is on, so a palette with it off re-renders exactly as before.
  const wW = barOn ? winW.value : 0, wH = barOn ? winH.value : 0, lay = barOn ? layout.value : null;
  const placeNow = () => (barPaneId ? barPlacement(paneAnchorRect(barPaneId), { w: wW, h: wH }, textScaleNow()) : null);
  // Known from the first render: placed an effect later, the bar opened mid-window and then slid to its pane, and over a web
  // page the room made for it moved along.
  const [place, setPlace] = useState<BarPlacement | null>(placeNow);
  useLayoutEffect(() => {
    const next = placeNow();
    setPlace((was) => (was && next && was.centre === next.centre && was.top === next.top && was.width === next.width && was.tail === next.tail ? was : next));
  }, [barPaneId, wW, wH, lay]);
  // The pane the bar belongs to marks itself (Panes.tsx `data-bar-anchor`) while the bar is open over it.
  const anchoredTo = place ? barPaneId : null;
  useEffect(() => {
    if (!anchoredTo) return;
    barAnchorPane.value = anchoredTo;
    return () => { if (barAnchorPane.peek() === anchoredTo) barAnchorPane.value = null; };
  }, [anchoredTo]);
  // Over a pane, only the other panes dim (the scrim itself stays clear, so the sidebar and top bar read as before). Read
  // from the panes' boxes on screen, like the bar's own place.
  const dims = useMemo<PaneBox[]>(() => (anchoredTo ? dimBoxes(readPaneBoxes(), anchoredTo) : []), [anchoredTo, place, wW, wH, lay]);
  // Where Tab (Shift+Tab) would take the bar, with nothing typed: the next (previous) pane that can hold it, or, from the
  // whole window, the focused pane. Null: Tab keeps its usual job.
  const tabTo = useMemo<{ next: string | null; prev: string | null } | null>(() => {
    if (!barOn || locked || clue) return null;
    if (wholeWindow) return pane ? { next: pane.id, prev: pane.id } : null;
    const boxes = readPaneBoxes();
    return { next: nextBarPane(boxes, pane?.id, 1), prev: nextBarPane(boxes, pane?.id, -1) };
  }, [barOn, locked, clue, wholeWindow, pane?.id, place, wW, wH, lay]);
  const flat = groups.flatMap((g) => g.items);
  const cur = flat[Math.max(0, Math.min(sel, flat.length - 1))];
  // Several found things held at once (palette/Picks.tsx): while some are, Return, ⌘K and the actions' keys are about them.
  const picks = usePicks({ items: flat, at: Math.max(0, Math.min(sel, flat.length - 1)), off: locked || mention.offering, until: `${ws} ${session.seq}`, move: setSel, say: setSaid });
  searchSelection.current = sel > 0 ? cur?.id ?? null : null;
  onReturn.current = cur && (!LAST_RESORT.has(cur.kind) || quickOf(cur) || sortOf(cur) || linkOf(cur)) ? cur.id : null;
  // Why the selected row is where it is (lab on, the window's bar): read from what the bar ranked with, never stored.
  const whyGroup = barOn && !locked && !reelFocus && cur && !personOf(cur) && !needs.verb(cur) ? groups.find((g) => g.items.includes(cur)) : undefined;
  // Nothing typed in one of the tabs: the row is there because everything of its kind is, which needs no reason.
  const why = whyGroup && cur && (q.trim() || scope === "all") ? whyHere(cur, { query: q, groupKey: whyGroup.key, paneApp: barApp ? paneApp : null, usage: usage.get(cur.id), first: flat[0] === cur }) : [];

  // Preview of a row's result (lab on, bar anchored): the shell's own pane and layout commands draw what they would do as a
  // ghost over the panes, in the scrim under the bar. Reading the boxes changes nothing; only Return runs the row.
  const curCommand = place && anchoredTo ? rowCommand(cur) : null;
  const preview = useMemo<BarPreview | null>(() => {
    if (!curCommand || !anchoredTo) return null;
    const ctx = readPreviewContext(anchoredTo, layout.peek(), { w: wW, h: wH }, shellStageMode.peek() === "full-skin");
    return ctx ? barPreview(curCommand, ctx) : null;
  }, [curCommand, anchoredTo, place, wW, wH, lay]);

  // "Copy as call" (labs.copycall): each action row shows its `mini call` line with Copy while the calls are shown: ⌥ held (on a
  // Mac only: elsewhere a lone Alt can open the native menu bar, so it is not listened for), or the show-calls toggle, which
  // "Show calls" or its chord (palette/callToggle.ts) turns on until the chord again or Escape. The toggle and the listeners
  // are shared with the top bar's actions and the widgets' buttons (callView.tsx), so one chord shows calls everywhere in
  // this window. The floating palette's window forgets it each time it is shown. Off: no listener, nothing shown.
  const callOn = labCopyCall.value;
  const plat = platformKind();
  const holdOn = callOn && holdShowsCalls(plat);
  const callsShown = useCallsShown();
  const callsPinned = callOn && callsToggled.value;
  const toggleSaid = useRef(callsPinned);
  useEffect(() => {
    if (toggleSaid.current === callsPinned) return;
    toggleSaid.current = callsPinned;
    setSaid(callsPinned ? "Showing each action's command line until you press the keys again or Escape." : "Command lines hidden.");
  }, [callsPinned]);
  const showCalls = callOn && !locked && callsShown;
  /** The row's `mini call` line, its input as placeholders from the action's schema (never the form's values). */
  const callOf = (it: PaletteItem | undefined): string | null => (it?.kind === "action" ? callLine(it.data as ActionInfo, schemaToFields((it.data as ActionInfo).input)) : null);
  const copyCall = (it: PaletteItem | undefined) => {
    const line = callOf(it);
    if (line) copyCallLine(line);
  };

  const fields = useMemo(() => (cur?.kind === "action" ? schemaToFields((cur.data as ActionInfo).input) : []), [cur?.id, fetched !== null]);
  // A pasted line's row starts from the line's values (and takes new ones as the line is edited); every other row from defaults.
  const pastedCur = isPastedRow(cur?.id) && pasted ? pasted : null;
  // The control on screen that runs a pasted line's action, named in its confirm step. The main window's palette only: the
  // floating palette cannot see the window's controls.
  const pastedWhere = !standalone && labCopyCall.value && confirm && isPastedRow(confirm.itemId)
    ? findControl({ appId: confirm.action.appId, actionId: confirm.action.id, title: confirm.action.title, input: confirm.input })
    : null;
  // A pinned tile on the Dashboard is drawn in the Dashboard's frame, so it is asked about once per confirm step (pastedDash.ts);
  // its answer redraws the step through `dashFound`.
  const pastedAsk = !standalone && labCopyCall.value && confirm && isPastedRow(confirm.itemId) ? confirm : null;
  useEffect(() => {
    if (pastedAsk) void probeDash({ appId: pastedAsk.action.appId, actionId: pastedAsk.action.id, input: pastedAsk.input });
  }, [pastedAsk]);
  const pastedForm = useMemo(() => (pastedCur ? pastedValues(fields, pastedCur.input) : null), [pastedCur, fields]);
  // A row made from plain words (lab on, palette/barWords.ts) starts with the words in their field, and takes new ones as the
  // person types on; the other fields keep what they hold (the pane's fill, the person's own edits).
  const wordsNow = useMemo(() => (barOn && !locked && cur && isWordsRow(cur.id) ? wordsSeed(cur.data as ActionInfo, q) : null), [barOn, locked, cur, q]);
  useEffect(() => {
    // From one row with no form to another nothing changes, so the launcher is not drawn a second time for it.
    setValues((v) => (!fields.length && !pastedForm && !wordsNow && !Object.keys(v).length ? v : pastedForm ? pastedForm.values : seededValues(initialValues(fields), wordsNow)));
    setTouchedFields((touched) => touched.size ? new Set() : touched);
    setErrors((e) => (Object.keys(e).length ? {} : e));
  }, [cur?.id, fetched !== null, pastedForm]);
  useEffect(() => {
    if (wordsNow) setValues((v) => (v[wordsNow.key] === wordsNow.text ? v : { ...v, [wordsNow.key]: wordsNow.text }));
  }, [wordsNow?.key, wordsNow?.text]);
  // Words that also hold a number fill its field too; each field follows only its own part, so an edit to the other stands.
  useEffect(() => {
    const also = wordsNow?.also;
    if (also) setValues((v) => (v[also.key] === also.text ? v : { ...v, [also.key]: also.text }));
  }, [wordsNow?.also?.key, wordsNow?.also?.text]);
  // Filled in from the pane (lab on, palette/paneFill.ts): over a pane, one of its own app's actions asks the app which empty
  // fields it can fill from what it shows (this pane's session, the open note). The values go into the form, where the person
  // sees them with a line saying so; nothing runs for it. Only where the detail, and with it the form, is on screen.
  const fillAsk = useMemo(
    () => (barOn && !locked && anchoredTo && wW > BAR_DETAIL_MIN_W && cur && !isPastedRow(cur.id) ? paneFillAsk(cur, fields, seededValues(initialValues(fields), wordsNow), barApp) : null),
    [barOn, locked, anchoredTo, wW > BAR_DETAIL_MIN_W, cur?.id, fields, barApp, wordsNow?.key, wordsNow?.also?.key],
  );
  useEffect(() => { if (fillAsk && anchoredTo) askPaneFill(anchoredTo, fillAsk, fields); else endPaneFill(); }, [fillAsk, anchoredTo]);
  useEffect(() => () => endPaneFill(), []);
  const fillNow = fillAsk ? paneFillShown.value : null;
  const paneFill = fillNow && fillAsk && fillNow.itemId === anchoredTo && fillNow.actionId === fillAsk.actionId ? fillNow : null;
  // A pane's suggestions belong only to that pane and row. Keep them out of the person's draft.
  const values = useMemo(() => paneFill ? applyPaneFill(draftValues, paneFill, touchedFields) : draftValues, [draftValues, paneFill, touchedFields]);
  const wordsSaid = wordsLine(wordsNow, values[wordsNow?.key ?? ""], wordsNow?.also ? values[wordsNow.also.key] : undefined);
  const paneFilled = filledFromPane(fields, values, paneFill).filter((key) => !touchedFields.has(key) && (draftValues[key] ?? "") === "");
  const paneFillSaid = paneFillLine(paneApp, fields, paneFilled, paneFill);
  /** The field Tab and a missing value move to: the first one neither the pane nor the typed words filled. */
  const firstKey = fields.find((f) => !paneFilled.includes(f.key) && !(wordsSaid && f.key === wordsNow?.key))?.key ?? fields[0]?.key;
  // A confirm step belongs to its row: moving to another row or typing puts it away.
  useEffect(() => { setConfirm((c) => (c && c.itemId === cur?.id ? c : null)); setAsk((c) => (c && c.itemId === cur?.id ? c : null)); }, [cur?.id]);
  // Nor for another workspace: a yes belongs to the one it was asked in, so the row asks again. (What the Actions menu and its steps
  // do is checked where it is done, hitRun.ts.)
  const askedIn = useRef(ws);
  useEffect(() => {
    const was = askedIn.current;
    askedIn.current = ws;
    if (!was || was === ws) return;
    if (confirm || ask) input.current?.focus();
    setConfirm(null); setAsk(null);
    // Nor a form or a question in front of the list (a thing to add, filled in): what it makes would land in the other workspace.
    setPlaces((l) => { const at = l.findIndex((p) => p.kind === "form" || p.kind === "ask"); return at < 0 ? l : l.slice(0, at); });
  }, [ws]);
  useEffect(() => { setConfirm(null); setAsk(null); setSaid(""); setRefusedLong(false); setRowMenu(null); }, [q]);
  // The confirm step takes focus on its Run button, so a second Return (or Space) is the press that runs it. A
  // destructive step takes focus on Back instead: Return then cancels, and running it takes a Tab or a click.
  useEffect(() => {
    if (!confirm && !ask) return;
    const box = confirmBox.current;
    box?.querySelector<HTMLElement>(box.hasAttribute("data-destructive") ? ".pal-back" : "button")?.focus();
  }, [confirm, ask]);
  // Opened from the toast's Undo (lab on): the undo leads and its confirm step is up, so the next press is the one that
  // runs it. It comes after the effects above, which put a confirm step away on opening. The ask holds while this bar is
  // open, and goes when it closes.
  const askedRow = undoAsk && flat[0]?.id === `${UNDO_PREFIX}${undoAsk}` ? flat[0] : null;
  const askedDone = useRef<string | null>(null);
  useEffect(() => {
    if (!askedRow || askedDone.current === askedRow.id) return;
    askedDone.current = askedRow.id;
    const u = undoOfItem(askedRow);
    if (u) { setSel(0); setConfirm({ itemId: askedRow.id, action: u.action, input: u.undo.input }); }
  }, [askedRow?.id]);
  useEffect(() => () => { barUndoAsk.value = null; }, []);
  // The list changed by itself under the same words (what was used most was read, an app came in): the row the person moved to stays
  // the selected one, before it is drawn, or Return would run the row that slid under the mark.
  const stood = useRef({ list: "", sel: 0, id: "" });
  useLayoutEffect(() => {
    const list = JSON.stringify([q, scope, source, placeFilter.place?.word]), was = stood.current;
    stood.current = { list, sel, id: cur?.id ?? "" };
    if (sel > 0 && was.list === list && was.sel === sel && was.id !== cur?.id && !follow.current) { const i = flat.findIndex((x) => x.id === was.id); if (i >= 0) setSel(i); }
  });
  // A row that was pinned or unpinned moved: keep it selected where it went.
  useEffect(() => {
    if (!follow.current) return;
    let i = flat.findIndex((x) => x.id === follow.current);
    if (i < 0) i = inProjects.twin(follow.current, flat);
    follow.current = null;
    if (i >= 0 && i !== sel) setSel(i);
  });
  useEffect(() => walk.near(cur), [walk.shown, cur?.id]);
  escape.current = () => {
    // The Actions menu, then each place stepped into, one at a time.
    const layer = layers.current[layers.current.length - 1];
    if (layer) { layer(); return; }
    // A snippet's blanks: Escape goes back to the list.
    if (filling) { setFilling(null); input.current?.focus(); return; }
    // Escape backs out of a confirm step (in every bar: the step is never skipped, only put away), then clears, then closes.
    if (confirm) { setConfirm(null); input.current?.focus(); return; }
    if (ask) { setAsk(null); input.current?.focus(); return; }
    if (mention.leave()) return;
    if (picks.on) { picks.clear(); input.current?.focus(); return; }
    if (placeFilter.place) { placeFilter.off(q); input.current?.focus(); return; }
    if (barOn && q) { setQ(""); input.current?.focus(); return; }
    close();
  };
  // ⌘1 to ⌘9 (lab on): while the command key is held, the first nine rows show their number.
  const [modHeld, setModHeld] = useState(false);
  useEffect(() => {
    if (!barOn) { setModHeld(false); return; }
    const sync = (e: KeyboardEvent) => setModHeld(modPressed(e) && !e.altKey && !e.shiftKey);
    const drop = () => setModHeld(false);
    window.addEventListener("keydown", sync, true);
    window.addEventListener("keyup", sync, true);
    window.addEventListener("blur", drop);
    return () => { window.removeEventListener("keydown", sync, true); window.removeEventListener("keyup", sync, true); window.removeEventListener("blur", drop); };
  }, [barOn]);

  // App previews (lab on): an app action that declares `preview` gets its sentence filled from what was typed for the row
  // (its form, or the bar's text for a quick verb), shown in the detail and, with the bar anchored to that app's pane, as
  // a ghost line over the pane. Drawn by the shell from the catalog; nothing runs until Return.
  const appPreview = useMemo<AppPreview | null>(() => (barOn && !locked ? rowAppPreview(cur, values) : null), [barOn, locked, cur, values]);
  const ghostLine = useMemo(() => {
    if (!appPreview || !place || !anchoredTo || appPreview.appId !== barApp) return null;
    const box = paneAnchorRect(anchoredTo);
    return box ? ghostLineBox(box) : null;
  }, [appPreview, place, anchoredTo, barApp, wW, wH, lay]);
  // A dry run in the pane (lab on, panePreview.ts): the pane's own app is asked to draw what the selected action would do,
  // in its pane, from what was typed so far. Only for its own actions that declare a preview and change nothing outside it;
  // the app answers whether it drew it, and Return still runs the action as before. Once it has, its drawing takes the
  // ghost line's place along the pane's bottom edge (the bar covers the top), and the detail says so in the app's words.
  // The bar's one Undo row gets the same: arrowing onto it asks the pane to draw what the undo would put back, so the look
  // before the press holds for the undo too (⌘Z still runs it at once, as before). Its drawing has no ghost line under it.
  const undoRow = !locked ? undoOfItem(cur) : null;
  const undoPaneAsk = useMemo(() => (anchoredTo ? undoPanePreviewAsk(undoRow, barApp) : null), [anchoredTo, undoRow, barApp]);
  const paneAsk = useMemo(() => (ghostLine && anchoredTo ? panePreviewAsk(cur, values, barApp) : undoPaneAsk), [ghostLine, anchoredTo, cur, values, barApp, undoPaneAsk]);
  useEffect(() => { if (paneAsk && anchoredTo) askPanePreview(anchoredTo, paneAsk); else endPanePreview(); }, [paneAsk, anchoredTo]);
  useEffect(() => () => endPanePreview(), []);
  const paneShownNow = panePreviewShown.value;
  const paneShown = paneShownNow && appPreview && paneAsk && paneShownNow.itemId === anchoredTo && paneShownNow.actionId === appPreview.actionId ? paneShownNow : null;
  const paneShownLine = paneShown && appPreview ? `${appPreview.appName} shows it in its pane${paneShown.label ? `: ${paneShown.label}` : ""}.` : null;
  const undoShown = paneShownNow && undoRow && undoPaneAsk && paneAsk === undoPaneAsk && paneShownNow.itemId === anchoredTo && paneShownNow.actionId === undoPaneAsk.actionId ? paneShownNow : null;
  const undoShownLine = undoShown && undoRow ? `${undoRow.undo.appName} shows what it would put back in its pane${undoShown.label ? `: ${undoShown.label}` : ""}. Nothing changes until you press Undo.` : null;
  useEffect(() => { typedAt.current = Date.now(); setSel(walk.start(flat)); setClue(false); setFilling(null); }, [q, scope, source, placeFilter.place]);
  // Half-remembered switched off under an open clue form or sketch (Settings in another window): it goes with its rows.
  useEffect(() => { if (!recallOn) setClue(false); }, [recallOn]);
  const roll = (dir: 1 | -1) => { setRollDir(dir); setReel(rollReel(stops, source, dir)); };
  const reelStop = stops.find((st) => st.id === source);
  // The pill: "Searching…" while the answer for this query and stop is on its way; on a stop, what it found after.
  const phase = reelOn && actions.length
    ? reelPhase({ query: q, minChars: CROSS_MIN_CHARS, answered: cross.q ? { q: cross.q, source: cross.source ?? "everywhere" } : null, source, count: ranked.found })
    : "idle";
  // Themes stop: the selected card tries itself on (colours only, in the frame the window has now), a moment after the
  // selection settles; the theme in use comes back when the person rolls away, presses Escape or closes the bar.
  const triedRow = source === "themes" && cur?.id.startsWith("theme:") ? (cur.data as { reelTheme: ThemeRow }).reelTheme : null;
  const triedKey = triedRow ? (triedRow.id ?? "") : null;
  const [skipped, setSkipped] = useState(false);
  // Whether a card's colours are on the window now, so that a search that leaves no card to try puts the theme in use back.
  const triedPainted = useRef(false);
  useEffect(() => {
    if (triedKey === null) {
      if (triedPainted.current) { triedPainted.current = false; applyThemePack(drawnPack(themePackPref.value)); }
      return;
    }
    // Both are drawn at the chosen strength, so a card tries itself on the way it would look once kept, and the theme in use
    // keeps its strength when the person rolls over its own card.
    const active = drawnPack(themePackPref.value);
    const want = triedKey === "" ? null : drawnPack(triedKey);
    if (triedKey !== "" && !want) return;
    const t = tryOn(want, active);
    setSkipped(t.kind === "skip");
    const same = (want?.id ?? null) === (active?.id ?? null);
    const timer = setTimeout(() => { triedPainted.current = true; paintSmoothly(() => applyThemePack(t.kind === "paint" && !same ? t.pack : active)); }, 90);
    return () => clearTimeout(timer);
  }, [triedKey]);
  useEffect(() => {
    if (source !== "themes") return;
    return () => applyThemePack(drawnPack(themePackPref.value));
  }, [source]);
  // Return keeps the card's theme by the same path as the Themes gallery. With the Theme wipe lab on, the window first
  // goes back to the theme in use, then the line sweeps the kept one in whole (frame and layout too, not only the
  // colours that were tried on) in that pack's own reveal, with its name riding the handle.
  const keepTheme = (row: ThemeRow) => {
    close();
    if (row.inUse) return;
    if (row.id !== null && !packById(row.id)) { toast(`Mini could not use ${row.name}.`, { icon: "warn" }); return; }
    applyThemePack(drawnPack(themePackPref.value));
    const done = (ok: boolean) => { if (ok) toast(`Using ${row.name}.`, { icon: "check" }); };
    const w = wipeToTarget({ kind: "pack", id: row.id }, shellThemeHooks, { label: true });
    if (w) void w.done.then((end) => done(end === "kept"));
    else done(themePackPref.value === row.id);
  };
  const pillShown = source === "themes" || phase === "searching" || (reelFocus && (phase === "found" || phase === "none"));
  const pillText = source === "themes" ? themePillText(triedRow, skipped) : reelStop ? reelPillText(phase, reelStop, ranked.found) : "";
  // The list's scroll padding (palette.css) keeps the row clear of the faded edges; the first row of a group brings its heading along.
  useEffect(() => {
    if (!cur) return;
    if (cur === flat[0] && listRef.current) { listRef.current.scrollTop = 0; return; }
    const row = document.getElementById(optionId(cur.id)), above = row?.previousElementSibling;
    if (above?.classList.contains("pal-sec")) above.scrollIntoView?.({ block: "nearest" });
    row?.scrollIntoView?.({ block: "nearest" });
  }, [cur?.id]);

  const installed = (id: string) => appById.value.get(id)?.enabled === true;
  /**
   * Open a tab, Editor file or chat from workspace search: checked first against its own app in this workspace, so a
   * closed tab, a moved file or a deleted chat says so instead of opening something else (P8).
   */
  const openChecked = async (h: CrossHit, check = checkHit) => {
    const r = await check(h, { actions, invoke: api.invoke, context: () => contexts.value?.active, installed, rows: freshSearchRows });
    if (!r.ok) { if (r.gone) forgetOpened(h.id, h.workspace ?? ws); toast(r.message, { icon: "warn" }); return; }
    noteOpened(h, ws);
    if (standalone) { dispatchPalettePayload({ kind: "view", appId: r.target.appId, ...(r.target.viewId ? { viewId: r.target.viewId } : {}), params: r.target.params }); return; }
    // A tab shown in the sidebar is brought to the front there; any other goes through its Browser view.
    const row = h.kind === "tab" ? sidebarEntries.value.find((e) => e.appId === h.appId && e.id === h.ref && e.kind === "tab") : undefined;
    if (row) void sidebarCommand(row, "activate");
    else openView(r.target);
    focusFrontView();
  };
  /** Run a hit's own action (a recipe, a bot) from its detail panel: the person pressed the button, so it is theirs. */
  const runHit = async (actionId: string, inputFn: (a: ActionInfo) => Record<string, unknown>, said?: (out: unknown) => string) => {
    let a = actions.find((x) => x.id === actionId);
    if (!a) return;
    // A slim row has no input schema, and `inputFn` may read it (botTriggerInput): wait for the host's full row first.
    if (fetched === null) {
      const slim = a, once = `full:${a.id}`;
      if (pressing.current.has(once)) return; // pressed again while the list is on its way
      pressing.current.add(once);
      try { a = (await (fullList.current ?? api.actions())).find((x) => x.appId === slim.appId && x.id === slim.id); }
      catch (e) { if (mounted.current) failToast(e); return; }
      finally { pressing.current.delete(once); }
      if (!mounted.current) return;
      if (!a) { toast("No app provides that action.", { icon: "warn" }); return; }
    }
    const payload = inputFn(a);
    const go = (asked: boolean) => {
      if (tooLong({ kind: "action", actionId: a.id, title: a.title, input: payload, ...(asked ? { asked: true } : {}) })) return;
      close();
      if (standalone) { dispatchPalettePayload({ kind: "action", actionId: a.id, title: a.title, input: payload, ...(asked ? { asked: true } : {}) }); return; }
      void runAction(a, payload, { viaBar: true, ...(asked ? { asked: true } : {}), ...(said ? { said } : {}) });
    };
    // An action that sends data out or deletes asks once first, as it does from its own row (SRC-06).
    if (isRisky(a) && cur) { const act = a; setAsk({ itemId: cur.id, sentence: riskSentence(act), label: `Run ${act.title}`, danger: act.sideEffect === "destructive", go: () => go(true) }); return; }
    go(false);
  };
  const has = (actionId: string) => actions.some((a) => a.id === actionId);

  const runSystem = (systemId: SystemCommandId) => {
    close();
    if (systemId === "clipboardClear") { clearClipboardHistory(); return; }
    // Quit (SRC-13): with an Agent run, a download or another tracked job running, the shell's confirm names them first, with
    // Quit anyway and Cancel. The floating palette cannot see what runs in the window, so it quits as before. The check loads
    // on the press (palette/quit.ts reads the island's list), so the bar's own chunk stays as small as it was; if it cannot
    // load, Quit quits as it always did.
    if (systemId === "quitMini") {
      const quit = () => sendMenubarAction("quit");
      if (standalone) quit();
      else void import("./palette/quit").then((m) => m.quitFromBar(quit), quit);
      return;
    }
    if (standalone) {
      dispatchPalettePayload({ kind: "command", command: systemId });
      return;
    }
    runCommand(systemId);
  };

  /** Validate `values` against `fs` and run `a`; a missing required field keeps the palette open and marks it. */
  const runWith = (a: ActionInfo, fs: Field[], vals: FormValues, opts: { fromList?: boolean; pastedId?: string; itemId?: string }) => {
    // A pasted line always waits for the confirm step's own press, even for an action that never asks; an action that
    // sends data out or deletes waits for it too, in every bar (paneRun.ts `planRun`, SRC-06).
    const plan = planRun(a, fs, vals, { pasted: !!opts.pastedId, confirmRisky: true });
    if (plan.kind === "errors") { setErrors(plan.errors); if (opts.fromList) focusField(firstField.current); return; }
    const payload = plan.input;
    if (plan.kind === "confirm") { setConfirm({ itemId: opts.pastedId ?? opts.itemId ?? `action:${a.id}`, action: a, input: payload }); return; }
    if (tooLong({ kind: "action", actionId: a.id, title: a.title, input: payload })) return;
    close();
    if (standalone) dispatchPalettePayload({ kind: "action", actionId: a.id, title: a.title, input: payload });
    else void runAction(a, payload, { viaBar: true });
  };
  /** A slim row (no input schema) was picked before the host's full list arrived: wait for that list, then run its full row. */
  const runOnceFull = async (a: ActionInfo, opts: { fromList?: boolean }) => {
    const once = `full:${a.id}`;
    if (pressing.current.has(once)) return; // pressed again while the list is on its way
    pressing.current.add(once);
    let row: ActionInfo | null;
    try { row = await fullAction(a, fullList.current); } catch (e) { if (mounted.current) failToast(e); return; }
    finally { pressing.current.delete(once); }
    if (!mounted.current) return;
    if (!row) { toast("No app provides that action.", { icon: "warn" }); return; }
    const fs = schemaToFields(row.input);
    runWith(row, fs, initialValues(fs), opts);
  };

  /** The confirm step's Run: the person's second press runs exactly what the first one showed. `asked`: Recipes by doing keeps
   *  it as a step that asks again at every run, never as one that skips the question. */
  const runConfirmed = () => {
    const c = confirm;
    if (!c) return;
    if (tooLong({ kind: "action", actionId: c.action.id, title: c.action.title, input: c.input, asked: true })) return;
    close();
    if (standalone) { dispatchPalettePayload({ kind: "action", actionId: c.action.id, title: c.action.title, input: c.input, asked: true }); return; }
    const ran = runAction(c.action, c.input, c.itemId.startsWith(UNDO_PREFIX) ? { undoId: c.itemId.slice(UNDO_PREFIX.length), asked: true, viaBar: true } : { asked: true, viaBar: true });
    // A pasted line that ran: Mini points at the control on screen that runs the same action (PastedHand.tsx). It only shows.
    if (isPastedRow(c.itemId)) {
      const run = { appId: c.action.appId, actionId: c.action.id, title: c.action.title, input: c.input };
      void ran.then((status) => { if (status === "ok") showPastedHand(run); });
    }
  };
  /** A pasted line's confirm step, "Run it on the button": the person's second press, as Run is, but Mini's hand moves to the
   *  control on screen that sends this exact call and presses it there, so they see where it acts and can stop it before the
   *  press (PastedPerform.tsx). It runs exactly what the step showed, through the same path as Run. */
  const performConfirmed = (e: MouseEvent) => {
    const c = confirm;
    if (!c || standalone || !isPastedRow(c.itemId)) return;
    const from = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect?.() ?? null;
    const run = { appId: c.action.appId, actionId: c.action.id, title: c.action.title, input: c.input };
    close();
    if (!performPasted(run, () => runAction(c.action, c.input, { asked: true, viaBar: true }), from)) toast("The button is no longer on screen, so the pasted line did not run.", { icon: "info" });
  };
  /** The bar's one undo, on the person's press (Return, a click, ⌘Z or the detail's button). One that deletes or sends
   *  waits for the confirm step's own press, as any such action in the bar does; the rest run now. */
  const runUndo = (row: PaletteItem) => {
    const u = undoOfItem(row);
    if (!u) return;
    if (isRisky(u.action)) {
      const i = flat.findIndex((x) => x.id === row.id);
      if (i >= 0 && i !== sel) setSel(i);
      setConfirm({ itemId: row.id, action: u.action, input: u.undo.input });
      return;
    }
    close();
    void runAction(u.action, u.undo.input, { undoId: u.undo.id, viaBar: true });
  };
  /** Opening an app or view from the bar while only the launcher strip shows brings the workspace back, even when that
   *  view was already open (a new pane attaches it by itself, state/stageMode.ts). */
  const onStage = () => { if (barOn && shellStageMode.peek() === "launcher-strip") attachStage(); };
  /** ⌘1 to ⌘9: the row at `i`, as Return would run it. An action row with fields to fill is selected for its form. */
  const runAt = (i: number) => {
    const it = flat[i];
    if (!it) return;
    setSel(i);
    // A pasted line's row is only selected: its form and its confirm step do the rest.
    if (isPastedRow(it.id) || it.id === PASTED_MISS_ID) return;
    // So is a row made from plain words: Return runs it with its form as shown.
    if (isWordsRow(it.id)) return;
    if (it.kind === "action" && it.id !== cur?.id) {
      const a = it.data as ActionInfo;
      if (fetched === null) { void runOnceFull(a, { fromList: true }); return; }
      const fs = schemaToFields(a.input);
      if (fs.some((f) => f.required)) return;
      runWith(a, fs, initialValues(fs), { fromList: true });
      return;
    }
    run(it, { fromList: true });
  };

  // Snippets and symbols (SRC-11): where the text goes. Into the field the person was typing in when the palette opened (not
  // once Tab moved the bar to another pane, and never from the floating palette), else onto the clipboard as before.
  const whereTextGoes = (): CaretSpot | null => (standalone || tabbed.current ? null : typingSpot.current);
  const deliver = (text: string, said: Said, spot = whereTextGoes(), keep?: TextInsertKeep, was?: string) => {
    setFilling(null);
    close();
    // After the palette has gone and handed focus back, so the field takes the text as typing.
    void holdFloating(new Promise<void>((done) => { setTimeout(() => { void deliverText(spot, text, said, { copy: (t) => navigator.clipboard.writeText(t), toast }, false, keep, was).then(() => done()); }, 0); }));
  };
  const finishSnippet = (snippet: Snippet, values: Record<string, string> = {}) => {
    const text = expandSnippet(snippet.text, new Date(), latestClipboard(clipEntries) ?? "", values);
    if (!text) { setFilling(null); setSaid("That snippet came out empty. Nothing was used."); return; }
    deliver(text, snippetSaid(snippet.title));
  };
  const closeSnippetEditor = () => { setSnippetTitle(""); setSnippetText(""); setEditingSnippet(false); input.current?.focus(); };
  /** One of the person's own snippets, which they can delete; Mini's three stay. */
  const ownSnippet = (it: PaletteItem | undefined) => (it?.id.startsWith("snippet:") ? snippets.find((s) => `snippet:${s.id}` === it.id) : undefined);
  const deleteSnippet = (gone: Snippet) => {
    const at = Math.max(0, readSnippets().findIndex((s) => s.id === gone.id)); // read again: another window may have saved some since
    const put = (next: Snippet[]) => { saveSnippets(next); setSnippets(next); };
    try { put(readSnippets().filter((s) => s.id !== gone.id)); } catch { toast("Mini could not delete that snippet.", { icon: "warn" }); return; }
    input.current?.focus();
    toast(`Deleted ${gone.title}.`, { icon: "trash", action: "Undo", onAction: takesBack(`Deleted ${gone.title}`, () => { try { const now = readSnippets(); put([...now.slice(0, at), gone, ...now.slice(at)]); return true; } catch { toast("Mini could not put that snippet back.", { icon: "warn" }); return false; } }, { done: `Put ${gone.title} back.` }) });
  };
  // A snippet with blanks asks for them first; `{clipboard}` fills from the clipboard history Mini already holds.
  const pickSnippet = (snippet: Snippet) => {
    const fields = snippetFields(snippet.text, latestClipboard(clipEntries) !== null);
    if (fields.length) { setFilling({ snippet, fields }); return; }
    finishSnippet(snippet);
  };

  // A text tool's result: over the selected text, where the person was typing, or on the clipboard.
  const textRun: TextRunDeps = {
    spot: whereTextGoes, safe: (spot, t) => spotForAppText(spot, t, (id) => frameById(id)?.appId), deliver, close,
    fill: (t) => { setQ(t); input.current?.focus(); }, say: setSaid, toast: (t, icon) => { toast(t, { icon }); },
  };

  // Commands (frame/picker): what they and the places they step into may do, by the same paths the palette's own rows take.
  const host: PlaceHost = {
    stays: !standalone,
    manifest: (appId) => appById.value.get(appId)?.manifest,
    ours: (appId) => (appById.value.get(appId) as { firstParty?: boolean } | undefined)?.firstParty === true,
    action: async (appId, id) => {
      const a = actions.find((x) => x.appId === appId && x.id === id);
      return a && fetched === null ? fullAction(a, fullList.current) : a ?? null;
    },
    run: async (a, payload, asked, what) => {
      if (!standalone) return (await runAction(a, payload, { ...(asked ? { asked: true } : {}), ...(what ? { what } : {}), viaBar: true })) === "ok";
      const pick = { kind: "action", actionId: a.id, title: a.title, input: payload, ...(asked ? { asked: true } : {}), ...(what ? { what } : {}) };
      if (!tooLong(pick)) dispatchPalettePayload(pick);
      return true;
    },
    open: (appId, viewId, params) => {
      if (standalone) { dispatchPalettePayload({ kind: "view", appId, viewId, ...(params ? { params } : {}) }); return; }
      openView({ appId, viewId, ...(params ? { params } : {}) }); onStage(); focusFrontView();
    },
    copy: (text) => { void holdFloating(navigator.clipboard.writeText(text).then(() => { toast("Copied.", { icon: "copy" }); }, () => { toast("Mini could not copy that.", { icon: "warn" }); })); },
    insert: (text) => deliver(text, { inserted: "Typed it at the cursor.", copied: "Copied.", failed: "Mini could not copy that." }, spotForAppText(whereTextGoes(), text, (id) => frameById(id)?.appId)),
    link: (url) => { if (standalone) dispatchPalettePayload({ kind: "openUrl", url }); else openUrl(url); },
    close,
  };
  /** The page where a person's own commands are made and changed (pages/commands): at one of them, or at a new one. */
  const editCommand = (id: string) => { close(); if (standalone) dispatchPalettePayload({ kind: "route", route: `commands/${id}` }); else openCore("commands", id, { at: Date.now() }); };
  const commands = launcher({
    edit: editCommand, host, settings: custom, actions, push, pop, live: () => mounted.current, fail: failToast, busy: launching,
    replace: (p) => setPlaces((l) => [...l.filter((x) => x.kind !== "form"), p]),
    ask: (text) => {
      if (tooLong({ kind: "agent", text })) return;
      close();
      if (standalone) dispatchPalettePayload({ kind: "agent", text }); else askAgent(text);
    },
    notice: (text) => toast(text, { icon: "warn" }), change: changeLauncherSettings, used: recordAction, words: () => wordMenu,
    steps: (job) => {
      const pick = { kind: "steps", ...job };
      if (standalone && !paletteFits(pick)) return "That is too much to send from here. Open Mini and run it from the command bar there.";
      close();
      if (standalone) dispatchPalettePayload(pick); else void import("./picker/stepsRun").then((m) => m.runSteps(job, host.open), failToast);
      return null;
    },
  });
  // One of an app's own things, and "Look in Books for …" (picker/thingMenu.ts).
  const thing = thingMenu({
    host, push, pop, pressing, live: () => mounted.current, notice: (text) => toast(text, { icon: "warn" }), change: changeLauncherSettings, forget: forgetLauncherRow,
    done: (text, undo) => toast(text, { icon: "check", action: "Undo", onAction: takesBack(text, undo) }), chosen: (row) => custom.shown.includes(row), again: things.again, launch: commands.launch, used: recordAction,
  });
  /** A person's own word for a row or a found thing (palette/ownWords.ts). */
  const wordMenu: WordMenu = {
    words: { aliases: custom.aliases, found: mine, name: (row) => every.find((i) => i.id === row)?.title ?? "another row" },
    change: changeLauncherSettings, push, pop, say: setSaid, notice: (text) => toast(text, { icon: "warn" }), aliasNow: (row) => launcherSettings.peek().aliases[row], changed: takesBack,
  };
  useShownList(!standalone, { host, settings: custom, actions, launch: commands.launch, push, pop, change: changeLauncherSettings, say: (text, icon) => toast(text, { icon }) },
    (p) => { setRowActions(null); setPlaces((l) => overList(l, p)); });
  // What can be done with a found thing (a note, a task, an open tab) without opening it (palette/hitActions.ts).
  const hits = hitMenu({
    standalone, actions, installed, push, close, busy: copying, live: () => mounted.current, fail: failToast, notice: (text) => toast(text, { icon: "warn" }),
    menu: (m) => { if (!locked) setRowActions(m); },
    send: (p) => { if (tooLong(p)) return false; dispatchPalettePayload(p); return true; },
    open: (appId, params, beside) => { if (standalone) dispatchPalettePayload({ kind: "view", appId, params }); else { openView({ appId, params, ...(beside ? { placement: "beside", newInstance: true } : {}) }); focusFrontView(); } },
    trigger: (id, h, said) => void runHit(id, (a) => (id === BOT_TRIGGER ? botTriggerInput(a, h.ref ?? "") : { id: h.ref }), said),
    copied: (text) => { toast(text, { icon: "copy" }); },
  });
  // A setting changed right here (palette/settingRows.ts): the launcher stays open and the row shows the new value.
  const settings = settingMenu({
    menu: (m) => { if (!locked) setRowActions(m); }, say: setSaid, refocus: () => input.current?.focus(), live: () => mounted.current,
    open: (d) => run({ id: `page:${d.route}`, kind: "setting", title: d.entry.title, data: { route: d.route, row: d.row } }),
  });
  const group = groupMenu({
    standalone, actions, installed, panes: standalone ? 3 : maxPanes.value, agent: !!agent, push, close, drop: picks.drop, fail: failToast, notice: (text) => toast(text, { icon: "warn" }),
    menu: (m) => { if (!locked) setRowActions(m); },
    send: (p) => { if (tooLong(p)) return false; dispatchPalettePayload(p); return true; },
    copied: (text) => { toast(text, { icon: "copy" }); },
    mention: (hs) => { if (agent?.id !== AGENT_APP || only || scopedOn || reelFocus || pasted || !mention.addAll(hs, (text) => toast(text, { icon: "warn" }))) return false; if (scope !== "all") setScope("all"); picks.clear(); return true; },
  }, picks.held);
  /** The selected text into a note or task that is there already (palette/addTo.ts). */
  const adding = addTo({ sel: locked ? null : seedSel, actions, workspace: ws, act: hits.act, read: (id, input) => readFor(actions, id, input), live: () => mounted.current, notice: (text) => toast(text, { icon: "warn" }), menu: (m) => { if (!locked) setRowActions(m); } });
  /** "Send to…" (palette/sendTo.ts): gives what the row holds to another app through the chooser, once the launcher has closed. */
  const sendTo = (it: PaletteItem | undefined) => sendToAction(foundOf(it), { off: locked, typed: q, selection: seedSel, actions, close, ...(standalone ? { post: (p: Record<string, unknown>) => { if (tooLong(p)) return false; dispatchPalettePayload(p); return true; } } : {}) });
  const peopleDeps: PeopleDeps = {
    close, join: hits.join, notice: (text) => toast(text, { icon: "warn" }), said: (text) => { toast(text, { icon: "copy", private: true }); },
    open: (appId, params) => { if (standalone) dispatchPalettePayload({ kind: "view", appId, params }); else { openView({ appId, params }); focusFrontView(); } },
    fill: (text) => { setQ(text); input.current?.focus(); }, link: host.link,
  };
  const reminderDeps: ReminderDeps = {
    standalone, close, push, join: hits.join, rows: hits.rows, run: (it) => run(it, { fromList: true }), notice: peopleDeps.notice, said: peopleDeps.said,
    send: (p) => { if (tooLong(p)) return false; dispatchPalettePayload(p); return true; },
  };
  const needsDeps: NeedsDeps = { actions, close, say: setSaid, menu: (m) => { if (!locked) setRowActions(m); }, form: (row) => changeQuick(row) };
  /** Everything that can be done with a row: what Return does first, then what the person may set on it. */
  const actionsFor = (it: PaletteItem): RowAction[] => {
    if (mention.offering || mention.verb(it) === "add") return [{ id: "main", title: mainLabel(), icon: "plus", run: () => run(it) }];
    if (changeOf(it) || undoOfItem(it)) return [{ id: "main", title: mainLabel(), icon: "undo", run: () => run(it) }];
    const out: RowAction[] = [{ id: "main", title: hits.openTitle(it) ?? mainLabel(), icon: it.icon ?? (it.kind === "app" || it.kind === "view" ? "window" : "zap"), run: () => run(it, { fromList: true }) }];
    const found = locked ? [] : [...teamActions(it, { close, run: pressCommand }), ...hits.rows(foundOf(it))];
    const ownWord = locked ? [] : hitWordActions(it, ws, wordMenu);
    const open = kept.menu(it, () => run(it)) ?? people.menu(it, peopleDeps) ?? reminders.menu(it, reminderDeps) ?? needs.menu(it, needsDeps) ?? nowNewActions(it, { close, push }, [...found, ...ownWord]);
    if (open) return open;
    const ofProject = inProjectActions(it, { open: () => run(it, { fromList: true }), command: pressCommand, close });
    if (ofProject) return ofProject;
    const ofThing = thing.actions(it);
    if (ofThing) return ofThing;
    out.push(...elsewhere.actions(it, close, onStage), ...found.filter((a) => !a.danger), ...(locked ? [] : settings.actions(it)));
    const app = it.kind === "app" && !standalone ? appById.value.get((it.data as { appId: string }).appId) : undefined;
    if (app) out.push({ id: "sidebar", title: isPinned(app.id) ? "Unpin from the sidebar" : "Pin to the sidebar", icon: "pin", run: () => togglePin(app) });
    const again = pickUpOf(it);
    if (again) out.push({ id: "pickup-remove", title: "Remove from this list", icon: "x", run: () => { forgetOpened(again.id, again.workspace ?? ws); opening.leaveOut(again.id); setSaid(`Removed ${it.title} from this list.`); } });
    if (callOn && it.kind === "action") out.push({ id: "call", title: "Copy as a command line", icon: "term", run: () => copyCall(it) });
    const quickRowOf = quickOf(it);
    if (quickRowOf) { if (quickRowOf.ask) out.length = 0; out.push({ id: "change", title: quickRowOf.ask ? mainLabel() : "Change it first", icon: "edit", key: "Tab", run: () => changeQuick(it) }); }
    out.push(...(locked ? [] : linkActions(it)));
    out.push(...sort.menu(it, { host, push, clear: () => setQ("") }), ...textActions(it, tools, textRun));
    if (q.trim() && agent) out.push({ id: "ask", title: "Ask the agent instead", icon: "agent", key: "Mod+Enter", run: askTyped });
    if (here.items[0] && !isAnswerRow(it)) out.push({ id: "here", title: here.items[0].title, icon: "chat", key: ANSWER_KEY, run: () => answerHere(here.items[0]) });
    const send = sendTo(it); if (send) out.push(send);
    out.push(...instant.actions(it), ...(calc || instant.asked ? [] : kept.row()));
    const add = adding.row(foundOf(it)?.data as CrossHit | undefined); if (add) out.push(add);
    if (!locked && !standalone) out.push(...wentRows(foundOf(it)?.data as CrossHit | undefined, close));
    out.push(...ownWord, ...found.filter((a) => a.danger)); // What takes the thing away is last.
    return locked ? out : [...out, ...commands.rowActions(it, {
      pinned: custom.pins.includes(it.id) || pinIds.includes(it.id), flipPin: () => flipPin(it),
      hidden: () => toast(`Hid “${it.title}” from the command bar.`, { icon: "check", action: "Undo", onAction: takesBack(`Hid “${it.title}” from the command bar`, async () => { const no = await changeLauncherSettings({ do: "show", row: it.id }); if (no) toast(no, { icon: "warn" }); return !no; }, { done: `“${it.title}” is in the command bar again.` }) }),
      ...(standalone ? {} : { setKey: () => { close(); rowWantsKey.value = it.id; navigate("settings/shortcuts"); } }),
    })];
  };
  /** A command by its name, in this window or, from the floating launcher, in the main one. */
  const pressCommand = (command: string) => { if (standalone) dispatchPalettePayload({ kind: "command", command }); else runCommand(command); };
  /** The menu keeps the row it was opened on: results that come in later never put another row under it. */
  /** What can be done with the part of the opening view a row is in. */
  const partMenu = (it: PaletteItem): RowAction[] => { const g = groups.find((x) => x.items.includes(it)); return (g && opening.menu(g, groups)) ?? []; };
  const openRowActions = () => { cameFrom.current = document.activeElement?.closest<HTMLElement>(".pal-detail :is(input, textarea, select, button)") ?? null; if (picks.on) group.open(); else if (cur) setRowActions({ title: cur.title, actions: [...actionsFor(cur), ...partMenu(cur)] }); };
  const answerHere = (it: PaletteItem | undefined) => here.open(it, { host, actions, push, caret: !!whereTextGoes() });
  const askTyped = () => {
    if (mention.ask({ close, tooLong })) return;
    const text = q.trim();
    if (!text || !agent || tooLong({ kind: "agent", text })) return;
    close();
    if (standalone) dispatchPalettePayload({ kind: "agent", text });
    else askAgent(text);
  };

  /** A quick-add row's parts in a form, filled in with what was understood; its button makes the row again and runs that. */
  const changeQuick = (it: PaletteItem) => {
    const row = quickOf(it);
    if (!row) return;
    const { fields: fs, values: vals } = quickForm(row.quick);
    push({ kind: "form", title: row.action.title, icon: it.icon, appId: row.action.appId, note: row.lines.join(" ") || undefined, fields: fs, values: vals, submit: row.label, done: (given) => {
      const now = Date.now(), next = quickFromForm(row.quick, given, now);
      if (typeof next === "string") return next;
      const made = quickRow(next, (id) => actions.find((a) => a.id === id), now);
      if (!made) return "No app in Mini can make that now.";
      if (!isRisky(row.action)) { run(made, { fromList: true }); return; }
      push({ kind: "ask", title: row.action.title, icon: it.icon, appId: row.action.appId, sentence: `${riskSentence(row.action)} ${row.label}?`, submit: row.label, danger: row.action.sideEffect === "destructive", done: () => run(made, { asked: true }) });
    } });
  };

  /** What else can be done with a link, in the Actions of its rows; what the row itself does is what Return does. */
  const linkActions = (it: PaletteItem): RowAction[] => {
    const own = linkOf(it), url = own?.url ?? (it.id === ADDRESS_ID ? (it.data as { url: string }).url : null);
    if (!url || own?.do === "say") return [];
    const act = (r: PaletteItem): RowAction => ({ id: r.id, title: r.title, icon: r.icon, run: () => run(r, { fromList: true }) });
    const times = snoozeRows(url, actions, Date.now()), watch = watchRows(url, actions)[0], w = own?.do === "watch" ? own : linkOf(watch), want = wantRows(url, actions)[0];
    return [
      ...(watch && own?.do !== "watch" ? [act(watch)] : []),
      ...(w?.do === "watch" ? [{ id: "watch-for", title: "Watch for something on it…", icon: "eye", keywords: ["tell me when", "notify", "how often", "daily", "weekly"], ...(own?.do === "watch" ? { key: "Tab" } : {}), run: () => watchFor(w) }] : []),
      ...(want && own?.do !== "get" && own?.do !== "want" ? [act(want)] : []),
      ...(times[0] && own?.do !== "snooze" ? [act(times[0])] : []),
      ...(times.length ? [{ id: "snooze-other", title: "Snooze until another time…", icon: "cal", keywords: ["tonight", "weekend", "next week", "later", "date"], ...(own?.do === "snooze" ? { key: "Tab" } : {}), run: () => setRowActions({ title: "Snooze until", find: "Find a time", actions: times.map((r) => ({ ...act(r), title: r.title.replace(/^Snooze until (.)/, (_m, c: string) => c.toUpperCase()) })) }) }] : []),
    ];
  };
  const pickLinkTime = (r: { url: string; action: ActionInfo }) => push({ kind: "form", title: "Snooze a link", icon: "clock", appId: r.action.appId, note: shortAddress(r.url), ...pickForm(Date.now(), r.action), submit: "Snooze it", done: (given) => {
    const next = rowFromPick(r, given, Date.now());
    if (typeof next === "string") return next;
    run(next, { fromList: true });
  } });
  /** The one question before a page is watched. Words of the person's own are read by the watcher first, which sets nothing up. */
  const askWatch = async (r: WatchRow): Promise<string | null> => {
    let plan: WatchPlan | null = null;
    if (r.ask) {
      try { const a = await api.invoke({ action: WATCH_PLAN, input: { ask: r.ask } }); plan = a.status === "ok" ? (a.output as WatchPlan | null) : null; } catch { /* said below */ }
      if (!mounted.current) return null;
    }
    const next = watchQuestion(r, plan);
    if (typeof next === "string") return next;
    push({ kind: "ask", title: "Watch a page", icon: "eye", appId: r.action.appId, sentence: next.sentence, submit: "Watch it", done: () => run({ id: "link-do:watch", kind: "verb", title: "", data: { ...r, input: next.input } }, { asked: true }) });
    return null;
  };
  const watchFor = (r: WatchRow) => push({ kind: "form", title: "Watch a page", icon: "eye", appId: r.action.appId, note: shortAddress(r.url), ...watchForm(r), submit: "Go on", done: (given) => askWatch(linkOf(watchFromForm(r, given)) as WatchRow) });
  /** What the person wants from the page. The form says what Mini will do, so its press is the yes. */
  const wantFrom = (r: { url: string; action: ActionInfo; ask?: string }) => push({ kind: "form", title: "Get one thing from a page", icon: "search", appId: r.action.appId, note: shortAddress(r.url), ...wantForm(r.ask), submit: "Get it", done: (given) => {
    const next = getFromForm(r, given);
    if (typeof next === "string") return next;
    run(next, { asked: true });
  } });
  /** Tab on a link's row: its time, or what to look for. */
  const linkDetails = (it: PaletteItem | undefined) => { const r = linkOf(it); if (r?.do === "watch") watchFor(r); else if (r?.do === "get" || r?.do === "want") wantFrom(r); else if (r && r.do !== "say") pickLinkTime(r); };

  /** Put an example of "What you can type" in the field, as if it had been typed. */
  const tryExample = (e: Example) => { setSel(0); placeFilter.typed(e.text); setSaid(`${e.text} is in the field.`); input.current?.focus(); };

  const sortDeps = { host, push, clear: () => setQ("") };
  const run = (item: PaletteItem | undefined, opts: { fromList?: boolean; asked?: boolean } = {}) => {
    if (item && !opts.asked && !locked) opening.note(item);
    if (item && sort.run(item, sortDeps)) return;
    if (!item || elsewhere.press(item, close) || mention.add(item) || (item.id === ASK_ID && mention.ask({ close, tooLong })) || lines.run(item) || people.run(item, peopleDeps) || kept.run(item) || instant.run(item) || reminders.run(item, reminderDeps) || needs.run(item, needsDeps) || runInProject(item, { close, onStage }) || adding.run(item)) return;
    if (runNowNew(item, { standalone, q, close, push, onStage, ask: (text) => run({ id: "agent:ask", kind: "agent", title: text, data: { text } }), snippet: (name) => { setScope("snippets"); setQ(""); setSnippetTitle(name); setEditingSnippet(true); }, send: (p) => { if (tooLong(p)) return false; dispatchPalettePayload(p); return true; } })) return;
    // A command with its own question asks it first, in its own words (SHL-22: "Put the panes back to the default?"), with
    // its own button and Back; the confirm step's own press runs it.
    const own = !opts.asked && item.kind === "view" ? commandQuestion((item.data as { command?: string } | undefined)?.command, { always: standalone }) : null;
    if (own) {
      setAsk({ itemId: item.id, sentence: own.line, label: own.button, name: item.title, danger: false, question: true, go: () => run(item, { ...opts, asked: true }) });
      return;
    }
    // A command the shell marks as throwing something away asks once first (SRC-06); the confirm step's own press runs it.
    if (!opts.asked && commandAsks(item)) {
      setAsk({ itemId: item.id, sentence: commandAskSentence(item), label: item.title, danger: true, go: () => run(item, { ...opts, asked: true }) });
      return;
    }
    // Looking in one place: a place offered while it was typed, and the way back to everywhere.
    const offered = offeredBy(item);
    if (offered) { placeFilter.take(offered, ""); input.current?.focus(); return; }
    if (item.id === WIDEN_ID) { placeFilter.off(q); input.current?.focus(); return; }
    const example = exampleOf(item);
    if (example) { tryExample(example); return; }
    if (runTextTool(item, tools, textRun)) return;
    // Something picked up again may have gone since: its app is asked first. A web page opens by its address, as below.
    const byWord = wordHitOf(item), again = pickUpOf(item) ?? byWord;
    if (again && item.kind !== "bookmark" && item.kind !== "teampage" && item.kind !== "history") { close(); void holdFloating(openChecked(again, byWord ? checkWord : checkOpened)); return; }
    if (byTime.run(item) || byTeam.run(item)) return;
    const dayRow = glanceOf(item);
    if (dayRow) { runGlance(dayRow, { join: (h) => hits.join(h), open: (appId, params) => { close(); if (standalone) dispatchPalettePayload({ kind: "view", appId, params }); else { openView({ appId, params }); focusFrontView(); } } }); return; }
    // Reel's Themes stop: Return keeps the theme being tried on.
    if (item.id.startsWith("theme:") && (item.data as { reelTheme?: ThemeRow } | undefined)?.reelTheme) { keepTheme((item.data as { reelTheme: ThemeRow }).reelTheme); return; }
    // A recent answer (lab on): Return copies it. Nothing runs.
    const ans = answerOfItem(item);
    if (ans) { close(); copyAnswer(ans); return; }
    if (item.id.startsWith(ANSWER_PREFIX)) return; // An answer no longer eligible for display is not a view command.
    // An app's undo: runs on this press, or shows its confirm step. Any other change from here takes itself back.
    if (undoOfItem(item)) { runUndo(item); return; }
    const change = changeOf(item);
    if (change) { close(); void change.back?.(); return; }
    // "Find the selected text in Mini": the selection becomes what is typed, so the bar searches for it as for any query.
    // Nothing runs; the chip comes off, since the text is now in the field.
    if (item.id === SEL_FIND_ID) {
      const text = (item.data as { query: string }).query;
      setSeedSel(null); setConfirm(null); setQ(text); setSel(0);
      setSaid(`Searching Mini for the selected text.`);
      input.current?.focus();
      return;
    }
    // One of the Agent's skills (SRC-21): the Agent puts `/name ` in its message box, as "/" does; nothing is sent. A name
    // typed in full (`run`) starts it at once; the Agent says why in a note when it only filled the box instead.
    if (isSkillRow(item)) {
      const { skill, itemId, run } = item.data;
      close();
      focusView(itemId);
      focusFrontView();
      void startPaneSkill(itemId, skill.name, run).then((r) => {
        if (!r.ok) toast(r.message, { icon: "warn" });
        else if (r.note) toast(r.note);
      });
      return;
    }
    // Browse skills: the Agent's Skills sheet, in the Agent view that is open, or in a new one beside the current view.
    if (item.id === BROWSE_ROW_ID) {
      close();
      const itemId = agentId ? pickAgentFrame(framesOf(agentId), focused.value?.id ?? null) : null;
      if (itemId) {
        focusView(itemId);
        focusFrontView();
        void browsePaneSkills(itemId).then((r) => { if (!r.ok) toast(r.message, { icon: "warn" }); });
      } else if (agentId) openView({ appId: agentId, params: { skills: true }, placement: "beside" });
      return;
    }
    // A pasted line Mini cannot use: nothing runs.
    if (item.id === PASTED_MISS_ID) { setSaid("Nothing runs from that line."); return; }
    // A web link's own rows: one that needs a time asks for it, and one that says why it cannot be done does nothing.
    const ofLink = linkOf(item);
    if (ofLink?.do === "say") { setSaid(`Nothing was done. ${ofLink.says}`); return; }
    if (ofLink?.do === "pick") { pickLinkTime(ofLink); return; }
    if (ofLink?.do === "want") { wantFrom(ofLink); return; }
    if (ofLink?.do === "get" && !opts.asked) { push({ kind: "ask", title: "Get one thing from a page", icon: "search", appId: ofLink.action.appId, sentence: getQuestion(ofLink), submit: "Get it", done: () => run(item, { asked: true }) }); return; }
    if (ofLink?.do === "watch" && !opts.asked) { void askWatch(ofLink).then((no) => { if (no) toast(no, { icon: "warn" }); }); return; }
    // A Mini link: open what it names (the main window does the opening), or nothing when Mini cannot use it.
    if (item.id === LINK_MISS_ID) { setSaid("Nothing opens from that link."); return; }
    if (item.id === LINK_ROW_ID) {
      const url = (item.data as { url: string }).url;
      if (tooLong({ kind: "openUrl", url })) return;
      close();
      if (standalone) dispatchPalettePayload({ kind: "openUrl", url });
      else openLink(url);
      return;
    }
    if (!locked && settings.press(item)) return;
    if (!locked && thing.press(item)) return;
    if (answerHere(item)) return;
    const command = launchOf(item);
    if (command) { if (!locked) commands.launch(command, alias?.item === item ? alias.rest : ""); return; }
    switch (item.kind) {
      case "action": {
        const a = item.data as ActionInfo;
        if (isPastedRow(item.id)) {
          // The form needs the action's full input schema to hold the line's values; it waits for the host's list.
          if (fetched === null) { setSaid("Mini is still reading the actions. Try again in a moment."); return; }
          runWith(a, fields, values, { ...opts, pastedId: item.id });
          return;
        }
        // A row made from plain words runs only as its form shows it, the words in their field (it is the row selected).
        if (isWordsRow(item.id) && (fetched === null || item.id !== cur?.id)) { setSaid("Mini is still reading the actions. Try again in a moment."); return; }
        if (fetched === null) { void runOnceFull(a, opts); return; }
        // A value the pane filled in never runs on Return from the list: the form comes first, where it shows.
        if (opts.fromList && paneFilled.length && item.id === cur?.id) { focusField(firstField.current); return; }
        runWith(a, fields, values, isWordsRow(item.id) ? { ...opts, itemId: item.id } : opts);
        return;
      }
      case "app": {
        const appId = (item.data as { appId: string }).appId;
        close();
        if (standalone) dispatchPalettePayload({ kind: "view", appId });
        else { openView({ appId }); onStage(); focusFrontView(); }
        return;
      }
      case "view": {
        const d = item.data as { appId?: string; viewId?: string; route?: string; command?: string; snippet?: Snippet; symbol?: string };
        if (d.symbol) { deliver(d.symbol, symbolSaid(d.symbol)); return; }
        if (d.snippet) { pickSnippet(d.snippet); return; }
        // "Open app…": stay in the palette, show every app (fuzzy search over all of them).
        if (d.command === "openApps") { setScope("apps"); setQ(""); input.current?.focus(); return; }
        if (d.command === "launcher.newCommand") { editCommand("new"); return; }
        if (d.command === SHEET_COMMAND) { setScope("all"); setQ(SHEET_KEY); setSel(0); input.current?.focus(); return; }
        // "Go to something open…": stay, and list it.
        if (d.command === GO_TO_OPEN && !standalone) { setScope("all"); setQ(GO_TO_WORDS); input.current?.focus(); return; }
        // "Search this workspace…": the palette becomes that search; clear the field and stay, scoped to the workspace.
        if (d.command === "workspaceSearch" && !standalone) { setScope("all"); setQ(""); paletteScoped.value = true; input.current?.focus(); return; }
        // "Layouts I had…": stay in the palette and open the clue form.
        if (d.command === RECALL_CLUE) { setClue(true); return; }
        close();
        if (standalone) {
          if (d.command) dispatchPalettePayload({ kind: "command", command: d.command });
          else if (d.route) dispatchPalettePayload({ kind: "route", route: d.route });
          else dispatchPalettePayload({ kind: "view", appId: d.appId!, viewId: d.viewId });
        } else {
          if (d.command) runCommand(d.command);
          else if (d.route) navigate(d.route);
          else { openView({ appId: d.appId!, viewId: d.viewId }); onStage(); focusFrontView(); }
        }
        return;
      }
      case "setting": {
        const { route, row } = item.data as { route: string; row?: string };
        close();
        if (standalone) dispatchPalettePayload({ kind: "route", route, ...(row ? { row } : {}) });
        else if (row) openCore("settings", route.slice("settings/".length), { row, rowAt: Date.now() });
        else navigate(route);
        return;
      }
      case "clipboard": {
        const entry = item.data as ClipboardEntry;
        close();
        void holdFloating(copyText(entry.text));
        return;
      }
      case "tiling": {
        const { op } = item.data as { op: TileOp };
        close();
        tileActiveWindow(op);
        return;
      }
      case "sysapp": {
        const sys = item.data as SystemApp;
        close();
        launchSystemApp(sys.path);
        return;
      }
      case "system": {
        const { systemId } = item.data as { systemId: SystemCommandId };
        runSystem(systemId);
        return;
      }
      case "agent": {
        const text = (item.data as { text: string }).text;
        if (tooLong({ kind: "agent", text })) return;
        close();
        if (standalone) dispatchPalettePayload({ kind: "agent", text });
        else askAgent(text);
        return;
      }
      case "web": close(); if (standalone) dispatchPalettePayload({ kind: "openUrl", url: (item.data as { url: string }).url }); else openUrl((item.data as { url: string }).url); return;
      case "calc": instant.note(); close(); void holdFloating(copyText((item.data as CalcResult).copy)); return;
      case "quicklink": {
        const m = item.data as QuicklinkMatch;
        // A search quicklink with nothing to search for yet: put its name in the field and let the person type.
        if (m.needsQuery && !m.query) { setQ(`${m.link.title} `); input.current?.focus(); return; }
        close();
        if (standalone) dispatchPalettePayload({ kind: "openUrl", url: m.url });
        else openUrl(m.url);
        return;
      }
      case "tab": case "recent": case "chat": case "event": case "document": case "notebook": case "capital": case "session": case "routine": case "live": {
        close();
        void holdFloating(openChecked(item.data as CrossHit));
        return;
      }
      case "shared": {
        const d = teamOf(item);
        close();
        if (d) pressCommand(teamCommand(d));
        return;
      }
      case "bookmark": case "teampage": case "history": {
        const h = item.data as CrossHit;
        close();
        noteOpened(h, ws);
        if (h.url) {
          if (standalone) dispatchPalettePayload({ kind: "openUrl", url: h.url, appId: h.appId });
          else openUrl(h.url, h.appId);
        }
        return;
      }
      case "note": case "file": case "folder": case "task": case "recipe": case "bot": {
        const h = item.data as CrossHit;
        const t = hitTarget(h, installed);
        close();
        if (t) {
          noteOpened(h, ws);
          if (standalone) dispatchPalettePayload({ kind: "view", appId: t.appId, params: t.params });
          else { openView({ appId: t.appId, params: t.params }); focusFrontView(); }
        }
        return;
      }
      case "verb": {
        const d = item.data as { action: ActionInfo; input: Record<string, unknown>; /** What it did, in words. */ what?: string };
        const made = quickOf(item);
        if (made?.ask) { changeQuick(item); return; }
        const kept = cityOfferOf(item);
        const quickSaid = kept ? cityMade(kept) : made ? { made: made.made, kind: made.quick.kind, appId: d.action.appId } : linkMade(ofLink);
        // A quick verb's action that sends data out or deletes asks once first, as its own row would (SRC-06).
        if (!opts.asked && isRisky(d.action)) {
          setAsk({ itemId: item.id, sentence: riskSentence(d.action), label: made?.label ?? `Run ${d.action.title}`, danger: d.action.sideEffect === "destructive", go: () => run(item, { ...opts, asked: true }) });
          return;
        }
        const input = made ? quickInput(made, Date.now()) : d.input;
        const pick = { kind: "action", actionId: d.action.id, title: d.action.title, input, ...(opts.asked ? { asked: true } : {}), ...(quickSaid ? { quick: quickSaid } : {}), ...(d.what ? { what: d.what } : {}) };
        if (tooLong(pick)) return;
        close();
        if (standalone) dispatchPalettePayload(pick);
        else void runAction(d.action, input, { ...(opts.asked ? { asked: true } : {}), viaBar: true, ...(quickSaid ? { made: quickSaid } : {}), ...(d.what ? { what: d.what } : {}) });
        return;
      }
    }
  };

  // A key bound to a row (`row:<id>`, state/shortcuts.ts): the row leads and is selected, and one render later, when the form
  // beside it holds its own values, it is pressed as Return would press it. Hidden rows too. Nothing runs while Mini is locked.
  const press = standalone ? null : palettePress.value;
  const [pressAt, setPressAt] = useState<string | null>(null);
  useEffect(() => {
    if (!press) { setPressAt(null); return; }
    if (q) setQ("");
    if (scope !== "all") setScope("all");
    if (only) placeFilter.reset();
    if (inFront) { setPlaces([]); setRowActions(null); }
    const i = flat.findIndex((x) => x.id === press);
    if (i >= 0 && i !== sel) setSel(i);
    setPressAt(cur?.id === press ? press : null);
  }, [press, cur?.id, flat]);
  useEffect(() => {
    if (!press || pressAt !== press || cur?.id !== press) return;
    palettePress.value = null;
    if (!showsLock(protection.peek())) run(cur, { fromList: true });
  }, [press, pressAt]);
  // Its app is off or gone, or its command cannot run here: say so, and leave the launcher open.
  useEffect(() => {
    if (!press) return;
    const t = setTimeout(() => { palettePress.value = null; toast("That row is not in the command bar right now.", { icon: "warn" }); }, PRESS_WAIT_MS);
    return () => clearTimeout(t);
  }, [press]);

  /** Put the bar on pane `id` (Tab): that pane takes the focus, as a click on it would, so its commands lead and the
   *  shell's pane commands act on it. Nothing else changes. False when there is nowhere to go. */
  const moveBar = (id: string | null): boolean => {
    const to = id ? layout.peek().items.find((i) => i.id === id) : undefined;
    if (!to) return false;
    if (wholeWindow) barWholeWindow.value = false;
    if (to.id !== pane?.id) { focusView(to.id); tabbed.current = true; }
    setSel(0);
    setConfirm(null);
    setSaid(`The bar is now on ${itemTitle(to).app}.`);
    return true;
  };

  // Half-remembered: Forget on a typed "Layouts I had" or "Things I had" row, only on the person's press (the detail's
  // Forget, or Shift+Delete). Nothing is restored or opened; Undo puts it back while this palette stays open.
  const forgetRecallRow = (it: PaletteItem) => {
    const t = recallRowForget(it);
    if (!t) return;
    const f = forgetFromPalette(t, standalone);
    setRecallRev((n) => n + 1);
    const text = f ? f.line : alreadyGoneLine(t);
    setRecallLine(f ? { text, forgot: f } : { text });
    setSaid(text);
    input.current?.focus();
  };
  // Half-remembered: Not it on a typed "Layouts I had" row (the detail's Not it, or Delete at the end of the field): hidden
  // for this search and ranked lower next time (frame/recallPaletteNotIt.tsx). On a typed "Things I had" row: hidden for
  // this search only. Nothing is restored or opened.
  const notItRecallRow = (it: PaletteItem) => {
    const t = recallRowNotIt(it);
    const thing = t ? null : recallThingRowNotIt(it);
    const done = t ? notItFromPalette(t, q) : thing ? thingNotItFromPalette(thing, q) : null;
    if (!done) return;
    setRecallRev((n) => n + 1);
    setRecallLine({ text: done.line, change: done.change });
    setSaid(done.line);
    input.current?.focus();
  };
  // Half-remembered: Take back on a typed row said Not it in an earlier search (state/recallTakeBack.ts): its mark comes off
  // this device and the row ranks as before. Nothing is restored or opened.
  const takeBackRecallRow = (it: PaletteItem) => {
    const t = recallRowNotIt(it);
    const thing = t ? null : recallThingRowNotIt(it);
    const done = t ? takeBackFromPalette(t) : thing ? takeBackThingFromPalette(thing) : null;
    if (!done) return;
    setRecallRev((n) => n + 1);
    setRecallLine({ text: done.line, change: done.change });
    setSaid(done.line);
    input.current?.focus();
  };
  // Undo on that Not it (the row shows again, its mark as it was) or that Take back (the mark is back), on the person's press.
  const undoRecallNotIt = () => {
    const c = recallLine?.change;
    if (!c) return;
    const text = undoNotItFromPalette(c, standalone);
    setRecallRev((n) => n + 1);
    setRecallLine({ text });
    setSaid(text);
    input.current?.focus();
  };
  const undoRecallForget = () => {
    const f = recallLine?.forgot;
    if (!f) return;
    const text = undoPaletteForget(f, standalone);
    setRecallRev((n) => n + 1);
    setRecallLine({ text });
    setSaid(text);
    input.current?.focus();
  };

  const onKey = (e: KeyboardEvent) => {
    // Let the input method use Enter, Tab, the arrows and the page keys to choose text, not a palette result.
    if (e.target === input.current && composing(e)) return;
    // ⌥C copies the selected row's call line (the `code` is read, since ⌥C types "ç" on a Mac keyboard); with the calls
    // shown, so does the copy key while nothing is selected in the field.
    const field = e.currentTarget as HTMLInputElement | null;
    const fieldSel = !!field && field.selectionStart !== field.selectionEnd;
    if (mention.key(e, field, cur)) return;
    if (picks.key(e, field) || (picks.on && group.key(e))) return;
    if (callOn && isCopyCallKey(e, plat, showCalls && cur?.kind === "action", fieldSel)) { e.preventDefault(); if (!locked) copyCall(cur); return; }
    // SRC-15: ⌘⇧P (Ctrl+Shift+P elsewhere) pins or unpins the selected row; the menu key or Shift+F10 opens its menu.
    if (pinsOn && isPinnable(cur) && cur && isPinKey(e, modPressed(e))) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) flipPin(cur); return; }
    if (pinsOn && isPinnable(cur) && cur && isRowMenuKey(e)) {
      e.preventDefault(); e.stopPropagation();
      const r = document.getElementById(optionId(cur.id))?.getBoundingClientRect();
      setRowMenu({ item: cur, x: r ? r.left + 40 : 0, y: r ? r.bottom : 0 });
      return;
    }
    if (scrollPeek(e)) return;
    // A found thing's own keys (⌘⇧C copies, ⌘⇧D is done), as its Actions menu shows them.
    const own = locked ? undefined : hits.byKey(foundOf(cur), e);
    if (own) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) own.run(); return; }
    const ofThing = locked ? undefined : thing.byKey(cur, e);
    if (ofThing) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) ofThing.run(); return; }
    if (!locked && settings.key(cur, e)) { e.preventDefault(); e.stopPropagation(); return; }
    // Reel: ⌥↑ / ⌥↓ roll where to look.
    if (!reelOn && (keyIs("Alt+ArrowUp", e) || keyIs("Alt+ArrowDown", e)) && foundPlaces.step(e.key === "ArrowUp" ? -1 : 1)) { e.preventDefault(); return; }
    if (kept.key(e)) return;
    if (reelOn && e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); roll(e.key === "ArrowUp" ? -1 : 1); return; }
    // ⌘1 to ⌘9 (lab on) pick a row; kept from the window's ⌘1 to ⌘3, which set the number of panes.
    const pick = barOn ? digitPick(e, modPressed(e)) : null;
    if (pick !== null) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) runAt(pick); return; }
    // ⌘Z (Ctrl+Z elsewhere) with nothing typed (lab on) picks the bar's one undo; with text typed it edits the field as ever.
    if (barOn && !q && isUndoKey(e, modPressed(e))) {
      const row = flat.find((x) => x.id.startsWith(UNDO_PREFIX));
      if (row) { e.preventDefault(); e.stopPropagation(); runUndo(row); return; }
    }
    if (walk.key(e, field, cur)) return;
    // Backspace before the first letter takes the place off: Mini looks everywhere for what is still typed.
    if (placeFilter.place && e.key === "Backspace" && !fieldSel && !field?.selectionStart) { e.preventDefault(); placeFilter.off(q); return; }
    // Backspace in an empty field takes the selected text off.
    if (barOn && seedSel && e.key === "Backspace" && !q) { e.preventDefault(); setSeedSel(null); setSaid("Removed the selected text."); return; }
    // Tab with nothing typed (lab on) moves the bar to the next pane, Shift+Tab to the one before; once something is typed
    // Tab edits the selected row's fields as before.
    if (e.key === "Tab" && !q && !e.metaKey && !e.ctrlKey && !e.altKey && tabTo && moveBar(e.shiftKey ? tabTo.prev : tabTo.next)) {
      // The dialog's focus trap sees Tab first (capture) and may already have wrapped focus to its far end: keep it here.
      e.preventDefault(); input.current?.focus(); return;
    }
    // Half-remembered (labs.recall): Shift+Delete on a "Layouts I had" or "Things I had" row forgets it on this device.
    if (cur && isRecallForgetKey(e) && recallRowForget(cur)) { e.preventDefault(); e.stopPropagation(); forgetRecallRow(cur); return; }
    // Delete at the end of the field (where it would edit nothing) on a "Layouts I had" row says Not it.
    if (cur && isRecallNotItKey(e, field) && (recallRowNotIt(cur) || recallThingRowNotIt(cur))) { e.preventDefault(); e.stopPropagation(); notItRecallRow(cur); return; }
    if (keyIs("Mod+K", e)) { e.preventDefault(); e.stopPropagation(); openRowActions(); return; }
    if (here.items[0] && keyIs(ANSWER_KEY, e)) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) answerHere(here.items[0]); return; }
    if (keyIs(SEND_TO_KEY, e)) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) sendTo(cur)?.run(); return; }
    const jump = listJump(e, { at: Math.max(0, Math.min(sel, flat.length - 1)), count: flat.length, starts: groupStarts(groups.map((g) => g.items.length)), list: listRef.current });
    if (jump !== null) { e.preventDefault(); e.stopPropagation(); setSel(jump); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.max(0, Math.min(flat.length - 1, s + 1))); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      askTyped();
    }
    // Half-remembered (labs.recall): Shift+Return on a "Things I had" row opens the thing here, in the focused pane's place.
    else if (e.key === "Enter" && e.shiftKey && cur && isRecallThingRow(cur)) {
      e.preventDefault();
      const command = recallHereCommand((cur.data as { command: string }).command);
      close();
      if (standalone) dispatchPalettePayload({ kind: "command", command });
      else runCommand(command);
    }
    else if (e.key === "Enter") { e.preventDefault(); run(cur, { fromList: true }); }
    else if (e.key === "Tab" && !e.shiftKey && cur && quickOf(cur)) { e.preventDefault(); changeQuick(cur); }
    else if (e.key === "Tab" && !e.shiftKey && linkCur && linkCur.do !== "say") { e.preventDefault(); linkDetails(cur); }
    else if (e.key === "Tab" && !e.shiftKey && fields.length) { e.preventDefault(); focusField(firstField.current); }
    else if (e.key === "Tab" && !e.shiftKey && canNarrow(cur)) { e.preventDefault(); setClue(true); }
  };

  const quickCur = quickOf(cur), linkCur = linkOf(cur);
  const dayCur = glanceOf(cur), whenCur = byTimeOf(cur), teamCur = byTeamOf(cur);
  const settingCur = settingOf(cur);
  const exampleCur = exampleOf(cur), keptCur = keptOf(cur), pastCur = pastOf(cur);
  const reminderVerb = reminders.verb(cur, reminderDeps);
  const footVerb = mention.verb(cur) ?? sortVerb(cur) ?? lines.verb(cur) ?? (exampleCur ? (exampleCur.id === LEAD_ID ? "show it" : "try it") : quickCur ? quickVerb(quickCur) : linkCur ? linkVerb(linkCur) : reminderVerb ? reminderVerb : dayCur ? glanceVerb(dayCur) : whenCur ? byTimeVerb(whenCur) : teamCur ? byTeamVerb(teamCur) : settingCur ? settings.verb(cur) ?? "open" : isAnswerRow(cur) ? "answer" : isFoundApp(cur) ? "open" : needs.verb(cur) ?? kept.verb(cur) ?? instant.verb(cur) ?? people.verb(cur) ?? elsewhere.verb(cur) ?? thing.verb(cur) ?? nowNewVerb(cur) ?? inProjectVerb(cur) ?? textVerb(cur, tools, whereTextGoes()) ??
    (
    (cur?.id.startsWith("snippet:") || cur?.id.startsWith("symbol:")) && whereTextGoes() ? "put it in"
    : answerOfItem(cur) || cur?.kind === "calc" || cur?.kind === "clipboard" || cur?.id.startsWith("snippet:") || cur?.id.startsWith("symbol:")
      ? "copy"
      : cityOfferOf(cur)
        ? "keep it"
      : undoOfItem(cur) || changeOf(cur)
        ? "undo"
      : cur?.id === PASTED_MISS_ID || cur?.id === LINK_MISS_ID
        ? "do nothing"
        : isPastedRow(cur?.id)
          ? "check, then confirm"
          : cur?.kind === "tiling"
        ? "apply"
        : cur?.kind === "sysapp"
          ? "launch"
          : cur && (OPEN_KINDS.has(cur.kind) || cur.kind === "app" || cur.kind === "setting" || (cur.kind === "view" && /^(view|page):/.test(cur.id)))
            ? "open"
            : "run"));

  const mainLabel = () => footVerb[0].toUpperCase() + footVerb.slice(1);

  // The foot's hints beside Return, Actions and Esc: only what the selected row or the moment can use, the closest first, and
  // never more than two. Every one of these keys works whether or not it is named.
  const rowCalls = callOn && !locked && (callsPinned || cur?.kind === "action");
  const pickTip = barOn && flat.length > 1 && <span class="pal-tip"><Kbd>{`${formatShortcut("Mod+1")}–9`}</Kbd> pick</span>;
  const tips = [
    modHeld && pickTip,
    barOn && !q && flat.some((x) => x.id.startsWith(UNDO_PREFIX)) && <span class="pal-tip"><Kbd>{formatShortcut("Mod+Z")}</Kbd> undo</span>,
    rowCalls && showCalls && <span class="pal-tip"><Kbd>{formatShortcut(copyCallKey(plat))}</Kbd> copy call</span>,
    rowCalls && !showCalls && holdOn && <span class="pal-tip"><Kbd>⌥</Kbd> hold for calls</span>,
    rowCalls && (
      <button type="button" class="pal-call-toggle" tabIndex={-1} aria-pressed={callsPinned} aria-keyshortcuts={ariaShowCalls(plat)}
        onMouseDown={(e) => e.preventDefault()} onClick={() => { if (!locked) toggleCalls(); input.current?.focus(); }}>
        <Kbd>{formatShortcut(SHOW_CALLS_KEY)}</Kbd> {callsPinned ? "hide calls" : "show calls"}
      </button>
    ),
    tabTo?.next && !q
      ? <span class="pal-tip"><Kbd>{formatShortcut("Tab")}</Kbd> {wholeWindow ? "onto the pane" : "next pane"}</span>
      : fields.length > 0 && <span class="pal-tip"><Kbd>{formatShortcut("Tab")}</Kbd> {fields.length === 1 ? "fill it in" : "fill in details"}</span>,
    walk.into(cur) && <span class="pal-tip"><Kbd>{formatShortcut("Tab")}</Kbd> look inside</span>,
    quickCur && !quickCur.ask && <span class="pal-tip"><Kbd>{formatShortcut("Tab")}</Kbd> change it first</span>,
    linkCur && linkCur.do !== "pick" && linkMore(linkCur) && <span class="pal-tip"><Kbd>{formatShortcut("Tab")}</Kbd> {linkMore(linkCur)}</span>,
    reelOn && <span class="pal-tip"><Kbd>{`${formatShortcut("Alt+Up")}↓`}</Kbd> where to look</span>,
    agent && q.trim() && cur?.kind !== "agent" && <span class="pal-tip"><Kbd>{formatShortcut("Mod+Enter")}</Kbd> ask the agent</span>,
    picks.canPick(cur) && <span class="pal-tip"><Kbd>{formatShortcut("Shift+Down")}</Kbd> pick several</span>,
    !modHeld && pickTip,
    !q && !placeFilter.known && placeFilter.places[0] && <span class="pal-tip">Type “in {placeFilter.places[0].word}” to look only there</span>,
  ].filter(Boolean).slice(0, FOOT_TIPS);
  const escWord = mention.offering ? "close this list" : picks.on && !confirm && !ask ? "let go of what is picked" : placeFilter.place && !confirm && !ask ? "search everywhere" : barOn && (confirm || q) ? (confirm ? "back" : "clear") : "close";
  // Where the selected row is from: the scope that is on, or the heading it stands under (which may have scrolled away).
  const footName = scopedOn ? wsName || "This workspace" : scope !== "all" ? SCOPES.find((s) => s.value === scope)?.label : groups.find((g) => g.items.some((i) => i.id === cur?.id))?.title;

  // A confirm step is up for this row: where the detail is hidden (a narrow window, the floating palette), it comes up anyway
  // (palette/bar.css), since its press is the only way the row runs.
  const asking = !!cur && (confirm?.itemId === cur.id || ask?.itemId === cur.id);
  const headLine = cur && lineOverPeek(cur, actions, byTime.marks(cur) !== null);
  const detail = mentionDetail(cur, mention, { q, mark: cur && <ItemMark it={cur} size={34} radius={10} />, actions, locked, context: contexts.value?.active }) ?? (cur && (
    <div class={`pal-detail${asking ? " asking" : ""}`}>
      {cur.kind !== "calc" && !pastCur && (
      <div class="pal-detail-head">
        {symbolOf(cur) ? <span class="pal-symbol big" aria-hidden="true">{symbolOf(cur)}</span> : <ItemMark it={cur} size={34} radius={10} />}
        <div class="pal-detail-name">
          <div class="pal-detail-title">{cur.kind === "clipboard" ? clipName((cur.data as ClipboardEntry).text) : rowName(cur)}</div>
          {/* The row's second line, in full here: the list has room for one line of it. */}
          {/* A web page's own full address is under this, so its site is not said twice. */}
          {cur.sub && headLine && textRowOf(cur)?.from !== "typed" && !(WEB_KINDS.has(cur.kind) && (cur.data as CrossHit).url?.includes(cur.sub)) && (cur.kind === "app" ? <LongText key={cur.id} class="pal-detail-sub" text={cur.sub} /> : <div class={`muted pal-detail-sub${subIsCode(headLine) ? " mono" : ""}`}>{headLine}</div>)}
        </div>
      </div>)}
      {exampleCur && <ExampleDetail example={exampleCur} />}
      {keptCur && <KeptDetail key={cur.id} search={keptCur} kept={kept} mark={(it) => <ItemMark it={it} size={24} radius={7} />} onOpen={(it) => run(it)} onAll={() => run(cur)} />}
      {symbolOf(cur) && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{whereTextGoes() ? `Press ${enterWord()} to put it where you were typing.` : `Press ${enterWord()} to copy it.`} Its code is <span class="mono">{codePoint(symbolOf(cur) ?? "")}</span>.</div>}
      {cur.id.startsWith("snippet:") && <SnippetPreview text={(cur.data as { snippet: Snippet }).snippet.text} clipboard={latestClipboard(clipEntries)} inserts={!!whereTextGoes()} />}
      {(() => { const own = ownSnippet(cur); return own ? <div><Button size="sm" icon="trash" onClick={() => deleteSnippet(own)}>Delete snippet</Button></div> : null; })()}
      {cur.kind === "action" && (() => {
        const a = cur.data as ActionInfo;
        const source = actionSource(a.appId, apps.value);
        return (
          <>
            <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}><Pill kind={SIDE_KIND[a.sideEffect] ?? "neutral"}>{SIDE_LABEL[a.sideEffect] ?? a.sideEffect}</Pill>{a.appName && a.appName !== cur.sub && <Pill>{a.appName}</Pill>}{source && <Pill>{source}</Pill>}</div>
            {a.description && <LongText key={cur.id} text={a.description} />}
            {pastedCur && <PastedNote call={pastedCur} fields={fields} form={pastedForm} from={standalone ? null : openedFrom(q)} />}
            <form onSubmit={(e) => { e.preventDefault(); run(cur); }} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
              {(() => {
                const field = (f: Field) => (
                <FieldInput key={`${cur.id}:${f.key}`} f={f.description ? { ...f, description: plainWords(f.description) } : f} value={values[f.key] ?? ""} error={errors[f.key]} inputRef={f.key === firstKey ? (el) => { firstField.current = el; } : undefined}
                  onChange={(v) => {
                    setConfirm(null);
                    setTouchedFields((touched) => touched.has(f.key) ? touched : new Set([...touched, f.key]));
                    setValues((p) => ({ ...p, [f.key]: v }));
                    if (errors[f.key]) setErrors((p) => { const { [f.key]: _x, ...r } = p; return r; });
                  }} onEnter={() => run(cur)} />
                );
                const { shown, more } = foldFields(fields);
                const filled = (f: Field) => paneFilled.includes(f.key) || !!errors[f.key] || (!!wordsNow && (wordsNow.key === f.key || wordsNow.also?.key === f.key)) || (!!pastedCur && values[f.key] !== "" && values[f.key] !== false);
                return <>{shown.map(field)}{more.length > 0 && <MoreFields key={cur.id} open={more.some(filled)}>{more.map(field)}</MoreFields>}</>;
              })()}
              {!fields.length && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>There is nothing to fill in.</div>}
              {wordsSaid && <div class="muted" style={{ fontSize: "var(--fs-sm)" }} data-bar-words="shown">{wordsSaid}</div>}
              {paneFillSaid && <div class="muted" style={{ fontSize: "var(--fs-sm)" }} data-pane-fill="shown" role="status">{paneFillSaid}</div>}
              {confirm?.itemId === cur.id ? (
                <div ref={keepConfirmBox} class="pal-confirm" role="group" aria-label={`Confirm ${a.title}`} aria-describedby="pal-confirm-why" data-destructive={a.sideEffect === "destructive" ? "" : undefined}>
                  <div id="pal-confirm-why" class="pal-confirm-why"><Icon name={a.sideEffect === "destructive" ? "danger" : "warn"} size={14} />{confirmWhy(a, isPastedRow(confirm.itemId))} Run it?</div>
                  {pastedWhere && <div class="muted" style={{ fontSize: "var(--fs-sm)" }} data-testid="pal-pasted-control">{controlSentence(pastedWhere.match)} Mini points to it once the line has run.</div>}
                  {pastedWhere?.match.exact && <div id="pal-perform-why" class="muted" style={{ fontSize: "var(--fs-sm)" }} data-testid="pal-perform-why">Or let Mini's hand press it there so you see where it runs. Esc stops it before the press.</div>}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)" }}>
                    <Button kind={a.sideEffect === "destructive" ? "danger" : "primary"} size="sm" onClick={runConfirmed}>Run {a.title}</Button>
                    {pastedWhere?.match.exact && <Button size="sm" class="pal-perform" describedBy="pal-perform-why" onClick={performConfirmed}>Run it on the button</Button>}
                    <Button size="sm" class="pal-back" onClick={() => { setConfirm(null); input.current?.focus(); }}>Back</Button>
                  </div>
                </div>
              ) : (
              <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
                <Button type="submit" kind="primary" size="sm">Run</Button>
                <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{runsAsLine(a, { pasted: !!pastedCur, confirmRisky: true })}</span>
              </div>
              )}
            </form>
          </>
        );
      })()}
      {cur.kind === "app" && (() => {
        const app = appById.value.get((cur.data as { appId: string }).appId);
        const pinned = app ? isPinned(app.id) : false;
        return (
          <>
            {app && !standalone && <div><Button size="sm" icon="pin" onClick={() => togglePin(app)}>{pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}</Button></div>}
          </>
        );
      })()}
      {cur.kind === "clipboard" && (() => {
        const entry = cur.data as ClipboardEntry;
        const link = selectionUrl(entry.text);
        return (
          <>
            {entry.text.trim() && <div class={`mono-box${readsAsCode(entry.text) ? "" : " pal-clip-prose"}`}>{entry.text}</div>}
            <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
              <Button kind="primary" size="sm" icon="copy" onClick={() => run(cur)}>Copy to clipboard</Button>
              {link && <Button size="sm" icon="globe" onClick={() => { close(); if (standalone) dispatchPalettePayload({ kind: "openUrl", url: link }); else openUrl(link); }}>Open link</Button>}
              {/* The Clipboard tab has it above the list. */}
              {scope !== "clipboard" && <Button size="sm" icon="trash" onClick={() => clearClipboardHistory()}>Clear history</Button>}
            </div>
          </>
        );
      })()}
      {cur.kind === "tiling" && (() => {
        const { op } = cur.data as { op: TileOp };
        return (
          <>
            <TilePreview op={op} />
            <div><Button kind="primary" size="sm" onClick={() => run(cur)}>Move the window</Button></div>
          </>
        );
      })()}
      {cur.kind === "sysapp" && (() => {
        const sys = cur.data as SystemApp;
        return (
          <>
            {sys.bundleId && <Pill>{sys.bundleId}</Pill>}
            <div class="muted mono" style={{ fontSize: "var(--fs-meta)", wordBreak: "break-all" }}>{sys.path}</div>
            <div><Button kind="primary" size="sm" icon="play" onClick={() => run(cur)}>Open the app</Button></div>
          </>
        );
      })()}
      {cur.kind === "system" && ask?.itemId !== cur.id && <div><Button kind="primary" size="sm" onClick={() => run(cur)}>Run command</Button></div>}
      {ask?.itemId === cur.id && (
        <fieldset ref={keepConfirmBox} class="pal-confirm" aria-label={`Confirm ${ask.name ?? ask.label}`} aria-describedby="pal-ask-why" data-destructive={ask.danger ? "" : undefined}>
          <div id="pal-ask-why" class="pal-confirm-why"><Icon name={ask.danger ? "danger" : ask.question ? "refresh" : "warn"} size={14} />{ask.sentence}{ask.question ? "" : " Run it?"}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)" }}>
            <Button kind={ask.danger ? "danger" : "primary"} size="sm" onClick={() => { const go = ask.go; setAsk(null); go(); }}>{ask.label}</Button>
            <Button size="sm" class="pal-back" onClick={() => { setAsk(null); input.current?.focus(); }}>Back</Button>
          </div>
        </fieldset>
      )}
      {cur.id === PASTED_MISS_ID && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{pasted?.error ? "Nothing runs. Copy a single mini call line and paste it again." : "Nothing runs. Check the action's name, or add the app that offers it."}</div>}
      {isSkillRow(cur) && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{cur.data.run ? `Runs /${cur.data.skill.name} in the Agent now. Nothing else is sent.` : `Puts /${cur.data.skill.name} at the start of the Agent's message box, as typing / does. Nothing is sent until you press ${enterWord()} there.`}</div>}
      {cur.id === BROWSE_ROW_ID && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Opens the Agent's skills so you can try one.</div>}
      {isAnswerRow(cur) && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{answerSays(askedOf(cur))} <Kbd>{formatShortcut(ANSWER_KEY)}</Kbd> does this from any row.</div>}
      {cur.kind === "agent" && !isAnswerRow(cur) && !isSkillRow(cur) && cur.id !== BROWSE_ROW_ID && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{cur.id === "sel:ask" ? "Opens the agent beside your current view and hands it the selected text." : "Opens the agent beside your current view and hands it this text."}</div>}
      {cur.id === ADDRESS_ID && <div class="muted mono" style={{ fontSize: "var(--fs-meta)", wordBreak: "break-all" }}>{(cur.data as { url: string }).url}</div>}
      {cur.kind === "web" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{cur.id === SEL_OPEN_ID || cur.id === ADDRESS_ID ? `Opens this address in the Browser. Nothing opens until you press ${enterWord()}.` : cur.id.startsWith("sel:") ? `Opens a web search for the selected text in the Browser. Nothing is searched until you press ${enterWord()}.` : `Opens a web search for what you typed in the Browser. Nothing is searched until you press ${enterWord()}.`}</div>}
      {cur.id === SEL_FIND_ID && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Puts the selected text in the field and searches your tabs, notes, files and more for it, as if you had typed it. Nothing runs.</div>}
      {cur.kind === "calc" && calc && <InstantCard calc={calc} asked={askedAs(q, calc)} instant={instant} on={moreIdOf(cur)} />}
      {pastCur && <PastCard past={pastCur} instant={instant} />}
      {cur.kind === "quicklink" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{(cur.data as QuicklinkMatch).needsQuery && !(cur.data as QuicklinkMatch).query ? `Type a search after the name, then press ${enterWord()}.` : "Opens this link in the Browser. Edit quicklinks in Settings › General."}</div>}
      {WEB_KINDS.has(cur.kind) && <><div class="muted mono" style={{ fontSize: "var(--fs-meta)", wordBreak: "break-all" }}>{(cur.data as CrossHit).url}</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{cur.kind === "tab" ? "Goes to this open tab." : "Opens this page in the Browser."}</div></>}
      {opensWords(cur.kind) && !nextEventOf(cur) && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{opensWords(cur.kind)}</div>}
      {(() => { const d = teamOf(cur); return d ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{teamOpens(d)}</div> : null; })()}
      {cur.kind === "chat" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Opens this conversation in the agent.</div>}
      {cur.kind === "recent" && <><div class="muted mono" style={{ fontSize: "var(--fs-meta)", wordBreak: "break-all" }}>{(cur.data as CrossHit).ref}</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Brings this file to the front in the Editor.</div></>}
      {cur.kind === "note" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Opens this note in Notes.</div>}
      {cur.kind === "folder" && <div class="muted mono" style={{ fontSize: "var(--fs-meta)", wordBreak: "break-all" }}>{(cur.data as CrossHit).ref}/</div>}
      {cur.kind === "file" && (() => {
        const h = cur.data as CrossHit;
        return (
          <>
            <div class="muted mono" style={{ fontSize: "var(--fs-meta)", wordBreak: "break-all" }}>{h.ref}{h.line ? `:${h.line}` : ""}</div>
            <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{hitTarget(h, installed)?.appId === h.appId ? "Shows this file in Files." : "Opens this file in the Editor."}</div>
          </>
        );
      })()}
      {cur.kind === "task" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Opens this task on the board.</div>}
      {cur.kind === "recipe" && (() => {
        const h = cur.data as CrossHit;
        return (
          <>
            <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{h.facts?.runs ? "Opens this recipe. Running it starts its steps now." : "Opens this recipe. Run it from there: it asks you something first or hands part of the work to the agent."}</div>
            {h.facts?.runs && has(RECIPE_RUN) && <div><Button size="sm" icon="play" onClick={() => void runHit(RECIPE_RUN, () => ({ id: h.ref }))}>Run recipe</Button></div>}
          </>
        );
      })()}
      {cur.kind === "bot" && (() => {
        const h = cur.data as CrossHit;
        return (
          <>
            <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{h.blocked ? "This bot cannot run now. Open it to see why." : "Opens this bot in the agent. Run now starts it once."}</div>
            {has(BOT_TRIGGER) && !h.blocked && <div><Button size="sm" icon="play" onClick={() => void runHit(BOT_TRIGGER, (a) => botTriggerInput(a, h.ref ?? ""))}>Run now</Button></div>}
          </>
        );
      })()}
      {dayCur && <GlanceDetail data={dayCur} onRun={() => run(cur)} onJoin={() => { if (dayCur.glance === "sum" && dayCur.join) hits.join(dayCur.join); }} />}
      <NextDetail it={cur} verb={mainLabel()} onRun={() => run(cur)} />
      <NeedsDetail it={cur} verb={mainLabel()} onRun={() => run(cur)} />
      {personOf(cur) && <PersonDetail key={cur.id} item={cur} people={people} deps={peopleDeps} />}
      {quickCur && <QuickAddDetail row={quickCur} verb={mainLabel()} asking={ask?.itemId === cur.id} onRun={() => run(cur)} onChange={() => changeQuick(cur)} />}
      {settingCur && <SettingDetail data={settingCur} verb={mainLabel()} onRun={() => run(cur)} onOpen={() => settings.open(cur)} />}
      {(() => { const r = textRowOf(cur); return r ? <TextToolDetail key={cur.id} row={r} way={tools.way(cur, whereTextGoes())} verb={mainLabel()} onRun={() => run(cur)} onCopy={() => runTextTool(cur, tools, textRun, true)} onAnother={tools.another} /> : null; })()}
      {(() => { const w = standalone ? undefined : widgetOfCommand(rowCommand(cur) ?? undefined); return w ? <WidgetBeside key={cur.id} w={w} onClose={close} /> : null; })()}
      {cur === flat[0] && !asking && everything && !standalone && !sheet && !pasted && !lines.says && !widgetOfCommand(rowCommand(cur) ?? undefined) && <WidgetFound q={q} onClose={close} />}
      <ThingDetail it={cur} />
      {(() => { const s = sortOf(cur); return s ? <SortDetail item={s} find={(id) => actions.find((a) => a.id === id)} /> : null; })()}
      <InProjectDetail it={cur} />
      {linkCur && <><div class="muted mono" style={{ fontSize: "var(--fs-meta)", wordBreak: "break-all" }}>{linkCur.url}</div>{linkCur.do !== "say" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{linkCur.do === "watch" ? "Mini looks at the page for you and tells you when it is different. It asks once before it starts." : linkCur.do === "get" || linkCur.do === "want" ? "Mini reads the page for you and brings back only that. The page is not opened." : linkCur.do === "snooze" && linkCur.repeat ? "The page is not opened now. Close it when you are done, and it comes back next time." : `The page is not opened now. It comes back as a tab, and nothing happens until you press ${enterWord()}.`}</div>}</>}
      {cur.kind === "verb" && !quickCur && !linkCur && !sortOf(cur) && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{cur.id.startsWith("sel:") ? "Runs as you, with the selected text." : cityOfferOf(cur) ? "Its time then shows in the World clock widget, which you can add to the sidebar." : "Runs as you, with the text you typed."}</div>}
      {(() => {
        const ans = barOn ? answerOfItem(cur) : null;
        if (!ans) return null;
        // Ask again only while the app still lists the action, and only while it is still read-only.
        const now = actions.find((x) => x.appId === ans.appId && x.id === ans.action.id);
        const again = now && now.sideEffect === "none" ? ans.again : undefined;
        return (
          <div class="pal-answer">
            {ans.lines.length > 0 && <ul class="pal-answer-lines">{ans.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
            <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{ans.action.title} answered this in {ans.appName}. Kept in this window for 30 minutes at most and never saved.</div>
            <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
              <Button kind="primary" size="sm" icon="copy" onClick={() => run(cur)}>Copy the answer</Button>
              {now && again && <Button size="sm" icon="refresh" onClick={() => { if (!answerOfItem(cur)) return; close(); void runAction(now, again, { viaBar: true }); }}>Ask again</Button>}
              <Button size="sm" label={`Forget the answer from ${ans.action.title}`} onClick={() => { forgetBarAnswer(ans.id); setSaid("Forgot that answer."); input.current?.focus(); }}>Forget</Button>
            </div>
          </div>
        );
      })()}
      {(() => {
        const u = undoOfItem(cur);
        if (!u) return null;
        const a = u.action;
        const asking = confirm?.itemId === cur.id;
        return (
          <div class="pal-answer">
            <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
              {u.undo.line ?? a.title}, in {u.undo.appName}. Kept in this window only and never saved.
            </div>
            {undoShownLine && <div class="pal-app-preview-pane" data-undo-pane="shown">{undoShownLine}</div>}
            {asking ? (
              <fieldset ref={keepConfirmBox} class="pal-confirm" aria-label={`Confirm ${a.title}`} aria-describedby="pal-confirm-why" data-destructive={a.sideEffect === "destructive" ? "" : undefined}>
                <div id="pal-confirm-why" class="pal-confirm-why"><Icon name={a.sideEffect === "destructive" ? "danger" : "warn"} size={14} />{riskSentence(a)} Run it?</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)" }}>
                  <Button kind={a.sideEffect === "destructive" ? "danger" : "primary"} size="sm" onClick={runConfirmed}>Run {a.title}</Button>
                  <Button size="sm" class="pal-back" onClick={() => { setConfirm(null); input.current?.focus(); }}>Back</Button>
                </div>
              </fieldset>
            ) : (
              <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap", alignItems: "center" }}>
                <Button kind="primary" size="sm" icon="undo" onClick={() => runUndo(cur)}>Undo</Button>
                <Button size="sm" label={`Keep what ${u.undo.from} changed and forget this undo`} onClick={() => { forgetBarUndo(u.undo.id); forgetChange(u.undo.id); setSaid("Forgot that undo."); input.current?.focus(); }}>Forget</Button>
                <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{isRisky(a) ? "Runs as you, after you confirm." : "Runs as you."}</span>
              </div>
            )}
          </div>
        );
      })()}
      {pinsOn && isPinnable(cur) && (() => {
        const on = pinIds.includes(cur.id);
        const used = usedLine(usage.get(cur.id));
        return (
          <div class="pal-pin-line">
            {used && <span class="muted">{used}</span>}
            <Button size="sm" icon="pin" label={on ? `Unpin ${cur.title} from the top of the bar` : `Pin ${cur.title} to the top of the bar`}
              title={`${on ? "Unpin" : "Pin"} (${formatShortcut(PIN_KEY)}), or right-click the row`} onClick={() => flipPin(cur)}>
              {on ? "Unpin from the top" : "Pin to the top"}
            </Button>
          </div>
        );
      })()}
      {why.length > 0 && (
        <div class="pal-why" id="pal-why" data-testid="pal-why">
          <div class="lbl">Why it's here</div>
          <div class="muted">{why.join(" ")}</div>
        </div>
      )}
      {canNarrow(cur) && <RecallNarrowHint onNarrow={() => setClue(true)} thing={isRecallThingRow(cur)} workspace={scopedOn ? wsName || "this workspace" : undefined} />}
      {changeOf(cur) && <div><Button kind="primary" size="sm" icon="undo" onClick={() => run(cur)}>Undo</Button></div>}
      {(() => { const t = recallRowNotIt(cur); return t ? <RecallNotItButton target={t} onNotIt={() => notItRecallRow(cur)} onTakeBack={() => takeBackRecallRow(cur)} /> : null; })()}
      {(() => { const t = recallThingRowNotIt(cur); return t ? <RecallThingNotItButton target={t} onNotIt={() => notItRecallRow(cur)} onTakeBack={() => takeBackRecallRow(cur)} /> : null; })()}
      {(() => { const t = recallRowForget(cur); return t ? <RecallRowForgetButton target={t} onForget={() => forgetRecallRow(cur)} /> : null; })()}
      {preview && <div class="pal-preview-note muted" style={{ fontSize: "var(--fs-sm)" }}>Preview: {preview.label}. Nothing changes until you press {enterWord()}.</div>}
      {appPreview && !linkCur && (
        <div class="pal-app-preview" data-action={appPreview.actionId}>
          <div class="lbl">Preview</div>
          <div class="pal-app-preview-text"><PreviewText p={appPreview} /></div>
          {paneShownLine && <div class="pal-app-preview-pane">{paneShownLine}</div>}
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Written by {appPreview.appName}, filled in by Mini from what you typed. Nothing runs until you press {enterWord()}.</div>
        </div>
      )}
      {showCalls && cur.kind === "action" && <div class="pal-call-detail"><div class="lbl">Run it from a terminal</div><div class="mono-box">{callOf(cur)}</div></div>}
      <Peek key={cur.id} item={foundOf(cur)} query={lines.phrase ?? byTime.marks(cur) ?? q} actions={actions} locked={locked} context={contexts.value?.active} />
    </div>
  ));

  const anchor = wholeWindow ? "this window" : paneApp;
  // The words for an empty or missed search. They show beside the listbox (a listbox holds only options) and the one
  // polite region at the foot reads the same sentence, so nothing is announced twice.
  // Until the apps have answered for these words, nothing is said to be missing.
  const looking = !locked && actions.length > 0 && source !== "themes" && q.trim().length >= CROSS_MIN_CHARS && (cross.q !== q.trim() || cross.place !== only?.word || (!!only?.things && !things.answered));
  const noMatchText = walk.says || mention.on ? null : only ? (placeMiss && !cross.failed.length ? placeSays(only, lines.phrase ?? q, false) : null) : lines.says ? (flat.length ? lines.says : null) : "noMatch" in ranked && ranked.noMatch && !alias && !exampleOf(flat[0]) && !isLinkRow(flat[0]) && !isFoundApp(flat[0]) ? (looking ? `Looking for “${quoted(q)}” in your apps…` : `Nothing in Mini matches “${quoted(q)}”.`) : null;
  // Nothing of Mini's for these words, only what is offered for any: one example to try instead.
  const tryThis = sheetOn && !lines.says && !mention.on && !sheet && !looking && !isLinkRow(flat[0]) && flat.every((i) => LAST_RESORT.has(i.kind) && !quickOf(i) && !sortOf(i) && !isSkillRow(i)) ? fittingExample(q, examples) : null;
  const scopeName = scope === "all" ? "" : SCOPES.find((s) => s.value === scope)?.label ?? "";
  const emptyText = walk.waiting ? "Looking in that folder…" : only ? placeSays(only, lines.phrase ?? q, looking || lines.looking)
    : scopedOn
    ? (q.trim().length >= CROSS_MIN_CHARS && cross.q !== q.trim() ? `Searching ${wsName || "this workspace"}…` : scopedEmpty(q, CROSS_MIN_CHARS, wsName))
    : lines.says ? lines.says
    : q.trim() ? `Nothing${scopeName ? ` in ${scopeName}` : ""} matches “${quoted(q)}”.`
    : scope === "clipboard" && !locked ? (clipOff ? "Clipboard history is off." : "Nothing copied yet. Text you copy will show here.")
    : "Nothing to show yet.";
  /** Nothing here: only the row that looks in other workspaces, or what it found, may stand under these words. */
  const bare = flat.every(isElsewhere);
  // Said once the typing stops: a new count for every letter would talk over the letters.
  const foundSaid = useSettledText(`${sheet ? `${SHEET_LINE} ` : instead ? `${insteadWords(instead)}. ` : ""}${calc ? `${calc.display}. ` : ""}${noMatchText && !looking ? `${noMatchText} ` : ""}${!bare ? `${flat.length} result${flat.length === 1 ? "" : "s"}` : emptyText}${tryThis ? ` Try “${tryThis.text}”, or type ? to see more.` : ""}`);

  useHeldHeight(root, (looking || q.trim().length === 1) && (!!place || innerWidth <= 760));

  return (
    <>
      {!standalone && <div ref={scrim} class={`pal-scrim${anchoredTo ? " lens" : ""}`} aria-hidden="true" onClick={close}>
        {dims.map((b) => <div key={b.id} class="pal-dim" data-dim-pane={b.id} style={{ left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` }} />)}
        {preview && (
          <div key={`${cur?.id}`} class="pal-ghost-layer" data-preview={preview.command}>
            {preview.boxes.map((b, i) => (
              <div key={i} class={`pal-ghost ${b.tone}`} style={{ left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` }}>
                {i === preview.boxes.findIndex((x) => x.tone === "to") && <span class="pal-ghost-cap">Preview · {formatShortcut("Enter")} commit · esc cancel</span>}
              </div>
            ))}
          </div>
        )}
        {ghostLine && appPreview && !paneShown && (
          <div key={`${cur?.id}`} class="pal-ghost-line" data-preview-action={appPreview.actionId} style={{ left: `${ghostLine.left}px`, top: `${ghostLine.top}px`, width: `${ghostLine.width}px` }}>
            <span class="pal-ghost-line-cap">Preview · {formatShortcut("Enter")} run · esc cancel</span>
            <span class="pal-ghost-line-text"><PreviewText p={appPreview} /></span>
          </div>
        )}
      </div>}
      <div ref={root} class={`palette${standalone ? " standalone" : ""}${place ? " anchored" : ""}`} role="dialog" aria-modal="true" aria-label={place || wholeWindow ? `Command bar for ${anchor}` : "Command bar"}
        data-bar-pane={place ? anchoredTo ?? undefined : undefined}
        style={place ? { left: `${place.centre}px`, width: `${place.width}px`, "--pal-top": `${place.top}px` } : undefined}>
        {place && <span class="pal-bar-tail" aria-hidden="true" style={{ left: `${place.tail}px` }} />}
        <LayersContext.Provider value={layers}>{late && <late.Places places={stepped} host={host} push={push} pop={pop} />}</LayersContext.Provider>
        <div class="pal-root" hidden={stepped.length > 0} onKeyDownCapture={(e) => { if (heldOn(e)) { e.preventDefault(); e.stopPropagation(); } }} onKeyDown={(e) => {
          // From the detail's fields too: ⌘K is the row's actions here, not the key that closes the launcher.
          if (keyIs("Mod+K", e)) { e.preventDefault(); e.stopPropagation(); openRowActions(); }
        }}>
        <div class="pal-head">
          <Icon name="search" size={18} color="var(--muted)" />
          {anchor && <span class="pal-anchor" title={wholeWindow ? "Acts on the whole window" : `Acts on the focused pane: ${anchor}`}>{wholeWindow && <span class="pal-anchor-ico" aria-hidden="true"><Icon name="window" size={12} /></span>}{place && pane && <span class="pal-anchor-ico" aria-hidden="true">{pane.appId === CORE ? <Icon name={itemTitle(pane).icon} size={12} /> : <AppIcon src={api.iconUrl(pane.appId)} size={13} fallback={itemTitle(pane).icon} />}</span>}in {anchor}</span>}
          {reelOn && <ReelWord stops={stops} source={source} dir={rollDir} onRoll={roll} />}
          {seedSel && (
            <span class="pal-seed" id="pal-seed" title={seedSel.text}>
              <Icon name="doc" size={12} />
              <span class="pal-seed-text">Selected in {seedSel.from}: "{shortSelection(seedSel.text)}"</span>
              <button type="button" class="pal-seed-x" aria-label="Remove the selected text" title="Remove the selected text" onClick={() => { setSeedSel(null); setSaid("Removed the selected text."); input.current?.focus(); }}><Icon name="x" size={12} /></button>
            </span>
          )}
          {placeFilter.place && !foundPlaces.mine && <PlaceChip place={placeFilter.place} onOff={() => { placeFilter.off(q); input.current?.focus(); }} />}
          <input ref={input} dir="auto" value={q} onInput={(e) => placeFilter.typed((e.target as HTMLInputElement).value, (e as InputEvent).isComposing)} onKeyDown={onKey as any} onPaste={sort.paste} placeholder={scopedOn ? `Search ${wsName || "this workspace"}` : placeFilter.place ? `Search ${placeFilter.place.label}` : place ? placePlaceholder : placeholder} aria-label="Search, open or ask"
            role="combobox" aria-haspopup="listbox" aria-expanded={flat.length > 0} aria-controls="pal-list" aria-activedescendant={cur ? optionId(cur.id) : undefined} aria-autocomplete="list" aria-describedby={`${seedSel ? "pal-seed " : ""}${placeFilter.place && !foundPlaces.mine ? "pal-place " : ""}pal-hints-said`} autocomplete="off" spellcheck={false} />
          {/* Say it, see it (labs.sayit): speak the command instead; the bar shows what Mini understood before anything runs. */}
          {!standalone && !locked && labSayIt.value && voiceAvailable() && <IconButton icon="mic" label="Say a command" onClick={() => { close(); openSayIt(); }} />}
          {pillShown && reelStop && (
            <span class={`pal-reel-pill ${source === "themes" ? "trying" : phase}`} role="status">
              {phase === "searching" && source !== "themes" && <span class="pal-reel-spin" aria-hidden="true" />}
              {pillText}
            </span>
          )}
          {/* A tab picked with the pointer gives the field the keyboard back, so typing and the arrow keys go on; from the keyboard the tabs keep it. */}
          <div class="scopes" ref={scopesRef} data-few={fewScopes ? "" : undefined}>
            <Segmented items={SCOPES} value={scope} onChange={(v) => { paletteScoped.value = false; setScope(v); if (!scopesRef.current?.querySelector(":focus-visible")) input.current?.focus(); }} label="Scope" />
            {/* A press puts typing back in the field; from the keyboard it goes on to the tabs, where the arrows reach the rest. */}
            {fewScopes && <button type="button" class="pal-scopes-more" aria-expanded={false} aria-label="More places to search" onClick={(e) => { setAllScopes(true); (e.detail ? input.current : scopesRef.current?.querySelector<HTMLElement>('[aria-selected="true"]'))?.focus(); }}>More</button>}
          </div>
        </div>
        <FoundStrip found={foundPlaces} place={only} kept={kept.kept} keepKey={KEEP_KEY} onKeep={kept.toggle} back={() => input.current?.focus()} />
        <MentionStrip mention={mention} />
        {picks.on && <PicksStrip picks={picks} menu={group} back={() => input.current?.focus()} />}
        {scopedOn && (
          <div class="pal-extra-actions pal-scoped">
            <span class="pal-scoped-label" role="status"><Icon name="layers" size={12} /> {scopedLabel(wsName)}</span>
            <Button size="sm" onClick={() => { paletteScoped.value = false; setSel(0); input.current?.focus(); }}>Search everything</Button>
          </div>
        )}
        {locked && (
          <Banner layout="bleed" icon="lock" role="status" action={<Button size="sm" onClick={() => { close(); sendMenubarAction("open"); }}>Unlock Mini</Button>}>
            Mini is locked. Clipboard history and workspace data are hidden.
          </Banner>
        )}
        {scope === "clipboard" && !locked && clipOff && (
          <Banner layout="bleed" icon="copy" role="status" action={<Button size="sm" onClick={() => { void setKeepClipboard(true); }}>Turn on</Button>}>
            Clipboard history is off. Turn it on to keep your recent copies on this computer. Passwords, one-time codes and keys are never kept.
          </Banner>
        )}
        {scope === "clipboard" && !locked && !clipOff && (clipEntries.length > 0 || clipHeld > 0) && (
          <div class="pal-extra-actions">
            {clipEntries.length > 0 && <Button size="sm" icon="trash" onClick={() => clearClipboardHistory()}>Clear clipboard history</Button>}
            {clipHeld > 0 && <span class="muted pal-clip-held" role="status" style={{ fontSize: "var(--fs-sm)" }}><Icon name="lock" size={12} /> {heldLine(clipHeld)}</span>}
          </div>
        )}
        {scope === "snippets" && !editingSnippet && <div class="pal-extra-actions"><Button size="sm" icon="plus" onClick={() => setEditingSnippet(true)}>New snippet</Button></div>}
        {scope === "snippets" && editingSnippet && <form class="pal-snippet-editor" onSubmit={(e) => {
          e.preventDefault();
          if (!snippetTitle.trim() || !snippetText) return;
          const next = [...readSnippets(), { id: crypto.randomUUID(), title: snippetTitle.trim(), text: snippetText }];
          try { saveSnippets(next); setSnippets(next); setSaid(`Saved ${snippetTitle.trim()}.`); closeSnippetEditor(); }
          catch { toast("Mini could not save that snippet.", { icon: "warn" }); }
        }}>
          <input class="inp" ref={focusOnce} aria-label="Snippet name" placeholder="Name" value={snippetTitle} onInput={(e) => setSnippetTitle(e.currentTarget.value)} />
          <textarea class="inp" aria-label="Snippet text" placeholder="Text to use again" aria-describedby="pal-snippet-help" value={snippetText} onInput={(e) => setSnippetText(e.currentTarget.value)} />
          <div class="hint" id="pal-snippet-help">Mini fills in {"{date}"}, {"{time}"} and {"{clipboard}"} by itself. For any other word in brackets, like {"{name}"}, it asks you first.</div>
          <div class="pal-fill-actions">
            <Button size="sm" onClick={closeSnippetEditor}>Cancel</Button>
            <Button type="submit" size="sm" kind="primary" disabled={!snippetTitle.trim() || !snippetText}>Save snippet</Button>
          </div>
        </form>}
        {recallLine && !clue && (recallLine.change && recallOn
          ? <RecallNotItSaidLine text={recallLine.text} change={recallLine.change} onUndo={undoRecallNotIt} />
          : <RecallForgotLine text={recallLine.text} forgot={recallLine.forgot ?? null} onUndo={undoRecallForget} />)}
        {!clue && recallOn && !scopedOn && <RecallNotItOffer query={q} onOpen={() => setClue(true)} />}
        {!clue && recallOn && !scopedOn && <RecallThingNotItOffer query={q} onOpen={() => setClue(true)} />}
        <div class="pal-body">
          {rowActions && <LayersContext.Provider value={layers}><ActionsMenu key={rowActions.title} title={rowActions.title} find={rowActions.find} actions={rowActions.actions} onClose={() => setRowActions(null)} /></LayersContext.Provider>}
          {filling ? <SnippetFill key={filling.snippet.id} snippet={filling.snippet} fields={filling.fields} clipboard={latestClipboard(clipEntries) ?? ""}
            target={whereTextGoes() ? "insert" : "copy"} onBack={() => { setFilling(null); input.current?.focus(); }}
            onDone={(values) => finishSnippet(filling.snippet, values)} />
          : clue && late ? <late.RecallClue seed={q} workspace={scopedClue} hidden={recallHiddenHere.value.sigs} notItSaid={recallHiddenHere.value.query === q}
            hiddenThings={recallThingsHiddenHere.value.keys} thingNotItSaid={recallThingsHiddenHere.value.query === q} onBack={() => { setClue(false); input.current?.focus(); }} onPick={(id) => {
            close();
            // From the floating palette the main window restores it (its own undoable path and toast).
            if (standalone) dispatchPalettePayload({ kind: "command", command: `${RECALL_PREFIX}${id}` });
            else runCommand(`${RECALL_PREFIX}${id}`);
          }} /> : <>
          <div class="pal-results" style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 }}>
          {noMatchText && <div class="pal-empty pal-nomatch">{noMatchText}</div>}
          {tryThis && !bare && <TryHint example={tryThis} onPick={tryExample} />}
          {sheet && <div class="pal-notice pal-instead muted">{SHEET_LINE}</div>}
          {instead && !sheet && <div class="pal-notice pal-instead muted">{insteadWords(instead)}</div>}
          {bare && <div class={flat.length ? "pal-empty pal-nomatch" : "pal-empty"}><div class="pal-empty-text">{emptyText}</div>{tryThis && <TryHint example={tryThis} onPick={tryExample} />}<div class="pal-empty-acts">{q.trim() && scope !== "all" && !scopedOn && <Button size="sm" kind="primary" onClick={() => { setScope("all"); input.current?.focus(); }}>Search all of Mini</Button>}{agent && q && !scopedOn && !only ? <Button size="sm" onClick={() => { const text = q; if (tooLong({ kind: "agent", text })) return; close(); if (standalone) dispatchPalettePayload({ kind: "agent", text }); else askAgent(text); }}>Ask the agent instead</Button> : null}</div></div>}
          <div class="pal-list" id="pal-list" ref={listRef} role="listbox" aria-label="Results" aria-multiselectable={picks.on || undefined} onMouseDown={keepField}>
            {(() => {
              let runningIdx = 0;
              return groups.map((g) => (
              <div key={g.key ?? g.kind} role="group" aria-label={isScopeGroup(g) ? scopeGroupLabel(g) : g.key === RECALL_SCOPE_GROUP_KEY ? scopedRecallLabel(wsName, g.items.length) : isElsewhereGroup(g) ? `Pages in ${g.title}` : g.title} data-group={g.key}>
                {isScopeGroup(g)
                  ? <div class="pal-sec pal-sec-app" aria-hidden="true"><AppIcon src={api.iconUrl(g.appId)} size={13} fallback="layers" /><span>{g.title}</span><span class="pal-sec-count">{g.count}</span></div>
                  : g.key === RECALL_SCOPE_GROUP_KEY
                  ? <div class="pal-sec pal-sec-app" aria-hidden="true"><Icon name="history" size={13} /><span>{g.title}</span><span class="pal-sec-count">{g.items.length}</span></div>
                  : isElsewhereGroup(g)
                  ? <div class="pal-sec pal-sec-app" aria-hidden="true"><WorkspaceMosaic seed={g.workspace} /><span>{g.title}</span><span class="pal-sec-count">{g.items.length}</span></div>
                  : <div class="pal-sec" aria-hidden="true" hidden={!byTeam.asked && needsNoHeading(g, !!q.trim())}>{g.title}{!q && (() => { const m = opening.menu(g, groups); return m && <button type="button" class="pal-sec-more" tabIndex={-1} title={`Move, keep or hide “${g.title}”`} onMouseDown={(e) => e.preventDefault()} onClick={() => setRowActions({ title: g.title, actions: m })}><Icon name="more" size={14} /></button>; })()}</div>}
                {g.items.map((it) => {
                  const flatIdx = runningIdx++;
                  const selected = it.id === cur?.id;
                  const call = showCalls ? callOf(it) : null;
                  const rowKey = rowKeyHint(it, activeChordHints.value);
                  // The call line and the preview are the row's description (not its name), read after the title.
                  const descId = call || (selected && (preview || appPreview)) ? `${optionId(it.id)}-desc` : undefined;
                  // Reel on a stop: each find lands as a card under the name of the app it came from.
                  const themeRow = source === "themes" ? (it.data as { reelTheme?: ThemeRow } | undefined)?.reelTheme ?? null : null;
                  const card = reelFocus && it.kind !== "agent" && !themeRow ? (it.data as CrossHit) : null;
                  const swatch = themeRow ? themeSwatch(themeRow.id === null ? null : packById(themeRow.id), resolvedTheme.value === "dark" ? "dark" : "light") : null;
                  // The last thing on the row, so the words line up in a column whatever comes before them.
                  const adds = thingChanges(it), kindOnly = call || card || themeRow || adds ? null : kindWord(it, g.title, !!q.trim()), kind = kept.isNew(it) ? newWord(kindOnly) : kindOnly;
                  const row = (
                    <button type="button" key={it.id} id={optionId(it.id)} class={`pal-item${it.kind === "calc" ? " calc" : ""}${adds ? " adds" : ""}${call ? " with-call" : ""}${card || themeRow ? " pal-reel-card" : ""}${themeRow ? " pal-reel-theme" : ""}`}
                      style={card || themeRow ? { "--reel-delay": reelDelay(flatIdx) } : undefined} role="option" aria-selected={picks.on ? picks.has(it) : selected} data-current={picks.on && selected ? "" : undefined} aria-setsize={flat.length} aria-posinset={flatIdx + 1} tabIndex={-1}
                      aria-describedby={descId}
                      onMouseMove={(ev) => { if (flatIdx !== sel && !pointerRests(ev)) setSel(flatIdx); }}
                      onContextMenu={pinsOn && isPinnable(it) ? (ev) => {
                        // The menu gives focus back to the field when it closes, so the keys go on working there.
                        ev.preventDefault(); setSel(flatIdx); input.current?.focus();
                        setRowMenu({ item: it, x: ev.clientX, y: ev.clientY });
                      } : undefined}
                      onClick={(ev) => { if (picks.click(ev, it, flatIdx)) { input.current?.focus(); return; } setSel(flatIdx); if (it.kind === "action") { const fs = schemaToFields((it.data as ActionInfo).input); if (fs.length) { setTimeout(() => focusField(firstField.current), 0); return; } } run(it); }}>
                      {themeRow
                        ? <span class={`pal-reel-swatch${swatch ? "" : " mini"}`} aria-hidden="true">{(swatch ?? []).map((c, i) => <i key={i} style={{ background: c }} />)}</span>
                        : picks.has(it) ? <PickMark /> : symbolOf(it) ? <span class="pal-symbol" aria-hidden="true">{symbolOf(it)}</span> : lineOf(it) ? <LineMark it={it} /> : isElsewhere(it) ? <ItemMark it={it} size={24} radius={7} /> : <ItemMark it={it} size={24} radius={7} lead />}
                      <span class="tl">{themeRow && <span class="pal-reel-owner">{themeRow.inUse ? `${themeRow.owner} · In use` : themeRow.owner}</span>}{card && <span class="pal-reel-owner"><AppIcon src={api.iconUrl(card.appId)} size={11} fallback={CROSS_ICON[card.kind]} />{reelOwner(card, actions)}</span>}<span class="a" title={longTip(rowName(it))}>{lineOf(it) ? <LineText it={it} /> : rowName(it)}</span>{it.sub && it.sub !== g.title && <span class={subIsCode(it.sub) ? "b code" : "b"} title={longTip(it.sub, 40)}>{it.sub}</span>}{inProjects.mark(it)}
                        {call && <span class="pal-call" id={descId} aria-hidden="true">{call}</span>}
                        {!call && descId && preview && <span class="sr-only" id={descId}>Preview: {preview.label}. Nothing changes until you press {enterWord()}.</span>}
                        {!call && descId && !preview && appPreview && <span class="sr-only" id={descId}>Preview: {appPreview.filled.text}.{paneShownLine ? ` ${paneShownLine}` : ""} Nothing runs until you press {enterWord()}.</span>}
                      </span>
                      {(() => { const word = locked ? undefined : wordOfRow(it, custom.aliases, mine, ws); return word && <span class="lp-alias" title={OWN_WORD_TITLE}>{word}</span>; })()}
                      {barOn && modHeld && !call && flatIdx < 9 ? <Kbd>{formatShortcut(`Mod+${flatIdx + 1}`)}</Kbd> : selected && !call && !picks.on ? <Kbd silent>{formatShortcut("Enter")}</Kbd> : !call && rowKey && <Kbd>{rowKey}</Kbd>}
                      {kind && <span class="pal-kind">{kind}</span>}
                    </button>
                  );
                  if (!call) return row;
                  return (
                    <div key={it.id} class="pal-call-row">
                      {row}
                      <Button size="sm" icon="copy" class="pal-call-copy" tabIndex={-1} label={`Copy the call line for ${it.title}`} onClick={() => { setSel(flatIdx); copyCall(it); }}>Copy</Button>
                    </div>
                  );
                })}
              </div>
              ));
            })()}
          </div>
          {elsewhere.missed && <div class="pal-notice muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-15) var(--sp-3)" }}>{elsewhere.missed}</div>}
          {notice && <div class="pal-notice muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-15) var(--sp-3)" }}>{notice}</div>}
          </div>
          {detail}
          {rowMenu && (() => {
            const m = rowMenu;
            const on = pinIds.includes(m.item.id);
            return (
              <Popover x={m.x} y={m.y} width={280} label={`${m.item.title} options`} onClose={() => setRowMenu(null)}>
                <MenuItem icon="pin" shortcut={formatShortcut(PIN_KEY)} onClick={() => { setRowMenu(null); flipPin(m.item); }}>{pinMenuLabel(m.item.title, on)}</MenuItem>
              </Popover>
            );
          })()}
          </>}
        </div>
        {leftOut && (
          <div class="pal-left-out" role="note">
            <Icon name="info" size={13} />
            <span>{leftOut}</span>
          </div>
        )}
        {/* The keys below are drawn as signs (↑↓ ↵ ⇥), which are read out as signs or not at all: the field is described by words. */}
        <span class="sr-only" id="pal-hints-said">{refusedLong ? `${TOO_LONG} ` : ""}Up and Down move, {enterWord()} is {picks.on ? `${group.word}, for the ${picks.held.length} picked` : footVerb}{agent ? `, ${spokenKeys(formatShortcut("Mod+Enter")) ?? formatShortcut("Mod+Enter")} asks the agent instead` : ""}{foundPlaces.list.length ? `, ${spokenKeys(formatShortcut("Alt+Down")) ?? formatShortcut("Alt+Down")} shows one place at a time` : ""}, Escape is {escWord}.</span>
        <div class="pal-foot" id="pal-hints" data-place={placeFilter.place ? "" : undefined} data-incomplete={incomplete ? "" : undefined}>
          {/* A note takes the name's place, which gives way to it: the hints beside it do not move. */}
          {refusedLong ? (
            <div class="pal-foot-note">
              <Icon name="warn" size={13} />
              <span class="pal-foot-text">{TOO_LONG}</span>
            </div>
          ) : incomplete ? (
            <div class="pal-foot-note" role="status">
              <Icon name="warn" size={13} />
              <span class="pal-foot-text" title="Mini could not reach everything it needs, so some results may be missing.">Results may be incomplete</span>
              <button type="button" class="pal-retry" onClick={loadFull}>Retry</button>
            </div>
          ) : <span class="lp-foot-name" aria-hidden="true">{picks.on ? `${picks.held.length} picked` : footName}</span>}
          {/* A key is named only while it would do something: no rows, nothing to run. */}
          {picks.on ? <PicksFoot menu={group} /> : <>
          {tips}
          <span class="pal-tip-esc"><Kbd>esc</Kbd> {escWord}</span>
          {cur && <button type="button" class="pal-foot-main" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => run(cur, { fromList: true })}><span class="pal-foot-word">{mainLabel()}</span> <Kbd>{formatShortcut("Enter")}</Kbd></button>}
          {cur && <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={openRowActions}>Actions <Kbd>{formatShortcut("Mod+K")}</Kbd></button>}
          </>}
        </div>
        </div>
        {standalone && <FloatSaid field={() => input.current} />}
      </div>
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{said ? `${said} ` : ""}{foundSaid}{notice ? ` ${notice}` : ""}</span>
    </>
  );
}
