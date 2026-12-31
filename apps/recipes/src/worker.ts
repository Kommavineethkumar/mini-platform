// Headless Recipes actions (the host's QuickJS runtime). The views, Mini's agent, external agents and the host's
// scheduler all go through these. Storage is `storage.kv` (per app × workspace); steps call other apps' actions
// through the dispatcher as this app, so the person's rules apply.
import { linkedItems, mineKey, whoAsksLinked } from "@mini/sdk/linked";
import { defineWorker } from "@mini/sdk/worker";
import {
  expectedProblem,
  KEPT_RECIPE,
  KEPT_VERSIONS,
  keptExpired,
  keptRecipeKey,
  recipeChangedProblem,
  recipeRestoreProblem,
  restoreProblem,
  undoCreate,
  undoDelete,
  undoPause,
  undoSkip,
  standsAt,
  stoodBack,
  undoRecipeDeleted,
  undoRecipeReplaced,
  undoRecipeSaved,
  undoResume,
  type KeptRecipe,
  type KeptRoutine,
} from "./undo";
import type { WorkerCtx } from "@mini/sdk/worker";
import { canBeFirst, causedCircle, chainProblem, commandProblem, mayOf, readAfter, runAsCommand, waitsFor } from "./chain";
import { type Then, startNext } from "./chainStart";
import { within } from "./clock";
import { isCutOff, keepCutOff, keepNotStarted } from "./cutOff";
import { changeKv } from "./kvChange";
import { readRecordStart, recordItself, recordWhy } from "./recordStart";
import { isRecordRoutine, noteOwnChange, takesRecord } from "./recordWork";
import { EVENT_KEY, type SentEvent, eventStarts, isFresh, takeEvent, waitingEvent } from "./eventStart";
import { DOWNLOAD_EVENT, FILE_EVENT, FINISHED, MEETING_EVENT, PAGE_EVENT, RECORD, eventCooldown, fillFor, isOutside, knownEvent, needsEvent, startsItself } from "./events";
import { DAY_MS, HELD_KEY, HELD_MS, OWN_KEY, PAGE_LIMIT, actedOn, pageFits, pageKey, readPageChange, readWatch } from "./pageChange";
import { tickedIn, wordsFor } from "./pageWords";
import {
  BOT_TRIGGER,
  BUILTIN,
  DEFERRED_NOTE,
  FIRE_ACTION,
  KEY,
  ROUTINE_EVENT,
  STEP_EVENT,
  type BotRef,
  type Mode,
  botResult,
  cleanBotRef,
  dedupeKey,
  describeBotResult,
  hasClock,
  hostOn,
  hostSchedule,
  isDurable,
  keepRuns,
  isZoned,
  nextRuns,
  offsetFor,
  prevRun,
  validZone,
  zoneOffsetAt,
  resolveTz,
  personClock,
  byComputerClock,
  MAX_HISTORY,
  PAUSE_AFTER_FAILURES,
  type ActivityRow,
  type Recipe,
  type RecipesActions,
  type Routine,
  type RunOutput,
  type RunRecord,
  type RecipeStep,
  type SideEffect,
  type StepResult,
  stepName,
  allowed, stepAllowed,
  composePrompt,
  dayRange,
  SKIPPED_NOTE,
  digestActivity,
  ASK_SKIPPED,
  gateReason,
  missedOf,
  needsFailed,
  handoffFor,
  isHeartbeat,
  mayRun,
  modeForCreator,
  newId,
  nextRoutinesWidget,
  render,
  fillInput,
  renderDeep,
  templateVars,
  TEXT_JOIN,
  TEXT_LINES,
  TEXT_LIST,
  takesGaps,
  resolveInputs,
  runFailed,
  runsFrom,
  defaultCatchUp,
  eventContextBlock,
  lessTrusted,
  type Creator,
  type RecipeInput,
  hasSchedule,
  scheduleFromArgs,
  type ScheduleForm,
  summarizeRun,
  type RoutineCreateInput,
  describeWhen,
  validateRecipe,
} from "./core";
import { inputsShape, type LastAnswers, secretInput } from "./lastAnswers";
import { findAnswer } from "./find";
import { offerRecipe } from "./offer";
import { hereScreen, recipesScreen, routinesScreen } from "./launcherScreen";
import { labOn } from "./labs";
import type { ListedAction } from "./practice";
import { RETRY_WAITS, RUN_LIMIT_MS, failNote, failRule, goesOn, missingNotes, refused, roomFor, worthRetry } from "./stepFail";
import { type Clock, SKIP_MAX_DAYS, ended as coverOver, nextRunOf, skipping, withoutEnd } from "./skip";
import { todayWords } from "./away";
import { CHAT_BUSY, RAN_ALREADY, WHEN_NEEDED, tellAsked, tellAtFirst, tells } from "./tellWhen";
import { isOnce, onceDone, onceMissedWords, onceOver, overProblem } from "./once";
import { namedSteps } from "./resultWords";
import { EACH_ASKS, NOTHING_TO_DO, eachAsks, needOf, needsRun } from "./stepEach";
import { gateStep } from "./stepGate";
import { activityOfRun, showRun } from "./runActivity";
import { type EachOutput, runEach } from "./runEach";
import { type Asked, askNow, askYes } from "./asking";
import { QUESTION } from "./question";
import { type KeptOpts, type RunState, latestRuns, withSkipped, ONLY_YOU_ANSWER, RUN_ANSWER, answerRun, dueToEnd, isSkippedWaiting, keepWaiting, replaceRun, resultsOf, routineWaits, runDigest, skippedWaiting, sweepWaiting, tellWaiting, waitingOutput } from "./waitingRuns";
import { fitInput, schemaOf } from "./fitInput";
import { maskSecrets } from "./readable";
import { textList } from "./textList";
import { watchAsSaved, watchSaid } from "./watchPage";
import { diskWhy, notHere, plainWhy } from "./whyFailed";
import { type RunFail, type StopFacts, whyStopped } from "./whyStopped";
import { textJoin, textLines } from "./textParts";
import { FILE_TEXT, NOT_TEAM, ONLY_YOUR_RUNS, TEXT_FIND, type TextFindInput, dayOrderOf, documentBlocks, documentSteps, hideDocuments, mayReadHere, nothingRead, saveRefused, textFind, withoutAsked, withoutDocuments, withoutFound } from "./readInside";
import { KEPT_EDIT, KEPT_EDITS, type KeptEdit, differs, editKept, editRestoreProblem, editUndone, editorOf, hostDiffers, keptEditKey, undoUpdate, updated } from "./routineUpdate";
import { madeBefore, notSeen, withRest } from "./eachRest";
import { SHOWING, isShowing } from "./showing";
import { knownRead, lettingGo, undoesRun, waysBack, withHints } from "./runHints";
import { changeRun, hasLog, keptRecord, logKey, logRun, runsOf } from "./runLog";
import { type KeptRetry, joined, keepRetry, maybeDone, partOf, retryRun, retryable, stoppedAt, toKeep } from "./retryRun";
import { historyOf } from "./runHistory";
import { barResult } from "./typedResult";
import { type ListedSide, typedAnswer } from "./typedRows";
import { namesHere } from "./typedNames";
import { ONLY_YOU, checkUndoCaller, claim, undoRun, undoTarget } from "./runUndo";
import { ONE_WIDGET, oneRecipeWidget, recipeChoices } from "./oneRecipe";
import { type RunningMark, DRAFT_ROW, recipeEntries } from "./sidebar";
import { NOTE_TURN_ON, NOT_YOURS_TO_STOP, checkNoteCaller, keptList, noteIdOf, noteRecipeId, noteRoutineOf, noteScheduleView, recipeFromNote, runKeyOf, scheduleOfNote } from "./noteRuns";
import { type EventFacts, FLOOD_REASON, eventOf, fits, waitsOn, whyWords } from "./when";
import { AGAIN_ACTION, ONLY_YOU_AGAIN, type MissedWhy, addMissed, againName, checkAgainCaller, eventAgain, keepAgain, ranAgain, thingOf } from "./whenAgain";
import { type EventAnswers, type Happened, appFacts, askedBy, contextOf, eventAnswers, fileContext, fileFacts, filesRan, happenedOf, hideEvent, onSchedule, oneFile, usesOneFile } from "./whenFire";
import { PRESS_HELD_MS, checkSince, pressKey, runningAlready } from "./pressedTwice";
import { LOOK_MADE, lookHost } from "./lookHost";
import { whenHost } from "./whenHost";
import { isLookedFor } from "./appLooks";
import { addNext, perDayOf, startToday, takeNext, waitsItsTurn } from "./eventRest";
import { countOnly, isPrivateRead, personStarted, personsRoutine, saidWho } from "./privateReads";
import { asAsked, fromTeamIn, teamNote } from "./teamAsks";
import { NOT_IN_YOUR_PLACE, anotherApp, changesRecipes, forAnotherApp, isTeamStep, savedByOf, startedByOf, startsAgent, startsOwn, teamSaveRefused, withoutTeam } from "./teamSteps";
import { recipePageLinks } from "./pageLinks";
import { scheduleWords } from "./routineWords";
import { roomHere } from "@mini/sdk/teamCopy";
import { TEAM_ROOM, teamList } from "./teamRecipes";
import { resultList } from "./teamResults";
import { isPageLinksActor } from "@mini/sdk/page-links";
import { definitionDigest } from "@mini/sdk/runs";
import { setRest } from "@mini/sdk/openItems";
import { HELD_NOTE, PAUSE_KEY, addHeld, heldOf, holds, isPaused, onceHeldWords, type PauseAll, pausedAs, pausedLine, pausedWidget, readPause, undoPauseAll, undoTurnOn, untilProblem, waitsToo, withHeld } from "./pauseAll";
import { withWholeText } from "@mini/sdk/wholeText";
import { LIST_OUTPUT_MAX, keepListRuns, readListPart } from "./listRuns";
import { notInList, stopsInside } from "./runsAnother";
import { LIST_RAN, begins, ended, mayRunAgain, nothingLeft } from "./listRest";
import type { SidebarEntry, WidgetData } from "@mini/types";
import { canRead, filled } from "./stored";

/** What is stored under a key, or null when it is not there or cannot be read (stored.ts): one damaged value takes nothing else along. */
const readable = <T>(key: string, v: T | null | undefined): T | null => (v === undefined || v === null || !canRead(key, v) ? null : filled(key, v));
const kv = {
  async get<T>(ctx: WorkerCtx, key: string): Promise<T | null> {
    const r = await ctx.cap<{ value?: T | null }>("storage.kv", "get", { key });
    return readable(key, r?.value);
  },
  set: (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value }),
  del: (ctx: WorkerCtx, key: string) => ctx.cap("storage.kv", "delete", { key }),
  async keys(ctx: WorkerCtx, prefix: string): Promise<string[]> {
    const r = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix });
    return r?.keys ?? [];
  },
  /**
   * The values under `prefix`, in key order, in one `getPrefix`. A host without it, or a full page (the host caps it at
   * PREFIX_LIMIT rows, so more may exist), takes `list` + one `get` per key, 8 at a time.
   */
  async values<T>(ctx: WorkerCtx, prefix: string): Promise<T[]> {
    try {
      const entries = (await ctx.cap<{ entries?: { value?: T | null }[] }>("storage.kv", "getPrefix", { prefix, limit: PREFIX_LIMIT }))?.entries;
      if (Array.isArray(entries) && entries.length < PREFIX_LIMIT) return entries.flatMap((e) => readable(prefix, e?.value) || []);
    } catch { /* list + get */ }
    const out: T[] = [];
    const keys = await kv.keys(ctx, prefix);
    for (let i = 0; i < keys.length; i += 8) {
      for (const value of await Promise.all(keys.slice(i, i + 8).map((key) => kv.get<T>(ctx, key)))) if (value) out.push(value);
    }
    return out;
  },
  /** The stored values of `keys` (missing ones absent): `getMany` per 500 keys, or one `get` each, 8 at a time. */
  async many<T>(ctx: WorkerCtx, keys: string[]): Promise<Map<string, T>> {
    const out = new Map<string, T>();
    try {
      for (let i = 0; i < keys.length; i += 500) {
        const values = (await ctx.cap<{ values?: Record<string, T | null> }>("storage.kv", "getMany", { keys: keys.slice(i, i + 500) }))?.values ?? {};
        for (const key of Object.keys(values)) { const v = readable(key, values[key]); if (v !== null) out.set(key, v); }
      }
      return out;
    } catch { out.clear(); }
    for (let i = 0; i < keys.length; i += 8) {
      await Promise.all(keys.slice(i, i + 8).map(async (key) => { const v = await kv.get<T>(ctx, key); if (v !== null) out.set(key, v); }));
    }
    return out;
  },
};
/** The same storage, for the parts that are handed it. */
const store = (ctx: WorkerCtx) => ({ get: <T>(key: string) => kv.get<T>(ctx, key), set: (key: string, value: unknown) => kv.set(ctx, key, value), del: (key: string) => kv.del(ctx, key), change: <T>(key: string, to: (now: T | null) => T | undefined) => changeKv<T>(ctx, key, to) });
/** A recipe that is there and cannot be read is never written over: it is left as it is, and the person is told. */
async function notOverUnread(ctx: WorkerCtx, id: string): Promise<void> {
  const key = KEY.recipe + id, v = (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
  if (!canRead(key, v)) throw Object.assign(new Error("There is a recipe here that could not be read. Nothing was changed, and what was kept is still there. An update of Recipes, or a backup, may bring it back. Give this one another name."), { code: "conflict", detail: { recipe: id } });
}
/** The most rows the host's `getPrefix` returns (crates/mini-caps/src/kv.rs). */
const PREFIX_LIMIT = 2000;

/**
 * A recipe the person made themselves. One can have the id of a ready-made recipe that Mini only got later ("Daily log"): it stays
 * theirs and shows in its place. Changes saved over a ready-made one always say `builtin`.
 */
const isOwn = (stored: Recipe | null | undefined): boolean => !!stored && stored.builtin !== true;

async function allRecipes(ctx: WorkerCtx): Promise<Recipe[]> {
  const [hiddenIds, stored] = await Promise.all([kv.get<string[]>(ctx, KEY.hidden), kv.values<Recipe>(ctx, KEY.recipe)]);
  const hidden = hiddenIds ?? [];
  const byId = new Map(stored.map((r) => [r.id, r]));
  const out: Recipe[] = BUILTIN.filter((b) => !hidden.includes(b.id) && !isOwn(byId.get(b.id))).map((b) => ({ ...b, ...(byId.get(b.id) ?? {}), builtin: true }));
  const mine = stored.filter((r) => isOwn(r) || !BUILTIN.some((b) => b.id === r.id)).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return [...out, ...mine];
}

async function listRoutinesOnly(ctx: WorkerCtx): Promise<Routine[]> {
  const routines = await kv.values<Routine>(ctx, KEY.routine);
  routines.sort((a, b) => a.createdAt - b.createdAt);
  return routines;
}

async function listRoutines(ctx: WorkerCtx, swept = false): Promise<{ rows: (Routine & { history: RunRecord[] })[]; pause: PauseAll | null }> {
  const routines = await listRoutinesOnly(ctx);
  const history = await kv.many<RunRecord[]>(ctx, [...routines.map((r) => KEY.history + r.id), KEY.waitingRuns, PAUSE_KEY]);
  // The runs nobody answered in a day end here (waitingRuns.ts), and are read once more as they ended.
  if (!swept && dueToEnd(history.get(KEY.waitingRuns), Date.now())) { await sweepWaiting(store(ctx), Date.now()); return listRoutines(ctx, true); }
  return { rows: routines.map((r) => ({ ...r, history: latestRuns(history.get(KEY.history + r.id) ?? [], 10).map(againName) })), pause: readPause(history.get(PAUSE_KEY)) };
}

// ---------------------------------------------------------------- routines and the host's scheduler

interface HostEntry { id: string; enabled: boolean; nextAt: number | null; lastAt?: number | null; lastStatus?: string | null; lastError?: string | null; runs: number; describe: string; consecutiveFailures?: number; pausedReason?: string | null }

/**
 * The routine as the host's scheduler keeps it. The host fires `recipes.routine.fire.v1` and counts failures. A schedule
 * with a real IANA `timeZone` is registered with upcoming date-exact firings, and
 * re-registered after every firing (`afterScheduledFire`) and whenever the routines are listed (`reconciledRoutines`).
 * The slot the host was given is kept on the routine as `nextSlot`.
 */
const withSlot = ({ nextSlot: _was, ...r }: Routine, at: number | undefined): Routine => ({ ...r, ...(at === undefined ? {} : { nextSlot: at }) });
async function hostSet(ctx: WorkerCtx, r: Routine, previousSlot?: number): Promise<HostEntry | undefined> {
  if (r.when) return waiting.register(ctx, r); // no clock time (whenHost.ts)
  const plan = hostSchedule(r.schedule, r.tzOffsetMinutes, Math.max(Date.now(), previousSlot ?? 0));
  const catchUp = r.catchUp ?? defaultCatchUp(r.schedule);
  const res = await ctx.cap<{ schedule: HostEntry }>("schedule", "set", {
    id: r.id,
    ...plan.args,
    catchUp,
    // A heartbeat (a bot's check-in, most often) is a durable host schedule: a window that comes while Mini is closed or
    // background work is paused is kept, the newest once if it catches up, and runs when Mini is back or the pause ends.
    // So is one that runs once a month, every few weeks or once (core.ts `isDurable`).
    ...(isDurable(r) ? { missed: catchUp ? "once" : "skip" } : {}),
    tzOffsetMinutes: plan.tzOffsetMinutes,
    action: FIRE_ACTION,
    input: { routineId: r.id },
    label: r.label,
    enabled: hostOn(r),
    pauseAfterFailures: PAUSE_AFTER_FAILURES,
  });
  if (isLookedFor(r)) await looking.tick(ctx).catch((e: unknown) => ctx.log("hourly look not set", errText(e)));
  if (isRecordRoutine(r)) await looking.begin(ctx, r); // on again, or off: it counts from then
  const at = res.schedule?.nextAt ?? undefined;
  if (at !== r.nextSlot) {
    if (at === undefined) delete r.nextSlot;
    else r.nextSlot = at;
    // Only that, on the routine as it is now: the host was asked meanwhile, and the person may have changed or deleted it.
    await changeKv<Routine>(ctx, KEY.routine + r.id, (now) => (now ? withSlot(now, at) : undefined));
  }
  return res.schedule;
}

async function hostEntries(ctx: WorkerCtx): Promise<Map<string, HostEntry>> {
  try {
    const r = await ctx.cap<{ schedules?: HostEntry[] }>("schedule", "list", {});
    return new Map((r?.schedules ?? []).map((e) => [e.id, e]));
  } catch {
    return new Map(); // an older host, or no grant: the routines still list
  }
}

async function saveRoutine(ctx: WorkerCtx, r: Routine) {
  await kv.set(ctx, KEY.routine + r.id, r);
}

/**
 * Write a value only if it is still `last` (null: nothing was there). A host without the compare writes it: as good as it was
 * before there was one.
 */
async function swap(ctx: WorkerCtx, key: string, last: unknown, next: unknown): Promise<boolean> {
  try {
    const cas = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", {
      key,
      expected: last === null ? { present: false } : { present: true, value: last },
      replacement: { present: true, value: next },
    });
    if (typeof cas?.swapped === "boolean") return cas.swapped;
  } catch {
    // written below
  }
  await kv.set(ctx, key, next);
  return true;
}

/** Routines that wait for something: what the host holds for them, and an event on Schedule that is near (whenHost.ts). */
const waiting = whenHost<HostEntry>({
  get: (ctx, key) => kv.get(ctx, key), set: (ctx, key, value) => kv.set(ctx, key, value), del: (ctx, key) => kv.del(ctx, key), swap,
  routines: (ctx) => listRoutinesOnly(ctx), entries: (ctx) => hostEntries(ctx), pause: (ctx, r, reason) => pauseWithReason(ctx, r, reason),
  start: (ctx, id, event) => fireRoutine(ctx, id, { event, told: true }),
  missed: (ctx, id, facts) => noteMissed(ctx, id, "paused", facts),
  held: async (ctx, r, due, say) => {
    if (!holds(await pauseAll(ctx), Date.now(), due)) return false;
    if (await say()) await keepHeld(ctx, r, { via: "manual", event: MEETING_EVENT });
    return true;
  },
});

/** Routines that wait for a day or a sum in another app, and the things that wait their turn (lookHost.ts). */
const looking = lookHost({
  get: (ctx, key) => kv.get(ctx, key), set: (ctx, key, value) => kv.set(ctx, key, value), del: (ctx, key) => kv.del(ctx, key), keys: (ctx, prefix) => kv.keys(ctx, prefix), swap,
  routines: (ctx) => listRoutinesOnly(ctx), entries: (ctx) => hostEntries(ctx), pause: (ctx, r, reason) => pauseWithReason(ctx, r, reason),
  offer: async (ctx, r, sent) => (await heldBack(ctx, r, { asked: { event: sent.event } })) ?? offerEvent(ctx, r, sent), goOn: (ctx, id) => goOnWith(ctx, id),
  crowd: async (ctx, r, what) => {
    const recipe = await findRecipe(ctx, r.recipeId);
    if (recipe && !takesRecord(recipe, fillFor(waitsOn(r), recipe.inputs, r.eventInputs))) return true;
    if (!isPaused(await pauseAll(ctx), Date.now())) await noteMissed(ctx, r.id, "crowd", { type: "app", at: Date.now(), name: what });
    return false;
  },
});

/** Something that fits happened and did not start the routine, on purpose: one line in its history says so (whenAgain.ts `addMissed`). */
async function noteMissed(ctx: WorkerCtx, id: string, why: MissedWhy, facts?: EventFacts) {
  const routine = await kv.get<Routine>(ctx, KEY.routine + id);
  if (!routine || (why === "paused" && routine.enabled)) return;
  const runId = newId("run"), now = Date.now();
  await changeKv<RunRecord[]>(ctx, KEY.history + id, (past) => addMissed(past ?? [], why, facts && thingOf(facts), routine, runId, now, MAX_HISTORY));
}

/** Switch a routine off by itself, with the reason (the chat or the recipe is gone). */
async function pauseWithReason(ctx: WorkerCtx, r: Routine, reason: string) {
  const next: Routine = { ...r, enabled: false, pausedReason: reason, updatedAt: Date.now() };
  await saveRoutine(ctx, next);
  try {
    await hostSet(ctx, next);
  } catch {
    // the record still says paused; the host entry is dropped or fires into "paused"
  }
}

const COVER_OVER = "This routine covered for a teammate, and that is over.";
const COVER_LATE = "Not run: this computer was asleep or Mini was closed when it was due, and you no longer cover for your teammate.";
/** Off, because the day it was to run until is here. */
async function endRoutine(ctx: WorkerCtx, r: Routine): Promise<Routine> {
  const next: Routine = { ...r, enabled: false, updatedAt: Date.now() };
  await saveRoutine(ctx, next);
  await hostSet(ctx, next).catch((e: unknown) => ctx.log("a cover that is over is not switched off", errText(e)));
  return next;
}

const errDetail = (e: unknown) => ((e as { detail?: Record<string, unknown> })?.detail ?? {}) as Record<string, unknown>;

/**
 * A heartbeat run: send the routine's prompt into its chat as the next message, through Mini's agent. Into a bot's chat it goes
 * through the bot's work gate (apps/agent, `agent.ask.v1`): the routine, its window and who made it go with it, so a heartbeat
 * the person made runs as their own schedule and one an agent made follows the bot's rule for apps (it may wait for the owner's
 * Start in Agent's Work page, or not be taken at all).
 */
async function fireHeartbeat(ctx: WorkerCtx, routine: Routine, id: string, started: number, slot: number | undefined, by: Creator): Promise<{ rec: RunRecord; paused?: boolean }> {
  const hb = routine.heartbeat!;
  const base = { id: newId("run"), recipeId: "", routineId: id, at: started, via: "schedule" as const, steps: [], prompt: hb.prompt };
  const done = (status: RunRecord["status"], summary: string, extra: Partial<RunRecord> = {}): RunRecord => ({ ...base, durationMs: Date.now() - started, status, summary, ...extra });
  try {
    const heartbeat = { routineId: id, ...(slot !== undefined ? { scheduledFor: slot } : {}), by };
    const r = (await ctx.invoke("agent.ask.v1", { prompt: hb.prompt, conversationId: hb.conversationId, mustExist: true, mode: routine.mode ?? "ask", heartbeat, ...(anotherApp(routine.createdBy) || anotherApp(by) ? { startedBy: "app" } : {}) })) as unknown as { text?: string; status?: string; resultsHeld?: boolean; duplicate?: boolean };
    if (r?.status === "queued") return { rec: done("skipped", "It waits for your Start in Agent's Work page (the bot's rules ask first).") };
    // the host delivered this window again (Mini stopped before it wrote down that it ran): the bot ran it, or it waits, once
    if (r?.duplicate || r?.status === "duplicate") return { rec: done("skipped", RAN_ALREADY) };
    const text = (r?.text ?? "").slice(0, 20_000);
    if (r?.resultsHeld) return { rec: done("ok", "Ran. The bot's rules keep its answer for you in Agent.") };
    const line = text.replace(/\s+/g, " ").trim().slice(0, 160);
    if (r?.status === "stopped") return { rec: done("partial", line ? `The run stopped early: ${line}` : "The run stopped early.", { text }) };
    return { rec: done("ok", line || "Continued the chat.", { text }) };
  } catch (e) {
    const code = errCode(e);
    const d = errDetail(e);
    if (code === "not_found" && (d.conversation !== undefined || /no longer exists/i.test(errText(e)))) {
      // Nothing to continue any more: switch the routine off instead of failing every time.
      // As it is kept: this one may have what happened in its prompt, and may have been changed or deleted while the chat ran.
      const kept = await kv.get<Routine>(ctx, KEY.routine + id);
      if (kept) await pauseWithReason(ctx, kept, "The chat was deleted.");
      return { rec: done("error", "The chat was deleted, so the routine is paused.", { error: "The chat was deleted." }), paused: true };
    }
    if (d.reason === "not_accepted") return { rec: done("skipped", "The bot's rules never take a heartbeat like this, so it did not run.") };
    if (d.reason === "archived") return { rec: done("skipped", "The bot is archived, so it did not run. It goes on when the bot is back.") };
    if (code === "conflict" || d.reason === "chat_busy") return { rec: done("skipped", CHAT_BUSY) };
    if (code === "not_found") return { rec: done("error", "Mini's agent is not installed, so the routine could not run.", { error: "Mini's agent is not installed." }) };
    return { rec: done("error", `The agent could not run: ${errText(e)}`, { error: errText(e) }) };
  }
}

// ---------------------------------------------------------------- Focus: hold a scheduled run while a session is on

/** What Focus says: in a session (with when it ends, if it says), or not. `null`: Focus did not answer, so nothing is held. */
interface FocusState { active: boolean; endsAt?: number }

const FOCUS_TIMEOUT_MS = 4000;

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  if (typeof setTimeout !== "function") return p;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("Focus did not answer in time."), { code: "timeout" })), ms); });
  try { return await Promise.race([p, late]); } finally { if (timer !== undefined) clearTimeout(timer); }
}

const asMs = (v: unknown): number | undefined => {
  const t = typeof v === "string" ? Date.parse(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(t) ? t : undefined;
};

/** Read either Focus action's answer. A paused block counts as a session: it is still open and the person is coming back to it. */
function readFocus(out: unknown, now: number): FocusState | null {
  if (!out || typeof out !== "object") return null;
  const o = out as { status?: unknown; remainingSeconds?: unknown; session?: { endsAt?: unknown; status?: unknown } | null; markdown?: unknown };
  const status = typeof o.status === "string" ? o.status : typeof o.session?.status === "string" ? o.session.status : undefined;
  if (status === "idle" || status === "completed" || status === "cancelled") return { active: false };
  if (status === "active" || status === "paused") {
    // A paused block has no end time (the clock is stopped); an active one ends at `endsAt`, or in `remainingSeconds`.
    const ends = status === "paused" ? undefined : asMs(o.session?.endsAt) ?? (typeof o.remainingSeconds === "number" ? now + o.remainingSeconds * 1000 : undefined);
    return { active: true, ...(ends !== undefined ? { endsAt: ends } : {}) };
  }
  if (typeof o.markdown === "string") {
    if (/\bidle\b/i.test(o.markdown)) return { active: false };
    const m = /(\d+)\s*m\s+left/i.exec(o.markdown);
    if (m) return { active: true, endsAt: now + Number(m[1]) * 60_000 };
  }
  return null;
}

/** Ask Focus (read-only widget first, then the session status). Not installed, erroring, timing out or unreadable: `null`. */
async function focusState(ctx: WorkerCtx, now: number): Promise<FocusState | null> {
  for (const action of ["focus.widget.active.v1", "focus.session.status.v1"]) {
    try {
      const state = readFocus(await withTimeout(Promise.resolve(ctx.invoke(action, {})), FOCUS_TIMEOUT_MS), now);
      if (state) return state;
    } catch {
      // try the next one
    }
  }
  return null;
}

interface Deferral { slot: number; retryAt: number; until?: number }
const retryId = (id: string) => `${id}:retry`;
const ceilMinute = (ms: number) => Math.ceil(ms / 60_000) * 60_000;

async function clearDeferral(ctx: WorkerCtx, id: string) {
  if ((await kv.get<Deferral>(ctx, KEY.deferral + id)) !== null) await kv.del(ctx, KEY.deferral + id);
  await ctx.cap("schedule", "remove", { id: retryId(id) }).catch(() => {});
}

/** When the next regular slot is: from the calendar if the schedule has one, else from the host (it has already moved on). */
async function nextRegular(ctx: WorkerCtx, r: Routine, now: number): Promise<number | undefined> {
  const cal = nextRuns(r.schedule, r.tzOffsetMinutes, now + 1000, 1)[0];
  if (cal !== undefined) return cal;
  if (isOnce(r)) return undefined; // its date is the only one: what the host wakes it for next is no run
  const at = (await hostEntries(ctx)).get(r.id)?.nextAt;
  return typeof at === "number" && at > now ? at : undefined;
}

/**
 * The host's wake for a routine whose dates it has used up: give it the next ones. A one-time routine has none, so its day
 * went by without a run (Mini was closed too long, or it does not catch up): it is switched off and the person is told. Not
 * while a run held back by Focus still waits.
 */
async function calendarRefresh(ctx: WorkerCtx, routine: Routine): Promise<void> {
  const now = Date.now();
  if (!onceOver(routine, now)) { await hostSet(ctx, routine); return; }
  const held = await kv.get<Deferral>(ctx, KEY.deferral + routine.id);
  if (held && now - held.retryAt < 18 * 3_600_000) return;
  // Its day came while all routines were paused: that is what the person asked for, so it is only said in its row.
  if (holds(await pauseAll(ctx), now, prevRun(routine.schedule, routine.tzOffsetMinutes, now))) { await keepHeld(ctx, routine); await pauseWithReason(ctx, routine, onceHeldWords(routine, now)); return; }
  const why = onceMissedWords(routine, now);
  await pauseWithReason(ctx, routine, why);
  if (routine.notify === "none") return;
  await ctx.cap("notify", "toast", { text: `${routine.label} did not run. ${why}`.slice(0, 300), action: "See the routine", view: { viewId: "main", params: { tab: "routines", routineId: routine.id } } }).catch(() => undefined);
}

/**
 * A scheduled run that fell inside a Focus session. It is recorded as skipped with `DEFERRED_NOTE`. If the session's end
 * (or a 10-minute look-again when Focus gives none, e.g. paused) comes before the next regular slot, one retry is
 * registered under `<routine>:retry` (so there is at most one per routine); otherwise the next regular slot simply takes over.
 */
async function deferFiring(ctx: WorkerCtx, routine: Routine, started: number, slot: number, focus: FocusState): Promise<RunRecord> {
  const until = await nextRegular(ctx, routine, started);
  const retryAt = Math.max(ceilMinute(focus.endsAt !== undefined ? focus.endsAt + 30_000 : started + 10 * 60_000), ceilMinute(started + 60_000));
  let pending = false;
  if (until === undefined || retryAt < until) {
    const p = new Date(retryAt);
    try {
      await ctx.cap("schedule", "set", {
        id: retryId(routine.id),
        cron: `${p.getUTCMinutes()} ${p.getUTCHours()} ${p.getUTCDate()} ${p.getUTCMonth() + 1} *`,
        tzOffsetMinutes: 0,
        catchUp: true,
        action: FIRE_ACTION,
        input: { routineId: routine.id, deferred: true },
        label: `${routine.label} (after Focus)`.slice(0, 80),
        enabled: true,
        pauseAfterFailures: 0,
      });
      await kv.set(ctx, KEY.deferral + routine.id, { slot, retryAt, ...(until !== undefined ? { until } : {}) } satisfies Deferral);
      pending = true;
    } catch {
      // a host that cannot take the retry: this is a skip, and the next regular slot runs as usual
    }
  }
  if (!pending) await clearDeferral(ctx, routine.id);
  return { id: newId("run"), recipeId: routine.recipeId, routineId: routine.id, at: started, durationMs: Date.now() - started, via: "schedule", status: "skipped", summary: DEFERRED_NOTE, note: DEFERRED_NOTE, steps: [], ...(pending ? { retryAt } : {}) };
}

// ---------------------------------------------------------------- all routines paused (pauseAll.ts)

const pauseAll = async (ctx: WorkerCtx): Promise<PauseAll | null> => readPause(await kv.get<unknown>(ctx, PAUSE_KEY));

/** One line in its history says that the pause kept it from starting, and nothing else is said. */
async function keepHeld(ctx: WorkerCtx, r: Pick<Routine, "id" | "recipeId">, o: Partial<RunRecord> = {}): Promise<RunRecord> {
  const line: RunRecord = { id: newId("run"), recipeId: r.recipeId, routineId: r.id, at: Date.now(), durationMs: 0, via: "schedule", status: "skipped", summary: HELD_NOTE, note: HELD_NOTE, steps: [], ...o };
  await changeKv<RunRecord[]>(ctx, KEY.history + r.id, (past) => addHeld(past ?? [], line, MAX_HISTORY));
  return line;
}

/**
 * A start the pause keeps back: one on its schedule (`due`: the time it was for), or for something that happened. Undefined when
 * nothing does. A one-time routine whose day this was has no other: it is off then and says why, so nobody waits for it.
 */
async function heldBack(ctx: WorkerCtx, r: Routine, o: { due?: number; /** Not on its schedule: what happened, or an agent's Run now. */ asked?: { event?: string }; reregister?: boolean }): Promise<RunRecord | undefined> {
  const pause = await pauseAll(ctx), now = Date.now();
  if (!holds(pause, now, o.due)) return undefined;
  if (o.asked) return keepHeld(ctx, r, { via: "manual", ...o.asked });
  await clearDeferral(ctx, r.id);
  const rec = await keepHeld(ctx, r);
  if (isOnce(r)) await pauseWithReason(ctx, r, onceHeldWords(r, now));
  else await afterScheduledFire(ctx, r.id, rec, { reregister: o.reregister !== false, held: true, ...(o.due !== undefined ? { slot: o.due } : {}) });
  return rec;
}

/** The change an undo takes back is still the last one, or nothing is changed. */
function samePause(expected: unknown, p: PauseAll | null) {
  if (expected !== undefined && (!p || expected !== pausedAs(p))) throw Object.assign(new Error("Pausing the routines changed since, so it was left as it is."), { code: "conflict" });
}

// ---------------------------------------------------------------- note routines

/**
 * The recipe a note routine runs: the copy of the note's text taken when the person scheduled it, read and checked as a
 * recipe note is on every run. A plain-words reason when there is none or it no longer reads as a recipe.
 */
async function noteRecipeFor(ctx: WorkerCtx, routine: Routine): Promise<Recipe | string> {
  const text = await kv.get<string>(ctx, KEY.noteDef + routine.id);
  if (typeof text !== "string" || !routine.note) return "The note's copy for this schedule is missing. Schedule it again from the note.";
  try { return recipeFromNote(text, routine.note.noteId); } catch (e) { return `The note's copy cannot run: ${errText(e)}`; }
}

/** A note's schedule as Notes shows it, with the host's next run. */
async function noteSchedule(ctx: WorkerCtx, noteId: string) {
  const routine = noteRoutineOf(await listRoutinesOnly(ctx), noteId);
  if (!routine) return null;
  const host = routine.enabled ? (await hostEntries(ctx)).get(routine.id) : undefined;
  const now = Date.now();
  const seen = withHeld({ ...routine, host }, heldOf(await pauseAll(ctx), now));
  const next = nextRunOf(seen, now) ?? nextRuns(routine.schedule, routine.tzOffsetMinutes, runsFrom(seen, now), 1)[0];
  return noteScheduleView(routine, next);
}

/**
 * Take a note routine away: its host schedule, the routine, its copy and its own history (the note keeps its runs). Asked
 * from Notes, the host refuses to touch Recipes' schedule; the entry it keeps then fires into a routine that is gone, and
 * that firing (as Recipes) removes it. Nothing runs either way.
 */
async function removeNoteRoutine(ctx: WorkerCtx, r: Routine) {
  await ctx.cap("schedule", "remove", { id: r.id }).catch((e) => { if (errCode(e) !== "not_found" && errCode(e) !== "forbidden") throw e; });
  await Promise.all([kv.del(ctx, KEY.routine + r.id), kv.del(ctx, KEY.history + r.id), kv.del(ctx, KEY.manual + r.id), kv.del(ctx, KEY.window + r.id), kv.del(ctx, KEY.noteDef + r.id), clearDeferral(ctx, r.id)]);
}

// ---------------------------------------------------------------- firing

/** The scheduled instant a firing belongs to (unix ms): the same for a retry or a double wake of one slot, different for the next. */
function slotFor(routine: Routine, now: number): number {
  const cal = prevRun(routine.schedule, routine.tzOffsetMinutes, now + 1000);
  if (cal !== undefined) return cal;
  if (routine.nextSlot !== undefined && routine.nextSlot <= now + 1000) return routine.nextSlot;
  return Math.floor(now / 60_000) * 60_000;
}

/**
 * "Run now" goes through the host's scheduler, which fires the same action as a scheduled tick, so the worker is told
 * first: this flag marks the next firing (within two minutes) as a Run now, which Focus never holds, and says who asked
 * (`by`: the person, an agent, an app; `alone`: a recipe's own step). Undefined when there is none.
 */
async function takeManualFlag(ctx: WorkerCtx, id: string): Promise<{ by: Creator; alone?: boolean; own?: boolean; forApp?: boolean } | undefined> {
  const flag = await kv.get<number | { at?: number; by?: Creator; alone?: boolean; own?: boolean; forApp?: boolean }>(ctx, KEY.manual + id);
  if (flag === null) return undefined;
  await kv.del(ctx, KEY.manual + id);
  const at = typeof flag === "number" ? flag : flag.at ?? 0;
  if (!within(at, Date.now(), 120_000)) return undefined;
  return typeof flag === "number" ? { by: "you", own: true } : { by: flag.by ?? "agent", ...(flag.alone ? { alone: true } : {}), ...(flag.own ? { own: true } : {}), ...(flag.forApp ? { forApp: true } : {}) };
}

/**
 * Start a routine for an event through the host's scheduler ("run it now", not waited for), with what happened kept beside
 * it for that firing. "busy": one is waiting or going already, so this one is left out. A host without that op runs it here.
 */
async function startForEvent(ctx: WorkerCtx, id: string, sent: SentEvent): Promise<"started" | "busy" | RunRecord> {
  if (await waitingEvent(kv, ctx, id)) return "busy";
  const routine = await kv.get<Routine>(ctx, KEY.routine + id);
  if (routine) await keepNotStarted(ctx, routine).catch(() => undefined);
  // One of two that come at the same moment gets the place: the other would take away what the first one is about to be given.
  let taken = false;
  await changeKv<SentEvent>(ctx, EVENT_KEY + id, (now) => { taken = isFresh(now); return taken ? undefined : sent; });
  if (taken) return "busy";
  try {
    const res = await ctx.cap<{ started?: boolean; skipped?: boolean }>("schedule", "run", { id });
    if (!res?.skipped) return "started";
    await kv.del(ctx, EVENT_KEY + id);
    return "busy";
  } catch (e) {
    await kv.del(ctx, EVENT_KEY + id);
    if (!["not_found", "invalid_input", "forbidden"].includes(errCode(e))) throw e;
    return fireRoutine(ctx, id, { event: happenedOf(sent), by: sent.by });
  }
}

const COOLDOWN = "event-cooldown:";
/** May this routine start for an event now? Not more often than its cooldown and its limit for a day allow (eventRest.ts). `page`: each page it watches has a cooldown of its own. */
async function claimStart(ctx: WorkerCtx, routine: Routine, page?: string): Promise<"yes" | "soon" | "many"> {
  if (!(await claimPause(ctx, routine, page))) return "soon";
  const max = perDayOf(routine);
  if (max === undefined) return "yes";
  let many = false;
  await changeKv<number[]>(ctx, KEY.day + routine.id, (starts) => { const next = startToday(starts, max, Date.now()); many = !next; return next ?? undefined; });
  return many ? "many" : "yes";
}

/** Not again within its cooldown, and only once for two that ask at the same moment. */
async function claimPause(ctx: WorkerCtx, routine: Routine, page?: string): Promise<boolean> {
  const key = page ? pageKey(COOLDOWN, routine.id, page) : COOLDOWN + routine.id;
  const now = Date.now();
  const windowMs = Math.max(0, routine.cooldownSec ?? 30) * 1000;
  if (!windowMs) return true; // no rest between two: one that comes while another is about to start is "busy" (startForEvent), not left out
  const last = await kv.get<number>(ctx, key);
  if (last !== null && within(last, now, windowMs)) return false;
  try {
    const cas = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", {
      key,
      expected: last === null ? { present: false } : { present: true, value: last },
      replacement: { present: true, value: now },
    });
    if (typeof cas?.swapped === "boolean") return cas.swapped;
  } catch { /* a host without it: set it below */ }
  await kv.set(ctx, key, now);
  return true;
}

/**
 * Something this routine waits for happened: start it, or keep the thing for its turn when it is one that needs a run of its own
 * and a run is going or waits for the person. What is left out has its line in the history.
 */
async function offerEvent(ctx: WorkerCtx, routine: Routine, sent: SentEvent): Promise<"started" | "busy" | "later" | "soon" | "many" | RunRecord> {
  const facts = appFacts(sent.event, sent.payload, sent.at), lab = labOn(ctx.settings, "labsWhen");
  const may = await claimStart(ctx, routine);
  if (may !== "yes") {
    // A limit for the day is the person's to change, so that it was reached is always said.
    if (lab || may === "many") await noteMissed(ctx, routine.id, may, facts);
    return may;
  }
  const turns = waitsItsTurn(sent.event);
  if (!turns) {
    const did = await startForEvent(ctx, routine.id, sent);
    if (did === "busy" && lab) await noteMissed(ctx, routine.id, "busy", facts);
    return did;
  }
  const waits = (await kv.get(ctx, KEY.next + routine.id)) !== null || !!(await routineWaits(store(ctx), routine.id, Date.now(), () => findRecipe(ctx, routine.recipeId)));
  if (!waits) {
    // Held back by the host (background work is paused): it has its turn when that is over.
    const did = await startForEvent(ctx, routine.id, sent).catch((e: unknown) => { ctx.log("event held", errText(e)); return "busy" as const; });
    if (did !== "busy") return did;
  }
  let full = false;
  await changeKv<SentEvent[]>(ctx, KEY.next + routine.id, (list) => { const next = addNext(list, sent, Date.now()); full = !next; return next ?? undefined; });
  if (full) { await noteMissed(ctx, routine.id, "busy", facts); return "busy"; }
  await goOnWith(ctx, routine.id); // the run it waits for may have ended just now
  await looking.tick(ctx).catch((e: unknown) => ctx.log("hourly look not set", errText(e)));
  return "later";
}

/** The same for a page the person watches (pageChange.ts). */
async function offerPage(ctx: WorkerCtx, routine: Routine, watchId: string, sent: SentEvent): Promise<"started" | "own" | "soon" | "many" | "paused" | RunRecord> {
  const facts = appFacts(sent.event, sent.payload, sent.at), leave = async <W extends MissedWhy>(why: W) => { await noteMissed(ctx, routine.id, why, facts); return why; };
  // A run of this routine did something on that very page, so the change is its own doing: left out, once.
  const key = pageKey(OWN_KEY, routine.id, watchId), own = await kv.get<number>(ctx, key);
  if (own !== null) await kv.del(ctx, key);
  if (own !== null && within(own, sent.at, DAY_MS)) return leave("own");
  const may = await claimStart(ctx, routine, watchId);
  if (may !== "yes") return leave(may);
  if (!(await waiting.mayStart(ctx, routine, { ...PAGE_LIMIT, key: pageKey("", routine.id, watchId) }))) return leave("paused");
  const did = (await routineWaits(store(ctx), routine.id, Date.now(), () => findRecipe(ctx, routine.recipeId))) ? "busy" : await startForEvent(ctx, routine.id, sent);
  if (did !== "busy") return did;
  // Several pages are looked at one after the other, so another one often changed while a run is going, or waits for the person: it
  // waits for its turn. Of one page that changed twice meanwhile, the later news is kept.
  await kv.set(ctx, pageKey(HELD_KEY, routine.id, watchId), sent);
  await looking.tick(ctx).catch((e: unknown) => ctx.log("hourly look not set", errText(e))); // should that run never come to its end
  return "started";
}

/** The first thing that waits for this routine, taken from the list. */
async function nextFor(ctx: WorkerCtx, routine: Routine | null): Promise<SentEvent | undefined> {
  if (!routine) return undefined;
  const key = KEY.next + routine.id, list = await kv.get<SentEvent[]>(ctx, key);
  if (list === null) return undefined;
  const { next, rest } = takeNext(list, routine.triggerOnEvent, Date.now());
  if (!(await swap(ctx, key, list, rest))) return undefined; // another run took it
  if (!rest.length) await kv.del(ctx, key);
  return next;
}

/** The change of a page that has waited longest for this routine, taken away; the ones that waited too long are only said. */
async function nextPage(ctx: WorkerCtx, routine: Routine): Promise<SentEvent | undefined> {
  const all = await Promise.all((await kv.keys(ctx, pageKey(HELD_KEY, routine.id))).map(async (key) => ({ key, sent: await kv.get<SentEvent>(ctx, key) })));
  for (const { key, sent } of all.sort((a, b) => (a.sent?.at ?? 0) - (b.sent?.at ?? 0))) {
    await kv.del(ctx, key);
    const change = readPageChange(sent?.payload);
    if (!sent || !change || !pageFits(routine, change)) continue;
    if (within(sent.at, Date.now(), HELD_MS)) return { ...sent, payload: { ...change, ...wordsFor(routine, sent.payload) } }; // what is ticked may be less by now
    await noteMissed(ctx, routine.id, "busy", happenedOf(sent).facts);
  }
  return undefined;
}

/** Start a routine for the first thing that waits, when no run of it is going or waits. */
async function goOnWith(ctx: WorkerCtx, id: string): Promise<void> {
  const routine = await kv.get<Routine>(ctx, KEY.routine + id);
  const page = routine?.triggerOnEvent === PAGE_EVENT;
  if (!routine) await kv.del(ctx, KEY.next + id);
  if (!page && (await kv.keys(ctx, pageKey(HELD_KEY, id))).length) await forgetPages(ctx, id);
  if (!routine) return;
  // Paused while a page's change waited: it does not come late, as after a run (fireHeld).
  if (page && !routine.enabled) { for (let sent = await nextPage(ctx, routine); sent; sent = await nextPage(ctx, routine)) if (routine.pausedReason) await noteMissed(ctx, id, "paused", happenedOf(sent).facts); }
  if (!routine.enabled || isPaused(await pauseAll(ctx), Date.now()) || await routineWaits(store(ctx), id, Date.now(), () => findRecipe(ctx, routine.recipeId))) return;
  const next = page ? await nextPage(ctx, routine) : await nextFor(ctx, routine);
  if (!next) return;
  const did = await startForEvent(ctx, id, { ...next, at: Date.now() }).catch((e: unknown) => { ctx.log("event held", errText(e)); return "busy" as const; });
  if (did === "busy" && page) await kv.set(ctx, pageKey(HELD_KEY, id, readPageChange(next.payload)?.watchId), next);
  else if (did === "busy") await changeKv<SentEvent[]>(ctx, KEY.next + id, (list) => [next, ...(list ?? [])]);
}

/** After a run something started: the ones that came meanwhile, one after the other, while there is time. */
async function theRest(ctx: WorkerCtx, id: string, first: RunRecord): Promise<RunRecord> {
  let rec = first;
  while (rec.event && rec.status !== "waiting" && !isSkippedWaiting(rec) && (ctx.deadlineAt === undefined || Date.now() + NEXT_RUN_MS < ctx.deadlineAt)) {
    const routine = await kv.get<Routine>(ctx, KEY.routine + id);
    const next = routine?.enabled && !isPaused(await pauseAll(ctx), Date.now()) ? await nextFor(ctx, routine) : undefined;
    if (!next) break;
    rec = await fireRoutine(ctx, id, { event: happenedOf(next), by: next.by });
  }
  return rec;
}
/** Less time than this left, and the next one waits for the hourly look. */
const NEXT_RUN_MS = 120_000;

/**
 * The changes of pages that came while a run was going, one run for each, after it and in the same firing. What there is no
 * time left for stays for the next one; what waited too long is only said in the history.
 */
async function fireHeld(ctx: WorkerCtx, id: string): Promise<void> {
  while (ctx.deadlineAt === undefined || Date.now() + LAST_FILE_MS <= ctx.deadlineAt) {
    const routine = await kv.get<Routine>(ctx, KEY.routine + id);
    if (!routine || routine.triggerOnEvent !== PAGE_EVENT) return;
    // Its last run waits for the person: the next one comes after their answer (goOnWith).
    if (await routineWaits(store(ctx), id, Date.now(), () => findRecipe(ctx, routine.recipeId))) return;
    const sent = await nextPage(ctx, routine);
    if (!sent) return;
    const event = happenedOf(sent);
    if (routine.enabled) await fireRoutine(ctx, id, { event, by: sent.by });
    else if (routine.pausedReason) await noteMissed(ctx, id, "paused", event.facts);
  }
}

/** What is kept for each page a routine was started for: a deleted one, or one that waits for something else, leaves nothing behind. */
async function forgetPages(ctx: WorkerCtx, id: string): Promise<void> {
  const keys = await Promise.all([HELD_KEY, OWN_KEY, COOLDOWN, KEY.starts].map((prefix) => kv.keys(ctx, pageKey(prefix, id))));
  await Promise.all(keys.flat().map((key) => kv.del(ctx, key)));
}

const nextDeps = (ctx: WorkerCtx) => ({
  routines: async () => (isPaused(await pauseAll(ctx), Date.now()) ? [] : listRoutinesOnly(ctx)), recipe: (id: string) => findRecipe(ctx, id), claim: async (r: Routine) => (await claimStart(ctx, r)) === "yes",
  start: (id: string, sent: SentEvent) => startForEvent(ctx, id, sent), keep: (id: string, run: RunRecord) => remember(ctx, KEY.history + id, run), log: ctx.log,
});

/** Trigger a Bot and say what happened: triggered, deduplicated or skipped (an honest "ok", never retried) or an error. */
async function callBot(ctx: WorkerCtx, ref: BotRef, key: string, label?: string): Promise<StepResult> {
  const t0 = Date.now();
  const base = { action: BOT_TRIGGER, label: label ?? `Trigger ${ref.botTitle ? `“${ref.botTitle}”` : "Bot"}`.slice(0, 60) };
  try {
    const res = botResult(await ctx.invoke(BOT_TRIGGER, { botId: ref.botId, event: ref.event, ...(ref.payload ? { payload: ref.payload } : {}), dedupeKey: key }));
    return { ...base, status: "ok", output: { ...res, botId: ref.botId, ...(ref.botTitle ? { botTitle: ref.botTitle } : {}), dedupeKey: key }, note: describeBotResult(ref.botTitle, res), ms: Date.now() - t0 };
  } catch (e) {
    const denied = ["request_denied", "denied_by_rule", "request_expired", "timeout"].includes(errCode(e));
    const error = errCode(e) === "not_found" ? "Mini's agent cannot trigger Bots here." : errText(e);
    return { ...base, status: denied ? "denied" : "error", error, ms: Date.now() - t0 };
  }
}

/** The routine's own Bot trigger, after its run. Counted as one more step of the record. */
async function routineBot(ctx: WorkerCtx, routine: Routine, rec: RunRecord, mode: Mode, vars: Record<string, unknown>, slot: number | undefined): Promise<RunRecord> {
  const ref = routine.botTrigger!;
  const rendered = cleanBotRef({ ...ref, ...(ref.payload ? { payload: renderDeep(ref.payload, vars) } : {}) }, ROUTINE_EVENT);
  const key = dedupeKey({ ...(rec.via === "schedule" && slot !== undefined ? { routineId: routine.id, slot } : {}), runId: rec.id });
  let step: StepResult;
  if (typeof rendered === "string") step = { action: BOT_TRIGGER, label: "Trigger Bot", status: "error", error: rendered, ms: 0 };
  else if (!mayRun(mode, "local")) step = { action: BOT_TRIGGER, label: `Trigger ${ref.botTitle ? `“${ref.botTitle}”` : "Bot"}`.slice(0, 60), status: "skipped", error: gateReason("local"), ms: 0 };
  else step = await callBot(ctx, rendered, key);
  const steps = [...rec.steps, step];
  if (step.status === "ok") return { ...rec, steps, summary: `${rec.summary} · ${step.note}` };
  const why = step.status === "skipped" ? `Skipped ${step.label}: ${step.error}` : `${step.label} ${step.status === "denied" ? "was not allowed" : "failed"}: ${step.error}`;
  return { ...rec, steps, status: rec.status === "ok" ? "partial" : rec.status, summary: `${rec.summary}; ${why}` };
}

/** What made a routine fire. None of it: its own time, by the host's schedule. */
interface Firing {
  /** Run now: the person's press, or an agent or an app that asked (`by`). */
  manual?: boolean;
  /** Something happened: what a step may use of it, and the same quoted for the agent. */
  event?: Happened;
  /** The retry of a run Focus held back. */
  deferred?: boolean;
  /** The window the host's durable schedule fired it for (`input.scheduledFor`): the firing's slot. */
  window?: number;
  /** Who made this firing happen (the host's schedule and the person are `you`). */
  by?: Creator;
  /** The host started it for an event, so a failed run throws and the host counts it, as with a scheduled one. */
  told?: boolean;
  /** One of several runs for files that arrived together: the person is told once, for all of them. */
  quiet?: boolean;
  /** Only this one: what waits for it is not started. */
  alone?: boolean;
  /** Whether this firing is the person's own (teamSteps.ts), where the caller knows. Left out: as `by` says. */
  own?: boolean;
  /** Another app asked for it. */
  forApp?: boolean;
  /** The person's press of "Run again" on what an earlier run was for: it runs even while the routine is paused, as Run now does. */
  again?: boolean;
}

/** A mark of "Run again" older than any run can take is one left by a Mini that stopped. */
const AGAIN_BUSY_MS = 11 * 60_000;

/** Left over, when files are gone through one by one, for the last run's record and the message about all of them. */
const LAST_FILE_MS = 30_000;

/**
 * Files arrived. A routine that works on "the file that arrived" runs once for each, one after the other, with a line of its
 * own in the history; any other runs once for all of them. The answer names every file its runs made, which is how the host
 * knows not to start it again for those (docs/design/recipes-when.md).
 */
async function fireForFiles(ctx: WorkerCtx, routine: Routine, facts: EventFacts, again = false): Promise<RunRecord & { runs?: RunRecord[] }> {
  const files = facts.files ?? [];
  if (files.length < 2 || !usesOneFile(routine.eventInputs)) return fireRoutine(ctx, routine.id, { event: { facts, context: fileContext(facts) }, ...(again ? { again } : { told: true }) });
  const started = Date.now();
  const runs: RunRecord[] = [];
  for (const file of files) {
    if (runs.length && ctx.deadlineAt !== undefined && Date.now() + LAST_FILE_MS > ctx.deadlineAt) break;
    if (runs.length && !again && !(await kv.get<Routine>(ctx, KEY.routine + routine.id))?.enabled) break; // switched off meanwhile, by the person or for failing
    const one = oneFile(facts, file);
    runs.push(await fireRoutine(ctx, routine.id, { event: { facts: one, context: fileContext(one) }, quiet: true, again }));
  }
  // One stopped to ask, or an earlier one still waits: the files after it each have a line that offers to run on them.
  const waits = runs.find((r) => r.status === "waiting");
  if (waits) await notify(ctx, routine.notify, waits, routine.label);
  if (waits || isSkippedWaiting(runs.at(-1))) return { ...(waits ?? (runs.at(-1) as RunRecord)), runs };
  const total = Math.max(facts.count ?? 0, files.length);
  const all = filesRan(runs, total);
  const rec: RunRecord = { ...(runs.at(-1) as RunRecord), ...all, at: started, durationMs: Date.now() - started };
  await notify(ctx, routine.notify, rec, routine.label);
  if (all.status === "error" && !again) throw Object.assign(new Error(all.summary), { code: "upstream_error", detail: { routine: routine.id } });
  return { ...rec, runs };
}

/**
 * Fire a routine: run it, keep the record, tell the person. A scheduled run that failed throws after that, so the host counts it.
 * The firing is the person's own only when they made the routine too, and only the person's own Run now runs a paused routine.
 * What an event carried goes to the agent quoted, as its sender's, and never makes the agent looser than Ask.
 */
async function fireRoutine(ctx: WorkerCtx, id: string, f: Firing = {}): Promise<RunRecord> {
  const { window } = f;
  const firedBy = f.by ?? "you";
  const deferredRetry = f.deferred === true;
  const routine = await kv.get<Routine>(ctx, KEY.routine + id);
  const skip = (summary: string): RunRecord => ({ id: newId("run"), recipeId: routine?.recipeId ?? "", routineId: id, at: Date.now(), durationMs: 0, via: "schedule", status: "skipped", summary, steps: [] });
  if (!routine) {
    if (deferredRetry) await clearDeferral(ctx, id);
    return skip("This routine no longer exists.");
  }
  // The host fires a routine only when no run of it goes on: one still marked as running was cut off. "Run again" goes past the host.
  if (!f.manual && !f.event && firedBy === "you") {
    try {
      await keepCutOff(ctx, (await kv.values<RunningMark>(ctx, KEY.running)).filter((m) => m?.routineId === id && (!m.again || isCutOff(m, Date.now()))), () => true, (r) => findRecipe(ctx, r));
      if (routine.schedule.kind !== "event") await keepNotStarted(ctx, routine);
    } catch (e) { ctx.log("run cut off not kept", errText(e)); }
  }
  const runNow = !f.manual && !f.event && !deferredRetry ? await takeManualFlag(ctx, id) : undefined, runNowBy = runNow?.by;
  // started for an app's event: the host fires the same action as a tick, and what happened waits beside the routine (eventStart.ts)
  const taken = !f.manual && !f.event && !deferredRetry && runNowBy === undefined && window === undefined && firedBy === "you" ? await takeEvent(kv, ctx, id, routine.schedule.kind === "event") : undefined;
  const event = f.event ?? (taken && happenedOf(taken));
  // only the host's schedule makes a scheduled firing: anyone else's is like a Run now, with no window (a window it named
  // would be claimed in the Agent before the host's real firing of it)
  const manual = f.manual === true || runNowBy !== undefined || event !== undefined || firedBy !== "you";
  const via: RunRecord["via"] = manual ? "manual" : "schedule";
  const firer = lessTrusted(firedBy, runNowBy ?? taken?.by ?? "you");
  const by = lessTrusted(routine.createdBy ?? "you", firer);
  if (!routine.enabled && (event ? !f.again : !(manual && firer === "you"))) {
    if (deferredRetry) await clearDeferral(ctx, id);
    return skip("The routine is paused.");
  }
  // The host starts a window again when Mini stopped before it had an answer (schedule.rs `drain`). Its steps were begun, and
  // are not done twice: the history has that run, or that it was cut off with its "Try again". (A bot's check-in: the Agent knows.)
  if (window !== undefined && !manual && !isHeartbeat(routine) && (await kv.get<number>(ctx, KEY.window + id)) === window) {
    const rec = skip(RAN_ALREADY);
    await afterScheduledFire(ctx, id, rec, { reregister: true, held: true, slot: window });
    return rec;
  }
  // An entry the host kept from when it ran at a time: it waits for something now, and nothing happened.
  if (routine.when && !manual) return skip("Nothing happened for it to start from.");
  // All routines are paused: only the person's own press runs one. What a time gone by belongs to is known from its window or
  // its calendar; an interval has no time of its own, so it goes by now.
  if (!f.again && !(manual && !event && firer === "you") && (manual || !coverOver(routine, Date.now()))) {
    const due = manual ? undefined : deferredRetry ? (await kv.get<Deferral>(ctx, KEY.deferral + id))?.slot : window ?? prevRun(routine.schedule, routine.tzOffsetMinutes, Date.now() + 1000);
    const kept = await heldBack(ctx, routine, manual ? { asked: event ? { event: event.context.event } : {} } : { ...(due !== undefined ? { due } : {}), reregister: !deferredRetry });
    if (kept) return kept;
  }
  const started = Date.now();
  // One that waits for the person's answer goes first (waitingRuns.ts): this one does not start, and says why. Several in a row
  // keep one line. A wait that is over, or whose recipe has changed since, ends here and this run goes ahead.
  const waits = await routineWaits(store(ctx), id, started, () => findRecipe(ctx, routine.recipeId));
  if (waits) {
    if (deferredRetry) await clearDeferral(ctx, id);
    const rec: RunRecord = { ...skip(skippedWaiting(waits)), via, ...(event ? { event: event.context.event, ...(event.chain ? { after: event.chain.first } : {}) } : {}) };
    // What came meanwhile is not lost: its line offers to run again on it.
    const again = event && !event.chain && (routine.when || labOn(ctx.settings, "labsWhen")) ? keepAgain({ status: "partial" }, event) : undefined;
    await changeKv<RunRecord[]>(ctx, KEY.history + id, (past) => withSkipped(past ?? [], again ? { ...rec, again } : rec, waits.runId, MAX_HISTORY));
    if (!manual) await afterScheduledFire(ctx, id, rec, { reregister: !deferredRetry, held: true, slot: window ?? slotFor(routine, started) });
    return rec;
  }
  let rec: RunRecord | undefined;
  let selfPaused = false;
  let held = false;
  let slot: number | undefined;
  /** The answers this run used: what happened may have given some. */
  let used = routine.inputs ?? {};
  let ran: Recipe | undefined;
  /** What it waits for in an app the person made, when that is what started it. */
  const start = event?.context.event === RECORD && isRecordRoutine(routine) ? readRecordStart(routine.record) : null;
  // What waits for this one starts when it is done (chainStart.ts): after a run the person or their schedule began, or that something Mini knows did.
  const sentBy = taken?.by ?? firedBy;
  const begun = event ? !!event.chain || sentBy === "you" || (sentBy !== "agent" && !!knownEvent(event.context.event)) : firer === "you";
  // The run is the person's own when they made the routine and it started on their word, by its time or for what they chose.
  // Run again on what only another app knows of: its words were never seen, so they still wait for a yes.
  const seen = !f.again || !event || event.facts.type !== "app" || !!knownEvent(event.context.event);
  const starts = event ? (event.chain ? event.chain.own === true : begun && seen) : f.own ?? runNow?.own ?? (firer === "you" && !f.alone);
  const own = (routine.createdBy ?? "you") === "you" && starts;
  const forApp = !!f.forApp || !!runNow?.forApp || anotherApp(routine.createdBy);
  const then: Then | undefined = begun && !f.alone && !runNow?.alone && canBeFirst(routine) ? { by, ...(own ? { own: true as const } : {}), ...(event?.chain ? { chain: event.chain } : event ? { root: event.context.event } : {}) } : undefined;
  if (!manual) {
    const pending = await kv.get<Deferral>(ctx, KEY.deferral + id);
    if (deferredRetry) {
      // The retry only runs if its own slot is still the latest: once the next regular slot has arrived it never does.
      if (!pending || (pending.until !== undefined && started >= pending.until)) {
        await clearDeferral(ctx, id);
        rec = skip("A deferred run was dropped because the next scheduled run came first.");
        await remember(ctx, KEY.history + id, rec);
        return rec;
      }
      slot = pending.slot;
    } else {
      if (pending) await clearDeferral(ctx, id); // the next regular slot is here: it replaces the deferral
      slot = window ?? slotFor(routine, started);
    }
    if (coverOver(routine, started) || (routine.endsAt !== undefined && slot !== undefined && slot >= routine.endsAt)) {
      // It covered for a teammate, whose own runs go on from that moment (teamCover.ts). One that was due before it, while this
      // computer slept, does not come late on top of theirs: the history says so.
      if (deferredRetry) await clearDeferral(ctx, id);
      rec = { ...skip(COVER_OVER), note: COVER_OVER };
      if (slot !== undefined && slot < (routine.endsAt ?? 0)) await remember(ctx, KEY.history + id, { ...rec, summary: COVER_LATE });
      await endRoutine(ctx, routine);
      return rec;
    }
    if (routine.skipUntil !== undefined && slot < routine.skipUntil) {
      // The person asked for this one to be skipped (skip.ts): nothing runs and nothing is said. A routine that repeats every
      // few minutes would fill its history with these, so skips in a row keep one line there, the latest.
      if (deferredRetry) await clearDeferral(ctx, id);
      rec = { ...skip(SKIPPED_NOTE), note: SKIPPED_NOTE };
      const line = rec;
      await changeKv<RunRecord[]>(ctx, KEY.history + id, (past) => [line, ...(past?.[0]?.note === SKIPPED_NOTE ? past.slice(1) : past ?? [])].slice(0, MAX_HISTORY));
      await afterScheduledFire(ctx, id, rec, { reregister: !deferredRetry, held: true, slot });
      return rec;
    }
    if (routine.respectFocus) {
      const focus = await focusState(ctx, started);
      if (focus?.active) {
        rec = await deferFiring(ctx, routine, started, slot, focus);
        held = true;
      }
    }
    if (!held && deferredRetry) await clearDeferral(ctx, id);
    if (!held && window !== undefined) await kv.set(ctx, KEY.window + id, window).catch((e: unknown) => ctx.log("window not kept", errText(e)));
    if (!held && isOnce(routine)) {
      // Off before it runs, so a run cut short never comes again.
      const done = onceDone(routine, started);
      await saveRoutine(ctx, done);
      await hostSet(ctx, done).catch((e: unknown) => ctx.log("one-time schedule not switched off", errText(e)));
    }
  }
  let mode: Mode = routine.mode ?? "ask";
  const tz = offsetFor(routine.schedule, routine.tzOffsetMinutes, started);
  if (held) {
    // nothing runs
  } else if (isHeartbeat(routine) && routine.heartbeat) {
    const hb = await fireHeartbeat(ctx, event ? { ...routine, ...(isOutside(event.context.event) && routine.mode === "full" ? { mode: "ask" as const } : {}), heartbeat: { ...routine.heartbeat, prompt: `${routine.heartbeat.prompt}\n\n${eventContextBlock(event.context)}` } } : routine, id, started, slot, by);
    rec = hb.rec;
    selfPaused = !!hb.paused;
  } else {
    const found = routine.note ? await noteRecipeFor(ctx, routine) : await findRecipe(ctx, routine.recipeId);
    const recipe = typeof found === "string" || !found ? undefined : watchAsSaved(found, routine.inputs ?? {}, routine.allow ?? []);
    if (!recipe) {
      const why = typeof found === "string" ? found : "Its recipe was deleted.";
      await pauseWithReason(ctx, routine, why);
      selfPaused = true;
      rec = { ...skip(`${why} The routine is paused.`), status: "error", error: why, ...(typeof found === "string" ? {} : { summary: RECIPE_GONE, fail: { cause: "recipe" } satisfies RunFail }) };
    } else {
      mode = recipe.mode;
      ran = recipe;
      try {
        const name = waitsOn(routine);
        const missing = event ? null : needsEvent(name, recipe.inputs, routine.inputs, fillFor(name, recipe.inputs, routine.eventInputs));
        if (missing && routine.when) {
          // It has no other way to run, so a press that finds nothing to run on is no failure of it.
          rec = { ...skip(missing), via, why: askedBy(firer) };
          await remember(ctx, KEY.history + id, rec);
          return rec;
        }
        if (missing) throw new Error(missing);
        const may = (a: string) => allowed(recipe.actions, a);
        const itself = !event ? null : (start ? recordItself(start, recipe, may) : startsItself(name, may)) ?? startsItself(event.chain?.root, may) ?? (knownEvent(name)?.causes ? causedCircle(routine, await listRoutinesOnly(ctx), mayOf(await allRecipes(ctx))) : null);
        const command = event ? commandProblem(eventOf(routine), recipe, fillFor(name, recipe.inputs, routine.eventInputs)) : null;
        if (itself ?? command) throw new Error(itself ?? command ?? "");
        const answers = event && eventAnswers(recipe, routine, event);
        used = answers?.values ?? resolveInputs(recipe, routine.inputs);
        const { handoff: _h, ...r } = await execute(ctx, recipe, used, { headless: true, tz, allow: routine.allow ?? [], via, routineId: id, mine: personsRoutine(by, !!f.alone || !!runNow?.alone, !!routine.note), own, ...(forApp ? { forApp } : {}), ...(f.again ? { again: true } : {}), ...(manual ? {} : { slot }), ...(by !== "you" || event ? { untrusted: true } : {}), ...(routine.notify === "island" || routine.notify === WHEN_NEEDED ? { saysDone: true } : {}), digest: runDigest(found as Recipe), ...(then ? { then } : {}), ...(event && answers ? { event: { ...event, answers } } : {}) });
        rec = r;
      } catch (e) {
        const why = whyStopped(recipe, { ...factsOf(e), values: routine.inputs ?? {}, given: event ? Object.keys(fillFor(waitsOn(routine), recipe.inputs, routine.eventInputs)) : undefined, routine: true });
        rec = { ...skip(why?.say ?? errText(e)), status: "error", error: errText(e), ...(why ? { fail: why.fail } : {}) };
      }
    }
  }
  let out = withoutDocuments(rec!);
  if (!held && routine.botTrigger && out.status !== "error" && out.status !== "waiting") {
    out = await routineBot(ctx, routine, { ...out, via }, mode, { ...templateVars(used, started, tz), routine: routine.label }, manual ? undefined : slot);
  }
  if (manual) out = { ...out, via };
  if (event) out = { ...out, event: event.context.event, ...(event.chain ? { after: event.chain.first } : {}) };
  out = { ...out, summary: plainWhy(out.summary) };
  // Whoever has not turned the lab on sees what a run says of its start as before.
  const page = event?.context.event === PAGE_EVENT ? readPageChange(event.context.payload) : null;
  const lab = !!routine.when || !!page || event?.context.event === RECORD || labOn(ctx.settings, "labsWhen");
  if (page && actedOn(out.steps, page.url)) await kv.set(ctx, pageKey(OWN_KEY, id, page.watchId), Date.now());
  if (lab && !held) out = { ...out, why: event ? (event.chain ? `After “${event.chain.first.title}”` : f.again ? ranAgain(event.facts) : start ? recordWhy(start, event.context.payload) : whyWords(routine.when, event.context.event, event.facts)) : manual ? askedBy(firer) : onSchedule(routine, deferredRetry) };
  const watch = watchSaid(out);
  if (watch) out = { ...out, summary: watch.summary };
  if (ran && !held && then) {
    const started = await startNext(nextDeps(ctx), out, ran, used, { routineId: id, ...then });
    if (started.length) out = { ...out, started };
  }
  // Only what is kept has it: what is answered goes to whoever told of the event.
  const again = event && !event.chain && lab ? keepAgain(out, event) : undefined;
  await remember(ctx, KEY.history + id, again ? { ...out, again } : out);
  // A note routine's runs show in the note's Recent runs too, beside the ones the person ran from the note.
  if (routine.note) await remember(ctx, KEY.noteRuns + routine.note.noteId, out).catch((e: unknown) => ctx.log("note run not kept", errText(e)));
  if (!isHeartbeat(routine)) await publishSidebar(ctx);
  if (!held && !f.quiet && (!watch || (watch.changed && !watch.told))) await notify(ctx, routine.notify, !manual && isOnce(routine) ? { ...out, summary: `${out.summary.replace(/\.$/, "")}. It was to run once, so it is off now.` } : out, routine.label, !!watch);
  // The host counts the runs it starts for files. A press of "Run again" does not count toward pausing it.
  if (event && !selfPaused && !f.again && routine.when?.on !== "file") selfPaused = await countEventRun(ctx, id, out);
  if (!manual) selfPaused = (await afterScheduledFire(ctx, id, out, { reregister: !deferredRetry, held, slot })) || selfPaused;
  if ((!manual || f.told) && !selfPaused && !held && out.status !== "skipped" && runFailed(out)) {
    throw Object.assign(new Error(out.summary), { code: "upstream_error", detail: { runId: out.id, routine: id } });
  }
  return withoutAsked(out);
}

/**
 * After a run its event started: the host counts only its own firings, so failures in a row are counted here, and a routine
 * that keeps failing is paused as a scheduled one is. Returns true if it was paused.
 */
async function countEventRun(ctx: WorkerCtx, id: string, rec: RunRecord): Promise<boolean> {
  try {
    const cur = await kv.get<Routine>(ctx, KEY.routine + id);
    if (!cur || rec.status === "skipped") return false;
    const failures = runFailed(rec) ? (cur.failures ?? 0) + 1 : 0;
    if (failures >= PAUSE_AFTER_FAILURES && cur.enabled) {
      await pauseWithReason(ctx, { ...cur, failures: 0 }, `Paused after ${failures} failed runs in a row: ${rec.summary}`.slice(0, 200));
      return true;
    }
    if (failures !== (cur.failures ?? 0)) await changeKv<Routine>(ctx, KEY.routine + id, (now) => (now ? { ...now, failures } : undefined));
  } catch {
    // the run is recorded either way
  }
  return false;
}

/**
 * After a scheduled firing: keep the host entry pointing at the next slot. A time-zone routine is re-registered for its
 * next firing (DST-exact); because that resets the host's own failure count, this worker counts the failures of such
 * routines and pauses them after `PAUSE_AFTER_FAILURES` in a row. Any other routine just remembers the host's next slot.
 * Returns true if the routine was paused.
 */
async function afterScheduledFire(ctx: WorkerCtx, id: string, rec: RunRecord, o: { reregister: boolean; held: boolean; slot?: number }): Promise<boolean> {
  try {
    const cur = await kv.get<Routine>(ctx, KEY.routine + id);
    if (!cur) return false;
    const zoned = isZoned(cur.schedule);
    const failures = zoned && !o.held && rec.status !== "skipped" ? (runFailed(rec) ? (cur.failures ?? 0) + 1 : 0) : undefined;
    /** What the run changes, on the routine as it is then: whatever the person changed meanwhile stays. */
    const after = (r: Routine): Routine => {
      const { skipUntil, ...rest } = r, over = skipUntil !== undefined && skipUntil <= Date.now();
      return over || failures !== undefined ? { ...(over ? rest : r), ...(failures === undefined ? {} : { failures }) } : r;
    };
    let next = after(cur), there = false;
    if (failures !== undefined && failures >= PAUSE_AFTER_FAILURES && cur.enabled) {
      await pauseWithReason(ctx, next, `Paused after ${failures} failed runs in a row: ${rec.summary}`.slice(0, 200));
      return true;
    }
    const at = zoned && o.reregister && next.enabled ? undefined : (await hostEntries(ctx)).get(id)?.nextAt ?? undefined;
    await changeKv<Routine>(ctx, KEY.routine + id, (now) => {
      there = !!now;
      if (!now) return undefined;
      next = after(now);
      if (at !== undefined && at !== next.nextSlot) next = { ...next, nextSlot: at };
      return next === now ? undefined : next;
    });
    if (there && zoned && o.reregister && next.enabled) {
      await hostSet(ctx, next, o.slot);
      // Changed while the host was told: it has to have the newer one.
      const now = await kv.get<Routine>(ctx, KEY.routine + id);
      if (now && now.updatedAt !== next.updatedAt) await hostSet(ctx, now);
    }
  } catch {
    // the run is recorded either way; the next listing re-registers a zone routine
  }
  return false;
}

/** Each routine that runs after another one with that one's name as it is now, or that it is gone. */
async function namedFirsts<T extends Routine>(ctx: WorkerCtx, routines: T[]): Promise<T[]> {
  if (!routines.some(waitsFor)) return routines;
  const titles = new Map((await allRecipes(ctx)).map((r) => [r.id, r.title])), labels = new Map(routines.map((r) => [r.id, r.label]));
  return routines.map((r) => {
    const a = waitsFor(r);
    if (!a) return r;
    const { gone: _g, ...ref } = a;
    const title = a.routineId ? labels.get(a.routineId) : titles.get(a.recipeId ?? "");
    return { ...r, after: title === undefined ? { ...ref, gone: true as const } : { ...ref, title } };
  });
}

/** Why a routine can't be kept beside the others (chain.ts), thrown in words. Read only for one that starts on an event. */
async function checkChain(ctx: WorkerCtx, r: Routine, code: string): Promise<void> {
  if (!r.triggerOnEvent) return;
  const problem = chainProblem(r, await listRoutinesOnly(ctx), mayOf(await allRecipes(ctx)));
  if (problem) throw Object.assign(new Error(problem), { code, detail: { routine: r.id } });
}

/** Runs that Mini closing cut off, or never let start, get their line in the history (cutOff.ts). Never fails what asked. */
async function tidyCutOff(ctx: WorkerCtx): Promise<void> {
  try {
    const now = Date.now(), over = (await kv.values<RunningMark>(ctx, KEY.running)).filter((m) => m && isCutOff(m, now));
    const waiting = await kv.keys(ctx, EVENT_KEY);
    if (!over.length && !waiting.length) return;
    const routines = await listRoutinesOnly(ctx);
    await keepCutOff(ctx, over, (id) => routines.some((r) => r.id === id), (id) => findRecipe(ctx, id));
    for (const r of routines) if (waiting.includes(EVENT_KEY + r.id)) await keepNotStarted(ctx, r);
  } catch (e) { ctx.log("runs cut off not kept", errText(e)); }
}

/**
 * A custom schedule made before it could have a time zone was kept by the offset of its day, and ran an hour off once the clocks
 * changed. One made by this device's clock gets the device's zone; its next run then registers the right dates (`afterScheduledFire`).
 */
async function clockedCrons<T extends Routine & { history: RunRecord[] }>(ctx: WorkerCtx, routines: T[]): Promise<T[]> {
  const bare = (r: Routine) => r.schedule.kind === "cron" && !r.schedule.timeZone;
  if (!routines.some(bare)) return routines;
  const { zone } = await deviceClock(ctx);
  return Promise.all(routines.map(async (r) => {
    if (!zone || !bare(r) || r.tzOffsetMinutes !== zoneOffsetAt(zone, r.updatedAt ?? r.createdAt)) return r;
    const next = { ...r, schedule: { ...r.schedule, timeZone: zone } }, { history: _h, ...plain } = next;
    await saveRoutine(ctx, plain);
    return next;
  }));
}

/** The routines with the host's view merged in: a routine the host switched off (repeated failures) shows as paused with why. */
async function reconciledRoutines(ctx: WorkerCtx): Promise<{ routines: (Routine & { history: RunRecord[]; host?: HostEntry; held?: { until?: number } })[]; pause: PauseAll | null }> {
  const [{ rows: listed, pause }, host] = await Promise.all([listRoutines(ctx), hostEntries(ctx)]);
  const held = heldOf(pause, Date.now());
  const routines = await namedFirsts(ctx, await clockedCrons(ctx, listed));
  const out: (Routine & { history: RunRecord[]; host?: HostEntry })[] = [];
  for (const r of routines) {
    const h = host.get(r.id);
    let cur = r;
    if (r.enabled && coverOver(r, Date.now())) {
      const { history, ...plain } = r;
      cur = { ...await endRoutine(ctx, plain), history };
    }
    if (h && !h.enabled && cur.enabled && h.pausedReason === FLOOD_REASON && holds(pause, h.lastAt ?? Date.now(), h.lastAt ?? undefined)) {
      // The host counted the files that came during the pause. None of them started anything, so it goes on waiting for the next.
      const { history: _h3, ...plain } = r;
      await hostSet(ctx, plain).catch(() => undefined);
    } else if (h && !h.enabled && cur.enabled && !h.pausedReason && r.when?.on === "file") {
      // Nobody switched it off: watching its folder again did not go through (whenHost.ts `watchAgain`).
      const { history: _h4, ...plain } = r;
      await hostSet(ctx, plain).catch(() => undefined);
    } else if (h && !h.enabled && cur.enabled && h.pausedReason) {
      cur = { ...r, enabled: false, pausedReason: h.pausedReason };
      // The host stopped it for starting too often: the history says so too, once.
      if (r.when && h.pausedReason === FLOOD_REASON && !r.history[0]?.missed) {
        const paused = cur, runId = newId("run"), at = h.lastAt ?? Date.now();
        let history: RunRecord[] = [];
        await changeKv<RunRecord[]>(ctx, KEY.history + r.id, (past) => (history = addMissed(past ?? [], "paused", undefined, paused, runId, at, MAX_HISTORY)));
        cur = { ...cur, history: history.slice(0, 10).map(againName) };
      }
      const { history: _h, ...plain } = cur;
      await saveRoutine(ctx, plain);
    }
    let entry = h;
    // A time-zone routine's host entry is a one-off date: bring it back if DST moved it, or it ran out (never while a run is due).
    if (h && cur.enabled && isZoned(cur.schedule) && !(typeof h.nextAt === "number" && h.nextAt <= Date.now() + 1000)) {
      const from = Date.now() + 1000;
      const want = nextRuns(cur.schedule, cur.tzOffsetMinutes, from, 1)[0];
      if (want !== undefined && h.nextAt !== want) {
        try {
          const { history: _h2, ...plain } = cur;
          entry = await hostSet(ctx, plain as Routine, from);
        } catch {
          // keep the listing working
        }
      }
    }
    out.push(withHeld({ ...cur, ...(entry ? { host: entry } : {}) }, held));
  }
  return { routines: out, pause };
}

const pausedNow = (p: PauseAll) => ({ since: p.from, ...(p.until !== undefined ? { until: p.until } : {}) });

async function listedNow(ctx: WorkerCtx) {
  const { routines, pause } = await reconciledRoutines(ctx);
  // Only the person gets what a run found in a document (readInside.ts), and no other app what it was told by their team.
  const mine = mayReadHere(ctx.actor, ctx.task, false), other = callerOf(ctx).startsWith("app:");
  const listed = routines.map(({ stands: _, ...r }) => (mine ? r : { ...r, history: r.history.map(withoutFound).map((h) => (other ? withoutTeam(h) : h)) }));
  return { routines: listed, ...(isPaused(pause, Date.now()) ? { paused: pausedNow(pause) } : {}) };
}

/** The person's clock: the device the Recipes view was last open on, else this computer's. */
const clockOf = async (ctx: WorkerCtx) => personClock(await kv.get<unknown>(ctx, KEY.device).catch(() => undefined));

/** The same, for days said in words. */
async function deviceClock(ctx: WorkerCtx): Promise<Clock> {
  const d = await clockOf(ctx);
  return { ...(d.timeZone ? { zone: d.timeZone } : {}), tz: d.tzOffsetMinutes };
}

const countOn = async (ctx: WorkerCtx): Promise<number> => (await listRoutinesOnly(ctx)).filter((r) => r.enabled).length;

/** What the person paused stays paused until they say otherwise, as with one routine (`recipes.routine.resume.v1`). */
function mayEndPause(p: PauseAll, by: Creator) {
  if (by !== "you" && p.by !== by) throw Object.assign(new Error("Only the person can change this pause (Recipes, Routines)."), { code: "forbidden" });
}

/** This app's id: the host's scheduler and Recipes' own view call its actions as it. */
const RECIPES_ID = "dev.mini.recipes";
/**
 * Apps whose calls are the person's: Recipes (its own view, and the host's scheduler firing a routine) and the Agent (Bot
 * Studio's Turn on schedule, in its view; a bot's or the agent's own run reaches Recipes as `agent`, never as the app).
 */
const PERSON_APPS: ReadonlySet<string> = new Set([RECIPES_ID, "dev.mini.agent"]);

/** Who is calling, as the host verified it: the person (Mini, the shell, the apps above), an agent, or another app. */
function callerOf(ctx: WorkerCtx): Creator {
  const a = ctx.actor as { kind?: string; appId?: string };
  if (a.kind === "user" || a.kind === "system") return "you";
  if (a.kind === "app") return a.appId && !PERSON_APPS.has(a.appId) ? `app:${a.appId}` : "you";
  return "agent";
}

/** Who sent an event, for its quote: the app, or what kind of caller. */
const senderOf = (ctx: WorkerCtx): string => (ctx.actor.kind === "app" ? `app:${(ctx.actor as { appId?: string }).appId ?? ""}` : ctx.actor.kind);

const createdBy = callerOf;

/** An undo's check (undo.ts): the routine must still be as the change left it, else nothing changes. */
function unchangedSince(expected: unknown, r: Routine) {
  const problem = expectedProblem(expected, r);
  if (problem) throw Object.assign(new Error(problem), { code: "conflict", detail: { routine: r.id } });
}

/**
 * Keep a routine being deleted for its way back (undo.ts `KEPT_DAYS`), with its run history, and let go of kept ones past
 * their time. Returns when it was kept, or undefined when it could not be (the delete still goes ahead, with no way back).
 */
async function keepDeleted(ctx: WorkerCtx, r: Routine, by: string): Promise<number | undefined> {
  const now = Date.now();
  try {
    const history = (await kv.get<RunRecord[]>(ctx, KEY.history + r.id)) ?? [];
    const definition = r.note ? await kv.get<string>(ctx, KEY.noteDef + r.id) : null;
    await kv.set(ctx, KEY.kept + r.id, { routine: r, history, keptAt: now, deletedBy: by, ...(typeof definition === "string" ? { definition } : {}) } satisfies KeptRoutine<Routine, RunRecord>);
  } catch {
    return undefined;
  }
  try {
    for (const k of await kv.values<KeptRoutine<Routine>>(ctx, KEY.kept)) {
      if (keptExpired(k, now) && k.routine?.id) await kv.del(ctx, KEY.kept + k.routine.id);
    }
  } catch {
    // tidying is best effort: a kept routine past its time can't be put back anyway
  }
  return now;
}

/**
 * Keep a recipe as it was before a delete or a save over it, for its way back (undo.ts `KEPT_DAYS`), and let go of kept
 * ones past their time and of a recipe's earlier versions past `KEPT_VERSIONS`. Returns when it was kept, or undefined when
 * it could not be (the change still goes ahead, with no way back).
 */
async function keepRecipe(ctx: WorkerCtx, k: Omit<KeptRecipe<Recipe>, "keptAt">): Promise<number | undefined> {
  let keptAt = Date.now();
  try {
    while ((await kv.get<KeptRecipe>(ctx, keptRecipeKey(k.id, keptAt))) !== null) keptAt += 1;
    await kv.set(ctx, keptRecipeKey(k.id, keptAt), { ...k, keptAt } satisfies KeptRecipe<Recipe>);
  } catch {
    return undefined;
  }
  try {
    const all = (await kv.values<KeptRecipe>(ctx, KEPT_RECIPE)).filter((o) => typeof o?.id === "string" && typeof o.keptAt === "number");
    const versions = all.filter((o) => o.id === k.id && o.kind === "replaced").sort((a, b) => b.keptAt - a.keptAt);
    const drop = [...all.filter((o) => keptExpired(o, keptAt)), ...versions.slice(KEPT_VERSIONS)];
    for (const o of drop) await kv.del(ctx, keptRecipeKey(o.id, o.keptAt));
    // One that was deleted and can't be put back any more has no page left to show its runs.
    for (const o of drop) if (o.kind === "deleted" && o.id !== k.id && !(await findRecipe(ctx, o.id))) await kv.del(ctx, logKey(o.id));
  } catch {
    // tidying is best effort: a kept recipe past its time can't be put back anyway
  }
  return keptAt;
}

/** Who asks to change a routine: the person only from Mini, the shell or Bot Studio, never a recipe's own step (routineUpdate.ts). */
const editorFor = (ctx: WorkerCtx): Creator => editorOf(ctx.actor as { kind?: string; appId?: string }, ctx.task, callerOf(ctx));

/** Keep how a routine was before a change, for its way back, and let go of old ones, as `keepRecipe` does. Undefined when it could not be kept. */
async function keepEdit(ctx: WorkerCtx, r: Routine, by: Creator): Promise<number | undefined> {
  let keptAt = Date.now();
  try {
    while ((await kv.get<KeptEdit>(ctx, keptEditKey(r.id, keptAt))) !== null) keptAt += 1;
    await kv.set(ctx, keptEditKey(r.id, keptAt), editKept(r, keptAt, by));
  } catch {
    return undefined;
  }
  try {
    const all = (await kv.values<KeptEdit>(ctx, KEPT_EDIT)).filter((k) => typeof k?.id === "string" && typeof k.keptAt === "number");
    const mine = all.filter((k) => k.id === r.id).sort((a, b) => b.keptAt - a.keptAt);
    for (const k of new Set([...all.filter((k) => keptExpired(k, keptAt)), ...mine.slice(KEPT_EDITS)])) await kv.del(ctx, keptEditKey(k.id, k.keptAt));
  } catch {
    // tidying is best effort: one past its time can't be used anyway
  }
  return keptAt;
}

/**
 * Keep a changed routine and tell the host, where what the host has of it changed. Refused by the host, the routine is as it was
 * again, there too.
 */
async function saveChanged(ctx: WorkerCtx, was: Routine, next: Routine): Promise<HostEntry | undefined> {
  await saveRoutine(ctx, next);
  if (!hostDiffers(was, next)) return undefined;
  try {
    return await hostSet(ctx, next);
  } catch (e) {
    await saveRoutine(ctx, was);
    await hostSet(ctx, was).catch(() => undefined);
    throw e;
  }
}

async function findRoutine(ctx: WorkerCtx, id: unknown): Promise<Routine> {
  const key = String(id ?? "");
  if (!key) throw Object.assign(new Error('"id" is required'), { code: "invalid_input" });
  const r = await kv.get<Routine>(ctx, KEY.routine + key);
  if (!r) throw Object.assign(new Error(`There is no routine "${key}".`), { code: "not_found" });
  return r;
}

async function findRecipe(ctx: WorkerCtx, id: string): Promise<Recipe | undefined> {
  if (!id) return undefined;
  const builtin = BUILTIN.find((b) => b.id === id);
  if (builtin) {
    const [stored, hidden] = await Promise.all([
      kv.get<Recipe>(ctx, KEY.recipe + id),
      kv.get<string[]>(ctx, KEY.hidden),
    ]);
    if (stored && isOwn(stored)) return stored;
    if (hidden?.includes(id)) return undefined;
    return { ...builtin, ...(stored ?? {}), builtin: true };
  }
  return (await kv.get<Recipe>(ctx, KEY.recipe + id)) ?? undefined;
}

/** The actions installed here, as the host lists them: a run reads each one's side effect to apply the recipe's mode before a step runs. */
async function hostActions(ctx: WorkerCtx): Promise<(ListedAction & { sideEffect: SideEffect })[]> {
  const r = await ctx.cap<{ actions?: (ListedAction & { sideEffect: SideEffect })[] }>("actions.invoke", "list", {});
  return r?.actions ?? [];
}

const errCode = (e: unknown) => (e as { code?: string })?.code ?? "";
const errText = (e: unknown) => maskSecrets(diskWhy(((e as { message?: string })?.message ?? String(e)).slice(0, 2000))).slice(0, 500);

async function activityDigest(input: { day?: string; tzOffsetMinutes?: number } | undefined, ctx: WorkerCtx, runTz?: number) {
  const day = input?.day === "today" ? "today" : "yesterday";
  // In a run, the day is the one the run itself goes by.
  const tz = typeof input?.tzOffsetMinutes === "number" ? (await tzFor(ctx, input.tzOffsetMinutes)).tz : runTz ?? (await tzFor(ctx, undefined)).tz;
  const [from, to] = dayRange(day, Date.now(), tz);
  const r = await ctx.cap<{ items?: ActivityRow[] }>("activity.read", "list", { since: from, before: to, limit: 500 });
  const reads = new Set((await hostActions(ctx).catch(() => [])).filter((a) => a.sideEffect === "none").map((a) => a.id));
  return digestActivity(r?.items ?? [], from, to, tz, (action) => reads.has(action) || knownRead(action));
}

/** The time zone for a call: the one given, else the person's clock (`clockOf`). */
async function tzFor(ctx: WorkerCtx, given: unknown) {
  return resolveTz(given, given === undefined || given === null ? await kv.get<{ tzOffsetMinutes?: number }>(ctx, KEY.device).catch(() => undefined) : undefined);
}

/** The facts in a text, with days read the way the person writes theirs. */
const findIn = async (input: TextFindInput, ctx: WorkerCtx) => textFind(input, dayOrderOf(await kv.get<unknown>(ctx, KEY.device).catch(() => null)));

/** This app's own step actions run in-process (no round trip through the dispatcher). */
const OWN: Record<string, { side: SideEffect; run: (input: any, ctx: WorkerCtx, tz: number) => Promise<unknown> }> = {
  "recipes.activity.v1": { side: "none", run: activityDigest },
  [TEXT_LIST]: { side: "none", run: async (input, _ctx, tz) => textList(input, { tz, now: Date.now() }) },
  [QUESTION]: { side: "none", run: async () => { throw new Error("A question waits for the person."); } }, // asked in runSteps
  [TEXT_LINES]: { side: "none", run: async (input) => textLines(input) },
  [TEXT_JOIN]: { side: "none", run: async (input, _ctx, tz) => textJoin(input, { tz, now: Date.now() }) },
  [TEXT_FIND]: { side: "none", run: (input, ctx) => findIn(input, ctx) },
};

/** What an error says of why a run stopped (whyStopped.ts). */
const factsOf = (e: unknown): Pick<StopFacts, "code" | "message" | "detail"> => ({ code: errCode(e), message: (e as { message?: string })?.message ?? String(e), detail: (e as { detail?: unknown })?.detail });
/** The apps with an action here, by the host's list. */
const appsIn = (host: readonly ListedAction[]): Set<string> => new Set([...host.flatMap((a) => (typeof a.appId === "string" ? [a.appId] : [])), RECIPES_ID]);

interface ExecOpts {
  headless: boolean; tz: number; allow: string[]; via: RunRecord["via"]; routineId?: string;
  /** The scheduled instant of this firing (scheduled runs only): the Bot trigger's dedupeKey is built from it. */
  slot?: number;
  /** The person's "Run again" of a missed start, which the host does not know of. */
  again?: boolean;
  /** Someone other than the person made or fired it: its agent part runs no looser than Ask. */
  untrusted?: boolean;
  /** The person started it, themselves or by a routine of their own: only then may it read what an app keeps for that (privateReads.ts). */
  mine?: boolean;
  /** The run is the person's own: only then does it work with their team by itself (teamSteps.ts). */
  own?: boolean;
  /** Another app started it or made its routine: the agent goes without what that app's own ask would (apps/agent core/app-asks.ts). */
  forApp?: boolean;
  /** The inputs that hold what teammates answered (teamAsks.ts). */
  fromTeam?: readonly RecipeInput[];
  /** The steps that ask first which the person said yes to for this run. Absent (a routine, an agent): every such step is skipped. */
  confirmed?: ReadonlySet<number>;
  /** The steps a run that something started waited at, and the person said yes to (asking.ts `askYes`). */
  yes?: ReadonlySet<number>;
  /** It is one run of a list: a step may not run a recipe that stops for the person (runsAnother.ts). */
  inList?: boolean;
  /** The run it goes on from: a step that goes through a list leaves out what that one tried (eachRest.ts). */
  next?: RunRecord;
  /** Something happened and started it: what a step may use, the same quoted for the agent, and the answers taken from it. */
  event?: Happened & { answers: EventAnswers };
  /** The run's key: the person's Stop (`recipes.note.stop.v1`, `recipes.run.stop.v1`) is read before each step. */
  stopKey?: string;
  /** What the recipe was when the run began (`runDigest`), where `recipe` had something added for this run. */
  digest?: string;
  /** What starts once it is done, kept while it waits for an answer. */
  then?: Then;
  /** Going on after a question was answered (waitingRuns.ts), or from the step an earlier run stopped at (retryRun.ts): the steps up to it are done and never run again. */
  from?: RunState;
  /** What the step it goes on from had done of its list in the earlier run (retryRun.ts). */
  part?: KeptRetry["part"];
  /** The run's id, when what it needs to be tried again is kept as it goes (retryRun.ts). */
  runId?: string;
  /** A routine's own message in the island says when it is done, so its run's entry there leaves without a word. */
  saysDone?: boolean;
  /** Told of each step as it begins; the agent part counts as the one after the last (runActivity.ts). */
  onStep?: (index: number) => void;
}

/** Do a run and show it in the island and the menu bar while it goes, unless an agent runs it: the agent's own run shows there. */
async function shown(ctx: WorkerCtx, recipe: Recipe, o: ExecOpts, run: (o: ExecOpts) => Promise<RunOutput>): Promise<RunOutput> {
  if (o.via === "agent") return run(o);
  const show = showRun(ctx, {
    key: o.stopKey ?? newId("run"), canStop: o.stopKey !== undefined, parts: recipe.steps.length + (o.headless && recipe.prompt.trim() ? 1 : 0), routine: o.routineId !== undefined,
    ...(o.saysDone ? { saysDone: true } : {}), ...(o.via === "schedule" ? { saysFailed: true } : {}),
  });
  let out: RunOutput | null = null;
  try {
    out = await run({ ...o, onStep: show.at });
    return out;
  } finally { await show.end(out); }
}

/** The person's Stop, written by `recipes.note.stop.v1`: read before each step of the run it names. A read that fails goes on. */
async function stopAsked(ctx: WorkerCtx, key: string | undefined): Promise<boolean> {
  if (!key) return false;
  try { return (await kv.get<number>(ctx, KEY.noteStop + key)) !== null; } catch { return false; }
}

/** Wait inside a run, between two tries of a step. The host stops the timer with the call. */
const pause = (ms: number) => new Promise<void>((resolve) => { if (typeof setTimeout === "function") setTimeout(resolve, ms); else resolve(); });

type Tried = { ok: true; output: unknown; tries: number } | { ok: false; error: unknown; tries: number; noTime?: boolean; stopped?: boolean };
/** Do a step once, or, for one that may be tried again, up to 3 times while there is time (stepFail.ts) and nobody pressed Stop. */
async function tryStep(call: () => Promise<unknown>, again: boolean, deadline: number, stop: () => Promise<boolean>): Promise<Tried> {
  for (let tries = 1; ; tries++) {
    const at = Date.now();
    try {
      return { ok: true, output: await call(), tries };
    } catch (error) {
      const wait = again && worthRetry(errCode(error), errDetail(error)) ? RETRY_WAITS[tries - 1] : undefined;
      if (wait === undefined) return { ok: false, error, tries };
      if (!roomFor(Date.now(), deadline, wait, Date.now() - at)) return { ok: false, error, tries, noTime: true };
      await pause(wait);
      if (await stop()) return { ok: false, error, tries, stopped: true };
    }
  }
}

/** Forget what the person last answered (lastAnswers.ts): the recipe is gone, or `now` asks something else. Never fails the change itself. */
async function dropAnswers(ctx: WorkerCtx, id: string, now?: Recipe) {
  try {
    const kept = await kv.get<LastAnswers>(ctx, KEY.last + id);
    if (kept !== null && (!now || kept?.shape !== inputsShape(now))) await kv.del(ctx, KEY.last + id);
  } catch (e) { ctx.log("last answers not dropped", errText(e)); }
}
/** A no, or nobody there to say yes. An app that only took too long said neither. */
const isNo = (e: unknown): boolean => ["request_denied", "denied_by_rule", "request_expired"].includes(errCode(e)) || (errCode(e) === "timeout" && errDetail(e).request !== undefined);

const RECIPE_GONE = "Its recipe was deleted, so nothing ran. The routine is paused.";

/** Recipes' own actions that run a recipe or a routine. */
const RUNS_ONE: ReadonlySet<string> = new Set(["recipes.run.v1", "recipes.routine.run.v1", FIRE_ACTION]);

/** Why a step did not run after the person pressed Stop. */
const STOPPED = "you stopped the run";

/**
 * Run a recipe, marked as running in Mini's sidebar while its steps go (flow TAB-30): the mark is kept under
 * `running:<id>` and dropped at the end whatever happens. The caller publishes the finished run once it is remembered.
 * Neither the mark nor the sidebar can fail the run.
 */
async function execute(ctx: WorkerCtx, recipe: Recipe, values: Record<string, string>, o: ExecOpts): Promise<RunOutput> {
  const mark: RunningMark = { runId: o.from?.runId ?? newId("run"), recipeId: recipe.id, at: Date.now(), via: o.via, ...(o.routineId ? { routineId: o.routineId } : {}), ...(o.again ? { again: true } : {}), ...(ctx.deadlineAt ? { until: ctx.deadlineAt } : {}) };
  let marked = false;
  try { await kv.set(ctx, KEY.running + mark.runId, mark); marked = true; } catch (e) { ctx.log("running mark not kept", errText(e)); }
  if (marked) await Promise.all([publishSidebar(ctx), tellCard(ctx, recipe, mark)]);
  try {
    return await withHints(withRest(await shown(ctx, recipe, { ...o, runId: mark.runId, ...(marked ? { stopKey: mark.runId } : {}) }, (x) => runSteps(ctx, recipe, values, x))), () => hostActions(ctx));
  } finally {
    if (marked) {
      await kv.del(ctx, KEY.running + mark.runId).catch((e: unknown) => ctx.log("running mark not removed", errText(e)));
      await kv.del(ctx, KEY.noteStop + mark.runId).catch(() => undefined);
    }
  }
}

/** The most steps a recipe has room for, and more. */
const UNDO_STEPS_MAX = 1000;
/** Take back what a run did (runUndo.ts). */
async function takeBack(ctx: WorkerCtx, input: Parameters<typeof undoRun>[0]) {
  checkUndoCaller(ctx.actor, ctx.task);
  const { routineId, recipeId } = undoTarget(input);
  // A note routine's run is kept under its note too, so it is marked in both places.
  const its = routineId ? await kv.get<Routine>(ctx, KEY.routine + routineId) : null, note = its?.note, logged = recipeId ?? its?.recipeId;
  return undoRun(input, ctx, {
    keys: [routineId ? KEY.history + routineId : KEY.recent, ...(note ? [KEY.noteRuns + note.noteId] : []), ...(recipeId ? [KEY.listRuns + recipeId] : []), ...(logged ? [KEY.runLog + logged] : [])],
    get: (key) => kv.get(ctx, key), set: (key, value) => kv.set(ctx, key, value), del: (key) => kv.del(ctx, key),
    actions: () => hostActions(ctx),
  });
}

/** What Mini's bar says after a run the person started there, with its way back (typedResult.ts). Nothing for any other caller. */
async function saidInBar(ctx: WorkerCtx, run: RunRecord, title: string) {
  if (ctx.actor.kind !== "user" || ctx.task) return {};
  return barResult(run, title, run.steps.some((s) => waysBack(s).length) ? await hostActions(ctx).catch(() => []) : []);
}

/** "Run a recipe" (oneRecipe.ts): the one recipe, whether it runs now, and its last run, by hand or by one of its routines. */
async function oneRecipe(ctx: WorkerCtx, id: string): Promise<WidgetData> {
  const recipe = id ? await findRecipe(ctx, id) : undefined;
  if (!recipe) return oneRecipeWidget({ asked: !!id, runs: [], marks: [] });
  const [recent, routines, all] = await Promise.all([kv.get<RunRecord[]>(ctx, KEY.recent), listRoutinesOnly(ctx), kv.values<RunningMark>(ctx, KEY.running)]);
  const marks = all.filter((m) => m?.recipeId === id), keys = routines.filter((r) => r.recipeId === id).map((r) => KEY.history + r.id);
  const [history, stops] = await Promise.all([
    keys.length ? kv.many<RunRecord[]>(ctx, keys) : new Map<string, RunRecord[]>(),
    marks.length ? kv.many<number>(ctx, marks.map((m) => KEY.noteStop + m.runId)) : new Map<string, number>(),
  ]);
  return oneRecipeWidget({ recipe, asked: true, runs: [...(recent ?? []), ...[...history.values()].flat()], marks, stopping: new Map(marks.flatMap((m) => { const at = stops.get(KEY.noteStop + m.runId); return at === undefined ? [] : [[m.runId, at] as const]; })) });
}

/** A run began: a card that shows this recipe says so at once, with Stop, instead of when it ends. A host that shows none drops it. */
async function tellCard(ctx: WorkerCtx, recipe: Recipe, mark: RunningMark) {
  await ctx.widgets?.update(ONE_WIDGET, oneRecipeWidget({ recipe, asked: true, runs: [], marks: [mark] }), { recipe: recipe.id }).catch((e: unknown) => ctx.log("widget not updated", errText(e)));
}

/**
 * Keep Mini's sidebar showing the recipes running now and the ones run lately (manual runs and recipe routines' runs),
 * titles only (`recipeEntries`). Drops running marks too old to be a live run. Never fails the action: the sidebar is a
 * view, not the data.
 */
async function publishSidebar(ctx: WorkerCtx) {
  try {
    const now = Date.now();
    const [recipes, routines, all] = await Promise.all([allRecipes(ctx), listRoutinesOnly(ctx), kv.values<RunningMark>(ctx, KEY.running)]);
    const over = all.filter((m) => m && isCutOff(m, now)), marks = all.filter((m) => !over.includes(m));
    if (over.length) await keepCutOff(ctx, over, (id) => routines.some((r) => r.id === id), (id) => findRecipe(ctx, id)).catch((e: unknown) => ctx.log("runs cut off not kept", errText(e)));
    const manual = await kv.get<RunRecord[]>(ctx, KEY.recent);
    const ofRecipes = routines.filter((r) => !isHeartbeat(r));
    const history = ofRecipes.length ? await kv.many<RunRecord[]>(ctx, ofRecipes.map((r) => KEY.history + r.id)) : new Map<string, RunRecord[]>();
    const runs = [...(manual ?? []), ...[...history.values()].flat()];
    const titles = new Map(recipes.map((r) => [r.id, r.title] as const));
    // Not `set`: the views' rows of recipes not saved yet (src/ui/drafts.ts) are not ours to take away.
    await setRest({
      list: async () => (await ctx.cap<{ entries?: SidebarEntry[] }>("shell.sidebar", "list", {})).entries ?? [],
      upsert: async (entries) => { await ctx.cap("shell.sidebar", "upsert", { entries }); return entries.length; },
      remove: async (ids) => { await ctx.cap("shell.sidebar", "remove", { ids }); return ids.length; },
    }, DRAFT_ROW, recipeEntries(runs, marks, (id) => titles.get(id), now));
  } catch (e) { ctx.log("sidebar not updated", errText(e)); }
}

async function runSteps(ctx: WorkerCtx, recipe: Recipe, values: Record<string, string>, o: ExecOpts): Promise<RunOutput> {
  const { from } = o;
  const began = Date.now();
  const started = from?.started ?? began;
  const runId = from?.runId ?? o.runId ?? newId("run");
  const done: { output?: unknown; error?: string }[] = from ? resultsOf(from) : [];
  // `{{event.path}}` is the event's, unless the recipe has an input of its own called "event".
  const vars: Record<string, unknown> = { ...(o.event ? { event: o.event.facts } : {}), ...templateVars(values, started, o.tz), steps: done };
  const steps: StepResult[] = [...(from?.steps ?? [])];
  let host: Awaited<ReturnType<typeof hostActions>> = [];
  let sides: Map<string, SideEffect> | null = null;
  let stopped = false;
  // Labs, "When a step fails" (stepFail.ts): with it off, no step is tried again.
  const failLab = labOn(ctx.settings, "labsStepRetry");
  const deadline = ctx.deadlineAt ?? began + RUN_LIMIT_MS;
  const passed = new Set<number>(from?.passed); // the steps with no result to use, because they were passed over or needed one that was
  const quiet = new Set<number>(from?.quiet); // left out because there was nothing to do (stepEach.ts)
  let stop: Omit<StopFacts, "values"> | undefined; // the error it stopped at (whyStopped.ts)
  let waiting: Asked | undefined; // it stops here for the person's answer (waitingRuns.ts)
  /** What a step would have changed something with, had there been anything to do; and whether any step did change something. */
  let idle = from?.idle, changed = from?.changed ?? false;
  /** Whether it may read what an app keeps for the person's own runs, once a step asks; and whether a step did. */
  let mine: boolean | undefined, hides = from?.steps.some((s) => isPrivateRead(s.action)) ?? false;
  const reasons = new Map<number, string>(from?.reasons);
  const passOver = (index: number, r: StepResult) => {
    steps.push({ ...r, status: "error", passedOver: true, note: failNote({ tries: 1, carried: true }) });
    passed.add(index);
    done.push({ error: "failed" });
  };
  /** The person's own run of a recipe that is not a team's: only that may read what is private or what a document says. */
  const isMine = async () => (mine ??= o.mine === true && (await kv.get(ctx, KEY.team + recipe.id)) === null);
  /** An agent's own run: each step goes out as the agent's, and the host asks. After the person answers a question it is Recipes that goes on. */
  /** Where the run is now, for a run that waits or is tried again; and how it was started. */
  const here = (): RunState => ({
    runId, started, ...(from?.began ? { began: from.began } : {}), worked: (from?.worked ?? 0) + Date.now() - began, steps,
    passed: [...passed], quiet: [...quiet], reasons: [...reasons], changed, ...(idle !== undefined ? { idle } : {}),
    gave: Object.fromEntries(done.flatMap((r, i) => (r.output !== undefined && (steps[i]?.status !== "ok" || hides) ? [[i, { output: r.output }]] : []))),
  });
  const how = (): KeptOpts => {
    const { from: _from, stopKey: _stop, onStep: _at, digest: _d, runId: _id, part: _p, confirmed: _c, yes: _y, fromTeam, ...opts } = o;
    return { ...opts, ...(fromTeam?.length ? { fromTeam: fromTeam.map((i) => i.name) } : {}) };
  };
  /** Kept before each step, so that a run which fails, is stopped or is cut off can go on from there (retryRun.ts). One of a list is run again from the list. */
  const keepsPlace = o.runId !== undefined && !o.inList && hasLog(recipe.id);
  const placeAt = (step: number, maybe: boolean) => {
    const { next: _n, saysDone: _s, ...opts } = how() as ExecOpts & KeptOpts, part = step === from?.steps.length ? o.part : undefined;
    return toKeep({ runId, recipe, values, step, opts: opts as KeptOpts, state: here(), maybe, part: partOf(steps[step]) ?? part, closed: hides || isPrivateRead(recipe.steps[step]?.action ?? "") }, Date.now());
  };
  const keepPlace = async (step: number) => {
    if (!keepsPlace) return;
    const its = recipe.steps[step], only = its ? knownRead(its.action) || OWN[its.action]?.side === "none" : recipe.mode === "read";
    try { const kept = placeAt(step, !only); await (kept ? kv.set(ctx, KEY.retryRun + runId, kept) : kv.del(ctx, KEY.retryRun + runId)); } catch (e) { ctx.log("run's place not kept", errText(e)); }
  };
  const asAgent = ctx.actor.kind === "agent" || ctx.actor.kind === "external", persons = o.own === true && !recipe.savedBy, forApp = o.forApp === true || anotherApp(recipe.savedBy);
  for (const [index, step] of recipe.steps.entries()) {
    if (index < steps.length) continue; // done before it stopped to ask
    const t0 = Date.now();
    const base = { action: step.action, ...(step.label ? { label: step.label } : {}) };
    o.onStep?.(index);
    if (!stopped) await keepPlace(index);
    if (stopped || await stopAsked(ctx, o.stopKey)) {
      stopped = true;
      steps.push({ ...base, status: "skipped", error: STOPPED, ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    if (!stepAllowed(recipe.actions, step.action) || (o.allow.length && !stepAllowed(o.allow, step.action))) {
      steps.push({ ...base, status: "skipped", error: "it is not on this routine's list of allowed actions", ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    if (undoesRun(step.action) || step.action === RUN_ANSWER) {
      steps.push({ ...base, status: "skipped", error: undoesRun(step.action) ? ONLY_YOU : ONLY_YOU_ANSWER, ms: 0 }); // the person's own press, never a step (runUndo.ts, waitingRuns.ts)
      done.push({ error: "skipped" });
      continue;
    }
    if (step.action === AGAIN_ACTION) {
      steps.push({ ...base, status: "skipped", error: ONLY_YOU_AGAIN, ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    if (step.action === FILE_TEXT && !(await isMine())) {
      steps.push({ ...base, status: "skipped", error: o.mine ? NOT_TEAM : ONLY_YOUR_RUNS, ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    const own = OWN[step.action];
    if (!own && !sides) {
      host = await hostActions(ctx);
      sides = new Map(host.map((a) => [a.id, a.sideEffect]));
    }
    const side = own ? own.side : sides!.get(step.action);
    if (!own && !side) {
      if (step.onFail === "carry" && recipe.builtin) {
        steps.push({ ...base, status: "skipped", quiet: true, error: notHere(step.action), ms: 0 });
        quiet.add(index);
        reasons.set(index, notHere(step.action));
        done.push({ error: "skipped" });
        continue;
      }
      const r: StepResult = { ...base, status: "error", error: `No installed app provides ${step.action}.`, ms: 0 };
      if (step.onFail === "carry") { passOver(index, r); continue; }
      steps.push(r);
      stop = { code: "not_found", message: "", missing: true, step: index };
      break;
    }
    if (!asAgent && !persons && !RUNS_ONE.has(step.action) && changesRecipes(step.action, side)) {
      steps.push({ ...base, status: "skipped", error: NOT_IN_YOUR_PLACE, ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    // Nobody is there when something starts a run: what the person did not allow it to do alone waits for their yes. A recipe
    // that may only read never does more, whoever says yes.
    const yes = o.yes?.has(index) === true, mayAsk = !!o.event && !yes;
    const beyond = !yes && !mayRun(recipe.mode, side), alone = !yes && eachAsks(step, side), first = !yes && step.ask === true && !o.confirmed?.has(index);
    const team = !asAgent && !persons && !yes && (isTeamStep(step.action) || (forApp && startsAgent(step.action)));
    const asksYes = (mayAsk && recipe.mode !== "read" && (beyond || alone || first)) || (team && !beyond);
    if (beyond && !asksYes) {
      // A step the mode keeps from running was not done: the run says so (partial) instead of reporting ok.
      steps.push({ ...base, status: "skipped", error: gateReason(side), ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    // Nothing to do (stepGate.ts): left out quietly, before anything is asked or missed.
    const gate = gateStep(step, vars, { quiet, passed, unrun: new Set(steps.flatMap((s, i) => (s.status === "skipped" && !s.quiet && !passed.has(i) ? [i] : []))) }, recipe.inputs);
    if (gate.does === "skip") {
      steps.push({ ...base, status: "skipped", error: needsRun(gate.needs), ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    if (gate.does === "nothing") {
      steps.push({ ...base, status: "skipped", quiet: true, error: gate.why, ms: 0 });
      // For the run's own line, the first reason is what there is to know: "step 1 found nothing", not "step 2 was not needed".
      const root = (gate.after !== undefined && reasons.get(gate.after - 1)) || gate.why;
      reasons.set(index, root);
      if (side !== "none") idle ??= root;
      // An empty list was gone through, with nothing done: a later step can say so. Any other has no result.
      if (gate.empty) done.push({ output: { count: 0, done: 0, items: [] } satisfies EachOutput });
      else { quiet.add(index); done.push({ error: "skipped" }); }
      continue;
    }
    const before = side !== "none" ? madeBefore(o.next, index, step) : undefined;
    if (before) {
      steps.push({ ...base, status: "skipped", quiet: true, error: "the run before this one did it", ms: 0 });
      done.push({ output: before.value });
      continue;
    }
    if (alone && !asksYes) {
      steps.push({ ...base, status: "skipped", error: EACH_ASKS, ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    if (first && !asksYes) {
      // It asked the person first when it was done, so it never runs without their yes for this run.
      steps.push({ ...base, status: "skipped", error: ASK_SKIPPED, ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    const needs = needOf([step.each, step.when?.value, takesGaps(step.action) ? undefined : step.input], passed);
    if (needs !== undefined) {
      steps.push({ ...base, status: "skipped", error: needsFailed(needs), ms: 0 });
      passed.add(index);
      done.push({ error: "skipped" });
      continue;
    }
    if (asksYes) {
      const list = Array.isArray(gate.list) ? gate.list : undefined;
      waiting = askYes(stepName(step), index, fillInput(step.action, step.input ?? {}, list ? { ...vars, item: list[0], itemNumber: 1 } : vars), list, recipe.inputs.filter((i) => secretInput(i)).flatMap((i) => values[i.name]?.trim() ? [values[i.name] as string] : []), Date.now());
      break;
    }
    if (step.action === QUESTION) {
      const a = askNow(step, index, vars, steps, Date.now());
      if (a.does === "ask") { waiting = a.asked; break; }
      steps.push({ ...base, status: a.does === "fail" ? "error" : "skipped", error: a.why, ms: 0, ...(a.does === "nothing" ? { quiet: true } : {}) });
      if (a.does === "fail") break;
      if (a.does === "nothing") { quiet.add(index); reasons.set(index, a.why); }
      done.push({ error: "skipped" });
      continue;
    }
    const rule = failRule(step, own ? { side: own.side, app: "dev.mini.recipes" } : host, failLab);
    const closed = isPrivateRead(step.action);
    if (closed) await isMine();
    if (closed) hides = true;
    /** What is kept of what it gave (privateReads.ts): the steps after it still get all of it. */
    const keeps = (output: unknown) => (closed || (hides && own) ? countOnly(output) : output);
    const doOnce = async (vars: Record<string, unknown>) => {
      const given = fillInput(step.action, step.input ?? {}, vars) as Record<string, unknown>, filled = closed ? saidWho(given, mine === true) : given;
      const input = own ? filled : fitInput(filled, schemaOf(step.action, host), { raw: step.input, vars });
      // a run that a step asks for starts nothing that waits for it: this recipe could be one of those (chain.ts)
      if (RUNS_ONE.has(step.action)) {
        const its = input as Record<string, unknown>, id = String(its.id ?? "");
        its.alone = true;
        its.startedBy = startedByOf(persons, forApp);
        const why = o.inList ? await stopsInside(step.action === "recipes.run.v1" ? id : (await kv.get<Routine>(ctx, KEY.routine + id))?.recipeId ?? "", (r) => findRecipe(ctx, r)) : undefined;
        if (why) return { ok: false as const, error: new Error(notInList(why)), tries: 1 };
      }
      const from = Date.now();
      return tryStep(() => (own ? own.run(input, ctx, o.tz) : ctx.invoke(step.action, input).then(async (out) => { await noteOwnChange(ctx, step.action, input as Record<string, unknown>, out, from); return out; })), rule === "retry", deadline, () => stopAsked(ctx, o.stopKey));
    };
    if (step.each) {
      if (!Array.isArray(gate.list)) {
        const r: StepResult = { ...base, status: "error", error: "There was no list to go through. Look at “Do this for each” in this step.", ms: 0 };
        if (rule === "carry") { passOver(index, r); continue; }
        steps.push(r);
        break;
      }
      const part = index === from?.steps.length ? o.part : undefined;
      const seen = part?.times.seen ?? (o.next?.steps[index]?.action === step.action ? o.next.steps[index]?.times?.seen : undefined), list = notSeen(gate.list, seen);
      if (!list.length) {
        steps.push({ ...base, status: "skipped", quiet: true, error: "there was nothing left of its list", ms: 0 });
        quiet.add(index);
        done.push({ error: "skipped" });
        continue;
      }
      const e = await runEach(step.action, list, {
        ...(seen ? { seen } : {}),
        call: (item, n) => doOnce({ ...vars, item, itemNumber: n }),
        stop: () => stopAsked(ctx, o.stopKey), deadline, carry: rule === "carry",
        refused: (x) => refused(errCode(x), errDetail(x)), explain: errText,
      });
      if (e.done && side !== "none") changed = true;
      const all = joined(part, { ...base, ...e.result, status: "ok", ms: Date.now() - t0 });
      const r = { ...all, output: keeps(all.output) };
      if (e.stopped) stopped = true;
      if (e.stopped && !e.done && e.error === undefined) steps.push({ ...base, status: "skipped", error: STOPPED, ms: r.ms });
      else if (e.error !== undefined) {
        const over = rule === "carry" && !e.done && goesOn(side, errCode(e.error), errDetail(e.error));
        if (over) { passOver(index, { ...base, status: "error", error: errText(e.error), ms: r.ms }); continue; }
        steps.push({ ...r, status: isNo(e.error) ? "denied" : "error", error: errText(e.error) });
        stop = { ...factsOf(e.error), step: index };
        break;
      } else if (e.noTime) {
        steps.push({ ...r, status: "error", error: "There was no time left to do them all. Run it again for the rest." });
        break;
      } else {
        steps.push({ ...r, status: "ok" });
      }
      done.push({ output: all.output });
      continue;
    }
    if (step.action === BOT_TRIGGER) {
      const input = fillInput(step.action, step.input ?? {}, vars);
      const ref = cleanBotRef(input, STEP_EVENT);
      const r: StepResult = typeof ref === "string"
        ? { ...base, status: "error", error: ref, ms: 0 }
        : { ...(await callBot(ctx, ref, dedupeKey({ ...(o.via === "schedule" && o.routineId && o.slot !== undefined ? { routineId: o.routineId, slot: o.slot } : {}), runId, step: index }), step.label)), ...(step.label ? { label: step.label } : {}) };
      if (r.status === "error" && rule === "carry") { passOver(index, r); continue; }
      steps.push(r);
      if (r.status === "ok") { changed = true; done.push({ output: r.output }); continue; }
      break;
    }
    const t = await doOnce(vars);
    const again = t.tries > 1 ? { tries: t.tries } : {};
    if (t.ok) {
      const short = side !== "none" ? missedOf(t.output) : undefined;
      const note = [short?.note, failNote({ tries: t.tries, worked: true })].filter(Boolean).join(" ");
      steps.push({ ...base, status: "ok", output: keeps(t.output), ...(note ? { note } : {}), ...(short ? { missed: short.missed } : {}), ...again, ms: Date.now() - t0 });
      done.push({ output: t.output });
      if (side !== "none") changed = true;
      continue;
    }
    const code = errCode(t.error);
    const denied = isNo(t.error);
    const r: StepResult = { ...base, status: denied ? "denied" : "error", error: errText(t.error), ms: Date.now() - t0 };
    if (rule === "carry" && goesOn(side, code, errDetail(t.error))) { passOver(index, r); continue; }
    if (t.stopped) stopped = true;
    const note = failNote({ tries: t.tries, noTime: t.noTime });
    steps.push({ ...r, ...(note ? { note } : {}), ...again });
    stop = { ...factsOf(t.error), step: index };
    break; // later steps may depend on this one
  }

  if (waiting) {
    const { digest, confirmed, yes } = o;
    const w = { v: 1 as const, recipe, digest: digest ?? runDigest(recipe), values, asked: waiting, ...here(), opts: { ...how(), ...(confirmed ? { confirmed: [...confirmed] } : {}), ...(yes ? { yes: [...yes] } : {}) } };
    const why = await keepWaiting(store(ctx), w);
    if (why === undefined) { if (keepsPlace) await kv.del(ctx, KEY.retryRun + runId).catch(() => undefined); return waitingOutput(w, recipe.id); }
    steps.push({ action: QUESTION, label: stepName(recipe.steps[waiting.step] as RecipeStep), status: "error", error: why, ms: 0 });
  }

  const failed = steps.some((s) => (s.status === "error" || s.status === "denied") && !s.passedOver)
    // Every step was passed over or needed one that was, and there is no agent part: nothing was done.
    || (steps.some((s) => s.passedOver) && !steps.some((s) => s.status === "ok") && !recipe.prompt.trim());
  const skipped = steps.some((s) => (s.status === "skipped" && !s.quiet) || s.passedOver || s.missed || (s.times && s.times.done < s.times.of));
  let status: RunRecord["status"] = failed ? (steps.some((s) => s.status === "ok" || s.times?.done) ? "partial" : "error") : skipped ? "partial" : "ok";
  const out: RunOutput = { id: runId, recipeId: recipe.id, ...(o.routineId ? { routineId: o.routineId } : {}), at: from?.began ?? started, durationMs: 0, via: o.via, status, summary: "", steps };

  if (!stopped && recipe.prompt.trim() && await stopAsked(ctx, o.stopKey)) stopped = true;
  if (stopped) out.stopped = true;
  if (recipe.prompt.trim() && !failed && !stopped) {
    // The prompt names a value from an event and never says it; the event itself follows, quoted, and is not a template.
    const ev = o.event;
    const own = recipe.inputs.some((i) => i.name === "event");
    // What a document says goes quoted as well, with whatever was made of it (readInside.ts).
    const read = documentSteps(recipe.steps), text = hideDocuments(recipe.prompt, read);
    const named = ev ? steps.map((s, i) => { const label = s.action === QUESTION ? recipe.steps[i]?.label : s.label; return label ? { ...s, label: hideEvent(label, own) } : s; }) : steps;
    const notes = named.filter((s, i) => s.status === "ok" && !read.has(i)).map((s) => `- ${s.label ?? s.action}: ${typeof s.output === "string" ? s.output : JSON.stringify(s.output)}`.slice(0, 4000)).concat(missingNotes(named));
    const asked = ev ? `${render(hideEvent(text, own), { ...templateVars(ev.answers.prompt, started, o.tz), steps: done }).trim()}\n\n${eventContextBlock(ev.context)}${ev.answers.note}` : `${render(text, vars)}${teamNote(o.fromTeam ?? [])}`;
    // With teammates' or a document's words in it, the agent part runs no looser than Ask.
    const as = read.size && recipe.mode === "full" ? { ...recipe, mode: "ask" as const } : asAsked(recipe, o.fromTeam);
    const prompt = composePrompt(read.size ? { ...as, actions: as.actions.filter((a) => a !== FILE_TEXT) } : as, asked + documentBlocks(read, done), notes);
    const nothing = nothingRead(steps);
    if (nothing === undefined) out.prompt = prompt;
    if (nothing !== undefined) out.summary = nothing; // no words, so nothing to ask the agent about
    else if (o.headless) {
      o.onStep?.(recipe.steps.length);
      await keepPlace(recipe.steps.length);
      try {
        const r = (await ctx.invoke("agent.ask.v1", { prompt, ...(o.untrusted || read.size ? { mode: "ask" } : {}), ...(o.forApp || anotherApp(recipe.savedBy) ? { startedBy: "app" } : {}) })) as unknown as { text?: string; status?: string };
        out.text = (r?.text ?? "").slice(0, 20_000);
        if (r?.status === "error") {
          out.error = out.text || "The agent stopped with an error.";
          out.status = steps.length ? "partial" : "error";
        }
      } catch (e) {
        if (errCode(e) === "not_found") stop = { code: "not_found", message: "No installed app provides agent.ask.v1.", step: recipe.steps.length };
        out.error = errCode(e) === "not_found" ? "Mini's agent is not installed, so the agent part could not run." : `The agent could not run: ${errText(e)}`;
        out.status = steps.some((s) => s.status === "ok") ? "partial" : "error";
      }
    } else {
      out.status = "handoff";
      out.handoff = handoffFor(prompt, as, steps.filter((_, i) => !read.has(i)));
    }
  }
  status = out.status;
  out.durationMs = (from?.worked ?? 0) + Date.now() - began;
  out.summary = out.summary || (out.error && status !== "ok" ? out.error : summarizeRun(status, steps, recipe));
  // Every step that would have changed something had nothing to do, and that is all there is to say.
  if (status === "ok" && idle !== undefined && !changed && !recipe.prompt.trim()) out.summary = namedSteps(`${NOTHING_TO_DO}: ${idle}`, recipe.steps);
  // Which app is missing, and not the name of its action.
  out.summary = plainWhy(out.summary);
  out.summary = watchSaid(out)?.summary ?? out.summary;
  const why = stop && !stopped && whyStopped(recipe, { ...stop, values, given: o.event?.answers.taken, changed, routine: o.routineId !== undefined, ...(host.length ? { apps: appsIn(host) } : {}) });
  if (why) {
    out.fail = why.fail;
    out.summary = why.say;
  }
  if (stopped) out.summary = `Stopped. ${out.summary}`;
  if (keepsPlace) {
    const at = stoppedAt(out, STOPPED, !!recipe.prompt.trim()), action = recipe.steps[at ?? -1]?.action ?? "";
    // The step failed, and was not only left out by the person's Stop.
    const bad = at !== undefined && (at >= steps.length ? !!out.error && recipe.mode !== "read" && stop?.code !== "not_found" : steps[at]?.status === "error" && maybeDone(OWN[action]?.side ?? sides?.get(action), stop?.step === at ? stop.code : "", stop?.detail as Record<string, unknown> | undefined));
    try {
      const retry = at === undefined ? undefined : await keepRetry(store(ctx), placeAt(at, bad), runId, Date.now());
      if (retry) out.retry = retry; else await kv.del(ctx, KEY.retryRun + runId);
    } catch (e) { ctx.log("run can't be tried again", errText(e)); }
  }
  return out;
}

/** A run that went on, after an answer or from where an earlier one stopped, is over: its Bot, what runs after it, and its place in the history. */
async function wentOn(ctx: WorkerCtx, out: RunOutput, was: { recipe: Recipe; values: Record<string, string>; opts: KeptOpts }): Promise<RunOutput> {
  const { routineId } = out;
  let run: RunOutput = withoutDocuments(routineId ? { ...out, summary: plainWhy(out.summary) } : out);
  try {
    const routine = routineId ? await kv.get<Routine>(ctx, KEY.routine + routineId) : null;
    if (routine?.botTrigger && run.status !== "error" && run.status !== "waiting" && !run.stopped) {
      const vars = { ...templateVars(was.values, run.at, offsetFor(routine.schedule, routine.tzOffsetMinutes, run.at)), routine: routine.label };
      run = { ...run, ...(await routineBot(ctx, routine, run, (await findRecipe(ctx, routine.recipeId))?.mode ?? "ask", vars, undefined)) };
    }
    // What waits for this recipe starts now that it is done, unless its routine is gone.
    if (was.opts.then && (!routineId || routine)) {
      const started = await startNext(nextDeps(ctx), run, was.recipe, was.values, { ...(routineId ? { routineId } : {}), ...was.opts.then });
      if (started.length) run = { ...run, started };
    }
    // A routine deleted while its run waited has no history to go to.
    const event = was.opts.event, again = event && !event.chain && (routine?.when || labOn(ctx.settings, "labsWhen")) ? keepAgain(run, event) : undefined;
    if (!routineId || routine) await remember(ctx, routineId ? KEY.history + routineId : KEY.recent, again ? { ...run, again } : run);
    if (routineId && run.status !== "waiting") await goOnWith(ctx, routineId).catch((e: unknown) => ctx.log("next one not started", errText(e)));
    return run;
  } finally { await publishSidebar(ctx); }
}

/** Keep a run record: last MAX_HISTORY per key. Step outputs are trimmed so kv stays small. */
async function remember(ctx: WorkerCtx, key: string, rec: RunRecord, outputMax?: number) {
  const slim = keptRecord(rec, outputMax);
  await changeKv<RunRecord[]>(ctx, key, (list) => {
    const runs = replaceRun(list, slim); // one that waited for an answer takes its own place
    return lettingGo(key === KEY.recent ? keepRuns(runs) : key.startsWith(KEY.listRuns) ? keepListRuns(runs) : runs.slice(0, MAX_HISTORY), Date.now());
  });
  // And in the recipe's whole history (runLog.ts). The run itself is over, so this never fails it.
  if (key === KEY.recent || key.startsWith(KEY.history)) await logRun(ctx, slim).catch((e: unknown) => ctx.log("run not in the history", errText(e)));
}

/** A thing of a list begins its run: it is no longer among the rest (listRest.ts). One that began already does not run again, unless it failed or the person said so. */
async function beginsInList(ctx: WorkerCtx, recipeId: string, part: { id: string; n: number }, again: boolean) {
  let ran = false;
  await changeKv<unknown>(ctx, KEY.listRest + recipeId, (now) => { const b = begins(now, part.id, part.n); ran = !!b?.ran; return b && !b.ran ? b.rest : undefined; });
  if (ran && !again && !mayRunAgain((await kv.get<RunRecord[]>(ctx, KEY.listRuns + recipeId)) ?? [], part.id, part.n)) throw Object.assign(new Error(LIST_RAN), { code: "conflict" });
}
/** Its run is kept: nothing of it needs to be known any more. The last one takes the rest away. */
async function endedInList(ctx: WorkerCtx, recipeId: string, part: { id: string; n: number }) {
  let done = false;
  await changeKv<unknown>(ctx, KEY.listRest + recipeId, (now) => { const rest = ended(now, part.id, part.n); done = nothingLeft(rest ?? now); return rest; });
  if (done) await kv.del(ctx, KEY.listRest + recipeId);
}

async function notify(ctx: WorkerCtx, how: Routine["notify"], rec: RunRecord, label: string, news = false) {
  if (rec.status === "waiting") return tellWaiting(ctx, how, rec, label); // it needs the person, so "only when it needs me" says it too
  const ok = rec.status === "ok" || rec.status === "handoff";
  // A run that went on without a step, as it was told to, did finish.
  const finished = ok || (rec.status === "partial" && !runFailed(rec) && rec.steps.some((s) => s.passedOver || s.times));
  if (!tells(how, rec, finished, news)) return;
  // Run by hand with its own sheet open: the result is there already (showing.ts).
  if (rec.routineId && isShowing(await kv.get<number>(ctx, SHOWING + rec.routineId).catch(() => null), Date.now())) return;
  const text = maskSecrets(finished ? `${label}: ${rec.summary}` : `${label} did not finish: ${rec.summary.replace(/^Failed: /, "")}`);
  try {
    // Its button opens the routine's history at this run ("What this run did", ui/RunDid.tsx).
    const see = rec.routineId && rec.status !== "skipped" ? { action: "See the run", view: { viewId: "main", params: { tab: "routines", routineId: rec.routineId, runId: rec.id } } } : {};
    await ctx.cap("notify", "toast", { text: text.slice(0, 300), ...see });
    if (how === "island") await ctx.cap("notify", "island", { state: ok ? "done" : "needs", text: label.slice(0, 80) });
  } catch {
    // a missing notify grant must not fail the run
  }
}

/** A recipe to save, checked. The host's list is read only for one with a step that goes through a list without asking. */
async function checked(ctx: WorkerCtx, raw: unknown): Promise<Recipe> {
  const r = validateRecipe(raw);
  if (!r.steps.some((s) => s.each && !s.ask)) return r;
  const host = new Map((await hostActions(ctx).catch(() => [])).map((a) => [a.id, a.sideEffect]));
  return validateRecipe(raw, (id) => OWN[id]?.side ?? host.get(id));
}

export default withWholeText(defineWorker<RecipesActions>({
  async "recipes.list.v1"(input, ctx) {
    let list = await allRecipes(ctx);
    const cat = input?.category;
    if (cat === "mine") list = list.filter((r) => !r.builtin);
    else if (cat && cat !== "all") list = list.filter((r) => r.category === cat);
    const q = (input?.q ?? "").trim().toLowerCase();
    if (q) list = list.filter((r) => `${r.title} ${r.description}`.toLowerCase().includes(q));
    return { recipes: list };
  },

  /** The ready-made recipes that do what is asked for (find.ts), and one of them filled in for the person to open (offer.ts). Both only read. */
  async "recipes.find.v1"(input, ctx) {
    return findAnswer(await allRecipes(ctx), input);
  },
  async "recipes.offer.v1"(input, ctx) {
    const id = String(input?.recipeId ?? "").trim();
    const recipe = id ? await findRecipe(ctx, id) : undefined;
    if (!recipe) throw Object.assign(new Error(`There is no recipe “${id.slice(0, 80)}”. Take the id from recipes.find.v1.`), { code: "not_found" });
    return offerRecipe(recipe, input);
  },

  async "recipes.save.v1"(input, ctx) {
    const raw = input?.recipe as unknown as Record<string, unknown>;
    const r = await checked(ctx, raw);
    const own = isOwn(await kv.get<Recipe>(ctx, KEY.recipe + r.id));
    const isBuiltin = !own && BUILTIN.some((b) => b.id === r.id);
    if (own) delete r.builtin;
    if (isBuiltin && raw?.builtin !== true) r.id = `${r.id}-copy`;
    if (isBuiltin && raw?.builtin === true) r.builtin = true;
    await notOverUnread(ctx, r.id);
    const now = Date.now();
    const prev = await kv.get<Recipe>(ctx, KEY.recipe + r.id);
    const refused = saveRefused(ctx.actor, ctx.task, r, prev) ?? teamSaveRefused(callerOf(ctx), r, prev);
    if (refused) throw Object.assign(new Error(refused), { code: "forbidden", detail: { recipe: r.id } });
    Object.assign(r, savedByOf(callerOf(ctx)));
    r.createdAt = prev?.createdAt ?? r.createdAt ?? now;
    r.updatedAt = now;
    // Saving over one's own recipe keeps the version it replaces first, for its way back (undo.ts).
    const keptAt = prev && !isBuiltin ? await keepRecipe(ctx, { id: r.id, recipe: prev, kind: "replaced", by: callerOf(ctx) }) : undefined;
    await kv.set(ctx, KEY.recipe + r.id, r);
    await dropAnswers(ctx, r.id, r);
    if (isBuiltin) {
      const hidden = (await kv.get<string[]>(ctx, KEY.hidden)) ?? [];
      if (hidden.includes(r.id)) await kv.set(ctx, KEY.hidden, hidden.filter((h) => h !== r.id));
    }
    ctx.log("saved recipe", r.id);
    await publishSidebar(ctx); // a new title shows on its row
    // A recipe of one's own answers with its way back (undo.ts): a new one is deleted again, one saved over gets its
    // earlier version back. A built-in one answers with none.
    const undo = isBuiltin ? undefined : !prev ? undoRecipeSaved(r) : keptAt !== undefined ? undoRecipeReplaced(prev, r, keptAt) : undefined;
    return { recipe: (await findRecipe(ctx, r.id)) ?? r, ...(undo ? { undo } : {}) };
  },

  async "recipes.delete.v1"(input, ctx) {
    const id = String(input?.id ?? "");
    if (!id) throw Object.assign(new Error('"id" is required'), { code: "invalid_input" });
    const stored = await kv.get<Recipe>(ctx, KEY.recipe + id);
    // An undo of a save names the recipe as saved: one changed since (or a built-in one) is left as it is.
    const own = isOwn(stored), ready = BUILTIN.find((b) => b.id === id), builtin = own ? undefined : ready;
    const changed = recipeChangedProblem(input?.expectedUpdatedAt, builtin ? null : stored);
    if (changed) throw Object.assign(new Error(changed), { code: "conflict", detail: { recipe: id } });
    const existed = !!stored;
    const hidden = ready ? ((await kv.get<string[]>(ctx, KEY.hidden)) ?? []) : [];
    // Kept first, so a way back exists for every delete that changed something (undo.ts): one's own recipe as it was, or
    // the changes saved over a built-in one that is hidden now.
    const changes = builtin ? !hidden.includes(id) : existed;
    const keptAt = changes ? await keepRecipe(ctx, { id, recipe: stored, kind: "deleted", by: callerOf(ctx), ...(builtin ? { builtin: true } : {}) }) : undefined;
    const undo = keptAt !== undefined ? undoRecipeDeleted({ id, title: stored?.title ?? builtin?.title }, keptAt) : undefined;
    if (existed) await kv.del(ctx, KEY.recipe + id);
    await dropAnswers(ctx, id);
    for (const key of [KEY.listRuns + id, KEY.listRest + id]) await kv.del(ctx, key).catch((e) => ctx.log("list runs not dropped", errText(e)));
    // The ready-made one with the id of one's own does not take its place: a routine of the deleted recipe would run it.
    if (ready && (builtin || existed) && !hidden.includes(id)) await kv.set(ctx, KEY.hidden, [...hidden, id]);
    if (builtin) {
      await publishSidebar(ctx);
      return { deleted: true, ...(undo ? { undo } : {}) };
    }
    if (existed) await publishSidebar(ctx); // a deleted recipe has no row
    return { deleted: existed, ...(undo ? { undo } : {}) };
  },

  /**
   * Put a recipe back from what a delete or a save over it kept (undo.ts): only the person or the caller that changed it,
   * within the kept time. A deleted one comes back only while no recipe shows with its id; an earlier version only while
   * the recipe is as the save left it, and the version it replaces is kept in turn for the answer's own way back.
   */
  async "recipes.restore.v1"(input, ctx) {
    const id = String(input?.id ?? "");
    if (!id) throw Object.assign(new Error('"id" is required'), { code: "invalid_input" });
    const keptAt = input?.keptAt;
    const found = typeof keptAt === "number" ? await kv.get<KeptRecipe<Recipe>>(ctx, keptRecipeKey(id, keptAt)) : null;
    const kept = found?.id === id ? found : null;
    const [stored, hidden] = await Promise.all([kv.get<Recipe>(ctx, `${KEY.recipe}${id}`), kv.get<string[]>(ctx, KEY.hidden)]);
    const builtin = BUILTIN.some((b) => b.id === id) && !isOwn(kept?.recipe) && !isOwn(stored);
    const shown = builtin ? !(hidden ?? []).includes(id) : stored !== null;
    const problem = recipeRestoreProblem(kept, keptAt, input?.expectedUpdatedAt, callerOf(ctx), { shown, ...(stored ? { updatedAt: stored.updatedAt ?? 0 } : {}) }, Date.now());
    const refuse = (p: { code: string; message: string }) => Object.assign(new Error(p.message), { code: p.code, detail: { recipe: id } });
    if (problem) throw refuse(problem);
    if (!kept || typeof keptAt !== "number") throw refuse({ code: "not_found", message: "That recipe is no longer kept, so it can't be put back." });
    await notOverUnread(ctx, id);
    if (kept.kind === "deleted") {
      if (kept.recipe) await kv.set(ctx, `${KEY.recipe}${id}`, kept.recipe);
      if (builtin) await kv.set(ctx, KEY.hidden, (hidden ?? []).filter((h) => h !== id));
      await kv.del(ctx, keptRecipeKey(id, keptAt));
      await publishSidebar(ctx);
      const recipe = (await findRecipe(ctx, id)) ?? kept.recipe;
      if (!recipe) throw refuse({ code: "not_found", message: "That recipe is no longer kept, so it can't be put back." });
      // One's own recipe, back as it was, can be deleted again while it stays so; a built-in one is hidden from Recipes.
      return { recipe, ...(!builtin && kept.recipe ? { undo: undoRecipeSaved(kept.recipe) } : {}) };
    }
    if (!kept.recipe || !stored) throw refuse({ code: "conflict", message: "That recipe changed since, so it was left as it is." });
    const again = await keepRecipe(ctx, { id, recipe: stored, kind: "replaced", by: callerOf(ctx) });
    await kv.set(ctx, `${KEY.recipe}${id}`, kept.recipe);
    await dropAnswers(ctx, id, kept.recipe);
    await kv.del(ctx, keptRecipeKey(id, keptAt));
    await publishSidebar(ctx); // the title on its row may change
    return { recipe: kept.recipe, ...(again !== undefined ? { undo: undoRecipeReplaced(stored, kept.recipe, again) } : {}) };
  },

  async "recipes.run.v1"(input, ctx) {
    const recipe = await findRecipe(ctx, String(input?.id ?? ""));
    if (!recipe) throw Object.assign(new Error(`There is no recipe "${input?.id}".`), { code: "not_found" });
    const values = resolveInputs(recipe, input?.inputs ?? {});
    // An agent calling this gets the prompt back to follow itself (never a nested agent run).
    const agentic = ctx.actor.kind === "agent" || ctx.actor.kind === "external";
    // A yes to a step that asks first counts only from the person, or from Recipes' own view, which asked them.
    const mayConfirm = ctx.actor.kind === "user" || (ctx.actor.kind === "app" && ctx.actor.appId === RECIPES_ID);
    const confirmed = mayConfirm && Array.isArray(input?.confirmed) ? new Set(input.confirmed.filter((n): n is number => Number.isInteger(n))) : undefined;
    const goesOn = mayConfirm && typeof input?.next === "string" ? input.next : undefined;
    const next = goesOn ? (await kv.get<RunRecord[]>(ctx, KEY.recent))?.find((r) => r.id === goesOn && r.recipeId === recipe.id) : undefined;
    if (goesOn && !next) throw Object.assign(new Error("That run is no longer kept, so it can’t go on from there. Run the recipe with only the ones that are left."), { code: "not_found" });
    const fromTeam = fromTeamIn(recipe, input?.fromTeam, values), command = runAsCommand(recipe, fromTeam.map((i) => i.name));
    // The form does not ask for such an input: the recipe changed after the answers went in.
    if (command) throw Object.assign(new Error(`“${command.label}” goes into a command, so teammates’ answers can’t go in it. Write it yourself instead.`), { code: "invalid_input" });
    const own = startsOwn(ctx, callerOf(ctx), input);
    const then: Then | undefined = callerOf(ctx) === "you" && !ctx.task && input?.alone !== true ? { by: "you", ...(own && !recipe.savedBy ? { own: true as const } : {}) } : undefined;
    const part = mayConfirm ? readListPart(input?.list) : undefined;
    // The same recipe with the same answers, pressed in two places at once, is meant once. One of a list, or the rest of a run, is its own.
    const press = personStarted(ctx, input?.alone) && !part && !next ? pressKey(recipe.id, values) : undefined;
    if (press) {
      const held = await kv.get<number>(ctx, press), now = Date.now();
      if ((held !== null && within(held, now, PRESS_HELD_MS)) || !(await swap(ctx, press, held, now))) throw runningAlready();
    }
    if (part) await beginsInList(ctx, recipe.id, part, input?.list?.again === true);
    try {
      if (press) checkSince(input?.since, await kv.get<RunRecord[]>(ctx, KEY.recent), recipe.id);
      const out = await execute(ctx, recipe, values, { ...(next ? { next } : {}), ...(part ? { inList: true } : {}), headless: input?.headless === true && !agentic, tz: (await tzFor(ctx, input?.tzOffsetMinutes)).tz, allow: [], via: ctx.actor.kind === "agent" ? "agent" : "manual", mine: personStarted(ctx, input?.alone), own, ...(forAnotherApp(callerOf(ctx), input) ? { forApp: true } : {}), ...(confirmed ? { confirmed } : {}), ...(then ? { then } : {}), ...(fromTeam.length ? { fromTeam, untrusted: true } : {}) });
      const started = then ? await startNext(nextDeps(ctx), out, recipe, values, then) : [];
      if (started.length) out.started = started;
      if (part) out.list = part;
      await remember(ctx, KEY.recent, out);
      // Up to a hundred of them under one key: what each step gave is kept short. The run itself is over, so this never fails it.
      if (part) await remember(ctx, KEY.listRuns + recipe.id, out, LIST_OUTPUT_MAX).then(() => endedInList(ctx, recipe.id, part)).catch((e) => ctx.log("list run not kept", errText(e)));
      // Asked in Recipes itself, the question is on screen. From anywhere else, a step of another recipe too, the person is told, and only they can answer.
      if (out.status === "waiting" && !(input?.alone !== true && ctx.actor.kind === "app" && ctx.actor.appId === RECIPES_ID)) await tellWaiting(ctx, "toast", out, recipe.title);
      if (out.status === "waiting" && agentic) return { ...out, note: "Only the person can answer this, in Recipes. The run goes on from there once they do. Don’t answer for them or run it again." };
      return { ...out, ...(await saidInBar(ctx, out, recipe.title)) };
    } finally {
      if (press) await kv.del(ctx, press).catch(() => undefined);
      // The run's row stops saying Running, and shows how it went once it is remembered.
      await publishSidebar(ctx);
    }
  },

  /**
   * The person's answer to a run that stopped to ask, or their Stop (waitingRuns.ts): the run goes on from the next step, with
   * the recipe and the inputs it began with. Only for the person, from Mini or Recipes' own view.
   */
  async "recipes.run.answer.v1"(input, ctx) {
    const { out, went, was } = await answerRun(ctx, input, {
      ...store(ctx), claim: (key, now, forMs) => claim(ctx, store(ctx), key, now, forMs), recipe: (id) => findRecipe(ctx, id),
      goOn: async (w) => {
        const { confirmed, yes, fromTeam, ...o } = w.opts;
        return execute(ctx, w.recipe, w.values, { ...o, digest: w.digest, from: w, ...(confirmed ? { confirmed: new Set(confirmed) } : {}), ...(yes ? { yes: new Set(yes) } : {}), ...(fromTeam ? { fromTeam: fromTeamIn(w.recipe, fromTeam, w.values) } : {}) });
      },
    });
    if (!went) {
      await publishSidebar(ctx);
      if (out.routineId) await goOnWith(ctx, out.routineId).catch((e: unknown) => ctx.log("next one not started", errText(e)));
      return out;
    }
    return wentOn(ctx, out, was);
  },

  /**
   * "Try again from step 3" (retryRun.ts): a run that did not finish goes on in a new run from the step it stopped at, with what
   * the steps before it gave. Only on the person's press, and every rule counts again.
   */
  async "recipes.run.retry.v1"(input, ctx) {
    const { out, was, recipe, values } = await retryRun(ctx, input, {
      ...store(ctx), claim: (key, now, forMs) => claim(ctx, store(ctx), key, now, forMs), recipe: (id) => findRecipe(ctx, id), routine: (id) => kv.get<Routine>(ctx, KEY.routine + id), newId: () => newId("run"),
      go: (r, v, { confirmed: _c, yes: _y, fromTeam, ...o }, from, { confirmed, part }) => execute(ctx, r, v, { ...o, digest: runDigest(r), from, confirmed, ...(part ? { part } : {}), ...(fromTeam ? { fromTeam: fromTeamIn(r, fromTeam, v) } : {}) }),
    });
    const run = await wentOn(ctx, out, { recipe, values, opts: was.opts });
    await changeRun(ctx, { id: was.runId, recipeId: recipe.id, ...(out.routineId ? { routineId: out.routineId } : {}) }, ({ retry: _r, ...r }) => ({ ...r, retriedBy: run.id })).catch((e: unknown) => ctx.log("run not marked as tried again", errText(e)));
    return run;
  },

  /** How a recipe's runs went, for the agent and the person: each run and its steps in words, never what a step gave (runHistory.ts). */
  async "recipes.run.history.v1"(input, ctx) {
    const id = String(input?.id ?? ""), recipe = await findRecipe(ctx, id);
    if (!recipe) throw Object.assign(new Error(`There is no recipe “${id.slice(0, 80)}”. Take the id from recipes.find.v1.`), { code: "not_found" });
    const mine = (await listRoutinesOnly(ctx)).filter((r) => r.recipeId === recipe.id);
    const [log, recent, retries, histories] = await Promise.all([kv.get<unknown>(ctx, logKey(recipe.id)), kv.get<unknown>(ctx, KEY.recent), kv.get<unknown>(ctx, KEY.retryRuns), mine.length ? kv.many<RunRecord[]>(ctx, mine.map((r) => KEY.history + r.id)) : new Map<string, RunRecord[]>()]);
    return historyOf(recipe, runsOf(recipe.id, log, recent, [...histories.values()]), mine, retryable(retries, Date.now()), input);
  },

  /** Take back what a run changed, step by step, newest first (runUndo.ts): only for the person, only what the run's own steps said how to undo. */
  async "recipes.run.undo.v1"(input, ctx) {
    const did = await takeBack(ctx, input);
    return { ...did, message: did.text };
  },
  /** The same for what a run made, which its way back deletes: Mini asked the person before this ran. */
  async "recipes.run.undo.delete.v1"(input, ctx) {
    checkUndoCaller(ctx.actor, ctx.task);
    const { runId, recipeId, routineId } = undoTarget(input);
    const did = await takeBack(ctx, { runId, ...(recipeId ? { recipeId } : {}), ...(routineId ? { routineId } : {}), confirmed: Array.from({ length: UNDO_STEPS_MAX }, (_, i) => i) });
    return { ...did, message: did.text };
  },

  /**
   * A recipe note's text, run as the recipe it defines (noteRuns.ts): the same steps, mode, asks-first steps and agent
   * part as a recipe kept here, and only for the person (from Notes' view or this app's own), never for an agent run. Its
   * runs are kept under the note, so Notes can show the last ones without keeping anything itself.
   */
  async "recipes.note.run.v1"(input, ctx) {
    checkNoteCaller(ctx.actor, ctx.task);
    const noteId = noteIdOf(input?.noteId);
    const runKey = runKeyOf(input?.runKey);
    const recipe = recipeFromNote(input?.text, noteId);
    const values = resolveInputs(recipe, input?.inputs ?? {});
    const confirmed = Array.isArray(input?.confirmed) ? new Set(input.confirmed.filter((n): n is number => Number.isInteger(n))) : undefined;
    if (runKey) await kv.set(ctx, KEY.noteRunning + runKey, Date.now()).catch(() => undefined);
    try {
      const how: ExecOpts = { own: true, headless: input?.headless === true, tz: (await tzFor(ctx, input?.tzOffsetMinutes)).tz, allow: [], via: "manual", ...(confirmed ? { confirmed } : {}), ...(runKey ? { stopKey: runKey } : {}) };
      const out = await withHints(await shown(ctx, recipe, how, (x) => runSteps(ctx, recipe, values, x)), () => hostActions(ctx));
      await remember(ctx, KEY.noteRuns + noteId, out);
      return out;
    } finally {
      if (runKey) {
        await kv.del(ctx, KEY.noteRunning + runKey).catch(() => undefined);
        await kv.del(ctx, KEY.noteStop + runKey).catch(() => undefined);
      }
    }
  },

  /** The person's Stop for a recipe note's run: the steps after the one running now do not run. */
  async "recipes.note.stop.v1"(input, ctx) {
    checkNoteCaller(ctx.actor, ctx.task);
    const runKey = runKeyOf(input?.runKey);
    if (!runKey) throw Object.assign(new Error('"runKey" is required.'), { code: "invalid_input" });
    // Only a run that is going: a Stop that comes after it ended leaves nothing behind.
    if ((await kv.get<number>(ctx, KEY.noteRunning + runKey)) === null) return { stopping: false };
    await kv.set(ctx, KEY.noteStop + runKey, Date.now());
    return { stopping: true };
  },

  /** The person's Stop for any run that is going (its entry in the island): the steps after the one running now do not run. */
  async "recipes.run.stop.v1"(input, ctx) {
    checkNoteCaller(ctx.actor, ctx.task, NOT_YOURS_TO_STOP);
    const runId = runKeyOf(input?.runId, "runId");
    if (!runId) throw Object.assign(new Error('"runId" is required.'), { code: "invalid_input" });
    const [mark, note] = await Promise.all([kv.get<RunningMark>(ctx, KEY.running + runId), kv.get<number>(ctx, KEY.noteRunning + runId)]);
    if (mark === null && note === null) return { stopping: false };
    await kv.set(ctx, KEY.noteStop + runId, Date.now());
    // The step under way still ends by itself: the entry says so, and its button has done what it does.
    await ctx.cap("notify", "activity", { op: "update", id: activityOfRun(runId), subtitle: "Stopping after this step", actions: null }).catch(() => undefined);
    return { stopping: true };
  },

  /** A recipe note's last runs, newest first (what Notes shows as its last run and recent runs). */
  async "recipes.note.runs.v1"(input, ctx) {
    checkNoteCaller(ctx.actor, ctx.task);
    const noteId = noteIdOf(input?.noteId);
    const [runs, schedule] = await Promise.all([kv.get<RunRecord[]>(ctx, KEY.noteRuns + noteId), noteSchedule(ctx, noteId).catch(() => null)]);
    return { runs: runs ?? [], schedule };
  },

  /**
   * Run a recipe note on a schedule (one per note), change it, or stop it. What runs is a copy of the note's text as the
   * person had it when they pressed Schedule (or Update schedule): an edit to the note, the person's or someone else's in a
   * shared space, never runs unattended until the person schedules it again. Only the person, from Notes' view or Recipes'
   * own; never an agent run. The routine is the person's own (`createdBy: "you"`): it runs under the copy's mode, headless,
   * and a step that asks first is skipped, as with every routine.
   */
  async "recipes.note.schedule.v1"(input, ctx) {
    checkNoteCaller(ctx.actor, ctx.task);
    const noteId = noteIdOf(input?.noteId);
    const existing = noteRoutineOf(await listRoutinesOnly(ctx), noteId);
    if (input?.stop === true) {
      if (existing) await removeNoteRoutine(ctx, existing);
      return { schedule: null };
    }
    const form = scheduleOfNote(input?.schedule);
    const text = typeof input?.text === "string" ? input.text : "";
    const recipe = recipeFromNote(text, noteId);
    const values = resolveInputs(recipe, input?.inputs ?? {});
    const now = Date.now();
    const zone = await tzFor(ctx, input?.tzOffsetMinutes);
    const calendar = form.kind === "daily" || form.kind === "weekdays" || form.kind === "days";
    if (calendar && validZone(input?.timeZone)) form.timeZone = input.timeZone;
    const tz = form.timeZone ? zoneOffsetAt(form.timeZone, now) : zone.tz;
    const base: Routine = existing ?? {
      id: newId("rt", now), kind: "note", recipeId: noteRecipeId(noteId), createdBy: "you", label: "", inputs: {}, schedule: form, tzOffsetMinutes: tz,
      notify: tellAtFirst(ctx.settings?.notify, false), allow: [], enabled: true, createdAt: now, updatedAt: now,
    };
    const routine: Routine = {
      ...base, kind: "note", recipeId: noteRecipeId(noteId), createdBy: "you", label: recipe.title.slice(0, 80), inputs: values, schedule: form, tzOffsetMinutes: tz,
      catchUp: defaultCatchUp(form), enabled: true, updatedAt: now,
      note: { noteId, digest: definitionDigest(text), savedAt: now, mode: recipe.mode },
    };
    delete routine.pausedReason;
    delete routine.failures;
    delete routine.nextSlot;
    delete routine.skipUntil;
    const before = existing ? await kv.get<string>(ctx, KEY.noteDef + routine.id) : null;
    await kv.set(ctx, KEY.noteDef + routine.id, text);
    await saveRoutine(ctx, routine);
    let next: number | null | undefined;
    try {
      next = (await hostSet(ctx, routine))?.nextAt;
    } catch (e) {
      // Asked from Notes, the host keeps Recipes' schedule to Recipes itself: keep the routine and its copy, off until the
      // person turns it on in Recipes. An entry the host already holds for it fires into "paused": nothing unseen runs.
      if (errCode(e) === "forbidden" && ctx.actor.kind === "app" && ctx.actor.appId !== RECIPES_ID) {
        const waiting: Routine = { ...routine, enabled: false, pausedReason: NOTE_TURN_ON };
        await saveRoutine(ctx, waiting);
        return { schedule: noteScheduleView(waiting, nextRuns(waiting.schedule, waiting.tzOffsetMinutes, Date.now(), 1)[0]) };
      }
      // Nothing half scheduled: a new one goes again, a changed one goes back to what it was.
      if (existing) {
        await saveRoutine(ctx, existing);
        if (before !== null) await kv.set(ctx, KEY.noteDef + routine.id, before);
        await hostSet(ctx, existing).catch(() => undefined);
      } else {
        await Promise.all([kv.del(ctx, KEY.routine + routine.id), kv.del(ctx, KEY.noteDef + routine.id)]);
      }
      throw errCode(e) === "not_found" ? Object.assign(new Error("This version of Mini cannot run routines."), { code: "not_found" }) : e;
    }
    const kept = (await kv.get<Routine>(ctx, KEY.routine + routine.id)) ?? routine, held = heldOf(await pauseAll(ctx), now);
    return { schedule: noteScheduleView(kept, held ? nextRunOf({ ...withHeld(kept, held), host: { nextAt: next ?? null } }, now) : next) };
  },

  /** kept.items v1: the recipes Recipes keeps, as rows for Notes' shelf (noteRuns.ts `keptList`). Read-only. */
  async "recipes.kept.list.v1"(input, ctx) {
    return keptList(await allRecipes(ctx), input);
  },

  /**
   * What a recipe or a routine is called, for links from other apps (developer/linked-items.md): never what starts a routine but its
   * times, since that can name a folder or a page. What the team shares is told to the person alone: no action here tells an agent of it.
   */
  async "recipes.linked.items.v1"(input, ctx) {
    const who = whoAsksLinked(ctx.actor, ctx.task);
    const [recipes, routines, team] = await Promise.all([allRecipes(ctx), listRoutinesOnly(ctx), who === "person" ? roomHere(ctx, TEAM_ROOM, () => null).then((r) => r?.entries ?? []) : []]);
    return linkedItems(input, [
      ...recipes.filter((r) => !r.builtin).map((r) => ({ key: mineKey(r.id), title: r.title, kind: "Recipe" })),
      ...routines.map((r) => ({ key: mineKey(r.id), title: r.label, kind: "Routine", detail: scheduleWords(r.schedule) })),
      ...teamList(team, "").map((t) => ({ key: t.key, title: t.opened.recipe.title, kind: "Recipe", detail: "Shared with your team" })),
      ...resultList(team, "").map((r) => ({ key: r.key, title: r.title, kind: "Result", detail: "Shared with your team" })),
      ...recipes.filter((r) => r.builtin).map((r) => ({ key: mineKey(r.id), title: r.title, kind: "Recipe", detail: "Ready-made" })),
    ]);
  },

  /**
   * Something happened in an app (sdk/js/src/routineEvents.ts). Each enabled routine that waits for it is started through the
   * host, which runs it afterwards, so the app that sent this is answered at once and a run still going is never doubled.
   */
  async "recipes.trigger.event.v1"(input, ctx) {
    const event = typeof input?.event === "string" ? input.event.trim() : "";
    if (!event) throw Object.assign(new Error("An event is required."), { code: "invalid_input" });
    // Mini itself says what a teammate did: the quote names them, and the run counts as an app's firing, not the person's press.
    const known = ctx.actor.kind === "user" ? knownEvent(event) : undefined;
    const from = known?.from ?? senderOf(ctx), by: Creator = known?.from ? `app:${known.appId}` : callerOf(ctx);
    const records: RunRecord[] = [];
    // A recipe's own step reaches here as Recipes: it never starts a routine, so routines cannot start each other in a circle.
    // A known event counts only from the app it is about (or the person, or an agent they allow).
    if (!eventStarts(event, ctx.actor)) return { records, started: 0 };
    // Of a page change only which page it was is kept (pageChange.ts), and what it said for a routine it is ticked for (pageWords.ts).
    const page = event === PAGE_EVENT ? readPageChange(input.payload) : undefined;
    if (page === null) throw Object.assign(new Error("payload: a page change needs a watchId and the page's web address."), { code: "invalid_input" });
    const payload = page ? { ...page } : input.payload ?? {};
    const facts = appFacts(event, payload, Date.now());
    const lab = !!page || labOn(ctx.settings, "labsWhen");
    let started = 0, busy = 0, later = 0;
    for (const routine of await listRoutinesOnly(ctx)) {
      const waits = routine.when ? routine.when.on === "download" && event === DOWNLOAD_EVENT && fits(routine.when.match, facts.name ?? "") : routine.triggerOnEvent === event;
      if (!waits || (input.conversationId && routine.heartbeat?.conversationId !== input.conversationId)) continue;
      if (page && !pageFits(routine, page)) continue;
      if (!routine.enabled) {
        // Mini paused it, not the person: what comes meanwhile is said, so that it is not a silence nobody can explain.
        if ((routine.when || lab) && routine.pausedReason) await noteMissed(ctx, routine.id, "paused", facts);
        continue;
      }
      if (await heldBack(ctx, routine, { asked: { event } })) continue;
      if (routine.when) {
        // A download. Each is a file of its own, and three saved at once are three to look after, so it runs for every one.
        if (!(await waiting.mayStart(ctx, routine))) { await noteMissed(ctx, routine.id, "paused", facts); continue; }
        records.push(await fireRoutine(ctx, routine.id, { event: { facts, context: contextOf(event, facts, from) }, by }));
        started += 1;
        continue;
      }
      // what the event carried is its sender's, quoted; an app's or an agent's event is their firing, not the person's
      const sent: SentEvent = { event, payload: page ? { ...page, ...wordsFor(routine, input.payload) } : payload, from, by, at: Date.now() };
      const did = page ? await offerPage(ctx, routine, page.watchId, sent) : await offerEvent(ctx, routine, sent);
      if (did === "started") started += 1;
      else if (did === "busy") busy += 1;
      else if (did === "later") later += 1;
      else if (typeof did !== "string") { records.push(did); started += 1; }
    }
    return { records, started, ...(busy ? { busy } : {}), ...(later ? { later } : {}) };
  },

  /** What some routine that is on waits for, so an app can keep to itself what nobody asked to be told. */
  async "recipes.events.wanted.v1"(_input, ctx) {
    const on = (await listRoutinesOnly(ctx)).filter((r) => r.enabled), names = on.map((r) => (r.when?.on === "download" ? DOWNLOAD_EVENT : r.triggerOnEvent));
    // Of which watched pages a routine uses what they say: the Browser sends the words of those, and of no other.
    const browser = !ctx.task && ctx.actor.kind === "app" && ctx.actor.appId === "dev.mini.browser";
    const pages = browser ? on.filter((r) => r.triggerOnEvent === PAGE_EVENT && Object.keys(tickedIn(PAGE_EVENT, r.eventInputs ?? {})).length).map((r) => r.watch?.id ?? "*") : [];
    return { events: [...new Set(names.filter((n): n is string => !!n))].sort(), ...(pages.length ? { pageWords: [...new Set(pages)].sort() } : {}) };
  },

  /**
   * Register a stored routine with the host, as it is: the view calls it after it saved one that waits for something. Doing it
   * again changes nothing. With no id it is the shared look at Schedule (whenHost.ts) and at the other apps (lookHost.ts),
   * which the host calls now and then; with `when:made` it is the look at the apps the person made.
   */
  async "recipes.routine.arm.v1"(input, ctx) {
    const id = typeof input?.id === "string" ? input.id : "";
    if (id === LOOK_MADE) return { armed: (await looking.lookMade(ctx)) > 0 };
    if (!id) { const meetings = await waiting.look(ctx), apps = await looking.look(ctx); return { armed: meetings + apps > 0 }; }
    const routine = await kv.get<Routine>(ctx, KEY.routine + id);
    if (!routine) {
      await waiting.removeEntry(ctx, id);
      await waiting.forget(ctx, id);
      await looking.forget(ctx, id);
      return { armed: false };
    }
    if (!routine.when) await waiting.forget(ctx, id); // it has a time again
    await hostSet(ctx, routine);
    if (isLookedFor(routine)) await looking.begin(ctx, routine); else await looking.tick(ctx);
    return { armed: routine.enabled };
  },

  async "recipes.routine.fire.v1"(input, ctx) {
    // the window comes only from the host's schedule (it fires as Recipes): a firing delivered again is the same one
    // A step that fires one says so (`alone`): only the host knows what is due and which files arrived.
    const host = ctx.actor.kind === "app" && ctx.actor.appId === RECIPES_ID && input?.alone !== true;
    const window = host && typeof input?.scheduledFor === "number" && Number.isFinite(input.scheduledFor) ? Math.floor(input.scheduledFor) : undefined;
    const id = String(input?.routineId ?? "");
    if (host && window !== undefined && input.calendarRefresh === true) {
      const routine = await kv.get<Routine>(ctx, KEY.routine + id);
      if (routine?.enabled && isZoned(routine.schedule)) await calendarRefresh(ctx, routine);
      if (!routine?.when) return { id: newId("run"), recipeId: routine?.recipeId ?? "", routineId: id, at: Date.now(), durationMs: 0,
        via: "schedule", status: "skipped", summary: "Calendar schedule refreshed.", steps: [] };
    }
    // a schedule whose routine is gone (stopped from Notes, which may not touch the host's entry): take the entry away
    const happened = host && input?.event !== undefined;
    if (host && (window !== undefined || happened)) {
      const routine = await kv.get<Routine>(ctx, KEY.routine + id);
      const none = (summary: string): RunRecord => ({ id: newId("run"), recipeId: routine?.recipeId ?? "", routineId: id, at: Date.now(), durationMs: 0, via: "manual", status: "skipped", summary, steps: [] });
      if (routine === null) await ctx.cap("schedule", "remove", { id }).catch(() => undefined);
      else if (happened) {
        // Only the host's own word on which files arrived counts, and only for a routine that still waits for them.
        const facts = fileFacts(input.event, Date.now());
        if (typeof facts === "string") return none(facts);
        if (routine.when?.on !== "file") {
          await noteMissed(ctx, id, "changed", facts);
          return none("It no longer waits for a file.");
        }
        if (!routine.enabled && routine.pausedReason) await noteMissed(ctx, id, "paused", facts);
        const kept = routine.enabled && (await heldBack(ctx, routine, { asked: { event: FILE_EVENT } }));
        if (kept) {
          await waiting.watchAgain(ctx, routine).catch((e: unknown) => ctx.log("folder not watched again", errText(e)));
          return kept;
        }
        return fireForFiles(ctx, routine, facts);
      } else if (routine.when?.on === "meeting") {
        return (await waiting.wake(ctx, routine, input.calendarRefresh === true)) ?? none("No event is about to start.");
      }
    }
    const rec = await fireRoutine(ctx, id, { manual: input?.manual === true, deferred: host && input?.deferred === true, ...(window !== undefined ? { window } : {}), by: callerOf(ctx), alone: input?.alone === true, ...(host ? {} : { own: startsOwn(ctx, callerOf(ctx), input), forApp: forAnotherApp(callerOf(ctx), input) }) });
    if (host && (rec.event === PAGE_EVENT || (window !== undefined && (await kv.get<Routine>(ctx, KEY.routine + id))?.triggerOnEvent === PAGE_EVENT))) await fireHeld(ctx, id).catch((e: unknown) => ctx.log("page changes that waited were not all run", errText(e)));
    return host ? theRest(ctx, id, rec) : rec;
  },

  async "recipes.routines.list.v1"(_input, ctx) {
    await tidyCutOff(ctx);
    return listedNow(ctx);
  },

  async "recipes.routine.list.v1"(_input, ctx) {
    await tidyCutOff(ctx);
    return listedNow(ctx);
  },

  /**
   * Pause every routine at once, until the person turns them back on or until a time (pauseAll.ts). Paused already: only its end
   * changes. A pause the person made is theirs: an app or an agent can neither change nor end it.
   */
  async "recipes.routines.pause.v1"(input, ctx) {
    const now = Date.now(), was = await pauseAll(ctx), by = callerOf(ctx), problem = untilProblem(input?.until, now);
    if (problem) throw Object.assign(new Error(problem), { code: "invalid_input" });
    samePause(input?.expected, was);
    const on = isPaused(was, now);
    if (on) mayEndPause(was, by);
    const next: PauseAll = { from: on ? was.from : now, by: on ? was.by : by, ...(input?.until !== undefined ? { until: input.until } : {}) };
    await kv.set(ctx, PAUSE_KEY, next);
    return { paused: pausedNow(next), on: await countOn(ctx), undo: undoPauseAll(next, was, now), message: `${pausedLine(next, await deviceClock(ctx), now)}.` };
  },

  /** End that pause now. Only the ones that were on run again: no routine was changed, so none is switched on here. What came meanwhile is not made up for. */
  async "recipes.routines.resume.v1"(input, ctx) {
    const now = Date.now(), was = await pauseAll(ctx);
    samePause(input?.expected, was);
    if (!isPaused(was, now)) return { on: await countOn(ctx) };
    mayEndPause(was, callerOf(ctx));
    const next: PauseAll = { ...was, ended: now };
    await kv.set(ctx, PAUSE_KEY, next);
    await reconciledRoutines(ctx).catch((e: unknown) => ctx.log("routines not looked at after the pause", errText(e)));
    return { on: await countOn(ctx), undo: undoTurnOn(next), message: "Routines are back on." };
  },

  /** A routine from a recipe, or a heartbeat that continues a chat, on a schedule. What an agent makes starts in Ask and is marked as the agent's. */
  async "recipes.routine.create.v1"(input: RoutineCreateInput, ctx) {
    const by = createdBy(ctx);
    const chat = typeof input?.conversationId === "string" ? input.conversationId.trim() : "";
    const recipeId = typeof input?.recipeId === "string" ? input.recipeId.trim() : "";
    if (chat && recipeId) throw Object.assign(new Error("Give either recipeId (a recipe routine) or conversationId with prompt (a heartbeat), not both."), { code: "invalid_input" });
    if (!chat && !recipeId) throw Object.assign(new Error("Give recipeId for a recipe routine, or conversationId and prompt to continue a chat."), { code: "invalid_input" });
    const trigger = typeof input.triggerOnEvent === "string" ? input.triggerOnEvent.trim() : "";
    if (trigger === RECORD) throw new Error("A routine that waits for something in an app the person made is set up in Recipes, by the person.");
    // No times given with an event: it runs only when that happens.
    const form: ScheduleForm = trigger && !hasSchedule(input as unknown as Record<string, unknown>) ? { kind: "event" } : scheduleFromArgs(input as unknown as Record<string, unknown>);
    const zone = await tzFor(ctx, input.tzOffsetMinutes);
    const now = Date.now();
    // An IANA zone wins over an offset: the one asked for, else (when no offset was given) the person's own.
    // A name that is not a zone is ignored: the offset behaviour applies, nothing throws.
    const own = input.tzOffsetMinutes === undefined || input.tzOffsetMinutes === null ? await clockOf(ctx) : null;
    const ianaZone = validZone(input.timeZone) ? input.timeZone : own?.timeZone;
    const calendar = hasClock(form);
    if (ianaZone && calendar) form.timeZone = ianaZone;
    const tz = ianaZone && calendar ? zoneOffsetAt(ianaZone, now) : zone.tz;
    const over = overProblem(form, tz, now);
    if (over) throw Object.assign(new Error(over), { code: "invalid_input" });
    let bot: BotRef | undefined;
    if (input.botTrigger !== undefined && input.botTrigger !== null) {
      const ref = cleanBotRef(input.botTrigger, ROUTINE_EVENT);
      if (typeof ref === "string") throw new Error(`botTrigger: ${ref}`);
      bot = ref;
    }
    const notifyHow = tellAsked(input.notify, ctx.settings?.notify, !chat && form.kind === "event");
    const ref = trigger === FINISHED ? readAfter(input.after) : null;
    if (trigger === FINISHED && (!ref || chat)) throw Object.assign(new Error(chat ? "Only a recipe can run after another one." : "after: give the recipeId or the routineId to run after."), { code: "invalid_input" });
    const first = ref && (ref.recipeId ? (await findRecipe(ctx, ref.recipeId))?.title : (await kv.get<Routine>(ctx, KEY.routine + ref.routineId))?.label);
    if (ref && first === undefined) throw Object.assign(new Error("after: there is no such recipe or routine."), { code: "not_found" });
    let routine: Routine;
    if (chat) {
      const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
      if (!prompt) throw Object.assign(new Error("prompt is required: what to send into the chat each time."), { code: "invalid_input" });
      if (prompt.length > 8000) throw Object.assign(new Error("prompt is longer than 8000 characters."), { code: "invalid_input" });
      routine = {
        id: newId("rt", now), kind: "heartbeat", recipeId: "", heartbeat: { conversationId: chat, prompt },
        mode: modeForCreator(input.mode, by), createdBy: by,
        label: (input.label?.trim() || prompt.replace(/\s+/g, " ").slice(0, 60)).slice(0, 80), inputs: {}, schedule: form, tzOffsetMinutes: tz, notify: notifyHow, allow: [],
        enabled: input.enabled !== false, createdAt: now, updatedAt: now,
      };
    } else {
      const recipe = await findRecipe(ctx, recipeId);
      if (!recipe) throw Object.assign(new Error(`There is no recipe "${recipeId}".`), { code: "not_found" });
      const itself = startsItself(trigger, (a) => allowed(recipe.actions, a));
      if (itself) throw new Error(itself);
      const fill = fillFor(trigger, recipe.inputs, input.eventInputs);
      const unfit = Object.keys(input.eventInputs ?? {}).find((n) => fill[n] === undefined);
      if (unfit !== undefined) throw Object.assign(new Error(`eventInputs: "${unfit}" cannot be taken from ${trigger || "an event (give triggerOnEvent)"}.`), { code: "invalid_input" });
      if (Object.keys(tickedIn(trigger, fill)).length && editorFor(ctx) !== "you") throw Object.assign(new Error("eventInputs: only the person can let a recipe use what a web page says. Offer it with recipes.offer.v1: they tick it in the sheet that opens."), { code: "forbidden" });
      const command = commandProblem(trigger, recipe, fill);
      if (command) throw new Error(command);
      const values = resolveInputs({ ...recipe, inputs: recipe.inputs.map((i) => (fill[i.name] ? { ...i, required: false } : i)) }, input.inputs ?? {});
      routine = {
        ...(Object.keys(fill).length ? { eventInputs: fill } : {}),
        id: newId("rt", now), kind: "recipe", recipeId, createdBy: by,
        label: (input.label?.trim() || recipe.title).slice(0, 80), inputs: values, schedule: form, tzOffsetMinutes: tz, notify: notifyHow, allow: [],
        enabled: input.enabled !== false, createdAt: now, updatedAt: now,
      };
    }
    routine.catchUp = input.catchUp ?? defaultCatchUp(form);
    if (bot) routine.botTrigger = bot;
    if (input.respectFocus === true) routine.respectFocus = true;
    routine.triggerOnEvent = trigger || undefined;
    const watch = trigger === PAGE_EVENT ? readWatch(input.watch) : undefined;
    if (input.watch !== undefined && !watch) throw Object.assign(new Error("watch: give the id of a page the person watches, with triggerOnEvent browser.page.changed."), { code: "invalid_input" });
    if (watch) routine.watch = watch;
    if (ref) routine.after = { ...ref, title: first ?? "" };
    routine.cooldownSec = typeof input.cooldownSec === "number" && Number.isFinite(input.cooldownSec) ? Math.max(0, input.cooldownSec) : trigger ? eventCooldown(trigger) : undefined;
    if (trigger && typeof input.perDay === "number" && Number.isFinite(input.perDay)) routine.perDay = perDayOf({ perDay: input.perDay });
    await checkChain(ctx, routine, "invalid_input");
    await saveRoutine(ctx, routine);
    try {
      const schedule = await hostSet(ctx, routine);
      await looking.begin(ctx, routine).catch((e: unknown) => ctx.log("first look failed", errText(e)));
      const pause = routine.enabled ? await pauseAll(ctx) : null;
      const told = [
        own?.source === "computer" && !validZone(input.timeZone) && (calendar || form.kind === "cron") ? byComputerClock(own) : "",
        isPaused(pause, now) ? waitsToo(pause, await deviceClock(ctx), now) : "",
      ].filter(Boolean);
      return {
        routine,
        schedule,
        undo: undoCreate(routine),
        timeZone: { offsetMinutes: tz, source: form.timeZone && validZone(input.timeZone) ? "given" : zone.source, ...(form.timeZone ? { zone: form.timeZone } : {}) },
        ...(told.length ? { note: told.join(" ") } : {}),
      };
    } catch (e) {
      await kv.del(ctx, KEY.routine + routine.id);
      throw errCode(e) === "not_found" ? Object.assign(new Error("This version of Mini cannot run routines."), { code: "not_found" }) : e;
    }
  },

  /**
   * Change a routine's time, name, notices or what it is given, in place: its id, its history and whether it is on stay. Who may
   * change what is in routineUpdate.ts: what a routine works on only the person or whoever made it, and nobody what it may do.
   */
  async "recipes.routine.update.v1"(input, ctx) {
    const r = await findRoutine(ctx, input?.id), now = Date.now(), who = editorFor(ctx);
    unchangedSince(input?.expectedRoutine, r);
    const [device, recipe] = await Promise.all([
      clockOf(ctx),
      input.inputs !== undefined && !isHeartbeat(r) && !r.note ? findRecipe(ctx, r.recipeId) : undefined,
    ]);
    const { routine: changed, guessed } = updated(r, input, { who, recipe, device, now });
    if (!differs(r, changed)) return { routine: r, runs: describeWhen(r), note: "Nothing was changed: the routine is like this already, or nothing to change was given." };
    const next: Routine = { ...changed, updatedAt: Math.max(now, (r.updatedAt ?? 0) + 1) };
    // Neither the recipe nor what it waits for can change here, so there is no circle to look for (`checkChain`).
    const keptAt = await keepEdit(ctx, r, who);
    const schedule = await saveChanged(ctx, r, next);
    const pause = next.enabled ? await pauseAll(ctx) : null;
    const told = [
      guessed ? byComputerClock(device) : "",
      next.enabled ? "" : "It is paused and stays paused.",
      isPaused(pause, now) ? waitsToo(pause, await deviceClock(ctx), now) : "",
    ].filter(Boolean);
    return {
      routine: next, runs: describeWhen(next), ...(schedule ? { schedule } : {}),
      ...(keptAt !== undefined ? { undo: undoUpdate(next, r, keptAt) } : {}), ...(told.length ? { note: told.join(" ") } : {}),
    };
  },

  async "recipes.routine.pause.v1"(input, ctx) {
    const r = await findRoutine(ctx, input?.id);
    unchangedSince(input?.expectedRoutine, r);
    const next: Routine = stoodBack({ ...r, enabled: false, updatedAt: Math.max(Date.now(), (r.updatedAt ?? 0) + 1) }, input?.expectedRoutine ?? (r.enabled ? undefined : { was: standsAt(r) }));
    delete next.pausedReason;
    await saveRoutine(ctx, next);
    await hostSet(ctx, next).catch((e) => { if (errCode(e) !== "not_found") throw e; });
    // One undo from the bar (undo.ts): the shell keeps it only for a change the person ran from the bar, and runs it only on a press.
    const undo = undoPause(next, r);
    return { routine: next, undo: undo ?? null };
  },

  /**
   * Switch a paused routine back on. The person may resume any (Mini, the Recipes view, Bot Studio); an app or an agent only
   * one it made itself: a routine the person paused stays paused until the person says otherwise.
   */
  async "recipes.routine.resume.v1"(input, ctx) {
    const r = await findRoutine(ctx, input?.id);
    const by = callerOf(ctx);
    if (by !== "you" && r.createdBy !== by) {
      throw Object.assign(new Error("Only the person can resume this routine (Recipes, or Bot Studio in Agent)."), { code: "forbidden", detail: { routine: r.id } });
    }
    unchangedSince(input?.expectedRoutine, r);
    if (!r.enabled && onceOver(r, Date.now())) throw Object.assign(new Error("Its one date is over. Choose a new one in Recipes to run it again."), { code: "conflict", detail: { routine: r.id } });
    const next: Routine = stoodBack({ ...(coverOver(r, Date.now()) ? withoutEnd(r) : r), enabled: true, updatedAt: Math.max(Date.now(), (r.updatedAt ?? 0) + 1) }, input?.expectedRoutine ?? (r.enabled ? { was: standsAt(r) } : undefined));
    delete next.pausedReason;
    delete next.ranOnce;
    await checkChain(ctx, next, "conflict");
    if (!r.enabled) delete next.skipUntil; // turned on again: it runs from now
    await saveRoutine(ctx, next);
    await hostSet(ctx, next);
    const undo = undoResume(next, r);
    return { routine: next, undo: undo ?? null };
  },

  /**
   * Leave out the next run (or, with `until`, every one due before that time), or stop leaving runs out. The routine goes on by itself
   * after it: only its own record changes, as on its page (skip.ts), so an interval keeps its rhythm.
   */
  async "recipes.routine.skip.v1"(input, ctx) {
    const r = await findRoutine(ctx, input?.id), now = Date.now();
    unchangedSince(input?.expectedRoutine, r);
    if (!r.enabled) throw Object.assign(new Error("This routine is paused, so it has no runs to skip."), { code: "conflict" });
    if (isOnce(r) && input?.skip !== false) throw Object.assign(new Error("This routine runs one time only. Pause it if it should not run."), { code: "conflict" });
    const { skipUntil: _was, ...rest } = r, was = skipping(r, now);
    let until: number | undefined;
    if (input?.skip !== false) {
      if (input?.until !== undefined && !(typeof input.until === "number" && input.until > now && input.until <= now + SKIP_MAX_DAYS * 86_400_000)) throw Object.assign(new Error('"until" must be a time from now to a year ahead, in milliseconds.'), { code: "invalid_input" });
      const host = (await hostEntries(ctx)).get(r.id), told = nextRunOf({ ...r, ...(host ? { host } : {}) }, now);
      // A host that has not planned the next one yet (a run is on) says one that is past: then it is reckoned from the schedule.
      const next = told !== undefined && told > now ? told : nextRuns(r.schedule, r.tzOffsetMinutes, runsFrom(r, now), 1)[0];
      if (input?.until === undefined && next === undefined) throw Object.assign(new Error("When this routine runs next is not known, so there is nothing to skip."), { code: "conflict" });
      until = input?.until ?? (next === undefined ? undefined : next + 1);
    }
    const next: Routine = stoodBack({ ...rest, ...(until === undefined ? {} : { skipUntil: until }), updatedAt: Math.max(now, (r.updatedAt ?? 0) + 1) }, input?.expectedRoutine);
    await saveRoutine(ctx, next);
    return { routine: next, undo: undoSkip(next, r, was) };
  },

  /** Run now. The host's scheduler does it, so a run that is still going is skipped and failures are counted like scheduled ones. */
  async "recipes.routine.run.v1"(input, ctx) {
    const r = await findRoutine(ctx, input?.id), onCard = typeof input?.since === "number";
    if (onCard) checkSince(input?.since, await kv.get<RunRecord[]>(ctx, KEY.history + r.id));
    // the host fires the same action as a tick: this marks it as a Run now, and whose
    await kv.set(ctx, KEY.manual + r.id, { at: Date.now(), by: callerOf(ctx), ...(input?.alone === true ? { alone: true } : {}), own: startsOwn(ctx, callerOf(ctx), input), ...(forAnotherApp(callerOf(ctx), input) ? { forApp: true } : {}) });
    try {
      const res = await ctx.cap<{ started?: boolean; skipped?: boolean; reason?: string; finished?: boolean }>("schedule", "run", { id: r.id, wait: input?.wait === true });
      if (res?.skipped) await kv.del(ctx, KEY.manual + r.id);
      // The card would say it started.
      if (res?.skipped && onCard) throw runningAlready();
      const record = input?.wait === true && res?.finished ? ((await kv.get<RunRecord[]>(ctx, KEY.history + r.id)) ?? [])[0] : undefined;
      const name = r.label || "The routine", said = record ? await saidInBar(ctx, record, name) : ctx.actor.kind === "user" && !ctx.task ? { message: res?.skipped ? `“${name}” is already running, so it was not started again.` : `“${name}” has started.` } : {};
      return { started: res?.started === true, ...(res?.skipped ? { skipped: true, reason: res.reason ?? "already_running" } : {}), ...(record ? { record } : {}), ...said };
    } catch (e) {
      // A host without the run op: run it here, once.
      await kv.del(ctx, KEY.manual + r.id);
      if (errCode(e) !== "not_found" && errCode(e) !== "invalid_input") throw e;
      const record = await fireRoutine(ctx, r.id, { manual: true, by: callerOf(ctx), alone: input?.alone === true, own: startsOwn(ctx, callerOf(ctx), input), forApp: forAnotherApp(callerOf(ctx), input) });
      return { started: true, record };
    }
  },

  /**
   * Run it once more on what an earlier run was for, which its record kept because it did not finish (whenAgain.ts). Only on the
   * person's press, so it runs a paused routine too and does not count toward pausing one; the rest is as any run an event
   * starts: what the event said is quoted, and the agent part asks first. The earlier run then no longer offers it.
   */
  async "recipes.routine.again.v1"(input, ctx) {
    checkAgainCaller(ctx.actor, ctx.task);
    const r = await findRoutine(ctx, input?.id);
    const find = async () => ((await kv.get<RunRecord[]>(ctx, KEY.history + r.id)) ?? []).find((h) => h.id === input?.runId);
    const lock = KEY.again + r.id, now = Date.now();
    const busy = await kv.get<number>(ctx, lock);
    if ((busy !== null && now - busy < AGAIN_BUSY_MS) || !(await swap(ctx, lock, busy, now))) throw Object.assign(new Error("It is running again already. Wait for it to finish."), { code: "conflict" });
    try {
      const event = eventAgain(r, await find());
      const { runs: _runs, ...record }: RunRecord & { runs?: RunRecord[] } = event.facts.type === "file" ? await fireForFiles(ctx, r, event.facts, true) : await fireRoutine(ctx, r.id, { event, again: true });
      await changeKv<RunRecord[]>(ctx, KEY.history + r.id, (past) => past?.map((h) => { if (h.id !== input.runId) return h; const { again: _again, ...rest } = h; return rest; }));
      return { record };
    } finally {
      await kv.del(ctx, lock).catch(() => undefined);
    }
  },

  async "recipes.routine.delete.v1"(input, ctx) {
    const r = await findRoutine(ctx, input?.id);
    unchangedSince(input?.expectedRoutine, r);
    // Kept first, so a way back exists for every delete that went through (undo.ts): the routine and its run history.
    const keptAt = await keepDeleted(ctx, r, callerOf(ctx));
    await ctx.cap("schedule", "remove", { id: r.id }).catch((e) => { if (errCode(e) !== "not_found") throw e; });
    await Promise.all([
      kv.del(ctx, KEY.routine + r.id),
      kv.del(ctx, KEY.history + r.id),
      kv.del(ctx, KEY.manual + r.id),
      kv.del(ctx, KEY.window + r.id),
      kv.del(ctx, EVENT_KEY + r.id),
      kv.del(ctx, KEY.noteDef + r.id),
      clearDeferral(ctx, r.id),
    ]);
    if (r.triggerOnEvent === PAGE_EVENT) await forgetPages(ctx, r.id).catch((e: unknown) => ctx.log("page leftovers not removed", errText(e)));
    if (r.when) await waiting.forget(ctx, r.id).catch((e: unknown) => ctx.log("event leftovers not removed", errText(e)));
    if (r.triggerOnEvent) await looking.forget(ctx, r.id).catch((e: unknown) => ctx.log("event leftovers not removed", errText(e)));
    if (!isHeartbeat(r)) await publishSidebar(ctx); // its runs go with it
    return { deleted: true, ...(keptAt !== undefined ? { undo: undoDelete(r, keptAt) } : {}) };
  },

  /**
   * Put a deleted routine back as it was, with its run history, from what the delete kept (undo.ts): only the person or the
   * caller that deleted it, only while nothing has its id, within the kept time. A routine that was on is scheduled again.
   * With `expectedRoutine` it is the way back from a change instead (routineUpdate.ts): the routine is there, and gets back what the
   * change touched, only while it is as the change left it. Whether it is on stays.
   */
  async "recipes.routine.restore.v1"(input, ctx) {
    const id = String(input?.id ?? "");
    if (!id) throw Object.assign(new Error('"id" is required'), { code: "invalid_input" });
    if (input?.expectedRoutine !== undefined) {
      const r = await findRoutine(ctx, id), now = Date.now(), who = editorFor(ctx), keptAt = input.keptAt;
      const k = typeof keptAt === "number" ? await kv.get<KeptEdit>(ctx, keptEditKey(id, keptAt)) : null;
      const no = editRestoreProblem(k, keptAt, who, now);
      if (no || !k) throw Object.assign(new Error(no?.message ?? "That is no longer kept."), { code: no?.code ?? "not_found", detail: { routine: id } });
      unchangedSince(input.expectedRoutine, r);
      let back: Routine = stoodBack({ ...editUndone(r, k), updatedAt: Math.max(now, (r.updatedAt ?? 0) + 1) }, input.expectedRoutine);
      if (back.enabled && onceOver(back, now)) back = { ...back, enabled: false, pausedReason: onceMissedWords(back, now) };
      const again = await keepEdit(ctx, r, who);
      await saveChanged(ctx, r, back);
      await kv.del(ctx, keptEditKey(id, k.keptAt)).catch(() => undefined);
      return { routine: back, ...(again !== undefined ? { undo: undoUpdate(back, r, again) } : {}) };
    }
    const kept = await kv.get<KeptRoutine<Routine, RunRecord>>(ctx, KEY.kept + id);
    const existsNow = (await kv.get<Routine>(ctx, KEY.routine + id)) !== null;
    const problem = restoreProblem(kept, input?.keptAt, callerOf(ctx), existsNow, Date.now());
    if (problem || !kept) throw Object.assign(new Error(problem?.message ?? "That routine is no longer kept."), { code: problem?.code ?? "not_found", detail: { routine: id } });
    // One schedule per note: a note scheduled again since keeps its new schedule.
    if (kept.routine.note && noteRoutineOf(await listRoutinesOnly(ctx), kept.routine.note.noteId)) {
      throw Object.assign(new Error("That note has another schedule now, so nothing was put back."), { code: "conflict", detail: { routine: id } });
    }
    // It stands as it was when it was deleted, so what was changed on it before can be taken back next.
    let routine: Routine = stoodBack({ ...kept.routine, id, updatedAt: Date.now() }, { was: standsAt(kept.routine) });
    delete routine.nextSlot;
    if (routine.enabled && onceOver(routine, Date.now())) routine = { ...routine, enabled: false, pausedReason: onceMissedWords(routine, Date.now()) };
    await checkChain(ctx, routine, "conflict");
    await saveRoutine(ctx, routine);
    if (kept.history.length) await kv.set(ctx, KEY.history + id, kept.history);
    if (typeof kept.definition === "string") await kv.set(ctx, KEY.noteDef + id, kept.definition);
    try {
      await hostSet(ctx, routine);
    } catch (e) {
      // Nothing half put back: the routine goes again and stays kept, so the way back can be tried later.
      await Promise.all([kv.del(ctx, KEY.routine + id), kv.del(ctx, KEY.history + id), kv.del(ctx, KEY.noteDef + id)]);
      throw e;
    }
    await kv.del(ctx, KEY.kept + id);
    if (!isHeartbeat(routine)) await publishSidebar(ctx);
    return { routine, undo: undoCreate(routine) };
  },

  async "recipes.widget.next.v1"(input, ctx) {
    const [{ routines, pause }, recipes] = await Promise.all([reconciledRoutines(ctx), allRecipes(ctx)]);
    const titles = new Map(recipes.map((r) => [r.id, r.title]));
    const now = Date.now(), w = nextRoutinesWidget(routines, (id) => titles.get(id), input, now), ran = todayWords(routines, now);
    const shown = ran && w.footer ? { ...w, footer: { ...w.footer, text: ran } } : w;
    return isPaused(pause, now) ? pausedWidget(shown, pausedNow(pause), await deviceClock(ctx), now) : shown;
  },

  async "recipes.widget.run.v1"(input, ctx) {
    return oneRecipe(ctx, typeof input?.recipe === "string" ? input.recipe : "");
  },

  /** What "Choose what it shows…" offers for that widget. */
  async "recipes.widget.recipes.v1"(input, ctx) {
    const [recipes, recent] = await Promise.all([allRecipes(ctx), kv.get<RunRecord[]>(ctx, KEY.recent)]), find = typeof input?.find === "string" ? input.find : "";
    const choices = recipeChoices(recipes, recent ?? [], typeof input?.recipe === "string" ? input.recipe : undefined, find);
    if (find) return { choices: choices.slice(0, 100) };
    return { choices: choices.slice(0, 100), ...(choices.length > 100 ? { more: true } : {}), ...(choices.length ? {} : { none: "Make a recipe in Recipes, or take a ready-made one, and you can run it from here." }) };
  },

  async "recipes.launcher.recipes.v1"(input, ctx) {
    // Labs, "Recipes for the app you're in": the launcher names the app that is in front. Off, `app` is not looked at.
    if (typeof input?.app !== "string" || !input.app || !labOn(ctx.settings, "labsRecipesHere")) return recipesScreen(await allRecipes(ctx));
    const [recipes, actions, recent] = await Promise.all([allRecipes(ctx), hostActions(ctx), kv.get<unknown>(ctx, KEY.recent)]);
    return hereScreen({ recipes, actions, recent }, input.app, { all: input.all === true, query: typeof input.query === "string" ? input.query : "" });
  },

  async "recipes.launcher.routines.v1"(_input, ctx) {
    const [{ routines, pause }, recipes] = await Promise.all([reconciledRoutines(ctx), allRecipes(ctx)]);
    const titles = new Map(recipes.map((r) => [r.id, r.title]));
    return routinesScreen(routines, (id) => titles.get(id), Date.now(), isPaused(pause, Date.now()));
  },

  /** What is typed in the launcher, as a recipe with its details or a word to the routines (typedRows.ts). Only for the person: names of their files and notes are looked up. */
  async "recipes.launcher.search.v1"(input, ctx) {
    const mine = ctx.actor.kind === "user" && !ctx.task;
    return typedAnswer(input, {
      recipes: () => allRecipes(ctx), actions: () => hostActions(ctx) as Promise<ListedSide[]>, clock: () => deviceClock(ctx), now: Date.now(),
      routines: async () => { const [routines, pause] = await Promise.all([listRoutinesOnly(ctx), pauseAll(ctx)]); return { routines, pause }; },
      names: mine ? namesHere((action, input) => ctx.invoke(action, input)) : async () => [],
    });
  },

  /** `page.links` v1: which recipes and routines name a web page, for the Browser acting for the person and nobody else (pageLinks.ts). */
  async "recipes.page.links.v1"(_input, ctx) {
    if (!isPageLinksActor(ctx.actor, ctx.task)) return { items: [] };
    // The routines as they are kept: there is no need to ask the host's scheduler for this.
    const [recipes, routines] = await Promise.all([allRecipes(ctx), listRoutinesOnly(ctx)]);
    return recipePageLinks(recipes, routines);
  },

  async "recipes.activity.v1"(input, ctx) {
    return activityDigest(input, ctx);
  },

  /** Any list as plain text, one line for each thing (textList.ts). Reads nothing but what it is given. */
  async "recipes.text.list.v1"(input, ctx) {
    return textList(input, { tz: typeof input?.tzOffsetMinutes === "number" ? 0 : (await tzFor(ctx, undefined)).tz, now: Date.now() });
  },

  /** A text's lines, and several texts as one (textParts.ts). They read nothing but what they are given either. */
  async "recipes.text.lines.v1"(input) {
    return textLines(input);
  },
  async "recipes.text.find.v1"(input, ctx) {
    return findIn(input, ctx);
  },

  async "recipes.text.join.v1"(input, ctx) {
    return textJoin(input, { tz: (await tzFor(ctx, undefined)).tz, now: Date.now() });
  },
}));
