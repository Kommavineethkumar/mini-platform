// Headless Recipes actions (the host's QuickJS runtime). The views, Mini's agent, external agents and the host's
// scheduler all go through these. Storage is `storage.kv` (per app × workspace); steps call other apps' actions
// through the dispatcher as this app, so the person's rules apply.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import {
  BUILTIN,
  KEY,
  MAX_HISTORY,
  type ActivityRow,
  type Recipe,
  type RecipesActions,
  type Routine,
  type RunOutput,
  type RunRecord,
  type SideEffect,
  type StepResult,
  allowed,
  composePrompt,
  dateVars,
  dayRange,
  digestActivity,
  handoffFor,
  mayRun,
  newId,
  nextRoutinesWidget,
  render,
  renderDeep,
  resolveInputs,
  summarizeRun,
  validateRecipe,
} from "./core";

const kv = {
  async get<T>(ctx: WorkerCtx, key: string): Promise<T | null> {
    const r = await ctx.cap<{ value?: T | null }>("storage.kv", "get", { key });
    return r?.value ?? null;
  },
  set: (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value }),
  del: (ctx: WorkerCtx, key: string) => ctx.cap("storage.kv", "delete", { key }),
  async keys(ctx: WorkerCtx, prefix: string): Promise<string[]> {
    const r = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix });
    return r?.keys ?? [];
  },
};

async function allRecipes(ctx: WorkerCtx): Promise<Recipe[]> {
  const hidden = (await kv.get<string[]>(ctx, KEY.hidden)) ?? [];
  const stored: Recipe[] = [];
  for (const k of await kv.keys(ctx, KEY.recipe)) {
    const r = await kv.get<Recipe>(ctx, k);
    if (r) stored.push(r);
  }
  const byId = new Map(stored.map((r) => [r.id, r]));
  const out: Recipe[] = BUILTIN.filter((b) => !hidden.includes(b.id)).map((b) => ({ ...b, ...(byId.get(b.id) ?? {}), builtin: true }));
  const mine = stored.filter((r) => !BUILTIN.some((b) => b.id === r.id)).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return [...out, ...mine];
}

async function listRoutines(ctx: WorkerCtx): Promise<(Routine & { history: RunRecord[] })[]> {
  const routines: (Routine & { history: RunRecord[] })[] = [];
  for (const k of await kv.keys(ctx, KEY.routine)) {
    const r = await kv.get<Routine>(ctx, k);
    if (r) routines.push({ ...r, history: ((await kv.get<RunRecord[]>(ctx, KEY.history + r.id)) ?? []).slice(0, 10) });
  }
  routines.sort((a, b) => a.createdAt - b.createdAt);
  return routines;
}

async function findRecipe(ctx: WorkerCtx, id: string): Promise<Recipe | undefined> {
  return (await allRecipes(ctx)).find((r) => r.id === id);
}

/** Side-effect classes of the actions installed here (to apply the recipe's mode before a step runs). */
async function sideEffects(ctx: WorkerCtx): Promise<Map<string, SideEffect>> {
  const r = await ctx.cap<{ actions?: { id: string; sideEffect: SideEffect }[] }>("actions.invoke", "list", {});
  return new Map((r?.actions ?? []).map((a) => [a.id, a.sideEffect]));
}

const errCode = (e: unknown) => (e as { code?: string })?.code ?? "";
const errText = (e: unknown) => ((e as { message?: string })?.message ?? String(e)).slice(0, 500);

async function activityDigest(input: { day?: string; tzOffsetMinutes?: number } | undefined, ctx: WorkerCtx) {
  const day = input?.day === "today" ? "today" : "yesterday";
  const tz = clampTz(input?.tzOffsetMinutes);
  const [from, to] = dayRange(day, Date.now(), tz);
  const r = await ctx.cap<{ items?: ActivityRow[] }>("activity.read", "list", { since: from, before: to, limit: 500 });
  return digestActivity(r?.items ?? [], from, to, tz);
}

const clampTz = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(-840, Math.min(840, Math.round(v))) : 0);

/** This app's own step actions run in-process (no round trip through the dispatcher). */
const OWN: Record<string, { side: SideEffect; run: (input: any, ctx: WorkerCtx) => Promise<unknown> }> = {
  "recipes.activity.v1": { side: "none", run: activityDigest },
};

interface ExecOpts { headless: boolean; tz: number; allow: string[]; via: RunRecord["via"]; routineId?: string }

async function execute(ctx: WorkerCtx, recipe: Recipe, values: Record<string, string>, o: ExecOpts): Promise<RunOutput> {
  const started = Date.now();
  const vars: Record<string, unknown> = { ...values, inputs: values, ...dateVars(started, o.tz), steps: [] as unknown[] };
  const done = vars.steps as { output?: unknown; error?: string }[];
  const steps: StepResult[] = [];
  let sides: Map<string, SideEffect> | null = null;
  for (const step of recipe.steps) {
    const t0 = Date.now();
    const base = { action: step.action, ...(step.label ? { label: step.label } : {}) };
    if (!allowed(recipe.actions, step.action) || (o.allow.length && !allowed(o.allow, step.action))) {
      steps.push({ ...base, status: "skipped", error: "Not allowed for this run.", ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    const own = OWN[step.action];
    if (!own && !sides) sides = await sideEffects(ctx);
    const side = own ? own.side : sides!.get(step.action);
    if (!own && !side) {
      steps.push({ ...base, status: "error", error: `No installed app provides ${step.action}.`, ms: 0 });
      break;
    }
    if (!mayRun(recipe.mode, side)) {
      steps.push({ ...base, status: "skipped", error: `${recipe.mode} mode does not allow ${side} actions.`, ms: 0 });
      done.push({ error: "skipped" });
      continue;
    }
    const input = renderDeep(step.input ?? {}, vars);
    try {
      const output = own ? await own.run(input, ctx) : await ctx.invoke(step.action, input);
      steps.push({ ...base, status: "ok", output, ms: Date.now() - t0 });
      done.push({ output });
    } catch (e) {
      const denied = ["request_denied", "denied_by_rule", "request_expired", "timeout"].includes(errCode(e));
      steps.push({ ...base, status: denied ? "denied" : "error", error: errText(e), ms: Date.now() - t0 });
      break; // later steps may depend on this one
    }
  }

  const failed = steps.some((s) => s.status === "error" || s.status === "denied");
  let status: RunRecord["status"] = failed ? (steps.some((s) => s.status === "ok") ? "partial" : "error") : "ok";
  const out: RunOutput = { id: newId("run"), recipeId: recipe.id, ...(o.routineId ? { routineId: o.routineId } : {}), at: started, durationMs: 0, via: o.via, status, summary: "", steps };

  if (recipe.prompt.trim() && !failed) {
    const notes = steps.filter((s) => s.status === "ok").map((s) => `- ${s.label ?? s.action}: ${typeof s.output === "string" ? s.output : JSON.stringify(s.output)}`.slice(0, 4000));
    const prompt = composePrompt(recipe, render(recipe.prompt, vars), notes);
    out.prompt = prompt;
    if (o.headless) {
      try {
        const r = (await ctx.invoke("agent.ask.v1", { prompt })) as unknown as { text?: string; status?: string };
        out.text = (r?.text ?? "").slice(0, 20_000);
        if (r?.status === "error") {
          out.error = out.text || "The agent stopped with an error.";
          out.status = steps.length ? "partial" : "error";
        }
      } catch (e) {
        out.error = errCode(e) === "not_found" ? "Mini's agent is not installed, so the agent part could not run." : `The agent could not run: ${errText(e)}`;
        out.status = steps.some((s) => s.status === "ok") ? "partial" : "error";
      }
    } else {
      out.status = "handoff";
      out.handoff = handoffFor(prompt, recipe, steps);
    }
  }
  status = out.status;
  out.durationMs = Date.now() - started;
  out.summary = out.error && status !== "ok" ? out.error : summarizeRun(status, steps, recipe);
  return out;
}

/** Keep a run record: last MAX_HISTORY per key. Step outputs are trimmed so kv stays small. */
async function remember(ctx: WorkerCtx, key: string, rec: RunRecord) {
  const { handoff: _h, ...plain } = rec as RunOutput;
  const slim: RunRecord = { ...plain, steps: rec.steps.map((s) => (s.output === undefined ? s : { ...s, output: trim(s.output) })) };
  const list = (await kv.get<RunRecord[]>(ctx, key)) ?? [];
  await kv.set(ctx, key, [slim, ...list].slice(0, MAX_HISTORY));
}
function trim(v: unknown): unknown {
  const s = JSON.stringify(v) ?? "";
  return s.length <= 2000 ? v : s.slice(0, 2000) + "…";
}

async function notify(ctx: WorkerCtx, how: Routine["notify"], rec: RunRecord, label: string) {
  if (how === "none") return;
  const ok = rec.status === "ok" || rec.status === "handoff";
  const text = ok ? `${label}: ${rec.summary}` : `${label} did not finish: ${rec.summary}`;
  try {
    await ctx.cap("notify", "toast", { text: text.slice(0, 300) });
    if (how === "island") await ctx.cap("notify", "island", { state: ok ? "done" : "needs", text: label.slice(0, 80) });
  } catch {
    // a missing notify grant must not fail the run
  }
}

export default defineWorker<RecipesActions>({
  async "recipes.list.v1"(input, ctx) {
    let list = await allRecipes(ctx);
    const cat = input?.category;
    if (cat === "mine") list = list.filter((r) => !r.builtin);
    else if (cat && cat !== "all") list = list.filter((r) => r.category === cat);
    const q = (input?.q ?? "").trim().toLowerCase();
    if (q) list = list.filter((r) => `${r.title} ${r.description}`.toLowerCase().includes(q));
    return { recipes: list };
  },

  async "recipes.save.v1"(input, ctx) {
    const raw = input?.recipe as unknown as Record<string, unknown>;
    const r = validateRecipe(raw);
    const isBuiltin = BUILTIN.some((b) => b.id === r.id);
    if (isBuiltin && raw?.builtin !== true) r.id = `${r.id}-copy`;
    if (isBuiltin && raw?.builtin === true) r.builtin = true;
    const now = Date.now();
    const prev = await kv.get<Recipe>(ctx, KEY.recipe + r.id);
    r.createdAt = prev?.createdAt ?? r.createdAt ?? now;
    r.updatedAt = now;
    await kv.set(ctx, KEY.recipe + r.id, r);
    if (isBuiltin) {
      const hidden = (await kv.get<string[]>(ctx, KEY.hidden)) ?? [];
      if (hidden.includes(r.id)) await kv.set(ctx, KEY.hidden, hidden.filter((h) => h !== r.id));
    }
    ctx.log("saved recipe", r.id);
    return { recipe: (await findRecipe(ctx, r.id)) ?? r };
  },

  async "recipes.delete.v1"(input, ctx) {
    const id = String(input?.id ?? "");
    if (!id) throw new Error('"id" is required');
    const existed = !!(await kv.get<Recipe>(ctx, KEY.recipe + id));
    if (existed) await kv.del(ctx, KEY.recipe + id);
    if (BUILTIN.some((b) => b.id === id)) {
      const hidden = (await kv.get<string[]>(ctx, KEY.hidden)) ?? [];
      if (!hidden.includes(id)) await kv.set(ctx, KEY.hidden, [...hidden, id]);
      return { deleted: true };
    }
    return { deleted: existed };
  },

  async "recipes.run.v1"(input, ctx) {
    const recipe = await findRecipe(ctx, String(input?.id ?? ""));
    if (!recipe) throw new Error(`There is no recipe "${input?.id}".`);
    const values = resolveInputs(recipe, input?.inputs ?? {});
    // An agent calling this gets the prompt back to follow itself (never a nested agent run).
    const agentic = ctx.actor.kind === "agent" || ctx.actor.kind === "external";
    const out = await execute(ctx, recipe, values, { headless: input?.headless === true && !agentic, tz: clampTz(input?.tzOffsetMinutes), allow: [], via: ctx.actor.kind === "agent" ? "agent" : "manual" });
    await remember(ctx, KEY.recent, out);
    return out;
  },

  async "recipes.routine.fire.v1"(input, ctx) {
    const id = String(input?.routineId ?? "");
    const routine = await kv.get<Routine>(ctx, KEY.routine + id);
    const skip = (summary: string): RunRecord => ({ id: newId("run"), recipeId: routine?.recipeId ?? "", routineId: id, at: Date.now(), durationMs: 0, via: "schedule", status: "skipped", summary, steps: [] });
    if (!routine) return skip("This routine no longer exists.");
    if (!routine.enabled) return skip("The routine is paused.");
    const recipe = await findRecipe(ctx, routine.recipeId);
    let rec: RunRecord;
    if (!recipe) {
      rec = { ...skip(`The recipe "${routine.recipeId}" was deleted.`), status: "error" };
    } else {
      try {
        const values = resolveInputs(recipe, routine.inputs);
        const { handoff: _h, ...r } = await execute(ctx, recipe, values, { headless: true, tz: routine.tzOffsetMinutes, allow: routine.allow ?? [], via: "schedule", routineId: id });
        rec = r;
      } catch (e) {
        rec = { ...skip(errText(e)), status: "error", error: errText(e) };
      }
    }
    await remember(ctx, KEY.history + id, rec);
    await notify(ctx, routine.notify, rec, routine.label);
    return rec;
  },

  async "recipes.routines.list.v1"(_input, ctx) {
    return { routines: await listRoutines(ctx) };
  },

  async "recipes.widget.next.v1"(input, ctx) {
    const routines = await listRoutines(ctx);
    const recipes = await allRecipes(ctx);
    return nextRoutinesWidget(routines, (id) => recipes.find((r) => r.id === id)?.title, input);
  },

  async "recipes.activity.v1"(input, ctx) {
    return activityDigest(input, ctx);
  },
});

