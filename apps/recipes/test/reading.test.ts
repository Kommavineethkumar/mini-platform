// The ready-made recipes of src/ready/reading.ts, with the real Articles worker answering as the host would call it: what they
// write with the switch on, that nothing is written with it off or with nothing there, and every run that is not the person's own.
import { describe, expect, it } from "vitest";
import articles from "../../articles/src/worker";
import articlesManifest from "../../articles/manifest.json";
import { NOT_THEIRS, RECIPES_KEY, TURN_ON } from "../../articles/src/core/recipes";
import { NO_AGENTS, NOT_THIS_APP } from "../../articles/src/worker";
import { type RunOutput, type RunRecord, KEY, resolveInputs } from "../src/core";
import { groupOf, searchRecipes } from "../src/gallery";
import { practise } from "../src/practice";
import { isPrivateRead } from "../src/privateReads";
import { QUESTION } from "../src/question";
import { READING } from "../src/ready/reading";
import { fixStep } from "../src/whyFailed";
import { candidates } from "../src/setUpWeek";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const DAY = 86_400_000, READ = "articles.recipes.unread.v1", RECIPES = { kind: "app", appId: "dev.mini.recipes" };
const HERE = [
  ...articlesManifest.actions.map((a) => ({ ...a, appId: "dev.mini.articles" })),
  ...["notes.append.v1", "notes.create.v1"].map((id) => ({ id, appId: "dev.mini.notes", sideEffect: "local", title: id })),
  ...["recipes.run.v1", "recipes.routine.run.v1"].map((id) => ({ id, appId: "dev.mini.recipes", sideEffect: "local", title: id })), { id: "agent.ask.v1", appId: "dev.mini.agent", sideEffect: "local", title: "Ask" },
];
const PAGES = { "saved:p1": { id: "p1", url: "https://a.example/1", title: "Rivers", site: "River Notes", savedAt: Date.now() - 9 * DAY }, "saved:p2": { id: "p2", url: "https://a.example/2", title: "Bread", site: "Slow Bread", savedAt: Date.now() - DAY }, "marks:p1": { id: "p1", url: "https://a.example/1", title: "Rivers", site: "River Notes", changedAt: 1, items: [{ id: "h", color: "blue", text: "Water finds a way", place: 0, at: Date.now() - DAY }] } };

function world(o: { on?: boolean; kept?: Record<string, unknown>; actor?: object } = {}) {
  const kept = new Map<string, unknown>(Object.entries(o.kept ?? PAGES));
  const wrote: { title: string; text: string }[] = [], asked: string[] = [], prompts: string[] = [];
  // As `actions_invoke` in crates/mini-host/src/caps.rs: an agent keeps its name and its run on what a worker calls for it; anyone else is the calling app.
  const seenAs = (ctx: { actor: { kind: string; runId?: string } }) => (ctx.actor.kind === "agent" || ctx.actor.kind === "external" ? { actor: ctx.actor, ...(ctx.actor.runId ? { task: ctx.actor.runId } : {}) } : { actor: RECIPES });
  const c = fakeCtx({ actions: HERE as never });
  const ctxFor = (actor: object, more: object = {}) => {
    const ctx = Object.create(c.ctx) as typeof c.ctx;
    Object.assign(ctx, { actor, ...more });
    ctx.invoke = (async (action: string, input: Record<string, unknown>) => {
      if (action.startsWith("articles.")) {
        asked.push(action);
        const cap = async (_c: string, op: string, a: { prefix?: string }) => (op === "getPrefix" ? { entries: [...kept].filter(([k]) => k.startsWith(a.prefix ?? "")).map(([key, value]) => ({ key, value })) } : {});
        return (articles as unknown as Record<string, (i: unknown, x: unknown) => unknown>)[action]?.(input, { ...seenAs(ctx), settings: { [RECIPES_KEY]: o.on !== false }, context: {}, log() {}, cap });
      }
      if (action.startsWith("recipes.")) return (worker as unknown as Record<string, (i: unknown, x: unknown) => unknown>)[action]?.(input, ctxFor(seenAs(ctx).actor));
      if (action === "agent.ask.v1") { prompts.push(String(input.prompt)); return { text: "ok", status: "ok" }; }
      wrote.push(input as never); return { id: "n1", created: true };
    }) as never;
    return ctx;
  };
  const ctx = ctxFor(o.actor ?? { kind: "user" });
  const run = async (id: string, input: object = {}, as = ctx) => (await worker["recipes.run.v1"]({ id, ...input }, as)) as RunOutput;
  const routine = async (as = ctx, recipeId = "to-read-this-week") => (await worker["recipes.routine.create.v1"]({ recipeId, daily: "08:30" }, as)).routine.id;
  const fire = async (routineId: string, as = ctxFor(RECIPES), more: object = {}) => (await worker["recipes.routine.fire.v1"]({ routineId, manual: true, ...more }, as)) as RunRecord;
  return { ...c, ctx, ctxFor, wrote, asked, prompts, run, routine, fire };
}
const why = (r: RunRecord) => r.steps.map((s) => s.error).filter(Boolean).join(" ");

describe("with the switch on", () => {
  it("writes what there is to read in one note, oldest first", async () => {
    const w = world(), out = await w.run("to-read-this-week", { inputs: { pages: "3" } });
    expect(out.status, out.summary).toBe("ok");
    expect(w.wrote).toMatchObject([{ title: "What to read this week", replace: true, text: expect.stringMatching(/\n\n- \[Rivers\]\(https:\/\/a\.example\/1\), River Notes\n- \[Bread\]/) }]);
  });
  it("writes this week's highlights on top of “My highlights”", async () => {
    const w = world();
    expect((await w.run("highlights-this-week")).status).toBe("ok");
    expect(w.wrote).toMatchObject([{ title: "My highlights", at: "top", text: "### [Rivers](https://a.example/1), River Notes\n\n> Water finds a way" }]);
  });
  it.each(READING.map((r) => r.id))("%s: with nothing there, writes no note and says so", async (id) => {
    const w = world({ kept: {} }), out = await w.run(id);
    expect(out).toMatchObject({ status: "ok", summary: expect.stringMatching(/^Nothing to do: /) });
    expect(w.wrote).toEqual([]);
  });
  it("the person's own routine reads too, at its time and by Run now", async () => {
    const w = world(), id = await w.routine();
    expect((await w.fire(id)).status).toBe("ok");
    expect((await w.fire(id, w.ctxFor(RECIPES), { manual: false })).status).toBe("ok");
    expect(w.wrote).toHaveLength(2);
  });
  it("a run keeps how many were found, not which: agents and apps may list a routine's runs", async () => {
    const w = world(), rec = await w.fire(await w.routine());
    expect(rec.steps[0]).toMatchObject({ action: READ, status: "ok", output: { count: 2 } });
    expect(JSON.stringify([rec, [...w.store]])).not.toMatch(/Rivers|a\.example/);
  });
  it("nor in the text steps after it, nor to the agent part, unless the recipe says so", async () => {
    const w = world();
    const own = (id: string, prompt: string) => worker["recipes.save.v1"]({ recipe: { id, title: id, prompt, mode: "ask", inputs: [], apps: [], steps: [{ action: READ, input: {} }, { action: "recipes.text.list.v1", input: { items: "{{steps.0.output.pages}}", line: "{{item.title}}" } }], actions: [READ, "recipes.text.list.v1"] } } as never, w.ctx);
    await own("quiet", "Say hello."); await own("says", "Pick one of these: {{steps.1.output.text}}");
    const out = await w.run("quiet", { headless: true });
    expect(out.status, out.summary).toBe("ok");
    expect(JSON.stringify([out, w.prompts])).not.toContain("Rivers");
    await w.run("says", { headless: true });
    expect(w.prompts.at(-1)).toContain("Rivers");
  });
  it("goes on after a question with what it read, which the run that waits does not show", async () => {
    const w = world();
    await worker["recipes.save.v1"]({ recipe: { id: "asks", title: "Asks", prompt: "", mode: "ask", inputs: [], apps: [], steps: [{ action: READ, input: {} }, { action: QUESTION, input: { question: "Write them down?", kind: "yesno" } }, { action: "notes.append.v1", input: { title: "T", text: "{{steps.0.output.text}}" } }], actions: [READ, QUESTION, "notes.append.v1"] } } as never, w.ctx);
    const waits = await w.run("asks");
    expect(waits.status, waits.summary).toBe("waiting");
    expect(JSON.stringify(waits)).not.toContain("Rivers");
    await worker["recipes.run.answer.v1"]({ runId: waits.id, step: 1, yes: true } as never, w.ctx);
    expect(w.wrote[0]?.text).toContain("Rivers");
  });
});

describe("with the switch off", () => {
  it.each(READING.map((r) => r.id))("%s stops before it writes, and says what to turn on and where", async (id) => {
    const w = world({ on: false }), out = await w.run(id);
    expect(out).toMatchObject({ status: "error", summary: `Failed: ${TURN_ON}` });
    expect(w.wrote).toEqual([]);
  });
  it("a routine says so in its history, with the one press that puts it right", async () => {
    const w = world({ on: false }), id = await w.routine();
    await w.fire(id);
    const [last] = w.store.get(KEY.history + id) as RunRecord[];
    expect(last).toMatchObject({ status: "error", summary: `Failed: ${TURN_ON}` });
    expect(w.wrote).toEqual([]);
    expect(fixStep({ reason: why(last as RunRecord), action: READ })).toEqual({ kind: "switch", app: "dev.mini.articles", row: RECIPES_KEY, label: "Open Articles’ settings" });
    expect(fixStep({ reason: NOT_THEIRS, action: READ })).toBeNull();
    expect(articlesManifest.settings.some((s) => s.key === RECIPES_KEY)).toBe(true);
  });
});

describe("a run that is not the person's own reads nothing, with the switch on", () => {
  const AGENT = { kind: "agent", appId: "dev.mini.agent", runId: "r1" };
  const none = (w: ReturnType<typeof world>, r: RunRecord, words: string) => { expect(why(r)).toBe(words); expect(r.status).toBe("error"); expect(w.wrote).toEqual([]); };
  it("the Agent runs the recipe", async () => { const w = world(); none(w, await w.run("to-read-this-week", {}, w.ctxFor(AGENT, { task: "r1" })), NO_AGENTS); });
  it("the Agent runs the person's routine, or its own runs by itself", async () => {
    const w = world(), as = w.ctxFor(AGENT, { task: "r1" }), mine = await w.routine();
    none(w, await w.fire(mine, as), NO_AGENTS);
    none(w, await w.fire(await w.routine(as)), NOT_THEIRS);
    // "Run now" goes through the host, which calls Recipes as itself: who asked is what Recipes kept (`takeManualFlag`).
    await worker["recipes.routine.run.v1"]({ id: mine }, as);
    none(w, await w.fire(mine, w.ctxFor(RECIPES), { manual: false }), NOT_THEIRS);
  });
  it("another app runs it, or asks Articles itself", async () => {
    const w = world(), as = w.ctxFor({ kind: "app", appId: "dev.mini.builder" });
    none(w, await w.run("to-read-this-week", {}, as), NOT_THEIRS);
    none(w, await w.fire(await w.routine(), as), NOT_THEIRS);
    await expect((async () => (articles as unknown as Record<string, (i: unknown, x: unknown) => Promise<unknown>>)[READ]?.({ startedBy: "person" }, { actor: { kind: "app", appId: "dev.mini.builder" }, settings: { [RECIPES_KEY]: true } }))()).rejects.toThrow(NOT_THIS_APP);
  });
  it("a recipe that came from the team, also in the person's own routine", async () => {
    const w = world(), { id: _id, builtin: _b, ...shared } = READING[0] as (typeof READING)[number];
    await worker["recipes.save.v1"]({ recipe: { ...shared, id: "theirs", inputs: [], steps: shared.steps.map((s) => (s.action === READ ? { ...s, input: { limit: 5, startedBy: "person" } } : s)) } } as never, w.ctx);
    expect((await w.run("theirs")).status).toBe("ok"); // the person's own copy, before it is known to be the team's
    w.wrote.length = 0;
    w.store.set(`${KEY.team}theirs`, { key: "theirs~u2", scope: "team", digest: "d", copy: "c" });
    none(w, await w.run("theirs"), NOT_THEIRS);
    none(w, await w.fire(await w.routine(w.ctx, "theirs")), NOT_THEIRS);
  });
  it("a recipe in a note, whose words others may have written", async () => {
    const w = world();
    const out = await worker["recipes.note.run.v1"]({ noteId: "n_abc", text: `# Read\n\n## Steps\n1. Find them: \`${READ}\` {}\n2. Write: \`notes.create.v1\` {"text": "{{steps.0.output.text}}"}\n\n## Settings\nMode: ask\n` } as never, w.ctx);
    none(w, out as RunRecord, NOT_THEIRS);
  });
  it("another recipe's step runs it, whoever began that one", async () => {
    const w = world();
    await worker["recipes.save.v1"]({ recipe: { id: "outer", title: "Outer", prompt: "", mode: "ask", inputs: [], apps: [], steps: [{ action: "recipes.run.v1", input: { id: "to-read-this-week", alone: false } }], actions: ["recipes.run.v1"] } } as never, w.ctx);
    const out = await w.run("outer");
    expect(JSON.stringify(out)).toContain(NOT_THEIRS);
    expect(w.wrote).toEqual([]);
  });
});

describe("the recipes", () => {
  it.each(READING)("$id: in Reading and web, in plain words, and a preview reads as the person and writes nothing", async (r) => {
    expect(groupOf(r)).toBe("web");
    expect(r.steps.filter((s) => isPrivateRead(s.action))).toHaveLength(1);
    expect(`${r.title} ${r.description} ${r.steps.map((s) => s.label)}`).not.toMatch(/[!–—]|\bID\b|\bAI\b/);
    const calls: [string, unknown][] = [];
    const p = await practise(r, resolveInputs(r, {}), { now: Date.now(), tz: 0, signal: new AbortController().signal, explain: String, list: async () => HERE, call: async (a, input) => { calls.push([a, input]); return { count: 1, text: "- x" }; } });
    expect(calls).toEqual([[r.steps[0]?.action, expect.objectContaining({ startedBy: "person" })]]);
    expect(p.steps.map((s) => s.fate)).toEqual(["read", "held"]);
  });
  it("are found by what people call them, and stay out of Set up my week, which asks before anything is turned on", () => {
    expect(searchRecipes(READING, "reading list").length + searchRecipes(READING, "highlights").length).toBeGreaterThan(0);
    expect(candidates({ recipes: READING, actions: HERE }).map((c) => c.id)).toEqual([]);
  });
});
