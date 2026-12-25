// Steps that work with the person's team (`platform.team.*`): whose runs do them by themselves, and which ones wait for the
// person's yes. Recipes' own worker beside Platform tools' real rule on who may use those actions.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { notForOtherApps } from "../../platform/src/teamCallers";
import { KEY, type Recipe, type Routine, type RunRecord, validateRecipe } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

interface Action { id: string; appId: string; title: string; sideEffect: string; handler: string }
const actionsOf = (app: string): Action[] => {
  const m = JSON.parse(readFileSync(new URL(`../../${app}/manifest.json`, import.meta.url), "utf8")) as { id: string; actions: Omit<Action, "appId">[] };
  return m.actions.map((a) => ({ ...a, appId: m.id }));
};
const ACTIONS = [...actionsOf("platform"), ...actionsOf("recipes"), ...actionsOf("notes"), ...actionsOf("agent")];

const SEND = "platform.team.message.send.v1", READ = "platform.team.messages.v1", RUN = "recipes.run.v1", FIRE = "recipes.routine.fire.v1";
const YOU = { kind: "user" }, HOST = { kind: "app", appId: "dev.mini.recipes" }, AGENT = { kind: "agent" }, OTHER = { kind: "app", appId: "com.example.x" }, FOCUS = { kind: "app", appId: "dev.mini.focus" };

const recipe = (id: string, more: Partial<Recipe> = {}): Recipe => ({
  id, title: "Tell Ana", description: "", icon: "wand", category: "team", inputs: [{ name: "words", label: "Words", type: "text", required: false, default: "Good morning" }], prompt: "", apps: [],
  actions: [SEND], mode: "full", steps: [{ action: SEND, input: { to: "ana@example.com", text: "{{words}}" } }], ...more,
});
/** A recipe whose step runs `id`, with words of its own. */
const nested = (id: string, words = "Something else"): Recipe => recipe("outer", { title: "Outer", inputs: [], actions: [RUN], steps: [{ action: RUN, input: { id, inputs: { words } } }] });

/** Recipes' worker on a made-up device: a step reaches Platform tools and Recipes itself as Recipes, as from the host. */
function world() {
  const team: { id: string; input: Record<string, unknown> }[] = [];
  const f = fakeCtx({
    cas: true, actor: HOST as never, actions: ACTIONS,
    invoke: async (id, input) => {
      if (id.startsWith("platform.team.")) {
        const did = notForOtherApps({ [id]: async (i: Record<string, unknown>) => { team.push({ id, input: i }); return id === READ ? { messages: [{ text: "Lunch at one" }] } : { sent: true }; } });
        return (did[id] as (i: unknown, c: unknown) => Promise<unknown>)(input, { actor: HOST });
      }
      if (id.startsWith("recipes.")) return call(id, input, HOST);
      if (id === "agent.ask.v1") return { text: "Done.", status: "done" };
      return { id: "n_1", created: true };
    },
  });
  const as = (actor: unknown, task?: string) => ({ ...f.ctx, actor, ...(task ? { task } : {}) }) as never;
  const call = async (id: string, input: unknown, actor: unknown, task?: string) => (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<unknown>>)[id]?.(input, as(actor, task));
  const run = (id: string, actor: unknown, more: Record<string, unknown> = {}) => call(RUN, { id, ...more }, actor) as Promise<RunRecord & { note?: string }>;
  const save = (r: Recipe, actor: unknown = HOST) => call("recipes.save.v1", { recipe: r }, actor);
  const said = () => team.filter((t) => t.id === SEND).map((t) => t.input.text);
  const keepRoutine = (recipeId: string, more: Partial<Routine> = {}): void => {
    f.store.set(`${KEY.routine}rt`, { id: "rt", recipeId, label: "Tell Ana", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "none", allow: [], enabled: true, createdBy: "you", cooldownSec: 0, createdAt: 1, updatedAt: 1, ...more } satisfies Routine);
    f.sched.set("rt", { id: "rt" });
  };
  /** The host's own firing of the routine, at its time or after it was asked to run it now. */
  const fire = (window?: number) => call(FIRE, { routineId: "rt", ...(window ? { scheduledFor: window } : {}) }, HOST) as Promise<RunRecord>;
  const answer = (runId: string, yes = true) => call("recipes.run.answer.v1", { runId, step: 0, yes }, HOST) as Promise<RunRecord>;
  return { ...f, team, as, call, run, save, said, keepRoutine, fire, answer, history: () => (f.store.get(`${KEY.history}rt`) ?? []) as RunRecord[] };
}
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e.code);

describe("saving a recipe with a team step", () => {
  it("is the person's, or an agent's through its own ask, and no other app's", async () => {
    for (const who of [YOU, HOST, AGENT]) { const w = world(); expect(await refusal(w.save(recipe("r"), who))).toBeNull(); }
    const w = world();
    expect(await refusal(w.save(recipe("r"), OTHER))).toBe("forbidden");
    expect(w.store.has(`${KEY.recipe}r`)).toBe(false);
  });
  it("another app does not save over one either", async () => {
    const w = world();
    await w.save(recipe("r"));
    expect(await refusal(w.save(recipe("r", { actions: ["notes.create.v1"], steps: [{ action: "notes.create.v1", input: { text: "x" } }] }), OTHER))).toBe("forbidden");
    expect((w.store.get(`${KEY.recipe}r`) as Recipe).steps[0]?.action).toBe(SEND);
  });
  it("a recipe another app saved says so until the person saves it, whatever the recipe itself says", async () => {
    const w = world(), kept = () => (w.store.get(`${KEY.recipe}outer`) as Recipe).savedBy;
    await w.save({ ...nested("r"), savedBy: undefined } as Recipe, OTHER);
    expect(kept()).toBe("app:com.example.x");
    await w.save(nested("r"), HOST);
    expect(kept()).toBeUndefined();
    expect(validateRecipe({ ...nested("r"), savedBy: "app:x" }).savedBy).toBeUndefined();
  });
});

describe("a run the person starts", () => {
  it("does its team steps by itself, and those of a recipe inside it", async () => {
    const w = world();
    await w.save(recipe("r")); await w.save(nested("r", "From outside"));
    for (const who of [YOU, HOST]) expect((await w.run("r", who)).status).toBe("ok");
    expect((await w.run("outer", HOST)).status).toBe("ok");
    expect(w.said()).toEqual(["Good morning", "Good morning", "From outside"]);
  });
  it("of the Dashboard's card runs the recipe as it is", async () => {
    const w = world(), DASH = { kind: "app", appId: "dev.mini.dashboard" };
    await w.save(recipe("r"));
    expect((await w.run("r", DASH)).status).toBe("ok");
    expect((await w.run("r", DASH, { inputs: { words: "Other words" } })).status).toBe("waiting");
    expect(w.said()).toEqual(["Good morning"]);
  });
  it("an agent's goes on as the agent's, so that the host asks about each step", async () => {
    const w = world();
    await w.save(recipe("r"));
    expect((await w.run("r", AGENT)).status).toBe("ok");
    expect(w.invoked.filter((i) => i.action === SEND)).toHaveLength(1);
  });
});

describe("a run another app starts", () => {
  it("waits at a team step for the person's yes, with what it would send in sight", async () => {
    const w = world();
    await w.save(recipe("r"));
    const out = await w.run("r", OTHER, { inputs: { words: "Hello from x" } });
    expect(out.status).toBe("waiting");
    expect(w.team).toEqual([]);
    expect(out.waiting).toMatchObject({ goAhead: true, given: { text: "Hello from x" } });
    expect((await w.answer(out.id)).status).toBe("ok");
    expect(w.said()).toEqual(["Hello from x"]);
  });
  it("a no leaves it out", async () => {
    const w = world();
    await w.save(recipe("r"));
    await w.answer((await w.run("r", OTHER)).id, false);
    expect(w.team).toEqual([]);
  });
  it("the same for a step that reads, and nothing is answered meanwhile", async () => {
    const w = world();
    await w.save(recipe("r", { mode: "read", actions: [READ], steps: [{ action: READ, input: {} }] }));
    const out = await w.run("r", OTHER);
    expect([out.status, w.team.length, JSON.stringify(out).includes("Lunch")]).toEqual(["waiting", 0, false]);
    expect((await w.run("r", HOST)).status).toBe("ok");
  });
  it("the same inside a recipe of its own, whoever's name the step says", async () => {
    const w = world();
    await w.save(recipe("r"));
    const outer = nested("r");
    (outer.steps[0]?.input as Record<string, unknown>).startedBy = "person";
    await w.save(outer, OTHER);
    for (const who of [OTHER, HOST]) await w.run("outer", who);
    expect(await refusal(w.run("r", OTHER, { startedBy: "person", alone: true }))).toBeNull();
    expect(w.team).toEqual([]);
  });
  it("and a step there does not change recipes or routines in the person's place", async () => {
    const w = world();
    await w.save(recipe("maker", { actions: ["recipes.save.v1"], inputs: [], steps: [{ action: "recipes.save.v1", input: { recipe: recipe("made") as never } }] }), OTHER);
    for (const who of [OTHER, HOST]) { const out = await w.run("maker", who); expect(out.steps[0]).toMatchObject({ status: "skipped" }); }
    expect(w.store.has(`${KEY.recipe}made`)).toBe(false);
  });
});

describe("a routine", () => {
  it("the person made runs its team steps at its time, on their press, and for what they chose to wait for", async () => {
    const w = world();
    await w.save(recipe("r"));
    w.keepRoutine("r");
    expect((await w.fire(Date.now())).status).toBe("ok");
    await w.call("recipes.routine.run.v1", { id: "rt" }, HOST);
    expect((await w.fire()).status).toBe("ok");
    w.keepRoutine("r", { schedule: { kind: "event" }, triggerOnEvent: "focus.session.ended" });
    expect(await w.call("recipes.trigger.event.v1", { event: "focus.session.ended", payload: {} }, FOCUS)).toMatchObject({ started: 1 });
    expect((await w.fire()).status).toBe("ok");
    expect(w.said()).toHaveLength(3);
  });
  it("another app or an agent made waits for the person's yes", async () => {
    for (const by of [OTHER, AGENT]) {
      const w = world();
      await w.save(recipe("r"));
      const { routine } = await w.call("recipes.routine.create.v1", { recipeId: "r", daily: "09:00", notify: "none" }, by) as { routine: Routine };
      const rec = await w.call(FIRE, { routineId: routine.id, scheduledFor: Date.now() }, HOST) as RunRecord;
      expect([rec.status, w.team.length]).toEqual(["waiting", 0]);
      expect((await w.answer(rec.id)).status).toBe("ok");
      expect(w.said()).toEqual(["Good morning"]);
    }
  });
  it("of the person's that another app starts, or whose event only that app knows, waits too", async () => {
    const w = world();
    await w.save(recipe("r"));
    w.keepRoutine("r");
    await w.call("recipes.routine.run.v1", { id: "rt" }, OTHER);
    expect((await w.fire()).status).toBe("waiting");
    const v = world();
    await v.save(recipe("r"));
    v.keepRoutine("r", { schedule: { kind: "event" }, triggerOnEvent: "x.something.v1" });
    await v.call("recipes.trigger.event.v1", { event: "x.something.v1", payload: {} }, OTHER);
    expect((await v.fire()).status).toBe("waiting");
    expect([...w.team, ...v.team]).toEqual([]);
  });
  it("that follows another recipe is the person's when the first run was", async () => {
    for (const [who, expected] of [[HOST, "ok"], [OTHER, undefined]] as const) {
      const w = world();
      await w.save(recipe("r"));
      await w.save(recipe("first", { inputs: [], actions: ["notes.create.v1"], steps: [{ action: "notes.create.v1", input: { text: "x" } }] }));
      w.keepRoutine("r", { schedule: { kind: "event" }, triggerOnEvent: "recipes.recipe.finished", after: { recipeId: "first", title: "First" } });
      const out = await w.run("first", who) as RunRecord & { started?: unknown[] };
      expect(!!out.started?.length).toBe(expected !== undefined);
      if (expected) { expect((await w.fire()).status).toBe(expected); expect(w.said()).toEqual(["Good morning"]); }
      expect(w.team).toHaveLength(expected ? 1 : 0);
    }
  });
  it("lists its runs to other apps without what a team step gave", async () => {
    const w = world();
    await w.save(recipe("r", { mode: "read", actions: [READ], steps: [{ action: READ, input: {} }] }));
    w.keepRoutine("r");
    await w.fire(Date.now());
    const list = async (who: unknown) => JSON.stringify(await w.call("recipes.routines.list.v1", {}, who));
    expect((await list(HOST)).includes("Lunch at one")).toBe(true);
    expect((await list(OTHER)).includes("Lunch at one")).toBe(false);
  });
});

describe("the Agent in a run that another app asked for", () => {
  const ASK = "agent.ask.v1";
  const asks = (id: string, more: Partial<Recipe> = {}) => recipe(id, { inputs: [], actions: [], steps: [], prompt: "What is new?", ...more });
  const said = (w: ReturnType<typeof world>) => w.invoked.filter((i) => i.action === ASK).map((i) => (i.input as { startedBy?: string }).startedBy);
  it("is told so, and in every other run it is not", async () => {
    const w = world();
    await w.save(asks("r"));
    for (const who of [HOST, FOCUS, OTHER]) await w.run("r", who, { headless: true });
    expect(said(w)).toEqual([undefined, undefined, "app"]);
  });
  it("the same in a routine it made or started, and in a recipe it saved", async () => {
    const w = world();
    await w.save(asks("r")); await w.save(asks("theirs"), OTHER);
    w.keepRoutine("r"); await w.fire(1);
    w.keepRoutine("r", { createdBy: "app:com.example.x" }); await w.fire(2);
    w.keepRoutine("r", { createdBy: "agent" }); await w.fire(3);
    w.keepRoutine("r"); await w.call("recipes.routine.run.v1", { id: "rt" }, OTHER); await w.fire();
    await w.run("theirs", HOST, { headless: true });
    expect(said(w)).toEqual([undefined, "app", undefined, "app", "app"]);
  });
  it("a step that gives it words waits for the person's yes there, and runs by itself in theirs", async () => {
    const step = asks("r", { prompt: "", actions: [ASK], steps: [{ action: ASK, input: { prompt: "What did the team say?" } }] });
    const w = world();
    await w.save(step); await w.save({ ...step, id: "theirs" }, OTHER);
    expect((await w.run("r", OTHER)).status).toBe("waiting");
    expect((await w.run("theirs", HOST)).status).toBe("waiting");
    expect(said(w)).toEqual([]);
    expect((await w.run("r", HOST)).status).toBe("ok");
    expect(said(w)).toHaveLength(1);
  });
  it("and in a recipe inside its own", async () => {
    const w = world();
    await w.save(asks("r", { prompt: "", actions: [ASK], steps: [{ action: ASK, input: { prompt: "x" } }] }));
    await w.save(nested("r"), OTHER);
    await w.run("outer", OTHER);
    expect(said(w)).toEqual([]);
  });
});
