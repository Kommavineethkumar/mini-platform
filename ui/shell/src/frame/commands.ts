// Commands the shell can run by name: the native window's menu bar and shortcuts (`window.__MINI_SHELL__.command(name)`,
// evaluated by mini-desktop) and the palette. One list, so a command added here reaches both. Also the requests an app's
// own thread asks of the shell: review a request over the pane, answer a question it asked.
import * as MINI from "@mini/types/appIds";
import { dockName } from "@mini/kit";
import { onLinux } from "../state/desktopWords";
import { toggleSidebar } from "./TopBand";
import { windowBarKey } from "./palette/barPanes";
import { RESUME_FOCUS_COMMANDS, RESUME_FOCUS_PALETTE_COMMANDS } from "./resumeFocusCommands";
import { TOOLS_COMMANDS, TOOLS_PALETTE_COMMANDS } from "./toolsCommands";
import { LASSO_COMMANDS, LASSO_PALETTE_COMMANDS } from "./lassoCommands";
import { HOME_ACROSS_COMMANDS, HOME_ACROSS_PALETTE_COMMANDS } from "./homeAcrossCommands";
import { ARRANGE_COMMANDS, ARRANGE_PALETTE_COMMANDS } from "./homeArrangeCommands";
import { KEPT_COMMANDS, KEPT_PALETTE_COMMANDS } from "./homeKeptCommands";
import { ACROSS_MOVE, acrossPaletteCommands, runAcrossCommand } from "./acrossCommands";
import { PROJECT_OPEN, PROJECTS_COMMANDS, PROJECTS_PALETTE_COMMANDS, projectPaletteCommands, runProjectCommand } from "./projectsCommands";
import { KIN_BESIDE_PREFIX, KIN_CLOSED_NOTE_PREFIX, KIN_FILE_PREFIX, KIN_LOOSE_PREFIX, KIN_NOTE_PREFIX, KIN_NOT_NOW_PREFIX, KIN_PAGE_PREFIX, KIN_REOPEN_PREFIX, KIN_WINDOW_PREFIX, ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS, kinFilePaletteCommands, kinLoosePaletteCommands, kinNotNowPaletteCommands, kinNotePaletteCommands, kinPagePaletteCommands, kinRelativePaletteCommands, runKinBesideCommand, runKinClosedCommand, runKinFileCommand, runKinLooseCommand, runKinNotNowCommand, runKinNoteCommand, runKinPageCommand, runKinWindowCommand } from "./roomsCommands";
import { POINT_COMMANDS, POINT_PALETTE_COMMANDS } from "./layoutEdit/pointCommands";
import { CAIRN_COMMANDS, CAIRN_PALETTE_COMMANDS } from "./cairnCommands";
import { recordLabCommand } from "../state/labUse";
import { RECEIPT_COMMANDS, RECEIPT_PALETTE_COMMANDS } from "./receiptCommands";
import { BACKUP_COMMANDS, BACKUP_PALETTE_COMMANDS } from "./backupCommands";
import { REGION_COMMANDS, REGION_PALETTE_COMMANDS } from "./regionCommands";
import { SLOW_MOMENT_COMMANDS, SLOW_MOMENT_PALETTE_COMMANDS } from "./slowMomentCommands";
import { GLANCE_COMMANDS, GLANCE_PALETTE_COMMANDS } from "./glanceCommands";
import { QUIET_COMMANDS, QUIET_PALETTE_COMMANDS } from "./quietCommands";
import { FULL_SCREEN_COMMANDS, FULL_SCREEN_PALETTE_COMMANDS } from "./fullScreenCommands";
import { FOCUS_DIM_COMMANDS, FOCUS_DIM_PALETTE_COMMANDS } from "./focusDimCommands";
import { PANE_TRUST_COMMANDS, PANE_TRUST_PALETTE_COMMANDS } from "./paneTrustCommands";
import { BESIDE_COMMANDS, BESIDE_PALETTE_COMMANDS } from "./besideCommands";
import { CODING_COMMANDS, CODING_PALETTE_COMMANDS } from "./codingCommands";
import { BARS_COMMANDS, BARS_PALETTE_COMMANDS } from "./bars/barsCommands";
import { OPEN_APPS_COMMANDS, OPEN_APPS_PALETTE_COMMANDS } from "./openAppsCommands";
import { COLLECTION_PREFIX, collectionPaletteCommands, runCollectionCommand } from "./collectionCommands";
import { madePaletteCommands, runMadeCommand } from "./madeCommands";
import { runSpaceCommand, SPACE_PREFIX, SPACES_COMMANDS, SPACES_PALETTE_COMMANDS, spacePaletteCommands } from "./spacesCommands";
import { PEOPLE_COMMANDS, PEOPLE_PALETTE_COMMANDS, PEOPLE_PREFIX, peoplePaletteCommands, runPeopleCommand } from "./peopleCommands";
import { SIDEBAR_KEY_COMMANDS, SIDEBAR_KEY_PALETTE_COMMANDS } from "./sidebarKey";
import { TOAST_KEY_COMMANDS, TOAST_KEY_PALETTE_COMMANDS } from "./toastKey";
import { SPLIT_ADD_COMMANDS, SPLIT_ADD_PALETTE_COMMANDS } from "./splitAddCommands";

import { RIM_COMMANDS, RIM_PALETTE_COMMANDS } from "./rimCommands";
import { TAPE_COMMANDS, TAPE_PALETTE_COMMANDS } from "./tapeCommands";
import { THEME_STRENGTH_COMMANDS, THEME_STRENGTH_PALETTE_COMMANDS } from "./themeStrengthCommands";
import { WIPE_COMMANDS, WIPE_PALETTE_COMMANDS } from "./wipeCommands";
import { switchTheme } from "../state/themeWipeShell";
import { ZOOM_COMMANDS, ZOOM_PALETTE_COMMANDS } from "./zoomCommands";
import { COMMONS_COMMANDS, COMMONS_PALETTE_COMMANDS } from "./commonsCommands";
import { CUESHEET_COMMANDS, CUESHEET_PALETTE_COMMANDS } from "./cueSheetCommands";
import { TABLET_COMMANDS, TABLET_PALETTE_COMMANDS } from "./tabletRoomsCommands";
import { CHROME_COMMANDS, CHROME_PALETTE_COMMANDS } from "./chromeCommands";
import { CIRCLE_COMMANDS, CIRCLE_PALETTE_COMMANDS } from "./circleItCommands";
import { TAIL_COMMANDS, TAIL_PALETTE_COMMANDS } from "./pointerTailCommands";
import { CC_COMMANDS, CC_PALETTE_COMMANDS } from "./islandControlsCommands";
import { runWidgetShow, WIDGET_GLANCE_COMMANDS, WIDGET_GLANCE_PALETTE_COMMANDS, WIDGET_SHOW_PREFIX, widgetPaletteCommands } from "./widgetGlanceCommands";
import { KEEP_PREFIX, keptPaletteCommands, runKeptCommand, UNKEEP_PREFIX } from "./keptCommands";
import { PROFILE_PREFIX, profilePaletteCommands, runProfileCommand } from "./profileCommands";
import { runWidgetSetCommand, WIDGET_SET_KEEP, WIDGET_SET_PREFIX, widgetSetPaletteCommands } from "./widgetSetCommands";

import { REHEARSE_COMMANDS, REHEARSE_PALETTE_COMMANDS } from "./rehearseCommands";
import { TOUR_COMMANDS, TOUR_PALETTE_COMMANDS } from "./tourCommands";
import { BRING_COMMANDS, BRING_PALETTE_COMMANDS } from "./bringIn/commands";
import { SAYIT_COMMANDS, SAYIT_PALETTE_COMMANDS } from "./sayItCommands";
import type { ActionInfo, InvokeResponse } from "@mini/types";
import { isTeamWorkspace } from "@mini/types/workspace";
import { RECDO_COMMANDS, RECDO_PALETTE_COMMANDS } from "./recdoCommands";
import { noteRecdoAction } from "../state/recdoStore";
import { startVoice, voiceAvailable } from "./voice/start";
import { inboxTeam, openInbox } from "../state/inbox";
import { openWalk } from "../state/inboxWalk";
import { openAgentsInbox } from "../state/agentAttention";
import { agentInstalled, askToOpenBuilder, builderInstalled, openAgentToBuild, openBuilderMaker } from "../state/builderHook";
import { navigate, openView, paletteOpen, pendingRequests, refreshRequests, resolvedTheme, reviewRequestId, setMode, shortcutsOpen, failToast, toast, toggleAgentPanel, closeView, closedPane, itemTitle, reopenPane, agentApp, goHome } from "../state/store";
import { protection } from "../state/lock";
import { LOCK_ASK, nothingToOpenWith } from "../pages/settings/privacyModel";
import { checkFromMenu } from "../state/appUpdate";
import { launcherApps, openLauncher } from "../state/launcher";
import { apps } from "../state/store";
import { layoutMode, setLayoutMode } from "../state/layoutMode";
import { LAYOUT_MODES, surfaceAppFor, type LayoutMode } from "../state/layoutModeModel";
import { AGENT_APP, CANVAS_APP, questionDecision, requestFrom, type AskPlace, type QuestionAnswerMsg } from "../state/bridgeMsg";
import { api, explain } from "../api/client";
import { refusalWords } from "../state/refusalWords";
import { framesOf, handleCentrally, post, type FrameCtx } from "./bridge";
import { focused, isRuntimeWindow, layout, maxPanes, openCore, tearOff } from "../state/store";
import { canOpenAsApp, openAsApp } from "../state/fledge";
import { attachStage, enterStrip, openOnStage, shellStageMode, toggleSkin } from "../state/stageMode";
import { ARRANGEMENT_PRESETS, applyArrangement, applySavedLayout, layoutHint, openRecipeSave, layoutRoom, saveCurrentLayout, savedLayouts } from "../state/savedLayouts";
import { sidebarLayoutEntries, toggleRuntimeSidebar } from "../state/sidebar";
import { notifyView } from "./appCommand";
import { openRuntimeSwitcher } from "./RuntimeSwitcher";
import { closeMainWindow } from "./closeMain";
import { openUrl } from "../state/openUrl";
import { contexts, openWorkspaceSearch, switchContext } from "../state/store";
import { focusFrontView, focusHome } from "./focusReturn";
import { madeNotice, readQuickMade, sayStarts, type QuickMade } from "./palette/quickAddMade";
import { readSaid } from "./palette/readSaid";
import { showForAction } from "./showForAction";
import { workspaceMenuHost } from "./sidebar/workspaceMenuHost";
import { canSplitWorkspaces, openOtherWorkspace } from "../state/otherWorkspace";
import { goToWorkspace, orderedWorkspaces, stepWorkspace } from "../state/workspaceStep";
import { askFor, makeStackAsk, pickMoreWords, pickedRows, pickedTabs } from "../state/makeStack";
import { shortcutOs } from "../state/shortcuts";
import { quickStyleBlocked, toggleQuickStyle } from "../state/quickStyle";
import { kitBrowseOpen, kitPublishOpen, kitTeamInfo, kitUpdateFor } from "../state/kitUi";
import { kitAdoptions } from "../state/kitActions";
import { activeWorkspaceId } from "../state/store";
import { hasSavedEdits, phase as layoutEditPhase, revertToOriginal, saved as layoutEditSaved, setLayoutEnabled, startEdit, toggleEditMode } from "../state/layoutEdit";

import { sendMenubarAction, toggleMenubarWindow } from "../state/desktopBridge";
import { isDesktop } from "../state/popWindows";
import { MENUBAR_COMMAND, PANE_KEYS, REOPEN_PANE, WORKSPACE_JUMPS, paneFocusCommand, workspaceGoCommand } from "../state/shortcutsModel";
import { columnSlots } from "../state/layout";
import { stepPane } from "../state/gesturesModel";
import { announce } from "../state/announce";
import { focusView } from "../state/store";
import { askConfirm, askUnsaved } from "../state/store";
import { PANE_COMMANDS, canRestorePairSplit, canUndoLayout, paneAvailable, paneRunners, restoreDefaultCommand, restorePairCommand, undoLayoutCommand } from "./paneCommands";
import { RECALL_PREFIX, RECALL_THING_PREFIX, runRecallCommand, runRecallThingCommand } from "./recallCommands";
import { canGlide, glideCommand } from "./glideCommands";
import { pauseStopwatch, startStopwatch, stopStopwatch, stopwatch } from "../state/stopwatch";
import { MISE_PREFIX, MISE_PUT_BACK, misePaletteCommands, runMiseCommand } from "./miseCommands";
import { FIRST_WEEK_DO, FIRST_WEEK_SKIP, firstWeekPaletteCommands, runFirstWeekCommand } from "./firstWeekCommands";
import { GOAL_PREFIX, openIdeas, runGoalCommand } from "./goalCommands";
import { NEXT_DO, NEXT_NOT_NOW, nextThingPaletteCommands, runNextThingCommand } from "./nextThingCommands";
import { DESKTAB_NAMES, deskTabPaletteCommands, runDeskTabCommand } from "./deskTabCommands";
import { TILE_OPEN, TILE_PREFIX, TILE_UNDO, intentTilePaletteCommands, runIntentTileCommand } from "./intentTileCommands";
import { SEASON_BACK, SEASON_EDIT, SEASON_PREFIX, runSeasonsCommand, seasonsPaletteCommands } from "./seasonsCommands";
import { LANES_ADD, LANES_LIST, LANES_PANES, LANES_PANES_OFF, LANES_PREFIX, LANES_SHOW, LANES_ZIP, lanesPaletteCommands, runLanesCommand } from "./lanesCommands";
import { LINKED_COMMAND, linkedPaletteCommands, runLinkedCommand } from "./LinkedButton";
import { DISCUSSION_COMMANDS, DISCUSSION_NAMES, DISCUSSION_PALETTE_COMMANDS, discussionPaletteCommands, runDiscussionCommand } from "./discussionCommands";
import { STARTER_COMMANDS, STARTER_PALETTE_COMMANDS, STARTER_PREFIX, runStarterCommand, starterPaletteCommands } from "./starterCommands";
import { NOW_COMMANDS, NOW_PALETTE_COMMANDS } from "./nowCommands";
import { ACTIVITY_COMMANDS, ACTIVITY_PALETTE_COMMANDS } from "./activityCommands";
import { ACTIVITY_PREFIX, activityPagePaletteCommands, runActivityCommand } from "./activityPageCommands";
import { SHELF_COMMANDS, SHELF_PALETTE_COMMANDS, SHELF_PREFIX, runShelfCommand, shelfPaletteCommands } from "./shelfCommands";
import { TEAM_PREFIX, runTeamCommand } from "./teamFindCommands";
import { FORK_NAMES, forkPaletteCommands, runForkCommand } from "./forkCommands";
import { saidOf, shownAlready } from "../state/actionSaid";

/** Put the keyboard in the pane beside the one in focus, going round at the end. Does nothing with one pane. */
function focusPaneBeside(delta: 1 | -1): void {
  const l = layout.value;
  const id = stepPane(columnSlots(l, l.mode).flatMap((c) => (c ? [c.id] : [])), focused.value?.id ?? null, delta);
  if (!id) return;
  focusView(id);
  focusFrontView();
}

/** Put the keyboard in the pane in column `i` (from 0); says so when the window has no such pane. */
function focusPaneAt(i: number): void {
  const it = columnSlots(layout.value, layout.value.mode)[i];
  if (!it) { announce(`There is no pane ${i + 1}.`, { priority: "assertive" }); return; }
  focusView(it.id);
  focusFrontView();
}

const modeCommand = (m: LayoutMode) => `layout.${m}`;
const arrangeCommand = (id: string) => `arrange.${id}`;
/** A saved layout's command: `savedLayout:<id>` (resolved by `runCommand`, since saved layouts come and go). */
const SAVED = "savedLayout:";
/** Switching to a workspace by name: `workspace:<id>` (resolved by `runCommand`, since workspaces come and go). */
const WORKSPACE = "workspace:";
/** Showing a workspace in a pane beside this one: `workspaceBeside:<id>`. */
const WORKSPACE_BESIDE = "workspaceBeside:";

/** Every workspace but the one in front, as the sidebar's switcher lists them. */
const otherWorkspaces = () => orderedWorkspaces(contexts.value).filter((w) => w.context.workspace !== contexts.value?.active?.workspace);

/**
 * Switch to workspace `id` the way the sidebar does (`switchContext`), then put focus in the app in front there. False,
 * with a notice, when the workspace has gone; a switch the host refuses keeps the workspace (and focus) where it was.
 */
function switchToWorkspace(id: string): boolean {
  const w = orderedWorkspaces(contexts.value).find((x) => x.context.workspace === id);
  if (!w) { toast("That workspace no longer exists.", { icon: "warn" }); return false; }
  void switchContext(w.context).then(() => { if (contexts.peek()?.active?.workspace === id) focusFrontView(); });
  return true;
}

/** "Make a stack from the picked tabs…": the name dialog for the tabs picked in the sidebar, or a hint to pick them first. */
function makeStackFromPicked() {
  if (makeStackAsk.peek()) return;
  const list = sidebarLayoutEntries.peek();
  const tabs = pickedTabs(list, pickedRows.peek());
  const first = tabs[0];
  if (!first || tabs.length < 2) { toast(pickMoreWords(shortcutOs), { icon: "layers" }); return; }
  makeStackAsk.value = askFor(first, list, pickedRows.peek());
}

/** "Save this workspace as a template": asks for its name first, starting from the suggested one (flow ACC-14, RecipeSaveDialog). */
function saveRecipeCommand() {
  openRecipeSave();
}

/** "Save current layout…": the band's picker when it is on screen (name, apps, pin), otherwise saved at once. */
function saveLayoutCommand() {
  const btn = document.querySelector<HTMLButtonElement>('.tb-layouts [aria-label="Arrange and saved layouts"]');
  if (btn && btn.offsetParent !== null) { btn.click(); return; }
  if (!layoutRoom()) return;
  const s = saveCurrentLayout();
  toast(`Saved layout “${s.name}”.`, { icon: "check" });
}

/** The Browser's view when it is the one in front (the focused view, or the first main pane when none is focused); otherwise nothing. */
function frontBrowserView() {
  const f = focused.value ?? layout.value.items.find((i) => i.slot !== "sidebar-panel");
  return f?.appId === MINI.browser ? f : undefined;
}

export const COMMANDS: Record<string, () => void> = {
  toggleSidebar: () => { if (isRuntimeWindow) toggleRuntimeSidebar(); else toggleSidebar(); },
  toggleAgent: toggleAgentPanel,
  openInbox,
  goThroughInbox: () => { paletteOpen.value = false; openWalk(); },
  openAgentsInbox,
  /** "Open visual Builder": asks first (the Open the Builder dialog), then opens the Builder app in a pane. */
  openBuilder: askToOpenBuilder,
  /** Open Builder's guided makers directly from the command bar. */
  makeThemeInBuilder: () => { openBuilderMaker("theme"); },
  makeAddonInBuilder: () => { openBuilderMaker("addon"); },
  makeAgentSetupInBuilder: () => { openBuilderMaker("agentsetup"); },
  /** "Build an app with the Agent": opens the Agent on an unsent draft that installs and follows the mini-app skill. */
  buildWithAgent: () => { openAgentToBuild(); },
  openPalette: () => { paletteOpen.value = true; },
  togglePalette: () => { paletteOpen.value = !paletteOpen.value; },
  /** In-window ⇧⌘K, sent by the desktop app: it catches the key for the floating palette before the window sees it. */
  windowBar: windowBarKey,
  /** The "All apps" launcher (⇧⌘A). */
  openLauncher,
  /** Start a voice session (or open Voice; a toast says so when it is not installed). */
  voice: () => startVoice("native"),
  // The menu bar window is the desktop's: a browser has none, so the command is not there to run, list or give a key.
  ...(isDesktop() ? { [MENUBAR_COMMAND]: toggleMenubarWindow } : {}),
  // Stage modes (state/stageMode.ts), windows and runtimes.
  stageStrip: enterStrip,
  stageFull: attachStage,
  toggleSkin,
  openWindows: () => openRuntimeSwitcher(),
  /** Close the focused view (or active Browser tab on ⌘W), or the window if none remain. */
  closeView: () => {
    const f = focused.value ?? layout.value.items.find((i) => i.slot !== "sidebar-panel");
    if (f?.appId === MINI.browser) notifyView(f.id, "browser.closeTab");
    else if (f) closeView(f.id);
    else closeMainWindow();
  },
  /** Back comes the pane closed last, in the column it had. */
  [REOPEN_PANE]: () => {
    const name = reopenPane();
    if (name) announce(`${name} is back.`); else toast("No closed pane to bring back.");
  },
  reloadView: () => {
    const f = focused.value ?? layout.value.items.find((i) => i.slot !== "sidebar-panel");
    if (f?.appId === MINI.browser) notifyView(f.id, "browser.reload");
    else location.reload();
  },
  "browser.inspect": () => {
    const f = focused.value ?? layout.value.items.find((i) => i.slot !== "sidebar-panel");
    if (f?.appId === MINI.browser) notifyView(f.id, "browser.inspect");
  },
  /** Agent storage (⌥⌘K): what agents saved for the site in the Browser's front tab. Nothing happens when no Browser is in front. */
  "browser.agentStorage": () => {
    const f = frontBrowserView();
    if (f) notifyView(f.id, "browser.agentStorage");
  },
  /** Find in all tabs (⌥⌘F): the Browser's search across its loaded tabs. The keyboard goes into the view, for its field to be typed in. Nothing happens when no Browser is in front. */
  "browser.findInTabs": () => {
    const f = frontBrowserView();
    if (f) { void notifyView(f.id, "browser.findInTabs"); focusFrontView(); }
  },
  /** Answers: what the person asked Mini to do from the Browser's address bar, and what it found. Nothing happens when no Browser is in front. */
  "browser.answers": () => {
    const f = frontBrowserView();
    if (f) notifyView(f.id, "browser.answers");
  },
  /** Reopen closed window (⌥⇧⌘T): the Browser opens a new window on the tab that was in front in the window closed last. Nothing happens when no Browser is in front. */
  "browser.reopenWindow": () => {
    const f = frontBrowserView();
    if (f) notifyView(f.id, "browser.reopenWindow");
  },
  /** Print page or save as PDF: the Browser's own print entry (the print window, or a PDF in Downloads, by its engine). Nothing happens when no Browser is in front. */
  "browser.savePdf": () => {
    const f = frontBrowserView();
    if (f) notifyView(f.id, "browser.savePdf");
  },
  /** Close (the main window: hide) this window (⇧⌘W). */
  closeWindow: () => closeMainWindow(),
  /** The desktop, before it quits Mini: an app in this window holds changes that are not saved. */
  quitUnsaved: () => { const quit = () => sendMenubarAction("quit"); if (!askUnsaved("quit", quit)) quit(); },
  lockMini: () => {
    const lock = () => { void api.dpLock("manual").then((st) => { protection.value = st; }).catch((e) => failToast(e)); };
    // With no passphrase and no saved recovery key nothing would open it again: said before, not on the lock screen.
    const now = protection.peek();
    if (now && nothingToOpenWith(now)) askConfirm({ ...LOCK_ASK, danger: true, run: lock }); else lock();
  },
  openShortcuts: () => { shortcutsOpen.value = true; },
  /** Mini ▸ Check for Updates…: open About and look for a newer Mini. */
  checkForUpdates: () => { void checkFromMenu(); },
  openSettings: () => openCore("settings"),
  /** Settings › Shortcuts, where every key can be changed. */
  editShortcuts: () => { paletteOpen.value = false; navigate("settings/shortcuts"); },
  // Focus pane N (the Hyper layer's digits, state/shortcutsModel.ts): the Nth column on screen, if there is one.
  ...Object.fromEntries(Array.from({ length: PANE_KEYS }, (_, i) => [paneFocusCommand(i + 1), () => focusPaneAt(i)])),
  "pane.focusNext": () => focusPaneBeside(1),
  "pane.focusPrevious": () => focusPaneBeside(-1),
  toggleTheme: () => switchTheme(resolvedTheme.value === "dark" ? "light" : "dark"),
  "layoutColumns.1": () => setMode(1),
  "layoutColumns.2": () => setMode(2),
  "layoutColumns.3": () => setMode(3),
  detachPane: () => { const f = focused.value; if (f) tearOff([f.id]); },
  // Fledge (Labs): the focused pane leaves Mini as an app of its own (state/fledge.ts). The same as View options › Open as an app.
  openAsApp: () => { const f = focused.value; if (f && !isRuntimeWindow && canOpenAsApp(f)) void openAsApp(f); },
  layoutLab: () => openCore("layout-lab"),
  // Single-surface layout modes (X8): `layout.shell`, `layout.browser`, `layout.harness`, `layout.ide`, `layout.terminal`.
  ...Object.fromEntries(LAYOUT_MODES.map((m) => [modeCommand(m.id), () => setLayoutMode(m.id)])),
  // Split & pane arrangements (state/savedLayouts.ts): `arrange.solo`, `arrange.split-even`, …
  ...Object.fromEntries(ARRANGEMENT_PRESETS.map((p) => [arrangeCommand(p.id), () => openOnStage(() => { applyArrangement(p.id); })])),
  saveLayout: saveLayoutCommand,
  saveRecipe: saveRecipeCommand,
  newFromKit: () => { kitBrowseOpen.value = true; },
  publishKit: () => { kitPublishOpen.value = true; },
  reviewKitUpdate: () => { const w = activeWorkspaceId.value; if (w && kitAdoptions.value[w]) kitUpdateFor.value = w; },
  // Workspace search (P8, SRC-20): the palette, empty, scoped to the workspace in front; its results are grouped by app.
  workspaceSearch: () => { openWorkspaceSearch("", true); },
  workspaceMenu: () => { workspaceMenuHost.value?.(); },
  workspacePrev: () => { stepWorkspace(-1); },
  workspaceNext: () => { stepWorkspace(1); },
  // Jump to workspace 1..9 of the switcher's order (Ctrl+N on a Mac, Alt+N elsewhere; state/shortcutsModel.ts `platformKeys`).
  ...Object.fromEntries(Array.from({ length: WORKSPACE_JUMPS }, (_, i) => [workspaceGoCommand(i + 1), () => { void goToWorkspace(i + 1); }])),
  makeStack: makeStackFromPicked,
  // The layout editor (docs/design/layout-editor/DESIGN.md): always reachable, whatever the layout looks like.
  "layoutEdit.start": () => { paletteOpen.value = false; startEdit(); },
  /** ⇧⌘E from the native menu (View › Edit Layout…), which reaches the shell even while a native page has the keyboard. */
  "layoutEdit.toggle": () => { if (!isRuntimeWindow) { paletteOpen.value = false; toggleEditMode(); } },
  // Pane arrangement (frame/paneCommands.ts): restore the default, undo, and moves that need no drag.
  "layout.restoreDefault": restoreDefaultCommand,
  "home.show": () => { if (!goHome()) return; announce("Home. Your apps stay open."); focusHome(); },
  "agent.ideas": () => { openIdeas(); },
  "layout.undo": undoLayoutCommand,
  "layout.restorePair": restorePairCommand,
  "glide.open": glideCommand,
  "stopwatch.start": startStopwatch, "stopwatch.pause": pauseStopwatch, "stopwatch.stop": stopStopwatch,
  ...paneRunners,
  // One "My layout" toggle. The two old names stay as aliases (menus and saved shortcuts may still send them).
  "layoutEdit.toggleMine": () => { void (layoutEditSaved.value.enabled ? revertToOriginal() : setLayoutEnabled(true)); },
  "layoutEdit.revert": () => { void revertToOriginal(); },
  "layoutEdit.useMine": () => { void setLayoutEnabled(true); },
  // The Look panel (docs/design/quick-style/DESIGN.md): ⇧⌘L, the palette, and the desktop's View › Appearance & Layout…, which
  // reaches the shell even while a native page has the keyboard. Every window has its own (runtime windows too).
  "quickStyle.toggle": () => { paletteOpen.value = false; toggleQuickStyle(); },
  // Resume strip and focus mode (frame/resumeFocusCommands.ts).
  ...DISCUSSION_COMMANDS,
  ...SHELF_COMMANDS,
  ...ACTIVITY_COMMANDS,
  ...NOW_COMMANDS,
  ...STARTER_COMMANDS,
  ...RESUME_FOCUS_COMMANDS,
  ...TOOLS_COMMANDS,
  // Lasso area capture (frame/lassoCommands.ts).
  ...LASSO_COMMANDS,
  ...ROOMS_COMMANDS,
  // Projects (labs.projects; frame/projectsCommands.ts).
  ...PROJECTS_COMMANDS,
  // Keep things on Home (labs.keptOnHome; frame/homeKeptCommands.ts).
  ...KEPT_COMMANDS,
  ...ARRANGE_COMMANDS, ...HOME_ACROSS_COMMANDS,
  // "Change it by pointing" (labs.point; frame/layoutEdit/pointCommands.ts).
  ...POINT_COMMANDS,
  // Cairn: the stones list and "Leave a stone here" (labs.cairn; frame/cairnCommands.ts).
  ...CAIRN_COMMANDS,
  // The data receipt (labs.receipt; frame/receiptCommands.ts).
  ...RECEIPT_COMMANDS,
  // Record a slow moment: opens its row in Settings › Diagnostics (frame/slowMomentCommands.ts).
  ...SLOW_MOMENT_COMMANDS,
  // Make or restore a backup: opens its row in Settings (frame/backupCommands.ts).
  ...BACKUP_COMMANDS,
  // The country, and with it dates, clock, numbers and weeks: opens its row in Settings (frame/regionCommands.ts).
  ...REGION_COMMANDS,
  // Glance-safe: who's looking (labs.glance; frame/glanceCommands.ts).
  ...GLANCE_COMMANDS,
  ...QUIET_COMMANDS,
  // Full screen, and leaving it (frame/fullScreenCommands.ts).
  ...FULL_SCREEN_COMMANDS,
  // Focus dims the world (labs.focusdim; frame/focusDimCommands.ts).
  ...FOCUS_DIM_COMMANDS,
  // The pane's Trust ledger sheet for the focused pane (labs.touch; frame/paneTrustCommands.ts).
  ...PANE_TRUST_COMMANDS,
  // What sits beside the Chat: add it, or add a note beside (frame/besideCommands.ts).
  ...BESIDE_COMMANDS,
  // Coding things that need no switch (frame/codingCommands.ts).
  ...CODING_COMMANDS,
  ...SPLIT_ADD_COMMANDS,
  // Moving between the open apps (frame/openAppsCommands.ts).
  ...OPEN_APPS_COMMANDS,
  ...BARS_COMMANDS,
  // The sidebar's spaces and folders (frame/spacesCommands.ts).
  ...SPACES_COMMANDS,
  // Who is here (frame/peopleCommands.ts).
  ...PEOPLE_COMMANDS,
  // Into the sidebar with the keyboard, and back (frame/sidebarKey.ts).
  ...SIDEBAR_KEY_COMMANDS,
  // To the newest notification's button, and back (frame/toastKey.ts).
  ...TOAST_KEY_COMMANDS,

  // Ambient rim: Whisper or Clear (labs.rim; frame/rimCommands.ts).
  ...RIM_COMMANDS,
  // Desk Tape: Rewind the desk, Tape and forgetting (labs.tape; frame/tapeCommands.ts).
  ...TAPE_COMMANDS,
  // Theme wipe: "Wipe to dark/light theme" (labs.wipe; frame/wipeCommands.ts).
  ...WIPE_COMMANDS,
  // Theme strength: Low, Medium or High (frame/themeStrengthCommands.ts).
  ...THEME_STRENGTH_COMMANDS,
  // Zoom out to the desk: every room at once (labs.zoomout; frame/zoomCommands.ts).
  ...ZOOM_COMMANDS,
  // Standing in the Commons: the panes around you, the one you face focused (labs.commons; frame/commonsCommands.ts).
  ...COMMONS_COMMANDS,
  // Cue sheet: this Room's meeting as cues (labs.cuesheet; frame/cueSheetCommands.ts).
  ...CUESHEET_COMMANDS,
  ...TABLET_COMMANDS,
  // Chrome on demand: each pane's pace and "Show the top bar" (labs.chromeond; frame/chromeCommands.ts).
  ...CHROME_COMMANDS,
  ...CIRCLE_COMMANDS,
  // Pointer tail: unfurl it from the palette (labs.pointertail; frame/pointerTailCommands.ts).
  ...TAIL_COMMANDS,
  // One island as a controller: open its control centre from the palette (labs.islandcc; frame/islandControlsCommands.ts).
  ...CC_COMMANDS,
  // Widgets at a glance (labs.widgetglance) and one sidebar widget at a time (frame/widgetGlanceCommands.ts).
  ...WIDGET_GLANCE_COMMANDS,

  // Rehearsal: "Getting started" (labs.rehearse; frame/rehearseCommands.ts).
  ...REHEARSE_COMMANDS,
  // Replay tour: first run's steps again as a read-only tour (flow ONB-15; frame/tourCommands.ts).
  ...TOUR_COMMANDS,
  // Bring something in: a file from this computer, to the app it belongs in (frame/bringIn/).
  ...BRING_COMMANDS,
  // Spoken commands: the command bar's spoken mode (frame/sayItCommands.ts).
  ...SAYIT_COMMANDS,
  // Recipes by doing: Record, Stop and the draft (labs.recdo; frame/recdoCommands.ts).
  ...RECDO_COMMANDS,
};

/** Commands the palette lists (title, keywords), when they can work now. */
export const PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; /** The key that runs it, as the shortcuts sheet writes them. */ shortcut?: string }[] = [
  // Handled by the palette itself (it switches to the Apps scope and stays open), not a window command.
  { name: "openApps", title: "Open app…", sub: "Every installed app, with search", keywords: ["apps", "app", "launch", "open", "launcher", "all apps", "application", "switch"], icon: "grid", available: () => launcherApps.value.length > 0 },
  // Handled by the palette too: it shows the form (frame/picker/customize.ts).
  { name: "launcher.newCommand", title: "New command…", sub: "Do one thing or several, with a word or a shortcut of your own", keywords: ["create", "quicklink", "prompt", "launcher", "custom", "add command", "chain", "steps", "macro", "automate"], icon: "plus", available: () => true },
  // Handled by the palette too: it types "?" (frame/palette/typeSheet.ts).
  { name: "launcher.whatToType", title: "What you can type", sub: "Examples to try in this field", keywords: ["help", "examples", "calculator", "calculate", "how to", "what can i do", "what can i type", "tips", "guide"], icon: "info", available: () => true },
  { name: "openAgentsInbox", title: "Agents", sub: "What your agents need, are doing and have finished", keywords: ["agents", "attention", "needs you", "working", "finished", "approvals", "requests", "inbox"], icon: "bell", available: () => true },
  // Agent storage (the Browser's view of what agents saved for the site in front): listed only while the Browser is in front, since it needs a tab.
  { name: "browser.agentStorage", title: "Agent storage", sub: "See what agents saved for this site", keywords: ["agents", "agent", "storage", "saved", "site", "notes", "remember", "memory", "data", "browser"], icon: "agent", available: () => !!frontBrowserView(), shortcut: "Mod+Alt+K" },
  // Find in all tabs: listed only while the Browser is in front, since it searches that view's tabs.
  { name: "browser.findInTabs", title: "Find in all tabs", sub: "Search the pages you have open for a word or phrase", keywords: ["find", "search", "tabs", "pages", "word", "phrase", "text", "all", "every", "open", "browser"], icon: "search", available: () => !!frontBrowserView(), shortcut: "Mod+Alt+F" },
  // Answers: listed only while the Browser is in front, whose page they are.
  { name: "browser.answers", title: "Answers", sub: "What you asked Mini to look up from the address bar", keywords: ["answers", "answer", "job", "jobs", "background", "found", "look up", "asked", "mini", "browser"], icon: "agent", available: () => !!frontBrowserView() },
  // Reopen closed window: listed only while the Browser is in front, since the answer needs a Browser view.
  { name: "browser.reopenWindow", title: "Reopen closed window", sub: "Bring back the window you just closed", keywords: ["window", "reopen", "closed", "restore", "undo", "browser"], icon: "window", available: () => !!frontBrowserView(), shortcut: "Mod+Alt+Shift+T" },
  // Print page or save as PDF: listed only while the Browser is in front. The Browser answers in plain words where its engine cannot print (no key is shown: ⌘P only reaches the Browser while its own view has focus).
  { name: "browser.savePdf", title: "Print page or save as PDF", sub: "Open the print window, or keep the page as a PDF", keywords: ["print", "pdf", "save", "page", "paper", "export", "browser"], icon: "download", available: () => !!frontBrowserView() },
  { name: "openInbox", title: "Open inbox", sub: "Mentions, assignments and requests from your team", keywords: ["inbox", "notifications", "mentions", "assigned", "review", "team", "unread"], icon: "bell", available: () => true },
  { name: "goThroughInbox", title: "Go through your inbox", sub: "Everything unread, one at a time", keywords: ["inbox", "triage", "unread", "catch up", "one by one", "clear", "notifications", "mentions", "team"], icon: "bell", available: () => inboxTeam.value !== null },
  { name: "openBuilder", title: "Open visual Builder", sub: "Make or change an app", keywords: ["builder", "visual builder", "build", "make", "create", "app", "widget", "compose"], icon: "box", available: builderInstalled },
  { name: "makeThemeInBuilder", title: "Make a theme in Builder", sub: "Design a custom light and dark colour pack for Mini", keywords: ["theme", "colour", "color", "appearance", "pack", "customise", "builder", "design"], icon: "star", available: builderInstalled },
  { name: "makeAddonInBuilder", title: "Make an add-on in Builder", sub: "Add commands to Mini's command bar or another app", keywords: ["add-on", "addon", "plugin", "extension", "command", "editor", "builder", "customise"], icon: "puzzle", available: builderInstalled },
  { name: "makeAgentSetupInBuilder", title: "Make an Agent setup in Builder", sub: "Build a custom Agent workflow with Canvas stages and controls", keywords: ["agent", "setup", "harness", "workflow", "canvas", "builder", "customise"], icon: "sliders", available: builderInstalled },
  { name: "buildWithAgent", title: "Build an app with the Agent", sub: "Start a chat that follows the Mini app skill", keywords: ["agent", "build", "make", "create", "app", "skill", "claude", "code"], icon: "box", available: agentInstalled },
  { name: "voice", title: "Start voice", sub: "Talk to Mini", keywords: ["voice", "talk", "speak", "dictate", "microphone", "listen"], icon: "mic", available: voiceAvailable },
  { name: MENUBAR_COMMAND, title: "Open the menu bar window", sub: "Chat, build or note from any app", keywords: ["menu bar", "tray", "quick", "small window", "popover", "chat", "ask", "note", "control panel"], icon: "dock", available: isDesktop },
  { name: "stageStrip", title: "Sidebar only", sub: "Opening an app brings the rest of the window back", keywords: ["strip", "launcher", "sidebar only", "compact", "stage"], icon: "sidebar", available: () => layoutMode.value === "shell" && shellStageMode.value === "full-shell" },
  { name: "stageFull", title: "Show full workspace", sub: "Leave the launcher strip", keywords: ["workspace", "attach", "stage", "strip", "expand"], icon: "lay1", available: () => shellStageMode.value === "launcher-strip" },
  { name: "toggleSkin", title: "Fill the window", sub: "The focused view takes the whole window", keywords: ["full", "skin", "fill", "fullscreen", "zoom", "maximize"], icon: "window", available: () => layoutMode.value === "shell" && shellStageMode.value !== "full-skin" && !!focused.value },
  { name: "toggleSkin", title: "Exit full window", sub: "Bring the sidebar and panes back", keywords: ["exit", "full", "skin", "restore"], icon: "window", available: () => layoutMode.value === "shell" && shellStageMode.value === "full-skin" },
  { name: "openWindows", title: "Windows…", sub: "Go to another window, or bring it here", keywords: ["windows", "runtimes", "runtime", "detach", "switcher", "merge", "attach"], icon: "window", available: () => true, shortcut: "Mod+Shift+M" },
  { name: "closeWindow", title: "Close window", sub: "Close or hide this window", keywords: ["close", "hide", "main", "runtime", "window"], icon: "x", available: () => true, shortcut: "Mod+Shift+W" },
  { name: REOPEN_PANE, title: "Reopen closed pane", get sub() { const c = closedPane.value; return c ? `Bring back ${itemTitle(c.item).app}` : "Bring back the pane you just closed"; }, keywords: ["reopen", "closed", "pane", "view", "app", "undo close", "restore", "bring back", "get back"], icon: "undo", available: () => !!closedPane.value, shortcut: "Mod+Shift+T" },
  { name: "detachPane", title: "Open this pane in a new window", sub: "It leaves this window; bring it back from Windows…", keywords: ["detach", "pop out to its own window", "focused", "tear off", "pop out", "new window"], icon: "window", available: () => !!focused.value && !(isRuntimeWindow && layout.value.items.length <= 1) },
  { name: "openAsApp", title: "Open this pane as an app", sub: onLinux("Its own window and its own icon in the taskbar and app launcher", `Its own window and its own icon in ${dockName()}`), keywords: ["fledge", "open as an app", "own app", "standalone app", "dock icon", "taskbar", "launcher"], icon: "box", available: () => !isRuntimeWindow && !!focused.value && canOpenAsApp(focused.value) },
  { name: "editShortcuts", title: "Change keyboard shortcuts…", sub: "Settings › General › Shortcuts: find an action and record its key", keywords: ["shortcuts", "keys", "keyboard", "hotkey", "chord", "bind", "rebind", "record", "hyper", "caps lock"], icon: "keyboard", available: () => true },
  { name: "layoutLab", title: "Try moving panes and windows", sub: "A practice page for layouts", keywords: ["layout & runtime lab", "runtimes", "practice", "layout", "lab", "magnet", "detent", "runtime", "windows", "tear off", "merge", "tour"], icon: "columns", available: () => true },
  ...LAYOUT_MODES.map((m) => ({
    name: modeCommand(m.id),
    title: m.id === "shell" ? "Show the full workspace" : `Switch to ${m.label} mode`,
    sub: m.hint,
    keywords: ["layout", "mode", "focus", "single surface", "distraction free", m.id, m.label.toLowerCase(), ...(m.id === "shell" ? ["workspace", "exit", "sidebar", "panes"] : [])],
    icon: m.icon,
    available: () => layoutMode.value !== m.id && (m.id === "shell" || !!surfaceAppFor(m.id, apps.value)),
  })),
  ...ARRANGEMENT_PRESETS.map((p) => ({
    name: arrangeCommand(p.id),
    title: `Arrange: ${p.label}`,
    sub: p.dock ? "One view stays along the bottom" : p.mode === 1 ? "The view in front, on its own" : `${p.mode} views side by side`,
    // The older names ("Focus left", "Single stage", "Main + bottom dock") still find these.
    keywords: ["layout", "arrange", "split", "pane", "columns", "focus", "stage", "full", "main", p.short.toLowerCase(), ...(p.dock ? ["dock", "bottom"] : []), ...p.label.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)],
    icon: p.dock ? "dock" : p.mode === 1 ? "lay1" : "columns",
    available: () => layoutMode.value === "shell" && p.mode <= maxPanes.value,
  })),
  { name: "saveLayout", title: "Save current layout…", sub: "Keep this arrangement, with or without its apps", keywords: ["save", "layout", "arrangement", "workspace", "scene", "pin", "preset"], icon: "plus", available: () => layoutMode.value === "shell" },
  { name: "saveRecipe", title: "Save this workspace as a template", sub: "Its apps and their arrangement, never their content, to start a new workspace from", keywords: ["save", "recipe", "workspace", "template", "setup", "review", "launch"], icon: "wand", available: () => layoutMode.value === "shell" && !isRuntimeWindow && layout.value.items.length > 0 },
  { name: "newFromKit", title: "New workspace from a team kit…", sub: "Preview what a kit your organisation published brings, then create a workspace from it", keywords: ["kit", "team", "starter", "template", "workspace", "new", "organisation", "org"], icon: "layers", available: () => !isRuntimeWindow && kitTeamInfo() !== null },
  { name: "publishKit", title: "Publish this workspace as a team kit…", sub: "Its apps, arrangement, links and instructions, never sessions, paths or secrets", keywords: ["kit", "team", "publish", "share", "template", "admin", "organisation", "org"], icon: "wand", available: () => !isRuntimeWindow && layoutMode.value === "shell" && kitTeamInfo()?.admin === true },
  { name: "reviewKitUpdate", title: "Review the kit update for this workspace…", sub: "See what a newer version of its kit would change, then adopt it or keep this one", keywords: ["kit", "update", "version", "adopt", "diff", "team", "workspace"], icon: "refresh", available: () => !isRuntimeWindow && !!activeWorkspaceId.value && !!kitAdoptions.value[activeWorkspaceId.value] },
  { name: "layoutEdit.start", title: "Edit layout", sub: "Spacing, sizes, order and visibility of the sidebar, top bar and panes", keywords: ["edit", "layout", "customise", "customize", "spacing", "padding", "margin", "hide", "reorder", "skeleton", "ghost", "design"], icon: "edit", available: () => layoutEditPhase.value === "off" && !isRuntimeWindow, shortcut: "Mod+Shift+E" },
  { name: "quickStyle.toggle", title: "Appearance & layout…", sub: "Theme, accent, density, text size, sidebar and panes, from anywhere", keywords: ["look", "appearance", "theme", "accent", "colour", "color", "dark", "light", "density", "compact", "text size", "motion", "sidebar", "layout", "panes", "arrange", "customise", "customize", "style"], icon: "eye", available: () => !quickStyleBlocked(), shortcut: "Mod+Shift+L" },
  { name: "home.show", title: "Home", sub: "The page with what needs you, where you left off and your apps. Everything open stays open", keywords: ["home page", "dashboard", "go to", "start", "start page", "today", "overview", "new"], icon: "sun", available: () => !isRuntimeWindow && layout.value.items.some((i) => i.slot !== "sidebar-panel") },
  { name: "agent.ideas", title: "What the Agent can do", sub: "Things worth asking, and what each one gets you", keywords: ["agent", "ideas", "help", "examples", "suggestions", "ask", "what can you do", "how", "ai", "assistant"], icon: "agent", available: () => !isRuntimeWindow && agentApp.value?.id === MINI.agent },
  { name: "layout.restoreDefault", title: "Restore default layout", sub: "One pane, no dock; your other views stay open out of sight. Undo brings it back", keywords: ["restore", "reset", "default", "layout", "panes", "arrange", "original", "fresh", "one pane"], icon: "refresh", available: () => true },
  { name: "stopwatch.start", title: "Start a stopwatch", sub: "Counts up in the top bar, with laps", keywords: ["stopwatch", "stop watch", "count up", "chronometer", "lap", "time", "timer", "how long"], icon: "clock", available: () => !stopwatch.value },
  { name: "stopwatch.start", title: "Resume the stopwatch", sub: "It goes on from where it paused", keywords: ["stopwatch", "stop watch", "continue", "lap", "time"], icon: "clock", available: () => stopwatch.value?.from === null },
  { name: "stopwatch.pause", title: "Pause the stopwatch", sub: "It keeps its time and laps", keywords: ["stopwatch", "stop watch", "hold", "time"], icon: "clock", available: () => typeof stopwatch.value?.from === "number" },
  { name: "stopwatch.stop", title: "Stop the stopwatch", sub: "Says the time, with Copy", keywords: ["stopwatch", "stop watch", "end", "finish", "reset", "time"], icon: "stop", available: () => !!stopwatch.value },
  { name: "glide.open", title: "Glide between apps", sub: "Pull back to see every open view on one canvas, and glide to another", keywords: ["glide", "switch", "apps", "switcher", "views", "canvas", "overview", "mission control", "go to"], icon: "columns", available: canGlide },
  { name: "layout.restorePair", title: "Restore Pair split", sub: "Put the two views a Pair drag opened side by side again", keywords: ["pair", "split", "restore", "side by side", "layout", "panes", "back"], icon: "split", available: canRestorePairSplit },
  { name: "layout.undo", title: "Undo layout change", sub: "Go back one arrangement change (restore, preset, move, swap, dock)", keywords: ["undo", "layout", "revert", "back", "arrange", "panes", "move"], icon: "undo", available: canUndoLayout },
  // "Open this pane in a new window" (detachPane) is the one row for it; `pane.popOut` still runs by name and by key.
  ...PANE_COMMANDS.filter((c) => c.name !== "pane.popOut").map((c) => ({ name: c.name, title: c.title, sub: c.sub, keywords: c.keywords, icon: c.icon, available: paneAvailable(c) })),
  // One toggle whose title says what it does now (the getter reads the signal each time the palette builds its list).
  { name: "layoutEdit.toggleMine", get title() { return layoutEditSaved.value.enabled ? "My layout: on (turn off)" : "My layout: off (turn on)"; }, get sub() { return layoutEditSaved.value.enabled ? "Turn off your saved edits; they are kept" : "Turn your saved layout back on"; }, keywords: ["my layout", "layout", "custom", "restore", "edits", "revert", "original", "reset", "default", "toggle", "on", "off"], icon: "layers", available: () => hasSavedEdits.value },
  { name: "workspaceMenu", title: "Go to workspace…", sub: "Pick a workspace from the list", keywords: ["workspace", "profile", "space", "switch", "go", "jump", "1", "2", "3"], icon: "layers", available: () => workspaceMenuHost.value !== null && orderedWorkspaces(contexts.value).length > 1 },
  { name: "workspacePrev", title: "Previous workspace", sub: "Switch to the previous workspace", keywords: ["workspace", "profile", "space", "previous", "switch", "swipe"], icon: "layers", available: () => orderedWorkspaces(contexts.value).length > 1, shortcut: "Ctrl+Shift+[" },
  { name: "makeStack", title: "Make a group from the picked tabs…", sub: "Group the tabs you picked in the sidebar", keywords: ["stack", "group", "tabs", "picked", "selected", "folder"], icon: "layers", available: () => pickedTabs(sidebarLayoutEntries.value, pickedRows.value).length >= 2 },
  { name: "workspaceNext", title: "Next workspace", sub: "Switch to the next workspace", keywords: ["workspace", "profile", "space", "next", "switch", "swipe"], icon: "layers", available: () => orderedWorkspaces(contexts.value).length > 1, shortcut: "Ctrl+Shift+]" },
  // "Workspace 1".."Workspace 9": jump straight to the nth workspace in the switcher's order (same rule as the keys).
  ...Array.from({ length: WORKSPACE_JUMPS }, (_, i) => ({ name: workspaceGoCommand(i + 1), title: `Workspace ${i + 1}`, sub: `Switch to workspace ${i + 1} in the switcher`, keywords: ["workspace", "profile", "space", "switch", "jump", "go to", "number", String(i + 1)], icon: "layers", available: () => orderedWorkspaces(contexts.value).length >= i + 1 && orderedWorkspaces(contexts.value).length > 1 })),
  // Handled by the palette itself when it is open (it clears the field and stays, in the "All" scope).
  { name: "workspaceSearch", title: "Search this workspace…", sub: "Open tabs, Editor files and Agent chats in the workspace in front", keywords: ["search", "find", "workspace", "tab", "tabs", "file", "files", "chat", "chats", "conversation"], icon: "search", available: () => !isRuntimeWindow },
  // Resume strip and focus mode (frame/resumeFocusCommands.ts).
  ...RESUME_FOCUS_PALETTE_COMMANDS,
  ...DISCUSSION_PALETTE_COMMANDS,
  ...SHELF_PALETTE_COMMANDS,
  ...ACTIVITY_PALETTE_COMMANDS,
  ...NOW_PALETTE_COMMANDS,
  ...STARTER_PALETTE_COMMANDS,
  ...TOOLS_PALETTE_COMMANDS,
  ...LASSO_PALETTE_COMMANDS,
  ...ROOMS_PALETTE_COMMANDS,
  ...PROJECTS_PALETTE_COMMANDS,
  ...KEPT_PALETTE_COMMANDS,
  ...ARRANGE_PALETTE_COMMANDS,
  ...HOME_ACROSS_PALETTE_COMMANDS,
  ...POINT_PALETTE_COMMANDS,
  ...CAIRN_PALETTE_COMMANDS,
  ...RECEIPT_PALETTE_COMMANDS,
  ...SLOW_MOMENT_PALETTE_COMMANDS,
  ...BACKUP_PALETTE_COMMANDS,
  ...REGION_PALETTE_COMMANDS,
  ...TAPE_PALETTE_COMMANDS,
  ...WIPE_PALETTE_COMMANDS,
  ...THEME_STRENGTH_PALETTE_COMMANDS,
  ...ZOOM_PALETTE_COMMANDS,
  ...COMMONS_PALETTE_COMMANDS,
  ...CUESHEET_PALETTE_COMMANDS,
  ...TABLET_PALETTE_COMMANDS,
  ...CHROME_PALETTE_COMMANDS,
  ...CIRCLE_PALETTE_COMMANDS,
  ...TAIL_PALETTE_COMMANDS,
  ...CC_PALETTE_COMMANDS,
  ...WIDGET_GLANCE_PALETTE_COMMANDS,

  ...REHEARSE_PALETTE_COMMANDS,
  ...TOUR_PALETTE_COMMANDS,
  ...BRING_PALETTE_COMMANDS,

  ...GLANCE_PALETTE_COMMANDS,
  ...QUIET_PALETTE_COMMANDS,
  ...FULL_SCREEN_PALETTE_COMMANDS,
  ...FOCUS_DIM_PALETTE_COMMANDS,
  ...PANE_TRUST_PALETTE_COMMANDS,
  ...BESIDE_PALETTE_COMMANDS,
  ...CODING_PALETTE_COMMANDS,
  ...SPLIT_ADD_PALETTE_COMMANDS,
  ...OPEN_APPS_PALETTE_COMMANDS,
  ...BARS_PALETTE_COMMANDS,
  // The sidebar's spaces and folders (frame/spacesCommands.ts).
  ...SPACES_PALETTE_COMMANDS,
  ...PEOPLE_PALETTE_COMMANDS,
  ...SIDEBAR_KEY_PALETTE_COMMANDS,
  ...TOAST_KEY_PALETTE_COMMANDS,


  ...RIM_PALETTE_COMMANDS,
  ...SAYIT_PALETTE_COMMANDS,
  ...RECDO_PALETTE_COMMANDS,
];

/** Everything the palette lists: the fixed commands, the other workspaces by name, then the person's saved layouts (a recipe launches through its confirm dialog). */
export function paletteCommands(): typeof PALETTE_COMMANDS {
  // Kin (labs.kin; frame/roomsCommands.ts): "Open … in the Browser", "Open … in the Editor" and "Open … in Notes", one row per
  // page the chat in front cited and per file or note it made or changed, named by its row's id.
  const kinFound = [...kinPagePaletteCommands(), ...kinFilePaletteCommands(), ...kinNotePaletteCommands()];
  return [
    ...PALETTE_COMMANDS,
    // Kin (labs.kin; frame/roomsCommands.ts): "Stack 3 tabs from the … thread", one row per loose set the tray lists, named by its key.
    ...kinLoosePaletteCommands(),
    // Kin (labs.kin; frame/roomsCommands.ts, round two hundred and seventy-six): the loose tray's "Not now" for each of those sets.
    ...kinNotNowPaletteCommands(),
    ...kinFound,
    // Kin (labs.kin; frame/roomsCommands.ts, rounds two hundred and seventy-three to two hundred and eighty-five): "Reopen …" and
    // "Open … in Notes" for closed tabs and notes, "Open … beside this" and "Show … in the window …" for the relatives of what
    // is in front, named by each relative's key; round two hundred and eighty-eight: in one list, nearest relative first, with
    // none that reads the same as a row above.
    ...kinRelativePaletteCommands(kinFound),
    // Projects (labs.projects; frame/projectsCommands.ts): one row per project.
    ...projectPaletteCommands(),
    // Pages across workspaces (labs.pagesacross; frame/acrossCommands.ts): one row per workspace the tab in front can move to.
    ...acrossPaletteCommands(),
    // Mise en place (labs.mise; frame/miseCommands.ts): the desks of the moment and Put the panes back.
    ...misePaletteCommands(),
    // The next thing (labs.nextthing; frame/nextThingCommands.ts): the one suggestion of the moment, and Not now.
    ...nextThingPaletteCommands(),
    // Who is here (frame/peopleCommands.ts): go to or follow a teammate who has something open.
    ...peoplePaletteCommands(),
    // The Activity page (frame/activityPageCommands.ts): one day, one week beside the last, and each saved view.
    ...activityPagePaletteCommands(),
    // Collections of apps in the Library (frame/collectionCommands.ts).
    ...collectionPaletteCommands(),
    // The apps this team made, in the Library (frame/madeCommands.ts).
    ...madePaletteCommands(),
    // First-week steps (state/firstWeek.ts; frame/firstWeekCommands.ts): the one step to take now, and Not now.
    ...firstWeekPaletteCommands(),
    // Intent tiling (labs.intenttile; frame/intentTileCommands.ts): open the field, and Undo arrangement.
    ...intentTilePaletteCommands(),
    // Seasons (labs.seasons; frame/seasonsCommands.ts): change season, go back one step, edit seasons.
    ...seasonsPaletteCommands(),
    // Lanes (labs.lanes; frame/lanesCommands.ts): the room you are in as lanes or a list, open a lane, add one.
    ...lanesPaletteCommands(),
    // Fork the moment (labs.fork; frame/forkCommands.ts): Fork from here while Tape's scrubber is on a moment, and
    // Keep fork, Back and Close fork while you are in a fork you have not kept.
    ...forkPaletteCommands(),
    // Shared items (frame/discussionCommands.ts): Discuss, Hand over and Copy link, for what the pane in front shows.
    ...discussionPaletteCommands(),
    // What the item in front belongs with in other apps (frame/LinkedButton.tsx).
    ...linkedPaletteCommands(),
    // The team shelf (frame/shelfCommands.ts): keep or take off what the pane in front shows, and open what is on it.
    ...shelfPaletteCommands(),
    // Go to a space of the sidebar by its name (frame/spacesCommands.ts).
    ...spacePaletteCommands(),
    // The person's sets of sidebar widgets (frame/widgetSetCommands.ts): show one, or keep the widgets there now.
    ...widgetSetPaletteCommands(),
    // Settings profiles (frame/profileCommands.ts): switch to one by its name, the next one, undo, and make one.
    ...profilePaletteCommands(),
    // Each of the person's own widgets, its card beside the list (frame/widgetGlanceCommands.ts).
    ...widgetPaletteCommands(),
    // Keep a widget on screen (labs.keepwidget; frame/keptCommands.ts).
    ...keptPaletteCommands(),
    // Taking a starter set out again (frame/starterCommands.ts).
    ...starterPaletteCommands(),
    // Tab for the desk (labs.desktab; frame/deskTabCommands.ts): finish or ignore the repeated move of the moment.
    ...deskTabPaletteCommands(),
    ...otherWorkspaces().map((w) => ({
      name: `${WORKSPACE}${w.context.workspace}`, title: `Switch to workspace: ${w.label}`, sub: isTeamWorkspace(w.context) ? "Team workspace" : "Personal workspace", icon: "layers",
      keywords: ["workspace", "switch", "go", "profile", "space", ...w.label.toLowerCase().split(/\s+/)],
      available: () => !isRuntimeWindow,
    })),
    // Another workspace in a pane beside what is in front (D103); this window stays where it is.
    ...otherWorkspaces().map((w) => ({
      name: `${WORKSPACE_BESIDE}${w.context.workspace}`, title: `Show beside this: ${w.label}`, sub: "An app of that workspace in a pane of its own; you stay in this one", icon: "beside",
      keywords: ["workspace", "beside", "split", "side by side", "another", "pane", ...w.label.toLowerCase().split(/\s+/)],
      available: () => canSplitWorkspaces.value,
    })),
    ...savedLayouts.value.map((s) => ({
      name: `${SAVED}${s.id}`, title: s.kind === "recipe" ? `New workspace from template: ${s.name}` : `Apply layout: ${s.name}`, sub: layoutHint(s), icon: s.kind === "structure" ? "columns" : "layers",
      keywords: ["layout", "saved", "apply", "arrangement", ...(s.kind === "recipe" ? ["recipe", "template", "workspace", "launch"] : []), ...(s.pinned ? ["pinned"] : []), ...s.name.toLowerCase().split(/\s+/)],
      available: () => layoutMode.value === "shell",
    })),
  ];
}

/** Run a command by name. Returns false for a name that is not one. */
export function runCommand(name: string): boolean {
  recordLabCommand(name);
  if (name.startsWith(PROJECT_OPEN)) return runProjectCommand(name);
  if (name.startsWith(ACROSS_MOVE)) return runAcrossCommand(name);
  if (name.startsWith(SAVED)) {
    const id = name.slice(SAVED.length);
    if (!savedLayouts.value.some((s) => s.id === id)) return false;
    openOnStage(() => { applySavedLayout(id); });
    return true;
  }
  if (name.startsWith(WORKSPACE_BESIDE)) {
    const w = otherWorkspaces().find((x) => x.context.workspace === name.slice(WORKSPACE_BESIDE.length));
    return !!w && canSplitWorkspaces.peek() && !!openOtherWorkspace({ context: w.context });
  }
  if (name.startsWith(WORKSPACE)) return switchToWorkspace(name.slice(WORKSPACE.length));
  // "Layouts I had" (labs.recall; frame/recallCommands.ts): bring back a recorded layout.
  if (name.startsWith(RECALL_PREFIX)) return runRecallCommand(name);
  // "Things I had" (labs.recall): open one remembered view again, found by what stood beside it.
  if (name.startsWith(RECALL_THING_PREFIX)) return runRecallThingCommand(name);
  // Kin (labs.kin; frame/roomsCommands.ts): stack one loose set, looked for again by its key.
  if (name.startsWith(KIN_LOOSE_PREFIX)) return runKinLooseCommand(name);
  // Kin (labs.kin; frame/roomsCommands.ts): the loose tray's Not now for one set, looked for again by its key.
  if (name.startsWith(KIN_NOT_NOW_PREFIX)) return runKinNotNowCommand(name);
  // Kin (labs.kin; frame/roomsCommands.ts): open a page the chat in front cited, looked for again by its row's id.
  if (name.startsWith(KIN_PAGE_PREFIX)) return runKinPageCommand(name);
  // Kin (labs.kin; frame/roomsCommands.ts): open a file the chat in front made or changed, looked for again by its row's id.
  if (name.startsWith(KIN_FILE_PREFIX)) return runKinFileCommand(name);
  // Kin (labs.kin; frame/roomsCommands.ts): open a note the chat in front made, looked for again by its row's id.
  if (name.startsWith(KIN_NOTE_PREFIX)) return runKinNoteCommand(name);
  // Kin (labs.kin; frame/roomsCommands.ts): reopen a closed tab, or open a closed note, related to what is in front.
  if (name.startsWith(KIN_REOPEN_PREFIX) || name.startsWith(KIN_CLOSED_NOTE_PREFIX)) return runKinClosedCommand(name);
  // Kin (labs.kin; frame/roomsCommands.ts): open one relative of what is in front beside it, looked for again by its key.
  if (name.startsWith(KIN_BESIDE_PREFIX)) return runKinBesideCommand(name);
  // Kin (labs.kin; frame/roomsCommands.ts): bring forward the window that holds a related tab, looked for again by its key.
  if (name.startsWith(KIN_WINDOW_PREFIX)) return runKinWindowCommand(name);
  // Mise en place (labs.mise; frame/miseCommands.ts): set a desk up, or put the panes back.
  if (name.startsWith(MISE_PREFIX) || name === MISE_PUT_BACK) return runMiseCommand(name);
  // The next thing (labs.nextthing; frame/nextThingCommands.ts).
  if (name === NEXT_DO || name === NEXT_NOT_NOW) return runNextThingCommand(name);
  // Who is here (frame/peopleCommands.ts): go to a teammate, follow them, or stop.
  if (name.startsWith(PEOPLE_PREFIX)) return runPeopleCommand(name);
  if (name.startsWith(ACTIVITY_PREFIX)) return runActivityCommand(name);
  if (name.startsWith(COLLECTION_PREFIX)) return runCollectionCommand(name);
  if (name.startsWith("made.")) return runMadeCommand(name);
  // First-week steps (state/firstWeek.ts; frame/firstWeekCommands.ts).
  if (name === FIRST_WEEK_DO || name === FIRST_WEEK_SKIP) return runFirstWeekCommand(name);
  // Start by goal (frame/goalCommands.ts): the goal's apps, side by side.
  if (name.startsWith(GOAL_PREFIX)) return runGoalCommand(name);
  // Intent tiling (labs.intenttile; frame/intentTileCommands.ts): arrange for the words typed, or undo that.
  if (name.startsWith(TILE_PREFIX) || name === TILE_UNDO || name === TILE_OPEN) return runIntentTileCommand(name);
  // Seasons (labs.seasons; frame/seasonsCommands.ts).
  if (name.startsWith(SEASON_PREFIX) || name === SEASON_BACK || name === SEASON_EDIT) return runSeasonsCommand(name);
  // Lanes (labs.lanes; frame/lanesCommands.ts).
  if (name.startsWith(LANES_PREFIX) || name === LANES_SHOW || name === LANES_LIST || name === LANES_ADD || name === LANES_PANES || name === LANES_ZIP || name === LANES_PANES_OFF) return runLanesCommand(name);
  // Fork the moment (labs.fork; frame/forkCommands.ts).
  if (FORK_NAMES.includes(name)) return runForkCommand(name);
  // Shared items (frame/discussionCommands.ts).
  if (name === LINKED_COMMAND) return runLinkedCommand();
  if (DISCUSSION_NAMES.includes(name)) return runDiscussionCommand(name);
  // The team shelf (frame/shelfCommands.ts).
  if (name.startsWith(SHELF_PREFIX)) return runShelfCommand(name);
  // A team's item found in the launcher (frame/teamFindCommands.ts).
  if (name.startsWith(TEAM_PREFIX)) return runTeamCommand(name);
  if (name.startsWith(WIDGET_SHOW_PREFIX)) return runWidgetShow(name);
  if (name.startsWith(KEEP_PREFIX) || name.startsWith(UNKEEP_PREFIX)) return runKeptCommand(name);
  if (name.startsWith(SPACE_PREFIX)) return runSpaceCommand(name);
  // Settings profiles (frame/profileCommands.ts).
  if (name.startsWith(PROFILE_PREFIX)) return runProfileCommand(name);
  // Sets of sidebar widgets (frame/widgetSetCommands.ts).
  if (name.startsWith(WIDGET_SET_PREFIX) || name === WIDGET_SET_KEEP) return runWidgetSetCommand(name);
  if (name.startsWith(STARTER_PREFIX)) return runStarterCommand(name);
  // Tab for the desk (labs.desktab; frame/deskTabCommands.ts).
  if (DESKTAB_NAMES.includes(name)) return runDeskTabCommand(name);
  const run = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (run) run();
  return Boolean(run);
}

// ---------------------------------------------------------------- an app's own thread: review and answer in place
// The host lets only the shell decide requests. These keep that: an app may open the review of its own request (the person
// still decides in the shell's dialog) and answer a question it asked itself; nothing else is ever decided for it.

/** The pending request `id`, from the shell's list (fetched again once when it is not there yet). */
async function pendingRequest(id: string) {
  let r = pendingRequests.value.find((x) => x.id === id);
  if (!r) {
    try { await refreshRequests(); } catch { /* offline: what we have is all there is */ }
    r = pendingRequests.value.find((x) => x.id === id);
  }
  return r;
}

/** Canvas shows what the Agent asks on a chat's own board (Labs: Live board) and on its live cards (Labs: Cards from your other apps). With either on, a press there is the person's answer to it. */
async function askPlace(appId: string): Promise<AskPlace> {
  if (appId !== CANVAS_APP) return {};
  const on = async (app: string, key: string): Promise<boolean> => { try { return (await api.settings(app))[key] === true; } catch { return false; } };
  return { forAgent: (await on(AGENT_APP, "labsLiveBoard")) || (await on(CANVAS_APP, "labsThings")) };
}

/** "Review" in an app's thread: the review dialog opens over the current pane for that app's own request; otherwise the Requests page. */
export async function reviewFromApp(ctx: Pick<FrameCtx, "appId">, msg: { requestId: string }): Promise<void> {
  const r = await pendingRequest(msg.requestId);
  if (r && requestFrom(r, ctx.appId, await askPlace(ctx.appId))) reviewRequestId.value = r.id;
  else navigate(`requests/${msg.requestId}`);
}

/** An app answers (or cancels) a question it asked, right in its thread (Canvas: one the Agent asked, on its board). Checked by `questionDecision`; refusals say why. */
export async function answerFromApp(ctx: FrameCtx, msg: QuestionAnswerMsg): Promise<void> {
  const reply = (ok: boolean, error?: string) => {
    if (msg.id) post(ctx, { type: "question.answer.result", re: msg.id, ok, ...(error ? { error: error.slice(0, 300) } : {}) });
    else if (!ok && error) toast(error, { icon: "warn" }); // nobody to tell in the frame: tell the person
  };
  const r = await pendingRequest(msg.requestId);
  const d = questionDecision(r, msg, ctx.appId, await askPlace(ctx.appId));
  if (!d.ok) return reply(false, d.reason);
  try {
    await api.decide(r!.id, d.decision, undefined, undefined, d.answer);
    reply(true);
  } catch (e) {
    // A refusal is said in the card's plain words (TRUST-HOST.md "Decide"), here and in the thread that asked.
    reply(false, refusalWords(e, explain));
  }
  try { await refreshRequests(); } catch { /* the event stream refreshes it too */ }
}

handleCentrally("request.review", (ctx, msg) => { void reviewFromApp(ctx, msg); });
handleCentrally("question.answer", (ctx, msg) => { void answerFromApp(ctx, msg); });

/** Ask the agent app a question from the bar: in its view beside what is open, once. */
export function askAgent(text: string): boolean {
  const ag = agentApp.value;
  if (!ag) { toast("Install an agent app to ask it things.", { icon: "agent" }); return false; }
  openView({ appId: ag.id, params: { prompt: text, source: "palette" }, placement: "beside" });
  // An open view has the question from `openView` (`view.params`). Handing it to Mini's Agent a second time asked it twice, and
  // once more in every other Agent view. Another agent app may know only `palette.ask`.
  if (ag.id !== MINI.agent) for (const f of framesOf(ag.id)) if (f.ready) post(f, { type: "command", name: "palette.ask", args: { text } });
  return true;
}

/** Execute an item dispatched from the standalone global floating palette inside the main shell window. */
export function handlePaletteDispatch(payload: Record<string, unknown>): void {
  const kind = typeof payload.kind === "string" ? payload.kind : "";
  // Something of this window by its id, or done here with nothing brought forward (palette/linkAnswers.ts).
  if (payload.quiet === true || kind === "need" || kind === "change" || kind === "notice") { void import("./palette/linkAnswers").then((m) => m.runFromLauncher(payload), failToast); return; }
  if (kind === "command" && typeof payload.command === "string") {
    runCommand(payload.command);
    return;
  }
  if (kind === "route" && typeof payload.route === "string") {
    // A setting found in the floating bar names its row, as it does in the window's own bar.
    if (typeof payload.row === "string" && payload.route.startsWith("settings/")) openCore("settings", payload.route.slice("settings/".length), { row: payload.row, rowAt: Date.now() });
    else navigate(payload.route);
    return;
  }
  if (kind === "view" && typeof payload.appId === "string") {
    openView({
      appId: payload.appId,
      ...(typeof payload.viewId === "string" ? { viewId: payload.viewId } : {}),
      ...(payload.params !== undefined ? { params: payload.params } : {}),
      ...(payload.placement === "beside" ? { placement: "beside" as const } : {}),
    });
    return;
  }
  if (kind === "openUrl" && typeof payload.url === "string") {
    openUrl(payload.url, typeof payload.appId === "string" ? payload.appId : undefined);
    return;
  }
  if (kind === "agent" && typeof payload.text === "string") {
    askAgent(payload.text);
    return;
  }
  // Something done with a found thing from its Actions menu there (palette/hitActions.ts).
  if (kind === "hit") {
    void import("./palette/hitRun").then((m) => m.runHitPayload(payload), failToast);
    return;
  }
  // "Send to…" pressed there: the chooser is in this window (palette/sendTo.ts).
  if (kind === "send") { void import("./palette/sendTo").then((m) => m.runSendPayload(payload), failToast); return; }
  // A question with things of the person's own in it, asked there with "@" (palette/mentionRun.ts).
  if (kind === "about") { void import("./palette/mentionRun").then((m) => m.runMentionPayload(payload), failToast); return; }
  // A command of the person's own that does several things (picker/steps.ts).
  if (kind === "steps") { void import("./picker/stepsRun").then((m) => m.runStepsPayload(payload), failToast); return; }
  // Something new to make (palette/make.ts), picked in the floating launcher.
  if (kind === "make") { void import("./palette/makeRun").then((m) => m.runMakePayload(payload), failToast); return; }
  // Something done with a reminder there (palette/reminders.ts): the toast and its Undo are in this window.
  if (kind === "reminder") { void import("./palette/reminderRun").then((m) => m.runReminderPayload(payload), failToast); return; }
  // The same for several picked at once (palette/groupActions.ts).
  if (kind === "hits") {
    void import("./palette/groupRun").then((m) => m.runGroupPayload(payload), failToast);
    return;
  }
  if (kind === "action" && typeof payload.actionId === "string") {
    const input = payload.input && typeof payload.input === "object" && !Array.isArray(payload.input) ? (payload.input as Record<string, unknown>) : {};
    const title = typeof payload.title === "string" ? payload.title : payload.actionId;
    // `asked`: the standalone bar's confirm step ran it (its second press). It can only make a recorded step ask more, never less.
    void runDispatchedAction(payload.actionId, input, title, { asked: payload.asked === true, made: readQuickMade(payload.quick) });
  }
}

/**
 * Run an app action the way a palette dispatch does: through the host's ordinary path (its rules and approvals apply), told to
 * Recipes by doing, with the usual toasts. Resolves with the host's answer, or null when the call failed. Spoken commands run their
 * Focus block and other plain actions through this too, so it can keep the answer's undo (frame/sayItRun.ts). `asked`: the bar's
 * confirm step ran it, so Recipes by doing keeps it as a step that asks again.
 */
export async function runDispatchedAction(actionId: string, input: Record<string, unknown>, title: string, opts: { asked?: boolean; made?: QuickMade | null } = {}): Promise<InvokeResponse | null> {
  let r: InvokeResponse;
  const owner = apps.peek().find((x) => x.manifest.actions?.some((a) => a.id === actionId));
  if (owner) showForAction({ appId: owner.id, id: actionId });
  sayStarts(opts.made);
  try { r = await api.invoke({ action: actionId, input }); } catch (e) { failToast(e); return null; }
  // Recipes by doing (labs.recdo): kept only while the person is recording (state/recdoStore.ts looks the action up).
  void noteRecdoAction({ id: actionId, title }, input, r.status, !!opts.asked);
  const made = r.status === "ok" && opts.made ? madeNotice(opts.made, r.output) : null;
  const info = owner?.manifest.actions?.find((a) => a.id === actionId);
  const read = r.status === "ok" && !made && !shownAlready(r.output) && owner && info ? readSaid({ ...info, title, appId: owner.id, appName: owner.manifest.name } as ActionInfo, input, r.output) : null;
  if (made) toast(made.text, made.more);
  else if (read) toast(read.text, read.more);
  else if (r.status === "ok") {
    if (!shownAlready(r.output)) toast(saidOf(r.output) ?? `${title}: done.`, { icon: "check" });
  } else if (r.status === "pending") {
    void refreshRequests().catch(() => {});
    const request = r.request;
    toast(`${title} is waiting for approval.`, { icon: "shield", private: true, action: "Review", onAction: () => { reviewRequestId.value = request; } });
  } else {
    toast(r.error?.message ?? "That action was denied.", { icon: "warn" });
  }
  return r;
}
