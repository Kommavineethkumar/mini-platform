import type { ComponentChildren, ComponentType } from "preact";
import { createContext } from "preact";
import type { OpenTaskDraft, ReadOpenTaskDraft } from "./TaskSheet";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { MAKE_APP_LABEL, mini } from "@mini/sdk";
import { mineId } from "@mini/sdk/linked";
import { openTeamRules } from "./ViaPill";
import { MOVE_WORK_LABEL, followMoved, moveBoard, useArchived, useCanMoveBoard } from "./moveAway";
import { SHOW_TASK, shownId } from "@mini/sdk/showItem";
import { tellFirstDone } from "@mini/sdk/firstDone";
import type { Context } from "@mini/types";
import { userAddress, type Address } from "@mini/types";
import { Banner, AppIcon, Button, Chip, ChipGroup, Dialog, Dot, Empty, EmptyPanel, ErrorNote, Icon, IconButton, Kbd, MenuGroup, MenuItem, MenuSep, PageHead, Pill, Popover, Segmented, RollingNumber, Skeleton, inShell, mayShareHere, useListMotion, useMakeApp, useMenuGroups, useSettle, SETTLE_SM, Waiting } from "@mini/kit";
import { FILTERABLE, agentNames, assignedUserId, assigneeFromValue, assigneeName, assigneeValue, bare, canForce, inOrganisation, isAssignedTo, labelFilterDef, LABEL_FILTER, isBotTask, applyFieldFilter, applyFilter, cardFieldDefs, dayString, dueInfo, explain, fieldChoices, fieldsPatch, groupByColumn, indexFromY, isEmptyValue, missingRequired, moveLocal, placeNow, taskAbove, valueWords, visibleFields } from "./core";
import type { BlockedBy, BoardData, Column, Ctx, FieldDef, FieldValues, Filter, Milestone, Person, Task } from "./core";
import { apiFor, readBoardForInspection, whoAmI } from "./api";
import { useAskedLater } from "./useAskedLater";
import { notReached, offlineBoard, onlyHere, outOfIt, type Refusal } from "./offlineBoard";
import type { TaskTalk } from "./TaskTalk";
import { OfflineNote, RefusedNote, WaitingHere, WaitingMark, useOfflineNow } from "./OfflineNotes";
import { tellRecipes } from "./tellRecipes";
import { sentAwayAs, takeAway, waitingKey } from "./sendAway";
import { telling } from "./tellRoutines";
import { useSavedElsewhere } from "./savedElsewhere";
import { viewStore } from "./viewStore";
import { AssignedAgentPlanReview, BoardMentions, LaneBoard, DisplayMenu, PeriodPick, ShareDialog, ShortcutsDialog, RoundList, RoundNotice, RoundSetting, SelectBar, LinkedWork } from "./later";
import type { ReadPlanFeedbackDraft } from "./AssignedAgentPlanReview";
import type { CompletionReference, NewTask, TaskReview } from "./portal";
import { completionPending, type PendingCompletion } from "./completionPending";
import { BoardCollaboration, useBoardPresence } from "./Collaboration";
import { CardFaces, OpenBy, useOpenTasksBy } from "./presence";
import { boardDoneColumn, cutTo, reviewMoveReason } from "./core";
import { isBoardKey, taskLinkKey } from "./linkedTasks";
import { AssigneeMark, BlockedPill, BotRun, LabelPill, MilestoneBadge, NoMatches, ProgressMark, RiskPills, WorkPill } from "./parts";
import { CardField, FieldControl } from "./fields";
import { onSidebarActivate, syncSidebar } from "./sidebar";
import { openTasks, shownTask, type OpenTasks, type RowKind } from "./openTasks";
import type { DeletedTask } from "./personal";
import { PERSONAL_ME, VIEW_RUN_BUDGET_MS, declinePersonalWork, drivePersonalWork, personalBoard, personalKey, postPersonalHeld, startPersonalWork, type PersonalHeld } from "./personal";
import { useBoardSurface } from "./BoardSurface";
import { SURFACE_WRITER } from "./surface";
import { runPersonalTask, stopPersonalTask } from "./bots";
import { agentIsHere } from "./installed";
import { agentHandoff, mayHandOff, runBlockedReason, sharedHandoffReason } from "./handoff";
import type { HandoffContext } from "./handoff";
import { adjustProgress, agentGate, applyMilestone, blockedGate, canApproveRuns, dayLabel, isDay, leavesFirstColumnBlocked, milestoneOption, milestoneProgress, orderMilestones, shortDay } from "./plan";
import type { AgentGate, TimelineGroup } from "./plan";
import { POLL_LIVE_MS, POLL_PLAIN_MS, useLiveSync } from "./live";
import { QUICK_FILTERS, applyQuick, blockedByServer, openBlockers, quickCounts, searchTasks, toggleQuick } from "./triage";
import type { Quick } from "./triage";
import { historyKey } from "./boardHistory";
import { useBoardHistory } from "./useBoardHistory";
import { currentOf, estimatesOf, leftOf, stateOf, tasksIn, totalWords } from "./periods";
import { usePeriods } from "./usePeriods";
import { FieldRows, NotesStart, StepsBar } from "./CardParts";
import { PLAIN_LOOK, isPlainLook, type CardLook, type CardPart } from "./cardLook";
import { cardColor, colorChoices, colorKey, type CardColor } from "./cardColor";
import { BY_DUE, BY_LABEL, BY_MILESTONE, BY_PERSON, foldKey, laneKeyOf, lanesOf, placeInColumn, rowBack, rowChoices, stillIn, toLane, toggleFold, type Lane, type RowChange } from "./rows";
import { DEFAULT_PREFS, insightsKey, nextSort, nextView, parsePrefs, prefsKey, VIEW_ORDER } from "./table";
import type { Sort, ViewMode, ViewPrefs } from "./table";
import { edgeScroll, type EdgeScroll } from "@mini/sdk/dragging";
import { useBoardMotion, useLineGlide } from "./boardMotion";
import { UNDO_DELETE_MS, UNDO_MS, addedBack, addedLeft, addedWords, moveAnnouncement, planUndo, undoAnnouncement, undoFor, undoLive, undoMessage } from "./undo";
import type { UndoAdded, UndoDelete, UndoDue, UndoTitle, UndoProject, UndoStep } from "./undo";
import { offersTemplate, onlySamples, untouchedSample, type ProjectPlan } from "./projectPlan";
import type { ListItem, UnsureItem } from "./TasksFromList";
import { BringTasks, exportTasks, NoImport } from "./BringTasks";
import { IMPORT_VIA } from "./bringBoard";
import { isTyping, keyIntent, nearestIndex, stepIndex } from "./keys";
import { useKeepPlace } from "./keepPlace";
import { BlockedMoveDialog } from "./Blocked";
import { FinishedBar, useFinishedOffer } from "./FinishedOffer";
import { FreeButton, takesBack, timeOf, useDoneTime } from "./DoneTime";
import { leftSaid } from "./timeLeft";
import { reviewColumnOf, whoReviews } from "./reviewAsk";
import { holderSays } from "./TaskWaits";
import { applyKind, isDecision, reviewOverdue } from "./decisions";
import type { KindFilter } from "./decisions";
import { useBoardLabs } from "./useBoardLabs";
import { parseList } from "./listTasks";
import { pastedTasks, type PastedTasks } from "./pastedTasks";
import { appIconAt, originWords } from "./arrive";
import type { Origin } from "./arrive";
import { useArrivals, useTaskOrigins } from "./useArrivals";
import { firstWords, handOver } from "./room";
import { QuietChip, QuietChoice, QuietLine, useQuietCards } from "./QuietCards";
import { applyQuiet } from "./quiet";
import { SinceChip, SinceLine, SinceNotice, useSinceYou } from "./SinceYou";
import { seenKey } from "./since";
import { typedStore, useLeftWords } from "./typedWords";
import { AskQuiet, GoingBy, HowLine, useBoardGoing, useCommentsOnce } from "./AskProgress";
import { NewBy, NewMark, useNewComments } from "./NewComments";
import { useSavedViews } from "./SavedViewsControl";
import { tableShowing } from "./savedViews";
import { noticing, useAutoSteps, type Marks } from "./useAutoSteps";
import { factsOf, type Happened } from "./autoStep";
import { useTableEdits } from "./useTableEdits";
import { patchFor, withSet, type CellSet } from "./tableCells";
import { tidy, type GroupGives, type TableSetup } from "./tableSetup";
import { dateOrder } from "@mini/kit/src/quickAdd";
import { askedWith, formOfKey, requestFor, type RequestForm } from "./forms";
import type { RequestFormsProps } from "./RequestForms";
import { CameInButton, RequestBy, RequestChip, RequestMark, useRequestMarks } from "./requestMarks";
import { useForms } from "./useForms";
import { CardCover, CardCoverWords, CoverBy } from "./CardCover";
import { useCoverUi } from "./CoverPicker";
import { FollowBy, FollowChip, FollowMark, FollowTask, useFollows } from "./useFollows";
import { hearing, type Heard } from "./follows";
import { RoomCount, RoomPanel, useColumnRoom } from "./ColumnLimit";
import { columnRoomKey, overBy, overNote } from "./columnRoom";
import { boardSeed } from "./makeAppFrom";
import { makeAppThis } from "./makeAppThis";
import { olderDone, olderLabel } from "./doneFold";
import { copiedBefore } from "./copyTo";
import { copyNote, copyOf } from "./duplicate";
import { useDrawn, useSameProps } from "./drawn";
import { useViewPlace } from "@mini/kit/src/viewPlace";
import type { CopyFrom } from "./duplicate";
import { applyDue } from "./dueAhead";
import { InProjectChip, useInProject } from "./InProjectChip";
import { inProject } from "./inProject";
import { DueStrip, useDayTurn, useDueAhead } from "./DueStrip";
import { CardMenu, CardMenuButton, useCardMenu } from "./CardMenu";
import { RenameBox, RenameBy, type Renaming } from "./RenameCard";
import { useDueRead } from "./DueRead";
import { NewTaskWords, WhoCouldBe, useNewTaskWords } from "./NewTaskWho";
import "./cardRow.css";
import "./cardLook.css";
import { HereAlreadyList } from "./HereAlreadyList";
import { planSaid, useLinePlan, useTaskLine, type LineAdd, type LineOf, type LineSaid } from "./TaskLine"; // Labs
import { boardLabels, priorityField } from "./lineRead"; // Labs
import { QuickCatch } from "./QuickCatch";
import { everyWords, roundKey, ruleOf } from "./comesRound";
import { useRounds } from "./useRounds";
import { PickBox, useSeveral } from "./SelectBar";
import { ColumnMenu, asOnScreen, selectionTitle, talkInSession, useCreativeHere } from "./sessionTalk";
import { StepsBadge, stepsIn } from "./StepsBadge";
import type { Several } from "./SelectBar";
import type { DateBoard } from "./planDates";
import { confirms, mayHaveSaved, patchOf } from "./severalTasks";
import type { Change } from "./severalTasks";
import { TodayLine, useToday } from "./useToday";
import { useNoteTodos } from "./useNoteTodos";
import { picksOn, planParam, todayKey, todayTasks } from "./todayPicks";
import { addDayOf, addTo, knownLengths } from "./week";
import type { WeekCard } from "./WeekBoard";
import { readCalendar, type CalendarPrefs } from "./calendar";
import { LinkedCount } from "./WorkLinks";
import { TaskCode } from "./TaskCode";
import { ADD_WORK_SEEN_KEY, NO_LINKS, VIEW_ONLY, forTeam, readAddWork, readSeen, usedWords, withSeen } from "./linkedWork";
import type { AddWorkRead, Work } from "./linkedWork";
import { allLinks, isPrivate, keyOf, openAny, privateKey, sharedToo } from "./privateWork";
import type { AnyWork } from "./privateWork";
import { useBoardWork } from "./useBoardWork";
import { usePrivateWork } from "./usePrivateWork";
import { useCopyTo } from "./useCopyTo";
import { useAppNames, useTaskLinks } from "./useTaskLinks";
import { thingSent } from "./taskLinks";
import { useMeetings } from "./MeetingDue";
import { useRecords } from "./useRecords";
import { linkNow } from "./meetingTimes";

type LazyComponent<P extends object> = ComponentType<P> & { preload(): void };
function lazyPanel<P extends object>(load: () => Promise<ComponentType<P>>): LazyComponent<P> {
  let cached: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const ensure = () => (pending ??= load().then((c) => { cached = c; return c; }, (err) => { pending = null; throw err; }));
  const Comp = function LazyPanel(props: P) {
    const [Inner, setInner] = useState<ComponentType<P> | null>(() => cached);
    useEffect(() => {
      if (cached) { setInner(() => cached); return; }
      let live = true;
      ensure().then((c) => { if (live) setInner(() => c); }, () => {});
      return () => { live = false; };
    }, []);
    return Inner ? <Inner {...props} /> : null;
  } as LazyComponent<P>;
  Comp.preload = () => { if (!cached) void ensure().catch(() => {}); };
  return Comp;
}

const TaskSheet = lazyPanel(() => import("./TaskSheet").then((m) => m.TaskSheet));
const BoardSettings = lazyPanel(() => import("./BoardSettings").then((m) => m.BoardSettings));
const ChooseTemplateCard = lazyPanel(() => import("./Templates").then((m) => m.ChooseTemplateCard));
const TableView = lazyPanel(() => import("./TableView").then((m) => m.TableView));
const TimelineView = lazyPanel(() => import("./TimelineView").then((m) => m.TimelineView));
const AutoStepsPanel = lazyPanel(() => import("./AutoSteps").then((m) => m.AutoStepsPanel));
const MilestoneManager = lazyPanel(() => import("./Milestones").then((m) => m.MilestoneManager));
const WalkBoard = lazyPanel(() => import("./WalkBoard").then((m) => m.WalkBoard)); // Labs
const WhoHasRoom = lazyPanel(() => import("./WhoHasRoom").then((m) => m.WhoHasRoom)); // Labs
const ProjectSetup = lazyPanel(() => import("./ProjectSetup").then((m) => m.ProjectSetup));
const DeletedTasks = lazyPanel(() => import("./DeletedTasks").then((m) => m.DeletedTasks));
const TasksFromList = lazyPanel(() => import("./TasksFromList").then((m) => m.TasksFromList)); // Labs
const PlanToday = lazyPanel(() => import("./PlanToday").then((m) => m.PlanToday)); // Labs
const CalendarView = lazyPanel(() => import("./CalendarView").then((m) => m.CalendarView));
const WeekBoard = lazyPanel(() => import("./WeekBoard").then((m) => m.WeekBoard)); // Labs
const InsightsView = lazyPanel(() => import("./InsightsView").then((m) => m.InsightsView));
const PeriodsPanel = lazyPanel(() => import("./PeriodsPanel").then((m) => m.PeriodsPanel));
const AddWork = lazyPanel(() => import("./AddWork").then((m) => m.AddWork));
const CopyDialog = lazyPanel(() => import("./CopyDialog").then((m) => m.CopyDialog));
const RequestForms = lazyPanel(() => import("./RequestForms").then((m) => m.RequestForms));
const LinkFind = lazyPanel(() => import("./LinkFind").then((m) => m.LinkFind));
/** What other apps sent that this window has dealt with: the board opens anew with the same view params for each project shown here. */
const workDealtWith = new Set<string>();
const AddArrived = lazyPanel(() => import("./AddArrived").then((m) => m.AddArrived));
const ArrivedNowhere = lazyPanel(() => import("./AddArrived").then((m) => m.ArrivedNowhere));
const OriginLine = lazyPanel(() => import("./AddArrived").then((m) => m.OriginLine));

type ReviewedTaskView = { title: string; notes: string; fields: FieldValues;
  dependencies: Pick<BlockedBy, "id" | "done">[]; referenceRevision?: string | undefined };

/** The revision a completion review was opened against; a snapshot without one is no longer reviewable. */
function reviewedRevisionOf(snapshot: { completionReviewedRevision?: string }): string {
  if (!snapshot.completionReviewedRevision) throw new Error("This review is no longer current.");
  return snapshot.completionReviewedRevision;
}

function LinkedCompletionReview({ reference }: { reference: CompletionReference }) {
  return <section aria-label="Linked review reference">
    <div class="cap">Linked review</div>
    {reference.availability === "current" ? <>
      <p class="gate-p">{reference.item.kind === "issue" ? "Issue" : "Pull request"} #{reference.item.number}: {reference.item.title}</p>
      <p class="gate-p">Mirrored status: {reference.item.state || "Not provided"}</p>
    </> : <p class="gate-p">Linked review details are unavailable. {reference.availability === "disconnected"
      ? "The source is disconnected." : reference.availability === "no_access"
        ? "The source no longer allows access." : "Portal could not refresh the reference."}</p>}
  </section>;
}

function ReviewChanges({ previous, current, defs, people, reference }: {
  previous: ReviewedTaskView; current: Task; defs: FieldDef[]; people: Person[]; reference?: CompletionReference | undefined;
}) {
  const fieldEdits = fieldsPatch(defs, previous.fields, current.fields ?? {});
  const fields = defs.filter((d) => Object.hasOwn(previous.fields, d.id) && Object.hasOwn(fieldEdits, d.id));
  const before = new Map(previous.dependencies.map((b) => [b.id, b]));
  const currentDependencies = current.blockedBy ?? [];
  const currentIds = new Set(currentDependencies.map((b) => b.id));
  const removed = previous.dependencies.filter((b) => !currentIds.has(b.id)).length;
  const changed = currentDependencies.filter((b) => !before.has(b.id) || !!before.get(b.id)?.done !== !!b.done);
  const titleChanged = previous.title !== current.title;
  const notesChanged = previous.notes !== (current.notes || "");
  const referenceChanged = previous.referenceRevision !== reference?.revision;
  const fieldText = (def: FieldDef, value: unknown) => valueWords(def, value, people).join(", ") || "Not set";
  return <section aria-label="Changes since your earlier review">
    <p class="gate-p">The task changed after your earlier review. Review the current version before closing it.</p>
    {titleChanged && <p class="gate-p"><b>Previous title: </b>{previous.title}</p>}
    {notesChanged && <p class="gate-p" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
      <b>Previous notes or checklist: </b>{previous.notes || "No notes or checklist."}
    </p>}
    {fields.length > 0 && <ul class="gate-list" aria-label="Changed fields">
      {fields.map((def) => {
        const oldValue = fieldText(def, previous.fields[def.id]);
        const newValue = fieldText(def, current.fields?.[def.id]);
        return <li key={def.id}><b>{def.name}: </b>{oldValue === newValue ? "Value changed" : `${oldValue} → ${newValue}`}</li>;
      })}
    </ul>}
    {(changed.length > 0 || removed > 0) && <ul class="gate-list" aria-label="Changed dependencies">
      {changed.map((b) => <li key={b.id}>
        {before.has(b.id) ? (b.done ? "Completed: " : "Reopened: ") : "Added: "}{b.title}
      </li>)}
      {!!removed && <li>{removed} {removed === 1 ? "dependency no longer shown" : "dependencies no longer shown"}</li>}
    </ul>}
    {referenceChanged && <p class="gate-p">{reference ? "The linked review reference changed. Check its current status below."
      : "Portal no longer lists a linked review reference for this task."}</p>}
    {!titleChanged && !notesChanged && !fields.length && !changed.length && !removed && !referenceChanged &&
      <p class="gate-p">The displayed title, notes, fields and dependencies are unchanged. Review the current version below.</p>}
    <div class="cap">Current version</div>
  </section>;
}

const FOCUS_COOLDOWN_MS = 250;
/** How often the Portal is asked again while it is out of reach or a change waits, and how long an empty board waits for it before the kept one shows. */
const ASK_AGAIN_MS = 5_000, SHOW_KEPT_MS = 3_000;
const WHERE_MS = 4_000; // the shell waits 5 s for the answer to a pressed row
const SEARCH_DEBOUNCE_THRESHOLD = 100;
const SEARCH_DEBOUNCE_MS = 120;

const NO_TASKS: Task[] = [], NOBODY_YET = { id: "", name: "" };
/** A task that is not there yet, as far as rows go: it has nothing. */
const NEW_IN_ROW = { assignee: null, assigneeLabel: null, labels: [], fields: {}, due: null, milestoneId: null, column: "" } as unknown as Task;
/** Turned down here, before anything was sent. */
const notReady = (why: string): Error => Object.assign(new Error(why), { code: "not_ready" });
/** What shows under the title of a new task while it is typed (Labs). */
type Already = (text: string, composing: boolean) => ComponentChildren;
type AddQuick = (title: string, values: FieldValues, due?: string, said?: LineSaid) => Promise<boolean>;
type AddLines = (lines: PastedTasks, values: FieldValues) => Promise<boolean>;
type ReadQuickAddDraft = () => { version: symbol; input: HTMLInputElement | null } | "composing" | undefined;

/** The one row useListMotion follows when the filters open above the view, and the board's cards while another view shows. */
/** The most rows the board's menu shows before some of them go under a name. */
const MORE_ROWS = 10;
const VIEW_ROW = ["view"];
const NO_COLUMNS: { id: string; cards: string[] }[] = [];
const VIEW_TITLES: Record<ViewMode, string> = { board: "Board", table: "Table", timeline: "Timeline", calendar: "Calendar", week: "Week", insights: "Insights" };

/**
 * Hand a card to the Agent: its sidebar panel opens with the prompt filled in, waiting for you to send it.
 * A high risk task on an organisation board is held back until it is approved; the answer says whether it was handed over.
 */
export function runWithAgent(task: Task, board: BoardData["board"] | undefined, extra?: HandoffContext): boolean {
  const why = runBlockedReason(task, board);
  if (why) { mini.ui.toast(why); return false; }
  // Mini may be used without the Agent: nothing is sent then. Where it can't be told, it is tried.
  void agentIsHere().then((here) => {
    if (!here) { mini.ui.toast("The Agent is not installed. Add it from the Library, then try again."); return; }
    mini.ui.openView(agentHandoff(task, board, extra));
    mini.ui.toast("Sent to the Agent. Review the prompt, then send it.");
  });
  return true;
}

/** A task named in view params: `{ taskId }` (deep link), `{ task }` (My tasks) or another app's `show.task`. */
export function taskParam(p: unknown): string | undefined {
  const shown = shownId(p, SHOW_TASK);
  if (shown) return shown;
  const o = (p && typeof p === "object" ? p : {}) as { taskId?: unknown; task?: unknown };
  const v = typeof o.taskId === "string" && o.taskId ? o.taskId : typeof o.task === "string" && o.task ? o.task : undefined;
  return v;
}

/** The project whose board that task is on, when a card on the Dashboard shows it beside another board's: `{ task, project }`. */
export function taskProjectParam(p: unknown): string | undefined {
  const v = p && typeof p === "object" ? (p as { project?: unknown }).project : undefined;
  return typeof v === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(v) ? v : undefined;
}

/** `{ startWith: "project" }` (the shell's list of things to start): the personal board's "Set up a project". */
export const projectParam = (p: unknown): boolean => !!p && typeof p === "object" && (p as { startWith?: unknown }).startWith === "project";
/** The task a shared item's key names (`task:<id>`), or undefined. Whether it is there, and the reader's to see, the board says. */
export const taskOfKey = (key: string): string | undefined => /^task:([A-Za-z0-9_-]{1,100})$/.exec(key)?.[1];

/** `{ newTask: true }`: a view opened to start a new task (the plus on Board's row while another view has a draft). */
export const newTaskParam = (p: unknown): boolean => !!p && typeof p === "object" && (p as { newTask?: unknown }).newTask === true;

/** `{ milestones: true }`: Check-ins, where a project has no milestone yet, opens the form for the first one here. */
export const milestonesParam = (p: unknown): boolean => !!p && typeof p === "object" && (p as { milestones?: unknown }).milestones === true;

/** `{ requestForm: id }` (Mini's launcher): the form to open over the board. */
export const formParam = (p: unknown): string | undefined => { const id = p && typeof p === "object" ? (p as { requestForm?: unknown }).requestForm : undefined; return typeof id === "string" ? formOfKey(id) : undefined; };
/** `{ show: "room" }`: Who has room, asked for from the launcher or the Dashboard's team week. */
export const roomParam = (p: unknown): boolean => !!p && typeof p === "object" && (p as { show?: unknown }).show === "room";

const activeInspectionScope = (ctx: Ctx) => {
  const active = mini.context;
  return active?.account === ctx.account && active?.org === ctx.org && active?.workspace === ctx.workspace && active?.project === ctx.project;
};
/** What the changes that were not sent are said over when no board could be read. */
const NO_BOARD: BoardData = { board: { id: "", columns: [], fields: [], cardFields: [], workspace: null, project: null }, tasks: [], people: [], can: { write: false, delete: false, columns: false } };

export function Board({ ctx }: { ctx: Ctx }) {
  const mayMove = useCanMoveBoard(ctx), archived = useArchived(ctx, !inOrganisation(ctx));
  // in a local workspace there is no portal: the board is the personal one, kept in storage.kv on this device
  const personal = !inOrganisation(ctx);
  const local = useMemo(() => (personal ? personalBoard(viewStore(ctx.workspace), ctx) : null), [personal, ctx.workspace]);
  /** A saved change goes to the task's followers (useFollows.tsx). */
  const hear = useRef<(h: Heard) => void>(() => {});
  /** A change made here starts the board's automatic steps; `stepMarks` are the ones a step made itself. */
  const stepStarts = useRef<(h: Happened) => void>(() => {}), [stepMarks] = useState<Marks>(() => new Set());
  /** What waited here is sent. */
  const wentOut = useRef<() => void>(() => {});
  /** Tasks made here that Mini sent while no board was open (sendAway.ts). */
  const sentAway = useRef<Readonly<Record<string, string>>>({});
  /** A team's board also works without a connection (offlineBoard.ts). Around the rest, so that followers and Recipes hear of what was sent, not of what waits. */
  const kept = useMemo(() => {
    if (local) return null;
    const knownTask = (id: string) => board.known(id) ?? latestBoard.current?.tasks.find((t) => t.id === id);
    const board = offlineBoard(noticing(hearing(telling(apiFor(ctx), tellRecipes), (id) => knownTask(id), (h) => hear.current(h)), (id) => knownTask(id), stepMarks, (h) => stepStarts.current(h)), {
      store: viewStore(ctx.workspace), key: waitingKey(bare(ctx.account), bare(ctx.project)), me: () => whoAmI(ctx.account ?? ""),
      // A task that is only here gets another id once it is sent, and its open sheet would start anew: anything changed in it holds that back.
      hold: () => { const d = openTaskDraft.current, id = openIdNow.current; return id && ((d?.taskId === id && d.read()) || (onlyHere(id) && blockFollowing.current?.())) ? id : undefined; },
      onSent: (n) => { mini.ui.toast(`Back online. ${n === 1 ? "The change you made offline is" : `The ${n} changes you made offline are`} sent.`); wentOut.current(); wordsGo.current((id) => kept?.sentAs(id)); },
      wake: () => void loadNow.current?.(),
    });
    return board;
  }, [local, ctx.account, ctx.workspace, ctx.project]);
  useEffect(() => () => kept?.close(), [kept]);
  const loadNow = useRef<() => void>();
  const api = useMemo(() => kept?.api ?? noticing(telling(local!.api, tellRecipes), (id) => latestBoard.current?.tasks.find((t) => t.id === id), stepMarks, (h) => stepStarts.current(h)), [local, kept]);
  const without = useOfflineNow(kept);
  const talk = useMemo<TaskTalk | null>(() => (kept ? { comments: kept.comments, say: kept.say, unsay: kept.unsay, offline: without.offline, says: without.says } : null), [kept, without]);
  // One surface (labs): a linked card's words come from a note or a sticky, so they are written as One surface's, not the owner's
  const linkApi = useMemo(() => (personal ? personalBoard(viewStore(ctx.workspace), ctx, Date.now, SURFACE_WRITER).api : null), [personal, ctx.workspace]);
  const [data, setData] = useState<BoardData | null>(null);
  const [me, setMe] = useState<{ id: string; name: string } | null>(personal ? PERSONAL_ME : null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("everyone");
  const [kind, setKind] = useState<KindFilter>("all");
  const [openId, paintOpenId] = useState<string | null>(null);
  const openEpoch = useRef(0);
  const openIdNow = useRef<string | null>(null);
  const blockFollowing = useRef<(() => boolean) | null>(null);
  const closeSheet = useRef<(() => void) | null>(null);
  const openTaskDraft = useRef<ReadOpenTaskDraft>();
  const [recoveredTaskDraft, setRecoveredTaskDraft] = useState<{ api: typeof api; draft: OpenTaskDraft }>();
  useLayoutEffect(() => setRecoveredTaskDraft(undefined), [api]);
  const setOpenId = useCallback((id: string | null) => { openEpoch.current++; openIdNow.current = id; paintOpenId(id); }, []);
  const latestBoard = useRef(data);
  latestBoard.current = data;
  const followTask = useCallback((id: string) => {
    if (id === openIdNow.current) return true;
    if (blockFollowing.current?.()) return false;
    // Presence can arrive before the board read for a teammate's new card.
    const board = latestBoard.current;
    if (!board?.tasks.some(task => task.id === id && task.boardId === board.board.id)) return false;
    setOpenId(id);
    return true;
  }, [setOpenId]);
  useLayoutEffect(() => () => { openEpoch.current++; }, [api]);
  const presenceRoom = useBoardPresence(!personal, openId);
  const [adding, setAdding] = useState<string | null>(null);
  const quickAddFlight = useRef(false);
  /** Draws the board again for a card that a long column had left out (`bring`). */
  const [, setBrought] = useState(0);
  const [drag, setDrag] = useState<{ id: string } | null>(null);
  const [dropAt, setDropAt] = useState<{ column: string; index: number } | null>(null);
  const [fieldFilter, setFieldFilter] = useState<{ id: string; value: string } | null>(null);
  const [groupId, setGroupId] = useState("");
  const [look, setLook] = useState<CardLook>(PLAIN_LOOK);
  const [folded, setFolded] = useState<readonly string[]>([]);
  const [empties, setEmpties] = useState(false);
  /** The row a new task is written in, while the board has rows. */
  const [addLane, setAddLane] = useState<string | null>(null);
  const [timelineGroup, setTimelineGroup] = useState<TimelineGroup>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bringOpen, setBringOpen] = useState(false);
  const [wantTick, setWantTick] = useState(0);
  const [quick, setQuick] = useState<Quick[]>([]);
  const [chosenView, setView] = useState<ViewMode>(DEFAULT_PREFS.view);
  const labs = useBoardLabs();
  const view: ViewMode = chosenView === "week" && !labs.week ? DEFAULT_PREFS.view : chosenView; // the week is Labs
  const [proposing, setProposing] = useState(false);
  // Another view picked (Board, Table, Timeline): it settles into place. Not when the remembered view is read on open.
  const viewArea = useRef<HTMLDivElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);
  const viewSwitches = useRef(0);
  useSettle(viewArea, viewSwitches.current, SETTLE_SM);
  type ViewDiscard = { api: typeof api; column: string; from: ViewMode; to: ViewMode; version: symbol; id: number };
  const [viewDiscard, paintViewDiscard] = useState<ViewDiscard>();
  const pendingViewDiscard = useRef<ViewDiscard>();
  const viewDiscardSequence = useRef(0);
  const quickAddDraft = useRef<ReadQuickAddDraft>();
  // Escape and Close put the form away, not the words: opened again in that column, it starts with them.
  const [quickAddLeft] = useState(() => new Map<string, QuickAddLeft>());
  useLayoutEffect(() => () => quickAddLeft.clear(), [api]);
  // Add a task from anywhere (Q): the small box over the view. Closing it goes through its form, which keeps what was typed.
  const [catching, setCatching] = useState(false);
  const catchClose = useRef<() => void>();
  const closeCatch = () => { if (catchClose.current) catchClose.current(); else setCatching(false); };
  /** The column it last went to: what was left unfinished waits in that column's form. */
  const catchTo = useRef<string>();
  useEffect(() => () => { setCatching(false); catchTo.current = undefined; }, [api]);
  const setViewDiscard = (review?: ViewDiscard) => { pendingViewDiscard.current = review; paintViewDiscard(review); };
  const viewDiscardHere = viewDiscard?.api === api && viewDiscard.column === adding && viewDiscard.from === view ? viewDiscard : undefined;
  // Where columns are hidden past an edge of the board, that edge fades (CSS), so a cut-off column reads as "scroll".
  const colsCue = useCallback(() => {
    const el = colsRef.current;
    if (!el) return;
    el.toggleAttribute("data-more-start", el.scrollLeft > 1);
    el.toggleAttribute("data-more-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);
  useEffect(() => {
    const el = colsRef.current;
    colsCue();
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(colsCue);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => ro.disconnect();
  }, [view, data, colsCue]);
  const [sort, setSort] = useState<Sort | null>(DEFAULT_PREFS.sort);
  const [tableSetup, setTableSetup] = useState<TableSetup>();
  const [calendar, setCalendar] = useState<CalendarPrefs>();
  const currentViewPrefs = useRef<ViewPrefs>(DEFAULT_PREFS);
  const [undo, paintUndo] = useState<UndoStep | null>(null);
  const activeUndo = useRef<UndoStep | null>(null);
  const setUndo = (next: UndoStep | null) => { activeUndo.current = next; paintUndo(next); };
  const [helpOpen, setHelpOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(() => personal && projectParam(mini.view.params));
  const [shareOpen, setShareOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [mentionsOpen, setMentionsOpen] = useState(false);
  const [goneOpen, setGoneOpen] = useState(false);
  const moreGroups = useMenuGroups("board-more");
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null);
  const [allNotices, setAllNotices] = useState(false);
  const makeApp = useMakeApp(); // Labs
  const listDraft = useRef(""), listUnsure = useRef<UnsureItem | null>(null); // Tasks from a list (Labs): what is still in its box, and what may have been added
  const arrivals = useArrivals(); // text or a page another app sent here (share.text, share.url)
  // Its lines as several tasks, for the one on screen: what is left of the list, and whether the person asked for one task instead.
  const arrivedList = useRef<{ id: number; draft: { current: string }; unsure: { current: UnsureItem | null }; made: string[] } | null>(null);
  const [arrivedMany, setArrivedMany] = useState<{ id: number; many: boolean } | null>(null);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  // The first project set up here, until it is undone: Mini may offer an hour for it in Schedule.
  const [firstProject, setFirstProject] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => tellFirstDone(firstProject && local ? { what: "project.made", id: firstProject.id, name: firstProject.name } : null), [firstProject, local]);
  const [milestoneError, setMilestoneError] = useState<string | null>(null);
  const [retryingMilestones, setRetryingMilestones] = useState(false);
  const [msFilter, setMsFilter] = useState("");
  const [msManager, setMsManager] = useState<{ focus: string | "new" | null } | null>(null);
  // a blocked move waiting on the reader; `refused` once the portal turned down "move anyway" (the reader cannot force)
  const [held, setHeld] = useState<{ id: string; fromColumn: string; column: string; at: number | undefined; above?: string | undefined; blockers: BlockedBy[]; refused?: boolean; row?: RowChange | undefined } | null>(null);
  type CompletionRequest = { api: typeof api; id: string; column: string; at: number | undefined; above?: string | undefined; record: boolean; force: boolean; workflowRevision: string };
  type CompletionReview = { task: string; workflow: string; view: ReviewedTaskView; authorized?: boolean };
  type CompletionPreview = { request: CompletionRequest } & (
    { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; snapshot: TaskReview & { completionProof: string } }
  );
  const [completion, setCompletion] = useState<CompletionPreview | null>(null);
  const pendingReview = useRef<CompletionRequest | null>(null);
  const [refreshingCompletion, setRefreshingCompletion] = useState<CompletionRequest | null>(null);
  const completionRead = useRef<object | null>(null);
  type FeedbackDiscard = { request: CompletionRequest; draft: symbol; focus: HTMLElement | null };
  const planFeedbackDraft = useRef<ReadPlanFeedbackDraft>();
  const [feedbackDiscard, paintFeedbackDiscard] = useState<FeedbackDiscard>();
  const pendingFeedbackDiscard = useRef<FeedbackDiscard>();
  const setFeedbackDiscard = (review?: FeedbackDiscard) => { pendingFeedbackDiscard.current = review; paintFeedbackDiscard(review); };
  const feedbackDiscardHere = completion?.kind === "ready" && feedbackDiscard?.request === completion.request ? feedbackDiscard : undefined;
  const keepFeedback = useRef<HTMLButtonElement>(null);
  const returnToFeedback = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (feedbackDiscardHere) keepFeedback.current?.focus({ preventScroll: true });
    else {
      const focus = returnToFeedback.current;
      returnToFeedback.current = null;
      if (focus?.isConnected) focus.focus({ preventScroll: true });
    }
  }, [feedbackDiscardHere]);
  const planCompletion = completion?.kind === "ready" ? completion.snapshot.assignedPlanCompletion : undefined;
  const planCloseBlock = planCompletion?.status === "awaiting-publication" ? "Waiting for the author to publish the revised Agent plan."
    : planCompletion?.status === "awaiting-decision" ? "Sign off on the revised Agent plan before marking this task done."
    : planCompletion?.status === "changes-requested" ? "Changes to the revised Agent plan are still unresolved." : undefined;
  const staleReviewedView = useRef<{ api: typeof api; taskId: string; checkScope: unknown; reviewed: CompletionReview }>();
  const closeCompletion = () => {
    pendingReview.current = null;
    completionRead.current = null;
    setFeedbackDiscard();
    setRefreshingCompletion(null);
    setCompletion(null);
  };
  const settleFeedbackDiscard = (review: FeedbackDiscard, discard: boolean) => {
    if (pendingFeedbackDiscard.current !== review || pendingReview.current !== review.request) return;
    if (discard && planFeedbackDraft.current?.() === review.draft) closeCompletion();
    else { returnToFeedback.current = review.focus; setFeedbackDiscard(); }
  };
  const dismissCompletion = (request: CompletionRequest) => {
    if (pendingReview.current !== request || liveBoardApi.current !== request.api) return;
    const review = pendingFeedbackDiscard.current;
    if (review?.request === request) { settleFeedbackDiscard(review, false); return; }
    const draft = planFeedbackDraft.current?.();
    if (draft === "composing") return;
    if (!draft) { closeCompletion(); return; }
    const focus = document.activeElement;
    setFeedbackDiscard({ request, draft, focus: focus instanceof HTMLElement ? focus : null });
  };
  const reviewedBefore = staleReviewedView.current;
  const compared = completion?.kind === "ready" && reviewedBefore?.api === api
    && reviewedBefore.taskId === completion.request.id
    && reviewedBefore.reviewed.workflow === completion.request.workflowRevision
    && reviewedBefore.reviewed.task !== completion.snapshot.completionProof ? reviewedBefore : undefined;
  const liveBoardApi = useRef<typeof api | null>(api);
  const handoffRead = useRef<{ api: typeof api; taskId: string; openEpoch: number }>();
  useLayoutEffect(() => {
    liveBoardApi.current = api;
    return () => { liveBoardApi.current = null; pendingReview.current = null; staleReviewedView.current = undefined; handoffRead.current = undefined; };
  }, [api]);
  const checkStore = useMemo(() => !personal && ctx.account && me?.id
    ? completionPending(mini.kv, { account: ctx.account, workspace: ctx.workspace, project: ctx.project, reviewer: me.id })
    : null, [personal, ctx.account, ctx.workspace, ctx.project, me?.id]);
  const checkScope = useRef(checkStore);
  const [savedChecks, setSavedChecks] = useState<{ store: typeof checkStore; entries: PendingCompletion[] } | null>(null);
  const [unreadableChecks, setUnreadableChecks] = useState<NonNullable<typeof checkStore> | null>(null);
  const completionListFlight = useRef<{ store: NonNullable<typeof checkStore> }>();
  const refreshChecks = async (store: NonNullable<typeof checkStore>, retry = false) => {
    if (checkScope.current !== store || (retry && completionListFlight.current?.store === store)) return;
    const flight = { store };
    completionListFlight.current = flight;
    const current = () => checkScope.current === store && completionListFlight.current === flight;
    setUnreadableChecks(null);
    try {
      const entries = await store.list();
      if (current()) setSavedChecks({ store, entries });
    } catch {
      if (current()) setUnreadableChecks(store);
    } finally {
      if (completionListFlight.current === flight) completionListFlight.current = undefined;
    }
  };
  const [checking, setChecking] = useState<string | null>(null);
  const completionCheckFlight = useRef<{ store: NonNullable<typeof checkStore> }>();
  useEffect(() => {
    checkScope.current = checkStore;
    setChecking(null);
    if (checkStore) void refreshChecks(checkStore);
    return () => { checkScope.current = null; };
  }, [checkStore]);
  const pendingChecks = savedChecks?.store === checkStore ? savedChecks?.entries ?? [] : [];
  const [announce, setAnnounce] = useState("");
  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const stale = useRef(false); // a refresh was skipped because a write or drag was under way: do it when that ends
  const busy = useRef(0); // writes in flight: the poll waits for them
  const completing = useRef(new Set<string>());
  const movingSharedCards = useMemo(() => new Set<string>(), [api]);
  const reschedulingSharedCards = useMemo(() => new Set<string>(), [api]);
  // the shell's "My tasks" sidebar lists organisation tasks; a personal board leaves it alone
  const sync = (force = false) => (personal ? Promise.resolve() : syncSidebar(api, ctx, force));
  const dragRef = useRef<string | null>(null);
  const [boardReadError, setBoardReadError] = useState<string | null>(null);
  /** That was the Portal's answer: this person may not open the board any more, or it is gone. */
  const [takenOff, setTakenOff] = useState(false);
  /** The board on screen is the one this device kept: when it was read, and how many finished tasks it was too big for. */
  const [keptFrom, setKeptFrom] = useState<{ at: number; cut: number } | null>(null);
  useLayoutEffect(() => setKeptFrom(null), [api]);
  const inspectionScope = useMemo(() => !personal && ctx.account && ctx.org && ctx.workspace && me?.id
    ? { ctx, api, actor: me.id } : undefined, [api, personal, ctx.account, ctx.org, ctx.workspace, ctx.project, me?.id]);
  const currentInspection = useRef(inspectionScope);
  currentInspection.current = inspectionScope;
  const [inspectionRead, setInspectionRead] = useState<{ scope: NonNullable<typeof inspectionScope>; epoch: number; data: BoardData }>();
  const nextBoardRead = useRef(0);
  const publishedBoardRead = useRef(0);
  const nextMilestoneRead = useRef(0);
  const publishedMilestoneRead = useRef(0);
  const milestoneRetry = useRef<typeof api>();
  const readMilestones = useCallback(async () => {
    const read = ++nextMilestoneRead.current;
    try { return { read, items: await api.milestones(), error: null }; }
    catch (e) { return { read, items: null, error: explain(e) || "Milestones are unavailable." }; }
  }, [api]);
  const publishMilestones = useCallback((result: Awaited<ReturnType<typeof readMilestones>>) => {
    if (liveBoardApi.current !== api || result.read <= publishedMilestoneRead.current) return;
    publishedMilestoneRead.current = result.read;
    if (result.items !== null) setMilestones(result.items);
    setMilestoneError(result.error);
  }, [api]);

  /** Shows the board this device kept, with what waits here, in place of a read that did not get through. */
  const showKept = useCallback(async (read: number): Promise<boolean> => {
    const last = await kept?.last();
    if (!last || liveBoardApi.current !== api || read <= publishedBoardRead.current) return false;
    if (busy.current > 0 || dragRef.current) stale.current = true;
    else if (latestBoard.current !== last.data) {
      latestBoard.current = last.data;
      setData(last.data);
      if (last.milestones) setMilestones(last.milestones);
      const who = last.me;
      if (who) setMe((m) => m ?? who);
    }
    setKeptFrom((k) => (k && k.at === last.at && k.cut === last.cut ? k : { at: last.at, cut: last.cut }));
    setSyncedAt(last.at);
    setMilestoneError(null);
    setBoardReadError(null);
    setError(null);
    return true;
  }, [api, kept]);

  /** True once this read, or a later one, is what the board shows. */
  const load = useCallback(async (silent = false): Promise<boolean> => {
    if (liveBoardApi.current !== api) return false;
    // a refresh never lands on top of a drag or a write in flight (the card would jump); it is remembered and done afterwards
    if (silent && (busy.current > 0 || dragRef.current)) { stale.current = true; return false; }
    const read = ++nextBoardRead.current;
    const at = currentInspection.current;
    const epoch = openEpoch.current;
    const inspect = at?.api === api && openIdNow.current && activeInspectionScope(at.ctx) ? at : undefined;
    const canPublish = () => liveBoardApi.current === api && read > publishedBoardRead.current;
    try {
      // Older Portals can still show the board. A failed read is not an empty milestone list:
      // dropping the last confirmed rows would also close an open milestone editor and lose its draft.
      const [d, ms] = await Promise.all([kept ? kept.read(inspect && (() => readBoardForInspection(inspect.ctx))) : inspect ? readBoardForInspection(inspect.ctx) : api.board(), readMilestones()]);
      if (!canPublish()) return liveBoardApi.current === api;
      if (silent && (busy.current > 0 || dragRef.current)) { stale.current = true; return false; }
      publishedBoardRead.current = read;
      stale.current = false;
      const openDraft = openTaskDraft.current;
      if (openDraft?.api === api && openDraft.taskId === openIdNow.current && openDraft.boardId === d.board.id &&
          !d.tasks.some(task => task.id === openDraft.taskId)) {
        const draft = openDraft.read();
        if (draft) setRecoveredTaskDraft(previous => previous?.api === api ? previous : { api, draft });
      }
      latestBoard.current = d;
      setData(d);
      if (read === nextBoardRead.current) {
        const board = d.board;
        const confirmed = inspect && inspect === currentInspection.current && epoch === openEpoch.current && activeInspectionScope(inspect.ctx) &&
          board && !board.personal && !!board.id && board.orgId === bare(inspect.ctx.org) &&
          board.workspaceId === bare(inspect.ctx.workspace) && board.projectId === (bare(inspect.ctx.project) || null);
        setInspectionRead(confirmed ? { scope: inspect, epoch, data: d } : undefined);
      }
      publishMilestones(ms);
      setSyncedAt(Date.now());
      setKeptFrom(null);
      setBoardReadError(null);
      setTakenOff(false);
      setError(null);
      // A task that was made here has the Portal's id now: the one that is open stays open.
      const sentId = openIdNow.current && kept?.sentAs(openIdNow.current);
      if (sentId) setOpenId(sentId);
      return true;
    } catch (e) {
      if (kept && notReached(e) && await showKept(read)) return false;
      const latest = liveBoardApi.current === api && read === nextBoardRead.current;
      if (latest) setInspectionRead(undefined);
      // Keep displaying saved cards when a live refresh fails, but do not call them current.
      if (canPublish() && (!silent || (latest && !personal && latestBoard.current))) {
        publishedBoardRead.current = read;
        const message = explain(e), out = !personal && outOfIt(e);
        setBoardReadError(message);
        setTakenOff(out);
        if (out) {
          // The board stays to look at, but nothing on it can be changed any more, and it is not a matter of the connection.
          setKeptFrom(null);
          if (latestBoard.current) { latestBoard.current = { ...latestBoard.current, can: { write: false, delete: false, columns: false } }; setData(latestBoard.current); }
        }
        if (!silent) setError(message);
      }
      return false;
    }
  }, [api, kept, personal, readMilestones, publishMilestones, showKept]);
  loadNow.current = () => void load(true);
  const flush = () => { if (stale.current && busy.current === 0 && !dragRef.current) void load(true); };
  // A personal board's bot tasks run on this device (an organisation board's run on their owner's devices, never from here).
  const driving = useRef(false);
  const drive = useCallback(async () => {
    if (!local || driving.current) return;
    driving.current = true;
    let ran = 0;
    let errored = false;
    try { ran = await drivePersonalWork(local, runPersonalTask, { stop: stopPersonalTask, budgetMs: VIEW_RUN_BUDGET_MS }); }
    catch { errored = true; /* the Agent is not here: the tasks stay queued */ }
    finally {
      driving.current = false;
      if (ran > 0 || errored) await load(true);
    }
  }, [local, load]);
  // the owner starts a personal task an app or an agent wrote, having read it in the sheet
  const startWork = useCallback(async (t: Task) => {
    if (!local) return;
    try { await startPersonalWork(local, t.id, runPersonalTask, stopPersonalTask, VIEW_RUN_BUDGET_MS); }
    catch (e) { setError(explain(e)); }
    finally { await load(true); }
  }, [local, load]);
  // a report held for my yes: posted as I read it, or the work turned down
  const postReport = useCallback(async (t: Task, text: string, reviewed: PersonalHeld) => {
    if (!local) return;
    try { if (!(await postPersonalHeld(local, t.id, text, reviewed))) mini.ui.toast("That report is no longer current. Copy any edits you want to keep, then reopen the task to review the latest report."); }
    catch (e) { setError(explain(e)); }
    finally { await load(true); }
  }, [local, load]);
  const declineWork = useCallback(async (t: Task, reviewed?: PersonalHeld) => {
    if (!local) return;
    try { if (!(await declinePersonalWork(local, t.id, t.work?.wait, reviewed))) mini.ui.toast("That work is no longer current. Reopen the task before turning it down."); }
    catch (e) { setError(explain(e)); }
    finally { await load(true); }
  }, [local, load]);

  // an organisation board follows the portal's change feed through the host, so a teammate's change shows within a second
  const live = useLiveSync({
    enabled: !personal,
    scope: { account: ctx.account, orgId: bare(ctx.org), workspaceId: bare(ctx.workspace), projectId: bare(ctx.project) },
    onChange: () => void load(true),
  });
  // a personal board follows this device's storage: a task another app or the Agent put here shows at once too
  useSavedElsewhere(personal, ctx.workspace, () => void load(true));

  useEffect(() => {
    let lastResumeAt = Date.now();
    const refreshOnResume = () => {
      const now = Date.now();
      if (now - lastResumeAt < FOCUS_COOLDOWN_MS) return;
      lastResumeAt = now;
      void load(true);
    };
    // Nothing yet after a while: the board this device kept is something to look at until there is an answer.
    const slowly = kept ? window.setTimeout(() => { if (!latestBoard.current) void showKept(nextBoardRead.current); }, SHOW_KEPT_MS) : undefined;
    void load().then(() => {
      // Preload interactive secondary chunks in the background once the board has loaded so opening a task or switching views (`v`) is instant.
      TaskSheet.preload();
      TableView.preload();
      TimelineView.preload();
      CalendarView.preload();
    }).then(() => sync()).then(() => drive());
    if (!personal) whoAmI(ctx.account ?? "").then((m) => { setMe(m); kept?.remember(m); }).catch(() => {});
    const onFocus = () => refreshOnResume();
    window.addEventListener("focus", onFocus);
    const offVis = mini.on("visibility", (v) => { if (v) refreshOnResume(); });
    return () => { window.clearTimeout(slowly); window.removeEventListener("focus", onFocus); offVis(); };
  }, [load]);
  // While the Portal is out of reach, or something waits to be sent, it is asked again soon. A read that hangs is not asked twice.
  const asking = useRef(false), [tryingNow, setTryingNow] = useState(false);
  const askAgain = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    try { await load(true); } finally { asking.current = false; }
  }, [load]);
  const waitsHere = !!kept && (without.offline || without.count > 0);
  useEffect(() => (waitsHere ? mini.activeInterval(() => void askAgain(), ASK_AGAIN_MS, { resume: "never" }) : undefined), [waitsHere, askAgain]);
  // The board's own room hears first that the connection went or came back.
  useEffect(() => {
    if (!kept || !presenceRoom) return;
    let was = presenceRoom.status;
    return presenceRoom.subscribe("status", () => {
      const now = presenceRoom.status;
      if (now === was) return;
      if (now === "offline") { kept.cut(); void askAgain(); } else if (was === "offline") void askAgain();
      was = now;
    });
  }, [kept, presenceRoom, askAgain]);
  const [settling, setSettling] = useState<string | null>(null);
  /** Sends the person's own words after all. */
  const useMine = async (r: Refusal) => {
    setSettling(r.id);
    try { await kept?.useMine(r.id); await load(true); }
    catch (e) { mini.ui.toastError(explain(e)); void load(true); }
    finally { setSettling(null); }
  };
  // polling is the safety net: slower while live events are flowing, and idle while the pane is hidden
  useEffect(() => {
    // No timer at all while the shell has this pane parked; the resume handlers above reload once when it is shown, then the cadence resumes.
    return mini.activeInterval(() => void load(true), live || personal ? POLL_LIVE_MS : POLL_PLAIN_MS, { resume: "never" });
  }, [load, live, personal]);

  // the view and sort are remembered for this workspace or project
  const prefs = useMemo(() => viewStore(ctx.workspace), [ctx.workspace]);
  const prefKey = prefsKey(ctx);
  // Words typed in a task that were not saved when Board was last closed (typedWords.ts).
  const typedHere = useMemo(() => (typeof mini.kv?.list === "function" ? typedStore(mini.kv, ctx) : undefined), [ctx.account, ctx.workspace, ctx.project]);
  const leftWords = useLeftWords(typedHere, !!data);
  useEffect(() => { if (openId) leftWords.drop(openId); }, [openId]);
  // What was typed in a task that was only on this device goes with it once it is sent, also when Mini sent it with no board open.
  const wordsGo = useRef(leftWords.follow); wordsGo.current = leftWords.follow;
  useEffect(() => { if (kept && data) void sentAwayAs(prefs, waitingKey(bare(ctx.account), bare(ctx.project))).then((as) => wordsGo.current((id) => as[id])); }, [kept, !!data]);
  const origins = useTaskOrigins(personal ? prefs : null);
  const prefsRead = useMemo(() => ({ pending: {} as Partial<ViewPrefs> | undefined }), [prefs, prefKey]);
  const savePrefs = (value: ViewPrefs) => { void prefs.set(prefKey, value).catch(() => {}); };
  const showPrefs = (value: ViewPrefs) => {
    currentViewPrefs.current = value;
    setView(value.view);
    setSort(value.sort);
    setTimelineGroup(value.timeline);
    setTableSetup(value.table);
    setCalendar(value.calendar);
  };
  useEffect(() => {
    let off = false;
    prefs.get(prefKey).then((raw) => {
      if (off) return;
      const pending = prefsRead.pending;
      const resolved = { ...parsePrefs(raw), ...pending };
      prefsRead.pending = undefined;
      showPrefs(resolved);
      showOwn(resolved);
      // A click made while storage was loading wins for just that preference.
      if (pending && Object.keys(pending).length) savePrefs(resolved);
    }).catch(() => { if (!off) prefsRead.pending = undefined; });
    return () => { off = true; };
  }, [prefs, prefKey, prefsRead]);
  const keepPendingAdd = () => {
    if (!quickAddFlight.current) return false;
    say("Wait for the task creation to finish before switching.");
    return true;
  };
  const startAdding = (column: string, lane: string | null = null) => {
    if (keepPendingAdd()) return;
    if (view === "insights") switchView("board"); // the form stands in a column
    const draft = adding !== null && (adding !== column || addLane !== lane) ? quickAddDraft.current?.() : undefined;
    if (draft) {
      mini.ui.toast("Finish this task draft or choose Close before adding in another column. What you typed waits there.");
      if (draft !== "composing") draft.input?.focus({ preventScroll: true });
      return;
    }
    // Its form is open already: the keyboard goes back into it, or the letters typed next would be the board's own shortcuts.
    if (adding === column && addLane === lane) document.querySelector<HTMLInputElement>(".quick > input")?.focus();
    setAdding(column);
    setAddLane(lane);
  };
  const switchView = (v: ViewMode) => {
    viewSwitches.current++;
    const next = { ...currentViewPrefs.current, view: v };
    showPrefs(next);
    if (prefsRead.pending) prefsRead.pending.view = v;
    else savePrefs(next);
  };
  const chooseView = (v: ViewMode) => {
    if (v === view || keepPendingAdd()) return;
    const draft = quickAddDraft.current?.();
    if (draft === "composing") return;
    if (draft && adding !== null) {
      setViewDiscard({ api, column: adding, from: view, to: v, version: draft.version, id: ++viewDiscardSequence.current });
    } else {
      setViewDiscard();
      switchView(v);
    }
  };
  // The question comes in under the view it was asked from: the keyboard goes to it, on the answer that loses nothing.
  const viewDiscardAsk = useRef<HTMLFieldSetElement>(null);
  useLayoutEffect(() => { if (viewDiscardHere) viewDiscardAsk.current?.querySelector("button")?.focus({ preventScroll: true }); }, [viewDiscardHere?.id]);
  const settleViewDiscard = (review: ViewDiscard, discard: boolean) => {
    if (review !== pendingViewDiscard.current || review.api !== liveBoardApi.current ||
        review.from !== view || review.column !== adding) return;
    setViewDiscard();
    const draft = quickAddDraft.current?.();
    if (!draft || draft === "composing" || draft.version !== review.version) return;
    if (!discard) draft.input?.focus({ preventScroll: true });
    else if (!keepPendingAdd()) { setAdding(null); switchView(review.to); }
  };
  /** The rows, the look of the cards and the timeline's groups are how the person looks at this board: they are there the next time, as the view and the sort are. */
  const keepPrefs = (part: { [K in keyof ViewPrefs]?: ViewPrefs[K] | undefined }) => {
    const next = Object.fromEntries(Object.entries({ ...currentViewPrefs.current, ...part }).filter(([, v]) => v !== undefined)) as unknown as ViewPrefs;
    currentViewPrefs.current = next;
    setTimelineGroup(next.timeline);
    if (prefsRead.pending) Object.assign(prefsRead.pending, part);
    else savePrefs(next);
  };
  /** The rows and cards as this person keeps them, not as a saved view has them. */
  const showOwn = (own: ViewPrefs) => { setGroupId(own.group ?? ""); setLook(own.look ?? PLAIN_LOOK); setFolded(own.folded ?? []); setEmpties(!!own.empties); };
  /** What is typed in a new task's form would go with the form. */
  const keepsDraft = (): boolean => {
    if (keepPendingAdd()) return true;
    const draft = adding !== null ? quickAddDraft.current?.() : undefined;
    if (!draft) { setAdding(null); setAddLane(null); return false; }
    mini.ui.toast("Finish or close the task you are writing first.");
    if (draft !== "composing") draft.input?.focus({ preventScroll: true });
    return true;
  };
  const chooseRows = (id: string) => { if (id === groupId || keepsDraft()) return; setGroupId(id); keepPrefs({ group: id || undefined }); };
  const chooseLook = (next: CardLook) => { setLook(next); keepPrefs({ look: isPlainLook(next) ? undefined : next }); };
  const chooseEmpties = (on: boolean) => { setEmpties(on); keepPrefs({ empties: on || undefined }); };
  const keepFolded = (next: string[]) => { setFolded(next); keepPrefs({ folded: next.length ? next : undefined }); };
  /** The calendar shows a month or a week, with the tasks without a date in sight or folded: kept as the view is. */
  const chooseCalendar = (part: { mode?: "week" | undefined; folded?: true | undefined }) => { const next = readCalendar({ ...currentViewPrefs.current.calendar, ...part }); setCalendar(next); keepPrefs({ calendar: next }); };
  const chooseSort = (key: string) => {
    // Continue the sort cycle from the latest choice, not the last painted Table.
    const next = withTable({ also: undefined }, nextSort(currentViewPrefs.current.sort, key));
    showPrefs(next);
    if (prefsRead.pending) prefsRead.pending.sort = next.sort;
    else savePrefs(next);
  };
  /** The preferences with a part of the table's setup changed, and with another first sort where one is given. */
  const withTable = (part: Partial<TableSetup>, first?: Sort | null): ViewPrefs => {
    const { table: was, ...rest } = currentViewPrefs.current, table = tidy({ ...was, ...part } as TableSetup);
    return { ...rest, ...(first === undefined ? {} : { sort: first }), ...(table ? { table } : {}) };
  };
  /** The table's columns, sorts, groups and totals: kept as the view and the sort are. */
  const chooseTable = (part: Partial<TableSetup>, first?: Sort | null) => {
    const next = withTable(part, first);
    showPrefs(next);
    if (prefsRead.pending) Object.assign(prefsRead.pending, { table: next.table }, first === undefined ? {} : { sort: first });
    else savePrefs(next);
  };

  // A task named in view params opens after its board loads.
  const initialTask = taskParam(mini.view.params);
  type Wanted = { id: string; row?: RowKind | undefined; /** Its board, when that was said. */ project?: string | undefined; epoch: number; /** The board was read again for it, or could not be. */ reread?: "read" | "failed" };
  const wanted = useRef<Wanted | undefined>(initialTask ? { id: initialTask, project: taskProjectParam(mini.view.params), epoch: openEpoch.current } : undefined);
  const wantNew = useRef(newTaskParam(mini.view.params));
  const queueOpen = (id: string, row?: Wanted["row"], project?: string) => {
    wanted.current = { id, row, project, epoch: ++openEpoch.current };
    setWantTick((n) => n + 1);
  };
  const queueNew = () => { wantNew.current = true; setWantTick((n) => n + 1); };
  const wantMilestones = useRef(milestonesParam(mini.view.params));
  useEffect(() => { if (data && wantMilestones.current) { wantMilestones.current = false; setMsManager({ focus: can.write ? "new" : null }); } }, [data, wantTick]);
  const wantPlan = useRef(planParam(mini.view.params)); // Plan today (Labs): asked for by its widget
  useEffect(() => { if (data && wantPlan.current) { wantPlan.current = false; labs.show("plan"); } }, [data, wantTick]);
  // Who has room, asked for from outside. While its Labs switch is off the board says so, and opens it once it is turned on.
  const [roomAsked, setRoomAsked] = useState(() => roomParam(mini.view.params));
  useEffect(() => {
    if (!data || !roomAsked) return;
    if (personal) mini.ui.toast("Who has room is for a team's board. This one is only yours.");
    else if (labs.room) labs.show("room");
    else return;
    setRoomAsked(false);
  }, [!!data, roomAsked, personal, labs.room]);
  // "Add to a task…" in another app (linkedWork.ts). `pressed` is false for params the view opened with, which come back with a restored layout.
  const readWork = (params: unknown, pressed: boolean) => { const read = readAddWork(params, Date.now()); return read && { read, pressed }; };
  const [firstWork] = useState(() => readWork(mini.view.params, false));
  const wantWork = useRef<{ read: AddWorkRead; pressed: boolean } | null>(firstWork);
  const [arrival, setArrival] = useState<{ id: string; work: AnyWork } | null>(null);
  const openTaskOf = useRef<(work: Work) => Promise<string | null>>(async () => null);
  // The same from any other app, by an intent (taskLinks.ts). What only this person will see needs no right to change the board.
  const linksSent = useRef(0);
  useTaskLinks(!!data, (read) => {
    if (!read.ok) mini.ui.toastError(read.message);
    else if (!isPrivate(read.work) && !data?.can.write) mini.ui.toast(VIEW_ONLY);
    else setArrival({ id: `link${++linksSent.current}`, work: isPrivate(read.work) || personal ? read.work : forTeam(read.work) });
  });
  useEffect(() => mini.on("command", (c) => {
    const args = (c as { args?: unknown }).args;
    if (roomParam(args)) { setRoomAsked(true); return; }
    if (planParam(args)) { wantPlan.current = true; setWantTick((n) => n + 1); return; }
    if (milestonesParam(args)) { wantMilestones.current = true; setWantTick((n) => n + 1); return; }
    const t = taskParam(args);
    const form = formParam(args);
    if (t) queueOpen(t, undefined, taskProjectParam(args));
    else if (form) setFormsOpen({ start: form });
    else if (newTaskParam(args)) queueNew();
    else if (personal && projectParam(args)) setProjectOpen(true);
    else { const sent = readWork(args, (args as { redelivered?: unknown } | undefined)?.redelivered !== true); if (sent) { wantWork.current = sent; setWantTick((n) => n + 1); } }
  }), [personal]);
  // A task that was linked to, or a request form a teammate linked to: Mini opened this board where the link says it is, and gives only its
  // key. A person's own and a team's have keys of their own, and one is never taken for the other.
  useEffect(() => mini.shared?.onOpen((key) => { const id = personal ? mineId(key) : taskOfKey(key), form = formOfKey(key); if (isBoardKey(key)) return; if (id) queueOpen(id, "open"); else if (form) setFormsOpen({ start: form }); else unfound(); }), [personal]);
  const boardContext = (project: string | undefined) => ({ account: ctx.account, org: bare(ctx.org), workspace: ctx.workspace, ...(project ? { project } : {}) });
  const unfound = () => mini.ui.toastError("That task was not found on this board. It may be on another board, or deleted.");
  /** `pressed`: the person asked for this task just now, so where its board was moved to may open. A layout that comes back by itself never takes them there. */
  const missing = (id: string, pressed: boolean) => {
    openRows.current?.forget(id);
    void (pressed ? followMoved(id, personal) : Promise.resolve(false)).then((went) => { if (!went) unfound(); });
  };
  /**
   * The project of a row's task that is not on this board: sidebar rows span the projects of this workspace. Null when it is not
   * on any other. Only a still-assigned exact card counts for one of mine; any other open task is asked of the portal itself.
   */
  const projectOf = async (id: string, row: RowKind): Promise<{ project: string } | null> => {
    const find = async () => {
      if (row === "open") {
        const { task } = await api.task(id);
        return task?.id === id ? { workspace: bare(task.workspaceId), project: bare(task.projectId) } : undefined;
      }
      const task = (await api.orgTasks({ assignee: "me" })).find(t => t.id === id && !t.done);
      return task && { workspace: bare(task.scope.workspace.id), project: bare(task.scope.project?.id) };
    };
    const at = await find();
    return at && at.workspace === bare(ctx.workspace) && at.project !== bare(ctx.project) ? { project: at.project } : null;
  };
  // Beside a draft: the board to show a pressed task on, in a pane of its own.
  const elsewhere = useRef<(id: string, row: RowKind) => Promise<Context | null>>(async () => null);
  elsewhere.current = async (id, row) => {
    if (personal) { missing(id, true); return null; }
    try {
      const at = await Promise.race([projectOf(id, row), new Promise<never>((_, late) => setTimeout(late, WHERE_MS))]);
      if (at) return boardContext(at.project);
      missing(id, true);
    } catch { unfound(); } // the portal may just be out of reach: the row stays
    return null;
  };
  // The open task's row in Mini's sidebar, and what a press there does while its sheet is open.
  const openRows = useRef<OpenTasks | null>(null);
  const sheetHeld = () => openIdNow.current !== null && !!blockFollowing.current?.();
  const refuseLeave = () => mini.ui.toastError("Finish or close the current task before opening another task.");
  useEffect(() => {
    let rows: OpenTasks | null = null;
    const offActivate = onSidebarActivate((id) => {
      const answer = rows?.press(id, "mine");
      if (answer) return answer;
      queueOpen(id, "mine");
      return undefined;
    });
    try {
      rows = openTasks({ sidebar: mini.sidebar, instance: mini.view.instance }, {
        held: sheetHeld,
        here: (id) => !!latestBoard.current?.tasks.some((t) => t.id === id),
        where: (id, row) => elsewhere.current(id, row),
        open: (id) => queueOpen(id, "open"),
        close: (id) => {
          if (closeSheet.current) closeSheet.current(); else setOpenId(null);
          return openIdNow.current !== id;
        },
        create: queueNew,
      });
    } catch { /* no sidebar in this shell */ }
    openRows.current = rows;
    const offLifecycle = mini.on("lifecycle", ({ state }) => { if (state === "active") rows?.again(); });
    // This board goes (another project or workspace is shown here): so does its sheet.
    return () => { offActivate(); offLifecycle(); rows?.show(null); rows?.stop(); openRows.current = null; };
  }, []);
  useEffect(() => {
    if (!data || !wantNew.current) return;
    wantNew.current = false;
    if (sheetHeld()) { refuseLeave(); return; }
    if (!data.can.write) { mini.ui.toast("You can view this board but not add tasks to it."); return; }
    setOpenId(null);
    startAdding(firstAddColumn);
  }, [data, wantTick]);
  useEffect(() => {
    const sent = wantWork.current;
    if (!data || !sent) return;
    wantWork.current = null;
    const { read, pressed } = sent, { id } = read, canAdd = data.can.write;
    void (async () => {
      if (id) {
        const seen = workDealtWith.has(id) || readSeen(await prefs.get(ADD_WORK_SEEN_KEY).catch(() => undefined)).includes(id);
        // Said to someone who pressed for it; a layout that came back says nothing.
        if (liveBoardApi.current !== api) return; // the board that took its place reads the same params
        if (seen) { if (pressed) mini.ui.toastError(read.ok ? usedWords(read.work.from) : read.message); return; }
        workDealtWith.add(id);
        void prefs.get(ADD_WORK_SEEN_KEY).then((was) => prefs.set(ADD_WORK_SEEN_KEY, withSeen(was, id))).catch(() => { /* then only this window remembers it */ });
      } else if (!pressed) { if (workDealtWith.has("")) return; workDealtWith.add(""); } // unreadable, without an id: said once in this window
      if (!read.ok) mini.ui.toastError(read.message);
      else if (!canAdd) mini.ui.toast(VIEW_ONLY);
      // One task goes with a record. Mini opens it when it knows which; this is for when it could not tell, or a teammate just added it.
      else {
        const there = read.work.from === "made" ? await openTaskOf.current(read.work) : null;
        if (there !== null) mini.ui.toast(`“${read.work.title}” is on “${there}” already`);
        else if (liveBoardApi.current === api) setArrival({ id: read.id, work: read.work });
      }
    })();
  }, [data, wantTick]);
  useEffect(() => {
    if (!data || !wanted.current) return;
    const { id, row, project, epoch, reread } = wanted.current;
    wanted.current = undefined;
    const current = () => openEpoch.current === epoch;
    const mayLeave = () => openIdNow.current === id || !sheetHeld();
    if (!current()) return;
    if (data.tasks.some(t => t.id === id)) {
      if (mayLeave()) setOpenId(id);
      // The sheet here has a draft. A new view has nothing open, so it takes the task and does not ask again.
      else mini.ui.openView({ view: "main", params: { task: id }, newInstance: true });
      return;
    }
    // Said to be on a project's board: this view, which was opened for the task, goes on to that one.
    if (project && !personal && project !== bare(ctx.project)) {
      if (mayLeave()) mini.ui.openView({ view: "main", params: { task: id, project }, context: boardContext(project) }); else refuseLeave();
      return;
    }
    // This board may have been read before the task was added somewhere else in Mini, so it is read again before saying so.
    const notHere = () => {
      if (reread === "read") missing(id, !!row);
      else if (reread) mini.ui.toastError("This board could not be read just now, so that task was not found. Try again.");
      else void load(true).then((read) => {
        if (!current() || liveBoardApi.current !== api) return;
        // A write or a drag under way puts the read off, and what it brings then runs this again.
        if (stale.current) { wanted.current = { id, row, epoch }; return; }
        wanted.current = { id, row, epoch, reread: read ? "read" : "failed" };
        setWantTick((n) => n + 1);
      });
    };
    if (!reread && (!row || personal)) { notHere(); return; }
    // An older Mini shows the other board in this view, so a draft here comes first. A newer one shows it beside.
    if (!mayLeave()) { refuseLeave(); return; }
    if (!row || personal) { notHere(); return; }
    void projectOf(id, row).then(at => {
      if (!current()) return;
      if (!mayLeave()) { refuseLeave(); return; }
      if (!at) { notHere(); return; }
      mini.ui.openView({ view: "main", params: { task: id }, context: boardContext(at.project), beside: true });
    }).catch(() => { if (current()) unfound(); }); // the portal may just be out of reach: the row stays
  }, [data, wantTick, api, load, personal, ctx.account, ctx.org, ctx.workspace, ctx.project, setOpenId]);

  // The shell shows Team board's icon and name; the live title is the view in use (where the board lives is in the head).
  const viewTitle = VIEW_TITLES[view];
  useEffect(() => { try { mini.ui?.setTitle?.(viewTitle, "Board"); } catch { /* not hosted */ } }, [viewTitle]);

  const meId = me?.id ?? "";
  const openBy = useOpenTasksBy(presenceRoom, meId);
  const can = data?.can ?? { write: false, delete: false, columns: false };
  const tasks = data?.tasks ?? [];
  const people = data?.people ?? [];
  const defs = data?.board.fields ?? [];
  const shownDefs = visibleFields(defs);
  const labelDef = useMemo(() => labelFilterDef(tasks), [tasks]);
  const filterDefs = useMemo(() => [...(labelDef ? [labelDef] : []), ...shownDefs.filter((f) => FILTERABLE.includes(f.type))], [labelDef, shownDefs]);
  const ffDef = fieldFilter ? filterDefs.find((f) => f.id === fieldFilter.id) : undefined;
  const cardDefs = data ? cardFieldDefs(data.board) : [];
  // What the board can be split into rows by, and which of it is on.
  const rowsBy = useMemo(() => rowChoices({ defs: shownDefs, tasks, milestones, personal, now: groupId }), [data?.board.fields, tasks, milestones, personal, groupId]);
  const rowBy = view === "board" ? rowsBy.find((r) => r.id === groupId) : undefined;
  const colorsBy = useMemo(() => colorChoices(rowChoices({ defs: shownDefs, tasks, milestones, personal, now: look.color })), [data?.board.fields, tasks, milestones, personal, look.color]);
  const colorBy = colorsBy.find((r) => r.id === look.color);
  // A detailed card has room for every field. The name of a row already says the value its cards share.
  const lookDefs = (look.size === "detailed" ? [...cardDefs, ...shownDefs.filter((d) => !cardDefs.includes(d))] : cardDefs).filter((d) => d.id !== rowBy?.id);
  const requiredDefs = shownDefs.filter((f) => f.required && f.type !== "checkbox");
  const columns = data?.board.columns ?? [];
  useDayTurn(true); // without a connection nothing else draws the board again when the day changes
  const today = dayString(new Date());
  const doneColumn = boardDoneColumn(data?.board);
  const reviewWorkflow = data?.board.reviewWorkflow;
  const addColumns = columns.filter((c) => c.id !== reviewWorkflow?.doneColumn);
  const firstAddColumn = addColumns[0]?.id ?? "todo";
  // Debounce search query on large boards so typing stays responsive; small boards filter immediately.
  const taskCount = data?.tasks.length ?? 0;
  useEffect(() => {
    if (!query || taskCount < SEARCH_DEBOUNCE_THRESHOLD) { setDebouncedQuery(query); return; }
    const t = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [query, taskCount]);
  const effectiveQuery = !query || taskCount < SEARCH_DEBOUNCE_THRESHOLD ? query : debouncedQuery;
  const searchPending = query !== effectiveQuery;

  // search covers organisation and personal boards alike: title, notes, labels and the assignee's name
  const msSel = milestones.find((m) => m.id === msFilter);
  const effMs = msFilter === "none" || msSel ? msFilter : ""; // a milestone that was deleted stops filtering
  const fieldMatched = useMemo(
    () => applyFieldFilter(applyKind(applyFilter(tasks, filter, meId), kind), ffDef, fieldFilter?.value ?? "", people),
    [tasks, filter, kind, meId, ffDef, fieldFilter?.value, people],
  );
  const matched = useMemo(
    () => applyMilestone(searchTasks(fieldMatched, effectiveQuery), effMs),
    [fieldMatched, effectiveQuery, effMs],
  );
  // The person's own project in Mini's sidebar (Labs: Projects). It narrows what shows here, and is left out of what is shared.
  const mineHere = useInProject(tasks), projectOnly = mineHere.only;
  // Work periods and what tasks are estimated at (periods.ts)
  const planning = usePeriods({ on: !!data, ctx, personal, canWrite: can.write }), { plan } = planning;
  const [periodsOpen, setPeriodsOpen] = useState(false), [periodPicked, setPeriodPicked] = useState(false);
  const periodNow = currentOf(plan, today), periodOnly = periodPicked && periodNow ? periodNow : null, estimates = useMemo(() => estimatesOf(plan, shownDefs), [plan, shownDefs]);
  const holds = useCallback((list: readonly Task[]) => totalWords(list, estimates), [estimates]);
  const toPeriod = async (t: Task, to: string) => {
    const from = plan.of.get(t.id), into = plan.periods.find((x) => x.id === to), why = await planning.assign([t.id], to);
    if (why) mini.ui.toastError(why); else say(into ? `Put in ${into.name}` : `Taken out of ${from?.name ?? "the period"}`);
  };
  const searched = useMemo(() => {
    const mine = projectOnly ? matched.filter((t) => inProject(projectOnly, t.id)) : matched;
    return periodOnly ? mine.filter((t) => plan.of.get(t.id)?.id === periodOnly.id) : mine;
  }, [matched, projectOnly, periodOnly?.id, plan]);
  const counts = useMemo(() => quickCounts(searched, today, doneColumn), [searched, today, doneColumn]);
  // Of the whole board, so that a chip does not come and go while a search is typed.
  const onBoard = useMemo(() => quickCounts(tasks, today, doneColumn), [tasks, today, doneColumn]);
  const hasDecisions = useMemo(() => tasks.some(isDecision), [tasks]);
  const quiet = useQuietCards({ on: labs.quiet, store: prefs, tasks, columns, doneColumn }); // Labs
  const quietOnly = quiet.only;
  // How the work goes over time (insights.ts): written down whichever view is shown.
  const history = useBoardHistory({ store: prefs, storeKey: historyKey(ctx), boardId: data?.board.id, tasks, columns, confirmed: !!data && !keptFrom && !boardReadError, busy: () => busy.current > 0 || !!dragRef.current, readAt: syncedAt });
  const beforeInsights = useRef<ViewMode>("board");
  if (view !== "insights") beforeInsights.current = view;
  const since = useSinceYou({ on: labs.since, store: prefs, storeKey: seenKey(ctx), boardId: data?.board.id, tasks, columns, doneColumn, meId, readAt: syncedAt }); // Labs
  const sinceOnly = since.only;
  /** Gone for good: a deleted task that can still be brought back keeps what is linked to it. */
  const isGone = (id: string) => api.task(id).then(() => false, async (e: { code?: unknown; status?: unknown }) =>
    (e?.code === "not_found" || e?.status === 404) && !(can.restore && (await api.goneTasks?.())?.some((t) => t.id === id)));
  const follows = useFollows({ on: !personal && !!data, ctx, meId, tasks, people, board: data?.board, isGone, canWrite: can.write });
  const covers = useCoverUi({ on: !!data, ctx, personal, canWrite: can.write, tasks, isGone, look });
  const forms = useForms({ on: !personal && !!data, ctx, meId, canWrite: can.write, tasks, isGone }), asked = useRequestMarks(tasks, forms.requests, columns, doneColumn);
  hear.current = (h) => follows.hear(h, requestFor(forms.requests, h.task)?.person);
  const later = useAskedLater({ store: prefs, key: `teamboard.asked.${bare(ctx.account)}.${bare(ctx.project) || "workspace"}`, sentAs: (id) => kept?.sentAs(id) ?? sentAway.current[id], ready: forms.mayAsk && follows.open,
    mark: async (task, form) => { const done = await forms.asked(task, form); if (done) follows.follow(task, true); return done; } });
  wentOut.current = later.look;
  /** The request forms are open: on their list, or on the form a link named. */
  const [formsOpen, setFormsOpen] = useState<NonNullable<RequestFormsProps["start"]> | null>(() => { const start = formParam(mini.view.params); return start ? { start } : null; });
  const commentsOnce = useCommentsOnce(api, tasks);
  const reads = useNewComments({ on: !personal, store: prefs, org: ctx.org, meId, tasks, boardId: data?.board.id, api: commentsOnce });
  const going = useBoardGoing({ on: !personal, store: prefs, org: ctx.org, meId, boardId: data?.board.id, api, reads: commentsOnce, tasks, columns, doneColumn, people, canWrite: can.write, onAsked: () => void sync(true) });
  const room = useColumnRoom({ on: labs.column, store: prefs, storeKey: columnRoomKey(ctx), doneColumn, onUnsaved: () => mini.ui.toastError("This number could not be kept on this device. It holds until you close the board.") }); // Labs
  const planned = useToday({ on: labs.plan, store: prefs, storeKey: todayKey(ctx), workspace: ctx.workspace, today, onUnsaved: () => mini.ui.toastError("What you picked for today could not be kept on this device. It holds until you close the board.") }); // Labs
  const picksNow = planned.kept ? picksOn(planned.kept, planned.day) : [];
  const noteTodos = useNoteTodos({ on: labs.plan && personal && (labs.view === "plan" || picksNow.some((p) => p.todo)), open: labs.view === "plan", day: planned.day, workspace: ctx.workspace, picks: picksNow }); // Labs
  const todays = useMemo(() => (planned.kept ? todayTasks(picksOn(planned.kept, planned.day), tasks, doneColumn, noteTodos.said) : []), [planned.kept, planned.day, tasks, doneColumn, noteTodos.said]);
  const lengths = useMemo(() => knownLengths(planned.kept), [planned.kept]); // Labs: the week adds them up
  const rounds = useRounds({ on: labs.round && can.write, store: prefs, storeKey: roundKey(ctx), workspace: ctx.workspace, today, tasks: data?.tasks ?? null }); // Labs
  // The box goes with the task it is about, and does not come back when that task is opened again.
  useEffect(() => { if (rounds.setting && rounds.setting !== openId) rounds.set(null); }, [rounds.setting, openId]);
  const [roomAt, setRoomAt] = useState<{ column: string; opener: HTMLElement } | null>(null);
  const roomColumn = roomAt && room.offered(roomAt.column) ? columns.find((c) => c.id === roomAt.column) : undefined;
  useEffect(() => { if (roomAt && (!roomColumn || view !== "board")) setRoomAt(null); }, [roomAt, roomColumn, view]);
  // The list goes when the board turns view only, and the board's keys come back with it.
  useEffect(() => { if ((labs.view === "list" || labs.view === "round") && data && !can.write) labs.show(null); }, [labs.view, data, can.write]);
  // So does the box for a new task, unless something is written in it that its writer may still want to copy.
  useEffect(() => { if (adding !== null && data && !can.write && !quickAddDraft.current?.()) setAdding(null); }, [adding, data, can.write]);
  // The quick filters add up, Following, Requests and the two from Labs with them.
  const pick = (from: Task[]) => {
    const some = quick.length > 0, quieter = applyQuiet(from, applyQuick(from, quick, today, doneColumn), some, quietOnly);
    const followed = applyQuiet(from, applyQuiet(from, quieter, some || !!quietOnly, sinceOnly), some || !!quietOnly || !!sinceOnly, follows.only);
    return applyQuiet(from, followed, some || !!quietOnly || !!sinceOnly || !!follows.only, asked.only);
  };
  const passing = useMemo(() => pick(searched), [searched, quick, today, doneColumn, quietOnly, sinceOnly, follows.only, asked.only]);
  const due = useDueAhead({ on: labs.due, tasks: passing, today, doneColumn }); // Labs: one day of what passes the filters
  const shown = due.shown;
  // A share preview should match the typed query, even while the visible board is waiting for search to settle.
  // And it holds no word of the person's own project: which tasks are in that is theirs alone.
  const typed = shareOpen && (query !== effectiveQuery || projectOnly) ? applyMilestone(searchTasks(fieldMatched, query), effMs) : null;
  const snapshotTasks = typed ? applyDue(pick(typed), due.only, today, doneColumn) : shown;
  const totalByColumn = useMemo(() => groupByColumn(columns, tasks), [columns, tasks]);
  const allAgents = useMemo(() => agentNames(tasks, defs), [tasks, defs]);
  const orderedMilestones = useMemo(() => orderMilestones(milestones), [milestones]);
  const msProgress = useMemo(
    () => new Map(milestones.map((m) => [m.id, milestoneProgress(m, tasks, doneColumn)])),
    [milestones, tasks, doneColumn],
  );
  const filteringBy = filter !== "everyone" || kind !== "all" || (!!ffDef && !!fieldFilter?.value) || !!effectiveQuery.trim() || quick.length > 0 || !!quietOnly || !!sinceOnly || !!follows.only || !!asked.only || !!effMs || !!projectOnly || !!periodOnly;
  const filtering = filteringBy || !!due.only;
  // What was finished a while ago waits behind one row of the Done column. Never while something is looked for, or grouped.
  const [olderOpen, setOlderOpen] = useState(false);
  const foldDone = view === "board" && columns.length > 1 && !filtering && !rowBy;
  const { groups, older } = useMemo(() => {
    const g = groupByColumn(columns, shown);
    const past = foldDone && doneColumn ? olderDone(g[doneColumn] ?? [], today) : null;
    if (past?.size && !olderOpen && doneColumn) g[doneColumn] = (g[doneColumn] ?? []).filter((t) => !past.has(t.id));
    return { groups: g, older: past?.size ?? 0 };
  }, [columns, shown, foldDone, olderOpen, doneColumn, today]);
  const rowFacts = useMemo(() => ({ people, milestones, today, meId, doneColumn, tasks }), [people, milestones, today, meId, doneColumn, tasks]);
  const lanes = useMemo<Lane[] | null>(() => (rowBy ? lanesOf(rowBy, columns.flatMap((c) => groups[c.id] ?? []), rowFacts) : null), [rowBy, columns, groups, rowFacts]);
  const foldedLanes = useMemo(() => new Set(rowBy ? (lanes ?? []).filter((l) => folded.includes(foldKey(rowBy.id, l.key))).map((l) => l.key) : []), [rowBy, lanes, folded]);
  // filters that are on (the search is not counted: it has its own box); the Filters row opens itself while any is on
  const activeCount = (filter !== "everyone" ? 1 : 0) + (kind !== "all" ? 1 : 0) + (ffDef && fieldFilter?.value ? 1 : 0) + quick.length + (quietOnly ? 1 : 0) + (sinceOnly ? 1 : 0) + (follows.only ? 1 : 0) + (asked.only ? 1 : 0) + (effMs ? 1 : 0) + (projectOnly ? 1 : 0) + (periodOnly ? 1 : 0);
  /** Clears the search and every filter (rows and the look of the cards stay: they hide nothing). */
  const showAllTasks = () => { setQuery(""); setFilter("everyone"); setKind("all"); setFieldFilter(null); setQuick([]); quiet.clear(); since.clear(); follows.clear(); asked.clear(); due.clear(); mineHere.clear(); setPeriodPicked(false); setMsFilter(""); views.leave(); };
  // A view may name what nobody uses on this board just now: that is still something to make rows or colours by.
  const colorFacts = useMemo(() => ({ today, doneColumn, people, milestones }), [today, doneColumn, people, milestones]);
  const viewRows = useMemo(() => [{ id: BY_PERSON, name: "Person" }, { id: BY_LABEL, name: "Label" }, { id: BY_MILESTONE, name: "Milestone" }, { id: BY_DUE, name: "Due date" }, ...rowsBy.filter((r) => r.def)], [rowsBy]);
  const lookNow = useMemo<LookOf>(() => ({ look, off: (p) => look.hide.includes(p) || (p === "person" && rowBy?.id === BY_PERSON) || (p === "milestone" && (look.size === "compact" || rowBy?.id === BY_MILESTONE)), color: (t) => cardColor(colorBy, t, colorFacts), rows: !!rowBy }), [look, colorBy, colorFacts, rowBy?.id]);
  const views = useSavedViews({
    wanted: !!data && (filtersOpen || activeCount > 0 || !!groupId || !isPlainLook(look)), ctx, personal, canWrite: can.write,
    now: { who: filter, kind, quick, words: query, field: ffDef && fieldFilter?.value ? { id: ffDef.id, value: fieldFilter.value } : null, milestone: milestoneError ? msFilter : effMs, group: rowsBy.some((r) => r.id === groupId) ? groupId : "", as: VIEW_ORDER.includes(view) ? view : "board", look, ...(view === "table" ? { table: tableShowing(sort, tableSetup) } : {}), ...(view === "calendar" && calendar?.mode ? { calendar: calendar.mode } : {}) },
    facts: { filterDefs, groupDefs: viewRows, milestones, milestonesRead: !milestoneError, tasks, people },
    own: [follows.only && "Following", asked.only && "Requests", quietOnly && "Gone quiet", sinceOnly && "Since you last looked", projectOnly && `In ${projectOnly.name}`, periodOnly && `In ${periodOnly.name}`].flatMap((x) => x || []),
    table: tableShowing(sort, tableSetup),
    show: (s) => {
      showAllTasks();
      setFilter(s.who); setKind(s.kind); setQuick([...s.quick]); setQuery(s.words); setFieldFilter(s.field); setMsFilter(s.milestone); setGroupId(s.group);
      if (s.look) setLook(s.look);
      if (s.table) chooseTable({ cols: undefined, widths: undefined, group: undefined, totals: undefined, folded: undefined, ...s.table.setup, also: s.table.sorts.slice(1) }, s.table.sorts[0] ?? null);
      if (s.as === "calendar") chooseCalendar({ mode: s.calendar });
      chooseView(s.as);
    },
  });
  const filtersShown = filtersOpen || activeCount > 0 || views.on;
  // The filters row opens above the view, which slides down for it instead of dropping.
  const page = useRef<HTMLDivElement>(null);
  useKeepPlace(page);
  const cardMenu = useCardMenu(page, can.write);
  useListMotion(page, VIEW_ROW, { selector: ":scope > .tb-view", layout: filtersShown ? "filters" : "" });
  // What the filters let through. When it changes the tasks are other tasks, so the board settles instead of shuffling.
  const shownBy = JSON.stringify([filter, kind, ffDef && fieldFilter?.value ? [ffDef.id, fieldFilter.value] : null, effectiveQuery.trim(), quick, quietOnly, !!sinceOnly, !!follows.only, !!asked.only, effMs, projectOnly?.name ?? "", periodOnly?.id ?? "", rowBy?.id ?? ""]);
  /** The card that just came or moved: its column draws as far down as it, however long the column is. */
  const bring = useRef<string | null>(null);
  const landCard = useBoardMotion(colsRef, lanes ? lanes.flatMap((l) => foldedLanes.has(l.key) ? [] : columns.map((c) => ({ id: `${c.id}/${l.key}`, cards: l.tasks.filter((t) => t.column === c.id).map((t) => t.id) }))) : view === "board" ? columns.map((c) => ({ id: c.id, cards: (groups[c.id] ?? []).map((t) => t.id) })) : NO_COLUMNS, shownBy);
  const msTitles = useMemo(() => new Map(milestones.map((m) => [m.id, m.title])), [milestones]);
  const timelineMs = effMs === "none" ? [] : msSel ? [msSel] : milestones;
  const mePerson = people.find((x) => x.id === meId);
  const canApprove = !personal && canApproveRuns(can, mePerson);
  const handsTo = useCallback((t: Task) => mayHandOff(t, { personal, canWrite: can.write, meId }), [personal, can.write, meId]);
  const canConfigure = !!data && (can.columns || !!can.levels?.org || !!can.levels?.workspace || !!can.levels?.project);
  const open = openId ? tasks.find((t) => t.id === openId) ?? null : null;
  // The tasks before and after the open one, in the order they are drawn in: its column, its table or its timeline.
  const [beside, setBeside] = useState<{ prev: string | undefined; next: string | undefined }>({ prev: undefined, next: undefined });
  const [stepped, setStepped] = useState<1 | -1 | 0>(0);
  useEffect(() => {
    if (!openId) { if (stepped) setStepped(0); return; }
    const here = [...(page.current?.querySelectorAll<HTMLElement>("[data-task]") ?? [])].find((n) => n.dataset.task === openId && !n.closest('[role="dialog"]'));
    const list = here ? [...new Set([...(here.closest(".col, .lanes, .tv, .tl-un, .tl-grid") ?? page.current ?? document).querySelectorAll<HTMLElement>("[data-task]")].map((n) => n.dataset.task))] : [];
    const at = list.indexOf(openId), prev = at > 0 ? list[at - 1] : undefined, next = at < 0 ? undefined : list[at + 1];
    if (prev !== beside.prev || next !== beside.next) setBeside({ prev, next });
  });
  const stepTo = (id: string, by: 1 | -1) => {
    setStepped(by);
    [...document.querySelectorAll<HTMLElement>("[data-task]")].find((n) => n.dataset.task === id)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    setOpenId(id);
  };
  // Not before it is known who I am: a task of mine has its row already.
  const openRow = open && data && meId ? shownTask(open, data.board, meId) : null;
  useEffect(() => openRows.current?.show(openRow), [openRow?.id, openRow?.title, openRow?.subtitle, openRow?.mine]);
  // Linked to items of other apps, by this person alone.
  useEffect(() => { mini.shared?.linkable?.(open ? { key: taskLinkKey(open.id, personal), title: open.title } : null); }, [open?.id, open?.title, personal]);
  useEffect(() => () => mini.shared?.linkable?.(null), []);
  // An Agent beside the board can offer the open task (CONTRACT § 5, `beside.item`): its id and title, never its words.
  useEffect(() => { try { return mini.ui?.besideItem?.(open && { kind: "task", id: open.id, title: open.title }); } catch { return undefined; /* not hosted */ } }, [open?.id, open?.title]);

  const openMention = async (id: string, active: () => boolean): Promise<boolean | "routed"> => {
    if (!active() || liveBoardApi.current !== api) return false;
    const keepCurrentTask = () => {
      if (openIdNow.current !== id && blockFollowing.current?.()) {
        throw new Error("Finish or close the current task before opening this mention. It stays unread.");
      }
    };
    keepCurrentTask();
    if (tasks.some(task => task.id === id)) { setOpenId(id); return true; }
    const ticket = ++openEpoch.current;
    const { task } = await api.task(id);
    if (!active() || liveBoardApi.current !== api || openEpoch.current !== ticket) return false;
    keepCurrentTask();
    const org = bare(ctx.org);
    const taskOrg = (task as Task & { orgId?: string } | undefined)?.orgId;
    if (!ctx.account || !org || task?.id !== id || taskOrg !== org || !task.workspaceId) {
      throw new Error("Mini could not verify the board for this mention.");
    }
    const workspace = bare(task.workspaceId), project = bare(task.projectId);
    if (!workspace) throw new Error("Mini could not verify the board for this mention.");
    if (workspace === bare(ctx.workspace) && project === bare(ctx.project)) {
      // The Board may have caught up while the exact task lookup was pending.
      const current = latestBoard.current;
      if (current?.board.id === task.boardId && bare(current.board.workspaceId) === workspace &&
          bare(current.board.projectId) === project && current.tasks.some(row => row.id === id &&
            row.boardId === task.boardId && bare(row.workspaceId) === workspace && bare(row.projectId) === project)) {
        setOpenId(id);
        return true;
      }
      throw new Error("Refresh this board before opening the mentioned task.");
    }
    mini.ui.openView({ view: "main", params: { task: id }, context: {
      account: ctx.account, org, workspace: `${ctx.account}/${workspace}`, ...(project ? { project } : {}),
    }, beside: true });
    return "routed";
  };

  const reloadMilestones = () => readMilestones().then(publishMilestones);
  const retryMilestones = async () => {
    if (liveBoardApi.current !== api || milestoneRetry.current === api) return;
    milestoneRetry.current = api;
    setRetryingMilestones(true);
    try { await reloadMilestones(); }
    finally {
      if (milestoneRetry.current === api) milestoneRetry.current = undefined;
      if (liveBoardApi.current === api) setRetryingMilestones(false);
    }
  };
  /** A timeline bar or a card in the week moved to another day: the task's due date moves there. */
  const reschedule = async (t: Task, due: string | null, undoing?: UndoDue): Promise<Task | undefined> => {
    if (!data || t.due === due || liveBoardApi.current !== api) return;
    const shared = !data.board.personal;
    if (shared && reschedulingSharedCards.has(t.id)) {
      mini.ui.toast("Wait for the current due-date change before moving this task again.");
      return;
    }
    if (shared) reschedulingSharedCards.add(t.id);
    try {
      const fresh = await api.updateTask(t.id, { due, ...(shared ? { base: t } : {}) });
      if (liveBoardApi.current !== api) return;
      if (fresh?.id !== t.id || fresh.due !== due) {
        mini.ui.toastError("Board could not confirm this due date. Check the task before trying again.");
        return;
      }
      const current = latestBoard.current?.tasks.find(task => task.id === t.id);
      if (shared && !current) return;
      if (shared && current && current.updatedAt > fresh.updatedAt && current.due !== due) {
        say(`${current.title}: the board has a newer due date.`);
        return;
      }
      since.own(t, { ...t, due: fresh.due });
      replaceTask(fresh, { keepNewer: shared });
      if (undoing) { say(undoAnnouncement(undoing)); return fresh; }
      const title = current?.title ?? t.title;
      // Several days one after another (the arrow keys) are one change: undo goes back to the day it started from.
      const last = activeUndo.current;
      const from = last?.kind === "due" && last.id === t.id && last.to === t.due ? last.from : t.due;
      setUndo(from === due ? null : { kind: "due", id: t.id, title, from, to: due, expires: Date.now() + UNDO_MS });
      say(`${title}: ${t.due ? shortDay(t.due) : "no date"} → ${due ? shortDay(due) : "no date"}`);
      return fresh;
    } catch (e) { if (liveBoardApi.current === api) mini.ui.toastError(explain(e)); }
    finally { if (shared) reschedulingSharedCards.delete(t.id); }
  };
  /** The week (Labs): one card on another day. A read that was under way waits, and a save that was turned down shows the board as it is. */
  const moveDay = async (t: Task, due: string | null): Promise<Task | undefined> => {
    busy.current++;
    let saved: Task | undefined;
    try { saved = await reschedule(t, due); return saved; }
    finally { busy.current--; if (saved) flush(); else void load(true); }
  };
  const [renameId, setRenameId] = useState<string | null>(null);
  /** A new name typed on the card, and the old one by its Undo. */
  const rename = async (t: Task, title: string, undoing?: UndoTitle) => {
    if (!data || t.title === title || liveBoardApi.current !== api) return;
    const fresh = await write(() => api.updateTask(t.id, { title, ...(data.board.personal ? {} : { base: t }) }));
    if (!fresh || liveBoardApi.current !== api) return;
    if (fresh.id !== t.id || fresh.title !== title) { mini.ui.toastError("Board could not confirm the new name. Check the task before trying again."); return; }
    since.own(t, { ...t, title });
    replaceTask(fresh, { keepNewer: !data.board.personal });
    void sync(true);
    if (undoing) { say(undoAnnouncement(undoing)); return; }
    setUndo({ kind: "title", id: t.id, title, from: t.title, expires: Date.now() + UNDO_MS });
    say(`Renamed to ${title}. Press Z to undo.`);
  };
  const renaming: Renaming = { id: renameId, keep: (t, title) => void rename(t, title), close: (t, byKey) => { setRenameId(null); if (byKey) showCard(t.id); } };
  /** A step ticked in the open sheet: only its notes changed, so the sidebar's list has nothing new to read. */
  const afterStep = (t: Task) => {
    const old = tasks.find((x) => x.id === t.id);
    if (old) since.own(old, t);
    replaceTask(t, { keepNewer: !personal });
  };
  const afterSave = (t: Task) => {
    const old = tasks.find((x) => x.id === t.id);
    afterStep(t);
    void sync(true);
    if (old && (old.column !== t.column || (old.milestoneId ?? null) !== (t.milestoneId ?? null))) reloadMilestones(); // its counts changed
  };
  const afterComment = (id: string) => {
    if (liveBoardApi.current !== api || open?.id !== id) return;
    setData(d => {
      const card = d?.tasks.find(t => t.id === id);
      // A newer shared row might already include the comment. Keep its count until the usual Board refresh.
      if (!d || !card || (!personal && card !== open)) return d;
      return { ...d, tasks: d.tasks.map(t => t === card ? { ...t, commentCount: t.commentCount + 1 } : t) };
    });
  };
  const onRun = async (t: Task) => {
    const why = runBlockedReason(t, data?.board);
    if (why) { handoffRead.current = undefined; setOpenId(t.id); mini.ui.toast(why); return; } // the sheet is where approval is asked for
    const handoff = (card: Task) => {
      const ms = milestones.find((m) => m.id === card.milestoneId) ?? null;
      runWithAgent(card, data?.board, { milestone: ms, progress: ms ? (msProgress.get(ms.id) ?? milestoneProgress(ms, tasks, doneColumn)) : null, links: links.get(card.id), names, lookOnly: !personal && !can.write });
    };
    if (personal) { handoff(t); return; }
    const navigation = openEpoch.current;
    if (!ctx.account || (handoffRead.current?.api === api && handoffRead.current.taskId === t.id && handoffRead.current.openEpoch === navigation)) return;
    // Repeated presses share one read, but a task selection or closing a sheet supersedes it.
    const attempt = { api, taskId: t.id, openEpoch: navigation };
    handoffRead.current = attempt;
    const currentHandoff = () => handoffRead.current === attempt && liveBoardApi.current === api && openEpoch.current === navigation;
    try {
      // Always read the card, including when it was unassigned on the rendered board.
      const [review, who] = await Promise.all([api.task(t.id), whoAmI(ctx.account)]);
      const fresh = review.task;
      if (!currentHandoff()) return;
      const blocked = sharedHandoffReason(t, fresh, who?.id);
      if (blocked) {
        if (fresh?.id === t.id && fresh.boardId === t.boardId && fresh.workspaceId === t.workspaceId && fresh.projectId === t.projectId) replaceTask(fresh);
        mini.ui.toastError(blocked);
        return;
      }
      const approved = runBlockedReason(fresh, data?.board);
      if (approved) { replaceTask(fresh); setOpenId(t.id); mini.ui.toast(approved); return; }
      const assigneeId = assignedUserId(fresh);
      if (assigneeId) {
        const orgId = bare(ctx.org);
        const reviewedRevision = review.reviewedRevision;
        if (!orgId || !reviewedRevision || !/^[0-9a-f]{64}$/.test(reviewedRevision)) {
          mini.ui.toastError("Portal did not confirm this assignment for Agent. Reopen the card with a current Portal.");
          return;
        }
        // The shell can fall back to an older Agent's main view. Pass no prompt or other launch effect.
        mini.ui.openView({ app: "dev.mini.agent", view: "assigned-task-plan", slot: "pane", newInstance: true,
          params: { assignment: { account: ctx.account, hostWorkspace: ctx.workspace, orgId, workspaceId: fresh.workspaceId,
            projectId: fresh.projectId ?? null, boardId: fresh.boardId, taskId: fresh.id, assigneeId, reviewedRevision } } });
        mini.ui.toast("Review this assignment in Agent before drafting a plan.");
        return;
      }
      handoff(fresh);
    } catch {
      if (currentHandoff()) mini.ui.toastError("Could not verify the current task and assignee. Nothing was opened in Agent.");
    } finally {
      if (handoffRead.current === attempt) handoffRead.current = undefined;
    }
  };
  const replaceTask = (t: Task, { keepNewer = false } = {}) => setData(d => {
    if (!d) return d;
    const current = d.tasks.find(task => task.id === t.id);
    // The original save can succeed before a newer board read, but arrive back at the sheet after it.
    if (!current || (keepNewer && current.updatedAt > t.updatedAt)) return d;
    return { ...d, tasks: d.tasks.map(task => task === current ? { ...task, ...t } : task) };
  });
  const write = async <T,>(fn: () => Promise<T>, words: (e: unknown) => string = explain): Promise<T | undefined> => {
    busy.current++;
    try { return await fn(); }
    catch (e) { mini.ui.toastError(words(e)); void load(); }
    finally { busy.current--; flush(); }
  };
  /** Who has room (Labs): gives a task to someone, or back to nobody. Null when it was not saved (the board said why). */
  const handTask = async (t: Task, to: Address | null): Promise<Task | null> => {
    const saved = await write(() => handOver(api, t, to), (e) => firstWords(e, t, people, meId) ?? explain(e));
    if (!saved || liveBoardApi.current !== api) return null;
    since.own(t, { ...t, assignee: saved.assignee, assigneeLabel: saved.assigneeLabel });
    replaceTask(saved, { keepNewer: true });
    void sync(true);
    return saved;
  };
  /** From a task's menu: one that nobody has becomes the person's own. */
  const takeTask = async (t: Task) => {
    if (!meId || assigneeValue(t) || !await handTask(t, `user:${meId}`)) return;
    setUndo({ kind: "mine", id: t.id, title: t.title, expires: Date.now() + UNDO_MS });
    say(`${t.title} is assigned to you`);
  };
  /** What a change of several tasks marked done, until it ends. */
  const finishedNow = useRef<Task[]>([]);
  /** Change several tasks (Labs): one of them, through the same saves as its own card. Throws when it was not saved or not confirmed. */
  const changeOne = async (t: Task, change: Change, index?: number, label?: string | null): Promise<Task> => {
    const now = latestBoard.current;
    if (!now?.can.write || liveBoardApi.current !== api) throw notReady("The board is not ready. Try again in a moment.");
    if (completing.current.has(t.id) || movingSharedCards.has(t.id) || reschedulingSharedCards.has(t.id)) throw Object.assign(new Error("Another change to it is still being saved."), { code: "conflict" });
    const guard = change.kind === "move" ? movingSharedCards : change.kind === "due" ? reschedulingSharedCards : undefined;
    guard?.add(t.id);
    busy.current++;
    try {
      // It goes with what the task was, so one that a teammate, an agent or another window just changed is turned down, not changed again.
      const saved = await api.updateTask(t.id, change.kind === "move"
        ? { column: change.to, ...(index === undefined ? {} : { index }), workflowRevision: now.board.reviewWorkflow?.revision, base: t }
        : { ...patchOf(change, label), base: t });
      if (!confirms(saved, t, change)) throw new Error("Board could not confirm this change. Check the task before trying again.");
      if (liveBoardApi.current !== api) return saved;
      since.own(t, change.kind === "move" ? { ...t, column: change.to } : change.kind === "due" ? { ...t, due: saved.due } : { ...t, assignee: saved.assignee, assigneeLabel: saved.assigneeLabel });
      if (change.kind === "move") {
        setData((d) => (d ? { ...d, tasks: moveLocal(d.tasks, t.id, change.to, index) } : d));
        setMilestones((ms) => adjustProgress(ms, t, change.to, boardDoneColumn(now.board)));
      }
      replaceTask(saved, { keepNewer: true });
      if (change.kind === "move" && t.column !== change.to && change.to === boardDoneColumn(now.board)) finishedNow.current.push(saved);
      return saved;
    } finally { guard?.delete(t.id); busy.current--; }
  };
  /** Cells of the table: one task, through the same saves as its own card. Throws when it was not saved or not confirmed. */
  const saveCells = async (t: Task, set: CellSet): Promise<Task> => {
    if (!latestBoard.current?.can.write || liveBoardApi.current !== api) throw notReady("The board is not ready. Try again in a moment.");
    if (completing.current.has(t.id) || movingSharedCards.has(t.id) || reschedulingSharedCards.has(t.id)) throw Object.assign(new Error("Another change to it is still being saved."), { code: "conflict" });
    const guard = set.due !== undefined ? reschedulingSharedCards : undefined;
    guard?.add(t.id);
    busy.current++;
    try {
      const saved = await api.updateTask(t.id, { ...patchFor(set), base: t });
      if (saved?.id !== t.id) throw new Error("Board could not confirm this change. Check the task before trying again.");
      // A part that is gone (its milestone, its person) is said to be gone: an answer without it would leave the old one on screen.
      const whole: Task = { ...saved, milestoneId: saved.milestoneId ?? null, assignee: saved.assignee ?? null, assigneeLabel: saved.assigneeLabel ?? null };
      if (liveBoardApi.current !== api) return whole;
      since.own(t, withSet(t, set, latestBoard.current?.people ?? []));
      replaceTask(whole, { keepNewer: true });
      return whole;
    } finally { guard?.delete(t.id); busy.current--; }
  };
  const tableEdits = useTableEdits({
    board: () => latestBoard.current, read: () => readAgain(), save: saveCells, move: changeOne, onUndo: (u) => setUndo(u), say: (words) => say(words),
    onEnd: (saved, failed, counts) => { if (saved) void sync(true); if (failed) void load(true); else flush(); finishedNow.current = []; if (counts) void reloadMilestones(); },
  });
  /** A task typed at the end of a group of the table: it belongs to that group, and to what is filtered. */
  const addInTable = async (title: string, gives: GroupGives): Promise<boolean> => {
    const { column = firstAddColumn, field, assignee, due: day, milestoneId } = gives, joins = joinsShown(field ? { [field.id]: field.value } : {}, day);
    const to = assignee === undefined ? undefined : assigneeFromValue(assignee);
    const made = await write(() => makeOne({ title, column, ...joins, ...(to ? { assignee: to } : {}), ...(milestoneId ? { milestoneId } : {}) }));
    if (!made || liveBoardApi.current !== api) return false;
    madeNow.current.push(made);
    listAdded(1, made.column);
    if (made.milestoneId) void reloadMilestones();
    return true;
  };
  /** Tasks are not selected in these views, only opened and moved. */
  const noPicks = view === "timeline" || view === "calendar" || view === "insights";
  const say = (msg: string) => setAnnounce((p) => (p === msg ? `${msg}\u00a0` : msg));
  const inOrder = useMemo(() => (lanes ? lanes.flatMap((l) => l.tasks) : columns.flatMap((c) => groups[c.id] ?? [])), [lanes, columns, groups]);
  const readAgain = async () => { const was = latestBoard.current; await load(true); return kept?.now().offline ? (kept.keeping() ? latestBoard.current : null) : latestBoard.current === was ? null : latestBoard.current; };
  const several = useSeveral({ // Labs
    on: labs.several && can.write, tasks: noPicks ? NO_TASKS : inOrder, behind: () => stale.current, save: changeOne, say,
    read: readAgain,
    onFound: (t, saved) => since.own(t, saved),
    onEnd: (changed, failed) => {
      if (changed) void sync(true); if (failed) void load(true); else flush();
      const made = finishedNow.current.splice(0);
      if (changed && activeUndo.current?.kind === "time") setUndo(null); // it was about a change before this one
      void doneTime.after(made);
    },
  });
  // Automatic steps of the board (autoStep.ts): what somebody changes here may start one.
  const [stepsOpen, setStepsOpen] = useState(false);
  const auto = useAutoSteps({ on: !!data, ctx, personal, canWrite: can.write, me, today, doneColumn, tasks, marks: stepMarks, ports: {
    board: () => latestBoard.current, read: readAgain, save: saveCells, move: changeOne, comment: async (id, body) => { await api.addComment(id, body); afterStepComment(id); }, offline: () => !!kept?.now().offline, say: (words) => say(words),
    free: (id) => !completing.current.has(id) && !movingSharedCards.has(id) && !reschedulingSharedCards.has(id) && !quickAddFlight.current,
    onEnd: (changed, failed, counts) => { if (changed) void sync(true); if (failed) void load(true); else flush(); finishedNow.current = []; if (counts) void reloadMilestones(); },
  } });
  stepStarts.current = auto.happened;
  // What went out while no board was open has its followers told and its steps done now that one is.
  useEffect(() => {
    if (!kept || !follows.open) return;
    void takeAway(viewStore(ctx.workspace), waitingKey(bare(ctx.account), bare(ctx.project))).then((a) => {
      if (!a) return;
      sentAway.current = { ...sentAway.current, ...a.sentAs };
      wentOut.current(); wordsGo.current((id) => a.sentAs[id]);
      for (const h of a.heard) hear.current(h);
      for (const h of a.steps) stepStarts.current(h);
    }).catch(() => { /* the changes themselves are sent */ });
  }, [kept, follows.open]);
  const afterStepComment = (id: string) => setData((d) => (d ? { ...d, tasks: d.tasks.map((t) => (t.id === id ? { ...t, commentCount: t.commentCount + 1 } : t)) } : d));
  // Time still to come on the person's Schedule for what they mark done
  const doneTime = useDoneTime({ active: activeUndo, show: setUndo, today, say, done: (ids) => ids.every((id) => { const now = latestBoard.current; return !!now && now.tasks.some((t) => t.id === id && t.column === boardDoneColumn(now.board)); }) });
  const sharedLinks = useRef(NO_LINKS);
  const finished = useFinishedOffer({ on: !personal && can.write, api, tasks, people, meId, doneColumn, reviewColumn: reviewColumnOf(data?.board, doneColumn), reviewer: (t) => whoReviews(t, data?.board, people, meId), say, onTold: () => void load(true), links: (id) => sharedLinks.current.get(id) ?? [] });
  // One surface (labs; BoardSurface.tsx): a card on the personal board can be the same object as a note and a sticky
  // Linked work: what was added to these tasks from other apps, shared with the board (linkedWork.ts) or only here (privateWork.ts)
  const linked = useBoardWork({ enabled: !!data, personal, ctx, tasks, canWrite: can.write, isGone });
  sharedLinks.current = linked.links;
  const mine = usePrivateWork({ enabled: !!data, store: prefs, storeKey: privateKey(ctx), workspace: ctx.workspace, tasks, isGone });
  const links = useMemo(() => allLinks(linked.links, mine.links), [linked.links, mine.links]);
  const privateLinks = useMemo(() => allLinks(NO_LINKS, mine.links), [mine.links]);
  const copyTo = useCopyTo({ ctx, taskOpen: !!openId, mayAdd: personal || can.write, board: data?.board.project?.name ?? data?.board.workspace?.name ?? "another board", store: prefs, link: mine.add });
  /** The task "Link something…" is open for. */
  const [linking, setLinking] = useState<string | null>(null);
  const linkingTo = linking !== null && linking === openId ? linking : null;
  useEffect(() => setLinking(null), [openId]);
  const names = useAppNames(!!arrival || !!linkingTo || !!formsOpen || (!!openId && links.has(openId)));
  const canLink = can.write && linked.writable;
  /** Opens the task on this board that has it, unless an open task would lose what is typed in it. Answers its title, or null when there is none. */
  openTaskOf.current = async (work) => {
    const ids = await linked.tasksWith(work), there = liveBoardApi.current === api ? (latestBoard.current?.tasks ?? []).filter((t) => ids.includes(t.id)) : [];
    const t = there.find((x) => x.column !== doneColumn) ?? there[0];
    if (t && !(sheetHeld() && openIdNow.current !== t.id)) setOpenId(t.id);
    return t?.title ?? null;
  };
  /** An event the board shares on that task already needs no link of the person's own beside it. */
  const addLink = async (task: string, w: AnyWork) => {
    if (onlyHere(task)) throw new Error("This task is not sent yet. Link it once you are online.");
    if (isPrivate(w)) return sharedToo(w, linked.links.get(task)) ? "already" as const : mine.add(task, w);
    const how = await linked.add(task, w), t = latestBoard.current?.tasks.find((x) => x.id === task);
    if (how === "added" && t && !personal) follows.hear({ task: t, link: w });
    return how;
  };
  const meetings = useMeetings(open?.id, (open && links.get(open.id)) || []);
  const records = useRecords(open ?? undefined, (open && links.get(open.id)) || []);
  const [freshWork, setFreshWork] = useState<string>();
  const cameFrom = useCallback((id: string) => origins.of(id), [origins.known]);
  const linkedCount = useCallback((id: string) => links.get(id)?.length ?? 0, [links]);
  const canTalk = useCreativeHere(!!data && (personal || can.write) && tasks.length > 0);
  const surface = useBoardSurface({ scope: personal ? personalKey(ctx.workspace) : `org:${bare(ctx.workspace)}`, personal, data, setData, linkApi, openId, say });
  const currentChecks = (store: typeof checkStore) => !!store && liveBoardApi.current === api && checkScope.current === store;
  const forgetCheck = async (store: NonNullable<typeof checkStore>, entry: PendingCompletion) => {
    await store.clear(entry).catch(() => {
      if (currentChecks(store)) mini.ui.toastError("Mini could not remove the local completion check.");
    });
    await refreshChecks(store);
  };
  const readCompletion = async (store: NonNullable<typeof checkStore>, entry: PendingCompletion) => {
    if (!currentChecks(store)) return;
    const status = await api.readCompletionReceipt?.(entry.taskId, entry.taskRevision, entry.workflowRevision).catch(() => undefined);
    if (!currentChecks(store)) return;
    const destination = columns.find((c) => c.id === entry.destination)?.name ?? entry.destination;
    const message = status?.receipt
      ? "Portal recorded your review of this task version."
      : status?.column === entry.destination
        ? `The task is now in ${destination}, but Portal has no matching record of your review.`
        : status
          ? "Portal has no matching record of your review. Mini did not resend the move."
          : "Mini could not confirm whether Portal recorded your review. Mini did not resend the move.";
    if (status?.receipt) mini.ui.toast(message); else mini.ui.toastError(message);
    say(message);
    if (status?.receipt) await forgetCheck(store, entry);
    else await refreshChecks(store);
    if (currentChecks(store)) {
      stale.current = true;
      flush(); // A write in flight defers the refresh until its finally block.
    }
  };
  const actOnCompletion = async (entry: PendingCompletion, action: "check" | "forget") => {
    if (!checkStore || completionCheckFlight.current?.store === checkStore || completing.current.has(entry.taskId) || !currentChecks(checkStore)) return;
    const flight = { store: checkStore };
    completionCheckFlight.current = flight;
    setChecking(entry.generation);
    try {
      if (action === "check") await readCompletion(checkStore, entry);
      else await forgetCheck(checkStore, entry);
    } finally {
      if (completionCheckFlight.current === flight) {
        completionCheckFlight.current = undefined;
        if (currentChecks(checkStore)) setChecking(null);
      }
    }
  };


  // ---- adding
  const linePlan = useLinePlan({ active: activeUndo, show: setUndo, say, today }); // Labs: a new task's time, said with it
  /** What a task typed into a column has besides its title: what the person filled in, and what keeps it among the tasks shown. */
  const joinsShown = (values: FieldValues, dueOn?: string, whoSaid?: string): Pick<NewTask, "assignee" | "fields" | "milestoneId" | "due" | "labels"> => {
    const fields = fieldsPatch(shownDefs, {}, values);
    // while a task list is filtered by a field value, a new task gets that value so it does not vanish from the view
    if (ffDef && fieldFilter?.value && fieldFilter.value !== "none" && !(ffDef.id in fields) && (ffDef.type === "select" || ffDef.type === "person" || ffDef.type === "agent")) fields[ffDef.id] = fieldFilter.value;
    // …and while the list is filtered by a milestone, a new task joins it for the same reason
    const milestoneId = effMs && effMs !== "none" ? effMs : undefined;
    // …and in the board's rows it is of the row it was written in
    const lane = addLane === null ? undefined : lanes?.find((l) => l.key === addLane);
    const row = rowBy && lane ? toLane(rowBy, lane, NEW_IN_ROW, rowFacts) : null;
    for (const [id, v] of Object.entries(row?.patch.fields ?? {})) if (v !== null && !(id in fields)) fields[id] = v;
    // …and while one day of Due dates ahead (Labs) is shown alone, it is due that day
    const day = dueOn ?? (due.only && due.only !== "past" ? due.only : undefined);
    const who = whoSaid ?? (filter === "me" ? meId : "");
    // …and a label that is filtered by is put on it
    const label = ffDef?.id === LABEL_FILTER && fieldFilter?.value !== "none" ? ffDef.options?.find((o) => o.id === fieldFilter?.value)?.label : undefined;
    const labels = [...new Set([...(row?.shows.labels ?? []), ...(label ? [label] : [])])];
    return { ...(labels.length ? { labels } : {}), assignee: whoSaid === undefined && row?.shows.assignee ? row.shows.assignee : who ? userAddress(who) ?? undefined : undefined, fields: Object.keys(fields).length ? fields : undefined, milestoneId: row?.shows.milestoneId ?? milestoneId, ...(day ?? row?.shows.due ? { due: day ?? row?.shows.due ?? undefined } : {}) };
  };
  /** Lines pasted into the box of a column: a task each, one after another, with one Undo for all of them. */
  const quickAddLines = async (column: string, { tasks: lines, over, done }: PastedTasks, values: FieldValues, /** In the week (Labs): the day they are added to, for a line that names none. */ on?: string): Promise<boolean> => {
    if (quickAddFlight.current || liveBoardApi.current !== api) return false;
    let n = 0;
    try {
      for (const l of lines) {
        const made = await makeOne({ title: l.title, column, ...joinsShown(values, l.due ?? on, l.who), ...(l.notes ? { notes: l.notes } : {}) });
        madeNow.current.push(made); n++;
        if (liveBoardApi.current !== api) return false;
      }
    } catch (e) {
      mini.ui.toastError(n ? `${n} of ${lines.length} tasks were added. ${explain(e)}` : explain(e));
    }
    if (n) { listAdded(n, column); if (effMs && effMs !== "none") void reloadMilestones(); }
    const out = [over && `The first ${n} lines were added, ${over} more were not.`, done && `${done} ${done === 1 ? "line that was" : "lines that were"} ticked off already ${done === 1 ? "was" : "were"} left out.`].filter(Boolean);
    if (n === lines.length && out.length) mini.ui.toast(out.join(" "));
    return n > 0;
  };
  const quickAdd = async (column: string, title: string, values: FieldValues, dueOn?: string, said?: LineSaid): Promise<boolean> => {
    const t = title.trim();
    if (!data || !t || quickAddFlight.current) return false;
    if (column === reviewWorkflow?.doneColumn) { mini.ui.toast("Create this task outside Done so it can be reviewed."); return false; }
    const shown = joinsShown(values, dueOn, said?.who ?? undefined), { milestoneId } = shown;
    // What the line named itself ("#label", "!high", Labs) goes with what keeps the task among those shown.
    const labels = [...new Set([...(shown.labels ?? []), ...(said?.labels ?? [])])];
    const joins = { ...shown, ...(labels.length ? { labels } : {}), ...(said?.fields ? { fields: { ...shown.fields, ...said.fields } } : {}) };
    quickAddFlight.current = true;
    try {
      const result = await write(async () => ({
        task: await api.createTask({ title: t, column, ...joins }),
      }));
      if (!result || liveBoardApi.current !== api) return false;
      const made = result.task;
      const expectedTitle = data.board.personal ? cutTo(t, 200) : t.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
      // Confirm the new card and any shared milestone that was explicitly selected for it.
      if (typeof made?.id !== "string" || !made.id.trim() || made.boardId !== data.board.id || made.column !== column ||
          made.title !== expectedTitle || data.tasks.some(task => task.id === made.id) ||
          (!data.board.personal && milestoneId !== undefined && made.milestoneId !== milestoneId)) {
        mini.ui.toastError("Board could not confirm this new task. Your draft is still here. Check the board before trying again.");
        return false;
      }
      // A refresh may already show this card, including changes made after creation.
      addCard(made);
      void sync(true);
      if (made.milestoneId) void reloadMilestones();
      const to = columns.find((c) => c.id === column)?.name ?? "the board";
      say(`${made.title} added to ${to}${dueOn ? `, due ${shortDay(dueOn)}` : ""}${said?.who ? `, for ${said.who === meId ? "you" : people.find((p) => p.id === said.who)?.name ?? "a teammate"}` : ""}`);
      if (said && line) void linePlan.added(made, to, onlyHere(made.id) ? null : said.time, filtering ? " The board is filtered, so it may not show." : "");
      // Only the person puts a thing in their project, so the new card is not in it and does not show.
      if (projectOnly) mini.ui.toast(`Task added. It is not in ${projectOnly.name}, so it does not show here.`);
      return true;
    } finally { quickAddFlight.current = false; }
  };

  /** A task made here, unless a refresh already shows it. */
  const addCard = (made: Task) => {
    bring.current = made.id;
    since.own(undefined, made);
    setData((d) => d && !d.tasks.some(task => task.id === made.id) ? { ...d, tasks: [...d.tasks, made] } : d);
  };
  /** What a copy goes by, for a board as it is or as it was just read again. */
  const copyFrom = (b: BoardData, day: string): CopyFrom => ({ board: b.board, people: b.people, milestones, meId, today: day, doneColumn: boardDoneColumn(b.board),
    firstColumn: b.board.columns.find((c) => c.id !== b.board.reviewWorkflow?.doneColumn)?.id ?? "todo" });
  /** Duplicate, in a task's More menu: the copy opens, ready for its own date or person. */
  const duplicateTask = async (t: Task) => {
    if (!data || !can.write || quickAddFlight.current) return;
    const copy = copyOf(t, copyFrom(data, today));
    quickAddFlight.current = true;
    try {
      const made = await write(() => api.createTask(copy));
      if (!made || liveBoardApi.current !== api) return;
      if (typeof made.id !== "string" || !made.id || made.id === t.id || made.boardId !== data.board.id || made.title !== t.title) {
        mini.ui.toastError("Board could not confirm the copy. Check the board before trying again.");
        void load();
        return;
      }
      addCard(made);
      covers.copy(t.id, made.id);
      void sync(true);
      if (made.milestoneId) void reloadMilestones();
      mini.ui.toast(copyNote(t, copy));
      // Not over something that was opened or begun meanwhile.
      if (openIdNow.current === t.id && !blockFollowing.current?.()) setOpenId(made.id);
    } finally { quickAddFlight.current = false; }
  };
  /** The tasks one press of a form made, until they are said to be there with an Undo. */
  const madeNow = useRef<Task[]>([]);
  const listAdded = (n: number, column: string) => {
    void sync(true);
    const made = madeNow.current.splice(0), to = columns.find((c) => c.id === column)?.name ?? "the board", first = made[0];
    if (first && liveBoardApi.current === api) {
      const u: UndoAdded = { kind: "added", id: first.id, title: first.title, to, made: made.map((t) => ({ id: t.id, updatedAt: t.updatedAt })), expires: Date.now() + UNDO_DELETE_MS };
      setUndo(u);
      say(`${made.length === 1 ? `${first.title}. ` : ""}${addedWords(u)}. Press Z to undo.${filtering ? " The board is filtered, so it may not show." : ""}`);
    } else mini.ui.toast(addedWords({ made: Array(n), to }));
  };
  /** Takes back what a press just added: only the tasks nobody has touched since, one after another. */
  const undoAdded = async (u: UndoAdded) => {
    const left = () => addedLeft(u, latestBoard.current?.tasks ?? [], openIdNow.current), { go } = left();
    let { stay } = left(), gone = 0, skipped = 0;
    for (const id of go) {
      // Somebody may have started on this one while the others went: what was heard meanwhile waited for the write to end.
      if (stale.current) await load(true);
      if (liveBoardApi.current !== api) return;
      if (!left().go.includes(id)) { skipped++; stay++; continue; }
      let ok = false;
      await write(async () => { await api.deleteTask(id); ok = true; });
      if (liveBoardApi.current !== api) return;
      if (!ok) break; // why is said by the write itself
      gone++; origins.forget(id); since.ownGone(id);
      setData((d) => (d ? { ...d, tasks: d.tasks.filter((t) => t.id !== id) } : d));
    }
    void sync(true);
    if (u.plan && gone) {
      const off = await linePlan.takeOff(u.plan);
      if (liveBoardApi.current !== api) return;
      if (!off) { mini.ui.toast(`${addedBack(gone, stay)}. Its time is still on your Schedule: open it there to delete it.`); return; }
    }
    const words = `${addedBack(gone, stay)}${u.plan && "event" in u.plan && gone ? ", with its time" : ""}`;
    if (gone + skipped < go.length && !gone) return;
    say(words);
    if (stay || gone < go.length) mini.ui.toast(gone + skipped < go.length ? `${words}. The rest are still on the board.` : words);
  };
  /** Tasks from a list (Labs), and what another app sent: makes one task as the quick add does, and throws when it is not confirmed, so the list stops there. */
  const addListed = (item: ListItem): Promise<Task> => makeOne(listed(item));
  const listed = (item: ListItem): NewTask => {
    const fields = fieldsPatch(visibleFields(latestBoard.current?.board.fields ?? []), {}, item.fields);
    return { title: item.title, column: item.column, assignee: item.person ? userAddress(item.person) ?? undefined : undefined,
      ...(item.due ? { due: item.due } : {}), ...(item.notes ? { notes: item.notes } : {}), fields: Object.keys(fields).length ? fields : undefined,
      ...(item.labels?.length ? { labels: item.labels } : {}), ...(item.via ? { via: item.via } : {}) };
  };
  /** Makes one task and shows it. Throws when it is not confirmed. */
  const makeOne = async (task: NewTask): Promise<Task> => {
    const now = latestBoard.current;
    if (!now || quickAddFlight.current || liveBoardApi.current !== api) throw notReady("The board is not ready. Try again in a moment.");
    if (!now.can.write) throw notReady("You can view this board but not change it.");
    if (task.column === now.board.reviewWorkflow?.doneColumn) throw notReady("Create this task outside Done so it can be reviewed.");
    quickAddFlight.current = true;
    busy.current++;
    try {
      const made = await api.createTask(task);
      if (typeof made?.id !== "string" || !made.id.trim() || made.boardId !== now.board.id || now.tasks.some((t) => t.id === made.id))
        throw new Error("Board could not confirm this task.");
      if (liveBoardApi.current === api) addCard(made);
      return made;
    } finally { quickAddFlight.current = false; busy.current--; flush(); }
  };

  /** The same for a list, which can be taken back in one press. */
  const addForList = async (item: ListItem): Promise<Task> => { const t = await addListed(item); madeNow.current.push(t); return t; };

  /** Makes one task. One that may have been made although the answer was lost is looked for before anything is said. */
  const makeSure = async (task: NewTask): Promise<Task> => {
    const before = new Set(latestBoard.current?.tasks.map((t) => t.id));
    try { return await makeOne(task); }
    catch (e) {
      if (!mayHaveSaved(e)) throw new Error(explain(e));
      const now = await api.board().then((b) => b.tasks, () => null);
      if (!now) throw new Error(`${explain(e)} The task may have been made: look for it on the board before you try again.`);
      const there = now.find((t) => !before.has(t.id) && t.title === task.title && t.column === task.column && (!meId || t.createdBy?.id === meId));
      if (!there) throw new Error(explain(e));
      if (liveBoardApi.current === api) addCard(there);
      return there;
    }
  };
  /** A new task for what another app sent. */
  const makeForWork = (title: string, fields: FieldValues): Promise<Task> => makeSure(listed({ title, column: firstAddColumn, person: null, due: null, notes: "", fields }));
  /** Somebody's answers to a request form become a task they follow. */
  const sendRequest = async (task: NewTask, form: RequestForm): Promise<Task> => {
    const made = await makeSure(task);
    void sync(true);
    // One that waits here has no id a teammate knows yet: whose request it is goes with it.
    if (onlyHere(made.id)) { await later.wait(made.id, form); say(`${made.title} waits here until you are online.`); return made; }
    void forms.asked(made.id, form);
    follows.follow(made.id, true);
    say(`${made.title} is on the board. You follow it.`);
    return made;
  };
  /** It is on the task: show it there, unless the person has gone on or something else on the board is still open. */
  const workAdded = (work: AnyWork, t: Task, shown: boolean) => {
    void sync(true);
    say(`${work.title} added to ${t.title}`);
    if (shown) setArrival(null);
    const covered = settingsOpen || stepsOpen || periodsOpen || shareOpen || helpOpen || !!msManager || !!held || !!completion || !!recoveredTaskDraft;
    if (!shown || covered || (sheetHeld() && openIdNow.current !== t.id)) { mini.ui.toast(`Added to “${t.title}”`); return; }
    setFreshWork(keyOf(t.id, work));
    setOpenId(t.id);
  };

  // ---- moving
  const readCompletionPreview = async (request: CompletionRequest, boardId: Task["boardId"], reviewColumn: string, fromColumn: string) => {
    if (pendingReview.current !== request || liveBoardApi.current !== request.api) return;
    const read = {};
    completionRead.current = read;
    const currentRead = () => completionRead.current === read && pendingReview.current === request && liveBoardApi.current === request.api;
    setRefreshingCompletion(request);
    try {
      const snapshot = await request.api.readTaskReview?.(request.id);
      if (!currentRead()) return;
      const completionProof = snapshot?.completionReviewedRevision ?? snapshot?.reviewedRevision;
      if (!snapshot || typeof completionProof !== "string" || !completionProof) {
        setCompletion({ request, kind: "error", message: "This Portal cannot confirm the exact task version. Update Portal before closing reviewed work here." });
      } else if (snapshot.task.id !== request.id || snapshot.task.boardId !== boardId || snapshot.task.column !== reviewColumn) {
        setCompletion({ request, kind: "error", message: "This task is no longer in Review on this board. Refresh the board before trying again." });
        void load();
      } else if (snapshot.completionAuthority && snapshot.completionAuthority.workflowRevision !== request.workflowRevision) {
        setCompletion({ request, kind: "error", message: "The board's review workflow changed. Refresh before trying again." });
        void load();
      } else {
        const denied = reviewMoveReason(data?.board, fromColumn, request.column, meId, snapshot.completionAuthority?.canComplete);
        if (denied) setCompletion({ request, kind: "error", message: denied });
        else setCompletion({ request, kind: "ready", snapshot: { ...snapshot,
          completionProof: snapshot.assignedPlanCompletion?.status === "signed-off" ? snapshot.assignedPlanCompletion.reviewedRevision : completionProof } });
      }
    } catch (e) {
      if (currentRead()) setCompletion({ request, kind: "error", message: explain(e) });
    } finally {
      if (currentRead()) { completionRead.current = null; setRefreshingCompletion(null); }
    }
  };

  /** Moves a card and keeps the way back: `at` counts the whole column, filters aside. */
  const applyMove = async (id: string, column: string, at: number | undefined, record = true, force = false,
    reviewed?: CompletionReview, onConfirmed?: () => void, /** What another row makes of it, saved with the move. */ row?: RowChange) => {
    const cur = tasks.find((t) => t.id === id);
    if (!cur || !can.write || completing.current.has(id)) return;
    if (movingSharedCards.has(id)) {
      mini.ui.toast("Wait for the current move before moving this card again.");
      return;
    }
    if (cur.column === column && at === undefined && !row) return;
    const workflow = reviewWorkflow;
    const authority = cur.projectId && workflow?.requireExactReview ? (reviewed ? reviewed.authorized : "pending") : undefined;
    const reason = reviewMoveReason(data?.board, cur.column, column, meId, authority);
    if (reason) { mini.ui.toast(reason); return; }
    const confirmCompletion = !!workflow && column === workflow.doneColumn && cur.column !== column;
    if (reviewed && (!confirmCompletion || workflow.revision !== reviewed.workflow)) {
      mini.ui.toast("The board's review workflow changed. Open the task and review it again.");
      void load();
      return;
    }
    // What is reviewed is the task as it is: it does not change on the way to Done.
    if (confirmCompletion && row) { mini.ui.toast("A task that is reviewed keeps its row. Move it to another one after that."); row = undefined; }
    if (confirmCompletion && !reviewed) {
      if (pendingReview.current?.api === api) return;
      const request = { api, id, column, at, above: taskAbove(tasks, id, column, at), record, force, workflowRevision: workflow.revision };
      pendingReview.current = request;
      setCompletion({ request, kind: "loading" });
      await readCompletionPreview(request, cur.boardId, workflow.reviewColumn, cur.column);
      return;
    }
    // a blocked task leaving the first column: ask before starting it anyway (the portal would answer 409)
    if (!force && leavesFirstColumnBlocked(cur, columns, column)) { setHeld({ id, fromColumn: cur.column, column, at, above: taskAbove(tasks, id, column, at), blockers: openBlockers(cur), row }); return; }
    const plan = record ? planUndo(tasks, columns, id, column, at ?? (row && cur.column === column ? (totalByColumn[column] ?? []).findIndex((t) => t.id === id) : undefined), Date.now(), row && { change: row, back: rowBack(row, cur) }) : null;
    const before = tasks;
    // A teammate may have changed the column since this board was read, so the place goes by the card it was put under.
    const under = personal ? undefined : taskAbove(tasks, id, column, at, (t) => !onlyHere(t)), placed = { index: at, ...(under ? { above: under } : {}) };
    const place = () => {
      bring.current = id;
      setData((d) => {
        if (!d) return d;
        const as = row ? d.tasks.map((t) => (t.id === id ? { ...t, ...row?.shows } : t)) : d.tasks;
        return { ...d, tasks: cur.column === column && at === undefined ? as : moveLocal(as, id, column, at) };
      });
      setMilestones((ms) => adjustProgress(ms, cur, column, doneColumn));
    };
    const ordinarySharedMove = !personal && !confirmCompletion;
    const sharedColumnMove = ordinarySharedMove && cur.column !== column;
    if (ordinarySharedMove) movingSharedCards.add(id);
    if (confirmCompletion) completing.current.add(id);
    else place();
    busy.current++;
    let saved: PendingCompletion | undefined;
    try {
      if (reviewed) {
        if (!checkStore || !currentChecks(checkStore)) {
          mini.ui.toastError("Mini could not save a private completion check. Mini did not send the move.");
          return;
        }
        try {
          const reservation = await checkStore.reserve({ taskId: id, taskRevision: reviewed.task, workflowRevision: reviewed.workflow, destination: column });
          if (!currentChecks(checkStore)) return;
          if (reservation.kind === "pending") {
            await refreshChecks(checkStore);
            if (currentChecks(checkStore)) mini.ui.toastError("Check the pending completion for this task first. Mini did not send the move.");
            return;
          }
          saved = reservation.entry;
        } catch (e) {
          if (currentChecks(checkStore)) mini.ui.toastError(`${explain(e)} Mini did not send the move.`);
          return;
        }
      }
      // Task reads first advertised an exact revision for PATCH. Older move endpoints can ignore it.
      const done = reviewed
        ? await api.updateTask(id, { column, ...placed, force, workflowRevision: reviewed.workflow, reviewedRevision: reviewed.task })
        : row
          // Its base goes with it, so what a teammate just changed is not written over.
          ? await api.updateTask(id, { ...(cur.column === column ? {} : { column, workflowRevision: workflow?.revision, ...(force ? { force } : {}) }), ...(at === undefined ? {} : placed), ...row.patch, base: cur })
          : await api.moveTask(id, { column, ...placed, force, workflowRevision: workflow?.revision });
      const exactDestination = done?.id === id && done.boardId === cur.boardId && done.column === column;
      if (saved && checkStore) {
        // A fulfilled PATCH can still leave completion unconfirmed. Keep the recovery check until
        // the exact destination is acknowledged or Portal independently confirms this review.
        if (!exactDestination) {
          await readCompletion(checkStore, saved);
          return;
        }
        await forgetCheck(checkStore, saved);
      } else if (!reviewed && !personal && cur.column !== column && !exactDestination) {
        if (liveBoardApi.current === api) {
          const message = "Board could not confirm this move. Checking the board without resending.";
          mini.ui.toastError(message);
          say(message);
          void load();
        }
        return;
      }
      if (reviewed && !currentChecks(checkStore)) return;
      if (sharedColumnMove && liveBoardApi.current !== api) return;
      if (exactDestination) since.own(cur, { ...cur, ...row?.shows, column });
      // An explicit Board refresh may already have shown a teammate's later edit or move.
      const current = sharedColumnMove ? latestBoard.current?.tasks.find((task) =>
        task.id === id && task.boardId === cur.boardId && task.workspaceId === cur.workspaceId && task.projectId === cur.projectId) : undefined;
      const newer = current && Number.isSafeInteger(current.updatedAt) && Number.isSafeInteger(done.updatedAt) &&
        current.updatedAt > done.updatedAt ? current : undefined;
      if (newer && newer.column !== column) {
        void sync(true);
        say(`${newer.title}: your move was recorded, but the board shows a newer move.`);
        return;
      }
      if (staleReviewedView.current?.taskId === id) staleReviewedView.current = undefined;
      if (confirmCompletion && done.column === column) place();
      replaceTask(done, { keepNewer: sharedColumnMove });
      if (cur.column !== column || row) void sync(true);
      if (row && "milestoneId" in row.shows) void reloadMilestones();
      if (plan) {
        const action = newer ? { ...plan, title: newer.title } : plan;
        setUndo(action);
        if (cur.column !== column && column === doneColumn) void doneTime.after([{ ...cur, ...done }], action);
        const note = action.fromColumn === action.toColumn ? "" : overNote(action.toName, action.toCount, room.of(action.toColumn));
        const tell = finished.moved(cur.column, { ...cur, ...done });
        say([moveAnnouncement(action), note, tell].filter(Boolean).join(". "));
      }
      if (liveBoardApi.current === api && done.id === id && done.column === column) onConfirmed?.();
    } catch (e) {
      const code = typeof e === "object" && e !== null && "code" in e ? e.code : undefined;
      const gate = blockedGate(e);
      if (saved && checkStore && !gate && (code === undefined || code === "upstream_error" || code === "network_error" || code === "timeout" || code === "internal")) {
        await readCompletion(checkStore, saved);
      } else {
        if (saved && checkStore) await forgetCheck(checkStore, saved);
        if (reviewed && !currentChecks(checkStore)) return;
        if (gate) {
          if (!confirmCompletion) {
            setData((d) => (d ? { ...d, tasks: before } : d));
            setMilestones((ms) => adjustProgress(ms, { milestoneId: cur.milestoneId, column }, cur.column, doneColumn));
          }
          setHeld({ id, fromColumn: cur.column, column, at, above: taskAbove(before, id, column, at), blockers: gate.blockers, refused: force, row });
        } else {
          const reason = typeof e === "object" && e !== null && "detail" in e
            && typeof e.detail === "object" && e.detail !== null && "reason" in e.detail ? e.detail.reason : undefined;
          if (reviewed && code === "conflict" && reason === "reviewed_task_changed") {
            // Only retain what this reviewer saw, in this mounted account/board. Never write it to storage.
            staleReviewedView.current = { api, taskId: id, checkScope: checkStore, reviewed };
          }
          mini.ui.toastError(explain(e)); void load();
        }
      }
    } finally {
      if (ordinarySharedMove) movingSharedCards.delete(id);
      completing.current.delete(id); busy.current--; flush();
    }
  };
  const doMove = async (id: string, column: string, index?: number) => {
    const cur = tasks.find((t) => t.id === id);
    if (!cur || !can.write) return;
    const colTasks = groups[column] ?? [];
    // `index` counts the cards of the shown (filtered) column; map it back to the full column
    const full = (groupByColumn(columns, tasks)[column] ?? []).filter((t) => t.id !== id);
    let at = index;
    if (index !== undefined && full.length !== colTasks.filter((t) => t.id !== id).length) {
      const before = colTasks.filter((t) => t.id !== id)[index];
      at = before ? full.findIndex((t) => t.id === before.id) : full.length;
    }
    await applyMove(id, column, at);
  };
  /** A card is put in a row: in another column, in another place, or both. `column` null keeps its column. */
  const putInLane = async (id: string, lane: Lane, column: string | null, before: string | null, after?: string) => {
    const cur = tasks.find((t) => t.id === id);
    if (!cur || !can.write || !rowBy) return;
    const change = toLane(rowBy, lane, cur, rowFacts), to = column ?? cur.column, full = totalByColumn[to] ?? [];
    if (!change && laneKeyOf(rowBy, cur, rowFacts) !== lane.key) return;
    const at = column === null ? undefined : placeInColumn(full, after === undefined ? lane.tasks.filter((t) => t.column === to) : full.slice(0, full.findIndex((t) => t.id === after) + 1), id, before);
    if (!change && to === cur.column && (at === undefined || at === full.findIndex((t) => t.id === id))) return;
    await applyMove(id, to, at, true, false, undefined, undefined, change ?? undefined);
  };
  const cameBack = useRef<string | null>(null);
  useEffect(() => {
    const id = cameBack.current;
    if (!id || !tasks.some((t) => t.id === id)) return;
    cameBack.current = null;
    const card = [...document.querySelectorAll<HTMLElement>("[data-task]")].find((n) => n.dataset.task === id);
    if (!card || openIdNow.current || isTyping(document.activeElement as HTMLElement | null)) return;
    card.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    card.focus({ preventScroll: true });
  }, [data]);
  /** A request that was turned down is on the board again: nobody reads any more that it is not, and whoever asked hears of it. */
  const tookOn = (t: Task) => {
    const asker = forms.refusals.has(t.id) ? requestFor(forms.requests, t)?.person : undefined;
    forms.takenBack(t.id);
    if (asker) follows.hear({ task: t, asker, back: true });
  };
  /** A deleted task comes back where it was, and has the keyboard. */
  const undoDelete = async (u: UndoDelete) => {
    const { deleted } = u, restoreTask = local?.api.restoreTask, bringBack = api.bringBackTask;
    const job = deleted ? restoreTask && (() => restoreTask(deleted)) : bringBack && (() => bringBack(u.id));
    if (!job) return;
    const back = await write(job);
    if (liveBoardApi.current !== api) return;
    if (!back) { if (activeUndo.current === null) setUndo({ ...u, expires: Date.now() + UNDO_DELETE_MS }); return; }
    since.own(undefined, back);
    bring.current = back.id;
    if (u.from) origins.keep(back.id, u.from);
    setData((d) => d && !d.tasks.some((t) => t.id === back.id) ? { ...d, tasks: moveLocal([...d.tasks, back], back.id, back.column, deleted ? deleted.index : back.order) } : d);
    void load(true); // what waits on it says so again, and milestones count it
    say(undoAnnouncement(u));
    cameBack.current = back.id;
    mine.restore(back.id);
    tookOn(back);
  };
  /** A task is off the board, deleted in its sheet or its menu: what stood around it, and the bar that brings it back. `no`: a request turned down, and why. */
  const tookOff = (task: Task, was?: DeletedTask, no?: string) => {
    const { id } = task, from = origins.of(id);
    focusBeside(id); origins.forget(id); since.ownGone(id); setData((d) => (d ? { ...d, tasks: d.tasks.filter((x) => x.id !== id) } : d));
    // The bar says it was deleted and takes it back; a linked card's other places are more than the bar can say.
    const asker = no === undefined ? undefined : requestFor(forms.requests, task)?.person, deleted = surface.deleted(id);
    const linkedElsewhere = !!surface.linkOf(id), told = !!asker && follows.reaches(asker), words = asker ? `Turned down ${task.title}.${told ? ` ${task.createdBy.name} is told.` : ""}` : deleted;
    if (asker) {
      follows.hear({ task, asker, no: no ?? "" });
      void forms.turnDown(task, no ?? "").then((kept) => { if (!kept) mini.ui.toastError(`${task.createdBy.name} will not see this under “Your requests”. Check your connection.`); });
    }
    const canBring = was ? !!local?.api.restoreTask : !personal && !!can.restore;
    if (canBring) { setUndo({ kind: "delete", id, title: was?.task.title ?? task.title, deleted: was ?? null, from, ...(asker ? { asker: told ? task.createdBy.name : "" } : {}), expires: Date.now() + UNDO_DELETE_MS }); say(`${words.replace(/\.$/, "")}. Press Z to undo.`); }
    else if (activeUndo.current?.id === id) setUndo(null);
    // Undo brings the task back with what is linked to it; the links of one that stays deleted go on a later opening.
    if (!canBring) { linked.forget(id); follows.forget(id); }
    mine.forget(id);
    if (!canBring || linkedElsewhere) mini.ui.toast(words);
    void sync(true);
  };
  /** Delete, in the menu of a task on your own board: gone at once, with the same Undo as from its sheet. */
  const deleteHere = async (t: Task) => {
    let was: DeletedTask | undefined;
    const done = await write(async () => { was = (await api.deleteTask(t.id) as { was?: DeletedTask } | undefined)?.was; return true; });
    if (done && liveBoardApi.current === api) tookOff(t, was);
  };
  /** Duplicate, in the menu of a task: the copy is at the foot of the column with the keyboard on it, and Undo takes it away. */
  const duplicateHere = async (t: Task) => {
    const now = latestBoard.current;
    if (!now || quickAddFlight.current) return;
    const copy = copyOf(t, copyFrom(now, today)), made = await write(() => makeOne(copy));
    if (!made || liveBoardApi.current !== api) return;
    covers.copy(t.id, made.id);
    madeNow.current.push(made);
    listAdded(1, made.column);
    if (made.milestoneId) void reloadMilestones();
    showCard(made.id);
  };
  /** "Set up a project" (projectPlan.ts): the whole plan in one save, and one Undo for it. */
  const setUpProject = async (plan: ProjectPlan): Promise<boolean> => {
    const make = local?.api.setUpProject;
    if (!make) return false;
    const before = milestones.length;
    const made = await write(() => make(plan));
    if (!made || liveBoardApi.current !== api) return false;
    await load(true);
    for (const t of latestBoard.current?.tasks ?? []) if (made.added.includes(t.id)) since.own(undefined, t);
    showAllTasks();
    if (view !== "board") chooseView("board");
    if (!before) setFirstProject({ id: made.milestoneId, name: made.name });
    setUndo({ kind: "project", id: made.milestoneId, title: made.name, made, expires: Date.now() + UNDO_DELETE_MS });
    say(`Added ${made.added.length} tasks for ${made.name}. Press Z to undo.`);
    return true;
  };
  const undoProject = async (u: UndoProject) => {
    const back = local?.api.undoProject;
    const done = back && await write(() => back(u.made));
    if (!done || liveBoardApi.current !== api) return;
    setFirstProject(null);
    await load(true);
    if (done.kept) mini.ui.toast(`Kept ${done.kept} ${done.kept === 1 ? "task" : "tasks"} you have changed since.`);
    say(undoAnnouncement(u));
  };
  const undoLast = () => {
    const u = undo;
    if (!u || activeUndo.current !== u) return;
    setUndo(null);
    if (!undoLive(u, Date.now()) || !takesBack(u)) return;
    for (const id of u.kind === "cells" ? u.made.map((m) => m.id) : [u.id]) auto.hush(id);
    if (u.kind === "freed") { void doneTime.putBack(u); return; }
    if (u.kind === "delete") { void undoDelete(u); return; }
    if (u.kind === "added") { void undoAdded(u); return; }
    if (u.kind === "project") { void undoProject(u); return; }
    if (u.kind === "cells") { tableEdits.undo(u); return; }
    if (u.kind === "mine") {
      const now = tasks.find((t) => t.id === u.id);
      if (!now || !isAssignedTo(now, meId)) mini.ui.toast("This task was changed since, so it stays as it is.");
      else void handTask(now, null).then((back) => { if (back) say(undoAnnouncement(u)); });
      return;
    }
    if (u.kind === "title") {
      const now = tasks.find((t) => t.id === u.id);
      if (!now || now.title !== u.title) mini.ui.toast("This task has a newer name, so it stays.");
      else void rename(now, u.from, u);
      return;
    }
    if (u.kind === "due") {
      const now = tasks.find((t) => t.id === u.id);
      if (!now || (now.due ?? null) !== u.to) mini.ui.toast("This task has a newer date. The earlier change was not undone.");
      else void reschedule(now, u.from, u);
      return;
    }
    // A refresh already showed that the task has left the column this move put it in.
    if (tasks.find((t) => t.id === u.id)?.column !== u.toColumn) {
      mini.ui.toast("This task has moved again. The earlier move was not undone.");
      return;
    }
    const now = tasks.find((t) => t.id === u.id);
    if (u.row && now && !stillIn(u.row.change, now)) { mini.ui.toast("This task was changed since, so it stays as it is."); return; }
    void applyMove(u.id, u.fromColumn, placeNow(tasks, u.id, u.fromColumn, u.fromIndex, u.fromAbove), false, false, undefined, () => say(undoAnnouncement(u)), u.row?.back);
  };
  // the undo bar goes by itself
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => { if (activeUndo.current === undo) setUndo(null); }, Math.max(0, undo.expires - Date.now()));
    return () => window.clearTimeout(t);
  }, [undo]);

  /** What opens from the More menu, whose rows are gone by the time it closes, gives More the focus: Walk the board, Who has room, Recently deleted. */
  const closeGone = () => { setGoneOpen(false); focusMore(); };
  const closeLab = () => { labs.show(null); focusMore(); };
  const focusMore = () => {
    window.setTimeout(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-mini-region="toolbar"] [aria-label="More"]')?.focus({ preventScroll: true }); }, 0);
  };
  /** A card made in a dialog: into view, and the keyboard with it, unless a task's sheet is open over the board. */
  const showCard = (id: string, tries = 5) => window.setTimeout(() => {
    if (openIdNow.current) return;
    const card = [...document.querySelectorAll<HTMLElement>("[data-task]")].find((n) => n.dataset.task === id);
    // On a busy computer the card may not be drawn yet.
    if (!card) { if (tries > 0) showCard(id, tries - 1); return; }
    card.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    card.focus({ preventScroll: true });
  }, tries === 5 ? 0 : 40);
  /** A deleted card takes the keyboard's place with it: the card after it (or before it) in its list gets the focus. */
  const focusBeside = (id: string) => {
    const gone = [...document.querySelectorAll<HTMLElement>("[data-task]")].find((n) => n.dataset.task === id);
    const list = [...(gone?.closest(".col, .lanes, .tv, .tl-un, .tl-grid") ?? document).querySelectorAll<HTMLElement>("[data-task]")];
    const at = gone ? list.indexOf(gone) : -1;
    const beside = at < 0 ? undefined : list[at + 1] ?? list[at - 1];
    window.setTimeout(() => { if (beside?.isConnected && document.activeElement === document.body) beside.focus({ preventScroll: true }); }, 0);
  };
  /** The same in rows: up and down go on into the next row, left and right stay in the row. */
  const goInLanes = (e: KeyboardEvent, card: HTMLElement) => {
    const cell = card.closest<HTMLElement>(".ln-cell"), cards = (el: Element) => [...el.querySelectorAll<HTMLElement>("[data-task]")];
    if (!cell) return;
    const own = cards(cell), i = own.indexOf(card), down = e.key === "ArrowDown";
    let to: HTMLElement | undefined;
    if (e.key === "Home" || e.key === "End") to = own.at(e.key === "Home" ? 0 : -1);
    else if (e.key === "ArrowUp" || down) {
      const all = cards(cell.closest(".lanes") ?? cell).filter((n) => n.closest<HTMLElement>(".ln-cell")?.dataset.col === cell.dataset.col);
      to = own[i + (down ? 1 : -1)] ?? all[all.indexOf(card) + (down ? 1 : -1)];
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const step = e.key === "ArrowRight" ? "nextElementSibling" : "previousElementSibling";
      const mid = (el: Element) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      for (let c = cell[step]; c && !to; c = c[step]) { const list = cards(c); to = list[nearestIndex(list.map(mid), mid(card))]; }
    } else return;
    e.preventDefault();
    if (to && to !== card) to.focus();
  };
  /** Plain arrows on a card go to the card above or below, or to the one level with it in the next column that has any. */
  const onKeyGo = (e: KeyboardEvent, /** Left out in the week (Labs), where a day draws all its cards. */ t?: Task) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || !(e.currentTarget instanceof HTMLElement)) return;
    const card = e.currentTarget, col = card.closest<HTMLElement>(".col");
    if (card.closest(".ln-cell")) { goInLanes(e, card); return; }
    if (!col) return;
    const cards = (el: Element) => [...el.querySelectorAll<HTMLElement>("[data-task]")];
    if (!t && (e.key === "Home" || e.key === "End")) {
      e.preventDefault();
      cards(col).at(e.key === "Home" ? 0 : -1)?.focus();
      return;
    }
    if (t && (e.key === "Home" || e.key === "End")) {
      const list = groups[t.column] ?? [], end = list[e.key === "Home" ? 0 : list.length - 1];
      if (!end) return;
      e.preventDefault();
      if (end.id === t.id) return;
      // A long column has not drawn its last card yet.
      bring.current = end.id;
      setBrought((n) => n + 1);
      showCard(end.id);
      return;
    }
    let to: HTMLElement | undefined;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const list = cards(col);
      to = list[list.indexOf(card) + (e.key === "ArrowDown" ? 1 : -1)];
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const step = e.key === "ArrowRight" ? "nextElementSibling" : "previousElementSibling";
      const mid = (el: Element) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      for (let c = col[step]; c && !to; c = c[step]) { const list = cards(c); to = list[nearestIndex(list.map(mid), mid(card))]; }
    }
    if (!to) return;
    e.preventDefault();
    to.focus();
  };
  // The browser drops the keyboard to the page, without a blur, when a card is put in another place. The card has it again as
  // soon as it is drawn there, before the move is saved, so the next press goes on with the same card.
  const carried = useRef<{ id: string; /** The person moved the keyboard on themself. */ left: boolean } | null>(null);
  useEffect(() => {
    const c = carried.current, cols = colsRef.current;
    if (!c || c.left || !cols || cols.ownerDocument.activeElement !== cols.ownerDocument.body) return;
    [...cols.querySelectorAll<HTMLElement>("[data-task]")].find((n) => n.dataset.task === c.id)?.focus();
  }, [data]);
  const onKeyMove = (e: KeyboardEvent, t: Task) => {
    if (!e.altKey) { onKeyGo(e, t); return; }
    if (!can.write) return;
    const i = columns.findIndex((c) => c.id === t.column);
    const list = groups[t.column] ?? [];
    const pos = list.findIndex((x) => x.id === t.id);
    let target: [string, number | undefined] | null = null;
    const nextColumn = columns[i + 1];
    const prevColumn = columns[i - 1];
    if (lanes && rowBy) {
      const at = lanes.findIndex((l) => l.key === laneKeyOf(rowBy, t, rowFacts)), lane = lanes[at];
      if (!lane) return;
      const cell = lane.tasks.filter((x) => x.column === t.column), k = cell.findIndex((x) => x.id === t.id), up = e.key === "ArrowUp" || e.key === "Home";
      let put: (() => Promise<void>) | null = null;
      if (e.shiftKey) {
        // To the row above or below: the next one that is shown and takes a card.
        const rest = e.key === "ArrowUp" ? lanes.slice(0, at).reverse() : e.key === "ArrowDown" ? lanes.slice(at + 1) : [];
        const to = rest.find((l) => !l.shut && (empties || l.tasks.length > 0));
        if (to) put = () => putInLane(t.id, to, null, null);
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const c = e.key === "ArrowRight" ? nextColumn : prevColumn;
        if (c) put = () => putInLane(t.id, lane, c.id, null);
      } else if (up || e.key === "ArrowDown" || e.key === "End") {
        const to = e.key === "ArrowUp" ? k - 1 : e.key === "Home" ? 0 : e.key === "End" ? cell.length - 1 : k + 1, there = cell[to];
        if (there && to !== k) put = () => (up ? putInLane(t.id, lane, t.column, there.id) : putInLane(t.id, lane, t.column, null, there.id));
      }
      if (put) carryOn(e, t, put);
      return;
    }
    if (e.key === "ArrowRight" && nextColumn) target = [nextColumn.id, undefined];
    else if (e.key === "ArrowLeft" && i > 0 && prevColumn) target = [prevColumn.id, undefined];
    else if (e.key === "ArrowUp" && pos > 0) target = [t.column, pos - 1];
    else if (e.key === "ArrowDown" && pos < list.length - 1) target = [t.column, pos + 1];
    else if (e.key === "Home" && pos > 0) target = [t.column, 0];
    else if (e.key === "End" && pos < list.length - 1) target = [t.column, list.length - 1];
    if (!target) return;
    const [column, index] = target;
    carryOn(e, t, () => doMove(t.id, column, index));
  };
  /** The keyboard stays with the card it moves. */
  const carryOn = (e: KeyboardEvent, t: Task, move: () => Promise<void>) => {
    e.preventDefault();
    const id = t.id, origin = e.currentTarget;
    const carry = { id, left: false };
    carried.current = carry;
    if (origin instanceof HTMLElement) origin.addEventListener("blur", () => { carry.left = true; }, { once: true });
    void move().then(() => requestAnimationFrame(() => {
      if (carried.current === carry) carried.current = null;
      if (!(origin instanceof HTMLElement) || liveBoardApi.current !== api) return;
      const doc = origin.ownerDocument, focused = doc.activeElement;
      // A reparented card can drop focus to the document, but don't take it back from a newer control.
      if (!origin.contains(focused) && (focused !== doc.body || (origin.isConnected && carry.left))) return;
      doc.querySelector<HTMLElement>(`[data-task="${id}"]`)?.focus();
    }));
  };

  // ---- drag and drop (HTML5: works with a mouse; Alt+arrows is the keyboard way)
  // Cache card midpoints per column and throttle dragover updates with rAF so dragging never forces 60Hz layout reflows.
  /** Where in the card the pointer holds it, so a card that is let go lands from where its picture was. */
  const grip = useRef({ x: 0, y: 0 });
  const colMids = useRef<{ column: string; scrollTop: number; mids: number[] } | null>(null);
  const dragRaf = useRef(0);
  const dragPending = useRef<{ column: string; el: HTMLElement; y: number } | null>(null);
  /** A column that holds more than it shows, and a board wider than its pane, go on while a card is held near their edge. */
  const heldAt = useRef({ x: 0, y: 0 });
  const edge = useRef<EdgeScroll>();
  useEffect(() => () => edge.current?.stop(), []);
  /** The column at a place of the window, whichever one last heard of the card: they move under a pointer that rests. The empty room under a short column is that column's too. */
  const columnAt = (x: number, y: number): { id: string; el: HTMLElement } | null => {
    const hit = document.elementFromPoint?.(x, y), cols = colsRef.current;
    const el = hit?.closest<HTMLElement>("[data-col]") ?? (hit && cols?.contains(hit) ? [...cols.querySelectorAll<HTMLElement>("[data-col]")].find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top; }) : null), id = el?.dataset.col;
    return el && id !== undefined ? { id, el } : null;
  };
  const holdAt = (x: number, y: number) => {
    heldAt.current = { x, y };
    const body = columnAt(x, y)?.el.querySelector<HTMLElement>(".col-body"), cols = colsRef.current;
    edge.current ??= edgeScroll(() => { const { x, y } = heldAt.current, at = columnAt(x, y); if (at) lineAt(at.id, at.el, y); else setDropAt(null); });
    edge.current.over(x, y, [...(cols ? [{ el: cols, axis: "x" as const }] : []), ...(body ? [{ el: body, axis: "y" as const }] : [])]);
  };
  const lineAt = (column: string, el: HTMLElement, y: number) => {
    const index = indexFromY(measureColumnMids(column, el), y);
    setDropAt((prev) => (prev && prev.column === column && prev.index === index ? prev : { column, index }));
  };
  const measureColumnMids = (column: string, el: HTMLElement): number[] => {
    const body = el.querySelector<HTMLElement>(".col-body");
    const scrollTop = body ? body.scrollTop : el.scrollTop;
    const cached = colMids.current;
    if (cached && cached.column === column && cached.scrollTop === scrollTop) return cached.mids;
    // The cards a long column has not drawn (drawn.ts) count where they would be.
    const mids = [...el.querySelectorAll<HTMLElement>("[data-task], [data-gap]")]
      .filter((n) => n.dataset.task !== dragRef.current || n.dataset.gap)
      .flatMap((n) => { const r = n.getBoundingClientRect(), of = Number(n.dataset.gap) || 1; return Array.from({ length: of }, (_, i) => r.top + (r.height * (i + 0.5)) / of); });
    colMids.current = { column, scrollTop, mids };
    return mids;
  };
  const cancelDragRaf = () => {
    if (dragRaf.current) { cancelAnimationFrame(dragRaf.current); dragRaf.current = 0; }
    dragPending.current = null;
  };
  const startDrag = (e: DragEvent, t: Task) => {
    e.dataTransfer?.setData("text/plain", t.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    dragRef.current = t.id;
    const card = (e.currentTarget as HTMLElement).getBoundingClientRect();
    grip.current = { x: e.clientX - card.left, y: e.clientY - card.top };
    colMids.current = null;
    cancelDragRaf();
    setDrag({ id: t.id });
  };
  const endDrag = () => { edge.current?.stop(); dragRef.current = null; colMids.current = null; cancelDragRaf(); setDrag(null); setDropAt(null); window.setTimeout(flush, 0); };
  /** Also for dragenter: on Linux a drop is refused after one that nobody took, until the pointer moves again. */
  const overColumn = (e: DragEvent, column: string, el = e.currentTarget as HTMLElement) => {
    if (!dragRef.current) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    dragPending.current = { column, el, y: e.clientY };
    if (!dragRaf.current) {
      dragRaf.current = requestAnimationFrame(() => {
        dragRaf.current = 0;
        const p = dragPending.current;
        dragPending.current = null;
        if (!p || !dragRef.current) return;
        lineAt(p.column, p.el, p.y);
      });
    }
  };
  /** After a column heard of it, or beside all of them. */
  const overBoard = (e: DragEvent) => {
    if (!dragRef.current) return;
    if (!(e.target as Element | null)?.closest?.("[data-col]")) { const at = columnAt(e.clientX, e.clientY); if (at) overColumn(e, at.id, at.el); else { cancelDragRaf(); setDropAt(null); } }
    holdAt(e.clientX, e.clientY);
  };
  const dropOn = (e: DragEvent, told: string) => {
    const id = dragRef.current;
    if (!id) return;
    e.preventDefault();
    const under = columnAt(e.clientX, e.clientY), column = under?.id ?? told;
    // The line is a preview. At release, use the actual drop and current card geometry.
    colMids.current = null;
    const at = indexFromY(measureColumnMids(column, under?.el ?? e.currentTarget as HTMLElement), e.clientY);
    endDrag();
    landCard(id, { x: e.clientX - grip.current.x, y: e.clientY - grip.current.y });
    void doMove(id, column, at);
  };

  // ---- keyboard: single keys while you are not typing (`keyIntent`), j and k through the tasks on screen
  const kb = useRef({ canWrite: false, canUndo: false, canSelect: false, canPlan: false, selecting: false, blocked: false, view: "board" as ViewMode });
  kb.current = { canWrite: can.write, canUndo: takesBack(undo) || !!several.result?.undo, canSelect: several.on && !noPicks, canPlan: labs.plan && !!data, selecting: several.picking || !!several.run || several.selected.length > 0, blocked: !!several.menu || !!openId || !!arrival || !!arrivals.now || stepsOpen || periodsOpen || settingsOpen || bringOpen || helpOpen || shareOpen || !!moreMenu || !!cardMenu.at || !!msManager || !!held || !!labs.view || !!roomColumn || completion?.request.api === api, view };
  if (catching) kb.current.blocked = true;
  const act = useRef<(i: string) => void>(() => {});
  act.current = (intent) => {
    if (intent === "search") { searchRef.current?.focus(); searchRef.current?.select(); }
    // One form at a time: a column's form with words in it is finished or closed first.
    else if (intent === "quick") { if (data && addColumns.length && !(adding !== null && keepsDraft())) setCatching(true); }
    else if (intent === "create") {
      // Where the person is: the column of the card, or of the button, that has the keyboard.
      const at = document.activeElement?.closest<HTMLElement>("[data-col]"), here = at?.dataset.col, lane = lanes?.find((l) => l.key === at?.dataset.lane && !l.shut);
      startAdding(addColumns.some((c) => c.id === here) ? here as string : firstAddColumn, lane?.key ?? null);
    }
    else if (intent === "view") chooseView(nextView(view, labs.week));
    else if (intent === "filters") setFiltersOpen((o) => !o);
    else if (intent === "insights") { if (data && !empty) chooseView(view === "insights" ? beforeInsights.current : "insights"); }
    else if (intent === "undo") { if (takesBack(undo)) undoLast(); else void several.undo(); }
    else if (intent === "clear") several.clear();
    else if (intent === "select" || intent === "select-to") {
      const id = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-task]")?.dataset.task;
      const task = shown.find((t) => t.id === id);
      if (task) several.pick(task, intent === "select-to");
    }
    else if (intent === "plan") labs.show("plan");
    else if (intent === "help") setHelpOpen(true);
    else if (intent === "edit") {
      // e opens the focused card's sheet, where its fields are edited; with nothing focused it does nothing
      const id = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-task]")?.dataset.task;
      if (id) setOpenId(id);
    }
    else if (intent === "menu") {
      const id = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-task]")?.dataset.task;
      if (id) cardMenu.openAt(id);
    }
    else if (intent === "rename") {
      const id = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-task]")?.dataset.task;
      if (id && (view === "board" || view === "table")) setRenameId(id); else if (id) setOpenId(id);
    }
    else if (intent === "next" || intent === "prev") {
      const els = [...document.querySelectorAll<HTMLElement>("[data-task]")];
      const cur = els.findIndex((n) => n === document.activeElement || n.contains(document.activeElement));
      const to = els[stepIndex(els.length, cur, intent === "next" ? 1 : -1)];
      if (to) to.focus();
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = kb.current;
      if (k.blocked || e.defaultPrevented) return;
      const intent = k.selecting && e.key === "Escape" && !isTyping(e.target as HTMLElement | null) ? "clear" : keyIntent(e, e.target as HTMLElement | null, k);
      if (!intent) return;
      e.preventDefault();
      act.current(intent);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // what a screen reader hears when the filters change the list (quietly: after typing settles)
  const wasFiltering = useRef(false);
  const firstCount = useRef(true);
  useEffect(() => {
    if (!data || searchPending) return;
    if (firstCount.current) { firstCount.current = false; wasFiltering.current = filtering; return; }
    const t = window.setTimeout(() => {
      if (filtering) say(`${shown.length} of ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} shown`);
      else if (wasFiltering.current) say(`Filters cleared. ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} shown`);
      wasFiltering.current = filtering;
    }, 500);
    return () => window.clearTimeout(t);
  }, [shown.length, tasks.length, filtering, searchPending]);

  /** Dates moved several at a time, by Plan today and the week (Labs). */
  const dateBoard: DateBoard = { read: () => api.board().catch(() => null), save: changeOne, found: (t, saved) => { since.own(t, saved); replaceTask(saved, { keepNewer: true }); } };
  const datesEnd = (changed: number, failed: boolean) => { if (changed) void sync(true); if (failed) void load(true); else flush(); };
  /** In the week (Labs) a task is added to a day; the other views have its column. */
  // A teammate took away the column that a task was being written in: the form goes on in the first one, with the words.
  useLayoutEffect(() => {
    if (adding === null || !data || addDayOf(adding) !== null || columns.some((c) => c.id === adding)) return;
    const was = quickAddLeft.get(LAST_ADD), to = columns.find((c) => c.id === firstAddColumn), lane = addLane === null ? undefined : lanes?.find((l) => l.key === addLane);
    quickAddLeft.delete(LAST_ADD);
    if (!to || (!was && !quickAddDraft.current?.())) { setAdding(null); return; }
    if (was) quickAddLeft.set(lane ? `${to.name}, ${lane.label}` : to.name, was);
    setAdding(to.id);
    mini.ui.toast(`The column you were adding to is gone. What you typed is in ${to.name} now.`);
  }, [adding, columns]);
  const addingTo = addDayOf(adding) === null ? adding : firstAddColumn;
  /** Closes the form for a new task, unless something is written in it. */
  const leaveAdd = (): boolean => {
    if (keepPendingAdd()) return false;
    const draft = quickAddDraft.current?.();
    if (!draft) { setAdding(null); return true; }
    mini.ui.toast("Finish this task draft or choose Close first.");
    if (draft !== "composing") draft.input?.focus({ preventScroll: true });
    return false;
  };

  // ---- render
  const place = data?.board.project?.name ?? data?.board.workspace?.name ?? "";
  const subtitle = [data?.board.workspace?.name, data?.board.project?.name].filter(Boolean).join(" · ");
  const hasTimelineTargets = (view === "timeline" || view === "calendar") && timelineMs.some(m => isDay(m.dueDate));
  const timelineMilestoneError = (view === "timeline" || view === "calendar") && effMs !== "none" ? milestoneError : null;
  const empty = !!data && tasks.length === 0 && adding === null && !hasTimelineTargets;
  const nothingMatches = filtering && !searchPending && shown.length === 0 && tasks.length > 0;
  const noMatches = <NoMatches words={query.trim() ? `No tasks match “${query.trim()}”${activeCount > 0 ? " with these filters" : ""}.` : undefined} onShowAll={showAllTasks} />;
  const embedded = inShell();
  const headSub = personal ? <span class="tb-personal"><Pill icon="laptop">Personal board<span class="tb-personal-where"> · On this device</span></Pill></span> : archived && subtitle ? <>{subtitle} <Pill icon="box">Archived</Pill></> : subtitle || (error ? undefined : <Skeleton width={150} height={11} />);
  // the empty state owns the primary "New task", so the header leaves it out while the board is empty
  // The empty state carries its own "New task" unless it reports a failed read, so the header leaves it out only then.
  const emptyHasNew = empty && !(!personal && boardReadError);
  const newTask = can.write ? emptyHasNew ? undefined : <Button {...(proposing ? {} : { kind: "primary" as const })} icon="plus" onClick={() => startAdding(firstAddColumn)}>New task</Button> : data ? <><span class="tb-viewonly" title="View only"><Pill icon="lock"><span>View only</span></Pill></span>{!personal && <Button onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</Button>}</> : undefined;
  const syncTime = syncedAt ? ` · Updated ${new Date(syncedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "";
  const syncText = `${keptFrom ? "Offline: the board as it was last read" : boardReadError ? "Last confirmed: the board could not refresh" : live ? "Live: changes from your team appear as they happen" : "Auto-refresh: checks for changes every few seconds"}${syncTime}`;
  // A quiet "x of y done" beside the header actions: how far the whole board is, whatever the filters show.
  const doneCount = doneColumn ? (totalByColumn[doneColumn] ?? []).length : 0;
  const headRight = (
    <>
      {/* In the head's own line, so the board below stays still when a teammate comes or goes. */}
      {!personal && <BoardCollaboration room={presenceRoom} onOpen={followTask} offlineSaid={!!keptFrom} />}
      {data && doneColumn && tasks.length > 0 && <span class="tb-head-done muted num">{doneCount} of {tasks.length} done</span>}
      {data && !personal && <span class="tb-sync" role="img" aria-label={syncText} title={syncText}>
        <Dot color={boardReadError || keptFrom ? "var(--warn)" : live ? "var(--ok)" : "var(--faint)"} />
      </span>}
      {/* Beside New task, since both ask for work: among the views they put Display and More on a line of their own. */}
      {can.write && data && !personal && <CameInButton came={asked.came} onClick={() => setFormsOpen({ start: null, came: true })} />}
      {can.write && data && !personal && forms.list.some((f) => !f.shut) && <Button size="sm" kind="ghost" icon="hand" class="tb-ask" haspopup="dialog" label="Make a request" title={`Ask ${place || "this team"} for something`} onClick={() => setFormsOpen({ start: null })}><span class="tb-word">Make a request</span></Button>}
      <IconButton icon="mail" label="Open the inbox" onClick={() => mini.ui.openView({ view: "inbox" })} />
      {newTask}
    </>
  );
  // notices wait in one queue, most urgent first: one shows at a time, with "Show n more" for the rest
  const notices: { key: string; node: ComponentChildren }[] = [];
  const leftIn = tasks.filter((t) => leftWords.ids.includes(t.id)).sort((a, b) => leftWords.ids.indexOf(a.id) - leftWords.ids.indexOf(b.id));
  if (data && leftIn[0] && !openId) { const t = leftIn[0]; notices.push({ key: "typed", node: (
    <div class="tb-pad" key="typed">
      <Banner icon="history" title={`Words you typed in “${t.title.length > 60 ? `${t.title.slice(0, 59)}…` : t.title}” are not saved yet`}
        onDismiss={() => leftWords.drop(t.id)} dismissLabel="Not now" action={<Button size="sm" onClick={() => setOpenId(t.id)}>Open the task</Button>} />
    </div>
  ) }); }
  if (data && roomAsked && !personal && !labs.room) notices.push({ key: "room", node: (
    <Banner key="room" icon="users" title="Who has room is off" onDismiss={() => setRoomAsked(false)} dismissLabel="Not now"
      action={<Button size="sm" onClick={() => mini.ui.openView({ app: "core", view: "settings", params: { section: "labs", row: "lab-whohasroom" } })}>Open Labs</Button>}>
      <span class="muted">Turn it on in Settings › Advanced › Labs.</span>
    </Banner>
  ) });
  if (checkStore && unreadableChecks === checkStore) notices.push({ key: "recovery", node: (
    <div class="tb-pad" key="recovery">
      <section aria-label="Saved completion check recovery" class="gate">
        <p class="gate-p" role="alert">Mini could not read the moves waiting for confirmation.</p>
        <Button size="sm" onClick={() => void refreshChecks(checkStore, true)}>Try again</Button>
      </section>
    </div>
  ) });
  if (pendingChecks.length && data) notices.push({ key: "pending", node: (
    <div class="tb-pad" key="pending">
      <section aria-label="Pending completion checks" class="gate">
        <div class="cap">Moves waiting for confirmation</div>
        <p class="gate-p">Checking again does not resend the move. Forgetting only removes it from this device.</p>
        <ul class="move-list">{pendingChecks.map((entry) => (
          <li key={entry.generation}>
            <span id={`pending-${entry.generation}`}>{tasks.find((task) => task.id === entry.taskId)?.title ?? "Task not shown on this board"}</span>
            <Button size="sm" describedBy={`pending-${entry.generation}`} disabled={checking !== null} onClick={() => void actOnCompletion(entry, "check")}>Check again</Button>
            <Button size="sm" describedBy={`pending-${entry.generation}`} disabled={checking !== null} onClick={() => void actOnCompletion(entry, "forget")}>Forget on this device</Button>
          </li>
        ))}</ul>
      </section>
    </div>
  ) });
  if (data && boardReadError) notices.push({ key: "read", node: (
    <div class="tb-pad" key="read">
      <ErrorNote error={takenOff ? `${boardReadError} This is the board as you last saw it.` : `Could not refresh the board. Showing the last confirmed board. ${boardReadError}`} />
      <div style={{ marginTop: "var(--sp-2)" }}><Button size="sm" icon="refresh" onClick={() => void load()}>Try again</Button></div>
    </div>
  ) });
  if (error && !data) notices.push({ key: "load", node: (
  <div class="tb-pad" key="load"><ErrorNote error={error} /><div style={{ marginTop: "var(--sp-25)" }}><Button icon="refresh" onClick={() => { setError(null); void load(); }}>Try again</Button></div></div>
  ) });
  if ((data || error) && without.refused.length) notices.push({ key: "refused", node: <RefusedNote key="refused" refused={without.refused} data={data ?? NO_BOARD} milestones={milestones} defs={shownDefs} busy={settling}
    onMine={(r) => void useMine(r)} onDismiss={(r) => void kept?.dismiss(r.id).catch((e) => mini.ui.toastError(explain(e)))} onOpen={setOpenId} /> });
  if (data && timelineMilestoneError) notices.push({ key: "milestones", node: (
    <div class="tb-pad" key="milestones">
      <ErrorNote error={`${timelineMs.length ? "Showing the last confirmed milestones. " : ""}Could not load milestones: ${timelineMilestoneError}`} />
      <Button size="sm" disabled={retryingMilestones} onClick={() => void retryMilestones()}>{retryingMilestones ? "Checking milestones…" : "Retry milestones"}</Button>
    </div>
  ) });
  if (data && offersTemplate(data.board, tasks) && canConfigure) notices.push({ key: "template", node: (
  <div class="tb-tpl" key="template"><ChooseTemplateCard api={api} board={data.board} can={can} onDone={() => void load()} /></div>
  ) });
  if (since.asking) notices.push({ key: "since", node: <SinceNotice key="since" since={since} onShow={() => { showAllTasks(); since.show(); if (noPicks) chooseView("board"); }} /> });
  if (data && rounds.asking) notices.push({ key: "round", node: <RoundNotice key="round" rounds={rounds} today={today} personal={personal} onLook={() => labs.show("round")} /> });
  // One line as a task (Labs)
  const lineLabels = useMemo(() => (labs.line ? boardLabels(tasks) : undefined), [labs.line, tasks]);
  const linePriority = useMemo(() => (labs.line ? priorityField(defs) : null), [labs.line, data?.board.fields]);
  const line = useMemo<LineOf | undefined>(() => (labs.line ? { people, meId, today, labels: lineLabels, priority: linePriority } : undefined), [labs.line, people, meId, today, lineLabels, linePriority]);
  // A task opened from the box (one that is here already) takes its place; the line waits.
  useEffect(() => { if (openId && catching) closeCatch(); }, [openId]);
  // Is it here already? (Labs): under the box a new task is typed in
  const already: Already | undefined = labs.here ? (text, composing) => <HereAlreadyList text={text} composing={composing} tasks={tasks} columns={columns} doneColumn={doneColumn} meId={meId} onOpen={setOpenId} /> : undefined;
  // Tasks that come round (Labs): what the open task's menu says of it. Not offered while what is kept could not be read.
  const openRule = open && rounds.kept ? ruleOf(rounds.kept, open.id) : undefined;
  const round = open && rounds.kept ? { words: `${openRule ? `${everyWords(openRule.every)}. ` : ""}On this device only`, onOpen: () => rounds.set(open.id) } : undefined;
  const closeMore = () => setMoreMenu(null);
  const forApp = makeApp && moreMenu && data ? boardSeed(data) : null;
  const movable = mayMove && !!data && data.tasks.length > 0;
  // A long menu keeps how the board is set up under one name, and what brings tasks in and out under another when it is still long.
  const setUpRows = [data && planning.known, data && !personal, data, data && !personal, canConfigure].filter(Boolean).length;
  const moreRows = [data, data && labs.plan, labs.walk && data && tasks.length > 0, data && labs.room && !personal, data && labs.list && can.write, data && several.on && tasks.length > 0 && !noPicks, forApp, data && can.write, data && tasks.length > 0, data && !personal && mayShareHere(mini), data && personal, data && !personal && can.restore, !personal, movable].filter(Boolean).length + 2;
  const setUpFolds = setUpRows > 1 && setUpRows + moreRows > MORE_ROWS, shareFolds = moreRows + (setUpFolds ? 1 : setUpRows) > MORE_ROWS;
  // Room in a column (Labs): the undo bar says when the card went into a column that now holds too many.
  const undoOver = undo && !undo.kind && undo.fromColumn !== undo.toColumn ? overBy((totalByColumn[undo.toColumn] ?? []).length, room.of(undo.toColumn)) : 0;
  const arrived = arrivals.now;
  const sentThing = arrived ? thingSent(arrived.arrival) : null;
  // Words do not say whether the team has the note or the board they are from, so on a team's board only a page is shared this way.
  const linkable = sentThing && (isPrivate(sentThing) || personal ? sentThing : "url" in sentThing.back ? forTeam(sentThing) : null);
  const openFrom = open ? origins.of(open.id) : undefined;
  // A list that was sent becomes several tasks through the form Labs' Tasks from a list uses: how many of its lines are still to do.
  const arrivedLines = arrived?.arrival.list ? parseList(arrived.arrival.list, { today, people, meId }).rows.filter((r) => r.include).length : 0;
  const many = !!arrived && arrivedLines > 1 && (arrivedMany?.id === arrived.id ? arrivedMany.many : arrived.arrival.listFirst);
  if (arrived && many && arrivedList.current?.id !== arrived.id) arrivedList.current = { id: arrived.id, draft: { current: arrived.arrival.list ?? "" }, unsure: { current: null }, made: [] };
  const sentList = arrived && many ? arrivedList.current : null;
  // a task sheet or a dialog above a Labs view has the keyboard
  const labCovered = !!open || !!held || !!completion || !!recoveredTaskDraft;

  return (
    <div ref={page} class={`tb mini-root${embedded ? " embedded" : ""}${stepped ? " tb-stepping" : ""}`}>
      <div class="tb-head" data-mini-region="header" data-mini-region-label="Header">
        {embedded ? (
          <div class="tb-head-row">
            <h1 class="sr-only">Board</h1>
            {/* A bare number beside the board pill reads as nothing in particular, so it says what it counts. */}
            {data && tasks.length > 0 && <span class="tb-head-count muted num">{tasks.length} {tasks.length === 1 ? "task" : "tasks"}</span>}
            <span class="tb-head-sub muted">{headSub}</span>
            {headRight}
          </div>
        ) : (
          <PageHead icon="kanban" title="Board" count={data && tasks.length > 0 ? tasks.length : undefined} sub={headSub} right={headRight} />
        )}
        <div class="tb-bar" data-mini-region="toolbar" data-mini-region-label="Toolbar">
          <span class="tb-ctl tb-find" data-mini-region="search-bar" data-mini-region-label="Search">
            <span class="tb-find-icon" aria-hidden="true"><Icon name="search" size={14} /></span>
            <input ref={searchRef} class="inp sm" type="search" aria-label="Search tasks" enterkeyhint="search" aria-keyshortcuts="/" placeholder="Search tasks" value={query}
              onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                // From the words to what they found: Enter or Down goes to the first task shown, and arrows, Enter and M go on from there.
                if ((e.key === "Enter" || e.key === "ArrowDown") && e.currentTarget.value.trim() && !e.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  setDebouncedQuery(query);
                  window.setTimeout(() => viewArea.current?.querySelector<HTMLElement>("[data-task]")?.focus(), 0);
                  return;
                }
                if (e.key !== "Escape") return;
                e.stopPropagation();
                if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
                e.preventDefault();
                if (e.repeat) return;
                if (e.currentTarget.value) {
                  e.currentTarget.value = "";
                  setQuery("");
                } else e.currentTarget.blur();
              }} />
            {query ? <IconButton icon="x" label="Clear search" size={12} onClick={() => { setQuery(""); searchRef.current?.focus(); }} />
              : <span class="tb-find-key" aria-hidden="true" title="Press / to search"><Kbd>/</Kbd></span>}
          </span>
          <Button size="sm" icon="filter" expanded={filtersShown} onClick={() => setFiltersOpen((o) => !o)}>{activeCount > 0 ? `Filters · ${activeCount}` : "Filters"}</Button>
          {/* Beside the count it clears, so it never drops onto a line of its own under the filters. */}
          {(activeCount > 0 || views.on) && <Button size="sm" kind="ghost" class="tb-clear" onClick={() => { setFilter("everyone"); setKind("all"); setFieldFilter(null); setQuick([]); quiet.clear(); since.clear(); follows.clear(); asked.clear(); due.clear(); mineHere.clear(); setPeriodPicked(false); setMsFilter(""); if (views.on) showOwn(currentViewPrefs.current); views.leave(); }}>Clear filters</Button>}
          <span class="grow" />
          {data && searchPending && <span class="muted" role="status">Searching tasks… Showing previous results.</span>}
          {data && filtering && !searchPending && <span class="muted num tb-count">{shown.length} of {tasks.length} {tasks.length === 1 ? "task" : "tasks"}</span>}
          <Segmented<ViewMode> label="View" value={view} onChange={chooseView}
            items={[{ value: "board", label: <><Icon name="kanban" size={14} /> Board</> }, { value: "table", label: <><Icon name="list" size={14} /> Table</> }, { value: "timeline", label: <><Icon name="clock" size={14} /> Timeline</> }, { value: "calendar", label: <><Icon name="cal" size={14} /> Calendar</> }, { value: "insights", label: <><Icon name="chart" size={14} /> Insights</> }, ...(labs.week ? [{ value: "week" as const, label: <><Icon name="columns" size={14} /> Week</> }] : [])]} />
          {data && view === "board" && !empty && <DisplayMenu rows={rowsBy} row={groupId} onRow={chooseRows} empties={empties} onEmpties={chooseEmpties} look={look} onLook={chooseLook} colors={colorsBy}
            colorKey={colorKey(colorBy, shown, colorFacts)} onSave={views.save && (() => { setFiltersOpen(true); views.save?.(); })} />}
          <IconButton icon="more" label="More" haspopup="menu" expanded={!!moreMenu}
            onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMoreMenu((m) => m ? null : { x: Math.max(8, r.right - 240), y: r.bottom + 4 }); }} />
        </div>
        {viewDiscardHere && <fieldset key={viewDiscardHere.id} class="tb-bar" aria-label="Switch view with an unsent task" style={{ border: 0, margin: 0, padding: 0, minInlineSize: 0 }}
          ref={viewDiscardAsk} onKeyDown={(e) => { if (e.key !== "Escape" || e.isComposing) return; e.preventDefault(); e.stopPropagation(); settleViewDiscard(viewDiscardHere, false); }}>
          <span class="grow" role="alert">Discard this task draft and switch to {VIEW_TITLES[viewDiscardHere.to]}?</span>
          <Button size="sm" onClick={() => settleViewDiscard(viewDiscardHere, false)}>Keep editing</Button>
          <Button size="sm" kind="danger" onClick={() => settleViewDiscard(viewDiscardHere, true)}>Discard and switch</Button>
        </fieldset>}
        <section class="tb-bar tb-filters mini-settle-sm" id="tb-filters" aria-label="Filters" hidden={!filtersShown}>
          {/* Every task of a personal board is yours, and none says so: "Me" would leave nothing. Once an agent has one, those can be shown alone. */}
          {(!personal || filter !== "everyone" || tasks.some(isBotTask)) && <Segmented<Filter> kind="choice" label="Show tasks for" value={filter} onChange={setFilter}
            items={[{ value: "everyone", label: <><Icon name="users" size={14} /> {personal ? "All" : "Everyone"}</> }, ...(!personal || filter === "me" ? [{ value: "me" as const, label: <><Icon name="user" size={14} /> Me</> }] : []), { value: "agents", label: <><Icon name="agent" size={14} /> Agents</> }]} />}
          {/* What the board has none of is not offered, unless it is on. */}
          {(kind !== "all" || hasDecisions) && <Segmented<KindFilter> kind="choice" label="Show tasks or decisions" value={kind} onChange={setKind}
            items={[{ value: "all", label: "All" }, { value: "tasks", label: "Tasks" }, { value: "decisions", label: "Decisions" }]} />}
          <ChipGroup label="Quick filters">
            {QUICK_FILTERS.filter((q) => onBoard[q.id] > 0 || quick.includes(q.id)).map((q) => (
              <Chip key={q.id} pressed={quick.includes(q.id)} title={q.hint} count={searchPending || !counts[q.id] ? undefined : counts[q.id]} onClick={() => setQuick((c) => toggleQuick(c, q.id))}>{q.label}</Chip>
            ))}
            <FollowChip follows={follows} tasks={searched} pending={searchPending} />
            <RequestChip asked={asked} tasks={searched} pending={searchPending} />
            <QuietChip quiet={quiet} tasks={searched} pending={searchPending} />
            <SinceChip since={since} tasks={searched} pending={searchPending} />
            <InProjectChip state={mineHere} tasks={matched} pending={searchPending} />
            {periodNow && <Chip pressed={!!periodOnly} title={`Tasks in ${periodNow.name}, the work period ${stateOf(periodNow, today) === "over" ? "that is over" : "of now"}`} count={plan.of.size ? tasksIn(plan, periodNow, tasks).length || undefined : undefined} onClick={() => setPeriodPicked((v) => !v)}>{periodNow.name}</Chip>}
          </ChipGroup>
          <QuietChoice quiet={quiet} />
          {filterDefs.length > 0 && (
            <span class="tb-ctl" role="group" aria-label="Filter by a field">
              <Icon name="filter" size={14} />
              <select class="inp sm" aria-label="Filter by field" value={ffDef?.id ?? ""} onChange={(e) => { const v = (e.target as HTMLSelectElement).value; setFieldFilter(v ? { id: v, value: "" } : null); }}>
                <option value="">Filter by…</option>
                {filterDefs.map((f) => <option value={f.id}>{f.name}</option>)}
              </select>
              {ffDef && (
                <select class="inp sm" aria-label={`${ffDef.name} is`} value={fieldFilter?.value ?? ""} onChange={(e) => setFieldFilter({ id: ffDef.id, value: (e.target as HTMLSelectElement).value })}>
                  <option value="">Any {ffDef.name.toLowerCase()}</option>
                  {fieldChoices(ffDef, tasks, people).map((c) => <option value={c.value}>{c.label}</option>)}
                </select>
              )}
            </span>
          )}
          {milestones.length > 0 && (
            <span class="tb-ctl" role="group" aria-label="Milestone">
              <Icon name="flag" size={14} />
              <select class="inp sm" aria-label="Filter by milestone" value={effMs} onChange={(e) => setMsFilter((e.target as HTMLSelectElement).value)}>
                <option value="">All milestones</option>
                <option value="none">No milestone</option>
                {orderedMilestones.map((m) => <option value={m.id}>{milestoneOption(m, msProgress.get(m.id) ?? { done: 0, total: 0 })}</option>)}
              </select>
              {msSel && (() => { const pr = msProgress.get(msSel.id) ?? { done: 0, total: 0 }; return <ProgressMark done={pr.done} total={pr.total} />; })()}
            </span>
          )}
          {views.control}
        </section>
        {mentionsOpen && !personal && <BoardMentions account={ctx.account??""} org={bare(ctx.org)} people={data?.people} onOpen={openMention} defaultOpen onClosed={() => setMentionsOpen(false)} />}
      </div>
      {moreMenu && (
        <Popover x={moreMenu.x} y={moreMenu.y} width={240} label="Board actions" onClose={closeMore}>
          {labs.plan && data && <MenuItem icon="sun" shortcut="T" onClick={() => { closeMore(); labs.show("plan"); }}>Plan today</MenuItem>}
          {labs.walk && data && tasks.length > 0 && <MenuItem icon="play" onClick={() => { closeMore(); labs.show("walk"); }}>Walk the board</MenuItem>}
          {labs.room && data && !personal && <MenuItem icon="users" onClick={() => { closeMore(); labs.show("room"); }}>Who has room</MenuItem>}
          {data && <MenuItem icon="flag" onClick={() => { closeMore(); setMsManager({ focus: null }); }}>Milestones</MenuItem>}
          {several.on && tasks.length > 0 && !noPicks && <MenuItem icon="check" onClick={() => { closeMore(); several.begin(); }}>Select tasks</MenuItem>}
          {data && <MenuSep />}
          <MenuGroup id="setup" label="Set up this board" icon="gear" groups={moreGroups} flat={!setUpFolds}>
          {data && planning.known && <MenuItem icon="clock" onClick={() => { closeMore(); setPeriodsOpen(true); }}>Work periods</MenuItem>}
          {data && !personal && <MenuItem icon="hand" onClick={() => { closeMore(); setFormsOpen({ start: null }); }}>Request forms</MenuItem>}
          {data && <MenuItem icon="wand" onClick={() => { closeMore(); setStepsOpen(true); }}>Automatic steps</MenuItem>}
          {data && !personal && <MenuItem icon="zap" onClick={() => { closeMore(); openTeamRules(); }}>Team rules</MenuItem>}
          {canConfigure && <MenuItem icon="gear" onClick={() => { closeMore(); setSettingsOpen(true); }}>Board settings</MenuItem>}
          </MenuGroup>
          <MenuGroup id="share" label="Import and share" icon="share" groups={moreGroups} flat={!shareFolds}>
          {labs.list && data && can.write && <MenuItem icon="list" onClick={() => { closeMore(); if (!keepPendingAdd()) labs.show("list"); }}>Add from a list</MenuItem>}
          {forApp && <MenuItem icon="puzzle" onClick={() => { closeMore(); makeAppThis(forApp); }}>{MAKE_APP_LABEL}</MenuItem>}
          {data && can.write && <MenuItem icon="upload" onClick={() => { closeMore(); if (!keepPendingAdd()) setBringOpen(true); }}>Import tasks</MenuItem>}
          {data && tasks.length > 0 && <MenuItem icon="download" onClick={() => { closeMore(); exportTasks(data, milestones); }}>Export tasks</MenuItem>}
          {data && !personal && mayShareHere(mini) && <MenuItem icon="share" onClick={() => { closeMore(); setShareOpen(true); }}>Share snapshot</MenuItem>}
          {movable && <MenuItem icon="move" onClick={() => { closeMore(); if (!keepPendingAdd()) void moveBoard(personal, data?.board.project?.name ?? "", sheetHeld() ? "draft" : waitsHere ? "waiting" : null); }}>{MOVE_WORK_LABEL}</MenuItem>}
          </MenuGroup>
          {data && personal && <MenuItem icon="layers" onClick={() => { closeMore(); setProjectOpen(true); }}>Set up a project</MenuItem>}
          {data && !personal && can.restore && <MenuItem icon="trash" onClick={() => { closeMore(); setGoneOpen(true); }}>Recently deleted…</MenuItem>}
          {data && <MenuSep />}
          {!personal && <MenuItem icon="mail" onClick={() => { closeMore(); setMentionsOpen(true); }}>Mentions</MenuItem>}
          <MenuItem icon="keyboard" shortcut="?" onClick={() => { closeMore(); setHelpOpen(true); }}>Keyboard shortcuts</MenuItem>
          <MenuItem icon="refresh" onClick={() => { closeMore(); void load(); }}>Refresh board</MenuItem>
        </Popover>
      )}

      {/* Not one of the notices: it says what the whole page is, for as long as that is so. */}
      {data && keptFrom && <OfflineNote at={keptFrom.at} cut={keptFrom.cut} waiting={without.count} offline={without.offline} trying={tryingNow}
        onTry={() => { setTryingNow(true); void askAgain().finally(() => setTryingNow(false)); }} />}
      {allNotices || takenOff ? notices.map((n) => n.node) : notices[0]?.node}
      {notices.length > 1 && !takenOff && <div class="tb-notice-more">
        <Button size="sm" kind="ghost" onClick={() => setAllNotices((v) => !v)}>{allNotices ? "Show fewer" : `Show ${notices.length - 1} more`}</Button>
      </div>}

      {!data && !error && (
        <Waiting class="tb-cols" aria-busy="true" aria-label="Loading the board">
          {(personal ? [0, 1, 2] : [0, 1, 2, 3]).map((i) => (
            <div class="col" key={i}><div class="col-head"><Skeleton width={70} height={12} /></div><div class="col-body">{[0, 1].slice(0, i % 3 === 0 ? 2 : 1).map((k) => <div class="task skel" key={k}><Skeleton width="80%" height={12} /><div style={{ height: 8 }} /><Skeleton width="45%" height={10} /></div>)}</div></div>
          ))}
        </Waiting>
      )}

      {data && empty && (
        <div class="tb-empty">
          {!personal && boardReadError
            ? <Empty icon="kanban" title="Current task list unavailable" sub="The last confirmed board was empty. Use Refresh board to check again." />
            : <Empty icon="kanban" title="No tasks yet" sub={personal ? "Your personal board is empty. Add a task: it stays on this device, and the Agent can pick it up." : (can.write ? "Add the first task for your team." : "Nothing has been added to this board yet.")
                  + (data.board.project && data.board.workspace ? ` This board is for ${data.board.project.name} alone: ${data.board.workspace.name} has its own.` : can.write ? " Anyone in this workspace can pick it up, and so can an agent." : "")}
                action={can.write ? <><Button kind="primary" icon="plus" onClick={() => startAdding(firstAddColumn)}>New task</Button> <Button onClick={() => setBringOpen(true)}>Import tasks</Button>
                  {personal && <Button kind="ghost" icon="layers" onClick={() => setProjectOpen(true)}>Set up a project</Button>}</> : undefined} />}
        </div>
      )}

      {/* A board that holds its samples and nothing else: what they are, and the way to something real. */}
      {data && personal && !filtering && notices.length === 0 && todays.length === 0 && onlySamples(tasks) && (
        <div class="tb-samples">
          <span>These are sample tasks to try things on.</span>
          <Button size="sm" icon="layers" onClick={() => setProjectOpen(true)}>Set up a project</Button>
        </div>
      )}
      {/* One line at a time: this one waits while a notice is up, and speaks for the strip of days under it. */}
      {data && !empty && notices.length === 0 && <TodayLine list={todays} onOpen={() => labs.show("plan")} />}
      {/* The calendar and the week show the days themselves. */}
      {data && !empty && ((view !== "week" && view !== "calendar" && view !== "insights") || due.only) && <DueStrip due={due} part={filteringBy} quiet={todays.length > 0 || rounds.asking} />}
      {data && !empty && <div ref={viewArea} class="tb-view"><HandsTo.Provider value={handsTo}><WaitingHere.Provider value={without.marked}><NewBy.Provider value={reads}><FollowBy.Provider value={follows.mine}><RequestBy.Provider value={asked.marks}><GoingBy.Provider value={going}>
      {view === "table" && (
        <TableView noMatches={noMatches} doneColumn={doneColumn} tasks={shown} columns={columns} defs={shownDefs} people={people} today={today} sort={sort} canWrite={can.write} selected={openId}
          view={shownBy} filtered={filtering} total={tasks.length} milestones={milestones} personal={personal} alsoOn={surface.alsoOn} since={sinceOnly} several={several} onSort={chooseSort} onOpen={(t) => setOpenId(t.id)} onStatus={(t, c) => void doMove(t.id, c)}
          grid={{ setup: tableSetup, onSetup: (part) => chooseTable(part), onSorts: (list) => chooseTable({ also: list.slice(1) }, list[0] ?? null), tasks, agents: allAgents, meId, dayFirst: dateOrder() === "dmy",
            addTo: firstAddColumn, closed: reviewWorkflow?.doneColumn, needsForm: requiredDefs.length > 0, onForm: startAdding, onAdd: addInTable, edits: tableEdits, say, renameId, onRenaming: () => setRenameId(null),
            onUndo: () => { if (takesBack(undo)) undoLast(); else void several.undo(); } }}
          addSlot={addingTo !== null ? <div class="tv-add"><QuickAdd already={already} line={line} draftProbe={quickAddDraft} left={quickAddLeft} column={columns.find((c) => c.id === addingTo)?.name ?? "the first column"} defs={requiredDefs} people={people} agents={allAgents} meId={meId} onSubmit={(t, v, d, said) => quickAdd(addingTo, t, v, d, said)} onLines={(l, v) => quickAddLines(addingTo, l, v)} onClose={() => setAdding(null)} /></div> : undefined} />
      )}

      {view === "timeline" && (
        <TimelineView group={timelineGroup} onGroup={(g) => keepPrefs({ timeline: g })} noMatches={noMatches} doneColumn={doneColumn} tasks={shown} milestones={timelineMs} milestonesUnavailable={!!timelineMilestoneError} columns={columns} today={today} selected={openId} filtered={filtering} total={tasks.length} alsoOn={surface.alsoOn}
          onOpen={(t) => setOpenId(t.id)} onOpenMilestone={(m) => setMsManager({ focus: m.id })} onReschedule={can.write ? reschedule : undefined}
          onRescheduleSuperseded={() => {
            if (liveBoardApi.current === api) mini.ui.toast("The due date changed while you were dragging. Your move wasn’t applied.");
          }} />
      )}

      {view === "calendar" && (
        <CalendarView tasks={shown} milestones={timelineMs} columns={columns} doneColumn={doneColumn} today={today} selected={openId} canWrite={can.write} view={shownBy} noMatches={nothingMatches ? noMatches : undefined}
          mode={labs.week ? "month" : calendar?.mode ?? "month"} onMode={labs.week ? undefined : (m) => chooseCalendar({ mode: m === "week" ? m : undefined })} folded={!!calendar?.folded} onFolded={(on) => chooseCalendar({ folded: on || undefined })}
          msTitles={msTitles} alsoOn={surface.alsoOn} onOpen={(t) => setOpenId(t.id)} onOpenMilestone={(m) => setMsManager({ focus: m.id })} onMenu={cardMenu.openAt} onMove={moveDay}
          onSuperseded={() => mini.ui.toast("The due date changed while you were dragging. Your move wasn’t applied.")}
          adding={adding} onAdd={(day) => startAdding(addTo(day))} leaveAdd={leaveAdd} covered={kb.current.blocked} planKey={labs.plan} say={say}
          addForm={(day) => <QuickAdd key={day} already={already} line={line} draftProbe={quickAddDraft} left={quickAddLeft} column={dayLabel(day, { weekday: "long", month: "short", day: "numeric" })} defs={requiredDefs} people={people} agents={allAgents} meId={meId} onSubmit={(t, v, d, said) => quickAdd(firstAddColumn, t, v, d ?? day, said)} onLines={(l, v) => quickAddLines(firstAddColumn, l, v, day)} onClose={() => setAdding(null)} />} />
      )}

      {/* Nothing matches: say so once, above the columns. */}
      {(view === "board" || view === "week") && nothingMatches && noMatches}
      {view === "board" && lanes && rowBy && (!nothingMatches || adding !== null) && (
        <OpenBy.Provider value={openBy}><RenameBy.Provider value={renaming}><LookNow.Provider value={lookNow}><CoverBy.Provider value={covers.by}>
          <div class="ln-look" data-size={look.size}>
          <LaneBoard root={colsRef} onScroll={colsCue} by={rowBy} lanes={lanes} columns={columns} doneColumn={doneColumn} today={today} view={shownBy} filtered={filtering} nothingMatches={nothingMatches} bring={openId ?? bring.current}
            folded={foldedLanes} onFold={(l) => { if (addLane === l.key && adding !== null && keepsDraft()) return; keepFolded(toggleFold(folded, foldKey(rowBy.id, l.key))); }}
            onFoldAll={(fold) => { if (adding !== null && keepsDraft()) return; const own = `${rowBy.id}/`, rest = folded.filter((k) => !k.startsWith(own)); keepFolded(fold ? [...rest, ...lanes.map((l) => foldKey(rowBy.id, l.key))] : rest); }}
            empties={empties} onEmpties={() => chooseEmpties(!empties)}
            head={(c) => <ColumnHead column={c} sum={holds(shown.filter((t) => t.column === c.id))} total={(totalByColumn[c.id] ?? []).length} shown={(groups[c.id] ?? []).length} filtered={filtering} roomOffered={room.offered(c.id)} room={room.of(c.id)} roomOpen={roomColumn?.id === c.id} onRoom={(opener) => setRoomAt((r) => (r ? null : { column: c.id, opener }))}
              onTalk={canTalk && c.id !== doneColumn && groups[c.id]?.length ? () => void talkInSession(c.name, groups[c.id] ?? [], say) : undefined} />}
            card={(t, completed) => <Card key={t.id} task={t} completed={completed} alsoOn={surface.alsoOn(t.id)} linked={linkedCount(t.id)} from={cameFrom(t.id)} quietDays={quiet.days.get(t.id)} since={sinceOnly?.get(t.id)} several={several} cardDefs={lookDefs} people={people} today={today}
              milestone={t.milestoneId ? msTitles.get(t.milestoneId) ?? null : null} personal={personal} selected={openId === t.id} dragging={drag?.id === t.id} canWrite={can.write} onOpen={(x) => setOpenId(x.id)} onMenu={cardMenu.openAt} onRun={onRun} onDragStart={startDrag} onDragEnd={endDrag} onKey={onKeyMove} />}
            held={drag?.id ?? null} onDropEnd={endDrag} onDrop={(id, lane, column, before, at) => { landCard(id, { x: at.x - grip.current.x, y: at.y - grip.current.y }); void putInLane(id, lane, column, before); }}
            sum={holds} canWrite={can.write} mayAdd={(c) => c !== reviewWorkflow?.doneColumn} adding={addingTo !== null ? { column: addingTo, lane: addLane } : null} onAdd={(c, l) => startAdding(c, l)}
            form={(c, l) => <QuickAdd already={already} line={line} draftProbe={quickAddDraft} left={quickAddLeft} column={l ? `${c.name}, ${l.label}` : c.name} defs={requiredDefs.filter((d) => !l || d.id !== rowBy.id)} people={people} agents={allAgents} meId={meId} onSubmit={(t, v, d, said) => quickAdd(c.id, t, v, d, said)} onLines={(ls, v) => quickAddLines(c.id, ls, v)} onClose={() => { setAdding(null); setAddLane(null); }} />} />
          </div>
        </CoverBy.Provider></LookNow.Provider></RenameBy.Provider></OpenBy.Provider>
      )}
      {view === "board" && !lanes && (
        <div ref={colsRef} class="tb-cols" data-size={look.size} role="list" aria-label="Board columns" data-mini-region="columns" data-mini-region-label="Board columns" onScroll={colsCue} onDragOver={overBoard} onDragEnter={overBoard} onDrop={(e) => { const at = dragRef.current ? columnAt(e.clientX, e.clientY) : null; if (at) dropOn(e, at.id); }}>
          <OpenBy.Provider value={openBy}><RenameBy.Provider value={renaming}><LookNow.Provider value={lookNow}><CoverBy.Provider value={covers.by}>
          {columns.map((c) => (
            <ColumnView key={c.id} sum={holds(shown.filter((t) => t.column === c.id))} already={already} line={line} draftProbe={quickAddDraft} left={quickAddLeft} column={c} completed={c.id === doneColumn} bring={openId ?? bring.current} older={c.id === doneColumn ? older : 0} olderOpen={olderOpen} onOlder={() => setOlderOpen((o) => !o)} tasks={groups[c.id] ?? []} total={(totalByColumn[c.id] ?? []).length} alsoOn={surface.alsoOn} linkedCount={linkedCount} cameFrom={cameFrom} quietDays={quiet.days} since={sinceOnly} several={several}
              onTalk={canTalk && c.id !== doneColumn && groups[c.id]?.length ? () => void talkInSession(c.name, groups[c.id] ?? [], say) : undefined}
              roomOffered={room.offered(c.id)} room={room.of(c.id)} roomOpen={roomColumn?.id === c.id} onRoom={(opener) => setRoomAt((r) => (r ? null : { column: c.id, opener }))}
              cardDefs={lookDefs} people={people} msTitles={msTitles} personal={personal} requiredDefs={requiredDefs} agents={allAgents} meId={meId}
              view={shownBy} filtered={filtering} nothingMatches={nothingMatches} today={today} selected={openId} drag={drag} dropIndex={dropAt?.column === c.id ? dropAt.index : null}
              canWrite={can.write} allowAdd={c.id !== reviewWorkflow?.doneColumn} adding={addingTo === c.id} onAdd={() => startAdding(c.id)} onCloseAdd={() => setAdding(null)} onQuickAdd={(t, v, d, said) => quickAdd(c.id, t, v, d, said)} onQuickLines={(l, v) => quickAddLines(c.id, l, v)}
              onOpen={(t) => setOpenId(t.id)} onMenu={cardMenu.openAt} onRun={onRun} onDragStart={startDrag} onDragEnd={endDrag} onDragOver={(e) => overColumn(e, c.id)} onDrop={(e) => dropOn(e, c.id)} onKey={onKeyMove} />
          ))}
          </CoverBy.Provider></LookNow.Provider></RenameBy.Provider></OpenBy.Provider>
        </div>
      )}
      {view === "insights" && (
        <InsightsView tasks={shown} total={tasks.length} filtered={filtering} columns={columns} doneColumn={doneColumn} rows={rowFacts} choices={rowsBy} today={today} history={history} store={prefs} storeKey={insightsKey(ctx)}
          title={place || "My board"} covered={!!openId} onOpen={(t) => setOpenId(t.id)} noMatches={noMatches}
          period={periodNow ? { now: periodNow, left: leftOf(periodNow, tasksIn(plan, periodNow, tasks), estimates, { history: history ?? null, doneColumn, today, now: Date.now() }) } : null} onPeriod={() => setPeriodsOpen(true)} />
      )}
      {view === "week" && <OpenBy.Provider value={openBy}>
        <WeekBoard tasks={shown} all={tasks} columns={columns} doneColumn={doneColumn} today={today} meId={meId} personal={personal} canWrite={can.write} view={shownBy} store={prefs} lengths={lengths}
          card={(t, w) => <Card key={t.id} week={w} task={t} completed={t.column === doneColumn} alsoOn={surface.alsoOn(t.id)} linked={linkedCount(t.id)} from={cameFrom(t.id)} quietDays={quiet.days.get(t.id)} since={sinceOnly?.get(t.id)} several={several} cardDefs={cardDefs} people={people} today={today}
            milestone={t.milestoneId ? msTitles.get(t.milestoneId) ?? null : null} personal={personal} selected={openId === t.id} dragging={drag?.id === t.id} canWrite={w.canMove} onOpen={(x) => setOpenId(x.id)} onMenu={cardMenu.openAt} onRun={onRun} onDragStart={startDrag} onDragEnd={endDrag} onKey={w.onKey} />}
          onKeyGo={onKeyGo} drag={drag} grip={grip} onDragEnd={endDrag} onMove={moveDay} dates={dateBoard} onDatesEnd={datesEnd} several={several}
          adding={adding} onAdd={(day) => startAdding(addTo(day))} leaveAdd={leaveAdd} onProposing={setProposing} hasUndo={takesBack(undo) || !!several.result?.undo} clearUndo={() => setUndo(null)} covered={kb.current.blocked} say={say}
          addForm={(day) => <QuickAdd already={already} line={line} draftProbe={quickAddDraft} left={quickAddLeft} column={dayLabel(day, { weekday: "long" })} defs={requiredDefs} people={people} agents={allAgents} meId={meId} onSubmit={(t, v, d, said) => quickAdd(firstAddColumn, t, v, d ?? day, said)} onLines={(l, v) => quickAddLines(firstAddColumn, l, v, day)} onClose={() => setAdding(null)} />} />
      </OpenBy.Provider>}
      </GoingBy.Provider></RequestBy.Provider></FollowBy.Provider></NewBy.Provider></WaitingHere.Provider></HandsTo.Provider></div>}

      {data && labs.view === "walk" && (
        <GoingBy.Provider value={going}><WalkBoard tasks={tasks} columns={columns} doneColumn={doneColumn} people={people} meId={meId} personal={personal} where={personal ? "Personal board" : subtitle} filtering={filtering}
          checkin={labs.checkin && can.write ? { ctx, project: data.board.project?.name } : undefined}
          stale={!!boardReadError || !!keptFrom} covered={labCovered} store={prefs} onOpen={(t) => setOpenId(t.id)} onClose={closeLab} /></GoingBy.Provider>
      )}
      {data && labs.view === "plan" && (
        <PlanToday tasks={tasks} columns={columns} doneColumn={doneColumn} people={people} meId={meId} personal={personal} where={personal ? "Personal board" : subtitle} stale={!!boardReadError || !!keptFrom} canWrite={can.write} today={planned} todos={noteTodos}
          dates={dateBoard} onDatesEnd={datesEnd}
          onMove={(t, column) => void applyMove(t.id, column, undefined)} onUndo={takesBack(undo) ? undoLast : undefined} covered={labCovered} onOpen={(t) => setOpenId(t.id)} onClose={closeLab} />
      )}
      {data && !personal && labs.view === "room" && (
        <WhoHasRoom api={api} ctx={ctx} tasks={tasks} columns={columns} doneColumn={doneColumn} people={people} meId={meId} today={today} where={subtitle} filtering={filtering}
          stale={!!boardReadError || !!keptFrom} canWrite={can.write} waits={(id) => !!kept?.now().waiting.has(id)} onHand={handTask} onOpen={(t) => setOpenId(t.id)} onClose={closeLab} />
      )}
      {roomAt && roomColumn && view === "board" && <RoomPanel key={roomColumn.id} name={roomColumn.name} room={room.of(roomColumn.id)} opener={roomAt.opener} onChoose={(n) => room.choose(roomColumn.id, n)} onClose={() => setRoomAt(null)} />}
      {data && can.write && labs.view === "list" && (
        <TasksFromList columns={addColumns} column={firstAddColumn} people={people} meId={meId} agents={allAgents} today={today} personal={personal}
          filtering={filtering} required={requiredDefs} tasks={tasks} draft={listDraft} unsure={listUnsure} onAdd={addForList} onRead={async () => (await api.board()).tasks} onFound={(t) => { addCard(t); madeNow.current.push(t); }}
          onAdded={listAdded} onClose={() => labs.show(null)} />
      )}
      {arrived && data && can.write && !sentList && (
        <AddArrived key={arrived.id} arrival={arrived.arrival} more={arrivals.more} columns={addColumns} column={firstAddColumn} required={requiredDefs} people={people} agents={allAgents} meId={meId}
          shared={personal ? "" : subtitle || "this board"} tasks={tasks} onTouch={arrivals.touch} onAdd={addListed} onRead={async () => (await api.board()).tasks}
          onMade={(t) => {
            addCard(t); origins.keep(t.id, arrived.arrival.from); arrivals.finish(arrived);
            madeNow.current = [t]; listAdded(1, t.column); showCard(t.id);
            if (filtering) mini.ui.toast("The board is filtered, so the new task may not show.");
          }}
          list={arrivedLines > 1 ? { count: arrivedLines, open: () => setArrivedMany({ id: arrived.id, many: true }) } : null}
          onLink={linkable && tasks.length ? () => { arrivals.finish(arrived); setArrival({ id: `link${++linksSent.current}`, work: linkable }); } : null}
          onClose={() => arrivals.finish(arrived)} />
      )}
      {arrived && data && !can.write && <ArrivedNowhere key={arrived.id} arrival={arrived.arrival} why="You can view this board but not add tasks to it. Switch to a board you can change to add it there." onClose={() => arrivals.finish(arrived)} />}
      {arrived && !data && error && <ArrivedNowhere key={arrived.id} arrival={arrived.arrival} why={`This board could not be opened, so the task was not added. ${error}`} onRetry={() => { setError(null); void load(); }} onClose={() => arrivals.finish(arrived)} />}
      {arrived && sentList && data && can.write && (
        <TasksFromList key={`sent:${arrived.id}`} columns={addColumns} column={firstAddColumn} people={people} meId={meId} agents={allAgents} today={today} personal={personal}
          sent={{ from: originWords(arrived.arrival.from) ? <OriginLine from={arrived.arrival.from} /> : undefined, one: sentList.made.length ? undefined : () => setArrivedMany({ id: arrived.id, many: false }), onTouch: arrivals.touch }}
          filtering={filtering} required={requiredDefs} tasks={tasks} draft={sentList.draft} unsure={sentList.unsure} onRead={async () => (await api.board()).tasks}
          onAdd={async (item) => { const t = await addForList(item); sentList.made.push(t.id); origins.keep(t.id, arrived.arrival.from); return t; }}
          onFound={(t) => { addCard(t); madeNow.current.push(t); sentList.made.push(t.id); origins.keep(t.id, arrived.arrival.from); }}
          onAdded={(n, column) => { listAdded(n, column); if (sentList.made[0]) showCard(sentList.made[0]); }} onClose={() => arrivals.finish(arrived)} />
      )}
      {data && !personal && formsOpen && (
        <RequestForms ctx={ctx} store={forms} data={data} api={api} links={linked.links} names={names} onTask={afterSave} place={place}
          onOpenWork={(l) => void openAny(l, { request: (m, path) => mini.request(m, path), openView: (o) => mini.ui.openView(o) }).then((no) => { if (no) mini.ui.toastError(no); })} addTo={addColumns} columns={columns} doneColumn={doneColumn} people={people} meId={meId} agents={allAgents} today={today} required={requiredDefs}
          canWrite={can.write} tasks={tasks} came={asked.came} onHand={handTask} find={(id) => latestBoard.current?.tasks.find((t) => t.id === id)} waits={(id) => !!kept?.now().waiting.has(id)} start={formsOpen} sentAs={(id) => kept?.sentAs(id)} onSend={sendRequest} onOpen={(id) => { setFormsOpen(null); setOpenId(id); }} onClose={() => { setFormsOpen(null); focusMore(); }} />
      )}
      {data && can.write && catching && (
        <QuickCatch columns={addColumns} column={catchTo.current ?? firstAddColumn} onClose={closeCatch}
          help={line ? `End the line with a day${people.length > 1 ? ", @name" : ""}${linePriority ? ", #label or !priority" : " or #label"}.` : undefined}
          form={(c, added) => <QuickAdd closer={catchClose} already={already} line={line} draftProbe={quickAddDraft} left={quickAddLeft} column={c.name} defs={requiredDefs} people={people} agents={allAgents} meId={meId}
            onSubmit={async (t, v, d, said) => { catchTo.current = c.id; const ok = await quickAdd(c.id, t, v, d, said); if (ok) added(t.trim()); return ok; }} onLines={(l, v) => quickAddLines(c.id, l, v)} onClose={() => { catchTo.current = c.id; setCatching(false); }} />} />
      )}
      {data && !can.write && <NoImport />}
      {data && can.write && (
        <BringTasks open={bringOpen} onOpen={() => setBringOpen(true)} onClose={() => setBringOpen(false)} data={data} api={api} change={local?.change ?? null} workspace={ctx.workspace} today={today} meId={meId}
          required={requiredDefs} agents={allAgents} isTied={(id) => !!surface.linkOf(id) || (links.get(id)?.length ?? 0) > 0} onRead={async () => (await api.board()).tasks} onFound={addCard}
          onAdd={(c) => addListed({ title: c.title, column: c.column, person: null, due: c.due, notes: c.notes || null, labels: c.labels, fields: c.fields, via: IMPORT_VIA })}
          onGone={(id) => { since.ownGone(id); setData((d) => (d ? { ...d, tasks: d.tasks.filter((x) => x.id !== id) } : d)); }}
          onChanged={(words) => { say(words); void load(true); void sync(true); }} />
      )}
      {data && can.write && labs.view === "round" && (
        <RoundList rounds={rounds} data={data} meId={meId} personal={personal} today={today} agents={allAgents} required={requiredDefs} doneColumn={doneColumn} from={copyFrom} onRead={() => api.board()}
          onMake={async (t) => { const made = await makeOne(t); void sync(true); if (made.milestoneId) void reloadMilestones(); return made; }} onFound={(t) => { if (liveBoardApi.current === api) addCard(t); }}
          onOpen={(id) => { labs.show(null); setOpenId(id); }} onClose={closeLab} />
      )}
      {data && open && (
        <TaskSheet presenceRoom={presenceRoom} reads={reads} cover={covers.band(open)} following={onlyHere(open.id) ? null : <><FollowTask follows={follows} taskId={open.id} people={people} meId={meId} />{covers.button(open)}<PeriodPick plan={plan} task={open} today={today} mayWrite={planning.mayWrite} onPick={(to) => void toPeriod(open, to)} onManage={() => setPeriodsOpen(true)} /></>} onHeard={going.heard} blockFollowing={blockFollowing} closeSheet={closeSheet} typed={typedHere} openTaskDraft={openTaskDraft} key={open.id} task={open} data={data}
          confirmedBlockerColumns={inspectionRead && inspectionRead.scope === inspectionScope && inspectionRead.epoch === openEpoch.current &&
            inspectionRead.data === data && activeInspectionScope(inspectionRead.scope.ctx) && open.boardId === data.board.id &&
            open.workspaceId === data.board.workspaceId && open.projectId === data.board.projectId ? data.board.columns : undefined} {...(surface.linkOf(open.id)?.others?.length ? { linked: surface.strip(open.id) } : { elsewhere: surface.strip(open.id) })} asked={askedWith(forms.requests, open)} asksKnown={forms.asksKnown && open.boardId === data.board.id} askerHears={follows.reaches(bare(open.createdBy.id))} origin={openFrom && <OriginLine from={openFrom} />} onLink={onlyHere(open.id) ? undefined : () => setLinking(open.id)}
          meetings={meetings} linkedWork={<><LinkedWork key={open.id} links={links.get(open.id) ?? []} times={meetings} records={records} today={today} canWrite={canLink} personal={personal} names={names} fresh={freshWork}
            onRemove={(l) => (isPrivate(l) ? mine.remove(l) : linked.remove(l))} onPutBack={(l) => (isPrivate(l) ? mine.putBack(l) : linked.putBack(l))}
            onOpen={(l) => openAny(linkNow(l, meetings), { request: (m, path) => mini.request(m, path), openView: (o) => mini.ui.openView(o) })} /><TaskCode task={open} /></>} deleteNote={surface.deleteNote(open.id)} meId={meId} api={api} talk={talk} today={today} agents={allAgents} milestones={milestones} canApprove={canApprove}
          beside={{ ...beside, stepped, go: stepTo }}
          onClose={() => { setOpenId(null); if (stepped) showCard(open.id); }} onSaved={afterSave} onStepSaved={afterStep} onMoveTo={(column) => void applyMove(open.id, column, undefined)} onMoved={(from, t) => { const words = finished.moved(from, t); if (words) say(words); if (from !== t.column && t.column === doneColumn) void doneTime.after([t]); }} onReviewCompletion={(column) => {
            if (reviewWorkflow?.doneColumn !== column || open.column === column) {
              mini.ui.toast("The task or its review workflow changed. Open the current task again.");
              void load();
              return;
            }
            const reason = reviewMoveReason(data.board, open.column, column, meId,
              open.projectId && reviewWorkflow.requireExactReview ? "pending" : undefined);
            if (reason) { mini.ui.toast(reason); return; }
            setOpenId(null);
            void applyMove(open.id, column, undefined);
          }} onOpenTask={(id) => { setStepped(0); setOpenId(id); }} onDuplicate={(t) => void duplicateTask(t)} onCopyTo={copyTo.offer ? copyTo.ask : undefined} comesRound={round} {...(handsTo(open) ? { onRunWithAgent: onRun } : {})} onBotAssigned={() => void drive()} {...(local ? { onStartWork: (t: Task) => void startWork(t), heldReport: (t: Task) => local.work.held(t.id), onPostReport: (t: Task, text: string, reviewed: PersonalHeld) => void postReport(t, text, reviewed), onDeclineWork: (t: Task, reviewed?: PersonalHeld) => void declineWork(t, reviewed) } : {})} onCommented={afterComment}
          onDeleted={(_id, was, no) => { setOpenId(null); tookOff(open, was, no); }} />
      )}
      {data && open && linkingTo === open.id && (
        <LinkFind key={`link:${open.id}`} task={open} links={links.get(open.id) ?? []} names={names} workspace={ctx.workspace} place={{ team: !personal, canShare: can.write, project: !!ctx.project }}
          onAdd={async (work) => {
            const how = await addLink(open.id, work);
            if (how === "added") setFreshWork(keyOf(open.id, work));
            return how;
          }}
          onOpenNote={(work) => void openAny(work, { request: (m, path) => mini.request(m, path), openView: (o) => mini.ui.openView({ ...o, arrive: "glow" }) }).then((why) => { if (why) mini.ui.toastError(why); })}
          onLate={(text, failed) => (failed ? mini.ui.toastError(text) : mini.ui.toast(text))} onClose={() => setLinking(null)} />
      )}
      {copyTo.task && <CopyDialog key={`copy:${copyTo.task.id}`} task={copyTo.task} ctx={ctx} today={today} linked={(links.get(copyTo.task.id) ?? []).length} before={copiedBefore(links.get(copyTo.task.id) ?? [])} agents={allAgents}
        onDone={(to, made) => { if (copyTo.task) copyTo.done(copyTo.task, to, made); }} onLate={(why) => mini.ui.toastError(why)} onClose={copyTo.close} />}
      {open && rounds.setting === open.id && <RoundSetting key={open.id} task={open} rounds={rounds} today={today} personal={personal} onClose={() => rounds.set(null)} />}
      {data && arrival && (
        <AddWork key={arrival.id} work={arrival.work} names={names} links={isPrivate(arrival.work) ? privateLinks : linked.links} canMake={can.write} tasks={tasks} columns={columns} doneColumn={doneColumn} openTask={openId} column={firstAddColumn} required={requiredDefs}
          people={people} agents={allAgents} meId={meId} personal={personal} onAdd={(id) => addLink(id, arrival.work)} onMake={makeForWork} onDone={(t, shown) => workAdded(arrival.work, t, shown)} onLate={(why) => mini.ui.toastError(`“${arrival.work.title}” was not added. ${why}`)} onOpen={(t) => { setArrival(null); if (!(sheetHeld() && openIdNow.current !== t.id)) setOpenId(t.id); }} onClose={() => setArrival(null)} />
      )}
      {recoveredTaskDraft?.api === api && <Dialog title={recoveredTaskDraft.draft.notes || recoveredTaskDraft.draft.other ? "Recover task draft" : "Recover comment draft"}
        footer={<Button onClick={() => setRecoveredTaskDraft(value => value === recoveredTaskDraft ? undefined : value)}>Discard draft</Button>}>
        <p>That task is no longer on this board. Copy your draft before leaving.</p>
        {recoveredTaskDraft.draft.other && <label class="lbl">Other words that were not saved
          <textarea class="inp notes" rows={2} readOnly aria-label="Other words to copy" value={recoveredTaskDraft.draft.other} />
        </label>}
        {recoveredTaskDraft.draft.notes && <label class="lbl">Unsaved task notes
          <textarea class="inp notes" rows={4} readOnly aria-label="Notes draft to copy" value={recoveredTaskDraft.draft.notes} />
        </label>}
        {recoveredTaskDraft.draft.comment && <label class="lbl">Unsent comment
          <textarea class="inp notes" rows={4} readOnly aria-label="Comment draft to copy" value={recoveredTaskDraft.draft.comment} />
        </label>}
      </Dialog>}
      {data && !personal && goneOpen && <DeletedTasks api={api} meId={meId} there={(id) => tasks.some((t) => t.id === id)} onBack={(t) => { since.own(undefined, t); if (undo?.id === t.id) setUndo(null); tookOn(t); void load(true); }} onForgotten={forms.forget} onClose={closeGone} />}
      {data && personal && projectOpen && <ProjectSetup today={today} samples={tasks.filter(untouchedSample).length} onAdd={setUpProject} onClose={() => setProjectOpen(false)} />}
      {data && settingsOpen && <BoardSettings api={api} data={data} today={today} onClose={() => setSettingsOpen(false)} onSaved={() => void load()} />}
      {periodsOpen && data && <PeriodsPanel store={planning} tasks={tasks} columns={columns} doneColumn={doneColumn} defs={shownDefs} history={history ?? null} today={today} personal={personal}
        onSettings={canConfigure ? () => { setPeriodsOpen(false); setSettingsOpen(true); } : undefined} onOpenTask={(t) => { setPeriodsOpen(false); setOpenId(t.id); }} onClose={() => setPeriodsOpen(false)} />}
      {stepsOpen && data && <AutoStepsPanel auto={auto} facts={factsOf(data, today, doneColumn)} me={me ?? NOBODY_YET} reviewColumn={reviewColumnOf(data.board, doneColumn)}
        onOpenTask={(id) => { setStepsOpen(false); setOpenId(id); }} onClose={() => setStepsOpen(false)} />}
      {msManager && data && (
        <MilestoneManager milestones={milestones} readError={milestoneError} retrying={retryingMilestones} onRetry={() => void retryMilestones()} tasks={tasks} doneColumn={doneColumn} api={api} canWrite={can.write} focus={msManager.focus}
          onClose={() => setMsManager(null)} onChanged={() => void load(true)} onOpenTask={(t) => { setMsManager(null); setOpenId(t.id); }} />
      )}
      {completion && completion.request.api === api && (
        <Dialog title="Review task before closing" width={480} onClose={() => dismissCompletion(completion.request)}
          footer={feedbackDiscardHere ? <>
            <span role="status">Discard unsent plan feedback?</span>
            <button class="btn" ref={keepFeedback} type="button" onClick={() => settleFeedbackDiscard(feedbackDiscardHere, false)}>Keep editing</button>
            <Button kind="danger" onClick={() => settleFeedbackDiscard(feedbackDiscardHere, true)}>Discard draft</Button>
          </> : <><Button onClick={closeCompletion}>{completion.kind === "error" ? "Close" : "Cancel"}</Button>
            {completion.kind === "ready" && !planCloseBlock && <Button kind="primary"
              disabled={refreshingCompletion === completion.request} onClick={() => {
              const { request, snapshot } = completion;
              if (pendingReview.current !== request || completionRead.current) return;
              closeCompletion();
              void applyMove(request.id, request.column, placeNow(tasks, request.id, request.column, request.at, request.above), request.record, request.force,
                { task: snapshot.completionProof, workflow: request.workflowRevision, authorized: snapshot.completionAuthority?.canComplete,
                  view: {
                    title: snapshot.task.title, notes: snapshot.task.notes || "",
                    fields: structuredClone(Object.fromEntries(shownDefs.map((def) => [def.id, snapshot.task.fields?.[def.id]]))),
                    dependencies: (snapshot.task.blockedBy ?? []).map(({ id, done }) => ({ id, done })),
                    referenceRevision: snapshot.completionReference?.revision,
                  } });
            }}>Mark as done</Button>}</>}>
          {completion.kind === "loading" && <p class="gate-p" role="status">Loading the current task…</p>}
          {completion.kind === "error" && <ErrorNote error={completion.message} />}
          {completion.kind === "ready" && <div class="gate" inert={feedbackDiscardHere ? true : undefined}>
            {planCompletion && <section aria-label="Assigned plan completion">
              <p class="gate-p" role="status">{planCloseBlock ?? "The revised Agent plan is signed off. Closing the task is separate."}</p>
              <Button disabled={refreshingCompletion === completion.request} onClick={() => {
                const { request, snapshot } = completion;
                if (reviewWorkflow?.revision !== request.workflowRevision || pendingReview.current !== request ||
                    liveBoardApi.current !== request.api) return;
                if (planFeedbackDraft.current?.()) {
                  mini.ui.toast("Finish or cancel your plan feedback before checking completion readiness.");
                  return;
                }
                void readCompletionPreview(request, snapshot.task.boardId, reviewWorkflow.reviewColumn, snapshot.task.column);
              }}>Check completion readiness</Button>
            </section>}
            {compared && compared.checkScope === checkStore &&
              <ReviewChanges previous={compared.reviewed.view} current={completion.snapshot.task} defs={shownDefs} people={people}
                reference={completion.snapshot.completionReference} />}
            <h3>{completion.snapshot.task.title}</h3>
            <p class="gate-p" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {completion.snapshot.task.notes || "No notes or checklist."}
            </p>
            {shownDefs.filter((d) => !isEmptyValue(completion.snapshot.task.fields?.[d.id])).map((d) => (
              <p key={d.id} class="gate-p"><b>{d.name}: </b>
                <CardField def={d} value={completion.snapshot.task.fields?.[d.id]} people={people} today={today} />
              </p>
            ))}
            {completion.snapshot.completionReference && <LinkedCompletionReview reference={completion.snapshot.completionReference} />}
            {api.readAssignedAgentReviewPlan && api.assignedAgentPlanSignoff && meId && ctx.account && ctx.workspace && completion.snapshot.completionAuthority?.canComplete
              && completion.snapshot.completionReviewedRevision && pendingReview.current === completion.request && (
                <AssignedAgentPlanReview
                  key={JSON.stringify([ctx.account, ctx.workspace, ctx.project, meId, completion.request.id, completion.snapshot.completionReviewedRevision])}
                  read={async () => {
                    const { request, snapshot } = completion;
                    const reviewedRevision = snapshot.completionReviewedRevision;
                    if (pendingReview.current !== request || liveBoardApi.current !== api || !reviewedRevision) return null;
                    const plan = await api.readAssignedAgentReviewPlan?.(request.id, request.workflowRevision, reviewedRevision);
                    return pendingReview.current === request && liveBoardApi.current === api ? plan ?? null : null;
                  }}
                  signoff={async (method, plan) => {
                    const { request, snapshot } = completion;
                    const reviewedRevision = snapshot.completionReviewedRevision;
                    if (pendingReview.current !== request || liveBoardApi.current !== api || !reviewedRevision) return false;
                    const signed = await api.assignedAgentPlanSignoff?.(method, {
                      taskId: request.id, resultId: plan.id, reviewerId: meId, planDigest: plan.digest,
                      workflowRevision: request.workflowRevision, reviewedRevision,
                    });
                    return pendingReview.current === request && liveBoardApi.current === api && signed === true;
                  }}
                  scope={{ account:ctx.account, workspace:ctx.workspace, project:ctx.project, reviewer:meId,
                    task:completion.request.id, workflow:completion.request.workflowRevision, revision:completion.snapshot.completionReviewedRevision }}
                  current={() => pendingReview.current === completion.request && liveBoardApi.current === api}
                  feedbackDraft={planFeedbackDraft}
                  decideRevision={async (plan, revised, input) => {
                    const { request, snapshot } = completion;
                    if (pendingReview.current !== request || liveBoardApi.current !== api || !api.assignedRevisedPlanDecision)
                      throw new Error("This review is no longer current.");
                    return api.assignedRevisedPlanDecision({
                      taskId:request.id, resultId:plan.id, reviewerId:meId, planDigest:plan.digest,
                      workflowRevision:request.workflowRevision, reviewedRevision:reviewedRevisionOf(snapshot),
                    },revised,input);
                  }}
                  readSuccessor={api.readPublishedAgentSuccessor ? async (plan,parent) => {
                    const { request, snapshot } = completion;
                    if (pendingReview.current !== request || liveBoardApi.current !== api || !api.readPublishedAgentSuccessor)
                      throw new Error("This review is no longer current.");
                    return api.readPublishedAgentSuccessor({
                      taskId:request.id,resultId:plan.id,reviewerId:meId,planDigest:plan.digest,
                      workflowRevision:request.workflowRevision,reviewedRevision:reviewedRevisionOf(snapshot),
                    },parent);
                  } : undefined}
                  decideSuccessor={api.assignedSuccessorDecision ? async (plan,successor,input) => {
                    const { request, snapshot } = completion;
                    if (pendingReview.current !== request || liveBoardApi.current !== api || !api.assignedSuccessorDecision)
                      throw new Error("This review is no longer current.");
                    return api.assignedSuccessorDecision({
                      taskId:request.id,resultId:plan.id,reviewerId:meId,planDigest:plan.digest,
                      workflowRevision:request.workflowRevision,reviewedRevision:reviewedRevisionOf(snapshot),
                    },successor,input);
                  } : undefined}
                  readRevision={async plan => {
                    const { request, snapshot } = completion;
                    if (pendingReview.current !== request || liveBoardApi.current !== api || !api.readPublishedAgentRevision)
                      throw new Error("This review is no longer current.");
                    return api.readPublishedAgentRevision({
                      taskId:request.id, resultId:plan.id, reviewerId:meId, planDigest:plan.digest,
                      workflowRevision:request.workflowRevision, reviewedRevision:reviewedRevisionOf(snapshot),
                    });
                  }}
                  changes={async (method, plan, feedback) => {
                    const { request, snapshot } = completion;
                    if (pendingReview.current !== request || liveBoardApi.current !== api || !api.assignedAgentPlanChange)
                      throw new Error("This review is no longer current.");
                    if (method === "POST") setRefreshingCompletion(request);
                    try {
                      return await api.assignedAgentPlanChange(method,{
                        taskId:request.id, resultId:plan.id, reviewerId:meId, planDigest:plan.digest,
                        workflowRevision:request.workflowRevision, reviewedRevision:reviewedRevisionOf(snapshot),
                      },feedback);
                    } finally {
                      if (method === "POST" && reviewWorkflow?.revision === request.workflowRevision)
                        void readCompletionPreview(request, snapshot.task.boardId, reviewWorkflow.reviewColumn, snapshot.task.column);
                    }
                  }} />
              )}
            {!!completion.snapshot.task.blockedBy?.length && <>
              <div class="cap">Dependencies</div>
              <ul class="gate-list">{completion.snapshot.task.blockedBy.map((b) => <li key={b.id}>{b.title}{b.done ? " · done" : " · open"}</li>)}</ul>
            </>}
          </div>}
        </Dialog>
      )}
      {held && (
        <BlockedMoveDialog title={tasks.find((t) => t.id === held.id)?.title ?? "This task"} columnName={columns.find((c) => c.id === held.column)?.name ?? "another column"} blockers={held.blockers} {...(data ? { holder: holderSays(data, meId) } : {})}
          onCancel={() => setHeld(null)}
          onConfirm={canForce(can) && !held.refused ? () => {
            setHeld(null);
            if (tasks.find((t) => t.id === held.id)?.column !== held.fromColumn) {
              mini.ui.toast("The task changed columns. Review its current status before moving it.");
              return;
            }
            void applyMove(held.id, held.column, placeNow(tasks, held.id, held.column, held.at, held.above), true, true, undefined, undefined, held.row);
          } : undefined} />
      )}
      {helpOpen && <ShortcutsDialog canWrite={can.write} select={several.on} plan={labs.plan} week={labs.week} table={view === "table"} calendar={view === "calendar"} onClose={() => setHelpOpen(false)} />}
      {data && shareOpen && !personal && (
        <ShareDialog api={api} board={data.board} shown={snapshotTasks} total={tasks.length} view={view === "table" ? "table" : "board"} onClose={() => setShareOpen(false)}
          {...(projectOnly ? { leftOut: projectOnly.name } : {})}
          scope={{ workspaceId: data.board.workspaceId || bare(ctx.workspace), projectId: data.board.projectId || bare(ctx.project) || undefined }}
          filter={{
            who: filter, query, quick,
            field: ffDef && fieldFilter?.value ? { name: ffDef.name, value: fieldChoices(ffDef, tasks, people).find((c) => c.value === fieldFilter.value)?.label ?? fieldFilter.value } : null,
            ...(kind !== "all" ? { kind } : {}),
            ...(quietOnly ? { quiet: quiet.after } : {}),
            ...(sinceOnly ? { since: true as const } : {}),
            ...(follows.only ? { following: true as const } : {}),
            ...(asked.only ? { requests: true as const } : {}),
            ...(due.only ? { due: due.only } : {}),
            ...(effMs === "none" ? { milestone: "none" as const } : msSel ? { milestone: { id: msSel.id, title: msSel.title } } : {}),
          }} />
      )}
      {data && <SelectBar several={several} board={data.board} people={people} meId={meId} personal={personal}
        onTalk={canTalk ? (picked) => void talkInSession(selectionTitle(picked, data.board), asOnScreen(picked), say) : undefined} />}
      {undo && (
        <div class="tb-undo" role="group" aria-label={undo.kind === "delete" ? "Undo delete" : undo.kind === "due" ? "Undo date change" : undo.kind === "mine" ? "Undo assigning" : undo.kind === "cells" ? "Undo change" : undo.kind === "project" ? "Undo project" : undo.kind === "added" ? "Undo adding" : undo.kind === "time" ? "Time on your schedule" : undo.kind === "freed" ? "Undo freeing the time" : "Undo move"} key={(!undo.kind && undo.since) || undo.expires} data-undo={undo.id} data-time={timeOf(undo) || (undo.kind === "added" && undo.plan) ? "" : undefined}>
          <span class="tb-undo-msg">{undo.kind === "time" ? leftSaid(undo.time, today, undo.title) : <>{undoMessage(undo)}{undoOver > 0 && ` · ${undoOver} over`}{(undo.kind === "added" && undo.made.length > 1) || !undo.title ? null : <span class="muted"> · {undo.title}</span>}</>}</span>
          {!undo.kind && undo.time && <span class="tb-undo-time">{leftSaid(undo.time, today)}</span>}
          {undo.kind === "added" && undo.plan && <span class="tb-undo-time">{planSaid(undo.plan, today)}</span>}
          <span class="tb-undo-acts">
            <FreeButton of={undo} use={doneTime} />{linePlan.button(undo)}
            {takesBack(undo) ? <button type="button" class="tb-undo-btn" onClick={undoLast} aria-keyshortcuts="z">Undo <Kbd>Z</Kbd></button> : <IconButton icon="x" label="Dismiss" size={12} onClick={() => setUndo(null)} />}
          </span>
          <span class="tb-undo-bar" key={undo.expires} aria-hidden="true" style={{ animationDuration: `${undoFor(undo)}ms` }} />
        </div>
      )}
      {linePlan.panel}
      <FinishedBar finished={finished} />
      <CardMenu menu={cardMenu} tasks={tasks} columns={columns} done={doneColumn} today={today}
        first={view === "board" ? (t) => groups[t.column]?.[0]?.id === t.id : undefined} onTop={(t) => void doMove(t.id, t.column, 0)}
        onRename={view === "board" || view === "table" ? (t) => setRenameId(t.id) : undefined} onCover={view === "board" && covers.mayWrite ? (t) => { if (onlyHere(t.id)) say("This task is not sent yet. Give it a cover once you are online."); else covers.open(t); } : undefined} onDuplicate={(t) => void duplicateHere(t)} onDelete={personal ? (t) => void deleteHere(t) : undefined}
        onMove={(id, c) => void doMove(id, c)} onDue={(t, d) => void reschedule(t, d)} onTake={!personal && meId ? (t) => void takeTask(t) : undefined} />
      {covers.picker}
      {surface.picker}
      <div class="tb-sr" aria-live="polite" aria-atomic="true">{announce}</div>
    </div>
  );
}

/** How the cards look now (cardLook.ts): what is left off, and the colour of each. */
interface LookOf { look: CardLook; off: (part: CardPart) => boolean; color: (t: Task) => CardColor | null; /** The cards stand in rows. */ rows: boolean }
/** Whether a card's Agent button leads anywhere for this person. */
const HandsTo = createContext<(t: Task) => boolean>(() => true);
const LookNow = createContext<LookOf>({ look: PLAIN_LOOK, off: () => false, color: () => null, rows: false });

/** The name of a column and how many tasks it has: at the top of a column, and over all the rows. */
function ColumnHead(p: { column: Column; /** "21 points": what its tasks are estimated at. */ sum: string; total: number; shown: number; filtered: boolean; roomOffered: boolean; room: number | null; roomOpen: boolean; onRoom: (opener: HTMLElement) => void; onTalk?: (() => void) | undefined }) {
  return (
    <div class="col-head">
      <span class="col-dot" aria-hidden="true" />
      <h2 class="name" title={p.column.name}>{p.column.name}</h2>
      {p.roomOffered ? <RoomCount name={p.column.name} count={p.total} shown={p.filtered ? p.shown : p.total} room={p.room} open={p.roomOpen} onOpen={p.onRoom} />
        : (p.total > 0 || p.filtered) && <span class="col-count num">{p.filtered && p.total !== p.shown ? `${p.shown} of ${p.total}` : <RollingNumber value={p.total} />}</span>}
      {p.sum && <span class="col-sum num">{p.sum}</span>}
      {p.onTalk && <ColumnMenu name={p.column.name} onTalk={p.onTalk} />}
    </div>
  );
}

function ColumnView(p: {
  /** What is shown, as a string that changes with the search and the filters. */ view: string;
  column: Column; sum: string; completed: boolean; /** A card that has to be drawn, wherever it is in the column. */ bring: string | null; /** Done cards from a while ago (doneFold.ts), and whether they show. */ older: number; olderOpen: boolean; onOlder: () => void; already: Already | undefined; line: LineOf | undefined; draftProbe: { current: ReadQuickAddDraft | undefined }; left: Map<string, QuickAddLeft>; tasks: Task[]; total: number; filtered: boolean; /** No task on the whole board matches: said once above the columns, not in each. */ nothingMatches: boolean; today: string; selected: string | null; drag: { id: string } | null; dropIndex: number | null;
  cardDefs: FieldDef[]; people: Person[]; requiredDefs: FieldDef[]; agents: string[]; meId: string; msTitles: Map<string, string>; personal: boolean;
  /** One surface (labs): "Also on: Notes, Launch canvas" for a linked card, else "". */
  alsoOn: (taskId: string) => string;
  /** How many things from other apps are linked to a task. */
  linkedCount: (taskId: string) => number;
  cameFrom: (taskId: string) => Origin | undefined;
  /** Cards gone quiet (Labs): days by task id. */
  quietDays: ReadonlyMap<string, number>;
  /** Since you last looked (Labs): a few words by task id while only those cards are shown. */
  since: ReadonlyMap<string, string> | null;
  /** Change several tasks (Labs): the selection. */
  several: Several;
  /** Puts the tasks shown here into a live session. Absent without Creative, for finished work, or with no task shown. */
  onTalk?: (() => void) | undefined;
  /** Room in a column (Labs): whether this one can have a number, and the number. */
  roomOffered: boolean; room: number | null; roomOpen: boolean; onRoom: (opener: HTMLElement) => void;
  canWrite: boolean; allowAdd: boolean; adding: boolean; onAdd: () => void; onCloseAdd: () => void; onQuickAdd: AddQuick; onQuickLines: AddLines;
  onOpen: (t: Task) => void; onMenu: (id: string, by: Element) => void; onRun: (t: Task) => void; onDragStart: (e: DragEvent, t: Task) => void; onDragEnd: () => void; onDragOver: (e: DragEvent) => void; onDrop: (e: DragEvent) => void; onKey: (e: KeyboardEvent, t: Task) => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  useLineGlide(body, p.dropIndex);
  useViewPlace(body, p.view, p.filtered);
  // A long column draws a part of itself. Its foot too while a task is added there.
  const drawn = useDrawn(p.tasks, { scroller: body, guessPx: 92, keep: p.bring, foot: p.adding, itemOf: (el) => el.closest<HTMLElement>(".task-wrap")?.dataset.flipKey });
  const same = useSameProps(p);
  const items: preact.ComponentChildren[] = [];
  let k = 0;
  const line = <li key="drop" class="drop-line" aria-hidden="true" />;
  const gap = <li {...drawn.gapProps} key={drawn.gapProps.key} class="col-gap" style={{ height: drawn.gapPx }} />;
  for (const [i, t] of drawn.items.entries()) {
    if (drawn.gap && i === drawn.head) { items.push(gap); k += drawn.gap; }
    const dragged = p.drag?.id === t.id;
    if (!dragged) { if (p.dropIndex === k) items.push(line); k++; }
    items.push(same(t.id, () => <Card key={t.id} task={t} completed={p.completed} alsoOn={p.alsoOn(t.id)} linked={p.linkedCount(t.id)} from={p.cameFrom(t.id)} quietDays={p.quietDays.get(t.id)} since={p.since?.get(t.id)} several={p.several} cardDefs={p.cardDefs} people={p.people} today={p.today} milestone={t.milestoneId ? p.msTitles.get(t.milestoneId) ?? null : null} personal={p.personal} selected={p.selected === t.id} dragging={dragged} canWrite={p.canWrite} onOpen={p.onOpen} onMenu={p.onMenu} onRun={p.onRun} onDragStart={p.onDragStart} onDragEnd={p.onDragEnd} onKey={p.onKey} />));
  }
  if (p.dropIndex !== null && p.dropIndex >= k) items.push(line);
  if (drawn.gap && !drawn.foot) items.push(gap);
  // Cards hidden past the top or bottom of a full column fade at that edge (CSS), instead of being sliced through a line of text.
  const cue = useCallback(() => {
    const el = body.current;
    if (!el) return;
    el.toggleAttribute("data-more-up", el.scrollTop > 1);
    el.toggleAttribute("data-more-down", el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  }, []);
  useEffect(cue, [p.tasks, p.adding, drawn.head, cue]);
  // A card that lands above the form pushes it down: whoever is typing the next one gets the whole form back.
  useLayoutEffect(() => {
    const form = body.current?.querySelector(".quick");
    if (form?.contains(document.activeElement)) form.scrollIntoView?.({ block: "nearest" });
  }, [p.tasks.length]);
  useEffect(() => {
    const el = body.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(cue);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cue]);
  const over = overBy(p.total, p.room);
  return (
    <section class={`col${p.completed ? " completed" : ""}${p.dropIndex !== null ? " over" : ""}`} role="listitem" data-col={p.column.id} data-room-over={over ? "" : undefined} aria-label={`${p.column.name}, ${p.total} ${p.total === 1 ? "task" : "tasks"}${over ? `, ${over} over` : ""}`} onDragEnter={p.onDragOver} onDragOver={p.onDragOver} onDrop={p.onDrop}>
      <ColumnHead column={p.column} sum={p.sum} total={p.total} shown={p.tasks.length} filtered={p.filtered} roomOffered={p.roomOffered} room={p.room} roomOpen={p.roomOpen} onRoom={p.onRoom} onTalk={p.onTalk} />
      <div class="col-body" ref={body} onScroll={cue} onFocusCapture={drawn.onFocus}>
        {p.older > 0 && <button type="button" class="col-older" data-flip-key={`older:${p.column.id}`} aria-expanded={p.olderOpen} onClick={p.onOlder}>
          <Icon name={p.olderOpen ? "down" : "right"} size={12} /> {olderLabel(p.older, p.olderOpen)}
        </button>}
        {items.length > 0 && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
          <ul class="col-cards" role="list" aria-label={`Tasks in ${p.column.name}`}>{items}</ul>
        )}
        {/* Out of sight but still there while a card is held above it: a column that got shorter would slip away from under the pointer. */}
        {p.tasks.length === 0 && !p.adding && !p.nothingMatches && <EmptyPanel size="inline" icon={null} class="col-empty" title={p.filtered && p.total > 0 ? "None match the filter" : "No tasks"} />}
        {p.adding && <QuickAdd already={p.already} line={p.line} draftProbe={p.draftProbe} left={p.left} column={p.column.name} defs={p.requiredDefs} people={p.people} agents={p.agents} meId={p.meId} onSubmit={p.onQuickAdd} onLines={p.onQuickLines} onClose={p.onCloseAdd} />}
      </div>
      {/* One way to add, where the next card would land: at the foot of the column. It stays in sight when a long column scrolls. */}
      {p.canWrite && p.allowAdd && !p.adding && <button type="button" class="col-add" data-flip-key={`foot:${p.column.id}`} aria-label={`Add a task to ${p.column.name}`} onClick={p.onAdd}>
        <Icon name="plus" size={12} /> Add task
      </button>}
    </section>
  );
}

/** A task that was being written when its form was closed. */
interface QuickAddLeft { title: string; values: FieldValues }
/** Under this name: what the form that went last held, for when it went because a teammate took its column away. */
const LAST_ADD = "\u0000last";

function QuickAdd({ column, defs, people, agents, meId, onSubmit, onLines, onClose, draftProbe, left, already, line, closer }: {
  already: Already | undefined; line: LineOf | undefined; /** Given this form's own Close, for a box around it that can be closed too. */ closer?: { current: (() => void) | undefined };
  column: string; defs: FieldDef[]; people: Person[]; agents: string[]; meId: string; onSubmit: AddQuick; onLines: AddLines; onClose: () => void;
  draftProbe: { current: ReadQuickAddDraft | undefined }; left: Map<string, QuickAddLeft>;
}) {
  const [before] = useState(() => left.get(column));
  const [text, setText] = useState(before?.title ?? "");
  const [values, setValues] = useState<FieldValues>(before?.values ?? {});
  const currentTitle = useRef(before?.title ?? "");
  const currentValues = useRef<FieldValues>(before?.values ?? {});
  useLayoutEffect(() => {
    left.delete(column); left.delete(LAST_ADD);
    return () => { if (currentTitle.current.trim()) left.set(LAST_ADD, { title: currentTitle.current, values: currentValues.current }); };
  }, []);
  /** Enter was pressed while something that has to be filled in was not. */
  const [asked, setAsked] = useState(false);
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const composingTitle = useRef(false);
  const [titleComposing, setTitleComposing] = useState(false);
  const draftVersion = useRef(Symbol());
  const updateTitle = (title: string) => {
    if (title !== currentTitle.current) draftVersion.current = Symbol();
    currentTitle.current = title;
    setText(title);
  };
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const read: ReadQuickAddDraft = () => {
      if (composingTitle.current) return "composing";
      if (currentTitle.current || Object.values(currentValues.current).some(value => !isEmptyValue(value))) {
        return { version: draftVersion.current, input: ref.current };
      }
    };
    draftProbe.current = read;
    return () => { if (draftProbe.current === read) draftProbe.current = undefined; };
  }, [draftProbe]);
  const reads = useTaskLine(line, text, () => ref.current?.focus({ preventScroll: true }));
  // The whole form comes into view, its buttons too, not just the line you type on.
  const box = useRef<HTMLDivElement>(null);
  const reveal = () => box.current?.scrollIntoView?.({ block: "nearest" });
  // Words that came back are selected: typing starts over, and a press or an arrow goes on with them.
  useEffect(() => { ref.current?.focus({ preventScroll: true }); if (before?.title) ref.current?.select(); reveal(); }, []);
  const day = useDueRead(), reading = useNewTaskWords(day, people, meId), read = reading.of(text);
  // The lines with the day and the person make the form taller.
  useLayoutEffect(() => { if (read) reveal(); }, [!!read?.due, !!read?.who]);
  // So do the chips of a line and the tasks that may be the same one, which come a moment later.
  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !box.current) return;
    const grown = new ResizeObserver(() => { if (box.current?.contains(document.activeElement)) reveal(); });
    grown.observe(box.current);
    return () => grown.disconnect();
  }, []);
  const missing = missingRequired(defs, values);
  const fieldId = (d: FieldDef) => `qa-${column}-${d.id}`.replace(/\s+/g, "_");
  const ready = !!text.trim() && missing.length === 0;
  const submit = async () => {
    const title = currentTitle.current;
    const fields = currentValues.current;
    if (submitting.current || composingTitle.current || !title.trim()) return;
    const first = missingRequired(defs, fields)[0];
    if (first) {
      setAsked(true);
      const control = document.getElementById(fieldId(first));
      (control?.matches("input,select,textarea,button,[tabindex]") ? control : control?.querySelector<HTMLElement>("input,select,textarea,button"))?.focus();
      return;
    }
    setAsked(false);
    submitting.current = true;
    setSending(true);
    try {
      const as = line && reads.settle(title), plain = line ? null : reading.of(title);
      const now: LineAdd | null = as ? as instanceof Promise ? await as : as : plain && { title: plain.title, ...(plain.due ? { due: plain.due } : {}), ...(plain.who ? { said: { who: plain.who.id, time: null } } : {}) };
      if (await onSubmit(now?.title ?? title, fields, now?.due, now?.said)) {
        reading.reset(); reads.clear();
        currentTitle.current = ""; currentValues.current = {};
        setText(""); setValues({});
        const input = ref.current;
        const focus = document.activeElement;
        if (input && (focus === document.body || input.parentElement?.contains(focus))) input.focus();
      }
    } finally {
      submitting.current = false;
      setSending(false);
    }
  };
  /** How many pasted lines are on their way. */
  const [lines, setLines] = useState(0);
  const paste = async (e: ClipboardEvent & { currentTarget: HTMLInputElement }) => {
    const el = e.currentTarget, text = e.clipboardData?.getData("text/plain") ?? "";
    // With something still to be filled in, the lines go into the title, where nothing is lost.
    if (submitting.current || composingTitle.current || missingRequired(defs, currentValues.current).length) return;
    const pasted = pastedTasks(`${el.value.slice(0, el.selectionStart ?? 0)}${text}${el.value.slice(el.selectionEnd ?? 0)}`, reading.of);
    if (!pasted) return;
    e.preventDefault();
    submitting.current = true;
    setLines(pasted.tasks.length);
    try {
      if (!await onLines(pasted, currentValues.current)) return;
      reading.reset(); reads.clear();
      updateTitle("");
      currentValues.current = {}; setValues({});
    } finally { submitting.current = false; setLines(0); }
  };
  const close = () => {
    if (submitting.current) return;
    const col = box.current?.closest(".col, .ln-cell");
    const inside = box.current?.contains(document.activeElement);
    const title = currentTitle.current, fields = currentValues.current;
    if (title.trim() || Object.values(fields).some((v) => !isEmptyValue(v))) left.set(column, { title, values: fields });
    onClose();
    // the keyboard goes back to where the next one starts, not to the top of the page
    if (col && inside) requestAnimationFrame(() => {
      if (document.activeElement === document.body) col.querySelector<HTMLElement>(".col-add, .ln-add")?.focus({ preventScroll: true });
    });
  };
  if (closer) closer.current = close;
  useEffect(() => () => { if (closer) closer.current = undefined; }, []);
  return (
    <div ref={box} class="quick mini-settle-sm" data-flip-key={`foot:${column}`}>
      <input ref={ref} class="inp" value={text} aria-label={`New task in ${column}`} placeholder="Task title" maxLength={200} readOnly={sending || lines > 0} aria-busy={sending || lines > 0}
        onPaste={(e) => void paste(e)}
        onInput={(e) => { if (!submitting.current) updateTitle(e.currentTarget.value); }}
        onCompositionStart={() => { composingTitle.current = true; setTitleComposing(true); }}
        onCompositionEnd={(e) => {
          composingTitle.current = false; setTitleComposing(false);
          if (!submitting.current) updateTitle(e.currentTarget.value);
        }}
        onKeyDown={(e) => {
          if (composingTitle.current || e.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) void submit(); }
          else if (e.key === "Escape") { e.stopPropagation(); close(); }
        }} />
      {line ? <>{reads.view}<WhoCouldBe text={text} people={people} box={ref} onText={updateTitle} /></> : <NewTaskWords text={text} read={read} reading={reading} day={day} people={people} meId={meId} box={ref} onText={updateTitle} />}
      {!sending && already?.(line ? reads.title : text, titleComposing)}
      {defs.map((d) => {
        const id = fieldId(d);
        return (
          <div class="quick-f" key={d.id}>
            <label id={`${id}-l`} for={id} class="lbl">{d.name} <span class="req" aria-label="required">*</span></label>
            <FieldControl def={d} value={values[d.id]} onChange={(v) => {
              if (submitting.current) return;
              draftVersion.current = Symbol();
              currentValues.current = { ...currentValues.current, [d.id]: v };
              setValues(currentValues.current);
            }} people={people} agents={agents} meId={meId} id={id} disabled={sending} />
          </div>
        );
      })}
      {lines > 0 && <p class="hint" role="status">Adding {lines} tasks…</p>}
      {asked && missing.length > 0 && <p class="hint" role="status">{`Fill in ${missing.map((m) => m.name).join(", ")} first.`}</p>}
      <div class="quick-actions">
        <Button kind="primary" size="sm" onClick={() => void submit()} disabled={!ready || sending || lines > 0 || titleComposing} label={missing.length ? `Fill in ${missing.map((m) => m.name).join(", ")} first` : undefined}>Add task</Button>
        <Button size="sm" kind="ghost" disabled={sending} onClick={close}>Close</Button>
      </div>
    </div>
  );
}

function Card({ week, task, completed, alsoOn = "", linked, from, quietDays, since, several, cardDefs, people, today, milestone, personal, selected, dragging, canWrite, onOpen, onMenu, onRun, onDragStart, onDragEnd, onKey }: {
  /** In the week (Labs) the column is a day, so the card says its status. */ week?: WeekCard;
  task: Task; completed: boolean; alsoOn?: string; linked: number; from: Origin | undefined; quietDays: number | undefined; since: string | undefined; several: Several; cardDefs: FieldDef[]; people: Person[]; today: string; milestone: string | null; personal: boolean; selected: boolean; dragging: boolean; canWrite: boolean;
  onOpen: (t: Task) => void; onMenu: (id: string, by: Element) => void; onRun: (t: Task) => void; onDragStart: (e: DragEvent, t: Task) => void; onDragEnd: () => void; onKey: (e: KeyboardEvent, t: Task) => void;
}) {
  const useful = useContext(HandsTo);
  const { look, off, color, rows } = useContext(LookNow), full = look.size === "detailed", tint = color(task);
  const due = completed || off("due") || (week && !week.due) ? null : dueInfo(task.due, today);
  const targetDate = !week && completed && isDay(task.due) && !off("due") ? task.due : null;
  const who = assigneeName(task);
  const quietOwner = off("person") || (personal && !task.assignee && !task.assigneeLabel);
  // Taken off the board, or only looking at it now: the task would wait for them unseen.
  const holder = assignedUserId(task), needsPerson = canWrite && !personal && !completed && !!holder && people.length > 0 && !people.some((p) => p.id === holder);
  const titleId = `t-title-${task.id}`;
  const gate: AgentGate = agentGate(task, personal);
  const highRisk = task.risk === "high";
  const labels = off("labels") ? [] : (blockedByServer(task) ? task.labels.filter((l) => l.trim().toLowerCase() !== "blocked") : task.labels).filter((l) => !(highRisk && l.trim().toLowerCase() === "high risk") && l.trim().toLowerCase() !== "decision");
  const hasLabels = labels.length > 0 || blockedByServer(task) || highRisk || isDecision(task);
  const hasFields = !full && !off("fields") && cardDefs.some((d) => !isEmptyValue(task.fields?.[d.id]));
  const steps = completed || full || off("steps") ? null : stepsIn(task);
  const comments = off("counts") ? 0 : task.commentCount, links = off("counts") ? 0 : linked, inMilestone = off("milestone") ? null : milestone;
  const followed = useContext(FollowBy).has(task.id), request = useContext(RequestBy).has(task.id), waits = useContext(WaitingHere).has(task.id);
  return (
    <li class={`task-wrap${dragging ? " dragging" : ""}${several.on ? " can-pick" : ""}`} data-picked={several.has(task.id) ? "" : undefined} data-picking={several.picking || several.selected.length > 0 ? "" : undefined} data-proposed={week?.proposed ? "" : undefined} data-flip-key={task.id}>
    <button type="button" class={`task${selected ? " sel" : ""}${since ? " lit" : ""}${dragging ? " dragging" : ""}`} data-task={task.id} data-color={tint ? "" : undefined} style={tint ? { "--card-hue": tint.hue } as Record<string, string> : undefined} draggable={canWrite}
      aria-keyshortcuts={!canWrite ? undefined : week ? "Alt+ArrowLeft Alt+ArrowRight" : `Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown${rows ? " Alt+Shift+ArrowUp Alt+Shift+ArrowDown" : ""}`}
      aria-pressed={several.picking ? several.has(task.id) : undefined}
      onClick={(e) => { if (!several.took(task, e)) onOpen(task); }} onDragStart={(e) => onDragStart(e, task)} onDragEnd={onDragEnd} onKeyDown={(e) => onKey(e, task)}>
      {!week && !off("cover") && <CardCover taskId={task.id} />}
      {tint && <span class="t-color" title={tint.words}><span class="sr-only">{tint.words}. </span></span>}
      <span class="t-title" id={titleId}>{task.title}</span>
      {/* The sender's own icon in the corner, which takes no line of the card; opening the task leads back there. */}
      {from && <span class="t-from" title={originWords(from)}>{mini.hostUrl ? <AppIcon src={appIconAt(mini.hostUrl, from.app)} size={14} fallback="link" /> : <Icon name="link" size={12} />}<span class="sr-only">. {originWords(from)}</span></span>}
      {/* Labels and card fields share one wrapping row, so a short card does not spend a line on each chip. */}
      {(hasLabels || hasFields) && <span class="t-chips">
        {hasLabels && <span class="t-labels">{isDecision(task) && <Pill kind={reviewOverdue(task, today) ? "warn" : "agent"} icon="check">Decision{reviewOverdue(task, today) ? " · review due" : ""}</Pill>}<BlockedPill task={task} /><RiskPills task={task} personal={personal} />{labels.map((l) => <LabelPill key={l} label={l} />)}</span>}
        {hasFields && <span class="t-cf">{cardDefs.map((d) => <CardField key={d.id} def={d} value={task.fields?.[d.id]} people={people} today={today} />)}</span>}
      </span>}
      {full && !off("notes") && <NotesStart task={task} />}
      {full && !off("steps") && <StepsBar task={task} />}
      {full && !off("fields") && <FieldRows task={task} defs={cardDefs} people={people} today={today} />}
      {inMilestone && !quietOwner && <MilestoneBadge title={inMilestone} />}
      {alsoOn && <span class="t-also"><Icon name="link" size={12} /> {alsoOn}</span>}
      <SinceLine words={since} />
      <QuietLine days={quietDays} comments={task.commentCount} />
      <HowLine taskId={task.id} />
      {/* On a personal board every task is yours, so an unassigned card names nobody instead of saying Unassigned on each line. */}
      {(week || !quietOwner || inMilestone || task.work || targetDate || due || steps || comments > 0 || links > 0 || waits) && <span class="t-meta">
        {week && <span class="wk-status" data-dot={week.dot}><i aria-hidden="true" />{week.status}</span>}
        {quietOwner && inMilestone && <MilestoneBadge title={inMilestone} />}
        {!quietOwner && <><AssigneeMark task={task} />
        {isBotTask(task) ? /^(a )?bot$/i.test(who) ? <span class="who">{who}</span>
          : <span class="who words" title={`Bot · ${who}`}><span>Bot</span> {who.split(/(\s+)/).map((w, i) => i % 2 ? w : <span key={i}>{i === 0 ? `· ${w}` : w}</span>)}</span>
          : /^\S{15}/.test(who) ? <span class="who" title={who}><span class="sr-only">Assigned to </span>{who}</span>
          : <span class="who words" title={who}>{who !== "Unassigned" && <span class="sr-only">Assigned to </span>}{who.split(/(\s+)/).map((w, i) => i % 2 ? w : <span key={i}>{w}</span>)}</span>}
          {needsPerson && <span class="t-work" title={`${who} can no longer work on this board`}><Pill kind="warn">Needs a new person</Pill></span>}</>}
        {task.work && <WorkPill work={task.work} />}
        {(targetDate || due || steps || comments > 0 || links > 0 || followed || request || waits) && <span class="t-when">
          {targetDate ? <time class="due" dateTime={targetDate} title={`Target date ${targetDate}`}>Target {shortDay(targetDate)}</time>
            : due && <span class={`due ${due.tone}`}>{due.label}</span>}
          {steps && <StepsBadge task={task} />}
          {comments > 0 && <span class="cc" title={`${task.commentCount} ${task.commentCount === 1 ? "comment" : "comments"}`}><Icon name="chat" size={12} /> {task.commentCount}<span class="sr-only"> {task.commentCount === 1 ? "comment" : "comments"}</span></span>}
          <NewMark taskId={task.id} />
          <LinkedCount count={links} />
          <RequestMark taskId={task.id} />
          <FollowMark taskId={task.id} />
          <WaitingMark taskId={task.id} />
        </span>}
      </span>}
      <CardFaces taskId={task.id} />
      {!week && !off("cover") && <CardCoverWords taskId={task.id} />}
    </button>
    <PickBox several={several} task={task} />
    {isBotTask(task) && <BotRun taskId={task.id} />}
    {quietDays !== undefined && <AskQuiet task={task} />}
    {week ? week.canMove && <button type="button" class="t-run" aria-haspopup="menu" aria-expanded={week.menuOpen} aria-label={`Move ${task.title} to another day`} title="Move to another day" onClick={week.onMenu}>
      <Icon name="cal" size={13} />
    </button> : useful(task) && <button type="button" class="t-run" aria-label={gate === "open" ? (!personal && assignedUserId(task) ? "Plan with Agent" : "Run with Agent") : "Approval needed before running with Agent"} aria-describedby={titleId}
      title={gate === "open" ? (!personal && assignedUserId(task) ? "Plan with Agent" : "Run with Agent") : gate === "pending" ? "Approval pending" : "Needs approval before an agent runs it"} onClick={() => onRun(task)}>
      <Icon name={gate === "open" ? "agent" : "shield"} size={14} />
    </button>}
    {canWrite && !week && <CardMenuButton task={task} onOpen={onMenu} />}
    <RenameBox task={task} />
    </li>
  );
}
