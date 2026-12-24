// "Practice run" (Labs): only what the host lists as reading is ever called, with the very input a real run would give it.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { type Recipe, type RecipeStep, BUILTIN, resolveInputs } from "../src/core";
import { type ListedAction, type PracticeDeps, listedOf, practiceRight, practise, renderParts } from "../src/practice";
import { Mixed } from "../src/readable";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const LIST: ListedAction[] = [
  { id: "notes.list.v1", sideEffect: "none" }, { id: "notes.get.v1", sideEffect: "none" }, { id: "notes.create.v1", sideEffect: "local" },
  { id: "mail.send.v1", sideEffect: "external" }, { id: "files.delete.v1", sideEffect: "destructive" }, { id: "recipes.activity.v1", sideEffect: "none" },
  { id: "recipes.run.v1", sideEffect: "none" }, { id: "agent.bot.trigger.v1", sideEffect: "none" }, { id: "files.trash.open.v1", sideEffect: "none" },
  { id: "files.read.v1", sideEffect: "none" }, { id: "editor.write.v1", sideEffect: "local" }, { id: "schedule.events.list.v1", sideEffect: "none" },
].map((a) => ({ ...a, appId: `dev.mini.${a.id.split(".")[0]}` }));
/** An action as the host lists it, from Mini's own app of that name. */
const listed = (id: string, side: unknown = "none", app = `dev.mini.${id.split(".")[0]}`) => listedOf([{ id, appId: app, sideEffect: side }]).get(id) as NonNullable<ReturnType<ReturnType<typeof listedOf>["get"]>>;
const recipe = (steps: RecipeStep[], o: Partial<Recipe> = {}): Recipe => ({
  id: "r", title: "R", description: "", icon: "wand", category: "other", inputs: [], prompt: "", steps, apps: [], actions: [...new Set(steps.map((s) => s.action))], mode: "full", ...o,
});
function run(r: Recipe, o: { values?: Record<string, string>; list?: ListedAction[] | Promise<ListedAction[]>; call?: (a: string, i: unknown) => unknown; signal?: AbortSignal; onSteps?: PracticeDeps["onSteps"] } = {}) {
  const call = vi.fn(async (a: string, i: unknown) => (o.call ? await o.call(a, i) : { ok: true }));
  const out = practise(r, o.values ?? {}, { now: Date.UTC(2026, 11, 9, 9), tz: 0, list: async () => o.list ?? LIST, call, explain: (e) => (e as Error).message, signal: o.signal ?? new AbortController().signal, ...(o.onSteps ? { onSteps: o.onSteps } : {}) });
  return { out, call };
}

describe("what may run", () => {
  const right = (id: string, side: unknown = "none", app?: string) => practiceRight(id, listed(id, side, app));
  it("only an action the host lists as reading; unknown, missing or odd words count as changing", () => {
    expect(right("notes.list.v1")).toBe("read");
    for (const s of ["local", "external", "destructive", "NONE", null]) expect(right("notes.list.v1", s)).toBe("held");
    for (const a of ["agent.bot.trigger.v1", "agent.ask.v1", "agent.bot.test.v1", "recipes.run.v1", "recipes.routine.fire.v1", "recipes.routines.list.v1", "recipes.trigger.event.v1"]) expect(right(a), a).toBe("held");
    for (const a of ["files.trash.open.v1", "reader.goto.v1", "browser.scroll.v1"]) expect(right(a), a).toBe("screen");
    expect(right("recipes.activity.v1")).toBe("read");
    expect(right("focus.presets.list.v1")).toBe("read"); // only a whole word of the action counts, never the app's name
  });
  it("an app's own word that it only reads is not enough", () => {
    // Listed as reading, but each one changes something: a block that ran out ends, the first board is made, schedules move, health marks are kept, a page loads.
    for (const a of ["focus.session.digest.v1", "focus.digest.list.v1", "teamboard.tasks.list.v1", "checkin.draft.v1", "checkin.check.list.v1", "agent.health.printout.v1", "agent.run.get.v1", "browser.read.v1", "terminal.output.v1"]) expect(right(a), a).toBe("unchecked");
    for (const a of ["github.issues.list.v1", "mcp.files.open", "mcp.db.query"]) expect(right(a, "none", "com.example.app"), a).toBe("unchecked");
    expect(right("notes.list.v1", "none", "com.example.notes")).toBe("unchecked"); // another app under one of Mini's names
  });
  it("everything it may call is one of Mini's own actions, listed as reading and answered without opening a view", () => {
    const apps = new URL("../../", import.meta.url);
    let checked = 0;
    for (const dir of readdirSync(apps)) {
      let m: { id: string; actions?: { id: string; sideEffect: string; handler: string }[] };
      try { m = JSON.parse(readFileSync(new URL(`${dir}/manifest.json`, apps), "utf8")); } catch { continue; }
      for (const a of m.actions ?? []) {
        if (practiceRight(a.id, listed(a.id, "none", m.id)) !== "read") continue;
        checked++;
        expect([a.id, a.sideEffect, a.handler]).toEqual([a.id, "none", "worker"]);
      }
    }
    expect(checked).toBeGreaterThan(30);
  });
  it("an action listed twice takes the more serious word, and belongs to nobody when two apps claim it", () => {
    const m = listedOf([{ id: "a.b.v1", sideEffect: "none" }, { id: "a.b.v1", sideEffect: "external" }, { id: "a.b.v1", sideEffect: "none" }, { id: "c.d.v1" }, { id: "e.f.v1", sideEffect: "NONE" }, { id: "" }, null as never]);
    expect([...m].map(([id, l]) => [id, l.side])).toEqual([["a.b.v1", "external"], ["c.d.v1", "unknown"], ["e.f.v1", "unknown"]]);
    const two = listedOf([{ id: "notes.list.v1", appId: "dev.mini.notes", sideEffect: "none" }, { id: "notes.list.v1", appId: "com.example.x", sideEffect: "none" }]).get("notes.list.v1");
    expect(two && practiceRight("notes.list.v1", two)).toBe("unchecked");
  });
  it("a step whose app only says it reads is not run, shows what it would send, and what needs it waits too", async () => {
    const steps: RecipeStep[] = [{ action: "github.issues.list.v1", input: { repo: "a/b" } }, { action: "notes.search.v1", input: { query: "{{steps.0.output.title}}" } }];
    const { out, call } = run(recipe(steps), { list: [...LIST, { id: "github.issues.list.v1", appId: "com.example.github", sideEffect: "none" }, { id: "notes.search.v1", appId: "dev.mini.notes", sideEffect: "none" }] });
    const r = await out;
    expect(call).not.toHaveBeenCalled();
    expect(r.steps.map((s) => s.fate)).toEqual(["waits", "waits"]);
    expect(r.steps[0]).toMatchObject({ input: { repo: "a/b" }, why: "Its app says it only reads. Mini hasn't checked that, so it waits for a real run." });
    expect(r.line).toBe("2 steps wait for a real run, nothing was changed.");
  });
  it("reading a file leaves no trace in Files' Recent", async () => {
    const { out, call } = run(recipe([{ action: "files.read.v1", input: { path: "a.md", trackRecent: true } }]));
    await out;
    expect(call.mock.calls[0]?.[1]).toEqual({ path: "a.md", trackRecent: false });
  });
  it("calls none of the steps that change, start a Bot, run Recipes, ask first or move the screen, and shows what each would send", async () => {
    const steps: RecipeStep[] = [
      { action: "notes.create.v1", input: { text: "Hi {{who}}" } }, { action: "mail.send.v1", input: { to: "a@example.com" } }, { action: "files.delete.v1" },
      { action: "recipes.run.v1", input: { id: "x" } }, { action: "agent.bot.trigger.v1", input: { botId: "b", event: "e" } }, { action: "files.trash.open.v1" },
      { action: "notes.list.v1", ask: true }, { action: "odd.thing.v1" },
    ];
    const { out, call } = run(recipe(steps), { values: { who: "Ada" }, list: [...LIST, { id: "odd.thing.v1" }] });
    const r = await out;
    expect(call).not.toHaveBeenCalled();
    expect(r.steps.map((s) => s.fate)).toEqual(["held", "held", "held", "held", "held", "screen", "asks", "held"]);
    expect(r.steps[0]?.input).toEqual({ text: "Hi Ada" });
    expect(r.steps[4]?.why).toBe("It would start a Bot.");
    expect(r.steps[7]?.why).toContain("doesn't say");
    expect(r.line).toBe("6 steps would change something, 1 would ask you first, 1 waits for a real run, nothing was changed.");
  });
  it("a recipe's own words cannot make a step count as reading", async () => {
    const step = { action: "notes.create.v1", sideEffect: "none", label: "Read only", input: {} } as unknown as RecipeStep;
    const { out, call } = run(recipe([step], { mode: "ask" }));
    expect((await out).steps[0]?.fate).toBe("held");
    expect(call).not.toHaveBeenCalled();
  });
  it("a list that could not be read, or is empty, runs nothing", async () => {
    const step = [{ action: "notes.list.v1" }];
    const a = run(recipe(step), { list: Promise.reject(new Error("offline")) });
    await expect(a.out).rejects.toThrow("offline");
    const b = run(recipe(step), { list: [] });
    await expect(b.out).rejects.toThrow();
    expect(a.call).not.toHaveBeenCalled(); expect(b.call).not.toHaveBeenCalled();
  });
});

describe("the same as a real run", () => {
  it("gives a reading step the very input the worker gives it, and feeds its answer to the next steps", async () => {
    const steps: RecipeStep[] = [
      { action: "notes.list.v1", label: "List", input: { q: "{{who}}", limit: 5, tags: ["{{weekday}}", "{{nope}}"] } },
      { action: "notes.get.v1", input: { id: "{{steps.0.output.notes.0.id}}" } },
      { action: "notes.create.v1", input: { text: "{{steps.1.output.text}} for {{inputs.who}}" } },
    ];
    const r = recipe(steps, { inputs: [{ name: "who", label: "Who", type: "text" }], actions: ["notes.*"] });
    const answer = (a: string) => (a === "notes.list.v1" ? { notes: [{ id: "n7" }] } : { text: "Plan" });
    const { out, call } = run(r, { values: { who: "Ada" }, call: answer });
    const p = await out;

    const { ctx, store, invoked } = fakeCtx({ actions: LIST.map((a) => ({ ...a, appId: "x", sideEffect: String(a.sideEffect) })), invoke: answer });
    store.set("recipe:r", r);
    vi.setSystemTime(Date.UTC(2026, 11, 9, 9));
    await worker["recipes.run.v1"]({ id: "r", inputs: { who: "Ada" }, tzOffsetMinutes: 0 }, ctx);
    vi.useRealTimers();
    expect(call.mock.calls.map(([action, input]) => ({ action, input }))).toEqual(invoked.slice(0, 2));
    expect(p.steps[2]?.input).toEqual(invoked[2]?.input);
    expect(p.line).toBe("2 steps read, 1 would change something, nothing was changed.");
  });
  it("the list of actions, the mode and a missing app stop a step as they stop a run", async () => {
    const steps: RecipeStep[] = [{ action: "notes.get.v1" }, { action: "mail.send.v1" }, { action: "gone.away.v1" }, { action: "notes.list.v1" }];
    const { out, call } = run(recipe(steps, { mode: "ask", actions: ["mail.*", "gone.*", "notes.list.v1"], prompt: "Go" }));
    const r = await out;
    expect(r.steps.map((s) => s.fate)).toEqual(["skipped", "skipped", "missing", "after"]);
    expect(r.steps[0]?.why).toContain("list of allowed actions");
    expect(r.steps[1]?.why).toBe("A real run skips it: external steps need Full mode.");
    expect(r.agent?.reached).toBe(false);
    expect(call).not.toHaveBeenCalled();
    const read = await run(recipe([{ action: "notes.create.v1" }], { mode: "read" })).out;
    expect(read.steps[0]?.fate).toBe("skipped");
  });
  it("a skipped step's result reads as empty, as in a run; a step that was only left alone is named", async () => {
    const steps: RecipeStep[] = [{ action: "mail.send.v1" }, { action: "notes.create.v1", input: { text: "[{{steps.0.output.id}}]" } }, { action: "notes.create.v1", input: { text: "[{{steps.1.output.id}}]", n: 1 } }];
    const r = await run(recipe(steps, { mode: "ask" })).out;
    expect(r.steps[1]?.input).toEqual({ text: "[]" });
    expect(r.steps[2]?.input).toEqual({ text: new Mixed([{ text: "[" }, { from: 2 }, { text: "]" }]), n: 1 });
  });
  it("a reading step that needs one that did not run waits, and so does what needs it", async () => {
    const steps: RecipeStep[] = [{ action: "notes.create.v1" }, { action: "notes.get.v1", input: { id: "{{steps.0.output.id}}" } }, { action: "notes.get.v1", input: { id: "{{steps.1.output.next}}" } }, { action: "schedule.events.list.v1" }];
    const { out, call } = run(recipe(steps));
    const r = await out;
    expect(r.steps.map((s) => s.fate)).toEqual(["held", "waits", "waits", "read"]);
    expect(r.steps[1]?.why).toContain("step 1");
    expect(r.steps[2]?.why).toContain("step 2");
    // What it found is how things are before the change.
    expect(r.steps[3]?.why).toBe("It was read as things are now, before step 1 has run.");
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("a read after a change in the same place waits: it would find something else in a real run", async () => {
    const steps: RecipeStep[] = [{ action: "notes.create.v1" }, { action: "notes.list.v1" }, { action: "editor.write.v1" }, { action: "files.read.v1", input: { path: "a.md" } }];
    const { out, call } = run(recipe(steps));
    const r = await out;
    expect(call).not.toHaveBeenCalled();
    expect(r.steps.map((s) => s.fate)).toEqual(["held", "waits", "held", "waits"]);
    expect(r.steps[1]?.why).toBe("It only reads, but step 1 may change what it finds, so it waits for a real run.");
    expect(r.steps[3]?.why).toContain("step 3");
    // A step that asks first but only reads changes nothing, so the next one is still read.
    const asked = run(recipe([{ action: "notes.get.v1", ask: true }, { action: "notes.list.v1" }]));
    expect((await asked.out).steps.map((s) => [s.fate, s.before])).toEqual([["asks", undefined], ["read", undefined]]);
  });
  it("a read that fails ends it, saying why", async () => {
    const { out, call } = run(recipe([{ action: "notes.list.v1" }, { action: "notes.get.v1" }], { prompt: "x" }), { call: () => { throw new Error("Notes is locked."); } });
    const r = await out;
    expect(r.steps.map((s) => s.fate)).toEqual(["failed", "after"]);
    expect(r.steps[0]?.why).toContain("Notes is locked.");
    expect(call).toHaveBeenCalledTimes(1);
    expect(r.line).toBe("1 step could not be read, 1 would not be reached, nothing was changed.");
  });
});

describe("the agent part", () => {
  it("is filled in with what was read and named where a step did not run, and is never sent", async () => {
    const steps: RecipeStep[] = [{ action: "notes.list.v1", label: "List" }, { action: "notes.create.v1", label: "Make" }];
    const { out, call } = run(recipe(steps, { prompt: "On {{today}}: {{steps.0.output.n}} notes, new one {{steps.1.output.id}}." }), { call: () => ({ n: 3 }) });
    const a = (await out).agent;
    expect(a?.reached).toBe(true);
    expect(a?.later).toEqual([2]);
    expect(a?.parts[0]).toEqual({ text: "On 2026-12-09: 3 notes, new one " });
    expect(a?.parts[1]).toEqual({ from: 2 });
    const tail = a?.parts[2];
    expect(tail && "text" in tail && tail.text).toContain('- List: {"n":3}');
    expect(call.mock.calls.map(([x]) => x)).toEqual(["notes.list.v1"]);
  });
  it("a recipe that is only a prompt", async () => {
    const b = BUILTIN.find((x) => x.id === "review-file");
    if (!b) throw new Error("missing");
    const { out, call } = run(b, { values: resolveInputs(b, { path: "a.ts" }) });
    expect((await out).line).toBe("The agent part was not sent, nothing was changed.");
    expect(call).not.toHaveBeenCalled();
  });
});

describe("Stop", () => {
  it("ends at once while a step is still waiting, and calls nothing after", async () => {
    const c = new AbortController();
    let last: string[] = [];
    const { out, call } = run(recipe([{ action: "notes.list.v1" }, { action: "notes.get.v1" }]), { signal: c.signal, call: () => new Promise(() => {}), onSteps: (s) => { last = s.map((x) => x.fate); } });
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(last).toEqual(["reading", "todo"]);
    c.abort();
    const r = await out;
    expect(r.stopped).toBe(true);
    expect(r.steps.map((s) => s.fate)).toEqual(["stopped", "stopped"]);
    expect(r.line).toBe("Practice stopped: nothing was changed.");
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("before the list came back, nothing is called", async () => {
    const c = new AbortController(); c.abort();
    const { out, call } = run(recipe([{ action: "notes.list.v1" }]), { signal: c.signal });
    expect((await out).stopped).toBe(true);
    expect(call).not.toHaveBeenCalled();
  });
});

describe("templates", () => {
  it("names each missing piece, whole list included, and leaves text around it", () => {
    const vars = { a: "x", steps: [{}, { output: 2 }] };
    expect(renderParts("{{a}}{{ steps.0.output.b }}{{steps.1.output}}", vars, new Set([0]))).toEqual([{ text: "x" }, { from: 1 }, { text: "2" }]);
    expect(renderParts("{{steps}}", vars, new Set([1, 0]))).toEqual([{ from: 1 }]);
    expect(renderParts("{{steps.length}} {{b}}", vars, new Set([0]))).toEqual([{ text: "2 " }]);
    expect(renderParts("", vars, new Set())).toEqual([]);
  });
  it("never shows back what was typed into an input named like a secret, but sends it", async () => {
    const r = recipe([{ action: "notes.list.v1", input: { q: "key {{apiKey}}" } }, { action: "notes.create.v1", input: { text: "{{apiKey}} {{steps.0.output.echo}}" } }], { inputs: [{ name: "apiKey", label: "Key", type: "text" }], prompt: "Use {{apiKey}}" });
    const { out, call } = run(r, { values: { apiKey: "zebra" }, call: (_a, i) => ({ echo: (i as { q: string }).q }) });
    const p = await out;
    expect(call.mock.calls[0]?.[1]).toEqual({ q: "key zebra" });
    expect(JSON.stringify(p)).not.toContain("zebra");
    const failed = await run(r, { values: { apiKey: "zebra" }, call: () => { throw new Error('Nothing is called "zebra".'); } }).out;
    expect(failed.steps[0]?.why).toContain('Nothing is called "(hidden)".');
  });
});
