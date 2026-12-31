import { addWorkspaceRule, readWorkspaceRules, removeWorkspaceRule, withWorkspaceRules } from "../core/workspace-rules";
import type { HeldReportReview } from "../core/work-run";
import { type Scheduler, nextRun, parseScheduleCommand } from "../core/scheduler";
import { registerBotSchedules, startControllerScheduler } from "./controllerSchedules";
import type * as reviews from "./controllerContextReview";
import type { ContextDraft } from "../core/context-preview";
import type { ContextReview } from "../core/context-review";
import type { BotPrecheck } from "../core/bot-precheck";
import { BOT_STUDIO_FIELDS } from "../core/bot-fields";
import type { BotLooks } from "../core/bot-looks";
import type { BotUpdate } from "../core/bot-updates";
import type { LookActions } from "./controllerLooks";
import { hostScheduleOf } from "../core/bot-engine";
import { scheduleTriggerOf } from "../core/bot-schedules";
import { scheduledRuns, type ScheduledRun } from "../core/schedule-queue";
import { expandSlashTemplate } from "../core/skills";
import { loadFileCommands } from "../core/file-commands";
import { netSnapshotDiffs, snapshotName, snapshotRefs } from "../core/snapshots";
import { refreshBg } from "../core/bg-tasks";
import { activeHandoffScope } from "./handoffScope";
import { answerParam } from "../core/usedIn";
import { SEAM_CHAT_GONE, SEAM_ITEM_GONE, seamItemOf, showSeamItem } from "./chatPlace";
import type { ProjectDraftReview } from "./ProjectDraftChoice";
import type { ReviewFixOutcome } from "./PlanReviewCards";
import { playbookScopeKey, watchPlaybookScope } from "./playbookScope";
import type { TaskGraph, GraphProgressObservation } from "../core/task-graph";
import type { SavedProgress } from "./SavedAgentProgress";
import type { ProgressRecipient } from "./GraphProgressSenderReview";
import { progressSendJournal } from "./graphProgressSend";

/** The task-graph engine, loaded the first time a chat shows or runs a plan. */
const taskGraphs = () => import("../core/task-graph");
// UI-side state for the Agent app: conversations, runs, the session (with its follow-up queue), composer options.
// The state's types live in uiState.ts; the bot actions (Bot Studio, responsibilities, Save as recipe) in
// controllerBots.ts; images, rewinding a turn and bot schedules have pure helpers of their own.
import { indexedSearchKeys, isMiniError, parseSource, type BesideView, type InitInfo, type Mini, type SourceRef } from "@mini/sdk";
import { besideChipId, besideRows, noteChip } from "./besideChips";
import { attachBesideItem } from "./besideItems";
import { findNotes, noteChipId } from "./noteMentions";
import { clearSelection, readSelection, writeSelection } from "./restore";
import { editKept, estimateTokens, keptLines, shouldCompact } from "../core/compact";
import { RunSlots, remoteSteers, type RemoteCommand } from "../core/control";
import { createGoal } from "../core/goal";
import { goesOnByItself } from "../core/after-restart";
import { lacksAccount, spelledAs, workspaceIn } from "../core/workspaceId";
import { worksElsewhere } from "../core/worksIn";
import { discardInterruptedRun, findInterruptedRuns, settleSent } from "../core/resume";
import { MAIN_BRANCH_ID, branchForRegenerate, branchFromItem, forkConversation, historyFromThread, putBackBranch, removeBranch, renameBranch, switchBranch } from "../core/branch";
import { directionName } from "./run/branches";
import { BRANCH_REASONS } from "./map/words";
import { replyText } from "../core/chat-export";
import { type BranchCompare, type CompareChoice, compareChoices, loadBranchCompare } from "./run/compare";
import { RECEIPT_APPS, type ReceiptReview } from "../core/receipt";
import { receiptState, saveReceipt, undoReceipt } from "../core/receipt-save";
import { NOTE_LINES, noteFileChange, noteMine, rewindFiles, type RewindFilesOptions } from "../core/rewind-files";
import { findCheckpointForItem } from "../core/branch";
import { replyAppSteps, replyStays, turnOf } from "../core/reply-undo";
import type { Stay } from "../core/going-back";
import { tellTakeBack, toldSteps, type TellTakeBack } from "../core/replay-tell";
import type { NightCrewHost } from "./nightCrewDesk";
import { AgentSession, errMessage, loadEngine, type Admit, type FollowUp, type Queued, type SessionState } from "../core/session";
import { playbookRunOptions } from "../core/playbook-run";
import { pageFrom, pdfFrom } from "../core/sources";
import { ATTACHMENT_RETRY_REVIEW, attachmentRetryNeedsReview } from "../core/resilience";
import type { PreparedPlaybookRun } from "../core/playbooks";
import { MAX_ATTACHMENTS, MAX_PREFILL, NEW_CHAT, hasLaunch, mergeAttachments, parseAgentsLaunch, parseLaunch, stricterMode, type Launch } from "../core/launch";
import { bookmarkPicksFrom, fileMatchesFrom, historyPicksFrom, linkChipText, pageMatches, fileNameOf, fileSearchQuery, fileSearchSource, currentPage, openTabsFrom, openPdfError, openPdfName, pdfAttachText, pdfSource, tabReadError, tabReadErrors, tabReadRetryable, tabText, videoChipText, videoReadError, PAGE_SUMMARY_PROMPT, VIDEO_SUMMARY_PROMPT, type FileMatch, type OpenTab, type TabFailure, type PagePick } from "./composerAdd";
import { answerIcons, iconSourceOf } from "./answerIcons";
import { keptMemoryParam, notesMemoryView } from "../core/kept";
import { claimCrossing } from "../core/customs-arrival";
import { PROJECT_GONE, chatFor, projectGone, wholeWorkspace } from "../core/askElsewhere";
import { CABLE_SOURCE, cableText } from "../core/cable";
import { SEAM_SOURCE_DRAFT } from "../core/seam-box";
import { fileText } from "../core/fileText";
import { splitFiles } from "../core/files";
import type { ChatForget } from "../core/memory/engine";
import { lazyMemoryEngine, type LazyMemoryEngine } from "../core/memory/lazy";
import { HALLWAY_REFUSAL, isHallway, roomFields, roomFromShell, roomOfContext, writeRoom, type RoomTag } from "../core/memory/rooms";
import { noteCustomsLab } from "../core/customs-lab";
import { PASTE_MIN_WORDS, PasteProbe, matchSources, pasteCrossingWithPanes, turnSources, type PaneAnswer, type PasteCrossing, type PasteMatches } from "../core/customs-paste";
import { notePanes } from "../core/customs-panes";
import { MAX_DETAIL, MAX_TEXT } from "../core/memory/limits";
import { readMemorySwitch, setMemorySwitch } from "../core/memory/switch";
import { admittedFrom, bringKeptAcross, movedTotal, movedWords, sendBack, undoSendBack, type Moved } from "../core/customs-results";
import { MAX_CUSTOMS_NOTE, type CustomsStop, cleanCustomsNote, cleanStop, crossingAskedText, crossingDoneText, crossingQuestion, crossingRefusedText } from "../core/memory/customs";
import { copyText, setStainClipSource } from "./copy";
import type { ImportSummary, MemoryContext, MemoryType, SaveResult, ScopeKind } from "../core/memory/types";
import { importWords } from "../core/memory/importText";
import { pickEasyModel } from "../core/easy-steps";
import { backupOptions, easyOptions, readSettings, type FollowUpChoice } from "../core/settings";
import { liveBoardOptions, requestBoard } from "../core/liveboard";
import type { LiveBoardOptions } from "../core/liveboard/types";
import { boardForgetter } from "../core/liveboard/forget";
import { boardStatus } from "../core/liveboard/view";
import { boardPane, CANVAS_APP, choiceOf, CONTINUE_TEXT, hasChoice, runLive, stripRun, type BoardChoice } from "./boardModel";
import { nightCrewOn } from "../core/nightcrew";
import { asSkills, parseSlash, skillAttachment, skillContext, usable as usableSkills } from "../core/skills";
import { fillSkillInputs, skillInputs } from "../core/skillSteps";
import { matchesRunSkillRead } from "../core/skillUse";
import { DRAFT_MAX_TOKENS, MAX_PROMPTS, checkDraft, checkSteps, draftRequest, parseDraft, readSentence, saveRefusal, sentenceRequest, skillName, templateDraft, type SkillDraft } from "../core/skillDraft";
import { notInUse } from "../core/skillChoices";
import { canTeach, chatRequest, chatTemplate, cleanDraft, finishedRuns, leftOutLine, lessonOf, withoutPrivate } from "../core/skillFromChat";
import { setHintState, toolActions, type HintState, type HintStore, type SkillOffer } from "../core/skillHints";
import { AgentStore, K, LEAVING_LEASE_MS, leavingOver, type LeavingChat, QUEUED_FRESH_MS, convSummary, jsonBytes, runSummary, sha256Hex, titleFrom, updateKv } from "../core/store";
import { editTranscript } from "../core/reviewed-edit";
import { BRING_WORDS, bringChat } from "../core/chatBring";
import { CATCH_UP, CATCH_UP_CHARS, carryChat } from "../core/team/carry";
import type { Checks } from "../core/team/checks";
import type { SharedChat, SharedCopy } from "../core/team/shared";
import { readChatWithRuns } from "../core/recall";
import { dropAnswer, dropChatAnswers, keepAnswer, keptWords, readKeptAnswers, type KeptAnswer } from "../core/kept-answers";
import { leftOut } from "../core/stored";
import { BUILTIN_TEMPLATES, UI_SLASH_COMMANDS, parseGoalCommand, savedPrompt, savedPromptOf } from "../core/templates";
import { stableStringify } from "../core/stall";
import { CHAT_PRESETS, type ChatMode } from "../core/chat-mode";
import { restOf } from "../core/plan-check";
import { editedSteps, planFirstFor } from "../core/plan-first";
import { INTERACTION_MODES, type ActionInfo, type AgentEvent, type AgentPlatform, type BudgetQuestion, type ChatMark, type ChatSchedule, type ContextAttachment, type Conversation, type ConversationSummary, type InteractionMode, type Mode, type ModelInfo, type ModelMessage, type PermissionRule, type PinnedContextItem, type PlanArtifact, type PromptTemplate, type RewindFilesResult, type RewindPlanStep, type CompleteRequest, type Run, type RunOwnerView, type RunStatus, type RunSummary, type Thinking, type TodoItem, type RunContext, type RunOptions, type SkillInfo, type WorktreeInfo } from "../core/types";
import { SIDE_CONTEXT_MAX, type SideAnswer, askAside, sideTranscript } from "../core/side-chat";
import { type AsideWall, asideHeldLine, asideWall } from "../core/customs-aside";
import { asActions, asModels, asProviderGroups, modelFor, modelKey, parseModelKey, windowFor } from "../platform/common";
import { createUiPlatform } from "../platform/ui";
import { createMailPort, type BotMailPort } from "../platform/mail";
import type { ControllerMail } from "./controllerMail";
import type { ControllerWork } from "./controllerWork";
import { HealthActions, type NoticeRead } from "./controllerHealth";
import { SkillAddActions } from "./controllerSkillAdd";
import { ideaUntouched } from "@mini/types";
import { MarkActions } from "./controllerMarks";
import { IdeaActions } from "./controllerIdeas";
import { SkillKeepActions } from "./controllerSkillKeep";
import { PROMPT_LIMITS } from "../core/promptLibrary";
import { PromptActions } from "./controllerPrompts";
import { SaidActions } from "./controllerSaid";
import { SetupActions } from "./controllerSetups";
import { appSetupId, chatOfApp } from "../core/harness/app";
import { setupForTask } from "../core/harness/board";
import type { TaskWords } from "../core/harness/pick";
import { PanelActions } from "./work/panelActions";
import { turnTo } from "./work/deck/side";
import { HookActions } from "./controllerHooks";
import { RuleActions } from "./controllerRules";
import type { AnswerCompareActions } from "./controllerAnswerCompare";
import type { ModelCheckActions } from "./controllerModelCheck";
import type { DiagnoseActions } from "./controllerDiagnose";
import type { TeamBotActions } from "./controllerTeamBots";
import { prices, type PriceTable } from "../core/pricing";
import { usageAdvice, usageQuestion, type UsageAdvice } from "../core/usage-advice";
import { makeRoom } from "../core/context-fill";
import { sessionWaste, type WasteReport } from "../core/session-waste";
import { BOT_NAME_MAX, keepTriggerMakers } from "../core/bot-limits";
import { botOffer, type BotMatch, type BotProposal } from "../core/bot-offer";
import type { Setup } from "../core/setups";
import { SkillEditActions } from "./controllerSkillEdit";
import type { BackgroundActions } from "./controllerBackground";
import type { IssueChange } from "../core/run-health-issues";
import { teamScope } from "./workScope";
import { checkRules, resolveRules, rulesKeptAcrossAudience, type AcceptsFrom, type WorkRules } from "../core/work";
import type { EffortLevel } from "@mini/kit";
import { EFFORT_INFO, EFFORT_KEY, EFFORT_LEVELS, effortFor, isEffort, thinkingFor } from "./effort";
// Bot actions load with their first use (a bot in the list, the Studio), so a chat-only boot does not carry them.
import type { BotActions, RecoverBotOptions } from "./controllerBots";
import { expressionOf, scheduleSuggestion } from "./bot";
import type { PlaybookActions, SharedPlaybookSelection } from "./controllerPlaybooks";
import { readGathered } from "./askSetReads";
import { IMAGE_ERRORS, MAX_IMAGES, blobOf, imageAttachment, imageFromOutput, imageLabel, readImage, uniqueLabel } from "./images";
import { OFFICE_ATTACH, isPdfFile, isTextFile, pdfFile, officeLabel, officeReadError, readOfficeFile } from "./officeText";
import { botOwned, settledToast } from "./attention";
import { sendReviewToEditor, toast, toastOpenRun } from "./common";
import { LIVE_POLL_MS, WAKE_DEBOUNCE_MS, foreignRunProgressed, needsLivePoll, nextPollDelay, viewVisible, type LiveInputs } from "./livesync";
import { rewindTo } from "./rewind";
import { waiting } from "../core/change-set";
import type { ChangeSet } from "../core/change-set";
import type { ChangeSetActionResult, ChangeSetDeps } from "./changeSetActions";
import type { Address, GitDiff, GitMerged, GitStatus } from "@mini/types";
import { reviewRequest } from "./askBridge";
import { actionMessage, type SurfaceActed, type SurfaceShown } from "../core/surface";
import { keptChange, noteGroupUndone, putGroupBack, type MadeChange, type TogetherChange } from "../core/together";
import { leaveOff } from "../core/together-run";
import { LiveSurfaces } from "./liveSurfaces";
import { createSurfaceWaits } from "./surfaceModel";
import { readOnDisk, worldAt, type DiskRead, type WorldAt, type WorldCache, type WorldCut } from "../core/replay-world";
import { ghostRewind, ghostShownText, type GhostSent } from "../core/replay-ghost";
import { NOTE_LOOK_SENT, NOTES_APP_ID, noteLookOf } from "../core/replay-note-look";
import { keptCopies, letGoBeforeScope, letGoCopies, letGoCopiesBefore, letGoScope, undoLetGoAll, type KeptCopies, type LetGoBeforeScope, type LetGoDone, type LetGoResult, type LetGoScope, type LetGoUndo } from "../core/replay-copies";
import { checkTakeBack, stepTakeBackScope, takeBackStep, undoTakeBack, type StepTakeBack } from "../core/replay-step";
import { checkRewindToStep, rewindToStep, rewindToStepScope, undoRewindToStep, type RewindToStep } from "../core/replay-to-step";
import { checkAppTakeBacks, runAppTakeBacks, undoAppTakeBacks, type AppTakeBackCheck, type AppTakeBackDone, type AppTakeBackRun, type AppUndoRun } from "../core/replay-to-step-apps";
import { runInverse, stepInverseScope, wayBack, type InverseOutcome, type StepInverse, type StepInverseScope } from "../core/replay-inverse";
import type { UndoHint } from "../core/undo-hint";
import { byThePerson, type UndoPlatform } from "../core/going-back";
import { reapplyScopeFiles, snapshotLabel, type ReapplyResult } from "../core/replay";
import { leashLedgerParams, reportRewound, stepsOfApps, stepsOfFiles, type RewoundStep } from "../core/replay-leash";
import { RUN_WORDS, chatOfRun, parseReplayRunLaunch, placeOfRun, topRun } from "../core/replay-ledger";
import { PEEK_RUNS_READ, PEEK_WORDS, branchRunIds, branchView } from "../core/replay-peek";
import { peekStepFiles, type PeekStepFiles } from "../core/replay-peek-files";
import { dropStepUndo, forgetStepUndos, liveStepUndo, pushStepUndo, runStepUndo, stepUndoLadder, stepUndoRecord, stepUndoneLine, type StepUndoKind } from "../core/replay-step-undo";
import { addMark, removeMark, type AddMarkResult } from "../core/checkpoints";
import { checkRewindApps, forgetRewind, parseReplayLaunch, previewReplay, replayLocked, replayOn, replayStepIn, rewindToMessage, undoRewind, type ReplayHost, type ReplayPreview, type RewindChoice, type RewindOutcome, type UndoOutcome } from "./replayModel";
import type { ChangeScope } from "./changes";
import { evaluatePermissionRules } from "../core/permissions";
import { FolderWatch, libraryTarget, refusedAccess, type FolderWord } from "./accessTaken";
import { projectFoldersFrom } from "../core/project-folder";
import { DIRTY_MAIN_REFUSAL, movedAwayNote, threadMovedAwayNote, UNSAVED_MOVE_NOTE, validBranch, worktreeBranchName, worktreeConversation } from "../core/worktree";
import { SETUP_OUTPUT_CHARS, WORKTREE_CONFIG_PATH, parseWorktreeConfig, readSeeded, setupCommand, setupHash, setupTrusted, withSetupTrusted, worktreeSeedOn, type WorktreeSeedChoice, type WorktreeSeedPlan } from "../core/worktree-config";
import { MAX_PASTED, WASH_KEEP_MS, liveWashes, rootRunId, sentRecipients, stainItems, stainOn, swapChoices, takeBackWash, unwashValue, vouchPicked, vouchedForHost, washableBy, washedForHost, vouchValue, washKey, washShelf, washValue, type KnownRecipients, type ShelfAddress, type VouchSaid, type WashEntry, type WashRecord } from "../core/stain-wash";
import { stainForHost } from "../core/stain";
import { CLIPBOARD_VIA, STAIN_CARRY_KEY, cleanCarried, moveCarriedIn, rememberCarried, type CarriedSpot } from "../core/stain-carry";
import { forgetAllCarriedIn, forgetCarriedIn, newUndoId, restoreCarriedIn, writtenRows, type WrittenRow } from "../core/stain-notes";
import { chatStainTable, clipFlavour, clipValues, readClipFlavour } from "../core/stain-clipboard";
import { FILE_SWAP_MAX_BYTES, MAX_COPIES_ALL, NOTE_UNDO_MS, fileCopyOf, filesReadText, isFilesRevision, noteOf, stainCopies, swapInNote, sweepSaid, type StainCopies } from "../core/stain-copies";
import { STAIN_SENT_KEY, cleanStainSent, forgetStainSent, loadStainPeople, rememberStainSent, stainAddress, stainPeopleKey, stainSentIn, type StainSentEntry } from "./stainKnown";
import { STAIN_KEPT_KEY, cleanStainKept, forgetStainKeptChat, keepRunStain, keptRecords, type StainKeptEntry } from "./stainKept";
import { KeptStainList, pageStorage } from "./stainStorage";
import { postToShell, tellStainForgot, type ShellPost } from "./stainForgotTell";
import { NOTES_TRASH_ACTION, NOTES_TRASH_PAGE, spotView } from "./stainSpot";
import { answerStainMoved, watchStainMoved, type StainMoved } from "./stainMovedHeard";
import { watchStainShellForgot } from "./stainShellForgot";
import { UNSENT_EVENT, UNSENT_MAX_BYTES, UnsentStore, bothSignals, broadcastSignal, hostSignal, isEmpty, usable, type Fence, type LostRecord, type Resolve, type UnsentContent } from "./unsent";
import { LEAVING_MS, canUndoDelete, foreignLiveRun, foreignRunWords, usageLast7Days, type ForeignRun, type AgentFocus, type AttachSource, type ContextMeter, type DeleteChoices, type DeleteOutcome, type DeletePreview, type MemorySheetState, type ProjectChoice, type QueuedTask, type RecoveredDraft, type UiState, type SkillOfferUi, type BotCancelState, type BotStudioTab, type ChatFilter, type InspectorTab, type StainFileSwap } from "./uiState";
import { askPair, askProjectNames, projectNamesOn } from "./projectNames";
import { placesOf } from "./places";
import { teamChatsFor } from "./team/look";
import { chatKinFrom } from "./sidebar";

export * from "./uiState";

const STOP_KEY = K.stop;
/** While the Tasks view is open, a burst of run events refreshes it once, this long after the last one. */
const TASKS_REFRESH_MS = 300;
/** How often a streaming reply redraws the rest of the view; its own message redraws on every token (`subscribeRun`). */
export const STREAM_NOTIFY_MS = 120;
/** Said when a kept message was admitted into a run that may have taken it: only the person can say what happened. */
const UNRESPONSIVE_SEND = "The view that handed that message to a run stopped responding without letting it go: it may still be running it, and would go on when it wakes. Restoring it may send it twice; saying it was sent may lose it if that run fails. Check the chat, then confirm with “Restore anyway” or “It was sent” under its warning.";
const UNCERTAIN_SEND = "That message was handed to a run that may have sent it (or may still be sending it, in a view that is not responding). Check the chat, then choose “It was sent” or “Not sent: restore”.";
/** The new chat's typed words are saved this long after the last keystroke (structural changes are saved at once). */
const SLOT_SAVE_MS = 400;
/** A chat's typed words are saved this long after the last keystroke; ones storage did not take, again after this long at first. */
const DRAFT_SAVE_MS = 600;
const DRAFT_RETRY_MS = 3_000;
const DRAFT_NOT_SAVED = "What you typed here could not be saved yet. Mini keeps trying while this window is open.";
/** A new chat that became a chat is read again after these delays if its saved copy cannot be read. */
const BIND_RETRY_MS = [300, 1_000, 3_000];
const idleSession = (): SessionState => ({ running: false, queue: [] });
/** "1 change", "3 changes". */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** A session whose messages may still go out on their own: a turn going (or waiting for a slot), or a steer admitted. */
const busySession = (st: SessionState) => st.running || !!st.steered?.length;
/** How long a cancel of a queued bot message waits before asking for the bot's claim again (`cancelBotQueued`). */
const BOT_CANCEL_RETRY_MS = 25;
/** The bot's unsent message to show: one a run already admitted (its outcome unknown) before any never handed to a run. */
const pendingOf = (outbox: unknown): Queued | undefined => {
  if (!Array.isArray(outbox)) return undefined;
  // One being moved into Unsent messages (`transfer`) is no longer the journal's to show: its move settles it.
  const live = (outbox as Queued[]).filter((q) => !!q && !q.transfer);
  return live.find((q) => q.admitted) ?? live[0];
};
/**
 * Whether the thread already shows the message of saved copy `q`: a turn from the person has the same words and was sent
 * after the copy was made. The thread has its own way back for it (Retry, Continue), so the copy is not shown (an older
 * one left by a stop that used to save one). Any such turn counts, not only the last: the copy stays in storage (only the
 * person's Restore or Clear ever deletes one), so judging by the last turn alone would bring it back, and block sending,
 * as soon as the person sent something else.
 */
const shownInThread = (conv: Conversation, q: Queued): boolean => {
  // A copy that cannot be placed in time, or a bot's journaled message, is never judged: it stays shown.
  const madeAt = q.queuedAt;
  if (q.id.startsWith("out_") || madeAt === undefined) return false;
  const words = q.text.trim();
  return conv.items.some((it) => it.kind === "user" && it.at >= madeAt && it.text.trim() === words);
};
/** The stable operation id of the move of journaled bot message `journalId` into Unsent messages, and its record's id:
 *  every retry and every recovery of that move finds the same record, so it is never restored twice. */
const transferOf = (journalId: string) => `xfer_${journalId}`;
const withoutTransfer = ({ transfer: _t, ...q }: Queued): Queued => q;
/** Said when restoring a bot message a run already admitted without the person saying it was not sent. */
/** A chat whose deletion stopped part way: it stays listed (its record names what is left to clean up) until it is finished. */
const INTERRUPTED_DELETE = "Deleting this chat did not finish. Delete it again to finish removing it.";
const ADMITTED_SEND = "A run had already started on this message, so it may have been sent and its actions may have run. Check the chat and what the bot changed, then say whether it was sent before restoring it.";

/** The person's own prompt templates (this app's storage for the person). */
const TEMPLATES_KEY = "ui:promptTemplates";
const isPrompt = (t: unknown): t is PromptTemplate => !!t && typeof (t as PromptTemplate).name === "string" && typeof (t as PromptTemplate).body === "string";
/** The answers the person kept (core/kept-answers.ts). */
/** After a removal that failed, or one another view began: how long until this view looks again. */
const LEAVING_RETRY_MS = 30_000;
const KEPT_ANSWERS_KEY = "ui:keptAnswers";
const MAX_TEMPLATES = PROMPT_LIMITS.count;
const MAX_PINS = 20;
const MAX_RULES = 100;
const partId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
/** The settings a bot run never changes (it holds the bot's claim): saved from this view, they win over a run's older copy. */
type BotSettings = Partial<Pick<Conversation, (typeof BOT_STUDIO_FIELDS)[number]>>;
/** A new chat's unsent draft taken out of the new-chat slot: its text, the version it was at, and its chips. `recId` is
 *  its saved copy (`RecoveredDraft`, owned by this view) while it waits for its chat, so a reload or a failed first run
 *  does not lose it; the same record follows it into its chat (`bind`) or back into the new-chat slot. */
type ChangeSetModule = typeof import("./changeSetActions");
type ReviewModule = typeof reviews;
type HeldDraft = { text: string; rev: number | undefined; chips: ContextAttachment[]; recId?: string };
export type GoalModelReview = {
  chatId: string; goalId: string; revision?: string; scope: string; navigation: number;
  from: string; to: string; fromLabel: string; toLabel: string; limits: string;
};
type SendOptions = { literal?: boolean; how?: FollowUp; attachments?: ContextAttachment[]; fromDraft?: boolean; contextReview?: ContextReview; /** Live board (labs): board choices for this message's run; absent, the composer's are used. */ board?: BoardChoice; /** What the person typed into the skill's card (`SkillAsk`): its `{{inputs}}`. */ skillValues?: Record<string, string>; /** The setup a new chat was on when this was sent. */ setup?: Setup; /** The project folder a new chat was given (core/project-folder.ts). */ projectFolder?: string; /** The person sends a message of their own again (`RunOptions.asked`); `fromDraft` says it for the message box. */ asked?: boolean };
const sameSettings = (c: Conversation, edits: BotSettings) => (Object.keys(edits) as (keyof BotSettings)[]).every((k) => JSON.stringify(c[k] ?? null) === JSON.stringify(edits[k] ?? null));

/** The name of the app's own host event (`app.event`) by which a pane tells the others a run started, ended or was steered. */
/** A plain object (an action's answer, read without trusting its shape). */
/** A PDF's words as a chip, with the way back to the PDF when its path is known. */
const fileChip = (label: string, text: string, from: SourceRef | undefined): ContextAttachment => ({ kind: "file", label, text, untrusted: true, ...(from ? { from } : {}) });
const isPlainRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** The error code a thrown error or a refused answer carries (`conflict`), if any. */
const errorCodeOf = (v: unknown): unknown => {
  if (!isPlainRecord(v) && !(v instanceof Error)) return undefined;
  const r = v as { code?: unknown; error?: unknown };
  return r.code ?? (isPlainRecord(r.error) ? r.error.code : undefined);
};

const LIVE_EVENT = "agent.live";
/** The `app.event` the host sends this app's views when Remote sends the agent a prompt (crates/mini-host/src/remote.rs). */
export const REMOTE_PROMPT_EVENT = "agent.remote.prompt";
/** How long after a Remote prompt the view keeps looking for its chat, before the chat itself says it is live. */
export const REMOTE_EXPECT_MS = 20_000;
/** Where the view keeps whether it follows chats Remote prompts (a per-device convenience). */
const FOLLOW_REMOTE_KEY = "mini.agent.followRemote";

function readFollowRemote(): boolean {
  try {
    return typeof localStorage === "undefined" || localStorage.getItem(FOLLOW_REMOTE_KEY) !== "0";
  } catch {
    return true;
  }
}

/** A prompt Remote sent: which chat it is for (unknown for a new chat until it appears) and what the view did about it. */
interface RemotePrompt {
  since: number;
  until: number;
  known: Set<string>;
  target?: string;
  opened?: string;
  /** Remote's own Follow toggle: false asks this view not to switch chats for this prompt. */
  follow: boolean;
}

/**
 * Agent panes that share an origin wake each other at once over a BroadcastChannel. App frames are sandboxed with opaque
 * origins, where it reaches no other frame: there the host's `app.event` (`announce`) is what wakes them. Only inside an
 * app frame (tests and standalone pages run several controllers in one process, which must not wake each other).
 */
function openLiveChannel(onMessage: () => void): BroadcastChannel | undefined {
  try {
    if (typeof window === "undefined" || window.parent === window || typeof BroadcastChannel === "undefined") return undefined;
    const ch = new BroadcastChannel("mini.agent.live");
    ch.onmessage = () => onMessage();
    return ch;
  } catch {
    return undefined;
  }
}

/** Stain (labs, round one hundred and fifty-eight): the channel the Agent's views of one origin tell each other a keep on. */
export const STAIN_KEPT_CHANNEL = "mini.agent.stain";

/**
 * Stain (labs, round one hundred and fifty-eight): the word a view sends its other views when a run (or a paste) of its kept
 * a value that changed storage, and the only one it hears: the workspace and nothing else, never a value, site or text.
 */
export function stainKeptWord(data: unknown): string | undefined {
  return stainKeptWordOf(data)?.workspace;
}

/**
 * Stain (labs, round one hundred and sixty-one): the name of the app's own host event (`app.event`) that carries the same
 * word across the Agent's sandboxed frames, whose opaque origins no BroadcastChannel crosses (as the unsent list's
 * announcements do, `hostSignal`).
 */
export const STAIN_KEPT_EVENT = "agent.stain.kept";

/**
 * The word as heard (round one hundred and sixty-one): its workspace, and the short id the view that sent it gave it, so a
 * view that hears both copies (the channel's and the host's), or its own word back from the host, reads once. A word with
 * no id (a view of round one hundred and fifty-eight) is still heard; one whose id is not a short plain string is not.
 */
export function stainKeptWordOf(data: unknown): { workspace: string; id?: string } | undefined {
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined;
  const w = data as { v?: unknown; kind?: unknown; workspace?: unknown; id?: unknown };
  if (w.v !== 1 || w.kind !== "stain-kept" || typeof w.workspace !== "string" || w.workspace.length > 512) return undefined;
  if (w.id === undefined) return { workspace: w.workspace };
  if (typeof w.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(w.id)) return undefined;
  return { workspace: w.workspace, id: w.id };
}

/** How long a view remembers a word's id (its own or one heard), and how many at most. In memory only. */
export const STAIN_WORD_ID_MS = 60_000;
const STAIN_WORD_IDS_MAX = 64;

/**
 * The Agent's views of one origin tell each other a Stain keep (round one hundred and fifty-eight) over a BroadcastChannel,
 * only inside an app frame, as `openLiveChannel` (tests and standalone pages run several controllers in one process); none
 * where there is no BroadcastChannel. Sandboxed frames with opaque origins reach no other frame this way.
 */
function openStainChannel(onWord: (data: unknown) => void): BroadcastChannel | undefined {
  try {
    if (typeof window === "undefined" || window.parent === window || typeof BroadcastChannel === "undefined") return undefined;
    const ch = new BroadcastChannel(STAIN_KEPT_CHANNEL);
    // (Node's channel would keep a process alive, as in tests; a browser's has no `unref`.)
    (ch as { unref?: () => void }).unref?.();
    ch.onmessage = (e: MessageEvent) => onWord(e?.data);
    return ch;
  } catch {
    return undefined;
  }
}

/** Most characters of a page, file or terminal attachment that go with a message. */
export const ATTACH_MAX_CHARS = 40_000;

/** What restoring a checkpoint's files did (or, for a dry run, would do). `steps` is the plan, file by file. */
export type RestoreFilesResult = Pick<RewindFilesResult, "restored" | "errors"> & Partial<Omit<RewindFilesResult, "restored" | "errors">> & {
  steps?: RewindPlanStep[];
  /** The file changes are known, but updating the chat's record could not be confirmed. */
  recordWarning?: string;
};

/** The draft call is given up after this long and the template is used. */
const SKILL_DRAFT_MS = 60_000;
/** A draft reply is read this far. */
const SKILL_REPLY_MAX = 60_000;

/** Why the host refused to save the skill, in words for the person. */
function skillSaveError(e: unknown, name: string): string {
  const r = saveRefusal(e);
  if (!r) return errMessage(e);
  if (r.kind === "name_taken") return `A skill named ${name} already exists. Change the name and try again.`;
  if (r.kind === "limit_reached") return "Your skills folder is full (100 skills). Remove one to save another.";
  return r.message;
}

/** What Undo under a reply would do (`Controller.checkReplyUndo`). */
export interface ReplyUndoCheck { apps: AppTakeBackCheck; files?: RestoreFilesResult; stays: Stay[] }
/** What it did: the apps where changes went back, what stayed and why, and the files and notes. */
export interface ReplyUndone { apps: string[]; left: { title: string; reason: string }[]; files?: RestoreFilesResult; errors: string[] }

/** A move to a worktree, or a new worktree thread, stopped before its folder was made: another workspace came into view (rounds one hundred and fifty-four and one hundred and fifty-seven). */
class MovedAway extends Error {}

/** The code of a read that threw, only when it says the page cannot be read in this shell at all. */
const thrownCode = (e: unknown): { code?: string } =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "unsupported_role" ? { code: "unsupported_role" } : {};

export class Controller {
  readonly store: AgentStore;
  /** Labs (generative UI): the surfaces a run in this view waits on; their cards settle them (ui/SurfaceCard.tsx). */
  readonly surfaceWaits = createSurfaceWaits(() => this.set({}));
  /** Labs (live drawing): the cards that are drawn while the agent writes them (liveSurfaces.ts). */
  readonly liveSurfaces = new LiveSurfaces(() => Object.values(this.state.runs), () => this.set({}));
  /** The person's presses on a receipt's card (ui/ReceiptCard.tsx): their own changes, sent as Undo's are. No run and no model. */
  readonly receipts = {
    state: (r: ReceiptReview) => receiptState(this.byPress(), r),
    save: async (r: ReceiptReview, rows: Parameters<typeof saveReceipt>[2], again: boolean) => {
      const done = await saveReceipt(this.byPress(), r, rows, { now: Date.now, again });
      if (rows.length > done.failed.length) await this.tellNext(`The person saved these from the receipt card: ${done.saved.map((s) => `“${s.title}” in ${RECEIPT_APPS[s.app].name}`).join(", ")}.`);
      return done;
    },
    undo: async (r: ReceiptReview) => {
      const done = await undoReceipt(this.byPress(), r, { now: Date.now });
      await this.tellNext("The person took back what they had saved from the receipt card.");
      return done;
    },
  };
  /** Stain (labs, round one hundred and one): how this view tells Mini's window that a value was forgotten (tests replace it). */
  stainShellPost: ShellPost = postToShell;
  readonly memory: LazyMemoryEngine;
  /** The limit on runs at once, shared by every chat's session. */
  readonly slots: RunSlots;
  private sessionMap = new Map<string, AgentSession>();
  /** Prepared playbook runs by chat, loaded with the chat (`K.playbookRun`) so its runs keep the playbook's holds. */
  private readonly playbookRuns = new Map<string, PreparedPlaybookRun>();
  private draftSession: AgentSession | undefined;
  /** Sessions of new chats that started but whose chat does not exist yet, in the order they started. */
  private pending: AgentSession[] = [];
  /** A conversation event that may be a waiting new chat's first save: events do not say which session made them, so it
   *  waits here until a session itself reports that id (`onSession`, `claimFor`). */
  private unclaimed = new Map<string, Conversation>();
  /** Opens waiting for one of those chats to be claimed (`whenClaimed`), woken whenever the waiting new chats change. */
  private claimWaiters: (() => void)[] = [];
  /** Waiting for sessions to go quiet (`quiesce`), woken on every session state change. */
  private sessionWaiters: (() => void)[] = [];
  /** Bumped on every switch of the open chat: an `open` that finishes after a newer switch does not show its chat. */
  private navSeq = 0;
  /** The chat `open` went to last (it may still be being read). */
  private navTo: string | undefined;
  /** The chat the page brings on screen itself, not the person: the last one, at the start or in another workspace (no id: none yet). */
  broughtBack?: { id?: string };
  private skillListSeq = 0;
  /** Bumped when the skill offer's card appears, moves on or goes away: a draft that finishes after that does not show. */
  private skillOfferSeq = 0;
  /** Stops the draft call when the card goes away (or after `SKILL_DRAFT_MS`). */
  private skillOfferAbort: AbortController | undefined;
  /** Bumped on every publication of `failedSend`: a journal read that finishes after a newer one never shows (`showJournal`). */
  private failedSendGen = 0;
  /** The attachment chips of chats that are not open (`undefined` is the new chat): they belong to that chat's draft. */
  private chipsOf = new Map<string | undefined, ContextAttachment[]>();
  private lastQueued = "";
  private queuedWrite: Promise<void> = Promise.resolve();
  /** Bounded LRU cache of settled chat snapshots (conv + completed runs) for sub-ms repeat chat switching. */
  private readonly chatCache = new Map<string, { conv: Conversation; runs: Record<string, Run>; failedSend: Queued | undefined; at: number }>();
  private readonly seenInSession = new Set<string>();
  /** Runs taken out of the queue on the Tasks page (AGT-11): the session holding each one's message, and that message. */
  private removedQueue = new Map<string, { sess: AgentSession; messageId: string }>();
  private quietRunCheck = new WeakMap<Run, number>();
  private async pollBackgroundOutput(run: Run, opening = false): Promise<Run | undefined> {
    if (!run.bgTasks?.some(task => task.state === "running")) return run;
    const bgTasks = run.bgTasks.map(task => ({ ...task }));
    let changed = false;
    for (const [index, task] of bgTasks.entries()) {
      if (task.state !== "running") continue;
      const before = run.bgTasks[index];
      try { await refreshBg(this.platform, task); }
      catch (e) { if (!opening) throw e; continue; }
      if (task.state !== before.state || task.outputCursor !== before.outputCursor ||
          task.exitCode !== before.exitCode || task.tail !== before.tail) changed = true;
    }
    if (!changed) {
      // A quiet process can outlive its run in another window. Avoid fetching a large
      // record on every Inspector tick, and leave the live session's draft alone.
      const session = this.state.sessions[run.conversationId];
      if (session?.running && session.runId === run.id) return run;
      const now = performance.now();
      if (!opening && now < (this.quietRunCheck.get(run) ?? 0)) return run;
      const latest = await this.store.getRun(run.id);
      if (latest) this.quietRunCheck.set(latest, now + 10_000);
      return latest;
    }
    // Only output changed. A late poll must never replace a newer result or resurrect a deleted run.
    const next = { ...run, bgTasks };
    const kv = this.platform.store;
    if (kv.compareExchange && !await kv.compareExchange(K.run(run.id), run, next)) return this.store.getRun(run.id);
    return next;
  }

  async refreshBackgroundTasks(run: Run, killId?: string) {
    if (killId) await this.platform.bgKill?.(killId);
    const next = await this.pollBackgroundOutput(run);
    if (next === run || this.state.runs[run.id] !== run) return;
    const runs = { ...this.state.runs };
    if (next) runs[run.id] = next;
    else delete runs[run.id];
    this.set({ runs });
  }
  private platform: AgentPlatform;
  /** Chats run side by side, so more than one run can wait at its budget: each question has its own answer. */
  private readonly budgetResolves = new Map<BudgetQuestion, (a: "continue" | "stop") => void>();
  private listeners = new Set<() => void>();
  /** Who draws one run's streamed text: updated once per frame, while everyone else hears of tokens at most every `STREAM_NOTIFY_MS`. */
  private runListeners = new Map<string, Set<() => void>>();
  private streamNotify: ReturnType<typeof setTimeout> | undefined;
  /** Bot Studio, responsibilities, a bot's working state and Save as recipe (controllerBots.ts), once loaded (`loadBots`). */
  private botsLoaded: BotActions | undefined;
  private botsLoading: Promise<BotActions> | undefined;
  /** Background AI in the Issues tab (controllerBackground.ts), once loaded (`loadBackground`). */
  private backgroundLoaded: BackgroundActions | undefined;
  private backgroundLoading: Promise<BackgroundActions> | undefined;
  /** "Move to another model" (controllerModelCheck.ts), once loaded. */
  private modelCheckLoaded: ModelCheckActions | undefined;
  /** "Compare answers" (controllerAnswerCompare.ts), once loaded. */
  private answersLoaded: AnswerCompareActions | undefined;
  /** "What went wrong?" about a finished run (controllerDiagnose.ts), once loaded. */
  private diagnoseLoaded: DiagnoseActions | undefined;
  private teamBotsLoaded: TeamBotActions | undefined;
  /** Project playbooks: capture, publish, list, prepare and review (controllerPlaybooks.ts; Prompt 42), once loaded (`loadPlaybooks`). */
  private playbooksLoaded: PlaybookActions | undefined;
  private playbooksLoading: Promise<PlaybookActions> | undefined;
  /** A dry run's change set actions (changeSetActions.ts), once asked for (`loadChangeSets`). */
  private changeSetsLoading: Promise<ChangeSetModule> | undefined;
  /** The composer's context review steps (controllerContextReview.ts; Prompt 35), once asked for (`loadReviews`). */
  private reviewsLoaded: ReviewModule | undefined;
  private reviewsLoading: Promise<ReviewModule> | undefined;
  /**
   * Bot settings saved here, so a copy of the chat read before they were saved cannot undo them (see `withListFields`).
   * Dropped once the chat is read again: opened, a copy with them arrives, or a run or compaction of it starts here.
   */
  private botEdits = new Map<string, BotSettings>();
  // ---- live sync (zero idle work): events wake the view; a timer runs only while a run is live and the view is seen
  private liveStarted = false;
  private scheduler?: Scheduler;
  /** Bots' mail: the port the platform sends with, and the watcher that starts bots on mail (`controllerMail.ts`). */
  readonly mailPort: BotMailPort;
  private mail?: ControllerMail;
  private mailLoading?: Promise<ControllerMail | undefined>;
  /** Bots' work on team boards: the Work page and "Can take work" (`controllerWork.ts`). */
  private work?: ControllerWork;
  private workLoading?: Promise<ControllerWork>;
  /** Run health: the Noticed read, the Issue list, the person's choices, Clear and the backfill sweep (`controllerHealth.ts`). */
  private readonly health: HealthActions;
  /** Changing a skill from the Skills sheet (`controllerSkillEdit.ts`). */
  private readonly skillEdit: SkillEditActions;
  /** Adding a skill from a file (`controllerSkillAdd.ts`). */
  private readonly skillAdd: SkillAddActions;
  /** Read, allow, turn off and remove, from the Skills sheet (controllerSkillKeep.ts). */
  readonly skillKeep: SkillKeepActions;
  /** What the Agent can do, and what fits today (controllerIdeas.ts). */
  readonly ideas: IdeaActions;
  /** Highlights in answers and the messages pinned to a chat (controllerMarks.ts). */
  readonly marks: MarkActions;
  /** Setups (core/setups.ts): the saved choices for one kind of work, picked from the Mode menu's sheet or ⌘K. */
  readonly setups: SetupActions;
  /** Search over everything said in the chats (controllerSaid.ts). */
  readonly saidSearch: SaidActions;
  /** The prompt library (controllerPrompts.ts). */
  readonly prompts: PromptActions;
  /** The work panel of a setup that says how to work (core/harness/): what is filled in, the time given, choices, lessons. */
  readonly workPanel: PanelActions;
  /** Automatic checks (core/ready-hooks.ts): the ready-made hooks, what they did, and a project's own commands. */
  readonly hooks: HookActions;
  /** The rules the person wrote in their own words (core/person-rules.ts). */
  readonly rules: RuleActions;
  private disposed = false;
  private memoryRead?: symbol;
  private switching = false;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private pollDelay = LIVE_POLL_MS;
  private wakeTimer: ReturnType<typeof setTimeout> | undefined;
  private inflight: Promise<boolean> | undefined;
  private syncAgain = false;
  private shellVisible = true;
  /** Can the person see this view? False while the shell has parked the pane, even though the document stays visible. */
  isViewVisible(): boolean { return viewVisible(this.shellVisible); }
  /** Chats whose run the person stopped themselves: that stop needs no toast. */
  private userStopped = new Set<string>();
  private liveOffs: (() => void)[] = [];
  /** The last switch to another workspace, so a line meant for after it (a move that stopped) is not cleared by it. */
  private workspaceSwitch?: Promise<void>;
  /** The latest prompt Remote sent this app, while the view still follows it (see `onRemotePrompt`). */
  private remote: RemotePrompt | undefined;
  private channel: BroadcastChannel | undefined;
  /** Stain (labs, round one hundred and fifty-eight): the word between this origin's Agent views that a run kept a value. */
  private stainChannel: BroadcastChannel | undefined;
  private draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private pendingDrafts = new Map<string, string>();
  /** The words last typed in a chat's composer here, saved or not (`leaveDeleted`). */
  private lastTyped: { id: string; text: string } | undefined;
  private newChatDraft = "";
  /** Which version of each draft (`undefined` is the open new chat's) was saved last, from one counter: a typed send
   *  clears the draft it went out from only if it is still that version, so text edited meanwhile stays. */
  private draftRevs = new Map<string | undefined, number>();
  private draftRevSeq = 0;
  /** The unsent draft and chips of a new chat that started and was then left for another new chat before its chat
   *  existed: they wait for that session's chat (`bind`) instead of turning up in the next new chat. */
  private heldDrafts = new Map<AgentSession, HeldDraft>();
  /** Messages on their way from here that no draft fences (`send`): the same one pressed again meanwhile is the same press. */
  private sending: { sess: AgentSession; text: string; attachments: ContextAttachment[]; out: Promise<boolean | undefined> }[] = [];
  /** New chats' sessions with a first message on its way (a skill being read): started, though not in `pending` yet. */
  private starting = new Map<AgentSession, number>();
  /**
   * Unsent messages that must outlive this view, in storage every view shares (`unsent.ts`). This view owns, by record
   * id: the new-chat slot's words and chips (`slotRec`), each chat's unsent chips (`chatRecs`), each held draft
   * (`HeldDraft.recId`) and each failed first message still waiting for its session to end (`failedFirst`). What they
   * hold is read from here whenever storage is written (`ownedUnsent`), so a record always matches its composer.
   */
  private readonly unsent: UnsentStore;
  private slotRec: string | undefined;
  private chatRecs = new Map<string, string>();
  /** Words of a new chat that became chat `id`, until that chat's own draft is stored: its record keeps them meanwhile. */
  private bindText = new Map<string, { text: string; rev: number }>();
  /** One chat's draft writes run one after another (`persistDraft`), and the latest version each chat has stored. */
  private draftChains = new Map<string, Promise<void>>();
  private storedRevs = new Map<string, number>();
  /** First messages of new chats whose run failed before their chat was saved, by session, until it ends (`settleUnbound`). */
  private failedFirst = new Map<AgentSession, RecoveredDraft[]>();
  /** Attempts this view let go of itself while their admission may still have been unanswered (`settleUnbound`): an
   *  admission that then fails says the message was kept, not that another view took it. */
  private letGo = new Set<string>();
  /** Journaled bot messages a run of this view admitted (they may be delivering), and those the person cancelled
   *  (never admitted from here on). Both by journal id (`botAdmitter`, `cancelBotQueued`). */
  private botAdmitted = new Set<string>();
  private botCancelled = new Set<string>();
  /**
   * Messages sent into a session whose chat does not hold them yet (a new chat's first message, and those queued behind
   * it), in the order they were sent, each with a record of its own (`kind: "sending"`) written in the same atomic write
   * that empties the composer they left: never a moment with no saved copy. A record goes once its message is in the
   * saved chat (its run started, `settlePending`), moves to `failedFirst` if it failed first, or is let go with what was
   * left of an unbound session (`settleUnbound`). A view that crashes meanwhile leaves it to be offered after its lease.
   */
  private pendingSends = new Map<AgentSession, { qid: string; rec: RecoveredDraft }[]>();
  /** A bound chat whose saved copy could not be read yet: retried, and the composer stays that chat's meanwhile. */
  private bindRetry: ReturnType<typeof setTimeout> | undefined;
  /** The open new chat's session was just given its chat, which is still being read to be shown: the composer on screen
   *  is that chat's now, so its edits, chips and sends go to that chat (`openId`, `draftKey`), not to an empty slot. */
  private binding: { id: string } | undefined;
  private preparingProjectDraft: AgentSession | undefined;
  private projectDraftReviews = new WeakMap<ProjectDraftReview, () => boolean>();
  private draftResetSeq = 0;
  /**
   * Images an unsent draft lost, by its record id: storage could not keep their data, so their chips were taken out when
   * it was restored. The count stays with the record (saved with it, `lostImages`) and is shown with its composer
   * (`imageLoss`) until the person dismisses it or sends the draft: a reload does not make it disappear.
   */
  private imageLoss = new Map<string, number>();
  private reviewedDrafts = new Map<string, { original: string; chosen?: string; text?: string }>();
  private rememberRecoveredModel(rec: RecoveredDraft) {
    if (rec.reviewedModelRoute) this.reviewedDrafts.set(rec.id, { original: rec.reviewedModelRoute, text: rec.text });
  }
  /** Stain (labs): the presses and the addresses of clean sends, kept in the Agent's own host storage (ui/stainStorage.ts). */
  private readonly stainKeptStore: KeptStainList<StainKeptEntry>;
  private readonly stainSentStore: KeptStainList<StainSentEntry>;
  /** The kept lists' first read (again after the lab turns on). */
  private stainLoad: Promise<void> | undefined;
  // ---- the Tasks view refreshes on events while it is open (no interval): how many are open, one load at a time
  private tasksWatchers = 0;
  private tasksTimer: ReturnType<typeof setTimeout> | undefined;
  private tasksLoading: Promise<void> | undefined;
  private tasksAgain = false;
  /** Tells entries in the shared "waiting" list apart from other views'. */
  private readonly remoteRunScopes = new WeakMap<AgentSession, {
    runId?: string; scope: string; workspace?: string; admissionRevision: number; crossedWhileStarting?: boolean;
  }>();
  private runControlScopeRevision = 0;
  private readonly legacyRunControls = new WeakMap<AgentSession, { runId: string; serialized: string }>();
  private readonly owner = `v${Math.random().toString(36).slice(2, 8)}`;
  /** The person picked an effort in this view, so the saved one must not overwrite it when it arrives. */
  private effortPicked = false;
  /** Attachments whose text was cut at `ATTACH_MAX_CHARS`, and how long it really was. */
  private cutAttachments = new WeakMap<ContextAttachment, number>();
  state: UiState;

  constructor(readonly mini: Mini, readonly init: InitInfo) {
    this.mailPort = createMailPort(mini);
    const workspace = mini.context?.workspace;
    this.selWorkspace = workspace;
    this.progressPreviewScope = this.graphContextKey();
    const platform = createUiPlatform({ mini, token: init.token, hostUrl: init.hostUrl, onEvent: (e) => this.onEvent(e), onBudget: (q, signal) => this.askBudget(q, signal), mail: this.mailPort,
      chatOnScreen: (run) => (this.isViewVisible() && this.state.conv?.id === run.conversationId ? this.state.conv.title : undefined) });
    platform.stainWashes = (runId) => this.stainRecord(runId);
    platform.projectNames = { offered: projectNamesOn, look: askProjectNames, pair: (o, signal) => askPair(o, signal) };
    platform.teamChats = teamChatsFor(mini, init.app.id);
    platform.surfaceAction = (surfaceId, signal) => this.surfaceWaits.wait(surfaceId, signal);
    this.platform = platform;
    // Stain (labs, round seventy-seven): a copy out of the Agent that holds marked values carries them in a private flavour.
    this.stainClipOff = setStainClipSource((text) => this.stainClipFor(text));
    // What it can touch (round one hundred and forty-eight): the person took the workspace folder back on the map, or put it
    // back. The views stop asking the host for it while taken (`worktreeSeedPlan`, `startWorktreeSetup`); runs are not followed.
    this.folder = new FolderWatch(() => this.mini.context?.workspace);
    try {
      this.folderOff = mini.on("access", (change) => { if (!this.disposed) this.folder.access(change); });
    } catch { /* an older SDK, or outside the shell */ }
    // Round one hundred and fifty-one: another workspace in view. A view that read the folder drops what it read for the old
    // one and looks once for the new one (or shows the line, when the folder is taken there).
    try {
      this.folderMovedOff = mini.on("context", () => { if (!this.disposed) this.folder.moved(); });
    } catch { /* an older SDK, or outside the shell */ }
    // Host storage where the SDK has it; `localStorage` only without (tests, the app run on its own).
    const stainKv = typeof (mini as { kv?: { get?: unknown } }).kv?.get === "function" ? platform.store : undefined;
    const local = pageStorage();
    this.stainKeptStore = new KeptStainList({ key: STAIN_KEPT_KEY, clean: (raw) => cleanStainKept(raw, Date.now()), kv: stainKv, local, changed: () => { if (!this.disposed) this.set({ stainKept: this.stainKeptStore.list }); } });
    this.stainSentStore = new KeptStainList({ key: STAIN_SENT_KEY, clean: cleanStainSent, kv: stainKv, local, changed: () => { if (!this.disposed) this.set({ stainSent: this.stainSentStore.list }); } });
    this.store = new AgentStore(platform.store, {
      candidateKeys: (words) => indexedSearchKeys(mini, "conversations", words, workspace),
      onDeleted: boardForgetter(platform.store, async (action, input) => {
        const r = await mini.invoke(action, input, { waitMs: 0 });
        if (r.status !== "ok") throw Object.assign(new Error("Canvas did not forget the board."), { code: r.status === "denied" ? r.error?.code : r.status });
      }),
    });
    const cfg = readSettings(init.settings);
    // Read on use: a setting changed while the app is open (who may tidy, what follows the person) applies to the sheet at once.
    this.memory = lazyMemoryEngine({ kv: platform.store, person: platform.personStore, config: () => readSettings(this.mini.settings).memoryConfig, tz: -new Date().getTimezoneOffset() });
    this.slots = new RunSlots(() => readSettings(this.mini.settings).maxRuns);
    this.unsent = new UnsentStore(platform.store, {
      owned: () => this.ownedUnsent(),
      changed: () => this.set({ recovered: this.unsent.offered() }),
      failed: (message) => { if (!this.state.error?.includes(message)) this.note(message); },
      lost: (records) => this.lostUnsent(records),
      gone: (convIds) => this.goneUnsent(convIds),
    }, () => Date.now(), bothSignals(hostSignal({ on: (t, cb) => mini.on(t, cb), request: (m, p, b) => mini.request(m, p, b) }), broadcastSignal()));
    this.state = {
      ready: false,
      convs: [],
      chatListRead: { phase: "checking" },
      runs: {},
      session: idleSession(),
      sessions: {},
      slots: { limit: cfg.maxRuns, running: 0, queued: 0 },
      tasks: { loaded: false, runs: [], queued: [], days: [], totals: { runs: 0, input: 0, output: 0 }, pausing: [] },
      search: { query: "", hits: null },
      showArchived: false,
      models: [],
      modelsLoaded: false,
      actions: [],
      mode: cfg.mode,
      model: cfg.model,
      research: cfg.research,
      attachments: [],
      recovered: [],
      newChatKey: 0,
      thinking: cfg.thinking,
      effort: effortFor(cfg.thinking),
      skills: [],
      compacting: false,
      memory: { open: false, loading: false, items: [], files: [], commits: [], personWide: false, ctx: {} },
      skillsSheet: { open: false, loading: false, usePage: true },
      setups: [],
      setupsSheet: { open: false },
      contexts: null,
      ensemble: false,
      interactionMode: cfg.interactionMode,
      fallbackModel: cfg.fallbackModel,
      chatFilter: "all",
      paletteOpen: false,
      shortcutsOpen: false,
      inspectorOpen: false,
      inspectorTab: "run",
      studioOpen: false,
      studioTab: "overview",
      queuedMessages: {},
      templates: [],
      deadLetters: [],
      botPictures: {},
      botHistory: {},
      botPast: {},
      botStarted: {},
      followRemote: readFollowRemote(),
    };
    this.slots.onChange(() => {
      this.set({ slots: { limit: this.slots.limit, running: this.slots.running, queued: this.slots.queued } });
      void this.publishQueued();
    });
    mini.on("models.changed", () => { void this.loadModels(); });
    // Optional: older SDK builds and test doubles have no onResync.
    mini.onResync?.(() => { void this.loadModels(); });
    let wakeLater = readSettings(mini.settings).labsWakeLater;
    let defaultPermission = readSettings(mini.settings).mode;
    let defaultModel = readSettings(mini.settings).model;
    let stainWas = stainOn(mini.settings);
    let healthWas = readSettings(mini.settings).runHealth;
    if (stainWas) void this.loadStain();
    mini.on("settings", (v) => {
      // Run health switched on or off by the person: the view's sweep re-arms (a pass that found it off went quiet) and the
      // host's own `health.sweep` entry is set or removed now, not at the next bot change. Only a deliberate flip syncs it,
      // so a chat-only person is never asked for the `schedule` grant by loading the app.
      if (readSettings(v).runHealth !== healthWas) {
        healthWas = readSettings(v).runHealth;
        if (healthWas) this.health.start();
        void registerBotSchedules(this.mini);
      }
      // Stain (labs) turned on: read the kept lists again.
      if (stainOn(v) !== stainWas) {
        stainWas = stainOn(v);
        if (stainWas) { this.stainLoad = undefined; void this.loadStain(); }
      }
      // Labs: Wake me later turned on or off: the wake-ups the bots set join or leave the host's schedules now, not at the next run.
      if (readSettings(v).labsWakeLater !== wakeLater) {
        wakeLater = readSettings(v).labsWakeLater;
        void registerBotSchedules(this.mini);
      }
      // A higher limit starts runs that were waiting; a new default mode only applies to the next chat.
      this.slots.pump();
      this.set({ slots: { limit: this.slots.limit, running: this.slots.running, queued: this.slots.queued } });
      // Only when that default changed: another setting saved meanwhile must not undo what was picked for this chat.
      if (readSettings(v).mode !== defaultPermission) {
        defaultPermission = readSettings(v).mode;
        if (!this.anyRunning() && !(this.state.conv && !this.state.conv.bot && this.state.conv.permission)) this.set({ mode: defaultPermission });
      }
      if (readSettings(v).fallbackModel !== this.state.fallbackModel) this.set({ fallbackModel: readSettings(v).fallbackModel });
      // A new default model (Settings › Models › Agent harness, or this app's settings) is what the next chat starts on,
      // here too while the app is open. The list is read again so a model of an agent just turned on is found.
      if (readSettings(v).model !== defaultModel) {
        defaultModel = readSettings(v).model;
        if (defaultModel) {
          this.pickedModel = undefined;
          this.set({ model: defaultModel });
          void this.loadModels();
        }
      }
    });
    // Customs (labs), round twenty-six: the shell tells this frame a Room or the hallway exactly while the lab is on. Record
    // that in the Agent's own storage, so a run no Agent window starts (a schedule, a bot, another app's ask) keeps to the
    // hallway while the lab is on (core/customs-lab.ts). Only the shell's `room` message sets it, never an action's input.
    const labHeard = (raw: unknown) => {
      const on = !!roomFromShell(raw);
      if (!this.disposed && on !== !!this.state.customsLab) this.set({ customsLab: on });
      void noteCustomsLab(platform.store, on).catch(() => undefined);
      // Round forty-two: what the person put in each Room, so runs are walled off from tabs and notes in another Room.
      void notePanes(platform.store, raw).catch(() => undefined);
    };
    try {
      labHeard((mini as { room?: unknown }).room);
      mini.on("room", labHeard);
    } catch { /* an older SDK, or outside the shell */ }
    this.health = new HealthActions({
      store: this.store, kv: platform.store,
      getState: () => this.state, set: (patch) => this.set(patch),
      on: () => readSettings(this.mini.settings).runHealth,
      isDisposed: () => this.disposed,
    });
    this.setups = new SetupActions({
      begin: async (setup, start, canvas) => {
        if (canvas) await turnTo(this, "new", "canvas");
        await this.workPanel.begin(setup, start);
      },
      ask: async (action) => { const r = await platform.invoke(action, {}, undefined); return r.status === "ok" ? r.output : undefined; },
      kv: mini.kv,
      getState: () => this.state, set: (patch) => this.set(patch),
      isDisposed: () => this.disposed,
      editConv: (fn) => this.editConv(fn),
      setModel: (model) => this.setModel(model),
      defaults: () => { const { mode, interactionMode } = readSettings(this.mini.settings); return { mode, interactionMode }; },
      newId: () => partId("su"),
      view: (target) => { try { this.mini.ui.openView(target as never); } catch { this.mini.ui.toast?.("Builder is not available here."); } },
    });
    this.saidSearch = new SaidActions({ store: this.store, kv: mini.kv, getState: () => this.state, set: (patch) => this.set(patch), open: (id) => this.open(id) });
    this.prompts = new PromptActions({
      kv: mini.kv, getState: () => this.state, set: (patch) => this.set(patch), isDisposed: () => this.disposed, newId: () => partId("tpl"), now: () => Date.now(),
      change: (edit) => this.changePrompts(edit, true), reload: () => this.loadTemplates(), toChat: () => this.leavePage?.(),
      takenNames: () => [...UI_SLASH_COMMANDS, ...BUILTIN_TEMPLATES, ...(this.state.skills ?? [])].map((x) => x.name),
    });
    this.workPanel = new PanelActions({
      kv: platform.store, getState: () => this.state, set: (patch) => this.set(patch), isDisposed: () => this.disposed,
      improve: (id, change) => this.setups.improve(id, change), now: () => Date.now(), newId: (prefix) => partId(prefix),
    });
    this.hooks = new HookActions({
      kv: platform.store, set: (patch) => this.set(patch), isDisposed: () => this.disposed,
      setting: () => this.mini.settings?.hooks, saveSetting: (hooks) => this.mini.updateSettings({ hooks }),
      scope: () => ({ workspace: this.state.conv?.projectWorkspace ?? this.mini.context?.workspace, project: this.state.conv?.projectId ?? this.mini.context?.project }),
    });
    this.rules = new RuleActions({ stores: { store: platform.store, ...(platform.personStore ? { personStore: platform.personStore } : {}) }, set: (patch) => this.set(patch), isDisposed: () => this.disposed, newId: () => partId("pr"), now: () => Date.now() });
    const skillHost = {
      platform,
      getState: () => this.state, set: (patch: Partial<UiState>) => this.set(patch),
      isDisposed: () => this.disposed,
      context: () => this.composerSkillContext(this.state.conv),
      loadSkills: () => this.loadSkills(),
    };
    this.skillEdit = new SkillEditActions(skillHost);
    this.skillKeep = new SkillKeepActions(skillHost);
    this.marks = new MarkActions(this);
    this.ideas = new IdeaActions(this, { store: platform.store, isDisposed: () => this.disposed });
    this.skillAdd = new SkillAddActions({ ...skillHost, openSkills: () => this.openSkills(), inOrg: () => !!this.mini.context?.org });
  }

  /**
   * The kind of view this controller runs in, as runs record it (`RunOwnerView`): the side panel, or the full view (the
   * default view, as main.tsx reads it). Other views (Tasks, Run, Night crew…) are not named: another view says "another view".
   */
  private get ownerView(): RunOwnerView | undefined {
    const id = this.init.view?.id;
    return id === "panel" ? "panel" : id === undefined || id === "main" ? "main" : undefined;
  }

  /** How much a chat asks: what the person chose in it, else their default. A bot's own setting is Bot Studio's. */
  private permissionOf(conv: Pick<Conversation, "bot" | "permission"> | undefined): Mode {
    return (!conv?.bot && conv?.permission) || readSettings(this.mini.settings).mode;
  }

  /** What each new run starts with: the composer's choices (clamped/pinned by Bot Studio settings on a bot chat) and the app's settings. */
  private runOptions(conversationId?: string, reviewedModelRoute?: string, permission?: Mode, away = !!conversationId && this.openId() !== conversationId) {
    // A run in another chat starts from the person's own choices, not from a setup that is only for the chat on screen.
    const picked = away ? { ...this.state, ...this.setups.around() } : this.state;
    const conv = conversationId
      ? (this.state.conv?.id === conversationId ? this.state.conv : this.state.convs.find((c) => c.id === conversationId))
      : this.state.conv;
    const chosenModel = conv?.bot && conv.botModel ? conv.botModel : picked.model;
    const pm = parseModelKey(chosenModel);
    const cfg = readSettings(this.mini.settings);
    // Labs (Live board): with the switch on, each run is told the setting (Automatic, Always, Only when I ask); off adds nothing.
    const liveBoard = liveBoardOptions(cfg);
    // A run in a chat that is not on screen (a queued message, a schedule) has that chat's own permission, not the open one's.
    const chatMode = permission ?? (conversationId && this.openId() !== conversationId ? this.permissionOf(conv) : this.state.mode);
    const mode = conv?.bot && conv.botMode ? stricterMode(chatMode, conv.botMode) : chatMode;
    // The chat's rules, pins and plan come from the open copy; a run in another chat reads its own from storage.
    const full = this.state.conv && (!conversationId || this.state.conv.id === conversationId) ? this.state.conv : undefined;
    const backup = backupOptions(full?.bot ? full.botFallbackModel : undefined, this.state.fallbackModel);
    const plan = full?.activePlan?.status === "approved" || full?.activePlan?.status === "executing" ? full.activePlan : undefined;
    const base = {
      mode,
      // What the person picked for this chat stands as it is; anything else is held to the chat's setup too (core/setups.ts).
      ...(away && permission === undefined && !conv?.permission ? {} : { modePicked: true as const }),
      provider: pm.provider,
      model: pm.model,
      research: picked.research,
      labsStain: cfg.labsStain,
      // Labs (Stain, round one hundred and fifty-five): the run's keeps reaching storage tell an open memory sheet here.
      // Round one hundred and fifty-eight: and the Agent's other views of this origin hear it too (`stainKept`).
      ...(cfg.labsStain ? { onStainKept: (workspace: string) => this.stainKept(workspace) } : {}),
      labsGenUi: cfg.labsGenUi,
      labsLiveUi: cfg.labsLiveUi,
      labsCompare: cfg.labsCompare,
      // Labs (Wake me later): a bot's run here may set its next one; the host takes the change at once
      ...(cfg.labsWakeLater ? { labsWakeLater: true, onBotWakesChanged: async () => { await registerBotSchedules(this.mini); } } : {}),
      ...(liveBoard ? { liveBoard: { ...liveBoard, model: modelFor(this.state.models, pm.provider, pm.model)?.id } } : {}),
      fanoutConcurrency: cfg.fanoutConcurrency,
      maxSteps: this.maxSteps(),
      ...(cfg.goOn ? { goOn: true } : {}),
      thinking: picked.thinking,
      contextWindow: reviewedModelRoute
        ? this.state.models.find(m => modelKey(m) === reviewedModelRoute)?.contextWindow
        : windowFor(this.state.models, pm.provider, pm.model),
      costBudgetUsd: cfg.costBudgetUsd,
      modelPrices: cfg.modelPrices,
      ...easyOptions(cfg),
      tokenBudget: cfg.tokenBudget,
      memory: cfg.memory,
      memoryConfig: cfg.memoryConfig,
      rememberTasks: cfg.rememberTasks,
      suggestSkills: cfg.suggestSkills,
      autoCompact: cfg.autoCompact,
      tzOffsetMinutes: -new Date().getTimezoneOffset(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      // Customs (labs): the shell names the window's Room only while the lab is on; with it off this adds nothing.
      context: { workspace: this.mini.context?.workspace, project: this.mini.context?.project, workspaceName: this.state.workspaceName, org: this.mini.context?.org, ...this.customsRoom(), ...this.customsCrossed(conversationId) },
      origin: "ui" as const,
      // Which view runs it, kept on the run's checkpoint: another view showing the chat names it ("in the side panel").
      ...(this.ownerView ? { ownerView: this.ownerView } : {}),
      // The person's choice for this chat goes with it, so each chat comes back in its own mode (bots keep their Studio setting).
      ...(conv?.bot ? {} : { keepPermission: chatMode === cfg.mode ? null : chatMode }),
      // Always sent, "act" included: an explicit mode overrides a stored `conv.interactionMode` (e.g. "plan" after approving a plan).
      interactionMode: picked.interactionMode,
      ...backup,
      // The setup picked for a new chat; its first run keeps it on the chat, and every later run reads it there.
      ...(!conversationId && !this.state.conv && this.state.setup ? { setup: this.state.setup, ...(this.state.setup.work ? { harness: this.workPanel.start() } : {}) } : {}),
      ...(full?.permissionRules?.length ? { permissionRules: full.permissionRules } : {}),
      ...(full?.pinnedContext?.length ? { pinnedContext: full.pinnedContext } : {}),
      ...(plan ? { activePlan: plan } : {}),
      ...(conv?.worktree ? { worktree: { path: conv.worktree.path, branch: conv.worktree.branch, ...(conv.worktree.base ? { base: conv.worktree.base } : {}) } } : {}),
    };
    // A playbook chat keeps the playbook's mode (never looser), pinned tools and review-point holds on every run in it,
    // follow-ups included (Prompt 42).
    const prepared = conv ? this.playbookRuns.get(conv.id) : undefined;
    return prepared ? playbookRunOptions(prepared, base, this.state.actions) : base;
  }

  /** The Room the Memory sheet adds notes to (Customs, labs): the window's Room, or none outside a Room or with the lab off. */
  sheetRoom(): RoomTag | undefined {
    try {
      return writeRoom(roomFromShell((this.mini as { room?: unknown }).room)); // the hallway's notes are shared
    } catch {
      return undefined;
    }
  }

  /**
   * The Room the shell says this window is in (Customs, labs), as run context fields: the hallway outside every Room (a
   * run there reads only what belongs to no Room), none with the lab off.
   */
  /**
   * Customs, round fifty-nine: the new chat on screen came across the wall, so its first run says so on its record (the loop
   * keeps it on the chat). Only for the new chat itself, never another chat's run.
   */
  private customsCrossed(conversationId: string | undefined): { customsCrossed?: NonNullable<UiState["customsArrival"]> } {
    const a = this.state.customsArrival;
    return a && !conversationId && !this.state.conv ? { customsCrossed: a } : {};
  }

  private customsRoom(): { room?: string; roomName?: string } {
    try {
      return roomFields(roomFromShell((this.mini as { room?: unknown }).room));
    } catch {
      return {}; // an older SDK, or outside the shell
    }
  }

  /** Whether a session that began as a new chat is the one on screen: still the new chat, or the chat it became. */
  private shows(sess: AgentSession): boolean {
    const id = sess.snapshot.conversationId;
    return id ? this.openId() === id : !this.openId() && this.draftSession === sess;
  }

  /** The permission each session's last message was sent with, so a run that starts after the person moved on keeps to it. */
  private readonly sentPermission = new WeakMap<AgentSession, Mode>();
  /** And, for a new chat left before its first run began, whether it was to show a plan before a big job. */
  private readonly sentPlanFirst = new WeakMap<AgentSession, boolean | undefined>();

  /** A session's permission now: what is on screen while its chat is, else what its last message was sent with, else the chat's own. */
  private sessionPermission(sess: AgentSession, conversationId?: string): Mode | undefined {
    const id = conversationId ?? sess.snapshot.conversationId;
    const onScreen = id ? this.openId() === id : !this.state.conv && this.draftSession === sess;
    return onScreen ? this.state.mode : this.sentPermission.get(sess);
  }

  /** Labs (Live board): a chat's own session answers what the person sends, so asking for a drawing there may move the chat to Canvas. */
  private asked<O extends { liveBoard?: LiveBoardOptions; mode: Mode; interactionMode?: InteractionMode }>(o: O, sess: AgentSession, conversationId = sess.snapshot.conversationId): O & { planFirst?: true; keepPlanFirst?: boolean } {
    // A plan before a big job, too: only here is the person the one who asks, and there to start it (core/plan-first.ts).
    const conv = this.state.conv?.id === conversationId ? this.state.conv : this.state.convs.find((c) => c.id === conversationId);
    const chosen = conversationId ? conv?.planFirst : this.shows(sess) ? this.state.newChatPlan : this.sentPlanFirst.get(sess);
    return {
      ...o,
      ...(o.liveBoard ? { liveBoard: { ...o.liveBoard, asks: true } } : {}),
      ...(!conv?.bot && planFirstFor({ chat: chosen, setting: readSettings(this.mini.settings).planFirst, mode: o.mode, interactionMode: o.interactionMode }) ? { planFirst: true } : {}),
      ...(!conversationId && chosen !== undefined ? { keepPlanFirst: chosen } : {}),
    };
  }

  /**
   * Whether the open chat shows a plan before a big job. Undefined where that cannot be: a bot's chat, a mode that changes
   * nothing or always plans, or an outside agent, whose changes Mini does not see before they are made.
   */
  planFirst(): boolean | undefined {
    const s = this.state;
    if (s.conv?.bot || s.mode === "read" || (s.interactionMode ?? "act") !== "act" || parseModelKey(s.model).provider?.startsWith("acp_")) return undefined;
    return planFirstFor({ chat: s.conv ? s.conv.planFirst : this.state.newChatPlan, setting: readSettings(this.mini.settings).planFirst, mode: s.mode });
  }

  /** On or off for this chat; it stays with the chat. A run at work goes on as it began. */
  async setPlanFirst(on: boolean): Promise<void> {
    const id = this.state.conv?.id;
    if (!id) { this.set({ newChatPlan: on }); return; }
    await this.patchConv(id, { planFirst: on });
  }

  private makeSession(conversationId?: string): AgentSession {
    const sess: AgentSession = new AgentSession(
      this.platform,
      (reviewedModelRoute) => this.asked(this.runOptions(conversationId, reviewedModelRoute, this.sessionPermission(sess, conversationId), conversationId ? undefined : !this.shows(sess)), sess, conversationId),
      conversationId,
      (st) => this.onSession(sess, st),
      this.slots,
      () => readSettings(this.mini.settings).followUp,
      async (q, id) => {
        // A new chat whose run failed before its chat was saved: there is no chat to keep it in, so it is kept aside.
        if (!id) { await this.keepFailedFirst(sess, q); return; }
        // A bot's journaled message is the journal's to settle: what is shown is read from it, never assumed.
        if (q.id.startsWith("out_")) { await this.showJournal(id); return; }
        if (this.state.conv?.id === id) this.set({ failedSend: q });
        await this.store.setFailedSend(id, q);
      },
      async (q, id, runId) => {
        if (!id || !q.id.startsWith("out_")) return;
        // Delivered, it never throws back into its run's outcome: a failure here leaves it marked admitted (fail closed).
        try {
          // Its run took it out of the journal under the bot's claim (`runTurn`), best effort. Only if that failed is it
          // taken out here: under the same claim, and only as admitted by the run that delivered it, never one a restore
          // kept meanwhile (gone by then) nor another run's. No claim is taken when there is nothing of this run's left.
          const mine = (item: Queued) => item?.id === q.id && item.admitted === runId && !item.transfer;
          const left = await this.platform.store.get<unknown>(K.outbox(id));
          if (Array.isArray(left) && (left as Queued[]).some(mine)) {
            await this.store.withBotLock(id, () => this.store.updateOutbox<Queued>(id, (items) => items.filter((item) => !mine(item))), true).catch(() => undefined);
          }
          if (!this.state.failedSend || this.state.failedSend.id.startsWith("out_")) await this.showJournal(id);
        } catch { /* shown again on the next open */ }
      },
    );
    return sess;
  }

  /**
   * Show bot `id`'s journal as it is now, as its unsent message. The read is fenced: shown only if that chat is still
   * on screen, it was not switched away from and back meanwhile (`navSeq`), and nothing newer was shown since the read
   * began (`failedSendGen`: a restore, discard, cancel or open in this view, each from a later read or under the claim).
   */
  private async showJournal(id: string): Promise<void> {
    const gen = this.failedSendGen;
    const nav = this.navSeq;
    const outbox = await this.platform.store.get<unknown>(K.outbox(id));
    if (this.disposed || gen !== this.failedSendGen || nav !== this.navSeq || this.state.conv?.id !== id) return;
    this.set({ failedSend: pendingOf(outbox) });
  }

  /** The session of the open chat (a new one for a chat that has none yet). */
  get session(): AgentSession {
    const id = this.openId();
    if (id) {
      let s = this.sessionMap.get(id);
      if (!s) this.sessionMap.set(id, (s = this.makeSession(id)));
      return s;
    }
    return (this.draftSession ??= this.makeSession(undefined));
  }

  /** The chat on screen: the open one, or the one the open new chat just became while it is read to be shown (`binding`). */
  private openId(): string | undefined {
    return this.state.conv?.id ?? this.binding?.id;
  }

  private sessionOf(convId: string): AgentSession | undefined {
    return this.sessionMap.get(convId);
  }

  private anyRunning(): boolean {
    return Object.values(this.state.sessions).some((x) => x.running);
  }

  /** Every conversation with a turn going or waiting. */
  runningConversations(): Set<string> {
    return new Set(Object.entries(this.state.sessions).filter(([, v]) => v.running).map(([k]) => k));
  }

  private currentSessionState(): SessionState {
    const id = this.openId();
    const s = id ? this.sessionMap.get(id) : this.draftSession;
    return s ? s.snapshot : idleSession();
  }

  /** What a message sent while a run is going does (the setting): ask each time (flow AGT-04), or queue it, or steer the run. */
  followUpDefault(): FollowUpChoice {
    return readSettings(this.mini.settings).followUpChoice;
  }

  maxSteps(): number {
    return readSettings(this.mini.settings).maxSteps;
  }

  /** The chosen model's context window, when the host says. */
  window(): number | undefined {
    const pm = parseModelKey(this.state.model);
    return windowFor(this.state.models, pm.provider, pm.model);
  }

  /** How full the open conversation's context is (what the provider reported last, or an estimate). */
  contextMeter(): ContextMeter | undefined {
    const conv = this.state.conv;
    const window = this.window();
    if (!conv || !window) return undefined;
    const rec = conv.context;
    const estimated = !rec || rec.estimated === true;
    const used = rec && !rec.estimated ? rec.used : Math.max(rec?.used ?? 0, estimateTokens(conv.history));
    if (!used) return undefined;
    return { used, window, ratio: used / window, estimated, near: shouldCompact(used, window), ...(rec?.breakdown ? { breakdown: rec.breakdown } : {}) };
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Listen to one run's streamed tokens. Every other change still reaches `subscribe`'s listeners. */
  subscribeRun(runId: string, fn: () => void): () => void {
    let set = this.runListeners.get(runId);
    if (!set) {
      set = new Set();
      this.runListeners.set(runId, set);
    }
    const listeners = set;
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
      if (!listeners.size && this.runListeners.get(runId) === listeners) this.runListeners.delete(runId);
    };
  }

  private pendingRunFrames = new Set<string>();
  private runFrameRaf = 0;

  private flushRunFrames() {
    this.runFrameRaf = 0;
    if (!this.pendingRunFrames.size) return;
    const ids = [...this.pendingRunFrames];
    this.pendingRunFrames.clear();
    for (const id of ids) {
      const own = this.runListeners.get(id);
      if (own) for (const l of [...own]) l();
    }
  }

  /** A streamed token: the run's own listeners redraw at most once per animation frame, and the rest of the view
   * catches up once per `STREAM_NOTIFY_MS` instead of once per token. Any `set` in between catches them up too. */
  private streamed(runId: string, run: Run) {
    this.state = { ...this.state, runs: { ...this.state.runs, [runId]: run } };
    const own = this.runListeners.get(runId);
    if (own?.size && !this.disposed) {
      if (typeof requestAnimationFrame === "function") {
        this.pendingRunFrames.add(runId);
        if (!this.runFrameRaf) this.runFrameRaf = requestAnimationFrame(() => this.flushRunFrames());
      } else {
        for (const l of [...own]) l();
      }
    }
    if (this.streamNotify === undefined && !this.disposed) {
      this.streamNotify = setTimeout(() => {
        this.streamNotify = undefined;
        for (const l of this.listeners) l();
      }, STREAM_NOTIFY_MS);
    }
  }

  private cancelStreamRedraw() {
    if (this.runFrameRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this.runFrameRaf);
    this.runFrameRaf = 0;
    this.pendingRunFrames.clear();
    if (this.streamNotify !== undefined) { clearTimeout(this.streamNotify); this.streamNotify = undefined; }
  }

  set(patch: Partial<UiState>) {
    this.cancelStreamRedraw();
    const chips = "attachments" in patch && patch.attachments !== this.state.attachments;
    if ("failedSend" in patch) this.failedSendGen++;
    if ("convs" in patch) this.listRev++;
    this.state = { ...this.state, ...patch };
    const loss = this.imageLoss.size ? this.imageLoss.get(this.shownRec() ?? "") : undefined;
    const review = this.reviewedDrafts.get(this.shownRec() ?? "");
    if (loss !== this.state.imageLoss || review !== this.state.recoveredDraftModel) {
      this.state = { ...this.state, imageLoss: loss, recoveredDraftModel: review };
    }
    for (const l of this.listeners) l();
    // The list changed: a bot in it may have a picture this view has not read yet (nothing is read when none has).
    if ("convs" in patch && !this.disposed) this.loadBotPictures();
    // The chips on screen belong to an unsent draft: its saved copy follows them.
    if (chips && !this.disposed) void this.unsent.schedule(0);
  }

  /**
   * Closing the view releases what it held unsent, for the next view to restore; resolves once that is written. Closing
   * does not stop its runs: a message a run is answering, or a steer handed to it or still being admitted into it, may
   * still go out, so its record stays this view's (an execution claim, `UnsentStore.close`) until those runs are done,
   * and only then is what is left of it let go. Messages still queued behind them are released now: never admitted,
   * their turn finds them taken and they do not go. A bot's queued (journaled) messages stop too: taken out of its
   * session's queue here, and any already dequeued but not yet admitted is refused (`botAdmitter`), so nothing of a
   * closed view starts a bot run or its actions. Their journal keeps them: the next view shows them as the bot's unsent
   * messages to send or discard. A bot run already going (its message admitted) is not stopped, as for any chat.
   */
  dispose(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.cancelStreamRedraw();
    this.graphRun?.abort.abort();
    this.skillOfferAbort?.abort();
    for (const sess of this.sessionMap.values()) for (const q of sess.snapshot.queue) if (q.id.startsWith("out_")) sess.remove(q.id);
    // Drafts still waiting for their debounce are written now, not dropped with the view.
    const drafts = Promise.all([...this.draftTimers.keys()].map((id) => this.persistDraft(id).catch(() => undefined)));
    const retain: string[] = [];
    const going: AgentSession[] = [];
    for (const [sess, list] of this.pendingSends) {
      const st = sess.snapshot;
      if (!busySession(st)) continue;
      const queued = new Set(st.queue.map((q) => q.id));
      const live = list.filter((p) => !queued.has(p.qid));
      if (!live.length) continue;
      going.push(sess);
      for (const p of live) retain.push(p.rec.id);
    }
    const until = going.length ? this.quiesce(going) : undefined;
    const released = Promise.all([drafts, this.unsent.close({ retain, until })]).then(() => undefined);
    clearTimeout(this.bindRetry);
    this.disposed = true;
    this.stainClipOff?.();
    this.folderOff?.();
    this.folderMovedOff?.();
    this.modelBarrier?.finish();
    this.modelBarrier = undefined;
    this.botsLoaded?.dispose();
    this.answersLoaded?.dispose();
    this.scheduler?.stop();
    this.mail?.stop();
    this.work?.stop();
    this.health.stop();
    this.stopPoll();
    clearTimeout(this.leavingTimer);
    clearTimeout(this.wakeTimer);
    clearTimeout(this.tasksTimer);
    this.tasksWatchers = 0;
    for (const off of this.liveOffs.splice(0)) { try { off(); } catch { /* already gone */ } }
    try { this.channel?.close(); } catch { /* closed */ }
    this.channel = undefined;
    try { this.stainChannel?.close(); } catch { /* closed */ }
    this.stainChannel = undefined;
    return released;
  }

  /** Settles once everything a closed view held unsent was let go, records of runs it outlived included (`dispose`). */
  settled(): Promise<void> {
    return this.unsent.settled();
  }

  /** Settles once none of `sessions` runs a turn or admits a steer (each state change re-checks, `onSession`). */
  private async quiesce(sessions: AgentSession[]): Promise<void> {
    while (sessions.some((s) => busySession(s.snapshot))) await new Promise<void>((r) => this.sessionWaiters.push(r));
  }

  // ---------------------------------------------------------------- loading

  async load(opts: { conversationId?: string; openLast?: boolean } = {}) {
    // A chat the person opened or started while this loads (`navSeq` moved) is kept: the last one is not restored over it.
    const nav = this.navSeq;
    let [convs] = await Promise.all([
      // Listed only after interrupted runs are marked: a list read before that still shows them as running, and
      // `refreshInterrupted` rightly will not replace a list this load is about to set.
      this.refreshInterrupted().then(() => this.readList()),
      this.loadModels(),
      this.loadActions(),
      this.loadSkills(),
      this.loadEffort(),
      this.unsent.load(),
    ]);
    // The chat list is in hand: fetch the turn engine now, off the first paint, so the first send or bot run does not wait
    // for its chunk. It stays out of the entry bundle; a failure here is retried on first use.
    void loadEngine().catch(() => undefined);
    // Moves out of a bot's journal that a view left unfinished (it crashed, or lost an answer) are finished or undone.
    void this.settleAllTransfers();
    // A kept message names the chat it went to: one whose record was saved while the list was not (its save failed after
    // the record, `ConversationIndexError`) is put back in the list, so "check your chats" finds the message there.
    const listed = new Set(convs?.map((c) => c.id));
    // A deleted chat whose kept messages outlived its deletion (it stopped before their purge, whether or not it is still
    // listed as the way back to finish it): they are purged now, and the chat fenced in the shared list.
    const named = this.unsent.chatsNamed();
    await Promise.all(named.map(async (id) => { if (await this.store.isDeleted(id).catch(() => false)) await this.unsent.purgeConv(id).catch(() => undefined); }));
    const missing = named.filter((id) => !listed.has(id));
    if (missing.length) {
      const found = await Promise.all(missing.map((id) => this.store.reindexConversation(id).catch(() => false)));
      if (found.some(Boolean)) convs = await this.store.listConversations().catch(() => convs);
    }
    this.set({ convs: convs ?? [], ready: true, chatListRead: convs ? undefined : { phase: "unavailable" } });
    void this.completeMoved(convs);
    // Chats deleted before Mini was closed: their time goes on, and what is over is removed now.
    void this.syncLeaving();
    this.health.start();
    // Start templates, schedules & bots' mail concurrently so they never block initial conversation display. Mail starts
    // here, as soon as the chats are listed; its watcher is fetched now, apart from the view's own code.
    const bgBoot = Promise.allSettled([
      this.loadTemplates(),
      this.loadKeptAnswers(),
      this.marks.load(),
      this.setups.load(),
      this.startSchedules(),
      this.startMail().catch((e: unknown) => console.warn("[agent] bots' mail did not start", e)),
    ]);
    let id = opts.conversationId;
    if (!id && opts.openLast && convs && !this.disposed && nav === this.navSeq) id = await this.restoredConv(convs);
    if (id && !this.disposed && nav === this.navSeq) {
      if (!opts.conversationId) this.broughtBack = { id };
      await this.open(id);
    }
    this.startLiveSync();
    void this.goOnAfterCut(this.cutOff.splice(0));
    await bgBoot;
  }

  /** The workspace whose selection is being kept (follows the "context" event). */
  private selWorkspace: string | undefined;

  /**
   * The chat that was in front in this workspace, if it is still listed. A saved one that is gone (deleted meanwhile)
   * opens nothing and is forgotten, so the list shows with no error. Only call with a successfully read list:
   * an unreadable list is not evidence that the chosen chat is gone. Without a saved one the newest chat opens.
   * Only ever opens it for reading: nothing is sent (a job that Mini closed on goes on apart from this, `goOnAfterCut`).
   */
  private async restoredConv(convs: ConversationSummary[]): Promise<string | undefined> {
    const workspace = this.selWorkspace, nav = this.navSeq;
    const saved = await readSelection(this.mini.kv, workspace);
    if (this.disposed || workspace !== this.selWorkspace || nav !== this.navSeq) return undefined;
    if (!saved) return convs[0]?.id;
    if (convs.some((c) => c.id === saved)) return saved;
    void clearSelection(this.mini.kv, workspace);
    return undefined;
  }

  private rememberConv(id: string) {
    void writeSelection(this.mini.kv, this.selWorkspace, id);
  }

  /** The workspace changed: keep the old one's chat and unsent text, then show the new one's (or its list). */
  private async switchWorkspace(next: string) {
    const old = this.selWorkspace;
    const was = this.state.conv?.id;
    await this.flushDrafts().catch(() => undefined);
    if (was) await writeSelection(this.mini.kv, old, was);
    if (this.disposed || this.selWorkspace !== old) return;
    this.selWorkspace = next;
    this.chatCache.clear();
    this.seenInSession.clear();
    this.enterNewChat(false);
    this.broughtBack = {};
    const reading = { phase: "checking" } as const;
    this.set({ conv: undefined, runs: {}, convs: [], leaving: undefined, error: undefined, chatListRead: reading,
      tasks: { loaded: false, runs: [], queued: [], days: [], totals: { runs: 0, input: 0, output: 0 }, pausing: [] } });
    const nav = this.navSeq;
    const convs = await this.refreshList().catch(() => undefined);
    this.tasksChanged();
    const currentWorkspace = () => !this.disposed && this.selWorkspace === next && this.mini.context?.workspace === next;
    if (!convs && currentWorkspace() && this.state.chatListRead === reading) this.set({ chatListRead: { phase: "unavailable" } });
    const current = () => !this.disposed && this.selWorkspace === next && nav === this.navSeq;
    if (!convs || !current()) return;
    const id = await this.restoredConv(convs);
    if (!id || !current()) return;
    this.broughtBack = { id };
    await this.open(id, () => !this.disposed && this.selWorkspace === next);
  }

  /** The model list load in flight, if any; a send made before the list arrives waits on it. */
  private modelsLoading?: Promise<void>;
  private modelsRevision = 0;
  private pickedModel?: string;
  private modelBarrier?: { ready: Promise<void>; finish: () => void };

  loadModels(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const revision = ++this.modelsRevision;
    if (!this.modelBarrier) {
      let finish!: () => void;
      const ready = new Promise<void>(resolve => { finish = resolve; });
      this.modelBarrier = { ready, finish };
    }
    const p = this.fetchModels(revision).finally(() => {
      if (this.modelsLoading !== p) return;
      this.modelsLoading = undefined;
      this.modelBarrier?.finish();
      this.modelBarrier = undefined;
    });
    this.modelsLoading = p;
    return p;
  }

  /** Wait for the latest catalog, even if the request that first prompted the wait never returns. */
  private waitForModelCatalog(): Promise<void> {
    if (!this.modelsLoading) void this.loadModels();
    return this.modelBarrier?.ready ?? Promise.resolve();
  }

  private async fetchModels(revision: number) {
    const current = () => !this.disposed && revision === this.modelsRevision;
    try {
      // `catalog()` carries the providers for the grouped picker; an older SDK (or a test double) only has `models()`.
      const model_ = this.mini.model as { catalog?: () => Promise<unknown>; models: () => Promise<unknown> };
      const answer = model_.catalog ? await model_.catalog() : await model_.models();
      if (!current()) return;
      const models = asModels(answer);
      const modelProviders = asProviderGroups(answer);
      const keys = models.map(modelKey);
      let model = this.state.model;
      if (model && model !== this.pickedModel && !keys.includes(model)) {
        // A bare model id from settings: find it under any provider.
        const m = models.find((x) => x.id === model);
        model = m ? modelKey(m) : "";
      }
      if (!model) {
        const d = models.find((m) => m.default) ?? models[0];
        model = d ? modelKey(d) : "";
      }
      this.set({ models, modelProviders, model, modelsLoaded: true, modelsError: undefined });
    } catch {
      if (current()) this.set({ models: [], modelProviders: [], modelsLoaded: true, modelsError: "Could not check available models." });
    }
  }

  private unavailableModelMessage(): string {
    if (!this.state.modelsLoaded) return "Mini is still checking available models.";
    return this.state.modelsError ? "Could not check available models. Retry the model check." : "Add a model in Settings › Agent › Models first.";
  }

  private windowsLearning = false;

  /**
   * Fills in context windows the host could not give when the list was loaded. A local server only knows a model's
   * window once it has loaded it, which a run makes it do. Nothing else of the list or the composer's choice changes,
   * and a host that cannot answer leaves the list as it was.
   */
  private async learnWindows() {
    if (this.windowsLearning || this.modelsLoading || !this.state.models.some((m) => m.contextWindow === undefined)) return;
    this.windowsLearning = true;
    const revision = this.modelsRevision;
    try {
      const fresh = asModels(await this.mini.model.models());
      if (this.disposed || revision !== this.modelsRevision) return;
      let learned = false;
      const models = this.state.models.map((m) => {
        if (m.contextWindow !== undefined) return m;
        const contextWindow = fresh.find((f) => f.id === m.id && f.provider === m.provider)?.contextWindow;
        if (contextWindow === undefined) return m;
        learned = true;
        return { ...m, contextWindow };
      });
      if (learned) this.set({ models });
    } catch {
      // The list stays as it was; the next run that ends asks again.
    } finally {
      this.windowsLearning = false;
    }
  }

  private composerSkillContext(conv?: Conversation): RunContext {
    const view = this.mini.context;
    return conv?.projectId
      ? { workspace: spelledAs(conv.projectWorkspace, view?.workspace) ?? view?.workspace, project: conv.projectId }
      : { workspace: view?.workspace, project: view?.project };
  }

  private sameSkillContext(a: RunContext, b: RunContext): boolean {
    return a.workspace === b.workspace && a.project === b.project;
  }

  async loadSkills() {
    const seq = ++this.skillListSeq;
    const context = this.composerSkillContext(this.state.conv);
    const skills = await this.platform.listSkills?.(context).catch(() => []);
    if (!this.disposed && seq === this.skillListSeq && this.sameSkillContext(context, this.composerSkillContext(this.state.conv))) {
      this.set({ skills: skills ?? [] });
      if (skills && await this.skillKeep.takeFolder(skills) && !this.disposed) await this.loadSkills();
    }
  }

  /** The skills live now for a run's workspace and project, to compare with the versions the run recorded; undefined when they cannot be listed. */
  async currentSkillsFor(context?: RunContext): Promise<SkillInfo[] | undefined> {
    if (!this.platform.listSkills) return undefined;
    try {
      return await this.platform.listSkills(context);
    } catch {
      return undefined;
    }
  }

  /** Metadata in the Host's saved skill list, not a fresh Portal check or permission to resume the run. */
  async readSavedRunSkills(context: RunContext): Promise<SkillInfo[] | undefined> {
    if (!context.workspace) return undefined;
    try {
      // Unlike the Composer's optional suggestions, a failed read cannot mean a known-empty list for a receipt.
      const result = await this.mini.cap<unknown>("actions.invoke", "skills", skillContext(context));
      const rows = Array.isArray(result) ? result : (result as { skills?: unknown } | null)?.skills;
      if (!Array.isArray(rows)) return undefined;
      const skills = asSkills(rows);
      if (skills.length !== rows.length || rows.some((row, i) => row.version !== undefined && row.version !== skills[i]?.version)) return undefined;
      return skills;
    } catch {
      return undefined;
    }
  }

  // ---------------------------------------------------------------- offering to save a repeated task as a skill

  /**
   * A run settled with an offer (the person has typed this kind of task often enough): the card appears above the composer in
   * that chat, but only when the host would let the Agent save a skill (`check`: no write, no model). Nothing else happens until
   * Yes. A card the person is working in is left alone. The counter has already recorded this offer (no other for a day,
   * `OFFER_GAP_MS`), so a chat the person has left by the time it settles loses it for that day.
   */
  private async showSkillOffer(convId: string, offer: SkillOffer): Promise<void> {
    const open = () => !this.disposed && this.state.conv?.id === convId && (!this.state.skillOffer || this.state.skillOffer.phase === "offer");
    if (!open()) return;
    let can = false;
    try { can = (await this.platform.canSaveSkills?.()) === true; } catch { can = false; }
    const bot = await this.botFor(offer);
    if ((!can && !bot) || !open()) return;
    this.skillOfferSeq++;
    this.set({ skillOffer: { convId, hintId: offer.hintId, title: offer.title, count: offer.count, runIds: offer.runIds, phase: "offer", ...(bot ? { bot } : {}), ...(can ? {} : { canSkill: false }) } });
    if (bot?.kind === "new") void this.lookForTeamBot().catch(() => undefined); // the card is up: this can only add to it
  }

  /** A team's published bot that does this already (controllerTeamBots.ts), loaded and asked for only when a new bot is on offer. */
  private async lookForTeamBot(): Promise<void> {
    const { TeamBotActions } = await import("./controllerTeamBots");
    this.teamBotsLoaded ??= new TeamBotActions({
      mini: this.mini,
      getState: () => this.state, set: (patch) => this.set(patch),
      isDisposed: () => this.disposed,
      ownBots: async () => (await Promise.all(this.state.convs.filter((b) => b.bot).map((b) => this.store.getConversation(b.id)))).filter((b): b is Conversation => !!b),
      taken: (hintId) => this.markHint(hintId, "saved"),
      show: async (id, suggest) => {
        await this.chatsChanged();
        if (id && suggest) this.set({ botSuggestion: { convId: id, ...suggest } });
        if (id) await this.open(id);
      },
    });
    await this.teamBotsLoaded.look();
  }
  /** A press on the card that introduces a team's bot. */
  teamBotAct(act: (a: TeamBotActions) => void | Promise<void>): void { if (this.teamBotsLoaded) void act(this.teamBotsLoaded); }

  /** The bot this repeated task could be, worked out from its runs with no model call (core/bot-offer.ts). */
  private async botFor(offer: SkillOffer): Promise<BotProposal | BotMatch | undefined> {
    try {
      const runs = (await Promise.all(offer.runIds.map((id) => this.store.getRun(id).catch(() => undefined)))).filter((r): r is Run => !!r);
      if (runs.length < offer.runIds.length) return undefined;
      return botOffer({ runs, title: offer.title, bots: this.state.convs, actions: this.state.actions });
    } catch {
      return undefined;
    }
  }

  /** "Meet the bot": it introduces itself. Nothing is made. */
  meetBot(): void {
    const offer = this.state.skillOffer;
    if (offer?.phase === "offer" && offer.bot?.kind === "new") this.set({ skillOffer: { ...offer, phase: "meet" } });
  }

  /** "Add this bot": the person admits it, under the name in the box. Its chat opens; its schedule waits there to be turned on. */
  async admitBot(name: string): Promise<void> {
    const offer = this.state.skillOffer;
    if (offer?.phase !== "meet" || offer.bot?.kind !== "new") return;
    const b = offer.bot, wanted = name.replace(/\s+/g, " ").trim();
    if (!wanted || wanted.length > BOT_NAME_MAX) { this.set({ skillOffer: { ...offer, error: `Give it a name of up to ${BOT_NAME_MAX} characters.` } }); return; }
    const { error: _error, ...clean } = offer;
    this.set({ skillOffer: { ...clean, phase: "admitting" } });
    try {
      const greeting = b.greeting.replace(b.name, () => wanted);
      await this.createBot(wanted, b.role, b.instructions, { mode: b.mode, scopes: b.scopes, identity: { greeting }, suggest: { when: b.when, prompt: b.prompt } });
      await this.markHint(offer.hintId, "saved");
      if (this.state.skillOffer?.hintId === offer.hintId) this.set({ skillOffer: undefined });
    } catch (e) {
      if (this.state.skillOffer?.hintId === offer.hintId) this.set({ skillOffer: { ...clean, phase: "meet", error: `Could not add this bot: ${errMessage(e)}` } });
    }
  }

  /** One of their bots does this already: open its chat with the request in the box, not sent. */
  async askBotInstead(): Promise<void> {
    const offer = this.state.skillOffer;
    if (offer?.phase !== "offer" || offer.bot?.kind !== "existing") return;
    const { id, prompt } = offer.bot;
    this.clearSkillOffer();
    await this.open(id);
    if (this.state.conv?.id === id) this.set({ prefill: { text: prompt, n: (this.state.prefill?.n ?? 0) + 1 } });
  }

  /** The card goes away: the next send, Not now, Cancel. A save that is going is not interrupted. */
  private clearSkillOffer(): void {
    const offer = this.state.skillOffer;
    if (!offer || offer.phase === "saving" || offer.phase === "admitting") return;
    this.skillOfferSeq++;
    this.skillOfferAbort?.abort();
    this.skillOfferAbort = undefined;
    this.set({ skillOffer: undefined });
  }

  /** Not now: this kind of task is not offered again. No model call. */
  async dismissSkillOffer(): Promise<void> {
    const offer = this.state.skillOffer;
    if (offer?.phase !== "offer" && offer?.phase !== "meet") return;
    this.clearSkillOffer();
    await this.markHint(offer.hintId, "dismissed");
  }

  /** Cancel: the card goes away and the task stays counted, as if the offer had been ignored. */
  cancelSkillOffer(): void {
    const phase = this.state.skillOffer?.phase;
    if (phase === "offer" || phase === "drafting" || phase === "preview") this.clearSkillOffer();
  }

  /** Cancel on the card that asks for a skill's values: the message stays in the box, not sent. */
  cancelSkillAsk(): void {
    if (this.state.skillAsk) this.set({ skillAsk: undefined });
  }

  /** Yes: draft the skill (one capped model call, or the template) and show it for review. Nothing is saved yet. */
  async acceptSkillOffer(): Promise<void> {
    const offer = this.state.skillOffer;
    if (offer?.phase !== "offer") return;
    const seq = ++this.skillOfferSeq;
    const abort = new AbortController();
    this.skillOfferAbort?.abort();
    this.skillOfferAbort = abort;
    // What the draft is made with is read now, before anything is awaited: the person may open another chat meanwhile.
    const o = this.runOptions(offer.convId);
    const key = o.model ? modelKey({ provider: o.provider, id: o.model }) : undefined;
    const info = key ? this.state.models.find((m) => modelKey(m) === key) : undefined;
    // (The card shows only in its own chat, so that is the open one.)
    const context = this.composerSkillContext(this.state.conv?.id === offer.convId ? this.state.conv : undefined);
    this.set({ skillOffer: { ...offer, phase: "drafting" } });
    const draft = await this.draftSkill(offer, abort, { provider: o.provider, info, context });
    if (seq !== this.skillOfferSeq || this.disposed) return;
    this.skillOfferAbort = undefined;
    this.set({ skillOffer: { ...offer, phase: "preview", draft } });
  }

  /**
   * Draft a skill from one sentence the person typed (the `/skill` command): the same card as the repeat offer, opened straight
   * at "drafting". Resolves `true` once the card is open (the draft is still being made); `false`, with the reason in
   * `state.error`, when nothing was started: an empty or password-like sentence, no chat open, a host that will not take skills,
   * or a card the person is already working in. A repeat offer that has not been answered is replaced and counts as dismissed.
   * One capped model call or the template, exactly as for the repeat offer; nothing is saved until Save, and no hint is kept.
   */
  async draftSkillFromSentence(text: string): Promise<boolean> {
    const read = readSentence(text);
    if (!read.ok) { this.set({ error: read.message }); return false; }
    const { sentence } = read;
    return this.openSkillCard(sentence, async (abort, using, taken) => ({ draft: await this.askForDraft(sentenceRequest(sentence, taken), abort, using, taken, () => templateDraft([sentence], sentence, taken)) }));
  }

  /** Whether "Save as a skill" has something to save here: a finished answer in a chat of the person's own. */
  canSaveChatSkill(): boolean {
    return !!this.platform.saveSkill && !this.mini.context?.org && canTeach(this.state.conv, this.state.runs);
  }

  /**
   * "Save as a skill": what the person asked in this chat, up to `upTo` when an answer is named, becomes a draft to read
   * (core/skillFromChat.ts says what may go into it, and what is taken out). Same card and same single capped call as a sentence.
   */
  async saveChatAsSkill(upTo?: string): Promise<boolean> {
    const conv = this.state.conv;
    if (!conv || !canTeach(conv, this.state.runs)) { this.set({ error: "There is nothing to save yet. Finish a task in this chat first." }); return false; }
    // An earlier answer may not have been read into this window yet.
    const known = { ...this.state.runs };
    await Promise.all(conv.items.map(async (i) => { if (i.kind === "run" && !known[i.runId]) { const r = await this.store.getRun(i.runId).catch(() => undefined); if (r) known[i.runId] = r; } }));
    if (this.state.conv?.id !== conv.id) return false;
    const runs = finishedRuns(conv, known, upTo);
    const lesson = lessonOf(runs);
    if (!lesson.prompts.length) { this.set({ error: `This chat has no words of yours that can go into a skill. ${leftOutLine(lesson.leftOut)}`.trim() }); return false; }
    return this.openSkillCard(conv.title, async (abort, using, taken) => {
      const made = await this.askForDraft(chatRequest(lesson, taken), abort, using, taken, () => chatTemplate(lesson, taken));
      const clean = cleanDraft(made, lesson, runs) ?? { draft: chatTemplate(lesson, taken), leftOut: lesson.leftOut };
      return { ...clean, fromChat: true };
    });
  }

  /**
   * The card of a skill being written, opened at "drafting" in the open chat. Resolves `true` once it is open; `make` goes on
   * and what it answers is shown for review, unless the card was closed meanwhile.
   */
  private async openSkillCard(title: string, make: (abort: AbortController, using: { provider?: string; info?: ModelInfo; context: RunContext }, taken: string[]) => Promise<Pick<SkillOfferUi, "draft" | "leftOut" | "fromChat">>): Promise<boolean> {
    const convId = this.state.conv?.id;
    if (!convId) { this.set({ error: "Open a chat first, then try again." }); return false; }
    const busy = () => {
      const phase = this.state.skillOffer?.phase;
      return phase === "drafting" || phase === "preview" || phase === "saving" || phase === "admitting";
    };
    if (busy()) { this.set({ error: "Finish or close the skill that is open first." }); return false; }
    let can = false;
    try { can = (await this.platform.canSaveSkills?.()) === true; } catch { can = false; }
    if (this.disposed) return false;
    if (!can) { this.set({ error: "Skills cannot be saved here." }); return false; }
    // Awaited above: the person may have opened a card or left the chat meanwhile.
    if (this.state.conv?.id !== convId) { this.set({ error: "Open a chat first, then try again." }); return false; }
    if (busy()) { this.set({ error: "Finish or close the skill that is open first." }); return false; }
    const replaced = this.state.skillOffer;
    const seq = ++this.skillOfferSeq;
    const abort = new AbortController();
    this.skillOfferAbort?.abort();
    this.skillOfferAbort = abort;
    // What the draft is made with is read now, before anything else is awaited.
    const o = this.runOptions(convId);
    const key = o.model ? modelKey({ provider: o.provider, id: o.model }) : undefined;
    const info = key ? this.state.models.find((m) => modelKey(m) === key) : undefined;
    const context = this.composerSkillContext(this.state.conv);
    this.set({ skillOffer: { convId, hintId: "", title, count: 0, runIds: [], phase: "drafting" } });
    void this.finishSkillDraft(seq, context, (taken) => make(abort, { provider: o.provider, info, context }, taken), replaced?.hintId);
    return true;
  }

  /** The rest of `openSkillCard`, after it has answered: make the draft and show it, unless the card was closed meanwhile. */
  private async finishSkillDraft(seq: number, context: RunContext, make: (taken: string[]) => Promise<Pick<SkillOfferUi, "draft" | "leftOut" | "fromChat">>, replacedHint?: string): Promise<void> {
    if (replacedHint) await this.markHint(replacedHint, "dismissed");
    const taken = ((await this.currentSkillsFor(context)) ?? this.state.skills).map((s) => s.name);
    const made = await make(taken);
    if (seq !== this.skillOfferSeq || this.disposed) return;
    const offer = this.state.skillOffer;
    if (!offer) return;
    this.skillOfferAbort = undefined;
    this.set({ skillOffer: { ...offer, phase: "preview", ...made } });
  }

  /**
   * What the person will review. A model sees only the prompts the person typed (read back from the runs behind the offer, or the
   * offer's title when they are gone), the action ids of the latest run and the names of the skills already there, in one call
   * capped at `DRAFT_MAX_TOKENS`. With an external harness, no model, or a call that fails or answers nothing usable, the
   * template is used and no call is made (or none is waited for).
   */
  private async draftSkill(offer: SkillOfferUi, abort: AbortController, using: { provider?: string; info?: ModelInfo; context: RunContext }): Promise<SkillDraft> {
    const runs = (await Promise.all(offer.runIds.map((id) => this.store.getRun(id).catch(() => undefined)))).filter((r): r is Run => !!r);
    // The same care as "Save as a skill": no private details, and no words a page wrote (core/skillFromChat.ts).
    const prompts = lessonOf(runs).prompts.slice(0, MAX_PROMPTS);
    if (!prompts.length) prompts.push(withoutPrivate(offer.title));
    const taken = ((await this.currentSkillsFor(using.context)) ?? this.state.skills).map((s) => s.name);
    const template = () => templateDraft(prompts, withoutPrivate(offer.title), taken);
    return this.askForDraft(draftRequest(prompts, runs[0] ? toolActions(runs[0].steps) : [], taken), abort, using, taken, template);
  }

  /**
   * The one draft call, shared by the repeat offer and the one-sentence draft: one streamed `complete` capped at
   * `DRAFT_MAX_TOKENS`, given up after `SKILL_DRAFT_MS`. The reply is parsed and made safe by `checkDraft`; the template is
   * used for an external harness (it would start a whole agent turn and ignore the cap), no model, an error, a timeout, a
   * reply that is too long or one that is not usable.
   */
  private async askForDraft(request: { system: string; user: string }, abort: AbortController, using: { provider?: string; info?: ModelInfo }, taken: string[], template: () => SkillDraft): Promise<SkillDraft> {
    const { info } = using;
    if (!info || info.providerKind === "local_agent") return template();
    const { system, user } = request;
    const req: CompleteRequest = { ...(using.provider ? { provider: using.provider } : {}), model: info.id, system, messages: [{ role: "user", content: user }], maxTokens: DRAFT_MAX_TOKENS, thinking: "off", stream: true };
    const timer = setTimeout(() => abort.abort(), SKILL_DRAFT_MS);
    let text = "";
    try {
      for await (const chunk of this.platform.complete(req, abort.signal)) {
        if (abort.signal.aborted || chunk.type === "error") return template();
        if (chunk.type === "text" && typeof chunk.text === "string") text += chunk.text;
        if (text.length > SKILL_REPLY_MAX) return template();
      }
    } catch {
      return template();
    } finally {
      clearTimeout(timer);
    }
    const parsed = abort.signal.aborted ? undefined : parseDraft(text);
    return (parsed && checkDraft(parsed, taken)) ?? template();
  }

  /**
   * Save: the host creates the skill. A refusal (name taken, folder full, invalid) keeps the preview open with the reason.
   * `steps` is the text the person left in the steps box (omitted when they never opened it); it goes through the same checks as
   * a model's draft, and an empty or unsafe text keeps the card open with the reason.
   */
  async saveSkillOffer(name: string, steps?: string): Promise<void> {
    const offer = this.state.skillOffer;
    if (offer?.phase !== "preview" || !offer.draft || !this.platform.saveSkill) return;
    const wanted = name.trim();
    if (wanted !== offer.draft.name && skillName(wanted, []) !== wanted) {
      this.set({ skillOffer: { ...offer, error: "Use lowercase letters, digits and hyphens for the name." } });
      return;
    }
    let body = offer.draft.body;
    if (steps !== undefined && steps.replace(/\r\n?/g, "\n").trim() !== body) {
      const checked = checkSteps(steps);
      if (!checked.ok) {
        this.set({ skillOffer: { ...offer, error: checked.message } });
        return;
      }
      body = checked.body;
    }
    const draft = { ...offer.draft, name: wanted, body };
    this.set({ skillOffer: { ...offer, phase: "saving", draft, error: undefined } });
    try {
      const saved = await this.platform.saveSkill(draft);
      this.set({ skillOffer: { ...offer, phase: "saved", draft: { ...draft, name: saved.name }, error: undefined } });
      await this.markHint(offer.hintId, "saved", saved.name);
      await this.loadSkills();
    } catch (e) {
      this.set({ skillOffer: { ...offer, phase: "preview", draft, error: skillSaveError(e, wanted) } });
    }
  }

  /** Remember what the person did with an offer. Advisory: a failure here changes nothing they see. */
  private async markHint(hintId: string, state: HintState, skill?: string): Promise<void> {
    // A skill drafted from a sentence has no counted task behind it, so there is no hint to update.
    if (!hintId) return;
    await updateKv<HintStore>(this.platform.store, K.skillHints, (cur) => setHintState(cur, hintId, state, skill)).catch(() => undefined);
  }

  async loadActions() {
    try {
      let list: ActionInfo[];
      try {
        list = asActions(await this.mini.cap("actions.invoke", "list", {}));
      } catch {
        list = asActions(await this.mini.actions.list());
      }
      this.set({ actions: list });
      answerIcons.setSource(this.mini, iconSourceOf(list));
    } catch {
      this.set({ actions: [] });
      answerIcons.setSource(undefined, undefined);
    }
  }

  /** Context sources the composer can offer, from the installed apps' read actions. */
  attachSources(): AttachSource[] {
    const out: AttachSource[] = [];
    const find = (re: RegExp) => this.state.actions.filter((a) => re.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0];
    const page = find(/^browser\.read\.v\d+$/);
    if (page) out.push({ kind: "page", label: "This page", icon: "doc", action: page.id, hint: "The page you have open" });
    const term = find(/^terminal\.(output|read|buffer|last)[a-z_]*\.v\d+$/);
    if (term) out.push({ kind: "terminal", label: "Terminal output", icon: "term", action: term.id, hint: "What the terminal last printed" });
    const file = find(/^(files|editor|fs)\.(read|open)[a-z_]*\.v\d+$/);
    if (file) out.push({ kind: "file", label: "File", icon: "file", action: file.id, needsPath: true, hint: "A file by name or path" });
    const shot = find(/^browser\.screenshot\.v\d+$/);
    if (shot) out.push({ kind: "image", label: "Browser screenshot", icon: "window", action: shot.id, hint: "A picture of the page you have open" });
    // Always offered when the Reader can answer: finding out whether a PDF is open would start the Reader and might ask for approval.
    const pdf = pdfSource(this.state.actions);
    if (pdf) out.push({ kind: "file", label: "PDF in Reader", icon: "doc", action: pdf, openPdf: true, hint: "The PDF you have open" });
    return out;
  }

  /**
   * The person's open tabs the composer's "@" list can offer: one read-only call to the Browser's tab list, with nothing read
   * from any page. Empty when the list or the page read is not installed, and when the call fails or waits for a decision;
   * it never shows an error, because the list is only an offer.
   */
  async openTabs(): Promise<OpenTab[]> {
    if (!this.attachSources().some((x) => x.kind === "page")) return [];
    const list = this.state.actions.filter((a) => /^browser\.tabs\.list\.v\d+$/.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0];
    if (!list) return [];
    try {
      const res = await this.mini.invoke(list.id, {});
      return res.status === "ok" ? openTabsFrom(res.output) : [];
    } catch {
      return [];
    }
  }

  /**
   * Workspace files whose name matches what the person typed, for the "Attach files…" list: one read-only call to the Files
   * search, names only, with no file text read (a one-byte budget) and blocked paths dropped by the Files action and again
   * here. Undefined when no search ran or none answered: too few characters, a typed path, no search installed, or a call that
   * threw, is waiting for a decision, was denied or answered junk. A call can still be logged or ask first if the person's rules
   * say so, so the caller stops searching on undefined. It never shows an error and never logs the query.
   */
  async searchFiles(q: string): Promise<FileMatch[] | undefined> {
    const query = fileSearchQuery(q);
    const action = fileSearchSource(this.state.actions);
    if (!query || !action) return undefined;
    try {
      const res = await this.mini.invoke(action, { query, byteBudget: 1 });
      const out = res.status === "ok" && typeof res.output === "object" && res.output ? (res.output as { results?: unknown }) : undefined;
      return out && Array.isArray(out.results) ? fileMatchesFrom(out, query) : undefined;
    } catch {
      return undefined;
    }
  }

  /** The workspace's folders this chat can be given to build in, by name. Throws when the folder cannot be read. */
  async projectFolders(): Promise<string[]> {
    return projectFoldersFrom(await this.mini.cap("host.fs", "list", { path: "." }));
  }

  /** Give the open chat (or the new one) a project folder for a coding agent, or none. */
  async setProjectFolder(name: string | undefined): Promise<void> {
    const conv = this.state.conv;
    if (conv?.bot) return;
    if (this.state.session.running) { this.set({ info: "Wait for the run to finish, or stop it, before changing the project folder." }); return; }
    if (!conv) { this.set({ projectFolder: name }); return; }
    try {
      await this.editConv((c) => {
        if (name) c.projectFolder = name;
        else delete c.projectFolder;
      });
    } catch (e) {
      this.set({ error: `Could not change the project folder: ${errMessage(e)}` });
    }
  }

  /** Reads in flight. One drop can start two (pictures and Office files), so each one keeps its own say. */
  private readonly attachmentReads = new Set<object>();
  /** What the reads that ran together have said so far; the composer shows all of it, not just the last. */
  private attachmentErrors: string[] = [];
  /** The tabs among those reads that could not be read, told together on one line (`tabReadErrors`) rather than one each. */
  private tabFailures: TabFailure[] = [];

  private retireAttachmentRead() {
    if (!this.attachmentReads.size) return;
    this.attachmentReads.clear();
    this.attachmentErrors = [];
    this.tabFailures = [];
    this.set({ attaching: undefined, attachRetry: undefined });
  }

  /** Whether the composer on screen now still is, later, the one on screen. */
  private sameComposer(): () => boolean {
    const nav = this.navSeq, id = this.openId(), slot = this.state.newChatKey;
    const scope = this.goalWorkspaceScope();
    return () => !this.disposed && this.navSeq === nav && this.openId() === id &&
      this.state.newChatKey === slot && this.goalWorkspaceScope() === scope;
  }

  /** An attachment is for the composer that asked for it, not whichever chat is open after reading. */
  private startAttachmentRead(kind: AttachSource["kind"]) {
    const current = this.sameComposer();
    const read = {};
    const alone = !this.attachmentReads.size;
    if (alone) { this.attachmentErrors = []; this.tabFailures = []; }
    this.attachmentReads.add(read);
    this.set({ attaching: kind, ...(alone ? { error: undefined, attachRetry: undefined } : {}) });
    return {
      current,
      /** `failure` is a tab that could not be read: it is told with the others on one line, and offered a "Try again" unless it is gone. */
      finish: (error?: string, failure?: TabFailure) => {
        if (this.disposed || !this.attachmentReads.delete(read)) return;
        if (error && current() && !this.attachmentErrors.includes(error)) this.attachmentErrors.push(error);
        if (failure && current() && !this.tabFailures.some((f) => f.id === failure.id)) this.tabFailures.push(failure);
        const tabLine = tabReadErrors(this.tabFailures);
        const lines = tabLine ? [...this.attachmentErrors, tabLine] : this.attachmentErrors;
        const said = lines.length ? { error: lines.join(" ") } : {};
        const again = this.tabFailures.filter(tabReadRetryable).map(({ id, title }) => ({ id, title }));
        const retry = again.length ? { attachRetry: { tabs: again, error: tabLine } } : {};
        // The spinner stays until the last read of the drop is done.
        this.set(this.attachmentReads.size ? { ...said, ...retry } : { attaching: undefined, ...said, ...retry });
        if (!this.attachmentReads.size) { this.attachmentErrors = []; this.tabFailures = []; }
      },
    };
  }

  /**
   * The pages the person visited or bookmarked that the composer's "@" list can offer for what was typed: two read-only calls,
   * the Browser's history search (asked for `q`) and its bookmark list (filtered here by the same words), each answering on its
   * own. Nothing is opened or read. A source that is not installed, throws, is denied or waits for a decision gives no rows, and
   * never an error: the list is only an offer. Visited pages are private content of another app, so Mini asks the person before
   * the Agent may read them: they are searched only when the person asked for them (`visited`, from `@history:`), never as a side
   * effect of typing a word after "@".
   */
  async recentPages(q: string, opts: { visited?: boolean } = {}): Promise<PagePick[]> {
    const find = (re: RegExp) => this.state.actions.filter((a) => re.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0];
    const history = opts.visited ? find(/^browser\.history\.search\.v\d+$/) : undefined;
    const bookmarks = find(/^browser\.bookmarks\.list\.v\d+$/);
    const ask = async (a: { id: string } | undefined, input: Record<string, unknown>, read: (raw: unknown) => PagePick[]): Promise<PagePick[]> => {
      if (!a) return [];
      try {
        const res = await this.mini.invoke(a.id, input);
        return res.status === "ok" ? read(res.output) : [];
      } catch {
        return [];
      }
    };
    const [seen, saved] = await Promise.all([ask(history, { q: q.trim(), limit: 30 }, historyPicksFrom), ask(bookmarks, {}, bookmarkPicksFrom)]);
    return [...seen, ...saved.filter((p) => pageMatches(p, q))];
  }

  /**
   * A page picked from history or bookmarks, as one `page` chip holding only its title and address. The page is not opened or
   * read: reading takes a tab, and a suggestion must not navigate. The chip says so, and the model reads it as untrusted data
   * like any page. Picking the same page again replaces its chip; a full message says so and keeps its chips.
   */
  attachLink(p: PagePick): void {
    const refId = `link:${p.key}`;
    const pages = this.state.attachments.filter((a) => a.kind === "page");
    if (pages.length >= MAX_ATTACHMENTS && !pages.some((a) => a.refId === refId)) {
      this.set({ error: `A message can carry up to ${MAX_ATTACHMENTS} pages.` });
      return;
    }
    const chip: ContextAttachment = { kind: "page", label: tabText(p.title, 40) || p.host, refId, text: linkChipText(p) };
    this.set({ attachments: [...this.state.attachments.filter((a) => !(a.kind === "page" && a.refId === refId)), chip] });
  }

  /**
   * Adds the one chip `read` gives (yourwork/: the last errors, what changed, a place in a file), read at the press. The same thing
   * pressed again takes the place of its older chip, also of one that another app handed over (Terminal's "Ask the Agent about it").
   * What `read` throws is said as it is: whoever reads writes plain words.
   */
  async attachRead(kind: AttachSource["kind"], read: () => Promise<ContextAttachment>): Promise<void> {
    const reading = this.startAttachmentRead(kind);
    let error: string | undefined;
    try {
      const chip = await read();
      if (reading.current()) this.set({ attachments: [...this.state.attachments.filter((a) => (a.refId ? a.refId !== chip.refId : a.kind !== chip.kind || a.label !== chip.label)), chip] });
    } catch (e) {
      error = errMessage(e);
    } finally {
      reading.finish(error);
    }
  }

  /** Reads what a chip stands for and puts it in that chip's place (askSetReads.ts). One taken off meanwhile stays off; one that cannot be used goes, with the words `read` throws. */
  async replaceRead(chip: ContextAttachment, read: () => Promise<ContextAttachment>): Promise<void> {
    const reading = this.startAttachmentRead(chip.kind === "file" ? "file" : "doc");
    let next: ContextAttachment[] = [], error: string | undefined;
    try { next = [await read()]; } catch (e) { error = errMessage(e); }
    if (reading.current()) this.set({ attachments: this.state.attachments.flatMap((a) => (a === chip ? next : [a])) });
    reading.finish(error);
  }

  /**
   * Reads one context source into the message. `tab` is an open tab picked from the "@" list: that tab's page is read by its
   * id, as a page like "This page" (so it is wrapped as untrusted and cut the same), and the Browser's own approval for a
   * person's tab applies. Its failures are told in plain words, never the Browser's message.
   */
  async attach(src: AttachSource, path?: string, tab?: { id: string; title: string }) {
    if (src.openPdf) return this.attachOpenPdf(src);
    const pages = this.state.attachments.filter((a) => a.kind === "page");
    if (tab && pages.length >= MAX_ATTACHMENTS && !pages.some((a) => a.refId === tab.id)) {
      this.set({ error: `A message can carry up to ${MAX_ATTACHMENTS} pages.` });
      return;
    }
    // A typed .pdf path is read by the Reader, which has the words; the Files action answers a PDF with a hint and no text.
    const pdfPath = src.needsPath && path && /\.pdf$/i.test(path.trim()) ? path.trim() : undefined;
    const pdf = pdfPath ? pdfSource(this.state.actions) : undefined;
    if (pdfPath && !pdf) {
      this.set({ error: "Install the Reader app to read PDFs." });
      return;
    }
    const read = this.startAttachmentRead(src.kind);
    let error: string | undefined;
    let failure: TabFailure | undefined;
    try {
      // The margin leaves room for the page headings and the closing note: the Reader counts only the page text.
      const res = await this.mini.invoke(pdf ?? src.action, pdf ? { path: pdfPath, maxChars: ATTACH_MAX_CHARS - 4_000 } : src.needsPath ? { path } : tab ? { tabId: tab.id } : {});
      if (!read.current()) return;
      if (res.status !== "ok" && tab) {
        failure = { id: tab.id, title: tab.title, status: res.status, ...(res.status === "denied" ? { code: res.error.code } : {}) };
        return;
      }
      if (res.status !== "ok") throw new Error(res.status === "denied" ? res.error.message : "Waiting for approval to read it.");
      if (pdfPath) {
        // Already within the cap, with a closing line saying where it stops: nothing is cut again below.
        const body = pdfAttachText(res.output, ATTACH_MAX_CHARS);
        if (!body) throw new Error("that PDF has no text to read");
        const name = fileNameOf(pdfPath) || "PDF";
        this.set({ attachments: [...this.state.attachments.filter((x) => !(x.kind === "file" && x.label === name)), fileChip(name, body, pdfFrom(res.output, pdfPath))] });
        return;
      }
      if (src.kind === "image") {
        // A screenshot goes through the same checks and shrinking as a picture the person pastes.
        const shot = imageFromOutput(res.output);
        if (!shot) throw new Error("it did not return an image");
        if (this.state.attachments.filter((a) => a.kind === "image").length >= MAX_IMAGES) throw new Error(IMAGE_ERRORS.tooMany);
        const img = await readImage(blobOf(shot));
        if (!read.current()) return;
        this.set({ attachments: [...this.state.attachments, imageAttachment(uniqueLabel(src.label, this.state.attachments), img)] });
        return;
      }
      if (tab) {
        const chip = this.tabChip(res.output, tab);
        this.set({ attachments: [...this.state.attachments.filter((x) => !(x.kind === "page" && x.refId === tab.id)), chip] });
        return;
      }
      const out = res.output as Record<string, unknown> | string;
      const file = src.kind === "file" ? fileText(out, ATTACH_MAX_CHARS, path) : undefined;
      const text = file?.text ?? (typeof out === "string" ? out : String(out?.text ?? out?.content ?? out?.output ?? JSON.stringify(out, null, 1)));
      const label = src.kind === "page" && typeof out === "object" && (out?.title || out?.url)
        ? String(out.title ?? out.url).slice(0, 40)
        : src.kind === "file" && path
          ? fileNameOf(path) || path
          : src.label;
      const a: ContextAttachment = { kind: src.kind, label, text: text.slice(0, ATTACH_MAX_CHARS) };
      // A file opens again in the Editor, by the name the app that read it gave.
      const from = src.kind === "page" ? await this.listedPageFrom(res.output)
        : src.kind === "file" && path ? parseSource({ kind: "file", path: typeof out === "object" && typeof out?.path === "string" ? out.path : path }) ?? undefined : undefined;
      if (!read.current()) return;
      if (from) a.from = from;
      const whole = file?.cutFrom ?? text.length;
      if (whole > ATTACH_MAX_CHARS) this.cutAttachments.set(a, whole);
      if (file?.none) this.set({ info: `${label} has no text to read here, so only its name goes along.` });
      this.set({ attachments: [...this.state.attachments.filter((x) => !(x.kind === a.kind && x.label === a.label)), a] });
    } catch (e) {
      if (tab) failure = { id: tab.id, title: tab.title, status: "failed", ...thrownCode(e) };
      else error = `Could not attach ${src.label.toLowerCase()}: ${errMessage(e)}`;
    } finally {
      read.finish(error, failure);
    }
  }

  /**
   * The PDF the Reader has open, as a chip named after the file: its text action is called with no path (it answers for
   * the open document) and a page budget, and the pages are headed and closed like a typed .pdf path. The Reader's
   * messages are written for the model, so each problem is told in `openPdfError`'s words.
   */
  private async attachOpenPdf(src: AttachSource) {
    const action = pdfSource(this.state.actions) ?? src.action;
    const read = this.startAttachmentRead(src.kind);
    let error: string | undefined;
    try {
      const res = await this.mini.invoke(action, { maxChars: ATTACH_MAX_CHARS - 4_000 });
      if (!read.current()) return;
      if (res.status !== "ok") {
        error = openPdfError(res.status, res.status === "denied" ? res.error.message : undefined);
        return;
      }
      const body = pdfAttachText(res.output, ATTACH_MAX_CHARS);
      if (!body) {
        error = openPdfError("denied", "no selectable text");
        return;
      }
      const name = openPdfName(res.output);
      this.set({ attachments: [...this.state.attachments.filter((x) => !(x.kind === "file" && x.label === name)), fileChip(name, body, pdfFrom(res.output))] });
    } catch (e) {
      // The host answers an app's own error (no PDF open, no text) as a failed call, which the SDK throws: its words are matched, never shown.
      error = openPdfError("failed", e instanceof Error ? e.message : undefined);
    } finally {
      read.finish(error);
    }
  }

  /** What sits beside this view (a page, a note, a task, a file…), as the shell tells it. An older shell, or none, gives nothing. */
  async besideViews(): Promise<BesideView[]> {
    try { return (await this.mini.ui.besideViews?.()) ?? []; } catch { return []; }
  }

  /**
   * One view from beside this chat as a chip. A note is read by its id (`notes.get.v1`) and holds its text and when it last
   * changed; a page is read by its tab like the "@" pick reads it; any other thing as its own pick is (besideItems.ts). Picking the same view again replaces its chip; a message that
   * is full says so and keeps its chips. A view that cannot be read is told in plain words and leaves the message as it was.
   */
  async attachBeside(v: BesideView): Promise<void> {
    const id = besideChipId(v);
    if (v.kind === "note") return this.attachBesideNote(v, id);
    if (v.kind === "item") return attachBesideItem(this, v);
    const pages = this.state.attachments.filter((a) => a.kind === "page");
    if (pages.length >= MAX_ATTACHMENTS && !pages.some((a) => a.refId === id)) {
      this.set({ error: `A message can carry up to ${MAX_ATTACHMENTS} pages.` });
      return;
    }
    const src = this.attachSources().find((x) => x.kind === "page");
    if (!src) {
      this.set({ error: tabReadError("failed", undefined, v.title) });
      return;
    }
    const read = this.startAttachmentRead("page");
    let failure: TabFailure | undefined;
    try {
      const res = await this.mini.invoke(src.action, { tabId: v.tabId });
      if (!read.current()) return;
      if (res.status !== "ok") {
        failure = { id: v.tabId, title: v.title, status: res.status, ...(res.status === "denied" ? { code: res.error.code } : {}) };
      } else {
        const chip = this.tabChip(res.output, { id: v.tabId, title: v.title });
        chip.refId = id;
        this.set({ attachments: [...this.state.attachments.filter((a) => a.refId !== id), chip] });
      }
    } catch (e) {
      failure = { id: v.tabId, title: v.title, status: "failed", ...thrownCode(e) };
    } finally {
      read.finish(undefined, failure);
    }
  }

  private async attachBesideNote(v: Extract<BesideView, { kind: "note" }>, id: string) {
    const notes = this.state.attachments.filter((a) => a.refId?.startsWith("beside:note:"));
    if (notes.length >= MAX_ATTACHMENTS && !notes.some((a) => a.refId === id)) {
      this.set({ error: `A message can carry up to ${MAX_ATTACHMENTS} notes.` });
      return;
    }
    const read = this.startAttachmentRead("doc");
    let error: string | undefined;
    try {
      const res = await this.mini.invoke("notes.get.v1", { id: v.noteId });
      if (!read.current()) return;
      const name = tabText(v.title, 40);
      if (res.status !== "ok") {
        error = res.status === "pending" ? `Waiting for an answer to read ${name ? `“${name}”` : "that note"}.` : `Could not read ${name ? `“${name}”` : "that note"}: ${res.status === "denied" ? res.error.message : "it could not be read"}`;
        return;
      }
      const chip = noteChip(v, res.output, ATTACH_MAX_CHARS);
      if (!chip) {
        error = `Could not read ${name ? `“${name}”` : "that note"}.`;
        return;
      }
      this.set({ attachments: [...this.state.attachments.filter((a) => a.refId !== id), chip] });
    } catch (e) {
      error = `Could not read that note: ${errMessage(e)}`;
    } finally {
      read.finish(error);
    }
  }

  /** Every view beside this chat that is not already a chip, each read as `attachBeside` reads one. */
  async attachAllBeside(): Promise<void> {
    const rows = besideRows(await this.besideViews(), this.state.attachments).filter((r) => !r.added);
    await Promise.all(rows.map((r) => this.attachBeside(r.view)));
  }

  /**
   * Where "This page" is, kept only when the Browser lists that tab: it answers for its latest tab without saying whether that
   * one is private, and its list never holds a private tab. Not listed, or no list: the page's text goes along as before, with
   * no address.
   */
  private async listedPageFrom(output: unknown): Promise<SourceRef | undefined> {
    const id = (output as { tabId?: unknown } | null)?.tabId;
    const list = this.state.actions.filter((a) => /^browser\.tabs\.list\.v\d+$/.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0];
    if (typeof id !== "string" || !list) return undefined;
    try {
      const res = await this.mini.invoke(list.id, {});
      const tabs = res.status === "ok" ? (res.output as { tabs?: unknown } | null)?.tabs : undefined;
      return Array.isArray(tabs) && tabs.some((t) => t?.id === id && t.private !== true) ? pageFrom(output) : undefined;
    } catch {
      return undefined;
    }
  }

  /** The notes the "@" list can offer (noteMentions.ts); undefined when Notes did not answer. */
  findNotes(q: string) { return findNotes(this, q); }

  /** One note picked from the "@" list, read by its id into the same chip the note beside the chat gives. */
  attachNote(id: string, title: string): Promise<void> {
    return this.attachBesideNote({ kind: "note", itemId: "", noteId: id, title }, noteChipId(id));
  }

  /**
   * A tab's page as a chip: read by its id, wrapped as untrusted and cut like "This page", named by the page's title (then the
   * row's) and identified by its tab, so a page that moved on is still the one picked; where the page is goes along as its
   * source (`from`). A page that is not the tab asked for is never taken in its place.
   */
  private tabChip(output: unknown, tab: { id: string; title: string }, words?: string): ContextAttachment {
    const out = output as Record<string, unknown> | string;
    const text = words ?? (typeof out === "string" ? out : String(out?.text ?? out?.content ?? out?.output ?? JSON.stringify(out, null, 1)));
    if (typeof out === "object" && typeof out?.tabId === "string" && out.tabId !== tab.id) throw new Error("the page came from another tab");
    const label = tabText(typeof out === "object" ? out?.title : undefined, 40) || tabText(tab.title, 40) || "Tab";
    const chip: ContextAttachment = { kind: "page", label, text: text.slice(0, ATTACH_MAX_CHARS), refId: tab.id };
    const from = pageFrom(out, label);
    if (from) chip.from = from;
    if (text.length > ATTACH_MAX_CHARS) this.cutAttachments.set(chip, text.length);
    return chip;
  }

  /**
   * Sends `opts.text` (by default "Summarize this page") with one open tab's page as this message's own attachment: the box, its words and its chips
   * are left as they are. The page is read as the "@" pick reads it. With `read: "captions"` (a video) the tab's captions are read
   * instead, when the Browser can; a Browser that cannot, or a tab that holds no video, is read as a page and asked the page request. When it cannot be read nothing is sent, and the line
   * under the box names the tab and says why (no "Try again": the starter that sent it is the way to try again).
   */
  async sendPage(tab: { id: string; title: string }, opts: { how?: FollowUp; text?: string; read?: "captions" } = {}): Promise<boolean | undefined> {
    const src = this.attachSources().find((x) => x.kind === "page");
    if (!src) {
      this.set({ error: tabReadError("failed", undefined, tab.title) });
      return;
    }
    // A video starter reads the captions when the Browser can give them; an older Browser has no such action, and then the page is read.
    const captions = opts.read === "captions" ? this.state.actions.find((a) => /^browser\.page\.transcript\.v\d+$/.test(a.id) && a.sideEffect === "none") : undefined;
    const read = this.startAttachmentRead("page");
    let chip: ContextAttachment | undefined;
    let error: string | undefined;
    let ofCaptions = false;
    try {
      let res = await this.mini.invoke(captions?.id ?? src.action, { tabId: tab.id });
      if (!read.current()) return;
      if (res.status === "ok" && captions) {
        const out = res.output as { available?: unknown; reason?: unknown; tabId?: unknown } | null;
        if (out?.available === true) {
          if (typeof out.tabId === "string" && out.tabId !== tab.id) throw new Error("the captions came from another tab");
          ofCaptions = true;
          const fitted = videoChipText(res.output as Record<string, unknown>, ATTACH_MAX_CHARS);
          chip = this.tabChip(res.output, tab, fitted);
          const whole = videoChipText(res.output as Record<string, unknown>).length;
          if (whole > fitted.length) this.cutAttachments.set(chip, whole);
        } else if (out?.available === false && out.reason === "not_a_video") {
          // The tab holds no video after all (the page changed since the list was read): it is read as a page.
          res = await this.mini.invoke(src.action, { tabId: tab.id });
          if (!read.current()) return;
        } else if (out?.available === false) {
          error = videoReadError(typeof out.reason === "string" ? out.reason : undefined, tab.title);
        } else {
          error = tabReadError("failed", undefined, tab.title);
        }
      }
      if (!chip && !error) {
        if (res.status !== "ok") error = tabReadError(res.status, res.status === "denied" ? res.error.code : undefined, tab.title);
        else chip = this.tabChip(res.output, tab);
      }
    } catch (e) {
      error = tabReadError("failed", thrownCode(e).code, tab.title);
    } finally {
      read.finish(error);
    }
    if (!chip || !read.current()) return;
    const asked = (opts.text ?? (ofCaptions ? VIDEO_SUMMARY_PROMPT : PAGE_SUMMARY_PROMPT));
    const text = ofCaptions ? asked : asked.replace(VIDEO_SUMMARY_PROMPT, PAGE_SUMMARY_PROMPT);
    return this.send(text, { ...(opts.how ? { how: opts.how } : {}), attachments: [chip] });
  }

  /**
   * "Try again" for tabs that could not be read: reads the tabs of `attachRetry` that are still open, as the "@" pick does.
   * A tab that has been closed since is left out; when none is left the line says so.
   */
  async retryTabReads(): Promise<void> {
    const retry = this.state.attachRetry;
    const src = this.attachSources().find((x) => x.kind === "page");
    if (!retry || !src || this.attachmentReads.size) return;
    this.set({ attachRetry: undefined });
    // The tabs belong to the composer that offered "Try again": if the person moves on while the list is fetched, nothing is read into the next one.
    const nav = this.navSeq, id = this.openId(), slot = this.state.newChatKey, scope = this.goalWorkspaceScope();
    const open = new Set((await this.openTabs()).map((t) => t.id));
    if (this.disposed || this.navSeq !== nav || this.openId() !== id || this.state.newChatKey !== slot || this.goalWorkspaceScope() !== scope || this.attachmentReads.size) return;
    const tabs = retry.tabs.filter((t) => open.has(t.id));
    if (!tabs.length) {
      this.set({ error: tabReadErrors(retry.tabs.map((t) => ({ ...t, status: "denied", code: "not_found" }))) });
      return;
    }
    await this.attachTabGroup(src, tabs);
  }

  /**
   * Attaches each tab of a tab group picked from the "@" list, as `attach` does one tab. Only as many as the page cap
   * leaves room for are read, in the group's order, and the message says how many were left out.
   */
  async attachTabGroup(src: AttachSource | undefined, tabs: readonly { id: string; title: string }[]) {
    if (!src || !tabs.length) return;
    // Counted as `attach` counts: every page chip, with a tab or without.
    const pages = this.state.attachments.filter((a) => a.kind === "page");
    const held = new Set(pages.map((a) => a.refId));
    const fresh = tabs.filter((t) => !held.has(t.id));
    const room = Math.max(0, MAX_ATTACHMENTS - pages.length);
    if (!fresh.length) return;
    if (!room) {
      this.set({ error: `A message can carry up to ${MAX_ATTACHMENTS} pages.` });
      return;
    }
    const picked = fresh.slice(0, room);
    await Promise.all(picked.map((t) => this.attach(src, undefined, t)));
    if (picked.length < fresh.length && !this.disposed) {
      const cut = `Attached ${picked.length} of ${fresh.length} tabs: a message can carry up to ${MAX_ATTACHMENTS} pages.`;
      this.set({ error: this.state.error ? `${this.state.error} ${cut}` : cut });
    }
  }

  /** How long an attachment's text was before it was cut to fit, when it was cut. `Infinity`: longer than was read. */
  attachmentCut(a: ContextAttachment): number | undefined {
    return this.cutAttachments.get(a);
  }

  detach(i: number) {
    if (!this.state.attachments[i]) return;
    this.set({ attachments: this.state.attachments.filter((_, j) => j !== i) });
    this.retireEmptyRecoveredDraft(this.openId());
  }

  /**
   * Images the person pasted, dropped or picked: each is checked, scaled down when it is big, and added as a chip. What
   * cannot be attached (not an image, too large, too many) is said in the composer; the rest are still attached.
   */
  async attachImageFiles(files: readonly File[], label = "Image"): Promise<number> {
    const errors: string[] = [];
    let added = 0;
    const read = this.startAttachmentRead("image");
    try {
      for (const f of files) {
        if (!read.current()) break;
        if (this.state.attachments.filter((a) => a.kind === "image").length >= MAX_IMAGES) {
          errors.push(IMAGE_ERRORS.tooMany);
          break;
        }
        try {
          const img = await readImage(f);
          if (!read.current()) break;
          this.set({ attachments: [...this.state.attachments, imageAttachment(uniqueLabel(imageLabel(f, label), this.state.attachments), img)] });
          added++;
        } catch (e) {
          errors.push(`${imageLabel(f, label)}: ${errMessage(e)}`);
        }
      }
    } finally {
      read.finish(errors.length ? [...new Set(errors)].join(" ") : undefined);
    }
    return added;
  }

  /**
   * PDF, Word, Excel, PowerPoint and text files the person dropped, pasted or picked: the words are read here, in the window, and each file
   * is added as a chip of untrusted text. What cannot be read (empty, too big, protected, damaged, too many) is said in
   * the composer by file name; the rest are still attached.
   */
  async attachDocumentFiles(files: readonly File[]): Promise<number> {
    const errors: string[] = [];
    let added = 0;
    const read = this.startAttachmentRead("file");
    try {
      for (const f of files) {
        if (!read.current()) break;
        // Another drop or pick may be reading at the same time, so the cap is checked before the read and again before the chip is added.
        const full = (label: string) => {
          const held = this.state.attachments.filter((a) => a.kind === "file");
          return held.length >= MAX_ATTACHMENTS && !held.some((a) => a.label === label);
        };
        if (full(officeLabel(f.name))) {
          errors.push(OFFICE_ATTACH.tooMany);
          break;
        }
        // The reader that tells a file by its bytes, with sentences of its own for what it refuses.
        const byBytes = isPdfFile(f) || isTextFile(f);
        try {
          const doc = byBytes ? { label: officeLabel(f.name), cutFrom: undefined, ...(await (await import("./pdfWords")).readPdfWords(f, ATTACH_MAX_CHARS)) } : await readOfficeFile(f, ATTACH_MAX_CHARS);
          if (!read.current()) break;
          if (full(doc.label)) {
            errors.push(OFFICE_ATTACH.tooMany);
            break;
          }
          const a: ContextAttachment = { kind: "file", label: doc.label, text: doc.text, untrusted: true };
          // A PDF or a text file is read only as far as it goes along, so how long it is stays unknown.
          const whole = doc.cutFrom ?? ("cut" in doc && doc.cut ? Infinity : undefined);
          if (whole) this.cutAttachments.set(a, whole);
          this.set({ attachments: [...this.state.attachments.filter((x) => !(x.kind === "file" && x.label === doc.label)), a] });
          added++;
        } catch (e) {
          errors.push(`${officeLabel(f.name)}: ${byBytes ? errMessage(e) : officeReadError(e)}`);
        }
      }
    } finally {
      read.finish(errors.length ? [...new Set(errors)].join(" ") : undefined);
    }
    return added;
  }

  // ---------------------------------------------------------------- hand-off from other views

  /**
   * Take a hand-off (view params, `view.params` or `palette.ask`): attach its context as chips and prefill the composer.
   * The message is only sent when the hand-off asks for it (`send: true`, or the palette) and a model is available;
   * otherwise it waits in the composer for the person to read and send.
   */
  applyLaunch(l: Launch) {
    if (!hasLaunch(l)) return;
    // Customs (labs), round fifty-nine: a chat that came across the wall says where from, over its message box.
    if (l.crossing) this.set({ customsArrival: { ...(l.crossing.from ? { from: l.crossing.from } : {}), chars: l.crossing.chars, fresh: l.crossing.fresh } });
    // Sources asked about together are their own set: another set still waiting on the message gives way to it.
    const attachments = mergeAttachments(l.askedIn ? this.state.attachments.filter((a) => !a.askedIn) : this.state.attachments, l.attachments);
    // RC4: a hand-off can make the run stricter (a read-only recipe), never looser than the person's own mode.
    if (l.mode) this.set({ mode: stricterMode(this.state.mode, l.mode) });
    // Stain (labs): another view's words are not the person's own, except what they typed in the palette or said aloud.
    if (l.prefill && l.source !== "palette" && l.source !== "sayit") this.noteHandedIn(l.prefill);
    if (l.send && l.prefill.trim() && this.state.models.length) {
      this.set({ attachments });
      this.sendHanded(l.prefill);
      return;
    }
    // Asked to be sent, and there is no model yet, or none that is known of yet: the box holds it, and it goes once there is one.
    const send = l.send && !this.state.models.length && !this.state.modelsError;
    this.set({ attachments, ...(l.prefill ? { prefill: { text: l.prefill, n: (this.state.prefill?.n ?? 0) + 1, ...(send ? { send } : {}) } } : {}) });
    if (l.askedIn) void readGathered(this);
    if (l.setupOf?.openCanvas) void this.openAppCanvas(l.setupOf);
    else if (l.setupOf && !this.state.conv) void this.startSetup(l.setupOf);
    if (l.bySetup && !this.state.conv) void this.setups.load().then(() => (this.disposed || this.state.conv ? false : this.setups.choose(l.bySetup)));
    if (l.task && !this.state.conv && !this.state.setup) void this.fitTask(l.task);
    if (l.pdfs) void this.attachDocumentFiles(l.pdfs.map(pdfFile));
  }

  /**
   * Send words that came from outside the message box (the palette, another app). They stand in no box, so when they do not go
   * out (the reason is on screen) they are put in it, or, once the person has moved on, kept unsent for the chat they were for.
   */
  private sendHanded(text: string): void {
    const nav = this.navSeq, chat = this.openId();
    void this.send(text, { literal: true }).catch((e: unknown) => { this.note(errMessage(e)); return false; }).then((sent) => {
      if (sent || this.disposed) return;
      if (nav === this.navSeq && this.openId() === chat) this.set({ prefill: { text, n: (this.state.prefill?.n ?? 0) + 1 } });
      else this.unsent.release(this.newKeptId(), { kind: "failed", text, attachments: [], ...(chat ? { fromConv: chat } : {}) });
    });
  }

  /** An app's page opens the Canvas side of its active work chat, or starts a new chat on the Canvas side if none exists yet. */
  private async openAppCanvas(of: NonNullable<Launch["setupOf"]>): Promise<void> {
    const found = await chatOfApp(this.store, of.app).catch(() => undefined);
    if (this.disposed) return;
    if (found) {
      await turnTo(this, found.conv.id, "canvas");
      if (this.state.conv?.id !== found.conv.id) await this.open(found.conv.id, undefined, { fresh: true });
      return;
    }
    if (this.state.conv) {
      this.enterNewChat(false);
      void this.loadTemplates();
      void this.restoreReview(undefined);
    }
    await this.startSetup({ ...of, canvas: true });
  }

  /** An app's page starts work by the setup it brought. One the person has not added yet is shown first: its words tell the Agent how to work. */
  private async startSetup(of: NonNullable<Launch["setupOf"]>): Promise<void> {
    await this.setups.load();
    if (this.disposed || this.state.conv) return;
    const id = appSetupId(of.app), setup = this.state.setups.find((x) => x.id === id);
    if (!setup) {
      this.setups.after = { id, start: of.start, ...(of.canvas ? { canvas: true } : {}) };
      await this.setups.open();
      this.set({ setupsSheet: { ...this.state.setupsSheet, notice: "Add the app's setup, then press Use. What you filled in comes along." } });
      return;
    }
    if (of.canvas) await turnTo(this, "new", "canvas");
    if (await this.setups.choose(id)) await this.workPanel.begin(setup, of.start);
  }

  /** A task handed over from the Board starts with the setup that fits it. The person sees which and why, and can take it off before they send. */
  private async fitTask(task: TaskWords): Promise<void> {
    const p = await setupForTask(this.platform.store, task).catch(() => undefined);
    if (!p || this.disposed || this.state.conv || this.state.setup) return;
    await this.setups.load();
    if (await this.setups.choose(p.setup.id, true)) await this.workPanel.picked(p.setup, p.why);
  }

  /** The chat a hand-off names (`Launch.chat`), when it is on this device and still in use; else undefined, and it starts a new one. */
  async chatOfLaunch(l: Launch): Promise<string | undefined> {
    if (!l.chat || l.chat === NEW_CHAT) return undefined;
    const conv = await this.store.getConversation(l.chat).catch(() => undefined);
    return conv && !conv.archived ? conv.id : undefined;
  }

  /** What is said when the chat a hand-off names can no longer take it. */
  sayNewChat(l: Launch) {
    if (l.chat && l.chat !== NEW_CHAT) this.set({ info: "The chat that worked on this is archived or gone, so this is a new one." });
  }

  /** What was last said of a command in a chat's box ("It still fails: …"), so the next word on it is not added under the old one. */
  private readonly saidOf = new Map<string, string>();

  /** How a command went, as a draft in the open chat. */
  applyResult(l: Launch) {
    const id = this.state.conv?.id ?? "", before = this.saidOf.get(id);
    this.applyLaunch(l);
    if (l.prefill) this.saidOf.set(id, l.prefill);
    if (before && before !== l.prefill && this.state.prefill?.text === l.prefill) this.set({ prefill: { ...this.state.prefill, instead: before } });
  }

  /** A hand-off for one chat (`ask.agent` with `chat`): opens that chat with the draft after what is typed there, or starts a new one. */
  private async launchInChat(l: Launch): Promise<void> {
    const id = await this.chatOfLaunch(l);
    if (!id) {
      this.enterNewChat(false);
      void this.loadTemplates();
      void this.restoreReview(undefined);
      this.applyLaunch(l);
      this.sayNewChat(l);
      return;
    }
    const shown = this.state.conv?.id === id || (await this.open(id, undefined, { fresh: true }).catch(() => false));
    if (shown && this.state.conv?.id === id) this.applyResult(l);
    else this.set({ error: "The chat this was for could not be opened, so nothing was added." });
  }

  /**
   * Customs (labs), round fifty-nine: a crossing is used once. A hand-off whose crossing was already used here (the Room's
   * saved arrangement reopened with the Agent pane's old params) is no hand-off: the chat list opens as it would, and the
   * question is not put back in the message box. Any other hand-off is returned as it is.
   */
  async claimArrival(l: Launch): Promise<Launch> {
    const id = (l.crossing ?? l.elsewhere)?.id;
    if (!id) return l;
    return (await claimCrossing(this.platform.store, id)) ? l : parseLaunch({});
  }

  /**
   * "Ask in another project…" (ui/AskElsewhere.tsx): the words that came here wait in a saved chat of their own, in the project the
   * window is in, as "Use this project" makes one. So what waits in the new chat's box here stays as it is.
   */
  async takeElsewhere(l: Launch): Promise<void> {
    if (!l.elsewhere) return;
    const chat = chatFor(partId("conv"), Date.now(), this.mini.context, await placesOf(this));
    try {
      await this.store.saveConversation(chat);
      // Its draft first: should the person have gone on to another chat by now, the words are in this one all the same.
      await this.store.setDraft(chat.id, l.prefill);
      if (!(await this.open(chat.id, undefined, { fresh: true })) || this.state.conv?.id !== chat.id) return;
    } catch {
      // Nothing could be saved: they wait after what is in the new chat's box.
      this.enterNewChat(false);
    }
    this.applyLaunch(l);
    if (projectGone(l.elsewhere, this.mini.context)) this.set({ info: PROJECT_GONE });
  }

  /**
   * Start a skill from a palette (SRC-21: the Agent's own ⌘K, or the shell's palette through `palette.skill`): `/name ` goes
   * at the start of the message box, the draft after it, exactly as picking it from "/" leaves it. Nothing is sent. The
   * person chose it, so it is their own words (never noted as handed in). Only a skill "/" would list here can start.
   */
  startSkill(name: string): { ok: true } | { ok: false; reason: string } {
    const skill = usableSkills(this.state.skills ?? []).find((s) => s.name === name);
    if (!skill) return { ok: false, reason: name ? `There is no skill called /${name} in this chat.` : "No skill was named." };
    this.set({ prefill: { text: `/${skill.name} `, n: (this.state.prefill?.n ?? 0) + 1, skill: skill.name } });
    return { ok: true };
  }

  /**
   * `palette.skill` from the shell's bar. With `run` (the person typed the skill's whole name) the skill is sent as `/name` at
   * once, so it expands like any typed skill. Whenever that would be a surprise it only fills the message box, as without
   * `run`, and `note` says why: the box already has words or chips, a task is running here, or no model is ready.
   * Never awaits the run: a refusal inside `send` shows as the Agent's own error line.
   */
  async runSkillFromPalette(name: string, run: boolean): Promise<{ ok: true; ran: boolean; note?: string } | { ok: false; reason: string }> {
    if (!(this.state.skills ?? []).length) await this.loadSkills().catch(() => undefined);
    const skill = usableSkills(this.state.skills ?? []).find((s) => s.name === name);
    if (!skill) return { ok: false, reason: name ? `There is no skill called /${name} in this chat.` : "No skill was named." };
    if (!run) return { ...this.startSkill(name), ran: false } as { ok: true; ran: false };
    const draft = (await this.draftOf(this.state.conv?.id).catch(() => "x")).trim();
    const note = draft || this.state.attachments.length ? `Your message is still in the box, so /${name} was added to it.`
      : this.state.session.running ? `A task is running, so /${name} is waiting in the message box.`
      : this.state.modelsLoaded && !this.state.models.length ? `Choose a model first. /${name} is in the message box.` : "";
    if (note) { this.startSkill(name); return { ok: true, ran: false, note }; }
    void this.send(`/${skill.name}`);
    return { ok: true, ran: true };
  }

  /** Open the Skills sheet: the skills to try, and the page being viewed when the Browser can name it (no page is read here). */
  async openSkills(read?: string) {
    this.set({ skillsSheet: { open: true, loading: true, usePage: true } });
    if (!(this.state.skills ?? []).length) await this.loadSkills().catch(() => undefined);
    const [tabs, canEdit] = await Promise.all([this.openTabs().catch(() => []), this.platform.canSaveSkills?.().catch(() => false) ?? false]);
    if (this.disposed || !this.state.skillsSheet.open) return;
    this.set({ skillsSheet: { ...this.state.skillsSheet, loading: false, page: currentPage(tabs), canEdit: canEdit === true } });
    if (read) await this.skillKeep.open(read);
  }

  /** The Skills sheet's Edit: open the skill's description and steps (see `SkillEditActions`). */
  canEditSkill(name: string): boolean { return this.skillEdit.canEdit(name); }
  openSkillEdit(name: string): Promise<void> { return this.skillEdit.open(name); }
  cancelSkillEdit(): void { this.skillEdit.cancel(); }
  saveSkillEdit(description: string, steps: string): Promise<void> { return this.skillEdit.save(description, steps); }
  askResetSkill(name: string): void { this.skillEdit.askReset(name); }
  cancelResetSkill(): void { this.skillEdit.cancelReset(); }
  confirmResetSkill(): Promise<void> { return this.skillEdit.confirmReset(); }

  /** Add a skill from a file: shown in the Skills sheet to read first, saved on the person's press (see `SkillAddActions`). */
  addSkillFile(found: Parameters<SkillAddActions["open"]>[0]): Promise<void> { return this.skillAdd.open(found); }
  pickSkillAdd(index: number): void { this.skillAdd.pick(index); }
  cancelSkillAdd(): void { this.skillAdd.cancel(); }
  saveSkillAdd(name: string, steps: string, replace?: boolean): Promise<void> { return this.skillAdd.save(name, steps, replace); }

  closeSkills() {
    this.skillAdd.closed();
    this.skillKeep.close();
    this.set({ skillsSheet: { open: false, loading: false, usePage: true } });
  }

  /** The sheet's "Use the page I'm viewing" box. */
  setSkillsPage(on: boolean) {
    this.set({ skillsSheet: { ...this.state.skillsSheet, usePage: on } });
  }

  /**
   * Try a skill from the sheet: a new chat (a Try never lands in a chat that has content), then `/name` sent, with the page being
   * viewed as its attachment when the box is ticked. The page is read as "@" reads it; when it cannot be read nothing is sent and
   * the sheet stays with the reason. The sheet closes only once the message is sent.
   */
  async trySkill(name: string): Promise<void> {
    const sheet = this.state.skillsSheet;
    const has = () => usableSkills(this.state.skills ?? []).some((s) => s.name === name);
    if (!sheet.open || sheet.trying) return;
    if (!has()) {
      this.set({ skillsSheet: { ...sheet, error: "That skill is no longer available." } });
      await this.loadSkills().catch(() => undefined);
      return;
    }
    const page = sheet.usePage ? sheet.page : undefined;
    this.set({ skillsSheet: { ...sheet, trying: name, error: undefined } });
    this.newChat();
    await this.loadSkills().catch(() => undefined);
    if (this.disposed || !this.state.skillsSheet.open) return;
    if (!has()) {
      this.set({ skillsSheet: { ...this.state.skillsSheet, trying: undefined, error: `/${name} is not available in a new chat.` } });
      return;
    }
    const sent = page ? await this.sendPage(page, { text: `/${name}` }) : await this.send(`/${name}`);
    // It started, or it asks for its details first, over the new chat's message box.
    if (sent === true || (this.state.skillAsk?.name === name && this.state.skillAsk.convId === this.openId())) this.closeSkills();
    else if (!this.disposed && this.state.skillsSheet.open) this.set({ skillsSheet: { ...this.state.skillsSheet, trying: undefined, error: this.state.error ?? `Could not start /${name}.` } });
  }

  /** The skills "/" lists here, for the shell's palette (`palette.skills`); read again when none are known yet. */
  async paletteSkills(): Promise<SkillInfo[]> {
    if (!(this.state.skills ?? []).length) await this.loadSkills().catch(() => undefined);
    return this.state.skills ?? [];
  }

  /** The composer calls this once it has put the prefill in the textarea. */
  consumePrefill(n: number) {
    if (this.state.prefill?.n === n) this.set({ prefill: undefined });
  }

  // ---- Patch cables (labs; core/cable.ts): the shell's `cable.in` / `cable.undo`, only ever a draft in the message box

  private takeBackWaits = new Map<number, (ok: boolean) => void>();

  /** A cable the person plugged in carried `input.text`: it waits in the message box after what is there. Never sent. */
  cableIn(input: unknown): { ok: boolean; reason?: string } {
    const text = cableText(input);
    if (!text) return { ok: false, reason: "Nothing to put in the message box." };
    this.applyLaunch(parseLaunch({ prefill: text, source: CABLE_SOURCE }));
    return { ok: true };
  }

  /** Take what a cable carried back out of the message box. Resolves once the composer on screen has looked (2 s at most). */
  cableUndo(input: unknown): Promise<{ ok: boolean; reason?: string }> {
    const text = cableText(input);
    if (!text) return Promise.resolve({ ok: false, reason: "Nothing to take back." });
    return this.lookInBox({ text });
  }

  /** Ask the composer on screen to take `look.text` back out (or swap it); resolves once it has looked (2 s at most). */
  private lookInBox(look: { text: string; put?: string; tidy?: boolean }, gone = "That text is no longer in the Agent's message box."): Promise<{ ok: boolean; reason?: string }> {
    const n = (this.state.takeBack?.n ?? 0) + 1;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.takeBackWaits.delete(n); resolve({ ok: false, reason: "The Agent's message box is not on screen." }); }, 2000);
      this.takeBackWaits.set(n, (ok) => { clearTimeout(timer); resolve(ok ? { ok: true } : { ok: false, reason: gone }); });
      this.set({ takeBack: { ...look, n } });
    });
  }

  // ---- Living seams (labs; core/seam-box.ts, src/seams.ts): the shell's `seam.quote`, `seam.undo` and `seam.update`,
  // only ever a draft in the message box of the chat on screen, after the person's press in the shell

  /** A quote the person sent here from the pane beside this one waits in the message box after what is there. Never sent. */
  seamQuoteIn(text: string): void {
    this.applyLaunch(parseLaunch({ prefill: text, source: SEAM_SOURCE_DRAFT }));
  }

  /**
   * Swap `piece`, if it is in the message box on screen exactly once, for `put` (empty: take it back out; `tidy` also takes
   * the blank line the box put before it). Resolves once the composer has looked.
   */
  seamSwapInBox(piece: string, put: string, tidy = false): Promise<{ ok: boolean; reason?: string }> {
    if (!piece) return Promise.resolve({ ok: false, reason: "Nothing to take back." });
    return this.lookInBox({ text: piece, put, tidy }, "It was changed since, so the Agent left it as it is.");
  }

  /**
   * The seam ledger's "Go to where it came from", on the person's press in the shell: open the chat a passage was copied from
   * and bring its message into view (ui/chatPlace.ts `showSeamItem`). Nothing is sent, run or changed; when the chat or the
   * message is gone the Agent says so.
   */
  async seamGoBack(convId: string, item: string): Promise<void> {
    const r = await showSeamItem(this, convId, item).catch(() => null);
    if (r === "closed") this.set({ error: SEAM_CHAT_GONE });
    else if (r === "gone") this.set({ error: SEAM_ITEM_GONE });
  }

  /** The composer calls this once it has looked for the text to take back. */
  tookBack(n: number, ok: boolean) {
    if (this.state.takeBack?.n === n) this.set({ takeBack: undefined });
    const done = this.takeBackWaits.get(n);
    this.takeBackWaits.delete(n);
    done?.(ok);
  }

  /**
   * Listen for hand-offs to an already open view: `palette.ask {text}` and `view.params {params}`. A `conversationId`
   * (Portal's "Open in Agent", a bot just made elsewhere) opens that chat first. Returns the unsubscribe.
   */
  watchHandoffs(): () => void {
    return this.mini.on("command", (cmd) => {
      const args = (cmd.args ?? {}) as { text?: unknown; params?: unknown };
      if (cmd.name === "palette.ask") this.applyLaunch(parseLaunch({ prefill: args.text, source: "palette" }));
      // The palette's "Add what's beside this to Chat": the views beside this chat become chips on the message being written.
      else if (cmd.name === "beside.add") void this.attachAllBeside();
      else if (cmd.name === "view.params") {
        // Living seams (labs): the seam ledger's "Go to where it came from" names a message; only the view moves to it.
        const back = seamItemOf(args.params);
        if (back) { void this.seamGoBack(back.convId, back.item); return; }
        // A memory row on Notes' shelf (`kept.items`): only the Memory sheet opens, at that note; nothing else is taken from it.
        const kept = keptMemoryParam(args.params);
        if (kept) { void this.openMemory(kept); return; }
        // "What the Agent can do", or one idea of it (Home, the Dashboard, the command bar): the sheet, or the idea in the message box.
        if (this.ideas.fromParams(args.params)) return;
        const id = (args.params as { conversationId?: unknown } | undefined)?.conversationId;
        // Stream's Manage: that bot's Bot Studio, over its chat
        const studio = (args.params as { studio?: unknown } | undefined)?.studio === true;
        const launch = parseLaunch(args.params);
        if (typeof id === "string" && id) {
          void this.open(id, undefined, { fresh: true }).catch(() => false).then((shown) => {
            if (shown && studio && this.state.conv?.id === id && this.state.conv.bot) this.openBotStudio(id);
            // The hand-off is for that chat: if it could not be opened, or the person moved on while it loaded, it is
            // not put into (or sent from) whichever chat is open instead.
            if (shown && this.state.conv?.id === id) { this.showAnswer(args.params); this.applyLaunch(launch); this.applyReplayParams(args.params); void this.applyAgentsParams(args.params); }
            else if (hasLaunch(launch)) this.set({ error: "The chat this hand-off was for could not be opened, so nothing was added or sent." });
          });
        } else if (parseReplayRunLaunch(args.params)) {
          // Replay (labs): the Trust ledger's "See it in Replay" names a run, not a chat; the Agent finds its chat.
          void this.openReplayRun(args.params);
        } else if (launch.elsewhere) {
          void this.claimArrival(launch).then((l) => this.takeElsewhere(l));
        } else if (launch.source === "customs" || launch.source === "project") {
          // Customs (labs): a question the person took to this Room starts a new chat here, so the chat on screen (perhaps
          // the other Room's, in a view this window kept) goes with it in no form; it waits as a draft and is never sent.
          // (No message kept aside is restored into it: the question is the draft.)
          // Round fifty-nine: a crossing is used once; a fresh start (no question) opens an empty new chat the same way.
          // A hand-off with no crossing (an older shell) is taken at once, as before.
          // Projects (labs): "New chat" inside a project is a new chat too, whatever chat this view shows.
          const take = (l: Launch) => {
            if (!hasLaunch(l)) return;
            this.enterNewChat(false);
            void this.loadTemplates();
            void this.restoreReview(undefined);
            this.applyLaunch(l);
          };
          if (launch.crossing) void this.claimArrival(launch).then(take);
          else take(launch);
        } else if (launch.askedIn) {
          // Sources gathered in a note or on a board get a chat of their own: what was said in another is not among them.
          if (this.openId()) { this.enterNewChat(false); void this.loadTemplates(); void this.restoreReview(undefined); }
          this.applyLaunch(launch);
        } else if (launch.chat) void this.launchInChat(launch);
        else this.applyLaunch(launch);
      }
    });
  }

  // ---------------------------------------------------------------- conversations

  /** Show a chat. True once it is the open chat; false if it does not exist or another switch came first while it loaded. */
  /**
   * The chat's prepared playbook run, from storage, so its next run keeps the playbook's holds after a reload. A failed
   * read keeps whatever copy is already in memory (never loosens a chat that has one); an absent key clears it.
   */
  private async loadPlaybookRun(id: string): Promise<void> {
    let saved: PreparedPlaybookRun | undefined;
    try { saved = await this.platform.store.get<PreparedPlaybookRun>(K.playbookRun(id)); } catch { return; }
    if (saved?.playbook && saved.mode && Array.isArray(saved.allowedActions)) this.playbookRuns.set(id, saved);
    else this.playbookRuns.delete(id);
  }

  private sessionStateFor(id: string | undefined): SessionState {
    const s = id ? this.sessionMap.get(id) : this.draftSession;
    return s ? s.snapshot : idleSession();
  }

  private cacheChat(id: string, conv: Conversation, runs: Record<string, Run>, failedSend: Queued | undefined) {
    if (this.state.sessions[id]?.running || this.botEdits.has(id) || this.unclaimed.has(id)) return;
    const chatRuns: Record<string, Run> = {};
    for (const item of conv.items) {
      if (item.kind !== "run") continue;
      const run = runs[item.runId];
      if (!run) continue;
      if (run.status === "running" || run.status === "waiting" || run.bgTasks?.some((t) => t.state === "running")) return;
      chatRuns[item.runId] = run;
    }
    if (this.chatCache.size >= 24 && !this.chatCache.has(id)) {
      const oldest = this.chatCache.keys().next().value;
      if (oldest !== undefined) this.chatCache.delete(oldest);
    }
    this.chatCache.delete(id);
    this.chatCache.set(id, { conv, runs: chatRuns, failedSend, at: Date.now() });
  }

  /**
   * `fresh`: read the chat from storage even when a copy is cached. A hand-off from another view does, so the chat is
   * only shown (and the hand-off applied) after a real read, and a chat the person moved to meanwhile is left alone.
   */
  async open(id: string | undefined, isCurrent = () => true, opts: { fresh?: boolean } = {}): Promise<boolean> {
    if (!isCurrent()) return false;
    if (!id) {
      this.newChat();
      void this.loadTemplates();
      return true;
    }
    const seq = ++this.navSeq;
    this.navTo = id;
    this.retireAttachmentRead();
    const gen = this.failedSendGen;
    const sameBot = this.state.conv?.id === id;
    const summary = this.state.convs.find((c) => c.id === id);
    const cached = !sameBot && !opts.fresh ? this.chatCache.get(id) : undefined;
    if (
      cached &&
      summary &&
      summary.updatedAt === cached.conv.updatedAt &&
      !this.state.sessions[id]?.running &&
      !this.botEdits.has(id) &&
      !this.unclaimed.has(id) &&
      !this.unsent.forChat(id) &&
      !cached.conv.bot
    ) {
      // Fast repeat chat switch: 0 KV reads, 1 single state update (sub-ms).
      this.chatCache.delete(id);
      this.chatCache.set(id, cached);
      const activeChats = new Set(Object.entries(this.state.sessions).filter(([, session]) => session.running).map(([chat]) => chat));
      const runs: Record<string, Run> = {};
      for (const [runId, run] of Object.entries(this.state.runs)) {
        if (activeChats.has(run.conversationId) || (run.rootConversationId && activeChats.has(run.rootConversationId)) ||
            run.status === "running" || run.status === "waiting" || runId === this.state.playgroundRunId) runs[runId] = run;
      }
      Object.assign(runs, cached.runs);
      const attachments = this.swapChips(id);
      this.binding = undefined;
      const skillContextChanged = !this.sameSkillContext(this.composerSkillContext(this.state.conv), this.composerSkillContext(cached.conv));
      this.set({
        conv: cached.conv,
        runs,
        failedSend: cached.failedSend,
        session: this.sessionStateFor(id),
        ...(skillContextChanged ? { skills: [] } : {}),
        interactionMode: cached.conv.interactionMode ?? readSettings(this.mini.settings).interactionMode,
        mode: this.permissionOf(cached.conv),
        ...(attachments ? { attachments, botStatus: undefined, botSuggestion: this.state.botSuggestion?.convId === id ? this.state.botSuggestion : undefined } : {}),
        ...(this.state.routines?.convId === id ? {} : { routines: undefined }),
      });
      this.setups.follow(cached.conv);
      if (skillContextChanged) void this.loadSkills();
      this.rememberConv(id);
      if (!this.seenInSession.has(id)) {
        this.seenInSession.add(id);
        void this.markSeen(cached.conv);
      }
      this.schedulePoll();
      try {
        this.mini.ui.setTitle(cached.conv.title, "Agent");
      } catch {
        // outside the shell
      }
      return true;
    }

    const [conv, , , outbox, failedSendFallback] = await Promise.all([
      this.store.getConversation(id),
      this.whenClaimed(id),
      this.loadPlaybookRun(id),
      this.platform.store.get<Queued[]>(K.outbox(id)),
      this.platform.store.get<Queued>(K.failedSend(id)),
    ]);
    if (!conv || !isCurrent()) return false;
    // Fresh from storage: settings saved here are in it.
    this.botEdits.delete(id);
    const refreshListP = !this.state.convs.some((c) => c.id === id) ? this.refreshList() : undefined;
    const runIds = conv.items.filter((i) => i.kind === "run").map((i) => i.runId);
    // Compare identities at publication so events during any awaited read win over storage.
    const before = this.state.runs;
    const loaded: Record<string, Run | undefined> = {};
    let historyUnreadable = false;
    const loadRunsP = (async () => {
      const canBatchRuns = Boolean(this.platform.store.getMany) && this.store.getRun === AgentStore.prototype.getRun;
      if (canBatchRuns) {
        const toFetch = runIds.filter((r) => !(this.state.sessions[id]?.runId === r && this.state.runs[r]));
        if (!toFetch.length) return true;
        if (seq !== this.navSeq) return false;
        let fetched: Map<string, Run>;
        try {
          fetched = await this.store.getRuns(toFetch);
        } catch {
          historyUnreadable = true;
          return true;
        }
        if (seq !== this.navSeq) return false;
        const entries = [...fetched.entries()];
        for (let i = 0; i < entries.length; i += 8) {
          if (seq !== this.navSeq) return false;
          await Promise.all(entries.slice(i, i + 8).map(async ([r, run]) => {
            if (this.state.sessions[id]?.runId === r && this.state.runs[r]) return;
            if (run.bgTasks?.length) {
              loaded[r] = await this.pollBackgroundOutput(run, true).catch(() => {
                historyUnreadable = true;
                return run;
              });
            } else {
              loaded[r] = run;
            }
          }));
        }
        return true;
      }
      for (let i = 0; i < runIds.length; i += 8) {
        if (seq !== this.navSeq) return false;
        await Promise.all(runIds.slice(i, i + 8).map(async (r) => {
          if (this.state.sessions[id]?.runId === r && this.state.runs[r]) return;
          const run = await this.store.getRun(r).catch(() => {
            historyUnreadable = true;
            return undefined;
          });
          if (run) {
            if (run.bgTasks?.length) {
              loaded[r] = await this.pollBackgroundOutput(run, true).catch(() => {
                historyUnreadable = true;
                return run;
              });
            } else {
              loaded[r] = run;
            }
          }
        }));
      }
      return true;
    })();
    if (Array.isArray(outbox) && outbox.some((q) => q?.transfer)) void this.settleTransfers(id);
    const failedSend = pendingOf(outbox) ?? (failedSendFallback && !shownInThread(conv, failedSendFallback) ? failedSendFallback : undefined);
    // Its unsent chips kept from before a reload (or a view that closed) come back with it.
    const [runsOk] = await Promise.all([loadRunsP, this.adoptChatUnsent(id), refreshListP]);
    if (!runsOk || seq !== this.navSeq || !isCurrent()) return false;
    const activeChats = new Set(Object.entries(this.state.sessions).filter(([, session]) => session.running).map(([chat]) => chat));
    const runs: Record<string, Run> = {};
    for (const [runId, run] of Object.entries(this.state.runs)) {
      if (run.conversationId === id || run.rootConversationId === id || activeChats.has(run.conversationId) ||
          (run.rootConversationId && activeChats.has(run.rootConversationId)) || run.status === "running" ||
          run.status === "waiting" || runId === this.state.playgroundRunId || run !== before[runId]) runs[runId] = run;
    }
    for (const [runId, run] of Object.entries(loaded)) {
      if (this.state.runs[runId] !== before[runId] || (this.state.sessions[id]?.runId === runId && this.state.runs[runId])) continue;
      if (run) runs[runId] = run;
      else delete runs[runId];
    }
    // Reopened while on screen: an unsent message shown for it after this read began is newer than this read.
    const fresh = !sameBot || gen === this.failedSendGen;
    // The chips on screen go with the chat they belong to (the one the open new chat became, if it is still being shown).
    const attachments = sameBot ? undefined : this.swapChips(id);
    this.binding = undefined;
    const skillContextChanged = !this.sameSkillContext(this.composerSkillContext(this.state.conv), this.composerSkillContext(conv));
    this.set({
      conv, runs, ...(fresh ? { failedSend } : {}),
      session: this.sessionStateFor(id),
      ...(skillContextChanged ? { skills: [] } : {}),
      interactionMode: conv.interactionMode ?? readSettings(this.mini.settings).interactionMode,
      mode: this.permissionOf(conv),
      ...(attachments ? { attachments, botStatus: undefined, botSuggestion: this.state.botSuggestion?.convId === id ? this.state.botSuggestion : undefined } : {}),
      ...(this.state.routines?.convId === id ? {} : { routines: undefined }),
    });
    this.setups.follow(conv);
    // A reply that could not be read says so where it stands, with a way to read it again (UnreadReply): nothing pops up for it.
    if (!historyUnreadable) this.cacheChat(id, conv, runs, fresh ? failedSend : undefined);
    if (skillContextChanged) void this.loadSkills();
    this.rememberConv(id);
    void this.restoreReview(id);
    this.seenInSession.add(id);
    void this.markSeen(conv);
    // Its deletion stopped part way (the deleter crashed or failed): its record is kept as the way back to finish it.
    void this.store.deletionState(id).then((d) => {
      if (d === "pending" && this.state.conv?.id === id) this.set({ error: INTERRUPTED_DELETE });
    }, () => undefined);
    if (conv.bot) {
      void this.refreshBotStatus(id);
      if (!sameBot || !this.state.routines) void this.loadRoutines(id);
    }
    this.schedulePoll();
    try {
      this.mini.ui.setTitle(conv.title, "Agent");
    } catch {
      // outside the shell
    }
    return true;
  }

  /**
   * A chat's unsent chips (and words its draft could not store) kept in storage by a view that is gone: claimed, so no
   * other view takes them too, and put with the chat (`chipsOf`, its draft). What cannot go with the chat without
   * overwriting what it has now (its own chips, or a different draft) stays whole and stays that chat's (`fromConv`):
   * offered under Unsent messages for that chat, never dropped and never handed to a new chat on its own.
   */
  private async adoptChatUnsent(id: string) {
    const kept = this.chatRecs.has(id) ? undefined : this.unsent.forChat(id);
    if (!kept) return;
    const got = await this.unsent.claim(kept.id).catch(() => ({ error: "gone" as const }));
    if (!("rec" in got)) return;
    const rec = got.rec;
    const words = rec.text.trim();
    // The chat's own draft, read while the claimed record is still whole in storage (nothing below has taken it apart).
    const rev = this.draftRevs.get(id);
    const cur = words ? await this.draftOf(id).then((d) => d.trim(), () => undefined) : "";
    if (this.chatRecs.has(id) || this.chipsFor(id).length) {
      // Chips for it turned up meanwhile: the kept ones stay whole, and stay this chat's.
      this.unsent.release(kept.id, { kind: rec.kind, text: rec.text, attachments: rec.attachments, fromConv: id, ...(rec.lostImages ? { lostImages: rec.lostImages } : {}) });
      this.note("Unsent attachments kept for this chat by another view were not mixed into its current ones: they are kept under Unsent messages.");
      return;
    }
    if (rec.reviewedModelRoute && (cur !== "" || this.draftRevs.get(id) !== rev)) {
      this.unsent.release(rec.id, { kind: "draft", text: rec.text, attachments: rec.attachments, fromConv: id,
        reviewedModelRoute: rec.reviewedModelRoute, lostImages: rec.lostImages });
      return;
    }
    this.chatRecs.set(id, kept.id);
    this.rememberRecoveredModel(rec);
    // Image chips whose data storage could not keep are not put back (they would send nothing): the loss is said with
    // the composer until dismissed or sent, and stays saved with the record.
    const { attachments, lostImages } = usable(rec);
    if (lostImages) this.imageLoss.set(kept.id, lostImages);
    if (attachments.length) {
      if (this.openId() === id) this.set({ attachments });
      else this.chipsOf.set(id, attachments);
    } else if (lostImages) this.set({});
    if (rec.reviewedModelRoute && words && this.openId() === id) {
      this.set({ prefill: { text: rec.text, n: (this.state.prefill?.n ?? 0) + 1 } });
    }
    if (rec.kind === "sending") this.note("Attachments kept for this chat were on their way in a message that may already have been sent: check the chat before sending them again.");
    if (words && !rec.reviewedModelRoute) {
      // Its words go into the chat's draft only if it has none of its own and nothing was typed there meanwhile. Words
      // that differ from the chat's draft are kept, whole, as a message of their own for this chat, in the same write
      // that takes them out of this record: never overwritten, never lost.
      if (cur === "" && this.draftRevs.get(id) === rev) this.storeBoundText(id, rec.text);
      else if (cur !== words || this.draftRevs.get(id) !== rev) {
        this.unsent.release(this.newKeptId(), { kind: rec.kind, text: rec.text, attachments: [], fromConv: id });
        this.note("Words kept for this chat by another view differ from its current draft: they are kept under Unsent messages.");
      }
    }
    void this.unsent.schedule(0);
  }

  /** A deleted chat's unsent chips and words go with it, here and in storage (after leaving it, which puts its chips aside). */
  private forgetChatUnsent(id: string) {
    this.chipsOf.delete(id);
    this.bindText.delete(id);
    const rec = this.chatRecs.get(id);
    this.chatRecs.delete(id);
    if (rec) this.dropRec(rec);
    this.unsent.dropConv(id);
  }

  /**
   * Chats deleted (here or in another view) whose unsent records storage fenced off (`UnsentStore.purgeConv`): what this
   * view still held for them goes, without writing anything (storage no longer has them, and never takes them back).
   */
  private goneUnsent(convIds: string[]) {
    for (const id of convIds) {
      const rec = this.chatRecs.get(id);
      if (rec) { this.imageLoss.delete(rec); this.reviewedDrafts.delete(rec); }
      this.chatRecs.delete(id);
      this.bindText.delete(id);
      this.chipsOf.delete(id);
      if (this.openId() === id && this.state.attachments.length) this.set({ attachments: [] });
    }
  }

  /** A chat's unsent chips, wherever they are now (on screen if it is the open chat). */
  private chipsFor(id: string | undefined): ContextAttachment[] {
    return this.openId() === id ? this.state.attachments : this.chipsOf.get(id) ?? [];
  }

  /** The open chat is about to become `to`: its chips are kept for it, and `to`'s own come back (none if it has none). */
  private swapChips(to: string | undefined): ContextAttachment[] {
    const from = this.openId();
    if (this.state.attachments.length) this.chipsOf.set(from, this.state.attachments);
    else this.chipsOf.delete(from);
    const back = this.chipsOf.get(to) ?? [];
    this.chipsOf.delete(to);
    return back;
  }

  // ---------------------------------------------------------------- bots: Bot Studio, claims and recovery (controllerBots.ts)

  /** The bot actions, loaded on first use; a failed load is asked again next time. One instance for this view's life. */
  private loadBots(): Promise<BotActions> {
    if (this.botsLoaded) return Promise.resolve(this.botsLoaded);
    const ctl = this;
    this.botsLoading ??= import("./controllerBots").then(({ BotActions }) => {
      const bots = new BotActions({
        mini: this.mini, store: this.store, kv: this.platform.store,
        get state() { return ctl.state; },
        set: (patch) => this.set(patch),
        open: async (id) => { await this.open(id); },
        announce: () => this.announce(),
        schedulesChanged: async () => { await this.refreshSchedules(); await this.scheduler?.tick(); },
        patchConv: (id, patch) => this.patchConv(id, patch),
        complete: (req, signal) => this.platform.complete(req, signal),
        runBotTurn: async (convId, text, extra, onRun, signal) => (await loadEngine()).runTurn(this.platform, {
          text, conversationId: convId, mustExist: true,
          options: { ...this.runOptions(convId), ...extra },
          ...(signal ? { signal } : {}),
          ...(onRun ? { onRun: (run: Run) => onRun(run) } : {}),
        }),
      });
      this.botsLoaded = bots;
      if (this.disposed) bots.dispose();
      return bots;
    }, (e: unknown) => { this.botsLoading = undefined; throw e; });
    return this.botsLoading;
  }
  /** The background AI actions, loaded on first use; a failed load is asked again next time. */
  private loadBackground(): Promise<BackgroundActions> {
    if (this.backgroundLoaded) return Promise.resolve(this.backgroundLoaded);
    this.backgroundLoading ??= import("./controllerBackground").then(({ BackgroundActions }) => {
      const b = new BackgroundActions({
        mini: this.mini, store: this.store, kv: this.platform.store,
        getState: () => this.state, set: (patch) => this.set(patch), isDisposed: () => this.disposed,
      });
      this.backgroundLoaded = b;
      return b;
    }, (e: unknown) => { this.backgroundLoading = undefined; throw e; });
    return this.backgroundLoading;
  }
  /** Open "Move to another model" on the chat that is showing. */
  async openModelCheck(): Promise<void> {
    try {
      const { ModelCheckActions } = await import("./controllerModelCheck");
      if (this.disposed) return;
      this.modelCheckLoaded ??= new ModelCheckActions({
        platform: this.platform, mini: this.mini,
        getState: () => this.state, set: (patch) => this.set(patch), isDisposed: () => this.disposed,
        getRun: (id) => this.store.getRun(id), getConversation: (id) => this.store.getConversation(id),
        runOptions: () => this.runOptions(this.state.conv?.id),
        setModel: (model) => this.setModel(model), setEffort: (effort) => this.setEffort(effort),
        setSetupModel: (id, model) => this.setups.setModel(id, model),
        setBotModel: async (id, model) => {
          const bot = await this.store.getConversation(id);
          if (!bot?.bot) throw new Error("That bot no longer exists.");
          await this.bots((b) => b.configureBot(id, bot.botRole ?? "", bot.botInstructions ?? "", { model }));
        },
      });
      await this.modelCheckLoaded.open();
    } catch (e) {
      this.set({ error: `Could not open this: ${errMessage(e)}` });
    }
  }
  modelCheckAct(act: (a: ModelCheckActions) => void | Promise<void>): void { if (this.modelCheckLoaded) void act(this.modelCheckLoaded); }
  closeModelCheck(): void { this.modelCheckLoaded?.close(); }
  /** Do something with this chat's compared answers (controllerAnswerCompare.ts). */
  async answers<T>(act: (a: AnswerCompareActions) => T | Promise<T>): Promise<T | undefined> {
    try {
      const { AnswerCompareActions } = await import("./controllerAnswerCompare");
      if (this.disposed) return undefined;
      this.answersLoaded ??= new AnswerCompareActions({
        platform: this.platform, mini: this.mini,
        getState: () => this.state, set: (patch) => this.set(patch), isDisposed: () => this.disposed,
        blocked: (chat) => this.turnBlocked(chat), getConversation: (id) => this.store.getConversation(id), saveConversation: (conv) => this.store.saveConversation(conv),
        editConv: (fn, id) => this.editConv(fn, id), getRun: (id) => this.store.getRun(id), saveRun: (run) => this.store.saveRun(run),
        runOptions: (chat) => this.runOptions(chat), draft: (chat) => this.draftOf(chat),
        clearBox: (chat, text) => { this.saveDraft(chat, ""); this.set({ attachments: [], takeBack: { text, n: (this.state.takeBack?.n ?? 0) + 1 } }); },
        refreshChats: async () => { this.set({ convs: (await this.readList()) ?? this.state.convs }); }, open: (id) => this.open(id, undefined, { fresh: true }),
        switchBranch: (id) => this.switchChatBranch(id), setModel: (model) => this.setModel(model), send: (text) => this.send(text, { literal: true, attachments: [], asked: true }),
      });
      return await act(this.answersLoaded);
    } catch (e) {
      this.set({ error: `Could not compare answers: ${errMessage(e)}` });
      return undefined;
    }
  }
  /** Open "What went wrong?" on a finished run. It reads and shows; a model is asked only on its own press. */
  async openDiagnose(runId: string): Promise<void> {
    try {
      const { DiagnoseActions } = await import("./controllerDiagnose");
      if (this.disposed) return;
      this.diagnoseLoaded ??= new DiagnoseActions({
        mini: this.mini, store: this.store, kv: this.platform.store, complete: (req, signal) => this.platform.complete(req, signal),
        getState: () => this.state, set: (patch) => this.set(patch), isDisposed: () => this.disposed,
        loadModels: () => this.loadModels(), runNotice: (run) => this.runNotice(run), background: () => this.loadBackground(),
        openBotStudio: (id) => this.openBotStudio(id, "builder"),
      });
      await this.diagnoseLoaded.open(runId);
    } catch (e) {
      this.set({ error: `Could not open this: ${errMessage(e)}` });
    }
  }
  diagnoseAct(act: (a: DiagnoseActions) => unknown): void { if (this.diagnoseLoaded) void act(this.diagnoseLoaded); }

  /** Run a bot action once the actions are loaded. */
  private async bots<R>(act: (b: BotActions) => R): Promise<Awaited<R>> {
    const bots = await this.loadBots();
    if (this.disposed) throw new Error("This Agent view has closed.");
    return await act(bots);
  }
  /** A bot action nobody waits on (a list refresh, the Studio opening): a failure stays quiet, as it did before. */
  private botsQuiet(act: (b: BotActions) => Promise<unknown>): void {
    this.bots(act).catch(() => undefined);
  }

  // A bot that looks around by itself (controllerLooks.ts), loaded on first use.
  private looksLoaded: LookActions | undefined;
  private looksLoading: Promise<LookActions> | undefined;
  private loadLooks(): Promise<LookActions> {
    if (this.looksLoaded) return Promise.resolve(this.looksLoaded);
    const ctl = this;
    this.looksLoading ??= import("./controllerLooks").then(({ LookActions }) => (this.looksLoaded = new LookActions({
      mini: this.mini, store: this.store, kv: this.platform.store,
      get state() { return ctl.state; }, get disposed() { return ctl.disposed; },
      set: (patch) => this.set(patch), open: (id) => this.open(id), send: (text, attachments) => this.send(text, { literal: true, attachments }),
      patchConv: (id, patch) => this.patchConv(id, patch),
    })), (e: unknown) => { this.looksLoading = undefined; throw e; });
    return this.looksLoading;
  }
  loadBotLooks(): Promise<void> { return this.loadLooks().then((l) => l.load(), () => undefined); }
  /** The terms a new Start offers; undefined until the models are read, or with none that may be used. */
  offerBotLooks(): BotLooks | undefined { return this.looksLoaded?.offer(); }
  saveBotLooks(id: string, terms: BotLooks): Promise<void> { return this.loadLooks().then((l) => l.save(id, terms)); }
  onlyWhenAsked(id: string): Promise<void> { return this.loadLooks().then((l) => l.stop(id)); }
  quietBot(id: string, until: number | null | undefined): Promise<void> { return this.loadLooks().then((l) => l.quiet(id, until)); }
  quietAllBots(until: number | null | undefined): Promise<void> { return this.loadLooks().then((l) => l.quietAll(until)); }
  tellBot(id: string, text: string): Promise<void> { return this.loadLooks().then((l) => l.tell(id, text)); }
  untellBot(id: string, text: string): Promise<void> { return this.loadLooks().then((l) => l.untell(id, text)); }
  stopBotJob(id: string, jobId: string): Promise<void> { return this.loadLooks().then((l) => l.stopJob(id, jobId)); }
  lookNow(id: string): Promise<string | undefined> { return this.loadLooks().then((l) => l.lookNow(id)); }
  laterBotUpdate(id: string, uid: string): Promise<number> { return this.loadLooks().then((l) => l.later(id, uid)); }
  doneBotUpdate(id: string, uid: string): Promise<void> { return this.loadLooks().then((l) => l.done(id, uid)); }
  usefulBotUpdate(id: string, uid: string): Promise<void> { return this.loadLooks().then((l) => l.useful(id, uid)); }
  lessLikeThis(id: string, u: BotUpdate): Promise<void> { return this.loadLooks().then((l) => l.lessLikeThis(id, u)); }
  answerBotUpdate(id: string, u: BotUpdate, answer: string): Promise<boolean> { return this.loadLooks().then((l) => l.answer(id, u, answer)); }
  setBackgroundCap(usd: number): Promise<void> { return this.loadLooks().then((l) => l.setCap(usd)); }

  createBot(...a: Parameters<BotActions["createBot"]>) { return this.bots((b) => b.createBot(...a)); }
  configureBot(...a: Parameters<BotActions["configureBot"]>) { return this.bots((b) => b.configureBot(...a)); }
  updateBot(...a: Parameters<BotActions["updateBot"]>) { return this.bots((b) => b.updateBot(...a)); }
  saveBotProfile(...a: Parameters<BotActions["saveBotProfile"]>) { return this.bots((b) => b.saveBotProfile(...a)); }
  loadBotHistory(...a: Parameters<BotActions["loadBotHistory"]>) { return this.bots((b) => b.loadBotHistory(...a)); }
  restoreBotVersion(...a: Parameters<BotActions["restoreBotVersion"]>) { return this.bots((b) => b.restoreBotVersion(...a)); }
  startBotFresh(...a: Parameters<BotActions["startBotFresh"]>) { return this.bots((b) => b.startBotFresh(...a)); }
  loadBotPastChats(...a: Parameters<BotActions["loadBotPastChats"]>) { return this.bots((b) => b.loadBotPastChats(...a)); }
  readBotPastChat(...a: Parameters<BotActions["readBotPastChat"]>) { return this.bots((b) => b.readBotPastChat(...a)); }
  deleteBotPastChat(...a: Parameters<BotActions["deleteBotPastChat"]>) { return this.bots((b) => b.deleteBotPastChat(...a)); }
  setDrawnBotIcon(...a: Parameters<BotActions["setDrawnBotIcon"]>) { return this.bots((b) => b.setDrawnBotIcon(...a)); }
  drawBotIcon(...a: Parameters<BotActions["drawBotIcon"]>) { return this.bots((b) => b.drawBotIcon(...a)); }
  drawNewBotIcon(...a: Parameters<BotActions["drawNewBotIcon"]>) { return this.bots((b) => b.drawNewBotIcon(...a)); }
  setBotPicture(...a: Parameters<BotActions["setBotPicture"]>) { return this.bots((b) => b.setBotPicture(...a)); }
  /** What the bots handed to each other; with no bot listed and nothing shown, there is nothing to read or load. */
  loadBotStarted(): Promise<void> {
    if (!this.botsLoaded && !this.state.convs.some((c) => c.bot) && !Object.keys(this.state.botStarted).length) return Promise.resolve();
    return this.bots((b) => b.loadBotStarted()).catch(() => undefined);
  }
  /** Bot pictures not read yet (and gone ones dropped); with no bot picture listed or held, there is nothing to do or load. */
  private loadBotPictures(again = false): void {
    if (!this.botsLoaded && !Object.keys(this.state.botPictures).length && !this.state.convs.some((c) => c.bot && c.botIdentity?.look?.picture)) return;
    this.botsQuiet((b) => b.loadBotPictures(again));
  }
  draftBot(...a: Parameters<BotActions["draftBot"]>) { return this.bots((b) => b.draftBot(...a)); }
  draftInstructions(...a: Parameters<BotActions["draftInstructions"]>) { return this.bots((b) => b.draftInstructions(...a)); }
  clearBotPicture(...a: Parameters<BotActions["clearBotPicture"]>) { return this.bots((b) => b.clearBotPicture(...a)); }
  copyBotPicture(...a: Parameters<BotActions["copyBotPicture"]>) { return this.bots((b) => b.copyBotPicture(...a)); }
  /** A responsibility to suggest for a bot with none (none once dismissed this session); read off state, so no load. */
  scheduleSuggestion(conv: Conversation | undefined = this.state.conv): ReturnType<typeof scheduleSuggestion> {
    if (!conv?.bot || this.state.suggestionDismissed?.includes(conv.id)) return undefined;
    return scheduleSuggestion(conv, this.state.botSuggestion);
  }
  /** The Studio's "Not now" on a suggested responsibility (for the rest of this session). */
  dismissSuggestion(convId: string | undefined = this.state.conv?.id) {
    if (convId && !this.state.suggestionDismissed?.includes(convId)) this.set({ suggestionDismissed: [...(this.state.suggestionDismissed ?? []), convId] });
    if (this.state.botSuggestion) this.set({ botSuggestion: undefined });
  }
  botLock(id: string) { return this.bots((b) => b.botLock(id)); }
  recoverBot(id: string, observed: unknown, o: RecoverBotOptions = {}) { return this.bots((b) => b.recoverBot(id, observed, o)); }
  botDeletion(id: string) { return this.bots((b) => b.botDeletion(id)); }
  /** Cancel an unstarted deletion: its journal is back (empty), so moves it held hidden are settled at once (`settleTransfers`). */
  async recoverBotDeletion(id: string, observed: unknown) {
    const ok = await this.bots((b) => b.recoverBotDeletion(id, observed));
    if (ok) await this.settleTransfers(id);
    return ok;
  }
  refreshBotStatus(...a: Parameters<BotActions["refreshBotStatus"]>) { return this.bots((b) => b.refreshBotStatus(...a)).catch(() => undefined); }
  saveBotTriggers(...a: Parameters<BotActions["saveBotTriggers"]>) { return this.bots((b) => b.saveBotTriggers(...a)); }
  saveBotHandoffs(...a: Parameters<BotActions["saveBotHandoffs"]>) { return this.bots((b) => b.saveBotHandoffs(...a)); }
  createCustomSchedule(...a: Parameters<BotActions["createCustomSchedule"]>) { return this.bots((b) => b.createCustomSchedule(...a)); }
  runBotPlayground(...a: Parameters<BotActions["runBotPlayground"]>) { return this.bots((b) => b.runBotPlayground(...a)); }
  stopBotPlayground() { this.botsLoaded?.stopBotPlayground(); }
  resetBotCircuitBreaker(convId: string) { return this.bots((b) => b.resetBotCircuitBreaker(convId)); }
  loadDeadLetters(convId?: string) { return this.bots((b) => b.loadDeadLetters(convId)); }
  retryDeadLetter(id: string) { return this.bots((b) => b.retryDeadLetter(id)); }
  discardDeadLetter(id: string) { return this.bots((b) => b.discardDeadLetter(id)); }
  inspectDeadLetterRetry(...a: Parameters<BotActions["inspectDeadLetterRetry"]>) { return this.bots((b) => b.inspectDeadLetterRetry(...a)); }
  reconcileDeadLetter(...a: Parameters<BotActions["reconcileDeadLetter"]>) { return this.bots((b) => b.reconcileDeadLetter(...a)); }
  importLegacyDeadLetters(oldWritersStopped: boolean) { return this.bots((b) => b.importLegacyDeadLetters(oldWritersStopped)); }
  listHeldKeys(convId: string) { return this.bots((b) => b.listHeldKeys(convId)); }
  recoverHeldKey(...a: Parameters<BotActions["recoverHeldKey"]>) { return this.bots((b) => b.recoverHeldKey(...a)); }

  // ---------------------------------------------------------------- playbooks (controllerPlaybooks.ts; Prompt 42)

  /**
   * The playbook actions, loaded on first use. Callers share one load and one instance for this view's life, and a
   * failed load is asked again next time. A view closed before or during the load is given none.
   */
  loadPlaybooks(): Promise<PlaybookActions> {
    if (this.disposed) return Promise.reject(new Error("This Agent view has closed."));
    if (this.playbooksLoaded) return Promise.resolve(this.playbooksLoaded);
    this.playbooksLoading ??= import("./controllerPlaybooks").then(({ PlaybookActions }) => {
      if (this.disposed) throw new Error("This Agent view has closed.");
      const playbooks = new PlaybookActions({
        mini: this.mini, store: this.store, kv: this.platform.store,
        catalog: () => this.state.actions,
        mode: () => this.state.mode,
      });
      this.playbooksLoaded = playbooks;
      return playbooks;
    }, (e: unknown) => { this.playbooksLoading = undefined; throw e; });
    return this.playbooksLoading;
  }

  /**
   * Start a prepared playbook run in a new chat of its own (Prompt 42). The prepared run is saved before the chat, so
   * no run in it can start without its holds; the chat then sends the playbook's prompt, and every run in it, follow-ups
   * and runs after a reload included, gets the playbook's mode, pinned tools and review-point holds (`runOptions`).
   */
  async startPlaybook(prepared: PreparedPlaybookRun, shared?: SharedPlaybookSelection): Promise<string> {
    const scope = playbookScopeKey(this.mini);
    let changed = false;
    const current = () => !changed && playbookScopeKey(this.mini) === scope;
    // The same scope after leaving and coming back still requires a new, explicit Start.
    const off = watchPlaybookScope(this.mini, () => { if (!current()) changed = true; });
    try {
      return await this.launchPlaybook(prepared, shared, current);
    } finally { off(); }
  }

  private async launchPlaybook(prepared: PreparedPlaybookRun, shared: SharedPlaybookSelection | undefined,
    isCurrent: () => boolean): Promise<string> {
    const navigation = this.navSeq;
    const requireNavigation = (expected: number, chat?: string) => {
      if (this.disposed) throw new Error("This Agent view has closed.");
      if (!isCurrent()) throw new Error("The project changed before the playbook could start. It was not sent.");
      if (this.navSeq !== expected || (chat && this.state.conv?.id !== chat)) {
        throw new Error("The chat changed before the playbook could start. It was not sent.");
      }
    };
    // Only a shared launch needs the playbook actions; they are loaded before anything is written, so one that cannot be checked starts nothing.
    const portal = prepared.playbook.portalPublisherId ? await this.loadPlaybooks() : undefined;
    if (portal) await portal.confirmPortalLaunch(shared, prepared);
    requireNavigation(navigation);
    const now = Date.now();
    const conv: Conversation = {
      id: `conv_${crypto.randomUUID()}`,
      title: `${prepared.playbook.title} (r${prepared.playbook.revision})`.slice(0, 80),
      titleSet: true, createdAt: now, updatedAt: now, items: [], history: [],
    };
    const key = K.playbookRun(conv.id);
    await this.platform.store.set(key, prepared);
    try {
      requireNavigation(navigation);
      await this.store.saveConversation(conv);
    } catch (e) {
      try { await this.platform.store.delete?.(key); } catch { /* the chat was never saved; a stray copy holds nothing */ }
      throw e;
    }
    this.playbookRuns.set(conv.id, prepared);
    const convs = await this.store.listConversations();
    requireNavigation(navigation);
    this.set({ convs });
    requireNavigation(navigation);
    // Opening the playbook chat increments navSeq once. A later switch (even back to it) must not send the prompt.
    if (!await this.open(conv.id, isCurrent)) {
      if (!isCurrent()) throw new Error("The project changed before the playbook could start. It was not sent.");
      throw new Error("The playbook chat could not be opened.");
    }
    requireNavigation(navigation + 1, conv.id);
    if (!this.state.modelsLoaded) {
      await this.waitForModelCatalog();
      requireNavigation(navigation + 1, conv.id);
    }
    if (portal) {
      await portal.confirmPortalLaunch(shared, prepared);
      requireNavigation(navigation + 1, conv.id);
    }
    const started = await this.send(prepared.prompt, { literal: true });
    if (prepared.playbook.portalPublisherId && started !== true) throw new Error("The shared playbook run could not start.");
    return conv.id;
  }

  // ---------------------------------------------------------------- Labs · the night crew

  /**
   * What the night crew (core/nightcrew.ts) builds each colleague's run from: this view's platform and the person's own
   * options for a new run, read when the night starts. The crew only narrows them (read mode, its own read actions, the
   * person's deny and ask rules, no asking at night); it runs through the engine's `runTurn`, as Playbooks and Schedules do.
   */
  nightCrewHost(): NightCrewHost {
    return {
      platform: this.platform,
      base: () => this.runOptions(),
      catalog: () => this.platform.listTools(),
      runTurn: async () => (await loadEngine()).runTurn,
      on: () => nightCrewOn(this.mini.settings),
      watch: (fn) => this.mini.on("settings", fn),
    };
  }

  /** A new, empty chat. Runs in other chats keep going. */
  newChat() {
    this.enterNewChat(true);
    void this.loadTemplates();
    void this.restoreReview(undefined);
  }

  // ---------------------------------------------------------------- context review (Prompt 35)

  private reviewHost(): reviews.ContextReviewHost {
    const self = this;
    return {
      get state() { return self.state; },
      platform: this.platform,
      set: (patch) => this.set(patch),
      runOptions: (id) => this.runOptions(id),
      sendReviewed: async (text, attachments, contextReview) => (await this.send(text, { literal: true, attachments, contextReview, asked: true })) === true,
    };
  }

  /** The review steps, loaded on first use: callers share one load, and a failed load is asked again next time. */
  private loadReviews(): Promise<ReviewModule> {
    if (this.reviewsLoaded) return Promise.resolve(this.reviewsLoaded);
    this.reviewsLoading ??= import("./controllerContextReview").then((m) => {
      this.reviewsLoaded = m;
      return m;
    }, (e: unknown) => { this.reviewsLoading = undefined; throw e; });
    return this.reviewsLoading;
  }

  /**
   * Run one review step. Once the steps are here it starts at once; the first use waits for them, and a chat left or a
   * view closed during that wait gets `none`: what was asked for one chat is not done to another. A load that fails is
   * said on screen and answered with `none`, so the promise a button drops does not reject.
   */
  private async reviewStep<T>(none: T, step: (m: ReviewModule, h: reviews.ContextReviewHost) => Promise<T>): Promise<T> {
    if (this.disposed) return none;
    let m = this.reviewsLoaded;
    if (!m) {
      const nav = this.navSeq;
      const conv = this.state.conv?.id;
      const left = () => this.disposed || nav !== this.navSeq || this.state.conv?.id !== conv;
      try {
        m = await this.loadReviews();
      } catch (e) {
        if (!left()) this.set({ error: `Could not open the context review: ${e instanceof Error ? e.message : String(e)}` });
        return none;
      }
      if (left()) return none;
    }
    return step(m, this.reviewHost());
  }

  /**
   * A chat was opened: a review shown for another chat goes at once, and this chat's saved draft, if it has one, comes
   * back re-checked against what a run would read now. The draft is read here, so a chat without one never asks for the
   * review steps; one that is unreadable, or whose steps cannot be loaded, leaves the chat without a review until it is
   * opened again. A chat opened since (`navSeq`) or a closed view is left alone. Never rejects.
   */
  private async restoreReview(convId: string | undefined): Promise<void> {
    if (this.state.contextReview?.convId !== convId) this.set({ contextReview: undefined });
    const nav = this.navSeq;
    const displayed = this.state.contextReview;
    const live = () => !this.disposed && nav === this.navSeq && this.state.contextReview === displayed;
    try {
      const saved = await this.platform.store.get<ContextDraft>(K.contextDraft(convId ?? "new"));
      if (!saved || !Array.isArray(saved.preview?.items) || !live()) return;
      const m = await this.loadReviews();
      if (live()) await m.restoreReview(this.reviewHost(), convId, saved, live);
    } catch {
      // No review is shown; the saved draft is untouched.
    }
  }

  /** Preview what a run of `text` (and the composer's chips) would read, before launching it. */
  reviewContext(text: string): Promise<void> { return this.reviewStep(undefined, (m, h) => m.openReview(h, text)); }
  /** Take an item out of the reviewed run, or put it back. */
  toggleReviewItem(id: string, expected?: UiState["contextReview"]): Promise<void> { return this.reviewStep(undefined, (m, h) => m.toggleItem(h, id, expected)); }
  /** Review again against what a run would read now. */
  refreshReview(expected?: UiState["contextReview"]): Promise<void> {
    const nav = this.navSeq, scope = this.goalWorkspaceScope();
    const live = () => !this.disposed && nav === this.navSeq && scope === this.goalWorkspaceScope();
    return this.reviewStep(undefined, (m, h) => m.refreshReview(h, expected, live));
  }
  /** Launch the reviewed message; `omit` leaves out (and records) reviewed items that changed instead of blocking. */
  launchReview(onProblem?: ContextReview["onProblem"], expected?: UiState["contextReview"]): Promise<boolean> { return this.reviewStep(false, (m, h) => m.launchReview(h, onProblem, expected)); }
  /** Close the review and forget its saved draft. */
  discardReview(expected?: UiState["contextReview"]): Promise<void> { return this.reviewStep(undefined, (m, h) => m.discardReview(h, expected)); }
  /** Reopen the review of a run that a review blocked. */
  reviewRunAgain(run: Run): Promise<void> { return this.reviewStep(undefined, (m, h) => m.reviewRunAgain(h, run)); }

  /** `restore`: a kept unsent message comes back into it if it is empty (not when one is being restored by hand). */
  private enterNewChat(restore: boolean) {
    // A draft that already started keeps running (it is in `pending` until its chat exists); an unused one is dropped.
    const left = this.draftSession;
    // A new chat that started (or whose first message is on its way) keeps what it had unsent, text and chips, for its
    // own chat, and the next new chat is another one (`newChatKey`: a fresh composer) that starts empty. Its chips are in
    // UI state while it is shown, else put aside with its draft (`takeNewChatDraft`).
    const started = !!left && (this.pending.includes(left) || this.starting.has(left));
    if (started) {
      const held = this.takeNewChatDraft();
      if (!this.state.conv) held.chips = this.state.attachments;
      this.heldDrafts.set(left, held);
      void this.unsent.schedule(0);
    }
    // Left while it was becoming its chat: what is on screen (its edits are already that chat's draft) is that chat's.
    const fromChat = !!this.openId();
    const leftBinding = !!this.binding;
    const attachments = fromChat ? this.swapChips(undefined) : [];
    this.binding = undefined;
    this.draftSession = undefined;
    this.navSeq++;
    this.retireAttachmentRead();
    this.botsLoaded?.forgetRecheck();
    // Coming from another chat, the new chat's own chips come back (none if they were just held); asked again from an
    // unused new chat, it starts with none as ever.
    const skillContextChanged = !this.sameSkillContext(this.composerSkillContext(this.state.conv), this.composerSkillContext());
    this.set({
      conv: undefined, attachments, failedSend: undefined, session: idleSession(), botStatus: undefined, routines: undefined, ensemble: false, customsArrival: undefined, projectFolder: undefined,
      // A new chat starts in the person's defaults, not in the mode of the chat they came from; a new chat asked for again keeps its pick.
      ...(fromChat ? { mode: this.permissionOf(undefined), interactionMode: readSettings(this.mini.settings).interactionMode } : {}),
      ...(fromChat || started ? { newChatPlan: undefined } : {}),
      ...(started || leftBinding ? { newChatKey: this.state.newChatKey + 1 } : {}),
      ...(skillContextChanged ? { skills: [] } : {}),
    });
    this.setups.follow(undefined, fromChat);
    if (skillContextChanged) void this.loadSkills();
    // A message kept aside (a new chat that never started, or one from before a reload) comes back now that a new chat
    // is empty: the oldest one, taken from storage first so two views never both restore it.
    // (Read again first: other views may have kept, released or taken messages since this one last looked.)
    if (restore) {
      const nav = this.navSeq;
      void this.unsent.load().then(() => {
        // Only a message left unsent comes back on its own: never one kept for a particular chat (its context belongs
        // there), nor one that may already have been sent (that takes the person's own choice, under Unsent messages).
        const back = this.state.recovered.find((r) => !r.fromConv && r.kind !== "sending");
        if (back && nav === this.navSeq && !this.state.conv && this.newChatEmpty()) void this.restoreKept(back.id, true);
      });
    }
    try {
      this.mini.ui.setTitle("New chat", "Agent");
    } catch {
      // outside the shell
    }
  }

  /** What deleting this chat would take with it besides its messages: for the confirmation (DC3). */
  async deletePreview(id: string): Promise<DeletePreview> {
    const [learned, { files }] = await Promise.all([this.memory.learnedFrom(id, this.memoryContext(this.state.convs.find((c) => c.id === id))).catch(() => []), this.store.chatFiles(id)]);
    const { removable, kept } = splitFiles(files);
    const label = (f: (typeof files)[number]) => ({ title: f.title || f.path || f.id || f.action, app: f.app });
    return { learned, removable: removable.map(label), kept: kept.map(label) };
  }

  /**
   * Delete a chat and everything kept for it (DC3). A run still going in it is stopped first. What only this chat taught is
   * forgotten (the setting says whether that is the default), its finished-task records go with it, and the files the agent
   * made for it are removed when the person chose to and the app has a delete action. Files that replaced something stay.
   */
  async remove(id: string, choices: DeleteChoices = {}, leaving?: LeavingChat): Promise<DeleteOutcome> {
    const chat = await this.store.keptConversation(id);
    if (!chat) {
      const deletion = await this.botDeletion(id) as { started?: boolean } | undefined;
      // A chat whose deletion stopped part way (its record already gone): its cleanup is finished now.
      if (!deletion && await this.store.isDeleted(id)) {
        await this.store.deleteConversation(id, { beforeUnlist: () => this.purgeChatUnsent(id) });
        this.forgetDeleted(id, []);
        return { forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 };
      }
      if (!deletion?.started) throw new Error("Conversation no longer exists.");
      return this.store.withBotDeletion(id, (check) => this.store.withBotLock(id, async () => {
        if (await this.store.getConversation(id)) throw new Error("Conversation changed; retry deletion.");
        await check();
        await this.dropBotTransfers(id);
        // Unsent messages go before the deletion completes: a failure or crash in between leaves it pending and listed,
        // so this retry route stays (completing first would drop the route with unsent messages still kept).
        await this.store.finishBotDeletion(id, { beforeUnlist: () => this.purgeChatUnsent(id) });
        this.forgetDeleted(id, []);
        return { forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 };
      }, true, true));
    }
    if (!chat.bot) return this.removeUnlocked(id, choices, leaving);
    // ponytail: external file deletes are not journaled; retrying partial cleanup could repeat them.
    if (choices.deleteFiles) throw new Error("Delete bot-created files separately before deleting the bot; automatic file deletion cannot be retried safely.");
    return this.store.withBotDeletion(id, (check) => this.store.withBotLock(id, async () => {
      if (!(await this.store.getConversation(id))?.bot) throw new Error("Bot no longer exists.");
      await check();
      await this.dropBotTransfers(id);
      return this.removeUnlocked(id, choices);
    }, true));
  }

  private async removeUnlocked(id: string, choices: DeleteChoices, leaving?: LeavingChat): Promise<DeleteOutcome> {
    const sess = this.sessionOf(id);
    if (sess) {
      sess.stop();
      await sess.idle();
      this.sessionMap.delete(id);
    }
    clearTimeout(this.draftTimers.get(id));
    this.draftTimers.delete(id);
    this.pendingDrafts.delete(id);
    this.draftRevs.delete(id);
    this.storedRevs.delete(id);
    this.chipsOf.delete(id);
    const out: DeleteOutcome = { forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 };
    const chat = await this.store.keptConversation(id);
    const mctx = this.memoryContext(chat);
    // Files first: the run records that list them go with the chat.
    const { files } = await this.store.chatFiles(id).catch(() => ({ files: [] as Awaited<ReturnType<AgentStore["chatFiles"]>>["files"] }));
    const { removable, kept } = splitFiles(files);
    out.filesKept = kept.length;
    if (choices.deleteFiles) {
      for (const f of removable) {
        const file = `${f.app}\n${f.id}`;
        // Asked for already by a view that stopped part way: what has that name now may be something else.
        if (leaving?.tried?.includes(file)) continue;
        if (leaving) await this.store.leavingFileTried(id, file);
        try {
          const r = await this.mini.invoke(f.deleteAction!, { id: f.id });
          if (r.status === "ok") out.filesDeleted++;
          else if (r.status === "pending") out.filesAsked++;
          else out.filesKept++;
        } catch {
          out.filesKept++;
        }
      }
    } else out.filesKept += removable.length;
    const forgetting = this.memory.forgetChat(id, mctx, { forget: choices.forgetMemory, strict: !!chat?.bot });
    const gone = chat?.bot ? await forgetting : await forgetting.catch((): ChatForget => ({ forgotten: [], revived: 0, detached: 0 }));
    out.forgotten = gone.forgotten.length;
    const runIds = Object.values(this.state.runs).filter((r) => r.conversationId === id).map((r) => r.id);
    // A worktree's setup script can only be seen or stopped from a chat on that worktree, so it does not outlive the last
    // one. A fork shares its source's worktree and the same script: deleting either leaves it running for the other.
    const setupTask = chat?.worktree?.setup?.taskId;
    const shared = this.state.convs.some((x) => x.id !== id && x.worktree?.path === chat?.worktree?.path);
    if (setupTask && !shared) await this.platform.bgKill?.(setupTask).catch(() => {});
    await this.store.deleteConversation(id, { beforeUnlist: () => this.purgeChatUnsent(id) });
    this.forgetDeleted(id, runIds);
    if (this.state.memory.open) void this.loadMemory();
    void this.publishQueued();
    this.announce();
    return out;
  }

  // ---------------------------------------------------------------- a chat just deleted, that Undo can bring back

  /** This view, among the ones that may remove the same chat. */
  private readonly leaver = globalThis.crypto.randomUUID();
  private leavingTimer?: ReturnType<typeof setTimeout>;
  /** The chat that was open here when the person deleted it: Undo opens it again. */
  private leftOpen?: string;

  /**
   * The person deleted chat `id`: a run in it is stopped, and it goes from every list, search, view and agent at once. What
   * is stored, and what they chose to have go with it, is removed when `LEAVING_MS` is over, when they close the line, or,
   * if Mini was closed first, the next time the Agent opens. Resolves with the outcome only for a chat that went at once.
   */
  async deleteChat(id: string, choices: DeleteChoices = {}): Promise<DeleteOutcome | undefined> {
    const chat = await this.store.getConversation(id);
    const kv = this.platform.store;
    if (!chat || !canUndoDelete(chat) || !kv.compareExchange || !kv.delete) return this.remove(id, choices);
    const sess = this.sessionOf(id);
    if (sess) {
      sess.stop();
      await sess.idle();
    } else if (chat.lastRunId && (chat.lastStatus === "running" || chat.lastStatus === "waiting")) {
      await this.requestStop(chat.lastRunId).catch(() => undefined);
    }
    await this.persistDraft(id).catch(() => undefined);
    // Known before the chat is marked: this view also hears of the mark by itself (`syncLeaving`), perhaps first.
    const wasOpen = this.state.conv?.id === id, before = this.leftOpen;
    if (wasOpen) this.leftOpen = id;
    let left: LeavingChat | undefined;
    try { left = await this.store.leaveConversation(id, choices, Date.now() + LEAVING_MS); } finally { if (!left) this.leftOpen = before; }
    if (!left) throw new Error("Conversation no longer exists.");
    await this.syncLeaving();
    this.tasksChanged();
    this.announce();
    return undefined;
  }

  /** Undo, while there is time: the chat is back as it was, in every view. */
  async undoDelete(id: string): Promise<void> {
    if (!await this.store.returnConversation(id)) {
      await this.syncLeaving();
      throw new Error("The time to undo was over, so the chat is gone.");
    }
    await this.refreshList();
    this.tasksChanged();
    this.announce();
    if (this.leftOpen === id && !this.state.conv && this.newChatEmpty()) await this.open(id);
  }

  /** The person closed the line: chat `id` is removed now. */
  dismissDelete(id: string): Promise<void> {
    return this.finishLeaving(id, true);
  }

  /** Follow the chats that were just deleted, here or in another view: out of sight, the line with Undo, and their removal in time. */
  private async syncLeaving(): Promise<void> {
    const workspace = this.selWorkspace;
    const rows = await this.store.leavingChats().catch(() => undefined);
    if (!rows || this.disposed || this.selWorkspace !== workspace) return;
    const now = Date.now();
    const shown = rows.filter((r) => !leavingOver(r, now)).map(({ id, title, until }) => ({ id, title, until }));
    if (JSON.stringify(shown) !== JSON.stringify(this.state.leaving ?? [])) this.set({ leaving: shown });
    for (const r of rows) {
      this.chatCache.delete(r.id);
      // A run going in it here is stopped too, also where this view cannot be seen and hears no stop request.
      const sess = this.sessionOf(r.id);
      if (sess?.snapshot.running && await this.store.isLeaving(r.id).catch(() => false)) sess.stop();
      if (this.state.conv?.id !== r.id && !this.state.convs.some((x) => x.id === r.id)) continue;
      if (await this.store.isLeaving(r.id).catch(() => false)) this.hideChat(r.id);
    }
    this.scheduleLeaving(rows);
  }

  private scheduleLeaving(rows: readonly LeavingChat[], least = 0): void {
    clearTimeout(this.leavingTimer);
    if (this.disposed || !rows.length) return;
    const now = Date.now();
    const wait = (r: LeavingChat) => leavingOver(r, now) ? (r.by && r.by !== this.leaver ? (r.at ?? 0) + LEAVING_LEASE_MS - now : 0) : r.until - now;
    this.leavingTimer = setTimeout(() => void this.finishDue(), Math.min(LEAVING_LEASE_MS, Math.max(least, Math.min(...rows.map(wait)))));
  }

  private async finishDue(): Promise<void> {
    const workspace = this.selWorkspace;
    const rows = await this.store.leavingChats().catch(() => []);
    for (const r of rows) if (!this.disposed && this.selWorkspace === workspace && leavingOver(r, Date.now())) await this.finishLeaving(r.id);
    if (this.disposed || this.selWorkspace !== workspace) return;
    await this.syncLeaving();
    // What is left over its time is another view's to finish, or failed here: looked at again later, never in a tight loop.
    const left = await this.store.leavingChats().catch(() => rows);
    if (left.some((r) => leavingOver(r, Date.now()))) this.scheduleLeaving(left, LEAVING_RETRY_MS);
  }

  /** The view is removing these now: its own timer and a press on the line never do it twice. */
  private readonly finishing = new Set<string>();
  /** Chats whose removal failed here once: said once. */
  private readonly finishFailed = new Set<string>();
  private async finishLeaving(id: string, now = false): Promise<void> {
    if (this.finishing.has(id)) return;
    this.finishing.add(id);
    try {
      const row = await this.store.claimLeaving(id, this.leaver, now);
      if (!row) return;
      this.set({ leaving: (this.state.leaving ?? []).filter((x) => x.id !== id) });
      if (this.leftOpen === id) this.leftOpen = undefined;
      const r = await this.remove(id, row.choices, row);
      await this.store.forgetLeaving(id);
      this.announce();
      const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
      const bits = [
        r.forgotten ? `forgot ${count(r.forgotten, "note")}` : "",
        r.filesDeleted ? `deleted ${count(r.filesDeleted, "file")}` : "",
        r.filesAsked ? `${count(r.filesAsked, "file")} ${r.filesAsked === 1 ? "needs" : "need"} your OK in Requests before ${r.filesAsked === 1 ? "it goes" : "they go"}` : "",
      ].filter(Boolean);
      if (bits.length) toast(this, `Chat deleted: ${bits.join(", ")}.`);
    } catch (e) {
      // Still written down as leaving: tried again while a view is open, and whenever the Agent opens.
      if (!this.finishFailed.has(id)) this.note(`A deleted chat is out of your lists, but some of it is still stored (${errMessage(e)}). Mini tries again by itself.`);
      this.finishFailed.add(id);
    } finally {
      this.finishing.delete(id);
    }
  }

  /**
   * Chat `id` leaves this view, with nothing it keeps touched: the list, its runs, and the screen. Where it was open and another
   * window deleted it, what was typed or attached here goes on in a new chat, as in `leaveDeleted`.
   */
  private hideChat(id: string): void {
    const elsewhere = this.state.conv?.id === id && this.leftOpen !== id;
    const text = elsewhere && this.lastTyped?.id === id ? this.lastTyped.text : "", chips = elsewhere ? this.state.attachments : [];
    this.set({
      convs: this.state.convs.filter((x) => x.id !== id),
      runs: Object.fromEntries(Object.entries(this.state.runs).filter(([, r]) => r.conversationId !== id)),
    });
    if (this.state.conv?.id === id) this.newChat();
    if (!elsewhere) return;
    const kept = this.releaseHeld({ text, rev: undefined, chips });
    this.set({ info: `The chat that was open here was deleted in another window.${kept ? " What you had typed is under Unsent messages." : ""}` });
  }

  /**
   * Every unsent message kept for deleted chat `id`, in every view, goes before the deletion is reported done, and the
   * chat is fenced in the shared list so none comes back (`UnsentStore.purgeConv`). Throws when storage cannot confirm
   * it: the deletion is then not reported as done (a retry, or the next load, finishes it).
   */
  private async purgeChatUnsent(id: string): Promise<void> {
    try {
      await this.unsent.purgeConv(id);
    } catch (e) {
      throw new Error(`The chat was deleted, but messages kept unsent for it could not be removed yet (${errMessage(e)}). Delete it again to finish.`);
    }
  }

  /**
   * The open chat was deleted in another window. Left on screen it would take words and messages that can go nowhere, so a new
   * chat takes its place, with what was typed or attached here (kept under Unsent when a new chat already has words of its own).
   */
  private leaveDeleted(id: string) {
    const text = this.lastTyped?.id === id ? this.lastTyped.text : "", chips = this.state.attachments;
    clearTimeout(this.draftTimers.get(id));
    this.draftTimers.delete(id);
    this.pendingDrafts.delete(id);
    this.forgetDeleted(id, Object.values(this.state.runs).filter((r) => r.conversationId === id).map((r) => r.id));
    const kept = this.releaseHeld({ text, rev: undefined, chips });
    this.set({ info: `The chat that was open here was deleted in another window.${kept ? " What you had typed is under Unsent messages." : ""}` });
  }

  /** Deleted chat `id` (and its runs `runIds`) leaves this view: the list, its runs and session, the screen, its unsent. */
  private forgetDeleted(id: string, runIds: string[]) {
    const runs = { ...this.state.runs };
    for (const r of runIds) delete runs[r];
    const sessions = { ...this.state.sessions };
    delete sessions[id];
    this.set({ convs: this.state.convs.filter((c) => c.id !== id), runs, sessions });
    // A bot left this view (deleted): its picture goes with it (state only, so no load).
    if (id in this.state.botPictures) {
      const { [id]: _gone, ...rest } = this.state.botPictures;
      this.set({ botPictures: rest });
    }
    if (this.state.conv?.id === id) this.newChat();
    this.forgetChatUnsent(id);
    // Stain (labs): the chat's kept washes and vouches go with it, from storage too (lab on or off).
    this.stainKeptStore.update((l) => forgetStainKeptChat(l, id));
    this.set({ stainKept: this.stainKeptStore.list });
    // Its kept answers go too: their first words must not outlast it.
    void this.changeKeptAnswers((l) => dropChatAnswers(l, id)).catch((e: unknown) => console.warn("[agent] a deleted chat's kept answers could not be removed", e));
    void this.marks.forget(id).catch((e: unknown) => console.warn("[agent] a deleted chat's highlights could not be removed", e));
  }

  // ---------------------------------------------------------------- the chat list (H1c)

  private async patchConv(id: string, patch: Parameters<AgentStore["updateConversation"]>[1]) {
    const c = await this.store.withBotLock(id, () => this.store.updateConversation(id, patch), true);
    if (!c) return;
    // As stored (a cleared model or scope list is gone), so an older copy of the chat cannot bring the old ones back.
    const edits = Object.fromEntries(BOT_STUDIO_FIELDS.filter((k) => k in patch).map((k) => [k, c[k]])) as BotSettings;
    if (Object.keys(edits).length) this.botEdits.set(id, { ...this.botEdits.get(id), ...edits });
    const before = this.state.conv?.id === id ? this.state.conv : undefined;
    const after = before ? { ...before, ...patch } as Conversation : undefined;
    const skillContextChanged = before && !this.sameSkillContext(this.composerSkillContext(before), this.composerSkillContext(after));
    this.set({
      convs: this.state.convs.map((x) => (x.id === id ? { ...x, ...convSummary(c) } : x)),
      ...(after ? { conv: after } : {}),
      ...(skillContextChanged ? { skills: [] } : {}),
    });
    if (skillContextChanged) void this.loadSkills();
    await this.refreshList();
  }

  pin(id: string, on: boolean) {
    return this.patchConv(id, { pinned: on });
  }

  async archive(id: string, on: boolean) {
    await this.patchConv(id, { archived: on, ...(on ? { pinned: false } : {}) });
    const bot = await this.store.getConversation(id).catch(() => undefined);
    if (!bot?.bot) return;
    // Mini's host fires a bot's schedules: they stop with it, and go on when it is back.
    const r = await registerBotSchedules(this.mini);
    if (!on && !r.ok && r.error && bot.botTriggers?.some((t) => t.kind === "schedule" && t.enabled)) this.set({ error: `“${bot.title}” is back, but Mini's host did not take its schedules: ${r.error}` });
  }

  /** Rename a chat. An empty name goes back to the automatic title. */
  async rename(id: string, title: string) {
    const t = title.replace(/\s+/g, " ").trim().slice(0, 120);
    if (t) return this.patchConv(id, { title: t, titleSet: true });
    const c = await this.store.getConversation(id);
    const first = c?.items.find((i) => i.kind === "user");
    return this.patchConv(id, { title: first && first.kind === "user" ? titleFrom(first.text) : "New chat", titleSet: false });
  }

  /** Review the named destination without creating a chat or changing the draft's owner. */
  async reviewCurrentProjectDraft(): Promise<ProjectDraftReview | undefined> {
    const scope = activeHandoffScope(this.mini.context);
    if (!scope || this.openId() || this.state.session.running || this.state.failedSend || this.preparingProjectDraft) return;
    const nav = this.navSeq, rev = this.draftRevision(undefined), attachments = this.state.attachments;
    const key = JSON.stringify(scope);
    const current = () => !this.disposed && nav === this.navSeq && !this.openId() && !this.state.session.running
      && this.draftRevision(undefined) === rev && this.state.attachments === attachments
      && JSON.stringify(activeHandoffScope(this.mini.context)) === key;
    const review = await this.projectDraftTarget(scope);
    if (!review || !current()) return;
    this.projectDraftReviews.set(review, current);
    return review;
  }

  private async projectDraftTarget(scope: NonNullable<ReturnType<typeof activeHandoffScope>>): Promise<ProjectDraftReview | undefined> {
    const me = await this.mini.portal.request<{
      user?: { id: string; name?: string };
      orgs?: Array<{ id: string; name?: string; workspaces?: Array<{ id: string; projects?: Array<{ id: string; name: string }> }> }>;
    }>(scope.account, "GET", "/me");
    const org = me?.orgs?.find(o => o.id === scope.org);
    const workspace = scope.workspace.split("/").at(-1);
    const project = org?.workspaces?.find(w => w.id === workspace)?.projects?.find(p => p.id === scope.project);
    if (!project?.name?.trim() || !me.user?.id) return;
    return Object.freeze({ account: me.user.name || scope.account, organisation: org?.name || scope.org,
      project: project.name, author: me.user.id });
  }

  /** Explicitly scope the currently unsent new chat. Binding preserves its composer and attachment owner. */
  async prepareCurrentProjectDraft(review: ProjectDraftReview): Promise<boolean> {
    const approved = this.projectDraftReviews.get(review);
    if (!approved?.()) return false;
    const scope = activeHandoffScope(this.mini.context);
    if (!scope || this.openId() || this.state.session.running || this.state.failedSend || this.preparingProjectDraft) return false;
    const session = this.session;
    if (this.starting.has(session) || this.pending.includes(session)) return false;
    const nav = this.navSeq, revision = this.draftRevision(undefined), attachments = this.state.attachments;
    const reviewedProject = this.mini.context.project;
    const key = JSON.stringify(scope);
    const current = () => !this.disposed && this.navSeq === nav && !this.openId() && this.draftSession === session
      && this.draftRevision(undefined) === revision && this.state.attachments === attachments
      && this.mini.context.project === reviewedProject && !session.snapshot.running && !session.snapshot.queue.length
      && JSON.stringify(activeHandoffScope(this.mini.context)) === key;
    this.projectDraftReviews.delete(review);
    this.preparingProjectDraft = session;
    try {
      const target = await this.projectDraftTarget(scope);
      if (!current() || !approved()) return false;
      if (!target || JSON.stringify(target) !== JSON.stringify(review)) {
        this.note("The project or signed-in account changed. Review the destination again; your draft is still private.");
        return false;
      }
      const now = Date.now(), id = partId("conv");
      await this.store.saveConversation({
        id, title: "New chat", createdAt: now, updatedAt: now, items: [], history: [],
        project: review.project.slice(0, 40), projectId: reviewedProject, projectWorkspace: scope.workspace,
      });
      if (!current()) return false;
      this.claimFor(session, id);
      session.open(id);
      return true;
    } catch {
      if (current()) this.note("Could not prepare this project chat. Your draft was not sent.");
      return false;
    } finally {
      if (this.preparingProjectDraft === session) this.preparingProjectDraft = undefined;
    }
  }

  /** Put a chat under a real project: its runs, its memory and the calls it makes use that project's context. Null: none. */
  async setProject(id: string, choice: { workspace: string; project: string; name: string } | null) {
    await this.patchConv(id, choice ? { project: choice.name.slice(0, 40), projectId: choice.project, projectWorkspace: choice.workspace } : { project: "", projectId: undefined, projectWorkspace: undefined });
  }

  /** Chats looked at once by `completeMoved`. */
  private movedSeen = new Set<string>();
  /**
   * Chats put in a team's project while Mini kept its workspace without the account: the host did not know that place, so they
   * worked in the one that was open. Each gets the whole id once the list of places says which it is, and is left alone otherwise.
   */
  private async completeMoved(convs: readonly ConversationSummary[] | undefined) {
    const old = (convs ?? []).filter((x) => x.projectId && lacksAccount(x.projectWorkspace) && !this.movedSeen.has(x.id));
    if (!old.length) return;
    for (const x of old) this.movedSeen.add(x.id);
    const places = await placesOf(this);
    for (const x of old) {
      const projectWorkspace = wholeWorkspace(places, x), now = this.state.convs.find((y) => y.id === x.id);
      // Moved again, or gone, meanwhile: that stands.
      if (this.disposed || !projectWorkspace || now?.projectId !== x.projectId || now?.projectWorkspace !== x.projectWorkspace) continue;
      await this.patchConv(x.id, { projectWorkspace }).catch((e: unknown) => console.warn("[agent] a moved chat's workspace could not be completed", e));
    }
  }

  /** The workspaces and projects the picker offers, from the host. Left null when this host cannot list them (the picker then shows nothing to pick). */
  async loadContexts() {
    try {
      const r = (await this.mini.cap("storage.person", "contexts", {})) as { workspaces?: { id: string; name: string; account?: string; org?: string; projects?: { id: string; name: string }[] }[] } | undefined;
      const list: ProjectChoice[] = (r?.workspaces ?? [])
        .filter((w) => Array.isArray(w.projects) && w.projects.length > 0)
        // With its account, as the host must be given it back (core/workspaceId.ts).
        .map((w) => ({ workspace: workspaceIn(w.id, w.account), workspaceName: w.name, org: w.org, projects: w.projects! }));
      const here = (r?.workspaces ?? []).find((w) => workspaceIn(w.id, w.account) === this.mini.context?.workspace);
      this.set({ contexts: list, contextCounts: { workspaces: r?.workspaces?.length ?? 0, projects: here?.projects?.length ?? 0 } });
    } catch {
      this.set({ contexts: null, contextCounts: undefined });
    }
  }

  /** The picker's choices: real projects, with the project a chat is in marked. Chats made before projects were real keep their label. */
  projects(): string[] {
    return [...new Set(this.state.convs.map((c) => c.project).filter((p): p is string => !!p))].sort((a, b) => a.localeCompare(b));
  }

  /** Set by the full view while it shows a page other than the chat (Tasks, Bots…): brings the chat back. */
  leavePage: (() => void) | undefined;

  startRename(id: string | undefined) {
    this.set({ renaming: id });
  }

  setShowArchived(on: boolean) {
    this.set({ showArchived: on });
  }

  /** Chats that ended or need you since you last looked at them. */
  unreadCount(): number {
    return this.state.convs.filter((c) => c.unread && c.id !== this.state.conv?.id && !c.archived).length;
  }

  private async markSeen(conv: Pick<Conversation, "id" | "doneAt" | "seenAt" | "lastStatus">) {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (conv.lastStatus === "waiting" || conv.lastStatus === "running") return;
    if (!((conv.doneAt ?? 0) > (conv.seenAt ?? 0))) return;
    await this.patchConv(conv.id, { seenAt: Date.now() }).catch(() => {});
  }

  /** Search titles and user/assistant messages. An empty query clears the search. */
  async runSearch(query: string, conversationIds?: readonly string[]) {
    const q = query.trim();
    if (!q) {
      this.set({ search: { query: "", hits: null } });
      return;
    }
    const search = { query: q, hits: null, scopeKey: conversationIds && [...conversationIds].sort().join("\n") };
    this.set({ search });
    try {
      const hits = await this.store.searchConversations(q, 30, conversationIds);
      if (this.state.search === search) this.set({ search: { ...search, hits } });
    } catch {
      if (this.state.search === search) this.set({ search: { ...search, failed: true } });
    }
  }

  // ---- drafts (DC3: deleted with the chat)

  /** The version of a chat's draft saved last (`undefined` is the new chat's): every `saveDraft` makes a new one. */
  draftRevision(convId: string | undefined): number | undefined {
    return this.draftRevs.get(this.draftKey(convId));
  }

  /** Whose draft a composer's text is: a new chat's composer still on screen after it became a chat is that chat's. */
  private draftKey(convId: string | undefined): string | undefined {
    return convId ?? this.binding?.id;
  }

  draftOf(convId: string | undefined, { requireReadable = false } = {}): Promise<string> {
    convId = this.draftKey(convId);
    if (!convId) return Promise.resolve(this.newChatDraft);
    const review = this.reviewedDrafts.get(this.chatRecs.get(convId) ?? "");
    if (review) return Promise.resolve(review.text ?? "");
    const pending = this.pendingDrafts.get(convId);
    if (pending !== undefined) return Promise.resolve(pending);
    const read = this.store.getDraft(convId);
    return requireReadable ? read : read.catch(() => "");
  }

  /** Keep the composer's text for a chat so it is there when you come back (saved a moment after you stop typing). */
  saveDraft(convId: string | undefined, text: string) {
    const chat = this.draftKey(convId);
    this.writeDraft(chat, text);
    if (!text.trim()) this.retireEmptyRecoveredDraft(chat);
  }

  /** `saveDraft` for exactly that chat (`undefined`: the new-chat slot), whatever composer is on screen. */
  private writeDraft(convId: string | undefined, text: string) {
    this.draftRevs.set(convId, ++this.draftRevSeq);
    if (!convId) {
      this.newChatDraft = text;
      // The new chat's words are kept in storage too (`slotRec`), a moment after typing stops.
      void this.unsent.schedule(SLOT_SAVE_MS);
      return;
    }
    const review = this.reviewedDrafts.get(this.chatRecs.get(convId) ?? "");
    if (review) {
      // The claim owns both words and their model review. Never put a duplicate, unguarded copy in the shared chat draft.
      review.text = text;
      void this.unsent.schedule(SLOT_SAVE_MS);
      return;
    }
    this.lastTyped = { id: convId, text };
    this.pendingDrafts.set(convId, text);
    this.persistDraftLater(convId, DRAFT_SAVE_MS);
  }

  /**
   * Store chat `id`'s draft after `wait`. One that storage does not take is tried again, later each time, for as long as the
   * view is open: nothing else would save it until the person types again. The second failure in a row is said.
   */
  private persistDraftLater(id: string, wait: number, failures = 0) {
    clearTimeout(this.draftTimers.get(id));
    const workspace = this.selWorkspace;
    this.draftTimers.set(id, setTimeout(() => {
      this.draftTimers.delete(id);
      // Storage is each workspace's own: words from another one are not written here.
      if (failures && workspace !== this.selWorkspace) return;
      this.persistDraft(id).then(() => {
        if (this.state.error === DRAFT_NOT_SAVED) this.set({ error: undefined });
      }, () => {
        if (failures && !this.disposed && !this.state.error?.includes(DRAFT_NOT_SAVED)) this.note(DRAFT_NOT_SAVED);
        this.retryDraft(id, failures + 1);
      });
    }, wait));
  }

  /** The draft of `id` could not be stored: try again, unless something typed since does. */
  private retryDraft(id: string, failures = 1) {
    if (this.disposed || this.draftTimers.has(id) || !this.pendingDrafts.has(id)) return;
    this.persistDraftLater(id, DRAFT_RETRY_MS * 2 ** Math.min(failures - 1, 4), failures);
  }

  /**
   * Store chat `id`'s draft now. Writes of one chat's draft never overlap, and each stores the newest text there is when
   * it starts (not the text there was when it was asked for), so an older text never lands after a newer one: a bound
   * chat's words, an edit and the clear after a send reach storage in the order they were made. Resolves to the version
   * stored.
   */
  private persistDraft(id: string): Promise<number | undefined> {
    clearTimeout(this.draftTimers.get(id));
    this.draftTimers.delete(id);
    const run = async () => {
      if (!this.pendingDrafts.has(id)) return this.storedRevs.get(id);
      const text = this.pendingDrafts.get(id)!;
      const rev = this.draftRevs.get(id) ?? 0;
      await this.store.setDraft(id, text);
      if ((this.storedRevs.get(id) ?? -1) < rev) this.storedRevs.set(id, rev);
      // Typed again while it was written: that newer text is still to be stored.
      if (this.draftRevs.get(id) === rev && this.pendingDrafts.get(id) === text) this.pendingDrafts.delete(id);
      return rev;
    };
    const next = (this.draftChains.get(id) ?? Promise.resolve()).then(run, run);
    const tail = next.then(() => undefined, () => undefined);
    this.draftChains.set(id, tail);
    void tail.then(() => { if (this.draftChains.get(id) === tail) this.draftChains.delete(id); });
    return next;
  }

  /** Read the unsent messages every view shares again (the page came back into sight, or got focus). */
  refreshUnsent(): Promise<void> {
    return this.disposed ? Promise.resolve() : this.unsent.load();
  }

  /** Every chat draft still waiting for its debounce is stored now, and the unsent records with them. */
  async flushDrafts(): Promise<void> {
    await Promise.all([...new Set([...this.draftTimers.keys(), ...this.pendingDrafts.keys()])].map((id) => this.persistDraft(id).catch(() => this.retryDraft(id))));
    await this.unsent.flush();
  }

  // ---- unsent messages kept in storage (`RecoveredDraft`, `unsent.ts`)

  private newKeptId() {
    return `kept_${globalThis.crypto.randomUUID()}`;
  }

  /**
   * Every unsent record this view owns, with what it holds right now. A non-empty new-chat slot, chat chips or held
   * draft without a record gets one here, so whatever exists unsent always has a saved copy once storage is written.
   */
  private ownedUnsent(): Map<string, UnsentContent> {
    const out = new Map<string, UnsentContent>();
    const has = (text: string, chips: ContextAttachment[]) => (!!text.trim() && !ideaUntouched(text)) || chips.length > 0;
    const recovery = (rec: string) => {
      const route = this.reviewedDrafts.get(rec)?.original;
      return route ? { reviewedModelRoute: route } : {};
    };
    const lost = (rec: string) => { const n = this.imageLoss.get(rec); return n ? { lostImages: n } : {}; };
    const slotChips = this.chipsFor(undefined);
    if (!this.slotRec && has(this.newChatDraft, slotChips)) this.slotRec = this.newKeptId();
    if (this.slotRec) out.set(this.slotRec, { kind: "draft", text: this.newChatDraft, attachments: slotChips, ...lost(this.slotRec), ...recovery(this.slotRec) });
    const open = this.openId();
    const chats = new Set<string>([...this.chatRecs.keys(), ...this.bindText.keys(), ...[...this.chipsOf.keys()].filter((k): k is string => !!k), ...(open ? [open] : [])]);
    for (const id of chats) {
      const chips = this.chipsFor(id);
      // Words not yet in the chat's stored draft: the latest of them (an edit made since is newer than the bound words).
      const review = this.reviewedDrafts.get(this.chatRecs.get(id) ?? "");
      const text = review?.text ?? (this.bindText.has(id) ? this.pendingDrafts.get(id) ?? this.bindText.get(id)?.text ?? "" : "");
      let rec = this.chatRecs.get(id);
      if (!rec && has(text, chips)) this.chatRecs.set(id, (rec = this.newKeptId()));
      if (rec) out.set(rec, { kind: "draft", text, attachments: chips, convId: id, ...lost(rec), ...recovery(rec) });
    }
    for (const held of this.heldDrafts.values()) {
      if (!held.recId && has(held.text, held.chips)) held.recId = this.newKeptId();
      if (held.recId) out.set(held.recId, { kind: "draft", text: held.text, attachments: held.chips, ...lost(held.recId), ...recovery(held.recId) });
    }
    for (const list of this.failedFirst.values()) for (const r of list) out.set(r.id, { kind: "failed", text: r.text, attachments: r.attachments, reviewedModelRoute: r.reviewedModelRoute });
    for (const list of this.pendingSends.values()) for (const { rec } of list) out.set(rec.id, { kind: "sending", text: rec.text, attachments: rec.attachments, reviewedModelRoute: rec.reviewedModelRoute, ...(rec.fromConv ? { fromConv: rec.fromConv } : {}) });
    return out;
  }

  /**
   * Records this view held were taken over, sent or discarded by another view after its lease lapsed (the store fenced
   * them off: none is written over or brought back). One edited here since it was last saved keeps those newer edits as
   * a record of its own; one not edited here is that other view's now, so it leaves this view (its words and chips).
   */
  private lostUnsent(records: LostRecord[]) {
    let kept = 0;
    let gone = 0;
    for (const { id, changed } of records) {
      const loss = this.imageLoss.get(id);
      const review = this.reviewedDrafts.get(id);
      this.reviewedDrafts.delete(id);
      this.imageLoss.delete(id);
      const renew = () => {
        const n = this.newKeptId();
        if (loss) this.imageLoss.set(n, loss);
        if (review) this.reviewedDrafts.set(n, { original: review.original, text: review.text });
        return n;
      };
      if (changed) kept++;
      else gone++;
      if (this.slotRec === id) {
        if (changed) this.slotRec = renew();
        else {
          this.slotRec = undefined;
          this.writeDraft(undefined, "");
          // Shown, its composer is replaced so the words leave the screen too.
          if (this.openId()) this.chipsOf.delete(undefined);
          else this.set({ attachments: [], newChatKey: this.state.newChatKey + 1 });
        }
        continue;
      }
      const chat = [...this.chatRecs].find(([, r]) => r === id)?.[0];
      if (chat !== undefined) {
        if (changed) this.chatRecs.set(chat, renew());
        else {
          this.chatRecs.delete(chat);
          this.bindText.delete(chat);
          if (this.openId() === chat) this.set({ attachments: [], ...(review ? { draftReset: { convId: chat, n: ++this.draftResetSeq, rev: this.draftRevs.get(chat) } } : {}) });
          else this.chipsOf.delete(chat);
        }
        continue;
      }
      for (const held of this.heldDrafts.values()) {
        if (held.recId !== id) continue;
        if (changed) held.recId = renew();
        else Object.assign(held, { recId: undefined, text: "", chips: [] });
      }
      for (const list of this.failedFirst.values()) {
        const i = list.findIndex((r) => r.id === id);
        if (i < 0) continue;
        if (changed) list[i] = { ...list[i], id: renew() };
        else list.splice(i, 1);
      }
      for (const list of this.pendingSends.values()) {
        const i = list.findIndex((p) => p.rec.id === id);
        if (i < 0) continue;
        if (changed) list[i] = { ...list[i], rec: { ...list[i].rec, id: renew() } };
        else list.splice(i, 1);
      }
    }
    if (gone) this.note("An unsent message held here was taken over, sent or discarded in another view after this view stopped renewing it, so it was removed here.");
    if (kept) this.note("An unsent message edited here was taken over by another view meanwhile: the newer edits made here are kept as a separate copy.");
    void this.unsent.schedule(0);
  }

  /** The record of the draft on screen: the open chat's unsent chips, or the new chat's words and chips. */
  private shownRec(): string | undefined {
    const open = this.openId();
    return open ? this.chatRecs.get(open) : this.slotRec;
  }

  /** A user-cleared draft cannot carry its model choice into the next message. */
  private retireEmptyRecoveredDraft(chat: string | undefined) {
    const rec = chat ? this.chatRecs.get(chat) : this.slotRec;
    const review = rec && this.reviewedDrafts.get(rec);
    if (!rec || !review || this.chipsFor(chat).length || this.imageLoss.get(rec)) return;
    if ((chat ? review.text : this.newChatDraft)?.trim()) return;
    if (chat) this.chatRecs.delete(chat);
    else this.slotRec = undefined;
    this.dropRec(rec);
    this.set({});
    void this.unsent.schedule(0);
  }

  /** The person read the notice about images an unsent draft lost: it goes, here and from the saved copy. */
  dismissImageLoss() {
    const rec = this.shownRec();
    if (!rec || !this.imageLoss.delete(rec)) return;
    this.retireEmptyRecoveredDraft(this.openId());
    this.set({});
    void this.unsent.schedule(0);
  }

  /** Words a new chat had when it became chat `id`: its record keeps them until the chat's own draft is stored. */
  private storeBoundText(id: string, text: string) {
    if (this.pendingDrafts.get(id) !== text) this.writeDraft(id, text);
    const rev = this.draftRevs.get(id) ?? 0;
    this.bindText.set(id, { text, rev });
    // Through the chat's draft writes, in order: what lands is the newest draft (an edit or a send's clear made after the
    // words were bound wins over them). Once that version, or a newer one, is stored, the record need not keep them.
    this.persistDraft(id).then(() => {
      const b = this.bindText.get(id);
      if (!b || b.rev !== rev || (this.storedRevs.get(id) ?? -1) < rev) return;
      this.bindText.delete(id);
      void this.unsent.schedule(0);
    }, () => {
      this.note("The chat's draft could not be saved: its words are kept with its unsent copy for now.");
    });
  }

  /** Restore a kept message into an empty new chat (switching to one from a chat), its text and chips together. One kept
   *  for a particular chat (`fromConv`) goes back into that chat's composer instead, never into a new chat. A message
   *  admitted into a run that may have taken it (`dispatch`) is restored only with `resolve`: the person said it was not
   *  sent (`UnsentStore.claim`); one whose admitting view never let it go (it may still run it) also needs
   *  `unresponsive`, the person's choice made under that warning. */
  async restoreRecovered(id: string, opts: Resolve = {}) {
    const kept = this.state.recovered.find((r) => r.id === id);
    if (!kept) return this.restoreUnlisted(id, opts);
    if (kept.fromConv) return this.restoreToChat(id, kept.fromConv, opts);
    if (this.openId()) this.enterNewChat(false);
    if (!this.newChatEmpty()) {
      this.set({ error: "Empty the new chat's composer and remove its attachments before restoring a kept message." });
      return;
    }
    await this.restoreKept(id, false, opts);
  }

  /** A Restore for a message this view does not list (its button is stale, or another view is moving it): the chat on
   *  screen stays. The store says why it is not ours to take ("busy" mid-move, "gone" once restored elsewhere); a copy
   *  it hands over after all goes straight back, so nothing is lost and nothing is moved into the wrong chat. */
  private async restoreUnlisted(id: string, opts: Resolve) {
    let got: Awaited<ReturnType<UnsentStore["claim"]>>;
    try {
      got = await this.unsent.claim(id, opts);
    } catch (e) {
      this.set({ error: `Could not restore the kept message: ${errMessage(e)}` });
      return;
    }
    if ("rec" in got) {
      const { rec } = got;
      this.unsent.release(rec.id, { kind: rec.kind, text: rec.text, attachments: rec.attachments, reviewedModelRoute: rec.reviewedModelRoute, ...(rec.fromConv ? { fromConv: rec.fromConv } : {}), ...(rec.lostImages ? { lostImages: rec.lostImages } : {}) });
      this.claimRefused("gone");
      return;
    }
    this.claimRefused(got.error);
  }

  /**
   * A message kept for chat `convId`: that chat is opened, and the message (claimed, so no other view takes it too) goes
   * into its composer, words and chips, as the chat's own unsent draft, only if that composer is entirely empty.
   */
  private async restoreToChat(id: string, convId: string, opts: Resolve = {}) {
    if (!(await this.open(convId).catch(() => false)) || this.openId() !== convId) {
      this.set({ error: "The chat this message was kept for could not be opened, so it stays under Unsent messages." });
      return;
    }
    await this.fillFromKept(id, convId, opts);
  }

  /**
   * Kept message `id` (claimed, so no other view takes it too) goes into chat `convId`'s composer, already on screen,
   * words and chips, only if that composer is entirely empty and that chat is still the one shown when it is claimed.
   * Otherwise it stays whole under Unsent messages for that chat.
   */
  private async fillFromKept(id: string, convId: string, opts: Resolve = {}) {
    // The chat's stored draft is read first and what is on screen checked after it, with nothing awaited between that
    // check and what follows it: a switch to another chat made while the draft was read is seen, so the message is never
    // put into the composer of a chat it was not kept for.
    const busy = async () => {
      const draft = await this.draftOf(convId).catch(() => "x");
      return this.openId() !== convId || this.state.attachments.length > 0 || draft.trim() !== "";
    };
    const refuse = () => this.set({ error: this.openId() !== convId
      ? "Another chat was opened before the kept message could be restored, so it stays under Unsent messages for its own chat."
      : "Empty this chat's composer and remove its attachments before restoring the message kept for it." });
    if (await busy()) {
      refuse();
      return;
    }
    let got: Awaited<ReturnType<UnsentStore["claim"]>>;
    try {
      got = await this.unsent.claim(id, opts);
    } catch (e) {
      this.set({ error: `Could not restore the kept message: ${errMessage(e)}` });
      return;
    }
    if (!("rec" in got)) {
      this.claimRefused(got.error);
      return;
    }
    const rec = got.rec;
    // Something typed, attached or opened while storage answered wins: the message is let go again, whole, for this chat.
    const rev = this.draftRevs.get(convId);
    if (await busy() || this.draftRevs.get(convId) !== rev) {
      this.unsent.release(rec.id, { kind: rec.kind, text: rec.text, attachments: rec.attachments, fromConv: convId,
        reviewedModelRoute: rec.reviewedModelRoute, ...(rec.lostImages ? { lostImages: rec.lostImages } : {}) });
      refuse();
      return;
    }
    // Its record becomes the chat's (an empty composer's old record, if any, has nothing worth keeping).
    const old = this.chatRecs.get(convId);
    if (old && old !== rec.id) this.dropRec(old);
    this.chatRecs.set(convId, rec.id);
    this.rememberRecoveredModel(rec);
    const { attachments, lostImages } = usable(rec);
    if (lostImages) this.imageLoss.set(rec.id, lostImages);
    if (rec.text.trim() && !rec.reviewedModelRoute) this.storeBoundText(convId, rec.text);
    this.set({ attachments, ...(rec.text.trim() ? { prefill: { text: rec.text, n: (this.state.prefill?.n ?? 0) + 1 } } : {}) });
    if (rec.kind === "sending") this.note("This message may already have been sent: check the chat before sending it again.");
    void this.unsent.schedule(0);
  }

  /** Why a kept message could not be claimed to restore it, said to the person. */
  private claimRefused(why: "gone" | "busy" | "unsafe" | "uncertain" | "unresponsive") {
    if (why === "uncertain") this.set({ error: UNCERTAIN_SEND });
    else if (why === "unresponsive") this.set({ error: UNRESPONSIVE_SEND });
    else if (why === "busy") this.set({ error: "That message is open in another view." });
    else if (why === "unsafe") this.set({ error: "This host cannot hand kept messages between views safely, so it stays where it is." });
    else this.set({ info: "That message was already restored or discarded in another view." });
  }

  /** Throw a kept message away, for good: from storage and from this view, never one another live view is holding.
   *  One admitted into a run that may have taken it (`dispatch`) goes only with `resolve`: the person said it was sent
   *  (and `unresponsive` too when its admitting view never let it go, as for `restoreRecovered`). */
  async discardRecovered(id: string, opts: Resolve = {}) {
    let out: Awaited<ReturnType<UnsentStore["discard"]>>;
    try {
      out = await this.unsent.discard(id, opts);
    } catch (e) {
      this.set({ error: `Could not discard the kept message, so it is still kept: ${errMessage(e)}` });
      return;
    }
    if (out === "uncertain") this.set({ error: UNCERTAIN_SEND });
    else if (out === "unresponsive") this.set({ error: UNRESPONSIVE_SEND });
    else if (out === "busy") this.set({ error: "That message is open in another view, so it was not discarded." });
    else if (out === "unsafe") this.set({ error: "This host cannot remove kept messages safely across views, so it is still kept." });
    else if (out === "gone") this.set({ info: "That message was already restored or discarded in another view." });
  }

  /**
   * Claim a kept message for the new chat on screen: it stays in storage, now held by this view as the new chat's own
   * saved copy (`slotRec`), until what it holds is sent or discarded. No other view can claim it meanwhile.
   */
  private async restoreKept(id: string, auto: boolean, opts: Resolve = {}) {
    let got: Awaited<ReturnType<UnsentStore["claim"]>>;
    try {
      got = await this.unsent.claim(id, opts);
    } catch (e) {
      if (!auto) this.set({ error: `Could not restore the kept message: ${errMessage(e)}` });
      return;
    }
    if (!("rec" in got)) {
      if (!auto) this.claimRefused(got.error);
      return;
    }
    const rec = got.rec;
    // Image chips whose data storage could not keep are not restored (they would look attached and send nothing): the
    // loss is shown with the composer, and saved with the record, until it is dismissed or the draft is sent.
    const { attachments, lostImages } = usable(rec);
    // Something typed, attached or opened while storage answered wins: the message is let go again, whole.
    if (this.state.conv || !this.putInNewChat({ text: rec.text, chips: attachments, recId: rec.id, lostImages, reviewedRecord: rec })) {
      this.unsent.release(rec.id, { kind: rec.kind, text: rec.text, attachments: rec.attachments,
        reviewedModelRoute: rec.reviewedModelRoute, ...(rec.lostImages ? { lostImages: rec.lostImages } : {}) });
      if (!auto) this.set({ error: "Empty the new chat's composer and remove its attachments before restoring a kept message." });
    } else if (rec.kind === "sending") this.note("This message may already have been sent: check your chats before sending it again.");
  }

  /** A new chat's first message whose run failed before its chat was saved: kept now, settled when its session ends. */
  private async keepFailedFirst(sess: AgentSession, q: Queued) {
    // Its saved copy so far (`pendingSends`) becomes the failed one: the same record, so there is never a moment without.
    const was = this.takePending(sess, q.id);
    const rec: RecoveredDraft = { id: was?.id ?? this.newKeptId(), kind: "failed", text: q.text, attachments: q.attachments ?? [], at: was?.at ?? Date.now(), reviewedModelRoute: q.reviewedModelRoute };
    this.failedFirst.set(sess, [...(this.failedFirst.get(sess) ?? []), rec]);
    await this.unsent.flush();
  }

  /**
   * A new chat's session ended after its first run failed, before it reported a chat: it never will. Its failed message,
   * the messages queued behind it and the draft held for it (if New was pressed meanwhile) each stay whole. The failed
   * message goes back into the composer if this is the new chat on screen and nothing was typed or attached since (its
   * record becomes the new chat's); everything else is let go, offered under Unsent messages in every view. The session
   * itself is let go: a failed session refuses new messages, so the next message in this new chat starts a fresh one.
   */
  private settleUnbound(sess: AgentSession, st: SessionState) {
    const failed = this.failedFirst.get(sess);
    if (!failed) return;
    this.failedFirst.delete(sess);
    const queued = st.queue;
    for (const q of queued) sess.remove(q.id);
    // Each queued message is let go under the record it was saved with since it was sent (`pendingSends`).
    for (const q of queued) this.unsent.release(this.takePending(sess, q.id)?.id ?? this.newKeptId(), { kind: "failed", text: q.text, attachments: q.attachments ?? [], reviewedModelRoute: q.reviewedModelRoute });
    // What is left was sent to steer it: never taken, it came back queued (released just above); taken by the failed run
    // (`uncertain`) or still being admitted (`steered`), it may have gone into a turn whose chat was never saved, or its
    // admission may still land. With no chat to hold it, each is let go of whole as possibly sent (`sending`, which keeps
    // its admission mark, so only the person resolves it), never dropped. The session is let go, so it never goes on its own.
    // Its admission, if still unanswered, then fails closed (this view no longer holds the record) and says so (`letGo`).
    const steers = this.pendingSends.get(sess) ?? [];
    for (const { rec } of steers) {
      this.letGo.add(rec.id);
      this.unsent.release(rec.id, { kind: "sending", text: rec.text, attachments: rec.attachments, ...(rec.fromConv ? { fromConv: rec.fromConv } : {}) });
    }
    this.pendingSends.delete(sess);
    const own = sess === this.draftSession;
    if (own) this.draftSession = undefined;
    const held = this.heldDrafts.get(sess);
    this.heldDrafts.delete(sess);
    let kept = held ? this.releaseHeld(held) : false;
    const [first, ...later] = failed;
    const back = own && !!first && this.putInNewChat({ text: first.text, chips: first.attachments, recId: first.id, reviewedRecord: first });
    for (const r of back ? later : failed) this.unsent.release(r.id, { kind: "failed", text: r.text, attachments: r.attachments, reviewedModelRoute: r.reviewedModelRoute });
    kept ||= !back || later.length > 0 || queued.length > 0;
    const why = st.error ?? "The message could not be sent.";
    const what = (kept ? "Its new chat was not created; the unsent message was kept under Unsent messages." : "Its new chat was not created, so the message is back in the composer.")
      + (steers.length ? ` ${steers.length === 1 ? "A message" : `${steers.length} messages`} sent to steer it ${steers.length === 1 ? "was" : "were"} kept under Unsent messages, as possibly sent: check before sending again.` : "");
    this.set({ ...(own && !this.state.conv ? { session: idleSession() } : {}), error: `${why} ${what}` });
    void this.unsent.schedule(0);
  }

  /** A record this view owns is done with (its message sent, discarded or moved into another record). */
  private dropRec(id: string) {
    this.imageLoss.delete(id);
    this.reviewedDrafts.delete(id);
    this.unsent.drop(id);
  }

  /**
   * A message sent into `sess`, until it is saved with its chat: its durable attempt (`UnsentStore.reserve`), kept
   * (`pendingSends`) from the moment it leaves its composer, with the chat it goes to once there is one (`fromConv`).
   */
  private keepPending(sess: AgentSession, q: Queued, id: string, chat: string | undefined) {
    const rec: RecoveredDraft = { id, kind: "sending", text: q.text, attachments: q.attachments ?? [], at: Date.now(), reviewedModelRoute: q.reviewedModelRoute, ...(chat ? { fromConv: chat } : {}) };
    this.pendingSends.set(sess, [...(this.pendingSends.get(sess) ?? []), { qid: q.id, rec }]);
  }

  /**
   * Take a journaled bot message this view did not send out of the journal again, so no run ever delivers it. Under the
   * bot's claim, as every dispatch is (`runTurn` checks the journal under it): a run that already holds the claim may be
   * delivering it, so it is never said to be cleared then. True once it is out of the journal.
   */
  private async unjournal(convId: string, journalId: string): Promise<boolean> {
    try {
      await this.store.withBotLock(convId, () => this.store.updateOutbox<Queued>(convId, (items) => items.filter((item) => item.id !== journalId || !!item.transfer)), true);
      return true;
    } catch (e) {
      this.note(`Its saved copy could not be cleared (${errMessage(e)}): a run of this bot may still deliver it. Check the bot's unsent messages.`);
      return false;
    }
  }

  /** Take message `qid`'s pending record out of `sess`'s (its saved copy moves elsewhere, under the same id). */
  private takePending(sess: AgentSession, qid: string): RecoveredDraft | undefined {
    const list = this.pendingSends.get(sess);
    const i = list?.findIndex((p) => p.qid === qid) ?? -1;
    if (!list || i < 0) return undefined;
    const [{ rec }] = list.splice(i, 1) as [{ qid: string; rec: RecoveredDraft }];
    if (!list.length) this.pendingSends.delete(sess);
    return rec;
  }

  /**
   * `sess` has its chat: a pending message is in it once its run started (the run saves the chat with the message before
   * it reports itself), so its record goes. Still unsaved: those queued, and the one whose turn has come but whose run
   * has not reported yet (the first sent that is no longer queued). One that failed there went to the chat's own saved
   * copy of a failed send (`failedSend`) before the session said it stopped.
   */
  private settlePending(sess: AgentSession, st: SessionState) {
    const list = this.pendingSends.get(sess);
    if (!list) return;
    const queued = new Set(st.queue.map((q) => q.id));
    // Steering messages stay saved until their run said it saved them; one whose run failed may or may not be in the
    // chat, so it is let go of as possibly sent (offered under Unsent messages for that chat), never dropped.
    const steered = new Set(st.steered ?? []);
    const uncertain = new Set(st.uncertain ?? []);
    let turn = st.running && !st.runId;
    const keep = list.filter((p) => {
      if (queued.has(p.qid) || steered.has(p.qid)) return true;
      if (uncertain.has(p.qid)) {
        this.unsent.release(p.rec.id, { kind: "sending", text: p.rec.text, attachments: p.rec.attachments, ...(p.rec.fromConv ? { fromConv: p.rec.fromConv } : {}) });
        return false;
      }
      if (turn) { turn = false; return true; }
      this.dropRec(p.rec.id);
      return false;
    });
    if (keep.length === list.length) return;
    if (keep.length) this.pendingSends.set(sess, keep);
    else this.pendingSends.delete(sess);
    void this.unsent.schedule(0);
  }

  /** Add a note to the error line without hiding the error already there. */
  private note(text: string) {
    this.set({ error: this.state.error ? `${this.state.error} ${text}` : text });
  }

  // ---- the checklist the model keeps (H19)

  todoItems(): TodoItem[] {
    return this.todoRun()?.todo ?? this.state.conv?.todo ?? [];
  }
  /** The open chat's run at work, or else its last one. */
  todoRun(): Run | undefined {
    const conv = this.state.conv;
    if (!conv) return undefined;
    const live = this.state.sessions[conv.id]?.runId;
    return (live && this.state.runs[live]) || (conv.lastRunId ? this.state.runs[conv.lastRunId] : undefined);
  }

  /**
   * Send a message. A message that starts with `/name` runs a skill (its instructions go with the message) and
   * `/compact [focus]` summarises older messages. `literal` skips that (text handed in by other views is never a command).
   * `attachments` sends these instead of the composer's (which then stay where they are): Retry, Edit and Continue.
   * `fromDraft` says the text is the composer's own draft (typed and sent), not a starter or another view's text: once
   * it goes out, that saved draft is cleared here, even if its composer is gone by then, unless it was edited after
   * this call.
   */
  async send(text: string, opts: SendOptions = {}): Promise<boolean | undefined> {
    const t = text.trim();
    if (!t) return;
    // Stain (labs): wait for the paste's marks, but keep the send tied to the chat and draft at the press.
    if (this.stainClipWrite) {
      const nav = this.navSeq, workspace = this.selWorkspace;
      const draftRevision = this.draftRevision(this.state.conv?.id), attachments = this.state.attachments;
      await this.stainClipWrite;
      if (this.disposed) return false;
      if (nav !== this.navSeq || workspace !== this.selWorkspace) {
        this.note("The chat changed before the message went out. It was not sent.");
        return false;
      }
      if (opts.fromDraft && (draftRevision !== this.draftRevision(this.state.conv?.id) || attachments !== this.state.attachments)) {
        this.note("The draft changed while Mini saved the paste’s source marks. Review it and send again.");
        return false;
      }
    }
    const recoveryId = !opts.attachments || opts.fromDraft ? this.shownRec() : undefined;
    const recovery = recoveryId ? this.reviewedDrafts.get(recoveryId) : undefined;
    if (recovery && !opts.fromDraft) {
      this.note("Send the recovered message from its own composer after reviewing the model.");
      return false;
    }
    if (recovery) opts = { ...opts, literal: true };
    if (!this.openId() && this.preparingProjectDraft && this.preparingProjectDraft === this.draftSession) {
      this.note("Wait for the project chat to be ready before sending.");
      return false;
    }
    if (!opts.literal && /^\/schedule(?:\s|$)/i.test(t)) {
      try { return await this.scheduleCommand(t); } catch (e) { this.note(errMessage(e)); return false; }
    }
    const resume = !opts.literal && /^\/resume(?:\s+(\S+))?$/i.exec(t);
    if (resume) {
      const runId = resume[1] ?? this.state.conv?.lastRunId;
      if (!runId) { this.set({ error: "There is no interrupted run in this chat." }); return; }
      void this.resumeInterrupted(runId);
      return true;
    }
    if (!opts.literal && parseGoalCommand(t)) return this.goalCommand(t.replace(/^\/goal\b/i, "").trim());
    if (!opts.literal) {
      const expanded = expandSlashTemplate(text, this.state.templates);
      if (expanded) { this.applyCommandOptions(expanded.template); return this.send(expanded.text, { ...opts, literal: true }); }
    }
    const sendMode = this.state.interactionMode;
    if (!this.openId() && this.state.setup && !opts.setup) opts = { ...opts, setup: this.state.setup };
    if (!this.openId() && this.state.projectFolder && !opts.projectFolder) opts = { ...opts, projectFolder: this.state.projectFolder };
    const sendPermission = this.state.mode;
    if (this.state.failedSend) { this.set({ error: "Resolve the unsent message before sending another." }); return; }
    // The open chat's run belongs to another view (the side panel, another window, Remote): this view has no session to
    // steer or queue behind it, and the store refuses a second run while it goes ("This chat already has a running
    // task."). The message is not sent and stays in the composer; a bot's chat keeps its journal's own path.
    const foreign = this.foreignRun();
    if (foreign) {
      this.set({ error: foreignRunWords(foreign.ownerView, this.ownerView).refused });
      return false;
    }
    if (!this.state.modelsLoaded) {
      // Sent while the model list is still loading: wait for it rather than claim no model is set up. If the person
      // switched chats meanwhile, the message is not sent into the other one; it stays in the composer it was typed in.
      const nav = this.navSeq;
      const draftRevision = this.draftRevision(this.state.conv?.id);
      const attachments = this.state.attachments;
      await this.waitForModelCatalog();
      if (this.disposed) return false;
      if (nav !== this.navSeq) { this.note("The chat changed before the message went out. It was not sent."); return false; }
      if (opts.fromDraft && (draftRevision !== this.draftRevision(this.state.conv?.id) || attachments !== this.state.attachments)) {
        this.note("The draft changed while Mini checked models. Review it and send again.");
        return false;
      }
    }
    if (!this.state.models.length) {
      this.set({ error: this.unavailableModelMessage() });
      return;
    }
    // The chat, its session and its chips are the ones open now: reading a skill or saving to a bot's journal can take a
    // moment, and a switch made meanwhile must not send this message into the chat the person moved to.
    const sess = this.session;
    const conv = this.state.conv;
    const convId = conv?.id;
    const explicit = this.pickedModel;
    const delegatesToBot = (opts.attachments ?? this.state.attachments).some(a => a.kind === "bot" && a.refId && a.refId !== convId);
    const recoveredRoute = recovery && (recovery.chosen ?? recovery.original);
    if (recoveredRoute && (!this.modelRouteAvailable(recoveredRoute) || conv?.bot || delegatesToBot)) {
      this.set({ error: conv?.bot || delegatesToBot
        ? "Remove the bot hand-off before sending this recovered message with its reviewed model."
        : "Choose an available model before sending this recovered message." });
      return false;
    }
    const steering = (opts.how ?? readSettings(this.mini.settings).followUp) === "steer" && sess.snapshot.running && !sess.snapshot.waiting;
    const reviewedModel = !recovery && explicit && this.state.model === explicit && !conv?.bot && !delegatesToBot && !steering ? explicit : undefined;
    if (reviewedModel && !this.reviewedModelCurrent(reviewedModel)) {
      this.set({ error: "Your chosen model is unavailable. Choose a model before sending again." });
      return false;
    }
    // Taken before any await: an edit made while a skill is read or the message is saved is newer than what was sent.
    const draftRev = this.draftRevs.get(this.draftKey(convId));
    // The saved copy of the draft it is typed from: a notice of images that draft lost is done with once it goes out.
    const draftRec = opts.fromDraft ? this.shownRec() : undefined;
    // The record holding what goes out from the composer (its words, or its chips when no others are given): fenced at
    // send time (`deliver`), so a view that lost it to another view meanwhile does not send it too.
    // Taken now, before anything is awaited: a second send of the same draft begun meanwhile cannot also go (`reserve`).
    // A typed draft with no saved record yet (an open chat's words alone, or a new chat's before its first save) is
    // fenced under an identity of its own, its chat and draft version, fixed here: the same draft sent twice at once
    // (a double Enter while a skill is read or the chat is saved) still goes only once.
    const shown = opts.fromDraft || !opts.attachments ? this.shownRec() : undefined;
    // Words that are not the box's draft (a starter, a template, Continue) have no draft to fence: the same ones, pressed again
    // before the first press has gone out, are that press, and end as it does.
    const chips = opts.attachments ?? this.state.attachments;
    const twin = opts.fromDraft ? undefined : this.sending.find((x) => x.sess === sess && x.text === t && JSON.stringify(x.attachments) === JSON.stringify(chips));
    if (twin) return twin.out;
    let tell: (sent: boolean | undefined) => void = () => {};
    const going = opts.fromDraft ? undefined : { sess, text: t, attachments: chips, out: new Promise<boolean | undefined>((r) => { tell = r; }) };
    const fenced = this.unsent.fence(shown ?? (opts.fromDraft ? `draft:${this.draftKey(convId) ?? "new"}@${draftRev ?? 0}` : undefined));
    // A new chat's first message is on its way from here: New pressed meanwhile treats that chat as started (`newChat`).
    // (Not one sent while the new chat is becoming its chat: that goes to the chat's own session.)
    const fromSlot = !convId && !this.binding;
    if (fromSlot) this.starting.set(sess, (this.starting.get(sess) ?? 0) + 1);
    if (going) this.sending.push(going);
    let out: boolean | undefined;
    try {
      out = await this.deliver(text, t, opts, sess, conv, draftRev, fenced, sendMode, sendPermission, reviewedModel,
        recoveredRoute && recoveryId ? { id: recoveryId, route: recoveredRoute } : undefined);
      if (out && draftRec && this.imageLoss.delete(draftRec)) {
        this.set({});
        void this.unsent.schedule(0);
      }
      return out;
    } finally {
      if (going) this.sending = this.sending.filter((x) => x !== going);
      tell(out);
      if (fromSlot) {
        const n = (this.starting.get(sess) ?? 1) - 1;
        if (n > 0) this.starting.set(sess, n);
        else this.starting.delete(sess);
        this.returnHeld(sess);
      }
    }
  }

  /** The rest of `send`, for the chat, session and draft version it captured before anything was awaited. */
  private modelRouteAvailable(key: string): boolean {
    const model = this.state.models.find(m => modelKey(m) === key);
    return !!model && !this.state.modelProviders?.some(p => p.id === model.provider && !p.available);
  }

  private reviewedModelCurrent(key: string): boolean {
    return this.state.model === key && this.pickedModel === key && this.modelRouteAvailable(key);
  }

  private async deliver(text: string, t: string, opts: SendOptions, sess: AgentSession, conv: Conversation | undefined, draftRev: number | undefined, fenced: Fence | undefined, sendMode: UiState["interactionMode"], sendPermission: Mode, reviewedModel?: string, recovery?: { id: string; route: string }): Promise<boolean | undefined> {
    const convId = conv?.id;
    const own = opts.attachments;
    let attachments = own ?? this.state.attachments;
    // A skill the person already has, run by name, is not a task to turn into a skill (`RunOptions.typed`).
    let invokesSkill = false;
    if (!opts.literal) {
      const slash = parseSlash(t, this.state.skills);
      if (slash.kind === "command") {
        await this.compact(slash.arg);
        return true;
      }
      if (slash.kind === "held") {
        this.set({ error: notInUse(slash.skill) });
        if (slash.skill.state !== "off") void this.openSkills(slash.skill.id);
        return;
      }
      if (slash.kind === "unknown") {
        this.set({ error: `There is no skill or command called /${slash.name}.` });
        return;
      }
      if (slash.kind === "skill") {
        invokesSkill = true;
        try {
          const context = this.composerSkillContext(conv);
          const body = await this.platform.readSkill?.(slash.skill.id, context);
          if (!body) throw new Error("The skill is no longer available.");
          if (!matchesRunSkillRead({ name: slash.skill.id }, body, [slash.skill])) {
            throw new Error("The team skill changed. Refresh the slash list before sending again.");
          }
          if (slash.skill.id.startsWith("team:")) {
            const current = convId ? await this.store.getConversation(convId) : undefined;
            if ((convId && !current) || !this.sameSkillContext(context, this.composerSkillContext(current))) {
              throw new Error("The team skill’s chat or project changed. Review the draft before sending again.");
            }
          }
          // A skill that asks for values (`{{client}}`) gets them before it starts. Typed after its name, the only one is that text.
          const inputs = skillInputs(body.body);
          const values = opts.skillValues ?? (inputs[0] && inputs.length === 1 && slash.rest ? { [inputs[0].name]: slash.rest } : undefined);
          if (inputs.length && !values) {
            // However it was started (typed, Try, the shell's bar), it never runs with a blank in its steps.
            if (this.openId() !== convId) throw new Error("it needs details from you first. Start it from its chat.");
            const skillAsk = { convId, name: body.name, inputs, ...(opts.how ? { how: opts.how } : {}) };
            if (opts.fromDraft) { this.set({ skillAsk, error: undefined }); return; }
            // Not from the message box: it waits there now, with what it was going to carry, under the card that asks.
            const here = this.state.attachments, brought = (opts.attachments ?? []).filter((a) => !here.includes(a) && !(a.kind === "skill" && a.label === body.name));
            this.set({
              skillAsk, error: undefined,
              ...(brought.length ? { attachments: [...here, ...brought] } : {}),
              prefill: { text: t, n: (this.state.prefill?.n ?? 0) + 1, ...(slash.rest ? {} : { skill: slash.skill.name }) },
            });
            return;
          }
          const filled = values ? { ...body, body: fillSkillInputs(body.body, values) } : body;
          attachments = [...attachments.filter((a) => !(a.kind === "skill" && a.label === body.name)), skillAttachment(filled)];
        } catch (e) {
          this.set({ error: `Could not read the skill /${slash.skill.name}: ${errMessage(e)}` });
          return;
        }
      }
    }
    const currentReview = recovery && this.reviewedDrafts.get(recovery.id);
    if (recovery && (this.shownRec() !== recovery.id || (currentReview?.chosen ?? currentReview?.original) !== recovery.route ||
        !this.modelRouteAvailable(recovery.route))) {
      this.note("The recovered draft or chosen model changed before the message was ready. It was not sent.");
      return false;
    }
    if (reviewedModel && !this.reviewedModelCurrent(reviewedModel)) {
      this.note("The chosen model changed or became unavailable while the message was prepared. It was not sent.");
      return false;
    }
    // A bot's message is journaled first: its run only ever delivers a message still in the journal (`runTurn`), so one
    // this view then may not send is taken out of it again and can never run.
    let journalId: string | undefined;
    if (convId && conv?.bot) {
      journalId = `out_${globalThis.crypto.randomUUID()}`;
      const q: Queued = { id: journalId, text, attachments, interactionMode: sendMode };
      // The run gets every image; the journal (one storage value of 1 MiB for all unsent messages) keeps them only while it is small.
      const slim: Queued = { ...q, attachments: attachments.map(({ data, ...a }) => (a.kind === "image" ? a : { ...a, ...(data !== undefined ? { data } : {}) })) };
      try {
        await this.store.updateOutbox<Queued>(convId, (items) => (jsonBytes([...items, q]) > UNSENT_MAX_BYTES ? [...items, slim] : [...items, q]));
      } catch {
        this.set({ error: "Could not safely save this message; it was not sent." });
        return;
      }
    }
    // Last, after everything above that waited: one atomic write reserves the send (`UnsentStore.reserve`). The composer's
    // saved copy must still be this view's (what goes out leaves it), and the message gets a durable attempt of its own,
    // so a crash from here on leaves it to restore. Nothing here trusts a lease or a clock: the session admits the attempt
    // (`commit`) right before the message joins a run, and a view that lost it meanwhile (suspended, stale) never sends it.
    // A bot's message needs no attempt: its journal is its durable copy, and its run delivers only what is still there.
    const pinnedModel = recovery?.route ?? reviewedModel;
    const attempt = journalId ? undefined : { id: this.newKeptId(), ...(convId ?? this.chatOf(sess) ? { fromConv: convId ?? this.chatOf(sess) } : {}),
      ...(pinnedModel ? { reviewedModelRoute: pinnedModel } : {}) };
    const r = await this.unsent.reserve(fenced, { text: t, attachments, attempt });
    // Closed while it was reserved, or after (before this continuation ran): `dispose` already released the composer's
    // draft whole, with these words and chips, and the store drops the attempt (`UnsentStore.close`, `reserve`). Sending
    // it now too would leave the message both kept and sent: it does not go.
    if (!r.ok || this.disposed) {
      if (attempt) this.unsent.drop(attempt.id);
      void this.unsent.schedule(0);
      const cleared = journalId ? await this.unjournal(convId!, journalId) : true;
      if (r.ok || r.why === "closed") return;
      const what = cleared ? "This message was not sent" : "This message may still be delivered by a run of this bot";
      if (r.why === "lost") this.note(`${what}: another view took it over, sent it or discarded it after this view stopped renewing its hold.`);
      else if (r.why === "busy") this.note(`${what}: the same message is already being sent from here.`);
      else this.set({ error: `${what}: storage could not confirm that no other view has taken it over. Try again.` });
      return;
    }
    const admit = r.attempt ? this.admitter(sess, r.attempt, pinnedModel) : journalId ? this.botAdmitter(journalId) : undefined;
    // (Its id is its attempt's, so the session's queue and steering messages name the record that keeps each.)
    // An `@bot` chip hands this message to that bot (with its instructions and limits).
    const target = attachments.find((a) => a.kind === "bot" && a.refId && a.refId !== convId)?.refId;
    // Labs (Live board): what the person chose for this run (draw it, which board, the task it continues from).
    const choice = this.state.boardChoice?.chat === convId ? this.state.boardChoice : undefined;
    const board = this.boardOptions(opts.board ?? choice);
    // `fromDraft` is set only by the composer for its own box, and every other way of sending (templates, retries, recipes,
    // hand-offs from other views) sends `literal` or without it, so a message that is `fromDraft` and not `literal` is what the
    // person typed, sent unchanged: it may count toward a skill offer (`RunOptions.typed`). Not in a bot's chat: its runs
    // are the bot's work under its own role and limits, and are never counted.
    this.sentPermission.set(sess, sendPermission);
    if (!convId) this.sentPlanFirst.set(sess, this.state.newChatPlan);
    const sent = sess.send(t, attachments, journalId ? "queue" : opts.how, { id: journalId ?? attempt?.id, ...(opts.setup ? { setup: opts.setup } : {}), ...(opts.projectFolder ? { projectFolder: opts.projectFolder } : {}), ...(target ? { targetBotId: target } : {}), ...(opts.contextReview ? { contextReview: opts.contextReview } : {}), ...(opts.fromDraft && !opts.literal && !invokesSkill && !conv?.bot ? { typed: true } : {}), ...((opts.asked || (opts.fromDraft && (!opts.literal || recovery))) && !conv?.bot ? { asked: true } : {}), ...(board ? { liveBoard: board } : {}), snapshotInteractionMode: sendMode, ...(pinnedModel ? { reviewedModelRoute: pinnedModel } : {}) }, admit);
    // The composer's board choice was for this message; the next one starts from the setting again.
    if (board && !opts.board && choice) this.set({ boardChoice: undefined });
    // Where this went: a new chat's session may have been given its chat while a skill was read (`bind` moved its draft,
    // chips and draft version there), so it is that chat's now and is not a waiting new chat again.
    const to = convId ?? this.chatOf(sess);
    // Its attempt is kept until its run saves it with the chat (queued, steering, or its turn not reported yet).
    if (attempt) this.keepPending(sess, sent, attempt.id, to);
    if (!to && !this.pending.includes(sess)) this.pending.push(sess);
    // A new chat left for another new chat while this was on its way keeps its draft and chips aside (`heldDrafts`).
    const held = to ? undefined : this.heldDrafts.get(sess);
    // (A new chat's session stays the draft while another chat is open, so "still here" also needs no chat open.)
    const shown = to ? this.openId() === to : !this.state.conv && sess === this.draftSession;
    // The typed text went out: its saved draft goes too, wherever it is now, unless it was edited since.
    if (opts.fromDraft) {
      if (held) {
        if (held.rev === draftRev) {
          held.text = "";
          if (recovery) this.reviewedDrafts.delete(recovery.id);
        }
      } else if ((to || sess === this.draftSession) && this.draftRevs.get(to) === draftRev) {
        this.writeDraft(to, "");
        if (recovery) this.reviewedDrafts.delete(recovery.id);
        // Shown, its composer may be a newer one than the one it was typed in (the chat its new chat became), holding
        // the words that went out: it empties too.
        // It carries the version the clear made: the composer applies it only if no edit came after (`draftRevision`),
        // since typing can land between this check and the composer's effect.
        // (`convId` is the composer's own: a new chat's still on screen while it becomes `to` is `undefined`.)
        if (shown) this.set({ draftReset: { convId: this.state.conv?.id, n: ++this.draftResetSeq, rev: this.draftRevs.get(to) } });
      }
    }
    // The chips that went out leave the chat they were sent from, whether it is still open or kept for later (`chipsOf`).
    const left = (list: ContextAttachment[]) => (own ? list : list.filter((a) => !attachments.includes(a)));
    if (held) held.chips = left(held.chips);
    else if (shown) this.set({ attachments: left(this.state.attachments), error: undefined, info: undefined });
    else if (!own) {
      const kept = left(this.chipsOf.get(to) ?? []);
      if (kept.length) this.chipsOf.set(to, kept);
      else this.chipsOf.delete(to);
    }
    // What went out is no longer unsent: the saved copies of the draft and chips it left follow at once.
    void this.unsent.schedule(0);
    // It went with every image, but its saved copy (kept until its chat holds it) had no room for some of them.
    if (r.lostImages) this.note(`${r.lostImages === 1 ? "An image" : `${r.lostImages} images`} in this message ${r.lostImages === 1 ? "was" : "were"} too large to keep in its saved copy. The message was sent with ${r.lostImages === 1 ? "it" : "them"}; if this view closes before the chat saves it, ${r.lostImages === 1 ? "it has" : "they have"} to be attached again.`);
    // Only the person's next message in the offer's chat takes the card away: a send elsewhere, or one nobody typed (a goal's
    // next step, a prefill), leaves a card that is drafting or being read alone.
    if (opts.fromDraft && !opts.literal && to === this.state.skillOffer?.convId) this.clearSkillOffer();
    if (opts.fromDraft && this.state.skillAsk?.convId === convId) this.set({ skillAsk: undefined });
    return true;
  }

  /**
   * The session's admission check of attempt `id` (`Admit`): it goes only if storage still has it as this view's. Taken
   * over or discarded in another view meanwhile, it is theirs and leaves this view; unconfirmed (storage did not answer),
   * it is not sent and is let go of, kept under Unsent messages.
   */
  private admitter(sess: AgentSession, id: string, pinnedModel?: string): Admit {
    return async () => {
      if (pinnedModel && this.modelsLoading) await this.waitForModelCatalog();
      const r = await this.unsent.commit(id);
      if (r === "ok") {
        this.letGo.delete(id);
        if (pinnedModel && this.modelsLoading) await this.waitForModelCatalog();
        if (pinnedModel && (this.disposed || !this.modelRouteAvailable(pinnedModel))) {
          const rec = this.takePending(sess, id);
          if (rec) this.unsent.release(rec.id, { kind:"failed", text:rec.text, attachments:rec.attachments, reviewedModelRoute:rec.reviewedModelRoute,
            ...(rec.fromConv ? { fromConv:rec.fromConv } : {}) });
          if (!this.disposed) this.note("A message was not sent: its chosen model is unavailable. It is kept under Unsent messages.");
          return false;
        }
        return true;
      }
      const rec = this.takePending(sess, id);
      if (this.letGo.delete(id)) this.note("A message sent to steer a run that had already ended was not sent: it is kept under Unsent messages.");
      else if (r === "lost") this.note("A message was not sent: another view took it over or discarded it while it waited to go out.");
      else {
        if (rec) this.unsent.release(rec.id, { kind: "failed", text: rec.text, attachments: rec.attachments, reviewedModelRoute: rec.reviewedModelRoute, ...(rec.fromConv ? { fromConv: rec.fromConv } : {}) });
        this.note("A message was not sent: storage could not confirm that no other view took it over. It is kept under Unsent messages.");
      }
      void this.unsent.schedule(0);
      return false;
    };
  }

  /** The chat a session runs, once it has one (a new chat's session gets it when its chat is first saved, `bind`). */
  private chatOf(sess: AgentSession): string | undefined {
    for (const [id, s] of this.sessionMap) if (s === sess) return id;
    return undefined;
  }

  /**
   * A new chat whose first message was on its way when New was pressed, and then did not go (the skill could not be
   * read): it never started, so what was held for it goes back to the new-chat slot if that is empty.
   */
  private returnHeld(sess: AgentSession) {
    const held = this.heldDrafts.get(sess);
    if (!held || this.starting.has(sess) || this.pending.includes(sess) || this.chatOf(sess)) return;
    this.heldDrafts.delete(sess);
    if (this.releaseHeld(held)) this.note("The unsent message and attachments of the earlier new chat were kept: restore them from Unsent messages, or they come back in the next empty new chat.");
  }

  /**
   * A held draft whose new chat will never be a chat: back into the new-chat slot if that is entirely empty, else its
   * saved copy is offered to restore (Unsent messages) whole, never split up or merged into the other draft. True if it
   * was kept aside.
   */
  private releaseHeld(held: HeldDraft): boolean {
    const id = held.recId ?? this.newKeptId();
    const loss = held.recId ? this.imageLoss.get(held.recId) : undefined;
    if (isEmpty({ text: held.text, attachments: held.chips, lostImages: loss })) {
      if (held.recId) this.dropRec(held.recId);
      return false;
    }
    // Its record goes with it, into the new chat or out to be offered: one copy at every moment, never none.
    if (this.putInNewChat({ text: held.text, chips: held.chips, recId: held.recId })) return false;
    if (held.recId) this.imageLoss.delete(held.recId);
    const route = this.reviewedDrafts.get(id)?.original;
    this.reviewedDrafts.delete(id);
    this.unsent.release(id, { kind: "draft", text: held.text, attachments: held.chips, reviewedModelRoute: route, ...(loss ? { lostImages: loss } : {}) });
    return true;
  }

  /** The new-chat slot has no words or chips and its new chat has not started, and no chat is becoming the one shown. */
  private newChatEmpty(): boolean {
    const shown = !this.state.conv;
    const mine = shown ? this.state.attachments : this.chipsOf.get(undefined) ?? [];
    const cur = this.draftSession;
    return !this.binding && !this.newChatDraft.trim() && !mine.length && !(cur && (this.pending.includes(cur) || this.starting.has(cur)));
  }

  /**
   * Put a held draft, text and chips together, into the new-chat slot, only if that slot is entirely empty and its new
   * chat has not started (else its words would move into that chat when it is saved). True if it was put there.
   */
  private putInNewChat(d: Pick<HeldDraft, "text" | "chips" | "recId"> & { lostImages?: number; reviewedRecord?: RecoveredDraft }): boolean {
    if (!this.newChatEmpty()) return false;
    // Its saved copy becomes the new chat's (an empty slot's old record, if any, has nothing worth keeping).
    if (d.recId && d.recId !== this.slotRec) {
      if (this.slotRec) this.dropRec(this.slotRec);
      this.slotRec = d.recId;
    }
    if (d.reviewedRecord) this.rememberRecoveredModel(d.reviewedRecord);
    if (d.recId && d.lostImages) this.imageLoss.set(d.recId, d.lostImages);
    const shown = !this.state.conv;
    const text = d.text.trim() ? d.text : undefined;
    if (text) this.writeDraft(undefined, text);
    if (!shown) {
      if (d.chips.length) this.chipsOf.set(undefined, d.chips);
      void this.unsent.schedule(0);
      return true;
    }
    // Shown, its composer is replaced so it picks the returned text up.
    this.set({ attachments: d.chips, ...(text ? { newChatKey: this.state.newChatKey + 1 } : {}) });
    void this.unsent.schedule(0);
    return true;
  }

  // ---------------------------------------------------------------- Continue, Retry, Edit & resend

  /** Why a turn of the open chat cannot be taken back or sent again right now, if it cannot. */
  private turnBlocked(convId: string): string | undefined {
    if (this.state.conv?.id !== convId) return "Open the chat first.";
    const sess = this.state.sessions[convId];
    if (sess?.running) return "Wait for the agent to finish, or stop it first.";
    if (sess?.queue.length) return "Send or remove the queued messages first.";
    const st = this.state.conv.lastStatus;
    if (st === "running" || st === "waiting") return "This chat is still working somewhere else. Wait for it to finish.";
    if (this.state.failedSend) return "Resolve the unsent message first.";
    if (!this.state.models.length) return this.unavailableModelMessage();
    return undefined;
  }

  /** A run that stopped (at its step limit or because the person pressed Stop): carry on in the same chat, keeping what it finished. */
  async continueRun(runId: string): Promise<boolean> {
    const run = this.state.runs[runId] ?? (await this.loadRun(runId));
    if (!run) return false;
    if (this.state.conv?.id !== run.conversationId) await this.open(run.conversationId);
    const why = this.turnBlocked(run.conversationId);
    if (why) { this.set({ error: why }); return false; }
    return (await this.send("Continue from where you left off.", { literal: true, attachments: [], ...(run.asked ? { asked: true } : {}) })) === true;
  }

  /** The run is this view's own, so it hears at once that it should go on with another model. */
  canGoOnWith(runId: string): boolean { return !!this.sessionByRun(runId)?.running; }
  /**
   * The person moves a chat to another model because its own does not answer. The chat stays on it (the model menu shows it),
   * so the next message does not meet the same trouble. A run at work goes on from where it is; one that failed goes on from
   * what it had done, or is asked again when that was nothing.
   */
  async goOnWith(runId: string, model: string): Promise<boolean> {
    const run = this.state.runs[runId] ?? (await this.loadRun(runId));
    if (!run || !this.state.models.some((m) => modelKey(m) === model)) { this.set({ error: "That model is not set up any more. Choose another one." }); return false; }
    this.setModel(model);
    const own = this.sessionByRun(runId), to = parseModelKey(model);
    if (own?.running) { own.useModel({ provider: to.provider, model: to.model! }); return true; }
    return run.steps.some((s) => s.kind === "tool" && s.status === "ok") ? this.continueRun(runId) : this.retryRun(runId);
  }

  /**
   * Send a run's message again. When the run is the chat's last turn, the failed or stopped attempt is taken out first
   * (the thread and the model's history go back to before it), so the thread stays clean; otherwise it is asked again
   * at the end of the chat. `withoutAttachments` sends only the last turn's text again, for a provider that turned an
   * image or file down; an earlier turn is refused.
   */
  async retryRun(runId: string, opts: { withoutAttachments?: boolean } = {}): Promise<boolean> {
    const run = this.state.runs[runId] ?? (await this.loadRun(runId));
    if (!run?.prompt) return false;
    if (attachmentRetryNeedsReview(run)) {
      this.set({ error: ATTACHMENT_RETRY_REVIEW });
      return false;
    }
    if (this.state.conv?.id !== run.conversationId) await this.open(run.conversationId);
    const conv = this.state.conv;
    const at = conv?.items.findIndex((i) => i.kind === "run" && i.runId === runId) ?? -1;
    const user = at > 0 ? conv!.items[at - 1] : undefined;
    if (conv && user?.kind === "user" && at === conv.items.length - 1) {
      const sent = await this.editAndResend(user.id, user.text, opts);
      if (sent && opts.withoutAttachments) this.set({ info: "Sent again without the attachments." });
      return sent;
    }
    if (opts.withoutAttachments) { this.set({ error: "Only the latest turn can be retried without attachments." }); return false; }
    const why = this.turnBlocked(run.conversationId);
    if (why) { this.set({ error: why }); return false; }
    // An earlier turn is asked again at the end, with what it carried.
    const back = conv && user?.kind === "user" ? rewindTo(conv, user.id, this.state.runs) : undefined;
    const carried = back?.ok ? back.rewind : { attachments: [], literal: false };
    return (await this.send(run.prompt, { literal: carried.literal, attachments: carried.attachments, ...(run.asked ? { asked: true } : {}) })) === true;
  }

  /**
   * Edit one of your messages and send it again: the chat goes back to just before it (its later messages and the
   * model's history after it are taken out), then the new text is sent with what the message carried (its images and
   * the page, file or terminal text). Nothing is taken out when the cut cannot be found safely.
   */
  async editAndResend(itemId: string, newText: string, opts: { withoutAttachments?: boolean } = {}): Promise<boolean> {
    return this.resendFrom(itemId, newText, opts);
  }

  /**
   * Regenerate the chat's last answer: the message before it is sent again as it was, with what it carried and the
   * model that answered it, on a new branch. The earlier answer stays in the chat as another version of that turn (the
   * arrows beside the message step between them), the way a branch or a fork keeps every turn. The branch and the new
   * message are saved in one write (`resendFrom`), so a refusal leaves the chat as it was.
   */
  async regenerateAnswer(runId: string): Promise<boolean> {
    const run = this.state.runs[runId] ?? (await this.loadRun(runId));
    const conv = this.state.conv;
    if (!conv || !run || run.conversationId !== conv.id) return false;
    const at = conv.items.findIndex((i) => i.kind === "run" && i.runId === runId);
    const user = at > 0 ? conv.items[at - 1] : undefined;
    if (at < 0) return false;
    if (at !== conv.items.length - 1 || user?.kind !== "user") {
      this.set({ error: "Only the latest answer can be regenerated. Use “Fork from here” to try an earlier one again." });
      return false;
    }
    // A bot's turn is its journal's, and mail and board work answer someone else: those are sent again, not versioned.
    if (conv.bot || conv.mailOf || conv.workOf) {
      this.set({ error: "A bot's answers cannot be regenerated. Send the message again instead." });
      return false;
    }
    const why = this.turnBlocked(conv.id);
    if (why) { this.set({ error: why }); return false; }
    // Worked out on a copy: the chat in view changes only when the new turn is saved.
    const next = structuredClone(conv);
    const branched = branchForRegenerate(next, user.id);
    if (!branched.ok) {
      this.set({ error: BRANCH_REASONS[branched.reason] ?? "This answer cannot be regenerated." });
      return false;
    }
    const model = run.model && this.state.models.some((m) => m.id === run.model && (!run.provider || m.provider === run.provider))
      ? { model: run.model, ...(run.provider ? { provider: run.provider } : {}) } : undefined;
    const sent = await this.resendFrom(user.id, user.text, {}, {
      prefix: { ...(next.branches ? { branches: next.branches } : {}), ...(next.activeBranchId ? { activeBranchId: next.activeBranchId } : {}) },
      ...(model ? { model } : {}),
    });
    if (sent && this.state.conv?.id === conv.id) {
      this.set({ info: [
        "The earlier answer is kept. Use the arrows beside your message to go back to it.",
        ...(run.model && !model ? ["The model that wrote it is no longer available, so this one comes from the model chosen now."] : []),
      ].join(" ") });
    }
    return sent;
  }

  /** Whether the answer of run `runId` can be regenerated now: it is the open chat's last item, finished, and the chat is idle. */
  canRegenerate(runId: string): boolean {
    const conv = this.state.conv;
    const last = conv?.items[conv.items.length - 1];
    const before = conv?.items[conv.items.length - 2];
    if (!conv || last?.kind !== "run" || last.runId !== runId || before?.kind !== "user") return false;
    if (conv.bot || conv.mailOf || conv.workOf || this.state.runs[runId]?.status !== "done") return false;
    return !this.turnBlocked(conv.id);
  }

  /**
   * The rest of `editAndResend`. `keep` (Regenerate) adds the branch that keeps the replaced turn to the same write, and
   * names the model the new turn runs on.
   */
  private async resendFrom(itemId: string, newText: string, opts: { withoutAttachments?: boolean }, keep?: { prefix: Pick<Conversation, "branches" | "activeBranchId">; model?: { provider?: string; model: string } }): Promise<boolean> {
    const conv = this.state.conv;
    const text = newText.trim();
    if (!conv || !text) return false;
    const why = this.turnBlocked(conv.id);
    if (why) { this.set({ error: why }); return false; }
    const first = rewindTo(conv, itemId, this.state.runs);
    if (!first.ok) { this.set({ error: first.reason }); return false; }
    const same = text === (conv.items.find((i) => i.id === itemId) as { text?: string } | undefined)?.text;
    const literal = same ? first.rewind.literal : false;
    const slash = literal ? undefined : parseSlash(text, this.state.skills);
    const template = literal ? undefined : expandSlashTemplate(text, this.state.templates);
    if (!literal && (slash?.kind === "command" || /^\/schedule(?:\s|$)/i.test(text) ||
        /^\/resume(?:\s|$)/i.test(text) || parseGoalCommand(text))) {
      this.set({ error: "Commands like /compact can't be sent as an edit. Send them from the composer." });
      return false;
    }
    if (slash?.kind === "held" && !template) {
      this.set({ error: notInUse(slash.skill) });
      return false;
    }
    if (slash?.kind === "unknown" && !template) {
      this.set({ error: `There is no skill or command called /${slash.name}.` });
      return false;
    }
    const nav = this.navSeq;
    const left = () => this.disposed || nav !== this.navSeq || this.state.conv?.id !== conv.id;
    const reviewed = editTranscript(conv);
    const target = this.session;
    const options: RunOptions = this.runOptions(conv.id);
    // New words are the person's own; the same ones again are what the first time was (`RunOptions.asked`).
    const next = conv.items[conv.items.findIndex((i) => i.id === itemId) + 1];
    if (same ? next?.kind === "run" && this.state.runs[next.runId]?.asked : !template) options.asked = true;
    const turnText = (template?.text ?? text).trim();
    if (!turnText) {
      this.set({ error: "This prompt template did not produce a message." });
      return false;
    }
    let attachments = opts.withoutAttachments ? [] : first.rewind.attachments;
    if (template) {
      if (template.template.mode) options.mode = stricterMode(options.mode, template.template.mode);
      if (template.template.model && !(conv.bot && conv.botModel)) {
        const parsed = parseModelKey(template.template.model);
        if (!this.state.models.some(m => m.id === parsed.model && (!parsed.provider || m.provider === parsed.provider))) {
          this.set({ error: "The template's model is not available. Review the template before sending again." });
          return false;
        }
        options.provider = parsed.provider;
        options.model = parsed.model;
        options.contextWindow = windowFor(this.state.models, parsed.provider, parsed.model);
      }
    } else if (slash?.kind === "skill") {
      const skill = slash.skill;
      const context = this.composerSkillContext(conv);
      try {
        const body = await this.platform.readSkill?.(skill.id, context);
        if (!body) throw new Error("The skill is no longer available.");
        if (body.id !== skill.id || !matchesRunSkillRead({ name: skill.id }, body, [skill]) ||
            body.scope !== skill.scope || body.scopeId !== skill.scopeId) {
          throw new Error("The skill changed. Refresh the slash list before sending again.");
        }
        if (left()) return false;
        if (!this.sameSkillContext(context, this.composerSkillContext(this.state.conv))) {
          throw new Error("The chat's project changed. Review the draft before sending again.");
        }
        const blocked = this.turnBlocked(conv.id);
        if (blocked) throw new Error(blocked);
        attachments = [...attachments.filter(a => a.kind !== "skill" || a.label !== body.name), skillAttachment(body)];
      } catch (e) {
        if (!left()) this.set({ error: `Could not read the skill /${skill.name}: ${errMessage(e)}` });
        return false;
      }
    }
    if (keep?.model && !template?.template.model) {
      options.provider = keep.model.provider;
      options.model = keep.model.model;
      options.contextWindow = windowFor(this.state.models, keep.model.provider, keep.model.model);
    }
    return target.startReviewedEdit(turnText, attachments, {
      conversationId: conv.id, transcript: reviewed, prefix: { ...first.rewind.patch, ...keep?.prefix }, stillHere: () => !left(),
    }, options);
  }

  /** `/compact`: replace older messages of the open chat by a summary. */
  async compact(focus = ""): Promise<void> {
    const conv = this.state.conv;
    if (!conv) {
      this.set({ error: "There is nothing to summarise yet." });
      return;
    }
    if (this.state.session.running) {
      this.set({ error: "Wait for the agent to finish before summarising the chat." });
      return;
    }
    if (!this.state.models.length) {
      this.set({ error: this.unavailableModelMessage() });
      return;
    }
    this.set({ compacting: true, error: undefined, info: undefined });
    this.botEdits.delete(conv.id); // the summary is made from the chat as stored
    try {
      const pm = parseModelKey(this.state.model);
      const { compactChat } = await loadEngine(), cfg = readSettings(this.mini.settings);
      const r = await this.store.withBotLock(conv.id, () => compactChat(this.platform, { conversationId: conv.id, provider: pm.provider, model: pm.model, contextWindow: this.window(), focus: focus || undefined, ...easyOptions(cfg), modelPrices: cfg.modelPrices }));
      this.set({
        info: !r ? "Nothing to summarise yet." : r.replaced ? `Summarised ${r.replaced} earlier message${r.replaced === 1 ? "" : "s"}${r.writer ? ` with ${this.state.models.find((m) => m.id === r.writer)?.name ?? r.writer}` : ""}.` : `Shortened ${r.shrunk} old tool result${r.shrunk === 1 ? "" : "s"}.`,
      });
    } catch (e) {
      this.set({ error: `Could not summarise the chat: ${errMessage(e)}` });
    } finally {
      this.set({ compacting: false });
    }
  }

  /** Mini sums up older messages by itself when the memory is nearly full (a setting; on by default). */
  compactsItself(): boolean {
    return readSettings(this.mini.settings).autoCompact;
  }

  /** Where the open chat's tokens were wasted and what would save some (core/session-waste.ts). Reads only what the view holds. */
  waysToSave(): WasteReport | undefined {
    const { conv, runs, effort } = this.state;
    if (!conv) return undefined;
    let table: PriceTable = {};
    try { table = prices(readSettings(this.mini.settings).modelPrices); } catch { /* estimates */ }
    const shown = conv.items.flatMap((i) => (i.kind === "run" && runs[i.runId] ? [runs[i.runId]] : []));
    return sessionWaste({ conv, runs: shown, prices: table, canLowerEffort: !conv.bot && !!effort && effort !== "low" });
  }

  /** Shorten old results in the open chat's memory. The chat still shows them in full; only what the model is sent again gets shorter. */
  async shortenResults(ids: readonly string[]): Promise<void> {
    const conv = this.state.conv;
    if (!conv || !ids.length) return;
    if (this.state.session.running) {
      this.set({ error: "Wait for the agent to finish before making room." });
      return;
    }
    this.set({ compacting: true, error: undefined, info: undefined });
    this.botEdits.delete(conv.id); // made from the chat as stored, as `compact` does
    try {
      const saved = await this.store.withBotLock(conv.id, async () => {
        const stored = await this.store.getConversation(conv.id);
        if (!stored || stored.lastStatus === "running" || stored.lastStatus === "waiting") return undefined;
        const n = makeRoom(stored, new Set(ids), Date.now());
        if (n) this.platform.emit({ type: "conversation", conversation: await this.store.saveConversation(stored) });
        return n;
      }, true);
      const now = this.state.conv?.id === conv.id ? this.contextMeter() : undefined;
      this.set({ info: saved === undefined ? "This chat is still working somewhere else. Try again when it has finished." : !saved ? "There was nothing left to shorten." : `Made room.${now ? ` The memory is now about ${Math.min(100, Math.round(now.ratio * 100))}% full.` : ""}` });
    } catch (e) {
      this.set({ error: `Could not make room: ${errMessage(e)}` });
    } finally {
      this.set({ compacting: false });
    }
  }

  /** One step less effort, for this chat and the next new one. */
  lowerEffort(): void {
    const now = this.state.effort ?? effortFor(this.state.thinking);
    const next = EFFORT_LEVELS[EFFORT_LEVELS.indexOf(now) - 1];
    if (!next) return;
    this.setEffort(next);
    this.set({ info: `Effort is now ${EFFORT_INFO[next].label}. Change it beside the model at any time.` });
  }

  setThinking(thinking: Thinking) {
    this.set({ thinking, effort: effortFor(thinking, this.state.effort) });
  }

  /** Step reasoning effort; it sets the thinking level of the next run and is saved for the next chat. */
  setEffort(effort: EffortLevel) {
    if (!isEffort(effort)) return;
    this.effortPicked = true;
    this.set({ effort, thinking: thinkingFor(effort) });
    Promise.resolve()
      .then(() => this.mini.kv.set(EFFORT_KEY, effort))
      .catch(() => {});
  }

  /** The effort last chosen (kept in `storage.kv`), over the settings' thinking default. */
  private async loadEffort() {
    const saved = await Promise.resolve()
      .then(() => this.mini.kv.get<string>(EFFORT_KEY))
      .catch(() => undefined);
    if (this.effortPicked || !isEffort(saved)) return;
    this.set({ effort: saved, thinking: thinkingFor(saved) });
  }

  // ---------------------------------------------------------------- Labs: generative UI (core/surface.ts)

  /**
   * The person acted on a surface no run waits on: it goes to the agent as their next message. Once that is out, the
   * step of the finished run keeps what they did, so the card reads as answered when the chat is opened again.
   */
  async surfaceActed(runId: string, stepId: string, acted: SurfaceActed, dataModel: SurfaceShown["dataModel"]): Promise<boolean> {
    const shown = this.state.runs[runId]?.steps.find((x) => x.id === stepId)?.surface;
    if (!shown || shown.acted) return false;
    if ((await this.send(actionMessage(shown, acted, dataModel), { literal: true, attachments: [] })) !== true) return false;
    const run = this.state.runs[runId];
    if (!run || run.status === "running" || run.status === "waiting") return true;
    const next = { ...run, steps: run.steps.map((x) => (x.id === stepId && x.surface ? { ...x, surface: { ...x.surface, dataModel, acted } } : x)) };
    this.set({ runs: { ...this.state.runs, [runId]: next } });
    // The message is out either way; a save that fails only leaves the card as it was first shown.
    await this.store.saveRun(next).catch(() => undefined);
    return true;
  }

  // ---------------------------------------------------------------- token budget

  private askBudget(q: BudgetQuestion, signal?: AbortSignal): Promise<"continue" | "stop"> {
    return new Promise((resolve) => {
      const done = (a: "continue" | "stop") => {
        signal?.removeEventListener("abort", onAbort);
        this.budgetResolves.delete(q);
        this.set({ budgetAsks: this.state.budgetAsks?.filter((x) => x !== q) });
        resolve(a);
      };
      const onAbort = () => done("stop");
      if (signal?.aborted) return done("stop");
      this.budgetResolves.set(q, done);
      signal?.addEventListener("abort", onAbort, { once: true });
      this.set({ budgetAsks: [...(this.state.budgetAsks ?? []), q] });
    });
  }

  /** How many tokens "Continue" adds: the configured budget. */
  budgetStep(): number {
    return readSettings(this.mini.settings).tokenBudget;
  }

  /** Only the budget challenge shown in the active run can be answered from its card. */
  answerBudget(a: "continue" | "stop", shown: BudgetQuestion) {
    const { session } = this.state;
    if (this.disposed || !shown || !session.running || session.waiting || session.runId !== shown.runId) return;
    this.budgetResolves.get(shown)?.(a);
  }

  // ---------------------------------------------------------------- memory (MEM4: type, scope and source on every item)

  /** Where the open chat is: its workspace, its (real) project, its id. */
  memoryContext(chat: Pick<Conversation, "id" | "project" | "projectId"> | undefined = this.state.conv): MemoryContext {
    const cx = this.mini.context;
    return { workspace: cx?.workspace, org: cx?.org, project: chat?.projectId ?? cx?.project, chatId: chat?.id, workspaceName: this.state.workspaceName, projectName: chat?.project };
  }

  /**
   * Open the Memory sheet. `focus`: a note to show (a row from Notes' shelf, view param `memory`): the sheet opens on the tab
   * that lists it and brings it into view. Only a note id of the engine's shape is taken.
   */
  async openMemory(focus?: string, find?: string) {
    const id = keptMemoryParam({ memory: focus });
    this.set({ memory: { ...this.state.memory, open: true, loading: true, readFailed: undefined, error: undefined, notice: undefined, focus: id, find: find?.trim() || undefined } });
    // The "remember here" rows show only where there is a choice, so the sheet needs to know how many workspaces and projects there are.
    if (!this.state.contextCounts) void this.loadContexts();
    await this.loadMemory();
  }

  /**
   * Memory in Notes: Notes' main view on Agent › Memory, the one place to look at kept things, with `focus` (a note id)
   * open there when given. The sheet stays the place where memory is changed; Notes only shows it and keeps no copy.
   */
  openMemoryInNotes(focus?: string) {
    try { this.mini.ui.openView(notesMemoryView(focus) as never); } catch { this.mini.ui.toast?.("Notes is not available here."); }
  }

  closeMemory() {
    this.memoryRead = undefined;
    this.set({ memory: { ...this.state.memory, open: false, focus: undefined, importing: false, importBusy: false, undo: undefined, notice: undefined } });
  }

  /** Memory > Import: opens the sheet (if it is not open) with the paste form showing. */
  async openMemoryImport() {
    if (!this.state.memory.open) await this.openMemory();
    const m = this.state.memory;
    // Where memory is off or could not be read, the sheet shows that instead of a form that cannot work.
    const blocked = m.readFailed || m.hereFailed || (!!m.here && !(m.here.workspace && m.here.project));
    if (blocked) return;
    this.set({ memory: { ...this.state.memory, importing: true, error: undefined, notice: undefined, undo: undefined } });
  }

  /** Leave the paste form. Ignored while an import is running. */
  closeMemoryImport() {
    if (this.state.memory.importBusy) return;
    this.set({ memory: { ...this.state.memory, importing: false } });
  }

  /**
   * Notes pasted from another assistant: split here, screened by the engine like any agent note, and added as suggestions
   * for the person to keep or decline. Returns whether the paste was read (false: nothing happened or it failed).
   */
  async importMemories(text: string): Promise<ImportSummary | undefined> {
    if (this.state.memory.importBusy) return undefined;
    this.set({ memory: { ...this.state.memory, importBusy: true, error: undefined, notice: undefined } });
    try {
      const summary = await this.memory.importNotes(text, this.memoryContext());
      await this.loadMemory();
      const kept = summary.stopped === "too_long" || summary.stopped === "empty";
      this.set({ memory: { ...this.state.memory, importBusy: false, importing: kept, error: undefined, notice: importWords(summary), undo: undefined } });
      return summary;
    } catch (e) {
      this.set({ memory: { ...this.state.memory, importBusy: false, error: errMessage(e) } });
      return undefined;
    }
  }

  /**
   * Turn "remember here" on or off for this workspace or for the open chat's project. The row flips at once; if the host
   * does not take the change the row goes back and the sheet says so. Notes already kept are never touched.
   */
  async setMemoryHere(scope: "workspace" | "project", on: boolean) {
    const before = this.state.memory.here;
    const ctx = this.memoryContext();
    if (!before || this.switching || (scope === "project" && !ctx.project)) return;
    this.switching = true;
    this.set({ memory: { ...this.state.memory, here: { ...before, [scope]: on }, error: undefined, notice: undefined } });
    try {
      await setMemorySwitch(this.platform.store, scope, on, ctx);
      await this.loadMemory();
    } catch {
      this.set({ memory: { ...this.state.memory, here: before, error: "Could not change this. Try again." } });
    } finally {
      this.switching = false;
    }
  }

  async retryMemoryRead() {
    const memory = this.state.memory;
    if (!memory.open || !(memory.readFailed || memory.hereFailed) || memory.loading) return;
    this.set({ memory: { ...memory, loading: true } });
    await this.loadMemory();
  }

  async loadMemory() {
    const ctx = this.memoryContext();
    const account = this.mini.context?.account;
    const read = Symbol();
    this.memoryRead = read;
    const isCurrent = () => {
      if (this.disposed || this.memoryRead !== read || this.mini.context?.account !== account) return false;
      const now = this.memoryContext();
      return now.workspace === ctx.workspace && now.org === ctx.org && now.project === ctx.project && now.chatId === ctx.chatId;
    };
    // The names the notes do not hold: a chat's title and a project's name head their files.
    const names = {
      chats: Object.fromEntries(this.state.convs.map((c) => [c.id, c.title])),
      // The host's list when it has one; otherwise the name each chat carries for its project.
      projects: Object.fromEntries([
        ...this.state.convs.flatMap((c) => (c.projectId && c.project ? [[c.projectId, c.project] as const] : [])),
        ...(this.state.contexts ?? []).flatMap((w) => w.projects.map((p) => [p.id, p.name] as const)),
      ]),
    };
    try {
      // Both reads start together. A switch that cannot be read is not a failed sheet: it counts as off.
      const sheetRead = this.memory.sheet(ctx, { names });
      sheetRead.catch(() => undefined);
      const here = await (async () => readMemorySwitch(this.platform.store, ctx))().catch(() => undefined);
      const { items: mine, others, files, commits } = await sheetRead;
      if (!isCurrent()) return;
      this.set({ memory: { ...this.state.memory, loading: false, readFailed: undefined, items: [...mine, ...others], files, commits, personWide: this.memory.hasPerson, ctx, here, hereFailed: here ? undefined : true, error: undefined } });
    } catch (e) {
      if (!isCurrent()) return;
      const memory = this.state.memory;
      this.set({ memory: { ...memory, loading: false, ...(memory.loading ? { readFailed: true } : { error: errMessage(e) }) } });
    }
  }

  /**
   * "Tidy now": one Dream pass over what this chat can see, whether or not one ran today. It follows the setting:
   * it changes notes when tidying is set to apply, and only suggests when it is set to ask first.
   */
  /**
   * A side question about the open chat: one request to the chat's model over what was said so far, with no tools.
   * Nothing is saved or added to the chat.
   */
  async askAside(question: string, o: { signal?: AbortSignal; onText?: (text: string) => void } = {}): Promise<SideAnswer> {
    if (this.state.modelsError || !this.state.model) return { ok: false, error: this.unavailableModelMessage() };
    const pm = parseModelKey(this.state.model);
    // Customs (labs): with the lab on, turns kept in another Room are read as a line naming that Room, never their words.
    const wall = this.asideWall();
    const transcript = sideTranscript(this.state.conv?.items ?? [], this.state.runs, SIDE_CONTEXT_MAX, wall?.held);
    return askAside((req, signal) => this.platform.complete(req, signal), { provider: pm.provider, model: pm.model, transcript, question, ...o });
  }

  /** Customs (labs): the side chat's wall for the window's Room; none while the lab is off (the shell sends no Room). */
  private asideWall(): AsideWall | undefined {
    return asideWall(this.state.conv?.items ?? [], this.state.runs, this.customsRoom().room);
  }

  /** Customs (labs): what a side question here does not read, in counts and Room names; undefined with the lab off or nothing held. */
  asideHeld(): string | undefined {
    const wall = this.asideWall();
    return wall ? asideHeldLine(wall.rooms) : undefined;
  }

  async tidyMemory(): Promise<void> {
    if (this.state.memory.tidying) return;
    const cfg = readSettings(this.mini.settings);
    const say = (error: string | undefined, notice?: string) => this.set({ memory: { ...this.state.memory, tidying: false, error, notice, undo: undefined } });
    if (!cfg.memory) return say("Memory is off in the Agent's settings.");
    if (this.state.memory.here ? !(this.state.memory.here.workspace && this.state.memory.here.project) : this.state.memory.hereFailed) return say("Memory is off here, so nothing is tidied.");
    if (cfg.memoryConfig.dream === "off") return say("Tidying is off in the Agent's settings.");
    if (this.state.modelsError || !this.state.model) return say(this.unavailableModelMessage());
    // The chat's provider; `memoryDreamModel`, when set, replaces the model inside the pass.
    const pm = parseModelKey(this.state.model);
    this.set({ memory: { ...this.state.memory, tidying: true, error: undefined, notice: undefined } });
    const [{ runDream }, engine] = await Promise.all([import("../core/memory/dream-run"), this.memory.ready()]);
    const easy = () => pickEasyModel(this.platform, { ...easyOptions(cfg), modelPrices: cfg.modelPrices, provider: pm.provider, model: pm.model });
    const out = await runDream(engine, (req, signal) => this.platform.complete(req, signal), this.memoryContext(), { provider: pm.provider, model: pm.model, easy, force: true });
    await this.loadMemory();
    if (out.error) return say(`The tidy pass did not finish: ${out.error}`);
    if (out.skipped === "busy") return say(undefined, "A tidy pass is already running.");
    if (out.skipped === "off") return say("Memory is off here, so nothing is tidied.");
    if (out.skipped || !out.result) return say(undefined, "Nothing to tidy yet.");
    const { applied, proposed, pages } = out.result;
    const parts = [
      applied.length ? `${plural(applied.length, "change")} made` : "",
      proposed.length ? `${plural(proposed.length, "suggestion")} waiting under To check` : "",
      pages.length ? "the summary was rewritten" : "",
    ].filter(Boolean);
    say(undefined, parts.length ? `Tidied: ${parts.join(", ")}.` : "Tidied. Nothing needed changing.");
  }

  /** Take back one whole tidy pass. What the person changed since stays as they made it. */
  async undoTidy(run: string): Promise<void> {
    try {
      const n = await this.memory.undoRun(run, this.memoryContext());
      await this.loadMemory();
      this.set({ memory: { ...this.state.memory, error: undefined, undo: undefined, notice: n ? `Took back ${plural(n, "change")} from that tidy.` : "Nothing left to take back: those notes were changed since." } });
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: errMessage(e) } });
    }
  }

  private async afterMemory(r?: SaveResult | boolean, text?: string): Promise<boolean> {
    let notice: string | undefined;
    let undo: MemorySheetState["undo"];
    let ok = true;
    if (typeof r === "object") {
      ok = r.status !== "refused";
      if (r.status === "refused") notice = r.reason;
      else if (r.status === "proposed") notice = r.item?.why ?? "Saved as a suggestion.";
      else if (r.status === "duplicate") notice = "Already in memory.";
      else if (r.superseded?.length) notice = `Replaced: ${r.superseded.map((i) => `“${i.text.slice(0, 60)}”`).join(", ")}`;
      else if (r.conflicts?.length) notice = `May disagree with: ${r.conflicts.map((i) => `“${i.text.slice(0, 60)}”`).join(", ")}`;
      else if (r.reason) notice = r.reason;
      if (r.undo && r.status === "saved") undo = { id: r.undo, text: text ?? r.item?.text ?? "" };
    } else ok = r !== false;
    await this.loadMemory();
    this.set({ memory: { ...this.state.memory, error: ok ? undefined : notice, notice: ok ? notice : undefined, undo } });
    return ok;
  }

  /** Add an item from the sheet. The person typing it is the author: a note about their health is allowed, a password never. */
  async addMemory(text: string, o: { type?: MemoryType; scope?: ScopeKind } = {}): Promise<boolean> {
    // Customs (labs): a note typed in a Room's sheet belongs to that Room, like the notes the Agent writes there.
    const ctx: MemoryContext = { ...this.memoryContext(), ...roomFields(this.sheetRoom()) };
    try {
      const r = await this.memory.save({ text, type: o.type, scope: o.scope, aboutMe: o.scope === "person" }, ctx, { author: "person", chatId: ctx.chatId });
      return await this.afterMemory(r, text);
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: errMessage(e) } });
      return false;
    }
  }

  async editMemory(id: string, text: string): Promise<boolean> {
    try {
      return await this.afterMemory(await this.memory.edit(id, text, this.memoryContext()), text);
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: errMessage(e) } });
      return false;
    }
  }

  /**
   * One change the person makes to their notes, with Undo. What the notes said before is held in this view only, and goes
   * when the sheet closes: a forgotten note is not stored anywhere for the sake of Undo.
   */
  private async changeMemory<T>(change: () => Promise<T>, words: string): Promise<T | undefined> {
    try {
      const { result, undo } = await this.memory.tracked(this.memoryContext(), change);
      await this.loadMemory();
      const m = this.state.memory;
      this.set({ memory: { ...m, error: undefined, notice: undo ? words : undefined, undo: undo && m.open ? { text: words, back: undo } : undefined } });
      return result;
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: errMessage(e) } });
      return undefined;
    }
  }

  async pinMemory(id: string, on: boolean) {
    await this.changeMemory(() => this.memory.pin(id, on, this.memoryContext()), on ? "Pinned. The agent keeps this in mind in every chat it applies to." : "Unpinned.");
  }

  async forgetMemory(id: string) {
    const it = this.state.memory.items.find((m) => m.id === id);
    const chat = it && it.source.kind !== "sheet" && this.state.convs.some((c) => c.id === it.source.chatId);
    await this.changeMemory(() => this.memory.remove(id, this.memoryContext()), it?.type === "episode"
      ? "Forgotten. The agent no longer recalls this task."
      : `Forgotten. The agent will not use it, or save it again on its own.${chat ? " The chat it came from still has the words." : ""}`);
  }

  /** The person says these notes are right as they are ("Still true", "Keep"). */
  async confirmMemory(ids: string[]) {
    await this.changeMemory(() => this.memory.confirm(ids, this.memoryContext()), ids.length === 1 ? "Kept. The agent now treats it as confirmed by you." : `Kept ${plural(ids.length, "note")}. The agent now treats them as confirmed by you.`);
  }

  /** Of notes that disagree, keep this one. */
  async settleMemory(id: string) {
    await this.changeMemory(() => this.memory.settle(id, this.memoryContext()), "Kept that one. The agent no longer uses the other.");
  }

  async bothRightMemory(id: string) {
    await this.changeMemory(() => this.memory.bothRight(id, this.memoryContext()), "Kept both. You will not be asked about these again.");
  }

  /** Bring back a note that had faded or been replaced. */
  async useMemoryAgain(id: string) {
    await this.changeMemory(() => this.memory.useAgain(id, this.memoryContext()), "The agent uses this again.");
  }

  /** Open the chat a note came from. */
  openMemoryChat(id: string) {
    this.closeMemory();
    void this.open(id);
  }

  /**
   * Notebook (labs): strike a line out (the agent stops using it, the person still sees it) or take the strike back.
   * Offers Undo, like an edit.
   */
  async strikeMemory(id: string, on: boolean): Promise<boolean> {
    try {
      const text = this.state.memory.items.find((m) => m.id === id)?.text ?? "";
      const undo = await this.memory.strike(id, on, this.memoryContext());
      await this.loadMemory();
      this.set({ memory: { ...this.state.memory, error: undefined, notice: undo ? (on ? "The agent no longer uses this. It stays here for you." : "The agent uses this again.") : undefined, undo: undo ? { id: undo, text } : undefined } });
      return !!undo;
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: errMessage(e) } });
      return false;
    }
  }

  /** Notebook (labs): keep a line that was waiting for the person, so the agent may use it. Offers Undo. */
  async keepHeldMemory(id: string): Promise<boolean> {
    try {
      const text = this.state.memory.items.find((m) => m.id === id)?.text ?? "";
      const undo = await this.memory.keepHeld(id, this.memoryContext());
      await this.loadMemory();
      this.set({ memory: { ...this.state.memory, error: undefined, notice: undo ? "Kept. The agent may use this line from now on." : undefined, undo: undo ? { id: undo, text } : undefined } });
      return !!undo;
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: errMessage(e) } });
      return false;
    }
  }

  async acceptMemory(id: string) {
    await this.changeMemory(() => this.memory.accept(id, this.memoryContext()), "Kept. The agent can use this from now on.");
  }

  async declineMemory(id: string) {
    await this.changeMemory(() => this.memory.decline(id, this.memoryContext()), "Left out. The agent will not suggest it again for a while.");
  }

  async keepTask(id: string, kept: boolean) {
    await this.memory.keep(id, kept, this.memoryContext());
    await this.loadMemory();
  }

  async moveMemory(id: string, to: ScopeKind): Promise<boolean> {
    const where = { person: "everywhere you work", workspace: "this workspace", project: "this project", chat: "this chat" }[to];
    const r = await this.changeMemory(() => this.memory.move(id, to, this.memoryContext()), `Moved. It now applies to ${where}.`);
    if (r?.status === "refused") this.set({ memory: { ...this.state.memory, error: r.reason } });
    return r?.status === "saved";
  }

  /**
   * Customs (labs): the person's press of "Bring it into this room" on a stop at the border. Copies that one note (named by
   * the stop the run recorded on the step, never by anything the model wrote) into the Room the run was in, tagged with it;
   * the original stays where it was. The only way across: no action or tool reaches `bringAcross`.
   */
  async bringAcross(runId: string, stepId: string, edit?: { text: string; detail?: string }): Promise<SaveResult> {
    const say = (state: "bringing" | "brought" | "failed", text?: string) => this.set({ customs: { ...this.state.customs, [stepId]: { state, ...(text ? { text } : {}) } } });
    const fail = (reason: string): SaveResult => {
      say("failed", reason);
      return { status: "refused", code: "invalid", reason };
    };
    const run = this.state.runs[runId] ?? (await this.store.getRun(runId).catch(() => undefined));
    const stop = cleanStop(run?.steps.find((s) => s.id === stepId)?.customs);
    const room = roomOfContext(run?.context);
    if (!run || !stop || !room) return fail("There is nothing to bring across here.");
    // The hallway (round twenty-four): every Room reads it, so nothing is brought into it.
    if (isHallway(room.id)) return fail(HALLWAY_REFUSAL);
    if (stop.kind === "results") return await this.bringResultsAcross(run, stop, room, say, fail);
    // Round thirty-five: a note in Notes is never brought across; the one way is to ask in its Room.
    if (stop.kind === "notes") return fail("A note in Notes is not brought across. Ask in its room instead.");
    // Round thirty-eight: nor is a workspace file; it belongs to the workspace, and the person can open it themselves.
    if (stop.kind === "files") return fail("A workspace file is not brought across. Ask in its room instead.");
    // Round forty-two: a tab or note the person put in another Room stays there; the one way is to ask in its Room.
    if (stop.kind === "panes") return fail("What you put in another room is not brought across. Ask in its room instead.");
    // Round forty-seven: nor is a terminal session a run used in another Room.
    if (stop.kind === "terminal") return fail("A terminal session is not brought across. Ask in its room instead.");
    // Round fifty-three: nor is an item another app keeps; it belongs to that app.
    if (stop.kind === "stores") return fail("An item in another app is not brought across. Ask in its room instead.");
    // Round sixty-one: nor is a key of a bot's working memory written in another Room.
    if (stop.kind === "botmem") return fail("A bot's memory is not brought across. Ask in its room instead.");
    const ctx = this.bringContext(run, room);
    say("bringing");
    try {
      const r = await this.memory.bringAcross(stop.itemId, ctx, { author: "person", chatId: run.conversationId }, edit);
      const into = room.name ? `into ${room.name}` : "into this room";
      if (r.status === "saved" || r.status === "duplicate") say("brought", r.status === "duplicate" ? "Already in this room." : r.item?.brought?.edited ? `Your edited note is now ${into.replace(/^into/, "in")}.` : `Copied ${into}.`);
      else say("failed", r.reason ?? "It was not brought across.");
      if (this.state.memory.open) await this.loadMemory();
      return r;
    } catch (e) {
      return fail(errMessage(e));
    }
  }

  /** The memory context a press on a run's stop works in: the chat's, in the run's workspace and Room. */
  private bringContext(run: Run, room: RoomTag): MemoryContext {
    const rc = (run.context ?? {}) as { workspace?: string; org?: string };
    const chat = this.state.convs.find((c) => c.id === run.conversationId);
    return { ...this.memoryContext(chat), ...(rc.workspace ? { workspace: rc.workspace } : {}), ...(rc.org ? { org: rc.org } : {}), chatId: run.conversationId, ...roomFields(room) };
  }

  /**
   * Customs (labs), round nineteen: the person's press of "Bring it into this room" on a stop for one note. Opens the
   * customs note: that note's text (and detail) for the person to read and edit before anything crosses. Nothing is copied
   * until they press "Bring this into <room>" (`bringNote`). The note is read for the person's eyes only (`peekAcross`):
   * it is UI state, never part of a run, a prompt or a step. Reached only from the chip; no action, tool or run calls it.
   */
  async openBring(runId: string, stepId: string): Promise<boolean> {
    const run = this.state.runs[runId] ?? (await this.store.getRun(runId).catch(() => undefined));
    const stop = cleanStop(run?.steps.find((s) => s.id === stepId)?.customs);
    const room = roomOfContext(run?.context);
    if (!run || !stop || !room || stop.kind === "results" || stop.kind === "notes" || stop.kind === "files" || stop.kind === "panes" || stop.kind === "terminal" || stop.kind === "stores" || stop.kind === "botmem" || stop.room === room.id || isHallway(room.id)) return false;
    const r = await this.memory.peekAcross(stop.itemId, this.bringContext(run, room), { author: "person", chatId: run.conversationId }).catch((e) => ({ status: "refused" as const, reason: errMessage(e) }));
    if (r.status !== "ok") {
      this.set({ customs: { ...this.state.customs, [stepId]: { state: "failed", text: r.reason } } });
      return false;
    }
    const { [stepId]: _old, ...customs } = this.state.customs ?? {};
    this.set({
      customs,
      customsCrossing: this.state.customsCrossing?.stepId === stepId ? undefined : this.state.customsCrossing,
      customsBring: { runId, stepId, ...(stop.roomName ? { roomName: stop.roomName } : {}), ...(room.name ? { hereName: room.name } : {}), text: r.text, ...(r.detail !== undefined ? { detail: r.detail } : {}), state: "editing" },
    });
    return true;
  }

  /** The person edits the customs note before it crosses: it is theirs, so any text goes (bounded by what a note holds). */
  editBring(patch: { text?: string; detail?: string }) {
    const x = this.state.customsBring;
    if (!x || x.state === "bringing") return;
    this.set({ customsBring: { ...x, ...(patch.text !== undefined ? { text: patch.text.slice(0, MAX_TEXT) } : {}), ...(patch.detail !== undefined && x.detail !== undefined ? { detail: patch.detail.slice(0, MAX_DETAIL) } : {}) } });
  }

  /**
   * The person's press on the customs note: brings across exactly what it holds now, as a copy in the run's Room
   * (`bringAcross` with their edit; unchanged, the whole note as before). Closes the note once it is across.
   */
  async bringNote(): Promise<SaveResult | undefined> {
    const x = this.state.customsBring;
    if (!x || x.state === "bringing") return undefined;
    this.set({ customsBring: { ...x, state: "bringing" } });
    const r = await this.bringAcross(x.runId, x.stepId, { text: x.text, ...(x.detail !== undefined ? { detail: x.detail } : {}) });
    const now = this.state.customsBring;
    if (now?.stepId === x.stepId) this.set({ customsBring: r.status === "saved" || r.status === "duplicate" ? undefined : { ...now, state: "editing" } });
    return r;
  }

  /** Close the customs note: nothing crosses. */
  closeBring() {
    if (this.state.customsBring) this.set({ customsBring: undefined });
  }

  /**
   * Customs (labs): the person's press on a stop for tool results and replies this chat got in another Room. Lets every
   * result and reply kept in that Room (named by the stop the run recorded, never by anything the model wrote) into the
   * run's Room as well; they stay in their own Room too. Refused while a run of this chat is going, so its save cannot undo
   * the press. The next run here reads them. No action or tool reaches this.
   */
  private async bringResultsAcross(run: Run, stop: CustomsStop, room: RoomTag, say: (state: "bringing" | "brought" | "failed", text?: string) => void, fail: (reason: string) => SaveResult): Promise<SaveResult> {
    if (stop.itemId !== run.conversationId) return fail("There is nothing to bring across here.");
    say("bringing");
    const r = await this.changeKept(run.conversationId, (hs) => bringKeptAcross(hs, stop.room, room, Date.now()));
    if (r === "busy") return fail("Wait until this chat's run ends, then bring them across.");
    if (typeof r === "string") return fail(r);
    const n = movedTotal(r);
    const where = room.name ? `into ${room.name}` : "into this room";
    say("brought", n === 0 ? "Already in this room." : `Brought ${movedWords(r)} ${where}. The next run here reads ${n === 1 ? "it" : "them"}.`);
    return { status: n ? "saved" : "duplicate" };
  }

  /**
   * One change to the Room tags of a chat's history and its kept branches, under the chat's compare-and-swap. Refused while
   * a run of the chat is going ("busy"), so the run's own save cannot undo the press. Keeps the chat on screen current.
   */
  private async changeKept(conversationId: string, change: (histories: ModelMessage[][]) => Moved): Promise<Moved | "busy" | string> {
    let moved: Moved = { results: 0, replies: 0 };
    let busy = false;
    try {
      const saved = await this.store.modifyConversation(conversationId, (c) => {
        if (c.lastStatus === "running" || c.lastStatus === "waiting") {
          busy = true;
          return false;
        }
        moved = change([c.history, ...(c.branches ?? []).map((b) => b.history)]);
        return movedTotal(moved) > 0 ? undefined : false;
      });
      if (busy) return "busy";
      if (!saved) return "This chat is no longer kept.";
      if (movedTotal(moved) > 0 && this.state.conv?.id === conversationId) this.set({ conv: this.withListFields(saved) });
    } catch (e) {
      return errMessage(e);
    }
    return moved;
  }

  /** The stop on a step, with its run and Room, when it is one for tool results and replies of that run's own chat. */
  private async keptStop(runId: string, stepId: string): Promise<{ run: Run; stop: CustomsStop; room: RoomTag } | undefined> {
    const run = this.state.runs[runId] ?? (await this.store.getRun(runId).catch(() => undefined));
    const stop = cleanStop(run?.steps.find((s) => s.id === stepId)?.customs);
    const room = roomOfContext(run?.context);
    if (!run || !stop || !room || stop.kind !== "results" || stop.itemId !== run.conversationId) return undefined;
    return { run, stop, room };
  }

  /**
   * Customs (labs), round thirteen: is anything this stop names let into the run's Room right now, in the chat on screen?
   * Lets the chip offer "Send it back" after a reload, when the press that brought them is no longer in memory.
   */
  customsAdmitted(runId: string, stepId: string): boolean {
    const run = this.state.runs[runId];
    const stop = cleanStop(run?.steps.find((s) => s.id === stepId)?.customs);
    const room = roomOfContext(run?.context);
    const conv = this.state.conv;
    if (!run || !stop || !room || stop.kind !== "results" || stop.itemId !== run.conversationId || conv?.id !== run.conversationId) return false;
    return admittedFrom(conv.history ?? [], stop.room, room.id);
  }

  /**
   * Customs (labs), round thirteen: the person's press of "Send it back to Client Birch". Walls again, in the run's Room,
   * every result and reply of that stop's Room that was let in; they stay in their own Room. It only narrows what a run
   * here reads. Undo (`undoSendBack`) takes exactly this press back. Refused while a run of the chat is going. No action,
   * tool or run reaches this.
   */
  async sendBack(runId: string, stepId: string): Promise<SaveResult> {
    // A stop on one note: send the copy the person brought back to its own Room (`sendNoteBack`).
    const note = await this.noteStop(runId, stepId);
    if (note) return await this.sendNoteBack(note, stepId);
    const say = (state: "bringing" | "brought" | "sent" | "failed", text?: string, back?: number) => this.set({ customs: { ...this.state.customs, [stepId]: { state, ...(text ? { text } : {}), ...(back ? { back } : {}) } } });
    const k = await this.keptStop(runId, stepId);
    const prior = this.state.customs?.[stepId];
    const keep = (reason: string): SaveResult => {
      // The things stay let in: the chip keeps "Send it back" and says why it did not happen.
      this.set({ customs: { ...this.state.customs, [stepId]: { state: "brought", text: reason } } });
      return { status: "refused", code: "invalid", reason };
    };
    if (!k) return keep("There is nothing to send back here.");
    const at = Math.max(Date.now(), (prior?.back ?? 0) + 1);
    const r = await this.changeKept(k.run.conversationId, (hs) => sendBack(hs, k.stop.room, k.room.id, at));
    if (r === "busy") return keep("Wait until this chat's run ends, then send them back.");
    if (typeof r === "string") return keep(r);
    const n = movedTotal(r);
    const to = k.stop.roomName ?? "their own room";
    if (n === 0) {
      say("sent", `Nothing here was brought from ${to}.`);
      return { status: "duplicate" };
    }
    say("sent", `Sent ${movedWords(r)} back to ${to}. Runs here no longer read ${n === 1 ? "it" : "them"}.`, at);
    return { status: "saved" };
  }

  /** Undo of "Send it back" (the person's press): lets in again exactly what that press walled, and nothing more. */
  async undoSendBack(runId: string, stepId: string): Promise<SaveResult> {
    const st = this.state.customs?.[stepId];
    if (st?.state === "sent" && st.undo) return await this.undoNoteBack(runId, stepId, st.undo);
    const say = (state: "brought" | "sent", text: string, back?: number) => this.set({ customs: { ...this.state.customs, [stepId]: { state, text, ...(back ? { back } : {}) } } });
    const k = await this.keptStop(runId, stepId);
    if (!k || st?.state !== "sent" || !st.back) return { status: "refused", code: "invalid", reason: "There is nothing to undo." };
    const back = st.back;
    const r = await this.changeKept(k.run.conversationId, (hs) => undoSendBack(hs, k.stop.room, k.room.id, back));
    if (r === "busy") {
      say("sent", "Wait until this chat's run ends, then undo.", back);
      return { status: "refused", code: "invalid", reason: "busy" };
    }
    if (typeof r === "string") {
      say("sent", r, back);
      return { status: "refused", code: "invalid", reason: r };
    }
    const n = movedTotal(r);
    say("brought", n ? `Undone. The next run here reads ${n === 1 ? "it" : "them"} again.` : "Already in this room.");
    return { status: n ? "saved" : "duplicate" };
  }

  /** The stop on a step, with its run and Room, when it is one for a single memory note kept in another Room. */
  private async noteStop(runId: string, stepId: string): Promise<{ run: Run; stop: CustomsStop; room: RoomTag } | undefined> {
    const run = this.state.runs[runId] ?? (await this.store.getRun(runId).catch(() => undefined));
    const stop = cleanStop(run?.steps.find((s) => s.id === stepId)?.customs);
    const room = roomOfContext(run?.context);
    if (!run || !stop || !room || stop.kind !== undefined || stop.room === room.id || isHallway(room.id)) return undefined;
    return { run, stop, room };
  }

  /**
   * Customs (labs): is the note this stop names brought into the run's Room right now? Lets the chip offer "Send it back"
   * after a reload, when the press that brought it is no longer in memory. Only reads; sets the chip's state when it is.
   */
  async customsBroughtNote(runId: string, stepId: string): Promise<boolean> {
    if (this.state.customs?.[stepId]) return false;
    const k = await this.noteStop(runId, stepId);
    if (!k) return false;
    const copy = await this.memory.broughtCopy(k.stop.itemId, this.bringContext(k.run, k.room)).catch(() => undefined);
    if (!copy || this.state.customs?.[stepId]) return false;
    this.set({ customs: { ...this.state.customs, [stepId]: { state: "brought", text: "Already in this room." } } });
    return true;
  }

  /**
   * Customs (labs): the person's press of "Send it back to Client Birch" on a stop for one note they brought across. The
   * copy leaves the run's Room (`MemoryEngine.sendBack`), so no run here reads it again; the original stays in its own
   * Room. It only narrows what a run here reads. Undo (`undoSendBack`) puts exactly that copy back. No action, tool or run
   * reaches this.
   */
  private async sendNoteBack(k: { run: Run; stop: CustomsStop; room: RoomTag }, stepId: string): Promise<SaveResult> {
    const to = k.stop.roomName ?? "its own room";
    const keep = (reason: string): SaveResult => {
      // The copy stays: the chip keeps "Send it back" and says why it did not happen.
      this.set({ customs: { ...this.state.customs, [stepId]: { state: "brought", text: reason } } });
      return { status: "refused", code: "invalid", reason };
    };
    const ctx = this.bringContext(k.run, k.room);
    try {
      const copy = await this.memory.broughtCopy(k.stop.itemId, ctx);
      if (!copy) {
        this.set({ customs: { ...this.state.customs, [stepId]: { state: "sent", text: `Nothing here was brought from ${to}.` } } });
        return { status: "duplicate" };
      }
      const r = await this.memory.sendBack(copy.id, ctx, { author: "person", chatId: k.run.conversationId });
      if (r.status !== "saved" || !r.undo) return keep(r.reason ?? "It was not sent back.");
      this.set({ customs: { ...this.state.customs, [stepId]: { state: "sent", text: `Sent the note back to ${to}. Runs here no longer read it.`, undo: r.undo } } });
      if (this.state.memory.open) await this.loadMemory();
      return r;
    } catch (e) {
      return keep(errMessage(e));
    }
  }

  /** Undo of "Send it back" on a note (the person's press): the copy comes back into the run's Room as it was. */
  private async undoNoteBack(runId: string, stepId: string, undo: string): Promise<SaveResult> {
    const k = await this.noteStop(runId, stepId);
    const sent = (text: string): SaveResult => {
      this.set({ customs: { ...this.state.customs, [stepId]: { state: "sent", text, undo } } });
      return { status: "refused", code: "invalid", reason: text };
    };
    if (!k) return sent("There is nothing to undo here.");
    const ok = await this.memory.undo(undo, this.bringContext(k.run, k.room)).catch(() => false);
    if (!ok) {
      this.set({ customs: { ...this.state.customs, [stepId]: { state: "sent", text: "This can no longer be undone." } } });
      return { status: "refused", code: "invalid", reason: "This can no longer be undone." };
    }
    this.set({ customs: { ...this.state.customs, [stepId]: { state: "brought", text: "Undone. The next run here reads it again." } } });
    if (this.state.memory.open) await this.loadMemory();
    return { status: "saved" };
  }

  /**
   * Customs (labs), round seventy-one: does a paste into the message box carry words the wall keeps in another Room? It
   * compares the paste with the memory notes and with this chat's turns, on this device, and asks Mini's shell about text
   * the person selected in panes (round seventy-three), and answers with the Room's name and counts only (core/customs-paste.ts). Nothing while the lab is off or the window has no Room; it reads only, and the
   * model never sees the paste or the answer.
   */
  async customsPaste(paste: string): Promise<PasteCrossing | undefined> {
    if (!this.state.customsLab) return undefined;
    const here = this.customsRoom();
    if (!here.room) return undefined;
    const probe = new PasteProbe(paste);
    if (probe.words.length < PASTE_MIN_WORDS) return undefined;
    const [notes, pane] = await Promise.all([
      this.memory.pasteMatches(paste, { ...this.memoryContext(), ...here }).catch((): PasteMatches => ({ here: 0, hits: [] })),
      this.paneAnswer(paste),
    ]);
    const turns = matchSources(probe, turnSources(this.state.conv?.history ?? [], here.room), "turn");
    return pasteCrossingWithPanes([notes, turns], here.room, pane);
  }

  /**
   * Round seventy-three: Mini's shell remembers what the person selected in panes and in which Room (`room.paste`), so a
   * paste from a page or note the Agent never read is known too. Only the Room comes back, never the words; an older SDK
   * or shell, or any failure, says nothing.
   */
  private async paneAnswer(paste: string): Promise<PaneAnswer> {
    const ask = (this.mini.ui as { pasteRoom?: (text: string) => Promise<PaneAnswer> } | undefined)?.pasteRoom;
    if (typeof ask !== "function") return {};
    try { return (await ask.call(this.mini.ui, paste)) ?? {}; } catch { return {}; }
  }

  /**
   * Customs (labs): the Memory sheet's "Send it back to Client Birch" on a note the person brought into the window's Room.
   * The same as the chip's press (`MemoryEngine.sendBack`): the copy leaves this Room and the original stays in its own;
   * the sheet's Undo puts it back. Only for the Room the window is in now.
   */
  async sendBackMemory(id: string): Promise<boolean> {
    const room = this.sheetRoom();
    const ctx: MemoryContext = { ...this.memoryContext(), ...roomFields(room) };
    try {
      const r: SaveResult = room ? await this.memory.sendBack(id, ctx, { author: "person", chatId: ctx.chatId }) : { status: "refused", code: "invalid", reason: "This window is not in a room." };
      const ok = r.status === "saved";
      const to = (ok && r.item?.brought?.fromName) || "its own room";
      await this.loadMemory();
      this.set({ memory: { ...this.state.memory, error: ok ? undefined : r.reason ?? "It was not sent back.", notice: ok ? `Sent back to ${to}. Runs in this room no longer read it.` : undefined, undo: ok && r.undo ? { id: r.undo, text: r.item?.text ?? "" } : undefined } });
      return ok;
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: errMessage(e) } });
      return false;
    }
  }

  // ---------------------------------------------------------------- Stain (labs): the wash and Vouch

  /**
   * What the person already trusts, for the run a step belongs to: their own words (the message that started the lead run,
   * only when they typed it here: not a mail's or a task's chat, not a worker's run), the addresses they allowed a send to
   * before in this chat (`sentRecipients`) and, kept on this device, in other chats of this workspace, and in a team
   * workspace their own address and the workspace's members as their portal lists them (ui/stainKnown.ts), and any marked
   * address of a waiting stained step the host said is their own (`askHostOwn`). People is no source: it
   * answers only what the person asks for (`people.lookup.v1`), so contacts stay empty.
   */
  stainKnown(runId: string): KnownRecipients {
    const runs = this.state.runs;
    const root = runs[rootRunId(runId, runs)];
    if (!root) return {};
    const conv = this.state.conv?.id === root.conversationId ? this.state.conv : undefined;
    const personal = !!conv && !conv.mailOf && !conv.workOf && root.origin === "ui" && !root.parentRunId;
    const chat = Object.values(runs).filter((r): r is Run => !!r && (r.conversationId === root.conversationId || r.rootConversationId === root.conversationId));
    const sent = sentRecipients(chat);
    const here = this.mini.context?.workspace;
    const ws = (root.context as { workspace?: string } | undefined)?.workspace ?? here;
    const kept = stainSentIn(this.stainSentList(), ws).map((e) => e.address).filter((a) => !sent.includes(a));
    // People are read for the workspace this view is in; a run of another workspace gets none of them.
    const people = ws === here ? this.stainPeopleNow() : undefined;
    // The host's answers on the person's own addresses, for this run (asked below, memory only).
    const confirmed = this.state.stainOwn?.[root.id] ?? [];
    const own = [...(people?.own ?? []), ...confirmed.filter((a) => !people?.own.includes(a))];
    // Text pasted, dropped or handed into the composer before this run started is not their own words (`noteHandedIn`).
    const pasted = this.stainHandedIn.filter((p) => p.at <= root.startedAt && Date.now() - p.at < WASH_KEEP_MS).map((p) => p.text);
    const known: KnownRecipients = {
      ...(personal && root.prompt ? { typed: root.prompt, ...(pasted.length ? { pasted } : {}) } : {}),
      sent,
      ...(kept.length ? { sentBefore: kept } : {}),
      ...(own.length ? { own } : {}),
      ...(people?.members.length ? { members: people.members, ...(this.state.workspaceName ? { membersOf: this.state.workspaceName } : {}) } : {}),
    };
    this.askHostOwn(runId, root.id, known);
    return known;
  }

  /** The values already asked about with `actions.invoke/own`, by request and value: each is asked once. */
  private stainOwnAsked = new Set<string>();

  /** Stain (labs): text that came into the composer without being typed, oldest first, in memory only (`noteHandedIn`). */
  private stainHandedIn: { text: string; at: number }[] = [];

  /**
   * Stain (labs, moonshots.html#stain: "a paste from anywhere else is unplaceable"): note text that came into the person's
   * message without being typed: a paste or a drop into the composer, or another view's hand-off that fills it. `stainKnown`
   * then never washes a value found there as their own words. Kept in memory only, for a day, at most MAX_PASTED pieces of
   * MAX_PREFILL characters each. It only ever makes fewer values washable. Nothing is kept with the lab off.
   */
  noteHandedIn(text: string): void {
    if (!stainOn(this.mini.settings) || this.disposed) return;
    const t = String(text ?? "").slice(0, MAX_PREFILL);
    if (!t.trim()) return;
    const now = Date.now();
    this.stainHandedIn = [...this.stainHandedIn.filter((p) => now - p.at < WASH_KEEP_MS && p.text !== t), { text: t, at: now }].slice(-MAX_PASTED);
  }

  /** Takes the controller's flavour source off the copy helper (`setStainClipSource`). */
  private stainClipOff?: () => void;
  /** Whether the person took the workspace folder back from the Agent (`ui/accessTaken.ts`), and the way to stop hearing it. */
  private readonly folder: FolderWatch;
  private folderOff?: () => void;
  private folderMovedOff?: () => void;

  /** True while the person has taken the workspace folder back: the views ask the host nothing for it. */
  folderTaken(): boolean {
    return this.folder.taken();
  }

  /** Hear when the folder is taken back or put back, or (`moved`) the workspace in view changes. Returns a way to stop listening. */
  watchFolder(fn: (word: FolderWord) => void): () => void {
    return this.folder.watch(fn);
  }

  /** Open the Agent's own page in the Library, where the person can put the folder back. It only opens the page. */
  openFolderLibrary(): void {
    try { this.mini.ui.openView(libraryTarget()); } catch { /* not hosted */ }
  }
  /** A paste's values still being written to the kept list; a send waits for it, so its run reads them. */
  private stainClipWrite?: Promise<unknown>;

  /**
   * Stain (labs, round seventy-seven): the private clipboard flavour for text copied out of the Agent: the values the open
   * chat's stain marks in it (read as a new run in that chat would start its table: the page text in its history, the
   * values read back from Mini's apps and those pasted with the flavour), with their sites, never the text around them.
   * Undefined at once with the lab off, so the copy is exactly as before.
   */
  private stainClipFor(text: string): Promise<string | undefined> | undefined {
    if (!stainOn(this.mini.settings) || this.disposed) return undefined;
    const history = this.state.conv?.history;
    if (!history?.length || !String(text ?? "").trim()) return undefined;
    const ws = this.mini.context?.workspace ?? "";
    const now = Date.now();
    return (async () => {
      const carried = cleanCarried(await this.platform.store.get<unknown>(STAIN_CARRY_KEY).catch(() => undefined), now);
      return clipFlavour(clipValues(chatStainTable(history, carried, ws), text));
    })();
  }

  /**
   * Stain (labs, round seventy-seven): a paste into the composer carried the private clipboard flavour. The values it names
   * that the pasted words hold are kept as gone into the Clipboard for this workspace (./stain-carry.ts), so the run this
   * message starts, and later runs of the chat, mark them again with their sites. Only marks more; nothing with the lab off.
   */
  noteClipboardStain(words: string, flavour: string): void {
    if (!stainOn(this.mini.settings) || this.disposed) return;
    const items = readClipFlavour(flavour, words);
    if (!items.length) return;
    const ws = this.mini.context?.workspace ?? "";
    const now = Date.now();
    let wrote = false;
    const write = updateKv<unknown>(this.platform.store, STAIN_CARRY_KEY, (cur) => {
      const next = rememberCarried(cleanCarried(cur, now), items, CLIPBOARD_VIA, ws, now);
      wrote = next !== undefined;
      return next;
    }).then(() => {
      // Round one hundred and fifty-five: a value kept from the paste tells an open memory sheet here (and, round one
      // hundred and fifty-eight, in the Agent's other views of this origin).
      if (wrote) this.stainKept(ws);
    }, () => undefined);
    const mine = write.finally(() => {
      if (this.stainClipWrite === mine) this.stainClipWrite = undefined;
    });
    this.stainClipWrite = mine;
  }

  /**
   * Stain (labs): ask the host whether a marked address is the person's own (`actions.invoke/own`), so they can wash their
   * own address where no portal lists it (a personal workspace). Only for a step of the run that waits on the host's stained
   * request, only for an address the run's known lists don't already make washable, once per value of a step. The host
   * answers only about an address the call itself carries and never lists the person's addresses. A yes is kept for the lead
   * run, in memory only; a no or a failure keeps nothing.
   */
  private askHostOwn(runId: string, rootId: string, known: KnownRecipients): void {
    if (!stainOn(this.mini.settings) || this.disposed) return;
    for (const step of this.state.runs[runId]?.steps ?? []) {
      // A step whose marked text came from no site (a tool's output, say) went to the host without a stain, so the host has
      // nothing to answer about: asking would only be refused.
      if (!step.stain || !step.request || step.status !== "waiting" || !stainForHost(step.stain)) continue;
      const request = step.request;
      for (const item of stainItems(step.stain)) {
        const value = stainAddress(item.value);
        if (!value || washableBy(item.value, known)) continue;
        const asked = `${request}\n${value}`;
        if (this.stainOwnAsked.has(asked)) continue;
        this.stainOwnAsked.add(asked);
        void this.mini
          .cap("actions.invoke", "own", { request, value })
          .then((r) => {
            if (this.disposed || (r as { own?: unknown } | undefined)?.own !== true) return;
            const have = this.state.stainOwn?.[rootId] ?? [];
            if (!have.includes(value)) this.set({ stainOwn: { ...this.state.stainOwn, [rootId]: [...have, value] } });
          })
          .catch(() => undefined);
      }
    }
  }

  /** How long the person's own address and their workspace's members are used before they are read again. */
  private static readonly STAIN_PEOPLE_MS = 10 * 60_000;
  private stainPeopleFlight: string | undefined;

  /**
   * Stain (labs): the person's own address and their team workspace's members, for the workspace this view is in. Read from
   * their own portal the first time a stained card needs them (and again after 10 minutes or a change of workspace); until
   * the read comes back the card has less to go on and the values stay marked. Nothing with the lab off.
   */
  private stainPeopleNow() {
    if (!stainOn(this.mini.settings)) return undefined;
    const key = stainPeopleKey(this.mini.context);
    if (!key) return undefined;
    const have = this.state.stainPeople?.key === key ? this.state.stainPeople : undefined;
    if ((!have || Date.now() - have.at > Controller.STAIN_PEOPLE_MS) && this.stainPeopleFlight !== key) {
      this.stainPeopleFlight = key;
      void loadStainPeople(this.mini as Parameters<typeof loadStainPeople>[0])
        .catch(() => undefined)
        .then((p) => {
          if (this.stainPeopleFlight === key) this.stainPeopleFlight = undefined;
          if (this.disposed || stainPeopleKey(this.mini.context) !== key) return;
          this.set({ stainPeople: { key, own: p?.own ?? [], members: p?.members ?? [], at: Date.now() } });
        });
    }
    return have;
  }

  /**
   * Stain (labs): read the kept lists from the Agent's host storage, once per view (and again when the lab turns on). The
   * presses still in force come back for their own runs, unless this view already has presses for that run.
   */
  private loadStain(): Promise<void> {
    this.stainLoad ??= Promise.all([this.stainKeptStore.load(), this.stainSentStore.load()]).then(() => {
      if (this.disposed) return;
      const kept = this.stainKeptStore.list;
      this.set({ stainKept: kept, stainSent: this.stainSentStore.list, stainWashes: { ...keptRecords(kept), ...this.state.stainWashes } });
    });
    return this.stainLoad;
  }

  /** Stain (labs): settles once the kept lists were read and every change made so far was written (or failed to be). */
  async stainStored(): Promise<void> {
    await this.loadStain();
    await Promise.all([this.stainKeptStore.settled(), this.stainSentStore.settled()]);
  }

  /** Stain (labs): the addresses the person allowed a clean send to, kept on this device (read once per view). */
  stainSentList(): StainSentEntry[] {
    void this.loadStain();
    return this.stainSentStore.list;
  }

  /**
   * Stain (labs): keep the recipients of a run's sends that the person allowed, that ran and that carried nothing from a
   * web page (`sentRecipients`), on this device for the run's workspace. Nothing with the lab off.
   */
  private noteStainSent(run: Run) {
    if (!stainOn(this.mini.settings)) return;
    const ws = (run.context as { workspace?: string } | undefined)?.workspace ?? this.mini.context?.workspace;
    const sent = sentRecipients([run]);
    const now = Date.now();
    if (!rememberStainSent(this.stainSentList(), sent, ws, now)) return;
    this.stainSentStore.update((l) => rememberStainSent(l, sent, ws, now) ?? l);
    this.set({ stainSent: this.stainSentStore.list });
  }

  /**
   * Stain (labs): forget one kept address, or every kept address of this workspace. Only from the memory sheet. A wash the
   * person pressed because they had allowed a send to that address is taken back too, so the value is marked again.
   */
  forgetStainSent(address?: string): void {
    const ws = this.mini.context?.workspace;
    this.stainSentStore.update((l) => forgetStainSent(l, ws, address));
    this.set({ stainSent: this.stainSentStore.list });
    const a = address === undefined ? undefined : stainAddress(address) ?? address;
    for (const e of this.stainKeptList()) {
      if (e.workspace === ws && e.how === "wash" && e.source === "sent" && (a === undefined || e.key === a)) this.takeBackStain(e.runId, e.key, "wash");
    }
  }

  /**
   * Stain (labs, round ninety-eight): the values from web pages the agent put into Mini in this workspace (a note, a file, its
   * memory, a paste with the private clipboard flavour), one row per value and site, newest first, for the memory sheet's
   * list. Read from the Agent's own storage on this device each time. None with the lab off.
   */
  async stainWrittenList(): Promise<WrittenRow[]> {
    if (!stainOn(this.mini.settings) || this.disposed) return [];
    const now = Date.now();
    return writtenRows(cleanCarried(await this.platform.store.get<unknown>(STAIN_CARRY_KEY), now), this.mini.context?.workspace ?? "");
  }

  /**
   * Stain (labs, round ninety-eight): forget one value for its site (`row`), or every value of this workspace, from what the
   * agent put into Mini, the person's own press in the memory sheet. The same forget the shell's sheet asks of the worker
   * (core/stain-notes.ts): a later run that reads the value back from Mini no longer marks it. It only removes, in this
   * workspace only. Answers how many entries went; throws when storage fails. Round one hundred and eighty-five: a row's forget
   * is kept for an Undo when `kept` is given, which hears the id once something went; round one hundred and eighty-eight: so is
   * Forget all.
   *
   * Round one hundred and one: once something went, with the lab on, the view tells Mini's window (`stain.forgot`, carrying
   * nothing), so the Notes and Editor relays ask again and the value's marks leave the notes and files already open.
   */
  async forgetStainWritten(row?: { value: string; origin: string }, kept?: (undo: string) => void): Promise<number> {
    const ws = this.mini.context?.workspace ?? "";
    const now = Date.now();
    let forgot: number;
    if (row) {
      // Round one hundred and eighty-five: with `kept`, the forget is kept for an Undo, as "Forget this value" from a mark is
      // (round ninety-five): the Agent keeps what it removed on this device for two minutes and answers an id.
      const out = await forgetCarriedIn(this.platform.store, ws, now, row.value, row.origin, kept ? newUndoId : undefined);
      forgot = out.forgot;
      if (out.undo && kept) kept(out.undo);
    } else if (kept) {
      // Round one hundred and eighty-eight: Forget all is kept for an Undo the same way, as one record of everything it took.
      const out = await forgetAllCarriedIn(this.platform.store, ws, now, newUndoId);
      forgot = out.forgot;
      if (out.undo) kept(out.undo);
    } else forgot = await forgetAllCarriedIn(this.platform.store, ws, now);
    if (forgot > 0 && stainOn(this.mini.settings)) tellStainForgot(this.stainShellPost);
    return forgot;
  }

  /**
   * Stain (labs, round one hundred and eighty-five): undo a row's Forget (round one hundred and eighty-eight: or Forget all) in
   * the memory sheet, the person's own press on its Undo.
   * Puts back, once, the entries the forget with id `undo` removed in this workspace, with the same `restoreCarriedIn` the
   * worker's `agent.stain.carried.restore.v1` uses (round ninety-five): 0 when it is past the Agent's two minutes, undone or
   * forgotten again since, or another workspace's. Only with the lab on, since restoring only marks more. Once something came
   * back, Mini's window is told (`stain.forgot`, carrying nothing, which only makes its relays and places read again), so the
   * value's marks return in the notes and files open in this window, and the Agent's other views hear a keep, as a run's keep
   * is told. Throws when storage fails.
   */
  async restoreStainWritten(undo: string): Promise<number> {
    if (!stainOn(this.mini.settings) || this.disposed) return 0;
    const ws = this.mini.context?.workspace ?? "";
    const back = await restoreCarriedIn(this.platform.store, ws, Date.now(), undo);
    if (back > 0 && stainOn(this.mini.settings) && !this.disposed) {
      tellStainForgot(this.stainShellPost);
      this.stainKept(ws);
    }
    return back;
  }

  /**
   * Stain (labs, round one hundred and four): open a note or file a value from a web page went into, the person's own press on
   * its row in the memory sheet. It opens the app's own main view beside the chat with the params it already takes (Notes'
   * `noteId`, the Editor's or Files' `path`; ui/stainSpot.ts), so it needs no permission; nothing is written, sent or asked.
   * False with the lab off or when the shell would not open it.
   */
  openStainSpot(spot: CarriedSpot): boolean {
    if (!stainOn(this.mini.settings) || this.disposed) return false;
    try {
      this.mini.ui.openView(spotView(spot) as never);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Stain (labs, round one hundred and thirteen): whether Notes lists `note` in its Trash, asked on the person's press of an
   * Open note in the memory sheet with Notes' own read-only `notes.trash.list.v1`, through the Agent's existing
   * `actions.invoke` (as the Agent's Swap in the note already reads Notes), reading only the ids of the answer and keeping
   * nothing. Undefined with the lab off, or when Notes could not be asked or did not answer, so the Open opens as before.
   */
  async stainNoteInTrash(note: string): Promise<boolean | undefined> {
    if (!note) return undefined;
    return (await this.stainNotesInTrash([note]))?.has(note);
  }

  /**
   * Stain (labs, round one hundred and thirty-four): which of `notes` Notes lists in its Trash, asked once when the memory sheet
   * shows its list (not once per row), with the same read-only `notes.trash.list.v1` (at most 500) as a press asks, reading
   * only the ids of the answer and keeping nothing. The set holds only ids of `notes`. Undefined with the lab off, with no
   * notes, or when Notes could not be asked or did not answer, so the rows show as before.
   */
  async stainNotesInTrash(notes: readonly string[]): Promise<ReadonlySet<string> | undefined> {
    const asked = new Set(notes.filter((n) => typeof n === "string" && n !== ""));
    if (!stainOn(this.mini.settings) || this.disposed || !asked.size) return undefined;
    try {
      const r = await this.mini.invoke(NOTES_TRASH_ACTION, { limit: NOTES_TRASH_PAGE });
      const list = r?.status === "ok" && isPlainRecord(r.output) && Array.isArray(r.output.notes) ? r.output.notes : undefined;
      if (!list || this.disposed) return undefined;
      const listed = new Set<string>();
      for (const n of list) if (isPlainRecord(n) && typeof n.id === "string" && asked.has(n.id)) listed.add(n.id);
      return listed;
    } catch {
      return undefined;
    }
  }

  /** Stain (labs, round one hundred and fifty-five): who hears that a run here kept a value or a place (the memory sheet). */
  private readonly stainKeptTaps = new Set<() => void>();

  /**
   * Stain (labs, round one hundred and fifty-five): hear that a run of this view (or a paste into its composer) kept a new
   * value from a web page, or a new note or file for one, in this workspace's list in the Agent's own storage, once the write
   * went through. Only in this view's process; nothing is asked, sent or stored for it. Returns the unsubscribe.
   */
  onStainKept(fn: () => void): () => void {
    this.stainKeptTaps.add(fn);
    return () => { this.stainKeptTaps.delete(fn); };
  }

  /**
   * Stain (labs, round one hundred and fifty-eight): a run of this view (or a paste into its composer) kept a value that
   * changed storage for `workspace`. With the lab on, tell the Agent's other views of this origin (`{v: 1, kind:
   * "stain-kept", workspace, id}`, never the value, its site or any text), and since round one hundred and sixty-one those in
   * sandboxed frames through the host's `app.event` (`STAIN_KEPT_EVENT`), then this view's own listeners. A word heard from
   * another view goes only to this view's listeners (`stainWordHeard`, `stainKeptHeard`) and is never told on.
   */
  private stainKept(workspace: string): void {
    if (!stainOn(this.mini.settings) || this.disposed) return;
    // Round one hundred and sixty-one: a short id, remembered here, so this view does not read its own word back from the
    // host and a view hearing both copies reads once. Over the channel and through the host's `app.event`, which reaches
    // the Agent's views in sandboxed frames too.
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    this.rememberStainWord(id);
    const word = { v: 1, kind: "stain-kept", workspace, id };
    try { this.stainChannel?.postMessage(word); } catch { /* closed */ }
    try {
      void this.mini.request("POST", "/api/v1/app-events", { name: STAIN_KEPT_EVENT, data: word }).catch(() => undefined);
    } catch {
      // outside Mini
    }
    this.stainKeptHeard(workspace);
  }

  /** Stain (labs, round one hundred and sixty-one): the ids of words sent or heard lately, to their expiry. Memory only. */
  private readonly stainWordIds = new Map<string, number>();

  /** Remember a word's id; false when it was already remembered (sent here, or heard by the other route). */
  private rememberStainWord(id: string): boolean {
    const now = Date.now();
    for (const [k, until] of this.stainWordIds) if (until <= now) this.stainWordIds.delete(k);
    if (this.stainWordIds.has(id)) return false;
    while (this.stainWordIds.size >= STAIN_WORD_IDS_MAX) {
      const oldest = this.stainWordIds.keys().next().value;
      if (oldest === undefined) break;
      this.stainWordIds.delete(oldest);
    }
    this.stainWordIds.set(id, now + STAIN_WORD_ID_MS);
    return true;
  }

  /**
   * A word another view sent, over the channel or through the host (round one hundred and sixty-one): a well-formed one goes
   * only to this view's listeners (`stainKeptHeard`), once whichever route brought it first, never this view's own and
   * never told on. Nothing with the lab off or once closed.
   */
  private stainWordHeard(data: unknown): void {
    if (!stainOn(this.mini.settings) || this.disposed) return;
    const word = stainKeptWordOf(data);
    if (!word || (word.id !== undefined && !this.rememberStainWord(word.id))) return;
    this.stainKeptHeard(word.workspace);
  }

  /** A keep reached storage for `workspace`: tell the listeners, only with the lab on and for this view's own workspace. */
  private stainKeptHeard(workspace: string): void {
    if (!stainOn(this.mini.settings) || this.disposed || workspace !== (this.mini.context?.workspace ?? "")) return;
    for (const fn of [...this.stainKeptTaps]) { try { fn(); } catch { /* a closed sheet */ } }
  }

  /** Stain (labs, round one hundred and thirteen): who hears that kept files followed a rename (the memory sheet's list). */
  private readonly stainMovedTaps = new Set<() => void>();

  /** Hear that kept files followed a rename the person made in Files. Returns the unsubscribe. */
  onStainMoved(fn: () => void): () => void {
    this.stainMovedTaps.add(fn);
    return () => { this.stainMovedTaps.delete(fn); };
  }

  /**
   * Stain (labs, round one hundred and thirteen): Mini's window kept a rename the person made in Files (`command
   * labs.stain.moved`, ui/stainMovedHeard.ts): the kept files of that workspace at the old path, or inside it, follow it in
   * the Agent's own storage, as a run's own rename does (core/stain-carry.ts `moveCarriedIn`). Only paths change. Nothing
   * with the lab off. Answers how many entries changed; never rejects.
   */
  async noteStainMoved(move: StainMoved): Promise<number> {
    return (await this.followStainMoved(move)) ?? 0;
  }

  /** Round one hundred and twenty-five: the renames this view follows, one at a time in the order heard. */
  private stainFollowing: Promise<unknown> = Promise.resolve();

  /**
   * Follow a rename the window told, after any it told before (a catch-up sends several at once, and a chain must move in
   * order). Answers how many entries changed, or undefined when it was not followed (the lab off, the view closed, storage
   * that failed); never rejects.
   */
  followStainMoved(move: StainMoved): Promise<number | undefined> {
    const run = this.stainFollowing.then(() => this.moveStainKept(move)).catch(() => undefined);
    this.stainFollowing = run;
    return run;
  }

  private async moveStainKept(move: StainMoved): Promise<number | undefined> {
    if (!stainOn(this.mini.settings) || this.disposed) return undefined;
    let changed = 0;
    try {
      changed = await moveCarriedIn(this.platform.store, move.workspace, move.from, move.to, Date.now());
    } catch {
      return undefined;
    }
    if (changed > 0 && !this.disposed) for (const fn of [...this.stainMovedTaps]) { try { fn(); } catch { /* a closed sheet */ } }
    return changed;
  }

  /**
   * Follow Mini's window's word of a rename the person made in Files (`labs.stain.moved`) and, since round one hundred and
   * twenty-five, answer it: `{followed}`, so the window marks it told only once a view with a chat controller followed it
   * (ui/stainMovedHeard.ts `answerStainMoved`). A host without `handle` (a test's stub) is only listened to. Returns the
   * unsubscribe.
   */
  watchStainMoved(): () => void {
    const m = this.mini as { handle?: unknown };
    if (typeof m.handle === "function") {
      return answerStainMoved(this.mini, async (move) => (await this.followStainMoved(move)) !== undefined);
    }
    return watchStainMoved(this.mini, (move) => { void this.followStainMoved(move); });
  }

  /**
   * Stain (labs, round one hundred and ninety-four): hear Mini's window's word that a Forget or its Undo went through in What
   * Stain kept (`command labs.stain.forgot`, ui/stainShellForgot.ts), so the open memory sheet reads its list again at once,
   * as after a run's keep (`stainKeptHeard`: only with the lab on, not once closed, and in this view's own workspace). Never
   * told on to the Agent's other views: Mini's window tells each of its Agent frames itself. Returns the unsubscribe.
   */
  watchStainShellForgot(): () => void {
    return watchStainShellForgot(this.mini, () => { this.stainKeptHeard(this.mini.context?.workspace ?? ""); });
  }

  /**
   * Stain (labs): the presses kept on this device (ui/stainKept.ts), read once per view (`loadStain`); the ones still in
   * force come back for their own runs, unless this session already has presses for that run.
   */
  stainKeptList(): StainKeptEntry[] {
    void this.loadStain();
    return this.stainKeptStore.list;
  }

  /** The run's presses still in force (a sub-agent's are its lead run's). Nothing with the lab off. */
  stainRecord(runId: string): WashRecord | undefined {
    if (!stainOn(this.mini.settings)) return undefined;
    this.stainKeptList();
    return liveWashes(this.state.stainWashes?.[rootRunId(runId, this.state.runs)], Date.now());
  }

  /** The stained value `key` of a step, read from the step the run recorded, never from anything the model wrote since. */
  private stainItem(runId: string, stepId: string, key: string) {
    if (!stainOn(this.mini.settings)) return undefined;
    const step = this.state.runs[runId]?.steps.find((s) => s.id === stepId);
    return step?.stain ? stainItems(step.stain).find((i) => washKey(i.value) === key) : undefined;
  }

  /** Keep a run's presses as `rec` has them (replacing what was kept for the run), written through to storage. */
  private keepRunPresses(run: { runId: string; conversationId: string; workspace: string }, rec: WashRecord) {
    const now = Date.now();
    this.stainKeptStore.update((l) => keepRunStain(l, run, rec, now));
  }

  /** Record the run's presses, and keep them on this device with the run's chat and workspace (a day each, ui/stainKept.ts). */
  private keepStain(runId: string, rec: WashRecord) {
    const root = rootRunId(runId, this.state.runs);
    const run = this.state.runs[root];
    const conversationId = run?.rootConversationId ?? run?.conversationId;
    const workspace = (run?.context as { workspace?: string } | undefined)?.workspace ?? this.mini.context?.workspace;
    if (conversationId && workspace) this.keepRunPresses({ runId: root, conversationId, workspace }, rec);
    this.set({ stainWashes: { ...this.state.stainWashes, [root]: rec }, stainKept: this.stainKeptStore.list });
  }

  /**
   * Stain (labs): take back one kept press, from the memory sheet: a wash for its run, a vouch for its one step. The value
   * is marked again. Taking back only ever marks more, so it is allowed at any time.
   */
  takeBackStain(runId: string, key: string, how: WashEntry["how"], stepId?: string): boolean {
    if (!stainOn(this.mini.settings)) return false;
    const kept = this.stainKeptList();
    const rec = this.state.stainWashes?.[runId];
    const entry = kept.find((e) => e.runId === runId && e.key === key && e.how === how && (how === "wash" || e.stepId === stepId));
    if (!entry && !rec?.entries.some((e) => e.key === key && e.how === how)) return false;
    const next = takeBackWash(rec, key, how, stepId);
    // Storage forgets exactly this press (as `takeBackWash` does), whichever view kept it, and nothing else of the run.
    if (entry) this.stainKeptStore.update((l) => l.filter((e) => e.runId !== runId || takeBackWash({ entries: [e] }, key, how, stepId).entries.length > 0));
    this.set({ stainWashes: { ...this.state.stainWashes, [runId]: next }, stainKept: this.stainKeptStore.list });
    this.tellHostStain(runId);
    return true;
  }

  /** Stain (labs): take back every kept press of this workspace. Only from the memory sheet. */
  takeBackAllStain(): void {
    const ws = this.mini.context?.workspace;
    for (const e of this.stainKeptList().filter((x) => x.workspace === ws)) this.takeBackStain(e.runId, e.key, e.how, e.stepId);
  }

  /**
   * Stain (labs): the person's press of Wash on a stained value they already trust. Only from the card (StainValues); the
   * value must still be washable (`washValue` checks again). The call, its stain and the host's card stay as they are.
   */
  washStain(runId: string, stepId: string, key: string): boolean {
    const item = this.stainItem(runId, stepId, key);
    const rec = item ? washValue(this.stainRecord(runId), item, this.stainKnown(runId), Date.now()) : undefined;
    if (!rec) return false;
    this.keepStain(runId, rec);
    this.tellHostStain(runId);
    return true;
  }

  /**
   * Stain (labs): the person's press of "I wrote this" or "I checked this" on a value: this one step only. `picked` is the
   * text they ticked or dragged across in the value's page text on the card; it must be exactly the value, and the value
   * must still have its page text (`vouchPicked`), or nothing is kept.
   */
  vouchStain(runId: string, stepId: string, key: string, said: VouchSaid, picked: string): boolean {
    const item = this.stainItem(runId, stepId, key);
    const rec = item && vouchPicked(item, picked) ? vouchValue(this.stainRecord(runId), item, stepId, said, Date.now()) : undefined;
    if (!rec) return false;
    this.keepStain(runId, rec);
    this.tellHostStain(runId);
    return true;
  }

  /**
   * Stain (labs): the clean addresses the card offers in place of the marked address `key` of a waiting step (Swap for…),
   * nearest first (`swapChoices`). Nothing for a step that isn't waiting on the host, a value that is washable or not an
   * address, a value already swapped on this request, or with the lab off.
   */
  stainSwapChoices(runId: string, stepId: string, key: string): string[] {
    const item = this.stainItem(runId, stepId, key);
    return item && this.stainSwapTarget(runId, stepId, key) ? swapChoices(item.value, this.stainKnown(runId)) : [];
  }

  /**
   * The waiting request and marked address that a swap of the value `key` would ask the host about, or undefined: the step
   * waits on the host, the value is an address, and it was not swapped on this request already.
   */
  private stainSwapTarget(runId: string, stepId: string, key: string): { request: string; from: string } | undefined {
    const item = this.stainItem(runId, stepId, key);
    const step = this.state.runs[runId]?.steps.find((s) => s.id === stepId);
    if (!item || !step?.request || step.status !== "waiting") return undefined;
    // The host swaps only on a request it holds a stain for. A stain whose origins are not sites (a tool's text, say) asks the
    // ordinary way (stainForHost is undefined), so the host would answer "not_stained": the card offers no drop then.
    if (!step.stain || !stainForHost(step.stain)) return undefined;
    const from = stainAddress(item.value);
    if (!from || this.stainSwapsOf(step.request).some((s) => s.from === from)) return undefined;
    return { request: step.request, from };
  }

  /**
   * Stain (labs), wash by drop: the person's clean addresses the card's shelf offers to pick up and drop on a marked address
   * of this waiting step (`washShelf`). Empty unless at least one marked address on the step can take a drop (it is not
   * washable and not swapped yet, see `stainCanDrop`), or with the lab off.
   */
  stainShelf(runId: string, stepId: string): ShelfAddress[] {
    const step = this.state.runs[runId]?.steps.find((s) => s.id === stepId);
    if (!step?.stain || !stainOn(this.mini.settings)) return [];
    if (!stainItems(step.stain).some((i) => { const k = washKey(i.value); return !!k && this.stainCanDrop(runId, stepId, k); })) return [];
    return washShelf(this.stainKnown(runId));
  }

  /** Stain (labs): whether a marked value of a waiting step can take a drop: an address that is not washable and not swapped yet. */
  stainCanDrop(runId: string, stepId: string, key: string): boolean {
    const item = this.stainItem(runId, stepId, key);
    return !!item && !washableBy(item.value, this.stainKnown(runId)) && !!this.stainSwapTarget(runId, stepId, key);
  }

  /** Stain (labs): the swaps the host made on a request, as the person picked them on this card (memory only). */
  stainSwapsOf(request: string): { from: string; to: string }[] {
    return this.state.stainSwapped?.[request] ?? [];
  }

  /**
   * Stain (labs, moonshots.html#stain "One value, three places"): where else the run (its lead run and sub-agents) put the
   * marked value `key` of a step: a note or another of Mini's apps it wrote it into, another send that waits on it
   * (`stainCopies`). Words for the card only. Nothing with the lab off. The card lists `MAX_COPIES` of them, or up to
   * `MAX_COPIES_ALL` once the person pressed "Show them" (`showAllStainCopies`); every press on a copy reads this list, so
   * a place is reachable exactly when the card lists it.
   */
  stainCopiesOf(runId: string, stepId: string, key: string): StainCopies {
    const item = this.stainItem(runId, stepId, key);
    if (!item) return { copies: [], more: 0 };
    const runs = this.state.runs;
    const root = rootRunId(runId, runs);
    const tree = Object.values(runs).filter((r): r is Run => !!r && rootRunId(r.id, runs) === root);
    const all = this.state.stainCopiesAll?.[`${runId}\n${stepId}\n${key}`] === true;
    return all ? stainCopies(item.value, tree, stepId, MAX_COPIES_ALL) : stainCopies(item.value, tree, stepId);
  }

  /**
   * Stain (labs): the person's press of "Show them" (`all`) or "Show fewer" under a value's copies: the card lists up to
   * `MAX_COPIES_ALL` places, or `MAX_COPIES` again. It only changes what the card lists (memory only); a press on a copy
   * still reaches only the places listed, and nothing is asked, allowed or sent. Nothing with the lab off.
   */
  showAllStainCopies(runId: string, stepId: string, key: string, all: boolean): void {
    if (!stainOn(this.mini.settings)) return;
    const at = `${runId}\n${stepId}\n${key}`;
    const { [at]: _was, ...rest } = this.state.stainCopiesAll ?? {};
    this.set({ stainCopiesAll: all ? { ...rest, [at]: true } : rest });
  }

  /**
   * Stain (labs): the address the person swapped the marked address `key` of a waiting step for, when the same swap can be
   * asked for on another waiting send of the run that carries it (`there`): that send waits on the host's stained request,
   * its copy takes a drop (not washable, not swapped yet) and the address is one its card would offer (Swap for… or the
   * shelf). Undefined otherwise.
   */
  stainSwapThere(runId: string, stepId: string, key: string, there: { runId: string; stepId: string }): string | undefined {
    if (!stainOn(this.mini.settings)) return undefined;
    const item = this.stainItem(runId, stepId, key);
    const step = this.state.runs[runId]?.steps.find((s) => s.id === stepId);
    const from = item ? stainAddress(item.value) : undefined;
    if (!from || !step?.request || step.status !== "waiting") return undefined;
    const to = this.stainSwapsOf(step.request).find((s) => s.from === from)?.to;
    if (!to) return undefined;
    const copy = this.stainCopiesOf(runId, stepId, key).copies.find((c) => c.how === "waiting" && c.runId === there.runId && c.stepId === there.stepId);
    if (!copy || !this.stainCanDrop(copy.runId, copy.stepId, key)) return undefined;
    const offered = this.stainSwapChoices(copy.runId, copy.stepId, key).includes(to) || this.stainShelf(copy.runId, copy.stepId).some((a) => a.address === to);
    return offered ? to : undefined;
  }

  /**
   * Stain (labs): the person's press of "Swap there too" on a copy row: ask the host for the same swap on another waiting
   * send of the run (`stainSwapThere`, checked again here), as Swap for… would on that send's own card. The host rewrites
   * that call and still asks there, Allow once or Don't allow; Undo swap on that send puts it back. Only from the card
   * (StainValues); no action, tool, command or worker path calls it. False when nothing was swapped.
   */
  async swapStainThere(runId: string, stepId: string, key: string, there: { runId: string; stepId: string }): Promise<boolean> {
    const to = this.stainSwapThere(runId, stepId, key, there);
    return to ? this.askSwap(there.runId, there.stepId, key, to) : false;
  }

  /**
   * Stain (labs): the person's pick in the Swap menu of a marked address: ask the host to put `to`, one of their clean
   * addresses, in its place in the waiting request (`actions.invoke/swap`). The host rewrites the call, its card and what an
   * Allow once binds to, and still asks; once allowed, the run calls with the request's own input (`WaitResult.input`).
   * Only from the card (StainValues); no action, tool, command or worker path calls it. `to` must be one the card offered
   * (`stainSwapChoices`, checked again here). False when nothing was swapped.
   */
  async swapStain(runId: string, stepId: string, key: string, to: string): Promise<boolean> {
    if (!stainOn(this.mini.settings) || !this.stainSwapChoices(runId, stepId, key).includes(to)) return false;
    return this.askSwap(runId, stepId, key, to);
  }

  /**
   * Stain (labs), wash by drop (moonshots.html#stain: "Pick up Ops desk from Contacts and drop it on any copy"): the person
   * dropped one of their clean addresses from the card's shelf on a marked address. The same ask as Swap for…: the host puts
   * `to` in every place the call carries the marked address, rebuilds its card and binds Allow once to the new input, and
   * still asks. Only from the card (StainValues); no action, tool, command or worker path calls it. `to` must be on the
   * shelf (`stainShelf`, checked again here) and the value must take a drop (`stainCanDrop`). False when nothing was swapped.
   */
  async dropStain(runId: string, stepId: string, key: string, to: string): Promise<boolean> {
    if (!stainOn(this.mini.settings) || !this.stainCanDrop(runId, stepId, key)) return false;
    if (!this.stainShelf(runId, stepId).some((a) => a.address === to)) return false;
    return this.askSwap(runId, stepId, key, to);
  }

  /** Swaps the host is being asked for (request and marked address), so one marked address is asked about once at a time. */
  private readonly stainSwapFlight = new Set<string>();

  /** Ask the host to swap the marked address `key` of a waiting step for `to`, one of the person's clean addresses. */
  private async askSwap(runId: string, stepId: string, key: string, to: string): Promise<boolean> {
    const target = this.stainSwapTarget(runId, stepId, key);
    if (!target) return false;
    const { request, from } = target;
    // One ask at a time for a marked address: a second press or drop while the host answers the first asks nothing.
    const flight = `${request}\n${from}`;
    if (this.stainSwapFlight.has(flight)) return false;
    this.stainSwapFlight.add(flight);
    try {
      await this.mini.cap("actions.invoke", "swap", { request, from, to });
    } catch {
      return false;
    } finally {
      this.stainSwapFlight.delete(flight);
    }
    if (this.disposed) return false;
    const have = this.stainSwapsOf(request);
    this.set({ stainSwapped: { ...this.state.stainSwapped, [request]: [...have, { from, to }] } });
    return true;
  }

  /** Undos the host is being asked for (by request), so one request is asked about once at a time. */
  private readonly stainUnswapFlight = new Set<string>();

  /**
   * Stain (labs): the person's Undo swap on a swapped address of a waiting step: ask the host to put the request back as it
   * was asked (`actions.invoke/unswap`), in one step however many swaps the card made on it. The host restores the call's
   * input, its card and what an Allow once binds to, and still asks; the card then shows the marked addresses again with
   * their Swap for… and drop offers. Only from the card (StainValues); no action, tool, command or worker path calls it.
   * False when nothing was undone (no swap on this waiting step, the lab off, or the host refused).
   */
  async unswapStain(runId: string, stepId: string): Promise<boolean> {
    if (!stainOn(this.mini.settings)) return false;
    const step = this.state.runs[runId]?.steps.find((s) => s.id === stepId);
    const request = step?.request;
    if (!request || step.status !== "waiting" || !this.stainSwapsOf(request).length) return false;
    if (this.stainUnswapFlight.has(request)) return false;
    this.stainUnswapFlight.add(request);
    try {
      await this.mini.cap("actions.invoke", "unswap", { request });
    } catch {
      return false;
    } finally {
      this.stainUnswapFlight.delete(request);
    }
    if (this.disposed) return false;
    const { [request]: _undone, ...rest } = this.state.stainSwapped ?? {};
    this.set({ stainSwapped: rest });
    return true;
  }

  /**
   * Stain (labs, moonshots.html#stain: "one wash cleans every copy"): the note a written copy `there` of the marked address
   * `key` went into, and the address the person swapped it for on this send, when "Swap in the note too" can be offered: the
   * lab is on, this step waits on the host and its address was swapped here, the copy is a note the run wrote it into with
   * one of Notes' own calls (`noteOf`), it was not swapped in that note yet, and the address is still one of the person's
   * clean ones (`washableBy`). Undefined otherwise.
   */
  stainNoteSwapTo(runId: string, stepId: string, key: string, there: { runId: string; stepId: string }): { note: string; from: string; to: string } | undefined {
    if (!stainOn(this.mini.settings)) return undefined;
    const item = this.stainItem(runId, stepId, key);
    const step = this.state.runs[runId]?.steps.find((s) => s.id === stepId);
    const from = item ? stainAddress(item.value) : undefined;
    if (!from || !step?.request || step.status !== "waiting") return undefined;
    const to = this.stainSwapsOf(step.request).find((s) => s.from === from)?.to;
    if (!to || !washableBy(to, this.stainKnown(runId))) return undefined;
    const copy = this.stainCopiesOf(runId, stepId, key).copies.find((c) => c.how === "written" && c.runId === there.runId && c.stepId === there.stepId);
    const written = copy ? this.state.runs[copy.runId]?.steps.find((s) => s.id === copy.stepId) : undefined;
    const note = written ? noteOf(written) : undefined;
    if (!note || this.stainNoteSwapOf(note, from)) return undefined;
    return { note, from, to };
  }

  /** Stain (labs): the note a step of a run wrote into with one of Notes' own calls (`noteOf`), if any. Nothing with the lab off. */
  stainNoteAt(there: { runId: string; stepId: string }): string | undefined {
    if (!stainOn(this.mini.settings)) return undefined;
    const step = this.state.runs[there.runId]?.steps.find((s) => s.id === there.stepId);
    return step && step.kind === "tool" && !step.simulated ? noteOf(step) : undefined;
  }

  /** Stain (labs): the swap the person made in a note for the page's address `from`, if any (memory only). */
  stainNoteSwapOf(note: string, from: string): { note: string; from: string; to: string; before: string; updatedAt: number; at: number } | undefined {
    return this.state.stainNoteSwaps?.[`${note}\n${from}`];
  }

  /** Notes being read or written for a swap or its undo, so one note is asked about once at a time. */
  private readonly stainNoteFlight = new Set<string>();

  /**
   * Stain (labs): the person's press of "Swap in the note too" on a written copy: put the address they swapped this send to
   * in place of the page's address in the note the run wrote it into (`stainNoteSwapTo`, checked again here). Mini reads the
   * note with Notes' own search and writes it with `notes.update.v1` guarded by the time it was read, so an edit since is
   * never written over; Notes keeps the text before in History. Only whole copies of the address change, nothing else in
   * the note. Only from the card (StainValues); no action, tool, command or worker path calls it. It sends nothing out of
   * Mini, and the host may ask before Notes is changed. The answer is the card's line.
   */
  async swapStainInNote(runId: string, stepId: string, key: string, there: { runId: string; stepId: string }): Promise<{ ok: boolean; said: string }> {
    const target = this.stainNoteSwapTo(runId, stepId, key, there);
    if (!target) return { ok: false, said: "The note was not changed." };
    const { note, from, to } = target;
    if (this.stainNoteFlight.has(note)) return { ok: false, said: "" };
    this.stainNoteFlight.add(note);
    try {
      const found = await this.mini.invoke("notes.search.v1", { query: from, limit: 50 }).catch(() => undefined);
      const hits = found?.status === "ok" && isPlainRecord(found.output) && Array.isArray(found.output.notes) ? found.output.notes : [];
      const hit = hits.find((n): n is { id: string; text: string; updatedAt: number } =>
        isPlainRecord(n) && n.id === note && typeof n.text === "string" && typeof n.updatedAt === "number");
      if (found?.status !== "ok") return { ok: false, said: "Mini couldn't read the note, so it left it as it is." };
      const swapped = hit ? swapInNote(hit.text, from, to) : { text: "", count: 0 };
      if (!hit || !swapped.count) return { ok: false, said: "The note no longer has the page's address written plainly, so it was left as it is." };
      if (this.disposed || !this.stainNoteSwapTo(runId, stepId, key, there)) return { ok: false, said: "The note was not changed." };
      const r = await this.mini.invoke("notes.update.v1", { id: note, text: swapped.text, expectedUpdatedAt: hit.updatedAt }).catch(() => undefined);
      if (r?.status === "pending") return { ok: false, said: "Mini is asking you to allow the change to the note first." };
      const after = r?.status === "ok" && isPlainRecord(r.output) && isPlainRecord(r.output.note) ? r.output.note.updatedAt : undefined;
      if (typeof after !== "number") return { ok: false, said: "The note was not changed." };
      if (this.disposed) return { ok: true, said: "" };
      const rec = { note, from, to, before: hit.text, updatedAt: after, at: Date.now() };
      this.set({ stainNoteSwaps: { ...this.state.stainNoteSwaps, [`${note}\n${from}`]: rec } });
      return { ok: true, said: `Swapped for ${to} in the note too. Mini still asks you to allow this send.` };
    } finally {
      this.stainNoteFlight.delete(note);
    }
  }

  /**
   * Stain (labs): the person's Undo on a note they swapped from the card, within 10 seconds: put the note's text back as it
   * was before the swap, page's address and all, only while the note is exactly as the swap left it (`expectedUpdatedAt`).
   * After that, or once anyone edited the note, it is left as it is; Notes keeps the earlier version in History. Only from
   * the card (StainValues). Nothing with the lab off.
   */
  async undoStainInNote(note: string, from: string): Promise<{ ok: boolean; said: string }> {
    const rec = this.stainNoteSwapOf(note, from);
    if (!stainOn(this.mini.settings) || !rec || Date.now() - rec.at >= NOTE_UNDO_MS) return { ok: false, said: "" };
    if (this.stainNoteFlight.has(note)) return { ok: false, said: "" };
    this.stainNoteFlight.add(note);
    try {
      const r = await this.mini.invoke("notes.update.v1", { id: note, text: rec.before, expectedUpdatedAt: rec.updatedAt }).catch(() => undefined);
      if (r?.status === "pending") return { ok: false, said: "Mini is asking you to allow the change to the note first." };
      if (r?.status !== "ok") return { ok: false, said: "The note was changed since, so it was left as it is. Its earlier version is in History in Notes." };
      if (this.disposed) return { ok: true, said: "" };
      const { [`${note}\n${from}`]: _undone, ...rest } = this.state.stainNoteSwaps ?? {};
      this.set({ stainNoteSwaps: rest });
      return { ok: true, said: "The page's address is back in the note, and still marked." };
    } finally {
      this.stainNoteFlight.delete(note);
    }
  }

  /**
   * Stain (labs, round seventy): the workspace file a written copy `there` of the marked address `key` went into, and the
   * address the person swapped it for on this send, when "Swap in the file too" can be offered: as for a note
   * (`stainNoteSwapTo`), but the copy is a file the run wrote with the Editor's own `editor.write.v1` (`fileOf`) or, since
   * round seventy-one, with the Files app's own `files.write.v1` or `files.create.v1` (`filesFileOf`), not swapped in that
   * file yet. Undefined otherwise, and with the lab off.
   */
  stainFileSwapTo(runId: string, stepId: string, key: string, there: { runId: string; stepId: string }): { path: string; from: string; to: string } | undefined {
    if (!stainOn(this.mini.settings)) return undefined;
    const item = this.stainItem(runId, stepId, key);
    const step = this.state.runs[runId]?.steps.find((s) => s.id === stepId);
    const from = item ? stainAddress(item.value) : undefined;
    if (!from || !step?.request || step.status !== "waiting") return undefined;
    const to = this.stainSwapsOf(step.request).find((s) => s.from === from)?.to;
    if (!to || !washableBy(to, this.stainKnown(runId))) return undefined;
    const copy = this.stainCopiesOf(runId, stepId, key).copies.find((c) => c.how === "written" && c.runId === there.runId && c.stepId === there.stepId);
    const path = copy ? this.stainFileCopyAt(copy)?.path : undefined;
    if (!path || this.stainFileSwapOf(path, from)) return undefined;
    return { path, from, to };
  }

  /** The workspace file a step of a run wrote and the app whose own calls wrote it (`fileCopyOf`), if any. */
  private stainFileCopyAt(there: { runId: string; stepId: string }): { app: "editor" | "files"; path: string } | undefined {
    const step = this.state.runs[there.runId]?.steps.find((s) => s.id === there.stepId);
    return step && step.kind === "tool" && !step.simulated ? fileCopyOf(step) : undefined;
  }

  /**
   * Stain (labs): the workspace file a step of a run wrote with the Editor's `editor.write.v1` (`fileOf`) or Files'
   * `files.write.v1` / `files.create.v1` (`filesFileOf`), if any. Nothing with the lab off.
   */
  stainFileAt(there: { runId: string; stepId: string }): string | undefined {
    if (!stainOn(this.mini.settings)) return undefined;
    return this.stainFileCopyAt(there)?.path;
  }

  /** Stain (labs): the swap the person made in a workspace file for the page's address `from`, if any (memory only). */
  stainFileSwapOf(path: string, from: string): StainFileSwap | undefined {
    return this.state.stainFileSwaps?.[`${path}\n${from}`];
  }

  /** Files being read or written for a swap or its undo, so one file is asked about once at a time. */
  private readonly stainFileFlight = new Set<string>();

  /**
   * Read a workspace file for a swap with the app that wrote it: the Editor's `editor.read.v1` (its text and SHA-256, the
   * guard `editor.write.v1` checks), or Files' `files.read.v1` (its text from the preview and its revision, the guard
   * `files.write.v1` checks; `filesReadText`). The text, plain and up to 1 MB, and the guard; or the card's line.
   */
  private async stainFileRead(app: "editor" | "files", path: string): Promise<{ text: string; guard: string } | { said: string }> {
    const unread = { said: "Mini couldn't read the file, or it is over 1 MB, so it left it as it is." };
    const large = { said: "The file is over 1 MB, so Mini left it as it is." };
    const binary = { said: "The file is not plain text, so Mini left it as it is." };
    const read = await this.mini.invoke(app === "files" ? "files.read.v1" : "editor.read.v1", { path, maxBytes: FILE_SWAP_MAX_BYTES }).catch(() => undefined);
    const out = read?.status === "ok" && isPlainRecord(read.output) ? read.output : undefined;
    if (!out && read?.status === "pending") return { said: "Mini is asking you to allow reading the file first." };
    if (app === "files") {
      const got = filesReadText(out);
      if ("text" in got) return { text: got.text, guard: got.revision };
      // Only a Files that answers the revision checks `expectedRevision` against it.
      if (got.why === "unchecked") return { said: "This Files app can't check the file before writing, so Mini left it as it is." };
      return got.why === "large" ? large : got.why === "binary" ? binary : unread;
    }
    const size = typeof out?.size === "number" ? out.size : undefined;
    if (!out || typeof out.content !== "string") return unread;
    const text = out.content;
    if ((size ?? 0) > FILE_SWAP_MAX_BYTES || new TextEncoder().encode(text).length > FILE_SWAP_MAX_BYTES) return large;
    if (text.includes("\u0000") || text.includes("\uFFFD")) return binary;
    const readSha = sha256Hex(text);
    // Only an Editor that answers the hash checks `expectedSha256`; an older one would write without checking.
    if (out.sha256 !== readSha) return { said: "This Editor can't check the file before writing, so Mini left it as it is." };
    return { text, guard: readSha };
  }

  /**
   * Write a workspace file for a swap or its undo with the app that wrote it, guarded by `guard`: the Editor's
   * `editor.write.v1` with `expectedSha256`, or Files' `files.write.v1` with `expectedRevision` and `checkpoint: false`
   * (the swap has its own Undo, and keeps nothing). Either refuses with `conflict` and writes nothing once the file is not
   * exactly what the guard names. The guard of what was written (the SHA-256 of `content`, or the revision Files answers),
   * or how it ended.
   */
  private async stainFileWrite(app: "editor" | "files", path: string, content: string, guard: string): Promise<{ written: string | undefined } | { status: "pending" | "conflict" | "failed" }> {
    let conflict = false;
    const input = app === "files" ? { path, content, expectedRevision: guard, checkpoint: false } : { path, content, expectedSha256: guard };
    const r = await this.mini.invoke(app === "files" ? "files.write.v1" : "editor.write.v1", input).catch((e: unknown) => {
      conflict = errorCodeOf(e) === "conflict";
      return undefined;
    });
    if (r?.status === "pending") return { status: "pending" };
    if (r?.status !== "ok") return { status: conflict || errorCodeOf(r) === "conflict" ? "conflict" : "failed" };
    if (app === "editor") return { written: sha256Hex(content) };
    const revision = isPlainRecord(r.output) ? r.output.revision : undefined;
    return { written: isFilesRevision(revision) ? revision : undefined };
  }

  /**
   * Stain (labs, round seventy): the person's press of "Swap in the file too" on a written copy: put the address they
   * swapped this send to in place of the page's address in the workspace file the run wrote it into with the Editor
   * (`stainFileSwapTo`, checked again here). Mini reads the file with `editor.read.v1` and writes it with `editor.write.v1`
   * guarded by the SHA-256 of what it read (`expectedSha256`), so an edit since is never written over. Only whole copies
   * of the address change (`swapInNote`), only in plain text up to 1 MB, and only with an Editor that answers the hash
   * (an older one, which would not check, is left alone). Round seventy-one: a file the run wrote with Files' own calls
   * is read with `files.read.v1` and written with `files.write.v1` guarded by the revision it read (`expectedRevision`),
   * with no checkpoint. Only from the card (StainValues); no action, tool, command or worker path calls it. It sends
   * nothing out of Mini, and the host may ask before the file is changed. The answer is the card's line.
   */
  async swapStainInFile(runId: string, stepId: string, key: string, there: { runId: string; stepId: string }): Promise<{ ok: boolean; said: string }> {
    const target = this.stainFileSwapTo(runId, stepId, key, there);
    const app = this.stainFileCopyAt(there)?.app;
    if (!target || !app) return { ok: false, said: "The file was not changed." };
    const { path, from, to } = target;
    if (this.stainFileFlight.has(path)) return { ok: false, said: "" };
    this.stainFileFlight.add(path);
    try {
      const read = await this.stainFileRead(app, path);
      if ("said" in read) return { ok: false, said: read.said };
      const swapped = swapInNote(read.text, from, to);
      if (!swapped.count) return { ok: false, said: "The file no longer has the page's address written plainly, so it was left as it is." };
      if (this.disposed || !this.stainFileSwapTo(runId, stepId, key, there)) return { ok: false, said: "The file was not changed." };
      const w = await this.stainFileWrite(app, path, swapped.text, read.guard);
      if ("status" in w) {
        if (w.status === "pending") return { ok: false, said: "Mini is asking you to allow the change to the file first." };
        return { ok: false, said: w.status === "conflict" ? "The file changed since Mini read it, so it was left as it is." : "The file was not changed." };
      }
      if (this.disposed) return { ok: true, said: "" };
      const guard = app === "files" ? (w.written ? { app, writtenRevision: w.written } : { app }) : { writtenSha256: w.written ?? sha256Hex(swapped.text) };
      const rec: StainFileSwap = { path, from, to, before: read.text, ...guard, at: Date.now() };
      this.set({ stainFileSwaps: { ...this.state.stainFileSwaps, [`${path}\n${from}`]: rec } });
      return { ok: true, said: `Swapped for ${to} in the file too. Mini still asks you to allow this send.` };
    } finally {
      this.stainFileFlight.delete(path);
    }
  }

  /**
   * Stain (labs, round seventy): the person's Undo on a file they swapped from the card, within 10 seconds: write the
   * file's text back as it was before the swap, page's address and all, guarded by the SHA-256 of what the swap wrote (for
   * a Files file, round seventy-one: by the revision Files answered for that write), so only while the file is exactly as
   * the swap left it. After that, or once anyone edited the file, it is left as it is. Only from the card (StainValues).
   * Nothing with the lab off.
   */
  async undoStainInFile(path: string, from: string): Promise<{ ok: boolean; said: string }> {
    const rec = this.stainFileSwapOf(path, from);
    if (!stainOn(this.mini.settings) || !rec || Date.now() - rec.at >= NOTE_UNDO_MS) return { ok: false, said: "" };
    const app = rec.app === "files" ? "files" : "editor";
    const guard = app === "files" ? rec.writtenRevision : rec.writtenSha256;
    // A Files write that answered no revision leaves nothing to check the file against: it is left as it is.
    if (!guard) return { ok: false, said: "This Files app can't check the file before writing, so Mini left it as it is." };
    if (this.stainFileFlight.has(path)) return { ok: false, said: "" };
    this.stainFileFlight.add(path);
    try {
      const w = await this.stainFileWrite(app, path, rec.before, guard);
      if ("status" in w && w.status === "pending") return { ok: false, said: "Mini is asking you to allow the change to the file first." };
      if ("status" in w) return { ok: false, said: "The file was changed since, so it was left as it is." };
      if (this.disposed) return { ok: true, said: "" };
      const { [`${path}\n${from}`]: _undone, ...rest } = this.state.stainFileSwaps ?? {};
      this.set({ stainFileSwaps: rest });
      return { ok: true, said: "The page's address is back in the file, and still marked." };
    } finally {
      this.stainFileFlight.delete(path);
    }
  }

  /**
   * Stain (labs, moonshots.html#stain: "one wash cleans every copy"): the places one press of "Swap in every place" would
   * reach for the marked address `key` of a waiting step whose address the person already swapped here: each other waiting
   * send of the run that offers "Swap there too" (`stainSwapThere`), each note that offers "Swap in the note too"
   * (`stainNoteSwapTo`) and each Editor file that offers "Swap in the file too" (`stainFileSwapTo`), all with the same
   * clean address. Only the places the card lists (`stainCopiesOf`): one it only counts is never reached. Only when there
   * are two places or more (one place has its own button already). Undefined otherwise, and with the lab off.
   */
  stainEverywhere(runId: string, stepId: string, key: string): { to: string; sends: { runId: string; stepId: string }[]; notes: { runId: string; stepId: string; note: string }[]; files: { runId: string; stepId: string; path: string }[] } | undefined {
    if (!stainOn(this.mini.settings)) return undefined;
    const sends: { runId: string; stepId: string }[] = [];
    const notes: { runId: string; stepId: string; note: string }[] = [];
    const files: { runId: string; stepId: string; path: string }[] = [];
    let to: string | undefined;
    for (const cp of this.stainCopiesOf(runId, stepId, key).copies) {
      const there = { runId: cp.runId, stepId: cp.stepId };
      const send = cp.how === "waiting" ? this.stainSwapThere(runId, stepId, key, there) : undefined;
      const note = cp.how === "written" ? this.stainNoteSwapTo(runId, stepId, key, there) : undefined;
      const file = cp.how === "written" && !note ? this.stainFileSwapTo(runId, stepId, key, there) : undefined;
      const addr = send ?? note?.to ?? file?.to;
      if (!addr || (to && addr !== to)) continue;
      to = addr;
      if (send) sends.push(there);
      else if (note) notes.push({ ...there, note: note.note });
      else if (file) files.push({ ...there, path: file.path });
    }
    return to && sends.length + notes.length + files.length >= 2 ? { to, sends, notes, files } : undefined;
  }

  /** Stain (labs): the person's last "Swap in every place" for the page's address `from` on a request, if any (memory only). */
  stainSweepOf(request: string, from: string) {
    return this.state.stainSweeps?.[`${request}\n${from}`];
  }

  /** Sweeps being asked for or undone (by request and address), so one is asked about once at a time. */
  private readonly stainSweepFlight = new Set<string>();

  /**
   * Stain (labs): the person's one press of "Swap in every place" on a value's copies: the same asks as each row's own
   * button, one after another, with the address they already swapped this send to (`stainEverywhere`, checked again here):
   * the host rewrites each other waiting send and still asks there, Allow once or Don't allow; each note is read and written
   * with Notes' own guarded calls, never over an edit. Only from the card (StainValues); no action, tool, command or worker
   * path calls it. It allows nothing and sends nothing out of Mini. The answer is the card's line, which also counts the
   * places of the run the card did not list, left as they are.
   */
  async swapStainEverywhere(runId: string, stepId: string, key: string): Promise<{ ok: boolean; said: string }> {
    const plan = this.stainEverywhere(runId, stepId, key);
    // The places of the run the card does not list: a press never reaches them, and the card's line says so.
    const notListed = this.stainCopiesOf(runId, stepId, key).more;
    const step = this.state.runs[runId]?.steps.find((s) => s.id === stepId);
    const from = stainAddress(this.stainItem(runId, stepId, key)?.value ?? "");
    if (!plan || !from || !step?.request) return { ok: false, said: "Nothing was swapped. Nothing changed." };
    const request = step.request;
    const flight = `${request}\n${from}`;
    if (this.stainSweepFlight.has(flight)) return { ok: false, said: "" };
    this.stainSweepFlight.add(flight);
    const sends: { runId: string; stepId: string; request: string }[] = [];
    const notes: string[] = [];
    const files: string[] = [];
    const why: string[] = [];
    try {
      for (const there of plan.sends) {
        // Checked again for each: an earlier swap or an answer in between may have changed what that send offers.
        const ok = this.stainSwapThere(runId, stepId, key, there) === plan.to && (await this.askSwap(there.runId, there.stepId, key, plan.to));
        const req = this.state.runs[there.runId]?.steps.find((s) => s.id === there.stepId)?.request;
        if (ok && req) sends.push({ ...there, request: req });
        if (this.disposed) return { ok: false, said: "" };
      }
      for (const there of plan.notes) {
        const r = await this.swapStainInNote(runId, stepId, key, there);
        if (r.ok) notes.push(there.note);
        else if (r.said && !why.includes(r.said)) why.push(r.said);
        if (this.disposed) return { ok: false, said: "" };
      }
      for (const there of plan.files) {
        const r = await this.swapStainInFile(runId, stepId, key, there);
        if (r.ok) files.push(there.path);
        else if (r.said && !why.includes(r.said)) why.push(r.said);
        if (this.disposed) return { ok: false, said: "" };
      }
    } finally {
      this.stainSweepFlight.delete(flight);
    }
    const done = sends.length + notes.length + files.length;
    const all = plan.sends.length + plan.notes.length + plan.files.length;
    if (!done) return { ok: false, said: ["It was not swapped in any other place. Nothing changed.", ...why].join(" ") };
    const rec = { from, to: plan.to, at: Date.now(), here: { runId, stepId, request }, sends, notes, files };
    this.set({ stainSweeps: { ...this.state.stainSweeps, [flight]: rec } });
    return { ok: true, said: [sweepSaid(plan.to, sends.length, notes.length, all - done, notListed, files.length), ...why].join(" ") };
  }

  /**
   * Stain (labs): the person's Undo everywhere, within 10 seconds of "Swap in every place": the page's address goes back in
   * every place that press swapped and on this send too, each the way its own Undo would: a note only while it is exactly as
   * the swap left it, a send only while it waits with this one swap on it (a send with other swaps of the person's own is
   * left as it is). Every send still asks. Only from the card (StainValues). Nothing with the lab off.
   */
  async undoStainEverywhere(runId: string, stepId: string, key: string): Promise<{ ok: boolean; said: string }> {
    if (!stainOn(this.mini.settings)) return { ok: false, said: "" };
    const request = this.state.runs[runId]?.steps.find((s) => s.id === stepId)?.request;
    const from = stainAddress(this.stainItem(runId, stepId, key)?.value ?? "");
    const rec = request && from ? this.stainSweepOf(request, from) : undefined;
    if (!rec || !from || Date.now() - rec.at >= NOTE_UNDO_MS) return { ok: false, said: "" };
    const flight = `${rec.here.request}\n${from}`;
    if (this.stainSweepFlight.has(flight)) return { ok: false, said: "" };
    this.stainSweepFlight.add(flight);
    let back = 0;
    const why: string[] = [];
    const places = [...rec.sends, rec.here];
    try {
      for (const n of rec.notes) {
        const r = await this.undoStainInNote(n, from);
        if (r.ok) back++;
        else if (r.said && !why.includes(r.said)) why.push(r.said);
      }
      for (const f of rec.files ?? []) {
        const r = await this.undoStainInFile(f, from);
        if (r.ok) back++;
        else if (r.said && !why.includes(r.said)) why.push(r.said);
      }
      for (const s of places) {
        const step = this.state.runs[s.runId]?.steps.find((x) => x.id === s.stepId);
        const swaps = this.stainSwapsOf(s.request);
        const only = swaps.length > 0 && swaps.every((x) => x.from === from && x.to === rec.to);
        if (step?.request === s.request && step.status === "waiting" && only && (await this.unswapStain(s.runId, s.stepId))) back++;
      }
    } finally {
      this.stainSweepFlight.delete(flight);
    }
    if (this.disposed) return { ok: back > 0, said: "" };
    const { [flight]: _undone, ...rest } = this.state.stainSweeps ?? {};
    this.set({ stainSweeps: rest });
    const all = rec.notes.length + (rec.files?.length ?? 0) + places.length;
    const said = back === all
      ? "The page's address is back in every place, and still marked."
      : back
        ? `The page's address is back in ${back} of ${all} places, and still marked there. The others were left as they are.`
        : "Nothing was put back. The places were changed since, so they were left as they are.";
    return { ok: back > 0, said: [said, ...why].join(" ") };
  }

  /**
   * Stain (labs): tell the host, for each waiting stained step of the run, how many of its marked values the person washed
   * and vouched for, so its card says so and, once they allow a vouched send once, the ledger keeps "Vouched by you" for a
   * day. A wash covers the whole run, so every waiting step is told. Words and a record only: the host still asks.
   */
  private tellHostStain(runId: string): void {
    if (!stainOn(this.mini.settings)) return;
    const rec = this.stainRecord(runId);
    for (const step of this.state.runs[runId]?.steps ?? []) {
      // Only a request the host was told is stained has a card to put these words on (see `askHostOwn`).
      if (!step.stain || !step.request || step.status !== "waiting" || !stainForHost(step.stain)) continue;
      const washed = washedForHost(step.stain, rec) ?? null;
      const vouched = vouchedForHost(step.stain, rec, step.id) ?? null;
      void this.mini.cap("actions.invoke", "vouched", { request: step.request, washed, vouched }).catch(() => undefined);
    }
  }

  /** Stain (labs): Undo a wash (for the run) or a vouch (for its step): the value is marked again. */
  unwashStain(runId: string, stepId: string, key: string): boolean {
    if (!stainOn(this.mini.settings) || !this.stainRecord(runId)) return false;
    this.keepStain(runId, unwashValue(this.stainRecord(runId), key, stepId));
    this.tellHostStain(runId);
    return true;
  }

  /**
   * Customs (labs), the crossing: the person's press of "Ask in Client Birch instead" on a stop. Opens a customs note for
   * the Room the stop named, prefilled with only the person's own question (`crossingQuestion`: the message that started
   * this run, never the other Room's note, this run's reply or what its tools read). Opens nothing else and starts nothing.
   * Reached only from the chip (CustomsStopRow); no action, tool, command or worker path calls it.
   */
  async openCrossing(runId: string, stepId: string): Promise<boolean> {
    const run = this.state.runs[runId] ?? (await this.store.getRun(runId).catch(() => undefined));
    const stop = cleanStop(run?.steps.find((s) => s.id === stepId)?.customs);
    const here = roomOfContext(run?.context);
    if (!run || !stop || !here || stop.room === here.id) return false;
    this.set({ customsBring: this.state.customsBring?.stepId === stepId ? undefined : this.state.customsBring, customsCrossing: { runId, stepId, room: stop.room, ...(stop.roomName ? { roomName: stop.roomName } : {}), text: crossingQuestion(run), state: "editing" } });
    return true;
  }

  /** The person edits the customs note: it is theirs, so any text goes (bounded); an edit after a copy starts over. */
  editCrossing(text: string) {
    const x = this.state.customsCrossing;
    if (!x || x.state === "asking") return;
    this.set({ customsCrossing: { runId: x.runId, stepId: x.stepId, room: x.room, ...(x.roomName ? { roomName: x.roomName } : {}), text: text.slice(0, MAX_CUSTOMS_NOTE), state: "editing", ...(x.noAsk ? { noAsk: true } : {}) } });
  }

  /**
   * Whether Mini can take this note across (`room.ask`): the shell tells this window its Room (so the Customs lab is on),
   * the SDK carries the ask, and Mini has not already refused this note. Otherwise the note offers copying only.
   */
  canAskAcross(x = this.state.customsCrossing): boolean {
    if (!x || x.noAsk) return false;
    try {
      return !!roomFromShell((this.mini as { room?: unknown }).room) && typeof (this.mini.ui as { askInRoom?: unknown } | undefined)?.askInRoom === "function";
    } catch {
      return false; // an older SDK, or outside the shell
    }
  }

  /** Update the note that was open when a press began, unless it was closed or replaced meanwhile. */
  private patchCrossing(stepId: string, patch: Partial<NonNullable<UiState["customsCrossing"]>>) {
    const now = this.state.customsCrossing;
    if (now?.stepId !== stepId) return;
    const { error: _e, declined: _d, ...rest } = now;
    this.set({ customsCrossing: { ...rest, ...patch } });
  }

  /**
   * The person's press on the customs note: the one way across. The Agent cannot switch the window's Room or start a run
   * there itself; it asks Mini (`room.ask`), which shows its own card naming the Room and the question. Only the person's
   * press on that card moves the window to that Room and puts the question in the Agent's composer there, unsent. When
   * Mini cannot (the lab is off, an older shell, a refusal or a failure), the note falls back to copying. Nothing else goes
   * with it, no run starts here, and the answer never comes back by itself.
   */
  async crossOver(): Promise<boolean> {
    const x = this.state.customsCrossing;
    if (!x || x.state === "asking") return false;
    if (!this.canAskAcross(x)) return this.copyCrossing();
    const note = cleanCustomsNote(x.text);
    if (!note) {
      this.patchCrossing(x.stepId, { state: "failed", error: "Write the question to ask there first." });
      return false;
    }
    this.patchCrossing(x.stepId, { state: "asking" });
    const r = await this.mini.ui.askInRoom(x.room, note).catch(() => ({ ok: false as const, reason: "refused" as const }));
    if (r.ok) this.patchCrossing(x.stepId, { state: "asked", text: note });
    else if (r.reason === "declined") this.patchCrossing(x.stepId, { state: "editing", declined: true });
    else if (r.reason === "busy") this.patchCrossing(x.stepId, { state: "failed", error: "Mini is already asking about another room. Answer that first." });
    else this.patchCrossing(x.stepId, { state: "editing", noAsk: true, error: crossingRefusedText(x) });
    return r.ok;
  }

  /** Copy the customs note for the person to paste in the other Room: the fallback, and the only way while Mini cannot ask. */
  async copyCrossing(): Promise<boolean> {
    const x = this.state.customsCrossing;
    if (!x || x.state === "asking") return false;
    const note = cleanCustomsNote(x.text);
    if (!note) {
      this.patchCrossing(x.stepId, { state: "failed", error: "Write the question to ask there first." });
      return false;
    }
    const ok = await copyText(note).catch(() => false);
    if (ok) this.patchCrossing(x.stepId, { state: "copied" });
    else this.patchCrossing(x.stepId, { state: "failed", error: "Could not copy. Select the text and copy it yourself." });
    return ok;
  }

  /**
   * Customs (labs), round fifty-nine: the hub's "Start fresh in Birch, no note". The person's press asks Mini (`room.ask`
   * with `fresh`) to open an empty new chat in the other Room: nothing crosses, not even their question. Mini shows its own
   * card, and only their press there moves the window. Offered only where Mini can ask; there is nothing to copy.
   */
  async startFresh(): Promise<boolean> {
    const x = this.state.customsCrossing;
    if (!x || x.state === "asking" || !this.canAskAcross(x)) return false;
    this.patchCrossing(x.stepId, { state: "asking", fresh: true });
    const r = await this.mini.ui.askInRoom(x.room, "", { fresh: true }).catch(() => ({ ok: false as const, reason: "refused" as const }));
    if (r.ok) this.patchCrossing(x.stepId, { state: "started" });
    else if (r.reason === "declined") this.patchCrossing(x.stepId, { state: "editing", declined: true, fresh: undefined });
    else if (r.reason === "busy") this.patchCrossing(x.stepId, { state: "failed", error: "Mini is already asking about another room. Answer that first.", fresh: undefined });
    else this.patchCrossing(x.stepId, { state: "editing", noAsk: true, error: crossingRefusedText(x), fresh: undefined });
    return r.ok;
  }

  /** Close the customs note; nothing crossed unless the person already copied it or Mini took it across. */
  closeCrossing() {
    if (this.state.customsCrossing) this.set({ customsCrossing: undefined });
  }

  /** The line the customs note shows once it crossed (the Room named, and that the answer stays there). */
  crossingDone(): string | undefined {
    const x = this.state.customsCrossing;
    return x?.state === "copied" ? crossingDoneText(x) : x?.state === "asked" ? crossingAskedText(x) : undefined;
  }

  async undoMemory() {
    const u = this.state.memory.undo;
    if (!u) return;
    try {
      const done = u.back ? (await this.memory.putBack(u.back, this.memoryContext())) > 0 : await this.memory.undo(u.id ?? "", this.memoryContext());
      await this.loadMemory();
      this.set({ memory: { ...this.state.memory, undo: undefined, error: undefined, notice: done ? undefined : "This was changed again since, so it was left as it is." } });
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: errMessage(e) } });
    }
  }

  /** Everything the sheet shows, as text to keep (Markdown or JSON). */
  exportMemory(format: "markdown" | "json", scope?: ScopeKind): Promise<string> {
    return this.memory.export(this.memoryContext(), { format, scope });
  }

  /** "Don't remember" for one chat: nothing in it is recalled or saved. */
  async setMemoryOff(id: string, off: boolean) {
    await this.patchConv(id, { memoryOff: off });
  }

  // ---- Labs: Live board (core/liveboard/, ui/boardModel.ts, ui/BoardStrip.tsx) ----

  /** The run options for a person's board choice, or none: the lab is off, or nothing was chosen (the setting decides). */
  private boardOptions(choice: BoardChoice | undefined) {
    if (!hasChoice(choice)) return undefined;
    return liveBoardOptions(readSettings(this.mini.settings), {
      asks: true,
      ...(choice.draw ? { draw: true } : {}),
      ...(choice.draw !== undefined && !choice.chat ? { canvas: choice.draw } : {}),
      ...(choice.board ? { board: choice.board } : {}),
      ...(choice.continueFrom ? { continueFrom: choice.continueFrom } : {}),
    });
  }

  /**
   * The Chat | Canvas switch. The chat keeps the side, for every run it starts from now on; a new chat gets it with its first
   * message. A running task is told at its next step, and otherwise the next message starts the drawing.
   */
  async setCanvas(on: boolean): Promise<void> {
    const run = stripRun(this.state), chat = this.state.conv?.id, live = !!run && runLive(run);
    this.setBoardChoice({ draw: live || (chat && !on) ? undefined : on });
    if (chat) await this.patchConv(chat, { canvas: on });
    if (run && live) await this.askBoard(run.id, on ? "draw" : "close");
    else if (on && run) this.openBoard(run.id);
  }

  /** The switch and the board picker: kept for the next message in this chat, then cleared. */
  setBoardChoice(patch: BoardChoice) {
    const next: BoardChoice = { ...choiceOf(this.state), ...patch };
    if (next.draw === undefined) delete next.draw;
    if (!next.board?.ws) delete next.board;
    const chat = this.state.conv?.id;
    this.set({ boardChoice: hasChoice(next) ? { ...next, ...(chat ? { chat } : {}) } : undefined });
  }

  /** Draw a task that is going (`draw`), or stop drawing it (`close`): taken at its next step. */
  async askBoard(runId: string, cmd: "draw" | "close"): Promise<boolean> {
    const run = this.state.runs[runId] ?? (await this.loadRun(runId));
    if (!run || !runLive(run)) { this.note(cmd === "draw" ? "That task has ended, so it cannot start a board." : "That task has ended; its board is no longer drawn."); return false; }
    const board = cmd === "draw" ? choiceOf(this.state)?.board : undefined;
    try {
      await requestBoard(this.platform.store, runId, { cmd, at: Date.now(), ...(board ? { board } : {}) });
    } catch (e) {
      this.note(`${cmd === "draw" ? "The board could not be started" : "The board could not be closed"}: ${errMessage(e)}`);
      return false;
    }
    // Asking to draw again lets the pane open once more for this task.
    if (cmd === "draw") this.boardShown.delete(runId);
    return true;
  }

  /** "Continue from this board": a follow-up task that reads the earlier one's frame as it stands and links back to it. */
  async continueFromBoard(runId: string, text = ""): Promise<boolean> {
    const run = this.state.runs[runId] ?? (await this.loadRun(runId));
    if (!run || !boardStatus(run)?.frame) { this.note("That task left nothing on a board to continue from."); return false; }
    if (this.state.conv?.id !== run.conversationId) await this.open(run.conversationId);
    const why = this.turnBlocked(run.conversationId);
    if (why) { this.set({ error: why }); return false; }
    const board = boardStatus(run)?.board;
    if (this.state.conv && this.state.conv.canvas !== true) await this.patchConv(run.conversationId, { canvas: true });
    return (await this.send(text.trim() || CONTINUE_TEXT, { literal: true, attachments: [], how: "queue", board: { continueFrom: runId, draw: true, ...(board ? { board } : {}) } })) === true;
  }

  /** The tasks whose board pane this view already opened: once each, so closing the pane does not bring it back. */
  private readonly boardShown = new Set<string>();

  /**
   * Open the task's board in a pane beside the chat. `auto`: the view's own opening when a board starts, done once for
   * each task. Returns false when nothing was opened (already opened once, no board, or Canvas is not there); the shell
   * decides whether the pane really opens and does not answer, so true means it was asked. Only the view's own opening asks
   * for the light (`arrive`, CONTRACT § 5; an older shell ignores it): nobody pressed for that pane, so it says it came.
   */
  openBoard(runId: string, auto = false): boolean {
    const b = boardStatus(this.state.runs[runId]);
    if (!b || (auto && (!b.on || b.closed || !b.frame || this.boardShown.has(runId)))) return false;
    if (auto) this.boardShown.add(runId);
    // Canvas answering "unavailable" also means its pane is closed, which opening it mends (spec 10.2); only a Canvas
    // that offers no actions at all is taken as not installed.
    const absent = this.state.actions.length > 0 && !this.state.actions.some((a) => a.appId === CANVAS_APP);
    if (absent) {
      if (!auto) this.note("The board cannot be opened: Canvas is not installed.");
      return false;
    }
    try {
      this.mini.ui.openView({ ...boardPane(b.link, b.board), ...(auto ? { arrive: "glow" } : {}) } as never);
      return true;
    } catch {
      if (!auto) this.note("The board can only be opened inside Mini.");
      return false; // outside the shell
    }
  }

  /**
   * Stop the open chat's run. Messages still waiting behind it come back to the composer (their text joined, their
   * attachments as chips) unless it already has text on its way; a bot's stay queued, since its journal holds them.
   */
  stop() {
    if (this.state.conv) this.userStopped.add(this.state.conv.id);
    const giveBack = !this.state.conv?.bot && !this.state.prefill;
    const returned = this.session.stop(giveBack ? { returnQueued: true } : {});
    if (!returned.length) return;
    const text = returned.map((q) => q.text.trim()).filter(Boolean).join("\n\n");
    const back = returned.flatMap((q) => q.attachments ?? []).filter((a) => !this.state.attachments.includes(a));
    this.set({
      ...(text ? { prefill: { text, n: (this.state.prefill?.n ?? 0) + 1 } } : {}),
      ...(back.length ? { attachments: [...this.state.attachments, ...back] } : {}),
    });
  }

  /**
   * The open chat's run when another view owns it and this view has no session running there (`foreignLiveRun`). A run
   * this view runs itself, under any of its sessions, is never foreign. Not for a bot's chat: its messages go through
   * its journal, which its run reads whichever view runs it.
   */
  foreignRun(): ForeignRun | undefined {
    if (this.state.conv?.bot) return undefined;
    const f = foreignLiveRun(this.state);
    return f && !this.sessionByRun(f.runId) ? f : undefined;
  }

  /**
   * Stop the open chat's run wherever it runs: this view's own session (`stop`), or, when another view owns it, through
   * the cross-view stop flag that view's live sync acts on (`requestStop`). A run whose owner stopped reporting is not
   * asked: nobody would act on it, and Mini marks it interrupted at its next look.
   */
  async stopOpenRun(): Promise<void> {
    if (this.state.session.running) { this.stop(); return; }
    const f = this.foreignRun();
    if (!f || f.stale) return;
    this.set({ foreignStop: f.runId });
    try {
      await this.requestStop(f.runId);
    } catch (e) {
      this.set({ foreignStop: undefined, error: `Could not ask the other view to stop the task: ${errMessage(e)}` });
      return;
    }
    this.wake();
  }

  // ---------------------------------------------------------------- v2: modes, plans and reviews

  private goalWorkspaceScope() {
    const c = this.mini.context;
    return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]);
  }

  private async recordedGoalRoute(conv: Conversation) {
    const goal = conv.goal;
    if (!goal) throw new Error("There is no goal in this chat.");
    const runs = Object.keys(goal.resumeTokens ?? {});
    const runId = runs.at(-1) ?? conv.lastRunId;
    const run = runId ? await this.store.getRun(runId) : undefined;
    const options = run?.attempts?.at(-1) ?? run;
    const associated = run?.conversationId === conv.id && (runs.includes(run.id) || run.resume?.goalState?.id === goal.id);
    if (!associated || !options?.model) throw new Error("Could not verify the model this goal used. The goal has not resumed.");
    return { model: options.model, provider: options.provider };
  }

  async previewGoalModelChange(): Promise<GoalModelReview> {
    const chatId = this.state.conv?.id, scope = this.goalWorkspaceScope(), navigation = this.navSeq;
    const conv = chatId ? await this.store.getConversation(chatId) : undefined;
    if (!chatId || !conv?.goal || !["paused", "blocked"].includes(conv.goal.status)) throw new Error("Open a paused goal first.");
    const prior = await this.recordedGoalRoute(conv);
    if (this.disposed || this.state.conv?.id !== chatId || this.navSeq !== navigation || this.goalWorkspaceScope() !== scope) throw new Error("The goal changed before review.");
    const selected = this.runOptions(chatId);
    if (!selected.model) throw new Error("Select an eligible model first.");
    const from = modelKey({ id: prior.model, provider: prior.provider });
    const to = modelKey({ id: selected.model, provider: selected.provider });
    if (from === to) throw new Error("The original model is selected. Use Resume.");
    if (!this.state.models.some(m => modelKey(m) === to) || this.state.modelProviders?.some(p => p.id === selected.provider && !p.available)) {
      throw new Error("The selected model is no longer available.");
    }
    const label = (key: string) => this.state.models.find(m => modelKey(m) === key)?.name
      ? `${this.state.models.find(m => modelKey(m) === key)!.name} (${key})` : key;
    return { chatId, goalId: conv.goal.id, revision: conv.goalRevision, scope, navigation, from, to,
      fromLabel: label(from), toLabel: label(to), limits: JSON.stringify(conv.goal.limits) };
  }

  /** Set, inspect or control the goal belonging to the open chat. */
  async goalCommand(arg: string, replacement?: GoalModelReview, displayedGoal?: Pick<GoalModelReview, "chatId" | "goalId">): Promise<boolean> {
    const command = parseGoalCommand(`/goal${arg ? ` ${arg}` : ""}`);
    if (!command) return false;
    try {
      if (command.kind === "show") {
        const goal = this.state.conv?.goal;
        this.set({ inspectorOpen: true, inspectorTab: "plan", info: goal ? `Goal (${goal.status}): ${goal.objective}` : "There is no goal in this chat." });
        return true;
      }
      let id = this.state.conv?.id;
      if (command.kind === "create") {
        if (this.state.session.running) throw new Error("Wait for the current run to finish before setting a new goal.");
        const created = createGoal({ objective: command.objective, criteria: command.criteria, now: Date.now(), newId: partId });
        if ("error" in created) throw new Error(created.error);
        if (!id) {
          const navigation = this.navSeq;
          const attachments = this.state.attachments;
          const at = Date.now();
          id = partId("conv");
          const conv: Conversation = { id, title: titleFrom(command.objective), createdAt: at, updatedAt: at, items: [], history: [], goal: created.goal, goalRevision: globalThis.crypto.randomUUID() };
          await this.store.saveConversation(conv);
          if (navigation !== this.navSeq || this.state.conv) return true;
          if (!await this.open(id)) return true;
          if (attachments.length) {
            this.chipsOf.delete(undefined);
            this.set({ attachments });
          }
        } else {
          const saved = await this.store.modifyConversation(id, (conv) => {
            conv.goal = created.goal;
            conv.goalRevision = globalThis.crypto.randomUUID();
          });
          if (!saved) throw new Error("This chat no longer exists.");
          if (this.state.conv?.id === id) this.set({ conv: this.withListFields(saved) });
        }
        this.announce();
        this.set({ inspectorOpen: true, inspectorTab: "plan", info: "Goal set. The agent will propose success criteria." });
        if (this.state.conv?.id === id && this.state.models.length) await this.send(command.objective, { literal: true });
        return true;
      }
      const goalChanged = "The goal changed. Review the current goal before trying again.";
      if (displayedGoal && (displayedGoal.chatId !== id || displayedGoal.goalId !== this.state.conv?.goal?.id)) {
        throw new Error(goalChanged);
      }
      if (!id) throw new Error("There is no goal in this chat.");
      if (command.kind === "resume") {
        const nav = this.navSeq, chatId = id;
        const reviewedScope = this.goalWorkspaceScope();
        const current = () => !this.disposed && this.navSeq === nav && this.state.conv?.id === chatId && this.goalWorkspaceScope() === reviewedScope;
        const conv = await this.store.getConversation(chatId);
        const goal = conv?.goal;
        if (!goal) throw new Error("There is no goal in this chat.");
        if (goal.status === "complete") throw new Error("A completed goal cannot be resumed. Set a new goal instead.");
        const original = await this.recordedGoalRoute(conv);
        const from = modelKey({ id: original.model, provider: original.provider });
        const selected = this.runOptions(chatId);
        const proposed = selected.model ? modelKey({ id: selected.model, provider: selected.provider }) : undefined;
        if (replacement && (replacement.chatId !== chatId || replacement.goalId !== goal.id || replacement.revision !== conv.goalRevision
          || replacement.scope !== reviewedScope || replacement.navigation !== nav || replacement.from !== from || replacement.to !== proposed
          || replacement.limits !== JSON.stringify(goal.limits) || !["paused", "blocked"].includes(goal.status))) {
          throw new Error("The goal or selected model changed. Open a fresh review.");
        }
        const reviewed = replacement && selected.model
          ? { model: selected.model, provider: selected.provider, readOnly: true as const }
          : original;
        const route = modelKey({ id: reviewed.model, provider: reviewed.provider });
        const stillSelected = () => {
          const selected = this.runOptions(chatId);
          return !!selected.model
            && modelKey({ id: selected.model, provider: selected.provider }) === route
            && this.state.models.some(m => modelKey(m) === route)
            && !this.state.modelProviders?.some(p => p.id === reviewed.provider && !p.available);
        };
        if (!current()) return false;
        if (this.state.session.running) throw new Error("Wait for the current turn before resuming this goal.");
        if (!stillSelected()) throw new Error("This goal is still paused. Select its original model and provider before resuming.");
        this.session.send("Continue working toward the goal.", [], "queue", {
          reviewedGoalRoute: reviewed,
          admit: async () => {
            if (!current()) return false;
            const admittedRevision = globalThis.crypto.randomUUID();
            const saved = await this.store.modifyConversation(chatId, latest => {
              const g = latest.goal;
              if (!current() || !stillSelected() || !g || g.id !== goal.id || latest.goalRevision !== conv.goalRevision || g.status === "complete"
                || (replacement && replacement.limits !== JSON.stringify(g.limits))) return false;
              const { blockedReason: _blockedReason, stopReason: _stopReason, ...rest } = g;
              latest.goal = { ...rest, status: "active", updatedAt: Date.now() };
              latest.goalRevision = admittedRevision;
            });
            if (!saved || saved.goalRevision !== admittedRevision) {
              if (current()) this.set({ error: "The model or goal changed before it could resume. Review it again." });
              return false;
            }
            if (!current() || !stillSelected()) {
              await this.store.modifyConversation(chatId, latest => {
                if (latest.goalRevision !== admittedRevision || latest.goal?.id !== goal.id) return false;
                latest.goal = { ...goal, updatedAt: Date.now() };
                latest.goalRevision = globalThis.crypto.randomUUID();
              });
              if (current()) this.set({ error: "The model changed before this goal could start. Review it again." });
              return false;
            }
            this.set({ conv: this.withListFields(saved), inspectorOpen: true, inspectorTab: "plan", info: "Goal resumed." });
            this.announce();
            return true;
          },
        });
        return true;
      }
      const navigation = this.navSeq, scope = this.goalWorkspaceScope();
      const samePane = () => !this.disposed && this.navSeq === navigation &&
        this.state.conv?.id === id && this.goalWorkspaceScope() === scope;
      const editRevision = globalThis.crypto.randomUUID();
      const saved = await this.store.modifyConversation(id, (conv) => {
        const goal = conv.goal;
        // This runs again after a competing write. Never transfer the painted control to another goal.
        if (displayedGoal && (!samePane() || goal?.id !== displayedGoal.goalId)) return false;
        if (!goal) throw new Error("There is no goal in this chat.");
        if (command.kind === "clear") delete conv.goal;
        else {
          if (goal.status !== "active" && goal.status !== "paused") throw new Error(`A ${goal.status} goal cannot be paused.`);
          conv.goal = { ...goal, status: "paused", updatedAt: Date.now(), stopReason: "paused" };
        }
        conv.goalRevision = editRevision;
      });
      if (!saved) throw new Error("This chat no longer exists.");
      if (saved.goalRevision !== editRevision) {
        if (samePane()) this.set({ conv: this.withListFields(saved), error: goalChanged });
        return false;
      }
      if (displayedGoal ? samePane() : this.state.conv?.id === id) {
        this.set({ conv: this.withListFields(saved), inspectorOpen: true, inspectorTab: "plan",
          info: `Goal ${command.kind === "clear" ? "cleared" : "paused"}.`,
          ...(displayedGoal && this.state.error === goalChanged ? { error: undefined } : {}) });
      }
      this.announce();
      return true;
    } catch (e) {
      this.set({ error: errMessage(e) });
      return false;
    }
  }

  setInteractionMode(mode: InteractionMode) {
    this.set({ interactionMode: mode });
    // Remember the choice on the open chat too, so reopening it comes back in the same mode. A running chat is left alone.
    const conv = this.state.conv;
    if (conv && !this.state.session.running && conv.interactionMode !== mode) {
      void this.editConv((c) => { c.interactionMode = mode; }).catch(() => undefined);
    }
  }

  /**
   * Change only the plan the person sees on the card, even if another pane last saved this chat, then send `message` when
   * there is one. `next` gives the plan as it is to be kept.
   */
  private async decidePlan(chatId: string, reviewed: PlanArtifact, next: (plan: PlanArtifact) => PlanArtifact, o: { message?: string; mode?: Mode; interactionMode?: InteractionMode } = {}): Promise<boolean> {
    const nav = this.navSeq, scope = this.goalWorkspaceScope();
    const current = () => !this.disposed && this.navSeq === nav && this.state.conv?.id === chatId && this.goalWorkspaceScope() === scope;
    const changed = "The plan changed. Review the current draft before deciding.";
    const key = stableStringify(reviewed);
    if (!current() || stableStringify(this.state.conv?.activePlan) !== key) {
      this.note(changed);
      return false;
    }
    let savedDecision = false;
    await this.editConv(latest => {
      const plan = latest.activePlan;
      // The store calls this again with a newer chat if another pane wins the compare-and-swap.
      savedDecision = current() && !this.state.session.running && !!plan && stableStringify(plan) === key;
      if (!savedDecision || !plan) return false;
      latest.activePlan = next(plan);
    }, chatId);
    if (!current()) {
      if (!this.disposed) this.note(!savedDecision ? "The chat changed. The plan decision was not sent."
        : o.message ? "The plan decision was saved in the original chat, but its message was not sent because the chat changed."
          : "The change to the plan was saved in the original chat.");
      return false;
    }
    if (!savedDecision) {
      this.note(changed);
      return false;
    }
    if (!o.message) return true;
    if (this.state.session.running) {
      this.note("The plan decision was saved, but another turn started before its message could be sent.");
      return false;
    }
    this.set({ ...(o.interactionMode ? { interactionMode: o.interactionMode } : {}), ...(o.mode ? { mode: o.mode } : {}) });
    return await this.send(o.message, { literal: true }) === true;
  }

  /** Start the displayed draft (in act mode, and in `modeOverride` when given). */
  async approvePlan(chatId: string, plan: PlanArtifact, modeOverride?: Mode): Promise<boolean> {
    return plan.status === "draft" && this.decidePlan(chatId, plan, (p) => ({ ...p, status: "approved", approvedAt: Date.now() }),
      { message: "Start the plan.", interactionMode: "act", ...(modeOverride ? { mode: modeOverride } : {}) });
  }

  /** Send feedback on the displayed draft, not on a plan that replaced it. The next run only looks until it has shown a new one. */
  async revisePlan(chatId: string, plan: PlanArtifact, feedback: string): Promise<boolean> {
    const text = feedback.trim();
    return !!text && plan.status === "draft" && this.decidePlan(chatId, plan, (p) => ({ ...p, status: "revised" }), { message: text, interactionMode: this.planFirst() ? "act" : "plan" });
  }

  /** The person's own words on the steps, kept with the draft; nothing is started. */
  async editPlan(chatId: string, plan: PlanArtifact, rows: readonly { id?: string; text: string }[]): Promise<boolean> {
    const steps = editedSteps(plan.steps, rows);
    if (!steps.length || plan.status !== "draft") return false;
    return this.decidePlan(chatId, plan, (p) => ({ ...p, steps, edited: true }));
  }

  /** Not now: a draft that is not wanted, or a started plan that is not to go on. Nothing it did is taken back. */
  async dropPlan(chatId: string, plan: PlanArtifact): Promise<boolean> {
    if (plan.status !== "draft" && plan.status !== "approved" && plan.status !== "executing") return false;
    if (!await this.decidePlan(chatId, plan, (p) => ({ ...p, status: "dropped" }))) return false;
    if (this.state.interactionMode === "plan") this.setInteractionMode("act");
    return true;
  }

  /** Start again with the steps of a checked plan that were not done. */
  async finishPlan(chatId: string, plan: PlanArtifact): Promise<boolean> {
    const at = Date.now(), rest = restOf(plan, { id: `plan_${globalThis.crypto.randomUUID()}`, now: at });
    return !!rest && plan.status === "completed" && this.decidePlan(chatId, plan, () => ({ ...rest, status: "approved", approvedAt: at }), { message: "Do what is left of the plan.", interactionMode: "act" });
  }

  /** Have the agent fix a review finding: act mode, and the finding's fix prompt as the message. */
  async applyReviewFix(fixPrompt: string): Promise<ReviewFixOutcome> {
    const text = fixPrompt.trim();
    if (!text) return "not-sent";
    if (this.state.modelsLoaded && !this.state.models.length) {
      this.set({ error: this.unavailableModelMessage() });
      return "not-sent";
    }
    this.set({ interactionMode: "act" });
    // Other non-success outcomes do not prove dispatch never began.
    return await this.send(text, { literal: true }) === true ? "accepted" : "unconfirmed";
  }

  // ---------------------------------------------------------------- Prompt 23: the chat's task graph

  /** The graph this window is running, so it can be stopped; one at a time. */
  private graphRun?: { id: string; abort: AbortController };
  private graphLoadSeq = 0;

  /**
   * Observe a different pane's durable progress without altering it. This pane's own run already updates its card.
   */
  async loadTaskGraph(id?: string, options?: { readOnly: boolean }): Promise<void> {
    if (this.disposed) return;
    const seq = ++this.graphLoadSeq;
    if (!id) {
      if (this.state.taskGraph) this.set({ taskGraph: undefined });
      return;
    }
    const chat = this.state.conv;
    if (chat?.activeGraphId !== id || this.ownsTaskGraph(id)) return;
    const context = this.graphContextKey();
    const displayed = this.state.taskGraph;
    const graph = await (await taskGraphs()).loadGraph(this.platform.store, id, options);
    // A refresh can outlive a local decision, park or completed run. Never restore the snapshot it replaced.
    if (seq === this.graphLoadSeq && this.state.taskGraph === displayed && !this.ownsTaskGraph(id)
      && this.graphIsCurrent(id, chat.id, context)) this.set({ taskGraph: graph });
  }

  private graphContextKey(): string {
    const ctx = this.mini.context;
    return JSON.stringify([ctx?.account, ctx?.org, ctx?.workspace, ctx?.project]);
  }

  private graphIsCurrent(graph: string, chat: string, context: string): boolean {
    return !this.disposed && this.state.conv?.id === chat && this.state.conv.activeGraphId === graph && this.graphContextKey() === context;
  }

  /** Run ready nodes from the exact reviewed graph; stop at a review node waiting for a person. */
  async runTaskGraph(shown = this.state.taskGraph): Promise<void> {
    const conv = this.state.conv;
    const context = this.graphContextKey();
    if (!conv || !shown || shown.id !== conv.activeGraphId) throw new Error("There is no task graph in this chat.");
    const current = () => this.graphIsCurrent(shown.id, conv.id, context);
    const tg = await taskGraphs();
    if (!current()) return;
    if (this.graphRun) throw new Error("A task graph is already running in this window. Stop it or wait for it.");
    if (!shown.fromRunId) throw new Error("This task graph has no chat turn to run under.");
    const run = { id: shown.id, abort: new AbortController() };
    const token = crypto.randomUUID();
    this.graphRun = run;
    this.set({ taskGraphRunning: true });
    let claimed = false;
    let safeRelease = true;
    let beat: ReturnType<typeof setInterval> | undefined;
    let heartbeatError: unknown;
    try {
      const graph = await tg.claimGraph(this.platform.store, shown.id, token, Date.now(), shown);
      claimed = true;
      if (run.abort.signal.aborted || !current()) return;
      const ownerRunId = graph.fromRunId;
      if (!ownerRunId || ownerRunId !== shown.fromRunId) throw new Error("This plan changed. Reopen it before running.");
      const owner = await this.store.getRun(ownerRunId);
      if (!owner) throw new Error("The chat turn that proposed this plan no longer exists.");
      if (owner.status === "running" || owner.status === "waiting") throw new Error("The chat turn is still running; run the plan when it has finished.");
      if (run.abort.signal.aborted || !current()) return;
      let beating = false;
      beat = setInterval(() => {
        if (beating || run.abort.signal.aborted) return;
        beating = true;
        void tg.writeGraphOwner(this.platform.store, graph.id, token).catch((error) => {
          heartbeatError = error;
          run.abort.abort();
        }).finally(() => { beating = false; });
      }, tg.GRAPH_HEARTBEAT_MS);
      const { runTurn } = await loadEngine();
      if (run.abort.signal.aborted || !current()) return;
      safeRelease = false; // A failed progress write may leave child work whose outcome is not yet accounted for.
      await tg.runGraph({
        platform: this.platform,
        runTurn,
        options: this.runOptions(conv.id),
        ownerRunId,
        signal: run.abort.signal,
        persistGraph: (g) => tg.writeGraphOwner(this.platform.store, graph.id, token, g),
        onChange: (g) => { if (current()) this.set({ taskGraph: structuredClone(g) }); },
      }, graph);
      if (heartbeatError) throw heartbeatError;
      safeRelease = true;
    } finally {
      clearInterval(beat);
      try {
        if (claimed && safeRelease) {
          const saved = await tg.releaseGraphOwner(this.platform.store, shown.id, token);
          if (current()) this.set({ taskGraph: saved });
        } else if (current()) {
          const saved = await tg.loadGraph(this.platform.store, shown.id).catch(() => undefined);
          if (saved && current()) this.set({ taskGraph: saved });
        }
      } finally {
        if (this.graphRun === run) this.graphRun = undefined;
        this.set({ taskGraphRunning: false });
      }
    }
  }

  private readonly progressPreviewScope: string;

  canPreviewTaskGraphProgress(): boolean {
    return !this.disposed && !!activeHandoffScope(this.mini.context) && this.graphContextKey() === this.progressPreviewScope;
  }

  async readSavedAgentProgress(checkpointId: string): Promise<SavedProgress> {
    const expectedContext = this.mini.context;
    const scope = activeHandoffScope(expectedContext);
    if (!scope || !this.canPreviewTaskGraphProgress() || !/^agp_[a-f0-9]{32}$/.test(checkpointId))
      throw new Error("Open Agent in the connected project with the exact checkpoint ID.");
    const { checkpoint, canRevoke } = await this.mini.cap<{ checkpoint?: {
      id?: string; projectId?: string; status?: GraphProgressObservation["status"];
      observedAt?: number; sharedAt?: number; expiresAt?: number;
    }; canRevoke?: boolean }>("portal.api", "readAgentProgress", { checkpointId, expectedContext });
    if (!this.canPreviewTaskGraphProgress()) throw new Error("The connected project changed.");
    const time = (value?: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
    if (!checkpoint || checkpoint.id !== checkpointId || checkpoint.projectId !== scope.project ||
      (checkpoint.status !== "running" && checkpoint.status !== "waiting-for-review" &&
        checkpoint.status !== "outcome-unknown" && checkpoint.status !== "not-running") ||
      !time(checkpoint.observedAt) || !time(checkpoint.sharedAt) || !time(checkpoint.expiresAt) ||
      checkpoint.expiresAt <= checkpoint.sharedAt || checkpoint.expiresAt <= Date.now())
      throw new Error("The exact checkpoint could not be verified.");
    return { status: checkpoint.status, observedAt: checkpoint.observedAt,
      sharedAt: checkpoint.sharedAt, expiresAt: checkpoint.expiresAt, canRevoke: canRevoke === true };
  }

  // The wire-shaped observation never carries the private graph or local authority.
  private readonly progressCaptures = new WeakMap<GraphProgressObservation, { graph: TaskGraph; chat: string; scope: string }>();

  async previewTaskGraphProgress(id: string) {
    const chat = this.state.conv;
    const scope = this.graphContextKey();
    if (!chat || !this.canPreviewTaskGraphProgress() || !this.graphIsCurrent(id, chat.id, scope))
      throw new Error("Open the plan in its connected project to preview progress.");
    const tg = await taskGraphs();
    const graph = await tg.loadGraph(this.platform.store, id, { readOnly: true });
    if (!graph || graph.id !== id || !this.graphIsCurrent(id, chat.id, scope))
      throw new Error("The open plan changed.");
    const observed = tg.observeGraphProgress(graph);
    this.progressCaptures.set(observed, { graph, chat: chat.id, scope });
    return observed;
  }

  private currentProgressReview(snapshot: GraphProgressObservation) {
    const bound = this.progressCaptures.get(snapshot);
    const scope = activeHandoffScope(this.mini.context);
    if (!bound || !scope || !this.canPreviewTaskGraphProgress() ||
      !this.graphIsCurrent(bound.graph.id, bound.chat, bound.scope) || Date.now() - snapshot.observedAt > 5 * 60_000)
      throw new Error("Refresh the progress preview in its original project.");
    return { bound, scope };
  }

  async progressRecipients(snapshot: GraphProgressObservation): Promise<ProgressRecipient[]> {
    const { scope } = this.currentProgressReview(snapshot);
    const [me, project] = await Promise.all([
      this.mini.portal.request<{ user?: { id?: string } }>(scope.account, "GET", "/me"),
      this.mini.portal.request<{ members?: ProgressRecipient[] }>(
        scope.account, "GET", `/projects/${encodeURIComponent(scope.project)}/members`),
    ]);
    this.currentProgressReview(snapshot);
    if (!me?.user?.id || !Array.isArray(project?.members))
      throw new Error("Mini could not verify the project member list.");
    const own = project.members.find(member => member?.userId === me.user?.id);
    if (!own || !["member", "manager"].includes(own.role)) return [];
    const people = project.members.filter(member => member && member.userId !== own.userId &&
      ["viewer", "member", "manager"].includes(member.role) && member.userId && member.name && member.email);
    if (new Set(people.map(person => person.userId)).size !== people.length)
      throw new Error("Mini could not verify the project member list.");
    return people;
  }

  async reviewProgressRecipient(snapshot: GraphProgressObservation, recipient: ProgressRecipient): Promise<void> {
    const members = await this.progressRecipients(snapshot);
    const fresh = members.find(member => member.userId === recipient.userId);
    if (!fresh || fresh.email !== recipient.email || fresh.name !== recipient.name || fresh.role !== recipient.role)
      throw new Error("The project teammate changed. Reload the list before reviewing.");
    await this.verifyCapturedProgress(snapshot);
  }

  private async verifyCapturedProgress(snapshot: GraphProgressObservation): Promise<void> {
    const { bound } = this.currentProgressReview(snapshot);
    const tg = await taskGraphs();
    const graph = await tg.loadGraph(this.platform.store, bound.graph.id, { readOnly: true });
    this.currentProgressReview(snapshot);
    const withoutHeartbeat = (g: TaskGraph) => ({ ...g, owner: g.owner && { ...g.owner, heartbeatAt: 0 } });
    if (!graph || !tg.sameGraph(withoutHeartbeat(bound.graph), withoutHeartbeat(graph)) ||
      tg.observeGraphProgress(graph).status !== snapshot.status)
      throw new Error("The plan changed. Refresh the progress preview before reviewing.");
  }

  private progressJournal(active = () => true) {
    const scope = activeHandoffScope(this.mini.context);
    const key = this.graphContextKey();
    const current = () => active() && this.canPreviewTaskGraphProgress() && this.graphContextKey() === key;
    if (!scope || !current()) throw new Error("Open Agent in its connected project to check progress.");
    return progressSendJournal(this.mini, this.platform.store, scope, current);
  }

  hasPendingAgentProgressSend() { return this.progressJournal().pending(); }

  checkAgentProgressSend(active: () => boolean) { return this.progressJournal(active).check(); }

  checkAgentProgressTerminal(active: () => boolean) { return this.progressJournal(active).checkTerminal(); }

  async sendAgentProgress(snapshot: GraphProgressObservation, recipient: ProgressRecipient, active: () => boolean) {
    await this.reviewProgressRecipient(snapshot, recipient);
    return this.progressJournal(active).submit({ status: snapshot.status, observedAt: snapshot.observedAt, toUserId: recipient.userId },
      () => this.verifyCapturedProgress(snapshot));
  }

  private async agentProgressRevocation(op: "revokeAgentProgress" | "checkAgentProgressRevocation",
    checkpointId: string, active: () => boolean): Promise<boolean> {
    const scope = activeHandoffScope(this.mini.context);
    const context = this.graphContextKey();
    const current = () => active() && this.canPreviewTaskGraphProgress() && this.graphContextKey() === context;
    if (!scope || !current() || !/^agp_[a-f0-9]{32}$/.test(checkpointId))
      throw new Error("Open the saved checkpoint in its original project.");
    const reply = await this.mini.cap<{revoked?: boolean; checkpointId?: string; projectId?: string}>(
      "portal.api", op, {expectedContext: {...this.mini.context}, checkpointId},
    );
    if (!current() || typeof reply?.revoked !== "boolean" ||
      reply.checkpointId !== checkpointId || reply.projectId !== scope.project)
      throw new Error("Portal did not confirm revocation status for this checkpoint.");
    return reply.revoked;
  }

  async revokeAgentProgress(checkpointId: string, active: () => boolean): Promise<void> {
    if (!await this.agentProgressRevocation("revokeAgentProgress",checkpointId,active))
      throw new Error("Portal did not confirm revocation of this checkpoint.");
  }

  checkAgentProgressRevocation(checkpointId: string, active: () => boolean): Promise<boolean> {
    return this.agentProgressRevocation("checkAgentProgressRevocation",checkpointId,active);
  }

  async inspectTaskGraph(id: string) {
    const chat = this.state.conv;
    if (this.disposed || !chat || chat.activeGraphId !== id || this.ownsTaskGraph(id)) throw new Error("Open the plan you want to check and wait for it to stop running.");
    const context = this.graphContextKey();
    const result = await (await taskGraphs()).inspectGraphRecovery(this.platform.store, id);
    if (!this.graphIsCurrent(id, chat.id, context) || this.ownsTaskGraph(id)) throw new Error("The open plan changed.");
    return result;
  }

  ownsTaskGraph(id: string): boolean { return this.graphRun?.id === id; }

  /** Freeze the exact waiting review locally. This does not contact Portal or grant a teammate access. */
  async parkTaskGraphForHandoff(shown: TaskGraph, reviewId: string): Promise<void> {
    if (this.disposed || this.state.conv?.activeGraphId !== shown.id || this.state.taskGraph?.id !== shown.id
      || this.graphRun || this.state.session.running) throw new Error("Open the waiting review and let this chat finish before parking it.");
    const workspace = this.mini.context?.workspace;
    const parked = await (await taskGraphs()).parkGraphForHandoff(this.platform.store, shown, reviewId, crypto.randomUUID(), Date.now(), activeHandoffScope(this.mini.context));
    if (!this.disposed && this.mini.context?.workspace === workspace && this.state.conv?.activeGraphId === shown.id) this.set({ taskGraph: parked });
  }

  /** Clear only this local draft's park. The waiting step remains unapproved and no work is started. */
  async returnTaskGraphToReview(id: string, draftId: string): Promise<void> {
    if (this.disposed || this.state.conv?.activeGraphId !== id || this.state.taskGraph?.handoffDraft?.id !== draftId) {
      throw new Error("Open the parked plan before returning to review.");
    }
    const workspace = this.mini.context?.workspace;
    const returned = await (await taskGraphs()).returnGraphToReview(this.platform.store, id, draftId);
    if (!this.disposed && this.mini.context?.workspace === workspace && this.state.conv?.activeGraphId === id) this.set({ taskGraph: returned });
  }

  /** Stop only the graph running in this pane. */
  stopTaskGraph(id?: string): void {
    if (id === undefined || this.ownsTaskGraph(id)) this.graphRun?.abort.abort();
  }

  /** Approve (then carry on: the apply nodes behind it run) or reject (the nodes behind it are skipped) a review node. */
  async decideTaskGraphNode(nodeId: string, decision: "approve" | "reject", shown = this.state.taskGraph): Promise<void> {
    await this.editTaskGraph(shown, (g, tg) => tg.decide(g, nodeId, decision), decision === "approve");
  }

  /** Put a failed, stopped or interrupted node back in line and run again; finished nodes are not rerun. */
  async retryTaskGraphNode(nodeId: string, shown = this.state.taskGraph): Promise<void> {
    await this.editTaskGraph(shown, (g, tg) => tg.retryNode(g, nodeId), true);
  }

  /** The decision and its continuation each match the graph the person reviewed. */
  private async editTaskGraph(
    shown: TaskGraph | undefined, change: (graph: TaskGraph, api: Awaited<ReturnType<typeof taskGraphs>>) => void, run: boolean,
  ): Promise<void> {
    const chat = this.state.conv;
    const context = this.graphContextKey();
    if (!shown || !chat || shown.id !== chat.activeGraphId) throw new Error("There is no task graph in this chat.");
    const current = () => this.graphIsCurrent(shown.id, chat.id, context);
    const tg = await taskGraphs();
    if (!current()) return;
    if (this.graphRun) throw new Error("The task graph is still running. Wait for the running nodes or stop them first.");
    const graph = await tg.editIdleGraph(this.platform.store, shown.id, g => change(g, tg), Date.now(), shown);
    if (!current()) return;
    this.set({ taskGraph: graph });
    if (run) await this.runTaskGraph(graph);
  }

  // ---------------------------------------------------------------- v2: the queue behind a run

  /** Take a waiting message out of the queue. A bot's goes through its journal's safe cancel (`removeQueued`). */
  removeQueuedMessage(id: string) {
    void this.removeQueued(id);
  }

  updateQueuedMessage(id: string, patch: { text?: string; how?: "queue" | "steer" }) {
    if (this.state.conv?.bot) {
      this.set({ error: "Queued bot messages cannot be changed while they may be dispatched." });
      return;
    }
    const sess = this.session;
    if (!sess.updateQueued(id, patch)) return;
    // Its saved copy says what the message says now: a view that goes before its turn gives back the words as they were changed.
    const text = patch.text;
    if (!text?.trim()) return;
    for (const p of this.pendingSends.get(sess) ?? []) if (p.qid === id) p.rec = { ...p.rec, text };
    void this.unsent.schedule(0);
  }

  /**
   * "Interrupt & send now": the queued message steers the run at once. A message that cannot steer (it is for another
   * mode or bot, or the run has not started) stops the run instead, and the queue goes out as soon as it has stopped.
   */
  interruptAndSend(id: string) {
    if (this.state.conv?.bot) {
      this.set({ error: "Queued bot messages cannot be changed while they may be dispatched." });
      return;
    }
    const sess = this.session;
    if (!sess.snapshot.queue.some((q) => q.id === id)) return;
    if (!sess.snapshot.running) {
      sess.resume();
      return;
    }
    sess.updateQueued(id, { how: "steer" });
    if (!sess.snapshot.queue.some((q) => q.id === id)) return; // it steered the run
    sess.stop();
    void sess.idle().then(() => sess.resume());
  }

  // ---------------------------------------------------------------- v2: branches, forks and checkpoints

  /** Change the named chat (the open one by default) while idle, and update the view if it is still open. */
  private async editConv(fn: (c: Conversation) => void | false, id = this.state.conv?.id): Promise<Conversation> {
    if (!id) throw new Error("Send a first message in this chat first.");
    if (this.state.sessions[id]?.running) throw new Error("Wait for the run to finish first.");
    const saved = await this.store.withBotLock(id, () => this.store.modifyConversation(id, fn), true);
    if (!saved) throw new Error("This chat no longer exists.");
    // The copy kept for switching back is from before this change, and the change does not move the chat in the list.
    this.chatCache.delete(id);
    if (this.state.conv?.id === id) this.set({ conv: this.withListFields(saved) });
    this.announce();
    return saved;
  }

  /**
   * Start a branch of the open chat at an item; the thread it leaves is kept. With `edit` on a person's message the
   * branch ends before it and the message (text and attachments) goes to the composer; otherwise the branch keeps the
   * item. False, with the reason in `error`, when it cannot.
   */
  async branchChatFromItem(itemId: string, opts: { edit?: boolean; label?: string } = {}): Promise<boolean> {
    let res: ReturnType<typeof branchFromItem> | undefined;
    // The chat it was pressed in, whatever is opened while its words are read and the branch is saved.
    const id = this.state.conv?.id;
    const moved = this.movedFrom(id);
    const box = await this.takeDirectionDraft();
    if (moved()) { box?.back(); return false; }
    try {
      await this.editConv((c) => {
        res = branchFromItem(c, itemId, { ...(opts.label ? { label: opts.label } : {}), includeItem: !opts.edit });
        if (!res.ok) return false;
        const from = res.branch.parentBranchId;
        box?.leave(c.branches?.find((b) => b.id === from));
      }, id);
    } catch (e) {
      box?.back();
      this.set({ error: errMessage(e) });
      return false;
    }
    const r = res as ReturnType<typeof branchFromItem> | undefined;
    if (!r?.ok) {
      box?.back();
      this.set({ error: BRANCH_REASONS[r?.reason ?? ""] ?? "Could not try another direction there." });
      return false;
    }
    const add = (r.prefillAttachments ?? []).filter((a) => a.kind !== "image" || !!a.data);
    if (id && !moved()) await this.open(id);
    if (id && moved()) {
      // Its message to change waits in its own box, never in the box of the chat on screen now.
      const typed = r.prefillText ? await this.draftOf(id) : "";
      if (r.prefillText) this.saveDraft(id, typed.trim() ? `${typed}\n\n${r.prefillText}` : r.prefillText);
      if (add.length) {
        this.chipsOf.set(id, [...(this.chipsOf.get(id) ?? []), ...add]);
        void this.unsent.schedule(0);
      }
      return true;
    }
    this.set({
      error: undefined,
      ...(r.prefillText ? { prefill: { text: r.prefillText, n: (this.state.prefill?.n ?? 0) + 1 } } : {}),
      ...(add.length ? { attachments: [...this.state.attachments, ...add] } : {}),
    });
    return true;
  }

  /**
   * The open chat's unsent words, taken out of the message box so they stay with the direction they were written in. `leave`
   * puts them on the one being left, `next` fills the box for the one being opened, `back` undoes it when nothing changed.
   * Undefined for words another view claimed: those stay in the box.
   */
  private async takeDirectionDraft(next = ""): Promise<{ leave(b: { draft?: string } | undefined): void; back(): void } | undefined> {
    const id = this.state.conv?.id;
    if (!id || this.reviewedDrafts.get(this.chatRecs.get(id) ?? "")) return undefined;
    const text = await this.draftOf(id);
    if (this.state.conv?.id !== id) return undefined;
    if (text !== next) this.saveDraft(id, next);
    const rev = this.draftRevs.get(id);
    return {
      leave: (b) => { if (b) { if (text.trim()) b.draft = text; else delete b.draft; } },
      // What was typed since is newer than the words taken out.
      back: () => { if (text !== next && this.draftRevs.get(id) === rev) this.saveDraft(id, text); },
    };
  }

  /** Taken as a press begins, answers later: whether the person has since gone, or is on the way, from chat `id` to another. */
  private movedFrom(id: string | undefined): () => boolean {
    const nav = this.navSeq;
    return () => this.disposed || this.state.conv?.id !== id || (nav !== this.navSeq && this.navTo !== id);
  }

  /** Runs of the open chat read for its map and for a direction whose history was let go; the runs on screen are used as they are. */
  async readChatRuns(ids: readonly string[]): Promise<Record<string, Run>> {
    const out: Record<string, Run> = {};
    await Promise.all(ids.map(async (id) => {
      const run = this.state.runs[id] ?? (await this.store.getRun(id, { readOnly: true }));
      if (run) out[id] = run;
    }));
    return out;
  }

  /** Make another branch of the open chat the active one. What was being written stays with the one that is left. */
  async switchChatBranch(branchId: string): Promise<boolean> {
    let ok = false;
    const before = this.state.conv;
    const target = before?.branches?.find((b) => b.id === branchId);
    if (before && branchId === (before.activeBranchId ?? MAIN_BRANCH_ID)) return true;
    const id = before?.id, moved = this.movedFrom(id);
    let box: Awaited<ReturnType<Controller["takeDirectionDraft"]>>;
    try {
      // Storage lets the model's history of an old direction go to save space: it is made again from what was said.
      const runIds = target && !target.history.length ? target.items.flatMap((it) => (it.kind === "run" ? [it.runId] : [])) : [];
      const runs = runIds.length ? await this.readChatRuns(runIds) : {};
      // Another chat opened meanwhile has directions and words of its own: the press was not for them.
      if (moved()) return false;
      box = await this.takeDirectionDraft(target?.draft ?? "");
      if (moved()) { box?.back(); return false; }
      await this.editConv((c) => {
        const to = c.branches?.find((b) => b.id === branchId);
        const from = c.activeBranchId;
        const whole = new Map([c.items, ...(c.branches ?? []).map((b) => b.items)].flat().flatMap((it) => (it.kind === "user" ? [[it.id, it.text] as const] : [])).sort((a, b) => a[1].length - b[1].length));
        const rebuilt = to && !to.history.length && runIds.length ? historyFromThread(to.items.map((it) => (it.kind === "user" ? { ...it, text: whole.get(it.id) ?? it.text } : it)), (id) => (runs[id] ? replyText(runs[id]!) : undefined)) : undefined;
        ok = switchBranch(c, branchId);
        if (!ok) return false;
        if (rebuilt) c.history = rebuilt;
        if (box) {
          box.leave(c.branches?.find((b) => b.id === from));
          delete c.branches?.find((b) => b.id === branchId)?.draft;
        }
      }, id);
    } catch (e) {
      box?.back();
      this.set({ error: errMessage(e) });
      return false;
    }
    if (!ok) {
      box?.back();
      this.set({ error: "Could not switch to that direction." });
      return false;
    }
    if (id && !moved()) await this.open(id);
    return true;
  }

  /** Name a direction of the open chat; an empty name goes back to the one taken from its messages. */
  async renameChatBranch(branchId: string, name: string): Promise<boolean> {
    try {
      await this.editConv((c) => (renameBranch(c, branchId, name) ? undefined : false));
      return true;
    } catch (e) {
      this.set({ error: errMessage(e) });
      return false;
    }
  }

  /** Take a direction out of the open chat, with Undo. Files its answers changed stay as they are. */
  async removeChatBranch(branchId: string): Promise<boolean> {
    const conv = this.state.conv;
    const target = conv?.branches?.find((b) => b.id === branchId);
    if (!conv || !target) return false;
    const name = directionName(conv, branchId);
    // The open one's place is taken by another first, the way any switch goes, so its words and history are looked after.
    if (branchId === conv.activeBranchId) {
      const others = (conv.branches ?? []).filter((b) => b.id !== branchId);
      const to = others.find((b) => b.id === target.parentBranchId) ?? others.sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (!to || !(await this.switchChatBranch(to.id))) return false;
    }
    let res: ReturnType<typeof removeBranch> | undefined;
    try {
      await this.editConv((c) => { res = removeBranch(c, branchId); if (!res.ok) return false; }, conv.id);
    } catch (e) {
      this.set({ error: errMessage(e) });
      return false;
    }
    const r = res as ReturnType<typeof removeBranch> | undefined;
    if (!r?.ok) {
      this.set({ error: BRANCH_REASONS[r?.reason ?? ""] ?? "Could not remove that direction." });
      return false;
    }
    this.offerUndo(`Removed “${name}” from this chat`, async () => {
      let put = false;
      await this.editConv((c) => { put = putBackBranch(c, r.removed); if (!put) return false; }, conv.id);
      if (!put) throw new Error(BRANCH_REASONS.full);
    });
    return true;
  }

  /** Show or hide the map of the open chat. */
  toggleChatMap(open?: boolean): void {
    this.set({ chatMap: !!this.state.conv && (open ?? !this.state.chatMap) });
  }

  /** Step to the branch before (-1) or after (1) the open one, in the order they were made. */
  async stepChatBranch(d: 1 | -1): Promise<boolean> {
    const conv = this.state.conv;
    const list = conv?.branches ?? [];
    if (!conv || list.length < 2) return false;
    const at = Math.max(0, list.findIndex((b) => b.id === (conv.activeBranchId ?? MAIN_BRANCH_ID)));
    return this.switchChatBranch(list[(at + d + list.length) % list.length].id);
  }

  /** Act, then Plan, then Review, and round again. */
  cycleInteractionMode() {
    const at = INTERACTION_MODES.indexOf(this.state.interactionMode ?? "act");
    this.setInteractionMode(INTERACTION_MODES[(at + 1) % INTERACTION_MODES.length]);
  }

  /** What the open thread can be compared with (Compare branches): other branches, its source chat, chats forked from it. */
  branchCompareChoices(): CompareChoice[] {
    const conv = this.state.conv;
    return conv ? compareChoices(conv, this.state.convs) : [];
  }

  /** Read the open thread and the one `key` names, split where they part, for Compare branches. Changes nothing. */
  async loadBranchCompare(key: string): Promise<BranchCompare | { error: string }> {
    const conv = this.state.conv;
    if (!conv) return { error: "Open a chat first." };
    try {
      return await loadBranchCompare(this.store, conv, this.state.convs, key, this.state.runs);
    } catch (e) {
      return { error: `Could not read that thread: ${errMessage(e)}` };
    }
  }

  /** Copy the open chat (whole, or up to an item) into a new chat and open it. Returns the new chat's id. */
  async forkChat(itemId?: string, title?: string): Promise<string | undefined> {
    const id = this.state.conv?.id;
    if (!id) return undefined;
    try {
      const r = await forkConversation(this.store, id, { ...(itemId ? { itemId } : {}), ...(title ? { title } : {}) });
      if (!r.ok) {
        this.set({ error: BRANCH_REASONS[r.reason] ?? "Could not fork this chat." });
        return undefined;
      }
      await this.refreshList();
      await this.open(r.conversation.id);
      this.announce();
      return r.conversation.id;
    } catch (e) {
      this.set({ error: `Could not fork this chat: ${errMessage(e)}` });
      return undefined;
    }
  }

  // ---------------------------------------------------------------- Prompt 27: a dry run's writes as one change set

  /** Runs whose change set this window is writing right now (an apply or revert in flight). */
  readonly changeSetBusy = new Set<string>();

  /** This window's name on a change set's claim, so other windows wait while it writes (`changeSetActions.claim`). */
  get changeSetOwner(): string {
    return this.owner;
  }

  /** The change set actions, loaded on first use; callers share one load, and a failed load is asked again next time. */
  private loadChangeSets(): Promise<ChangeSetModule> {
    this.changeSetsLoading ??= import("./changeSetActions").catch((e: unknown) => { this.changeSetsLoading = undefined; throw e; });
    return this.changeSetsLoading;
  }

  /**
   * Run a change set action once the actions are loaded. A load that failed, or a view closed while it loaded, is an
   * answer that wrote nothing (the card shows it); what the action itself throws reaches the caller as it always did.
   */
  private async changeSetAction(work: (a: ChangeSetModule, d: ChangeSetDeps) => Promise<ChangeSetActionResult>): Promise<ChangeSetActionResult> {
    let actions: ChangeSetModule;
    try {
      actions = await this.loadChangeSets();
    } catch (e) {
      return { ok: false, error: `Could not load the change set: ${errMessage(e)}` };
    }
    if (this.disposed) return { ok: false, error: "This Agent view has closed." };
    const r = await work(actions, { mini: this.mini, store: this.store, platform: this.platform, busy: this.changeSetBusy, owner: this.owner });
    if (r.run) this.set({ runs: { ...this.state.runs, [r.run.id]: r.run } });
    return r;
  }

  /** Build a finished dry run's change set, keep it on the run, and show every file in the Editor's review. */
  proposeRunChangeSet(runId: string) {
    return this.changeSetAction((a, d) => a.proposeRunChangeSet(d, runId));
  }

  /** Approve or reject only the change set the person saw. Applying still writes one file at a time. */
  decideRunChangeSet(runId: string, decision: "approved" | "rejected", reviewed: ChangeSet | undefined) {
    return this.changeSetAction((a, d) => a.decideRunChangeSet(d, runId, decision, reviewed));
  }

  /** Put back what the run's change set wrote, unless any of those files changed since. */
  revertRunChangeSet(runId: string) {
    return this.changeSetAction((a, d) => a.revertRunChangeSet(d, runId));
  }

  /**
   * Put the files and notes a run changed back to how its checkpoint has them, from the full copies kept out of band.
   * A file changed since the run is left alone unless its current state matches the review; `dryRun` only plans and checks;
   * `paths` or `targets` narrow it to selected files. `restored` counts everything put back (rewritten or removed).
   * `chat`: another chat than the open one (changesLink.ts).
   */
  async restoreCheckpointFiles(checkpointId: string, opts: Pick<RewindFilesOptions, "dryRun" | "paths" | "reviewed" | "targets"> = {}, chat = this.state.conv): Promise<RestoreFilesResult> {
    if (opts.dryRun) return this.putFilesBack(checkpointId, opts, chat);
    return this.oneUndo(() => this.putFilesBack(checkpointId, opts, chat), (error) => ({ checkpointId, plan: [], steps: [], restored: 0, deleted: 0, skipped: 0, conflicts: [], errors: [error] }), chat?.id);
  }

  /** Chats an Undo, Redo or Go back is writing files for right now. */
  private readonly undoing = new Set<string>();

  /** Undo, Redo and Go back run one at a time in a chat: two at once could put the same file back and forth. */
  private async oneUndo<T>(run: () => Promise<T>, busy: (error: string) => T, id = this.state.conv?.id): Promise<T> {
    if (!id) return run();
    if (this.undoing.has(id)) return busy("Wait for the last undo to finish first.");
    this.undoing.add(id);
    try { return await run(); } finally { this.undoing.delete(id); }
  }

  private async putFilesBack(checkpointId: string, opts: Pick<RewindFilesOptions, "dryRun" | "paths" | "reviewed" | "targets">, conv: Conversation | undefined): Promise<RestoreFilesResult> {
    const none = (error: string): RestoreFilesResult => ({ checkpointId, plan: [], steps: [], restored: 0, deleted: 0, skipped: 0, conflicts: [], errors: [error] });
    if (!conv?.checkpoints?.some((c) => c.id === checkpointId)) return none("That checkpoint is no longer kept.");
    if (!opts.dryRun && this.state.sessions[conv.id]?.running) return none("Wait for the run to finish first.");
    try {
      const r = await rewindFiles(this.byPress(), conv, checkpointId, opts);
      const result = { ...r, restored: r.restored + r.deleted, steps: r.plan };
      if (!opts.dryRun && r.changed.length) {
        try {
          await this.editConv((c) => {
            noteFileChange(c, "back", r.changed);
            noteMine(c, r.mine);
            // Kept with the chat, so Redo is still there after a reload.
            const cp = c.checkpoints?.find((x) => x.id === checkpointId);
            const mine = [...new Set([...(cp?.undone?.mine ?? []), ...(r.mine ?? []).map((m) => m.path)])];
            if (cp) cp.undone = { at: Date.now(), files: [...new Set([...(cp.undone?.files ?? []), ...r.changed])], ...(mine.length ? { mine } : {}) };
          }, conv.id);
        } catch {
          // A failed chat write or missing acknowledgement does not undo a confirmed file change.
          return { ...result, recordWarning: "Mini could not confirm that this chat was updated. Recheck the affected files before relying on earlier Agent output." };
        }
      }
      return result;
    } catch (e) {
      return none(errMessage(e));
    }
  }

  /**
   * Redo: write the files Undo put back again as the run left them (or as the person had them, for one they chose to
   * replace), each only while it is still as Undo left it. One changed since is left alone and named. `only`: just that
   * file, of a chat that need not be the open one (changesLink.ts).
   */
  redoCheckpointFiles(checkpointId: string, only?: { chat: Conversation; file: string }): Promise<ReapplyResult> {
    const conv = only?.chat ?? this.state.conv;
    return this.oneUndo(() => this.writeFilesAgain(checkpointId, conv, only?.file), (error) => ({ changed: [], skipped: [], errors: [error] }), conv?.id);
  }

  private async writeFilesAgain(checkpointId: string, conv: Conversation | undefined, only?: string): Promise<ReapplyResult> {
    const none = (error: string): ReapplyResult => ({ changed: [], skipped: [], errors: [error] });
    const cp = conv?.checkpoints?.find((c) => c.id === checkpointId);
    if (!conv || !cp?.undone) return none("There is nothing to redo.");
    if (this.state.sessions[conv.id]?.running) return none("Wait for the run to finish first.");
    let r: ReapplyResult;
    try {
      r = await reapplyScopeFiles(this.byPress(), conv, cp.files, only === undefined ? cp.undone.files : cp.undone.files.filter((f) => f === only), checkpointId, cp.undone.mine);
    } catch (e) {
      return none(errMessage(e));
    }
    try {
      await this.editConv((c) => {
        noteFileChange(c, "again", r.changed);
        const at = c.checkpoints?.find((x) => x.id === checkpointId);
        if (!at?.undone) return;
        // One that failed (or waits for an OK) can still be redone; one written again or changed since is settled.
        const left = at.undone.files.filter((f) => !r.changed.includes(f) && !r.skipped.some((x) => x.path === f));
        if (left.length) at.undone = { ...at.undone, files: left };
        else delete at.undone;
      }, conv.id);
    } catch {
      // The files are written again all the same; the row offers Undo or Redo by what it finds next time.
    }
    return r;
  }

  // ---------------------------------------------------------------- Replay (labs): rewind to a message, and undo it

  /** Told to the agent with the person's next message in the open chat (`conv.fileNotes`). A chat at work, or gone, is not told: the agent can look. */
  private async tellNext(line: string): Promise<void> {
    await this.editConv((conv) => { conv.fileNotes = [...(conv.fileNotes ?? []), line].slice(-NOTE_LINES); }).catch(() => undefined);
  }

  /** The platform for one press of Undo, Redo or Go back (core/going-back.ts `byThePerson`), saying once when a rule makes Mini ask. */
  private byPress(): UndoPlatform {
    return byThePerson(this.platform, this.saysOnce("One of your rules asks first. Answer in Requests and this goes on."));
  }

  /**
   * The platform for a step Replay takes back by itself: asked about as the agent's work is, and gone on with once the person
   * said yes. The host only notes a yes, so a call that nobody waits for would never run.
   */
  private whenAllowed(): UndoPlatform {
    const p = this.platform;
    return { ...waiting(p, this.saysOnce("Mini asks first. Answer in Requests and this goes on.")), listTools: () => p.listTools() };
  }

  private saysOnce(words: string): () => void {
    let said = false;
    return () => {
      if (said) return;
      said = true;
      try { this.mini.ui.toast?.(words); } catch { /* outside the shell */ }
    };
  }

  /** What Undo under a reply would do, checked without changing anything: its files and notes, its changes in apps, and what stays. */
  async checkReplyUndo(runId: string): Promise<ReplyUndoCheck> {
    const conv = this.state.conv, run = this.state.runs[runId];
    if (!conv || !run) throw new Error("This is no longer kept.");
    const cp = findCheckpointForItem(conv, runId);
    const apps = await checkAppTakeBacks(this.platform, conv, { [runId]: run }, { inverseIds: replyAppSteps(conv, run).map((s) => s.id) }, [turnOf(run)]);
    const files = cp?.files.length ? await this.putFilesBack(cp.id, { dryRun: true }, conv) : undefined;
    return { apps, ...(files ? { files } : {}), stays: replyStays(conv, this.state.runs, run, new Set([...apps.ready, ...apps.refused].map((a) => a.id))) };
  }

  /**
   * Undo what a reply changed: the ticked changes in apps, newest first, each once through its app's own action, then the ticked
   * files and notes. What an app or the check refuses stays and is said. The steps are marked, so none is undone twice.
   */
  undoReply(runId: string, pick: { apps: readonly string[]; files: readonly Pick<RewindPlanStep, "path" | "action">[] }): Promise<ReplyUndone> {
    const none = (error: string): ReplyUndone => ({ apps: [], left: [], errors: [error] });
    return this.oneUndo(async () => {
      const conv = this.state.conv, run = this.state.runs[runId];
      if (!conv || !run) return none("This is no longer kept.");
      if (this.state.sessions[conv.id]?.running) return none("Wait for the agent to finish first.");
      const want = new Set(pick.apps);
      // Read again here: a step taken back meanwhile is not in it any more.
      const ids = replyAppSteps(conv, run).map((s) => s.id).filter((id) => want.has(id));
      const { ready, refused } = await checkAppTakeBacks(this.platform, conv, { [runId]: run }, { inverseIds: ids }, [turnOf(run)]);
      const ran = await runAppTakeBacks(this.byPress(), conv, ready, () => (this.state.sessions[conv.id]?.running ? "Wait for the agent to finish first." : undefined), true);
      if (ran.done.length) {
        const back = new Set(ran.done.map((d) => d.scope.step.stepId));
        const next = structuredClone(this.state.runs[runId] ?? run);
        for (const s of next.steps) if (back.has(s.id)) s.takenBack = true;
        this.set({ runs: { ...this.state.runs, [runId]: next } });
        await this.store.saveRun(next);
        await this.replayTell(conv, { how: "back", steps: toldSteps(ran.done) });
      }
      const stopped = [...refused, ...(ran.refused ?? []), ...(ran.stopped ? [ran.stopped] : [])];
      const left = [...stopped.map(({ title, reason }) => ({ title, reason })), ...ran.left.map(({ title }) => ({ title, reason: "Left as it is, because what it goes with stayed." }))];
      const cp = findCheckpointForItem(this.state.conv?.id === conv.id ? this.state.conv : conv, runId);
      const files = cp && pick.files.length ? await this.putFilesBack(cp.id, { targets: pick.files }, this.state.conv?.id === conv.id ? this.state.conv : conv) : undefined;
      return { apps: [...new Set(ran.done.map((d) => d.scope.appName))], left, ...(files ? { files } : {}), errors: [] };
    }, none).catch((e: unknown) => none(errMessage(e)));
  }

  /** Undo a group of changes the agent made together (core/together.ts), newest first; what changed since, and what can't go back, stays and is said. */
  undoTogether(runId: string, stepId: string): Promise<string | undefined> {
    return this.oneUndo(async () => {
      const run = this.state.runs[runId] ?? await this.store.getRun(runId);
      const conv = this.state.conv;
      const from = run?.steps.find((x) => x.id === stepId)?.together;
      if (!run || !conv || !from) return "This is no longer kept.";
      if (this.state.sessions[conv.id]?.running) return "Wait for the agent to finish first.";
      const next = structuredClone(run);
      const together = next.steps.find((x) => x.id === stepId)!.together!;
      const files = (conv.checkpoints ?? []).flatMap((x) => x.files);
      // One that was under way when Mini closed may or may not be there.
      for (const x of together.changes) if (x.state === "making") x.state = "unknown";
      const back: TogetherChange[] = [], loaded = new Map<number, MadeChange>();
      await putGroupBack({
        p: this.byPress(), together, task: `together:${stepId}`,
        ctx: conv.projectId ? { workspace: conv.projectWorkspace, project: conv.projectId } : undefined,
        load: async (i) => {
          const made = await keptChange(this.store.kv, together.changes[i], next.steps, files);
          if (made) loaded.set(i, made);
          return made;
        },
        onBack: (i) => {
          const change = together.changes[i], made = loaded.get(i);
          if (made) leaveOff(next, made);
          back.push(change);
          const step = next.steps.find((x) => x.id === change.stepId);
          if (step) step.takenBack = true;
        },
      });
      this.set({ runs: { ...this.state.runs, [runId]: next } });
      await this.store.saveRun(next);
      if (back.length) await this.editConv((c) => {
        noteGroupUndone(c, together, back);
        const refs = new Set(back.flatMap((x) => x.copies ?? []));
        for (const cp of c.checkpoints ?? []) {
          const gone = cp.files.filter((f) => snapshotRefs(f).some((r) => refs.has(r))).map(snapshotName);
          if (gone.length) cp.undone = { ...cp.undone, at: Date.now(), files: [...new Set([...(cp.undone?.files ?? []), ...gone])] };
        }
      }, conv.id);
      return undefined;
    }, (error) => error).catch(errMessage);
  }

  private replayHost(): ReplayHost {
    const self = this;
    return {
      get state() { return self.state; },
      mini: this.mini as { settings?: Record<string, unknown> | null },
      platform: this.byPress(),
      set: (patch) => this.set(patch),
      editConv: (fn) => this.editConv(fn),
      open: (id) => this.open(id),
      leash: (convId, steps) => this.replayLeash(convId, steps),
    };
  }

  /**
   * Replay (labs): tell Trust which steps of a chat went back (core/replay-leash.ts, the host's `actions.invoke/rewound`),
   * so a lasting yes that let one of them run without asking asks every time again. It only ever narrows what the Agent
   * may do. When Trust shortened a line, a note under the chat says so until dismissed. Never throws.
   */
  private async replayLeash(convId: string, steps: readonly RewoundStep[]): Promise<void> {
    if (!this.replayEnabled() || !steps.length) return;
    const r = await reportRewound((body) => this.mini.cap("actions.invoke", "rewound", body), steps);
    if (!r?.shortened || this.disposed) return;
    this.set({ replayLeash: { convId, shortened: r.shortened, touched: r.touched, lines: r.lines, n: (this.state.replayLeash?.n ?? 0) + 1 } });
  }

  /**
   * The note's press: open Settings, Agent and access, at the first lasting yes the take-back shortened, in the Trust
   * ledger (core/replay-leash.ts `leashLedgerParams`), where its rewind shows as a tick. It only opens a page: nothing in
   * Trust changes, and the note stays until dismissed. False when there is no line to open or the shell can't open it.
   */
  openReplayLeash(): boolean {
    const l = this.state.replayLeash;
    const params = l && l.convId === this.state.conv?.id ? leashLedgerParams(l) : undefined;
    if (!params) return false;
    try {
      this.mini.ui.openView({ app: "core", view: "settings", params } as never);
      return true;
    } catch {
      return false; // outside the shell
    }
  }

  /** Put away the note that a take-back made lasting yeses ask again (Trust keeps the change). */
  dismissReplayLeash(): void {
    if (this.state.replayLeash) this.set({ replayLeash: undefined });
  }

  /** The Agent app setting `labsReplay` (off by default): "Rewind to here" on the person's messages. */
  replayEnabled(): boolean {
    return replayOn(this);
  }

  /** What rewinding to just before message `itemId` would take back, checked without changing anything. */
  previewRewind(itemId: string): Promise<ReplayPreview> {
    return previewReplay(this.replayHost(), itemId);
  }

  /** The scrubber's check of which set-aside steps their own apps can take back (reads only). */
  checkRewindApps(itemId: string): Promise<AppTakeBackCheck> {
    return checkRewindApps(this.replayHost(), itemId);
  }

  /**
   * Rewind to just before message `itemId`: later turns are set aside as a branch and their files put back, except the
   * ones the person chose to keep as they are (`choice.keep`).
   */
  rewindToMessage(itemId: string, choice?: RewindChoice): Promise<RewindOutcome> {
    return this.oneUndo<RewindOutcome>(() => rewindToMessage(this.replayHost(), itemId, choice), (error) => ({ ok: false, error }));
  }

  /** Take the last rewind back (until a message is sent): the turns it set aside and the files as the runs left them. */
  undoRewind(): Promise<UndoOutcome> {
    return this.oneUndo<UndoOutcome>(() => undoRewind(this.replayHost()), (error) => ({ ok: false, error }));
  }

  /** Forget the open chat's rewind record: Undo is no longer offered for it (the set-aside turns stay in its branches). */
  forgetRewind(): Promise<void> {
    return forgetRewind(this.replayHost());
  }

  // ---------------------------------------------------------------- Go back (ui/GoBack.tsx, ui/Checkpoints.tsx)

  /** Show or hide the list of the open chat's messages to go back to, and the points the person saved. */
  toggleCheckpoints(open?: boolean): void {
    this.set({ checkpointsOpen: open ?? !this.state.checkpointsOpen });
  }

  /**
   * Ask about going back to before message `itemId` of the open chat: the window that says what would change opens, and
   * nothing changes until the person presses Go back in it. `label` names the saved point it was picked from. Without an
   * item the window closes.
   */
  askGoBack(itemId?: string, label?: string): void {
    const convId = this.state.conv?.id;
    this.set({ goBack: itemId && convId ? { convId, itemId, ...(label ? { label } : {}) } : undefined });
  }

  /** Go back to before message `itemId`, and put its words back in the message box when that is empty. */
  async goBack(itemId: string, choice?: RewindChoice): Promise<RewindOutcome> {
    const convId = this.state.conv?.id;
    const item = this.state.conv?.items.find((i) => i.id === itemId);
    const r = await this.rewindToMessage(itemId, choice);
    // One sent with files or pictures is not half brought back: its words alone could go out without them.
    if (r.ok && item?.kind === "user" && !item.attachments?.length && this.state.conv?.id === convId && !(await this.draftOf(convId).catch(() => "x")).trim()) {
      this.set({ prefill: { text: item.text, n: (this.state.prefill?.n ?? 0) + 1 } });
    }
    return r;
  }

  /** Undo the last going back; the words it put in the message box come out again if they still stand there alone. */
  async undoGoBack(): Promise<UndoOutcome> {
    const itemId = this.state.conv?.replayUndo?.itemId;
    const r = await this.undoRewind();
    const conv = this.state.conv;
    const item = r.ok ? conv?.items.find((i) => i.id === itemId) : undefined;
    if (item?.kind === "user" && (await this.draftOf(conv?.id).catch(() => "")).trim() === item.text.trim()) await this.lookInBox({ text: item.text });
    return r;
  }

  /**
   * "Add a checkpoint": name the point the open chat is at now, so the picker lists it. A point that already has one is
   * renamed instead. It is kept with the chat on this device and changes nothing else; refused while a run goes.
   */
  async addCheckpoint(label?: string): Promise<{ ok: true; mark: ChatMark; renamed: boolean } | { ok: false; error: string }> {
    let res: AddMarkResult | undefined;
    try {
      await this.editConv((c) => {
        res = addMark(c, label, { id: partId("mark"), now: Date.now() });
        if (!res.ok) return false;
      });
    } catch (e) {
      return { ok: false, error: errMessage(e) };
    }
    const r = res as AddMarkResult | undefined;
    if (!r?.ok) return { ok: false, error: "Send a first message, then save the point." };
    return r;
  }

  /** Forget a named checkpoint of the open chat. Nothing else changes: no file, no turn. */
  async forgetCheckpoint(id: string): Promise<boolean> {
    let ok = false;
    try {
      await this.editConv((c) => {
        ok = removeMark(c, id);
        if (!ok) return false;
      });
    } catch (e) {
      this.set({ error: errMessage(e) });
      return false;
    }
    return ok;
  }

  /** Open Replay's scrubber at a turn of the open chat (from a step row), at one of its steps; it only looks. */
  focusReplay(focus: { turn: number; step?: string; rewind?: boolean }): void {
    const conv = this.state.conv;
    if (!conv || !this.replayEnabled()) return;
    this.set({ replayFocus: { convId: conv.id, ...focus, n: (this.state.replayFocus?.n ?? 0) + 1 } });
  }

  /** Replay's "world at this step": the chat's files as they were at a turn or step, read from the kept copies only. */
  replayWorld(conv: Conversation, cut: WorldCut, cache?: WorldCache): Promise<WorldAt> {
    const store = this.platform.store;
    return worldAt({ get: store.get.bind(store) }, conv, this.state.runs, cut, cache ? { cache } : {});
  }

  /**
   * Replay's "Read the file now": read one file the chat changed again, through the app's own read action in Read mode,
   * and say whether the disk still matches how the runs left it. Only reads get through; nothing is written.
   */
  replayReadNow(conv: Conversation, label: string, cache?: WorldCache): Promise<DiskRead> {
    const p = this.platform;
    const store = p.store;
    return readOnDisk({ invoke: p.invoke.bind(p), ...(typeof p.listTools === "function" ? { listTools: p.listTools.bind(p) } : {}), store: { get: store.get.bind(store) } }, conv, label, cache ? { cache } : {});
  }

  /**
   * Replay's "Show beside in the Editor": what a rewind to the world view's point would do to one workspace file, from
   * the file as it is on disk now (one read, reads only), shown read-only in the Editor in a pane beside the chat
   * (core/replay-ghost.ts). Nothing is written; rewinding stays on Replay's own buttons.
   */
  async replayGhost(conv: Conversation, label: string, cut: WorldCut, cache?: WorldCache): Promise<GhostSent> {
    if (!this.replayEnabled()) return { ok: false, error: "Replay is off." };
    const at = await this.replayWorld(conv, cut, cache);
    const f = at.files.find((x) => x.label === label);
    if (!f) return { ok: false, error: "This chat kept no copy of that file." };
    const p = this.platform;
    const store = p.store;
    const ctx = this.mini.context ? { workspace: this.mini.context.workspace, project: this.mini.context.project } : undefined;
    const g = await ghostRewind({ invoke: p.invoke.bind(p), ...(typeof p.listTools === "function" ? { listTools: p.listTools.bind(p) } : {}), store: { get: store.get.bind(store) } },
      conv, at, f, { ...(cache ? { cache } : {}), ...(ctx ? { context: ctx } : {}) });
    if (!g.ok) return { ok: false, error: g.reason, ...(g.same ? { same: true } : {}) };
    // The lab may have gone off, or another chat opened, while the file was read: then nothing is sent.
    if (!this.replayEnabled() || this.state.conv?.id !== conv.id) return { ok: false, error: "Nothing was shown: Replay was turned off or the chat changed." };
    const sent = await sendReviewToEditor(this, g.review);
    return sent.ok ? { ok: true, text: ghostShownText(g, sent.status === "duplicate") } : { ok: false, error: sent.error };
  }

  /** Replay's "What this chat keeps": each run's kept copies and their size, read from the store only. */
  replayKept(conv: Conversation): Promise<KeptCopies> {
    const store = this.platform.store;
    return keptCopies({ get: store.get.bind(store) }, conv);
  }

  /** What letting go of one run's copies would cost, checked first. Reads only. */
  async replayLetGoCheck(conv: Conversation, checkpointId: string): Promise<{ ok: true; scope: LetGoScope } | { ok: false; reason: string }> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    const store = this.platform.store;
    return letGoScope({ get: store.get.bind(store) }, conv, checkpointId);
  }

  /**
   * The last let-go in this chat, so its Undo outlasts the view: closing and opening Replay again still offers it. Held
   * in memory until another message is sent in the chat (its items change), the lab goes off or the Agent closes.
   */
  private replayLetGoLast: { convId: string; items: number; done: LetGoDone } | undefined;

  /** The let-go Undo can still take back in this chat, or undefined. */
  replayLetGoHeld(conv: Conversation): LetGoDone | undefined {
    const l = this.replayLetGoLast;
    if (!l || !this.replayEnabled() || l.convId !== conv.id || l.items !== conv.items.length) return undefined;
    return l.done;
  }

  private replayLetGoKeep(conv: Conversation, done: LetGoDone | undefined): void {
    this.replayLetGoLast = done ? { convId: conv.id, items: conv.items.length, done } : undefined;
  }

  /**
   * Let go of one run's kept copies, on the person's press: their texts leave the store, what they were about stays, and
   * nothing on disk changes. Refused while a run is going and while Undo rewind needs them; `undo` puts them back.
   */
  async replayLetGo(conv: Conversation, checkpointId: string): Promise<LetGoResult> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    if (this.state.conv?.id !== conv.id) return { ok: false, reason: "Open this chat first." };
    if (replayLocked(this.state)) return { ok: false, reason: "Wait for the run to finish first." };
    const r = await letGoCopies({ store: this.platform.store, edit: (fn) => this.editConv((c) => (fn(c) === false ? false : undefined)) }, this.state.conv, checkpointId, Date.now());
    if (r.ok && this.state.conv) this.replayLetGoKeep(this.state.conv, { undos: [r.undo], copies: r.copies, bytes: r.bytes });
    return r;
  }

  /** What letting go of every copy from before turn `before` would cost, checked first. Reads only. */
  async replayLetGoBeforeCheck(conv: Conversation, before: number): Promise<{ ok: true; scope: LetGoBeforeScope } | { ok: false; reason: string }> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    const store = this.platform.store;
    return letGoBeforeScope({ get: store.get.bind(store) }, conv, before);
  }

  /**
   * Let go of every copy kept from the turns before `before`, on the person's second press, refused unless the runs are
   * the ones they were shown (`seen`). Same limits as one run's let-go; Undo puts them all back.
   */
  async replayLetGoBefore(conv: Conversation, before: number, seen: readonly string[]): Promise<{ ok: true; done: LetGoDone } | { ok: false; reason: string }> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    if (this.state.conv?.id !== conv.id) return { ok: false, reason: "Open this chat first." };
    if (replayLocked(this.state)) return { ok: false, reason: "Wait for the run to finish first." };
    const r = await letGoCopiesBefore({ store: this.platform.store, edit: (fn) => this.editConv((c) => (fn(c) === false ? false : undefined)) }, this.state.conv, before, seen, Date.now());
    if (r.ok && this.state.conv) this.replayLetGoKeep(this.state.conv, r.done);
    return r;
  }

  /** Undo a let-go (one run's, or every run's before a turn): the copies are kept again, as they were, while their checkpoints are still there. */
  async replayUndoLetGo(conv: Conversation, undo: LetGoUndo | readonly LetGoUndo[]): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    if (this.state.conv?.id !== conv.id) return { ok: false, reason: "Open this chat first." };
    if (replayLocked(this.state)) return { ok: false, reason: "Wait for the run to finish first." };
    const undos = Array.isArray(undo) ? undo : [undo as LetGoUndo];
    const r = await undoLetGoAll({ store: this.platform.store, edit: (fn) => this.editConv((c) => (fn(c) === false ? false : undefined)) }, undos);
    const held = this.replayLetGoLast?.done.undos;
    if (r.ok && held && held.length === undos.length && held.every((u, i) => u.checkpointId === undos[i]?.checkpointId && u.at === undos[i]?.at)) this.replayLetGoLast = undefined;
    return r;
  }

  /**
   * Replay's "Take back this step", checked first: which of the step's files would go back to how they were just before
   * it, which a later step changed again (left alone), and what the checked restore would do. Reads only.
   */
  async replayStepCheck(conv: Conversation, stepId: string): Promise<{ ok: true; scope: StepTakeBack; plan: RewindFilesResult } | { ok: false; reason: string }> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    const r = stepTakeBackScope(conv, this.state.runs, stepId);
    if (!r.ok) return r;
    return { ok: true, scope: r.scope, plan: await checkTakeBack(this.platform, conv, r.scope) };
  }

  /**
   * Take back one step's file changes, on the person's press: only the files no later step changed again, each checked
   * on disk first and left alone if it changed since. The chat and every other step stay as they are.
   */
  async replayTakeBackStep(conv: Conversation, stepId: string): Promise<{ ok: true; scope: StepTakeBack; result: RewindFilesResult } | { ok: false; reason: string }> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    if (this.state.conv?.id !== conv.id) return { ok: false, reason: "Open this chat first." };
    if (replayLocked(this.state)) return { ok: false, reason: "Wait for the run to finish first." };
    const r = stepTakeBackScope(this.state.conv, this.state.runs, stepId);
    if (!r.ok) return r;
    if (!r.scope.files.length) return { ok: false, reason: "Nothing this step changed can go back on its own." };
    const open = this.state.conv;
    const result = await takeBackStep(this.whenAllowed(), open, r.scope);
    void this.replayLeash(open.id, stepsOfFiles(open, r.scope.files, result.changed, snapshotLabel));
    await this.replayTell(open, { how: "back", where: { kind: "before", title: r.scope.step.title, turn: r.scope.step.turn }, files: result.changed });
    await this.replayKeepStepUndo(open, stepUndoRecord(open, { kind: "step", stepId, title: r.scope.step.title, turn: r.scope.step.turn, files: r.scope.files, changed: result.changed }));
    return { ok: true, scope: r.scope, result };
  }

  /** Undo a take-back: the files it put back (`changed`) are written again as the step left them, if still untouched. */
  async replayUndoStep(conv: Conversation, scope: StepTakeBack, changed: readonly string[]): Promise<ReapplyResult> {
    if (replayLocked(this.state) || this.state.conv?.id !== conv.id) return { changed: [], skipped: [], errors: ["Wait for the run to finish first."] };
    const gone = this.replayStepUndoneAlready("step", scope.step.id);
    if (gone) return { changed: [], skipped: [], errors: [gone] };
    await this.replayDropStepUndo("step", scope.step.id);
    const res = await undoTakeBack(this.whenAllowed(), conv, scope, changed);
    await this.replayTell(conv, { how: "again", files: res.changed });
    return res;
  }

  /**
   * Replay's "Rewind files to here" at a step, checked first: every file a later step of the chat changed, as it was
   * right after that step, and what stays (outside Mini, no kept copy, files changed since). Reads only.
   */
  async replayToStepCheck(conv: Conversation, stepId: string): Promise<{ ok: true; scope: RewindToStep; plan: RewindFilesResult; apps: AppTakeBackCheck } | { ok: false; reason: string }> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    const r = rewindToStepScope(conv, this.state.runs, stepId);
    if (!r.ok) return r;
    const plan = await checkRewindToStep(this.platform, conv, r.scope);
    return { ok: true, scope: r.scope, plan, apps: await checkAppTakeBacks(this.platform, conv, this.state.runs, r.scope) };
  }

  /**
   * Put the chat's files back as they were right after a step, on the person's press: each file checked on disk first
   * and left alone if it changed since. The chat and its turns stay as they are.
   */
  async replayToStep(conv: Conversation, stepId: string, choice: { apps?: readonly string[] } = {}): Promise<{ ok: true; scope: RewindToStep; result: RewindFilesResult; apps?: AppTakeBackRun } | { ok: false; reason: string }> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    if (this.state.conv?.id !== conv.id) return { ok: false, reason: "Open this chat first." };
    if (replayLocked(this.state)) return { ok: false, reason: "Wait for the run to finish first." };
    const open = this.state.conv;
    const r = rewindToStepScope(open, this.state.runs, stepId);
    if (!r.ok) return r;
    // Only steps the person left ticked, checked again now: a step its app can no longer take back is not run.
    const want = new Set(choice.apps ?? []);
    const apps = want.size ? (await checkAppTakeBacks(this.platform, open, this.state.runs, r.scope)).ready.filter((a) => want.has(a.id)) : [];
    if (!r.scope.files.length && !apps.length) return { ok: false, reason: want.size ? "No later step can go back through its app any more." : "No file a later step changed can go back." };
    const result: RewindFilesResult = r.scope.files.length
      ? await rewindToStep(this.whenAllowed(), open, r.scope)
      : { checkpointId: `replay-to-step:${stepId}`, plan: [], restored: 0, deleted: 0, skipped: 0, conflicts: [], errors: [], changed: [] };
    const ran = apps.length ? await runAppTakeBacks(this.whenAllowed(), open, apps, () => this.replayStopReason(open.id)) : undefined;
    void this.replayLeash(open.id, [...stepsOfFiles(open, r.scope.files, result.changed, snapshotLabel), ...stepsOfApps(this.state.runs, ran?.done ?? [])]);
    await this.replayTell(open, { how: "back", where: { kind: "after", title: r.scope.step.title, turn: r.scope.step.turn }, files: result.changed, steps: toldSteps(ran?.done) });
    await this.replayKeepStepUndo(open, stepUndoRecord(open, { kind: "to-step", stepId, title: r.scope.step.title, turn: r.scope.step.turn, files: r.scope.files, changed: result.changed, ...(ran ? { apps: ran.done } : {}) }));
    return { ok: true, scope: r.scope, result, ...(ran ? { apps: ran } : {}) };
  }

  /** Why a run of take-backs or undos must stop before its next step, or undefined to go on. */
  private replayStopReason(convId: string): string | undefined {
    if (!this.replayEnabled()) return "Replay was turned off.";
    if (this.state.conv?.id !== convId) return "The chat was closed.";
    if (replayLocked(this.state)) return "Wait for the run to finish first.";
    return undefined;
  }

  /** Undo the app take-backs of a rewind to a step (`done`), last taken back first, each on the app's own way back. */
  async replayUndoToStepApps(conv: Conversation, done: readonly AppTakeBackDone[]): Promise<AppUndoRun> {
    const twice = done.find((d) => this.replayStepUndone.has(`app:${d.id}`));
    if (twice) return { undone: [], left: [], stopped: { id: twice.id, title: twice.title, turn: twice.turn, why: "refused", reason: "That was already undone from the note under the chat." } };
    const r = stepUndoLadder(this.state.conv).find((x) => x.kind === "to-step" && x.apps?.some((a) => done.some((d) => d.id === a.id)));
    if (r) await this.replayDropStepUndo("to-step", r.stepId);
    const res = await undoAppTakeBacks(this.whenAllowed(), conv, done, () => this.replayStopReason(conv.id));
    await this.replayTell(conv, { how: "again", steps: res.undone });
    return res;
  }

  /** Undo a rewind to a step: the files it put back (`changed`) are written again as the chat left them, if still untouched. */
  async replayUndoToStep(conv: Conversation, scope: RewindToStep, changed: readonly string[]): Promise<ReapplyResult> {
    if (!this.replayEnabled()) return { changed: [], skipped: [], errors: ["Replay is off."] };
    if (replayLocked(this.state) || this.state.conv?.id !== conv.id) return { changed: [], skipped: [], errors: ["Wait for the run to finish first."] };
    const gone = this.replayStepUndoneAlready("to-step", scope.step.id);
    if (gone) return { changed: [], skipped: [], errors: [gone] };
    await this.replayDropStepUndo("to-step", scope.step.id);
    const res = await undoRewindToStep(this.whenAllowed(), conv, scope, changed);
    await this.replayTell(conv, { how: "again", files: res.changed });
    return res;
  }

  /**
   * Replay's take-back for a step with no kept file copy, checked first: the app's own way back that its answer named,
   * looked up in the catalog (same app, nothing that sends data out). Reads only.
   */
  async replayInverseCheck(conv: Conversation, stepId: string): Promise<StepInverseScope> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    return stepInverseScope(this.platform, conv, this.state.runs, stepId);
  }

  /**
   * Take one step back through its app, on the person's press: the scope is checked again against the open chat, then
   * the app's own action runs once. The chat and every other step stay as they are.
   */
  async replayInverseRun(conv: Conversation, stepId: string): Promise<{ ok: true; scope: StepInverse; outcome: InverseOutcome } | { ok: false; reason: string }> {
    if (!this.replayEnabled()) return { ok: false, reason: "Replay is off." };
    if (this.state.conv?.id !== conv.id) return { ok: false, reason: "Open this chat first." };
    if (replayLocked(this.state)) return { ok: false, reason: "Wait for the run to finish first." };
    const r = await stepInverseScope(this.platform, this.state.conv, this.state.runs, stepId);
    if (!r.ok) return r;
    const open = this.state.conv;
    const outcome = await runInverse(this.whenAllowed(), open, r.scope, r.scope.hint, "take-back");
    if (outcome.status === "done" && !outcome.unchanged) void this.replayLeash(open.id, stepsOfApps(this.state.runs, [{ scope: r.scope }]));
    if (outcome.status === "done" && !outcome.unchanged) await this.replayTell(open, { how: "back", steps: [{ title: r.scope.step.title, turn: r.scope.step.turn, appName: r.scope.appName }] });
    if (outcome.status === "done") await this.replayKeepStepUndo(open, stepUndoRecord(open, { kind: "inverse", stepId, title: r.scope.step.title, turn: r.scope.step.turn, appName: r.scope.appName, from: r.scope.hint.action, again: outcome.again }));
    return { ok: true, scope: r.scope, outcome };
  }

  /** Undo a take-back through the app: its own way back from the take-back (`again`), run once on the person's press. */
  async replayInverseUndo(conv: Conversation, scope: StepInverse, again: UndoHint): Promise<InverseOutcome> {
    if (!this.replayEnabled()) return { status: "refused", reason: "Replay is off." };
    if (replayLocked(this.state) || this.state.conv?.id !== conv.id) return { status: "refused", reason: "Wait for the run to finish first." };
    const gone = this.replayStepUndoneAlready("inverse", scope.step.id);
    if (gone) return { status: "refused", reason: gone };
    await this.replayDropStepUndo("inverse", scope.step.id);
    const ok = await wayBack(this.platform, scope.hint.action, again, scope.appName);
    if (!ok.ok) return { status: "refused", reason: ok.reason };
    const out = await runInverse(this.whenAllowed(), conv, scope, again, "undo");
    if (out.status === "done" && !out.unchanged) await this.replayTell(conv, { how: "again", steps: [{ title: scope.step.title, turn: scope.step.turn, appName: scope.appName }] });
    return out;
  }

  /**
   * Replay's "Show over the note": open Notes beside the chat at the note a checked take-back would change, asking it to
   * draw what taking the step back would do there (core/replay-note-look.ts). Only ids and a time go to Notes, never note
   * text; Notes only draws. Nothing is taken back, written or sent; that stays on the take-back's own presses.
   */
  replayNoteLook(conv: Conversation, scope: StepInverse): GhostSent {
    if (!this.replayEnabled()) return { ok: false, error: "Replay is off." };
    if (this.state.conv?.id !== conv.id) return { ok: false, error: "Open this chat first." };
    const params = noteLookOf(scope);
    if (!params) return { ok: false, error: "Notes can't draw this way back over the note." };
    const context = worksElsewhere(conv, this.mini.context);
    try {
      this.mini.ui.openView({ app: NOTES_APP_ID, view: "main", slot: "pane", params, ...(context ? { context } : {}) } as never);
    } catch {
      return { ok: false, error: "Notes could not be opened here." };
    }
    return { ok: true, text: NOTE_LOOK_SENT };
  }

  /**
   * Tell the agent, with the next message, what a step take-back or its Undo changed (core/replay-tell.ts): the chat is not
   * cut by these, so without a word the agent would go on from files and notes that are no longer as it left them.
   */
  private async replayTell(conv: Conversation, what: TellTakeBack): Promise<void> {
    if (!what.files?.length && !what.steps?.length) return;
    if (this.state.conv?.id !== conv.id) return;
    try {
      await this.editConv((c) => { tellTakeBack(c, what); });
    } catch {
      // A run started meanwhile; the person still sees what changed, and the agent reads the files when it needs them.
    }
  }

  /** Step take-backs whose Undo already ran from the note under the chat (by kind and step), so a panel's Undo can't run it twice. */
  private replayStepUndone = new Set<string>();

  private replayStepUndoneAlready(kind: StepUndoKind, stepId: string): string | undefined {
    return this.replayStepUndone.has(`${kind}:${stepId}`) ? "That was already undone from the note under the chat." : undefined;
  }

  /** Keep the Undo of a step take-back that just ran on top of the chat's ladder (earlier ones stay below it); one that put nothing back adds nothing. */
  private async replayKeepStepUndo(conv: Conversation, rec: ReturnType<typeof stepUndoRecord>): Promise<void> {
    if (!rec || this.state.conv?.id !== conv.id) return;
    this.replayStepUndone.delete(`${rec.kind}:${rec.stepId}`);
    for (const a of rec.apps ?? []) this.replayStepUndone.delete(`app:${a.id}`);
    try {
      await this.editConv((c) => { pushStepUndo(c, rec); });
    } catch {
      // The chat could not be saved (a run started): the panel's own Undo still works while it is open.
    }
  }

  /** Take this take-back off the chat's ladder, wherever it is (its panel's Undo is running it); the next newest comes up. */
  private async replayDropStepUndo(kind: StepUndoKind, stepId: string): Promise<void> {
    const r = stepUndoLadder(this.state.conv).find((x) => x.kind === kind && x.stepId === stepId);
    if (!r) return;
    try {
      await this.editConv((c) => (dropStepUndo(c, r.id) ? undefined : false));
    } catch {
      // A run started meanwhile; the record stays, and the panel's Undo goes on.
    }
  }

  /** The step take-back Undo can put back now, kept with the open chat (Replay on, nothing sent since, nothing running). */
  replayStepUndoReady(): ReturnType<typeof liveStepUndo> {
    if (!this.replayEnabled() || replayLocked(this.state)) return undefined;
    return liveStepUndo(this.state.conv);
  }

  /** How many earlier take-backs wait below the one the note offers: each comes up in turn once the newer one is undone. */
  replayStepUndoEarlier(): number {
    if (!this.replayStepUndoReady()) return 0;
    return Math.max(0, stepUndoLadder(this.state.conv).length - 1);
  }

  /**
   * The note's Undo for the newest step take-back, on the person's press: the record is taken off the chat's ladder
   * first, so a second press can't run it again and the one before it comes up, then each app's way back and each file
   * goes back through the same checked paths as the panel's Undo. Answers what it did, in one line.
   */
  async replayUndoStepFromNote(): Promise<string> {
    const conv = this.state.conv;
    if (!this.replayEnabled()) return "Replay is off.";
    if (!conv || replayLocked(this.state)) return "Wait for the run to finish first.";
    const r = liveStepUndo(conv);
    if (!r) return "There is nothing to undo any more.";
    try {
      let took = false;
      await this.editConv((c) => {
        if (c.replayStepUndo?.id !== r.id) return false;
        took = dropStepUndo(c, r.id);
        return took ? undefined : false;
      });
      if (!took) return "There is nothing to undo any more.";
    } catch (e) {
      return errMessage(e);
    }
    this.replayStepUndone.add(`${r.kind}:${r.stepId}`);
    for (const a of r.apps ?? []) this.replayStepUndone.add(`app:${a.id}`);
    const open = this.state.conv ?? conv;
    try {
      const done = await runStepUndo(this.whenAllowed(), open, r, () => this.replayStopReason(open.id));
      const inverse = done.inverse?.status === "done" && !done.inverse.unchanged && r.inverse ? [{ title: r.title, turn: r.turn, appName: r.inverse.appName }] : [];
      await this.replayTell(open, { how: "again", files: done.files?.changed, steps: [...(done.apps?.undone ?? []), ...inverse] });
      return stepUndoneLine(done);
    } catch (e) {
      return stepUndoneLine({ error: errMessage(e) });
    }
  }

  /** Forget the chat's step Undos, the earlier ones too (the person dismissed the note). Nothing is written. */
  async replayForgetStepUndo(): Promise<void> {
    if (!(this.state.conv?.replayStepUndo || this.state.conv?.replayStepUndoEarlier) || replayLocked(this.state)) return;
    await this.editConv((c) => (forgetStepUndos(c) ? undefined : false)).catch(() => undefined);
  }

  /**
   * Opened from a step of the run inspector's trace (view params `conversationId` and `replay`): Replay's scrubber at that
   * step of the open chat, as a step row of the run view would open it. It only looks; a rewind still needs the
   * scrubber's own press. Says why when it can't (a run going, the step no longer in this chat's turns).
   */
  applyReplayParams(params: unknown): void {
    const l = parseReplayLaunch(params);
    if (!l || !this.replayEnabled()) return;
    const conv = this.state.conv;
    if (!conv || conv.id !== (params as { conversationId?: unknown }).conversationId) return;
    const at = replayStepIn(conv, this.state.runs[l.runId], l.stepId);
    if (!at) { this.set({ error: "That step is no longer in this chat's turns, so Replay can't open at it." }); return; }
    if (replayLocked(this.state)) { this.set({ error: "Wait for the run to finish first." }); return; }
    this.focusReplay({ turn: at.turn, step: at.step, ...(l.rewind && !at.last ? { rewind: true } : {}) });
  }

  /**
   * Opened from a rewind tick in the Trust ledger (view params `replay: { runId, from: "ledger" }`, core/replay-ledger.ts):
   * the run's chat, with Replay's scrubber at the run's turn and the world view at its last tool step. A run a rewind set
   * aside is named with its branch, which is never switched to here. It only looks; a rewind still needs Replay's own
   * presses. Says why when it can't. False when the params are not this hand-off.
   */
  async openReplayRun(params: unknown): Promise<boolean> {
    const l = parseReplayRunLaunch(params);
    if (!l) return false;
    if (!this.replayEnabled()) { this.set({ error: RUN_WORDS.off }); return true; }
    const run = await topRun(l.runId, (id) => this.store.getRun(id));
    if (!run) { this.set({ error: RUN_WORDS.gone }); return true; }
    const convId = chatOfRun(run);
    const shown = this.state.conv?.id === convId || (await this.open(convId).catch(() => false));
    const conv = this.state.conv;
    if (!shown || conv?.id !== convId) { this.set({ error: RUN_WORDS.chat }); return true; }
    if (!this.replayEnabled()) { this.set({ error: RUN_WORDS.off }); return true; }
    if (replayLocked(this.state)) { this.set({ error: RUN_WORDS.busy }); return true; }
    const place = placeOfRun(conv, run);
    if (place.kind === "branch") {
      // Laid out read only where it stands; switching to it waits for the person's press.
      if (!(await this.openReplayPeek(place.id, run.id)) && !this.state.error) this.set({ error: RUN_WORDS.branch(place.label) });
    } else if (place.kind === "gone") this.set({ error: RUN_WORDS.left });
    else this.focusReplay({ turn: place.turn, ...(place.step ? { step: place.step } : {}) });
    return true;
  }

  /**
   * Replay: look at a branch of the open chat a rewind set aside, without switching to it (core/replay-peek.ts). Reads the
   * branch's runs for the look only; the chat, its branch and `state.runs` stay as they are. False when it can't open.
   */
  async openReplayPeek(branchId: string, runId?: string): Promise<boolean> {
    const conv = this.state.conv;
    if (!conv || !this.replayEnabled()) return false;
    if (!branchView(conv, branchId)) { this.set({ error: PEEK_WORDS.gone }); return false; }
    const runs: Record<string, Run> = {};
    for (const id of branchRunIds(conv, branchId).slice(-PEEK_RUNS_READ)) {
      const r = this.state.runs[id] ?? (await this.store.getRun(id).catch(() => undefined));
      if (r) runs[id] = r;
    }
    if (this.state.conv?.id !== conv.id || !this.replayEnabled()) return false;
    this.set({ replayPeek: { convId: conv.id, branchId, ...(runId ? { runId } : {}), runs, n: (this.state.replayPeek?.n ?? 0) + 1 } });
    return true;
  }

  /**
   * The look's See its files, on the person's press: each file a set-aside step changed, as it was right after that step,
   * against how the branch went on to leave it and against the thread on screen (core/replay-peek-files.ts). Reads only
   * the kept copies; nothing is written or switched. Undefined while no look is open, with the lab off, or for a step
   * that changed no kept files.
   */
  async replayPeekFiles(stepId: string, cache?: WorldCache): Promise<PeekStepFiles | undefined> {
    const p = this.state.replayPeek;
    const conv = this.state.conv;
    if (!p || !conv || conv.id !== p.convId || !this.replayEnabled()) return undefined;
    const store = this.platform.store;
    if (!cache) return peekStepFiles({ get: store.get.bind(store) }, conv, p.branchId, stepId, p.runs, this.state.runs);
    const failed: WorldCache = new Map();
    const get = async <T,>(key: string) => {
      try {
        return await store.get<T>(key);
      } catch (error) {
        const entry = cache.get(key);
        if (entry) failed.set(key, entry);
        throw error;
      }
    };
    try {
      const files = await peekStepFiles({ get }, conv, p.branchId, stepId, p.runs, this.state.runs, { cache });
      return files && failed.size ? { ...files, retryable: true } : files;
    } finally {
      // A rejected read is unavailable for this look, not a confirmed missing copy.
      // Keep in-flight reads coalesced, but let an explicit retry or reopening try again.
      for (const [key, entry] of failed) if (cache.get(key) === entry) cache.delete(key);
    }
  }

  /** Close the look at a set-aside branch; nothing was changed. */
  closeReplayPeek(): void {
    if (this.state.replayPeek) this.set({ replayPeek: undefined });
  }

  /**
   * The look's Switch to this branch, on the person's press: the chat moves to that branch (the existing switch, refused
   * while a run goes), Replay opens at the run it was looked at for, and Switch back is kept until the chat moves on.
   */
  async replayPeekSwitch(): Promise<boolean> {
    const p = this.state.replayPeek;
    const conv = this.state.conv;
    if (!p || !conv || conv.id !== p.convId || !this.replayEnabled()) return false;
    if (replayLocked(this.state)) { this.set({ error: PEEK_WORDS.busy }); return false; }
    const from = conv.activeBranchId ?? MAIN_BRANCH_ID;
    const labelOf = (id: string) => (conv.branches?.find((b) => b.id === id)?.label ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || "the branch you were on";
    const fromLabel = labelOf(from);
    const toLabel = labelOf(p.branchId);
    if (!(await this.switchChatBranch(p.branchId))) return false;
    const now = this.state.conv;
    if (!now || now.id !== p.convId) return false;
    this.set({ replayPeek: undefined, replayPeekBack: { convId: now.id, from, fromLabel, to: p.branchId, toLabel, items: now.items.length, n: (this.state.replayPeekBack?.n ?? 0) + 1 } });
    const run = p.runId ? this.state.runs[p.runId] ?? p.runs[p.runId] : undefined;
    const place = run ? placeOfRun(now, run) : undefined;
    if (place?.kind === "turn") this.focusReplay({ turn: place.turn, ...(place.step ? { step: place.step } : {}) });
    return true;
  }

  /** The look's Switch back while it can still run: same chat, still on that branch, no message since. */
  replayPeekBackReady(): UiState["replayPeekBack"] {
    const b = this.state.replayPeekBack;
    const conv = this.state.conv;
    if (!b || !conv || conv.id !== b.convId || !this.replayEnabled()) return undefined;
    if ((conv.activeBranchId ?? MAIN_BRANCH_ID) !== b.to || conv.items.length !== b.items) return undefined;
    if (!conv.branches?.some((x) => x.id === b.from)) return undefined;
    return b;
  }

  /** Switch back to the branch the person was on before the look's switch, on their press. Says what happened. */
  async replayPeekSwitchBack(): Promise<string> {
    const b = this.replayPeekBackReady();
    if (!b) return "Switch back is no longer possible.";
    if (replayLocked(this.state)) return PEEK_WORDS.busy;
    const ok = await this.switchChatBranch(b.from);
    if (!ok) return "Could not switch back.";
    this.set({ replayPeekBack: undefined, error: undefined });
    return PEEK_WORDS.back(b.fromLabel);
  }

  /** Put the Switch back note away; the chat stays on the branch it is on. */
  dismissReplayPeekBack(): void {
    if (this.state.replayPeekBack) this.set({ replayPeekBack: undefined });
  }

  // ---------------------------------------------------------------- v2: pinned context, rules, templates, mentions

  async pinContext(item: Omit<PinnedContextItem, "id" | "addedAt">): Promise<void> {
    if (!item.content?.trim()) throw new Error("There is nothing to pin.");
    await this.editConv((c) => {
      const list = c.pinnedContext ?? [];
      if (list.length >= MAX_PINS) throw new Error(`A chat can pin at most ${MAX_PINS} items; unpin one first.`);
      c.pinnedContext = [...list, { ...item, label: item.label.trim().slice(0, 120) || "Pinned", id: partId("pin"), addedAt: Date.now() }];
    });
  }

  /**
   * Changes what a chat keeps of its summarized messages: a line gets `text`, goes without it, or `text` alone is added.
   * `was` is the line as the person saw it, so that a summary made since is never changed by mistake.
   */
  async changeKeptLine(id: string, o: { line?: number; was?: string; text?: string }): Promise<void> {
    const text = o.text?.replace(/\s+/g, " ").trim().slice(0, 500);
    if (o.line === undefined && !text) return;
    await this.editConv((c) => {
      if (o.line !== undefined && keptLines(c.history)?.[o.line] !== o.was) throw new Error("These notes have changed since. Look at them again.");
      const own = editKept(c.history, o.line === undefined ? { add: [text!] } : text ? { change: [{ line: o.line, text }] } : { drop: [o.line] }, c.tune?.own);
      if (!own) return false;
      c.tune = { ...c.tune, own };
    }, id);
  }

  async unpinContext(id: string): Promise<void> {
    await this.editConv((c) => {
      if (!c.pinnedContext?.some((p) => p.id === id)) return false;
      const rest = c.pinnedContext.filter((p) => p.id !== id);
      if (rest.length) c.pinnedContext = rest;
      else delete c.pinnedContext;
    });
  }

  async addPermissionRule(rule: Omit<PermissionRule, "id" | "createdAt">): Promise<void> {
    if (!rule.actionPattern?.trim()) throw new Error("A rule needs an action pattern.");
    await this.editConv((c) => {
      const list = c.permissionRules ?? [];
      if (list.length >= MAX_RULES) throw new Error(`A chat can hold at most ${MAX_RULES} rules; remove one first.`);
      c.permissionRules = [...list, { ...rule, actionPattern: rule.actionPattern.trim(), id: partId("rule"), createdAt: Date.now() }];
    });
  }

  /** Workspace-wide rules (core/workspace-rules.ts): every chat's runs in this workspace take them in, next to the chat's own. */
  async refreshWorkspaceRules(): Promise<void> {
    this.set({ workspaceRules: await readWorkspaceRules(this.platform.store) });
  }

  async addWorkspaceRule(rule: Omit<PermissionRule, "id" | "createdAt" | "scope">): Promise<void> {
    this.set({ workspaceRules: await addWorkspaceRule(this.platform.store, rule, partId("rule")) });
  }

  async removeWorkspaceRule(id: string): Promise<void> {
    this.set({ workspaceRules: await removeWorkspaceRule(this.platform.store, id) });
  }

  async removePermissionRule(id: string): Promise<void> {
    await this.editConv((c) => {
      if (!c.permissionRules?.some((r) => r.id === id)) return false;
      const rest = c.permissionRules.filter((r) => r.id !== id);
      if (rest.length) c.permissionRules = rest;
      else delete c.permissionRules;
    });
  }

  async refreshSchedules() {
    this.set({ schedules: await this.store.listSchedules() });
  }

  async changeSchedule(id: string, enabled?: boolean) {
    const schedule = (await this.store.listSchedules()).find(s => s.id === id);
    if (!schedule) return;
    const row = async () => void (enabled === undefined ? await this.store.deleteSchedule(id)
      : await this.store.saveSchedule({ ...schedule, enabled, nextRunAt: enabled ? nextRun(schedule.expression, Date.now(), schedule.timeZone) : schedule.nextRunAt }));
    // a bot's schedule is its trigger: Pause and Resume switch the trigger, which the host follows
    if (schedule.bot) await this.changeBotSchedules(schedule.chatId, async () => {
      await row();
      await this.store.modifyConversation(schedule.chatId, chat => { chat.botTriggers = enabled === undefined ? chat.botTriggers?.filter(t => t.id !== id) : chat.botTriggers?.map(t => (t.id === id ? { ...t, enabled } : t)); });
    });
    else await row();
    if (schedule.bot) await registerBotSchedules(this.mini);
    await this.refreshSchedules();
    await this.scheduler?.tick();
    this.announce();
  }

  /**
   * Change when a chat's schedule runs and what it asks. `when` is plain words ("weekdays at 9:00"), `every 30m` or five cron
   * fields. A bot's is its trigger, and changes with its row; its next run is kept while its time is.
   */
  async editSchedule(id: string, o: { when: string; prompt: string }): Promise<void> {
    const expression = expressionOf(o.when), prompt = o.prompt.trim();
    if (!expression) throw new Error("Mini can't read that as a time.");
    if (!prompt) throw new Error("Say what to run.");
    const read = async () => {
      const row = (await this.store.listSchedules()).find((s) => s.id === id);
      if (!row) throw new Error("This schedule is no longer there.");
      return row;
    };
    const edited = (row: ChatSchedule): ChatSchedule => ({ ...row, expression, prompt, nextRunAt: row.expression === expression ? row.nextRunAt : nextRun(expression, Date.now(), row.timeZone) });
    const first = await read();
    if (first.bot) {
      const made = scheduleTriggerOf(edited(first));
      if (!hostScheduleOf(made.scheduleHint)) throw new Error("Mini can't keep that time for a bot.");
      await this.changeBotSchedules(first.chatId, async () => {
        await this.store.modifyConversation(first.chatId, (c) => {
          const was = c.botTriggers;
          // what a person changed is theirs from then on, as in Bot Studio
          c.botTriggers = keepTriggerMakers(was?.map((t) => (t.id === id ? { ...t, scheduleHint: made.scheduleHint, prompt, ...(/^\/schedule /.test(t.label) || t.label === t.scheduleHint ? { label: made.label } : {}) } : t)), was);
        });
        await this.store.saveSchedule(edited(await read()));
      });
      const r = await registerBotSchedules(this.mini);
      if (!r.ok && r.error) this.set({ error: `The schedule is saved but Mini's host did not take it: ${r.error}` });
    } else {
      // It may come due while it is changed: saved over the run just written down, it would run that one again.
      for (let row = first; ; row = await read()) if (await this.store.saveSchedule(edited(row), row.enabled ? row.nextRunAt : undefined)) break;
    }
    await this.refreshSchedules();
    await this.scheduler?.tick();
    this.announce();
  }

  /** Under the bot's claim: a run saves its own copy of the bot as it ends, so a pause made beside it would be undone. */
  private async changeBotSchedules(chatId: string, change: () => Promise<void>): Promise<void> {
    if (await this.store.kv.get(K.lock(chatId))) throw new Error("The bot is working now. Change its schedules when it has finished, or stop it first.");
    await this.store.withBotLock(chatId, change, true);
    // the open chat and what was last saved here say it too, not only the store
    const botTriggers = (await this.store.getConversation(chatId))?.botTriggers;
    if (this.botEdits.has(chatId)) this.botEdits.set(chatId, { ...this.botEdits.get(chatId), botTriggers });
    if (this.state.conv?.id === chatId) this.set({ conv: { ...this.state.conv, botTriggers } });
  }

  /** Pause or resume one of a bot's own schedules, also one that has no row (a time a row cannot say). */
  async pauseBotSchedule(chatId: string, id: string, enabled: boolean): Promise<void> {
    if ((await this.store.listSchedules()).some((s) => s.id === id)) return this.changeSchedule(id, enabled);
    await this.changeBotSchedules(chatId, async () => {
      await this.store.modifyConversation(chatId, (c) => { c.botTriggers = c.botTriggers?.map((t) => (t.id === id ? { ...t, enabled } : t)); });
    });
    await registerBotSchedules(this.mini);
    this.announce();
  }

  private async scheduleCommand(text: string): Promise<boolean> {
    const command = parseScheduleCommand(text);
    if (!command) return false;
    if (command.kind === "list") { await this.refreshSchedules(); return true; }
    if (command.kind === "delete") { await this.changeSchedule(command.id); return true; }
    if (!this.state.conv) {
      const at = Date.now();
      const chat: Conversation = { id: partId("conv"), title: titleFrom(command.prompt), createdAt: at, updatedAt: at, items: [], history: [] };
      await this.store.saveConversation(chat);
      await this.open(chat.id);
    }
    const chat = this.state.conv;
    if (!chat) throw new Error("Open a chat before creating a schedule.");
    const schedule: ChatSchedule = { id: partId("schedule"), chatId: chat.id, bot: !!chat.bot, expression: command.expression, prompt: command.prompt, enabled: true, nextRunAt: nextRun(command.expression, Date.now()) };
    if (!chat.bot) await this.store.saveSchedule(schedule);
    // in a bot's chat it is one of the bot's schedules: a host schedule, through its work gate, window open or not
    else {
      await this.changeBotSchedules(chat.id, async () => {
        await this.store.saveSchedule(schedule);
        await this.store.modifyConversation(chat.id, (c) => { c.botTriggers = [...(c.botTriggers ?? []), scheduleTriggerOf(schedule)]; });
      });
      const registered = await registerBotSchedules(this.mini);
      if (!registered.ok && registered.error) this.note(`The schedule is saved but Mini's host did not take it: ${registered.error}`);
    }
    await this.refreshSchedules();
    await this.scheduler?.tick();
    this.announce();
    return true;
  }

  // ---------------------------------------------------------------- bot mail

  /**
   * Start the bots on mail to their addresses: once per view, never for a closed one. The watcher loads apart from the
   * view's own code: callers share one load, a failed load is asked again by the next call, and a view closed before or
   * during it is given none, with nothing started.
   */
  private startMail(): Promise<ControllerMail | undefined> {
    if (this.mail || this.disposed) return Promise.resolve(this.mail);
    this.mailLoading ??= import("./controllerMail").then(({ ControllerMail }) => {
      if (this.disposed) return undefined;
      const ctl = this;
      const mail = new ControllerMail({
        get state() { return ctl.state; }, get disposed() { return ctl.disposed; },
        mini: this.mini, store: this.store, platform: this.platform, port: this.mailPort,
        runOptions: (id) => this.runOptions(id),
        set: (patch) => this.set(patch),
        reload: (id) => this.open(id),
        announce: () => this.announce(),
        log: (m, e) => console.warn(`[agent] ${m}`, e ?? ""),
      });
      this.mail = mail;
      // Nobody heard a grant given or taken back while the watcher loaded: ask again, as `apps.changed` would have. The
      // first sync, made by `start`, reads the mail, workspace and scope as they are now.
      this.mailPort.recheck();
      mail.start();
      return mail;
    }, (e: unknown) => { this.mailLoading = undefined; throw e; });
    return this.mailLoading;
  }

  /** Run a mail step: at once when the watcher is here, after its load otherwise. `none` for a view that closed first. */
  private async withMail<T>(none: T, step: (mail: ControllerMail) => T | Promise<T>): Promise<T> {
    const mail = this.mail ?? (await this.startMail());
    return mail ? step(mail) : none;
  }

  /** A bot's mail address, or why it has none (Bot Studio). */
  mailStatus(botId: string) {
    return this.mailPort.status(botId);
  }

  /** The Mail view: every bot's address and the mail it was given. */
  loadMail(): Promise<void> {
    return this.withMail(undefined, (mail) => mail.load());
  }

  /** Start a bot on mail that waits for its owner (the Mail page's "Start"). */
  approveMail(botId: string, messageId: string) {
    return this.withMail<Awaited<ReturnType<ControllerMail["approve"]>>>("gone", (mail) => mail.approve(botId, messageId));
  }

  /** Ignore mail that waits for its owner: it never starts the bot. */
  declineMail(botId: string, messageId: string) {
    return this.withMail(false, (mail) => mail.decline(botId, messageId));
  }

  /** Delete mail that waits for its owner (the Mail page's Delete): it never starts the bot and leaves the page. */
  deleteMail(botId: string, messageId: string) {
    return this.withMail(false, (mail) => mail.remove(botId, messageId));
  }

  /** Undo a delete on the Mail page: the mail waits for its owner again. */
  restoreMail(botId: string, messageId: string) {
    return this.withMail(false, (mail) => mail.restore(botId, messageId));
  }

  /** A bot's "Also accept mail from" (Bot Studio): mail from these starts it without asking. Empty clears it. */
  setBotMailAllow(botId: string, allow: Address[]) {
    return this.patchConv(botId, { botMailAllow: allow });
  }

  /** Look for new mail now, then show it. */
  checkMail(): Promise<void> {
    return this.withMail(undefined, (mail) => mail.check());
  }

  // ---------------------------------------------------------------- bot work

  /**
   * The work controller, loaded on first use (the Work page, Bot Studio's work settings). Callers share one load and one
   * instance, so its watchers are attached once; a failed load is asked again next time. A view closed before or during
   * the load is given none, with nothing attached.
   */
  private loadWorkCtl(): Promise<ControllerWork> {
    if (this.work) return Promise.resolve(this.work);
    if (this.disposed) return Promise.reject(new Error("This Agent view has closed."));
    this.workLoading ??= import("./controllerWork").then(({ ControllerWork }) => {
      if (this.disposed) throw new Error("This Agent view has closed.");
      const ctl = this;
      const work = new ControllerWork({
        get state() { return ctl.state; }, get disposed() { return ctl.disposed; },
        mini: this.mini, store: this.store, platform: this.platform,
        runOptions: (id) => this.runOptions(id),
        set: (patch) => this.set(patch),
        reload: (id) => this.open(id),
        announce: () => this.announce(),
      });
      this.work = work;
      work.start();
      return work;
    }, (e: unknown) => { this.workLoading = undefined; throw e; });
    return this.workLoading;
  }

  /** Run a work step: at once when the work controller is here, after its load otherwise. A failed load is the step's failure. */
  private async withWork<T>(step: (work: ControllerWork) => T | Promise<T>): Promise<T> {
    return step(this.work ?? (await this.loadWorkCtl()));
  }

  /** The Work page: each bot's tasks on the team's boards and where their work is. */
  loadWork(): Promise<void> {
    return this.withWork((work) => work.load());
  }

  /**
   * Start, post, turn down or retry one task of the Work page. Start runs it here, where Mini can ask about each action; post
   * posts `text`, the report as the Work page shows it (and the owner perhaps edited it).
   */
  workAct(op: "start" | "post" | "decline" | "retry", taskId: string, text?: string, reviewed?: HeldReportReview) {
    return this.withWork((work) => work.act(op, { id: taskId }, text, reviewed));
  }

  /** Whether bot work is possible here (a team workspace, signed in). Read on every render: it loads and starts nothing. */
  workTeam(): boolean {
    return !!teamScope(this.mini);
  }

  // ---------------------------------------------------------------- run health (controllerHealth.ts)
  /** Run health is on (the runHealth setting). The marker shows nothing when it is off; the Issues tab says so and keeps its Clear action. */
  healthOn(): boolean { return this.health.enabled(); }
  runNotice(run: Run): Promise<NoticeRead> { return this.health.runNotice(run); }
  loadIssues(): Promise<void> { return this.health.loadIssues(); }
  changeIssue(fp: string, change: IssueChange): Promise<"changed" | "unchanged" | "failed"> { return this.health.changeIssue(fp, change); }
  clearHealthData(): Promise<boolean> { return this.health.clearData(); }

  // ---------------------------------------------------------------- background AI (controllerBackground.ts, loaded on first use)
  // These reject only when the dynamic import fails; callers add `.catch(() => undefined)`.
  loadBackgroundAi(): Promise<void> { return this.loadBackground().then((b) => b.load()); }
  chooseBackgroundModel(key: string): Promise<boolean> { return this.loadBackground().then((b) => b.choose(key)); }
  setBackgroundAi(on: boolean): Promise<"on" | "off" | "needs_model" | "failed"> { return this.loadBackground().then((b) => b.setOn(on)); }
  previewBackgroundDigest(): Promise<void> { return this.loadBackground().then((b) => b.previewDigest()); }

  /** Bot Studio's "Can take work": registered at the portal with whose work it starts on, and saved on the bot. */
  async setBotTakesWork(botId: string, on: boolean, acceptsFrom: AcceptsFrom) {
    const bot = await this.store.getConversation(botId);
    if (!bot?.bot) throw new Error("That bot no longer exists.");
    // Who sees it is not what starts it: a bot from before rules keeps the rules its old accepts_from gave it, saved now, so
    // choosing another audience never changes which work starts on its own (the registry gets the same colleagues row).
    const botWorkRules = rulesKeptAcrossAudience(bot);
    await this.withWork((work) => work.setTakesWork({ ...bot, botWorkRules }, on, acceptsFrom));
    return this.patchConv(botId, { botTakesWork: on, botAcceptsFrom: acceptsFrom, botWorkRules });
  }

  /**
   * Bot Studio's work rules: which sources start the bot on their own, wait for the owner or are never taken, and whose results
   * wait. Checked (`checkRules`): a rule that lets mail from other orgs or portals run with its answers going out needs
   * `confirm` (`confirm_required` otherwise, with the rows at risk). The colleagues row is mirrored to the bot's registration,
   * where the portal acts on `never`.
   */
  async setBotWorkRules(botId: string, next: WorkRules, o: { confirm?: boolean } = {}) {
    const bot = await this.store.getConversation(botId);
    if (!bot?.bot) throw new Error("That bot no longer exists.");
    const checked = checkRules(next, resolveRules(bot), o);
    if (!checked.ok) throw Object.assign(new Error(checked.error), { code: checked.code, ...(checked.risk ? { detail: { risk: checked.risk } } : {}) });
    const saved = await this.patchConv(botId, { botWorkRules: checked.rules });
    // Outside a team scope the bot has no registration to bring in line, so there is nothing to load or ask the portal.
    if (!teamScope(this.mini)) return saved;
    if (bot.botTakesWork) await this.withWork((work) => work.setTakesWork({ ...bot, botWorkRules: checked.rules }, true, bot.botAcceptsFrom ?? "owner"));
    // and to the bot's registrations in the portal's other orgs
    await this.withWork((work) => work.mirrorColleagues({ ...bot, botWorkRules: checked.rules })).catch((e) => this.note(errMessage(e)));
    return saved;
  }

  /** Scheduled runs that wait for the owner's Start (core/schedule-queue.ts), of every bot on this device, oldest first. */
  async scheduledRuns(): Promise<ScheduledRun[]> {
    const out: ScheduledRun[] = [];
    for (const b of this.state.convs.filter((x) => x.bot)) out.push(...(await scheduledRuns(this.store.kv, b.id)));
    return out.sort((a, b) => a.scheduledAt - b.scheduledAt);
  }

  /**
   * The owner starts a run that waited for them (a schedule, an app's firing, a heartbeat): the worker takes it off the list once
   * and runs it through the bot's work gate again as that firing, its results rule applied (`agent.bot.work.v1 {op:
   * "queue_start"}`). False when it no longer waits (another view took it), the bot or trigger is gone, or the rules now never
   * take it; one that could not start (over its runs per hour) waits again.
   */
  async startScheduledRun(botId: string, id: string): Promise<boolean> {
    const r = await this.mini.invoke("agent.bot.work.v1", { op: "queue_start", botId, id });
    if (r.status !== "ok") throw new Error(r.status === "denied" ? r.error.message : "Starting it waits for your OK in Requests.");
    const out = (r as { output?: { started?: boolean; reason?: string } }).output;
    if (!out?.started && out?.reason === "rate_limited") this.note("The bot is over its runs per hour: it waits for a later Start.");
    if (this.state.conv?.id === botId) await this.open(botId);
    return !!out?.started;
  }

  /** The owner drops a run that waited for them: it never runs. */
  async dismissScheduledRun(botId: string, id: string): Promise<boolean> {
    const r = await this.mini.invoke("agent.bot.work.v1", { op: "queue_dismiss", botId, id });
    return r.status === "ok" && !!(r as { output?: { dismissed?: boolean } }).output?.dismissed;
  }

  /** "May assign work": a lead bot, which may split a task it is given among its owner's other bots that take work. */
  setBotMayAssign(botId: string, on: boolean) {
    return this.patchConv(botId, { botMayAssign: on });
  }

  private schedulerStarting?: Promise<void>;
  private startSchedules() {
    if (this.scheduler || this.disposed) return Promise.resolve();
    // One start at a time: two overlapping calls would otherwise create two schedulers that both fire.
    return (this.schedulerStarting ??= this.startSchedulesOnce().finally(() => { this.schedulerStarting = undefined; }));
  }
  private async startSchedulesOnce() {
    const ctl = this;
    const scheduler = await startControllerScheduler({
      get state() { return ctl.state; }, get disposed() { return ctl.disposed; },
      store: this.store, mini: this.mini, platform: this.platform,
      note: text => this.note(text), runOptions: id => this.runOptions(id),
      refreshSchedules: () => this.refreshSchedules(), reload: id => this.open(id),
    });
    if (this.disposed) { scheduler?.stop(); return; }
    this.scheduler = scheduler;
  }

  applyCommandOptions(template: PromptTemplate) {
    if (template.mode) this.setMode(stricterMode(this.state.mode, template.mode));
    if (template.model) this.setModel(template.model);
  }

  private templateLoad = 0;
  private async loadTemplates() {
    const generation = ++this.templateLoad;
    void this.prompts.load();
    const context = this.memoryContext();
    try {
      const list = await this.mini.kv.get<PromptTemplate[]>(TEMPLATES_KEY);
      if (Array.isArray(list)) this.set({ templates: list.filter(isPrompt) });
    } catch { /* Built-ins remain available. */ }
    const result = await loadFileCommands(this.platform, { mode: this.state.mode, task: "Load slash commands", scope: context, rules: withWorkspaceRules(this.state.conv?.permissionRules, await readWorkspaceRules(this.platform.store)) });
    if (generation !== this.templateLoad || this.disposed) return;
    this.set({ templates: [...result.commands, ...this.state.templates.filter(t => !t.id.startsWith("file:") && !result.commands.some(c => c.name === t.name))] });
    if (result.warnings.length) this.note(result.warnings.join("\n"));
  }

  /**
   * Changes the saved prompts as they are stored now. The list on screen can lack some: it may not have loaded, and a "/" command
   * file hides a prompt of its name.
   */
  private async changePrompts(change: (list: PromptTemplate[]) => PromptTemplate[], show = false): Promise<void> {
    const stored = await this.mini.kv.get<unknown>(TEMPLATES_KEY);
    const odd = leftOut(stored, isPrompt, "Your saved prompts");
    const next = change(((stored ?? []) as unknown[]).filter(isPrompt));
    await this.mini.kv.set(TEMPLATES_KEY, [...next, ...odd]);
    if (!show || this.disposed) return;
    const files = this.state.templates.filter((t) => t.id.startsWith("file:"));
    this.set({ templates: [...files, ...next.filter((t) => !files.some((f) => f.name === t.name))] });
  }

  /** Save one of the person's prompt templates; one with the same name is replaced. */
  async saveTemplate(tpl: Omit<PromptTemplate, "id" | "createdAt">): Promise<void> {
    const name = tpl.name.trim().replace(/^\//, "").toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(name)) throw new Error("A template's name is 1 to 40 letters, digits, - or _.");
    if (!tpl.body?.trim()) throw new Error("A template needs a body.");
    const { builtin: _builtin, ...rest } = tpl;
    const next: PromptTemplate = { ...rest, name, id: partId("tpl"), createdAt: Date.now() };
    const others = this.state.templates.filter((t) => t.name !== name);
    if (others.length >= MAX_TEMPLATES) throw new Error(`You can keep at most ${MAX_TEMPLATES} templates; delete one first.`);
    const templates = [next, ...others];
    await this.changePrompts((list) => [next, ...list.filter((t) => t.name !== name)]);
    this.set({ templates });
  }

  /** Keep a message to send again: it leads the "/" list under its first words. Resolves to its name there. */
  async savePrompt(text: string): Promise<string> {
    const kept = savedPromptOf(text, this.state.templates);
    if (kept) return kept.name;
    const taken = [...UI_SLASH_COMMANDS, ...BUILTIN_TEMPLATES, ...this.state.templates, ...(this.state.skills ?? [])].map((x) => x.name);
    const prompt = savedPrompt(text, taken);
    await this.saveTemplate(prompt);
    return prompt.name;
  }

  /** Remove a saved prompt, with Undo: it comes back as it was, in its place in the "/" list. */
  async removePrompt(id: string): Promise<void> {
    const at = this.state.templates.findIndex((t) => t.id === id);
    const was = this.state.templates[at];
    if (!was) return;
    await this.deleteTemplate(id);
    this.offerUndo("Removed from saved prompts", async () => {
      if (this.state.templates.some((t) => t.name === was.name)) throw new Error("Another prompt has that name now, so this one was not put back.");
      const templates = [...this.state.templates.slice(0, at), was, ...this.state.templates.slice(at)];
      // Back before the one it stood before, or last.
      const after = this.state.templates.slice(at).find((t) => !t.id.startsWith("file:"))?.id;
      await this.changePrompts((list) => { const i = list.findIndex((t) => t.id === after); return i < 0 ? [...list, was] : [...list.slice(0, i), was, ...list.slice(i)]; });
      this.set({ templates });
    });
  }

  // ---------------------------------------------------------------- kept answers (core/kept-answers.ts)

  private undoCount = 0;
  /** Say what was just taken away, with Undo over the message box (UndoNote.tsx). */
  offerUndo(text: string, undo: () => Promise<void>) {
    this.set({ undoNote: { id: ++this.undoCount, text, undo } });
  }

  private async loadKeptAnswers(): Promise<void> {
    try {
      this.set({ keptAnswers: readKeptAnswers(await this.mini.kv.get<unknown>(KEPT_ANSWERS_KEY)) });
    } catch { /* The list is read again before it is changed. */ }
  }

  private keptWork: Promise<unknown> = Promise.resolve();
  /** One change at a time, each on the list as stored now: another window of the Agent may have changed it. */
  private changeKeptAnswers(change: (list: KeptAnswer[]) => KeptAnswer[]): Promise<void> {
    const work = this.keptWork.catch(() => {}).then(async () => {
      const stored = await this.mini.kv.get<unknown>(KEPT_ANSWERS_KEY);
      const odd = leftOut(stored, (row) => readKeptAnswers([row]).length > 0, "Your kept answers");
      const was = readKeptAnswers(stored);
      const next = change(was);
      if (next.length !== was.length) await this.mini.kv.set(KEPT_ANSWERS_KEY, [...next, ...odd]);
      this.set({ keptAnswers: next });
    });
    this.keptWork = work;
    return work;
  }

  /** Mark an answer of the open chat to find it again under Kept in the chat list. */
  async keepAnswer(item: string, plain: string): Promise<void> {
    const chat = this.state.conv?.id;
    if (!chat) throw new Error("Open the chat first.");
    await this.changeKeptAnswers((l) => keepAnswer(l, { chat, item, text: keptWords(plain), at: Date.now() }));
  }

  /** Take the mark off, with Undo. The answer stays in its chat. */
  async unkeepAnswer(k: Pick<KeptAnswer, "chat" | "item">): Promise<void> {
    const was = this.state.keptAnswers?.find((x) => x.chat === k.chat && x.item === k.item);
    if (!was) return;
    await this.changeKeptAnswers((l) => dropAnswer(l, was));
    const { chat, item, text, at } = was;
    this.offerUndo("Removed from kept answers", () => this.changeKeptAnswers((l) => keepAnswer(l, { chat, item, text, at })));
  }

  /** Opened from "Used in" (view param `answer`, core/usedIn.ts): the thread of the chat on screen goes to that answer. */
  showAnswer(params: unknown): void {
    const at = answerParam(params);
    if (at && this.state.conv?.id === at.chat) this.set({ keptOpen: at });
  }

  /** Open the chat a kept answer is in; the thread then scrolls to it (Chat.tsx). */
  async openKeptAnswer(k: Pick<KeptAnswer, "chat" | "item">): Promise<void> {
    if (!this.state.convs.some((x) => x.id === k.chat)) throw new Error("That chat is no longer here.");
    if (this.state.conv?.id !== k.chat && !(await this.open(k.chat))) return;
    this.set({ keptOpen: { chat: k.chat, item: k.item } });
  }

  async deleteTemplate(id: string): Promise<void> {
    const templates = this.state.templates.filter((t) => t.id !== id);
    if (templates.length === this.state.templates.length) return;
    await this.changePrompts((list) => list.filter((t) => t.id !== id));
    this.set({ templates });
  }

  /** Attach one memory note to the next message. */
  async attachMemory(itemId: string): Promise<void> {
    const current = this.sameComposer();
    const item = this.state.memory.items.find((m) => m.id === itemId) ?? (await this.memory.items(this.memoryContext(), { all: true })).find((m) => m.id === itemId);
    if (!current()) return;
    if (!item) throw new Error("That memory is no longer kept.");
    const label = item.text.length > 40 ? `${item.text.slice(0, 39)}…` : item.text;
    const text = item.detail ? `${item.text}\n${item.detail}` : item.text;
    this.set({ attachments: [...this.state.attachments.filter((a) => !(a.kind === "memory" && a.refId === itemId)), { kind: "memory", label, refId: itemId, text }] });
  }

  /**
   * Bring an earlier chat into the next message: one `chat` chip holding its newest words (`bringChat`). The chat is read fresh
   * from storage with its runs and the sub-agent runs under them, and a chat that may not be shared (a bot, mail or task chat,
   * the open chat, a Room, a private tab, Incognito) or cannot be checked throws a plain sentence and leaves the chips alone.
   * Untrusted, like any page: the model reads it as data.
   */
  async attachChat(chatId: string): Promise<void> {
    const current = this.sameComposer();
    const read = await readChatWithRuns(this.store, chatId);
    // Another chat opened while it was read: the words were not asked for there.
    if (!current()) return;
    if (!read) throw new Error(BRING_WORDS.gone);
    const { conv, runs, children } = read;
    const brought = bringChat(conv, runs, { currentId: this.state.conv?.id, max: ATTACH_MAX_CHARS, children });
    if (!brought.ok) throw new Error(brought.message);
    const chip: ContextAttachment = { kind: "chat", label: brought.label, refId: chatId, text: brought.text, untrusted: true };
    if (brought.cut) this.cutAttachments.set(chip, brought.length);
    this.set({ attachments: [...this.state.attachments.filter((a) => !(a.kind === "chat" && a.refId === chatId)), chip] });
  }

  /**
   * Go on with a chat a teammate shared: a chip with its words on a new chat of this person's own (or the new one that is open),
   * with this person's own model, mode and permissions. Nothing is sent until they write. Untrusted, like any page.
   */
  async continueShared(chat: SharedChat, copy: SharedCopy, /** One of this person's own chats to put it in, in place of a new one. */ into?: string, /** What teammates said about its answers. */ checks?: Checks): Promise<void> {
    if (this.disposed) return;
    if (into === undefined) { if (this.openId()) this.newChat(); }
    else {
      if (this.openId() !== into) await this.open(into);
      if (this.disposed || this.openId() !== into) return;
    }
    const { chip, cutFrom } = carryChat(chat, copy, ATTACH_MAX_CHARS, checks);
    if (cutFrom) this.cutAttachments.set(chip, cutFrom);
    this.set({ attachments: [...this.state.attachments.filter((a) => !(a.kind === "chat" && a.refId === chip.refId)), chip] });
  }

  /** Several shared chats in one new chat, with the question about them in its message box. Nothing is sent until the person sends it. */
  catchUp(chats: readonly { chat: SharedChat; copy: SharedCopy; checks?: Checks }[]): void {
    if (this.disposed || !chats.length) return;
    if (this.openId()) this.newChat();
    const max = Math.min(ATTACH_MAX_CHARS, Math.floor(CATCH_UP_CHARS / chats.length));
    const chips = chats.map(({ chat, copy, checks }) => {
      const { chip, cutFrom } = carryChat(chat, copy, max, checks);
      if (cutFrom) this.cutAttachments.set(chip, cutFrom);
      return chip;
    }), refs = new Set(chips.map((c) => c.refId));
    this.set({ attachments: [...this.state.attachments.filter((a) => !(a.kind === "chat" && refs.has(a.refId))), ...chips] });
    this.applyLaunch({ prefill: CATCH_UP, attachments: [], send: false, source: "team" });
  }

  /** A message a teammate suggested for this person's own chat, put in its message box after what is there. Never sent. */
  async useSuggestion(chatId: string, text: string): Promise<void> {
    if (this.openId() !== chatId) await this.open(chatId);
    if (this.disposed || this.openId() !== chatId) return;
    this.applyLaunch({ prefill: text, attachments: [], send: false, source: "team" });
  }

  /** Put a prompt the team shares in the open chat's message box, after what is typed there. It is never sent from here. */
  usePrompt(text: string): void {
    this.applyLaunch({ prefill: text, attachments: [], send: false, source: "team" });
  }

  /** Hand the next message to a bot: an `@bot` chip, which `send` turns into the message's target. One bot at a time. */
  attachBotMention(botId: string) {
    const bot = this.state.convs.find((c) => c.id === botId && c.bot);
    if (!bot) {
      this.set({ error: "That bot no longer exists." });
      return;
    }
    if (botId === this.state.conv?.id) return;
    this.set({ attachments: [...this.state.attachments.filter((a) => a.kind !== "bot"), { kind: "bot", label: bot.title, refId: botId, text: "" }] });
  }

  // ---------------------------------------------------------------- v2: workspace navigation

  setChatFilter(f: ChatFilter) {
    this.set({ chatFilter: f });
  }

  togglePalette(open?: boolean) {
    this.set({ paletteOpen: open ?? !this.state.paletteOpen });
  }

  toggleShortcuts(open?: boolean) {
    this.set({ shortcutsOpen: open ?? !this.state.shortcutsOpen });
  }

  // ---------------------------------------------------------------- git: the Changes pane and worktree threads

  /** `mini.git` (host.git), or an error that says why there is none. */
  private git() {
    const g = (this.mini as Partial<Mini>).git;
    if (!g) throw Object.assign(new Error("Git is not available in this version of Mini."), { code: "unsupported_role" });
    return g;
  }

  /** The repository a chat works in: its worktree, else the workspace folder (host.git's default when `repo` is absent). */
  gitRepo(conv: Pick<Conversation, "worktree"> | undefined = this.state.conv): { repo?: string } {
    return conv?.worktree?.path ? { repo: conv.worktree.path } : {};
  }

  /** Status and the diff for one scope of the open chat's repository. `base` compares a worktree branch with where it started. */
  async gitChanges(scope: ChangeScope, target = { ...this.gitRepo(), base: this.state.conv?.worktree?.baseCommit ?? this.state.conv?.worktree?.base }): Promise<{ status: GitStatus; diff: GitDiff }> {
    const g = this.git();
    const r = { repo: target.repo };
    const base = scope === "base" ? target.base : undefined;
    if (scope === "base" && !base) throw new Error("This chat has no base branch to compare with.");
    const [status, diff] = await Promise.all([
      g.status(r),
      g.diff({ ...r, stat: true, ...(scope === "staged" ? { staged: true } : {}), ...(base ? { base } : {}), ...(scope === "unstaged" ? { includeUntracked: true } : {}) }),
    ]);
    return { status, diff };
  }

  gitPatch(scope: ChangeScope, path: string, target: { repo?: string; base?: string }) {
    return this.git().diff({ repo: target.repo, paths: [path], staged: scope === "staged", ...(scope === "base" ? { base: target.base } : {}), includeUntracked: scope === "unstaged" });
  }

  gitStageHunk(opts: import("@mini/types").GitHunkOptions, reverse = false) {
    return reverse ? this.git().unstageHunk(opts) : this.git().stageHunk(opts);
  }

  async gitCreatePR(repo: string, prefill: { title: string; body: string }) {
    const result = await this.git().push({ repo });
    return result.url + encodeURIComponent(result.branch) + "?" + new URLSearchParams({ expand: "1", ...prefill });
  }

  async netRunDiffs(files: import("../core/types").FileSnapshot[]) {
    let unavailable = false;
    const diffs = await netSnapshotDiffs(this.platform.store, files, () => { unavailable = true; });
    return { diffs, unavailable };
  }

  async gitStage(paths: string[], stage: boolean, target = this.gitRepo()): Promise<GitStatus> {
    const g = this.git();
    const r = target;
    return stage ? g.stage({ ...r, ...(paths.length ? { paths } : { all: true }) }) : g.unstage({ ...r, ...(paths.length ? { paths } : { all: true }) });
  }

  /** Throw away work-tree changes (and, with `untracked`, new files) at these paths. The host asks the person first. */
  async gitDiscard(paths: string[], untracked: boolean, target: { repo: string }): Promise<GitStatus> {
    return this.git().discard({ ...target, paths, untracked });
  }

  async gitCommit(message: string, opts: { all?: boolean } = {}, target = this.gitRepo()) {
    const text = message.trim();
    if (!text) throw new Error("Write a commit message first.");
    return this.git().commit({ ...target, message: text, ...(opts.all ? { all: true } : {}) });
  }

  gitBranches() { return this.git().branches(this.gitRepo()); }

  /**
   * A worktree thread: make a branch and a worktree for it (under `.mini/worktrees/` of the repository), then a new chat
   * whose runs work there. The branch starts from the current branch unless `base` names another. With Labs: Worktree setup
   * file on, `seed` is what the dialog showed from `.mini/worktree.json`: folders to link, files to copy and, when the
   * person ticked its box, the hash of the setup script to run. Another workspace coming into view while it is made stops
   * it before the next step that acts (making the folder, making the chat): no chat is made for the old workspace, a folder
   * already made is left as it is, and one calm line says so in `error` (round one hundred and fifty-seven).
   */
  async newWorktreeThread(opts: { title?: string; branch?: string; base?: string; seed?: WorktreeSeedChoice } = {}): Promise<string | undefined> {
    let setupTask: string | undefined;
    const here = this.stillIn(this.mini.context?.workspace);
    try {
      const cur = this.state.conv;
      let info: WorktreeInfo;
      try {
        info = await this.makeWorktree(opts, here, true);
      } catch (e) {
        if (!(e instanceof MovedAway)) throw e;
        // Changed before the folder was made: nothing is made.
        await this.movedAway(undefined, threadMovedAwayNote);
        return undefined;
      }
      setupTask = info.setup?.taskId;
      // Changed while the folder was made: no chat for the old workspace; the folder is left as it is, and the line says
      // where. A setup script it started has no chat to show or stop it, so it is stopped, as below.
      if (!here()) {
        if (setupTask) await this.platform.bgKill?.(setupTask).catch(() => {});
        await this.movedAway(info.path, threadMovedAwayNote);
        return undefined;
      }
      const conv = worktreeConversation(info, { id: partId("conv"), ...(opts.title ? { title: opts.title } : {}), ...(cur?.projectId ? { project: { project: cur.project, projectId: cur.projectId, projectWorkspace: cur.projectWorkspace } } : {}) });
      await this.store.saveConversation(conv);
      await this.refreshList();
      await this.open(conv.id);
      this.announce();
      return conv.id;
    } catch (e) {
      // No chat holds the task id, so nothing could show or stop the script: stop it here.
      if (setupTask) await this.platform.bgKill?.(setupTask).catch(() => {});
      this.set({ error: `Could not make the chat its own folder: ${errMessage(e)}` });
      return undefined;
    }
  }

  /**
   * Make a branch and its worktree (from `base`, else the branch checked out now), seed it from `seed` when the lab is on,
   * and start the setup script the person approved. Throws before anything exists if the branch is unusable. The caller
   * owns what comes back: a setup task it does not keep must be stopped. `here` says the workspace is still the one noted
   * when the caller started: the approved script is not checked or run once it is not. With `stopIfMoved` (a move, a new
   * thread), a changed workspace also stops it before the folder is made, by throwing `MovedAway`.
   */
  private async makeWorktree(opts: { title?: string; branch?: string; base?: string; seed?: WorktreeSeedChoice }, here: () => boolean, stopIfMoved = false): Promise<WorktreeInfo> {
    const g = this.git();
    const seed = opts.seed && worktreeSeedOn(this.mini.settings) ? opts.seed : undefined;
    const listed = await g.branches({}).catch(() => ({ branches: [], current: null }));
    const branch = opts.branch?.trim() || worktreeBranchName(opts.title || "task", listed.branches.map((b) => b.name));
    if (!validBranch(branch)) throw new Error(`“${branch}” is not a valid branch name.`);
    if (listed.branches.some((b) => b.name === branch)) throw new Error(`A branch named ${branch} already exists.`);
    const base = opts.base?.trim() || listed.current || undefined;
    // The host makes the folder and links and copies the file's entries in this one call, so this check stands before both.
    if (stopIfMoved && !here()) throw new MovedAway();
    const added = await g.worktreeAdd({ branch, ...(base ? { base } : {}), ...(seed?.share.length ? { share: seed.share } : {}), ...(seed?.copy.length ? { copy: seed.copy } : {}) });
    const seeded = seed ? readSeeded(added.seeded) : [];
    const setup = seed?.setupHash ? await this.startWorktreeSetup(added, seed.setupHash, here) : undefined;
    return { path: added.path, branch: added.branch, ...(added.head ? { baseCommit: added.head } : {}), ...(base ? { base } : {}), repo: added.repo, createdAt: Date.now(), ...(seeded.length ? { seeded } : {}), ...(setup ? { setup } : {}) };
  }

  /**
   * Take the open chat, which works in the shared workspace folder, into a worktree of its own: its next runs work there
   * and its history stays. Offered when another chat is working in the folder; nothing is made without the person's
   * click. What `.mini/worktree.json` lists to link and copy (the only way a git-ignored file such as `.env` is brought
   * over) is applied when Labs: Worktree setup file is on and the file is sound; its setup script is never run from here,
   * because that needs the approval the dialog asks for. False, with the reason in `error`, when the chat was not moved
   * (nothing made, or, when another workspace came into view after the folder was made, the folder left as it is).
   */
  async moveToWorktree(): Promise<boolean> {
    const cur = this.state.conv;
    if (!cur || cur.worktree) return false;
    if (this.state.sessions[cur.id]?.running) {
      this.set({ error: "Wait for the run to finish before moving this chat to a worktree." });
      return false;
    }
    // A chat never saved has no stored copy to hold the worktree: say so before a folder is made, not after.
    if (!this.state.convs.some((x) => x.id === cur.id)) {
      this.set({ error: UNSAVED_MOVE_NOTE });
      return false;
    }
    // The workspace as the move starts. Another one coming into view at any point stops it before the next step that acts
    // (making the folder with what the file links and copies, moving the chat); what is done stays done (round one hundred
    // and fifty-four).
    const here = this.stillIn(this.mini.context?.workspace);
    try {
      const plan = await this.worktreeSeedPlan();
      // Changed while the file was read: the chat is no longer in front and the file was the old repository's, so nothing is
      // made (round one hundred and fifty-one).
      if (!here()) return this.movedAway();
      let info: WorktreeInfo;
      try {
        info = await this.makeWorktree({ title: cur.title, ...(plan && !plan.problem && !plan.taken ? { seed: { share: plan.share, copy: plan.copy } } : {}) }, here, true);
      } catch (e) {
        if (e instanceof MovedAway) return this.movedAway();
        throw e;
      }
      // Changed while the folder was made: the chat is not moved and the folder is left as it is, with the line saying where.
      if (!here()) return this.movedAway(info.path);
      try {
        await this.patchConv(cur.id, { worktree: info });
        // A chat that was never saved has no stored copy to update: patchConv then does nothing, and the folder would be orphaned.
        if (this.state.conv?.id !== cur.id || !this.state.conv.worktree) throw new Error(UNSAVED_MOVE_NOTE);
      } catch (e) {
        // The chat does not hold the worktree, so nothing would ever remove it.
        await this.git().worktreeRemove({ repo: info.repo, path: info.path, deleteBranch: true, force: true }).catch(() => {});
        throw e;
      }
      this.announce();
      return true;
    } catch (e) {
      this.set({ error: `Could not move this chat to a worktree: ${errMessage(e)}` });
      return false;
    }
  }

  /**
   * A predicate: the Agent is still open, `at` is still the workspace in view, and no other workspace came into view
   * meanwhile (counted, so one that changes and comes back between two checks does not read as unchanged; round one
   * hundred and fifty-seven).
   */
  private stillIn(at: string | undefined): () => boolean {
    // Counted by the folder watch, which hears the context word before the switch's own listener: each workspace it tells
    // its listeners of as `moved` is a turn here, so a view told `moved` never keeps an answer this check would drop
    // (round one hundred and sixty).
    const turns = this.folder.turns();
    return () => !this.disposed && this.folder.turns() === turns && this.mini.context?.workspace === at;
  }

  /**
   * A move to a worktree, or a new worktree thread, that stopped because another workspace came into view: one calm line
   * where it reports, said once the switch has settled so the switch does not clear it. `folder`, when the worktree folder
   * was already made.
   */
  private async movedAway(folder?: string, note: (folder?: string) => string = movedAwayNote): Promise<false> {
    await this.workspaceSwitch?.catch(() => {});
    if (!this.disposed) this.set({ error: note(folder) });
    return false;
  }

  /**
   * Bring a worktree thread's work back: commit what is not committed in the worktree, then merge its branch into the
   * branch checked out in the main checkout, which must be the branch the worktree was made from. A merge that clashes is
   * undone by the host and thrown as a conflict naming the files; nothing is half-merged. With `cleanup`, the worktree and
   * its now-merged branch are removed afterwards by `removeWorktree`, so its safety rules apply; a cleanup that cannot
   * go ahead does not undo the merge (`removed` is false and `error` says why).
   */
  async applyWorktree(convId: string, opts: { message?: string; cleanup?: boolean } = {}): Promise<{ merged: GitMerged; committed: boolean; removed: boolean }> {
    const conv = this.state.conv?.id === convId ? this.state.conv : this.state.convs.find((x) => x.id === convId);
    const wt = conv?.worktree;
    if (!wt) throw new Error("This chat has no worktree.");
    if (!wt.base) throw new Error("This worktree has no base branch to merge into.");
    const sharing = this.state.convs.filter((x) => x.worktree?.path === wt.path).map((x) => x.id).concat(convId);
    if (sharing.some((id) => this.state.sessions[id]?.running)) throw new Error("Wait for the run to finish first.");
    const g = this.git();
    const into = (await g.branches({ repo: wt.repo })).current;
    if (into !== wt.base) throw new Error(into ? `The main checkout is on ${into}, not ${wt.base}. Switch it back to ${wt.base} first.` : `The main checkout is not on a branch. Switch it to ${wt.base} first.`);
    const files = (await g.status({ repo: wt.path })).files;
    const pending = files.length > 0;
    if (pending) {
      if (files.some((f) => f.conflicted)) throw new Error("The worktree has unresolved conflicts. Resolve them first.");
      const message = opts.message?.trim() || conv?.title?.trim() || `Work from ${wt.branch}`;
      // `commit all` leaves new files out, and they are work too: stage every path git reports, then commit that.
      await g.stage({ repo: wt.path, paths: files.map((f) => f.path) });
      await g.commit({ repo: wt.path, message });
    }
    const merged = await g.merge({ repo: wt.repo, branch: wt.branch }).catch((e: unknown) => {
      // Git refuses, naming no file, when the main checkout has edits the merge would overwrite: say what to do about it.
      if (DIRTY_MAIN_REFUSAL.test(errMessage(e))) throw new Error(`The main checkout has uncommitted changes that this merge would overwrite. Commit or stash them in ${wt.repo}, then apply again. Nothing was merged.${pending ? " The worktree's changes are already committed on its branch." : ""}`);
      throw e;
    });
    const removed = opts.cleanup ? await this.removeWorktree(convId, { deleteBranch: true }) : false;
    return { merged, committed: pending, removed };
  }

  /**
   * What the repository's `.mini/worktree.json` asks for, for the "New worktree thread" dialog. Null with the lab off, with
   * no git, and when the repository has no such file. Read from the same checkout `newWorktreeThread` makes the worktree
   * from (the workspace's repository), not from the open chat's own worktree.
   */
  async worktreeSeedPlan(): Promise<WorktreeSeedPlan | null> {
    if (!worktreeSeedOn(this.mini.settings) || !this.platform.readPath) return null;
    const retryable = (error: unknown) => isMiniError(error) && (error.code === "network_error" || error.code === "timeout"
      || (error.code === "internal" && [502, 503, 504].includes(error.status)));
    // An answer that comes back after another workspace came into view is the old repository's: it is dropped (null), never
    // shown for the new one, and never read as taken or refused there (round one hundred and fifty-one). Counted as a move
    // and a new thread are (`stillIn`), so a change and change back while it is read drops it too: the view heard `moved`
    // for each step and reads once more for the workspace it is in (round one hundred and sixty).
    const here = this.stillIn(this.mini.context?.workspace);
    const moved = () => !here();
    let top: string;
    try {
      top = (await this.git().worktrees({})).repo;
    } catch (error) {
      if (moved()) return null;
      return retryable(error) ? { share: [], copy: [], problem: "it could not be read", retryableRead: true } : null;
    }
    if (!top || moved()) return null;
    // Taken back on the map: the file is not asked for, and the dialog says so in its place. An answer to a read sent
    // before the word never undoes it; a refusal for want of the grant reads the same way, never as raw words.
    const taken: WorktreeSeedPlan = { share: [], copy: [], taken: true };
    if (this.folder.taken()) return taken;
    let raw: string;
    try {
      const file = await this.platform.readPath(`${top}/${WORKTREE_CONFIG_PATH}`);
      if (moved()) return null;
      if (this.folder.taken()) return taken;
      if (typeof file?.content !== "string") return { share: [], copy: [], problem: "it could not be read" };
      raw = file.content;
    } catch (e) {
      if (moved()) return null;
      if (this.folder.taken() || refusedAccess(e)) return taken;
      return (e as { code?: string })?.code === "not_found" ? null
        : { share: [], copy: [], problem: "it could not be read", ...(retryable(e) ? { retryableRead: true } : {}) };
    }
    try {
      const config = parseWorktreeConfig(raw);
      if (!config.setup) return { share: config.share, copy: config.copy };
      const hash = setupHash(config.setup);
      const trust = await this.store.worktreeTrust().catch(() => undefined);
      if (moved()) return null;
      return { share: config.share, copy: config.copy, setup: { script: config.setup, hash, trusted: setupTrusted(trust, top, hash) } };
    } catch (e) {
      return { share: [], copy: [], problem: errMessage(e) };
    }
  }

  /**
   * Run the setup script the person approved, in the worktree that was just made. The approval is for one exact text
   * (`approved`, its hash): the script is read again from the new worktree, where the branch may hold another version,
   * and runs only if it is that text. Never throws; what happened is kept on the chat and shown in the Changes pane.
   */
  private async startWorktreeSetup(added: { repo: string; path: string }, approved: string, here: () => boolean): Promise<NonNullable<WorktreeInfo["setup"]>> {
    const startedAt = Date.now();
    const setup = { hash: approved, startedAt };
    // Pressing "Make thread" with the box ticked is the approval, whatever becomes of this run.
    await this.store.saveWorktreeTrust((trust) => withSetupTrusted(trust, added.repo, approved, startedAt)).catch(() => {});
    if (!this.platform.readPath || !this.platform.bgStart) return { ...setup, skipped: "unavailable" };
    // The folder taken back while the thread was being made: the script cannot be checked, so the host is not asked and it
    // does not run.
    if (this.folder.taken()) return { ...setup, skipped: "unavailable" };
    // Another workspace came into view since the thread was started: nothing more is done for the old one, so the script is
    // not checked, and not run (round one hundred and fifty-four).
    if (!here()) return { ...setup, skipped: "unavailable" };
    let raw: unknown;
    try {
      raw = (await this.platform.readPath(`${added.path}/${WORKTREE_CONFIG_PATH}`))?.content;
    } catch (e) {
      // No file on this branch is a different script; any other refusal means it could not be checked.
      return { ...setup, skipped: (e as { code?: string })?.code === "not_found" ? "changed" : "unavailable" };
    }
    let script: string | undefined;
    try {
      script = typeof raw === "string" ? parseWorktreeConfig(raw).setup : undefined;
    } catch {
      script = undefined;
    }
    if (!script || setupHash(script) !== approved) return { ...setup, skipped: "changed" };
    const input = setupCommand(script, added.repo, added.path);
    // The same check a repository's hook commands get: a rule that denies or asks about shell commands stops this one.
    const rule = evaluatePermissionRules(this.state.conv?.permissionRules, { action: "host.process.run", input });
    if (rule.decision === "deny" || rule.decision === "ask") return { ...setup, skipped: "blocked" };
    if (!here()) return { ...setup, skipped: "unavailable" };
    try {
      const { taskId } = await this.platform.bgStart(input);
      return typeof taskId === "string" && taskId ? { ...setup, taskId } : { ...setup, skipped: "unavailable" };
    } catch {
      return { ...setup, skipped: "unavailable" };
    }
  }

  private worktreeSetupTask(convId: string): string | undefined {
    const conv = this.state.conv?.id === convId ? this.state.conv : this.state.convs.find((x) => x.id === convId);
    return conv?.worktree?.setup?.taskId;
  }

  /** Where a worktree thread's setup script is. `gone`: the host no longer knows the task (it restarted). */
  async worktreeSetupStatus(convId: string): Promise<{ state: "running" | "exited" | "killed" | "timed_out" | "gone"; exitCode?: number }> {
    const taskId = this.worktreeSetupTask(convId);
    if (!taskId || !this.platform.bgStatus) return { state: "gone" };
    try {
      const status = await this.platform.bgStatus(taskId);
      return { state: status.state, ...(typeof status.exitCode === "number" ? { exitCode: status.exitCode } : {}) };
    } catch (e) {
      if ((e as { code?: string })?.code === "not_found") return { state: "gone" };
      throw e;
    }
  }

  /** The last 64 KiB the setup script printed; empty when the host no longer has it. */
  async worktreeSetupOutput(convId: string): Promise<string> {
    const taskId = this.worktreeSetupTask(convId);
    if (!taskId || !this.platform.bgRead) return "";
    try {
      return (await this.platform.bgRead(taskId, 0)).data.slice(-SETUP_OUTPUT_CHARS);
    } catch (e) {
      if ((e as { code?: string })?.code === "not_found") return "";
      throw e;
    }
  }

  /** Stop a worktree thread's setup script. A task the host no longer knows has already stopped. */
  async stopWorktreeSetup(convId: string): Promise<void> {
    const taskId = this.worktreeSetupTask(convId);
    if (!taskId || !this.platform.bgKill) return;
    try {
      await this.platform.bgKill(taskId);
    } catch (e) {
      if ((e as { code?: string })?.code !== "not_found") throw e;
    }
  }

  /** Remove a chat's worktree folder (and, if asked, its branch); the chat stays, as an ordinary chat. */
  async removeWorktree(convId: string, opts: { deleteBranch?: boolean; force?: boolean } = {}): Promise<boolean> {
    const conv = this.state.conv?.id === convId ? this.state.conv : this.state.convs.find((x) => x.id === convId);
    const wt = conv?.worktree;
    if (!wt) return false;
    // Forks share their source's worktree: every chat on this checkout must be idle, and all of them let go of it.
    const sharing = [...new Set([convId, ...this.state.convs.filter((x) => x.worktree?.path === wt.path).map((x) => x.id)])];
    if (sharing.some((id) => this.state.sessions[id]?.running)) {
      this.set({ error: sharing.length > 1 ? "Another chat on this worktree is running. Wait for it to finish first." : "Wait for the run to finish first." });
      return false;
    }
    // A setup script still running in the folder would write into it while git removes it, so a forced removal stops
    // it first. An unforced one stops it only once git has agreed: git refuses a folder with uncommitted work, the
    // person then keeps the worktree, and a script killed half-way would have left it with an install nothing restarts.
    const stopSetup = async () => {
      if (wt.setup?.taskId) await this.platform.bgKill?.(wt.setup.taskId).catch(() => {});
    };
    if (opts.force) await stopSetup();
    try {
      await this.git().worktreeRemove({ repo: wt.repo, path: wt.path, ...(opts.deleteBranch ? { deleteBranch: true } : {}), ...(opts.force ? { force: true } : {}) });
    } catch (e) {
      this.set({ error: `Could not remove the worktree: ${errMessage(e)}` });
      return false;
    }
    if (!opts.force) await stopSetup();
    for (const id of sharing) await this.patchConv(id, { worktree: undefined }).catch(() => {});
    return true;
  }

  /**
   * Open Terminal in the open chat's worktree (or workspace) folder. Kin (round ninety-three): the chat's own sidebar row goes
   * along as `kinFrom` (`chatKinFrom`: none for an archived chat or one whose run may not share), so the new session's row
   * reads "Opened from" the chat; the host stamps that the Agent asked.
   */
  openTerminalHere() {
    const conv = this.state.conv;
    const wt = conv?.worktree;
    const kinFrom = chatKinFrom(conv, this.state.runs);
    try { this.mini.ui.openView({ app: "dev.mini.terminal", view: "main" } as never); } catch { /* outside the shell */ }
    void Promise.resolve(this.mini.invoke("terminal.start.v1", { ...(wt ? { cwd: wt.path, name: wt.branch } : {}), ...(kinFrom ? { kinFrom } : {}) })).catch((e: unknown) => this.set({ error: `Could not open a terminal: ${errMessage(e)}` }));
  }

  /** Move a queued message up (-1) or down (1): the queue goes out from the top. */
  moveQueuedMessage(id: string, delta: number) {
    if (this.state.conv?.bot) {
      this.set({ error: "Queued bot messages cannot be changed while they may be dispatched." });
      return;
    }
    const at = this.session.snapshot.queue.findIndex((q) => q.id === id);
    if (at >= 0) this.session.moveQueued(id, at + delta);
  }

  /** Open the previous (-1) or next (1) chat in the list's order (archived chats are skipped). */
  async stepChat(delta: 1 | -1) {
    const list = this.state.convs.filter((x) => !x.archived);
    if (!list.length) return;
    const at = list.findIndex((x) => x.id === this.state.conv?.id);
    const next = list[at < 0 ? (delta > 0 ? 0 : list.length - 1) : (at + delta + list.length) % list.length];
    if (next && next.id !== this.state.conv?.id) await this.open(next.id);
  }

  /** The step of the open chat's run that waits on the person's OK, if any. */
  waitingRequest() {
    const conv = this.state.conv;
    const run = conv?.lastRunId ? this.state.runs[conv.lastRunId] : undefined;
    return run?.steps.find((st) => st.status === "waiting" && st.request && st.virtual !== "ask");
  }

  /** Open the shell's review of the request the open chat's run waits on (the shell decides; this never approves). */
  reviewWaitingRequest(): boolean {
    const st = this.waitingRequest();
    if (!st?.request) return false;
    reviewRequest(this, st.request);
    return true;
  }

  toggleInspector(open?: boolean, tab?: InspectorTab) {
    // The details stand beside a chat: asked for on Tasks, Bots or another page, they bring the chat back with them.
    const back = this.leavePage;
    // Asking for another tab of an open inspector shows that tab instead of closing it.
    const next = open ?? (back || tab && tab !== this.state.inspectorTab ? true : !this.state.inspectorOpen);
    if (next) back?.();
    this.set({ inspectorOpen: next, ...(tab ? { inspectorTab: tab } : {}) });
  }

  /** Open the inspector on the Agents tab: the open run's sub-agents, or (with a focus) one of a run's opened in place. */
  openAgents(focus?: AgentFocus) {
    this.leavePage?.();
    this.set({ inspectorOpen: true, inspectorTab: "agents", agentFocus: focus });
  }

  /**
   * Opened from the side panel's sub-agent strip or its "sub-agents used" card (view params `conversationId` and
   * `agents: "1"`, with `agentRun` and `agentId`; core/launch.ts): the inspector's Agents tab of the open chat, at that
   * run's list or at that sub-agent. Only the view moves. The panel view has no inspector and ignores it. False when
   * the params are not this hand-off, or are for a chat that is not the open one.
   */
  async applyAgentsParams(params: unknown): Promise<boolean> {
    const l = parseAgentsLaunch(params);
    if (!l || this.init.view?.id === "panel") return false;
    const chat = this.state.conv?.id;
    if (!chat || chat !== (params as { conversationId?: unknown }).conversationId) return false;
    // An earlier run of the chat may not be in hand yet: the Agents tab lists the run it is pointed at only once it is.
    if (l.runId) await this.loadRun(l.runId).catch(() => undefined);
    if (this.disposed || this.state.conv?.id !== chat) return false;
    this.openAgents(l.runId ? { runId: l.runId, ...(l.id ? { id: l.id } : {}) } : undefined);
    return true;
  }

  /** Open Bot Studio on a bot (or, without one, on a new bot's builder). */
  openBotStudio(botId?: string, tab?: BotStudioTab) {
    this.set({ studioOpen: true, studioBotId: botId, studioTab: tab ?? (botId ? "overview" : "builder") });
    this.botsQuiet((b) => b.loadDeadLetters(botId));
  }

  closeBotStudio() {
    this.set({ studioOpen: false, studioFix: undefined });
  }

  /** Open a bot's profile: who it is, what it can do, what makes it run and how it is doing. */
  openBotProfile(botId: string) {
    this.set({ profileBotId: botId });
  }

  closeBotProfile() {
    this.set({ profileBotId: undefined });
  }

  /**
   * Put the saved message back in the composer; it never starts a run. An ordinary one keeps its stored copy until the
   * person clears it. A bot's journaled one is checked against the journal as it is now, under the bot's claim (none can
   * be admitting or delivering it meanwhile): one admitted since this view showed it is not restored, but shown as
   * admitted. One a run already admitted (`admitted`) may have been sent, actions included, so it is never
   * offered back as unsent: only `notSent` (the person checked and says it did not go) restores it. Under that claim it
   * moves into Unsent messages for its chat as one operation with a stable id (`transferOf`): its copy is staged hidden
   * (no view can claim or discard it), its journal entry is marked as the move's (no run admits it, no view clears it)
   * and taken out, and only once that removal is confirmed is the copy published. A crash or lost answer at any step is
   * settled from storage by the next try or open (`recoverTransfers`): never two live copies, never none. What the person
   * sends next is a new message of theirs, never a replay of the admitted one, and nothing is lost if another chat is
   * opened meanwhile: it then stays under Unsent messages for its own chat, and the chat on screen is left as it is.
   */
  async restoreFailedSend(currentText = "", opts: { notSent?: boolean } = {}) {
    if (currentText || this.state.attachments.length) {
      this.set({ error: "Empty the composer and remove its attachments before restoring a saved message." });
      return;
    }
    const id = this.state.conv?.id;
    const q = this.state.failedSend;
    if (!id || !q) return;
    // A bot's journaled message, admitted or not, comes back only from the journal as it is now, under the bot's claim:
    // one this view showed unadmitted may since have been admitted by a run (here or in another view), and handing it
    // back as unsent then would invite sending it, and its actions, twice. Taken out of the journal, no run delivers it.
    if (q.id.startsWith("out_")) {
      if (q.admitted && !opts.notSent) { this.set({ error: ADMITTED_SEND }); return; }
      const sess = this.session;
      const shown = () => this.state.conv?.id === id && this.session === sess;
      const op = transferOf(q.id);
      let settled: "restored" | "gone" | "admitted";
      let remaining: Queued[];
      try {
        // Only while it is still there, as this view saw it: another view may have settled it meanwhile.
        [settled, remaining] = await this.store.withBotLock(id, async (): Promise<["restored" | "gone" | "admitted", Queued[]]> => {
          if (!(await this.store.getConversation(id))?.bot) throw new Error("Bot no longer exists.");
          const read = async () => {
            const journal = await this.platform.store.get<unknown>(K.outbox(id));
            return Array.isArray(journal) ? (journal as Queued[]) : [];
          };
          // An earlier try of this move (here or in a view that crashed or lost an answer) is settled first, as storage
          // has it: finished if its journal entry is that move's, undone if not. Never staged a second time.
          if ((await this.recoverTransfers(id)).get(op) === "published") return ["restored", await read()];
          // Finished before, though its answer was lost (the claim's release failed after it): already kept, once.
          const prior = await this.unsent.stored(op);
          if (prior && !prior.transfer) return ["restored", await read()];
          const now = await read();
          const same = (item: Queued) => item?.id === q.id && item.admitted === q.admitted && !item.transfer;
          // Admitted since it was shown (or by another run than the one shown): its outcome is the person's to say.
          if (!now.some(same)) return [now.some((item) => item?.id === q.id) ? "admitted" : "gone", now];
          // 1. Its copy is staged hidden: no view offers, claims or discards it while its journal entry may still be live.
          const staged = await this.unsent.stageTransfer(op, { kind: "failed", text: q.text, attachments: q.attachments ?? [], fromConv: id }, { convId: id, journalId: q.id });
          if (staged === "taken") throw new Error("its copy could not be saved first, so it is still where it was");
          try {
            // 2. Its journal entry is marked as this move's (no run admits it, no view clears it), 3. taken out, and
            // 4. only once that is confirmed is its copy published.
            const mark = await this.markJournal(id, q, op);
            if (mark !== "marked") {
              await this.unsent.abortTransfer(op);
              return [mark, await read()];
            }
            await this.completeTransfer(id, op, q.id);
            return ["restored", await read()];
          } catch (e) {
            // Whatever answer was lost, storage says where it stands: finished if its entry was this move's, else undone.
            const after = await this.recoverTransfers(id).catch(() => undefined);
            if (after?.get(op) === "published") return ["restored", await read()];
            throw e;
          }
        }, true);
      } catch (e) {
        if (shown()) this.set({ error: `Could not restore that message: ${errMessage(e)}` });
        return;
      }
      // Settled for its own chat and session, whichever chat is on screen now.
      if (settled === "restored") sess.clearFailure();
      if (!shown()) return;
      this.set({ failedSend: pendingOf(remaining) });
      if (settled === "gone") { this.set({ error: "That message was already settled elsewhere, so it was not restored. Check the chat." }); return; }
      if (settled === "admitted") { this.set({ error: `That message was handed to a run after it was shown here, so it was not restored. ${ADMITTED_SEND}` }); return; }
      // It comes back in the mode it was sent in (the interaction mode kept with its journal entry).
      if (q.interactionMode) this.set({ interactionMode: q.interactionMode });
      await this.fillFromKept(op, id);
      return;
    }
    if (await this.moveFailedSend(id, q)) return;
    // Storage could not take the copy apart safely: it goes into the composer and stays saved where it is.
    // A large message was saved without its images (see `send`): those have to be attached again.
    const kept = (q.attachments ?? []).filter((a) => a.kind !== "image" || !!a.data);
    const lost = (q.attachments?.length ?? 0) - kept.length;
    this.set({
      attachments: mergeAttachments(this.state.attachments, kept),
      ...(q.interactionMode ? { interactionMode: q.interactionMode } : {}),
      prefill: { text: q.text, n: (this.state.prefill?.n ?? 0) + 1 },
      ...(lost ? { info: `${lost === 1 ? "An image was" : `${lost} images were`} too large to keep with the saved copy. Attach ${lost === 1 ? "it" : "them"} again before sending.` } : {}),
    });
  }

  /**
   * Put chat `id`'s message that did not go through, `q`, back in its composer. Its copy is saved under Unsent messages
   * first, then taken from where it was, then put in the composer from there: saved at every moment, and never in the way of
   * the next message once it is in the box. False, with nothing changed, when storage could not take the first copy.
   */
  private async moveFailedSend(id: string, q: Queued): Promise<boolean> {
    const sess = this.session, shown = () => this.state.conv?.id === id && this.session === sess;
    const rec = this.newKeptId(), kv = this.platform.store;
    const undo = () => this.unsent.discard(rec).catch(() => undefined);
    if (!(await this.unsent.keep(rec, { kind: "failed", text: q.text, attachments: q.attachments ?? [], fromConv: id, reviewedModelRoute: q.reviewedModelRoute }))) {
      await undo();
      return false;
    }
    let taken = false;
    try {
      const saved = await kv.get<Queued>(K.failedSend(id));
      taken = saved?.id === q.id && saved.text === q.text && !!(await kv.compareExchange?.(K.failedSend(id), saved, undefined));
    } catch (e) {
      await undo();
      if (shown()) this.set({ error: `Could not put that message back: ${errMessage(e)}` });
      return true;
    }
    this.chatCache.delete(id);
    if (!taken) await undo();
    else sess.clearFailure();
    if (!shown()) return true;
    this.set({ failedSend: undefined, ...(taken ? {} : { error: "That message was already put back or deleted in another window." }), ...(taken && q.interactionMode ? { interactionMode: q.interactionMode } : {}) });
    if (taken) await this.fillFromKept(rec, id);
    return true;
  }

  /**
   * Mark bot `convId`'s journal entry `q` (still as shown: same admission) as move `op`'s, under the bot's claim (the
   * caller holds it). `marked` once storage has it so (a lost answer is settled by reading back); `gone` or `admitted`
   * when it is no longer there as shown. Throws when storage cannot say.
   */
  private async markJournal(convId: string, q: Queued, op: string): Promise<"marked" | "gone" | "admitted"> {
    const verdict = (items: Queued[]): "marked" | "gone" | "admitted" | "free" => {
      const e = items.find((item) => item?.id === q.id);
      if (!e) return "gone";
      if (e.transfer === op) return "marked";
      return e.transfer || e.admitted !== q.admitted ? "admitted" : "free";
    };
    let out: "marked" | "gone" | "admitted" | "free" = "free";
    try {
      await this.store.updateOutbox<Queued>(convId, (items) => {
        out = verdict(items);
        return out === "free" ? items.map((item) => (item?.id === q.id ? { ...item, transfer: op } : item)) : items;
      });
    } catch (e) {
      const back = await this.platform.store.get<unknown>(K.outbox(convId));
      out = Array.isArray(back) ? verdict(back as Queued[]) : "gone";
      if (out === "free") throw e;
      return out;
    }
    return out === "free" ? "marked" : out;
  }

  /**
   * Finish move `op` of journal entry `journalId`, already marked as its own, under the bot's claim (the caller holds it):
   * its staged copy records the mark, the entry is taken out (confirmed by reading back if the answer is lost), and only
   * then is the copy published. Throws at the first step storage refuses or leaves unknown: each is safe to retry.
   */
  private async completeTransfer(convId: string, op: string, journalId: string): Promise<void> {
    const ours = (item: Queued) => item?.id === journalId && item.transfer === op;
    if (!(await this.unsent.markTransfer(op))) {
      // Its staged copy is gone: the journal keeps the message, unmarked, as it was.
      await this.store.updateOutbox<Queued>(convId, (items) => items.map((item) => (ours(item) ? withoutTransfer(item) : item)));
      throw new Error("its copy could not be saved first, so it is still where it was");
    }
    try {
      await this.store.updateOutbox<Queued>(convId, (items) => items.filter((item) => !ours(item)));
    } catch (e) {
      const back = await this.platform.store.get<unknown>(K.outbox(convId));
      if (Array.isArray(back) && (back as Queued[]).some(ours)) throw e;
    }
    await this.unsent.publishTransfer(op);
  }

  /**
   * Settle every move out of bot `convId`'s journal left unfinished, from what storage holds, under the bot's claim (the
   * caller holds it; a deleted bot has no runs left to race). A staged copy whose entry is still marked as its move's is
   * finished; one whose entry is gone after the mark was recorded is published (only that move could have taken it out);
   * any other is undone (its entry is still the journal's to send or show, or a run delivered it before any mark). A
   * mark with no staged copy left is taken off. Each move's outcome, by operation id.
   */
  private async recoverTransfers(convId: string): Promise<Map<string, "published" | "dropped">> {
    const out = new Map<string, "published" | "dropped">();
    const staged = await this.unsent.transfers(convId);
    const raw = await this.platform.store.get<unknown>(K.outbox(convId));
    // A deletion claim (or the chat's tombstone) is never an empty journal: publishing a copy then would bring a deleted
    // bot's message back. A started claim, a tombstone or a bot already gone means the deletion is committed, so every
    // staged copy goes. A claim not yet started on a bot still there is held as it is (fail closed): neither published nor
    // dropped until the deletion finishes or is recovered (`recoverBotDeletion` puts the journal back, empty).
    const claim = raw !== undefined && !Array.isArray(raw) ? (raw as { deleted?: unknown; started?: unknown }) : undefined;
    if (claim && claim.deleted !== true) throw new Error("Invalid outbox data.");
    const deleted = await this.store.isDeleted(convId);
    if (claim || deleted) {
      if (!deleted && !claim?.started && (await this.store.getConversation(convId))?.bot) return out;
      for (const rec of staged) { await this.unsent.abortTransfer(rec.id); out.set(rec.id, "dropped"); }
      return out;
    }
    // No bot and no journal is no source: its staged copies could only have come from a chat that is gone (removed without
    // a tombstone, or its storage lost), so none is published; all go. A bot whose journal is missing (never an empty
    // list once an entry was staged) cannot confirm a marked entry's removal: those are held hidden (fail closed), and
    // unmarked ones go (their entry was never this move's, so the journal or a run still has the message).
    if (!(await this.store.getConversation(convId))?.bot) {
      for (const rec of staged) { await this.unsent.abortTransfer(rec.id); out.set(rec.id, "dropped"); }
      return out;
    }
    if (raw === undefined) {
      for (const rec of staged) if (!rec.transfer!.marked) { await this.unsent.abortTransfer(rec.id); out.set(rec.id, "dropped"); }
      return out;
    }
    const journal = raw as Queued[];
    for (const rec of staged) {
      const t = rec.transfer!;
      const entry = journal.find((item) => item?.id === t.journalId);
      if (entry?.transfer === rec.id) await this.completeTransfer(convId, rec.id, t.journalId);
      else if (!entry && t.marked) await this.unsent.publishTransfer(rec.id);
      else { await this.unsent.abortTransfer(rec.id); out.set(rec.id, "dropped"); continue; }
      out.set(rec.id, "published");
    }
    const ops = new Set(staged.map((r) => r.id));
    if (journal.some((item) => item?.transfer && !ops.has(item.transfer))) {
      await this.store.updateOutbox<Queued>(convId, (items) => items.map((item) => (item?.transfer && !ops.has(item.transfer) ? withoutTransfer(item) : item)));
    }
    return out;
  }

  /**
   * A bot being deleted (its claim started, under its lock): every move out of its journal left staged goes before the
   * deletion goes on, confirmed from storage. Throws (the deletion stops, its started claim kept for a retry) if any is left.
   */
  private async dropBotTransfers(id: string): Promise<void> {
    await this.recoverTransfers(id);
    if ((await this.unsent.transfers(id)).length) throw new Error("A message being moved out of this bot could not be removed; bot was not deleted.");
  }

  /**
   * Settle bot `convId`'s unfinished moves now, if its claim is free (otherwise its holder, or a later open, does). The
   * claim is taken even when the bot is gone (`force`), so this never races a deletion still cleaning up.
   */
  private async settleTransfers(convId: string): Promise<void> {
    try {
      await this.store.withBotLock(convId, () => this.recoverTransfers(convId), true, true);
    } catch { return; }
    if (this.disposed) return;
    await this.unsent.load();
    if (this.state.conv?.id === convId) await this.showJournal(convId).catch(() => undefined);
  }

  /** Every chat with an unfinished move, settled one by one. */
  private async settleAllTransfers(): Promise<void> {
    const staged = await this.unsent.transfers().catch(() => []);
    for (const convId of new Set(staged.map((r) => r.transfer!.convId))) await this.settleTransfers(convId);
  }

  /**
   * Clear the unsent message shown. A bot's journaled one goes only while it is still there exactly as shown (admitted
   * or not, under the bot's claim): one a run admitted after this view showed it unadmitted may have been sent, so it is
   * never erased on the strength of the stale view. What follows the clear is for its own chat and session only: the
   * chat on screen (another one, if the person moved on meanwhile) is never touched.
   */
  async discardFailedSend() {
    const id = this.state.conv?.id;
    const q = this.state.failedSend;
    if (!id || !q) return;
    const sess = this.session;
    const shown = () => this.state.conv?.id === id && this.session === sess;
    try {
      if (q.id.startsWith("out_")) {
        let found = false;
        let changed = false;
        const remaining = await this.store.withBotLock(id, async () => {
          if (!(await this.store.getConversation(id))?.bot) throw new Error("Bot no longer exists.");
          return this.store.updateOutbox<Queued>(id, (items) => {
            // One being moved into Unsent messages is that move's: never cleared from under it.
            const same = (item: Queued) => item?.id === q.id && item.admitted === q.admitted && !item.transfer;
            found = items.some(same);
            changed = !found && items.some((item) => item?.id === q.id);
            return items.filter((item) => !same(item));
          });
        }, true);
        if (!changed) sess.clearFailure();
        if (!shown()) return;
        this.set({ failedSend: pendingOf(remaining) });
        if (changed) this.set({ error: "That message changed in the meantime (a run may have taken it), so it was not cleared. Check it again." });
      } else {
        await this.platform.store.delete?.(K.failedSend(id));
        this.chatCache.delete(id);
        sess.clearFailure();
        if (shown()) this.set({ failedSend: undefined });
      }
    } catch (e) { if (shown()) this.set({ error: `Could not clear unsent message: ${errMessage(e)}` }); }
  }

  removeQueued(id: string): Promise<BotCancelState | undefined> {
    const conv = this.state.conv;
    if (conv?.bot) return this.cancelBotQueued(conv.id, id);
    this.session.remove(id);
    return Promise.resolve(undefined);
  }

  /**
   * The last word on a journaled bot message, right before its run: refused once this view closed or the person
   * cancelled it. Admitted, it is recorded, so a cancel after this point says its outcome is unknown, never cancelled.
   */
  private botAdmitter(journalId: string): Admit {
    return async () => {
      if (this.disposed || this.botCancelled.has(journalId)) return false;
      this.botAdmitted.add(journalId);
      return true;
    };
  }

  /**
   * Cancel queued bot message `journalId` of bot `convId`. Still queued (or dequeued but not admitted), it can never go
   * from this view (taken out of the queue, and refused at admission). The verdict comes from the journal itself, read
   * under the bot's claim, the same claim every run admits its message under (`runTurn` marks it `admitted` durably
   * before it starts, and takes it out of the journal under the claim once delivered): still there and not admitted, it
   * is taken out (`cancelled`, and no run anywhere delivers it); admitted by any run, in any view or instance, or no
   * longer there (delivered, or settled elsewhere), its outcome is not this view's to know (`unknown`, never
   * `cancelled`). A run holding the claim (the message before it) is waited for. The outcome is also `queueCancel`.
   */
  async cancelBotQueued(convId: string, journalId: string): Promise<BotCancelState> {
    const sess = this.sessionOf(convId);
    const q = sess?.snapshot.queue.find((x) => x.id === journalId);
    const text = q?.text ?? sess?.snapshot.text ?? "";
    const show = (state: BotCancelState) => { this.set({ queueCancel: { convId, id: journalId, text, state } }); return state; };
    const unknown = () => {
      this.note("This message was already handed to a run: it may be delivering now, actions included. Stop the run to end it, then check what it did.");
      return show("unknown");
    };
    if (q) {
      sess!.remove(journalId);
      this.botAdmitted.delete(journalId);
    } else if (this.botAdmitted.has(journalId)) return unknown();
    this.botCancelled.add(journalId);
    show("cancelling");
    // Admission marks never go back, so one seen without the claim is final: no need to wait for the run holding it.
    const seen = await this.platform.store.get<Queued[]>(K.outbox(convId)).catch(() => undefined);
    if (Array.isArray(seen) && seen.some((item) => item?.id === journalId && item.admitted)) return unknown();
    /** This view's own removal landed (seen by readback), though the claim's release may have failed after it. */
    let removed = false;
    for (let tries = 0; tries < 20; tries++) {
      try {
        const verdict = await this.store.withBotLock(convId, async (): Promise<"cancelled" | "unknown" | "kept"> => {
          const journal = await this.platform.store.get<unknown>(K.outbox(convId));
          const entry = Array.isArray(journal) ? (journal as Queued[]).find((item) => item?.id === journalId) : undefined;
          if (!entry) return removed ? "cancelled" : "unknown";
          // Being moved into Unsent messages: no run takes it, and its move (not this cancel) settles it.
          if (entry.transfer) return "kept";
          if (entry.admitted) return "unknown";
          try {
            await this.store.updateOutbox<Queued>(convId, (items) => items.filter((item) => item.id !== journalId));
          } catch (e) {
            // An ambiguous write: settled by reading back under the same claim (no run can admit it meanwhile).
            const back = await this.platform.store.get<unknown>(K.outbox(convId));
            if (Array.isArray(back) && (back as Queued[]).some((item) => item?.id === journalId)) throw e;
          }
          removed = true;
          return "cancelled";
        }, true);
        if (verdict === "kept") {
          this.note("It will not be sent: it is being put back under Unsent messages.");
          return show("kept");
        }
        return verdict === "cancelled" ? show("cancelled") : unknown();
      } catch (e) {
        if (removed) return show("cancelled");
        // The claim is held: by this view's run before it (waited for), by a short edit of the bot (retried), or by
        // another view or an interrupted run (given up on after a while: the message stays the journal's).
        if (sess && busySession(sess.snapshot)) { await this.quiesce([sess]); continue; }
        if (tries < 19) { await new Promise((r) => setTimeout(r, BOT_CANCEL_RETRY_MS)); continue; }
        this.note(`It will not be sent from this view, but its saved copy could not be cleared (${errMessage(e)}). It stays under the bot's unsent messages.`);
        await this.showJournal(convId).catch(() => undefined);
        return show("kept");
      }
    }
    return show("kept");
  }

  setMode(mode: Mode) {
    this.set({ mode });
    // Kept on the open chat, as its interaction mode is, so reopening it comes back the same. A running chat keeps it with its next message.
    const conv = this.state.conv;
    const keep = mode === readSettings(this.mini.settings).mode ? undefined : mode;
    if (conv && !conv.bot && !this.state.session.running && conv.permission !== keep) {
      void this.editConv((c) => { if (keep) c.permission = keep; else delete c.permission; }).catch(() => undefined);
    }
  }
  /** Chat, Work or Vibe: both settings the preset stands for, at once (core/chat-mode.ts). */
  setChatMode(m: ChatMode) {
    const { interactionMode, mode } = CHAT_PRESETS[m];
    const conv = this.state.conv;
    this.set({ interactionMode, mode });
    if (!conv || this.state.session.running) return;
    const keep = conv.bot || mode === readSettings(this.mini.settings).mode ? undefined : mode;
    if (conv.interactionMode === interactionMode && conv.permission === keep) return;
    void this.editConv((c) => {
      c.interactionMode = interactionMode;
      if (keep) c.permission = keep; else delete c.permission;
    }).catch(() => undefined);
  }
  setModel(model: string) {
    this.pickedModel = model || undefined;
    this.set({ model });
  }
  chooseRecoveredDraftModel(model: string, shown: UiState["recoveredDraftModel"]) {
    const id = this.shownRec();
    const cur = id ? this.reviewedDrafts.get(id) : undefined;
    if (!id || !cur || cur !== shown || !this.modelRouteAvailable(model)) return;
    this.reviewedDrafts.set(id, { ...cur, chosen: model });
    this.set({ error: undefined });
  }
  setResearch(research: boolean) {
    this.set({ research });
  }

  // ---------------------------------------------------------------- Ensemble

  /** Ensemble (2×2 verify) for the next message: two teams of two answer it independently and the answers are compared. */
  setEnsemble(on: boolean) {
    if (this.state.ensemble !== on) this.set({ ensemble: on });
  }

  // ---------------------------------------------------------------- bots: responsibilities, working state, Save as recipe (controllerBots.ts)

  loadRoutines(...a: Parameters<BotActions["loadRoutines"]>) { return this.bots((b) => b.loadRoutines(...a)).catch(() => undefined); }
  runBotSchedule(convId: string, triggerId: string) { return this.bots((b) => b.runBotSchedule(convId, triggerId)); }
  runRoutine(id: string) { return this.bots((b) => b.runRoutine(id)); }
  setRoutineEnabled(id: string, on: boolean) { return this.bots((b) => b.setRoutineEnabled(id, on)); }
  turnOnSchedule(...a: Parameters<BotActions["turnOnSchedule"]>) { return this.bots((b) => b.turnOnSchedule(...a)); }
  getBotState(convId: string) { return this.bots((b) => b.getBotState(convId)); }
  clearBotState(convId: string) { return this.bots((b) => b.clearBotState(convId)); }
  getBotWakes(convId: string) { return this.bots((b) => b.getBotWakes(convId)); }
  cancelBotWake(convId: string, id: string) { return this.bots((b) => b.cancelBotWake(convId, id)); }
  getBotPrechecks(convId: string) { return this.bots((b) => b.getBotPrechecks(convId)); }
  setBotPrecheck(convId: string, triggerId: string, value: unknown, reviewed: BotPrecheck | null) { return this.bots((b) => b.setBotPrecheck(convId, triggerId, value, reviewed)); }
  testBotPrecheck(convId: string, triggerId: string, value: unknown) { return this.bots((b) => b.testBotPrecheck(convId, triggerId, value)); }
  saveRecipe(...a: Parameters<BotActions["saveRecipe"]>) { return this.bots((b) => b.saveRecipe(...a)); }

  // ---------------------------------------------------------------- runs of other chats (H3)

  private allSessions(): AgentSession[] {
    const out = new Set<AgentSession>(this.sessionMap.values());
    for (const p of this.pending) out.add(p);
    if (this.draftSession) out.add(this.draftSession);
    return [...out];
  }

  private sessionByRun(runId: string): AgentSession | undefined {
    return this.allSessions().find((x) => x.snapshot.runId === runId && x.snapshot.running);
  }

  /** Ask whichever view runs this run to stop it (works across panes). */
  async requestStop(runId: string) {
    const own = this.sessionByRun(runId);
    if (own) {
      own.stop();
      return;
    }
    await this.mini.kv.set(STOP_KEY(runId), Date.now());
    this.announce();
  }

  private async sendRemoteRunControl(runId: string, cmd: "pause" | "resume" | "takeover" | "handback"): Promise<void> {
    const at = Date.now();
    // A control replaces the previous control, not the steering messages queued beside it.
    await updateKv<RemoteCommand>(this.platform.store, K.ctl(runId), (current) => {
      const steers = remoteSteers(current);
      return { cmd, at, ...(steers.length ? { steers } : {}) };
    });
    this.announce();
  }

  /**
   * Pause a run at its next step. The view that owns it does so (this one, or another pane or a headless runner through a
   * flag). The run is "pausing" until it really holds at a checkpoint; only then is it "paused".
   */
  async requestPause(runId: string) {
    const own = this.sessionByRun(runId);
    if (own) own.pause();
    else await this.sendRemoteRunControl(runId, "pause");
    this.markPause(runId, "pausing");
  }

  async requestResume(runId: string) {
    const own = this.sessionByRun(runId);
    if (own) own.resumeRun();
    else await this.sendRemoteRunControl(runId, "resume");
    this.markPause(runId, "none");
  }

  async refreshInterrupted(): Promise<void> {
    if (this.disposed) return;
    const workspace = this.selWorkspace;
    const active = () => !this.disposed && this.selWorkspace === workspace;
    const previousRuns = this.state.runs;
    const runs = await findInterruptedRuns(this.store, Date.now(), this.openSince).catch((): Run[] => []);
    if (!runs.length || !active()) return;
    const previousList = this.state.convs;
    const convs = await this.store.listConversations().catch(() => undefined);
    if (!active()) return;
    const shown = this.state.conv, navigation = this.navSeq;
    const current = shown && runs.some((run) => run.conversationId === shown.id)
      ? await this.store.getConversation(shown.id).catch(() => undefined) : undefined;
    if (!active()) return;
    const byId = { ...this.state.runs };
    for (const run of runs) {
      if (byId[run.id] === previousRuns[run.id]) byId[run.id] = run;
    }
    this.set({ runs: byId, ...(convs && previousList === this.state.convs ? { convs } : {}),
      ...(current && navigation === this.navSeq && shown === this.state.conv ? { conv: current } : {}) });
    // The line in the top band belonged to the run that was cut off: nobody else would take it down, and its "Review" leads nowhere.
    if (convs && !convs.some((c) => c.lastStatus === "running" || c.lastStatus === "waiting")) {
      try { this.mini.ui.island("rest", ""); } catch { /* outside the shell */ }
    }
    this.tasksChanged();
    this.announce();
    if (this.state.ready) void this.goOnAfterCut(runs);
    else this.cutOff.push(...runs);
  }

  /** When this view was opened: an owner that wrote since may only be waking up (core/resume.ts `AWAKE_MS`). */
  private readonly openSince = Date.now();
  /** Jobs found cut off before the chats were loaded. */
  private cutOff: Run[] = [];

  /** The person's own jobs that Mini closed on go on from where they stopped. The view that found one takes it; others stay with Resume. */
  private async goOnAfterCut(runs: readonly Run[]): Promise<void> {
    if (!this.ownerView || !readSettings(this.mini.settings).afterRestart) return;
    for (const { id, conversationId } of runs) {
      const [run, conv] = await Promise.all([this.store.getRun(id), this.store.getConversation(conversationId)]).catch(() => []);
      if (this.disposed || !run || !goesOnByItself(run, conv, Date.now())) continue;
      let session = this.sessionMap.get(conversationId);
      if (!session) this.sessionMap.set(conversationId, (session = this.makeSession(conversationId)));
      const shown = conv?.bot ? this.botGoesOn(run) : undefined;
      // Not here after all (another view was first, or a question stayed open): it stands in its chat with Resume.
      void session.resumeInterrupted(id, true).catch(() => this.refreshList()).then(() => shown).then(() => (conv?.bot ? this.refreshBotStatus(conversationId) : undefined)).catch(() => undefined);
    }
  }

  /** A bot's cut-off run goes on: its message is in the chat, so the copy kept as unsent goes, and what the chat says of the bot is read again. */
  private async botGoesOn(run: Run): Promise<void> {
    await settleSent(this.store, run).catch(() => undefined);
    if (this.state.conv?.id !== run.conversationId) return;
    await this.showJournal(run.conversationId).catch(() => undefined);
    await this.refreshBotStatus(run.conversationId);
  }

  async resumeInterrupted(runId: string): Promise<void | "unconfirmed"> {
    try {
      const run = await this.store.getRun(runId);
      if (run?.status !== "interrupted") throw new Error("This run is not interrupted.");
      let session = this.sessionMap.get(run.conversationId);
      if (!session) this.sessionMap.set(run.conversationId, (session = this.makeSession(run.conversationId)));
      const conv = await this.store.getConversation(run.conversationId);
      const shown = conv?.bot ? this.botGoesOn(run) : undefined;
      await session.resumeInterrupted(runId);
      if (conv?.bot) { await shown; void this.refreshBotStatus(run.conversationId); }
    } catch (error) {
      const run = await this.store.getRun(runId).catch(() => undefined);
      const conv = run ? await this.store.getConversation(run.conversationId).catch(() => undefined) : undefined;
      this.set({ error: errMessage(error), ...(run ? { runs: { ...this.state.runs, [run.id]: run } } : {}), ...(conv && this.state.conv?.id === conv.id ? { conv } : {}) });
      await this.refreshList();
      return "unconfirmed";
    }
  }

  async discardInterrupted(runId: string): Promise<void | "unconfirmed"> {
    try {
      const run = await discardInterruptedRun(this.store, runId, this.platform);
      const conv = await this.store.getConversation(run.conversationId);
      this.set({ runs: { ...this.state.runs, [run.id]: run }, ...(conv && this.state.conv?.id === conv.id ? { conv } : {}) });
      await this.refreshList();
      this.tasksChanged();
      this.announce();
    } catch (error) {
      this.set({ error: errMessage(error) });
      return "unconfirmed";
    }
  }

  private markPause(runId: string, how: "pausing" | "paused" | "none") {
    const t = this.state.tasks;
    const pausing = t.pausing.filter((x) => x !== runId);
    if (how === "pausing") pausing.push(runId);
    this.set({ tasks: { ...t, pausing, runs: t.runs.map((r) => (r.id === runId ? { ...r, paused: how === "paused" || undefined, ...(how === "none" ? { takenOver: undefined } : {}) } : r)) } });
  }

  /**
   * Take over a run (H8): it pauses at its next step, its chat opens and the Browser tab it works in comes to the front, so
   * the person can read, steer or act on the page themselves. `handBack` gives it back.
   */
  async takeOver(runId: string, conversationId: string) {
    const own = this.sessionByRun(runId);
    if (own) own.takeOver();
    else await this.sendRemoteRunControl(runId, "takeover");
    this.markPause(runId, "pausing");
    this.set({ tasks: { ...this.state.tasks, runs: this.state.tasks.runs.map((r) => (r.id === runId ? { ...r, takenOver: true } : r)) } });
    await this.open(conversationId);
    const run = await this.store.getRun(runId).catch(() => undefined);
    const tab = run?.tabId ?? this.state.runs[runId]?.tabId;
    if (tab) {
      try {
        this.mini.ui.openView({ app: "dev.mini.browser", view: "main", slot: "pane", params: { tabId: tab } });
      } catch {
        // outside the shell
      }
    }
  }

  /** Hand a run back: it carries on from where it paused. */
  async handBack(runId: string) {
    const own = this.sessionByRun(runId);
    if (own) own.handBack();
    else await this.sendRemoteRunControl(runId, "handback");
    this.markPause(runId, "none");
  }

  /** Load a run record (a sub-agent's, or one the chat shows) into the state. */
  async loadRun(id: string): Promise<Run | undefined> {
    const have = this.state.runs[id];
    if (have && have.status !== "running") return have;
    const run = await this.store.getRun(id).catch(() => undefined);
    if (run && await this.store.isLeaving(run.conversationId).catch(() => false)) return undefined;
    if (run && !(have && have.status === "running")) this.set({ runs: { ...this.state.runs, [id]: run } });
    return run ?? have;
  }

  /** The Tasks view: every run (running ones first), those waiting for a slot, and the last seven days' usage. */
  async loadTasks() {
    const workspace = this.selWorkspace;
    const active = () => !this.disposed && this.selWorkspace === workspace;
    const [runs, queue] = await Promise.all([
      this.store.listRuns().catch(() => undefined),
      this.mini.kv.get<QueuedTask[]>(K.queued).then(value => ({ ok: true as const, value }), () => ({ ok: false as const })),
    ]);
    if (!active()) return;
    if (!runs) {
      this.set({ tasks: { ...this.state.tasks, readError: true } });
      return;
    }
    const now = Date.now();
    const queuedRaw = queue.ok ? queue.value : this.state.tasks.queued;
    const queued = (Array.isArray(queuedRaw) ? queuedRaw : []).filter((q) => now - q.at < QUEUED_FRESH_MS);
    const top = runs.filter((r) => !r.parentRunId);
    const { days, totals } = usageLast7Days(top, now);
    // The whole list, sub-agents included: whether it is full is judged from it, and `usageAdvice` leaves them out itself.
    const advice = this.adviceFor(runs, now);
    const listed = new Set(runs.map(r => r.id));
    // Recoverable work in a retained chat stays actionable even when it is no longer in recent activity.
    const older = await Promise.all(this.state.convs.filter(c => c.lastStatus === "interrupted" && c.lastRunId && !listed.has(c.lastRunId))
      .slice(0, 100).map(async chat => {
        if (!chat.lastRunId) return undefined;
        const run = await this.store.getRun(chat.lastRunId);
        return run?.status === "interrupted" && run.resume && run.conversationId === chat.id && !run.parentRunId ? runSummary(run) : undefined;
      })).catch(() => undefined);
    if (!active()) return;
    if (!older) {
      this.set({ tasks: { ...this.state.tasks, readError: true } });
      return;
    }
    const order = (r: RunSummary) => r.status === "running" || r.status === "waiting" ? 0 : r.status === "interrupted" ? 1 : 2;
    const sorted = [...top, ...older.filter(r => r !== undefined)].sort((a, b) => order(a) - order(b) || b.startedAt - a.startedAt).slice(0, 100);
    // A pause that was asked for stays "pausing" until the run's record says it holds; a run that ended is no longer pausing.
    const pausing = this.state.tasks.pausing.filter((id) => sorted.some((r) => r.id === id && (r.status === "running" || r.status === "waiting") && !r.paused));
    this.set({ tasks: { loaded: true, runs: sorted, queued, days, totals, pausing, ...(advice ? { advice } : {}), ...(!queue.ok ? { queueReadError: true } : {}) } });
    // A removed run whose message was sent, edited or dropped since can no longer be put back: its Undo goes.
    for (const r of this.state.queueRemoved ?? []) if (!this.canUndoRemoveWaiting(r.id)) this.forgetRemovedWaiting(r.id);
    this.schedulePoll();
  }

  /** What the week's runs say about tokens. A price table that cannot be read leaves the estimates; nothing here can fail the list. */
  private adviceFor(runs: readonly RunSummary[], now: number): UsageAdvice | undefined {
    let table: PriceTable = {};
    try { table = prices(readSettings(this.mini.settings).modelPrices); } catch { /* estimates */ }
    try { return usageAdvice(runs, this.state.convs, now, table); } catch { return undefined; }
  }

  /** "Ask the Agent" under the week's usage: a new chat with the numbers in the box. Nothing is sent until the person sends it. */
  askAboutUsage(): void {
    const advice = this.state.tasks.advice;
    if (!advice) return;
    this.newChat();
    this.set({ prefill: { text: usageQuestion(advice), n: (this.state.prefill?.n ?? 0) + 1 } });
  }

  /**
   * The Tasks view is open: load it now, then keep it in step with events (runs starting, changing and ending in this
   * view; the host and other panes waking it; the live poll while something runs) instead of on a timer of its own.
   * Returns the function to call when the view closes.
   */
  watchTasks(): () => void {
    this.tasksWatchers++;
    void this.refreshTasks();
    let off = false;
    return () => {
      if (off) return;
      off = true;
      this.tasksWatchers = Math.max(0, this.tasksWatchers - 1);
      if (!this.tasksWatchers) {
        clearTimeout(this.tasksTimer);
        this.tasksTimer = undefined;
        // Undo of a Remove lives on the Tasks page only; the message itself stays held in its chat's queue.
        this.forgetRemovedWaiting();
      }
    };
  }

  /** Something the Tasks view lists changed: refresh it, once per burst (a streaming run sends many events). */
  private tasksChanged() {
    if (!this.tasksWatchers || this.disposed || this.tasksTimer) return;
    this.tasksTimer = setTimeout(() => {
      this.tasksTimer = undefined;
      if (this.tasksWatchers && !this.disposed) void this.refreshTasks();
    }, TASKS_REFRESH_MS);
  }

  /** One load at a time; a change that arrives meanwhile loads once more. */
  refreshTasks(): Promise<void> {
    if (this.tasksLoading) {
      this.tasksAgain = true;
      return this.tasksLoading;
    }
    const go = async () => {
      try {
        do {
          this.tasksAgain = false;
          await this.loadTasks().catch(() => {});
        } while (this.tasksAgain && this.tasksWatchers > 0 && !this.disposed);
      } finally {
        this.tasksLoading = undefined;
      }
    };
    this.tasksLoading = go();
    return this.tasksLoading;
  }

  /**
   * Publish this view's runs that wait for a slot so the Tasks view in any pane lists them. One write at a time, each
   * reading the sessions when its turn comes: every run waits for a moment, and two overlapping writes landing out of
   * order would put a finished run's entry back with nothing left to take it away.
   */
  private publishQueued(): Promise<void> {
    this.queuedWrite = this.queuedWrite.then(() => this.writeQueued());
    return this.queuedWrite;
  }

  private async writeQueued() {
    const mine: QueuedTask[] = [];
    for (const sess of this.allSessions()) {
      const st = sess.snapshot;
      if (st.running && st.waiting) mine.push({ id: this.queuedIdOf(st), conversationId: st.conversationId, title: titleFrom(st.text ?? "New chat"), at: Date.now(), owner: this.owner });
    }
    const key = JSON.stringify(mine.map((m) => m.id));
    if (!mine.length && !this.lastQueued) return;
    // An insert can land without its reply; retain a cleanup obligation until an empty publication is confirmed.
    if (mine.length) this.lastQueued = key;
    try {
      await updateKv<QueuedTask[]>(this.platform.store, K.queued, cur => {
        // Rebase on other panes' latest rows; a failed read is not an empty queue.
        const others = (Array.isArray(cur) ? cur : []).filter(q => q.owner !== this.owner && Date.now() - q.at < QUEUED_FRESH_MS);
        return [...others, ...mine];
      });
      if (!mine.length) this.lastQueued = "";
    } catch {
      // Leave the shared list untouched on unreadable storage and keep cleanup retryable.
    }
  }

  /** The id a waiting session's entry has in the queued list (`writeQueued`): this view's own, then its chat (or its text). */
  private queuedIdOf(st: SessionState): string {
    return `${this.owner}:${st.conversationId ?? st.text ?? ""}`;
  }

  /** Whether `q` waits for a slot in this view (the Tasks page lists other panes' queued runs too, which it cannot reach). */
  ownsWaiting(q: QueuedTask): boolean {
    return q.owner === this.owner;
  }

  /** This view's session that `q` names, only while it still waits for a free slot: it has not started. */
  private waitingSession(q: QueuedTask): AgentSession | undefined {
    if (!this.ownsWaiting(q)) return undefined;
    return this.allSessions().find((x) => {
      const st = x.snapshot;
      return st.running && st.waiting && this.queuedIdOf(st) === q.id;
    });
  }

  /** Whether "Remove" on the Tasks page can take `q` out of the queue (AGT-11): it waits here and has not started. */
  canRemoveWaiting(q: QueuedTask): boolean {
    return !!this.waitingSession(q);
  }

  /**
   * "Remove" on a queued row of the Tasks page (AGT-11): take a run that has not started out of the queue. The same stop
   * as the composer's Cancel while a chat waits for a slot: the session gives up its place in line and holds its message
   * first in its chat's queue, unsent. Only a session still waiting is touched; a run that has started never is (false).
   * While that message stays held, `undoRemoveWaiting` puts it back in line.
   */
  async removeWaiting(q: QueuedTask): Promise<boolean> {
    const sess = this.waitingSession(q);
    if (!sess) return false;
    const before = new Set(sess.snapshot.queue.map((x) => x.id));
    sess.stop();
    // The listing follows at once; the published list catches up through the session's own change.
    this.set({ tasks: { ...this.state.tasks, queued: this.state.tasks.queued.filter((x) => x.id !== q.id) } });
    await sess.idle();
    const st = sess.snapshot;
    const held = !st.running ? st.queue.find((x) => !before.has(x.id)) : undefined;
    if (held && !this.disposed) {
      this.removedQueue.set(q.id, { sess, messageId: held.id });
      this.set({ queueRemoved: [...(this.state.queueRemoved ?? []).filter((r) => r.id !== q.id), { id: q.id, title: q.title, at: Date.now() }] });
    }
    return true;
  }

  /** Whether the run taken out of the queue as `id` can still go back in line: its message is still held, first, unsent. */
  canUndoRemoveWaiting(id: string): boolean {
    const r = this.removedQueue.get(id);
    if (!r || this.disposed || !this.allSessions().includes(r.sess)) return false;
    const st = r.sess.snapshot;
    return !st.running && st.queue[0]?.id === r.messageId;
  }

  /** Undo of "Remove": the held message goes back in line for a free slot (at the end of the line). False once it cannot. */
  undoRemoveWaiting(id: string): boolean {
    const ok = this.canUndoRemoveWaiting(id);
    if (ok) this.removedQueue.get(id)?.sess.resume();
    this.forgetRemovedWaiting(id);
    return ok;
  }

  /** Drop the Undo for `id` (or every one) from the Tasks page. */
  forgetRemovedWaiting(id?: string) {
    if (id === undefined) this.removedQueue.clear();
    else this.removedQueue.delete(id);
    const left = id === undefined ? [] : (this.state.queueRemoved ?? []).filter((r) => r.id !== id);
    if (left.length !== (this.state.queueRemoved ?? []).length) this.set({ queueRemoved: left });
  }

  // ---------------------------------------------------------------- events and sync

  private isCurrent(sess: AgentSession, id: string | undefined): boolean {
    return id ? this.openId() === id : sess === this.draftSession;
  }

  private onSession(sess: AgentSession, st: SessionState) {
    if (!st.running) {
      this.remoteRunScopes.delete(sess);
      this.legacyRunControls.delete(sess);
    } else {
      const owner = this.remoteRunScopes.get(sess);
      if (!owner) {
        // The running transition predates slot wait, asynchronous admission and saving the run id.
        this.remoteRunScopes.set(sess, {
          runId: st.runId, scope: this.graphContextKey(), workspace: this.mini.context?.workspace,
          admissionRevision: this.runControlScopeRevision,
        });
      } else if (!owner.runId && st.runId) {
        this.remoteRunScopes.set(sess, {
          ...owner, runId: st.runId,
          crossedWhileStarting: owner.admissionRevision !== this.runControlScopeRevision || owner.scope !== this.graphContextKey(),
        });
      }
    }
    const id = st.conversationId;
    if (id) this.chatCache.delete(id);
    // A waiting new chat's session reports its chat's id: the only thing that binds a new chat to a chat (`claimFor`).
    if (id && this.pending.includes(sess) && !this.sessionMap.has(id)) this.claimFor(sess, id);
    if (id) this.settlePending(sess, st);
    const wasRunning = !!(id ? this.state.sessions[id]?.running : this.state.session.running && this.isCurrent(sess, id));
    const sessions = { ...this.state.sessions };
    if (id) {
      if (st.running || st.queue.length) sessions[id] = st;
      else delete sessions[id];
    }
    const patch: Partial<UiState> = { sessions };
    if (this.isCurrent(sess, id)) patch.session = st;
    // A run starting here reads the chat fresh from storage: it already has the settings saved here (and any made since).
    if (id && st.running && !wasRunning) this.botEdits.delete(id);
    this.set(patch);
    if (!st.running) {
      if (!id) {
        this.dropPending(sess);
        this.settleUnbound(sess, st);
      }
      void this.refreshList();
      if (id && this.state.conv?.id === id) {
        void this.store.getConversation(id).then((c) => c && this.markSeen(c));
        if (this.state.conv.bot) void this.refreshBotStatus(id);
      }
    }
    void this.publishQueued();
    this.tasksChanged();
    // A run started or ended here: other panes look now, and this view polls only while one of its runs goes.
    if (wasRunning !== st.running) {
      this.announce();
      this.schedulePoll(true);
      // A local server only knows a model's window once it has loaded it, which the run that just ended made it do:
      // ask again, so the next run in this chat knows when to compact.
      if (!st.running && this.state.modelsLoaded && this.runOptions(id).contextWindow === undefined) void this.learnWindows();
    }
    // (Last: what this change settled above, `settlePending` and `settleUnbound`, is done before a waiter looks.)
    for (const wake of this.sessionWaiters.splice(0)) wake();
  }

  /**
   * A conversation event that may be a waiting new chat's first save. An event says nothing about which session made it
   * (another chat's summary, another run, a save from elsewhere look the same), so it never binds a session, even with
   * only one new chat waiting: it is kept until a session itself reports that id (`claimFor`). A chat already in the
   * list is not a new chat's first save.
   */
  private holdFirstSave(c: Conversation) {
    if (this.sessionMap.has(c.id) || !this.pending.length || this.state.convs.some((x) => x.id === c.id)) return;
    this.unclaimed.set(c.id, c);
  }

  /** A waiting new chat's session reported its chat's id: bind them, and show the chat if it is the open new chat. */
  private claimFor(sess: AgentSession, id: string) {
    const held = this.unclaimed.get(id);
    if (!this.bind(sess, id) || this.state.conv) return;
    // Until it is shown, the composer on screen is that chat's: what is typed, attached or sent there goes to it.
    this.binding = { id };
    const still = () => this.binding?.id === id && !this.state.conv;
    const show = (c: Conversation) => {
      // Not if the person moved on meanwhile (`newChat` and `open` end the binding, taking what is on screen with them).
      if (!still()) return;
      clearTimeout(this.bindRetry);
      this.binding = undefined;
      this.set({ conv: this.withListFields(c) });
      this.set({ session: this.currentSessionState() });
      this.rememberConv(id);
    };
    // Its saved copy cannot be read yet. The binding stays: the composer on screen is still that chat's, so what is typed,
    // attached or sent there keeps going to it (never to an empty new chat or a fresh session), and the read is retried.
    const failed = (attempt: number) => {
      if (!still()) return;
      if (attempt < BIND_RETRY_MS.length) {
        this.bindRetry = setTimeout(() => read(attempt + 1), BIND_RETRY_MS[attempt]);
        return;
      }
      this.note("The new chat was saved but could not be shown. What you type and send here still goes to it; open it from the list to see it.");
    };
    const read = (attempt: number) => {
      if (!still()) return;
      void this.store.getConversation(id).then((c) => (c ? show(c) : failed(attempt)), () => failed(attempt));
    };
    if (held) show(held);
    // Its first save was not held (the list already had it): read it.
    else read(0);
  }

  private dropPending(sess: AgentSession) {
    this.pending = this.pending.filter((x) => x !== sess);
    if (!this.pending.length) this.unclaimed.clear();
    const waiters = this.claimWaiters;
    this.claimWaiters = [];
    for (const wake of waiters) wake();
  }

  /** Settles once chat `id` is not a new chat's first save waiting for its session (bound, or no new chat is left). */
  private async whenClaimed(id: string) {
    while (this.unclaimed.has(id)) await new Promise<void>((r) => this.claimWaiters.push(r));
  }

  /** `sess`, a new chat's session, now runs chat `id`. True if it was the open new chat's. */
  private bind(sess: AgentSession, id: string): boolean {
    this.unclaimed.delete(id);
    this.dropPending(sess);
    this.sessionMap.set(id, sess);
    const wasDraft = this.draftSession === sess;
    if (wasDraft) this.draftSession = undefined;
    // What is still unsent in that new chat (a hand-off's text left in place while a starter went out, an edit made while
    // the chat was being created) moves to the chat: from the new-chat slot if it is still that one, else from where it
    // was held when the person started another new chat. A typed message that went out was already cleared by `send`.
    const unsent = wasDraft ? this.takeNewChatDraft() : this.heldDrafts.get(sess);
    this.heldDrafts.delete(sess);
    const restored = unsent?.recId ? this.reviewedDrafts.get(unsent.recId) : undefined;
    if (restored) restored.text = unsent?.text ?? "";
    if (unsent?.text.trim() && !restored) {
      this.writeDraft(id, unsent.text);
      // The same text at the same version: a typed send still on its way (a skill being read) clears it there (`send`).
      if (unsent.rev !== undefined) this.draftRevs.set(id, unsent.rev);
    }
    if (unsent?.chips.length) this.chipsOf.set(id, unsent.chips);
    // Its saved copy becomes the chat's (`chatRecs`) in the same write: its chips stay saved until they are sent or
    // removed, and its words until the chat's own draft is stored (`storeBoundText`). Never a moment with no copy.
    const recId = unsent?.recId;
    if (recId) {
      if (this.chatRecs.has(id)) this.dropRec(recId);
      else this.chatRecs.set(id, recId);
    }
    if (unsent?.text.trim() && !restored) this.storeBoundText(id, unsent.text);
    // Messages still on their way in it (queued behind its first, or steering) are that chat's: a view that dies before
    // they are saved leaves them offered for that chat, not as messages of no chat.
    for (const p of this.pendingSends.get(sess) ?? []) p.rec = { ...p.rec, fromConv: id };
    void this.unsent.schedule(0);
    return wasDraft;
  }

  /**
   * Empty the new-chat slot and return what was in it. Its chips come along only if they were put aside (`chipsOf`)
   * because another chat is open: while the new chat is shown they are in UI state and stay with what is shown.
   */
  private takeNewChatDraft(): HeldDraft {
    const taken: HeldDraft = { text: this.newChatDraft, rev: this.draftRevs.get(undefined), chips: this.chipsOf.get(undefined) ?? [], recId: this.slotRec };
    // Its saved copy goes with it (held, or into its chat); the next words in the slot get a record of their own.
    this.slotRec = undefined;
    this.chipsOf.delete(undefined);
    this.writeDraft(undefined, "");
    return taken;
  }

  /**
   * The chat as the person has it in the list (pin, name, project) and its bot settings, over a copy a run holds in
   * memory: settings saved from this view win until a copy that has them arrives, a bot stays a bot, and the newest
   * quiet-check count is kept (the run itself adds to it).
   */
  private withListFields(c: Conversation): Conversation {
    const cur = this.state.conv?.id === c.id ? this.state.conv : undefined;
    const sum = this.state.convs.find((x) => x.id === c.id);
    const out = { ...c };
    if (cur) {
      out.pinned = cur.pinned;
      out.archived = cur.archived;
      out.project = cur.project;
      out.projectId = cur.projectId;
      out.projectWorkspace = cur.projectWorkspace;
      out.memoryOff = cur.memoryOff;
      if (cur.planFirst !== undefined) out.planFirst = cur.planFirst;
      if (cur.canvas !== undefined) out.canvas = cur.canvas;
      if (cur.titleSet) {
        out.title = cur.title;
        out.titleSet = true;
      }
      if ((cur.seenAt ?? 0) > (out.seenAt ?? 0)) out.seenAt = cur.seenAt;
    } else if (sum) {
      out.pinned = sum.pinned;
      out.archived = sum.archived;
      out.project = sum.project;
    }
    if (cur?.bot || sum?.bot) out.bot = true;
    for (const q of [cur?.quietChecks, sum?.quietChecks]) if (q && q.lastAt > (out.quietChecks?.lastAt ?? 0)) out.quietChecks = { ...q };
    const edits = this.botEdits.get(c.id);
    if (edits) {
      if (sameSettings(c, edits)) this.botEdits.delete(c.id);
      else Object.assign(out, edits);
    }
    return out;
  }

  private onEvent(ev: AgentEvent) {
    switch (ev.type) {
      case "run": {
        this.toastSettled(ev.run, this.state.runs[ev.run.id]?.status);
        this.liveSurfaces.sync(ev.run);
        this.set({ runs: { ...this.state.runs, [ev.run.id]: ev.run } });
        this.noteStainSent(ev.run);
        // The loop saves the run as paused when it really holds at a checkpoint: that is when "pausing" becomes "paused".
        const known = this.state.tasks.runs.find((r) => r.id === ev.run.id);
        if (ev.run.paused && (!known?.paused || this.state.tasks.pausing.includes(ev.run.id))) this.markPause(ev.run.id, "paused");
        else if (!ev.run.paused && known?.paused) this.markPause(ev.run.id, "none");
        this.tasksChanged();
        break;
      }
      case "thinking": {
        const run = this.state.runs[ev.runId];
        if (!run) break;
        const segs = [...run.segments];
        const last = segs[segs.length - 1];
        if (last && last.type === "thinking") segs[segs.length - 1] = { type: "thinking", text: last.text + ev.delta };
        else segs.push({ type: "thinking", text: ev.delta });
        this.streamed(ev.runId, { ...run, segments: segs });
        break;
      }
      case "text": {
        const run = this.state.runs[ev.runId];
        if (!run) break;
        const segs = [...run.segments];
        const last = segs[segs.length - 1];
        if (last && last.type === "text") segs[segs.length - 1] = { type: "text", text: last.text + ev.delta };
        else segs.push({ type: "text", text: ev.delta });
        this.streamed(ev.runId, { ...run, segments: segs });
        break;
      }
      case "surface_draft":
        this.liveSurfaces.take(ev);
        break;
      case "conversation": {
        // Before the list gets it: whether the list already had it says whether it can be a new chat's first save.
        this.holdFirstSave(ev.conversation);
        const c = this.withListFields(ev.conversation);
        const convs = [convSummary(c), ...this.state.convs.filter((x) => x.id !== c.id)];
        const patch: Partial<UiState> = { convs };
        // Show it if it is the open conversation. The open new chat becomes its chat when its session says so (`claimFor`).
        if (this.state.conv?.id === c.id) patch.conv = c;
        this.set(patch);
        if (patch.conv) {
          this.rememberConv(c.id);
          if (c.lastStatus !== "running" && c.lastStatus !== "waiting") void this.markSeen(c);
        }
        this.tasksChanged();
        break;
      }
      case "work":
        this.workPanel.take(ev.conversationId, ev.work);
        break;
      case "canvas": {
        const moved = <T extends { id: string; canvas?: boolean }>(x: T): T => (x.id === ev.conversationId ? { ...x, canvas: true } : x);
        this.set({ convs: this.state.convs.map(moved), ...(this.state.conv ? { conv: moved(this.state.conv) } : {}) });
        break;
      }
      case "queue": {
        const queuedMessages = { ...this.state.queuedMessages };
        if (ev.items.length) queuedMessages[ev.conversationId] = ev.items;
        else delete queuedMessages[ev.conversationId];
        this.set({ queuedMessages });
        break;
      }
      case "settled":
        // Everything after the run (memory, delivery, a bot's health and dead letters) is saved now.
        void this.workPanel.settled(ev.conversationId);
        this.tasksChanged();
        if (this.state.studioOpen && (!this.state.studioBotId || this.state.studioBotId === ev.conversationId)) this.botsQuiet((b) => b.loadDeadLetters(this.state.studioBotId));
        if (ev.skillOffer) void this.showSkillOffer(ev.conversationId, ev.skillOffer);
        break;
      case "island":
        break;
    }
  }

  /** A run settled while the Agent view is out of sight: tell the person in the shell (src/ui/attention.ts). */
  private toastSettled(run: Run, was: RunStatus | undefined): void {
    const chat = this.state.conv?.id === run.conversationId ? this.state.conv : this.state.convs.find((c) => c.id === run.conversationId);
    // A window the person has left counts as out of sight even while this pane is still on screen.
    const focused = typeof document === "undefined" || typeof document.hasFocus !== "function" || document.hasFocus();
    const ended = run.status === "stopped" || run.status === "done" || run.status === "error";
    const userStopped = ended && this.userStopped.delete(run.conversationId) && run.status === "stopped";
    if (userStopped) return;
    const t = settledToast(run, { was, visible: viewVisible(this.shellVisible) && focused, bot: botOwned(chat) });
    if (!t) return;
    toastOpenRun(this, t.text, t.runId, t.error);
  }

  /** A chat was made or removed outside this view's own steps (Passing paper's Copy, src/duplicate.ts): list again here and tell the other Agent panes. */
  async chatsChanged(): Promise<void> {
    await this.refreshList();
    this.announce();
  }

  /** Retry just the list that could not be read. Never choose a chat or restart workspace boot. */
  async retryChatList(review: UiState["chatListRead"]): Promise<void> {
    if (this.disposed || review?.phase !== "unavailable" || this.state.chatListRead !== review) return;
    const workspace = this.selWorkspace, hostWorkspace = this.mini.context?.workspace;
    if (workspace !== hostWorkspace) return;
    const reading = { phase: "checking" } as const;
    this.set({ chatListRead: reading });
    const convs = await this.readList();
    if (this.disposed || this.selWorkspace !== workspace || this.mini.context?.workspace !== hostWorkspace ||
        this.state.chatListRead !== reading) return;
    if (convs) this.set({ convs, chatListRead: undefined });
    else this.set({ chatListRead: { phase: "unavailable" } });
  }

  /** Counts every change to the chat list on screen (`set`), for `readList`. */
  private listRev = 0;
  /**
   * The chat list as stored now. One whose read began before a chat was made, changed or deleted here is older than what is on
   * screen: shown, it would bring a deleted chat back or take a new one away. It is read again instead. Undefined when it
   * could not be read.
   */
  private readList(tries = 0): Promise<ConversationSummary[] | undefined> {
    const rev = this.listRev;
    return this.store.listConversations().then((convs) => (rev === this.listRev || tries >= 3 || this.disposed ? convs : this.readList(tries + 1)), () => undefined);
  }

  private async refreshList() {
    const workspace = this.selWorkspace, hostWorkspace = this.mini.context?.workspace;
    const convs = await this.readList();
    if (this.disposed || this.selWorkspace !== workspace || this.mini.context?.workspace !== hostWorkspace) return undefined;
    if (convs) this.set({ convs, chatListRead: undefined });
    void this.completeMoved(convs);
    void this.syncLeaving();
    void this.loadBotStarted(); // what the bots handed to each other follows the list (nothing is read with no bot)
    this.schedulePoll();
    return convs;
  }

  // ---------------------------------------------------------------- live sync: no idle work

  /**
   * Follow changes made elsewhere without a timer while idle. The view wakes when it comes back into sight or the window gets
   * focus, on the host's events for this app (its requests, its schedules, `app.event`s its worker sends) and when another Agent
   * pane says something changed. It polls only while a run is going or waiting somewhere, only while it can be seen.
   */
  private startLiveSync() {
    if (this.liveStarted || this.disposed) return;
    this.liveStarted = true;
    const wake = () => this.wake();
    // Back in sight: look now, and read the list even while the open chat streams, so chats and bots made elsewhere in
    // the meantime (Portal, Recipes, another app's `agent.bot.create.v1`) show up at once.
    const seen = () => {
      if (!viewVisible(this.shellVisible)) return;
      this.wake();
      void this.refreshList();
      this.loadBotPictures(true); // a picture changed in another view while this one was away
    };
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      const onVisibility = () => (viewVisible(this.shellVisible) ? seen() : this.stopPoll());
      document.addEventListener("visibilitychange", onVisibility);
      this.liveOffs.push(() => document.removeEventListener("visibilitychange", onVisibility));
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("focus", seen);
      this.liveOffs.push(() => window.removeEventListener("focus", seen));
    }
    // The shell says when this view is shown or parked: a parked pane is still a visible document.
    try {
      this.liveOffs.push(this.mini.on("visibility", (v) => {
        this.shellVisible = v !== false;
        if (this.shellVisible) seen();
        else this.stopPoll();
      }));
    } catch {
      // outside the shell
    }
    // Another workspace: this one's chat in front and unsent text are kept, and the new one's come back.
    try {
      this.liveOffs.push(this.mini.on("context", (e) => {
        this.runControlScopeRevision++;
        const next = this.mini.context?.workspace ?? (e as { context?: { workspace?: string } } | undefined)?.context?.workspace;
        if (!next || next === this.selWorkspace) return;
        const switching = this.switchWorkspace(next);
        this.workspaceSwitch = switching;
        void switching;
      }));
    } catch {
      // outside the shell
    }
    // (Not for the unsent list's own announcements: `UnsentStore` reads those, and they say nothing about runs.)
    // (Nor for Stain's word, round one hundred and sixty-one: a keep says nothing about a run starting or ending.)
    const runWake = (e: unknown) => {
      const name = (e as { name?: unknown } | undefined)?.name;
      if (name !== UNSENT_EVENT && name !== STAIN_KEPT_EVENT) wake();
    };
    // The open chat was saved by somebody else: a call or a voice note (`agent.ask.v1` runs in the worker), the command line, a
    // routine. This view's own runs save it all the time, and need no second look.
    try {
      this.liveOffs.push(this.mini.on("storage.changed", (e) => {
        const id = this.state.conv?.id;
        // A chat was deleted or brought back in another view: this one agrees at once.
        if ((e as { key?: unknown } | undefined)?.key === K.leaving) void this.refreshList();
        if (id && (e as { key?: unknown } | undefined)?.key === K.conv(id) && !this.ownRunning()) wake();
      }));
    } catch {
      // no event socket here (outside Mini)
    }
    for (const type of ["request.created", "request.decided", "schedule.fired", "app.event"]) {
      try {
        this.liveOffs.push(this.mini.on(type, runWake));
      } catch {
        // no event socket here (outside Mini)
      }
    }
    try {
      this.liveOffs.push(this.mini.on("app.event", (e) => this.onRemotePrompt(e)));
    } catch {
      // no event socket here (outside Mini)
    }
    this.channel = openLiveChannel(wake);
    // Round one hundred and fifty-eight: another Agent view's run kept a value (heard only with the lab on, `stainKeptHeard`).
    this.stainChannel = openStainChannel((data) => this.stainWordHeard(data));
    // Round one hundred and sixty-one: the same word through the host, which reaches views in sandboxed frames.
    try {
      this.liveOffs.push(this.mini.on("app.event", (e) => {
        const ev = e as { name?: unknown; data?: unknown } | undefined;
        if (ev?.name === STAIN_KEPT_EVENT) this.stainWordHeard(ev.data);
      }));
    } catch {
      // no event socket here (outside Mini)
    }
    this.schedulePoll(true);
  }

  // ---------------------------------------------------------------- follow Remote

  /** Does this view switch to the chat a Remote prompt is for? The quick toggle in the top bar. */
  followingRemote(): boolean {
    return this.state.followRemote !== false;
  }

  setFollowRemote(on: boolean) {
    try {
      localStorage.setItem(FOLLOW_REMOTE_KEY, on ? "1" : "0");
    } catch {
      // storage blocked: the choice lasts for this view only
    }
    this.set({ followRemote: on });
    if (on && this.remote) {
      this.remote.opened = undefined;
      void this.followRemotePrompt();
    }
  }

  toggleFollowRemote() {
    this.setFollowRemote(!this.followingRemote());
  }

  /**
   * Remote sent the agent a prompt (`agent.ask.v1` runs headless in the worker, so no session of this view hears it). Look
   * now and keep polling until its chat says it is live, so the person's message and the streaming reply show at once;
   * while following, switch to that chat (a new one as soon as it appears).
   */
  onRemotePrompt(e: unknown) {
    const ev = e as { name?: unknown; data?: Record<string, unknown> } | undefined;
    if (ev?.name !== REMOTE_PROMPT_EVENT || this.disposed) return;
    const d = ev.data && typeof ev.data === "object" ? ev.data : {};
    const id = typeof d.conversationId === "string" && d.conversationId ? d.conversationId : undefined;
    const now = Date.now();
    if (d.phase !== "done" || !this.remote) {
      this.remote = {
        since: typeof d.at === "number" ? Math.min(d.at, now) : now,
        until: now + REMOTE_EXPECT_MS,
        known: new Set(this.state.convs.map((c) => c.id)),
        ...(id ? { target: id } : {}),
        follow: d.follow !== false,
      };
    } else {
      // The turn ended: one more look shows the final reply, then the chat's own status decides on polling.
      this.remote.until = Math.min(this.remote.until, now + LIVE_POLL_MS);
      if (id && !this.remote.target) this.remote.target = id;
    }
    void this.followRemotePrompt();
    if (this.liveStarted) void this.runSync().then(() => this.schedulePoll(true));
  }

  /** Switch to the chat of the latest Remote prompt, once, while following (the person can then move on freely). */
  private async followRemotePrompt(): Promise<void> {
    const r = this.remote;
    if (!r || !r.follow || !this.followingRemote()) return;
    if (!r.target) {
      // A new chat: the first one that was not there before the prompt and was saved since.
      const fresh = this.state.convs
        .filter((c) => !r.known.has(c.id) && !c.bot && c.updatedAt >= r.since - 2000)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (!fresh) return;
      r.target = fresh.id;
    }
    const id = r.target;
    if (r.opened === id) return;
    r.opened = id;
    if (this.state.conv?.id === id) return;
    await this.open(id).catch(() => false);
  }

  private expectingRemote(): boolean {
    return !!this.remote && Date.now() < this.remote.until;
  }

  /** Something may have changed elsewhere: look now (a burst of reasons is read as one), then poll only if a run is live. */
  wake() {
    if (this.disposed || !this.liveStarted) return;
    clearTimeout(this.wakeTimer);
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = undefined;
      if (this.disposed || !viewVisible(this.shellVisible)) return;
      void this.runSync().then(() => this.schedulePoll(true));
    }, WAKE_DEBOUNCE_MS);
  }

  /** Tell the other Agent panes of this window to look (a run started, ended, or was asked to stop or pause). */
  private announce() {
    try {
      this.channel?.postMessage({ at: Date.now() });
    } catch {
      // closed
    }
    // Across sandboxed frames (opaque origins, no shared channel): through the host, to every view of this app.
    try {
      void this.mini.request("POST", "/api/v1/app-events", { name: LIVE_EVENT }).catch(() => undefined);
    } catch {
      // outside Mini
    }
  }

  private ownRunning(): boolean {
    return this.allSessions().some((x) => x.snapshot.running);
  }

  private liveInputs(): LiveInputs {
    const t = this.state.tasks;
    return {
      ownRunning: this.ownRunning(),
      publishedQueue: !!this.lastQueued,
      statuses: [
        this.state.conv?.lastStatus,
        ...this.state.convs.map((c) => c.lastStatus),
        ...(t.loaded ? t.runs.map((r) => r.status) : []),
        // A prompt Remote just sent: its chat may not be saved yet, so keep looking for a while.
        ...(this.expectingRemote() ? ["running"] : []),
      ],
    };
  }

  private stopPoll() {
    clearTimeout(this.pollTimer);
    this.pollTimer = undefined;
  }

  /** Poll if (and only if) something live needs it and the view can be seen. `reset`: start again from the shortest delay. */
  private schedulePoll(reset = false) {
    if (this.disposed || !this.liveStarted) return;
    if (reset) {
      this.stopPoll();
      this.pollDelay = LIVE_POLL_MS;
    }
    if (!viewVisible(this.shellVisible) || !needsLivePoll(this.liveInputs())) {
      this.stopPoll();
      this.pollDelay = LIVE_POLL_MS;
      return;
    }
    if (this.pollTimer || this.inflight) return; // the poll in flight schedules the next one
    this.pollTimer = setTimeout(() => void this.pollOnce(), this.pollDelay);
  }

  private async pollOnce() {
    this.pollTimer = undefined;
    if (this.disposed) return;
    await this.refreshInterrupted();
    const changed = await this.runSync();
    // A run that keeps changing is followed every 2 s; one that looks stuck is checked less and less often, up to every 30 s.
    this.pollDelay = nextPollDelay(this.pollDelay, changed, this.ownRunning());
    this.schedulePoll();
  }

  /** One sync at a time; a reason that arrives meanwhile runs it once more. */
  private runSync(): Promise<boolean> {
    void this.scheduler?.tick();
    if (this.inflight) {
      this.syncAgain = true;
      return this.inflight;
    }
    const run = async () => {
      let changed = false;
      try {
        do {
          this.syncAgain = false;
          changed = (await this.sync().catch(() => false)) || changed;
        } while (this.syncAgain && !this.disposed);
      } finally {
        this.inflight = undefined;
      }
      return changed;
    };
    this.inflight = run();
    return this.inflight;
  }

  /** Is a poll timer set right now (tests: an idle view has none), and with which delay. */
  livePoll(): { polling: boolean; delay: number } {
    return { polling: !!this.pollTimer, delay: this.pollTimer ? this.pollDelay : 0 };
  }

  /** Pick up runs started elsewhere (another pane, the CLI), stop and pause requests for our runs, and our waiting list. */
  /** Runs one poll now (tests). */
  sync_forTest() {
    return this.sync();
  }

  private async sync(): Promise<boolean> {
    void this.syncLeaving();
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
    let ownRunning = false;
    let changed = false;
    for (const sess of this.allSessions()) {
      const rid = sess.snapshot.runId;
      if (!sess.snapshot.running) continue;
      ownRunning = true;
      if (!rid) continue;
      const stop = await this.mini.kv.get(STOP_KEY(rid)).catch(() => undefined);
      if (stop) {
        sess.stop();
        this.mini.kv.delete(STOP_KEY(rid)).catch(() => {});
        changed = true;
        continue;
      }
      const owner = this.remoteRunScopes.get(sess);
      if (!owner || owner.runId !== rid || owner.crossedWhileStarting) continue;
      const revision = this.runControlScopeRevision;
      const current = () => !this.disposed && this.sessionByRun(rid) === sess && this.remoteRunScopes.get(sess) === owner &&
        this.selWorkspace === owner.workspace && this.mini.context?.workspace === owner.workspace &&
        this.runControlScopeRevision === revision && this.graphContextKey() === owner.scope;
      if (!current()) continue;
      const key = K.ctl(rid);
      const read = () => this.mini.kv.get<RemoteCommand>(key, owner.workspace).catch(() => undefined);
      const ctl = await read();
      if (current() && ctl && typeof ctl === "object") {
        const steers = remoteSteers(ctl);
        const ready = sess.acceptsRemoteSteer(rid);
        const controls = ["pause", "resume", "takeover", "handback"].includes(ctl.cmd ?? "");
        if (!controls && (!ready || !steers.length)) continue;
        // Claim just what we read. A racing writer's new command must not be deleted by this poll.
        // A waiting run may take its pause/resume, but saves steering for when its turn actually starts.
        const rest = !ready && steers.length ? { steers } : undefined;
        let claimed = false;
        let legacy = false;
        try {
          const replacement = rest ? { present: true, value: rest } : { present: false };
          const result = await this.mini.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", {
            key, expected: { present: true, value: ctl }, replacement, expectedWorkspace: owner.workspace,
          });
          claimed = result?.swapped === true;
        }
        catch (e) {
          // Unexpected/no reply is not ownership, even if the record is gone. Only a definite unsupported operation
          // means this is a legacy host.
          const err = e as { code?: string; message?: string } | null;
          legacy = (err?.code === "not_found" || err?.code === "invalid_input") &&
            /(?:unknown|unsupported|no operation).*compareExchange/i.test(err.message ?? "");
        }
        if (!current()) continue;
        if (legacy && controls && !steers.length) {
          // Keep pure legacy controls once per owning view, without a blind delete that can erase racing steers.
          // Run cleanup can remove the record. Mixed records and all steers require CAS.
          const latest = await read();
          const serialized = stableStringify(ctl);
          const seen = this.legacyRunControls.get(sess);
          if (!current() || stableStringify(latest) !== serialized ||
              (seen?.runId === rid && seen.serialized === serialized)) continue;
          this.legacyRunControls.set(sess, { runId: rid, serialized });
          claimed = true;
        }
        if (!claimed || !current()) continue;
        changed = true;
        if (ctl.cmd === "pause") {
          sess.pause();
          this.markPause(rid, "pausing");
        } else if (ctl.cmd === "resume") {
          sess.resumeRun();
          this.markPause(rid, "none");
        } else if (ctl.cmd === "takeover") {
          sess.takeOver();
          this.markPause(rid, "pausing");
        } else if (ctl.cmd === "handback") {
          sess.handBack();
          this.markPause(rid, "none");
        }
        if (ready) for (const steer of steers) sess.steerFromRemote(rid, steer);
      }
    }
    if (ownRunning || this.lastQueued) void this.publishQueued();
    const cur = this.state.conv;
    if (cur && this.state.sessions[cur.id]?.running) {
      this.tasksChanged(); // an open Tasks view still follows the other chats' runs
      // A chat Remote just started still shows up in the list (the open chat is not switched away from a run of this view).
      if (this.expectingRemote()) {
        const convs = await this.readList();
        if (convs && JSON.stringify(convs) !== JSON.stringify(this.state.convs)) this.set({ convs });
      }
      return true; // the open chat streams in through events
    }
    const convs = await this.readList();
    if (!convs) return changed;
    const listChanged = JSON.stringify(convs) !== JSON.stringify(this.state.convs);
    if (listChanged) this.set({ convs });
    changed ||= listChanged;
    if (this.remote) {
      await this.followRemotePrompt();
      if (this.state.conv?.id !== cur?.id) return true; // just switched to Remote's chat: that open read it fresh
    }
    if (cur) {
      const s = convs.find((c) => c.id === cur.id);
      if (!s && this.state.conv?.id === cur.id && (await this.store.deletionState(cur.id).catch(() => "none")) === "done" && this.state.conv?.id === cur.id) {
        this.leaveDeleted(cur.id);
        return true;
      }
      if (s && (s.updatedAt !== cur.updatedAt || s.lastStatus === "running" || s.lastStatus === "waiting")) {
        const moved = s.updatedAt !== cur.updatedAt;
        changed ||= moved;
        if (!moved && s.lastRunId && this.state.runs[s.lastRunId]) {
          // Only the live run's own record may have progressed; fetch just that 1 run instead of reloading the entire chat.
          const runId = s.lastRunId, prev = this.state.runs[runId];
          const nav = this.navSeq, scope = this.graphContextKey();
          const freshRun = await this.store.getRun(runId).catch(() => undefined);
          if (freshRun?.id === runId && freshRun.conversationId === cur.id && !this.disposed &&
              this.navSeq === nav && this.graphContextKey() === scope && this.state.conv?.id === cur.id &&
              this.state.runs[runId] === prev && foreignRunProgressed(prev, freshRun)) {
            changed = true;
            this.set({ runs: { ...this.state.runs, [runId]: freshRun } });
          }
        } else {
          await this.open(cur.id);
        }
        // A responsibility just ran (or one is going): its next run time moved.
        if (moved && cur.bot) void this.loadRoutines(cur.id);
      } else if (cur.bot) await this.refreshBotStatus(cur.id);
    }
    // The Tasks view lists runs of every chat: keep it in step while it is open, or while something it showed is live.
    if (this.tasksWatchers > 0 || (this.state.tasks.loaded && this.state.tasks.runs.some((r) => r.status === "running" || r.status === "waiting"))) await this.refreshTasks();
    return changed || ownRunning;
  }
}
