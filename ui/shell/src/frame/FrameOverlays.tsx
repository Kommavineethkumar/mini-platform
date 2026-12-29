// What floats over a window's panes: dialogs, sheets, the palette, toasts and the two live regions. The main window's frame
// (Frame.tsx) and a runtime window (PopWindow.tsx) both mount it, so it lives apart from either: a runtime window's chunk
// then does not pull the main frame in, and the frame does not pull the runtime window in.
import { useEffect } from "preact/hooks";
import { lazyComponent } from "./lazy";
import { confirmDlg, incomingReviewId, moveDialogFor, newWorkspaceOpen, paletteOpen, reviewRequestId, shortcutsOpen, toast } from "../state/store";
import { updateReview } from "../state/updates";
import { recipeLaunchId, recipeSaveOpen } from "../state/savedLayouts";
import { menubarCustomizeOpen } from "../state/glanceBoot";
import { appReview } from "../state/inbox";
import { keepRequest } from "../state/keepApp";
import { walkOpen } from "../state/inboxWalk";
import { switchSheet } from "../state/islandSwitch";
import { launcher, launcherOpen } from "../state/launcher";
import { barsPicker } from "../state/bars";
import { closeSwitcher, switcherOpen } from "../state/switcher";
import { connectModelAsk } from "../state/connectModel";
import { stainKeptAsk } from "../state/stainKeptAsk";
import { workspaceEdit } from "../state/workspaceEdit";
import { folderSetup } from "../state/workspaceFolder";
import { assertiveText, politeText } from "../state/announce";
import { discussionSheet, wireDiscussions } from "../state/itemDiscussions";
import { helpSheet } from "../state/firstDayStore";
import { canDoSheet } from "../state/canDoStore";
import { stepsSheet } from "../state/firstStepsStore";
import { missingSheet } from "../state/stepsMissingStore";
import { handSheet } from "../state/handWorkStore";
import { teamSheet, wireAbout } from "../state/aboutStore";
import { wireWords, wordsSheet } from "../state/teamWordsStore";
import { rolesSheet } from "../state/appRolesStore";
import { seeSheet } from "../state/whoCanSeeStore";
import { guestsSheet } from "../state/guestsStore";
import { choosingApp } from "../state/inboxApps";
import { askSheet, wireAsk } from "../state/whoToAskStore";
import { goalsSheet } from "../state/goalsStore";
import { wireAsked } from "../state/askedRoom";
import { formsSheet, wireForms } from "../state/madeFormsOpen";
import { addSheet, wireAdd } from "../state/addOpen";
import { appAsksSheet } from "../state/appAsksOpen";
import { wireAppUse } from "../state/appUse";
import { builderAnswered } from "../state/builderHook";
import { pollsSheet, wirePolls } from "../state/pollsStore";
import { looksSheet, wireLooks } from "../state/lookBackStore";
import { shapeSheet, starterSheet, storySheet } from "../state/starters";
import { wireTakenBack } from "../state/takenBack";
import { activitySheet, wireActivity } from "../state/teamActivity";
import { rulesSheet, wireRules } from "../state/teamRulesOpen";
import { remindSheet, wireRecordDue } from "../state/recordDueOpen";
import { wireRecordLinks } from "../state/recordLinksOpen";
import { linkedSheet, wireLinkedItems } from "../state/linkedItems";
import { shelfSheet, wireShelf } from "../state/teamShelf";
import { wireAlone } from "../state/teamSize";
import { wireStatus } from "../state/teamStatus";
import { wireZone } from "../state/teamZone";
import { wireTitles } from "../state/titleFollow";
import { whenIdle } from "../state/idle";
import { AppContextMenu, ConfirmDialog, MoveDialog, NewWorkspaceDialog, OcclusionLayer, QuickStyleMount, RequestReview, ShortcutsSheet, Toasts } from "./Overlays";
import { ShareLayoutDialog } from "./ShareLayoutDialog";
import { PassingPaperMount } from "./PassingPaper";
import { PaneTouchMount } from "./PaneTouch"; // What it can touch, from a pane's View options (labs.touch)
import { CairnMount } from "./Cairn";
import { RewindDeskMount, TapePreviewMount } from "./DeskTape";
import { RoomAskCardMount } from "./RoomAskCard"; // also answers the bridge message `room.ask` (Customs, labs)
import { GlanceAwayMount } from "./GlanceSafe";
import { QuietAccountMount } from "./QuietHour";
import { FocusDigestMount, FocusSheetMount } from "./FocusDim";
import { ZoomDeskMount } from "./ZoomDesk";
import { SayItMount } from "./SayItBar";
import { RecdoMount } from "./Recdo";
import { DeskTabMount } from "./DeskTab";
import { keptShown } from "../state/keptWidgets"; // widgets kept on screen (labs.keepwidget)
import { RoomsSheetMount } from "./TabletRooms";
import { PaneFanMount } from "./PhoneShell"; // The shell at phone widths: the commands fan (labs.phoneshell)
import { PhoneHomeMount } from "./PhoneHome"; // The shell at phone widths: the home screen, the Rooms miniature (labs.phoneshell)
import { CueSheetMount } from "./CueSheet";
import { returnFocus } from "./focusReturn";
import { OverlayGuard } from "./OverlayGuard";
import { PaletteEarly, barOrigin, forgetBarOrigin } from "./palette/early";
import { FrameOpensOverlay } from "./FrameOpensOverlay"; // ?perf=1: the last app opens as a table
import { WelcomeTourMount } from "./WelcomeTour"; // Replay tour (flow ONB-15)
import { BringInMount } from "./bringIn/Mount"; // Bring something in: the sheet, and a file dropped on an empty pane
import { PastedHandMount } from "./PastedHand"; // Copy as call: where a pasted line's action lives (labs.copycall)
import { PastedPerformMount } from "./PastedPerform"; // Copy as call: the hand that performs a pasted line on its button (labs.copycall)
import { ContactPickMount } from "./ContactPick";
import { PlaceCopyMount } from "./PlaceCopyPanel"; // Copy to another workspace (labs)
import { AcrossPickMount } from "./sidebar/AcrossMenu"; // Move tabs to another workspace (labs.pagesacross)
import { wireProjectPins } from "../state/projectPins";
import { workCard } from "./moveWorkFrames"; // Move or copy to another workspace
import { itemPick, wireItemPick } from "./itemPickFrames";
import { ProjectPickMount } from "./sidebar/ProjectPanels"; // Projects (labs.projects)
import { EnvironmentSheetMount } from "./sidebar/ProjectEnvironment";
import { ProjectAsksMount } from "./sidebar/ProjectAsks";
import { ProjectShareMount } from "./sidebar/ProjectShare";
import { carrySheet } from "../state/projectsStore";
import { MakeStackMount } from "./sidebar/MakeStack"; // "Make a stack…" (flow TAB-05)
import { RenameTabMount } from "./sidebar/RenameTab"; // "Rename tab…"
import { setAsk } from "../state/mySetsStore"; // a set of sidebar widgets: its name and its times
import { TileGhost } from "./sidebar/Spaces"; // an app, a folder or a space of the sidebar while it is carried
import { spaceAsk } from "../state/spaces"; // a space or a folder of the sidebar: its name, look and apps
import { choiceAsk } from "../state/widgetOptions"; // what a placed widget shows
import { MoltMount } from "./Molt"; // An open app's new version changes in place (labs.molt)
// Stain (labs): "What Stain kept" for a press on a mark in a Notes or Editor Preview (frame/stainNotes.ts checks the press).
// Already in this chunk: the approval card opens the same sheet (frame/ApprovalCard.tsx).
import { closeWidgetGlance, widgetGlanceOpen } from "../state/widgetGlance";
import { comingSheet } from "../state/comingStore";
import { wireAwayDays } from "../state/awayDays";
import { awaySheet, wireCover } from "../state/coverStore";
import { kickSheet } from "../state/kickOffStore";
import { weekSheet } from "../state/weekRecapStore";
import { wrapSheet } from "../state/wrapUpStore";
import { StainKeptAskSheet } from "../pages/settings/StainKept";
import { copySkillRequest } from "../state/skillCopy";

const MoveWorkMount = lazyComponent(() => import("./MoveWork").then((m) => m.MoveWorkMount));
const IncomingReview = lazyComponent(() => import("./IncomingReview").then((m) => m.IncomingReview));
const CopySkillToPersonal = lazyComponent(() => import("./CopySkillToPersonal").then((m) => m.CopySkillToPersonal));
const WidgetSetDialogs = lazyComponent(() => import("./sidebar/WidgetSetDialogs").then((m) => m.WidgetSetDialogs));
const SpaceDialogs = lazyComponent(() => import("./sidebar/SpaceDialogs").then((m) => m.SpaceDialogs));
const WidgetChoices = lazyComponent(() => import("./WidgetChoices").then((m) => m.WidgetChoices));
const UpdateReview = lazyComponent(() => import("./UpdateReview").then((m) => m.UpdateReview));
const RecipeLaunchDialog = lazyComponent(() => import("./RecipeLaunchDialog").then((m) => m.RecipeLaunchDialog));
const RecipeSaveDialog = lazyComponent(() => import("./RecipeSaveDialog").then((m) => m.RecipeSaveDialog));
const KitMount = lazyComponent(() => import("./KitDialogs").then((m) => m.KitMount));
// What joining an organisation did, once per workspace, and its suggested apps (flows ACC-03, ACC-06).
const JoinAppsMount = lazyComponent(() => import("../pages/common/JoinApps").then((m) => m.JoinAppsMount));
// The sidebar's workspace menu: rename or remove the open workspace, with the dialogs Settings › Workspaces has.
const FolderSetup = lazyComponent(() => import("./FolderSetup").then((m) => m.FolderSetup));
const WorkspaceEditDialog = lazyComponent(() => import("../pages/settings/Workspaces").then((m) => m.WorkspaceEditDialog));
// Settings › Models' shortest ways to a model, over the app that asked (`settings {section: "models", connect}`).
const ConnectModelMount = lazyComponent(() => import("./ConnectModel").then((m) => m.ConnectModelMount));
const AppReview = lazyComponent(() => import("./AppReview").then((m) => m.AppReview));
const KeepApp = lazyComponent(() => import("../pages/library/KeepApp").then((m) => m.KeepAppNow));
const CarryProjectMount = lazyComponent(() => import("./CarryProject").then((m) => m.CarryProjectMount));
const BuilderDialog = lazyComponent(() => import("./BuilderDialog").then((m) => m.BuilderDialog));
const MenubarCustomize = lazyComponent(() => import("./MenubarCustomize").then((m) => m.MenubarCustomize));
const SwitchSheet = lazyComponent(() => import("./voice/SwitchSheet").then((m) => m.SwitchSheet));
// Until its code is here, a field takes the keyboard, so what is typed right after Ctrl+K is kept (palette/early.tsx).
const Palette = lazyComponent(() => import("./Palette").then((m) => m.Palette), PaletteEarly);
const ItemPick = lazyComponent(() => import("./ItemPick").then((m) => m.ItemPick));
const ItemDiscussion = lazyComponent(() => import("./ItemDiscussion").then((m) => m.ItemDiscussion));
const FirstDayDialog = lazyComponent(() => import("./FirstDayDialog").then((m) => m.FirstDayDialog));
const HandWorkDialog = lazyComponent(() => import("./HandWorkDialog").then((m) => m.HandWorkDialog));
const RemindRecordDialog = lazyComponent(() => import("./RemindRecordDialog").then((m) => m.RemindRecordDialog));
const MeetTeamDialog = lazyComponent(() => import("./MeetTeamDialog").then((m) => m.MeetTeamDialog));
const TeamWordsDialog = lazyComponent(() => import("./TeamWordsDialog").then((m) => m.TeamWordsDialog));
const WhoToAskDialog = lazyComponent(() => import("./WhoToAskDialog").then((m) => m.WhoToAskDialog));
const GuestsDialog = lazyComponent(() => import("./GuestsDialog").then((m) => m.GuestsDialog));
const AppRolesDialog = lazyComponent(() => import("./AppRolesDialog").then((m) => m.AppRolesDialog));
const WhoCanSeeDialog = lazyComponent(() => import("./WhoCanSeeDialog").then((m) => m.WhoCanSeeDialog));
const CanDoDialog = lazyComponent(() => import("./CanDoDialog").then((m) => m.CanDoDialog));
const MissingStepDialog = lazyComponent(() => import("./MissingStepDialog").then((m) => m.MissingStepDialog));
const FirstStepsDialog = lazyComponent(() => import("./FirstStepsDialog").then((m) => m.FirstStepsDialog));
const ComingDialog = lazyComponent(() => import("./ComingDialog").then((m) => m.ComingDialog));
const AwayDialog = lazyComponent(() => import("./AwayDialog").then((m) => m.AwayDialog));
const KickOffDialog = lazyComponent(() => import("./KickOffDialog").then((m) => m.KickOffDialog));
const WrapUpDialog = lazyComponent(() => import("./WrapUpDialog").then((m) => m.WrapUpDialog));
const WeekDialog = lazyComponent(() => import("./WeekDialog").then((m) => m.WeekDialog));
const RulesDialog = lazyComponent(() => import("./RulesDialog").then((m) => m.RulesDialog));
const GoalsDialog = lazyComponent(() => import("./GoalsDialog").then((m) => m.GoalsDialog));
const InboxAppDialog = lazyComponent(() => import("./InboxAppDialog").then((m) => m.InboxAppDialog));
const InboxWalk = lazyComponent(() => import("./InboxWalk").then((m) => m.InboxWalk));
const MadeFormsDialog = lazyComponent(() => import("./MadeFormsDialog").then((m) => m.MadeFormsDialog));
const AddToAppDialog = lazyComponent(() => import("./AddToAppDialog").then((m) => m.AddToAppDialog));
const PollsDialog = lazyComponent(() => import("./PollsDialog").then((m) => m.PollsDialog));
const AppAsksDialog = lazyComponent(() => import("./AppAsksDialog").then((m) => m.AppAsksDialog));
const LookBackDialog = lazyComponent(() => import("./LookBackDialog").then((m) => m.LookBackDialog));
const StoryDialog = lazyComponent(() => import("./StoryDialog").then((m) => m.StoryDialog));
const KeepShapeDialog = lazyComponent(() => import("./KeepShapeDialog").then((m) => m.KeepShapeDialog));
/** Start a place with a set of first items. */
const StarterDialog = lazyComponent(() => import("./StarterDialog").then((m) => m.StarterDialog));
const TeamShelf = lazyComponent(() => import("./TeamShelf").then((m) => m.TeamShelf));
const LinkedItems = lazyComponent(() => import("./LinkedItems").then((m) => m.LinkedItems));
const TeamActivity = lazyComponent(() => import("./TeamActivity").then((m) => m.TeamActivity));
// Widgets at a glance (labs.widgetglance)
const WidgetGlance = lazyComponent(() => import("./WidgetGlance").then((m) => m.WidgetGlance));
const KeptWidgetsMount = lazyComponent(() => import("./KeptWidgets").then((m) => m.KeptWidgetsMount));
const Launcher = lazyComponent(() => import("./Launcher").then((m) => m.Launcher));
const BarsPicker = lazyComponent(() => import("./bars/BarsPicker").then((m) => m.BarsPicker));
const Switcher = lazyComponent(() => import("./switcher/Switcher").then((m) => m.Switcher));

/** A shared item's discussion, in any window that shows one. What the team has said is read once the window is quiet. */
function DiscussionMount() {
  useEffect(() => whenIdle(wireDiscussions), []);
  return discussionSheet.value ? <ItemDiscussion /> : null;
}

/** Choosing one of the team's items for the app that asked, in any window that shows apps. */
function ItemPickMount() {
  useEffect(wireItemPick, []);
  useEffect(wireProjectPins, []);
  const at = itemPick.value;
  return at && <ItemPick key={`${at.ctx.itemId} ${at.id}`} at={at} />;
}

/** The team shelf, in any window. What is on it is read once the window is quiet, and so is what teammates say of themselves and what time it is for them. */
function ShelfMount() {
  useEffect(() => whenIdle(() => { wireShelf(); wireTitles(); wireStatus(); wireAsk(); wireWords(); wireAbout(); wireAlone(); wireZone(); wireAsked(); wirePolls(); wireLooks(); }), []);
  useEffect(() => wireCover(), []);
  useEffect(() => wireAwayDays(), []);
  return shelfSheet.value ? <TeamShelf /> : null;
}

/** What an item belongs with in other apps, in any window. */
function LinkedMount() {
  useEffect(() => wireLinkedItems(), []);
  return linkedSheet.value ? <LinkedItems /> : null;
}

/** What changed in the team's items, in any window: read, and told, once the window is quiet. */
function ActivityMount() {
  useEffect(() => whenIdle(() => { wireActivity(); wireTakenBack(); }), []);
  return activitySheet.value ? <TeamActivity /> : null;
}

/** What people ask of an app that a teammate made, in any window; and whether such an app is used, told once a day. */
function AppAsksMount() {
  useEffect(() => whenIdle(wireAppUse), []);
  const said = builderAnswered.value;
  // Answered in the Builder: whoever asked gets a message.
  useEffect(() => {
    if (!said) return;
    builderAnswered.value = null;
    void import("../state/appAsksStore").then((m) => m.answeredInBuilder(said.appId, said.ask)).then(({ missed }) => { if (missed) toast("The answer is on the list, but not everyone could be sent a message.", { icon: "warn" }); }, () => toast("The answer is on the list, but Mini could not send it as a message.", { icon: "warn" }));
  }, [said]);
  return appAsksSheet.value ? <AppAsksDialog /> : null;
}

/** The team's rules: heard in every window, and looked at in the one that asks. */
function RulesMount() {
  useEffect(() => whenIdle(() => { wireRules(); wireRecordLinks(); wireForms(); wireRecordDue(); wireAdd(); }), []);
  return rulesSheet.value ? <RulesDialog /> : null;
}

/** The two always-present live regions `announce()` writes to (state/announce.ts). */
function LiveRegions() {
  return (
    <>
      <div class="sr-only" data-live="polite" role="status" aria-live="polite" aria-atomic="true">{politeText.value}</div>
      <div class="sr-only" data-live="assertive" role="alert" aria-live="assertive" aria-atomic="true">{assertiveText.value}</div>
    </>
  );
}

/** The search bar broke: it closes, and the keyboard goes back to where the person was. */
function closeBar() { paletteOpen.value = false; returnFocus(barOrigin()); forgetBarOrigin(); }

export function Overlays() {
  return (
    <>
      <OcclusionLayer />
      {keptShown.value.length > 0 && <KeptWidgetsMount />}
      {paletteOpen.value && <OverlayGuard name="Search" close={closeBar}><Palette /></OverlayGuard>}
      <SayItMount />
      <RecdoMount />
      <DeskTabMount />
      {menubarCustomizeOpen.value && <MenubarCustomize onClose={() => { menubarCustomizeOpen.value = false; }} />}
      {switchSheet.value && <SwitchSheet />}
      {launcherOpen.value && <OverlayGuard name="All apps" close={launcher.hide}><Launcher /></OverlayGuard>}
      {barsPicker.value && <OverlayGuard name="Sidebar and top bar" close={() => { barsPicker.value = false; }}><BarsPicker /></OverlayGuard>}
      {switcherOpen.value && <OverlayGuard name="Switch apps" close={closeSwitcher}><Switcher /></OverlayGuard>}
      {widgetGlanceOpen.value && <OverlayGuard name="Widgets at a glance" close={closeWidgetGlance}><WidgetGlance /></OverlayGuard>}
      <DiscussionMount />
      <ShelfMount />
      <LinkedMount />
      <ActivityMount />
      <RulesMount />
      <AppAsksMount />
      {starterSheet.value && <StarterDialog />}
      {shapeSheet.value && <KeepShapeDialog />}
      {storySheet.value && <StoryDialog />}
      {goalsSheet.value && <GoalsDialog />}
      {walkOpen.value && <InboxWalk />}
      {choosingApp.value && <InboxAppDialog />}
      {pollsSheet.value && <PollsDialog />}
      {formsSheet.value && <MadeFormsDialog />}
      {addSheet.value && <AddToAppDialog />}
      {looksSheet.value && <LookBackDialog />}
      {weekSheet.value && <WeekDialog />}
      {stepsSheet.value && <FirstStepsDialog />}
      {missingSheet.value && <MissingStepDialog />}
      {askSheet.value && <WhoToAskDialog />}
      {seeSheet.value && <WhoCanSeeDialog />}
      {rolesSheet.value && <AppRolesDialog />}
      {canDoSheet.value && <CanDoDialog />}
      {guestsSheet.value && <GuestsDialog />}
      {teamSheet.value && <MeetTeamDialog />}
      {wordsSheet.value && <TeamWordsDialog />}
      {handSheet.value && <HandWorkDialog />}
      {remindSheet.value && <RemindRecordDialog />}
      {kickSheet.value && <KickOffDialog />}
      {wrapSheet.value && <WrapUpDialog />}
      {comingSheet.value && <ComingDialog />}
      {awaySheet.value && <AwayDialog />}
      {helpSheet.value && <FirstDayDialog />}
      {shortcutsOpen.value && <ShortcutsSheet />}
      {stainKeptAsk.value && <StainKeptAskSheet />}
      {reviewRequestId.value && <RequestReview id={reviewRequestId.value} />}
      {incomingReviewId.value && <IncomingReview id={incomingReviewId.value} />}
      {updateReview.value && <UpdateReview />}
      {moveDialogFor.value && <MoveDialog id={moveDialogFor.value} />}
      {newWorkspaceOpen.value && <NewWorkspaceDialog />}
      {workspaceEdit.value && <WorkspaceEditDialog />}
      {folderSetup.value && <FolderSetup />}
      {connectModelAsk.value && <ConnectModelMount />}
      <MakeStackMount />
      <ProjectPickMount />
      <ContactPickMount />
      <PlaceCopyMount />
      {workCard.value && <MoveWorkMount />}
      <AcrossPickMount />
      <ItemPickMount />
      <EnvironmentSheetMount />
      <ProjectShareMount />
      <ProjectAsksMount />
      {carrySheet.value && <CarryProjectMount />}
      <RenameTabMount />
      {setAsk.value && <WidgetSetDialogs />}
      <TileGhost />
      {spaceAsk.value && <SpaceDialogs />}
      {choiceAsk.value && <WidgetChoices />}
      {recipeLaunchId.value && <RecipeLaunchDialog key={recipeLaunchId.value} id={recipeLaunchId.value} />}
      {recipeSaveOpen.value && <RecipeSaveDialog />}
      <KitMount />
      <JoinAppsMount />
      <ShareLayoutDialog />
      <PassingPaperMount />
      <PaneTouchMount />
      <CairnMount />
      <TapePreviewMount />
      <RewindDeskMount />
      <ZoomDeskMount />
      <RoomsSheetMount />
      <PhoneHomeMount />
      <PaneFanMount />
      <CueSheetMount />
      <BringInMount />
      {confirmDlg.value && <ConfirmDialog />}
      <RoomAskCardMount />
      <BuilderDialog />
      {copySkillRequest.value && <CopySkillToPersonal key={copySkillRequest.value.name} request={copySkillRequest.value} />}
      {appReview.value && <AppReview />}
      {keepRequest.value && <KeepApp />}
      <QuickStyleMount />
      <PastedHandMount />
      <PastedPerformMount />
      <WelcomeTourMount />
      <AppContextMenu />
      <MoltMount />
      <Toasts />
      <GlanceAwayMount />
      <QuietAccountMount />
      <FocusSheetMount />
      <FocusDigestMount />
      <FrameOpensOverlay />
      <LiveRegions />
    </>
  );
}
