import { setForApp, setForPerson, workForApp } from "./core/harness/app";
import { readTogether } from "./core/harness/overview";
import { OVERVIEW_LIMITS, type AgentOverview } from "@mini/types/agentWork";
import { fitTaskChat, readTaskWords } from "./core/harness/board";
import { runCard, runWasPrivate } from "./core/run-card";
import { ChildControl } from "./core/child-control";
// Headless actions: external agents and the CLI delegate to Mini's agent through these.
import { indexedSearchKeys, type WorkerCtx } from "@mini/sdk/worker";
import { offerData } from "@mini/sdk/offerData";
import { askFiles, parseAskAttachments, parseAskRunId, type AskFile } from "./core/ask-files";
import { forkConversation } from "./core/branch";
import { chatMarkdown, exportFileName } from "./core/chat-export";
import {
  admitDeadLetterRetry,
  admitTriggerIdempotency,
  checkBotRateLimit,
  checkTriggerIdempotency,
  claimDeadLetterRetry,
  claimTriggerIdempotency,
  discardDeadLetter,
  listPendingTriggerIdempotency,
  reconcileDeadLetterRetry, deadLetterEvidence, sameDeadLetterEvidence,
  recoverTriggerIdempotency,
  releaseDeadLetterRetry,
  settleRetryingDeadLetter,
  ensureDeadLetter,
  importLegacyDeadLetters,
  getDeadLetter,
  getTriggerIdempotency,
  evaluateBotHandoffs,
  isBotLockExpired,
  listDeadLetters,
  MAX_DEAD_LETTERS,
  MAX_IDEMPOTENCY_KEY,
  parseTriggerPayload,
  previewScheduleRuns,
  sameTimeBefore,
  scheduleDayFits,
  queueTriggerIdempotency,
  readBotRuntime,
  recordTriggerIdempotency,
  releaseTriggerIdempotency,
  noteTriggerFired,
  selectTrigger,
  callerTextBlock,
  updateBotHealthAfterRun,
} from "./core/bot-engine";
import { appendBotRunLedger, findBotRunEntry, ledgerEntryFromRun, listBotRunLedger, readBotRunPayload, rollupBotHealth } from "./core/bot-ledger";
import { writeBotImport } from "./core/bot-import";
import { LOOK_SOURCE, LOOK_TOKENS, runLook } from "./core/bot-look-run";
import { lookTeller } from "./core/bot-look-tell";
import { desiredLookSchedules, LOOK_RUN_ACTIONS, LOOK_TRIGGER_ID, looksOf, type LookApp, type LookLevel } from "./core/bot-looks";
import { crewPlatform } from "./core/nightcrew";
import { exportBotPack, importBotPack } from "./core/bot-pack";
import { botMemoryKey, clearBotMemoryFor, deleteBotMemoryEntry, flattenBotMemory, markBotSeenIds, patchBotMemoryObject, readBotMemoryDoc, replaceBotMemoryFor, setBotMemoryEntry, writeBotMemoryDoc } from "./core/bot-state";
import { botMemCustomsNote, botMemoryFor } from "./core/customs-botmem";
import { runBotSandboxTest } from "./core/bot-test";
import { BOT_LIMITS, checkBotBound, isBotPersona, isBotScope, isBotTriggerKind, markTriggerMaker, parseBotHandoffs, parseBotIdentity, parseBotSkills, parseBotTriggers, portableBotIdentity } from "./core/bot-limits";
import { boardForgetter } from "./core/liveboard/forget";
import { deliverEdits, parseEdit } from "./core/liveboard/inbox";
import { nowOf, nowAfter } from "./core/liveboard/now";
import { dropPictures, leavePicture, MAX_PICTURE_B64, parsePicture } from "./core/liveboard/pictures";
import { helperRun, leaveTune, parseTune, tuneChat } from "./core/liveboard/tune";
import { forkAtMoment, listMoments, type MomentRow } from "./core/liveboard/moments";
import { MAX_EDITS, type BoardEdit } from "./core/liveboard/types";
import { liveBoardOptions } from "./core/liveboard/view";
import { isAnotherApp, startedChat } from "./core/app-asks";
import { HeadlessControl, remoteSteers, withRemoteSteer, withoutRemoteSteers, type RemoteCommand } from "./core/control";
import { RunGuard, stricterMode } from "./core/guard";
import { botInScope } from "./core/handoff";
import { botStateKey, clearBotState, errMessage, InitialAdmissionError, keptClaimOf, readBotState, runTurn, type BotClaimThrown, type TurnResult } from "./core/loop";
import { backgroundRoom, backgroundRoomFields } from "./core/customs-lab";
import { companionEntryRoom } from "./core/customs-companions";
import { memoryEnabled } from "./core/memory/switch";
import { MemoryEngine, files as memoryFiles, forget, heardInChat, heardRunIds, sitesOf, recall, remember, isHallway, roomFields, roomOfContext, toolsRead, type Caller, type RoomTag, type FilesInput, type MemoryContext, type RecallInput, type RememberInput, type Who } from "./core/memory";
import { matchesAllowedAction, OWN_TOOLS } from "./core/tools";
import { type DocumentHost, serveFacts, serveRefresh, serveWrite } from "./core/document/serve";
import { RECALL_LIMIT, WhenError, parseWindow, recallRead, recallSearch, untrustedChats } from "./core/recall";
import { chatPageLinks } from "./core/page-links";
import { isPageLinksActor, type PageLinks } from "@mini/sdk/page-links";
import { localDay } from "./core/prompt";
import { receiptReview } from "./core/receipt-apps";
import { resolveRole, roleFromBot } from "./core/roles";
import { backupOptions, easyOptions, MODES, readSettings } from "./core/settings";
import {
  INTERACTION_MODES,
  THINKING_LEVELS,
  AGENT_APP_ID,
  type AgentPlatform,
  type BotDeadLetterInput,
  type BotDeadLetterOutput,
  type BotMemoryDoc,
  type ContextAttachment,
  type BotMemoryEntry,
  type BotPersonaPreset,
  type BotRunEntry,
  type BotTestInput,
  type BotTestOutput,
  type BotTriggerInput,
  type BotTriggerOutput,
  type ChatExportInput,
  type ChatExportOutput,
  type ChatForkInput,
  type ChatForkOutput,
  type Conversation,
  type DeadLetterEntry,
  type ErrorClass,
  type HandoffTrust,
  type InteractionMode,
  type InvokeResponse,
  type KvStore,
  type Mode,
  type RoleSpec,
  type Run,
  type RunOptions,
  type RunStatus,
  type Thinking,
} from "./core/types";
import { comingUp, type ComingInput } from "./core/coming-up";
import { loadChoices, withChoices } from "./core/skillChoices";
import { SKILL_NAME, asSkills, skillContext, sourceLabel } from "./core/skills";
import { chatsUsing } from "./core/usedIn";
import { withNotice } from "./core/unresolved";
import { keptAbout, keptItem, keptList, readsMemory, type KeptAboutInput, type KeptDeps, type KeptItemInput, type KeptListInput } from "./core/kept";
import { AgentStore, DEFAULT_SEARCH_LIMIT, K, childRunIds, MAX_SEARCH_LIMIT, searchWords, swapOrSet, updateKv, type BotClaim, type ClaimReconcile, type ClaimSealReason, type ClaimTriggerAccount, type FollowUpRepair } from "./core/store";
import { asModels, modelFor, parseModelKey } from "./platform/common";
import { isolatedChildPlatform } from "./core/child-worktree";
import { buildPrintout } from "./core/run-health-printout";
import { THRESHOLDS } from "./core/run-health";
import { alertScheduleEntry, observeBots, pendingDeadLettersOf, type AlertDeps, type Observed } from "./core/run-health-alerts";
import { boundedHook } from "./core/hooks";
import { DEVICE_TZ_KEY } from "./core/run-health-records";
import { backfillStamps, raiseFloor } from "./core/run-health-store";
import { HEALTH_ALERT_EVENT, HEALTH_SWEEP_EVENT, syncHealthSweep } from "./core/run-health-sweep";
import { createWorkerPlatform } from "./platform/worker";
import { MAX_PLACES_ASKED, forgetAllCarriedIn, forgetCarriedIn, forgetInputOf, newUndoId, placesInputOf, readCarriedFor, readPlacesIn, restoreCarriedIn, restoreInputOf, stainAppOf, type NoteStain, type ValuePlaces } from "./core/stain-notes";
import { stainOn } from "./core/stain-wash";
import { copiesAskOf, copiesSaid, requestCopies } from "./core/stain-copies";
import widgetActions, { runsNow } from "./widget-worker";
import { botAddress, botPictureSrc, type Address, type BotAddress } from "@mini/types";
import { mailThreadChat, mailThreadId, syncThreadSettings, updateBotMail } from "./core/mail";
import { PRECHECK_RESERVE_MS, readPrechecks, recordPrecheck, runPrecheck } from "./core/bot-precheck";
import { declinedRuns, finishQueuedRun, heartbeatMarkKey, markWindow, queuedFiring, queueScheduledRun, recordDeclinedRun, requestQueuedStart, scheduledAdmission, scheduledRunId, scheduledRuns, scheduleMarkKey, type ScheduledRun, windowMarked } from "./core/schedule-queue";
import { BOT_CLOCKS_KEY, type BotClocks, botClocksOf, botScheduleId, syncBotSchedules, type ScheduleCap, zoneOffsetMinutes, zonesOf } from "./core/bot-schedules";
import { desiredWakeSchedules, isWakeTriggerId, markWakeFired, readAllWakes, readBotWakes, removeBotWake, wakeWindowFits, withWakeTrigger, type BotWake } from "./core/bot-wakes";
import { STREAM_SWEEP_EVENT, STREAM_TOPIC, readPayload } from "./core/stream/companions";
import { entriesFrom, NOTES_LIST_LIMIT } from "./core/stream/entries";
import { streamOn } from "./core/stream/gate";
import { sweepWanted, syncSweepSchedule, wakeCompanions } from "./core/stream/wake";
import { MailWatcher } from "./core/mail-watch";
import { workSteps } from "./core/work-step";
import { checkRules, resolveRules, startsNow, syncWorkSettings, taskPrompt, workChat, workChatId, workGate, type WorkTask } from "./core/work";
import { declineWaiting, heldReport, postHeld, runTask, startWaiting, type HeldReportReview, type WorkHost } from "./core/work-run";
import { sameWorkspace } from "./core/workspaceId";
import { assignPort, mirrorColleagues, portalMail, registerBot, workerPortal, workPortal, type PortalCall } from "./platform/work";

interface AskInput {
  prompt: string;
  maxSteps?: number;
  conversationId?: string;
  model?: string;
  /** A stricter mode than the person's setting (never a looser one). */
  mode?: string;
  /** Fail with not_found when the chat is gone, instead of starting a new one (heartbeat routines). */
  mustExist?: boolean;
  /** The owner's own window reads the answer while it is written (`agent.run.get.v1` with `live`). Ignored for anyone else. */
  live?: boolean;
  interactionMode?: string;
  /** Write and send nothing. */
  dryRun?: boolean;
  /** "app": Recipes asks for another app, so the run goes without what an app's own ask goes without (core/app-asks.ts). */
  startedBy?: string;
  /** What started the run when it was not a person (`trigger:<id>`, `webhook`, `heartbeat`, `handoff:<botId>`). */
  triggerSource?: string;
  fallbackModel?: string;
  /** How many bot-to-bot handoffs led to this run. */
  handoffDepth?: number;
  /**
   * A Recipes heartbeat into a bot's chat: its routine, the window it was due for, and who made it (`you`, the person in
   * Recipes or Bot Studio, or `agent`). Read only when Recipes itself (as the host verified it) is the caller.
   */
  heartbeat?: { routineId?: string; scheduledFor?: number; by?: string };
  /**
   * Files for this turn, from a headless caller that speaks for the owner (the channels bridge, D63): `{name, mimeType,
   * data}` with the bytes as base64, and nothing else (`core/ask-files.ts` has the caps). Only the owner may pass them.
   */
  attachments?: unknown;
  /** The id this run gets, so its caller can follow it with `agent.run.get.v1` before it ends. Only the owner may pass one. */
  runId?: unknown;
}

const RECIPES_APP_ID = "dev.mini.recipes";
/**
 * Mini's own apps that only carry the person's words, as they said them, to a chat the person chose: Voice sends what the person
 * said to the bot they picked. What they send is the owner speaking, so the gate passes it like the person's own message.
 */
const PERSON_RELAY_APPS: ReadonlySet<string> = new Set(["dev.mini.voice"]);

/** `agent.ask.v1`'s answer. `queued`: it waits for the owner's Start (nothing ran); `resultsHeld`: it ran, its text stays with the owner. */
interface AskOutput {
  text: string;
  runId: string;
  conversationId: string;
  status: RunStatus | "queued" | "duplicate";
  steps: number;
  dryRun?: true;
  handoffs?: HandoffOutcome[];
  healthWarning?: string;
  note?: string;
  resultsHeld?: true;
  queued?: true;
  queuedId?: string;
  /** This heartbeat's window was started (or queued) already: nothing ran. */
  duplicate?: true;
  /** The files the run wrote at a path, newest last, at most ten (`core/ask-files.ts`). Absent when it wrote none. */
  files?: AskFile[];
  /** How many more it wrote than `files` lists. */
  filesOmitted?: number;
}

/** What `agent.ask.v1` does with a run into a bot's chat once the gate decided: run it (perhaps with the caller's words quoted), or this answer. */
type AskGate =
  | { run: AskInput; withhold: boolean; trust?: HandoffTrust; scheduled?: AskInternal["scheduled"] }
  | { answer: { status: "queued"; queued: true; queuedId: string; conversationId: string; text: string } | { status: "duplicate"; duplicate: true; conversationId: string; text: string } };

const duplicateAsk = (conversationId: string) => ({ status: "duplicate" as const, duplicate: true as const, conversationId, text: "" });

/**
 * `agent.ask.v1` into a bot's chat by anyone but the person goes through the bot's work gate like every other firing
 * (core/work.ts): a heartbeat the person made in Recipes is their own schedule (the `schedule` row); anything else, another
 * app's or an agent's words, the `app` row or that app's own rule, its words quoted as theirs. What waits is queued on this
 * device for the owner's Start, once per routine and window; what the rules never take is refused (`not_accepted`); a run
 * whose results the rules hold answers without its text (the owner reads it in the Agent). A dry run is gated the same way
 * and writes nothing: refused when the rules never take it or would have it wait for the owner, quoted and held when it runs.
 */
async function askGate(input: AskInput, ctx: WorkerCtx): Promise<AskGate> {
  const conversationId = typeof input?.conversationId === "string" ? input.conversationId : "";
  const actor = ctx.actor as { kind?: string; appId?: string } | undefined;
  const dryRun = input.dryRun === true;
  if (!conversationId || actor?.kind === "user" || actor?.kind === "system" || (actor?.kind === "app" && (actor.appId === AGENT_APP_ID || PERSON_RELAY_APPS.has(actor.appId ?? "")))) return { run: input, withhold: false };
  const kv = createWorkerPlatform(ctx).store;
  const app = actor?.kind === "app" && actor.appId ? actor.appId : undefined;
  const hb = app === RECIPES_APP_ID && input.heartbeat && typeof input.heartbeat === "object" ? input.heartbeat : undefined;
  const conv = await new AgentStore(kv).getConversation(conversationId);
  if (conv && !conv.bot && isAnotherApp(actor) && !(await startedChat(kv, actor, conv.id))) {
    throw Object.assign(new Error("That chat is the person's. Leave conversationId out to start one."), { code: "forbidden", detail: { reason: "not_yours", conversation: conv.id } });
  }
  if (!conv || (!conv.bot && !hb)) return { run: input, withhold: false };
  const now = Date.now();
  const slot = typeof hb?.scheduledFor === "number" && Number.isFinite(hb.scheduledFor) ? Math.floor(hb.scheduledFor) : undefined;
  const at = slot ?? now;
  const routine = trimmed(hb?.routineId, 100);
  const id = routine ? `hb:${routine}@${at}` : `ask:${newId("fire")}`;
  const mark = routine && slot !== undefined && !dryRun ? heartbeatMarkKey(conv.id, routine) : undefined;
  const scheduled = mark ? scheduledAdmission(kv, { id, botId: conv.id, source: "heartbeat", scheduledAt: at, mark }) : undefined;
  const queued = { status: "queued" as const, queued: true as const, queuedId: id, conversationId: conv.id, text: "" };
  const delivery = await scheduled?.deliveryState(conv);
  if (delivery === "duplicate") return { answer: duplicateAsk(conv.id) };
  if (delivery === "queued") return { answer: queued };
  if (!conv.bot) return { run: input, withhold: false, scheduled };
  // Put away by its person: its times pass until it is back, as those the bot keeps itself do. A Run now has no time, and runs.
  if (conv.archived && slot !== undefined) throw Object.assign(new Error("This bot is archived, so its schedules wait until it is back."), { code: "conflict", detail: { reason: "archived", conversation: conv.id } });
  const own = hb?.by === "you";
  const caller = own ? undefined : app ? `app:${app}` : actor?.kind ?? "unknown";
  const decision = workGate(own ? { kind: "trigger" } : { kind: "app", ...(app ? { app } : {}) }, `bot:me/${conv.id}` as BotAddress, resolveRules(conv));
  const label = hb ? "Recipes heartbeat" : `Asked by ${caller}`;
  if (decision.start === "never") {
    if (!dryRun) await recordDeclinedRun(kv, { id, botId: conv.id, source: "heartbeat", triggerId: "", label, scheduledAt: at, ...(app ? { app } : {}) }, now).catch(() => undefined);
    throw Object.assign(new Error("Your rules for this bot say it never takes work like this (Bot settings, Work rules)."), { code: "conflict", detail: { reason: "not_accepted", conversation: conv.id } });
  }
  // a dry run that would wait for the owner runs nothing: running it would answer what only the owner's Start may run
  if (decision.start === "owner" && dryRun) {
    throw Object.assign(new Error("Your rules for this bot have work like this wait for you to start it, so it does not run for anyone else, dry run or not."), { code: "conflict", detail: { reason: "waits_for_owner", conversation: conv.id } });
  }
  if (decision.start === "owner") {
    // the mode it asked for goes with it: the owner's Start runs it no looser than that
    const mode = MODES.includes(input.mode as Mode) ? (input.mode as Mode) : undefined;
    await queueScheduledRun(kv, { id, botId: conv.id, source: "heartbeat", triggerId: "", label, scheduledAt: at, results: decision.results, ...(caller ? { caller } : {}), ...(app ? { app } : {}), ...(mark && routine ? { routine } : {}) }, now, { prompt: typeof input.prompt === "string" ? input.prompt.slice(0, MAX_PROMPT) : "", ...(mode ? { mode } : {}) });
    if (mark) await markWindow(kv, mark, at);
    return { answer: queued };
  }
  // anyone else's work runs held to Ask whatever the bot's mode, or stricter when it asked for less
  return caller
    ? { run: { ...input, prompt: quotedAsk(input.prompt, caller), mode: stricterMode("ask", input.mode) }, withhold: decision.results !== "free", trust: { caller, results: decision.results }, scheduled }
    : { run: input, withhold: false, scheduled };
}

/**
 * Who is calling, as the host verified it, when it is not the bot's owner: `app:<id>` for another app, else the actor's kind
 * (`agent`, `external`). Undefined for the owner: the person, Mini itself, and the Agent's own view and worker (a model's run
 * reaches the host as `agent`).
 */
/**
 * A job given in the Browser's address bar: the Browser shows it, stops it and says when its answer is there (apps/browser/src/jobs.ts),
 * so the island and the "Agent finished" notice do not say it a second time. The host holds a call that needs a yes only for a moment,
 * so the run soon says that it waits and the Browser's card can say it too; who may decide what is the same. Only the Browser itself can ask for that: a run any other
 * app starts is always shown.
 */
const shownByBrowser = (ctx: WorkerCtx, source: unknown): boolean =>
  ctx.actor?.kind === "app" && (ctx.actor as { appId?: string }).appId === "dev.mini.browser" && typeof source === "string" && source.startsWith("addressbar:");

/** What a run said since the person last wrote to it. A reader that shows their words between its answers needs the last one alone. */
function saidSince(run: Pick<Run, "segments">): string {
  const at = run.segments.map((s) => s.type).lastIndexOf("steer");
  return run.segments.slice(at + 1).flatMap((s) => (s.type === "text" ? [s.text] : [])).join("\n\n").trim();
}

function notOwner(ctx: WorkerCtx): string | undefined {
  const a = ctx.actor as { kind?: string; appId?: string } | undefined;
  if (a?.kind === "user" || a?.kind === "system" || (a?.kind === "app" && a.appId === AGENT_APP_ID)) return undefined;
  return a?.kind === "app" && a.appId ? `app:${a.appId}` : a?.kind ?? "unknown";
}

/**
 * What only the owner's own caller may add to `agent.ask.v1` (D63): files for the turn and the run's id. Checked before the
 * gate and before anything is read or run, so a refusal costs nothing. Anyone else (another app, Voice, an agent's run, an
 * external agent) is refused outright rather than gated: the work gate quotes a caller's words, and bytes cannot be quoted
 * that way, and a run id is a name in the owner's storage. Absent, an ask is exactly what it was.
 *
 * A run id is taken with one compare-and-swap on `K.askRun` before the run's record is looked for, so of two asks made at
 * once with the same id one is refused. It has to be in storage: every call of this worker runs in a context of its own
 * (crates/mini-runtime), so nothing in memory is shared between them. The ask gives the claim back when it is over
 * (`releaseAskRun`); by then the run's own record refuses the id.
 */
async function ownerExtras(input: AskInput, ctx: WorkerCtx): Promise<Pick<AskInternal, "attachments" | "runId">> {
  const files = input?.attachments !== undefined, named = input?.runId !== undefined;
  if (!files && !named) return {};
  const caller = notOwner(ctx);
  if (caller) throw Object.assign(new Error(`Only the owner's own ask may carry ${files ? "attachments" : "a run id"} (asked by ${caller}).`), { code: "forbidden" });
  const attachments = files ? parseAskAttachments(input.attachments) : undefined;
  if (!named) return { attachments };
  const runId = parseAskRunId(input.runId);
  const kv = createWorkerPlatform(ctx).store;
  const taken = () => Object.assign(new Error(`There is already a run ${runId}.`), { code: "conflict", detail: { reason: "run_exists", runId } });
  if (!await swapOrSet(kv, K.askRun(runId), undefined, { at: Date.now() })) throw taken();
  const exists = await new AgentStore(kv).getRun(runId).catch(async (e) => {
    await releaseAskRun(ctx, runId);
    throw e;
  });
  if (exists) {
    await releaseAskRun(ctx, runId);
    throw taken();
  }
  return { attachments, runId };
}

/** Give back the claim `ownerExtras` took on a run id. Best effort: a claim left behind only keeps that id refused. */
async function releaseAskRun(ctx: WorkerCtx, runId: string | undefined): Promise<void> {
  if (runId) await createWorkerPlatform(ctx).store.delete?.(K.askRun(runId))?.catch(() => undefined);
}

/** Someone else's words into a bot's chat: the bot's own instruction first, theirs quoted after it as data. */
const quotedAsk = (prompt: unknown, caller: string) => `Do what this bot is for.\n\n${callerTextBlock(typeof prompt === "string" ? prompt : "", caller)}`;

/** What a bot handed off to after its run, and how that went. */
interface HandoffOutcome {
  botId: string;
  botTitle?: string;
  /** The rule that fired. */
  ruleId?: string;
  /** The bot that handed off. */
  from: string;
  depth: number;
  runId?: string;
  status?: RunStatus;
  error?: string;
  deadLetterId?: string;
}

interface AskOutcome {
  turn: TurnResult;
  timedOut: boolean;
  handoffs: HandoffOutcome[];
  healthWarning?: string;
  /** The run's health update (with `AskInternal.trigger`'s firing) is confirmed saved. */
  recordSaved?: boolean;
  /** The bot's ledger entry for this run (bot turns only). */
  ledger?: BotRunEntry;
}

/** What a caller inside the worker adds to a headless turn: never taken from an action's input. */
interface AskInternal {
  cause?: RunOptions["cause"];
  /** The owner's files for this turn, already checked (`agent.ask.v1`'s `attachments`). */
  attachments?: ContextAttachment[];
  /** The run id the owner's caller chose, already checked (`agent.ask.v1`'s `runId`). */
  runId?: string;
  /** An operator's retry: an open circuit does not stop it. */
  manual?: boolean;
  /** Bots already visited in this handoff chain (no `A -> B -> A`). */
  handoffChain?: string[];
  /** The trigger payload, kept in the bot's ledger for exact replay and offered to handoff templates. */
  payload?: Record<string, unknown>;
  /** The trigger that fired, for the ledger. */
  triggerId?: string;
  /**
   * The trigger firing to count with the run's health, in the same write under the run's claim (see `noteTriggerFired`).
   * It is written with the claim before the turn starts (`RunOptions.triggerFiring`), so a turn that throws or a holder
   * that dies leaves it for the claim's release to count.
   */
  trigger?: ClaimTriggerAccount;
  /**
   * The caller's own writes about this run (dead letter, idempotency record, retry status). Run exactly once by
   * `executeAsk`, however the turn ended: with its `outcome` when it returned (after its accounting, handoffs and ledger),
   * with the `failure` when it (or anything before it) threw. Always while the bot's claim is still held, before it is
   * settled: the claim is released only for a clean run whose record is saved and whose follow-up resolved. A follow-up
   * that throws seals the claim with what it left undone (`ClaimReconcile`, from `followUpInfo`), and its error is what
   * `executeAsk` throws.
   */
  followUp?: (outcome: AskOutcome | undefined, failure: unknown) => Promise<void>;
  /** Which follow-up this is, kept with the claim when it fails (`ClaimReconcile.followUp`). */
  followUpInfo?: ClaimReconcile["followUp"];
  /** What admitted the run, fenced to it under its claim before the turn starts (`RunOptions.admission`). */
  admission?: RunOptions["admission"];
  scheduled?: ReturnType<typeof scheduledAdmission>;
  /** The run is someone else's work (`HandoffTrust`): its handoffs run held to Ask, their words quoted as that caller's. */
  trust?: HandoffTrust;
  /**
   * Customs (labs): the Room the run is kept in, when it carries on from a run kept in one (a handoff from it). Never from a
   * caller's input. Without it, a companion answers its note from the note's Room (core/customs-companions.ts) and any
   * other run here keeps to the hallway while the lab is on.
   */
  room?: RoomTag;
  /** The bot is looking around by itself (`botLook`): one read-only run on the model its person agreed to, kept out of the chat. */
  look?: { apps: readonly LookApp[]; bring: NonNullable<RunOptions["look"]>["bring"]; level: LookLevel; usd?: number; tokens: number };
}

/** What `askTurn` got to before it returned or threw, for `executeAsk` to settle the bot's claim. */
interface AskProgress {
  /** The bot whose claim the turn took (a real bot turn, not a dry run). */
  botId?: string;
  /** The turn's result, once it returned. */
  turn?: TurnResult;
  /** The run's health update (with its trigger firing) is confirmed saved. */
  recordSaved?: boolean;
  /**
   * Dead letters for this bot's handoffs that could not be written and that no target claim keeps: settled with this
   * bot's own claim (`ClaimReconcile.repair`), so they are finished before it is released.
   */
  handoffFailure?: { error: unknown; repair?: FollowUpRepair };
}

/** On a follow-up's error: the exact writes it meant to make (`FollowUpRepair`), for its claim's recovery to finish. */
function withRepair(e: unknown, repair: FollowUpRepair): unknown {
  const err = e instanceof Error ? e : new Error(errMessage(e));
  return Object.assign(err, { followUpRepair: repair });
}

const repairOf = (e: unknown): FollowUpRepair | undefined =>
  e && typeof e === "object" && (e as { followUpRepair?: unknown }).followUpRepair && typeof (e as { followUpRepair?: unknown }).followUpRepair === "object" ? ((e as { followUpRepair: FollowUpRepair }).followUpRepair) : undefined;

/** Set on a follow-up's error once its reconcile is kept with a held claim: the claim's recovery finishes it. */
const reconcileHeld = (e: unknown): boolean => !!e && typeof e === "object" && (e as { reconcileHeld?: unknown }).reconcileHeld === true;

/** Both repairs, as one (dead letters of both; one idempotency record and retry status, the first's when both have one). */
function mergeRepair(a: FollowUpRepair | undefined, b: FollowUpRepair | undefined): FollowUpRepair | undefined {
  if (!a || !b) return a ?? b;
  const deadLetters = [...(a.deadLetters ?? []), ...(b.deadLetters ?? [])];
  return { ...b, ...a, ...(deadLetters.length ? { deadLetters } : {}) };
}

/** Most dead letters one claim's repair carries (each holds a prompt; the claim is one storage value). */
const MAX_REPAIR_DEAD_LETTERS = 8;

/** A headless run is one action with a 10 minute limit: a pause longer than this ends the run instead of letting the host kill it. */
const HEADLESS_PAUSE_LIMIT_MS = 9 * 60_000;

/** A run of a chat that has not moved for this long is treated as dead (a closed view cannot finish it). */
const STALE_RUN_MS = 30 * 60_000;

const MAX_PROMPT = 100_000;
/** A Test Bench run stops this long into its two-minute action so it can still report. */
const BOT_TEST_LIMIT_MS = 110_000;
/** The largest `.bot.json` pack an import takes. */
const MAX_PACK_BYTES = 512 * 1024;
const RUN_STATUSES: readonly RunStatus[] = ["running", "waiting", "done", "stopped", "error"];
const MAX_STEER = 20_000;
/** A text file given with a steer: as much as the model is shown of one (`userContent`). */
const MAX_STEER_FILE = 40_000;
const CANVAS_APP_ID = "dev.mini.canvas";
const MAX_DELEGATE_STEPS = 50;
const MAX_QUERY = 500;

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : dflt;
  return Math.max(lo, Math.min(hi, n));
}

const trimmed = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const newId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

async function findRun(ctx: WorkerCtx, task: unknown): Promise<{ run: Run } | { result: Record<string, unknown> }> {
  const store = new AgentStore(createWorkerPlatform(ctx).store);
  const wanted = typeof task === "string" && task ? task : undefined;
  const run = wanted ? await store.getRun(wanted) : await store.getRun((await store.listRuns()).find((r) => r.status === "running" || r.status === "waiting")?.id ?? "");
  if (!run) {
    if (wanted) throw Object.assign(new Error(`There is no run ${wanted}.`), { code: "not_found" });
    return { result: { cancelled: false, reason: "no_active_run" } };
  }
  if (run.status !== "running" && run.status !== "waiting") return { result: { cancelled: false, runId: run.id, reason: "already_finished", status: run.status } };
  return { run };
}

function invalid(message: string): Error {
  return Object.assign(new Error(message), { code: "invalid_input" });
}

function notFound(message: string, detail?: Record<string, unknown>): Error {
  return Object.assign(new Error(message), { code: "not_found", ...(detail ? { detail } : {}) });
}

/**
 * The mode a headless turn runs in: the person's setting, made stricter by the caller's `requested` mode, and for a bot
 * never looser than the bot's own mode (a bot without one reads only). A caller (Recipes, Teamboard, another app) can
 * only tighten a bot, never widen it: a `read` bot asked for `full` still reads.
 */
function effectiveMode(personMode: Mode, requested: unknown, bot?: Pick<Conversation, "bot" | "botMode">): Mode {
  const caller = stricterMode(personMode, requested);
  return bot?.bot ? stricterMode(caller, bot.botMode ?? "read") : caller;
}

const errCode = (e: unknown) => (e && typeof e === "object" ? (e as { code?: unknown }).code : undefined);

/**
 * The trigger idempotency keys a held claim names as its own firing's (its follow-up's key and the key its repair
 * settles), through any recoveries that took it over.
 */
function claimIdempotencyKeys(claim: unknown): Set<string> {
  const keys = new Set<string>();
  let c: unknown = claim;
  for (let depth = 0; depth < 21 && c && typeof c === "object"; depth++) {
    const { reconcile, recovering } = c as Partial<BotClaim>;
    for (const k of [reconcile?.followUp?.idempotencyKey, reconcile?.repair?.idempotency?.key]) if (typeof k === "string" && k) keys.add(k);
    c = recovering;
  }
  return keys;
}

function errorClassOf(e: unknown, run?: Run): ErrorClass {
  const own = run?.attempts?.at(-1)?.errorClass;
  if (own) return own;
  const code = errCode(e);
  if (code === "conflict") return "transient";
  if (code === "rate_limited" || code === "rate_limit") return "rate_limit";
  if (code === "invalid_input" || code === "not_found") return "invalid";
  if (code === "unauthorized" || code === "forbidden") return "auth";
  return "unknown";
}

/** Who is calling a memory action, from the run record and the actor: provenance and the guard's flag come from the host's record, not from the model. */
async function caller(ctx: WorkerCtx): Promise<{ engine: MemoryEngine; c: Caller }> {
  const platform = createWorkerPlatform(ctx);
  const cfg = readSettings(ctx.settings);
  const store = new AgentStore(platform.store);
  const kind = ctx.actor?.kind;
  const runId = kind === "agent" && typeof ctx.task === "string" && ctx.task ? ctx.task : undefined;
  // A failed read of the run's record is an error, not "no run": without the record the call would lose its Room (Customs)
  // and the chat's memory-off switch, and a note kept in one Room would read from another.
  const run = runId ? await store.getRun(runId) : undefined;
  const conv = run ? await store.getConversation(run.conversationId) : undefined;
  const web = run ? sitesOf(run) : undefined;
  // What the person typed in this chat, and what its earlier turns read (D162): a note is theirs only when they said it.
  const runs = run && conv ? await store.getRuns(heardRunIds(conv.items)) : new Map<string, Run>();
  if (run && runId) runs.set(runId, run);
  const heard = run && runId ? heardInChat(conv?.items ?? [], runs, runId, OWN_TOOLS) : undefined;
  // The other tools whose results the run had read when it saves, kept as provenance beside `web`.
  const tools = run ? heard?.tools ?? toolsRead(run.steps, OWN_TOOLS) : undefined;
  const who: Who = {
    author: kind === "external" ? "external" : kind === "user" ? "person" : "agent",
    runId,
    chatId: run?.conversationId,
    flagged: !!run?.guard?.flagged,
    ...(run && runWasPrivate(run) ? { private: true } : {}),
    ...(web?.length ? { web } : {}),
    ...(tools?.length ? { tools } : {}),
    ...(heard ? { said: heard.said, ...(heard.earlier ? { earlier: heard.earlier } : {}) } : {}),
  };
  if (conv?.memoryOff) throw invalid("Memory is off for this chat.");
  const mctx: MemoryContext = { workspace: ctx.context?.workspace, org: ctx.context?.org, project: conv?.projectId ?? ctx.context?.project, chatId: run?.conversationId, projectName: conv?.project, ...roomFields(roomOfContext(run?.context) ?? await backgroundRoom(platform.store)) };
  // The person's own sheet always works; everyone else (the agent, another app, a bot) stops where the person turned memory off here.
  if (who.author !== "person" && !(await memoryEnabled(platform.store, { project: mctx.project }))) throw invalid("Memory is off here.");
  // Where the person's day ends, for the daily digests: the zone their device last reported, else this runtime's.
  const tz = await personOffsetMinutes(store.kv);
  return { engine: new MemoryEngine({ kv: platform.store, person: platform.personStore, config: cfg.memoryConfig, tz }), c: { who, ctx: mctx } };
}

/** What `agent.kept.*` reads, and nothing that writes: storage gets, the memory settings, the call's context, the host's skill list. */
function keptDeps(ctx: WorkerCtx): KeptDeps {
  const platform = createWorkerPlatform(ctx);
  const cfg = readSettings(ctx.settings).memoryConfig;
  const cx = ctx.context as { workspace?: string; org?: string; project?: string } | undefined;
  const personStore = platform.personStore;
  return {
    kv: { get: (key) => platform.store.get(key) },
    person: personStore ? { get: (key) => personStore.get(key) } : undefined,
    memory: { personWide: cfg.personWide, ...(cfg.hold ? { hold: true } : {}) },
    context: { workspace: cx?.workspace, org: cx?.org, project: cx?.project },
    // Asked of the host directly: a list that cannot be read must say so here, not look like an empty one.
    skills: async () => withChoices(asSkills(await ctx.cap("actions.invoke", "skills", skillContext({ workspace: cx?.workspace, project: cx?.project }))), await loadChoices(platform)),
  };
}

/**
 * Change a bot's stored record outside a run (health, trigger state) under the bot's claim, so no turn saves over it.
 * `keptRun` is the run that just returned and handed its claim back (`RunOptions.keepBotClaim`): the change is made under
 * that claim, which the caller then releases or seals. A claim anyone else holds, or a sealed one, refuses the change.
 */
async function updateBotRecord(store: AgentStore, id: string, fn: (c: Conversation) => void | false, keptRun?: string): Promise<Conversation | undefined> {
  return store.withBotRecordClaim(id, () => store.modifyConversation(id, (c) => (c.bot ? fn(c) : false)), keptRun);
}

/**
 * One headless turn: what `agent.ask.v1` does, shared with triggers, dead-letter retries and handoffs. A bot's turn uses
 * its own limits (steps, budget, effort, fallback); a turn a trigger started is refused while the bot's circuit is open
 * (`manual` skips that check: an operator's retry). After a real bot turn its health is counted and its handoffs run.
 */
async function executeAsk(ctx: WorkerCtx, input: AskInput, o: AskInternal = {}): Promise<AskOutcome> {
  const progress: AskProgress = {};
  let outcome: AskOutcome | undefined;
  let failure: unknown;
  let threw = false;
  try {
    outcome = await askTurn(ctx, input, o, progress);
  } catch (e) {
    threw = true;
    failure = e;
  }
  let followUpFailed = false;
  let followUpError: unknown;
  if (o.followUp) {
    try {
      await o.followUp(outcome, threw ? failure : undefined);
    } catch (e) {
      followUpFailed = true;
      followUpError = e;
    }
  }
  // The claim the turn kept: handed back by a turn that returned, or carried by the error of one that threw.
  const turn = progress.turn;
  const claim: BotClaimThrown | undefined = turn?.botClaimKept ? { runId: turn.run.id, ...(turn.botOutcomeUnknown ? { outcomeUnknown: true } : {}) } : keptClaimOf(failure);
  // What this run left undone: the caller's follow-up, and dead letters of its handoffs no target claim keeps.
  const handoff = progress.handoffFailure;
  // A follow-up that failed without saying what it meant to write cannot be repaired by Mini: no partial repair either.
  const followUpRepair = followUpFailed ? repairOf(followUpError) : undefined;
  const repair = (followUpFailed && !followUpRepair) || (handoff && !handoff.repair) ? undefined : mergeRepair(followUpRepair, handoff?.repair);
  const followUp = followUpFailed ? o.followUpInfo : progress.botId ? { kind: "handoff" as const, source: `handoff:${progress.botId}` } : undefined;
  const reconcile: ClaimReconcile | undefined = followUpFailed || handoff
    ? {
        at: Date.now(),
        reason: "follow_up_failed",
        error: [followUpFailed ? errMessage(followUpError) : "", handoff ? `Handoff dead letter not saved: ${errMessage(handoff.error)}` : ""].filter(Boolean).join(" · ").slice(0, 2000),
        ...(claim ? { runId: claim.runId } : {}),
        ...(turn ? {} : { turnFailed: true }),
        ...(followUp ? { followUp } : {}),
        ...(repair ? { repair } : {}),
      }
    : undefined;
  let held = false;
  if (progress.botId && claim) {
    held = await settleRunClaim(ctx, progress.botId, {
      claim,
      ...(turn ? { turn } : {}),
      clean: !threw && turn?.botAcknowledged === true && progress.recordSaved === true,
      reason: !turn ? "turn_failed" : !progress.recordSaved ? "accounting_failed" : threw ? "turn_failed" : turn.botClaimSeal ?? "run_unfinished",
      ...(reconcile ? { reconcile } : {}),
    });
  }
  if (followUpFailed) {
    // Whether a held claim keeps what was left undone: when none does, the caller is the only one left to keep it.
    if (followUpError && typeof followUpError === "object") Object.assign(followUpError, { reconcileHeld: held });
    throw followUpError;
  }
  if (threw) throw failure;
  if (handoff && !held) {
    ctx.log("bot handoff dead letter not saved and not kept with the claim", progress.botId, errMessage(handoff.error));
    throw handoff.error;
  }
  return outcome!;
}

function checkChatAvailable(conv: Conversation): void {
  if (!conv.bot && (conv.lastStatus === "running" || conv.lastStatus === "waiting") && Date.now() - conv.updatedAt < STALE_RUN_MS) {
    throw Object.assign(new Error("That chat is busy with another run. Try again when it has finished."), { code: "conflict", detail: { reason: "chat_busy", conversation: conv.id } });
  }
}

/** `executeAsk`'s turn and its own writes (record, ledger, handoffs); `progress` says how far it got. */
async function askTurn(ctx: WorkerCtx, input: AskInput, o: AskInternal, progress: AskProgress): Promise<AskOutcome> {
  const prompt = typeof input?.prompt === "string" ? input.prompt.trim() : "";
  if (!prompt) throw invalid("prompt is required");
  if (prompt.length > MAX_PROMPT) throw invalid("prompt is too long (100,000 characters at most)");
  if (input.interactionMode !== undefined && !INTERACTION_MODES.includes(input.interactionMode as InteractionMode)) throw invalid("interactionMode must be act, plan or review");
  if (input.fallbackModel !== undefined && (typeof input.fallbackModel !== "string" || input.fallbackModel.length > BOT_LIMITS.model)) throw invalid(`fallbackModel must be at most ${BOT_LIMITS.model} characters`);
  const cfg = readSettings(ctx.settings);
  const live = input.live === true && !notOwner(ctx);
  const look = o.look;
  const forApp = input.startedBy === "app" || isAnotherApp(ctx.actor);
  const platform = look ? await lookPlatform(createWorkerPlatform(ctx), look.apps) : createWorkerPlatform(ctx, { live, forApp, ...(shownByBrowser(ctx, input.triggerSource) ? { quiet: true, invokeWaitMs: 1_000 } : {}) });
  const store = new AgentStore(platform.store);
  const conversationId = typeof input.conversationId === "string" && input.conversationId ? input.conversationId : undefined;
  const dryRun = input.dryRun === true;
  const triggerSource = trimmed(input.triggerSource, 200);
  const handoffDepth = clampInt(input.handoffDepth, 0, 8, 0);
  let botConversation: Conversation | undefined;
  // A chat the person keeps stricter than their default (Chat mode) stays that strict when something else asks in it.
  let chatPermission: Mode | undefined;
  if (conversationId) {
    const conv = await store.getConversation(conversationId);
    if (conv && !conv.bot) chatPermission = conv.permission;
    if (conv?.bot) botConversation = conv;
    if (!conv && input.mustExist === true) throw notFound("That chat no longer exists.", { conversation: conversationId });
    if (conv && !o.scheduled) checkChatAvailable(conv);
  }
  const bot = botConversation;
  if (bot && triggerSource && !dryRun && !o.manual && bot.botHealth?.circuitOpen) {
    throw Object.assign(new Error("This bot stopped running by itself after repeated failures. Reset its circuit in the bot's settings first."), { code: "conflict", detail: { reason: "circuit_open", conversation: bot.id } });
  }
  const model = typeof input.model === "string" && input.model ? input.model : bot?.botTriageModel ?? bot?.botModel ?? cfg.model ?? undefined;
  const { provider, model: modelId } = parseModelKey(model);
  // Customs (labs): where this run is kept. Only from the run that handed it on or the Agent's own record, never an input.
  const keptIn = o.room ?? (await companionEntryRoom(platform.store, bot, o.payload, !o.trust));
  // The model's window decides when to compact; a host that cannot say leaves it unknown (no auto-compaction).
  const used = await ctx.cap("model", "models", {}).then((m) => modelFor(asModels(m), provider, modelId)).catch(() => undefined), contextWindow = used?.contextWindow;
  // A headless run can be paused, resumed, steered and stopped from outside: it looks for requests at each step (see HeadlessControl).
  const ac = new AbortController();
  let watched = "";
  const control = new HeadlessControl(
    async () => {
      if (!watched) return {};
      const [stop, ctl] = await Promise.all([platform.store.get(K.stop(watched)), platform.store.get<RemoteCommand>(K.ctl(watched))]);
      return { stop, ctl };
    },
    () => ac.abort(),
    {
      deadline: Date.now() + HEADLESS_PAUSE_LIMIT_MS,
      ackSteers: async (observed) => {
        if (!watched) return;
        const seen = JSON.stringify(observed);
        await updateKv<RemoteCommand>(platform.store, K.ctl(watched), (cur) => (JSON.stringify(cur) === seen ? withoutRemoteSteers(observed) : undefined));
      },
    },
  );
  // A bot's own limits apply to its turns; a caller may ask for fewer steps, never more.
  const stepCap = bot?.botMaxSteps ? clampInt(bot.botMaxSteps, 1, 200, 100) : 100;
  // Another app may name a backup, but not send the chat to a service the person did not choose for this: only one of the
  // service the run uses, or the person's own backup.
  const named = trimmed(input.fallbackModel, BOT_LIMITS.model), service = provider ?? used?.provider;
  const mayName = !!named && (named === cfg.fallbackModel || (!!service && parseModelKey(named).provider === service));
  const backup = look ? {} : mayName ? { fallbackModel: named } : backupOptions(bot ? trimmed(bot.botFallbackModel, BOT_LIMITS.model) : undefined, cfg.fallbackModel);
  const interactionMode = input.interactionMode as InteractionMode | undefined;
  // A real bot turn keeps its claim for `executeAsk` to settle, returned or thrown.
  if (bot && !dryRun) progress.botId = bot.id;
  const scheduled = o.scheduled;
  const r = await runTurn(platform, {
    text: prompt,
    conversationId,
    mustExist: input.mustExist === true,
    ...(o.runId ? { runId: o.runId } : {}),
    ...(o.attachments?.length ? { attachments: o.attachments } : {}),
    admission: scheduled && {
      runId: scheduled.runId,
      checkAdmission: async (current) => {
        await scheduled.checkAdmission(current);
        checkChatAvailable(current);
      },
      onAdmitted: () => scheduled.onAdmitted().catch((e) => ctx.log("could not settle scheduled admission", conversationId, errMessage(e))),
    },
    signal: ac.signal,
    onRun: (run) => {
      watched = run.id;
      // A widget that shows the runs has this one at once, with its Pause, rather than at its next look. Never the run's trouble.
      if (ctx.widgets) void runsNow(undefined, ctx).then((d) => ctx.widgets?.update("runs", d)).catch(() => undefined);
    },
    options: {
      ...(await personZone(platform.store)),
      control,
      ...(live ? { saveWords: true } : {}),
      cause: o.cause,
      memoryConfig: cfg.memoryConfig,
      // Customs (labs), round twenty-six: no Agent window started this run, so with the lab on it runs in the hallway.
      // Round fifty-five: a handoff stays in the Room of the run that handed it on, and a companion answers a note written
      // in a Room from that Room, so neither carries a Room's words out into the hallway (core/customs-companions.ts).
      context: { workspace: ctx.context?.workspace, project: ctx.context?.project, org: ctx.context?.org, ...(keptIn ? roomFields(keptIn) : await backgroundRoomFields(platform.store)) },
      mode: look ? "read" : stricterMode(effectiveMode(cfg.mode, input.mode, bot), chatPermission),
      provider,
      model: modelId,
      primaryModel: bot && !look ? bot.botModel ?? cfg.model ?? undefined : undefined,
      research: cfg.research && !look,
      labsStain: cfg.labsStain,
      ...(look ? { look: { level: look.level, bring: look.bring }, restrictedRecipient: true } : wakeOptions(ctx, cfg)),
      ...boardOptions(cfg, { asks: ctx.actor?.kind === "user", model: used?.id }),
      fanoutConcurrency: cfg.fanoutConcurrency,
      maxSteps: clampInt(input.maxSteps, 1, stepCap, bot?.botMaxSteps ? stepCap : Math.min(100, cfg.maxSteps)),
      thinking: bot?.botThinking ?? cfg.thinking,
      contextWindow,
      tokenBudget: look ? look.tokens : typeof bot?.botTokenBudget === "number" ? bot.botTokenBudget : cfg.tokenBudget,
      costBudgetUsd: look ? look.usd : cfg.costBudgetUsd, modelPrices: cfg.modelPrices, ...(look ? {} : easyOptions(cfg)),
      memory: cfg.memory && !forApp,
      rememberTasks: cfg.rememberTasks && !look,
      autoCompact: cfg.autoCompact,
      origin: "worker",
      ...(interactionMode ? { interactionMode } : {}),
      ...(dryRun ? { dryRun: true } : {}),
      ...(triggerSource ? { triggerSource } : {}),
      ...(o.manual ? { circuitBypass: true } : {}),
      // A bot run keeps its claim until everything written for it below is done, so no run starts on a stale circuit
      // and a seal really is its holder's last write.
      ...(bot && !dryRun ? { keepBotClaim: true } : {}),
      ...(bot && !dryRun && o.trigger ? { triggerFiring: o.trigger } : {}),
      ...(o.payload ? { triggerPayload: o.payload } : {}),
      ...(o.trust ? { handoffTrust: o.trust } : {}),
      ...(bot && !dryRun && o.admission ? { admission: o.admission } : {}),
      ...backup,
      ...(handoffDepth ? { handoffDepth } : {}),
      ...(o.handoffChain?.length ? { handoffChain: [...o.handoffChain] } : {}),
    },
  });
  progress.turn = r;
  const handoffs: HandoffOutcome[] = [];
  let ledger: BotRunEntry | undefined;
  let healthWarning: string | undefined;
  let recordSaved = false;
  if (bot) {
    let saved: Conversation | undefined;
    // The ledger never fails the run it records.
    const escalated = Boolean(r.run.escalatedAt) || r.run.steps.some((s) => s.action === "escalate_model" || s.virtualKind === "escalate");
    const entry = ledgerEntryFromRun(r.run, { source: triggerSource ?? "ask", ...(o.triggerId ? { triggerId: o.triggerId } : {}), text: r.text, escalated });
    ledger = await appendBotRunLedger(platform.store, entry, o.payload).catch(() => undefined);
    if (!dryRun) {
      const entries = await listBotRunLedger(platform.store, bot.id, { limit: 200 }).catch(() => [] as BotRunEntry[]);
      const account = (c: Conversation) => {
        updateBotHealthAfterRun(c, r.run, Date.now());
        if (entries.length) c.botHealth = rollupBotHealth(c.botHealth, entries);
        if (o.trigger) noteTriggerFired(c, o.trigger.id, o.trigger.fireId, r.run.status, o.trigger.firedAt);
      };
      // The count is idempotent per run and per firing, so a write whose outcome is unknown is tried once more.
      let lastError: unknown;
      for (let attempt = 0; attempt < 2 && !recordSaved; attempt++) {
        try {
          saved = await updateBotRecord(store, bot.id, account, r.run.id);
          recordSaved = true;
          progress.recordSaved = true;
        } catch (e) {
          lastError = e;
        }
      }
      if (!recordSaved) {
        healthWarning = "Bot health could not be confirmed saved; the bot stays held until it is checked in the bot's settings, where releasing it counts the run.";
        ctx.log("bot health update failed after run", bot.id, r.run.id, errMessage(lastError));
      }
      if (recordSaved) await boundedLook(ctx, THRESHOLDS.alertBudgetMs, () => observeBots(alertDeps(ctx, platform.store), [{ bot: saved ?? bot, run: r.run }]));
      // Handoffs run while this bot's claim is held (a chain never comes back to a bot in it, `evaluateBotHandoffs`).
      // A look hands nothing on: what it found waits for the person.
      const handed = look ? { outcomes: [] } : await runHandoffs(ctx, saved ?? bot, r, handoffDepth, [...(o.handoffChain ?? []), bot.id], o.payload, o.trust);
      handoffs.push(...handed.outcomes);
      if (handed.failure) {
        progress.handoffFailure = handed.failure;
        healthWarning = "A handoff's dead letter could not be saved; the bot stays held until it is checked in the bot's settings, where releasing it saves the dead letter.";
      }
      const direct = handoffs.filter((h) => h.from === bot.id);
      if (ledger && direct.length) {
        const withHandoffs: BotRunEntry = {
          ...ledger,
          handoffs: direct.map((h) => ({ targetBotId: h.botId, ...(h.botTitle ? { targetBotTitle: h.botTitle } : {}), ...(h.ruleId ? { ruleId: h.ruleId } : {}), status: h.status ?? (h.error ? "error" : "skipped"), ...(h.runId ? { runId: h.runId } : {}) })),
        };
        ledger = await appendBotRunLedger(platform.store, withHandoffs).catch(() => ledger);
      }
    }
  }
  if (r.botOutcomeUnknown) {
    healthWarning = "An action's outcome is unknown and it may still be running elsewhere; the bot stays held until someone checks it in the bot's settings.";
  }
  return { turn: r, timedOut: control.timedOut, handoffs, ...(ledger ? { ledger } : {}), ...(healthWarning ? { healthWarning } : {}), ...(recordSaved ? { recordSaved } : {}) };
}

/**
 * Settle the claim a bot turn handed back (`RunOptions.keepBotClaim`), returned or thrown, after the last write made for
 * its run (its record, handoffs, ledger and the caller's follow-up):
 * - an action whose outcome is unknown keeps it held, unsealed: nothing proves that action has stopped. A follow-up that
 *   failed is kept on the claim (`noteRunClaimReconcile`);
 * - a clean run whose record is saved and whose follow-up resolved releases it;
 * - anything else seals it: a follow-up that failed is sealed with what it left undone (`ClaimReconcile`) in one write.
 * A crash before this, or a write here that fails, leaves it unsealed, and recovery fails closed until someone attests
 * the worker stopped. Resolves whether `s.reconcile` is now kept with the claim (its recovery finishes it).
 */
async function settleRunClaim(
  ctx: WorkerCtx,
  botId: string,
  s: { claim: BotClaimThrown; turn?: TurnResult; clean: boolean; reason: ClaimSealReason; reconcile?: ClaimReconcile },
): Promise<boolean> {
  const store = new AgentStore(createWorkerPlatform(ctx).store);
  const runId = s.claim.runId;
  const failed = (what: string) => (e: unknown) => {
    ctx.log(what, botId, runId, errMessage(e));
    return false;
  };
  if (s.claim.outcomeUnknown) {
    ctx.log("bot claim kept unsealed: an action's outcome is unknown", botId, runId);
    if (!s.reconcile) return false;
    const kept = await store.noteRunClaimReconcile(botId, runId, s.reconcile).catch(failed("bot follow-up failure could not be kept with its claim"));
    if (!kept) ctx.log("bot follow-up left undone", botId, runId, JSON.stringify(s.reconcile));
    return kept;
  }
  const release = s.clean && !s.reconcile;
  const done = await (release
    ? store.releaseRunClaim(botId, runId)
    : store.sealRunClaim(botId, runId, s.reconcile ? "follow_up_failed" : s.reason, s.reconcile ? { reconcile: s.reconcile } : {})
  ).catch(failed("bot claim could not be settled after run"));
  if (!done) {
    ctx.log(release ? "bot claim was not released after run" : "bot claim was not sealed after run", botId, runId);
    if (s.reconcile) ctx.log("bot follow-up left undone", botId, runId, JSON.stringify(s.reconcile));
  }
  return done && !!s.reconcile;
}

/**
 * Hand a finished bot run on to the bots its rules name, one after the other, each one hop deeper. `evaluateBotHandoffs`
 * ends every chain (a hop limit, no self-handoff, one handoff per target). A handoff that cannot run, or whose run fails,
 * is kept as a dead letter instead of being lost; it never fails the run that handed off. A dead letter that cannot be
 * written is never dropped: the target's claim keeps it when its follow-up failed under that claim; otherwise it comes
 * back as `failure`, for the source's claim to keep (`AskProgress.handoffFailure`).
 */
async function runHandoffs(
  ctx: WorkerCtx,
  source: Conversation,
  r: TurnResult,
  depth: number,
  chain: string[],
  payload?: Record<string, unknown>,
  trust?: HandoffTrust,
): Promise<{ outcomes: HandoffOutcome[]; failure?: { error: unknown; repair?: FollowUpRepair } }> {
  const kv = createWorkerPlatform(ctx).store;
  const store = new AgentStore(kv);
  const out: HandoffOutcome[] = [];
  const unsaved: DeadLetterEntry[] = [];
  const errors: string[] = [];
  const payloadText = payload ? JSON.stringify(payload) : undefined;
  // Customs (labs): a run kept in a Room hands on only into that Room (the hallway is where the others go anyway).
  const sourceRoom = roomOfContext(r.run.context);
  const keptIn = sourceRoom && !isHallway(sourceRoom.id) ? sourceRoom : undefined;
  for (const handoff of evaluateBotHandoffs(source, r.run, r.text, depth, { handoffChain: chain, payloadText })) {
    const { rule } = handoff;
    // a handoff from someone else's work is theirs too: its words (the first bot's answer to them) quoted as theirs, held to Ask
    const prompt = trust ? quotedAsk(handoff.prompt, trust.caller) : handoff.prompt;
    const base = { botId: rule.targetBotId, ruleId: rule.id, ...(rule.targetBotTitle ? { botTitle: rule.targetBotTitle } : {}), from: source.id, depth: depth + 1 };
    const target = await store.getConversation(rule.targetBotId).catch(() => undefined);
    if (!target?.bot) {
      out.push({ ...base, error: "That bot does not exist." });
      continue;
    }
    const triggerSource = `handoff:${source.id}`;
    // The dead letter is written before the target's claim is settled, however its turn ended (`AskInternal.followUp`).
    // Its id is fixed first, so a failed write can be finished later exactly once (`FollowUpRepair`).
    const record = async (outcome: AskOutcome | undefined, failure: unknown) => {
      const run = outcome?.turn.run;
      const error = failure ? errMessage(failure) : run?.status === "error" ? run.error ?? "The bot run failed." : undefined;
      const dead: DeadLetterEntry | undefined = error
        ? { id: newId("dlq"), status: "pending", conversationId: target.id, botTitle: target.title, source: triggerSource, prompt: prompt.slice(0, 100_000), error: error.slice(0, 2000), errorClass: errorClassOf(failure, run), failedAt: Date.now(), attempts: 1, ...(run ? { lastRunId: run.id } : {}) }
        : undefined;
      let saved = true;
      try {
        if (dead) await ensureDeadLetter(kv, dead);
      } catch (e) {
        saved = false;
        throw withRepair(e, { deadLetters: [dead!] });
      } finally {
        out.push({ ...base, botTitle: target.title, ...(run ? { runId: run.id, status: run.status } : {}), ...(error ? { error: saved ? error : `${error} (its dead letter could not be saved)` } : {}), ...(dead && saved ? { deadLetterId: dead.id } : {}) });
        if (outcome) out.push(...outcome.handoffs);
      }
    };
    let recorded = false;
    try {
      await executeAsk(ctx, { prompt, conversationId: target.id, mustExist: true, triggerSource, handoffDepth: depth + 1, ...(trust ? { mode: "ask" } : {}) }, {
        handoffChain: chain,
        ...(trust ? { trust } : {}),
        // Customs (labs): the source's words go with the handoff, so it is kept in the source run's Room.
        ...(keptIn ? { room: keptIn } : {}),
        followUp: async (outcome, failure) => {
          recorded = true;
          await record(outcome, failure);
        },
        followUpInfo: { kind: "handoff", source: triggerSource },
      });
    } catch (e) {
      // Recorded by its follow-up, before the target's claim was settled. A follow-up that failed is kept with the
      // target's claim when it held one; otherwise the source keeps it.
      let lost: unknown;
      if (!recorded) await record(undefined, e).catch((err: unknown) => { lost = err; });
      else if (repairOf(e) && !reconcileHeld(e)) lost = e;
      if (lost !== undefined) {
        errors.push(errMessage(lost));
        unsaved.push(...(repairOf(lost)?.deadLetters ?? []));
      }
    }
  }
  if (!errors.length) return { outcomes: out };
  ctx.log("bot handoff dead letters not saved", source.id, errors.join(" · "));
  // More than one claim can carry are left for a person to settle by hand rather than kept in part.
  const repair = unsaved.length <= MAX_REPAIR_DEAD_LETTERS ? { deadLetters: unsaved } : undefined;
  return { outcomes: out, failure: { error: new Error(errors.join(" · ")), ...(repair ? { repair } : {}) } };
}

interface DelegateInput { isolation?: string; base?: string; task?: string; model?: string; maxSteps?: number; mode?: string; role?: string; thinking?: string; botId?: string; tokenBudget?: number }
interface DelegateResult { report: string; runId: string; status: RunStatus; steps: number; role?: string; error?: string }

const MAX_PARALLEL_DELEGATES = 4;

/**
 * One sub-task for a sub-agent with a clean context (`agent.delegate.v1`, `agent.delegate.parallel.v1`). Recorded under
 * the calling task when there is one (`ctx.task`); a caller with no task of its own (the CLI, another app) gets a run of
 * its own, listed with the other tasks, instead of a sub-run nobody can find.
 */
async function runDelegate(ctx: WorkerCtx, input: DelegateInput): Promise<DelegateResult> {
  if (input?.isolation !== undefined && input.isolation !== "shared" && input.isolation !== "worktree") throw invalid("isolation must be shared or worktree");
  const task = typeof input?.task === "string" ? input.task.trim() : "";
  if (!task) throw invalid("task is required");
  if (task.length > MAX_PROMPT) throw invalid("task is too long (100,000 characters at most)");
  if (input.role !== undefined && (typeof input.role !== "string" || input.role.length > 100)) throw invalid("role must be at most 100 characters");
  if (input.thinking !== undefined && !THINKING_LEVELS.includes(input.thinking as Thinking)) throw invalid("thinking must be off, on or hard");
  if (input.tokenBudget !== undefined) {
    const checked = checkBotBound("tokenBudget", input.tokenBudget);
    if (!checked.ok) throw invalid(checked.error);
  }
  const cfg = readSettings(ctx.settings);
  const platform = createWorkerPlatform(ctx);
  let bot: Conversation | undefined;
  if (input.botId !== undefined) {
    const id = trimmed(input.botId, 200);
    bot = id ? await new AgentStore(platform.store).getConversation(id) : undefined;
    if (!bot || !botInScope(bot, ctx.context ?? {})) throw notFound("That bot does not exist.", { conversation: input.botId });
  }
  const roleName = trimmed(input.role, 100);
  const roleSpec: RoleSpec | undefined = roleName
    ? resolveRole(roleName) ?? { id: roleName, label: roleName, description: `Custom role: ${roleName}`, instructions: "" }
    : bot ? roleFromBot(bot) : undefined;
  const model = typeof input.model === "string" && input.model ? input.model : bot?.botModel || roleSpec?.model || cfg.model || undefined;
  const { provider, model: modelId } = parseModelKey(model);
  const used = await ctx.cap("model", "models", {}).then((m) => modelFor(asModels(m), provider, modelId)).catch(() => undefined), contextWindow = used?.contextWindow;
  // The bot's own mode caps the caller's (a bot without one reads only, as its own turns do); a role can only make it stricter.
  const mode = stricterMode(effectiveMode(cfg.mode, input.mode, bot), roleSpec?.mode);
  const parentRun = typeof ctx.task === "string" && ctx.task ? ctx.task : "";
  const stepCap = Math.min(MAX_DELEGATE_STEPS, roleSpec?.maxSteps ?? MAX_DELEGATE_STEPS, bot?.botMaxSteps ?? MAX_DELEGATE_STEPS);
  const requestedBudget = typeof input.tokenBudget === "number" && Number.isFinite(input.tokenBudget) ? input.tokenBudget : undefined;
  const botBudget = typeof bot?.botTokenBudget === "number" && bot.botTokenBudget > 0 ? bot.botTokenBudget : undefined;
  const tokenBudget = botBudget === undefined ? requestedBudget ?? cfg.tokenBudget : requestedBudget && requestedBudget > 0 ? Math.min(botBudget, requestedBudget) : botBudget;
  const isolated = await isolatedChildPlatform(platform, { isolation: input.isolation === "worktree" ? "worktree" : "shared", base: input.base });
  const control = new ChildControl(platform.store, undefined, undefined, parentRun || undefined);
  let retained = "";
  const r = await runTurn(isolated.platform, {
    signal: control.signal,
    onRun: (run) => control.bind(run.id),
    text: task,
    options: {
      ...(await personZone(platform.store)),
      control,
      childDepth: parentRun ? 1 : 0,
      childRootRunId: parentRun || undefined,
      ...(isolated.worktree ? { worktree: isolated.worktree } : {}),
      mode,
      provider,
      model: modelId,
      research: roleSpec?.research ?? false,
      labsStain: cfg.labsStain,
      ...wakeOptions(ctx, cfg),
      ...boardOptions(cfg, { model: used?.id }),
      fanoutConcurrency: cfg.fanoutConcurrency,
      maxSteps: clampInt(input.maxSteps, 1, stepCap, Math.min(25, stepCap)),
      thinking: (input.thinking as Thinking | undefined) ?? roleSpec?.thinking ?? cfg.thinking,
      contextWindow,
      tokenBudget,
      costBudgetUsd: cfg.costBudgetUsd, modelPrices: cfg.modelPrices, ...easyOptions(cfg),
      memory: false,
      rememberTasks: false,
      autoCompact: cfg.autoCompact,
      context: { workspace: ctx.context?.workspace, project: ctx.context?.project, ...(await backgroundRoomFields(platform.store)) },
      origin: "worker",
      ...(parentRun ? { parent: { runId: parentRun, stepId: "", guard: new RunGuard(mode) } } : {}),
      ...(roleSpec ? { roleSpec } : {}),
      ...(bot?.botAllowedActions?.length ? { allowedActions: [...bot.botAllowedActions] } : {}),
    },
  }).finally(async () => { control.dispose(); retained = await isolated.finish(); });
  return { report: withNotice(r.run, r.text) + retained, runId: r.run.id, status: r.run.status, steps: workSteps(r.run), ...(roleSpec ? { role: roleSpec.id } : {}), ...(r.run.status === "error" ? { error: r.run.error ?? "The sub-agent failed." } : {}) };
}

/** Write a steer into a run's `ctl:` record without dropping a pause or steer still waiting there. */
async function writeSteer(kv: KvStore, runId: string, steer: { id: string; text: string; at: number; file?: { name: string; text: string }; picture?: string }): Promise<void> {
  await updateKv<RemoteCommand>(kv, K.ctl(runId), (cur) => {
    const next = withRemoteSteer(cur, steer);
    return next === cur ? undefined : next;
  });
}

/** `agent.bot.state.v1` input: the legacy fields and the structured ops. */
interface BotStateInput {
  conversationId?: string;
  botId?: string;
  clear?: boolean;
  value?: string;
  op?: (typeof BOT_STATE_OPS)[number];
  key?: string;
  keys?: string[];
  prefix?: string;
  entryValue?: unknown;
  kind?: BotMemoryEntry["kind"];
  ttlMs?: number;
  set?: string;
  ids?: string[];
  dryRun?: boolean;
}

const BOT_STATE_OPS = ["get", "set", "patch", "delete", "list", "clear", "seen"] as const;
const MEMORY_KINDS: readonly NonNullable<BotMemoryEntry["kind"]>[] = ["cursor", "seen", "summary", "note"];
const MAX_MEMORY_VALUE_BYTES = 16 * 1024;
const MAX_MEMORY_TTL_MS = 365 * 24 * 60 * 60_000;
/** The legacy `bot-state:<id>` object the loop reads into a bot's prompt: at most 4 KB. */
const MAX_LEGACY_STATE_BYTES = 4096;

const jsonSize = (v: unknown): number => {
  try {
    return new TextEncoder().encode(JSON.stringify(v) ?? "").byteLength;
  } catch {
    return Infinity;
  }
};

function previewValue(v: unknown): string {
  const text = typeof v === "string" ? v : JSON.stringify(v) ?? "";
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

/**
 * Keep `bot-state:<id>` the plain object older readers expect (the loop puts it in the bot's prompt) after a structured
 * write: the keys without seen-sets, when they fit in 4 KB. Larger memory stays in `bot-mem:<id>` only.
 */
async function syncLegacyBotState(kv: KvStore, conversationId: string, doc: BotMemoryDoc): Promise<void> {
  const flat = Object.fromEntries(Object.entries(doc.keys).map(([k, e]) => [k, e.value]));
  if (!Object.keys(flat).length) {
    if (!(await kv.get(botMemoryKey(conversationId)))) return;
    if (kv.delete) await kv.delete(botStateKey(conversationId));
    else await kv.set(botStateKey(conversationId), undefined);
    return;
  }
  if (jsonSize(flat) <= MAX_LEGACY_STATE_BYTES) await kv.set(botStateKey(conversationId), flat);
}

/**
 * Fire one of a bot's triggers (or a webhook / event aimed at it). In order: a repeated idempotency key returns the
 * first result; the trigger is selected and its filter checked; an open circuit stops it; the key is claimed; then the
 * runs-per-hour limit (`limitPolicy: "wait"` keeps the firing as a dead letter to retry; a dropped firing gives its key
 * back); then the bot runs. A failed run is kept as a dead letter so the event is never lost. A dry run writes nothing,
 * uses no idempotency key and counts toward no limit. `replayOf` tags a replay of an earlier run.
 *
 * One gate for every fire (core/work.ts): the bot's own schedule (Mini's host firing it as the Agent, `scheduledFor` its
 * window) follows the `schedule` row; anyone else's firing, an app's or an agent's, the `app` row or that app's own rule. What
 * the rules say waits goes to the queue on this device for the owner's Start (core/schedule-queue.ts), once per firing; what
 * they never take is recorded and not run. `started` is the owner's Start of such a waiting firing: it runs as that firing,
 * its caller's words still quoted as theirs and its results rule applied, the gate decided again under the rules of now.
 */
async function fireBotTrigger(input: BotTriggerInput, ctx: WorkerCtx, o: { replayOf?: string; started?: ScheduledRun } = {}): Promise<BotTriggerOutput & { handoffs?: HandoffOutcome[]; retryAfterMs?: number; healthWarning?: string }> {
  const usedBotIdAlias = Boolean(input?.botId && !input?.conversationId);
  const withAliases = <T extends BotTriggerOutput>(o: T): T =>
    usedBotIdAlias
      ? {
          ...o,
          triggered: o.fired,
          ...(o.duplicate ? { deduplicated: true } : {}),
          ...(!o.fired && o.reason ? { skippedReason: o.reason } : {}),
        }
      : o;
  const conversationId = trimmed(input?.conversationId ?? input?.botId, 200);
  if (!conversationId) throw invalid("conversationId is required");
  if (input.triggerId !== undefined && (typeof input.triggerId !== "string" || !input.triggerId || input.triggerId.length > BOT_LIMITS.id)) throw invalid(`triggerId must be a trigger id of at most ${BOT_LIMITS.id} characters`);
  if (input.kind !== undefined && !isBotTriggerKind(input.kind)) throw invalid("kind must be schedule, event, webhook, heartbeat or mention");
  if (input.event !== undefined && (typeof input.event !== "string" || input.event.length > 120)) throw invalid("event must be text of at most 120 characters");
  const rawKey = input.idempotencyKey ?? input.dedupeKey;
  if (rawKey !== undefined && (typeof rawKey !== "string" || !rawKey.trim() || rawKey.length > MAX_IDEMPOTENCY_KEY)) throw invalid(`idempotencyKey must be text of 1 to ${MAX_IDEMPOTENCY_KEY} characters`);
  if (input.prompt !== undefined && (typeof input.prompt !== "string" || input.prompt.length > MAX_PROMPT)) throw invalid("prompt is too long (100,000 characters at most)");
  const payload = parseTriggerPayload(input.payload);
  if (!payload.ok) throw invalid(payload.error);
  const dryRun = input.dryRun === true;
  const platform = createWorkerPlatform(ctx);
  const kv = platform.store;
  const store = new AgentStore(kv);
  const conv = await store.getConversation(conversationId);
  const actor = ctx.actor as { kind?: string; appId?: string } | undefined;
  // Mini's host firing one of the bot's schedules, as the Agent (it registered it), at the window it was due for
  const scheduledFor = typeof input.scheduledFor === "number" && Number.isFinite(input.scheduledFor) ? Math.floor(input.scheduledFor) : undefined;
  const hostFire = !dryRun && !o.started && actor?.kind === "app" && actor.appId === AGENT_APP_ID && scheduledFor !== undefined && !!input.triggerId && input.prompt === undefined;
  if (!conv?.bot) {
    // a bot that is gone takes its host schedule with it (Bot Studio removes it too; this is for one deleted elsewhere)
    if (hostFire) {
      await ctx.cap("schedule", "remove", { id: botScheduleId(conversationId, input.triggerId!) }).catch(() => undefined);
      return withAliases({ fired: false, conversationId, reason: "not_found" });
    }
    throw notFound("That bot does not exist.", { conversation: conversationId });
  }
  // put away by its person: the host may still hold an entry that was on (its schedules are registered again when it is back)
  if (hostFire && conv.archived) return withAliases({ fired: false, conversationId, triggerId: input.triggerId, reason: "disabled" });
  // Labs (Wake me later): one of the wake-ups the bot set itself (core/bot-wakes.ts). It fires as one of the bot's own
  // schedules, through the same gate; the host fires it once, in its own window, and its entry goes when it fires.
  let wake: BotWake | undefined;
  if (isWakeTriggerId(input.triggerId)) {
    const wakeId = input.triggerId;
    wake = (await readBotWakes(kv, conversationId, Date.now())).find((w) => w.id === wakeId);
    const dropHostEntry = () => ctx.cap("schedule", "remove", { id: botScheduleId(conversationId, wakeId) }).catch(() => undefined);
    if (!wake || !readSettings(ctx.settings).labsWakeLater) {
      if (hostFire) await dropHostEntry();
      return withAliases({ fired: false, conversationId, triggerId: wakeId, reason: wake ? "disabled" : "not_found" });
    }
    if (hostFire) {
      // a window that is not its own (a pinned cron comes round a year on) or one it already had: nothing runs
      if (wake.firedAt !== undefined || scheduledFor === undefined || !wakeWindowFits(wake, scheduledFor)) {
        await dropHostEntry();
        if (wake.firedAt === undefined) await removeBotWake(kv, conversationId, wakeId, Date.now()).catch(() => undefined);
        return withAliases({ fired: false, conversationId, triggerId: wakeId, reason: "not_found" });
      }
      // Cancellation or another delivery can win after the initial read. Only the atomic claim may start work.
      const claimed = await markWakeFired(kv, conversationId, wakeId, Date.now());
      await dropHostEntry();
      if (!claimed) return withAliases({ fired: false, conversationId, triggerId: wakeId, reason: "not_found" });
    }
  }
  const firingConv = wake ? withWakeTrigger(conv, wake) : conv;
  const base: BotTriggerOutput = { fired: false, conversationId, ...(dryRun ? { dryRun: true } : {}) };
  const now = Date.now();
  const duplicate = (first?: BotTriggerOutput): BotTriggerOutput => withAliases({ ...base, ...first, fired: false, reason: "duplicate", duplicate: true, conversationId });
  // Who asked, as the host verified it (never the input): the person; the Agent itself firing one of the bot's schedules as
  // configured (Mini's host scheduler; no words of its own); or anyone else, an app (its row, or its own rule) or an agent.
  // The owner's Start of a waiting firing is that firing's, as it was queued.
  // the person, or the Agent itself replaying one of the bot's past runs (Bot Studio's Replay, the owner's own view)
  const byOwner = !o.started && (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === AGENT_APP_ID && !!o.replayOf));
  const configured = (firingConv.botTriggers ?? []).find((t) => t.id === input.triggerId);
  // the Agent itself (the host's scheduler, its view) firing one of the bot's schedules as configured
  const scheduleFire = !o.started && actor?.kind === "app" && actor.appId === AGENT_APP_ID && configured?.kind === "schedule" && input.prompt === undefined;
  // the Agent itself waking a Stream companion's own `stream.entry` trigger as configured (core/stream/wake.ts): like its own
  // schedule, the owner's `schedule` row decides, the entry rides along as untrusted payload, and the bot keeps its own mode
  const streamFire = !o.started && actor?.kind === "app" && actor.appId === AGENT_APP_ID && configured?.kind === "event" && configured.eventTopic?.trim() === STREAM_TOPIC && input.prompt === undefined;
  // a schedule an app or an agent made is theirs when it fires: their rule, their words quoted, never the `schedule` row
  const madeBy = scheduleFire || streamFire ? configured?.createdBy : undefined;
  const ownSchedule = o.started ? (o.started.source ?? "schedule") === "schedule" : (scheduleFire || streamFire) && !madeBy;
  const caller = o.started ? o.started.caller : byOwner || ownSchedule ? undefined : madeBy ?? (actor?.kind === "app" && actor.appId ? `app:${actor.appId}` : actor?.kind ?? "unknown");
  const callerApp = o.started ? o.started.app : madeBy ? (madeBy.startsWith("app:") ? madeBy.slice(4) : undefined) : actor?.kind === "app" && actor.appId ? actor.appId : undefined;
  // A caller's idempotency key is its own (`<caller>/<key>`): another app that happens to use the same key neither has its
  // event taken for a repeat nor gets the first one's answer.
  const key = !dryRun && rawKey?.trim() ? (caller ? `${caller}/${rawKey.trim()}` : rawKey.trim()) : undefined;
  if (key) {
    const seen = await checkTriggerIdempotency(kv, conversationId, key, now);
    if (seen.duplicate) return duplicate(seen.result);
  }
  const selected = selectTrigger(firingConv, input, caller ? { quoteFrom: caller } : {});
  if (!selected.ok) {
    // a schedule whose trigger is gone: its host entry goes too (a disabled one is kept, off)
    if (hostFire && selected.reason === "not_found") await ctx.cap("schedule", "remove", { id: botScheduleId(conversationId, input.triggerId!) }).catch(() => undefined);
    return withAliases({ ...base, reason: selected.reason, ...(input.triggerId ? { triggerId: input.triggerId } : {}) });
  }
  const trigger = selected.trigger;
  const tagged: BotTriggerOutput = { ...base, ...(trigger ? { triggerId: trigger.id } : {}) };
  const window = hostFire && trigger ? { id: scheduledRunId(trigger.id, scheduledFor), botId: conversationId, source: "schedule" as const, scheduledAt: scheduledFor, mark: scheduleMarkKey(conversationId, trigger.id) } : undefined;
  const admission = o.started ?? window;
  const scheduled = admission && scheduledAdmission(kv, admission);
  if (window) {
    const delivery = await scheduled?.deliveryState(conv);
    if (delivery === "duplicate") return duplicate();
    if (delivery === "queued") {
      return withAliases({ ...tagged, reason: "queued", queued: true, queuedId: window.id });
    }
  }
  // "Every 2 weeks" or "the first Monday of the month": the host fires on each day that could be one, and the others end here.
  if (window && scheduleFire && trigger) {
    const offset = await personOffsetMinutes(kv);
    if (!scheduleDayFits(trigger.scheduleHint ?? trigger.label, window.scheduledAt, trigger.timeZone ? zoneOffsetMinutes(trigger.timeZone, window.scheduledAt, offset) : offset)) {
      await markWindow(kv, window.mark, window.scheduledAt);
      return withAliases({ ...tagged, reason: "not_due" });
    }
    // and a time that comes twice in the night the clocks go back has one run
    const { timeZone } = trigger, here = !timeZone && botClocksOf(await kv.get<unknown>(BOT_CLOCKS_KEY))?.here;
    const first = sameTimeBefore(trigger.scheduleHint ?? trigger.label, window.scheduledAt, (t) => timeZone ? zoneOffsetMinutes(timeZone, t, offset) : here ? -new Date(t).getTimezoneOffset() : offset);
    if (first !== undefined && await windowMarked(kv, window.mark, first)) {
      await markWindow(kv, window.mark, window.scheduledAt);
      return duplicate();
    }
  }
  const eventTag = typeof input.event === "string" ? input.event.trim() : "";
  const source = o.replayOf ? `replay:${o.replayOf}` : trigger ? `trigger:${trigger.id}` : eventTag ? `event:${eventTag}` : input.kind ?? "trigger";
  if (!dryRun && conv.botHealth?.circuitOpen) return withAliases({ ...tagged, reason: "circuit_open" });
  // the owner's rules: the schedule row for the owner and their own scheduler, the app's row (or its own rule) for anyone else
  const ruled = workGate(caller ? { kind: "app", ...(callerApp && caller.startsWith("app:") ? { app: callerApp } : {}) } : { kind: "trigger" }, `bot:me/${conversationId}` as BotAddress, resolveRules(conv));
  const label = trigger?.label ?? (eventTag || (caller ? `Fired by ${caller}` : "Trigger"));
  // anyone else's dry run is refused too: it would hand back what a run the rules never take says
  if (ruled.start === "never" && (!dryRun || caller)) {
    // recorded, never run: the Work page says it did not run and why (a schedule's once per window)
    if (!o.started && !dryRun) {
      const at = scheduledFor ?? now;
      const id = scheduleFire && trigger ? `${trigger.id}@${at}` : key ?? `${caller ?? "unknown"}/${newId("fire")}`;
      await recordDeclinedRun(kv, { id, botId: conversationId, source: scheduleFire ? "schedule" : "app", triggerId: trigger?.id ?? "", label, scheduledAt: at, ...(callerApp && caller?.startsWith("app:") ? { app: callerApp } : {}) }, now).catch(() => undefined);
    }
    return withAliases({ ...tagged, reason: "not_accepted" });
  }
  // A check the owner set on this schedule in Bot Studio (core/bot-precheck.ts): Mini's host delivering a window runs it
  // first. Anything but exit 0 ends the firing here, before the owner's queue, the idempotency claim, a run-limit token or a
  // model call. The window is settled, so the host delivering it again is a duplicate.
  if (window && scheduleFire && trigger) {
    const check = (await readPrechecks(kv, conversationId))[trigger.id];
    if (check) {
      // the worker platform always has a deadline (with its old-host fallback, platform/worker.ts); with none there is no time
      const r = await runPrecheck(platform.runHookCommand, check, { budgetMs: (platform.deadlineAt ?? 0) - Date.now() - PRECHECK_RESERVE_MS, rules: conv.permissionRules });
      await recordPrecheck(kv, conversationId, trigger.id, check, r, window.scheduledAt, Date.now(), (conv.botTriggers ?? []).map((t) => t.id))
        .catch((e) => ctx.log("could not record the schedule's check", conversationId, errMessage(e)));
      if (r.outcome !== "run") {
        // the command's own output stays in the bot's storage (Bot Studio shows it); it is not copied to the host log
        if (r.outcome === "failed") ctx.log("a schedule's check failed; the bot did not run", conversationId, trigger.id, r.timedOut ? "timed out" : `exit ${r.code ?? "none"}`);
        await markWindow(kv, window.mark, window.scheduledAt);
        return withAliases({ ...tagged, reason: r.outcome === "nothing" ? "precheck_nothing" : "precheck_failed" });
      }
    }
  }
  // what the rules say waits for the owner: kept on this device for their Start (the Work page), once per firing (a
  // schedule's trigger and due time, an app's idempotency key), never on the portal
  // a companion's wake that the rules hold for the owner is not queued: the next entry wakes it again (falls to waits_for_owner)
  if (!dryRun && !o.started && !byOwner && !streamFire && ruled.start === "owner") {
    if (scheduleFire && configured) {
      const scheduledAt = scheduledFor ?? now;
      await queueScheduledRun(kv, { botId: conversationId, source: "schedule", triggerId: configured.id, label: configured.label, scheduledAt, results: ruled.results, ...(caller ? { caller } : {}), ...(callerApp ? { app: callerApp } : {}) }, now);
      if (window) await markWindow(kv, window.mark, scheduledAt);
      return withAliases({ ...tagged, reason: "queued", queued: true, queuedId: scheduledRunId(configured.id, scheduledAt) });
    }
    // its id names its caller (`<caller>/<key or fire id>`), so no other caller's firing is ever taken for it
    const id = key ?? `${caller ?? "unknown"}/${newId("fire")}`;
    const queuedOut = withAliases({ ...tagged, reason: "waits_for_owner", queued: true, queuedId: id });
    const keep = () => queueScheduledRun(kv, { id, botId: conversationId, source: "app", triggerId: trigger?.id ?? "", label, scheduledAt: now, results: ruled.results, ...(caller ? { caller } : {}), ...(callerApp && caller?.startsWith("app:") ? { app: callerApp } : {}) }, now, {
      ...(trigger ? { triggerId: trigger.id } : {}), ...(eventTag ? { event: eventTag } : {}), ...(input.kind ? { kind: input.kind } : {}),
      ...(input.payload !== undefined ? { payload: input.payload } : {}), ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
    });
    if (!key) {
      await keep();
      return queuedOut;
    }
    // The key is claimed as any firing's is, and settled at once with this answer (nothing runs here): a repeat of it, also
    // after the owner's Start or Dismiss, is this firing's duplicate, and no pending key is left behind.
    const fireId = newId("fire");
    const claim = await claimTriggerIdempotency(kv, conversationId, key, now, { fireId, source, ...(trigger ? { triggerId: trigger.id } : {}) });
    if (claim.full) return withAliases({ ...tagged, reason: "idempotency_full" });
    if (!claim.claimed) return duplicate(claim.result);
    try {
      await keep();
    } catch (e) {
      await releaseTriggerIdempotency(kv, conversationId, key, now, fireId).catch(() => undefined);
      throw e;
    }
    await recordTriggerIdempotency(kv, conversationId, key, Date.now(), queuedOut, { firstAt: now, fireId });
    return queuedOut;
  }
  // anyone else's dry run that would wait for the owner runs nothing either
  if ((!dryRun || caller) && !startsNow(ruled, byOwner || !!o.started)) return withAliases({ ...tagged, reason: "waits_for_owner" });
  // what the run answers goes back to the caller only where the rules let results go: else the owner reads it in the Agent
  const withhold = !!caller && ruled.results !== "free";
  // This firing's id: it names the firing on the trigger's count, on its idempotency key and on the run's claim.
  const fireId = newId("fire");
  // The key is claimed before a run-limit token is spent: a duplicate never uses up the bot's runs per hour. The claim
  // records which firing took it; the run is fenced to it under the bot's claim before the turn (`admitTriggerIdempotency`).
  if (key) {
    const claim = await claimTriggerIdempotency(kv, conversationId, key, now, { fireId, source, ...(trigger ? { triggerId: trigger.id } : {}) });
    // Too many of the bot's keyed firings are still unsettled: refused, not run and not held, so the caller retries it
    // later. No unsettled key is dropped to make room (that would let its event run twice).
    if (claim.full) return withAliases({ ...tagged, reason: "idempotency_full" });
    if (!claim.claimed) return duplicate(claim.result);
  }
  if (!dryRun) {
    const rate = await checkBotRateLimit(kv, conv, now, { consume: true });
    if (!rate.allowed) {
      const limited: BotTriggerOutput = { ...tagged, reason: "rate_limited", ...(rate.retryAfterMs ? { retryAfterMs: rate.retryAfterMs } : {}) };
      if ((trigger?.limitPolicy ?? "skip") !== "wait") {
        // Dropped, not run: the key goes back so the caller can retry it later.
        if (key) await releaseTriggerIdempotency(kv, conversationId, key, now, fireId).catch(() => undefined);
        return withAliases(limited);
      }
      const heldEntry: DeadLetterEntry = {
        id: scheduled?.deadLetterId ?? newId("dlq"), status: "pending", conversationId, botTitle: conv.title, ...(trigger ? { triggerId: trigger.id } : {}), source, prompt: selected.renderedPrompt.slice(0, 100_000),
        error: `Held: the bot is over its limit of ${conv.botMaxRunsPerHour} runs per hour. Retry it later.`, errorClass: "rate_limit", failedAt: now, attempts: 0,
      };
      const heldOut = withAliases({ ...limited, deadLetterId: heldEntry.id });
      const unconfirmed = (e: unknown, step: "hold" | "settle") =>
        Object.assign(new Error(step === "hold"
          ? `This firing was rate limited and could not be confirmed kept as dead letter ${heldEntry.id}: ${errMessage(e)} Its idempotency key stays pending; recover it in the bot's settings.`
          : `This firing was held as dead letter ${heldEntry.id}, but its idempotency key could not be settled: ${errMessage(e)} Recovering the key settles it to that dead letter.`), {
          code: step === "hold" ? "hold_unconfirmed" : "hold_unsettled",
          detail: { reason: step === "hold" ? "hold_unconfirmed" : "hold_unsettled", conversation: conversationId, deadLetterId: heldEntry.id, ...(key ? { idempotencyKey: key } : {}) },
        });
      if (key) {
        // Fenced first: the key must still be this firing's, unrevoked, before anything is held. A key a recovery revoked
        // meanwhile (a repeat may hold or run the event now) holds nothing.
        try {
          await queueTriggerIdempotency(kv, conversationId, key, fireId, heldEntry.id, now);
        } catch (e) {
          if (errCode(e) === "admission_revoked") return withAliases({ ...tagged, reason: "admission_revoked" });
          throw e;
        }
      }
      // Written under its fixed id: a repeat of this write never holds the event twice. A write that fails leaves the key
      // pending with `heldAs`, for its recovery to settle once the dead letter is there, or to ask a person.
      try {
        // The bot was deleted before this hold landed (one swap decides both, `fenceDeletedBotDeadLetters`): nothing is
        // held. Its key went with the bot, or is dropped here if this firing queued it after the deletion removed it.
        const hold = async () => {
          if (o.started && scheduled) {
            const current = await store.getConversation(conversationId);
            if (!current?.bot) return "bot_deleted";
            await scheduled.checkAdmission(current);
          }
          const kept = await ensureDeadLetter(kv, heldEntry, { fenceIfFull: !!key, now });
          if (kept === "kept") await scheduled?.onAdmitted().catch((e) => ctx.log("could not settle scheduled hold", conversationId, errMessage(e)));
          return kept;
        };
        if ((o.started ? await store.withBotRecordClaim(conversationId, hold) : await hold()) === "bot_deleted") {
          if (key) await kv.delete?.(K.botIdem(conversationId))?.catch(() => undefined);
          return withAliases({ ...tagged, reason: "bot_deleted" });
        }
      } catch (e) {
        if (errCode(e) === "window_duplicate") return duplicate();
        if (errCode(e) === "queue_gone") return withAliases({ ...tagged, reason: "gone" });
        if (o.started && errCode(e) === "conflict") throw e;
        // A person decided this key while the write was delayed, fencing the dead letter: nothing is held, and the key is
        // no longer this firing's to settle (a repeat may own it now).
        if (errCode(e) === "admission_revoked") return withAliases({ ...tagged, reason: "admission_revoked" });
        // No safe room: refused before the key is settled. Its id was fenced in the same swap, so it can never land
        // later, and the key goes back for the caller to retry once room is made. Reported retryable only once the key is
        // confirmed given back: a key still pending would answer the retry as a duplicate of a firing that never ran.
        if (errCode(e) === "dead_letters_full") {
          if (key) {
            let releaseError: unknown;
            const released = await releaseTriggerIdempotency(kv, conversationId, key, now, fireId, { heldAs: heldEntry.id }).catch((err) => { releaseError = err; return false; });
            if (!released) {
              throw Object.assign(new Error(`This firing was rate limited and the dead letters are full, so nothing was held or run (dead letter ${heldEntry.id} is fenced and can never land), but its idempotency key could not be given back${releaseError ? `: ${errMessage(releaseError)}` : " (a recovery or another firing holds it now)"}. Do not retry until the key is recovered in the bot's settings (recover_key).`), {
                code: "hold_release_unconfirmed",
                detail: { reason: "hold_release_unconfirmed", conversation: conversationId, deadLetterId: heldEntry.id, idempotencyKey: key, fenced: true, retryable: false, recoveryRequired: true },
              });
            }
          }
          return withAliases({ ...limited, reason: "dead_letters_full" });
        }
        throw unconfirmed(e, "hold");
      }
      // Held as a dead letter: a repeat of the key gets this answer instead of holding the event twice. Only while the key
      // is still this firing's, pending with this dead letter (a recovery may have settled it to the same answer since).
      if (key) await recordTriggerIdempotency(kv, conversationId, key, Date.now(), heldOut, { fireId, heldAs: heldEntry.id }).catch((e) => { throw unconfirmed(e, "settle"); });
      return heldOut;
    }
  }
  // One firing, counted once on the trigger however often its count is retried or recovered.
  const firing: ClaimTriggerAccount | undefined = trigger && !dryRun ? { id: trigger.id, fireId, firedAt: now } : undefined;
  let ownsQueuedAdmission = false;
  // Everything written about this firing (its count, dead letter, ledger, idempotency record) is written by `finish`,
  // before the run's claim is settled, however the turn ended (`AskInternal.followUp`). A `finish` that fails seals the
  // claim with what it left undone, so no new run starts (and repeats the run's effects) before a person checks it.
  const finish = async (outcome: AskOutcome | undefined, failure: unknown) => {
    // Recovery owns this admission. A dead letter would offer a second way to run the saved prompt.
    if (failure instanceof InitialAdmissionError) return;
    const run = outcome?.turn.run;
    const status: RunStatus = run?.status ?? "error";
    // A revoked key, duplicate window or dismissed queue row has no result for this attempt to record.
    if (errCode(failure) === "admission_revoked") return withAliases({ ...tagged, reason: "admission_revoked" });
    if (errCode(failure) === "window_duplicate") return duplicate();
    if (errCode(failure) === "queue_gone") return withAliases({ ...tagged, reason: "gone" });
    const keptClaim = keptClaimOf(failure);
    // A Start can see the winning attempt's run under the same ID. Check this attempt's admission before reading it.
    if (o.started && !run && failure && (!ownsQueuedAdmission || !keptClaim || !await scheduled?.hasRun())) throw failure;
    const held = errCode(failure) === "conflict" ? await kv.get<BotClaim>(K.lock(conversationId)).catch(() => undefined) : undefined;
    // Refused because the run holding the bot is this same event (its claim names the key), or that run's recovery has
    // since settled the key: a duplicate. Nothing is counted or kept as a dead letter (a retry of one would repeat the
    // held run's actions), and the key is left for the held run's own record or recovery to settle.
    if (key && !run && errCode(failure) === "conflict") {
      const settled = (await getTriggerIdempotency(kv, conversationId, key, Date.now()).catch(() => undefined))?.result;
      if (settled || claimIdempotencyKeys(held).has(key)) return duplicate(settled);
    }
    // A firing that never reached a run (refused before its claim) is counted here, under a free claim only. A run that
    // returned counted it with its health; a turn that threw still holds its claim, which names the firing
    // (`BotClaim.trigger`) for the claim's recovery to count with how the run really ended.
    if (firing && !run && !keptClaim) {
      await updateBotRecord(store, conversationId, (c) => (noteTriggerFired(c, firing.id, firing.fireId, status, firing.firedAt) ? undefined : false)).catch(() => undefined);
    }
    // What this firing writes is decided first, with the dead letter's id fixed, so a write that fails can be finished
    // later exactly as meant, once (`FollowUpRepair`), by the claim's recovery.
    let dead: DeadLetterEntry | undefined;
    if (!dryRun && (failure || status === "error")) {
      let error = failure ? errMessage(failure) : run?.error ?? "The bot run failed.";
      if (held?.sealed) error = `${error} Its last run left the bot held for a check in the bot's settings before it runs again.`;
      else if (isBotLockExpired(held, Date.now())) error = `${error} An earlier run has held this bot for a long time without recording that it finished; check it in the bot's settings.`;
      dead = {
        id: scheduled?.deadLetterId ?? newId("dlq"), status: "pending", conversationId, botTitle: conv.title, ...(trigger ? { triggerId: trigger.id } : {}), source, prompt: selected.renderedPrompt.slice(0, 100_000),
        error: error.slice(0, 2000), errorClass: errorClassOf(failure, run), failedAt: Date.now(), attempts: 1, ...(run ? { lastRunId: run.id } : {}),
      };
    }
    // held results: the caller learns the run happened, not what it said (the owner reads it in the Agent)
    const text = withhold || !outcome ? undefined : withNotice(outcome.turn.run, outcome.turn.text);
    const out = withAliases({
      ...tagged,
      fired: !!run,
      ...(run ? { runId: run.id, status: run.status } : {}),
      ...(text ? { text } : {}),
      ...(withhold && run ? { resultsHeld: true } : {}),
      ...(failure || status === "error" ? { reason: "error" } : {}),
      ...(dead ? { deadLetterId: dead.id } : {}),
      ...(outcome?.handoffs.length ? { handoffs: outcome.handoffs } : {}),
      ...(outcome?.healthWarning ? { healthWarning: outcome.healthWarning } : {}),
    });
    // The ledger keeps a short answer only: a hundred long ones would not fit one storage value.
    const { handoffs: _h, ...first } = out;
    const idempotency = key ? { key, at: now, fireId, result: { ...first, ...(text ? { text: text.slice(0, 2000) } : {}) } } : undefined;
    try {
      if (dead) {
        const kept = await ensureDeadLetter(kv, dead);
        if (window && kept === "kept") await markWindow(kv, window.mark, window.scheduledAt).catch((e) => ctx.log("could not settle scheduled hold", conversationId, errMessage(e)));
        if (outcome?.ledger) await appendBotRunLedger(kv, { ...outcome.ledger, deadLetterId: dead.id }).catch(() => undefined);
      }
      if (idempotency) await recordTriggerIdempotency(kv, conversationId, idempotency.key, Date.now(), idempotency.result, { firstAt: idempotency.at, fireId });
    } catch (e) {
      throw withRepair(e, { ...(dead ? { deadLetters: [dead] } : {}), ...(idempotency ? { idempotency } : {}) });
    }
    return out;
  };
  let out: Awaited<ReturnType<typeof finish>> | undefined;
  let followed = false;
  try {
    await executeAsk(
      ctx,
      // someone else's work runs held to Ask, whatever the bot's mode
      { prompt: selected.renderedPrompt, conversationId, mustExist: true, triggerSource: source, ...(caller ? { mode: "ask" } : {}), ...(dryRun ? { dryRun: true } : {}) },
      {
        ...(payload.value ? { payload: payload.value } : {}),
        // someone else's work: the bots it hands off to run as that work too
        ...(caller ? { trust: { caller, results: ruled.results } } : {}),
        ...((trigger?.kind ?? input.kind) === "schedule" ? { cause: { kind: "schedule" as const, ref: trigger?.id, text: trigger?.label } } : {}),
        ...(trigger ? { triggerId: trigger.id } : {}),
        // Written with the run's claim before the turn, and counted in the same write as the run's health.
        ...(firing ? { trigger: firing } : {}),
        scheduled: o.started && scheduled ? {
          ...scheduled,
          checkAdmission: async (current) => {
            await scheduled.checkAdmission(current);
            ownsQueuedAdmission = true;
          },
        } : scheduled,
        followUp: async (outcome, failure) => {
          followed = true;
          out = await finish(outcome, failure);
        },
        followUpInfo: { kind: "trigger", source, ...(trigger ? { triggerId: trigger.id } : {}), ...(firing ? { fireId: firing.fireId } : {}), ...(key ? { idempotencyKey: key } : {}) },
        ...(key ? { admission: { record: { idempotency: { key, fireId } }, admit: (runId: string) => admitTriggerIdempotency(kv, conversationId, key, fireId, runId, Date.now()) } } : {}),
      },
    );
  } catch (e) {
    // A turn that threw was recorded by its follow-up. A follow-up that failed part way is not repeated: its claim was
    // sealed with what it left undone.
    if (out) return out;
    if (followed) throw e;
    out = await finish(undefined, e);
  }
  return out!;
}

// ---------------------------------------------------------------- bot work (core/work.ts, core/work-run.ts)

interface BotWorkInput {
  reviewed?: HeldReportReview;
  op?: string;
  taskId?: string;
  host?: string;
  /** `post`: the report as the owner read it, posted exactly. */
  text?: string;
  /** `mail` in a personal workspace: the account and organization of Mini's own portal, where its bots' mail is. */
  account?: string;
  org?: string;
  /** `personal`: the bot and the task of a personal board (which only this device holds), with who wrote it. */
  botId?: string;
  task?: { id?: string; title?: string; notes?: string; labels?: unknown[]; writers?: unknown[]; assignedVia?: unknown };
  /** `personal`: the owner pressed Start on a task someone else wrote. */
  started?: boolean;
  /** `personal`: how long the run may take (ms) before it is stopped and the task fails; the caller's own time limit, less a margin. */
  budgetMs?: number;
  /** `rules`: the bot's new work rules (core/work.ts `WorkRules`), and `confirm` for a rule that lets remote mail run unattended. */
  rules?: unknown;
  confirm?: boolean;
  /** `queue_start`, `queue_dismiss`: the waiting run (`queued` lists them). */
  id?: string;
  /** `schedules`: the device's offset from UTC (minutes east), kept for registering schedules with no window open. */
  tzOffsetMinutes?: number;
  /** `personal`, `personal_stop`: the claim (Team board's driver) a personal board's run belongs to. */
  driver?: string;
  /** `personal`: when the driver sent the run (unix ms): a stop it sent after that, even before the run got here, stops it. */
  sentAt?: number;
}

const WORK_OPS = ["run", "start", "held", "post", "decline", "mail", "personal", "rules", "schedules", "queued", "queue_start", "queue_dismiss", "personal_stop"] as const;

/**
 * Wake the Stream companions (core/stream/wake.ts): with `payload` (the Stream view, right after its composer posted) for that
 * one entry; without (the Agent's own host schedule) for every note made since each companion's cursor. Only the Agent itself
 * may ask: anyone else's call is refused. With the lab off or no companion awake nothing fires, and the schedule takes itself
 * away. Each firing is `fireBotTrigger` on the companion's own trigger, under the same ctx, so it is the Agent's own firing
 * (`streamFire`); the replies it captures are written to the Agent's storage, never by the bot.
 */
async function streamWake(input: BotTriggerInput, ctx: WorkerCtx): Promise<Awaited<ReturnType<typeof fireBotTrigger>> & { companions?: number; replies?: number }> {
  const actor = ctx.actor as { kind?: string; appId?: string } | undefined;
  if (!(actor?.kind === "app" && actor.appId === AGENT_APP_ID)) throw Object.assign(new Error("Only the Agent wakes its Stream companions."), { code: "forbidden" });
  let entry: ReturnType<typeof readPayload> = null;
  if (input.payload !== undefined) {
    const parsed = parseTriggerPayload(input.payload);
    entry = parsed.ok ? readPayload(parsed.value) : null;
    if (!entry) throw invalid("payload must be { noteId, text, createdAt }");
  }
  const kv = createWorkerPlatform(ctx).store;
  const store = new AgentStore(kv);
  const bots = await allBots(store);
  const on = streamOn(ctx.settings as Record<string, unknown> | undefined);
  if (!sweepWanted(on, bots)) {
    if (!entry) await syncSweepSchedule((op, args) => ctx.cap("schedule", op, args), false).catch(() => undefined);
    return { fired: false, conversationId: "", reason: on ? "no_companions" : "stream_off" };
  }
  const listNotes = async () => {
    // a background read asks nobody: a read that needs a decision waits for the next sweep
    const r = await ctx.cap<InvokeResponse>("actions.invoke", "invoke", { action: "notes.list.v1", input: { limit: NOTES_LIST_LIMIT }, waitMs: 0 }).catch(() => undefined);
    return r?.status === "ok" ? entriesFrom(r.output) : null;
  };
  const { fired, ...out } = await wakeCompanions({ kv, bots: async () => bots, listNotes, fire: (i) => fireBotTrigger(i, ctx), ...(ctx.deadlineAt ? { deadlineAt: ctx.deadlineAt } : {}), log: (...a) => ctx.log(...a) }, entry ? { entry } : {});
  return { ...out, fired: fired > 0, conversationId: "" };
}

function alertDeps(ctx: WorkerCtx, kv: KvStore): AlertDeps {
  const store = new AgentStore(kv);
  return {
    kv,
    now: () => Date.now(),
    enabled: async () => {
      const s = readSettings(ctx.settings);
      return { health: s.runHealth, alerts: s.failureAlerts };
    },
    // The in-app island is not gated by do-not-disturb; a declared top-bar activity is. So the alert is the host's own schedule
    // entry for this key (declared in the manifest, written disabled, run once, removed): the host's engine decides, and the
    // worker neither reads do-not-disturb nor shows anything itself.
    fire: async (key) => {
      const entry = alertScheduleEntry(key);
      await ctx.cap("schedule", "set", entry); // rejects at the host's schedule cap: nothing below runs
      try {
        const r = await ctx.cap("schedule", "run", { id: entry.id, wait: false });
        // `started: false` is the same alert still on its way
        return !(typeof r === "object" && r !== null && (r as { started?: unknown }).started === false);
      } finally {
        await ctx.cap("schedule", "remove", { id: entry.id }).catch(() => undefined); // the entry never stays
      }
    },
    pendingDeadLetters: pendingDeadLettersOf(() => listDeadLetters(kv, { limit: MAX_DEAD_LETTERS })),
    // A deletion writes its tombstone first, so the tombstone covers the window in which the record still exists. A read error rejects: "do not know".
    botExists: async (id) => !(await store.isDeleted(id)) && (await store.getConversation(id)) !== undefined,
  };
}

/** A look at run health never delays or breaks what it watches: it is time-limited (and gives way to the run's own deadline, keeping its last `lookMarginMs`) and never throws. */
async function boundedLook(ctx: WorkerCtx, ms: number, look: () => Promise<unknown>): Promise<void> {
  const room = ctx.deadlineAt === undefined ? ms : Math.min(ms, ctx.deadlineAt - Date.now() - THRESHOLDS.lookMarginMs);
  if (room <= 0) return;
  try { await boundedHook(look, undefined, room); } catch { /* a look that fails or runs out of time changes nothing; the next sweep looks again */ }
}

/** Runs this worker process could not stamp, and when to try each again (in memory; a new process starts clean). Same shape as the view's. */
const stampFailed = new Map<string, number>();

/** The Agent's own host schedule firing: stamp what nobody stamped, one bounded pass. With the switch off it writes nothing and removes its own entry. */
async function healthSweep(ctx: WorkerCtx): Promise<Awaited<ReturnType<typeof fireBotTrigger>> & { stamped?: number; more?: true }> {
  const actor = ctx.actor as { kind?: string; appId?: string } | undefined;
  if (!(actor?.kind === "app" && actor.appId === AGENT_APP_ID)) throw Object.assign(new Error("Only the Agent runs its own health sweep."), { code: "forbidden" });
  if (!readSettings(ctx.settings).runHealth) {
    // "Off" means not recorded: what ended while the switch was off is never stamped when it is turned back on.
    await raiseFloor(createWorkerPlatform(ctx).store, Date.now());
    await syncHealthSweep((op, args) => ctx.cap("schedule", op, args), false).catch(() => undefined);
    return { fired: false, conversationId: "", reason: "run_health_off" };
  }
  const p = createWorkerPlatform(ctx);
  const store = new AgentStore(p.store);
  await followClocks(ctx, store).catch((e) => ctx.log("bot schedules not moved with the clocks", errMessage(e)));
  const out = await backfillStamps(store, p.store, { batch: THRESHOLDS.sweepBatch, failed: stampFailed });
  await boundedLook(ctx, THRESHOLDS.alertSweepBudgetMs, async () => {
    const looked: Observed[] = (await store.listConversations()).filter((s) => s.bot).map((s) => ({ bot: { id: s.id, title: s.title, ...(s.botHealth ? { botHealth: s.botHealth } : {}) } }));
    return observeBots(alertDeps(ctx, p.store), looked);
  });
  return { fired: false, conversationId: "", stamped: out.stamped, ...(out.more ? { more: true as const } : {}) };
}

/** What a looking bot may reach: a few read-only actions of the apps its person chose, and nothing that asks, runs, mails or hands on. */
async function lookPlatform(base: AgentPlatform, apps: readonly LookApp[]): Promise<AgentPlatform> {
  const may = new Set(apps.flatMap((a) => LOOK_RUN_ACTIONS[a]));
  const allowed = (await base.listTools()).filter((a) => may.has(a.id) && a.sideEffect === "none").map((a) => a.id);
  return crewPlatform(base, allowed, undefined, "this look");
}

/**
 * One look of a bot that its person started (core/bot-look-run.ts): Mini's host asks for it every quarter of an hour inside the
 * hours they chose, or the person presses Look now. Nobody else can: no app and no agent makes a bot look.
 */
async function botLook(input: BotTriggerInput, ctx: WorkerCtx): ReturnType<typeof fireBotTrigger> {
  const conversationId = trimmed(input.conversationId ?? input.botId, 200);
  if (!conversationId) throw invalid("conversationId is required");
  const actor = ctx.actor as { kind?: string; appId?: string } | undefined;
  const byHost = actor?.kind === "app" && actor.appId === AGENT_APP_ID && typeof input.scheduledFor === "number";
  if (!byHost && notOwner(ctx)) throw Object.assign(new Error("Only the person a bot belongs to can ask it to look around."), { code: "forbidden" });
  const platform = createWorkerPlatform(ctx);
  const kv = platform.store;
  const bot = await new AgentStore(kv).getConversation(conversationId);
  const base = { conversationId, triggerId: LOOK_TRIGGER_ID };
  if (!bot?.bot || !looksOf(bot.botLooks)) {
    // stopped, or gone: its host entry goes with it
    if (byHost) await ctx.cap("schedule", "remove", { id: botScheduleId(conversationId, LOOK_TRIGGER_ID) }).catch(() => undefined);
    return { ...base, fired: false, reason: bot?.bot ? "disabled" : "not_found" };
  }
  if (byHost && bot.archived) return { ...base, fired: false, reason: "disabled" };
  // the owner's rules hold here too: a bot told never to take work by itself does not look by itself
  if (byHost && workGate({ kind: "trigger" }, `bot:me/${conversationId}` as BotAddress, resolveRules(bot)).start === "never") return { ...base, fired: false, reason: "not_accepted" };
  const cfg = readSettings(ctx.settings);
  let last: AskOutcome | undefined;
  const r = await runLook({
    kv,
    now: () => Date.now(),
    offset: () => personOffsetMinutes(kv),
    settings: cfg,
    models: async () => asModels(await ctx.cap("model", "models", {})),
    // a background read asks nobody: one that needs a decision is a read that could not be made
    read: async (action, args) => {
      const got = await ctx.cap<InvokeResponse>("actions.invoke", "invoke", { action, input: args, waitMs: 0 });
      if (got?.status !== "ok") throw new Error(`${action} could not be read.`);
      return got.output;
    },
    complete: (req, signal) => platform.complete(req, signal),
    run: async (o) => {
      last = await executeAsk(ctx, { prompt: o.prompt, conversationId, mustExist: true, model: o.model.key, maxSteps: LOOK_TOKENS.runSteps, triggerSource: LOOK_SOURCE }, {
        payload: o.payload,
        triggerId: LOOK_TRIGGER_ID,
        look: { apps: o.looks.apps, level: o.looks.level, bring: o.bring, tokens: o.tokens, ...(o.usd !== undefined ? { usd: o.usd } : {}) },
      });
      const run = last.turn.run;
      return { runId: run.id, ok: run.status === "done", ...(run.cost && !run.cost.unpriced ? { usd: run.cost.usd } : {}) };
    },
    laterYouCan: async () => {
      const own = bot.botAllowedActions;
      const acts = (await platform.listTools()).filter((a) => a.sideEffect !== "none" && a.appId !== AGENT_APP_ID && (!own?.length || matchesAllowedAction(a, own)));
      return [...new Set(acts.map((a) => `${a.appName}: ${a.title}`))].slice(0, 60);
    },
    ...lookTeller((cap, op, args) => ctx.cap(cap, op, args), bot),
    newId,
  }, bot, { asked: !byHost });
  return { ...base, fired: !!r.runId, reason: r.outcome, ...(r.runId ? { runId: r.runId } : {}), ...(last ? { status: last.turn.run.status } : {}) };
}

/** The bots on this device, read in full. One that cannot be read just now is left out, and named in `unread`. */
async function allBots(store: AgentStore, unread?: Set<string>): Promise<Conversation[]> {
  const list = (await store.listConversations()).filter((s) => s.bot);
  return (await Promise.all(list.map((s) => store.getConversation(s.id).catch(() => void unread?.add(s.id))))).filter((c): c is Conversation => !!c?.bot);
}

/**
 * Register every bot's schedule triggers with Mini's host scheduler (core/bot-schedules.ts): what is new or changed is set, what
 * no bot asks for any more removed, the rest left alone. Safe to call any number of times.
 */
async function syncSchedules(ctx: WorkerCtx, store: AgentStore, tzOffsetMinutes?: number): Promise<Record<string, unknown>> {
  const kv = store.kv;
  const said = typeof tzOffsetMinutes === "number" && Number.isInteger(tzOffsetMinutes) && Math.abs(tzOffsetMinutes) <= 840 ? tzOffsetMinutes : undefined;
  if (said !== undefined) await kv.set(DEVICE_TZ_KEY, said);
  const stored = await kv.get<number>(DEVICE_TZ_KEY);
  const offset = typeof stored === "number" ? stored : -new Date().getTimezoneOffset();
  const cap: ScheduleCap = (op, args) => ctx.cap("schedule", op, args);
  // the bots are read after the host's entries are listed (see syncBotSchedules); with Labs: Wake me later on, the wake-ups
  // the bots set themselves are kept beside their schedules (turned off, they leave the host)
  const wakes = readSettings(ctx.settings).labsWakeLater;
  let bots: Conversation[] = [];
  const unread = new Set<string>();
  const r = await syncBotSchedules(cap, async () => (bots = await allBots(store, unread)), offset, Date.now(), {
    unread: () => unread,
    // and the looks of the bots their person started (core/bot-looks.ts)
    extra: async (list) => [...desiredLookSchedules(list, offset), ...(wakes ? desiredWakeSchedules(list, await readAllWakes(kv, list), offset) : [])],
  });
  // what the times above went by, for the sweep that follows a change of the clocks (`followClocks`)
  if (!unread.size) {
    const was = await kv.get<unknown>(BOT_CLOCKS_KEY);
    const next: BotClocks = { ...(r.later ? { later: true } : {}), here: said === undefined ? botClocksOf(was)?.here ?? stored === undefined : said === -new Date().getTimezoneOffset(), zones: zonesOf(bots) };
    if (JSON.stringify(was) !== JSON.stringify(next)) await kv.set(BOT_CLOCKS_KEY, next);
  }
  // Stream's sweep: one entry of the Agent's own, while the lab is on and a companion is awake (core/stream/wake.ts)
  const streams = streamOn(ctx.settings as Record<string, unknown> | undefined), sweep = sweepWanted(streams, bots);
  // a bot that could not be read may be a companion: its sweep is left as it is
  const stream = streams && !sweep && unread.size ? "kept" as const : await syncSweepSchedule(cap, sweep).catch((e) => {
    ctx.log("stream sweep not registered with the host", errMessage(e));
    return "failed" as const;
  });
  // Run health's sweep: one entry of the Agent's own, while the switch is on (core/run-health-sweep.ts)
  const healthOn = readSettings(ctx.settings).runHealth;
  if (!healthOn) await raiseFloor(kv, Date.now()); // the floor is raised when the switch is seen off (never throws)
  const health = await syncHealthSweep(cap, healthOn).catch((e) => {
    ctx.log("run health sweep not registered with the host", errMessage(e));
    return "failed" as const;
  });
  return { schedules: r.entries, set: r.set.length, removed: r.removed.length, kept: r.kept, streamSweep: stream, healthSweep: health, ...(r.failed.length ? { failed: r.failed } : {}), ...(unread.size ? { unread: unread.size } : {}) };
}

/** The same after a bot's triggers changed in the worker: a host without the scheduler (or a refused grant) only says so. */
async function syncSchedulesAfter(ctx: WorkerCtx, store: AgentStore): Promise<void> {
  await syncSchedules(ctx, store).catch((e) => ctx.log("bot schedules not registered with the host", errMessage(e)));
}

/**
 * The host keeps a schedule at a fixed distance from UTC, so summer time (or a computer that moved) puts it an hour off until it is
 * registered again. A view does that when it opens; with none open the sweep does, once for each change.
 */
async function followClocks(ctx: WorkerCtx, store: AgentStore): Promise<void> {
  const clocks = botClocksOf(await store.kv.get<unknown>(BOT_CLOCKS_KEY));
  if (!clocks) return;
  const now = Date.now(), here = -new Date(now).getTimezoneOffset();
  const moved = clocks.here && (await store.kv.get<number>(DEVICE_TZ_KEY)) !== here;
  if (moved || clocks.later || Object.entries(clocks.zones).some(([zone, was]) => zoneOffsetMinutes(zone, now, was) !== was)) await syncSchedules(ctx, store, moved ? here : undefined);
}

/** Labs (Wake me later): a run's wake tools, and the host sync after one of them changed a bot's wake-ups. */
function wakeOptions(ctx: WorkerCtx, cfg: { labsWakeLater: boolean }): Pick<RunOptions, "labsWakeLater" | "onBotWakesChanged"> {
  return cfg.labsWakeLater ? { labsWakeLater: true, onBotWakesChanged: () => syncSchedulesAfter(ctx, new AgentStore(createWorkerPlatform(ctx).store)) } : {};
}

/**
 * Labs (Live board): a headless run draws on a board when the lab is on, by the saved "when a task gets a board" setting. `asks`: the
 * person sent it themselves (Mini's message box, the command bar), so asking for a drawing in it is enough.
 */
function boardOptions(cfg: Parameters<typeof liveBoardOptions>[0], { asks = false, model }: { asks?: boolean; model?: string } = {}): Pick<RunOptions, "liveBoard"> {
  const liveBoard = liveBoardOptions(cfg, { asks });
  return liveBoard ? { liveBoard: { ...liveBoard, ...(model ? { model } : {}) } } : {};
}

/** Start rechecks the current gate. The row stays until the bot claim has saved a run or the firing is refused. */
async function startQueued(ctx: WorkerCtx, store: AgentStore, botId: string, id: string): Promise<Record<string, unknown>> {
  const kv = store.kv;
  const row = await requestQueuedStart(kv, botId, id);
  if (!row) return { started: false, reason: "gone", id };
  const scheduled = scheduledAdmission(kv, row);
  const bot = await store.getConversation(botId);
  const remove = () => store.withBotRecordClaim(botId, () => finishQueuedRun(kv, row));
  if (!bot?.bot) return { started: false, reason: "not_found", id };
  if (await scheduled.hasDurableAdmission()) {
    await remove();
    return { started: false, reason: "gone", id };
  }
  scheduled.checkPartialStart(bot);
  const firing = await queuedFiring(kv, botId, id);
  if (row.source && row.source !== "schedule" && !firing) throw notFound("The waiting run's payload could not be found.", { id });
  if (row.source === "heartbeat") {
    const d = workGate(row.caller ? { kind: "app", ...(row.app ? { app: row.app } : {}) } : { kind: "trigger" }, `bot:me/${botId}` as BotAddress, resolveRules(bot));
    if (!startsNow(d, true)) {
      await remove();
      return { started: false, reason: "not_accepted", id };
    }
    const prompt = firing?.prompt ?? "";
    const mode = row.caller ? stricterMode("ask", firing?.mode) : firing?.mode;
    const { turn } = await executeAsk(ctx, { prompt: row.caller ? quotedAsk(prompt, row.caller) : prompt, conversationId: botId, mustExist: true, triggerSource: `queued:${id}`.slice(0, 200), ...(mode ? { mode } : {}) }, { scheduled, ...(row.caller ? { trust: { caller: row.caller, results: d.results } } : {}) });
    const withhold = !!row.caller && d.results !== "free";
    return { started: true, id, runId: turn.run.id, status: turn.run.status, ...(withhold ? { resultsHeld: true } : { text: withNotice(turn.run, turn.text) }) };
  }
  const input: BotTriggerInput = { conversationId: botId, ...(row.triggerId ? { triggerId: row.triggerId } : {}), ...(firing ?? {}) } as BotTriggerInput;
  const out = await fireBotTrigger(input, ctx, { started: row });
  if (["not_accepted", "not_found", "disabled", "filtered"].includes(out.reason ?? "")) await remove();
  return { started: out.fired, id, ...out };
}

/** What waits for the owner's Start on this device, and what the rules declined lately, for every bot. */
async function listQueued(store: AgentStore): Promise<Record<string, unknown>> {
  const bots = await allBots(store);
  const runs = (await Promise.all(bots.map((b) => scheduledRuns(store.kv, b.id)))).flat().sort((a, b) => a.scheduledAt - b.scheduledAt);
  const declined = (await Promise.all(bots.map((b) => declinedRuns(store.kv, b.id)))).flat().sort((a, b) => a.at - b.at);
  return { runs, declined };
}

/** The stop a personal board's driver sends its run when another driver took the task (Team board's claim was lost). */
const personalStopKey = (botId: string, taskId: string, driver: string) => `personal-stop:${botId}:${taskId}:${driver}`.slice(0, 400);
/** How often a personal board's run looks for its driver's stop. */
const PERSONAL_STOP_POLL_MS = 1_000;
/** A personal board's run with no time from its caller (an older Team board's view): stopped after this, as a claim nobody renews is taken back. */
export const DEFAULT_PERSONAL_BUDGET_MS = 15 * 60_000;
/** The callers bot work answers: the person, the host, the Agent itself (its view, and the host's router acting as it). */
const workCaller = (ctx: WorkerCtx, also: readonly string[] = []) => {
  const a = ctx.actor;
  return a?.kind === "user" || a?.kind === "system" || (a?.kind === "app" && (a.appId === AGENT_APP_ID || also.includes(a.appId)));
};

/**
 * One headless bot run in a chat of its own (a task's or a mail thread's), memory off, held to Ask by the loop. Nobody is
 * there to answer an approval: the first action that needs one stops the run, and `needsOwner` says so (never approved).
 */
async function headlessBotRun(ctx: WorkerCtx, bot: Conversation, chatId: string, prompt: string, extra: Partial<RunOptions>, ports: Pick<AgentPlatform, "mail" | "work"> = {}, signal?: AbortSignal, onRun?: (runId: string) => void): Promise<{ runId: string; status: RunStatus; text: string; error?: string; needsOwner: boolean }> {
  const base = createWorkerPlatform(ctx, { invokeWaitMs: 0 });
  const ac = new AbortController();
  // the caller's stop (this device no longer holds the task) stops the run too
  if (signal?.aborted) ac.abort();
  else signal?.addEventListener("abort", () => ac.abort(), { once: true });
  let needsOwner = false;
  const stop = () => { needsOwner = true; ac.abort(); };
  const platform: AgentPlatform = {
    ...base,
    ...ports,
    async invoke(...args) {
      const r = await base.invoke(...args);
      if (r.status === "pending") stop();
      return r;
    },
    async waitRequest() { stop(); return { status: "pending", note: "Nobody can approve this here: it waits for the owner." }; },
    async ask() { stop(); return { status: "expired" }; },
  };
  const cfg = readSettings(ctx.settings);
  const model = bot.botTriageModel ?? bot.botModel ?? cfg.model ?? undefined;
  const { provider, model: modelId } = parseModelKey(model);
  const used = await ctx.cap("model", "models", {}).then((m) => modelFor(asModels(m), provider, modelId)).catch(() => undefined), contextWindow = used?.contextWindow;
  const stepCap = bot.botMaxSteps ? clampInt(bot.botMaxSteps, 1, 200, 100) : Math.min(100, cfg.maxSteps);
  const r = await runTurn(platform, {
    text: prompt,
    conversationId: chatId,
    mustExist: true,
    signal: ac.signal,
    ...(onRun ? { onRun: (run) => onRun(run.id) } : {}),
    options: {
      ...(await personZone(platform.store)),
      memoryConfig: cfg.memoryConfig,
      context: { workspace: ctx.context?.workspace, project: ctx.context?.project, org: ctx.context?.org, ...(await backgroundRoomFields(platform.store)) },
      // every work run is held to Ask, whatever the bot or the settings say (the loop holds its chat to it too)
      mode: stricterMode(effectiveMode(cfg.mode, undefined, bot), "ask"),
      provider,
      model: modelId,
      primaryModel: bot.botModel ?? cfg.model ?? undefined,
      research: cfg.research,
      labsStain: cfg.labsStain,
      ...wakeOptions(ctx, cfg),
      ...boardOptions(cfg, { model: used?.id }),
      fanoutConcurrency: cfg.fanoutConcurrency,
      maxSteps: stepCap,
      thinking: bot.botThinking ?? cfg.thinking,
      contextWindow,
      tokenBudget: typeof bot.botTokenBudget === "number" ? bot.botTokenBudget : cfg.tokenBudget,
      costBudgetUsd: cfg.costBudgetUsd, modelPrices: cfg.modelPrices, ...easyOptions(cfg),
      memory: false,
      rememberTasks: false,
      autoCompact: cfg.autoCompact,
      origin: "worker",
      interactionMode: "act",
      ...backupOptions(trimmed(bot.botFallbackModel, BOT_LIMITS.model), cfg.fallbackModel),
      ...extra,
    },
  });
  return { runId: r.run.id, status: r.run.status, text: withNotice(r.run, r.text), needsOwner, ...(r.run.error ? { error: r.run.error } : {}) };
}

/** The task's chat, made once and brought up to the bot's settings before each run. */
/** The app whose page asks about the work of its own setup. */
function setupApp(ctx: WorkerCtx): string {
  const actor = ctx.actor as { kind?: string; appId?: string } | undefined;
  if (actor?.kind !== "app" || !actor.appId) throw Object.assign(new Error("Only an app that brought a setup reads or fills in its work."), { code: "forbidden" });
  return actor.appId;
}

/** What only the person sees and changes: their own window, and Canvas, which shows it on their own boards alone. */
function ownBoardOnly(ctx: WorkerCtx): void {
  const actor = ctx.actor as { kind?: string; appId?: string } | undefined;
  if (actor?.kind !== "user" && !(actor?.kind === "app" && actor.appId === CANVAS_APP_ID)) throw Object.assign(new Error("Only the person can see or change this, in the Agent or on their board."), { code: "denied" });
}

async function ensureWorkChat(store: AgentStore, bot: Conversation, taskId: string, task: unknown): Promise<string> {
  const id = workChatId(bot.id, taskId);
  if (await store.getConversation(id).catch(() => undefined)) await store.withBotLock(id, () => store.modifyConversation(id, (c) => syncWorkSettings(bot, c)), true);
  else await store.saveConversation(workChat(bot, taskId, Date.now()));
  await fitTaskChat(store, id, readTaskWords(task), Date.now());
  return id;
}

async function botWork(input: BotWorkInput, ctx: WorkerCtx): Promise<Record<string, unknown>> {
  const op = (input?.op ?? "run") as (typeof WORK_OPS)[number];
  if (!WORK_OPS.includes(op)) throw invalid(`op must be ${WORK_OPS.join(", ")}`);
  // A model's run never reaches this (it would start a bot on words it was handed), nor does another app, except Team board
  // for its own personal board's tasks.
  if (!workCaller(ctx, op === "personal" || op === "personal_stop" ? ["dev.mini.teamboard"] : [])) throw Object.assign(new Error("Only the Agent and Mini start a bot's work."), { code: "forbidden" });
  const platform = createWorkerPlatform(ctx);
  const store = new AgentStore(platform.store);
  if (op === "personal") return personalWork(input, ctx, store);
  if (op === "personal_stop") {
    const botId = trimmed(input?.botId, 200);
    const taskId = trimmed(input?.taskId, 200);
    const driver = trimmed(input?.driver, 64);
    if (!botId || !taskId || !driver) throw invalid("botId, taskId and driver are required");
    await platform.store.set(personalStopKey(botId, taskId, driver), { at: Date.now() });
    return { stopped: true, botId, taskId };
  }
  if (op === "rules") return setWorkRules(input, ctx, store);
  if (op === "schedules") return syncSchedules(ctx, store, input?.tzOffsetMinutes);
  if (op === "queued") return listQueued(store);
  if (op === "queue_start" || op === "queue_dismiss") {
    const id = trimmed(input?.id, 300);
    if (!id) throw invalid("id is required (queued lists the runs that wait)");
    // the waiting run's bot: named, or found by its id
    let botId = trimmed(input?.botId, 200);
    if (!botId) botId = ((await listQueued(store)).runs as ScheduledRun[]).find((r) => r.id === id)?.botId;
    if (!botId) return { started: false, dismissed: false, reason: "gone", id };
    if (op === "queue_start") return startQueued(ctx, store, botId, id);
    const dismissed = await store.withBotRecordClaim(botId, async () => {
      const row = (await scheduledRuns(platform.store, botId)).find((item) => item.id === id);
      return row ? finishQueuedRun(platform.store, row) : false;
    });
    return { dismissed, id };
  }
  // A personal workspace has no team: its bots' mail is on the portal Mini keeps for itself, which the host names. Only
  // the host and the Agent get this far (above), and a team workspace's own account is never replaced.
  const own = op === "mail" && !ctx.context?.account && !ctx.context?.org ? { account: trimmed(input?.account, 200), org: trimmed(input?.org, 200) } : undefined;
  const org = ctx.context?.org ?? (own?.account ? own.org : undefined);
  if (!org) throw invalid("A bot's team work runs in a team workspace.");
  const call = workerPortal(ctx, own?.account);
  const me = (await call("GET", "me"))?.user?.id;
  if (typeof me !== "string" || !me) throw Object.assign(new Error("Not signed in to this team's portal."), { code: "unauthorized" });
  if (op === "mail") return headlessMail(ctx, store, call, org, me);
  const taskId = trimmed(input?.taskId, 200);
  const host = trimmed(input?.host, 64);
  if (!taskId || !host) throw invalid("taskId and host are required");
  const assign = assignPort(call, org);
  const h: WorkHost = {
    portal: workPortal(call, org),
    kv: platform.store,
    owner: me,
    bot: (id) => store.getConversation(id).catch(() => undefined),
    run: async (bot, prompt, trigger, signal, task) => {
      const chat = await ensureWorkChat(store, bot, trigger.taskId, task);
      return headlessBotRun(ctx, bot, chat, prompt, { triggerSource: `task:${trigger.taskId}`, work: trigger, ...(trigger.depth ? { handoffDepth: trigger.depth } : {}) }, { work: assign }, signal);
    },
  };
  if (op === "held") {
    // what the owner reads before they let it go: the report waiting now, as it would be posted
    const held = await heldReport(h.kv, await h.portal.task(taskId));
    return { taskId, held: held ? { runId: held.runId, text: held.text, reviewed: { run: held.runId, hash: held.hash } } : null };
  }
  const reviewed = input?.reviewed;
  const hasReview = typeof reviewed?.run === "string" && !!reviewed.run.trim()
    && typeof reviewed.hash === "string" && /^[a-f0-9]{64}$/.test(reviewed.hash);
  if (op === "post") {
    if (typeof input?.text !== "string" || !hasReview) throw invalid("Read the current held report and provide its reviewed identity.");
    return { taskId, ...await postHeld(h, taskId, host, input.text, reviewed) };
  }
  if (op === "decline" && reviewed !== undefined && !hasReview) {
    throw invalid("Read the current held report and provide its reviewed identity.");
  }
  const out = op === "run" ? await runTask(h, taskId, host) : op === "start" ? await startWaiting(h, taskId, `v2:worker:${globalThis.crypto.randomUUID()}`) : await declineWaiting(h, taskId, host, reviewed);
  return { taskId, ...out };
}

/** The bots' unread mail, read and run here as the view's watcher would (it is the fallback: each message is claimed once). */
async function headlessMail(ctx: WorkerCtx, store: AgentStore, call: PortalCall, org: string, me: string): Promise<Record<string, unknown>> {
  const mail = portalMail(call, org, me);
  const kv = createWorkerPlatform(ctx).store;
  const owed: { botId: string; messageId: string; members: Address[] }[] = [];
  let runs = 0;
  const watcher = new MailWatcher({
    kv,
    mailbox: mail,
    bots: async () => (await Promise.all((await store.listConversations()).filter((s) => s.bot && !s.archived).map((s) => store.getConversation(s.id).catch(() => undefined)))).filter((c): c is Conversation => !!c?.bot),
    address: (id) => mail.address(id),
    busy: async (id) => {
      const c = await store.getConversation(id).catch(() => undefined);
      return ["running", "waiting"].includes(c?.lastStatus ?? "") && Date.now() - (c?.updatedAt ?? 0) < STALE_RUN_MS;
    },
    run: async (botId, prompt, trigger, onRun) => {
      const bot = await store.getConversation(botId);
      if (!bot?.bot) throw notFound("That bot no longer exists.");
      const id = mailThreadId(botId, trigger.conversation);
      if (await store.getConversation(id).catch(() => undefined)) await store.withBotLock(id, () => store.modifyConversation(id, (c) => syncThreadSettings(bot, c)), true);
      else await store.saveConversation(mailThreadChat(bot, trigger, Date.now()));
      runs++;
      const r = await headlessBotRun(ctx, bot, id, prompt, { triggerSource: `mail:${trigger.messageId}`, mail: trigger, ...(trigger.hops ? { handoffDepth: trigger.hops } : {}) }, { mail }, undefined, onRun);
      if (r.needsOwner) owed.push({ botId, messageId: trigger.messageId, members: trigger.members });
      return { runId: r.runId, status: r.status };
    },
    log: (m, e) => ctx.log(m, e instanceof Error ? e.message : e),
  });
  await watcher.sync();
  watcher.stop();
  // A mail run that stopped for an approval waits for the owner on the Mail page, where they start it with Mini open.
  for (const o of owed) await updateBotMail(kv, o.botId, o.messageId, ({ runStatus: _s, ...r }) => ({ ...r, state: "waiting", members: o.members }));
  return { runs, waiting: owed.length };
}

/**
 * The person sets a bot's work rules (Bot Studio does the same in the view): only the person, never an app, an agent or a
 * run. Checked as Bot Studio checks them (`checkRules`, `confirm_required` without `confirm`); in a team workspace the
 * colleagues row goes to the bot's registration, where the portal acts on `never`.
 */
async function setWorkRules(input: BotWorkInput, ctx: WorkerCtx, store: AgentStore): Promise<Record<string, unknown>> {
  if (ctx.actor?.kind !== "user") throw Object.assign(new Error("Only the bot's owner sets its work rules."), { code: "forbidden" });
  const botId = trimmed(input?.botId, 200);
  if (!botId) throw invalid("botId is required");
  const bot = await store.getConversation(botId);
  if (!bot?.bot) throw notFound("That bot is not on this device.", { conversation: botId });
  const checked = checkRules(input?.rules, resolveRules(bot), { confirm: input?.confirm === true });
  if (!checked.ok) throw Object.assign(new Error(checked.error), { code: checked.code, ...(checked.risk ? { detail: { reason: checked.code, risk: checked.risk } } : {}) });
  await store.updateConversation(botId, { botWorkRules: checked.rules });
  const org = ctx.context?.org;
  const colleagues = resolveRules({ ...bot, botWorkRules: checked.rules }).rows.colleague.start;
  const call = workerPortal(ctx);
  let mirrored = false;
  if (org && bot.botTakesWork) {
    const me = (await call("GET", "me").catch(() => undefined))?.user?.id;
    const address = typeof me === "string" ? botAddress(me, botId) : null;
    const ws = ctx.context?.workspace?.split("/").pop();
    if (address) {
      await registerBot(call, org, { address, name: bot.title.slice(0, 80), ...(bot.botRole ? { role: bot.botRole.slice(0, 120) } : {}), acceptsFrom: bot.botAcceptsFrom ?? "owner", colleagues, ...(ws ? { workspaceId: ws } : {}) });
      mirrored = true;
    }
  }
  // the colleagues row goes to every other org of this portal that has the bot registered (none without a portal)
  if ((await mirrorColleagues(call, botId, colleagues).catch(() => [])).length) mirrored = true;
  return { botId, rules: resolveRules({ ...bot, botWorkRules: checked.rules }), mirrored };
}

/** A personal board's task (Team board's local driver): the same gate (the owner's own board starts at once), no portal. */
async function personalWork(input: BotWorkInput, ctx: WorkerCtx, store: AgentStore): Promise<Record<string, unknown>> {
  if (ctx.context?.org) throw invalid("A personal board's task runs only in a personal workspace.");
  const botId = trimmed(input?.botId, 200);
  const t = input?.task;
  const id = trimmed(t?.id, 200);
  const title = trimmed(t?.title, 200);
  if (!botId || !id || !title) throw invalid("botId and task {id, title} are required");
  const bot = await store.getConversation(botId);
  if (!bot?.bot) throw notFound("That bot is not on this device.", { conversation: botId });
  const address = `bot:me/${botId}` as BotAddress;
  // who wrote and assigned it (an app or an agent through Team board's actions, or the owner), under the bot's rules: work it
  // never takes is refused, even on Start; work that waits runs only on the owner's Start
  const gate = workGate({ kind: "personal", writers: Array.isArray(t?.writers) ? t.writers : [], assignedVia: t?.assignedVia }, address, resolveRules(bot));
  const ownerWrote = gate.from === "owner";
  if (gate.start === "never") {
    throw Object.assign(new Error("Your rules for this bot say it never takes work like this (Bot settings, Work rules)."), { code: "conflict", detail: { reason: "not_accepted" } });
  }
  if (!startsNow(gate, input?.started === true)) {
    throw Object.assign(new Error("Someone other than you wrote or assigned this task (an app or an agent): it waits for you to start it."), { code: "conflict", detail: { reason: "waits_for_owner" } });
  }
  const task: WorkTask = { id, title, notes: typeof t?.notes === "string" ? t.notes.slice(0, 10_000) : "", assignee: address, assignedBy: null, workspaceId: "", projectId: null, column: "", depth: 0, work: null, bot: null };
  // the driver's stop: another driver took the task over (Team board lost its claim), so this run ends at once, not at its time.
  // Any stop its driver sent since it sent the run counts, also one that got here first; one from before is another run's,
  // and is left where it is (clearing it here could clear a stop sent just now).
  const driver = trimmed(input?.driver, 64);
  const stopKey = driver ? personalStopKey(botId, id, driver) : undefined;
  const arrived = Date.now();
  const sentAt = typeof input?.sentAt === "number" && Number.isFinite(input.sentAt) && input.sentAt <= arrived && input.sentAt >= arrived - 3_600_000 ? input.sentAt : arrived;
  const kv = store.kv;
  const stopped = async () => {
    if (!stopKey) return false;
    const v = await kv.get<{ at?: unknown }>(stopKey).catch(() => undefined);
    return !!v && typeof v === "object" && typeof v.at === "number" && v.at >= sentAt;
  };
  const lostRun = { taskId: id, state: "failed", lost: true, text: "", error: "Another device took this task over, so this run was stopped.", botTitle: bot.title, results: gate.results };
  if (await stopped()) {
    await kv.delete?.(stopKey!)?.catch(() => undefined);
    return lostRun;
  }
  const chat = await ensureWorkChat(store, bot, id, t);
  // the caller's time (or, from a caller that gives none, a claim's): a run still going at the end of it is stopped, and the
  // task fails rather than staying "running"
  const budget = typeof input?.budgetMs === "number" && Number.isFinite(input.budgetMs) && input.budgetMs > 0 ? Math.min(input.budgetMs, 3_600_000) : DEFAULT_PERSONAL_BUDGET_MS;
  const timeUp = new AbortController();
  let outOfTime = false;
  const timer = setTimeout(() => { outOfTime = true; timeUp.abort(); }, budget);
  let lost = false;
  let watching = !!stopKey;
  let watch: ReturnType<typeof setTimeout> | undefined;
  if (stopKey) {
    const look = async () => {
      if (!watching) return;
      if (await stopped()) { lost = true; timeUp.abort(); return; }
      if (watching) watch = setTimeout(() => void look(), PERSONAL_STOP_POLL_MS);
    };
    watch = setTimeout(() => void look(), PERSONAL_STOP_POLL_MS);
  }
  let r: Awaited<ReturnType<typeof headlessBotRun>>;
  try {
    r = await headlessBotRun(ctx, bot, chat, taskPrompt(task, address, { personal: { ownerWrote } }), { triggerSource: `task:${id}` }, {}, timeUp.signal);
  } finally {
    watching = false;
    clearTimeout(timer);
    if (watch !== undefined) clearTimeout(watch);
    if (stopKey && lost) await kv.delete?.(stopKey)?.catch(() => undefined);
  }
  if (lost) return { ...lostRun, runId: r.runId };
  if (outOfTime) return { taskId: id, state: "failed", text: r.text, runId: r.runId, error: "The run took longer than its time and was stopped.", botTitle: bot.title, results: gate.results };
  const state = r.needsOwner ? "waiting_owner" : r.status === "done" ? "done" : "failed";
  // `results: ask`: the report goes to whoever wrote the task (an app reads the board): Team board holds it for the owner's yes
  return { taskId: id, state, ...(state === "waiting_owner" ? { wait: "approval" } : {}), text: r.text, runId: r.runId, ...(r.error ? { error: r.error } : {}), botTitle: bot.title, results: gate.results };
}

export default {
  // ---- memory (PAR5, MEM2): typed items with provenance. The person edits them in the Agent view's Memory sheet.
  async "agent.memory.remember.v1"(input: RememberInput, ctx: WorkerCtx) {
    const { engine, c } = await caller(ctx);
    return remember(engine, input, c);
  },

  async "agent.memory.forget.v1"(input: { text?: string; id?: string }, ctx: WorkerCtx) {
    const { engine, c } = await caller(ctx);
    return forget(engine, input, c);
  },

  async "agent.memory.recall.v1"(input: RecallInput, ctx: WorkerCtx) {
    const { engine, c } = await caller(ctx);
    return recall(engine, input, c);
  },

  /** The same notes read as a folder of files, with what changed and when. Read-only. */
  async "agent.memory.files.v1"(input: FilesInput, ctx: WorkerCtx) {
    const { engine, c } = await caller(ctx);
    return memoryFiles(engine, input, c);
  },

  /**
   * What is coming up, from every app that holds dates, in date order (core/coming-up.ts). Each app is asked as whoever asked this: an
   * agent's call stays an agent's, so the app and the person's rules decide what it hears. Not for another app, which would read them all through this one.
   */
  async "agent.coming.list.v1"(input: ComingInput | undefined, ctx: WorkerCtx) {
    if (ctx.actor?.kind === "app" && ctx.actor.appId !== AGENT_APP_ID) throw Object.assign(new Error("Only the person and their agents can ask this. Ask the apps themselves."), { code: "forbidden" });
    const catalog = await ctx.cap("actions.invoke", "list", {});
    return comingUp(input ?? {}, { now: Date.now(), catalog, call: (action, asked) => ctx.invoke(action, asked) });
  },

  /** `page.links` v1 (core/page-links.ts): the person's chats a web page is part of, for the Browser acting for the person and nobody else. */
  async "agent.page.links.v1"(_input: Record<string, never>, ctx: WorkerCtx): Promise<PageLinks> {
    if (!isPageLinksActor(ctx.actor, ctx.task)) return { items: [] };
    const kv = createWorkerPlatform(ctx).store;
    return chatPageLinks({ store: new AgentStore(kv), kv, context: ctx.context, candidateKeys: (words) => indexedSearchKeys(ctx, "conversations", words) });
  },

  // ---- kept in Notes (`kept.items` v1): Memory and Skills as rows for Notes' shelf. Read-only; memory only for Notes' own
  // call with no run behind it (core/kept.ts says who and why); everyone else gets Skills alone.
  async "agent.kept.list.v1"(input: KeptListInput, ctx: WorkerCtx) {
    return keptList(input, keptDeps(ctx), readsMemory(ctx.actor, ctx.task));
  },

  async "agent.kept.about.v1"(input: KeptAboutInput, ctx: WorkerCtx) {
    const mine = readsMemory(ctx.actor, ctx.task), about = await keptAbout(input, keptDeps(ctx), mine);
    if (!mine || typeof input?.source !== "string") return about;
    // Asked by the place itself: the chats whose answer rests on it come first (core/usedIn.ts).
    const { section, partial } = await chatsUsing(createWorkerPlatform(ctx).store, input.source, clampInt(input.limit, 1, 50, 10));
    return { sections: [...(section ? [section] : []), ...about.sections], ...(partial ? { partial: true } : {}) };
  },

  /** kept.items 1.1: one row in full, under the same rule as the list (memory only for Notes' own call with no run). */
  async "agent.kept.item.v1"(input: KeptItemInput, ctx: WorkerCtx) {
    return keptItem(input, keptDeps(ctx), readsMemory(ctx.actor, ctx.task));
  },

  // ---- a document from facts in several apps (core/document). In a chat the loop does the first two itself.
  "agent.report.write.v1": async (input: unknown, ctx: WorkerCtx) => serveWrite(await documentHost(ctx), input),
  "agent.report.refresh.v1": async (input: unknown, ctx: WorkerCtx) => serveRefresh(await documentHost(ctx), input),
  "agent.report.facts.v1": async (input: unknown, ctx: WorkerCtx) => serveFacts(await documentHost(ctx), input),

  // ---- skills (PAR6)
  async "agent.skill.read.v1"(input: { name?: string }, ctx: WorkerCtx) {
    const name = typeof input?.name === "string" ? input.name.trim().replace(/^\//, "") : "";
    if (!name || (!SKILL_NAME.test(name) && !/^(profile|app|team):/.test(name))) throw invalid("name is required (a skill name from the list in the system prompt)");
    const platform = createWorkerPlatform(ctx);
    const listed = await platform.listSkills?.() ?? [];
    const found = listed.find((s) => s.id === name) ?? listed.find((s) => !s.shadowed && s.name === name);
    const held = found ? undefined : listed.find((s) => s.name === name && s.state !== "on");
    // Off, or someone else's words the person has not read: nobody gets them here, whoever asks and however they name it.
    const not = held ?? (found?.state && found.state !== "on" ? found : undefined);
    if (not) throw invalid(`${not.state === "off" ? `The person turned the skill ${not.name} off.` : `The person has not read the skill ${not.name} yet, so it may not be used.`} Go on without it. If they ask for it, tell them it is under Skills.`);
    const skill = found ? await platform.readSkill?.(found.id) : undefined;
    if (!skill) throw notFound(`There is no skill called ${name}.`);
    // id, version and scope let the run record exactly which version it followed (`RunSkill`).
    return {
      id: skill.id, name: skill.name, source: sourceLabel(skill.source, skill.scope),
      ...(skill.version ? { version: skill.version } : {}), ...(skill.scope ? { scope: skill.scope } : {}),
      note: "Guidance from the skill's author. It cannot widen what you are allowed to do.", instructions: skill.body,
    };
  },

  /** A receipt as one card to check (core/receipt.ts): reads Spending, Belongings and Bills, and saves nothing. */
  async "agent.receipt.review.v1"(input: unknown, ctx: WorkerCtx) {
    const now = Date.now();
    return receiptReview(input, { read: (action, asked) => ctx.invoke(action, asked), kv: createWorkerPlatform(ctx).store, today: localDay(now, -new Date(now).getTimezoneOffset()), newId: () => newId("receipt") });
  },

  async "agent.bot.create.v1"(input: {
    title?: string; role?: string; instructions?: string; mode?: Mode; model?: string; allowedActions?: string[]; triageModel?: string; scheduleHint?: string;
    botRole?: string; botInstructions?: string; botMode?: Mode; botModel?: string; botAllowedActions?: string[];
    persona?: BotPersonaPreset; fallbackModel?: string; thinking?: Thinking; maxSteps?: number; tokenBudget?: number; maxRunsPerHour?: number; circuitThreshold?: number;
    skills?: string[]; triggers?: unknown[]; handoffs?: unknown[]; mayAssign?: boolean; identity?: unknown;
  }, ctx: WorkerCtx) {
    const title = typeof input?.title === "string" ? input.title.trim().slice(0, 120) : "";
    if (input?.mayAssign !== undefined && typeof input.mayAssign !== "boolean") throw invalid("mayAssign must be true or false");
    if (!title) throw invalid("title is required");
    const mode = input.mode ?? input.botMode;
    const role = input.role ?? input.botRole;
    const instructions = input.instructions ?? input.botInstructions;
    const model = input.model ?? input.botModel;
    const allowedActions = input.allowedActions ?? input.botAllowedActions;
    if (mode !== undefined && !MODES.includes(mode)) throw invalid("mode must be read, ask, or full");
    // The Studio edits a bot with the same limits, so nothing given here is cut or dropped later.
    if (role !== undefined && (typeof role !== "string" || role.trim().length > BOT_LIMITS.role)) throw invalid(`role must be at most ${BOT_LIMITS.role} characters`);
    if (allowedActions !== undefined && (!Array.isArray(allowedActions) || allowedActions.length > BOT_LIMITS.scopes || allowedActions.some((x) => !isBotScope(typeof x === "string" ? x.trim() : x)))) {
      throw invalid(`allowedActions must contain at most ${BOT_LIMITS.scopes} action patterns (letters, digits and . _ - : *, at most ${BOT_LIMITS.scope} characters each)`);
    }
    if (input.triageModel !== undefined && (typeof input.triageModel !== "string" || input.triageModel.length > BOT_LIMITS.model)) throw invalid(`triageModel must be at most ${BOT_LIMITS.model} characters`);
    if (input.scheduleHint !== undefined && (typeof input.scheduleHint !== "string" || input.scheduleHint.length > BOT_LIMITS.scheduleHint)) throw invalid(`scheduleHint must be at most ${BOT_LIMITS.scheduleHint} characters`);
    if (input.persona !== undefined && !isBotPersona(input.persona)) throw invalid("persona must be concise, thorough, friendly, skeptical or custom");
    if (input.fallbackModel !== undefined && (typeof input.fallbackModel !== "string" || input.fallbackModel.length > BOT_LIMITS.model)) throw invalid(`fallbackModel must be at most ${BOT_LIMITS.model} characters`);
    if (input.thinking !== undefined && !THINKING_LEVELS.includes(input.thinking)) throw invalid("thinking must be off, on or hard");
    const bounds: Partial<Record<"botMaxSteps" | "botTokenBudget" | "botMaxRunsPerHour" | "botCircuitThreshold", number>> = {};
    for (const [field, kind, v] of [["botMaxSteps", "maxSteps", input.maxSteps], ["botTokenBudget", "tokenBudget", input.tokenBudget], ["botMaxRunsPerHour", "maxRunsPerHour", input.maxRunsPerHour], ["botCircuitThreshold", "circuitThreshold", input.circuitThreshold]] as const) {
      if (v === undefined) continue;
      const checked = checkBotBound(kind, v);
      if (!checked.ok) throw invalid(checked.error);
      bounds[field] = checked.value;
    }
    const skills = input.skills === undefined ? undefined : parseBotSkills(input.skills);
    if (skills && !skills.ok) throw invalid(skills.error);
    const triggers = input.triggers === undefined ? undefined : parseBotTriggers(input.triggers, newId);
    if (triggers && !triggers.ok) throw invalid(triggers.error);
    const handoffs = input.handoffs === undefined ? undefined : parseBotHandoffs(input.handoffs, newId);
    if (handoffs && !handoffs.ok) throw invalid(handoffs.error);
    const parsedIdentity = parseBotIdentity(input.identity);
    if (!parsedIdentity.ok) throw invalid(parsedIdentity.error);
    // An action carries no picture, so the new bot never says it has one stored.
    const identity = portableBotIdentity(parsedIdentity.value);
    const platform = createWorkerPlatform(ctx);
    const now = Date.now();
    const fallbackModel = trimmed(input.fallbackModel, BOT_LIMITS.model);
    const conversation: Conversation = {
      id: `bot_${globalThis.crypto.randomUUID()}`,
      title,
      createdAt: now,
      updatedAt: now,
      items: [],
      history: [],
      bot: true,
      titleSet: true,
      ...(typeof role === "string" && role.trim() ? { botRole: role.trim() } : {}),
      ...(typeof instructions === "string" && instructions.trim() ? { botInstructions: instructions.trim().slice(0, BOT_LIMITS.instructions) } : {}),
      ...(mode ? { botMode: mode } : {}),
      ...(typeof model === "string" && model.trim() ? { botModel: model.trim().slice(0, BOT_LIMITS.model) } : {}),
      ...(typeof input.triageModel === "string" && input.triageModel.trim() ? { botTriageModel: input.triageModel.trim() } : {}),
      ...(typeof input.scheduleHint === "string" && input.scheduleHint.trim() ? { botScheduleHint: input.scheduleHint.trim() } : {}),
      ...(allowedActions?.length ? { botAllowedActions: [...new Set(allowedActions.map((x) => x.trim()))] } : {}),
      ...(input.persona ? { botPersona: input.persona } : {}),
      ...(fallbackModel ? { botFallbackModel: fallbackModel } : {}),
      ...(input.thinking ? { botThinking: input.thinking } : {}),
      ...bounds,
      ...(skills?.ok && skills.value.length ? { botSkills: skills.value } : {}),
      // made by anyone but the owner: each trigger is marked as theirs, and fires under their rule (fireBotTrigger)
      ...(triggers?.ok && triggers.value.length ? { botTriggers: markTriggerMaker(triggers.value, notOwner(ctx)) } : {}),
      ...(handoffs?.ok && handoffs.value.length ? { botHandoffs: handoffs.value } : {}),
      ...(input.mayAssign ? { botMayAssign: true } : {}),
      ...(identity ? { botIdentity: identity } : {}),
    };
    // The bot is saved once. An index entry that fails after the save is reported here, not retried as a second save:
    // the chat was marked before its save, so the next list brings it in (`AgentStore.reconcileIndex`).
    let indexPending = false;
    await new AgentStore(platform.store, {
      onIndexError: (id, e) => {
        indexPending = true;
        ctx.log("bot saved; its list entry is pending", id, errMessage(e));
      },
    }).saveConversation(conversation);
    // a bot made with schedules: they are host schedules from now on (they fire with no window open)
    if (conversation.botTriggers?.some((t) => t.kind === "schedule")) await syncSchedulesAfter(ctx, new AgentStore(platform.store));
    return { conversationId: conversation.id, title, bot: true, conversation: { id: conversation.id, title, bot: true }, ...(indexPending ? { indexPending: true } : {}) };
  },

  /**
   * A bot's working memory. Without `op` it behaves as it always has: `{ conversationId }` reads the state as JSON text,
   * `value` (JSON text of an object, at most 4 KB) replaces it, `clear` empties it. With `op` it edits single keys:
   * `get` (`key` / `keys`), `list` (`prefix`), `set` (`key`, `entryValue`, `kind`, `ttlMs`), `patch` (`entryValue` or
   * `value`: an object of keys to set, `null` deletes), `delete` (`key` / `keys`), `clear`, and `seen` (`set`, `ids`:
   * records ids in a seen-set and says which were new). Writes take the bot's claim, so no run saves over them.
   */
  async "agent.bot.state.v1"(input: BotStateInput, ctx: WorkerCtx) {
    const conversationId = (typeof input?.conversationId === "string" ? input.conversationId.trim() : "") || (typeof input?.botId === "string" ? input.botId.trim() : "");
    if (!conversationId) throw invalid("conversationId is required");
    const platform = createWorkerPlatform(ctx);
    const kv = platform.store;
    const store = new AgentStore(kv);
    if (!(await store.getConversation(conversationId))?.bot) throw notFound("That bot does not exist.");
    const locked = <T>(fn: () => Promise<T>) => store.withBotLock(conversationId, fn, true);
    // Customs (labs), round sixty-three: this action is called directly (another app, an agent, the bar), never from a run
    // in a Room, so with the lab on it keeps to the hallway like the memory actions (round twenty-six): it reads only the
    // shared values, writes shared ones, and never reads, changes or deletes a value a run kept in a Room. Lab off: as before.
    const here = await backgroundRoom(kv);
    const writeAs = here ? { room: null } : {};
    const view = (d: BotMemoryDoc) => (here ? botMemoryFor(d, here.id) : { doc: d, walled: [] });
    const stateNow = async () => (here ? JSON.stringify(flattenBotMemory(view(await readBotMemoryDoc(kv, conversationId)).doc)) : await readBotState(kv, conversationId) ?? "{}");
    if (input.op === undefined) {
      if (input.clear) {
        await locked(() => (here ? clearBotMemoryFor(kv, conversationId, null) : clearBotState(kv, conversationId)));
      } else if (input.value !== undefined) {
        let value: unknown;
        try { value = JSON.parse(input.value); } catch { throw invalid("value must be a JSON object"); }
        if (!value || typeof value !== "object" || Array.isArray(value) || new TextEncoder().encode(input.value).byteLength > 4096) throw invalid("value must be a JSON object no larger than 4 KB");
        if (here) {
          await locked(async () => syncLegacyBotState(kv, conversationId, await replaceBotMemoryFor(kv, conversationId, value as Record<string, unknown>, null)));
          return { conversationId, state: await stateNow() };
        }
        await locked(async () => {
          const prior = await readBotMemoryDoc(kv, conversationId);
          const now = Date.now();
          const keys: Record<string, BotMemoryEntry> = {};
          for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (v !== null && v !== undefined) keys[k] = { value: v, updatedAt: now, ...(prior.keys[k]?.kind ? { kind: prior.keys[k].kind } : {}) };
          await writeBotMemoryDoc(kv, conversationId, { v: 2, keys, ...(prior.seen ? { seen: prior.seen } : {}), updatedAt: now });
          // Older readers (and the loop's prompt) take the legacy key as the object itself.
          await kv.set(botStateKey(conversationId), value);
        });
      }
      return { conversationId, state: await stateNow() };
    }
    const op = input.op;
    if (!BOT_STATE_OPS.includes(op)) throw invalid(`op must be one of ${BOT_STATE_OPS.join(", ")}`);
    const key = trimmed(input.key, 120);
    const keys = input.keys === undefined ? undefined : Array.isArray(input.keys) && input.keys.length <= 100 && input.keys.every((k) => typeof k === "string" && k.trim() && k.length <= 120) ? input.keys.map((k) => k.trim()) : undefined;
    if (input.keys !== undefined && !keys) throw invalid("keys must be a list of at most 100 key names (1 to 120 characters each)");
    const extra: Record<string, unknown> = {};
    let doc: BotMemoryDoc;
    switch (op) {
      case "get":
      case "list": {
        const seen = view(await readBotMemoryDoc(kv, conversationId));
        doc = seen.doc;
        if (here && seen.walled.length) extra.customs = botMemCustomsNote(seen.walled, here.id);
        if (op === "get" && (key || keys)) {
          const wanted = keys ?? [key!];
          extra.entries = Object.fromEntries(wanted.filter((k) => k in doc.keys).map((k) => [k, doc.keys[k]]));
          if (key && !keys) {
            extra.key = key;
            extra.found = key in doc.keys;
            if (key in doc.keys) extra.entryValue = doc.keys[key].value;
          }
        }
        if (op === "list") {
          const prefix = typeof input.prefix === "string" ? input.prefix : "";
          extra.keys = Object.entries(doc.keys)
            .filter(([k]) => k.startsWith(prefix))
            .map(([k, e]) => ({ key: k, updatedAt: e.updatedAt, ...(e.kind ? { kind: e.kind } : {}), ...(e.ttlMs ? { ttlMs: e.ttlMs } : {}), preview: previewValue(e.value) }));
          extra.seenSets = Object.entries(doc.seen ?? {}).map(([name, list]) => ({ set: name, count: list.length }));
        }
        break;
      }
      case "set": {
        if (!key) throw invalid("key is required to set a memory entry");
        if (input.entryValue === undefined) throw invalid("entryValue is required (null deletes the key)");
        if (jsonSize(input.entryValue) > MAX_MEMORY_VALUE_BYTES) throw invalid(`entryValue must be JSON of at most ${MAX_MEMORY_VALUE_BYTES / 1024} KB`);
        if (input.kind !== undefined && !MEMORY_KINDS.includes(input.kind)) throw invalid(`kind must be one of ${MEMORY_KINDS.join(", ")}`);
        if (input.ttlMs !== undefined && (typeof input.ttlMs !== "number" || !Number.isInteger(input.ttlMs) || input.ttlMs < 1000 || input.ttlMs > MAX_MEMORY_TTL_MS)) throw invalid("ttlMs must be a whole number of milliseconds from 1000 to 31536000000");
        doc = await locked(() => setBotMemoryEntry(kv, conversationId, key, input.entryValue, { ...(input.kind ? { kind: input.kind } : {}), ...(input.ttlMs ? { ttlMs: input.ttlMs } : {}), ...writeAs }));
        extra.key = key;
        break;
      }
      case "patch": {
        let patch: unknown = input.entryValue;
        if (patch === undefined && typeof input.value === "string") {
          try { patch = JSON.parse(input.value); } catch { throw invalid("value must be JSON text of an object"); }
        }
        if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw invalid("patch needs entryValue (or value) as an object of keys to set; null deletes a key");
        if (Object.keys(patch).length > 100 || jsonSize(patch) > MAX_MEMORY_VALUE_BYTES) throw invalid(`a patch sets at most 100 keys in at most ${MAX_MEMORY_VALUE_BYTES / 1024} KB`);
        doc = await locked(() => patchBotMemoryObject(kv, conversationId, patch as Record<string, unknown>, Date.now(), here ? null : undefined));
        extra.patched = Object.keys(patch);
        break;
      }
      case "delete": {
        const wanted = keys ?? (key ? [key] : []);
        if (!wanted.length) throw invalid("key or keys is required to delete");
        const deleted: string[] = [];
        await locked(async () => {
          for (const k of wanted) if (await deleteBotMemoryEntry(kv, conversationId, k, undefined, undefined, writeAs)) deleted.push(k);
        });
        extra.deleted = deleted;
        doc = await readBotMemoryDoc(kv, conversationId);
        break;
      }
      case "clear": {
        await locked(() => (here ? clearBotMemoryFor(kv, conversationId, null) : clearBotState(kv, conversationId)));
        doc = await readBotMemoryDoc(kv, conversationId);
        break;
      }
      case "seen": {
        const setName = trimmed(input.set, 80) ?? "default";
        if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 500 || input.ids.some((x) => typeof x !== "string" || !x.trim() || x.length > 200)) {
          throw invalid("ids must be a list of 1 to 500 ids (at most 200 characters each)");
        }
        const ids = input.ids as string[];
        const r = input.dryRun === true
          ? await markBotSeenIds(kv, conversationId, setName, ids, { dryRun: true })
          : await locked(() => markBotSeenIds(kv, conversationId, setName, ids));
        Object.assign(extra, { set: setName, ...r, ...(input.dryRun === true ? { dryRun: true } : {}) });
        doc = await readBotMemoryDoc(kv, conversationId);
        break;
      }
    }
    if (op !== "get" && op !== "list" && !(op === "seen" && input.dryRun === true)) await syncLegacyBotState(kv, conversationId, doc);
    // What it answers is what the hallway reads (with the lab on): never a value kept in a Room, nor the Rooms' `others`.
    const shown = op === "get" || op === "list" ? doc : view(doc).doc;
    return { conversationId, op, ...extra, value: flattenBotMemory(shown), doc: shown, state: await stateNow() };
  },

  /** Fire one of a bot's triggers (or a webhook / event aimed at it); see `fireBotTrigger`. */
  async "agent.bot.trigger.v1"(input: BotTriggerInput, ctx: WorkerCtx) {
    // the Agent itself waking its Stream companions (its own schedule, or the Stream view right after a post)
    // (it names no bot: a firing aimed at one bot with that event name is an ordinary event firing)
    if (typeof input?.event === "string" && input.event.trim() === STREAM_SWEEP_EVENT && !input.conversationId && !input.botId) return streamWake(input, ctx);
    // the Agent's own schedule repairing run health stamps (names no bot either)
    if (typeof input?.event === "string" && input.event.trim() === HEALTH_SWEEP_EVENT && !input.conversationId && !input.botId) return healthSweep(ctx);
    // the declared failure alert, run by the host once its gates allow: the activity is the whole effect, so this is a ping
    if (typeof input?.event === "string" && input.event.trim() === HEALTH_ALERT_EVENT && !input.conversationId && !input.botId) return { fired: false, conversationId: "", reason: "alert ping" };
    if (input?.triggerId === LOOK_TRIGGER_ID) return botLook(input, ctx);
    return fireBotTrigger(input, ctx);
  },

  /**
   * A bot's work, headless (docs/design/company-and-federation.md § 2): `run` a task this host claimed, `start` / `post` /
   * `decline` what waits for the owner, read the bots' `mail`, or run a `personal` board's task. The host's router starts it
   * as the Agent; nothing in the input is trusted beyond ids: the task, who assigned it and the bot's registration are read
   * from the portal, and the work gate (core/work.ts) decides.
   */
  async "agent.bot.work.v1"(input: BotWorkInput, ctx: WorkerCtx) {
    return botWork(input, ctx);
  },

  /**
   * List, retry, discard or reconcile bot runs that failed for good, and recover a bot's orphaned idempotency keys. A retry
   * runs the kept prompt on its bot again (an open circuit does not stop it), once: it claims the entry atomically, is
   * fenced to its run under the bot's claim, and settles the entry only while it still owns it.
   */
  async "agent.bot.deadletter.v1"(input: BotDeadLetterInput, ctx: WorkerCtx): Promise<BotDeadLetterOutput> {
    const op = input?.op ?? "list";
    if (!["list", "get", "retry", "discard", "reconcile", "inspect_retry", "keys", "recover_key", "import_legacy"].includes(op)) throw invalid("op must be list, get, retry, discard, reconcile, inspect_retry, keys, recover_key or import_legacy");
    const kv = createWorkerPlatform(ctx).store;
    const exactEvidence = async (entry: DeadLetterEntry) => {
      const binding = deadLetterEvidence(entry);
      if (entry.legacy || !binding || !binding.attemptId || !binding.runId ||
        entry.retryAttempt?.runId !== binding.runId ||
        (entry.outcomeUnknown?.runId && entry.outcomeUnknown.runId !== binding.runId)) return;
      // Reading this projection must not perform run-store recovery or expose trace contents.
      const run = await kv.get<Run>(K.run(binding.runId));
      const current = await getDeadLetter(kv, entry.id, { repairDeleted: false });
      if (current && !current.legacy && current.conversationId === entry.conversationId && sameDeadLetterEvidence(current, binding) &&
        run?.id === binding.runId && run.conversationId === entry.conversationId && run.triggerSource === `deadletter:${entry.id}`) {
        return { binding: { attemptId: binding.attemptId, runId: binding.runId, unknownAt: binding.unknownAt },
          startedAt: run.startedAt, status: run.status };
      }
    };
    if (op === "inspect_retry") {
      const id = trimmed(input.id, 200);
      if (!id) throw invalid("id is required to inspect a retry.");
      const entry = await getDeadLetter(kv, id, { repairDeleted: false });
      if (!entry || (input.conversationId !== undefined && entry.conversationId !== input.conversationId)) {
        throw notFound("That retry is unavailable.");
      }
      const evidence = await exactEvidence(entry);
      return { entries: [], retryEvidence: evidence ? { available: true, ...evidence } : { available: false } };
    }
    // One entry by id, looked up directly (never through the capped list): kept here, or by an older version (`legacy`).
    if (op === "get") {
      const id = trimmed(input.id, 200);
      if (!id) throw invalid("id is required to get a dead letter");
      const entry = await getDeadLetter(kv, id);
      if (!entry) throw notFound(`There is no dead letter ${id}.`);
      return { entries: [entry] };
    }
    // Explicit recovery: only on the caller's word that no older version still writes (see `importLegacyDeadLetters`).
    if (op === "import_legacy") {
      const legacyImport = await importLegacyDeadLetters(kv, { oldWritersStopped: input.oldWritersStopped === true });
      return { entries: await listDeadLetters(kv, { limit: 200 }), legacyImport };
    }
    if (op === "list") {
      if (input.status !== undefined && !["pending", "retrying", "resolved", "discarded"].includes(input.status)) throw invalid("status must be pending, retrying, resolved or discarded");
      return { entries: await listDeadLetters(kv, { conversationId: trimmed(input.conversationId, 200), status: input.status, limit: input.limit }) };
    }
    if (op === "keys" || op === "recover_key") {
      const conversationId = trimmed(input.conversationId, 200);
      if (!conversationId) throw invalid(`conversationId is required for ${op}`);
      if (op === "keys") return { entries: [], keys: (await listPendingTriggerIdempotency(kv, conversationId, Date.now())).map(({ result: _r, settledAt: _s, ...k }) => k) };
      // a caller's key is kept as `<caller>/<key>` (fireBotTrigger)
      const key = trimmed(input.key, MAX_IDEMPOTENCY_KEY + 120);
      if (!key) throw invalid("key is required for recover_key");
      if (input.keyDecision !== undefined && input.keyDecision !== "ran" && input.keyDecision !== "rerun") throw invalid("keyDecision must be ran or rerun");
      const r = await recoverTriggerIdempotency(kv, conversationId, key, Date.now(), input.keyDecision ? { decision: input.keyDecision } : {});
      return {
        entries: [],
        keyRecovery: { ...r },
        ...(r.status === "unknown"
          ? {
              needsDecision: r.legacy
                ? "An older version claimed this key without recording which firing took it, so whether its event ran is unknown. Check what it did, then recover the key with keyDecision ran or rerun."
                : r.deadLetterId
                  ? `The key's firing was being held as dead letter ${r.deadLetterId}, which is not there. Check whether the event was handled, then recover the key with keyDecision ran or rerun.`
                  : "The key's run ended without settling it, and what it did is unknown. Check what it did, then recover the key with keyDecision ran or rerun.",
            }
          : {}),
      };
    }
    const id = trimmed(input.id, 200);
    if (!id) throw invalid(`id is required to ${op} a dead letter`);
    const entry = await getDeadLetter(kv, id, { repairDeleted: !(op === "reconcile" && input.decision) });
    if (!entry) throw notFound(`There is no dead letter ${id}.`);
    if (op === "discard") {
      const discarded = await discardDeadLetter(kv, id);
      return { entries: discarded ? [discarded] : [], discarded: true };
    }
    if (op === "reconcile") {
      if (input.decision !== undefined && !["resolved", "pending", "discarded"].includes(input.decision)) throw invalid("decision must be resolved, pending or discarded");
      const reviewed = input.reviewedRetry;
      if (input.decision) {
        if (!reviewed || typeof reviewed.attemptId !== "string" || !reviewed.attemptId ||
          typeof reviewed.runId !== "string" || !reviewed.runId || !Number.isSafeInteger(reviewed.unknownAt)) {
          throw invalid("Inspect and review the exact uncertain retry before recording a decision.");
        }
        if (!(await exactEvidence(entry)) || !sameDeadLetterEvidence(entry, reviewed)) {
          throw Object.assign(new Error("The reviewed retry changed or its exact trace is unavailable. Nothing was changed."), {
            code: "conflict", detail: { reason: "retry_review_changed", deadLetterId: id },
          });
        }
      }
      const r = await reconcileDeadLetterRetry(kv, id, Date.now(), input.decision ? { decision: input.decision, reviewed } : {});
      if (r.status === "changed") throw Object.assign(new Error("The reviewed retry changed. Nothing was changed."), {
        code: "conflict", detail: { reason: "retry_review_changed", deadLetterId: id },
      });
      if (r.status === "held") throw Object.assign(new Error("That retry may still be starting, or its run still holds the bot. Wait, or recover the bot in the bot's settings first."), { code: "conflict", detail: { reason: "retry_held", deadLetterId: id } });
      if (!("entry" in r)) throw r.status === "not_found" ? notFound(`There is no dead letter ${id}.`) : invalid("That dead letter is not being retried; there is nothing to reconcile.");
      return {
        entries: [r.entry],
        ...(r.status === "unknown" ? { needsDecision: "The retry's run ended without recording what it did. Use inspect_retry and have the person review its evidence before passing reviewedRetry with a decision." } : {}),
      };
    }
    // Claimed atomically: of two retries at once, one runs and the other is refused.
    const claim = await claimDeadLetterRetry(kv, id, Date.now(), newId);
    if (!claim.ok) {
      if (claim.reason === "not_found") throw notFound(`There is no dead letter ${id}.`);
      if (claim.reason === "retrying") throw Object.assign(new Error("That dead letter is already being retried."), { code: "conflict", detail: { reason: "retry_in_progress", deadLetterId: id } });
      throw invalid(`That dead letter is ${claim.reason}; there is nothing to retry.`);
    }
    const { attemptId } = claim;
    const attempts = claim.entry.attempts;
    // The entry is updated before the bot's claim is settled, however the turn ended (`AskInternal.followUp`), and only
    // while this retry still owns it: a discard or another retry's result stands.
    const settle = async (outcome: AskOutcome | undefined, failure: unknown) => {
      const run = outcome?.turn.run;
      const current = async () => await getDeadLetter(kv, id);
      // Discarded or recovered before its run started: nothing ran, and the entry is no longer this retry's.
      if (errCode(failure) === "admission_revoked") {
        const now = await current();
        return { entries: now ? [now] : [] };
      }
      // Never reached a run (the bot was busy, or a check before the turn refused it): given back untouched.
      if (!run && !keptClaimOf(failure)) {
        await releaseDeadLetterRetry(kv, id, attemptId);
        throw failure;
      }
      const unknown = keptClaimOf(failure)?.outcomeUnknown === true || outcome?.turn.botOutcomeUnknown === true;
      const runInfo = run ? { lastRunId: run.id } : {};
      const reason = failure ? errMessage(failure) : run?.status === "stopped" ? "The retry was stopped before it finished." : run?.error ?? `The run ended as ${run?.status ?? "failed"}.`;
      // Resolved only on a run that ended well. A stopped or failed one waits again; one whose outcome is unknown stays
      // `retrying` for a person to decide (`reconcile`), never retried by itself.
      const patch: Partial<DeadLetterEntry> = unknown
        ? { attempts: attempts + 1, ...runInfo, outcomeUnknown: { at: Date.now(), ...(run ? { runId: run.id } : {}), error: reason.slice(0, 2000) } }
        : !failure && run?.status === "done"
          ? { status: "resolved", attempts: attempts + 1, ...runInfo }
          : { status: "pending", attempts: attempts + 1, error: reason.slice(0, 2000), errorClass: errorClassOf(failure, run), failedAt: Date.now(), ...runInfo };
      let updated: DeadLetterEntry | undefined;
      try {
        updated = await settleRetryingDeadLetter(kv, id, patch, attemptId);
      } catch (e) {
        // Finished by the claim's recovery while this retry still owns the entry (a later discard or retry stands).
        throw withRepair(e, { retry: { deadLetterId: id, patch, attemptId } });
      }
      return { entries: updated ? [updated] : [], ...(run ? { runId: run.id, status: run.status } : {}) };
    };
    let result: Awaited<ReturnType<typeof settle>> | undefined;
    let followed = false;
    try {
      await executeAsk(ctx, { prompt: entry.prompt, conversationId: entry.conversationId, mustExist: true, triggerSource: `deadletter:${entry.id}` }, {
        manual: true,
        followUp: async (outcome, failure) => {
          followed = true;
          result = await settle(outcome, failure);
        },
        followUpInfo: { kind: "dead_letter_retry", source: `deadletter:${entry.id}`, deadLetterId: entry.id },
        admission: { record: { deadLetterRetry: { deadLetterId: id, attemptId } }, admit: (runId: string) => admitDeadLetterRetry(kv, id, attemptId, runId) },
      });
    } catch (e) {
      // A turn that threw was recorded by its follow-up. A follow-up that failed part way is not repeated: its claim was
      // sealed with what it left undone.
      if (result) return result;
      if (followed) throw e;
      return settle(undefined, e);
    }
    return result!;
  },

  /**
   * The Bot Test Bench: run a bot once against a sandbox copy of itself, with a trigger, payload, prompt or one of its
   * test cases, and report what it would do. Nothing is written: not its chat, health, limits, ledger or memory.
   */
  async "agent.bot.test.v1"(input: BotTestInput & { conversationId?: string }, ctx: WorkerCtx): Promise<BotTestOutput> {
    const botId = trimmed(input?.botId ?? input?.conversationId, 200);
    if (!botId) throw invalid("botId is required");
    if (input.triggerId !== undefined && (typeof input.triggerId !== "string" || !input.triggerId || input.triggerId.length > BOT_LIMITS.id)) throw invalid(`triggerId must be a trigger id of at most ${BOT_LIMITS.id} characters`);
    if (input.kind !== undefined && !isBotTriggerKind(input.kind)) throw invalid("kind must be schedule, event, webhook, heartbeat or mention");
    if (input.event !== undefined && (typeof input.event !== "string" || input.event.length > 120)) throw invalid("event must be text of at most 120 characters");
    if (input.prompt !== undefined && (typeof input.prompt !== "string" || input.prompt.length > MAX_PROMPT)) throw invalid("prompt is too long (100,000 characters at most)");
    if (input.model !== undefined && (typeof input.model !== "string" || input.model.length > BOT_LIMITS.model)) throw invalid(`model must be at most ${BOT_LIMITS.model} characters`);
    if (input.testCaseId !== undefined && (typeof input.testCaseId !== "string" || !input.testCaseId || input.testCaseId.length > BOT_LIMITS.id)) throw invalid("testCaseId must be a test case id");
    if (input.stateOverlay !== undefined && (!input.stateOverlay || typeof input.stateOverlay !== "object" || Array.isArray(input.stateOverlay) || jsonSize(input.stateOverlay) > MAX_MEMORY_VALUE_BYTES)) {
      throw invalid(`stateOverlay must be a JSON object of at most ${MAX_MEMORY_VALUE_BYTES / 1024} KB`);
    }
    const payload = parseTriggerPayload(input.payload);
    if (!payload.ok) throw invalid(payload.error);
    const platform = createWorkerPlatform(ctx);
    const conv = await new AgentStore(platform.store).getConversation(botId);
    if (!conv?.bot) throw notFound("That bot does not exist.", { conversation: botId });
    if (input.testCaseId && !conv.botTestCases?.some((t) => t.id === input.testCaseId)) throw notFound("That bot has no such test case.", { conversation: botId, testCase: input.testCaseId });
    const cfg = readSettings(ctx.settings);
    const model = trimmed(input.model, BOT_LIMITS.model) ?? conv.botTriageModel ?? conv.botModel ?? cfg.model ?? undefined;
    const { provider, model: modelId } = parseModelKey(model);
    const used = await ctx.cap("model", "models", {}).then((m) => modelFor(asModels(m), provider, modelId)).catch(() => undefined), contextWindow = used?.contextWindow;
    const stepCap = conv.botMaxSteps ? clampInt(conv.botMaxSteps, 1, 200, 100) : Math.min(100, cfg.maxSteps);
    const baseOpts: Partial<RunOptions> = {
      ...(await personZone(platform.store)),
      mode: effectiveMode(cfg.mode, undefined, conv),
      provider,
      model: modelId,
      primaryModel: conv.botModel ?? cfg.model ?? undefined,
      research: cfg.research,
      labsStain: cfg.labsStain,
      ...wakeOptions(ctx, cfg),
      ...boardOptions(cfg, { model: used?.id }),
      fanoutConcurrency: cfg.fanoutConcurrency,
      maxSteps: stepCap,
      thinking: conv.botThinking ?? cfg.thinking,
      contextWindow,
      tokenBudget: typeof conv.botTokenBudget === "number" ? conv.botTokenBudget : cfg.tokenBudget,
      costBudgetUsd: cfg.costBudgetUsd, modelPrices: cfg.modelPrices, ...easyOptions(cfg),
      autoCompact: cfg.autoCompact,
      memoryConfig: cfg.memoryConfig,
      context: { workspace: ctx.context?.workspace, project: ctx.context?.project, org: ctx.context?.org, ...(await backgroundRoomFields(platform.store)) },
      origin: "worker",
      ...backupOptions(trimmed(conv.botFallbackModel, BOT_LIMITS.model), cfg.fallbackModel),
    };
    // The action has two minutes; the test stops a little before so it can still report what it saw.
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), BOT_TEST_LIMIT_MS);
    try {
      return await runBotSandboxTest(platform, conv, { ...input, botId }, baseOpts, ac.signal);
    } finally {
      clearTimeout(timer);
    }
  },

  /** A bot's run ledger (newest first) with its health and telemetry, and when its schedule triggers fire next. */
  async "agent.bot.runs.v1"(input: { botId?: string; conversationId?: string; limit?: number; status?: RunStatus; includeDryRun?: boolean }, ctx: WorkerCtx) {
    const botId = trimmed(input?.botId ?? input?.conversationId, 200);
    if (!botId) throw invalid("botId is required");
    if (input.status !== undefined && !RUN_STATUSES.includes(input.status)) throw invalid(`status must be one of ${RUN_STATUSES.join(", ")}`);
    if (input.includeDryRun !== undefined && typeof input.includeDryRun !== "boolean") throw invalid("includeDryRun must be true or false");
    const kv = createWorkerPlatform(ctx).store;
    const conv = await new AgentStore(kv).getConversation(botId);
    if (!conv?.bot) throw notFound("That bot does not exist.", { conversation: botId });
    const allWithDry = await listBotRunLedger(kv, botId, { limit: 200, includeDryRun: true });
    const limit = clampInt(input.limit, 1, 200, 50);
    const entries = allWithDry
      .filter((e) => (input.includeDryRun === true || !e.dryRun) && (input.status === undefined || e.status === input.status))
      .slice(0, limit);
    const all = allWithDry.filter((e) => !e.dryRun);
    const now = Date.now();
    const nextRuns = (conv.botTriggers ?? [])
      .filter((t) => t.kind === "schedule" && t.enabled && t.scheduleHint)
      .map((t) => ({ triggerId: t.id, label: t.label, ...(t.timeZone ? { timeZone: t.timeZone } : {}), at: previewScheduleRuns(t.scheduleHint, t.timeZone, now, 3) }));
    return { conversationId: botId, title: conv.title, entries, health: rollupBotHealth(conv.botHealth, all), ...(nextRuns.length ? { nextRuns } : {}) };
  },

  /**
   * Fire a past run of a bot again, as it was: the same trigger and the exact payload it got (kept for its 50 most recent
   * triggered runs), or the same event or prompt. A fresh idempotency key; the runs-per-hour limit and circuit apply.
   */
  async "agent.bot.replay.v1"(input: { botId?: string; conversationId?: string; runId?: string; dryRun?: boolean }, ctx: WorkerCtx) {
    const botId = trimmed(input?.botId ?? input?.conversationId, 200);
    if (!botId) throw invalid("botId is required");
    const runId = trimmed(input.runId, 200);
    if (!runId) throw invalid("runId is required (a run from the bot's ledger)");
    if (input.dryRun !== undefined && typeof input.dryRun !== "boolean") throw invalid("dryRun must be true or false");
    const kv = createWorkerPlatform(ctx).store;
    const store = new AgentStore(kv);
    const conv = await store.getConversation(botId);
    if (!conv?.bot) throw notFound("That bot does not exist.", { conversation: botId });
    const entry = await findBotRunEntry(kv, botId, runId);
    if (!entry) throw notFound("That run is not in the bot's ledger.", { conversation: botId, run: runId });
    const payload = entry.payloadRef ? await readBotRunPayload(kv, entry.runId) : undefined;
    const triggerExists = !!entry.triggerId && !!conv.botTriggers?.some((t) => t.id === entry.triggerId);
    const event = entry.source.startsWith("event:") ? entry.source.slice("event:".length) : undefined;
    const firing: BotTriggerInput = { conversationId: botId, ...(payload ? { payload } : {}), ...(input.dryRun ? { dryRun: true } : {}), idempotencyKey: `replay:${runId}:${Date.now()}` };
    if (triggerExists) firing.triggerId = entry.triggerId;
    else if (event) firing.event = event;
    if (!triggerExists) {
      const prompt = (await store.getRun(entry.runId).catch(() => undefined))?.prompt?.trim();
      if (!prompt && !event) throw invalid("That run's trigger and prompt are no longer kept, so it cannot be replayed.");
      if (prompt) firing.prompt = prompt.slice(0, MAX_PROMPT);
    }
    const out = await fireBotTrigger(firing, ctx, { replayOf: runId });
    return { ...out, replayOf: runId, exact: !entry.payloadRef || payload !== undefined };
  },

  /** Bots as a portable `mini.bot-pack/v2` pack: settings, triggers, handoffs between them, test cases, optionally memory. */
  async "agent.bot.export.v1"(input: { botIds?: string[]; includeTests?: boolean; includeState?: boolean }, ctx: WorkerCtx) {
    if (input?.botIds !== undefined && (!Array.isArray(input.botIds) || input.botIds.length > 50 || input.botIds.some((x) => typeof x !== "string" || !x.trim()))) throw invalid("botIds must be a list of at most 50 bot ids");
    const kv = createWorkerPlatform(ctx).store;
    const store = new AgentStore(kv);
    const ids = input?.botIds?.length ? [...new Set(input.botIds.map((x) => x.trim()))] : (await store.listConversations()).filter((c) => c.bot && !c.archived).map((c) => c.id);
    const bots = (await Promise.all(ids.map((id) => store.getConversation(id).catch(() => undefined)))).filter((c): c is Conversation => !!c?.bot);
    if (input?.botIds?.length && bots.length !== ids.length) throw notFound("Some of those bots do not exist.", { missing: ids.filter((id) => !bots.some((b) => b.id === id)) });
    let states: Record<string, Record<string, unknown>> | undefined;
    if (input?.includeState === true) {
      states = {};
      // Customs (labs), round sixty-three: with the lab on, a pack another caller exports carries only the shared values.
      const [room, reads] = await Promise.all([
        backgroundRoom(kv),
        Promise.all(bots.map((b) => readBotMemoryDoc(kv, b.id))),
      ]);
      for (let i = 0; i < bots.length; i++) {
        const b = bots[i];
        const doc = room ? botMemoryFor(reads[i], room.id).doc : reads[i];
        const flat = Object.fromEntries(Object.entries(doc.keys).map(([k, e]) => [k, e.value]));
        if (Object.keys(flat).length && jsonSize(flat) <= MAX_LEGACY_STATE_BYTES) states[b.id] = flat;
      }
    }
    const pack = exportBotPack(bots, { ...(states ? { states } : {}), includeTests: input?.includeTests !== false });
    return { pack, count: pack.bots.length };
  },

  /**
   * Import a `.bot.json` pack (`mini.bot-pack/v2`, or a Builder v1 pack or bot). Bots matching an existing one by title
   * update it; others are made. With `dryRun` it only returns the plan: what it would make or change and the action
   * scopes each bot would gain. Nothing is imported when any bot is invalid.
   */
  async "agent.bot.import.v1"(input: { pack?: unknown; dryRun?: boolean }, ctx: WorkerCtx) {
    if (input?.pack === undefined || input.pack === null) throw invalid("pack is required (a .bot.json object or its JSON text)");
    if (jsonSize(input.pack) > MAX_PACK_BYTES) throw invalid(`pack must be at most ${MAX_PACK_BYTES / 1024} KB`);
    if (input.dryRun !== undefined && typeof input.dryRun !== "boolean") throw invalid("dryRun must be true or false");
    const kv = createWorkerPlatform(ctx).store;
    const store = new AgentStore(kv, { onDeleted: boardForgetter(kv, (action, input) => ctx.invoke(action, input)) });
    const summaries = (await store.listConversations()).filter((c) => c.bot);
    const existing = (await Promise.all(summaries.map((c) => store.getConversation(c.id).catch(() => undefined)))).filter((c): c is Conversation => !!c?.bot);
    const result = importBotPack(input.pack, { existing, newId: (prefix) => (prefix === "bot" ? `bot_${globalThis.crypto.randomUUID()}` : newId(prefix)) });
    const dryRun = input.dryRun === true;
    if (!result.ok) return { ok: false, dryRun, errors: result.errors };
    const starterStateKeys = Object.fromEntries(Object.entries(result.starterStates).map(([id, st]) => [id, Object.keys(st)]));
    if (dryRun) return { ok: true, dryRun: true, plan: result.plan, warnings: result.warnings, starterStateKeys };
    // Only the owner changes a bot that is here: an app or an agent would rewrite its instructions, mode and triggers, and
    // the owner's own schedules would then run its words as the owner's. New bots it may import, their triggers marked as its.
    const by = notOwner(ctx);
    const updates = result.plan.filter((p) => p.action !== "create");
    if (by && updates.length) {
      throw Object.assign(new Error("Only you can change a bot that is already here: import this pack on the Agent's Bots page, or import it as new bots."), { code: "forbidden", detail: { reason: "owner_only", bots: updates.map((p) => p.botId) } });
    }
    if (by) for (const conv of result.conversations) if (conv.botTriggers?.length) conv.botTriggers = markTriggerMaker(conv.botTriggers, by);
    // every bot of the pack or none (`BotImportError`, a conflict, names the bot that stopped it)
    await writeBotImport({
      create: (conv) => store.saveConversation(conv),
      update: (id, fn) => updateBotRecord(store, id, (c) => (fn(c) ? undefined : false)),
      remove: (id) => store.deleteConversation(id),
    }, result);
    const seeded: string[] = [];
    for (const [botId, state] of Object.entries(result.starterStates)) {
      // Starter memory only goes into a bot that has none: an import never overwrites what a bot learned.
      const doc = await readBotMemoryDoc(kv, botId);
      if (Object.keys(doc.keys).length) continue;
      await store.withBotLock(botId, async () => {
        const next = await patchBotMemoryObject(kv, botId, state);
        await syncLegacyBotState(kv, botId, next);
      }, true).then(() => seeded.push(botId), () => undefined);
    }
    // the imported bots' schedules are host schedules from now on (they fire with no window open)
    if (result.conversations.some((c) => c.botTriggers?.some((t) => t.kind === "schedule"))) await syncSchedulesAfter(ctx, store);
    return { ok: true, dryRun: false, plan: result.plan, warnings: result.warnings, starterStateKeys, imported: result.conversations.length, seeded };
  },

  /** Copy a chat, up to an item, into a new one. The source is left as it is. */
  async "agent.chat.fork.v1"(input: ChatForkInput, ctx: WorkerCtx): Promise<ChatForkOutput> {
    const conversationId = trimmed(input?.conversationId, 200);
    if (!conversationId) throw invalid("conversationId is required");
    if (input.itemId !== undefined && (typeof input.itemId !== "string" || !input.itemId || input.itemId.length > 200)) throw invalid("itemId must be an item id of the chat");
    if (input.title !== undefined && (typeof input.title !== "string" || input.title.length > 120)) throw invalid("title must be at most 120 characters");
    const { moment } = input;
    if (moment !== undefined && (input.itemId !== undefined || typeof moment?.task !== "string" || typeof moment.id !== "string" || moment.task.length > 200 || moment.id.length > 200)) throw invalid("moment is {task, id}, without itemId");
    if (moment && !readSettings(ctx.settings).labsLiveBoard) throw invalid("Turn on Live board in Labs to go on from a moment of a board.");
    const kv = createWorkerPlatform(ctx).store, store = new AgentStore(kv);
    const r = moment
      ? await forkAtMoment(store, kv, conversationId, { task: moment.task, moment: moment.id }, { ...(input.title ? { title: input.title } : {}), now: Date.now(), newId })
      : await forkConversation(store, conversationId, { itemId: input.itemId, title: input.title, newId });
    if (!r.ok) {
      if (r.reason === "not_found") throw notFound("That chat does not exist.", { conversation: conversationId });
      if (r.reason === "item_not_found") throw notFound("That chat has no such item.", { conversation: conversationId, item: input.itemId });
      throw invalid(r.reason === "compacted" ? "That part of the chat was summarised when its context filled up; fork from a later message." : `The chat cannot be forked (${r.reason}).`);
    }
    return { conversationId: r.conversation.id, title: r.conversation.title, forkOf: r.forkOf, items: r.conversation.items.length };
  },

  /**
   * A chat as Markdown: its title and day, each turn under who said it, each run's actions as one short line, and the
   * names of what was attached. Only reads: the caller saves the text where it wants it.
   */
  async "agent.chat.export.v1"(input: ChatExportInput, ctx: WorkerCtx): Promise<ChatExportOutput> {
    const conversationId = trimmed(input?.conversationId, 200);
    if (!conversationId) throw invalid("conversationId is required");
    if (input.steps !== undefined && typeof input.steps !== "boolean") throw invalid("steps must be true or false");
    const tz = input.tzOffsetMinutes;
    if (tz !== undefined && (typeof tz !== "number" || !Number.isInteger(tz) || tz < -840 || tz > 840)) throw invalid("tzOffsetMinutes must be a whole number of minutes between -840 and 840");
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const conv = await store.getConversation(conversationId);
    if (!conv) throw notFound("That chat does not exist.", { conversation: conversationId });
    const runs: Record<string, Run> = {};
    for (const it of conv.items) {
      if (it.kind !== "run" || runs[it.runId]) continue;
      const run = await store.getRun(it.runId, { readOnly: true });
      if (run) runs[it.runId] = run;
    }
    return {
      conversationId: conv.id,
      title: conv.title,
      fileName: exportFileName(conv.title),
      markdown: chatMarkdown(conv, runs, { steps: input.steps !== false, date: true, ...(tz !== undefined ? { tzOffsetMinutes: tz } : {}) }),
      messages: conv.items.filter((it) => it.kind === "user").length + (conv.brought?.turns.filter((t) => t.who === "you").length ?? 0),
      answers: conv.items.filter((it) => it.kind === "run").length + (conv.brought?.turns.filter((t) => t.who === "them").length ?? 0),
    };
  },

  async "agent.ask.v1"(input: AskInput, ctx: WorkerCtx): Promise<AskOutput> {
    const own = await ownerExtras(input, ctx);
    const gate = await askGate(input, ctx).catch(async (e) => {
      await releaseAskRun(ctx, own.runId);
      throw e;
    });
    // waits for the owner's Start: nothing ran (no run id), and it is on the Work page
    if ("answer" in gate) {
      await releaseAskRun(ctx, own.runId);
      return { ...gate.answer, runId: "", steps: 0 };
    }
    const outcome = await executeAsk(ctx, gate.run, { trust: gate.trust, scheduled: gate.scheduled, ...own }).catch((e) => {
      if (errCode(e) === "window_duplicate") return undefined;
      throw e;
    }).finally(() => releaseAskRun(ctx, own.runId));
    if (!outcome) return { ...duplicateAsk(gate.run.conversationId ?? ""), runId: "", steps: 0 };
    const { turn: r, timedOut, handoffs, healthWarning } = outcome;
    // A chat that another app starts is one it may go on in.
    if (isAnotherApp(ctx.actor) && !gate.run.conversationId) await ctx.cap("storage.kv", "set", { key: K.askedBy(r.conversation.id), value: (ctx.actor as { appId?: string }).appId });
    if (r.run.status === "error") {
      throw Object.assign(new Error(r.run.error ?? "The agent run failed."), { code: "upstream_error", detail: { runId: r.run.id } });
    }
    return {
      ...(gate.withhold ? { text: "", resultsHeld: true as const } : { text: withNotice(r.run, (input.live === true && !notOwner(ctx) && saidSince(r.run)) || r.text) }),
      runId: r.run.id,
      conversationId: r.conversation.id,
      status: r.run.status,
      steps: workSteps(r.run),
      // what it wrote goes where its text goes: held results name no files
      ...(gate.withhold ? {} : askFiles(r.run.files)),
      ...(input.dryRun === true ? { dryRun: true as const } : {}),
      ...(handoffs.length ? { handoffs } : {}),
      ...(healthWarning ? { healthWarning } : {}),
      ...(timedOut ? { note: "The run was paused longer than a headless run can wait, so it was stopped." } : {}),
    };
  },

  /**
   * A sub-task for a sub-agent with a clean context (H19). The agent's own loop offers the same thing as its `delegate` tool,
   * with the sub-agent's steps shown under the parent run; this action is for other callers (the CLI, other apps, routines).
   * Every tool call the sub-agent makes goes through the dispatcher under the stricter of the person's mode and `mode`.
   * With `role` the sub-agent plays that role; with `botId` it runs as that bot (its mode, model, instructions and scopes).
   */
  async "agent.delegate.v1"(input: DelegateInput, ctx: WorkerCtx) {
    const r = await runDelegate(ctx, input);
    if (r.status === "error") throw Object.assign(new Error(r.error ?? "The sub-agent failed."), { code: "upstream_error", detail: { runId: r.runId } });
    const { error: _e, ...out } = r;
    return out;
  },

  /**
   * Two to four scoped sub-tasks at once. They run side by side when every one of them is read-only (the stricter of
   * the person's mode, `mode`, the task's own mode, its role's and its bot's), one after the other otherwise. A
   * `tokenBudget` is split evenly between them. One failing sub-task does not stop the others.
   */
  async "agent.delegate.parallel.v1"(input: { tasks?: DelegateInput[]; mode?: string; tokenBudget?: number; maxSteps?: number }, ctx: WorkerCtx) {
    const tasks = Array.isArray(input?.tasks) ? input.tasks : undefined;
    if (!tasks || tasks.length < 2 || tasks.length > MAX_PARALLEL_DELEGATES) throw invalid(`tasks must be a list of 2 to ${MAX_PARALLEL_DELEGATES} sub-tasks`);
    if (input.mode !== undefined && !MODES.includes(input.mode as Mode)) throw invalid("mode must be read, ask, or full");
    if (input.tokenBudget !== undefined) {
      const checked = checkBotBound("tokenBudget", input.tokenBudget);
      if (!checked.ok) throw invalid(checked.error);
    }
    for (const [i, t] of tasks.entries()) {
      if (!t || typeof t !== "object" || typeof t.task !== "string" || !t.task.trim()) throw invalid(`tasks[${i}].task is required`);
      if (t.mode !== undefined && !MODES.includes(t.mode as Mode)) throw invalid(`tasks[${i}].mode must be read, ask, or full`);
    }
    const cfg = readSettings(ctx.settings);
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const share = typeof input.tokenBudget === "number" && input.tokenBudget > 0 ? Math.max(1, Math.floor(input.tokenBudget / tasks.length)) : undefined;
    const specs: DelegateInput[] = tasks.map((t) => ({
      ...t,
      mode: input.mode !== undefined ? stricterMode(stricterMode("full", input.mode), t.mode) : t.mode,
      ...(share !== undefined ? { tokenBudget: Math.min(share, typeof t.tokenBudget === "number" ? t.tokenBudget : share) } : {}),
      ...(input.maxSteps !== undefined && t.maxSteps === undefined ? { maxSteps: input.maxSteps } : {}),
    }));
    // Read-only only when every sub-task is: a bot's or role's own mode counts.
    const modes = await Promise.all(specs.map(async (t) => {
      const bot = t.botId ? await store.getConversation(String(t.botId)).catch(() => undefined) : undefined;
      return stricterMode(effectiveMode(cfg.mode, t.mode, bot?.bot ? bot : undefined), resolveRole(typeof t.role === "string" ? t.role : undefined)?.mode);
    }));
    const parallel = modes.every((m) => m === "read");
    const one = (t: DelegateInput) => runDelegate(ctx, t).catch((e): DelegateResult => ({ report: "", runId: "", status: "error", steps: 0, error: errMessage(e) }));
    const results: DelegateResult[] = [];
    if (parallel) results.push(...(await Promise.all(specs.map(one))));
    else for (const t of specs) results.push(await one(t));
    return {
      parallel,
      ok: results.filter((r) => r.status !== "error").length,
      results: results.map((r, index) => ({ index, task: specs[index].task!.trim().slice(0, 200), ...r })),
      ...(share !== undefined ? { tokenBudgetPerTask: share } : {}),
    };
  },

  /** Stop a run from another app (the Browser's Stop, the CLI). A run in a view ends within ~2 s; a headless run ends at its next step. */
  async "agent.run.cancel.v1"(input: { task?: string }, ctx: WorkerCtx) {
    const found = await findRun(ctx, input?.task);
    if ("result" in found) return found.result;
    const run = found.run;
    await ctx.cap("storage.kv", "set", { key: K.stop(run.id), value: Date.now() });
    return { cancelled: true, runId: run.id, ...(run.origin === "worker" ? { note: "This run has no view, so it ends at its next step." } : {}) };
  },

  /**
   * Pause (or resume) a run from another app (the Browser's Pause, the CLI, a headless caller). The run holds at its next
   * step: `paused: true` is only reported once it has, until then it is `pausing`. A headless run can wait paused for a few
   * minutes at most (its action has a time limit); after that it stops. Steering messages still waiting are kept.
   */
  async "agent.run.pause.v1"(input: { task?: string; resume?: boolean }, ctx: WorkerCtx) {
    const found = await findRun(ctx, input?.task);
    if ("result" in found) return { paused: false, ...found.result, requested: false };
    const run = found.run;
    const resume = input?.resume === true;
    const cmd: RemoteCommand = { cmd: resume ? "resume" : "pause", at: Date.now() };
    await updateKv<RemoteCommand>(createWorkerPlatform(ctx).store, K.ctl(run.id), (cur) => {
      const steers = remoteSteers(cur);
      return steers.length ? { ...cmd, steers } : cmd;
    });
    return resume
      ? { requested: true, paused: false, runId: run.id }
      : { requested: true, paused: run.paused === true, pausing: run.paused !== true, runId: run.id, headless: run.origin === "worker", ...(run.origin === "worker" ? { note: "A headless run can stay paused for a few minutes at most, then it stops." } : {}) };
  },

  /**
   * Steer a running task with a new message (the CLI, Mini's own apps). A headless run takes it at its next step, as if the
   * person had typed it in the composer; a pause or steer still waiting is kept. `id` makes a retried call deliver once.
   * It is the person's word in their own task, so another app starts a task of its own instead (`agent.ask.v1`).
   */
  async "agent.run.steer.v1"(input: { task?: string; text?: string; id?: string; file?: unknown; picture?: unknown }, ctx: WorkerCtx) {
    if (isAnotherApp(ctx.actor)) throw Object.assign(new Error("Only the person can write to a running task. Start one with agent.ask.v1 instead."), { code: "forbidden" });
    const task = trimmed(input?.task, 200);
    if (!task) throw invalid("task is required (the run to steer)");
    const text = typeof input.text === "string" ? input.text.trim() : "";
    if (!text) throw invalid("text is required");
    if (text.length > MAX_STEER) throw invalid(`text is too long (${MAX_STEER.toLocaleString("en-US")} characters at most)`);
    if (input.id !== undefined && (typeof input.id !== "string" || !/^[A-Za-z0-9._:-]{1,100}$/.test(input.id))) throw invalid("id must be letters, digits and . _ : - (at most 100)");
    const file = input.file as { name?: unknown; text?: unknown } | undefined;
    if (file !== undefined && !(file && typeof file === "object" && typeof file.name === "string" && file.name.trim() && file.name.length <= 200 && typeof file.text === "string" && file.text.length <= MAX_STEER_FILE)) throw invalid(`file must be {name, text} (${MAX_STEER_FILE.toLocaleString("en-US")} characters at most)`);
    const picture = input.picture === undefined ? undefined : parsePicture(input.picture);
    if (picture === null) throw invalid(`picture must be {name, type, data}: a PNG, JPEG, WebP or GIF in base64 (${MAX_PICTURE_B64.toLocaleString("en-US")} characters at most)`);
    const found = await findRun(ctx, task);
    if ("result" in found) {
      const { cancelled: _c, ...rest } = found.result;
      return { steered: false, ...rest };
    }
    const run = found.run;
    if (picture && (!readSettings(ctx.settings).labsLiveBoard || !run.liveBoard)) return { steered: false, runId: run.id, reason: "off" };
    if (picture && run.tune?.noPictures) return { steered: false, runId: run.id, reason: "no_pictures" };
    const id = input.id ?? newId("steer"), kv = createWorkerPlatform(ctx).store;
    if (picture) await leavePicture(kv, run.id, id, picture);
    await writeSteer(kv, run.id, { id, text, at: Date.now(), ...(file ? { file: { name: String(file.name).trim(), text: String(file.text) } } : {}), ...(picture ? { picture: picture.name } : {}) });
    // It ended meanwhile: nothing looks at the picture, so nothing keeps it.
    if (picture && "result" in await findRun(ctx, run.id)) { await dropPictures(kv, run.id); return { steered: false, runId: run.id, reason: "already_finished" }; }
    return {
      steered: true,
      runId: run.id,
      id,
      headless: run.origin === "worker",
      ...(run.origin === "worker" ? { note: "The run takes the message at its next step." } : { note: "This run is open in a view; the view takes the message at its next step." }),
    };
  },

  /**
   * Live board (Labs): what the person sets on a chat's own board about the run itself: when it compacts, to compact now, what
   * that keeps, how many helpers work at once, a helper on a card, or one sent away (core/liveboard/tune.ts). The run takes it at
   * its next step and says so in `now.heard`. Only the person and Canvas may ask.
   */
  async "agent.run.tune.v1"(input: Record<string, unknown>, ctx: WorkerCtx) {
    if (!(ctx.actor?.kind === "user" || (ctx.actor?.kind === "app" && ctx.actor.appId === CANVAS_APP_ID))) throw Object.assign(new Error("Only the person can set this, on the board or in the Agent."), { code: "denied" });
    const task = trimmed(input?.task, 200);
    if (!task) throw invalid("task is required (the run to set)");
    if (input.id !== undefined && (typeof input.id !== "string" || !/^[A-Za-z0-9._:-]{1,100}$/.test(input.id))) throw invalid("id must be letters, digits and . _ : - (at most 100)");
    const id = (input.id as string | undefined) ?? newId("tune"), ask = parseTune(input, id, Date.now());
    if ("error" in ask) throw invalid(ask.error);
    if (!readSettings(ctx.settings).labsLiveBoard) return { taken: false, reason: "off" };
    const found = await findRun(ctx, task);
    if ("result" in found) {
      // A stop point or a limit set after a task has ended is for the next one in its chat: look at the plan first, then say go.
      const chats = new AgentStore(createWorkerPlatform(ctx).store), run = ask.gate || ask.spendAt !== undefined ? await chats.getRun(task) : undefined;
      const kept = run && !run.parentRunId ? await chats.modifyConversation(run.conversationId, (conv) => { if (conv.lastRunId !== task) return false; conv.tune = tuneChat(conv.tune, ask); }) : undefined;
      return kept?.lastRunId === task ? { taken: true, runId: task, id, next: true } : { taken: false, runId: task, reason: found.result.reason };
    }
    const store = createWorkerPlatform(ctx).store, child = ask.away ? helperRun(found.run, ask.away) : undefined;
    await leaveTune(store, found.run.id, ask);
    // A helper at work hears its own stop: the run that started it may be between steps for a while.
    if (child) await store.set(K.stop(child), Date.now());
    return { taken: true, runId: found.run.id, id };
  },

  /**
   * Live board (Labs): what people changed on a run's board, sent by Canvas. The run takes the edits at its next tool
   * boundary, as untrusted content. `seen` lists the edit ids taken (an id sent twice is taken once and still listed);
   * a run that has ended keeps none and still lists them, so Canvas stops sending what no longer steers anything.
   */
  async "agent.run.board.v1"(input: { task?: string; link?: string; edits?: unknown }, ctx: WorkerCtx): Promise<{ seen: string[] }> {
    const task = trimmed(input?.task, 200);
    if (!task) throw invalid("task is required (the run the board belongs to)");
    if (!Array.isArray(input.edits)) throw invalid("edits must be a list");
    if (input.edits.length > MAX_EDITS) throw invalid(`edits holds ${MAX_EDITS} at most`);
    if (input.link !== undefined && (typeof input.link !== "string" || input.link.length > 2000)) throw invalid("link must be text (2,000 characters at most)");
    const edits: BoardEdit[] = [];
    for (const raw of input.edits) {
      const edit = parseEdit(raw);
      if ("error" in edit) throw invalid(edit.error);
      edits.push(edit);
    }
    const found = await findRun(ctx, task);
    if ("result" in found) return { seen: [...new Set(edits.map((e) => e.id))] };
    return { seen: await deliverEdits(createWorkerPlatform(ctx).store, found.run.id, edits, input.link) };
  },

  /** Live board (Labs): what the runs of a chat were doing when, so that its board's history can say it and another way can be tried from there. */
  async "agent.run.moments.v1"(input: { conversationId?: string }, ctx: WorkerCtx): Promise<{ moments: MomentRow[] }> {
    if (!(ctx.actor?.kind === "user" || (ctx.actor?.kind === "app" && ctx.actor.appId === CANVAS_APP_ID))) throw Object.assign(new Error("Only the person can look back at this, on the board or in the Agent."), { code: "denied" });
    const conversationId = trimmed(input?.conversationId, 200);
    if (!conversationId) throw invalid("conversationId is required");
    if (!readSettings(ctx.settings).labsLiveBoard) return { moments: [] };
    const kv = createWorkerPlatform(ctx).store, conv = await new AgentStore(kv).getConversation(conversationId);
    return { moments: conv ? await listMoments(kv, conv) : [] };
  },

  /** One run: its status and the plain text of its answer (CR V1: Voice speaks it). */
  async "agent.run.get.v1"(input: { task?: string; card?: boolean; live?: boolean; now?: boolean; startingConversation?: string }, ctx: WorkerCtx) {
    const kv = createWorkerPlatform(ctx).store;
    const store = new AgentStore(kv);
    const id = typeof input?.task === "string" ? input.task : "";
    const starting = input?.card === true && ctx.actor?.kind === "user" &&
      typeof input.startingConversation === "string" && input.startingConversation.length <= 200 &&
      input.startingConversation && id.length <= 200 ? input.startingConversation : undefined;
    let run = id ? await store.getRun(id) : undefined;
    if (!run && id && starting && await kv.get(K.run(id)) === undefined) {
      // A newly saved chat can already refer to its turn before the first run record reaches storage.
      // Only the person's card poll for that exact live pair may report a brief unavailability; a
      // deleted/tombstoned, foreign, ended or stale run remains a normal miss. Storage errors escape.
      const chat = await store.getConversation(starting);
      const last = chat?.items.at(-1);
      const recent = (at: number) => {
        const elapsed = Date.now() - at;
        return elapsed >= 0 && elapsed < 2_000;
      };
      if (chat?.id === starting && !chat.archived && chat.lastStatus === "running" && chat.lastRunId === id &&
          (!chat.projectWorkspace || sameWorkspace(chat.projectWorkspace, ctx.context?.workspace)) &&
          (!chat.project || chat.project === ctx.context?.project) &&
          last?.kind === "run" && last.runId === id && recent(last.at)) {
        if (await kv.get(K.run(id)) === undefined && recent(last.at))
          return { available: false } as { available: false; files?: never; card?: never };
      }
      // The initial save may have won while we checked the chat. Return the real record if so.
      run = await store.getRun(id);
    }
    if (!run || await store.isLeaving(run.conversationId)) throw notFound(`There is no run ${id || "(none given)"}.`);
    const text = run.segments.filter((s): s is { type: "text"; text: string } => s.type === "text").map((s) => s.text).join("\n\n").trim();
    // Held results stay with the owner here as they did in the ask's own answer: the run's id is no way round the rule.
    // Another app has the words of the chats it started; any other run's are the person's (core/app-asks.ts).
    const held = (run.resultsHeld === true && notOwner(ctx) !== undefined) || (isAnotherApp(ctx.actor) && !(await startedChat(kv, ctx.actor as { appId?: string }, run.conversationId)));
    const over = run.status !== "running" && run.status !== "waiting";
    return {
      runId: run.id,
      conversationId: run.conversationId,
      status: run.status,
      ...(run.paused ? { paused: true } : {}),
      ...(held ? { resultsHeld: true as const } : {}),
      ...(over && !held && text ? { text: text.length > 8000 ? `${text.slice(0, 8000)}…` : text } : {}),
      // The person's own window shows an answer as it is written. No app, agent or phone card gets words before the end.
      ...(!over && input?.live === true && ctx.actor?.kind === "user" && saidSince(run) ? { soFar: saidSince(run).slice(0, 8000) } : {}),
      ...(run.error ? { error: run.error } : {}),
      steps: workSteps(run),
      // What it wrote, once it has finished: with its text, not before (D63).
      ...(over && !held ? askFiles(run.files) : {}),
      // The run on the phone (labs.runcard): its title, plan step titles and progress only (core/run-card.ts).
      ...(input?.card === true ? { card: runCard(run) } : {}),
      // A chat's board that was closed when the run paused or asked (liveboard/now.ts). A question is the person's: their own window and Canvas only.
      ...(input?.now === true && (ctx.actor?.kind === "user" || (ctx.actor?.kind === "app" && ctx.actor.appId === CANVAS_APP_ID)) ? { now: over ? nowAfter(run, (await store.getConversation(run.conversationId))?.tune) : nowOf(run) } : {}),
    };
  },

  /** Yes or no, so another app can offer what works now (the Dashboard's first card). Nothing about which model or whose key. */
  async "agent.ready.v1"(_input: unknown, ctx: WorkerCtx) {
    return { model: asModels(await ctx.cap("model", "models", {})).length > 0 };
  },

  async "agent.runs.list.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    return { runs: (await store.listRuns()).slice(0, clampInt(input?.limit, 1, 200, 50)) };
  },

  // sideEffect "none" although backfill writes stamps: those are the app's own derived, text-free, idempotent records; nothing the person made changes; and nothing at all when run health is off.
  async "agent.health.printout.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const p = createWorkerPlatform(ctx);
    return buildPrintout(new AgentStore(p.store), p.store, { limit: clampInt(input?.limit, 1, 200, 200), off: !readSettings(ctx.settings).runHealth });
  },

  ...widgetActions,

  /**
   * Stain (labs, round seventy-eight; the Editor, round seventy-nine): the values the Agent wrote into Notes (or, with
   * `app: "editor"`, into files through the Editor) from web pages in this workspace, each with its page's site, for Mini's
   * own window to tell that app's frames (core/stain-notes.ts). Only the person may read it; none while the lab is off.
   * Reads only.
   */
  async "agent.stain.notes.v1"(input: { app?: "notes" | "editor" } | undefined, ctx: WorkerCtx): Promise<{ values: NoteStain[] }> {
    if (ctx.actor?.kind !== "user") throw Object.assign(new Error("Only Mini's own window reads which values in Notes came from web pages."), { code: "forbidden" });
    const app = stainAppOf(input);
    if (!app) throw invalid("app must be notes or editor");
    if (!stainOn(ctx.settings)) return { values: [] };
    return { values: await readCarriedFor(createWorkerPlatform(ctx).store, ctx.context?.workspace ?? "", Date.now(), app) };
  },

  /**
   * Stain (labs, round eighty): a Forget in the shell's "What Stain kept" sheet forgets the value for its site from the
   * values the Agent wrote into Mini (core/stain-notes.ts), in this workspace only, whatever app it went into, so its mark
   * leaves an open note or file. Only the person may ask; it only removes, so it works with the lab on or off. Round
   * eighty-one: `{ all: true }` (the sheet's Forget all) forgets every value kept for this workspace. Round ninety-five: with
   * `undo: true` (the sheet's "Forget this value"), what it removed is kept for two minutes and its `undo` id answered, so
   * `agent.stain.carried.restore.v1` can put it back. Round one hundred and ninety-one: `{ all: true, undo: true }` (Forget
   * all in the shell's What Stain kept, which now has an Undo) keeps everything it removed in the workspace as one record.
   */
  async "agent.stain.carried.forget.v1"(input: { value?: string; origin?: string; all?: true; undo?: true } | undefined, ctx: WorkerCtx): Promise<{ forgot: number; undo?: string }> {
    if (ctx.actor?.kind !== "user") throw Object.assign(new Error("Only Mini's own window forgets which values came from web pages."), { code: "forbidden" });
    const want = forgetInputOf(input);
    if (!want) throw invalid("give value (1 to 200 characters) and origin (a lower-case site), or all: true alone, each with undo: true or without it");
    const store = createWorkerPlatform(ctx).store;
    const workspace = ctx.context?.workspace ?? "";
    if ("all" in want) return want.undo ? forgetAllCarriedIn(store, workspace, Date.now(), newUndoId) : { forgot: await forgetAllCarriedIn(store, workspace, Date.now()) };
    return forgetCarriedIn(store, workspace, Date.now(), want.value, want.origin, want.undo ? newUndoId : undefined);
  },

  /**
   * Stain (labs, round ninety-five): the Undo beside "Forget this value" in the shell's "What Stain kept" puts back what that
   * forget removed (core/stain-notes.ts `restoreCarriedIn`), so the value's marks come back in open notes and files. Only the
   * person may ask, only in the workspace the forget ran in, within two minutes, once, and only with the lab on (it only
   * marks more). Answers how many entries came back: 0 when there is nothing to undo any more.
   */
  async "agent.stain.carried.restore.v1"(input: { undo?: string } | undefined, ctx: WorkerCtx): Promise<{ restored: number }> {
    if (ctx.actor?.kind !== "user") throw Object.assign(new Error("Only Mini's own window brings back a value it forgot."), { code: "forbidden" });
    const undo = restoreInputOf(input);
    if (!undo) throw invalid("give undo, the id a forget answered");
    if (!stainOn(ctx.settings)) return { restored: 0 };
    return { restored: await restoreCarriedIn(createWorkerPlatform(ctx).store, ctx.context?.workspace ?? "", Date.now(), undo) };
  },

  /**
   * Stain (labs, round one hundred and seven): for the shell's "What Stain kept" sheet, the notes and files the Agent put each
   * asked value into in this workspace (core/stain-notes.ts `placesFor`): a note by id and short title, a file by its path and
   * the app that wrote it, never their text. Only the person may read it; none while the lab is off. Reads only.
   */
  async "agent.stain.places.v1"(input: { values?: { value?: string; origin?: string }[] } | undefined, ctx: WorkerCtx): Promise<{ places: ValuePlaces[] }> {
    if (ctx.actor?.kind !== "user") throw Object.assign(new Error("Only Mini's own window reads which notes and files a value went into."), { code: "forbidden" });
    const asked = placesInputOf(input);
    if (!asked) throw invalid(`give values: 1 to ${MAX_PLACES_ASKED} of { value (1 to 200 characters), origin (a lower-case site) }`);
    if (!stainOn(ctx.settings)) return { places: [] };
    return { places: await readPlacesIn(createWorkerPlatform(ctx).store, ctx.context?.workspace ?? "", Date.now(), asked) };
  },

  /**
   * Stain (labs, round eighty-two): for Mini's own card in the shell, where else the run put one marked value of the send it
   * raised the host's request for (core/stain-copies.ts `requestCopies`), as one short line of app and step titles. Only the
   * person may read it; nothing while the lab is off, for a request no waiting step of that run raised, or for a value that
   * step does not mark. Reads only.
   */
  async "agent.stain.copies.v1"(input: { run?: string; request?: string; value?: string } | undefined, ctx: WorkerCtx): Promise<{ line: string }> {
    if (ctx.actor?.kind !== "user") throw Object.assign(new Error("Only Mini's own window reads where else a run put a value."), { code: "forbidden" });
    const ask = copiesAskOf(input);
    if (!ask) throw invalid("give run and request (ids) and value (1 to 200 characters)");
    if (!stainOn(ctx.settings)) return { line: "" };
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const run = await store.getRun(ask.run);
    if (!run) return { line: "" };
    return { line: copiesSaid(requestCopies(ask, run, await runTree(store, run))) };
  },

  /** The panel of the chat that works by the setup the calling app brought, for its own page (Builder's `mini.work`). Any other caller has none. */
  async "agent.work.get.v1"(_input: unknown, ctx: WorkerCtx) {
    const app = setupApp(ctx);
    return workForApp(new AgentStore(createWorkerPlatform(ctx).store), app);
  },
  async "agent.work.set.v1"(input: unknown, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store), chat = trimmed((input as { chat?: unknown } | null)?.chat, 200);
    // The person's own window and their board name the chat; an app that brought a setup reaches the one chat that works by it.
    if (chat) { ownBoardOnly(ctx); return setForPerson(store, chat, input, Date.now()); }
    return setForApp(store, setupApp(ctx), input, Date.now());
  },
  /** Every setup and the work by them (core/harness/overview.ts), for the Tasks page and the live cards on the person's own board. */
  async "agent.setups.overview.v1"(input: { chats?: unknown }, ctx: WorkerCtx): Promise<AgentOverview> {
    ownBoardOnly(ctx);
    const asked = Array.isArray(input?.chats) ? input.chats.filter((c): c is string => typeof c === "string" && !!c && c.length <= 200).slice(0, OVERVIEW_LIMITS.asked) : [];
    const kv = createWorkerPlatform(ctx).store;
    return readTogether(new AgentStore(kv), kv, asked);
  },

  async "agent.conversations.list.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    // What a bot last wrote is for the Agent's own list: another app gets which chats there are, not what was said in them.
    return { conversations: (await store.listConversations()).slice(0, clampInt(input?.limit, 1, 200, 50)).map(({ botSaid: _said, ...c }) => c) };
  },

  /**
   * Full-text search of chats for other apps (the shell's palette): every word of `q` (or `query`) in the title or the
   * messages, in chats last updated between `since` and `until` when those are given (a date or a time; a window with no
   * words lists every chat in it). Title hits first, then newest first. `results` is the same list, for readers that expect
   * that name. The model gets the same search as a tool, walled the way `@chat` is (`modelRecall`): never a bot, mail or
   * task chat, never the chat it is in, never a chat with a run that may not share.
   */
  async "agent.conversations.search.v1"(input: { q?: string; query?: string; limit?: number; includeBots?: boolean; since?: string; until?: string }, ctx: WorkerCtx) {
    const q = searchQuery(input);
    if (input?.includeBots !== undefined && typeof input.includeBots !== "boolean") throw invalid("includeBots must be true or false");
    const kv = createWorkerPlatform(ctx).store;
    const store = new AgentStore(kv);
    const offset = await personOffsetMinutes(kv);
    const window = windowOf(input, offset);
    // The host's index narrows chat reads when it has an answer. A scan can recheck a cold index as it goes.
    const candidateKeys = (words: readonly string[]) => indexedSearchKeys(ctx, "conversations", words);
    const asked = !!q || window.since !== undefined || window.until !== undefined;
    const model = await modelRecall(ctx, store);
    if (model) {
      if (!asked) throw invalid("give words to find in q, or a window of dates in since and until");
      const hits = await recallSearch(store, { query: q, ...window, limit: clampInt(input?.limit, 1, RECALL_LIMIT, RECALL_LIMIT), currentId: model.currentId, candidateKeys });
      // Each hit says its day in the person's words: a model cannot read a day off a timestamp.
      const conversations = hits.map((h) => ({ ...h, date: localDay(h.updatedAt, offset) }));
      return { conversations, results: conversations, ...(conversations.length ? untrustedChats(conversations.map((c) => `${c.title}\n${c.preview}`).join("\n")) : {}) };
    }
    const conversations = asked ? await store.fullTextSearch(q, { limit: clampInt(input?.limit, 1, MAX_SEARCH_LIMIT, DEFAULT_SEARCH_LIMIT), includeBots: input?.includeBots !== false, candidateKeys, ...window }) : [];
    // Another app gets which chats they are. What was said in one comes from agent.conversations.read.v1, which the person is asked about.
    const told = isAnotherApp(ctx.actor) ? conversations.map((c) => ({ ...c, preview: "" })) : conversations;
    return { conversations: told, results: told };
  },

  /**
   * One earlier chat for the model: its newest turns as 'You: …' and 'Mini: …', the same words `@chat` brings, and refused
   * the same way, in the same plain sentences (a bot, mail or task chat, the chat it is in, a chat that was private or in a
   * Room, a chat that is gone). Reads only. The words come back as untrusted data.
   */
  async "agent.conversations.read.v1"(input: { id?: string; conversationId?: string; turns?: boolean }, ctx: WorkerCtx) {
    const id = trimmed(input?.id ?? input?.conversationId, 200);
    if (!id) throw invalid("id is required (a chat id from agent.conversations.search.v1)");
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const model = await modelRecall(ctx, store);
    const read = await recallRead(store, id, model?.currentId);
    if (!read.ok) {
      const missing = read.why === "gone" || read.why === "missing" || read.why === "empty";
      throw Object.assign(new Error(read.message), { code: missing ? "not_found" : "forbidden", detail: { reason: read.why, conversation: id } });
    }
    const offset = await personOffsetMinutes(createWorkerPlatform(ctx).store);
    return { id: read.id, title: read.title, date: localDay(read.updatedAt, offset), text: read.text, cut: read.cut, ...(input.turns === true ? { turns: read.turns } : {}), ...untrustedChats(read.text) };
  },

  /** The workspace's bots with their health: circuit, failures in a row, open dead letters, triggers. Most recently updated first. */
  async "agent.bots.list.v1"(input: { q?: string; query?: string; limit?: number; includeDisabled?: boolean }, ctx: WorkerCtx) {
    const words = searchWords(searchQuery(input));
    if (input?.includeDisabled !== undefined && typeof input.includeDisabled !== "boolean") throw invalid("includeDisabled must be true or false");
    const bots = await readBotRuntime(createWorkerPlatform(ctx).store, { includeDisabled: input?.includeDisabled === true });
    const matching = words.length ? bots.filter((b) => words.every((w) => `${b.title}\n${b.role}\n${b.tagline ?? ""}`.toLowerCase().includes(w))) : bots;
    return { bots: matching.slice(0, clampInt(input?.limit, 1, 200, 50)) };
  },

  /**
   * One bot's own picture, for another app to draw in place of the generated face (the list only says a bot has one).
   * A bot without a picture answers with none, and so does one whose stored picture is damaged or heavier than a picture
   * may be: the app that asked then draws the bot from its seed. The picture is checked here and again by whoever draws it.
   */
  async "agent.bot.picture.v1"(input: { botId?: string; conversationId?: string }, ctx: WorkerCtx): Promise<{ picture?: string }> {
    const botId = trimmed(input?.botId ?? input?.conversationId, 200);
    if (!botId) throw invalid("botId is required");
    const kv = createWorkerPlatform(ctx).store;
    const conv = await new AgentStore(kv).getConversation(botId);
    if (!conv?.bot) throw notFound("That bot does not exist.", { conversation: botId });
    // The look says whether there is a picture; a value left under the key by a picture since removed is not one.
    if (!conv.botIdentity?.look?.picture) return {};
    const picture = botPictureSrc(await kv.get<unknown>(K.botPicture(botId)));
    return picture ? { picture } : {};
  },
  ...offerData({
    async setups(ctx) {
      const kv = createWorkerPlatform(ctx).store;
      const overview = await readTogether(new AgentStore(kv), kv);
      return overview.setups.map((s) => ({
        id: s.id,
        name: s.name,
        about: s.about,
        stages: s.stages.length,
        used: s.used,
        fromApp: typeof s.from === "object" ? s.from.app : s.from,
      }));
    },
    async work(ctx) {
      const kv = createWorkerPlatform(ctx).store;
      const overview = await readTogether(new AgentStore(kv), kv);
      return overview.work
        .filter((w) => w.hidden !== true)
        .map((w) => ({
          id: w.chat,
          title: w.title,
          setup: w.setup?.name ?? "",
          status: w.stands,
          stage: w.track.find((t) => t.state === "now" || t.state === "asks" || t.state === "held")?.label ?? "",
          updatedAt: w.at,
        }));
    },
  }),
};

/** The most runs `runTree` reads for one ask: a lead and its sub-agents. */
const RUN_TREE_MAX = 64;

/**
 * Run `run` with its lead (up to eight `parentRunId` steps) and every sub-agent run under that lead, at most `RUN_TREE_MAX`
 * runs read, for `stainCopies` (the Agent's own card looks at the same runs: ui/controller.ts `stainCopiesOf`).
 */
async function runTree(store: AgentStore, run: Run): Promise<Run[]> {
  let root = run;
  for (let i = 0; i < 8 && root.parentRunId; i++) {
    const up = await store.getRun(root.parentRunId);
    if (!up) break;
    root = up;
  }
  const seen = new Map<string, Run>([[root.id, root]]);
  const queue = [root];
  while (queue.length && seen.size < RUN_TREE_MAX) {
    const at = queue.shift();
    for (const id of childRunIds(at)) {
      if (seen.has(id) || seen.size >= RUN_TREE_MAX) continue;
      const sub = id === run.id ? run : await store.getRun(id);
      if (!sub) continue;
      seen.set(id, sub);
      queue.push(sub);
    }
  }
  if (!seen.has(run.id)) seen.set(run.id, run);
  return [...seen.values()];
}

async function documentHost(ctx: WorkerCtx): Promise<DocumentHost> {
  const platform = createWorkerPlatform(ctx), kv = platform.store;
  return {
    store: kv, actor: ctx.actor as DocumentHost["actor"], ...(ctx.context ? { where: ctx.context } : {}), now: Date.now(), tz: await personOffsetMinutes(kv),
    ...(ctx.task ? { task: ctx.task } : {}),
    actions: () => platform.listTools(),
    invoke: (action, input) => ctx.invoke(action, input),
    readAsAgent: async (action, input) => {
      const got = await ctx.cap<InvokeResponse>("actions.invoke", "invoke", { action, input, task: newId("doc"), mode: "read", waitMs: 0 });
      if (got?.status === "ok") return got.output;
      throw new Error(got?.status === "denied" ? got.error?.message || "Your rules do not let the agent read it." : "Your rules ask you first, so it was not read.");
    },
  };
}

/**
 * Minutes east of UTC where the person is: the zone their views last reported, else this runtime's. Every run that no window started
 * takes it too: without it a bot that runs at five in the morning in India would take today for yesterday.
 */
async function personOffsetMinutes(kv: { get<T>(key: string): Promise<T | undefined> }): Promise<number> {
  const v = await kv.get<unknown>(DEVICE_TZ_KEY).catch(() => undefined);
  return typeof v === "number" && Number.isFinite(v) ? v : -new Date().getTimezoneOffset();
}

/** The same for a run, with the zone's name where this computer is in it: a routine it makes then keeps its hour when the clocks change. */
async function personZone(kv: Parameters<typeof personOffsetMinutes>[0]): Promise<{ tzOffsetMinutes: number; timeZone?: string }> {
  const tzOffsetMinutes = await personOffsetMinutes(kv), here = tzOffsetMinutes === -new Date().getTimezoneOffset();
  const timeZone = here ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;
  return { tzOffsetMinutes, ...(timeZone ? { timeZone } : {}) };
}

/** `since` and `until` of a chat search, read in the person's zone; a date that is not one is an invalid input. */
function windowOf(input: { since?: unknown; until?: unknown } | undefined, offsetMinutes: number): { since?: number; until?: number } {
  try {
    return parseWindow(input ?? {}, offsetMinutes);
  } catch (e) {
    if (e instanceof WhenError) throw invalid(e.message);
    throw e;
  }
}

/**
 * Whether the model is the one calling an earlier-chat action (the actor is an agent run), and the chat that run is in, so it
 * is never its own earlier chat. Only the person's own chats look back: a bot's, mail or task run is refused, and so is a chat
 * with memory off, as a tool the model is not offered there. A run whose record cannot be found cannot be placed, so it is
 * refused rather than trusted. Everyone else (the person's palette, another app) is `undefined`: no run, no chat to leave out.
 */
async function modelRecall(ctx: WorkerCtx, store: AgentStore): Promise<{ currentId: string } | undefined> {
  if (ctx.actor?.kind !== "agent") return undefined;
  const run = typeof ctx.task === "string" && ctx.task ? await store.getRun(ctx.task, { readOnly: true }) : undefined;
  if (!run) throw Object.assign(new Error("Mini can't tell which chat this call is for, so it can't look at earlier chats."), { code: "forbidden" });
  const conv = await store.getConversation(run.conversationId);
  if (conv?.memoryOff) throw invalid("Memory is off for this chat.");
  if (!(await memoryEnabled(store.kv, { project: conv?.projectId ?? ctx.context?.project }))) throw invalid("Memory is off here.");
  if (conv?.bot || conv?.mailOf || conv?.workOf) throw Object.assign(new Error("A bot's, mail or task run can't look at the person's earlier chats."), { code: "forbidden" });
  return { currentId: run.conversationId };
}

/** The search text of a `q` / `query` input (`q` wins); empty when neither is given. */
function searchQuery(input: { q?: unknown; query?: unknown } | undefined): string {
  const raw = input?.q ?? input?.query;
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw invalid("q must be text");
  if (raw.length > MAX_QUERY) throw invalid(`q is too long (${MAX_QUERY} characters at most)`);
  return raw.trim();
}
