// The views talk to the same actions an agent would (src/worker.ts), plus the host's `schedule` capability for
// routines (workers cannot reach it until the contract lists it; see docs/CHANGE_REQUESTS.md).
import { mini } from "@mini/sdk";
import { BOT_PICTURE_ACTION, readBotPictures } from "@mini/types";
import { recipeNoteText } from "@mini/sdk/runs";
import {
  AGENT_APP,
  BOTS_LIST,
  type BotInfo,
  botsFromConversations,
  botsFromList,
  hostOn,
  hostSchedule as planHost,
  FIRE_ACTION,
  KEY,
  PAUSE_AFTER_FAILURES,
  type PausedNow,
  type RecipesActions,
  type Recipe,
  type Routine,
  type RunOutput,
  type RunRecord,
  type SideEffect,
  deviceTzOffset,
  defaultCatchUp,
  nameApps,
  type ListPart,
} from "../core";
import { isLookedFor } from "../appLooks";

import type { Answer } from "../asking";
import { tellWaiting } from "../waitingRuns";
import { isCalendarKind } from "../calendar";
import { onceMissedWords, onceOver } from "../once";
import { ended } from "../skip";
import { chainProblem, mayOf } from "../chain";
import { FINISHED, RECORD, knownEvent } from "../events";
import { nameMade } from "../made";
import { type DeletedItem, deletedItems, deletedReason } from "../recentlyDeleted";
import { KEPT_RECIPE, type KeptRoutine } from "../undo";
import { type EarlierVersion, earlierVersions } from "../versions";
import { UNDOING } from "../undoLock";

const recipes = mini.typed<RecipesActions>();
export const NOTES_APP = "dev.mini.notes";

export interface ActionInfo { id: string; appId: string; appName?: string; title: string; description?: string; sideEffect: SideEffect; handler?: string; /** Its JSON schema. */ input?: unknown; /** The schema of what it gives back. */ output?: unknown }

/** Host view of a schedule (schedule/list). */
export interface HostSchedule { id: string; nextAt: number | null; lastAt?: number | null; lastStatus?: string | null; lastError?: string | null; runs: number; describe: string; enabled: boolean; consecutiveFailures?: number; pausedReason?: string | null }

export type RoutineRow = Routine & { history: RunRecord[]; host?: HostSchedule; /** It is on, and waits while all routines are paused (../pauseAll.ts). */ held?: { until?: number } };

/** A routine deleted from its row, held for the toast's Undo. */
export interface DeletedRoutine { routine: Routine; history: RunRecord[] }

const savingRoutines = new Set<string>();

/** The values kept under `prefix`. */
const keptUnder = async (prefix: string): Promise<unknown[]> => {
  if (mini.kv.getPrefix) return (await mini.kv.getPrefix(prefix)).map((e) => e.value);
  return Promise.all((await mini.kv.list(prefix)).map((k) => mini.kv.get(k)));
};

/**
 * Keep a routine that is about to be deleted by hand as the worker keeps one deleted by the agent (../undo.ts), so it can be
 * put back later too. Best effort: when it can't be kept, the delete the person asked for still goes ahead.
 */
const keepRoutine = async (id: string): Promise<void> => {
  try {
    const [routine, history, definition] = await Promise.all([mini.kv.get<Routine>(KEY.routine + id), mini.kv.get<RunRecord[]>(KEY.history + id), mini.kv.get<string>(KEY.noteDef + id)]);
    if (!routine) return;
    await mini.kv.set(KEY.kept + id, { routine, history: history ?? [], keptAt: Date.now(), deletedBy: "you", ...(typeof definition === "string" ? { definition } : {}) } satisfies KeptRoutine<Routine, RunRecord>);
  } catch { /* not kept */ }
};

export const api = {
  list: () => recipes.call("recipes.list.v1", {}).then((r) => r.recipes),
  /**
   * Delete one of your recipes. The routines that run it are paused first, each with the reason, so they stay (with their
   * history) and say why they stopped instead of failing at their next run. Returns how many were paused.
   */
  deleteRecipe: async (recipe: Recipe, routines: RoutineRow[]): Promise<number> => {
    const live = routines.filter((r) => r.recipeId === recipe.id && r.enabled);
    const why = deletedReason(recipe.title);
    for (const r of live) await api.saveRoutine({ ...r, enabled: false, pausedReason: why, updatedAt: Date.now() });
    const res = await mini.call<{ deleted: boolean }>("recipes.delete.v1", { id: recipe.id });
    if (!res.deleted) throw new Error("That recipe was already gone.");
    return live.length;
  },
  /** For whom the routines that Recipes still keeps after a delete covered, and when each was deleted. */
  keptCovers: async (): Promise<{ cover?: Routine["cover"]; keptAt: number }[]> => (await keptUnder(KEY.kept)).flatMap((v) => {
    const k = v as Partial<KeptRoutine<Routine>> | null;
    return k?.routine?.cover && typeof k.keptAt === "number" ? [{ cover: k.routine.cover, keptAt: k.keptAt }] : [];
  }),
  /** "Recently deleted": what can still be put back, latest first (../recentlyDeleted.ts). `now`: what is there, when the caller has just read it. */
  deleted: async (now: { recipes?: readonly Recipe[]; routines?: readonly RoutineRow[] } = {}): Promise<DeletedItem[]> => {
    const [keptRecipes, keptRoutines, list, rows] = await Promise.all([keptUnder(KEPT_RECIPE), keptUnder(KEY.kept), now.recipes ?? api.list(), now.routines ?? api.routines()]);
    return deletedItems(keptRecipes, keptRoutines, { recipes: new Set(list.map((r) => r.id)), routines: new Set(rows.map((r) => r.id)) }, Date.now());
  },
  /** The earlier versions of a recipe to go back to, latest first (../versions.ts). */
  versions: async (recipe: Recipe): Promise<EarlierVersion[]> => earlierVersions(recipe, await keptUnder(`${KEPT_RECIPE}${recipe.id}:`), Date.now()),
  /**
   * Put one back as it was. A recipe's routines that were paused because it was deleted run again; one that can't be turned
   * on stays paused in the list, where its switch is. Returns how many run again.
   */
  putBack: async (d: DeletedItem): Promise<number> => {
    if (d.kind === "routine") { await mini.call("recipes.routine.restore.v1", { id: d.id, keptAt: d.keptAt }); return 0; }
    await mini.call("recipes.restore.v1", { id: d.id, keptAt: d.keptAt });
    let resumed = 0;
    const why = deletedReason(d.title);
    for (const r of await api.routines().catch(() => [])) {
      if (r.recipeId !== d.id || r.enabled || r.pausedReason !== why) continue;
      if (await api.saveRoutine({ ...r, enabled: true, updatedAt: Date.now() }).then(() => true, () => false)) resumed++;
    }
    return resumed;
  },
  save: (recipe: Recipe) => recipes.call("recipes.save.v1", { recipe }).then((r) => r.recipe),
  /** Keep a ready-made recipe as the person's own, and answer how to take it back, leaving nothing: they never made it. */
  keepNew: async (recipe: Recipe): Promise<() => Promise<unknown>> => {
    const r = await api.save(recipe);
    return () => mini.kv.delete(KEY.recipe + r.id);
  },
  /** Save over one of your recipes. `back` puts the version it replaced there again; Mini keeps that one for a while. */
  replace: async (recipe: Recipe): Promise<{ recipe: Recipe; back?: () => Promise<unknown> }> => {
    const { recipe: saved, undo } = await recipes.call("recipes.save.v1", { recipe });
    return { recipe: saved, ...(undo ? { back: () => mini.call(undo.action, undo.input) } : {}) };
  },
  remove: (id: string) => recipes.call("recipes.delete.v1", { id }),
  /** `confirmed`: the steps that ask first which the person said yes to for this run. `list`: the list it is one of (../listRuns.ts). `next`: the run it goes on from (../eachRest.ts). */
  run: (id: string, inputs: Record<string, string>, headless = false, confirmed: number[] = [], /** The inputs that hold what teammates answered. */ fromTeam: string[] = [], list?: ListPart & { again?: true }, next?: string): Promise<RunOutput> =>
    recipes.call("recipes.run.v1", { id, inputs, headless, tzOffsetMinutes: deviceTzOffset(), ...(confirmed.length ? { confirmed } : {}), ...(fromTeam.length ? { fromTeam } : {}), ...(list ? { list } : {}), ...(next ? { next } : {}) }),
  /** The kept runs of a recipe's last list (../listRuns.ts), as storage has them now: `kv.get` may answer from a moment ago, before an undo. */
  listRuns: async (id: string): Promise<unknown> => mini.kv.getPrefix
    ? (await mini.kv.getPrefix<unknown>(KEY.listRuns + id, 20)).find((e) => e.key === KEY.listRuns + id)?.value : mini.kv.get<unknown>(KEY.listRuns + id),
  /** Every recipe, to look one up by its id. */
  allRecipes: async (): Promise<Recipe[]> => (await recipes.call("recipes.list.v1", {})).recipes,
  /** What is left of a recipe's last list (../listRest.ts), read afresh as above. */
  listRest: async (id: string): Promise<unknown> => { const key = KEY.listRest + id; return mini.kv.getPrefix ? (await mini.kv.getPrefix<unknown>(key, 20)).find((e) => e.key === key)?.value : mini.kv.get<unknown>(key); },
  /** What is kept of an undo of this run that is going, or was cut off (../undoLock.ts), read afresh as above. */
  undoLock: async (runId: string): Promise<unknown> => { const key = UNDOING + runId; return mini.kv.getPrefix ? (await mini.kv.getPrefix<unknown>(key, 2)).find((e) => e.key === key)?.value : mini.kv.get<unknown>(key); },
  /** The person's answer to a run that stopped to ask, or their Stop (../waitingRuns.ts). The run as it went on. */
  answer: (run: RunRecord, answer: Answer | "stop"): Promise<RunOutput> =>
    recipes.call("recipes.run.answer.v1", { runId: run.id, step: run.waiting?.step ?? -1, ...(answer === "stop" ? { stop: true } : answer) }),
  /** Go on with a run that did not finish, from the step it stopped at (../retryRun.ts). */
  retry: (runId: string, given: { inputs?: Record<string, string>; confirmed?: number[]; sure?: boolean } = {}): Promise<RunOutput> =>
    recipes.call("recipes.run.retry.v1", { runId, ...(given.inputs && Object.keys(given.inputs).length ? { inputs: given.inputs } : {}), ...(given.confirmed?.length ? { confirmed: given.confirmed } : {}), ...(given.sure ? { sure: true } : {}) }),
  /** A kept run, from its routine's history or the ones run by hand. */
  keptRun: async ({ runId, routineId }: { runId: string; routineId?: string }): Promise<RunRecord | null> => {
    const list = await mini.kv.get<RunRecord[]>(routineId ? KEY.history + routineId : KEY.recent);
    return (Array.isArray(list) ? list : []).find((r) => r?.id === runId) ?? null;
  },
  /** A run stopped to ask after its sheet was closed: say so, with the way back to it. */
  tellWaiting: (run: RunRecord, name = "A recipe") => { void tellWaiting(mini, "toast", run, name); },
  /** Stop a run that is going, from its entry in the island: the step under way still ends. */
  stopRun: (runId: string) => recipes.call("recipes.run.stop.v1", { runId }),
  /** "Undo this run" (../runUndo.ts), on the person's press. `confirmed`: the steps whose undo deletes something, said yes to. */
  undoRun: (run: RunRecord, steps: number[], confirmed: number[]) =>
    recipes.call("recipes.run.undo.v1", { runId: run.id, ...(run.routineId ? { routineId: run.routineId } : { recipeId: run.recipeId }), steps, confirmed }),
  /**
   * "Keep in Notes": a copy of the recipe as a recipe note (the form in @mini/sdk/runs), made by the person's press, then
   * opened in Notes. The recipe here stays as it is; the note runs through Recipes from then on, on its own.
   */
  keepInNotes: async (recipe: Recipe): Promise<string> => {
    const r = await mini.call<{ id: string }>("notes.create.v1", { text: recipeNoteText(recipe), kind: "recipe" });
    mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId: r.id } });
    return r.id;
  },
  /** Run a routine here and now, as you (a failure is recorded but does not count towards auto-pause). */
  fire: (routineId: string) => recipes.call(FIRE_ACTION as "recipes.routine.fire.v1", { routineId, manual: true }),

  /** Run now through the host's scheduler, so it cannot overlap a run already going; older hosts run it in the worker. */
  runNow: (id: string) => recipes.call("recipes.routine.run.v1", { id, wait: true }) as Promise<{ started: boolean; skipped?: boolean; reason?: string; record?: RunRecord }>,

  /** "Run again" on what a run that did not finish was for (../whenAgain.ts), on the person's press. */
  runAgain: (id: string, runId: string) => mini.call<{ record: RunRecord }>("recipes.routine.again.v1", { id, runId }).then((r) => r.record),

  /** The current visible action list and each action’s side effect (not an app installation check). */
  actions: async ({ verified = false, onCatalogueChecked }: { verified?: boolean; onCatalogueChecked?: (checked: boolean) => void } = {}): Promise<ActionInfo[]> => {
    const r = await mini.cap<{ actions?: ActionInfo[] }>("actions.invoke", "list", {});
    if (verified && (!Array.isArray(r?.actions) || !r.actions.every((a) =>
      typeof a?.id === "string" && a.id.length > 0 && ["none", "local", "external", "destructive"].includes(a.sideEffect)))) {
      throw new Error("Recipe action list was not verified.");
    }
    // UI labels can distinguish an explicit list from a reply normalized to an empty list; callers still get the same data.
    onCatalogueChecked?.(Array.isArray(r?.actions) && r.actions.every((a) =>
      typeof a?.appId === "string" && a.appId.length > 0 && typeof a.id === "string" && a.id.length > 0));
    nameApps(r?.actions ?? []);
    return nameMade(r?.actions ?? []);
  },

  routines: async (): Promise<RoutineRow[]> => {
    const { routines } = await recipes.call("recipes.routines.list.v1", {});
    return routines as RoutineRow[];
  },

  /** Pause every routine at once, or turn them back on (../pauseAll.ts). No routine is changed by either. */
  pauseAll: (until?: number) => mini.call<{ paused: PausedNow; on: number }>("recipes.routines.pause.v1", until === undefined ? {} : { until }),
  turnAllOn: () => mini.call<{ on: number }>("recipes.routines.resume.v1", {}),

  /**
   * (Re)schedule the routine with the host, then keep it in kv. The host fires recipes.routine.fire.v1. Scheduling goes
   * first, so a schedule the host refuses (or a Mini that cannot run routines) leaves no routine behind; if keeping it
   * fails, the host's schedule goes back to what it was. One that waits for something is the worker's to register
   * (`registerWhen`), and leaves as little behind.
   */
  saveRoutine: async (row: Routine): Promise<HostSchedule | undefined> => {
    const id = row.id;
    if (savingRoutines.has(id)) throw new Error("This routine is already being saved. Wait for it to finish, then try again.");
    savingRoutines.add(id);
    try {
      // Rows carry their history and host entry for display; only the routine itself is stored.
      const { history: _h, host: _s, held: _p, ...r } = row as Routine & { history?: unknown; host?: unknown; held?: unknown };
      if (r.enabled) { delete r.pausedReason; delete r.ranOnce; }
      if (r.enabled && ended(r, Date.now())) { delete r.endsAt; delete r.cover; }
      // A deleted one-time routine put back after its day has nothing to run for: it comes back off, and says so.
      if (r.enabled && onceOver(r, Date.now())) { r.enabled = false; r.pausedReason = onceMissedWords(r, Date.now()); }
      // Checked against what is there now, whatever the sheet knew: another window may have made the other half of a circle.
      if (r.enabled && (r.triggerOnEvent === FINISHED || r.triggerOnEvent === RECORD || knownEvent(r.triggerOnEvent)?.causes)) {
        const circle = chainProblem(r, await api.routines(), mayOf(await api.list()));
        if (circle) throw new Error(circle);
      }
      const before = await mini.kv.get<Routine>(KEY.routine + r.id).catch(() => {
        throw new Error("Could not check the saved routine. No schedule was changed.");
      });
      if (r.when) { await registerWhen(r, before ?? undefined); return undefined; }
      const res = await mini.cap<{ schedule: HostSchedule }>("schedule", "set", hostSchedule(r));
      if (typeof res.schedule?.nextAt === "number") r.nextSlot = res.schedule.nextAt;
      else delete r.nextSlot;
      try {
        await mini.kv.set(KEY.routine + r.id, r);
      } catch (e) {
        await (before ? mini.cap("schedule", "set", hostSchedule(before)) : mini.cap("schedule", "remove", { id: r.id })).catch(() => {});
        throw e;
      }
      // It has a time now, or waits for something else: what it waited for is let go. And one that Recipes looks for is looked for.
      if (before?.when || isLookedFor(r) || isLookedFor(before)) await arm(r.id).catch(() => {});
      return res.schedule;
    } finally { savingRoutines.delete(id); }
  },

  /**
   * Skip the scheduled runs due before `until`, or, with none, stop skipping (../skip.ts). Only the routine's own record
   * changes: scheduling it again with the host would start an interval's rhythm over.
   */
  skipRuns: async (id: string, until?: number): Promise<void> => {
    if (savingRoutines.has(id)) throw new Error("This routine is already being saved. Wait for it to finish, then try again.");
    savingRoutines.add(id);
    try {
      const stored = await mini.kv.get<Routine>(KEY.routine + id);
      if (!stored) throw new Error("This routine is no longer here.");
      if (!stored.enabled) throw new Error("This routine is paused, so it has no runs to skip.");
      const { skipUntil: _was, ...r } = stored;
      await mini.kv.set(KEY.routine + id, { ...r, ...(until !== undefined ? { skipUntil: until } : {}), updatedAt: Date.now() });
    } finally { savingRoutines.delete(id); }
  },

  /**
   * The Bots that can be triggered: `agent.bots.list.v1`, or, for an Agent that does not have it yet, the chats that are
   * Bots. Throws when the Agent cannot be reached at all ("Agent not available").
   */
  bots: async (): Promise<BotInfo[]> => {
    // Ask only when the Agent is installed: calling an action nobody provides is a failed request, and logs as one.
    const installed = await api.actions().catch(() => null);
    if (installed && !installed.some((a) => a.appId === AGENT_APP)) throw new Error("Agent not available");
    try {
      return botsFromList(await mini.call(BOTS_LIST, { limit: 200 }));
    } catch {
      return botsFromConversations(await mini.call("agent.conversations.list.v1", { limit: 200 }));
    }
  },

  /** The names of the Agent's chats and bots, by id. Empty without the Agent. */
  chatNames: async (): Promise<Record<string, string>> => {
    if (!(await api.actions()).some((a) => a.id === "agent.conversations.list.v1")) return {};
    const list = (await mini.call("agent.conversations.list.v1", { limit: 200 })) as { conversations?: { id: string; title: string }[] };
    return Object.fromEntries((list?.conversations ?? []).map((c) => [c.id, c.title]));
  },

  /** The pictures of the listed bots that have one, by bot id. Never rejects: a bot whose picture cannot be read keeps its seed face. */
  botPictures: (bots: BotInfo[], have?: Record<string, string>): Promise<Record<string, string>> =>
    readBotPictures(bots, (id) => mini.call(BOT_PICTURE_ACTION, { botId: id }), have ? { have } : {}),

  /**
   * Delete a routine from its row (flow AGT-64) and keep what Undo needs: the routine as stored and its whole history (the
   * list shows only the latest runs). Nothing is kept if the delete fails.
   */
  deleteRoutine: async (row: RoutineRow): Promise<DeletedRoutine> => {
    const { history: _h, host: _s, held: _p, ...shown } = row;
    const [stored, history] = await Promise.all([
      mini.kv.get<Routine>(KEY.routine + row.id),
      mini.kv.get<RunRecord[]>(KEY.history + row.id),
    ]).catch(() => {
      throw new Error("Mini could not read the routine and its history for Undo. Nothing was deleted. Try again.");
    });
    await api.removeRoutine(row.id);
    return { routine: stored ?? shown, history: history ?? row.history };
  },

  /** Undo a delete: schedule the routine again as it was (paused stays paused) and put its history back. */
  restoreRoutine: async (d: DeletedRoutine) => {
    await api.saveRoutine({ ...d.routine, updatedAt: Date.now() });
    if (d.history.length) await mini.kv.set(KEY.history + d.routine.id, d.history);
    await mini.kv.delete(KEY.kept + d.routine.id).catch(() => {});
  },

  removeRoutine: async (id: string) => {
    await keepRoutine(id);
    await mini.cap("schedule", "remove", { id });
    await mini.cap("schedule", "remove", { id: `${id}:retry` }).catch(() => {}); // a run held back by Focus
    await mini.kv.delete(KEY.deferral + id).catch(() => {});
    const was = await mini.kv.get<Routine>(KEY.routine + id).catch(() => null);
    await mini.kv.delete(KEY.routine + id);
    await mini.kv.delete(KEY.history + id);
    await mini.kv.delete(KEY.window + id).catch(() => {});
    if (was?.when || was?.triggerOnEvent) await arm(id).catch(() => {}); // it is gone, so this only tidies up (the worker does it later otherwise)
  },
};

/** Have the worker register a stored routine with the host, as it is stored (worker.ts `recipes.routine.arm.v1`). */
const arm = (id: string) => mini.call("recipes.routine.arm.v1", { id });

/**
 * Keep a routine that waits for something and register it: the worker knows what the host needs for each kind, and reads the
 * stored one, so it is kept first. If it can't be registered, the one before it goes back, with its schedule, or nothing stays.
 */
async function registerWhen(r: Routine, before: Routine | undefined): Promise<void> {
  delete r.nextSlot;
  await mini.kv.set(KEY.routine + r.id, r);
  try {
    await arm(r.id);
  } catch (e) {
    if (!before) {
      await mini.kv.delete(KEY.routine + r.id).catch(() => {});
      await arm(r.id).catch(() => {});
    } else {
      await mini.kv.set(KEY.routine + r.id, before).catch(() => {});
      await (before.when ? arm(r.id) : mini.cap("schedule", "set", hostSchedule(before))).catch(() => {});
    }
    throw e;
  }
}

/** The host's `schedule/set` input for a routine (the same as the worker's `hostSet`). */
function hostSchedule(r: Routine) {
  const plan = planHost(r.schedule, r.tzOffsetMinutes, Date.now());
  return {
    id: r.id,
    ...plan.args,
    catchUp: r.catchUp ?? defaultCatchUp(r.schedule),
    ...(isCalendarKind(r.schedule.kind) ? { missed: (r.catchUp ?? defaultCatchUp(r.schedule)) ? "once" : "skip" } : {}),
    tzOffsetMinutes: plan.tzOffsetMinutes,
    action: FIRE_ACTION,
    input: { routineId: r.id },
    label: r.label,
    enabled: hostOn(r),
    pauseAfterFailures: PAUSE_AFTER_FAILURES,
  };
}

/** Open Mini's agent with the recipe's prompt (apps/agent/src/core/launch.ts reads these params). */
export function handOff(out: RunOutput) {
  if (!out.handoff) return;
  mini.ui.openView({ app: out.handoff.app, view: out.handoff.view, slot: "pane", params: out.handoff.params });
}

/** An app's page in Library, at its switch; one that is not installed is shown there to get. */
export function openLibrary(appId: string) {
  mini.ui.openView({ app: "core", view: "library", params: { appId, section: "data", show: appId } });
}

/** Say what went wrong in plain words. */
export function explain(e: unknown): string {
  const code = (e as { code?: string })?.code;
  const msg = (e as { message?: string })?.message ?? String(e);
  switch (code) {
    case "not_in_mini": return msg;
    case "capability_not_granted":
    case "capability_not_declared": return "Recipes is missing a permission it needs. Reinstall it and allow what it asks for.";
    case "request_denied": return "That was not allowed.";
    case "request_expired": return "Nobody answered the approval request in time.";
    case "network_error": return "Can't reach Mini right now. Is it still running?";
    case "timeout": return "That took too long. Try again.";
    case "not_found": return /schedule/i.test(msg) ? "This version of Mini can't run routines." : msg;
    case "worker_error": return msg.replace(/^Error:\s*/, "");
    default: return msg;
  }
}
