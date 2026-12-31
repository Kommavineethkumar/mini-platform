// The Agent view's state, as the controller keeps it and the views read it: chats, runs, sessions, the Tasks view, the
// memory sheet, the open bot's responsibilities. Types and pure helpers only (the controller re-exports them).
import type { IdeasState } from "./controllerIdeas";
import type { PromptFillState, PromptLibraryState } from "./controllerPrompts";
import type { PromptMarks } from "../core/promptLibrary";
import type { KeptAnswer } from "../core/kept-answers";
import type { FollowUp, Queued, SessionState } from "../core/session";
import type { BotVersion } from "../core/bot-history";
import type { BotMailRecord, MailOffReason } from "../core/mail";
import type { AcceptsFrom, WorkTask } from "../core/work";
import type { Commit, MemoryContext, MemoryFile, MemoryItem, MemoryUndo } from "../core/memory";
import type { ActionInfo, BotPastChatSummary, BudgetQuestion, ContextAttachment, ContextBreakdown, Conversation, ConversationSummary, DeadLetterEntry, ErrorClass, InteractionMode, Mode, ModelInfo, PromptTemplate, ProviderGroup, QueuedMessage, Run, RunOwnerView, RunSummary, SkillInfo, Thinking } from "../core/types";
import type { EffortLevel } from "@mini/kit";
import type { TaskGraph } from "../core/task-graph";
import type { IssueView } from "../core/run-health-view";
import type { DigestDropped } from "../core/background-digest";
import type { NoModelReason } from "../core/background-model";
import type { LookOutcome } from "../core/bot-look-run";
import type { BotJob } from "../core/bot-jobs";
import type { BotUpdate } from "../core/bot-updates";
import type { Diagnosis, DiagnoseSends, InstructionPatch } from "../core/diagnose";
import type { BackgroundModelView } from "./backgroundWords";
import type { PanelShown } from "./work/panelActions";
import type { Setup } from "../core/setups";
import type { CheckSide, CheckVerdict, NoCheck } from "../core/chat-test";
import type { BotMatch, BotProposal } from "../core/bot-offer";
import type { TeamBotOffer } from "../core/team-bot-offer";
import type { SkillDraft } from "../core/skillDraft";
import type { SkillInput } from "../core/skillSteps";
import type { UsageAdvice } from "../core/usage-advice";
import type { BotRoutine, BotStatus } from "./bot";
import type { MarksState } from "./controllerMarks";
import { OWNER_TIMEOUT_MS } from "../core/resume";

export type { FollowUp, Queued, SessionState };

/** One bot in the Mail view. `records` newest first; `unread` is what the portal still holds for it. */
/**
 * Stain (labs): a swap the person made in a workspace file from a request card: what the file held before, and the guard
 * its Undo writes under: the SHA-256 of what the swap wrote for an Editor file (round seventy), or, for a file written by
 * Files' own calls (`app: "files"`, round seventy-one), the revision Files answered for that write (none when it answered
 * none, and then Undo leaves the file as it is). Memory only.
 */
export interface StainFileSwap { path: string; from: string; to: string; before: string; writtenSha256?: string; app?: "files"; writtenRevision?: string; at: number }
export interface MailBotView { id: string; title: string; address?: string; reason?: MailOffReason; records?: BotMailRecord[]; unread: number }
export interface MailViewState { loading: boolean; bots: MailBotView[] }

/** One bot on the Work page: its queue on the team's boards. `held`: tasks whose report waits on this device. */
/**
 * `held`: the report waiting for the owner's yes, by task id, as it would be posted, when it is on this device. `details`: what
 * went wrong with a failed task in detail, by task id, when it ran on this device (the portal keeps a code).
 */
export interface WorkBotView { id: string; title: string; address?: string; /** AGT-50 · its owner's tag for board tasks. */ tag?: string; registered?: boolean; acceptsFrom?: AcceptsFrom; tasks: WorkTask[]; held?: Record<string, string>; details?: Record<string, string> }
/** The Work page, once opened. `team`: in a team workspace (a personal one has no portal queue). */
export interface WorkViewState { loading: boolean; team?: boolean; bots: WorkBotView[]; error?: string }
/** Run health's Issues as last read. `unread` is set only when the first read of the book failed: the tab then shows no list text. */
export interface HealthViewState { loading: boolean; on: boolean; issues: IssueView[]; unread?: true }

/** One bot's updates and its last look, as this view read them. */
export interface BotLookView {
  updates: BotUpdate[];
  /** The longer jobs it carries, those still going first (core/bot-jobs.ts). */
  jobs?: BotJob[];
  state?: { day: string; looks: number; usd: number; lastAt: number; last: LookOutcome; why?: NoModelReason };
}
/** A model a bot may look with, and the most each of its two calls can cost. */
export interface LookModel { key: string; label: string; askUsd: number; runUsd: number }
export interface BotLooksView {
  byId: Record<string, BotLookView>;
  models: LookModel[];
  /** The model a new Start offers. */
  suggested?: string;
  /** The day's limit all background AI shares, and what is used of it (absent: it could not be read). */
  capUsd: number;
  usedUsd?: number;
  /** The bots looking now because the person asked in this view. */
  looking: string[];
  loaded?: boolean;
}

/** What the Issues tab shows of the digest a background read would send. */
export type BackgroundPreview =
  | { state: "ready"; text: string; approxTokens: number; dropped: DigestDropped }
  | { state: "none"; reason: "no_run" | "not_shareable" | "not_finished" | "not_eligible" }
  | { state: "failed" };
/** The Issues tab's Background AI block as last read. */
export interface BackgroundViewState {
  loading: boolean;
  /** The switch is saved on, run health is on, and the person has confirmed the saved model with its price (a model typed in Settings reads as off until then). */
  on: boolean;
  /** USD a day; 0 is off. */
  capUsd: number;
  /** USD settled plus held today; absent when the ledger could not be read. */
  usedUsd?: number;
  chosen?: BackgroundModelView;
  /** The saved model cannot be used, and why. */
  chosenProblem?: NoModelReason;
  /** What Mini would suggest, cheapest first. */
  options: BackgroundModelView[];
  preview?: BackgroundPreview;
  failed?: "save";
}

/** A model "What went wrong?" would ask, with what one question costs at most (USD). */
export interface DiagnoseModel { key: string; label: string; rates: string; usd: number }
/** What is said beside the button after a try, or instead of one. */
export type DiagnoseNote = "changed" | "price_changed" | "turned_off" | "cap_off" | "cap_twice" | "spend_unread" | "refused" | "failed" | "slow" | "stopped" | "unreadable" | "not_saved";
/** The "What went wrong?" sheet (controllerDiagnose.ts). Kept in memory only. */
export interface DiagnoseState {
  runId: string;
  title?: string;
  convId?: string;
  /** Set when the run is a bot's. */
  bot?: { id: string; name: string };
  phase: "loading" | "unavailable" | "ready" | "turning_on" | "asking" | "answered";
  none?: "gone" | "unread" | "health_off" | "not_finished" | "not_shareable" | "not_eligible";
  /** Exactly what a question sends. */
  sends?: DiagnoseSends;
  /** Background AI is on and the person has agreed to this model with its price. */
  on: boolean;
  model?: DiagnoseModel;
  /** What to pick from while none is chosen, cheapest first. */
  options: DiagnoseModel[];
  problem?: NoModelReason;
  capUsd: number;
  /** Whether one question fits today: in the limit, only past it ("Run anyway"), not at all, the limit is $0, or the spend could not be read. */
  room: "fits" | "over" | "none" | "off" | "unknown";
  note?: DiagnoseNote;
  /** With `failed`. */
  error?: ErrorClass;
  answer?: Diagnosis;
  answeredBy?: string;
  answeredUsd?: number;
  /** A bot's suggested change, as the lines it changes. Absent when there is none that fits. */
  change?: { before: string; after: string };
  unfit?: "unfit" | "gone";
  /** The steps the answer points at. */
  looked?: { action?: string; failed: boolean }[];
}

/** One message run again on both settings (core/chat-test.ts). */
export interface ModelCheckRow { itemId: string; text: string; now?: CheckSide; next?: CheckSide; verdict?: CheckVerdict; skipped?: string }
/** The "Move to another model" sheet (controllerModelCheck.ts). `uses` are the other places on the old model, `also` the ticked ones. */
export interface ModelCheckState {
  convId?: string;
  now: { model: string; effort: EffortLevel };
  next: { model: string; effort: EffortLevel };
  phase: "choose" | "checking" | "compared" | "switching";
  rows: ModelCheckRow[];
  uses?: { kind: "default" | "setup" | "bot"; id: string; name: string }[];
  also: string[];
  /** How many messages a check runs, and what it may cost. */
  count?: number;
  cost?: { usd: number; estimated: boolean };
  /** Why this chat cannot be checked; `outside`: one of the two models is an outside agent. */
  refused?: NoCheck;
  outside?: boolean;
  done?: number;
  stopped?: boolean;
  error?: string;
}

/**
 * The card above the composer that asks for a skill's values before it starts. The message itself stays in the box, unsent:
 * `how` is the choice it was sent with (steer or queue), kept for when the values are in.
 */
export interface SkillAsk {
  convId?: string;
  name: string;
  inputs: SkillInput[];
  how?: "queue" | "steer";
}

/**
 * The card above the composer that offers to save a task typed again and again as a skill (`Controller.acceptSkillOffer`).
 * `runIds` are the runs behind the offer, newest first. `draft` is there from `preview` on; `error` says why a save was
 * refused (the card stays in `preview`).
 */
export interface SkillOfferUi {
  convId: string;
  hintId: string;
  title: string;
  count: number;
  runIds: string[];
  phase: "offer" | "drafting" | "preview" | "saving" | "saved" | "meet" | "admitting";
  draft?: SkillDraft;
  /** Written from this chat (`Controller.saveChatAsSkill`): its steps are open to read, and `leftOut` says what was kept out of them. */
  fromChat?: boolean;
  leftOut?: import("../core/skillFromChat").LeftOut[];
  error?: string;
  /** A bot that could do this on its own, or one of theirs that already does (core/bot-offer.ts). It exists only once admitted. */
  bot?: BotProposal | BotMatch;
  /** A bot their team published that does this work: introduced in place of `bot`, which stays the way to have their own. Another person's text. */
  team?: TeamBotOffer;
  /** False: skills cannot be saved here, so only the bot is offered. */
  canSkill?: boolean;
}

export interface AttachSource {
  kind: ContextAttachment["kind"];
  label: string;
  icon: string;
  action: string;
  /** The plain line shown under the row's name: what it will take, never an action id. */
  hint: string;
  needsPath?: boolean;
  /** Reads the PDF the Reader has open, with no path to give. */
  openPdf?: boolean;
}

/**
 * An unsent message kept in storage (shared by every view, `unsent.ts`) so a reload or a closed view does not lose it:
 * the open new chat's words and chips, those of a new chat left before its chat existed (`draft`), a message whose new
 * chat never started because its first run failed before the chat was saved (`failed`), or a chat's unsent chips
 * (`convId`). It lives until what it holds is sent or discarded. Its text and chips stay together; one no view holds is
 * restored into an empty new chat (never merged into another draft) or discarded, explicitly.
 */
export interface RecoveredDraft {
  id: string;
  /** `draft`: left before it was sent; `failed`: its new chat could not start; `sending`: on its way to a new chat whose
   *  view closed before the chat was saved with it (it may or may not have gone out). */
  kind: "draft" | "failed" | "sending";
  text: string;
  attachments: ContextAttachment[];
  /** Images left out of the saved copy because storage has no room for them: they must be attached again. */
  lostImages?: number;
  at: number;
  /** The chat whose unsent draft this belongs to (its chips; its words if the chat's own draft could not be saved). Such
   *  a record comes back when that chat is opened, and is not offered under Unsent messages. */
  convId?: string;
  /** The chat an unsent message was kept from when that chat already had a different draft or chips of its own: it is
   *  offered under Unsent messages (never put into a new chat on its own) and restoring it puts it back in that chat. */
  fromConv?: string;
  /** Original explicit route of a queued attempt, for recovery review only. */
  reviewedModelRoute?: string;
  /** When this attempt's session admitted its message into a run (`UnsentStore.commit`); kept through every later write
   *  of it. Still there once no view holds it: the message may have gone out, so it is offered as possibly sent. No lease
   *  or clock lets another view claim or discard it then: only the person resolving its outcome does (`Resolve`), and
   *  that claim takes it off the stored record (what the claiming view writes from then on is its own draft). */
  dispatch?: number;
  /** The view holding it (in its composer, or waiting for its chat) and until when that view's hold lasts unless renewed:
   *  no other view offers, restores or discards it meanwhile. Absent: no view holds it, so it can be restored. */
  owner?: string;
  leaseUntil?: number;
  /** Bumped on every change of owner (claim, take-over, release): a view writes a record only at the generation it
   *  holds, so one whose lease lapsed cannot write over, or bring back, what another view did with it since. */
  gen?: number;
  /** Staged by a move out of a bot's journal (`UnsentStore.stageTransfer`): no view offers, claims or discards it until
   *  the move is finished (its journal entry confirmed gone, `publishTransfer`) or undone (`abortTransfer`). `id` is the
   *  move's stable operation id (the record's own id); `marked` says the journal entry was confirmed marked as this move's,
   *  so from then on only this move could have taken it out of the journal. */
  transfer?: { convId: string; journalId: string; marked?: boolean };
  /** Not a message: a deleted chat's fence (`UnsentStore.purgeConv`), a digest of its id (never the id, DC3). No record
   *  of that chat is written, offered, claimed or kept by any view from then on, whatever it held or released. */
  tomb?: string;
}

export interface QueuedTask {
  id: string;
  conversationId?: string;
  title: string;
  at: number;
  owner: string;
}

/** A queued run the person took out of the queue on the Tasks page (AGT-11), while Undo can still put it back. */
export interface RemovedQueued {
  id: string;
  title: string;
  at: number;
}

export interface DayUsage {
  /** Local calendar day, `YYYY-MM-DD`. */
  day: string;
  runs: number;
  tokens: number;
}

export interface MemorySheetState {
  open: boolean;
  loading: boolean;
  /** The sheet could not confirm its data when opening or retrying. */
  readFailed?: boolean;
  /** Everything the open chat can see (all states), plus other projects' items in this workspace. */
  items: MemoryItem[];
  /** Person-wide memory works on this host. */
  personWide: boolean;
  /** Where the sheet's "this chat / this project" refer to. */
  ctx: MemoryContext;
  error?: string;
  /** A refusal or an outcome worth saying ("Saved to this workspace instead"). */
  notice?: string;
  /** The last change that can be undone. */
  /** `id`: a change in the notes' own log. `back`: what the notes said before, held here only and dropped when the sheet closes. */
  undo?: { id?: string; text: string; back?: MemoryUndo };
  /** The same notes as a folder of files, as the agent reads them. */
  files: MemoryFile[];
  /** What changed and when, newest first. */
  commits: Commit[];
  /** A tidy pass asked for from the sheet is running. */
  tidying?: boolean;
  /** The note the sheet was opened at (a row from Notes' shelf): shown on its tab and brought into view. */
  focus?: string;
  /** What to look for in the notes, from `/memory <words>`: filled in the sheet's own search when it opens. */
  find?: string;
  /** Whether the agent remembers in this workspace and in the open chat's project, as last read. Unset until read. */
  here?: { workspace: boolean; project: boolean };
  /** The switches could not be read. Memory counts as off until they can. */
  hereFailed?: boolean;
  /** The "Import" form (paste notes from another assistant) is showing in the sheet. */
  importing?: boolean;
  /** An import is running; the form is held and a second press does nothing. */
  importBusy?: boolean;
}

/** The open bot's responsibilities: Recipes routines that send it a message on a schedule. */
export interface RoutinesState {
  convId: string;
  loading: boolean;
  list: BotRoutine[];
  /** Recipes answered (it is installed and lets the Agent read its routines). */
  available: boolean;
  /** The routine an action is going for (Run now, Pause, Resume). */
  busy?: string;
  /** The outcome of the last action, in words. */
  notice?: string;
  error?: string;
}

/** Where a recipe save ended: in Recipes, on this device, waiting for approval, or without a matching receipt. */
export interface SavedRecipe {
  where: "recipes" | "local" | "pending" | "unconfirmed";
  title: string;
  recipeId?: string;
}

/** A first responsibility the blueprint suggests, shown once on the bot it made. */
export interface BotSuggestion {
  convId: string;
  when: string;
  prompt: string;
}

export interface ProjectChoice {
  workspace: string;
  workspaceName: string;
  org?: string;
  projects: { id: string; name: string }[];
}

/** What deleting a chat would remove, for its confirmation (DC3). */
export interface DeletePreview {
  /** Memory only this chat taught. */
  learned: MemoryItem[];
  /** Files the agent made that can be removed here, and files that stay (replaced something, or the app has no delete action). */
  removable: { title: string; app: string }[];
  kept: { title: string; app: string }[];
}

/** How long Undo stays after a chat is deleted (`Controller.deleteChat`). The question names it (`DeleteConfirm`). */
export const LEAVING_MS = 20_000;
/** Whether deleting this chat can be undone for a while: a bot's, a mail thread's and a task's go at once, as work comes to them by itself. */
export const canUndoDelete = (cv: Pick<ConversationSummary, "bot" | "mailOf" | "workOf">): boolean => !cv.bot && !cv.mailOf && !cv.workOf;

export interface DeleteChoices {
  /** Forget what only this chat taught (default: the setting). */
  forgetMemory?: boolean;
  /** Delete the files the agent made for it (default: no, they are the person's). */
  deleteFiles?: boolean;
}

export interface DeleteOutcome {
  forgotten: number;
  filesDeleted: number;
  filesAsked: number;
  filesKept: number;
}

export interface TasksState {
  loaded: boolean;
  readError?: boolean;
  queueReadError?: boolean;
  runs: RunSummary[];
  queued: QueuedTask[];
  days: DayUsage[];
  totals: { runs: number; input: number; output: number };
  /** Where the last 7 days' tokens went and what would use fewer (core/usage-advice.ts); absent in a light week. */
  advice?: UsageAdvice;
  /** Runs the person asked to pause that have not reached their next step yet: shown as "Pausing…", not "Paused" (H3). */
  pausing: string[];
}

export interface SearchHit {
  id: string;
  title: string;
  excerpt?: string;
}

export type BotCancelState = "cancelling" | "cancelled" | "unknown" | "kept";
/** Which chats the navigator lists. */
/** `kept` lists the kept answers (core/kept-answers.ts) in place of chats. */
export type ChatFilter = "all" | "bots" | "running" | "needs" | "unread" | "kept";
/** The inspector's tabs: the open run, the sub-agents it started, the plan, changed files, what is in the context, the open bot. */
export type InspectorTab = "run" | "agents" | "plan" | "files" | "tree" | "timeline" | "context" | "rules" | "health" | "issues" | "bot";
/** A sub-agent picked out for the Agents tab: the run that started the family, and the piece opened in it. */
export interface AgentFocus { runId: string; id?: string }
/** Bot Studio's tabs. */
/** The Skills sheet: `page` is the tab being viewed (set only when the Browser can list it), `trying` the skill being started. */
export interface SkillsSheetState {
  open: boolean;
  loading: boolean;
  page?: { id: string; title: string };
  usePage: boolean;
  trying?: string;
  error?: string;
  /** Whether the host would take a saved change (`skills.write` granted, a personal workspace); Edit shows only then. */
  canEdit?: boolean;
  /** The skill being changed: `origin` says where its Save writes (see `editOrigin`). */
  edit?: SkillEditState;
  /** A starter skill's copy being put back: asked first, then `working`. */
  reset?: { name: string; phase: "confirm" | "working" };
  /** One skill's words on screen, to read. `orders`: parts of them read like orders to an AI. */
  read?: { id: string; name: string; skill?: import("../core/types").SkillBody; orders?: boolean; working?: boolean };
  /** One of the person's own being removed: asked first, then `working`. */
  remove?: { name: string; phase: "confirm" | "working" };
  /** What Remove just took away, for Undo beside the notice. */
  removed?: SkillDraft;
  /** A skill being added from a file: read, then shown for review (`controllerSkillAdd.ts`). */
  add?: SkillAddState;
  /** The skill a file just added, listed first so it can be tried at once. */
  added?: string;
  /** What the last Save, Reset or Add did, in a line. */
  notice?: string;
}

/** A skill read from a file and not saved yet. `clash` is a name of the person's own skill that Save would write over. */
export interface SkillAddState {
  /** `choose`: a package held several skills, and the person picks the one to read. */
  phase: "reading" | "choose" | "preview" | "saving";
  /** Every skill of that package, kept while one is read, so Back can show them again. */
  choices?: import("../core/skillPackage").PackedSkill[];
  draft?: SkillDraft;
  /** Header lines the file had that Mini does not use. */
  ignored?: string[];
  /** Its folder, or its package (`packed`), held other files: only the instructions are taken. */
  others?: boolean;
  packed?: boolean;
  clash?: string | undefined;
  error?: string | undefined;
}

/** The editor of one skill in the Skills sheet: `loading` while its steps are read, `saving` while the host writes. */
export interface SkillEditState {
  name: string;
  origin: import("../core/skills").EditOrigin;
  phase: "loading" | "editing" | "saving";
  description: string;
  steps: string;
  /** The most characters Save takes, for a skill that was already longer than one written here may be. */
  max?: number;
  /** The hash of the words the editor opened with: Save does not write over newer ones without saying so first. */
  was?: string;
  error?: string;
}

export type BotStudioTab = "overview" | "builder" | "triggers" | "playground" | "runs" | "memory";

/** The composer's context review (Prompt 35, `controllerContextReview.ts`): what a run of the typed message would read. */
export interface ContextReviewState {
  convId?: string;
  text: string;
  attachments: ContextAttachment[];
  preview: import("../core/context-review").ContextPreview;
  /** Items the person took out. */
  removed: string[];
  /** Set when a saved draft was reopened: how each item stands now. Launch waits for a clean one. */
  recheck?: import("../core/context-preview").DraftRecheck;
  /** The saved draft was read but its current context could not be checked. */
  savedCheckFailed?: boolean;
  /** Why the review was opened again (a blocked launch), or why it cannot launch yet. */
  notice?: string;
  error?: string;
}

/** A bot's own picture as this view holds it: a small image data URL. */
export interface BotPicture { src: string }

/**
 * A run one bot handed to another, as the run index lists it. `beatAt` is when its owner last reported while it ran:
 * a run still marked going long after that has no one running it.
 */
export type StartedRun = Pick<RunSummary, "id" | "conversationId" | "title" | "status" | "startedAt" | "endedAt"> & { beatAt?: number };

export interface UiState {
  /**
   * Replay (labs): a step row asked to open the scrubber at its turn (the chat's undo record itself is kept on the chat,
   * `Conversation.replayUndo`). `step` is the world view's step id; `rewind` puts focus on the scrubber's Rewind button.
   * The chat view takes it and clears it; nothing changes until the person presses Rewind there.
   */
  replayFocus?: { convId: string; turn: number; step?: string; rewind?: boolean; n: number };
  /**
   * Replay (labs): what Trust did with the last take-back of the chat `convId` (core/replay-leash.ts): how many lasting yeses
   * now ask every time again, and which (`lines`, the ledger's ids, so the note can open the first in the Trust ledger). Shown
   * under the chat until dismissed; `n` tells one take-back's note from the next.
   */
  replayLeash?: { convId: string; shortened: number; touched: number; lines: string[]; n: number };
  /**
   * Replay (labs): a branch of the chat `convId` a rewind set aside, laid out read only without switching to it
   * (core/replay-peek.ts). `runId` is the run it was opened for (the Trust ledger's); `runs` are the branch's runs, read
   * for the look only. Shown above the chat until closed; nothing changes until the person presses Switch.
   */
  replayPeek?: { convId: string; branchId: string; runId?: string; runs: Record<string, import("../core/types").Run>; n: number };
  /**
   * Replay (labs): the person switched to a set-aside branch from the look. Switch back goes to `from` while the chat is
   * still on `to` with `items` items (no message sent, no other switch).
   */
  replayPeekBack?: { convId: string; from: string; fromLabel: string; to: string; toLabel: string; items: number; n: number };
  /** The list of the open chat's messages to go back to, and the points the person saved, is shown (ui/Checkpoints.tsx). */
  checkpointsOpen?: boolean;
  /** Going back to before this message is being asked about (ui/GoBack.tsx); nothing has changed yet. */
  goBack?: { convId: string; itemId: string; /** The saved point it was picked from. */ label?: string };
  /** The open context review, if any (Prompt 35). */
  contextReview?: ContextReviewState;
  schedules?: import("../core/types").ChatSchedule[];
  /** The workspace-wide permission rules, once read (core/workspace-rules.ts). */
  workspaceRules?: import("../core/types").PermissionRule[];
  ready: boolean;
  convs: ConversationSummary[];
  /** An initial or explicitly retried workspace list read, not a confirmed empty list. */
  chatListRead?: { phase: "checking" | "unavailable" };
  conv?: Conversation;
  runs: Record<string, Run>;
  /** The open chat's session (or the new chat's). */
  session: SessionState;
  /** The run another view owns that this view asked to stop (`Controller.stopOpenRun`): its Stop reads "Stopping…" until it ends. */
  foreignStop?: string;
  /** Every session that is running or waiting, by chat id (H3: several run at once). */
  sessions: Record<string, SessionState>;
  /** The limit on runs at once, how many go now, how many wait. */
  slots: { limit: number; running: number; queued: number };
  tasks: TasksState;
  /**
   * Queued runs taken out of the queue from the Tasks page (AGT-11) that this view can still put back: each never
   * started and its message is held first in its chat's queue. Cleared when the Tasks page closes.
   */
  queueRemoved?: RemovedQueued[];
  search: { query: string; hits: SearchHit[] | null; scopeKey?: string; failed?: true };
  showArchived: boolean;
  /** The chat whose name is being edited in the list. */
  renaming?: string;
  models: ModelInfo[];
  /** The providers the picker groups `models` by, unusable ones included (disabled with their reason). */
  modelProviders?: ProviderGroup[];
  modelsLoaded: boolean;
  modelsError?: string;
  actions: ActionInfo[];
  mode: Mode;
  model: string;
  research: boolean;
  attachments: ContextAttachment[];
  /** Text another view asked us to put in the composer; `n` changes on every hand-off so the composer notices. */
  /** When the person asked, from the palette or the key, to start or stop dictating (the message box acts on a fresh one only). */
  dictateAsk?: number;
  prefill?: { text: string; n: number; /** A skill started from a palette (SRC-21): `/skill ` goes at the start of the box, as "/" puts it, not after the draft. */ skill?: string; /** Words Mini put there for the same command before: these take their place when nobody touched them. */ instead?: string; /** Handed over to be sent, but there was no model: it is held in the box and goes once there is one (NoModel.tsx). */ send?: boolean; /** The person pressed Send on these words (a prompt they filled in): they go at once if the box holds nothing else. */ go?: boolean };
  /** Patch cables (labs): text a cable put in the composer that the person took back; the composer removes it if it is still there.
   *  Living seams (labs): with `put`, the composer swaps `text` for `put` only where `text` stands exactly once (`swapOnce`). */
  takeBack?: { text: string; n: number; put?: string; tidy?: boolean };
  /** Which new chat is shown: it changes when New leaves a new chat that already started for an empty one, so that
   *  one's composer is a fresh one (keyed by it) and nothing typed in the started one carries over. */
  newChatKey: number;
  /** Switch to the chat a prompt from Remote is for (a new chat as soon as it appears). The top bar's Follow toggle. */
  followRemote?: boolean;
  /** A sent message's saved draft was cleared after its composer may have been replaced (its new chat became a chat
   *  while the message was on its way): the composer of `convId`, if shown, empties too. `n` changes on every clear; `rev`
   *  is the draft version the clear made, and the composer applies it only while that is still the latest. */
  draftReset?: { convId: string | undefined; n: number; rev: number | undefined };
  failedSend?: Queued;
  /**
   * The person cancelled a queued bot message (`Controller.cancelBotQueued`). `cancelling`: being taken out of the
   * bot's journal under its claim. `cancelled`: out of the journal, no run ever delivers it. `unknown`: its run had
   * already admitted it, so it may be delivering (actions included); only stopping the run or checking it settles that.
   * `kept`: it will not go from this view, but its saved copy stayed in the journal (shown as the bot's unsent message).
   */
  queueCancel?: { convId: string; id: string; text: string; state: BotCancelState };
  /** Unsent messages kept from new chats that never became chats (oldest first), ready to restore or discard. */
  recovered: RecoveredDraft[];
  /** Images the draft on screen lost when it was restored (storage could not keep their data, so their chips were taken
   *  out): said with the composer until dismissed or the draft is sent, across reloads (it is saved with the draft). */
  imageLoss?: number;
  recoveredDraftModel?: { original: string; chosen?: string };
  attaching?: string;
  /** Tabs that could not be read for the message and are worth another try, with the error line that told it: "Try again"
   *  shows only while `error` still holds that line, so a later, different error never offers a retry that is not its own. */
  attachRetry?: { tabs: { id: string; title: string }[]; error: string };
  error?: string;
  /** A short result line ("Summarized 12 earlier messages."), cleared by the next send. */
  info?: string;
  workspaceName?: string;
  thinking: Thinking;
  /** The composer's effort step; `thinking` follows it (Low is off, Medium on, High and Max hard). */
  effort: EffortLevel;
  skills: SkillInfo[];
  compacting: boolean;
  /** Runs that reached their token or cost budget and wait for the person, each in its own chat. */
  budgetAsks?: BudgetQuestion[] | undefined;
  /** A task typed again and again may become a skill: the offer, its draft and its preview. Cleared by the next send. */
  skillOffer?: SkillOfferUi;
  /** A skill run by name that asks for values before it starts (`{{client}}` in its text, core/skillSteps.ts). */
  skillAsk?: SkillAsk;
  memory: MemorySheetState;
  /** The Skills sheet (command bar "Browse skills", the Agent's ⌘K): the skills to try, and the page a Try would hand over. */
  skillsSheet: SkillsSheetState;
  /** What the Agent can do: the sheet, what fits today and what was put away (controllerIdeas.ts). */
  ideas?: IdeasState;
  /** The saved setups (core/setups.ts), the one the open chat has, and the sheet that lists them. */
  setups: Setup[];
  setup?: Setup;
  /** The work panel of the chat on screen (work/panelActions.ts), when its setup says how to work. */
  workPanel?: PanelShown;
  /** The project folder picked for the new chat on screen; a chat that exists has its own (`Conversation.projectFolder`). */
  projectFolder?: string;
  setupsSheet: { open: boolean; edit?: Setup; isNew?: boolean; importing?: { setup: Omit<Setup, "id">; notes: string[]; fileName: string }; saving?: boolean; error?: string; notice?: string; /** Setups that apps bring, or why one cannot be used. */ offers?: { app: string; name: string; setup: Setup | { error: string } }[] };
  /** The Your rules sheet is open (ui/Hooks.tsx). It reads its own lists. */
  hooksOpen?: boolean;
  /** Words brought into the box of Your rules from a message or a note; the sheet takes them when it opens. */
  ruleDraft?: string;
  /**
   * Customs (labs): what became of the person's press of "Bring it into this room" on a stop, by step id: `bringing`
   * while it runs, `brought` once the note is in the run's Room (or already was), else the reason it was not. For a stop
   * on tool results and replies, `sent` once the person sent them back out of this Room, with `back` (that press's time)
   * for its Undo. For a stop on one note, `sent` once the person sent the copy they brought back to its own Room, with
   * `undo` (the memory change log's id for that press) for its Undo.
   */
  customs?: Record<string, { state: "bringing" | "brought" | "sent" | "failed"; text?: string; back?: number; undo?: string }>;
  /**
   * Customs (labs), the crossing: the customs note the person opened from a stop's "Ask in … instead", one at a time.
   * `text` starts as only their own question and is theirs to edit; `copied` once their press put it on the clipboard for
   * the other Room (the shell has no call to switch Rooms), `failed` when the copy did not work. Nothing comes back.
   */
  customsCrossing?: CustomsCrossing;
  /**
   * Customs (labs), round fifty-nine: the new chat on screen came across the wall from another Room (core/customs-arrival.ts):
   * where from, and how many characters crossed (none for a fresh start). Shown over the message box until the chat starts
   * or the person leaves it; never the words, which are in the box for them to read.
   */
  customsArrival?: import("../core/customs-arrival").Arrival;
  /**
   * Customs (labs), round nineteen: the customs note the person opened from a stop's "Bring it into this room", one at a
   * time. It holds the other Room's note for the person to read and edit; only what it holds when they press crosses.
   */
  customsBring?: CustomsBring;
  /**
   * Stain (labs): the person's washes and vouches, by run (a sub-agent's under its lead run). Each ends a day after the press
   * and is kept on this device across a reload (`stainKept`, ui/stainKept.ts); they change what the Agent's request card
   * says, never the call or what the host asks (core/stain-wash.ts).
   */
  stainWashes?: Record<string, import("../core/stain-wash").WashRecord>;
  stainKept?: import("./stainKept").StainKeptEntry[];
  /**
   * Stain (labs): what feeds the wash beyond the run (ui/stainKnown.ts): the person's own address and their team workspace's
   * members, read from their own portal (memory only), and the addresses they allowed a clean send to, kept on this device.
   */
  stainPeople?: import("./stainKnown").StainPeople & { at: number };
  stainSent?: import("./stainKnown").StainSentEntry[];
  /**
   * Stain (labs): addresses the host confirmed are the person's own (`actions.invoke/own`), by lead run. Asked only about
   * an address a waiting stained call carries; kept in memory only, never saved or sent anywhere else.
   */
  stainOwn?: Record<string, string[]>;
  /**
   * Stain (labs): the swaps the host made on a waiting stained request (`actions.invoke/swap`), by request id: each the page's
   * address the person replaced and the clean address they picked. Memory only; the host's request is the record.
   */
  stainSwapped?: Record<string, { from: string; to: string }[]>;
  /**
   * Stain (labs): the notes the person swapped a page's address in from a request card ("Swap in the note too"), keyed by
   * note id and the page's address: what the note said before, when the swap was written, and when it was pressed (Undo
   * stays 10 seconds). Memory only; Notes keeps its own earlier versions in History.
   */
  stainNoteSwaps?: Record<string, { note: string; from: string; to: string; before: string; updatedAt: number; at: number }>;
  /**
   * Stain (labs, round seventy): the workspace files the person swapped a page's address in from a request card ("Swap in
   * the file too"), keyed by path and the page's address: what the file held before, the SHA-256 of what the swap wrote
   * (its Undo writes only while the file still holds exactly that), and when it was pressed (Undo stays 10 seconds).
   * Round seventy-one: a file written by Files' own calls is marked `app: "files"` and keeps the revision Files answered
   * for the swap's write instead (`writtenRevision`). Memory only.
   */
  stainFileSwaps?: Record<string, StainFileSwap>;
  /**
   * Stain (labs): the person's one press of "Swap in every place" on a request card, keyed by the card's request and the
   * page's address: the other waiting sends, the notes and the Editor files (by path) that press swapped, and when (Undo
   * everywhere stays 10 seconds). Memory only.
   */
  stainSweeps?: Record<string, { from: string; to: string; at: number; here: { runId: string; stepId: string; request: string }; sends: { runId: string; stepId: string; request: string }[]; notes: string[]; files?: string[] }>;
  /**
   * Stain (labs): the values whose copies the person asked to see all of on a request card ("Show them"), keyed by run,
   * step and the value's key (`${runId}\n${stepId}\n${key}`). The card then lists up to `MAX_COPIES_ALL` places, and a
   * press reaches only the places listed. Memory only.
   */
  stainCopiesAll?: Record<string, true>;
  /** Customs (labs): whether the shell tells this window a Room (or the hallway), which it does only while the lab is on. The run page's "It carries" panel shows only then. */
  customsLab?: boolean;
  /** Live board (labs): what the person chose for the next message's run (the "Chat | Canvas" switch and the
   *  board picker). Cleared once that message is sent. */
  boardChoice?: import("./boardModel").BoardChoice;
  /** Real workspaces and projects a chat can be scoped to (the project picker). Null until loaded, or when the host cannot list them. */
  contexts: ProjectChoice[] | null;
  /** How many workspaces the host lists, and how many projects the current workspace has, before the picker's filtering. Unset until loaded. */
  contextCounts?: { workspaces: number; projects: number };
  /** Ensemble (2×2 verify): the next message is answered by two teams of two and compared (`team:`). */
  ensemble: boolean;
  /** The open bot's lock and deletion claims, as last checked (the recovery banner reads them). */
  botStatus?: BotStatus;
  routines?: RoutinesState;
  botSuggestion?: BotSuggestion;
  /** Bots whose suggested schedule the person put off with "Not now" (this session). */
  suggestionDismissed?: string[];
  // ---- v2: modes, navigation, the queue behind a run, templates, Bot Studio
  /** What the next message does: act, plan first, or review (the open chat's, or the setting for a new chat). */
  /** "Plan before big jobs" as chosen for the new chat, before it has a chat to keep it. Another new chat starts without. */
  newChatPlan?: boolean;
  interactionMode: InteractionMode;
  /** The open chat's task graph (Prompt 23, `Conversation.activeGraphId`), and whether this window is running it. */
  taskGraph?: TaskGraph;
  taskGraphRunning?: boolean;
  /** The model a run switches to when its own keeps failing (the setting; a bot may have its own). Empty: none. */
  fallbackModel: string;
  chatFilter: ChatFilter;
  paletteOpen: boolean;
  shortcutsOpen: boolean;
  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  /** What the Agents tab shows: the run whose sub-agents are listed, and the one opened in place (absent: the list). */
  agentFocus?: AgentFocus;
  /** Ask the chat view to open the "New worktree thread" dialog (the palette and its shortcut set it). */
  worktreeDialog?: boolean;
  /** The "Export…" window (takeout/ExportChat.tsx): the chat, and the answer it starts from. */
  exportChat?: { id: string; item?: string } | undefined;
  /** The "Import or export chats" window is open. */
  importChats?: boolean;
  /** The export it was opened with, from Mini's "Bring something in". */
  broughtChats?: import("@mini/bring/drop").BroughtFile[];
  /** Ask the chat view to open Compare directions for the open chat (the palette sets it); a string names what to compare with (run/compare.ts). */
  branchCompare?: boolean | string;
  /** The map of the open chat is on screen (map/ChatMap.tsx). */
  chatMap?: boolean;
  studioOpen: boolean;
  /** The bot Bot Studio shows (absent: a new bot). */
  studioBotId?: string;
  studioTab: BotStudioTab;
  /** The bot whose profile is open (absent: none is). */
  profileBotId?: string;
  /** The messages waiting behind each chat's run, by chat id (from the sessions' `queue` events). */
  queuedMessages: Record<string, QueuedMessage[]>;
  /** Prompt templates: the person's saved ones first, then the built-in ones. */
  templates: PromptTemplate[];
  /** Which prompts are favourites and when each was used, the library while it is open, and the form of one with blanks (controllerPrompts.ts). */
  promptMarks?: PromptMarks;
  promptLibrary?: PromptLibraryState;
  promptFill?: PromptFillState;
  /** The answers the person kept, newest first (core/kept-answers.ts). Absent until read. */
  keptAnswers?: KeptAnswer[];
  /** A kept answer the thread is to scroll to once its chat is on screen. */
  keptOpen?: { chat: string; item: string; /** What the find bar opens with there. */ find?: string };
  /** The search over everything said was asked for (controllerSaid.ts), counted so that asking again is heard. */
  saidSearch?: { n: number; query: string };
  /** Highlights in answers and pinned messages (controllerMarks.ts). Absent until they are read. */
  marks?: MarksState;
  /** Another page of the view was asked for from outside it: the palette, a highlight's menu, the chat list. */
  goPage?: "highlights";
  /** What was just removed, with the way to put it back (UndoNote.tsx). */
  /** Chats just deleted, in this view or another, that Undo can still bring back; the newest last. */
  leaving?: { id: string; title: string; until: number }[];
  undoNote?: { id: number; text: string; /** May answer with what to say after it. */ undo: () => Promise<string | void> };
  /** Failed bot runs kept for a retry, as last loaded (one bot's, or all). */
  deadLetters: DeadLetterEntry[];
  /** Why the last read of `deadLetters` failed, so a list that could not be read is not shown as an empty one. */
  deadLettersError?: string;
  /** The pictures of the listed bots that have one, by bot id, as read from each bot's picture key. */
  botPictures: Record<string, BotPicture>;
  /** The kept versions of each bot whose history has been read or written here, newest first, by bot id. */
  botHistory: Record<string, readonly BotVersion[]>;
  /** The chats each bot has filed ("Start fresh"), newest first, by bot id, as last read or changed here. */
  botPast: Record<string, readonly BotPastChatSummary[]>;
  /** The runs each bot handed to another bot, by the id of the bot that handed them over, as last loaded. */
  botStarted: Record<string, readonly StartedRun[]>;
  /** The Mail view, once opened: each bot's address (or why it has none) and the mail it was given. */
  mail?: MailViewState;
  /** The Work page, once opened: each bot's tasks and where their work is. */
  work?: WorkViewState;
  /** Run health's Issues, as last read. Absent until the Issues tab (or the inspector) first asks. */
  health?: HealthViewState;
  /** The Background AI block of the Issues tab, as last read. Absent until the tab first asks. */
  background?: BackgroundViewState;
  /** What the bots brought and when they looked (controllerLooks.ts); absent until it is first read. */
  botLooks?: BotLooksView;
  /** The "Move to another model" sheet, while it is open. */
  modelCheck?: ModelCheckState;
  /** "Compare answers": the sheet while it is open, and each chat's comparisons once read (controllerAnswerCompare.ts). */
  answerPick?: import("./controllerAnswerCompare").AnswerPick;
  answerCompares?: import("./controllerAnswerCompare").AnswerCompareView;
  /** The "What went wrong?" sheet, while it is open. */
  diagnose?: DiagnoseState;
  /** A suggested change to a bot's instructions on its way into Bot Studio's unsaved draft (bots/SuggestedFix.tsx takes it). */
  studioFix?: InstructionPatch & { botId: string };
  /**
   * Dead letters an older version kept and not yet imported, over the whole workspace (every bot), counted on their own:
   * `deadLetters` is capped and may be one bot's, so it cannot say whether there is anything to import.
   */
  legacyDeadLetters?: number;
  /** The run Bot Studio's playground started last, and whether it is still going. */
  playgroundRunId?: string;
  playgroundRunning?: boolean;
}

export interface ContextMeter {
  used: number;
  window: number;
  /** 0..1+ */
  ratio: number;
  estimated: boolean;
  /** At or past the point where the next message compacts automatically. */
  near: boolean;
  /** Where the tokens go, when the last run worked it out. */
  breakdown?: ContextBreakdown;
}

/**
 * The open chat's run when another view owns it: started in the side panel (or another window, or by Remote's headless
 * worker) and still going, while this view has no session of its own running in that chat. The pill and the thread
 * already follow it through the live sync; the composer and the toolbar use this to show it as running, with a Stop
 * that goes to its owner (`Controller.requestStop`, the cross-view stop flag), rather than the idle "new message" state.
 * `stale`: its owner has not reported for longer than an owner is given (`OWNER_TIMEOUT_MS`): the view that ran it is
 * gone, nobody would act on a stop, and Mini marks it interrupted at its next look.
 */
export interface ForeignRun {
  runId: string; status: "running" | "waiting"; stale: boolean;
  /** The kind of view that runs it (`runOwnerView`), so the composer can name it. Absent: not known ("another view"). */
  ownerView?: RunOwnerView;
}

/**
 * Which kind of view owns `run` now, as far as its record says. The owner that wrote the current generation names its
 * view on the checkpoint (`resume.ownerView`); a first owner (generation 0) said it in the options it saved there
 * (`resume.options.ownerView`), and Remote's headless worker by its origin. A later generation that did not say is not
 * known: the first owner's word is not taken for a view that took the run over since.
 */
export function runOwnerView(run: Run | undefined): RunOwnerView | undefined {
  if (!run) return undefined;
  const point = run.resume;
  if (!point) return run.origin === "worker" ? "worker" : undefined;
  if (point.ownerView) return point.ownerView;
  if (point.generation !== 0) return undefined;
  return point.options?.ownerView ?? (point.options?.origin === "worker" || run.origin === "worker" ? "worker" : undefined);
}

/**
 * The kind of view a view id is, as runs record it (`RunOwnerView`): the side panel, or the full view (the default view).
 * The same rule as the controller's own (`Controller.ownerView`); other views are not named.
 */
export function viewKind(viewId: string | undefined): RunOwnerView | undefined {
  return viewId === "panel" ? "panel" : viewId === undefined || viewId === "main" ? "main" : undefined;
}

/**
 * What the composer, the toolbar and a refused send say about a run another view owns, naming that view when its record
 * says which (`ForeignRun.ownerView`): the side panel, the full view, or the background (Remote's worker, no view), else
 * "another view". Sentence case; the four states keep their meaning whatever the place.
 *
 * `here` is the kind of view that shows the words. A run owned by a view of the same kind (another side panel, a full
 * view in another window) is never said to run "in the side panel" to a side panel: it runs "in another window". A run
 * that waits for the person is not said to wait elsewhere either: every view shows its request card in the thread, so
 * the person answers it right here.
 */
export function foreignRunWords(view: RunOwnerView | undefined, here?: RunOwnerView) {
  const twin = !!here && view === here && view !== "worker";
  const where = twin ? "in another window" : view === "panel" ? "in the side panel" : view === "main" ? "in the full view" : view === "worker" ? "in the background" : "in another view";
  const owner = twin ? "the other window" : view === "panel" ? "the side panel" : view === "main" ? "the full view" : view === "worker" ? "the background run" : "the other view";
  return {
    running: `This task is running ${where}. Send once it ends, or stop it.`,
    waiting: "This task is waiting for your answer above. Send once it ends, or stop it.",
    stopping: view === "worker"
      ? "Asked the background run to stop this task. It ends at its next step."
      : `Asked ${owner} to stop this task. It ends at that view’s next look.`,
    stale: view === "worker"
      ? "The background run of this task stopped responding. Mini marks it interrupted shortly; then you can resume it or send again."
      : `${view ? `${owner.charAt(0).toUpperCase()}${owner.slice(1)}` : "The view"} that ran this task stopped responding. Mini marks it interrupted shortly; then you can resume it or send again.`,
    sendTitle: `This task is running ${where}. Send once it ends, or stop it first`,
    stopTitle: `Stop the task running ${where}`,
    stoppingTitle: view === "worker" ? "Stopping… the background run ends the task at its next step" : `Stopping… ${owner} ends the task at its next look`,
    refused: `This task is running ${where}. Wait for it to finish, or stop it, then send.`,
  };
}

export function foreignLiveRun(s: Pick<UiState, "conv" | "runs" | "session"> & { sessions?: UiState["sessions"] }, now = Date.now()): ForeignRun | undefined {
  const conv = s.conv;
  const runId = conv?.lastRunId;
  if (!conv || !runId) return undefined;
  if (s.session?.running || s.sessions?.[conv.id]?.running) return undefined;
  const run = s.runs?.[runId];
  const status = run ? run.status : conv.lastStatus;
  if (status !== "running" && status !== "waiting") return undefined;
  const beat = run?.resume?.heartbeatAt;
  const ownerView = runOwnerView(run);
  return { runId, status, stale: beat !== undefined && now - beat > OWNER_TIMEOUT_MS, ...(ownerView ? { ownerView } : {}) };
}

const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Runs of the last seven days (today included) by day, oldest first, and their totals. Sub-agent runs are not in the index. */
export function usageLast7Days(runs: readonly RunSummary[], now: number): { days: DayUsage[]; totals: TasksState["totals"] } {
  const days: DayUsage[] = [];
  for (let i = 6; i >= 0; i--) days.push({ day: dayKey(now - i * 86_400_000), runs: 0, tokens: 0 });
  const totals = { runs: 0, input: 0, output: 0 };
  for (const r of runs) {
    const d = days.find((x) => x.day === dayKey(r.startedAt));
    if (!d) continue;
    d.runs++;
    d.tokens += r.tokens.inputTokens + r.tokens.outputTokens;
    totals.runs++;
    totals.input += r.tokens.inputTokens;
    totals.output += r.tokens.outputTokens;
  }
  return { days, totals };
}

/**
 * "7-day use" in the Tasks header (AGT-11), from the same days the 7-day bars draw: how full those bars are on average,
 * each day's runs against the busiest day's (the tallest bar is 100%). 0 with no run in the seven days. Nothing new is
 * measured: it is the bars' own picture as one number.
 */
export function sevenDayUse(days: readonly DayUsage[]): number {
  if (!days.length) return 0;
  const max = Math.max(0, ...days.map((d) => d.runs));
  if (!max) return 0;
  const mean = days.reduce((n, d) => n + d.runs, 0) / days.length;
  return Math.round((mean / max) * 100);
}

/** A note from another Room, as the person reads and edits it before it crosses (Customs, labs; see `UiState.customsBring`). */
export interface CustomsBring {
  runId: string;
  stepId: string;
  /** Where the note is kept, and the run's Room it would come into. */
  roomName?: string;
  hereName?: string;
  text: string;
  /** Present when the note has a detail: the person may edit or clear it. */
  detail?: string;
  state: "editing" | "bringing";
}

/** The customs note being written for another Room (Customs, labs; see `UiState.customsCrossing`). */
export interface CustomsCrossing {
  runId: string;
  stepId: string;
  /** The other Room: where the question is to be asked. */
  room: string;
  roomName?: string;
  text: string;
  /** `asking`: Mini's card is up; `asked`: Mini took it to that Room, as an unsent draft; `copied`: copied for the person to paste. */
  state: "editing" | "asking" | "asked" | "copied" | "failed" | "started";
  /** Round fifty-nine: the ask on Mini's card is to start fresh there, with nothing (`started` once it did). */
  fresh?: boolean;
  error?: string;
  /** Mini cannot take it across (lab off, an older shell, or it refused or failed): the note offers copying only. */
  noAsk?: boolean;
  /** The person cancelled Mini's card: nothing moved. */
  declined?: boolean;
}
