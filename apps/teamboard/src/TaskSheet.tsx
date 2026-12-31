import { bare, boardDoneColumn, reviewMoveReason } from "./core";
import { Fragment, type ComponentChildren } from "preact";
import { MAKE_APP_LABEL, mergeText, mini, type CollabRoom } from "@mini/sdk";
import { viewClient } from "./api";
import { pickName } from "./boardPeople";
import { botLabel, loadBotPictures, loadBots, myBotAddress } from "./bots";
import { applyDecisionTemplate, hasTemplate, isDecision, parseReviewDate, reviewOverdue, withDecisionLabel } from "./decisions";
import type { BotInfo } from "./bots";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatShortcut, AskLeave, Avatar, Banner, BotAvatar, Button, Dialog, Disclosure, EmptyPanel, ErrorNote, Icon, IconButton, Listbox, MenuItem, MenuSep, Pill, Popover, Sheet, Skeleton, TextArea, WentTo, ago, modKey, modPressed, useBringUp, useMakeApp, useWentTo, ADD_TO_PROJECT, addToProject, useCanAddToProject, useProjectHere } from "@mini/kit";
import { botLookOf, userAddress } from "@mini/types";
import { assignedUserId, assigneeFromValue, assigneeInValue, assigneeKind, assigneeName, assigneeValue, canForce, explain, fieldsPatch, memberLabel, parseLabels, unofferedBotLabel, visibleFields, workLabel, workTone } from "./core";
import type { AssigneeIn, BlockedBy, BoardData, BotMember, Comment, FieldValue, FieldValues, Milestone, Risk, Task } from "./core";
import type { BoardApi, TaskDeletionReview, TaskPatch } from "./portal";
import { CommentText, NoteLinks } from "./LinkedText";
import { AssigneeMark, BlockedPill, RiskPills, focusOnMount } from "./parts";
import { blockedByServer } from "./triage";
import { FieldControl, FieldReadout } from "./fields";
import { BlockedMoveDialog, DependencyPicker } from "./Blocked";
import { FinishedNote, WaitingOnThis, holderSays } from "./TaskWaits";
import { ReadyNote } from "./ReadyNote";
import { ApprovalWait } from "./Remind";
import { DecisionRecordPanel, WorkDecisionsPanel } from "./DecisionPanel";
import { ReviewedTaskEdits } from "./ReviewedTaskEdits";
import { type KeptTyped, type Typed, type TypedStore, useTypedWords } from "./typedWords";
import { timeOf } from "./OfflineNotes";
import { ClashNote, clashOf, type Clash } from "./ClashNote";
import { ReviewCoverage } from "./ReviewCoverage";
import { coveragePending } from "./coveragePending";
import { onTaskChanges } from "./taskRefresh";
import { StepsList, StepsStart, useSteps } from "./StepsList";
import { NOTES_MAX, keepBreaks, onlySteps, stepsOf } from "./steps";
import { CommentWriters, NotesTaken, TaskPeople, useSayWriting } from "./presence";
import { onThisBoard, openRecipesFor, useRecipesHere } from "./recipeThis";
import { taskSeed } from "./makeAppFrom";
import { makeAppThis } from "./makeAppThis";
import { TaskProposals } from "./TaskProposals";
import { usePlanTime } from "./PlanTime";
import { planTask } from "./taskTime";
import { FromNotes } from "./FromNotes";
import { useFocusTask } from "./FocusOnTask";
import { DateOrNone } from "./DateOrNone";
import { ABOUT, inSight, notesRows, partsOf, placeParts, stepsLead, type AboutId, type PartId } from "./taskLayout";
import "./taskSheet.css";
import { MeetingDue } from "./MeetingDue";
import { NO_TIMES, type MeetingTimes } from "./meetingTimes";
import { proposalPending } from "./proposalPending";
import { addLabel, labelChoices } from "./labelPick";
import { projectRowId } from "./inProject";
import { shownTask } from "./openTasks";
import { useHandOver } from "./HandOver";
import { useAway } from "./useAway";
import { AwayInstead } from "./AwayInstead";
import { useLookOver } from "./LookOver";
import { askerIn } from "@mini/briefs/handover";
import { useHowGoing } from "./AskProgress";
import { ApprovalSaid, useApprovalWords } from "./ApprovalWords";
import { useInboxSeen } from "./inboxSeen";
import { NewBelow, NewLine, useNewLine, type NewComments } from "./NewComments";
import { ViaPill } from "./ViaPill";
import { onlyHere, type SayOp, waitingComment } from "./offlineBoard";
import { TalkSince, WaitingTalk, joined, type TaskTalk } from "./TaskTalk";
import { COMMENT_BOX, MentionBox, TOLD_LINE, ToldLine } from "./MentionBox";
import { EMPTY, addMention, bodyOf, replyTells, type Draft } from "./mentionPick";
import { taskBack, taskFocus, taskShare } from "./sendTo";
import { dueChoices } from "./cardDays";
import { UNDO_DELETE_MS } from "./undo";
import { RISKS, agentGate, approvalError, approverName, blockedGate, dayLabel, milestoneOption, milestoneProgress, orderMilestones } from "./plan";

import { WHY_MAX } from "./forms";
import type { DeletedTask, PersonalHeld } from "./personal";

const NEW_AGENT = "agent:+new";

/** A title is one line of text: a pasted line break becomes a space. */
const oneLine = (value: string): string => value.replace(/\s*[\r\n]+\s*/g, " ");

export type OpenTaskDraft = { comment?: string; notes?: string; /** The name and the details with words of the person's own, a line each. */ other?: string };
export type ReadOpenTaskDraft = { api: BoardApi; boardId: string; taskId: string; read: () => OpenTaskDraft | undefined };

/** Said of a comment written offline, for as long as it waits. */
const WAITS = "Not sent yet. It goes out when you are online.";

/** Whether these notes have the edit that made `mine` out of `base`: without it they are something else, and with it again they are the same. */
function holdsEdit(base: string, mine: string, now: string, stored: (notes: string) => string): boolean {
  const without = mergeText(mine, base, now), again = without === null ? null : mergeText(base, mine, without);
  return again !== null && stored(again) === stored(now);
}

export function TaskSheet({ talk = null, presenceRoom = null, reads, cover = null, following = null, onHeard, linked = null, asked, asksKnown = false, askerHears = false, origin = null, elsewhere = null, linkedWork = null, meetings = NO_TIMES, onLink, deleteNote = "", task, data, meId, api, today, agents, milestones = [], canApprove = false, onClose: leave, typed, onSaved, onStepSaved, onMoveTo, onMoved, onReviewCompletion, onCommented, onDeleted, onRunWithAgent, onBotAssigned, onStartWork, heldReport, onPostReport, onDeclineWork, onOpenTask, beside, onDuplicate, onCopyTo, comesRound, blockFollowing, closeSheet, openTaskDraft, confirmedBlockerColumns }: {
  presenceRoom?: CollabRoom<unknown, unknown> | null;
  /** Which comments are new to this person (NewComments.tsx). */
  reads?: NewComments | undefined;
  /** Its cover, with the way to change it (CoverPicker.tsx). */
  cover?: ComponentChildren;
  /** Follow, and who does (useFollows.tsx). */
  following?: ComponentChildren;
  /** The task's comments as this sheet read them, so that the board need not (AskProgress.tsx). */
  onHeard?: ((taskId: string, rows: readonly Comment[]) => void) | undefined;
  /** One surface (labs): a question about this card's versions that waits for an answer, so it stands first. */
  linked?: ComponentChildren;
  /** What made this task, with the way back (AddArrived.tsx). */
  /** The request form it was asked for with, by name. */
  asked?: string | undefined;
  /** The board's list of requests was read. Until then the task's own notes say whether it is one. */
  asksKnown?: boolean | undefined;
  /** Whoever made this request can be told of it. */
  askerHears?: boolean | undefined;
  origin?: ComponentChildren;
  /** One surface (labs): where else this card lives, with its open buttons and "Make a separate copy". */
  elsewhere?: ComponentChildren;
  /** What was added to this task from other apps (WorkLinks.tsx). */
  linkedWork?: ComponentChildren;
  /** "Link something…" (LinkFind.tsx): asks what to add to this task from other apps. */
  onLink?: (() => void) | undefined;
  /** When the meetings among its linked work are. */
  meetings?: MeetingTimes;
  /** One surface (labs): what the delete dialog adds for a linked card (the other places keep it), or "". */
  deleteNote?: string;
  task: Task; data: BoardData; meId: string; api: BoardApi; today: string; agents: string[];
  /** The board's milestones, for the picker. */
  milestones?: Milestone[];
  /** Whether to offer "Approve for Agent" on a high risk task (admins, managers, approvers). The portal still decides. */
  canApprove?: boolean;
  /** Comments without a connection, on a team's board. */
  talk?: TaskTalk | null;
  /** Where words typed here wait until they are saved (typedWords.ts). */ typed?: TypedStore | undefined;
  onClose: () => void; onSaved: (t: Task) => void; onCommented: (id: string) => void;
  /** `was` is the task with its comments, when this board can put it back. */
  /** `no`: it was a teammate's request, turned down with this reason or none. */
  onDeleted: (id: string, was?: DeletedTask, no?: string) => void;
  /** This person saved another status here: the task as it is now, and the column it left. */
  onMoved?: (from: string, t: Task) => void;
  onReviewCompletion?: (column: string) => void;
  /** One change to the task's steps was saved by itself; the sheet stays open. */
  onStepSaved?: (t: Task) => void;
  /** "Move to Done" once every step is done: the board's own move, with its review, its checks and its undo. */
  onMoveTo?: (column: string) => void;
  /** "Run with Agent": hands the task as it is saved to the Agent. */
  onRunWithAgent?: (t: Task) => void;
  /** A personal board: start a bot's task that waits for its owner (an app or an agent wrote it). */
  onStartWork?: (t: Task) => void;
  /** A personal board's report waiting for the owner's yes: read, posted as shown (perhaps edited), or turned down. */
  heldReport?: (t: Task) => Promise<PersonalHeld | undefined>;
  onPostReport?: (t: Task, text: string, reviewed: PersonalHeld) => void;
  onDeclineWork?: (t: Task, reviewed?: PersonalHeld) => void;
  /** A task was given to a bot: on a personal board, this device's queue runs it. */
  onBotAssigned?: (t: Task) => void;
  /** Opens another task of this board in the sheet (a blocker). */
  onOpenTask?: (id: string) => void;
  /** The tasks before and after this one as the board shows them, and whether this one was opened by such a step. */
  beside?: { prev: string | undefined; next: string | undefined; stepped: 1 | -1 | 0; go: (id: string, by: 1 | -1) => void } | undefined;
  /** Makes a copy of the task as it is saved, and opens it. */
  onDuplicate?: (t: Task) => void;
  /** Asks which other board gets a copy of the task as it is saved. Not there when there is none to copy to. */
  onCopyTo?: ((t: Task) => void) | undefined;
  /** Tasks that come round (Labs): how often this one does, in words, and the box to set it. */
  comesRound?: { words: string; onOpen: () => void } | undefined;
  /** Passive teammate following may change the task only when no draft or active operation would be lost. */
  blockFollowing?: { current: (() => boolean) | null };
  /** Close from outside the sheet, as its own Close does: a draft is asked about first. */
  closeSheet?: { current: (() => void) | null };
  openTaskDraft?: { current?: ReadOpenTaskDraft };
  confirmedBlockerColumns?: BoardData["board"]["columns"];
}) {
  // what the portal last said, for the patch and its conflict check
  const base = useRef(task);
  const baseTask = base.current;
  const writing = useSayWriting(presenceRoom, task.id);
  useEffect(() => () => presenceRoom?.setPresence({editing:null}), [presenceRoom]);
  const { account, org, workspace, project } = mini.context ?? {};
  const sheet = useMemo(() => ({ open: true }), [account, workspace, task.id, task.projectId]);
  useLayoutEffect(() => { sheet.open = true; return () => { sheet.open = false; }; }, [sheet]);
  // Closed by the person: what was typed is saved, or let go.
  const letGoOfWords = useRef(() => {});
  const onClose = () => { letGoOfWords.current(); leave(); };
  const retire = () => { if (!sheet.open) return; sheet.open = false; onClose(); };
  const coverageReceipt = useMemo(() => {
    if (!account || !workspace || !task.projectId || !meId || !mini.kv) return null;
    return coveragePending(mini.kv, { account, workspace, project:task.projectId, sender:meId, task:task.id });
  }, [account, workspace, task.projectId, meId, task.id]);
  const mergeReceipt = useMemo(() => {
    if (!account || !workspace || !task.projectId || !meId || !mini.kv) return null;
    return proposalPending(mini.kv, {account, workspace, project:task.projectId, actor:meId, task:task.id});
  }, [account, workspace, task.projectId, meId, task.id]);
  const canEdit = data.can.write;
  const canDelete = canEdit && (task.createdBy.id === meId || data.can.delete);
  const [title, paintTitle] = useState(task.title);
  const titleReview = useRef({ sheet, value: task.title });
  const titleBase = titleReview.current.value;
  const [notes, paintNotes] = useState(task.notes);
  const notesReview = useRef(notes);
  const notesBase = notesReview.current;
  const currentText = useRef({ title, notes });
  const setTitle = (value: string) => { currentText.current.title = value; paintTitle(value); };
  const setNotes = (value: string | ((previous: string) => string)) => {
    const next = typeof value === "string" ? value : value(currentText.current.notes);
    currentText.current.notes = next; paintNotes(next);
  };
  const [column, paintColumn] = useState(task.column);
  const currentColumn = useRef(column);
  const columnReview = useRef(column);
  const columnBase = columnReview.current;
  const setColumn = (value: string) => { currentColumn.current = value; paintColumn(value); };
  const [workflowRevision] = useState(data.board.reviewWorkflow?.revision);
  const completionAuthority = task.projectId && data.board.reviewWorkflow?.requireExactReview ? "pending" : undefined;
  const moveReason = reviewMoveReason(data.board, task.column, column, meId, completionAuthority);
  const [assignee, paintAssignee] = useState(assigneeValue(task));
  const currentAssignee = useRef(assignee);
  const setAssignee = (value: string) => { currentAssignee.current = value; paintAssignee(value); };
  type TaskTextField = "title" | "notes" | "labels";
  const composingTaskText = useRef(new Set<TaskTextField>());
  const [unfinishedTaskText, setUnfinishedTaskText] = useState(false);
  const startTaskComposition = (field: TaskTextField) => editDraft(() => {
    composingTaskText.current.add(field);
    setUnfinishedTaskText(true);
  });
  const finishTaskComposition = (field: TaskTextField, value: string) => {
    if (!composingTaskText.current.delete(field)) return;
    setUnfinishedTaskText(composingTaskText.current.size > 0);
    editDraft(() => {
      if (field === "title") setTitle(value);
      else if (field === "notes") setNotes(value);
      else setLabels(value);
    });
  };
  const draftReviewed = (stepsAside = false) => composingTaskText.current.size === 0 && currentText.current.title === title &&
    (currentText.current.notes === notes || (stepsAside && currentText.current.notes === notesReview.current)) && currentAssignee.current === assignee && currentDue.current === due &&
    currentLabels.current === labels && currentMilestone.current === milestoneId && currentColumn.current === column &&
    currentValues.current === values;
  const [bots, setBots] = useState<BotInfo[]>([]);
  const [pictures, setPictures] = useState<Record<string, string>>({});
  const [botReadAttempt, setBotReadAttempt] = useState(0);
  const botRead = useMemo(() => ({ api, sheet, attempt: botReadAttempt }), [api, sheet, botReadAttempt]);
  const [botDirectory, setBotDirectory] = useState<{ read: typeof botRead; members?: BotMember[]; error?: string }>();
  const directory = botDirectory?.read === botRead ? botDirectory : undefined;
  const members = directory?.members ?? [];
  // a personal board's report that waits for my yes, as it will be posted (I may edit it)
  const [heldText, setHeldText] = useState<string | undefined>(undefined);
  const [heldReview, setHeldReview] = useState<PersonalHeld>();
  const [heldReadError, setHeldReadError] = useState(false);
  const [heldReadAttempt, setHeldReadAttempt] = useState(0);
  const canRetryHeld = useRef(false);
  const retryHeld = () => {
    if (!sheet.open || !canRetryHeld.current) return;
    canRetryHeld.current = false;
    setHeldReadError(false);
    setHeldReadAttempt(n => n + 1);
  };
  const heldInput = useRef<HTMLTextAreaElement>(null);
  const composingHeld = useRef(false);
  const heldReportEdited = () => {
    const input = heldInput.current;
    return !!heldReview && !!input && (composingHeld.current || input.value !== heldReview.text);
  };
  useEffect(() => {
    let live = true;
    composingHeld.current = false;
    setHeldText(undefined);
    setHeldReview(undefined);
    setHeldReadError(false);
    canRetryHeld.current = false;
    const failed = () => {
      if (!live || !sheet.open) return;
      canRetryHeld.current = true;
      setHeldReadError(true);
    };
    if (heldReport && task.work?.state === "waiting_owner" && task.work.wait === "result") void heldReport(task).then((h) => {
      if (!live || !sheet.open) return;
      if (!h) { failed(); return; }
      setHeldReview(h); setHeldText(h.text);
    }).catch(failed);
    return () => { live = false; };
  }, [sheet, task.id, task.work?.state, task.work?.wait, heldReadAttempt]);
  const [agentName, setAgentName] = useState("");
  const [due, paintDue] = useState(task.due ?? "");
  const currentDue = useRef(due);
  const dueReview = useRef(due);
  const dueBase = dueReview.current;
  const setDue = (value: string) => { currentDue.current = value; paintDue(value); };
  const [labels, paintLabels] = useState(task.labels.join(", "));
  const currentLabels = useRef(labels);
  const setLabels = (value: string) => { currentLabels.current = value; paintLabels(value); };
  const [milestoneId, paintMilestoneId] = useState(task.milestoneId ?? "");
  const currentMilestone = useRef(milestoneId);
  const setMilestoneId = (value: string) => { currentMilestone.current = value; paintMilestoneId(value); };
  const [risk, setRisk] = useState<Risk | "">(task.risk ?? "");
  const [held, setHeld] = useState<BlockedBy[] | null>(null);
  const [forceRefused, setForceRefused] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const decisionInFlight = useRef(false);
  const approvalScope = useMemo(() => ({ unconfirmed: false }), [sheet]);
  const [unconfirmedApproval, setUnconfirmedApproval] = useState<typeof approvalScope>();
  const decisionBlocked = deciding || unconfirmedApproval === approvalScope;
  const [approvalReceipt, setApprovalReceipt] = useState<{
    scope: typeof approvalScope; status: "pending" | "approved" | "rejected"; updatedAt: number;
  }>();
  const currentApprovalReceipt = approvalReceipt?.scope === approvalScope &&
    approvalReceipt.updatedAt === task.updatedAt && approvalReceipt.status === task.approvalStatus ? approvalReceipt : undefined;
  const defs = data.board.fields ?? [];
  const shownFields = visibleFields(defs);
  const [values, paintValues] = useState<FieldValues>({ ...(task.fields ?? {}) });
  const currentValues = useRef(values);
  const setFieldValue = (id: string, value: FieldValue) => {
    if (currentValues.current[id] === value) return;
    currentValues.current = { ...currentValues.current, [id]: value };
    paintValues(currentValues.current);
  };
  const [saving, setSaving] = useState(false);
  const savingTask = useRef(false);
  // A changed step resets an approval, so on an approved task it waits for Save like any other edit.
  const stepHold = !data.board.personal && task.risk === "high" && task.approvalStatus === "approved"
    ? "An agent run is approved for this task as it is. Changed steps are saved with Save, and then need a new approval." : null;
  const steps = useSteps({
    api, task, canEdit, hold: stepHold, notes: () => currentText.current.notes, base: () => notesReview.current,
    put: (next, was) => { notesReview.current = was; setNotes(next); paintSteps((n) => n + 1); },
    ready: () => sheet.open && !savingTask.current && !currentDiscard.current && !reviewDraft && !showProposals && !composingTaskText.current.has("notes"),
    onSaved: (t) => (onStepSaved ?? onSaved)(t),
  });
  const [, paintSteps] = useState(0);
  useLayoutEffect(() => {
    if (!data.board.personal || !sheet.open || savingTask.current) return;
    // The person's own task changes elsewhere too: ticked done on the Dashboard, moved in Schedule, or its notes written by a bot.
    // What is untouched here follows; an edit under way stays.
    if (!composingTaskText.current.has("title") && currentText.current.title === titleReview.current.value && task.title !== titleReview.current.value) { titleReview.current.value = task.title; setTitle(task.title); }
    if (!steps.ahead(task) && !composingTaskText.current.has("notes") &&
        currentText.current.notes === notesReview.current && task.notes !== notesReview.current) { notesReview.current = task.notes; setNotes(task.notes); }
    if (currentColumn.current === columnReview.current && task.column !== columnReview.current) { columnReview.current = task.column; setColumn(task.column); }
    const newDue = task.due ?? "";
    if (currentDue.current === dueReview.current && newDue !== dueReview.current) { dueReview.current = newDue; setDue(newDue); }
  }, [task]);
  useLayoutEffect(() => {
    const review = titleReview.current;
    if (data.board.personal || review.sheet !== sheet || !sheet.open || savingTask.current) return;
    if (task.id !== baseTask.id || task.boardId !== baseTask.boardId ||
        task.workspaceId !== baseTask.workspaceId || task.projectId !== baseTask.projectId) return;
    // Follow untouched values only; a local edit keeps the last value shown as its conflict base.
    if (!composingTaskText.current.has("title") && currentText.current.title === review.value && task.title !== review.value) {
      review.value = task.title;
      setTitle(task.title);
    }
    if (!steps.ahead(task) && !composingTaskText.current.has("notes") && currentText.current.notes === notesReview.current && task.notes !== notesReview.current) {
      notesReview.current = task.notes;
      setNotes(task.notes);
    }
    const incomingDue = task.due ?? "";
    if (currentDue.current === dueReview.current && incomingDue !== dueReview.current) {
      dueReview.current = incomingDue;
      setDue(incomingDue);
    }
    if (currentColumn.current === columnReview.current && task.column !== columnReview.current) {
      columnReview.current = task.column;
      setColumn(task.column);
    }
  }, [sheet, task, title, notes, due, column, unfinishedTaskText, saving, data.board.personal]);
  // The rest of the task follows the same way, on every board: who has it, labels, milestone, risk and each custom field on its own.
  useLayoutEffect(() => {
    const was = base.current, now: Partial<Task> = {};
    if (!sheet.open || savingTask.current || task.id !== was.id || task.boardId !== was.boardId) return;
    /** What the sheet holds is what the task was, or what it is now anyway: nothing of the person's is lost. */
    const follows = (mine: string, had: string, has: string) => had !== has && (mine === had || mine === has);
    if (follows(currentAssignee.current, assigneeValue(was), assigneeValue(task))) {
      now.assignee = task.assignee; now.assigneeLabel = task.assigneeLabel; setAssignee(assigneeValue(task));
    }
    if (!composingTaskText.current.has("labels") && follows(parseLabels(currentLabels.current).join("\u0000"), was.labels.join("\u0000"), task.labels.join("\u0000"))) {
      now.labels = task.labels; setLabels(task.labels.join(", "));
    }
    if (follows(currentMilestone.current, was.milestoneId ?? "", task.milestoneId ?? "")) { now.milestoneId = task.milestoneId ?? null; setMilestoneId(task.milestoneId ?? ""); }
    if (follows(risk, was.risk ?? "", task.risk ?? "")) { now.risk = task.risk; setRisk(task.risk ?? ""); }
    const said = (v: FieldValue | undefined) => JSON.stringify(v ?? null), had = was.fields ?? {}, has = task.fields ?? {};
    const other = [...new Set([...Object.keys(had), ...Object.keys(has)])].filter((id) => follows(said(currentValues.current[id]), said(had[id]), said(has[id])));
    if (other.length) {
      const take = (from: FieldValues) => { const to = { ...from }; for (const id of other) { const v = has[id]; if (v === undefined) delete to[id]; else to[id] = v; } return to; };
      now.fields = take(had);
      currentValues.current = take(currentValues.current); paintValues(currentValues.current);
    }
    if (Object.keys(now).length) { base.current = { ...was, ...now }; paintSteps((n) => n + 1); }
  }, [sheet, task, assignee, labels, milestoneId, risk, values, unfinishedTaskText, saving]);
  const editDraft = (change: () => void) => { if (sheet.open && canEdit && !savingTask.current) change(); };
  const [error, setError] = useState<string | null>(null);
  // A teammate took away the status or the detail that is being changed here: it has no place to be saved, and the rest still has.
  const hadBoard = useRef(data.board);
  useLayoutEffect(() => {
    const was = hadBoard.current, now = data.board;
    if (was === now || !sheet.open || savingTask.current || was.id !== now.id) return;
    hadBoard.current = now;
    const lost: string[] = [], picked = currentColumn.current;
    if (picked !== task.column && !now.columns.some((c) => c.id === picked)) {
      columnReview.current = task.column; setColumn(task.column);
      const name = was.columns.find((c) => c.id === picked)?.name;
      lost.push(name ? `“${name}” is no longer a status on this board. Pick another one if you still want to move the task.` : "The status you picked is no longer on this board.");
    }
    for (const d of visibleFields(was.fields ?? [])) {
      if ((now.fields ?? []).some((f) => f.id === d.id) || !Object.keys(fieldsPatch([d], base.current.fields, currentValues.current)).length) continue;
      const words = currentValues.current[d.id];
      lost.push(`“${d.name}” is no longer on this board, so it can’t be saved.${typeof words === "string" && words.trim() && (d.type === "text" || d.type === "longtext" || d.type === "url") ? ` What you wrote there: ${words}` : ""}`);
    }
    if (lost.length) setError(lost.join(" "));
  }, [data.board, task.column]);
  const [deletion, setDeletion] = useState<{
    scope: string; generation: number; phase: "loading" | "ready" | "sending" | "expired" | "unknown"; review?: TaskDeletionReview;
  }>();
  const deleteContextProject = mini.context?.project;
  const deleteScope = JSON.stringify([account, workspace, deleteContextProject, meId, data.board.id, task.id, task.projectId, canDelete]);
  const deleteScopeRef = useRef(deleteScope);
  deleteScopeRef.current = deleteScope;
  const deleteRequest = useRef(0);
  const sendingDelete = useRef(false);
  // A teammate's request is turned down rather than deleted: the same step, and they are told why.
  const refusing = !!asked && task.createdBy.id !== meId, [why, setWhy] = useState("");
  const deletionHere = deletion?.scope === deleteScope ? deletion : undefined;
  const currentDeletion = (generation: number) => sheet.open && deleteRequest.current === generation && deleteScopeRef.current === deleteScope &&
    mini.context?.account === account && mini.context?.workspace === workspace && mini.context?.project === deleteContextProject;
  // As it is drawn, not a frame later: a late reset would close the question for a Delete pressed as soon as the sheet shows.
  useLayoutEffect(() => {
    setDeletion(undefined);
    return () => { deleteRequest.current++; sendingDelete.current = false; };
  }, [deleteScope, api]);
  const [discard, renderDiscard] = useState<{ then: () => void }>();
  const currentDiscard = useRef<typeof discard>();
  const decisionDraftDirty = useRef(false);
  const setDiscard = (review?: typeof discard) => { currentDiscard.current = review; renderDiscard(review); };
  const [showProposals, setShowProposals] = useState(false);
  const recipesHere = useRecipesHere();
  const makeApp = useMakeApp(); // Labs
  const [sheetMenu, setSheetMenu] = useState<{ x: number; y: number } | null>(null);
  /** What a teammate changed first, when a save was refused for it; and what the board has now for each part this person chose to save theirs over. */
  const [clash, setClash] = useState<Clash | null>(null);
  const seen = useRef<Partial<Task>>({});
  const [reviewDraft, setReviewDraft] = useState<Pick<TaskPatch, "title" | "notes">>();
  useEffect(() => { if (!canEdit) setReviewDraft(undefined); }, [canEdit]);
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [commentLoadError, setCommentLoadError] = useState<string | null>(null);
  const [postError, setPostError] = useState<string | null>(null);
  const [commentRefresh, setCommentRefresh] = useState(0);
  // Only the ordinary, successful read for this exact mounted board can describe a reply parent.
  const board = data.board;
  const sharedCommentsHere = !board.personal && canEdit && !!account && !!org && !!workspace && !!meId &&
    !!task.id && !!board.id && task.boardId === board.id && board.orgId === bare(org) &&
    task.workspaceId === bare(workspace) && board.workspaceId === task.workspaceId &&
    task.projectId === (bare(project) || null) && board.projectId === task.projectId;
  const commentScope = useMemo(() => ({ api, account, org, workspace, project, taskId: task.id, exact: sharedCommentsHere }),
    [api, account, org, workspace, project, meId, board.id, task.id, task.commentCount, commentRefresh, sharedCommentsHere]);
  const currentCommentScope = useRef(commentScope);
  currentCommentScope.current = commentScope;
  const [commentReceipt, setCommentReceipt] = useState<{ scope: typeof commentScope; rows: Comment[] }>();
  const [commentListStatus, setCommentListStatus] = useState<{ scope: typeof commentScope; phase: "checking" | "empty" }>();
  const commentListPhase = commentListStatus?.scope === commentScope ? commentListStatus.phase : undefined;
  const [replyTo, renderReplyTo] = useState<string | null>(null);
  // What the box shows, with who its mentions stand for (mentionPick.ts); `quiet`: the person being answered is not told.
  const [commentWords, renderWords] = useState<Draft>(EMPTY);
  const text = commentWords.text;
  const [quietReply, renderQuiet] = useState(false);
  const commentDraft = useRef<Draft & { parent: string | null; quiet: boolean }>({ ...EMPTY, parent: null, quiet: false });
  const setWords = (words: Draft) => { Object.assign(commentDraft.current, words); renderWords(words); };
  const setQuietReply = (quiet: boolean) => { commentDraft.current.quiet = quiet; renderQuiet(quiet); };
  const setReplyTo = (value: string | null) => {
    if (commentDraft.current.parent !== value) setQuietReply(false);
    commentDraft.current.parent = value; renderReplyTo(value);
  };
  const [posting, setPosting] = useState(false);
  const [postSaid, setPostSaid] = useState("");
  const postingComment = useRef(false);
  useLayoutEffect(() => {
    if (!openTaskDraft || data.board.personal) return;
    const read: ReadOpenTaskDraft = {
      api, boardId: task.boardId, taskId: task.id,
      read: () => {
        if (!sheet.open) return undefined;
        const comment = commentDraft.current.text || handWords.current();
        const notes = currentText.current.notes;
        const unsentComment = !postingComment.current && comment.trim() ? comment : undefined;
        const unsavedNotes = canEdit && !savingTask.current && !reviewDraft && !showProposals &&
          !composingTaskText.current.has("notes") && notes.trim() && notes.trimEnd() !== notesReview.current.trimEnd() ? notes : undefined;
        const title = currentText.current.title.trim(), was = base.current.fields ?? {}, has = currentValues.current;
        const other = !canEdit || savingTask.current ? "" : [
          ...(title && title !== titleReview.current.value ? [title] : []),
          ...visibleFields(data.board.fields ?? []).flatMap((d) => { const v = has[d.id]; return (d.type === "text" || d.type === "longtext" || d.type === "url") && typeof v === "string" && v.trim() && v !== was[d.id] ? [`${d.name}: ${v}`] : []; }),
        ].join("\n");
        return unsentComment || unsavedNotes || other ? { comment: unsentComment, notes: unsavedNotes, ...(other ? { other } : {}) } : undefined;
      },
    };
    openTaskDraft.current = read;
    return () => { if (openTaskDraft.current === read) openTaskDraft.current = undefined; };
  }, [openTaskDraft, api, sheet, task.boardId, task.id, data.board.personal, data.board.fields, canEdit, reviewDraft, showProposals]);
  const handWords = useRef((): string => "");
  const composingComment = useRef(false);
  const [unfinishedComment, setUnfinishedComment] = useState(false);
  const composeComment = (next: boolean) => { composingComment.current = next; setUnfinishedComment(next); };
  const commentWrites = useRef(0);
  const reactionPending = useMemo(() => new Set<string>(), [sheet]);
  const reactionsUnverified = useMemo(() => new Set<string>(), [sheet]);
  const [, paintReactions] = useState(0);
  const reactionKey = (id: string, emoji: string) => JSON.stringify([id, emoji]);
  const reactionLocked = (id: string, emoji: string) => {
    const key = reactionKey(id, emoji);
    return reactionPending.has(key) || reactionsUnverified.has(key);
  };
  const listEnd = useRef<HTMLDivElement>(null);
  const stopCommentReveal = useRef<() => void>();
  useLayoutEffect(() => () => stopCommentReveal.current?.(), [sheet]);

  useEffect(() => {
    let live = true;
    // An organisation board offers the bots registered to take work (the portal's list); a personal board, this device's.
    if (!data.board.personal) return;
    void loadBots().then((list) => {
      if (!live) return;
      setBots(list);
      // The list shows from the seeds first; the pictures arrive after it and a failed read leaves the face as it is.
      void loadBotPictures(list).then((p) => { if (live) setPictures(p); }).catch(() => {});
    }).catch(() => {});
    return () => { live = false; };
  }, [data.board.personal]);
  useEffect(() => {
    if (data.board.personal || !sheet.open) return;
    let live = true;
    void botRead.api.botMembers().then(
      members => { if (live && botRead.sheet.open) setBotDirectory({ read: botRead, members }); },
      error => { if (live && botRead.sheet.open) setBotDirectory({ read: botRead, error: explain(error) || "Team bot directory unavailable." }); },
    );
    return () => { live = false; };
  }, [botRead, data.board.personal, sheet, talk?.offline]);

  // one of my bots on this device, chosen in the picker of a personal board (named after it there)
  const chosenBot = data.board.personal ? bots.find((b) => myBotAddress(meId, b) === assignee) ?? null : null;

  const talkNow = useRef(talk);
  talkNow.current = talk;
  const says = talk?.says.filter((s) => s.task === task.id) ?? [];
  /** When the comments shown were read, where that was before the connection went. */
  const [commentsSince, setCommentsSince] = useState<number | null>(null);
  /** With the ones that wait here: what was asked or handed over without a connection counts as said. */
  const heard = useMemo(() => (comments && says.length ? [...comments, ...says.map((s) => waitingComment(s, { id: meId, name: data.people.find((p) => p.id === meId)?.name ?? "You" }))] : comments), [comments, talk?.says, task.id, meId, data.people]);
  useEffect(() => {
    let live = true;
    let latest = 0;
    const refresh = async () => {
      const request = ++latest;
      const confirmed = commentWrites.current;
      const scope = currentCommentScope.current;
      setCommentListStatus({ scope, phase: "checking" });
      setCommentReceipt(undefined);
      const no = (e: unknown) => ({ error:explain(e) });
      const result = await (talkNow.current ? talkNow.current.comments(task.id).then(r => r, no) : api.comments(task.id).then(rows => ({ rows, at: undefined }), no));
      if (!live || request !== latest) return;
      if (confirmed !== commentWrites.current) {
        void refresh();
        return;
      }
      setCommentListStatus("rows" in result && Array.isArray(result.rows) && result.rows.length === 0
        ? { scope, phase: "empty" } : undefined);
      if ("rows" in result) {
        if (!Array.isArray(result.rows)) {
          setCommentLoadError("Board received an incomplete comments list.");
          return;
        }
        setComments(result.rows);
        setCommentLoadError(null);
        setCommentsSince(result.at ?? null);
        if (result.at !== undefined) return; // what was read before says nothing of now
        const now = mini.context;
        if (scope.exact && scope.api === api && scope.taskId === task.id && currentCommentScope.current === scope &&
            now?.account === scope.account && now?.org === scope.org && now?.workspace === scope.workspace &&
            now?.project === scope.project) setCommentReceipt({ scope, rows: result.rows });
        if (reactionsUnverified.size) {
          reactionsUnverified.clear();
          paintReactions(version => version + 1);
        }
      } else setCommentLoadError(result.error);
    };
    void refresh();
    const off = data.board.personal ? undefined : onTaskChanges(() => void refresh());
    return () => { live = false; off?.(); };
  }, [api, task.id, task.commentCount, data.board.personal, commentRefresh, reactionsUnverified, talk?.offline, says.length]);

  // everything that is not "unchanged" goes into one patch
  const patch = useMemo(() => {
    const p: TaskPatch = {};
    if (title.trim() !== titleBase) p.title = title.trim();
    if (notes.trimEnd() !== notesBase.trimEnd()) p.notes = notes;
    if (column !== columnBase) p.column = column;
    const a: AssigneeIn | null | undefined = assignee === NEW_AGENT ? (agentName.trim() ? { kind: "agent", name: agentName.trim() } : undefined) : assigneeFromValue(assignee);
    if (a !== undefined && assigneeInValue(a) !== assigneeValue(baseTask)) {
      p.assignee = a;
      // teammates see the bot by the name its owner gave it
      if (chosenBot) p.assigneeLabel = chosenBot.title;
    }
    if (due !== dueBase) p.due = due || null;
    if ((milestoneId || null) !== (baseTask.milestoneId ?? null)) p.milestoneId = milestoneId || null;
    if ((risk || null) !== (baseTask.risk ?? null)) p.risk = risk || null;
    const l = parseLabels(labels);
    if (l.join("\u0000") !== baseTask.labels.join("\u0000")) p.labels = l;
    const f = fieldsPatch(defs, baseTask.fields, values);
    if (Object.keys(f).length) p.fields = f;
    return p;
  }, [title, titleBase, notes, notesBase, column, columnBase, assignee, agentName, bots, due, dueBase, labels, milestoneId, risk, values, task, baseTask]);
  const patchBase = (change: Pick<TaskPatch, "title" | "notes" | "due" | "column">) => {
    const title = change.title === undefined ? baseTask.title : titleBase;
    const notes = change.notes === undefined ? baseTask.notes : notesBase;
    const due = change.due === undefined ? baseTask.due : dueBase || null;
    const column = change.column === undefined ? baseTask.column : columnBase;
    return title === baseTask.title && notes === baseTask.notes && due === baseTask.due && column === baseTask.column && !Object.keys(seen.current).length
      ? baseTask : { ...baseTask, title, notes, due, column, ...seen.current };
  };
  const draftDecision = { labels: parseLabels(labels), notes };
  const decision = isDecision(draftDecision);
  const toggleDecision = () => {
    if (composingTaskText.current.has("labels")) return;
    const latest = parseLabels(currentLabels.current);
    // Keep the visible button's mark/unmark intent without dropping newer edits to other labels.
    if (isDecision({ labels: latest }) === decision) setLabels(withDecisionLabel(latest, !decision).join(", "));
  };
  const displayedTitle = !data.board.personal && !canEdit ? task.title : title;
  const displayedNotes = !data.board.personal && !canEdit ? task : draftDecision;
  const displayedDue = !data.board.personal && !canEdit ? task.due ?? "" : due;
  const isDone = task.column === boardDoneColumn(data.board);
  const assigneeBox = useRef<HTMLDivElement>(null);
  const away = useAway(data.people, meId, today, !data.board.personal && !isDone);
  const chosenId = (!data.board.personal && !canEdit ? assignedUserId(task) : assignee.match(/^user:(.+)$/)?.[1]) ?? "", awayNow = away.line(chosenId, displayedDue || null);
  const planning = usePlanTime({ task: planTask(task, mini.context), due: displayedDue, today, done: isDone });
  const focusing = useFocusTask({ task, done: isDone, shared: !data.board.personal });
  // Notes that are nothing but steps would say every line twice, so their box folds away. It stays as it is once the person is in it.
  const [notesAs, setNotesAs] = useState<"box" | "fold" | null>(null);
  const folded = notesAs === "fold" || (notesAs === null && onlySteps(displayedNotes.notes));
  // Which of the two stands first is settled as the list of steps is first drawn, and kept while it is there.
  const lead = useRef({ list: false, first: false });
  const hasSteps = steps.adding || stepsOf(displayedNotes.notes).length > 0;
  if (hasSteps !== lead.current.list) lead.current = { list: hasSteps, first: hasSteps && stepsLead(displayedNotes.notes, notesAs === "box") };
  const foldNotes = (opened: boolean) => {
    setNotesAs(opened ? "fold" : null);
    // Closed with other words in it, it is a plain box again: what was pressed is gone.
    if (!opened && !onlySteps(displayedNotes.notes)) window.setTimeout(() => document.querySelector<HTMLElement>("#ts-notes")?.focus(), 0);
  };
  // Kept as it is typed, and back in its boxes when Mini closed before it was saved. The save after it compares with what the boxes held then.
  const unsaved: Typed = {
    ...(canEdit && title.trim() !== titleBase ? { title: { was: titleBase, now: title } } : {}),
    ...(canEdit && notes.trimEnd() !== notesBase.trimEnd() ? { notes: { was: notesBase, now: notes } } : {}),
    ...(text.trim() ? { comment: { text, marks: commentWords.marks, parent: replyTo } } : {}),
  };
  const back = useTypedWords(typed, task.id, unfinishedTaskText || (!canEdit && !text.trim()) ? undefined : Object.keys(unsaved).length ? unsaved : null, (kept: KeptTyped) => {
    let put = false;
    if (kept.title && canEdit && currentText.current.title === titleReview.current.value) { titleReview.current.value = kept.title.was; setTitle(kept.title.now); put = true; }
    if (kept.notes && canEdit && currentText.current.notes === notesReview.current) { notesReview.current = kept.notes.was; setNotes(kept.notes.now); put = true; }
    if (kept.comment && !commentDraft.current.text.trim()) { setWords({ text: kept.comment.text, marks: kept.comment.marks }); if (kept.comment.parent) setReplyTo(kept.comment.parent); put = true; }
    return put;
  });
  letGoOfWords.current = back.done;
  const takeSaved = () => {
    titleReview.current.value = task.title; setTitle(task.title);
    notesReview.current = task.notes; setNotes(task.notes);
    setWords(EMPTY); setReplyTo(null); setClash(null);
  };
  // Who may only read from now on is shown the notes as they are saved. What they had typed stands under them, to copy.
  const readOnlyNotes = !canEdit && !data.board.personal && notes.trim() && notes.trimEnd() !== notesBase.trimEnd() ? notes : null;
  const readOnlyTitle = !canEdit && !data.board.personal && title.trim() && title.trim() !== titleBase.trim() ? title : null;
  const notesBox = (<>
    <textarea id="ts-notes" class="inp notes" data-read={canEdit ? undefined : ""} rows={notesRows(displayedNotes.notes)} aria-label={folded ? "Notes" : undefined} value={displayedNotes.notes} readOnly={!canEdit || saving} placeholder={canEdit ? "Add details or links" : "No notes"} maxLength={10000}
      onFocus={() => setNotesAs((as) => as ?? "box")} onInput={(e) => editDraft(() => setNotes((was) => keepBreaks(was, e.currentTarget.value)))}
      onCompositionStart={() => startTaskComposition("notes")} onCompositionEnd={e => finishTaskComposition("notes", keepBreaks(currentText.current.notes, e.currentTarget.value))} />
    {readOnlyNotes !== null && <><p class="muted" role="status">You can only read this board now, so these notes were not saved. Copy your words if you still need them.</p>
      <textarea class="inp notes" rows={notesRows(readOnlyNotes)} aria-label="Your notes, not saved" value={readOnlyNotes} readOnly /></>}
  </>);
  const reviewDate = reviewOverdue(displayedNotes, today) ? parseReviewDate(displayedNotes.notes) : null;
  const dirty = Object.keys(patch).length > 0;
  const canReview = !data.board.personal && !!api.readTaskReview && dirty && Object.keys(patch).every(k => k === "title" || k === "notes");
  // a required value can be changed but not cleared (tasks made before the field existed may lack it and still be edited)
  const cleared = shownFields.filter((d) => d.required && d.type !== "checkbox" && patch.fields?.[d.id] === null);
  const doneColumn = data.board.reviewWorkflow?.doneColumn;
  const completingReview = doneColumn !== undefined && patch.column === doneColumn;
  const unsavedCompletionEdits = completingReview && Object.keys(patch).some((key) => key !== "column");
  const invalid = !!moveReason || !title.trim() || (assignee === NEW_AGENT && !agentName.trim()) || cleared.length > 0;

  const save = async (force = false) => {
    steps.finishField();
    // A step that is still being saved goes first, so this save starts from what the board has then.
    if (steps.busy()) { steps.whenIdle(() => saveNow.current(force)); return; }
    if (!sheet.open || !draftReviewed() || currentDiscard.current || !dirty || invalid || savingTask.current || hand.pending() || how.busy() || reviewDraft || showProposals) return;
    if (completingReview) {
      if (!unsavedCompletionEdits && doneColumn !== undefined) onReviewCompletion?.(doneColumn);
      return;
    }
    savingTask.current = true;
    setSaving(true); setError(null); setHeld(null); setClash(null);
    const currentSave = () => {
      const now = mini.context;
      return sheet.open && now?.account === account && now?.org === org && now?.workspace === workspace && now?.project === project;
    };
    try {
      const sharedBase = data.board.personal ? undefined : patchBase(patch);
      /** On the person's own board: what the parts were that it checks (personal.ts, `unlessChanged`). */
      const ownBase = (): Partial<Task> => { const was = patchBase(patch); return Object.fromEntries((["title", "notes", "column", "due", "assignee"] as const).flatMap((k) => (patch[k] === undefined ? [] : [[k, was[k] ?? null]]))); };
      const send = (p: TaskPatch, base: Partial<Task>) => api.updateTask(task.id, { ...p, ...(p.column ? { workflowRevision } : {}), base, ...(force?{force:true}:{}) });
      const t = await (sharedBase ? send(patch, sharedBase) : send(patch, ownBase()).catch((e) => {
        // The person's own board joins no notes itself. A bot, the Agent or another window that wrote on other lines keeps its words, as on a team's board.
        const c = clashOf(e), theirs = c?.field === "notes" && typeof c.theirs === "string" ? c.theirs : null;
        const both = theirs === null || patch.notes === undefined ? null : mergeText(notesBase, patch.notes, theirs);
        if (theirs === null || both === null || both.length > NOTES_MAX) throw e;
        return send({ ...patch, notes: both }, { ...ownBase(), notes: theirs });
      }));
      if (!currentSave()) return;
      if (sharedBase && patch.column !== undefined && (t?.id !== task.id || t.boardId !== task.boardId || t.column !== patch.column)) {
        throw new Error("Board could not confirm this status change. Your edit is still here. Check the task before trying again.");
      }
      if (!data.board.personal && patch.due !== undefined && (t?.id !== task.id || t.boardId !== task.boardId || t.due !== patch.due)) {
        throw new Error("Board could not confirm this due date. Your edit is still here. Check the task before trying again.");
      }
      if (!data.board.personal && patch.title !== undefined) {
        // Portal trims Unicode whitespace before storing the title.
        const savedTitle = patch.title.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
        if (t?.id !== task.id || t.boardId !== task.boardId || t.title !== savedTitle) {
          throw new Error("Board could not confirm this title change. Your edit is still here. Check the task before trying again.");
        }
      }
      if (sharedBase && patch.notes !== undefined) {
        const storedNotes = (value: string) => value.replace(/\p{White_Space}+$/u, "");
        // Portal merges disjoint edits before trimming. Confirm only the exact merge of notes already seen on this task.
        const merged = task.notes === sharedBase.notes ? null : mergeText(sharedBase.notes, patch.notes, task.notes);
        const expectedMerge = merged === null ? null : storedNotes(merged);
        const known = t?.id === task.id && t.boardId === task.boardId &&
          (t.notes === storedNotes(patch.notes) || (expectedMerge !== null && expectedMerge !== task.notes && t.notes === expectedMerge));
        // A teammate can write elsewhere in the notes before this sheet hears of it. What was saved then holds these words and theirs: read again to be sure.
        const joined = !known && t?.id === task.id && t.boardId === task.boardId && holdsEdit(sharedBase.notes ?? "", patch.notes, t.notes, storedNotes) &&
          await api.task(task.id).then((now) => now?.task?.id === t.id && now.task.updatedAt >= t.updatedAt && holdsEdit(sharedBase.notes ?? "", patch.notes ?? "", now.task.notes, storedNotes), () => false);
        if (!currentSave()) return;
        if (!known && !joined) {
          throw new Error("Board could not confirm these notes. Your edit is still here. Check the task before trying again.");
        }
      }
      onSaved(t);
      if (patch.column !== undefined) onMoved?.(columnBase, t);
      // Assigning a bot only queues its work: its owner's device and the work gate decide whether and when it runs.
      if (patch.assignee !== undefined && t.work?.state === "queued") onBotAssigned?.(t);
      onClose();
    } catch (e) {
      if (!currentSave()) return;
      // a blocked task leaving the first column: ask before starting it anyway (refused when the override itself was turned down)
      const gate = blockedGate(e), first = clashOf(e);
      if (gate) { setHeld(gate.blockers); setForceRefused(force); } else if (first) setClash(first); else setError(explain(e));
      setSaving(false);
    } finally { savingTask.current = false; }
  };

  /** The task's words as they are saved now. The other edits of the sheet stay, to be saved next. */
  const takeWords = (saved: Task) => {
    base.current = { ...base.current, title: saved.title, notes: saved.notes };
    titleReview.current.value = saved.title; setTitle(saved.title);
    notesReview.current = saved.notes; setNotes(saved.notes);
    setReviewDraft(undefined); setClash(null);
    mini.ui.toast("The title and notes are settled. Your other changes are still to save.");
  };
  const moreThanWords = Object.keys(patch).some((k) => k !== "title" && k !== "notes");
  const saveOver = () => {
    if (!clash) return;
    seen.current = { ...seen.current, [clash.field]: clash.theirs, ...(clash.field === "assignee" ? { assigneeLabel: task.assignee ? null : task.assigneeLabel ?? null } : {}) };
    void save();
  };
  /** Takes what the teammate chose for one part. Anything else edited here stays. */
  const personal = !!data.board.personal;
  const takeTheirs = (() => {
    const v = clash?.theirs ?? null, text = typeof v === "string" ? v : "";
    const put = clash?.field === "due" ? () => { dueReview.current = text; setDue(text); }
      // Words are compared side by side on a team's board (ReviewedTaskEdits.tsx).
      : personal && clash?.field === "title" && text ? () => { titleReview.current.value = text; setTitle(text); }
      : personal && clash?.field === "notes" ? () => { notesReview.current = text; setNotes(text); }
      : clash?.field === "column" && text ? () => { columnReview.current = text; setColumn(text); }
      : clash?.field === "milestoneId" ? () => { base.current = { ...base.current, milestoneId: text || null }; setMilestoneId(text); }
      : clash?.field === "assignee" && (v === null || text.startsWith("user:")) ? () => { base.current = { ...base.current, assignee: v as Task["assignee"], assigneeLabel: null }; setAssignee(text); }
      : null;
    // The board has it too, so the sheet does not go back to what was there before.
    return put && clash ? () => { put(); setClash(null); onSaved({ ...task, [clash.field]: v }); } : undefined;
  })();
  const gate = agentGate(task, personal);
  const decide = async (step: "request" | "approve") => {
    if (!sheet.open || decisionInFlight.current || approvalScope.unconfirmed || words.busy()) return;
    const reviewedAt = baseTask.updatedAt, line = step === "request" ? words.check() : "", since = Date.now();
    if (step !== "request" && !Number.isSafeInteger(reviewedAt)) {
      setError("Mini could not verify the version of this approval request. Reopen the task before deciding.");
      return;
    }
    decisionInFlight.current = true;
    setDeciding(true); setError(null); setApprovalReceipt(undefined);
    try {
      const done = await (step === "request" ? (line ? api.requestApproval(task.id, line) : api.requestApproval(task.id)) : api.approveTask(task.id, reviewedAt));
      const status = step === "request" ? "pending" : "approved";
      const sure = done?.id === task.id && done.approvalStatus === status && Number.isSafeInteger(done.updatedAt) && done.updatedAt >= reviewedAt;
      if (sure && step === "request") words.asked(line, since); // part of the same press, also when the sheet is gone
      if (!sheet.open) return;
      if (!sure) {
        approvalScope.unconfirmed = true;
        setUnconfirmedApproval(approvalScope);
        return;
      }
      onSaved({ ...task, ...done });
      setApprovalReceipt({ scope: approvalScope, status, updatedAt: done.updatedAt });
    } catch (e) { if (sheet.open) setError(approvalError(e, step)); }
    finally { decisionInFlight.current = false; if (sheet.open) setDeciding(false); }
  };
  const words = useApprovalWords({
    task, seen: baseTask.updatedAt, data, meId, api, canApprove, asks: gate !== "open" && gate !== "pending" && !canApprove && canEdit, locked: decisionBlocked, deciding: () => decisionInFlight.current || approvalScope.unconfirmed, isOpen: () => sheet.open,
    onDecided: (t) => { onSaved({ ...task, ...t }); setApprovalReceipt({ scope: approvalScope, status: "rejected", updatedAt: t.updatedAt }); },
    onSaid: () => { onCommented(task.id); setCommentRefresh((n) => n + 1); },
  });
  const replyBelow = (id: string) => { chooseReply(id); requestAnimationFrame(() => { const box = document.getElementById(COMMENT_BOX); box?.focus(); box?.scrollIntoView?.({ block: "nearest" }); }); };
  const onRows = (rows: Comment[], sent: boolean) => { for (const c of rows) addToList(c); if (sent && !onlyHere(rows.at(-1)?.id ?? "")) { onCommented(task.id); setCommentRefresh((n) => n + 1); } };
  const hand = useHandOver({
    task, data, comments: heard, meId, api, isOpen: () => sheet.open, locked: saving || !!discard, unsaved: Object.keys(patch).some((k) => k !== "assignee" && k !== "assigneeLabel"),
    picked: patch.assignee !== undefined ? assignedUserId({ assignee: assignee as Task["assignee"], assigneeLabel: null }) : null,
    onGiven: (t) => {
      // The sheet stays open with its unsaved edits; only who has the task is now what was saved.
      const same = baseTask.updatedAt === task.updatedAt && t.title === baseTask.title && t.notes === baseTask.notes && t.risk === baseTask.risk;
      base.current = { ...baseTask, assignee: t.assignee, assigneeLabel: t.assigneeLabel, assignedBy: t.assignedBy ?? null, ...(same ? { updatedAt: t.updatedAt } : {}) };
      setAssignee(assigneeValue(t));
      onSaved(t);
    },
    onSaid: (c) => { addToList(c); if (!onlyHere(c.id)) onCommented(task.id); },
    onAsk: replyBelow,
    onCheck: () => setCommentRefresh((n) => n + 1), onRows,
  });
  const lookOver = useLookOver({
    task, data, comments: heard, meId, api, asker: asked ? bare(task.createdBy.id) : asksKnown ? undefined : askerIn(task), isOpen: () => sheet.open, locked: saving || !!discard || hand.open,
    onRead: (t) => { base.current = { ...base.current, column: t.column }; onSaved(t); },
    onSaid: (c) => { addToList(c); if (!onlyHere(c.id)) onCommented(task.id); },
    onCheck: () => setCommentRefresh((n) => n + 1),
    onAsk: replyBelow,
  });
  const how = useHowGoing({
    task, data, comments: heard, meId, api, isOpen: () => sheet.open, locked: saving || !!discard, handing: patch.assignee !== undefined || hand.waits, dating: patch.due !== undefined, onSaved,
    onRows: (rows, sent) => { for (const c of rows) addToList(c); if (sent && !onlyHere(rows.at(-1)?.id ?? "")) onCommented(task.id); },
    onCheck: () => setCommentRefresh((n) => n + 1), onReply: replyBelow,
  });
  handWords.current = () => hand.words() || how.words();
  useEffect(() => { if (comments) onHeard?.(task.id, comments); }, [comments]);
  const news = useNewLine({ reads, task, comments, meId, end: listEnd, busy: () => dirty || !!commentDraft.current.text.trim() });
  useInboxSeen({ on: !personal, api, taskId: task.id, comments, meId, end: listEnd });
  useLayoutEffect(() => {
    if (!blockFollowing) return;
    const blocked = () => !sheet.open || dirty || !draftReviewed() ||
      !!commentDraft.current.text.trim() || composingComment.current || steps.busy() || steps.adding || !!steps.field.current || heldReportEdited() || decisionDraftDirty.current ||
      savingTask.current || postingComment.current || hand.pending() || lookOver.pending() || how.busy() || !!how.words() || words.pending() || decisionInFlight.current || sendingDelete.current ||
      !!currentDiscard.current || !!reviewDraft || showProposals || !!held || !!deletionHere;
    blockFollowing.current = blocked;
    return () => { if (blockFollowing.current === blocked) blockFollowing.current = null; };
  });
  const requestLeave = (then: () => void) => {
    steps.finishField();
    if (!sheet.open || savingTask.current || postingComment.current || hand.busy() || lookOver.busy() || how.busy() || reviewDraft || showProposals || currentDiscard.current) return;
    const unsentComment = composingComment.current || !!commentDraft.current.text.trim() || !!handWords.current() || hand.unsent;
    // A step taken up just now saves by itself, so it is nothing to ask about.
    if (unsentComment || heldReportEdited() || decisionDraftDirty.current || ((dirty || !draftReviewed(true)) && canEdit)) setDiscard({ then }); else then();
  };
  const close = () => requestLeave(retire);
  useLayoutEffect(() => {
    if (!closeSheet) return;
    closeSheet.current = close;
    return () => { if (closeSheet.current === close) closeSheet.current = null; };
  });
  // Ctrl or Cmd and Enter saves from any field of the sheet. Not while a dialog above it has the keyboard.
  const saveOff = !canEdit || !dirty || invalid || saving || hand.open || hand.unsent || lookOver.sending || !!reviewDraft || unfinishedTaskText || unsavedCompletionEdits || (completingReview && !onReviewCompletion);
  const saveNow = useRef((_force?: boolean) => {});
  saveNow.current = (force) => { if (!saveOff) void save(force); };
  const saveKey = useRef(() => {});
  saveKey.current = () => { if (!saveOff && !discard && !deletionHere && !held && !showProposals) void save(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !modPressed(e) || e.altKey || e.shiftKey || e.repeat || e.isComposing || e.defaultPrevented) return;
      e.preventDefault();
      saveKey.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const openBlocker = (id: string) => requestLeave(() => {
    if (!sheet.open || !onOpenTask) return;
    sheet.open = false;
    onOpenTask(id);
  });
  // The task before or after this one, without going back to the board. What is unsaved here is asked about first, as Close does.
  const step = (by: 1 | -1) => {
    const id = by === 1 ? beside?.next : beside?.prev;
    if (id) requestLeave(() => { if (!sheet.open || !beside) return; sheet.open = false; beside.go(id, by); });
  };
  const stepKey = useRef(step);
  stepKey.current = step;
  const stepBox = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing || e.defaultPrevented || (e.key !== "PageUp" && e.key !== "PageDown")) return;
      e.preventDefault();
      stepKey.current(e.key === "PageDown" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    // Stepped here: the keyboard stays on the step, so the next press goes on. At the end of the list it is on the way back.
    const by = beside?.stepped;
    const t = by ? window.setTimeout(() => {
      const [prev, next] = [...(stepBox.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])], to = by === 1 ? next : prev;
      (to?.disabled ? (to === next ? prev : next) : to)?.focus({ preventScroll: true });
    }, 0) : undefined;
    return () => { window.removeEventListener("keydown", onKey); window.clearTimeout(t); };
  }, []);
  /** A comment of one's own on one's own board goes at once, and comes back the same way. */
  const [goneComment, setGoneComment] = useState<Comment | null>(null);
  const changingComment = useRef(false);
  const dropComment = async (c: Comment, back = false) => {
    const change = back ? api.restoreComment && (() => api.restoreComment?.(c)) : api.removeComment && (() => api.removeComment?.(task.id, c.id));
    if (!change || changingComment.current) return;
    changingComment.current = true;
    setPostError(null);
    try {
      const t = await change();
      if (!sheet.open || !t) return;
      setComments((cur) => (back ? [...(cur ?? []).filter((x) => x.id !== c.id), c].sort((a, b) => a.createdAt - b.createdAt) : (cur ?? []).filter((x) => x.id !== c.id)));
      setGoneComment(back ? null : c);
      setPostSaid(back ? "The comment is back" : "Comment deleted");
      onStepSaved?.({ ...task, commentCount: t.commentCount });
      // The button that was pressed is gone.
      requestAnimationFrame(() => (back ? document.getElementById(COMMENT_BOX) : document.querySelector<HTMLElement>(".cm-gone button"))?.focus({ preventScroll: true }));
    } catch (e) { if (sheet.open) setPostError(explain(e)); }
    finally { changingComment.current = false; }
  };
  useEffect(() => {
    if (!goneComment) return;
    const t = window.setTimeout(() => setGoneComment(null), UNDO_DELETE_MS);
    return () => window.clearTimeout(t);
  }, [goneComment]);
  const cancelDelete = () => {
    if (sendingDelete.current) return;
    deleteRequest.current++;
    setDeletion(undefined);
  };
  const beginDelete = async () => {
    if (!sheet.open || !canDelete || savingTask.current || sendingDelete.current) return;
    const generation = ++deleteRequest.current;
    setError(null);
    if (personal) { setDeletion({ scope: deleteScope, generation, phase: "ready" }); return; }
    if (!api.previewDeletion || !api.deleteReviewedTask) {
      setError("This Portal cannot review a shared task deletion. Nothing was deleted.");
      return;
    }
    setDeletion({ scope: deleteScope, generation, phase: "loading" });
    try {
      const review = await api.previewDeletion(task.id);
      if (currentDeletion(generation)) setDeletion({ scope: deleteScope, generation, phase: "ready", review });
    } catch (e) {
      if (!currentDeletion(generation)) return;
      setDeletion(undefined);
      const issue = e as { code?: string; status?: number };
      setError(issue?.code === "not_found" || issue?.status === 404
        ? "This Portal could not open a deletion review for this task. Nothing was deleted."
        : explain(e));
    }
  };
  const remove = async () => {
    if (!canDelete || sendingDelete.current || deletionHere?.phase !== "ready" || !currentDeletion(deletionHere.generation)) return;
    const generation = deletionHere.generation;
    const review = deletionHere.review;
    if (!personal && (!api.deleteReviewedTask || review?.taskId !== task.id)) return;
    sendingDelete.current = true;
    setDeletion({ ...deletionHere, phase: "sending" });
    try {
      let was: DeletedTask | undefined;
      if (personal) was = (await api.deleteTask(task.id) as { was?: DeletedTask } | undefined)?.was;
      else await api.deleteReviewedTask!(task.id, review!.reviewedDeletion);
      if (currentDeletion(generation)) { setDeletion(undefined); letGoOfWords.current(); if (was) onDeleted(task.id, was); else if (refusing) onDeleted(task.id, undefined, why.trim()); else onDeleted(task.id); }
    } catch (e) {
      if (!currentDeletion(generation)) return;
      const issue = e as { code?: string; status?: number };
      if (personal) { setDeletion(undefined); setError(explain(e)); }
      else if (issue?.code === "conflict" || issue?.status === 409) setDeletion({ ...deletionHere, phase: "expired" });
      else if (issue?.code === "forbidden" || issue?.status === 403) { setDeletion(undefined); setError(explain(e)); }
      else setDeletion({ ...deletionHere, phase: "unknown" });
    } finally {
      if (currentDeletion(generation)) sendingDelete.current = false;
    }
  };
  const addToList = (c: Comment) => {
    if (onlyHere(c.id)) return; // it waits, and is drawn below the others (WaitingTalk)
    commentWrites.current++;
    // A Portal refresh may already show this comment, with newer thread details.
    setComments((cur) => cur?.some(row => row.id === c.id) ? cur : [...(cur ?? []), c]);
  };
  /** Who a reply to this comment tells; nobody on a personal board. */
  const replyPerson = (id: string | null) => {
    const rows = id && !data.board.personal ? (comments ?? []).filter(c => c.id === id && c.taskId === task.id) : [];
    return rows.length === 1 ? replyTells(rows[0], data.people, meId) : undefined;
  };
  const post = async () => {
    const { parent, quiet } = commentDraft.current;
    const body = bodyOf(commentDraft.current, quiet ? undefined : replyPerson(parent));
    if (!sheet.open || !canEdit || !body || postingComment.current || composingComment.current || currentDiscard.current) return;
    // Cancel reply keeps the wording, but a send from the old reply UI must not publish it to the whole task.
    if (replyTo && !parent) return;
    stopCommentReveal.current?.();
    const tail = listEnd.current;
    const viewport = tail?.closest<HTMLElement>(".mini-sheet > .db");
    const scrollTop = viewport?.scrollTop;
    let moved = false;
    let frame: number | undefined;
    // Remember a move even if the reviewer returns to the submit position before the reply arrives.
    const onScroll = () => { if (viewport?.scrollTop !== scrollTop) moved = true; };
    const stop = () => {
      viewport?.removeEventListener("scroll", onScroll);
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (stopCommentReveal.current === stop) stopCommentReveal.current = undefined;
    };
    stopCommentReveal.current = stop;
    viewport?.addEventListener("scroll", onScroll, { passive: true });
    postingComment.current = true;
    writing.stop();
    setPosting(true);
    setPostSaid("");
    setPostError(null);
    try {
      const c = talk ? await talk.say(task, { text: commentDraft.current.text, marks: commentDraft.current.marks }, body, parent ?? undefined) : await api.addComment(task.id, body, undefined, parent ?? undefined);
      if (!sheet.open) return;
      if (c === null) { setWords(EMPTY); setReplyTo(null); setPostSaid(WAITS); return; } // it waits, and shows as such
      if (!data.board.personal && (!c || typeof c.id !== "string" || !c.id.trim() || c.taskId !== task.id ||
          c.body !== body || typeof c.author?.name !== "string" || (meId && c.author.id !== meId) ||
          (c.thread?.parentId ?? null) !== parent || (c.thread && !Array.isArray(c.thread.reactions)))) {
        setPostError("Board could not confirm this comment. Your draft is still here. Check the comments before posting again.");
        return;
      }
      addToList(c);
      setWords(EMPTY); setReplyTo(null); setPostSaid(parent ? "Reply posted" : "Comment posted"); onCommented(task.id);
      if (tail && viewport && !moved && viewport.scrollTop === scrollTop) {
        frame = requestAnimationFrame(() => {
          frame = undefined;
          const reveal = stopCommentReveal.current === stop && sheet.open && listEnd.current === tail &&
            !moved && viewport.scrollTop === scrollTop;
          stop();
          if (reveal) tail.scrollIntoView({ block: "nearest" });
        });
      }
    } catch (e) { if (sheet.open) setPostError(explain(e)); }
    finally {
      if (frame === undefined) stop();
      postingComment.current = false;
      if (sheet.open) setPosting(false);
    }
  };

  const takeBack = async (s: SayOp) => {
    const back = await talk?.unsay(s.id).catch(() => null);
    if (!sheet.open) return;
    if (!back) { setPostError("This comment is on its way."); return; }
    if (s.note) return;
    setWords(joined(back, commentDraft.current));
    if (s.parent && !commentDraft.current.parent) setReplyTo(s.parent);
    requestAnimationFrame(() => document.getElementById(COMMENT_BOX)?.focus());
  };

  const chooseCommentMention = (select: HTMLSelectElement) => {
    const id = select.value;
    select.value = "";
    if (!id || !sheet.open || postingComment.current || currentDiscard.current || composingComment.current) return;
    const person = data.people.find(p => p.id === id);
    if (person) setWords(addMention(commentDraft.current, person));
  };

  const chooseReply = (id: string) => {
    const { text, parent } = commentDraft.current;
    if (postingComment.current || currentDiscard.current || composingComment.current ||
        (parent && parent !== id && text.trim())) return;
    setReplyTo(id);
  };
  const reactToComment = async (id: string, emoji: string) => {
    const key = reactionKey(id, emoji);
    if (!sheet.open || !canEdit || reactionLocked(id, emoji)) return;
    reactionPending.add(key);
    paintReactions(version => version + 1);
    try {
      await viewClient(account ?? "").request("POST", `/tasks/${encodeURIComponent(task.id)}/comments/${encodeURIComponent(id)}/reactions`, { emoji, on: !comments?.find(c => c.id === id)?.thread?.reactions.some(r => r.emoji === emoji && r.userId === meId) });
    } catch (e) { if (sheet.open) setError(explain(e)); }
    finally {
      reactionPending.delete(key);
      if (sheet.open) {
        // A missing response may still have toggled the reaction. Read before allowing its inverse.
        reactionsUnverified.add(key);
        commentWrites.current++;
        setCommentRefresh(value => value + 1);
      }
    }
  };

  const people = data.people;
  const savedParentAuthors = useMemo(() => {
    const authors = new Map<string, string | undefined>();
    for (const comment of comments ?? []) {
      if (comment.taskId !== task.id) continue;
      const author = comment.from && comment.fromName ? comment.fromName : comment.author.name;
      authors.set(comment.id, authors.has(comment.id) ? undefined : author);
    }
    return authors;
  }, [comments, task.id]);
  const parents = replyTo && comments && commentReceipt?.scope === commentScope && commentReceipt.rows === comments
    ? comments.filter(row => row?.id === replyTo) : [];
  const parent = parents.length === 1 && parents[0].taskId === task.id ? parents[0] : undefined;
  const parentAuthor = parent?.from && parent.fromName ? parent.fromName : parent?.author?.name;
  const parentChars = typeof parent?.body === "string" ? Array.from(parent.body.replace(/@\{([^}]+)\}/g,
    (_, id) => `@${people.find(person => person.id === id)?.name ?? "teammate"}`).replace(/\s+/g, " ").trim()) : [];
  const parentExcerpt = parentChars.length > 140 ? `${parentChars.slice(0, 140).join("")}…` : parentChars.join("");
  const knownIds = new Set(people.map((p) => p.id));
  const current = assigneeValue(task);
  const kind = assigneeKind(task);
  const humanAssignees = people.flatMap((p) => {
    const value = userAddress(p.id);
    return value ? [{ value, label: pickName(p, meId), email: typeof p.email === "string" ? p.email.trim() : "" }] : [];
  });
  const awaySub = (value: string) => { const sub = canEdit ? away.beside(value.replace(/^user:/, ""), displayedDue || null) : ""; return sub ? { sub } : {}; };
  const labelKey = (label: string) => label.trim().toLowerCase();
  const contactsByLabel = new Map<string, string[]>();
  if (canEdit && !data.board.personal) for (const { label, email } of humanAssignees) {
    const key = labelKey(label);
    const contacts = contactsByLabel.get(key) ?? [];
    contacts.push(email.toLowerCase());
    contactsByLabel.set(key, contacts);
  }
  const distinctLabels = new Set([...contactsByLabel]
    .filter(([, contacts]) => contacts.length > 1 && contacts.every(Boolean) && new Set(contacts).size === contacts.length)
    .map(([key]) => key));
  const assigneeOptions = [
    { value: "", label: "Unassigned" },
    ...humanAssignees.map(({ value, label, email }) => ({ value, label: distinctLabels.has(labelKey(label)) ? `${label} · ${email}` : label, ...awaySub(value) })),
    // a person who left the board (or is not on it any more) stays selectable so saving does not drop them silently
    ...(kind === "user" && !knownIds.has(assignedUserId(task) ?? "") ? [{ value: current, label: `${assigneeName(task)} (no longer on this board)` }] : []),
    ...bots.flatMap((b) => { const v = myBotAddress(meId, b); return v ? [{ value: v, label: botLabel(b, bots), lead: <BotAvatar {...botLookOf(b.look, b.id)} src={pictures[b.id]} size="sm" /> }] : []; }),
    ...members.map((m) => ({ value: m.address as string, label: memberLabel(m) })),
    // a bot that is not offered (another person's, or one no longer registered) keeps its name so saving does not drop it
    ...(kind === "bot" && !bots.some((b) => myBotAddress(meId, b) === current) && !members.some((m) => m.address === current) ? [{ value: current, label: unofferedBotLabel(task) }] : []),
    ...agents.filter((a) => !bots.some((b) => b.title === a)).map((a) => ({ value: `agent:${a}`, label: `Agent: ${a}` })),
    ...(kind === "agent" && (bots.some((b) => b.title === task.assigneeLabel) || !agents.includes(task.assigneeLabel!)) ? [{ value: current, label: `Agent: ${task.assigneeLabel}` }] : []),
    ...(canEdit ? [{ value: NEW_AGENT, label: "Another agent…" }] : []),
  ];
  const colName = data.board.columns.find((c) => c.id === task.column)?.name ?? "Unknown column";
  const ready = orderMilestones(milestones.filter((m) => m.status === "open" || m.id === task.milestoneId));
  // The less used parts: what says something is in sight, the rest waits behind "More details" (taskLayout.ts). What opened in
  // sight stays there, and anything filled in behind the fold opens it, so nothing that needs the person is folded away.
  const parts = partsOf({ task, milestoneId, labels: parseLabels(labels), risk, values, fields: shownFields, cleared, milestones: ready.length > 0 });
  const [sight] = useState(() => inSight(parts));
  const places = placeParts(parts, sight);
  // Today, Tomorrow and Clear go once they are pressed: the keyboard stays with the date they changed.
  const toDate = (e: MouseEvent) => { if (e.currentTarget instanceof Element) e.currentTarget.closest(".due-cell")?.querySelector("input")?.focus(); };
  const labelPicks = useMemo(() => labelChoices(data.tasks, labels), [data.tasks, labels]);
  const msProgress = (m: Milestone) => milestoneProgress(m, data.tasks, boardDoneColumn(data.board));
  // a high risk task needs an approver's yes before an agent or bot runs it (organisation boards only)
  const run = gate === "open"
    ? (onRunWithAgent && !decisionBlocked ? <Button icon="agent" class="ts-run" onClick={() => onRunWithAgent(task)} title={dirty ? "Uses the task as last saved" : undefined}>{!data.board.personal && assignedUserId(task) ? "Plan with Agent" : "Run with Agent"}</Button> : null)
    : canApprove
      ? null // both answers stand with what they are about, at the top of the sheet
      : gate === "pending"
        ? <Pill kind="warn" icon="clock">Approval pending</Pill>
        : canEdit
          ? <Button icon="shield" class="ts-run" onClick={() => void decide("request")} disabled={decisionBlocked}>Request approval</Button>
          : null;

  // The less used task actions sit in one More menu at the end of the footer; it is only there when it has a row.
  const draftProposal = !personal && !!task.projectId && canEdit && gate === "open";
  const compareProposals = canEdit && !personal && !!task.projectId && !!api.proposals;
  const reviewEdits = canEdit && canReview;
  const closeSheetMenu = () => setSheetMenu(null);
  // Every step done: the next place is Done, or the review column where the board asks for a review first.
  const next = [doneColumn ?? boardDoneColumn(data.board), data.board.reviewWorkflow?.reviewColumn]
    .find((id) => id !== undefined && id !== task.column && !reviewMoveReason(data.board, task.column, id, meId, completionAuthority));
  const nextColumn = canEdit && onMoveTo && column === task.column && task.column !== boardDoneColumn(data.board) ? data.board.columns.find((c) => c.id === next) : undefined;
  const moveOn = nextColumn && onMoveTo ? { name: nextColumn.name, go: () => steps.whenIdle(() => {
    // Unsaved edits are not left behind: the sheet asks, as Close does.
    requestLeave(() => { retire(); onMoveTo(nextColumn.id); });
  }) } : null;
  const bringUp = useBringUp(mini);
  // "Add to project…" (Labs: Projects): Mini asks which of the person's own projects, and Board is not told.
  const canAddToProject = useCanAddToProject(), projectHere = useProjectHere();
  const askProject = () => {
    // Asked while the menu is still drawn: Mini's picker takes its place.
    const problem = addToProject([{ id: projectRowId(shownTask(task, data.board, meId), projectHere), title: task.title }]);
    closeSheetMenu();
    if (problem) mini.ui.toastError(problem);
  };
  const copyTitle = () => {
    closeSheetMenu();
    const text = task.title;
    if (!navigator.clipboard?.writeText) { mini.ui.toast("Copying is not available here."); return; }
    navigator.clipboard.writeText(text).then(() => mini.ui.toast("Task title copied"), () => mini.ui.toastError("Could not copy the task title."));
  };
  const wentTo = useWentTo(task.id, () => mini.links.of(taskBack(task)));
  /** Hands the task to the app the person picks. Mini's own chooser says what became of it. */
  const passOn = async (request: Parameters<typeof mini.intents.send>[0]) => {
    try { await mini.intents.send(request); } catch (e) { mini.ui.toastError(explain(e)); }
    wentTo.look();
  };
  const moreButton = !discard
    ? <IconButton icon="more" label="More task actions" haspopup="menu" expanded={!!sheetMenu}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setSheetMenu((m) => m ? null : { x: Math.max(8, r.right - 280), y: r.top - 6 }); }} />
    : null;

  const partRow = (id: PartId): ComponentChildren => {
    if (id === "blockers") return null;
    if (id === "milestone") return (
      <Fragment key={id}>
                <label for="ts-ms">Milestone</label>
                <select id="ts-ms" class="inp" value={milestoneId} disabled={!canEdit || saving} onChange={(e) => editDraft(() => setMilestoneId(e.currentTarget.value))}>
                  <option value="">No milestone</option>
                  {ready.map((m) => <option value={m.id}>{milestoneOption(m, msProgress(m))}</option>)}
                  {task.milestoneId && !ready.some((m) => m.id === task.milestoneId) && <option value={task.milestoneId}>Milestone no longer listed</option>}
                </select>
      </Fragment>
    );
    if (id === "risk") return (
      <Fragment key={id}>
            <label for="ts-risk">Risk</label>
            <div class="fld-c">
              <select id="ts-risk" class="inp" value={risk} disabled={!canEdit || saving} onChange={(e) => editDraft(() => setRisk(e.currentTarget.value as Risk | ""))}>
                <option value="">Not set</option>
                {RISKS.map((r) => <option value={r.value}>{r.label}</option>)}
              </select>
              {risk === "high" && !personal && task.risk !== "high" && <span class="hint">Save first. A high risk task needs an approval before an agent runs it.</span>}
            </div>
      </Fragment>
    );
    if (id === "labels") return (
      <Fragment key={id}>
            <label class="fld" for="ts-labels">Labels</label>
            <div class="fld-c">
            <input id="ts-labels" class="inp" value={labels} disabled={!canEdit || saving} placeholder="Docs, Bug" onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !modPressed(e)) { e.preventDefault(); if (!e.repeat) saveKey.current(); } }}
              onInput={(e) => editDraft(() => setLabels(e.currentTarget.value))}
              onCompositionStart={() => startTaskComposition("labels")} onCompositionEnd={e => finishTaskComposition("labels", e.currentTarget.value)} />
            {canEdit && labelPicks.length > 0 && <ul class="lbl-pick" aria-label="Labels used on this board">
              {labelPicks.map((l) => <li key={l}><button type="button" class="lbl-add" aria-label={`Add label ${l}`} disabled={saving || composingTaskText.current.has("labels")}
                onClick={() => { editDraft(() => setLabels(addLabel(currentLabels.current, l))); document.getElementById("ts-labels")?.focus(); }}><Icon name="plus" size={12} /><span class="ell">{l}</span></button></li>)}
            </ul>}
            </div>
      </Fragment>
    );
    const d = shownFields.find((x) => `field:${x.id}` === id);
    if (!d) return null;
              const at = `ts-f-${d.id}`;
              const bad = cleared.some((x) => x.id === d.id);
              return (
                <Fragment key={id}>
                  <label id={`${at}-l`} for={at} class="fld" title={d.description}>{d.name}{d.required ? <span class="req" aria-label="required"> *</span> : null}</label>
                  <div class="fld-c">
                    {canEdit
                      ? <FieldControl def={d} value={values[d.id]} disabled={saving} onChange={(value) => editDraft(() => setFieldValue(d.id, value))} people={people} agents={agents} meId={meId} id={at} invalid={bad} errorId={`${at}-bad`} />
                      : <FieldReadout def={d} value={values[d.id]} people={people} today={today} />}
                    {bad && <span id={`${at}-bad`} class="hint err" role="alert">{d.name} is required.</span>}
                  </div>
                </Fragment>
              );
  };
  const blockers = <DependencyPicker task={task} doneColumn={boardDoneColumn(data.board)} tasks={data.tasks} api={api} canEdit={canEdit} onChanged={onSaved} confirmedColumns={confirmedBlockerColumns} ask={personal ? undefined : { api, people: data.people, meId }} {...(onOpenTask ? { onOpenTask: openBlocker } : {})} />;
  const shownRows = places.shown.filter((id) => id !== "blockers"), foldedRows = places.folded.filter((id) => id !== "blockers");
  // What Mini knows about the task: quiet lines in one place and always in the same order, so a late answer only adds its own.
  const about: Record<AboutId, ComponentChildren> = {
    created: <p><span>{asked ? <>Asked by {task.createdBy.name} with “{asked}”</> : <>Created by {task.createdBy.name}</>}{task.via ? <> <ViaPill via={task.via} /></> : null} · {ago(task.createdAt)}</span></p>,
    origin,
    note: <FromNotes task={task} />,
    planned: planning.line,
    focused: focusing.said && <p class="focus-row"><Icon name="clock" size={12} />{focusing.said}</p>,
    went: wentTo.went.length > 0 && <div><WentTo went={wentTo.went} /></div>,
    elsewhere,
  };

  const stepsPart = <StepsList key="steps" steps={steps} notes={displayedNotes.notes} canEdit={canEdit} disabled={saving || !!discard} hold={stepHold} moveOn={moveOn} />;
  const notesPart = (
    <div key="notes" class="notes-part">
      {folded
        ? <Disclosure class="notes-fold" title="Edit as text" open={notesAs === "fold"} onToggle={foldNotes}>{notesBox}</Disclosure>
        : <><label class="lbl" for="ts-notes">Notes</label>{notesBox}</>}
      <NoteLinks notes={displayedNotes.notes} />
      {(canEdit || onLink) && <div class="notes-acts">
        {canEdit && decision && !hasTemplate(displayedNotes.notes) && <Button size="sm" kind="ghost" icon="plus" disabled={saving || composingTaskText.current.has("notes")} onClick={() => {
          editDraft(() => { if (!composingTaskText.current.has("notes")) setNotes(applyDecisionTemplate); });
          document.getElementById("ts-notes")?.focus(); // the button goes once it is used
        }}>Insert decision template</Button>}
        {canEdit && <StepsStart steps={steps} notes={displayedNotes.notes} decision={decision} disabled={saving || composingTaskText.current.has("notes")} />}
        {onLink && <Button size="sm" kind="ghost" icon="link" onClick={onLink}>Link something…</Button>}
      </div>}
    </div>
  );

  return (
    <>
      {sheetMenu && moreButton && (
        <Popover x={sheetMenu.x} y={sheetMenu.y} up width={280} label="Task actions" onClose={closeSheetMenu}>
          {reviewEdits && <MenuItem icon="eye" disabled={invalid || saving || !!reviewDraft || unfinishedTaskText}
            onClick={() => { closeSheetMenu(); if (sheet.open && !currentDiscard.current && draftReviewed()) setReviewDraft({ title: patch.title, notes: patch.notes }); }}>Review edits</MenuItem>}
          {draftProposal && <MenuItem icon="agent" disabled={dirty || saving} onClick={() => {
            closeSheetMenu();
            const ctx = mini.context;
            if (!ctx?.account || !ctx.org || !ctx.project || bare(ctx.project) !== task.projectId) return;
            mini.ui.openView({ app: "dev.mini.agent", view: "task-proposal", slot: "pane",
              params: { account: ctx.account, org: bare(ctx.org), project: bare(ctx.project), taskId: task.id } });
          }}>Draft proposal with Agent</MenuItem>}
          {compareProposals && <MenuItem icon="split" disabled={dirty || saving} onClick={() => { closeSheetMenu(); setShowProposals(true); }}>Compare proposals</MenuItem>}
          {canEdit && <MenuItem icon="check" disabled={saving || composingTaskText.current.has("labels")} onClick={() => { closeSheetMenu(); editDraft(toggleDecision); }}>{decision ? "Unmark decision" : "Mark as decision"}</MenuItem>}
          {canEdit && onDuplicate && <MenuItem icon="copy" disabled={dirty || saving || steps.busy()} onClick={() => { closeSheetMenu(); requestLeave(() => onDuplicate(task)); }}>Duplicate task</MenuItem>}
          {onCopyTo && <MenuItem icon="kanban" disabled={dirty || saving || steps.busy()} onClick={() => { closeSheetMenu(); onCopyTo(task); }}>Copy to another board…</MenuItem>}
          {canEdit && comesRound && <MenuItem icon="refresh" sub={comesRound.words} disabled={dirty || saving || steps.busy()} onClick={() => { closeSheetMenu(); comesRound.onOpen(); }}>Comes round…</MenuItem>}
          {canEdit && <MenuSep />}
          {!focusing.button && task.column !== boardDoneColumn(data.board) && <MenuItem icon="play" onClick={() => { closeSheetMenu(); void passOn({ intent: "focus.start", data: taskFocus(task) }); }}>Start a focus block</MenuItem>}
          <MenuItem icon="send" sub={dirty ? "As last saved" : undefined} onClick={() => { closeSheetMenu(); void passOn({ intent: "share.text", choose: true, data: taskShare(task, data.board, today) }); }}>Send to…</MenuItem>
          {bringUp.can && <MenuItem icon="users" onClick={() => {
            closeSheetMenu();
            bringUp.ask({ text: task.title, from: { app: "dev.mini.teamboard", label: "Board", params: { task: task.id } } }, { ...sheetMenu, up: true });
          }}>Bring up in a meeting…</MenuItem>}
          {canAddToProject && meId && <MenuItem icon="folder" onClick={askProject}>{ADD_TO_PROJECT}</MenuItem>}
          {recipesHere && onThisBoard(task, !!data.board.personal, project) && <MenuItem icon="wand" disabled={dirty || saving} onClick={() => { closeSheetMenu(); openRecipesFor(task); }}>Run a recipe on this…</MenuItem>}
          {makeApp && onThisBoard(task, !!data.board.personal, project) && <MenuItem icon="puzzle" disabled={dirty || saving || steps.busy()} onClick={() => { closeSheetMenu(); makeAppThis(taskSeed(task)); }}>{MAKE_APP_LABEL}</MenuItem>}
          <MenuItem icon="copy" onClick={copyTitle}>Copy title</MenuItem>
        </Popover>
      )}
      {bringUp.menu}
      <Sheet label={`Task: ${task.title}`} width={480} onClose={close} start={canEdit ? "body" : "footer"}
        title={<span class="sheet-title-box" data-title={displayedTitle}>
          {/* A long title wraps and stays readable; it is still one line of text, so Enter and pasted line breaks add none. */}
          <textarea class="sheet-title" aria-label="Task title" rows={1} value={displayedTitle} readOnly={!canEdit || saving} maxLength={200}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !modPressed(e)) { e.preventDefault(); if (!e.repeat) saveKey.current(); } }}
            onInput={(e) => editDraft(() => setTitle(oneLine(e.currentTarget.value)))}
            onCompositionStart={() => startTaskComposition("title")} onCompositionEnd={e => finishTaskComposition("title", oneLine(e.currentTarget.value))} />
        </span>}
        sub={<span class="sheet-subrow"><span class="sheet-sub">{kind && <AssigneeMark task={task} size={16} />} {colName}{data.board.project ? ` · ${data.board.project.name}` : data.board.workspace ? ` · ${data.board.workspace.name}` : ""}{decision ? " · Decision" : ""}<TaskPeople room={presenceRoom} taskId={task.id} meId={meId} />{following}</span>
          {beside && (beside.prev || beside.next) && <span class="ts-beside" ref={stepBox}>
            <IconButton icon="up" size={14} label="Previous task" title={`Previous task (${formatShortcut("Alt+PageUp")})`} disabled={!beside.prev} onClick={() => step(-1)} />
            <IconButton icon="down" size={14} label="Next task" title={`Next task (${formatShortcut("Alt+PageDown")})`} disabled={!beside.next} onClick={() => step(1)} />
          </span>}</span>}
        footer={
          discard ? (
            <AskLeave question="Discard your changes?" stay="Keep editing" leave="Discard"
              onStay={() => { if (currentDiscard.current === discard) setDiscard(); }} onLeave={() => { if (currentDiscard.current === discard) discard.then(); }} />
          ) : canEdit ? (
            <>
              {canDelete && <Button kind="danger" icon="trash" disabled={saving || !!deletionHere} onClick={() => void beginDelete()}><span class="ts-delete">{refusing ? "Turn down" : "Delete"}</span></Button>}
              <span class="grow" />
              {run}
              {moreButton}
              <Button disabled={saving} onClick={close}>{dirty ? "Cancel" : "Close"}</Button>
              <Button kind="primary" onClick={() => void save()} disabled={saveOff} title={`Save (${modKey()}+Enter)`}>
                {saving ? "Saving…" : completingReview ? "Review completion" : "Save"}</Button>
            </>
          ) : (
            <><span class="grow muted"><Icon name="lock" size={12} /> You can read this task but not change it.</span>{run}{moreButton}<Button onClick={close}>Close</Button></>
          )
        }>
        <div class="sheet-body" onFocusCapture={e => { const el=e.target; if(el instanceof HTMLElement)presenceRoom?.setPresence({editing:!canEdit||el.id===COMMENT_BOX?null:`${task.id}:${el.getAttribute("aria-label")??el.id}`,selection:[task.id]}); }} onBlurCapture={()=>{ writing.stop(); presenceRoom?.setPresence({editing:null}); }}>
          {cover}
          {readOnlyTitle !== null && <p class="muted" role="status">You can only read this board now, so this title was not saved: “{readOnlyTitle.trim()}”</p>}
          {back.from !== null && <Banner icon="history" role="status" title="Your unsaved words are back" action={<Button size="sm" disabled={saving || posting || !!discard} onClick={takeSaved}>Discard them</Button>}>
            {`Board closed before they were saved. Last typed: ${timeOf(back.from)}.`}
          </Banner>}
          {linked}
          {lookOver.top}
          {(hand.must || !lookOver.top) && hand.top}
          {how.top}
          {!lookOver.saysWhat && <FinishedNote task={task} data={data} comments={comments} />}
          <ReadyNote task={task} data={data} comments={comments} meId={meId} api={api} canSay={canEdit} onRows={onRows} onSaid={() => { onCommented(task.id); setCommentRefresh((n) => n + 1); }} />
          {unsavedCompletionEdits && <p class="gate-p" role="status">Save your edits in Review before marking this task done. Select the review status to save without closing the task.</p>}
          <NotesTaken room={presenceRoom} taskId={task.id} meId={meId} />
          {blockedByServer(task) && <div class="t-labels"><BlockedPill task={task} /></div>}
          {!personal && task.risk === "high" && (
            <div class={`approval ${gate === "open" ? "ok" : gate}`} tabIndex={-1}>
              <div class="ap-status" role="status">
              <div class="t-labels"><RiskPills task={task} /></div>
              <span class="muted">
                {gate === "open" ? `Approved for an agent run${approverName(task.approvedBy) ? ` by ${approverName(task.approvedBy)}` : ""}.`
                  : gate === "pending" ? (canApprove ? "An agent run is waiting for your decision." : "Waiting for an approver to decide whether an agent may run this.")
                  : gate === "rejected" ? "An approver sent this back. Change the task, then ask again."
                  : "An agent can run this only after an approver says yes."}
              </span>
              {currentApprovalReceipt && <span class="approval-note">{currentApprovalReceipt.status === "pending"
                ? "Approval requested. An approver will review it." : currentApprovalReceipt.status === "approved"
                  ? "Approved. An agent may run this task now." : "Sent back. An agent will not run this task."}</span>}
              {unconfirmedApproval === approvalScope && <span class="approval-note" role="alert">Portal did not confirm the approval decision. Refresh the board and reopen this task before trying again.</span>}
              </div>
              <ApprovalSaid task={task} comments={comments} data={data} />
              <ApprovalWait task={task} data={data} meId={meId} api={api} comments={comments} onRows={onRows} />
              {gate !== "open" && canApprove && <div class="ap-acts">
                <Button size="sm" icon="check" onClick={() => void decide("approve")} disabled={decisionBlocked || words.busy() || !!discard}>Approve for Agent</Button>
                {task.approvalStatus !== "rejected" && !words.open && <Button size="sm" onClick={words.ask} disabled={decisionBlocked || !!discard}>Send back</Button>}
              </div>}
            </div>
          )}
          {words.panel}
          <NewBelow line={news} />
          {!personal && task.projectId && api.reviewCoverage && api.readTaskReview && (
            <ReviewCoverage key={JSON.stringify([account, workspace, task.projectId, meId, task.id, data.board.reviewWorkflow?.revision, task.column])}
              task={task} meId={meId} workflow={data.board.reviewWorkflow?.revision ?? ""} reviewColumn={data.board.reviewWorkflow?.reviewColumn ?? ""}
              enabled={!!data.board.reviewWorkflow?.requireExactReview && data.board.reviewWorkflow.reviewColumn === task.column}
              people={data.people} defaultReviewer={data.board.reviewWorkflow?.reviewerId} manage={data.can.levels?.project === true}
              controls={api.reviewCoverage} readTask={api.readTaskReview} receiptStore={coverageReceipt} writable={canEdit && !dirty && !saving} />
          )}
          <div class="kv" data-read={canEdit ? undefined : ""}>
            <label for="ts-col">Status</label>
            <select id="ts-col" class="inp" value={!personal && !canEdit ? task.column : column} disabled={!canEdit || saving} onChange={(e) => editDraft(() => setColumn(e.currentTarget.value))}>
              {data.board.columns.map((c) => {
                const reason = reviewMoveReason(data.board, task.column, c.id, meId, completionAuthority);
                return <option value={c.id} disabled={!!reason}>{c.name}{reason ? ` · ${reason}` : ""}</option>;
              })}
            </select>
            <span class="k">Assignee</span>
            <div class="stack" ref={assigneeBox}>
              <Listbox ariaLabel="Assignee" value={!personal && !canEdit ? current : assignee} options={assigneeOptions} disabled={!canEdit || saving} onChange={(value) => editDraft(() => setAssignee(value))} />
              <span class="sr-only" role="status">{awayNow ? `${awayNow}.` : ""}</span>
              <div class="away-line" aria-hidden="true" hidden={!awayNow}>{awayNow && <span>{awayNow}.</span>}</div>
              {canEdit && <AwayInstead cover={away.cover(chosenId, displayedDue || null)} name={people.find((p) => p.id === chosenId)?.name ?? "them"} disabled={saving} onChoose={(p) => { editDraft(() => setAssignee(userAddress(p.id) ?? "")); assigneeBox.current?.querySelector("button")?.focus(); }} />}
              {!data.board.personal && canEdit && directory?.error && !talk?.offline && <div>
                <p role="status">Could not load team bots: {directory.error}</p>
                <Button size="sm" disabled={saving} onClick={() => editDraft(() => setBotReadAttempt(botReadAttempt + 1))}>Retry team bots</Button>
              </div>}
              {assignee === NEW_AGENT && <input class="inp" aria-label="Agent name" placeholder="Agent name, e.g. Release agent" value={agentName} maxLength={60} ref={focusOnMount} disabled={!canEdit || saving} onInput={(e) => editDraft(() => setAgentName(e.currentTarget.value))} />}
              {/* One line for both, so asking, which waits for the comments to be read, takes a place that is there already. */}
              {(hand.button || how.beside) && <div class="person-acts">{hand.button}{how.beside}</div>}
              {how.under}
            </div>
            {task.work && (
              <>
                <span class="k">Bot work</span>
                <span class="v kv-work" role="status"><Pill kind={workTone(task.work)} icon="agent">{workLabel(task.work)}</Pill>{task.work.error ? <span class="muted"> {task.work.error}</span> : null}
                  {task.work.state === "waiting_owner" && task.work.wait !== "result" && (onStartWork || onDeclineWork) && <span class="work-acts">
                    {onStartWork && task.work.wait === "start" && <Button size="sm" onClick={() => onStartWork(task)} title="Read the task first: the bot runs on it as it is">Start</Button>}
                    {onDeclineWork && <Button size="sm" onClick={() => onDeclineWork(task)}>Turn down</Button>}
                  </span>}
                </span>
                {heldReadError && task.work.state === "waiting_owner" && task.work.wait === "result" && <>
                  <span class="k">Report</span>
                  <div class="stack">
                    <p role="alert">Mini could not load the private bot report.</p>
                    <Button size="sm" onClick={retryHeld}>Retry reading report</Button>
                  </div>
                </>}
                {heldText !== undefined && task.work.state === "waiting_owner" && task.work.wait === "result" && (
                  <>
                    <label class="k" for="ts-held">Report</label>
                    <div class="stack">
                      <textarea id="ts-held" class="inp notes" ref={heldInput} rows={5} maxLength={4000} value={heldText} readOnly={!!discard} onInput={(e) => setHeldText(e.currentTarget.value)}
                        onCompositionStart={() => { composingHeld.current = true; }}
                        onCompositionEnd={e => { composingHeld.current = false; setHeldText(e.currentTarget.value); }} aria-describedby="ts-held-hint" />
                      <span id="ts-held-hint" class="muted">As it will be posted on the task as the bot; you can edit it.</span>
                      <div class="work-acts">
                        {onPostReport && <Button size="sm" disabled={!heldText.trim() || !!discard} onClick={() => {
                          const text = heldInput.current?.value;
                          if (sheet.open && !currentDiscard.current && heldReview && !composingHeld.current && text?.trim()) onPostReport(task, text, heldReview);
                        }}>Post report</Button>}
                        {onDeclineWork && heldReview && <Button size="sm" disabled={!!discard} onClick={() => { if (sheet.open && !currentDiscard.current) onDeclineWork(task, heldReview); }}>Turn down</Button>}
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
            <span class="k">Due</span>
            <div class="due-cell">
              {canEdit ? <DateOrNone ariaLabel="Due" value={displayedDue} disabled={!canEdit || saving} min="1970-01-01" max="2200-12-31" onInput={(value) => editDraft(() => setDue(value))} />
                : displayedDue ? <time class="due-read" dateTime={displayedDue}>{dayLabel(displayedDue, { weekday: "short", month: "short", day: "numeric", ...(displayedDue.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) })}</time> : <span class="due-read muted">No date</span>}
              {(canEdit || planning.button || focusing.button) && <div class="due-acts">
                {/* One without a date, or whose day has passed: the days most tasks go to. */}
                {canEdit && (!due || (due < today && !isDone)) && dueChoices(today).map((d) =>
                  <button key={d.label} type="button" class="btn ghost sm" aria-label={`Due ${d.label.toLowerCase()}`} title={d.day} disabled={saving} onClick={(e) => { editDraft(() => setDue(d.due)); toDate(e); }}>{d.label}</button>)}
                {due && canEdit && <button type="button" class="btn ghost sm" disabled={saving} onClick={(e) => { editDraft(() => setDue("")); toDate(e); }}>Clear</button>}
                {(planning.button || focusing.button) && <span class="due-time">{planning.button}{focusing.button}</span>}
              </div>}
              {planning.said}
              {planning.panel}
              <MeetingDue times={meetings} due={displayedDue} today={today} done={isDone} />
            </div>
          </div>

          <div class="notes-field">
            {reviewDate && <div class="approval pending" role="status">Review date {reviewDate} has passed. Revisit this decision.</div>}
            {lead.current.first ? [stepsPart, notesPart] : [notesPart, stepsPart]}
          </div>

          <div class="parts">
            {shownRows.length > 0 && <div class="kv" data-read={canEdit ? undefined : ""}>{shownRows.map(partRow)}</div>}
            {sight.has("blockers") && blockers}
            <WaitingOnThis task={task} data={data} meId={meId} onOpen={onOpenTask && openBlocker} />
            {places.folded.length > 0 && <details class="set-disc kv-more" open={places.open || undefined}>
              <summary>More details</summary>
              <div class="kv" data-read={canEdit ? undefined : ""}>{foldedRows.map(partRow)}</div>
              {!sight.has("blockers") && blockers}
            </details>}
          </div>

          {linkedWork}

          {!data.board.personal && (isDecision(task)
            ? <DecisionRecordPanel task={task} api={api} meId={meId} today={today} people={data.people} tasks={data.tasks}
              draftDirty={decisionDraftDirty} maySubmitDraft={() => sheet.open && !currentDiscard.current} />
            : <WorkDecisionsPanel task={task} api={api} tasks={data.tasks} canEdit={canEdit} offline={!!talk?.offline} />)}

          <ErrorNote error={error} />
          {clash && canEdit && dirty && <ClashNote clash={clash} own={personal} edited={Object.keys(patch.fields ?? {})} agent={task.assignee ? undefined : task.assigneeLabel ?? undefined} data={data} milestones={milestones} defs={defs} busy={saving || !!reviewDraft || !!discard}
            onCompare={api.readTaskReview && !unfinishedTaskText ? () => { if (sheet.open && draftReviewed()) setReviewDraft({ title: patch.title, notes: patch.notes }); } : undefined}
            onMine={saveOver} onTheirs={takeTheirs} />}

          {/* biome-ignore lint/a11y/useSemanticElements: a few quiet lines, not a set of fields. */}
          <div class="about" role="group" aria-label="About this task">{ABOUT.map((id) => <Fragment key={id}>{about[id]}</Fragment>)}</div>

          <div class="comments">
            <h3 class="cap">Comments{comments && comments.length > 0 ? ` · ${comments.length}` : ""}</h3>
            {talk?.offline && !onlyHere(task.id) && (commentLoadError || commentsSince !== null) && <TalkSince at={commentLoadError ? null : commentsSince} rows={comments} />}
            {commentLoadError && !talk?.offline && <div class="cm">
              <div role="status">Could not load comments. {comments?.length ? "Showing the last loaded comments. " : ""}{commentLoadError}</div>
              <Button size="sm" onClick={() => { setCommentLoadError(null); setCommentRefresh(value => value + 1); }}>Retry comments</Button>
            </div>}
            {comments === null && !commentLoadError && <div class="cm"><Skeleton width="60%" height={11} /><div style={{ height: 6 }} /><Skeleton width="90%" height={10} /></div>}
            {comments?.length === 0 && !commentLoadError && commentListPhase === "checking" && <div class="cm" role="status">Checking comments…</div>}
            {comments?.length === 0 && !commentLoadError && commentListPhase === "empty" && commentsSince === null && !says.length && !goneComment && <EmptyPanel size="inline" icon={null} class="tb-flush" title="No comments yet" />}
            {!!comments?.length && (
            // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
            <ul class="cm-list" role="list" aria-label="Comments">{comments.map((c) => (<Fragment key={c.id}>
              {c.id === news.at && <NewLine />}
              <li class="cm">
                <Avatar name={c.author.name} size={22} />
                <div class="cm-main">
                  <div class="cm-head">{c.from && c.fromName ? <><b>{c.fromName}</b><span class="muted">bot of {c.author.name}</span></> : <b>{c.author.name}</b>}<ViaPill via={c.via} /><span class="muted">{ago(c.createdAt)}</span></div>
                  {c.thread?.parentId && <small class="muted">Reply to {savedParentAuthors.get(c.thread.parentId) || "a comment"}</small>}
                  <div class="cm-body"><CommentText text={c.body} people={data.people} /></div>
                  {personal && canEdit && api.removeComment && !c.from && (!meId || c.author.id === meId) && <div class="cm-acts"><button type="button" class="btn ghost sm" disabled={posting || !!discard} aria-label={`Delete your comment “${c.body.replace(/\s+/g, " ").slice(0, 40)}”`} onClick={() => void dropComment(c)}>Delete</button></div>}
                  {!personal && canEdit && <div class="cm-acts" style={{display:"flex",gap:"var(--sp-1)"}}><button type="button" class="btn ghost sm" disabled={posting || !!discard || unfinishedComment || (!!replyTo && replyTo !== c.id && !!text.trim())} aria-label={`Reply to ${c.from && c.fromName ? c.fromName : c.author.name}`} onClick={() => { chooseReply(c.id); document.getElementById(COMMENT_BOX)?.focus(); }}>Reply</button>{["👍","❤️","🎉","👀","✅"].map(emoji=><button type="button" class={`btn ghost sm${c.thread?.reactions.some(r=>r.emoji===emoji) ? " has" : ""}`} aria-label={`React ${emoji}`} disabled={reactionLocked(c.id, emoji) || !!talk?.offline} aria-pressed={c.thread?.reactions.some(r=>r.emoji===emoji&&r.userId===meId)} onClick={() => void reactToComment(c.id, emoji)}>{emoji} {c.thread?.reactions.filter(r=>r.emoji===emoji).length||""}</button>)}</div>}
                </div>
              </li>
            </Fragment>))}</ul>)}
            {talk && <WaitingTalk says={says} me={data.people.find((p) => p.id === meId)?.name ?? "You"} people={data.people} offline={talk.offline} locked={posting || !!discard || unfinishedComment} onEdit={(s) => void takeBack(s)} />}
            {goneComment && <p class="cm-gone"><span class="muted">Comment deleted</span> <Button size="sm" kind="ghost" onClick={() => void dropComment(goneComment, true)}>Undo</Button></p>}
            <div ref={listEnd} />
            {posting && <p role="status">Posting comment…</p>}
            {/* Always here: a line that comes with its words is not read out. */}
            <span class="sr-only" role="status">{postSaid === WAITS && !says.length ? "" : postSaid}</span>
            <ErrorNote error={postError} />
            {(canEdit || !!text.trim()) && (
              <div>{!canEdit && <p class="muted" role="status">You can only read this board now, so your comment can’t be posted. Copy your words if you still need them.</p>}<div class="cm-new">
                <MentionBox draft={commentWords} read={() => commentDraft.current} write={(words) => { if (!postingComment.current && !currentDiscard.current) { setWords({ text: words.text, marks: words.marks }); writing.typed(words.text); } }}
                  people={data.people} meId={meId} offer={!personal} disabled={posting} readOnly={!!discard || !canEdit} describedBy={[replyTo && "ts-reply-context", presenceRoom && "ts-writing", !personal && TOLD_LINE].filter(Boolean).join(" ") || undefined}
                  onCompose={composeComment} onSend={() => void post()} />
                <Button size="sm" icon="send" label="Post comment" onClick={() => void post()} disabled={!text.trim() || posting || unfinishedComment || !!discard || !canEdit} />
              </div><CommentWriters id="ts-writing" room={presenceRoom} taskId={task.id} meId={meId} />{replyTo && <p><span id="ts-reply-context" role="status">Replying to a comment{typeof parentAuthor === "string" && parentAuthor.trim() && parentExcerpt
                ? ` by ${parentAuthor} · “${parentExcerpt}”` : ". Parent context isn’t confirmed."}</span>{" "}
                <button type="button" class="btn ghost sm" disabled={posting || !!discard} onClick={() => { if (!postingComment.current && !currentDiscard.current) setReplyTo(null); }}>Cancel reply</button>
              </p>}{!personal && canEdit && <ToldLine draft={commentWords} tell={replyPerson(replyTo)} quiet={quietReply} people={people} meId={meId} disabled={posting || !!discard}
                onQuiet={(quiet) => { if (!postingComment.current && !currentDiscard.current) setQuietReply(quiet); }} />}{!personal && canEdit && <details class="set-disc"><summary>Mention someone</summary><label class="muted">Mention a teammate <select class="inp sm" aria-label="Mention teammate" value=""
                disabled={posting || !!discard || unfinishedComment} onChange={e => chooseCommentMention(e.currentTarget)}>
                <option value="">Choose a person…</option>{data.people.map(person => <option value={person.id}>{person.name}</option>)}
              </select></label></details>}</div>
            )}
          </div>
        </div>
      </Sheet>
      {showProposals && api.proposals && <TaskProposals key={JSON.stringify([account,workspace,task.projectId,meId,task.id])}
        id={task.id} actor={meId} tools={api.proposals} writable={canEdit} receiptStore={mergeReceipt}
        onClose={() => setShowProposals(false)} onApplied={(saved) => { setShowProposals(false); onSaved(saved); onClose(); }} />}
      {reviewDraft && canEdit && <ReviewedTaskEdits key={task.id} api={api} base={patchBase(reviewDraft)} draft={reviewDraft}
        onClose={() => setReviewDraft(undefined)}
        onFinishWithoutEdits={(latest) => { if (moreThanWords) { onSaved(latest); takeWords(latest); return; } setReviewDraft(undefined); retire(); }}
        onSaved={(saved) => { onSaved(saved); if (moreThanWords) { takeWords(saved); return; } setReviewDraft(undefined); onClose(); }} />}
      {hand.dialog}
      {held && (
        <BlockedMoveDialog title={task.title} columnName={data.board.columns.find((c) => c.id === column)?.name ?? column} blockers={held} holder={holderSays(data, meId)}
          onCancel={() => setHeld(null)} onConfirm={canForce(data.can) && !forceRefused ? () => void save(true) : undefined} />
      )}
      {deletionHere && (
        <Dialog title={refusing ? "Turn down this request?" : "Delete this task?"} sub={deletionHere.review?.title ?? (personal ? task.title : undefined)} width={420}
          onClose={deletionHere.phase === "sending" ? undefined : cancelDelete}
          footer={<><Button disabled={deletionHere.phase === "sending"} onClick={cancelDelete}>
            {deletionHere.phase === "expired" || deletionHere.phase === "unknown" ? "Close review" : "Cancel"}</Button>
            {(deletionHere.phase === "ready" || deletionHere.phase === "sending") &&
              <Button kind="danger" icon="trash" disabled={deletionHere.phase === "sending"} onClick={() => void remove()}>
                {refusing ? (deletionHere.phase === "sending" ? "Turning down…" : "Turn down") : deletionHere.phase === "sending" ? "Deleting…" : personal ? "Delete" : "Delete task"}</Button>}</>}>
          {deletionHere.phase === "loading" ? <p role="status">Checking the current shared task…</p>
            : deletionHere.phase === "expired" ? <p role="alert">The task or its shared records changed. Nothing was deleted. Close this dialog and review the task again.</p>
            : deletionHere.phase === "unknown" ? <p role="alert">Deletion wasn’t confirmed. Close and refresh the board to check whether the task is still there. Mini won’t send the request again.</p>
            : personal ? <><span class="muted">It is removed from your personal board on this device, with its comments. You can undo this for a moment afterwards.</span>{deleteNote && <p class="muted tb-surface-delete">{deleteNote}</p>}</>
            : refusing ? <div class="ts-refuse">
                <TextArea label={askerHears ? `Why? ${task.createdBy.name} is told (optional)` : "Why? (optional)"} value={why} rows={3} maxLength={WHY_MAX} disabled={deletionHere.phase === "sending"} placeholder="We can’t fit it in this month. Ask again in February." hint="Everyone who can open this board can read it too." onInput={setWhy} />
                <p class="muted">The task goes off the board for everyone{deletionHere.review?.commentCount ? `, with its ${deletionHere.review.commentCount === 1 ? "comment" : `${deletionHere.review.commentCount} comments`}` : ""}, and is not counted as done. {data.can.restore ? "Anyone who can edit the board can bring it back for 30 days." : ""}</p>
              </div>
            : <span class="muted">This removes the task for everyone, including {deletionHere.review?.commentCount ?? 0} {(deletionHere.review?.commentCount ?? 0) === 1 ? "comment" : "comments"}.{" "}
                {data.can.restore ? "Anyone who can edit the board can bring it back for 30 days. " : ""}Links to this task may change. Portal records the deletion in the organisation’s audit log.</span>}
        </Dialog>
      )}
    </>
  );
}
