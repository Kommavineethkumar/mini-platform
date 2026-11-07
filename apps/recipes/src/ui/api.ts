// The views talk to the same actions an agent would (src/worker.ts), plus the host's `schedule` capability for
// routines (workers cannot reach it until the contract lists it; see docs/CHANGE_REQUESTS.md).
import { mini } from "@mini/sdk";
import {
  FIRE_ACTION,
  KEY,
  type RecipesActions,
  type Recipe,
  type Routine,
  type RunOutput,
  type RunRecord,
  type SideEffect,
  deviceTzOffset,
  scheduleArgs,
} from "../core";

const recipes = mini.typed<RecipesActions>();

export interface ActionInfo { id: string; appId: string; appName?: string; title: string; description?: string; sideEffect: SideEffect; handler?: string }

/** Host view of a schedule (schedule/list). */
export interface HostSchedule { id: string; nextAt: number | null; lastAt?: number | null; lastStatus?: string | null; lastError?: string | null; runs: number; describe: string; enabled: boolean }

export type RoutineRow = Routine & { history: RunRecord[]; host?: HostSchedule };

export const api = {
  list: () => recipes.call("recipes.list.v1", {}).then((r) => r.recipes),
  save: (recipe: Recipe) => recipes.call("recipes.save.v1", { recipe }).then((r) => r.recipe),
  remove: (id: string) => recipes.call("recipes.delete.v1", { id }),
  run: (id: string, inputs: Record<string, string>, headless = false): Promise<RunOutput> =>
    recipes.call("recipes.run.v1", { id, inputs, headless, tzOffsetMinutes: deviceTzOffset() }),
  fire: (routineId: string) => recipes.call(FIRE_ACTION as "recipes.routine.fire.v1", { routineId }),

  /** Installed actions (all apps visible here), to know which apps are connected and each action's side effect. */
  actions: async (): Promise<ActionInfo[]> => {
    const r = await mini.cap<{ actions?: ActionInfo[] }>("actions.invoke", "list", {});
    return r?.actions ?? [];
  },

  routines: async (): Promise<RoutineRow[]> => {
    const [{ routines }, sched] = await Promise.all([recipes.call("recipes.routines.list.v1", {}), schedules().catch(() => null)]);
    const byId = new Map((sched ?? []).map((s) => [s.id, s]));
    return routines.map((r) => ({ ...r, host: byId.get(r.id) }));
  },

  /** Save the routine in kv, then (re)schedule it with the host. The host fires recipes.routine.fire.v1. */
  saveRoutine: async (r: Routine): Promise<HostSchedule> => {
    await mini.kv.set(KEY.routine + r.id, r);
    const res = await mini.cap<{ schedule: HostSchedule }>("schedule", "set", {
      id: r.id,
      ...scheduleArgs(r.schedule),
      tzOffsetMinutes: r.tzOffsetMinutes,
      action: FIRE_ACTION,
      input: { routineId: r.id },
      label: r.label,
      enabled: r.enabled,
    });
    return res.schedule;
  },

  removeRoutine: async (id: string) => {
    await mini.cap("schedule", "remove", { id });
    await mini.kv.delete(KEY.routine + id);
    await mini.kv.delete(KEY.history + id);
  },
};

async function schedules(): Promise<HostSchedule[]> {
  const r = await mini.cap<{ schedules?: HostSchedule[] }>("schedule", "list", {});
  return r?.schedules ?? [];
}

/** Open Mini's agent with the recipe's prompt (apps/agent/src/core/launch.ts reads these params). */
export function handOff(out: RunOutput) {
  if (!out.handoff) return;
  mini.ui.openView({ app: out.handoff.app, view: out.handoff.view, slot: "pane", params: out.handoff.params });
}

export function openLibrary(q: string) {
  mini.ui.openView({ app: "core", view: "library", params: { q } });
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
