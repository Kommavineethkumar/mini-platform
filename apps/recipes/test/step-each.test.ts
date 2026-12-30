// A step that goes through a list, and one that runs only if there is something to do (src/stepEach.ts, stepGate.ts, runEach.ts):
// what may be saved, what a run does and says, what a practice shows, and taking it all back.
import { describe, expect, it } from "vitest";
import { type Recipe, type RunOutput, type RunRecord, KEY, dateVars, fillInput, runFailed, templateVars, validateRecipe } from "../src/core";
import { planSteps } from "../src/barPreview";
import { practise } from "../src/practice";
import { makeRecipeFile, readRecipeFile, reviewRecipe } from "../src/recipeFile";
import { canUndo, didOf, undoPlan } from "../src/runDid";
import { RUN_HINTS_MAX } from "../src/runHints";
import { extrasLine, findsBefore, listsBefore, whenFits, whenWords } from "../src/stepEach";
import worker from "../src/worker";
import { type FakeOpts, fakeCtx } from "./fake-ctx";

const PERSON = { kind: "user" } as never;
const ACTIONS = [
  { id: "notes.backup.v1", appId: "dev.mini.notes", sideEffect: "none", title: "Back up notes as files" },
  { id: "notes.get.v1", appId: "dev.mini.notes", sideEffect: "none", title: "Get a note" },
  { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local", title: "Create a note" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", sideEffect: "destructive", title: "Delete a note" },
  { id: "files.write.v1", appId: "dev.mini.files", sideEffect: "local", title: "Write a workspace file" },
  { id: "files.checkpoint.restore.v1", appId: "dev.mini.files", sideEffect: "local", title: "Restore file checkpoint" },
  { id: "mail.send.v1", appId: "dev.mini.mail", sideEffect: "external", title: "Send mail" },
  { id: "agent.ask.v1", appId: "dev.mini.agent", sideEffect: "local", title: "Ask" },
  { id: "agent.bot.trigger.v1", appId: "dev.mini.agent", sideEffect: "local", title: "Trigger" },
];
const files = (n: number) => ({ files: Array.from({ length: n }, (_, i) => ({ name: `f${i + 1}.md`, content: `text ${i + 1}` })), count: n });
const LIST = { action: "notes.backup.v1", label: "Find notes" };
const EACH = "{{steps.0.output.files}}";
const WRITE = { action: "files.write.v1", label: "Write files", each: EACH, input: { path: "Backups/{{itemNumber}} {{item.name}}", content: "{{item.content}}" } };
const written = (input: { path: string }) => ({ path: input.path, bytes: 3, undo: { action: "files.checkpoint.restore.v1", input: { id: `cp ${input.path}` }, title: `Put “${input.path}” back` } });
const raw = (steps: unknown[], o: object = {}) => ({ id: "r", title: "R", prompt: "", mode: "full", actions: ["notes.*", "files.*", "mail.*", "agent.bot.trigger.v1", "recipes.text.list.v1", "recipes.activity.v1"], steps, ...o });
const recipe = (steps: unknown[], o: object = {}): Recipe => validateRecipe(raw(steps, o));
const fail = (message: string, code = "upstream_error") => Object.assign(new Error(message), { code });

async function run(r: Recipe, answer: (action: string, input: never) => unknown, o: { settings?: object; deadlineAt?: number; input?: object; actions?: FakeOpts["actions"] } = {}) {
  const f = fakeCtx({ actor: PERSON, actions: o.actions ?? ACTIONS, invoke: (a, input) => answer(a, input as never) });
  f.ctx.settings = (o.settings ?? {}) as never;
  if (o.deadlineAt !== undefined) f.ctx.deadlineAt = o.deadlineAt;
  f.store.set(KEY.recipe + r.id, r);
  const out = await worker["recipes.run.v1"]({ id: r.id, ...o.input }, f.ctx) as RunOutput;
  const kept = () => (f.store.get(KEY.recent) as RunRecord[])[0] as RunRecord;
  return { ...f, out, kept };
}
const backup = (n: number, write: (input: { path: string }, nth: number) => unknown = written) => {
  let nth = 0;
  return (a: string, input: never) => (a === "notes.backup.v1" ? files(n) : a === "files.write.v1" ? write(input, ++nth) : { ok: true });
};

describe("what may be saved", () => {
  it("keeps each and when, checked, and leaves a recipe without them as it was", () => {
    const old = raw([LIST, { action: "notes.create.v1", input: { text: "{{steps.0.output.count}}" }, ask: true, onFail: "carry" }]);
    expect(validateRecipe(old).steps).toEqual(old.steps);
    const r = recipe([LIST, { ...WRITE, each: " {{ steps.0.output.files }} ", when: { value: "{{steps.0.output.count}}", is: "above", than: 2, more: 1 } }, { action: "notes.create.v1", when: { value: EACH, is: "some", than: 4 } }]);
    expect(r.steps[1]).toMatchObject({ each: EACH, when: { value: "{{steps.0.output.count}}", is: "above", than: 2 } });
    expect(r.steps[1]?.when).not.toHaveProperty("more");
    expect(r.steps[2]?.when).toEqual({ value: EACH, is: "some" });
    expect(validateRecipe(r)).toEqual(r);
  });
  it("refuses a list that is not one template, comes later, or is a Bot's, and a condition that says nothing", () => {
    const no = (extra: object, step: object = WRITE) => () => recipe([LIST, { ...step, each: undefined, ...extra }]);
    for (const each of ["files", "a {{steps.0.output.files}}", "{{files}}", "{{steps.0}}", "{{steps.0.output.files}}{{steps.0.output.files}}", 5]) expect(no({ each }), String(each)).toThrow(/Step 2 goes through a list, so say which/);
    expect(no({ each: "{{steps.1.output.files}}" })).toThrow(/from step 2, which runs after it/);
    expect(no({ each: EACH }, { action: "agent.bot.trigger.v1", input: { botId: "b" } })).toThrow(/can’t go through a list/);
    expect(no({ when: { is: "some" } })).toThrow(/what to look at/);
    expect(no({ when: { value: EACH, is: "maybe" } })).toThrow(/some, none, above or below/);
    expect(no({ when: { value: EACH, is: "above" } })).toThrow(/which number/);
    expect(no({ when: { value: "{{steps.4.output.a}}", is: "some" } })).toThrow(/looks at step 5/);
  });
  it("refuses to send something out for each thing in a list without asking, on save and again when it runs", async () => {
    const send = { action: "mail.send.v1", label: "Send", each: EACH, input: { to: "{{item.name}}" } };
    const f = fakeCtx({ actor: PERSON, actions: ACTIONS });
    await expect(worker["recipes.save.v1"]({ recipe: raw([LIST, send]) as never }, f.ctx)).rejects.toThrow("Step 2 would send something outside Mini once for each thing in a list. Turn on “Ask me first, every run” for it.");
    expect(f.store.has("recipe:r")).toBe(false);
    await worker["recipes.save.v1"]({ recipe: raw([LIST, { ...send, ask: true }]) as never }, f.ctx);
    // Kept from before, or from a place where the action was not known: it does not run.
    const r = await run(recipe([LIST, send]), backup(3));
    expect(r.invoked.map((i) => i.action)).toEqual(["notes.backup.v1"]);
    expect(r.out.steps[1]).toMatchObject({ status: "skipped", error: expect.stringContaining("has to ask you first") });
    expect(r.out.status).toBe("partial");
    // With the person's yes it runs, asked once for all.
    const yes = await run(recipe([LIST, { ...send, ask: true }]), backup(3), { input: { confirmed: [1] } });
    expect(yes.invoked.filter((i) => i.action === "mail.send.v1")).toHaveLength(3);
    const quiet = await run(recipe([LIST, { ...send, ask: true }]), backup(3));
    expect(quiet.invoked).toHaveLength(1);
  });
});

describe("for each", () => {
  it("does the step once for each thing, with the thing in its input, and gives one result", async () => {
    const { out, invoked, kept } = await run(recipe([LIST, WRITE, { action: "notes.create.v1", input: { text: "{{steps.1.output.done}} of {{steps.1.output.count}}" } }]), backup(3));
    expect(invoked.slice(1, 4)).toEqual([1, 2, 3].map((n) => ({ action: "files.write.v1", input: { path: `Backups/${n} f${n}.md`, content: `text ${n}` } })));
    expect(invoked[4]?.input).toEqual({ text: "3 of 3" });
    expect(out.status).toBe("ok");
    expect(out.steps).toHaveLength(3);
    expect(out.steps[1]).toMatchObject({ status: "ok", note: "Did 3 of 3", times: { done: 3, of: 3 }, output: { count: 3, done: 3, items: [{ path: "Backups/1 f1.md", bytes: 3 }, {}, {}] }, made: { name: "1 f1.md, 2 f2.md and 3 f3.md" } });
    expect(out.summary).toBe("Write files: Did 3 of 3 (3/3 steps done)");
    expect(kept().steps[1]?.undos).toHaveLength(3);
  });
  it("gives a long text whole, though other templates are cut at 20,000 characters", async () => {
    const long = "x".repeat(60_000);
    const { invoked } = await run(recipe([LIST, WRITE, { ...WRITE, input: { content: "a {{item.content}}" } }]), (a) => (a === "notes.backup.v1" ? { files: [{ name: "a", content: long }] } : {}));
    expect(invoked[1]?.input.content).toBe(long);
    expect(invoked[2]?.input.content).toHaveLength(20_000);
  });
  it("does at most 50 in a run, and says how many were left out", async () => {
    const at50 = await run(recipe([LIST, WRITE]), backup(50));
    expect(at50.out).toMatchObject({ status: "ok", steps: [{}, { note: "Did 50 of 50" }] });
    const { out, invoked } = await run(recipe([LIST, WRITE]), backup(51));
    expect(invoked).toHaveLength(51);
    expect(out.steps[1]).toMatchObject({ status: "ok", note: "Did 50 of 51. 1 left out, because a step does at most 50 in a run", output: { count: 51, done: 50 } });
    expect(out.status).toBe("partial");
    expect(runFailed(out)).toBe(false);
    expect(out.summary).toContain("1 left out");
  });
  it("stops at the first failure, keeping what was done, and carries on when told to", async () => {
    const third = (input: { path: string }, n: number) => { if (n === 3) throw fail("The disk is full."); return written(input); };
    const { out, kept, invoked } = await run(recipe([LIST, WRITE, { action: "notes.create.v1" }]), backup(5, third));
    expect(invoked).toHaveLength(4);
    expect(out.steps).toHaveLength(2);
    expect(out.steps[1]).toMatchObject({ status: "error", error: "The disk is full.", note: "Did 2 of 5, then “f3.md” failed", times: { done: 2, of: 5, failed: 1 } });
    expect(out.status).toBe("partial");
    expect(out.summary).toContain("Did 2 of 5, then “f3.md” failed");
    expect(kept().steps[1]?.undos).toHaveLength(2);
    expect(didOf(kept(), ACTIONS as never, Date.now())?.changed.map((c) => c.step)).toEqual([1]);

    const on = await run(recipe([LIST, { ...WRITE, onFail: "carry" }, { action: "notes.create.v1" }]), backup(5, third), { settings: { labsStepRetry: true } });
    expect(on.invoked).toHaveLength(7);
    expect(on.out.steps[1]).toMatchObject({ status: "ok", note: "Did 4 of 5. 1 failed, first “f3.md”: The disk is full", output: { failed: 1 } });
    expect(on.out.status).toBe("partial");
    expect(runFailed(on.out)).toBe(false);
    // A no stops it all the same, and one where nothing worked is passed over as a whole.
    const no = await run(recipe([LIST, { ...WRITE, onFail: "carry" }, { action: "notes.create.v1" }]), backup(5, () => { throw fail("Not allowed.", "denied_by_rule"); }), { settings: { labsStepRetry: true } });
    expect(no.invoked).toHaveLength(2);
    expect(no.out.steps[1]?.status).toBe("denied");
    const none = await run(recipe([LIST, { ...WRITE, onFail: "carry" }, { action: "notes.create.v1", input: { text: "{{steps.1.output.done}}" } }]), backup(2, () => { throw fail("No."); }), { settings: { labsStepRetry: true } });
    expect(none.out.steps.map((s) => [s.status, !!s.passedOver])).toEqual([["ok", false], ["error", true], ["skipped", false]]);
  });
  it("stops in the middle when the person presses Stop, and when the time is up", async () => {
    const text = `# R\n## Steps\n1. Find: \`notes.backup.v1\`\n2. Write: \`files.write.v1\` {"path": "{{item.name}}", "content": "x"} (for each ${EACH})\n3. \`notes.create.v1\` {"text": "done"}`;
    const f = fakeCtx({ actor: PERSON, actions: ACTIONS, invoke: async (a, input) => {
      if (a === "notes.backup.v1") return files(5);
      if (input.path === "f2.md") await worker["recipes.note.stop.v1"]({ runKey: "run_key_1" }, f.ctx);
      return written(input);
    } });
    const out = await worker["recipes.note.run.v1"]({ text, noteId: "n_1", runKey: "run_key_1" }, f.ctx) as RunOutput;
    expect(f.invoked.map((i) => i.action)).toEqual(["notes.backup.v1", "files.write.v1", "files.write.v1"]);
    expect(out).toMatchObject({ stopped: true, status: "partial" });
    expect(out.steps[1]).toMatchObject({ status: "ok", note: "Did 2 of 5, then you stopped the run", undos: [{}, {}] });
    expect(out.steps[2]).toMatchObject({ status: "skipped", error: "you stopped the run" });
    const last = await worker["recipes.note.run.v1"]({ text: text.replace(/\n3\..*$/, ""), noteId: "n_1", runKey: "run_key_1" }, f.ctx) as RunOutput;
    expect(last.status).toBe("partial");

    const late = await run(recipe([LIST, WRITE, { action: "notes.create.v1" }]), backup(3), { deadlineAt: Date.now() + 5_000 });
    expect(late.invoked).toHaveLength(1);
    expect(late.out.steps[1]).toMatchObject({ status: "error", error: "There was no time left to do them all. Run it again for the rest.", note: "Did 0 of 3, then there was no time left" });
  });
  it("says so when there is no list, or when the step that finds it did not run", async () => {
    const { out } = await run(recipe([LIST, { ...WRITE, each: "{{steps.0.output.fils}}" }]), backup(2));
    expect(out).toMatchObject({ status: "partial", steps: [{}, { status: "error", error: expect.stringContaining("There was no list") }] });
    const asked = await run(recipe([{ ...LIST, ask: true }, WRITE]), backup(2));
    expect(asked.out.steps[1]).toMatchObject({ status: "skipped", error: "it needs what step 1 gives, and that step did not run" });
    expect(asked.out.steps[1]).not.toHaveProperty("quiet");
  });
});

describe("a step filled in from one that did not run", () => {
  it("does not run with nothing where that result belongs, and says which step it needs", async () => {
    const add = { action: "notes.create.v1", label: "Add to it", input: { notebookId: "{{steps.0.output.id}}", text: "More" } };
    const { out, invoked } = await run(recipe([{ ...LIST, ask: true }, add, { action: "notes.create.v1", label: "Then this", input: { text: "{{steps.1.output.id}}" } }]), backup(1));
    expect(invoked).toEqual([]);
    expect(out.steps.slice(1)).toMatchObject([{ status: "skipped", error: "it needs what step 1 gives, and that step did not run" }, { status: "skipped", error: "it needs what step 2 gives, and that step did not run" }]);
    expect(out.status).not.toBe("ok");
  });
  it("still runs where it only stands among other words", async () => {
    const { invoked } = await run(recipe([{ ...LIST, ask: true }, { action: "notes.create.v1", input: { text: "Found: {{steps.0.output.files}}" } }]), backup(1));
    expect(invoked).toMatchObject([{ input: { text: "Found: " } }]);
  });
});

describe("only if there is something to do", () => {
  const MAKE = { action: "notes.create.v1", label: "Write it", input: { text: "x" }, when: { value: "{{steps.0.output.files}}", is: "some" } };
  it("leaves the step out quietly: the run is ok and says there was nothing to do", async () => {
    const { out, invoked, kept } = await run(recipe([LIST, MAKE, { action: "files.write.v1", input: { path: "log.md", content: "{{steps.1.output.id}}" } }]), backup(0));
    expect(invoked).toHaveLength(1);
    expect(out).toMatchObject({ status: "ok", summary: "Nothing to do: “Find notes” found nothing" });
    expect(out.steps.slice(1)).toMatchObject([{ status: "skipped", quiet: true, error: "step 1 found nothing" }, { status: "skipped", quiet: true, error: "step 2 was not needed" }]);
    expect(runFailed(out)).toBe(false);
    const last = await run(recipe([LIST, { ...MAKE, action: "recipes.text.list.v1", input: { items: EACH } }, { action: "notes.create.v1", input: { text: "{{steps.1.output.text}}" } }]), backup(0));
    expect(last.out.summary).toBe("Nothing to do: “Find notes” found nothing");
    expect(kept().steps[1]?.quiet).toBe(true);
  });
  it("runs it when there is, asks nothing when there is not, and goes on with the steps that stand alone", async () => {
    expect((await run(recipe([LIST, MAKE]), backup(2))).out).toMatchObject({ status: "ok", summary: "2/2 steps done" });
    const ask = await run(recipe([LIST, { ...MAKE, ask: true }]), backup(0));
    expect(ask.out).toMatchObject({ status: "ok", summary: "Nothing to do: “Find notes” found nothing" });
    const other = await run(recipe([LIST, MAKE, { action: "notes.create.v1", input: { text: "always" } }]), backup(0));
    expect(other.invoked.map((i) => i.input?.text)).toEqual([undefined, "always"]);
    expect(other.out).toMatchObject({ status: "ok", summary: "2/2 steps done" });
  });
  it("an empty list to go through is nothing to do either, and a later step can still say so", async () => {
    const { out, invoked } = await run(recipe([LIST, WRITE, { action: "notes.create.v1", input: { text: "{{steps.1.output.done}} files" } }]), backup(0));
    expect(out.steps[1]).toMatchObject({ status: "skipped", quiet: true, error: "step 1 found nothing" });
    expect(invoked.at(-1)?.input).toEqual({ text: "0 files" });
    expect(out.status).toBe("ok");
    expect((await run(recipe([LIST, WRITE]), backup(0))).out.summary).toBe("Nothing to do: “Find notes” found nothing");
  });
  it("tells the agent there was nothing for a step to do", async () => {
    const { out } = await run(recipe([LIST, MAKE], { prompt: "Say how it went." }), backup(0));
    expect(out.status).toBe("handoff");
    expect(out.prompt).toContain("- Write it: there was nothing for this step to do (step 1 found nothing).");
  });
  it("fits by what is there: lists, words, numbers", () => {
    const fits = (is: string, value: unknown, than?: number) => whenFits({ value: "", is: is as never, ...(than !== undefined ? { than } : {}) }, value);
    for (const v of [[1], "a", 3, true, { a: 1 }]) expect([fits("some", v), fits("none", v)], JSON.stringify(v)).toEqual([true, false]);
    for (const v of [[], "", "  ", 0, null, undefined, false, {}]) expect([fits("some", v), fits("none", v)], JSON.stringify(v)).toEqual([false, true]);
    expect([fits("above", [1, 2], 1), fits("above", 5, 5), fits("above", "6", 5), fits("below", 4, 5), fits("below", "", 5), fits("above", "many", 5)]).toEqual([true, false, true, true, false, false]);
  });
});

describe("in words", () => {
  it("says both in a step's line, and finds the lists and what tells of the steps before", () => {
    const line = (s: object, at = 1) => extrasLine(s, [{ name: "topic", label: "Topic" }], at);
    expect(line({ each: EACH })).toBe("For each file");
    expect(line({ each: "{{steps.0.output.todos}}", when: { value: "{{steps.0.output.count}}", is: "some" } })).toBe("For each to-do, only if there are any");
    expect(line({ each: "{{steps.0.output.entries}}" })).toBe("For each entry");
    expect(line({ each: "{{steps.0.output.matches}}" })).toBe("For each match");
    expect(line({ each: "{{steps.0.output}}" })).toBe("For each thing");
    expect(line({ when: { value: EACH, is: "above", than: 5 } }, 3)).toBe("Only if step 1 found more than 5");
    expect(whenWords({ value: "{{topic}}", is: "some" }, [{ name: "topic", label: "Topic" }])).toBe("only if “Topic” is filled in");
    const out = (id: string) => (id === "notes.backup.v1" ? { type: "object", properties: { files: { type: "array" }, count: { type: "number" } } } : { type: "object", properties: { text: { type: "string" } } });
    const steps = [{ action: "notes.backup.v1" }, { action: "files.write.v1", each: EACH }, { action: "recipes.text.list.v1" }, { action: "x.y.v1" }];
    expect(listsBefore(steps, 3, out).map((l) => [l.value, l.thing])).toEqual([[EACH, "file"], ["{{steps.1.output.items}}", "item"]]);
    expect(findsBefore(steps, 3, out).map((l) => l.value)).toEqual([EACH, "{{steps.1.output.items}}", "{{steps.2.output.text}}"]);
  });
  it("the bar's look before a run says them too", () => {
    const r = recipe([LIST, { ...WRITE, when: { value: EACH, is: "some" } }, { action: "mail.send.v1", each: EACH }]);
    const plan = planSteps(r, [], ACTIONS as never);
    expect(plan[1]?.why).toBe("would run, changing things on this device, for each file step 1 finds, up to 50, only if step 1 found something");
    expect(plan[2]).toMatchObject({ fate: "asks", why: expect.stringContaining("ask you first") });
  });
});

describe("taking it back", () => {
  const undone = async (n: number, back: (id: string) => unknown = () => ({ restored: true }), write?: Parameters<typeof backup>[1]) => {
    const f = await run(recipe([LIST, WRITE]), (a, input) => (a === "files.checkpoint.restore.v1" ? back((input as { id: string }).id) : backup(n, write)(a, input)));
    f.invoked.length = 0;
    const undo = (o: object = {}) => worker["recipes.run.undo.v1"]({ runId: f.out.id, recipeId: "r", ...o }, f.ctx);
    return { ...f, undo };
  };
  it("undoes each thing, the last one first, and once only", async () => {
    const f = await undone(3);
    const did = didOf(f.kept(), ACTIONS as never, Date.now());
    expect(did && undoPlan(did)).toBe("Takes back all 3 things “Write files” did. A file edited since the run is left as it is.");
    const r = await f.undo();
    expect(f.invoked.map((i) => i.input.id)).toEqual(["cp Backups/1 f3.md", "cp Backups/1 f2.md", "cp Backups/1 f1.md"].map((x, i) => x.replace("1 ", `${3 - i} `)));
    expect(r).toMatchObject({ undone: [1], left: [] });
    expect(r.text).toBe("Undone: Write files (“1 f1.md, 2 f2.md and 3 f3.md”).");
    expect(f.kept().steps[1]).not.toHaveProperty("undos");
    expect(f.kept().undone?.steps).toEqual([1]);
    expect((await f.undo()).undone).toEqual([]);
    expect(f.invoked).toHaveLength(3);
  });
  it("leaves what changed since, says how many, and offers the rest again only when that could help", async () => {
    const f = await undone(3, (id) => { if (id.includes("f2")) throw fail("The file changed since, so it was left as it is.", "conflict"); return { restored: true }; });
    const r = await f.undo();
    expect(r.undone).toEqual([]);
    expect(r.left).toEqual([{ step: 1, partly: true, final: true, why: "2 of 3 things were undone. The file changed since, so it was left as it is." }]);
    expect(r.text).toContain("was only partly undone. 2 of 3 things were undone.");
    const did = didOf(f.kept(), ACTIONS as never, Date.now());
    expect(did?.changed[0]).toMatchObject({ partly: true, left: expect.stringContaining("2 of 3") });
    expect(did && canUndo(did)).toEqual([]);

    let busy = true;
    const g = await undone(3, (id) => { if (busy && id.includes("f1")) throw fail("Its app is busy."); return { restored: true }; });
    expect((await g.undo()).left[0]).not.toHaveProperty("final");
    const more = didOf(g.kept(), ACTIONS as never, Date.now());
    expect(more && undoPlan(more)).toBe("Takes back the one other thing “Write files” did. A file edited since the run is left as it is.");
    busy = false;
    g.invoked.length = 0;
    expect((await g.undo()).undone).toEqual([1]);
    expect(g.invoked.map((i) => i.input.id)).toEqual(["cp Backups/1 f1.md"]);
  });
  it("keeps to 16 KB a run, the last things first, and says when only some can be undone", async () => {
    const big = (input: { path: string }) => ({ path: input.path, undo: { action: "files.checkpoint.restore.v1", input: { id: input.path, more: "y".repeat(3000) } } });
    const f = await undone(10, undefined, big);
    const kept = f.kept().steps[1]?.undos ?? [];
    expect(kept.map((u) => u.input.id)).toEqual(["Backups/6 f6.md", "Backups/7 f7.md", "Backups/8 f8.md", "Backups/9 f9.md", "Backups/10 f10.md"]);
    expect(JSON.stringify(kept).length).toBeLessThan(RUN_HINTS_MAX);
    const did = didOf(f.kept(), ACTIONS as never, Date.now());
    expect(did && undoPlan(did)).toBe("Takes back the last 5 of 10 things “Write files” did, as the others have no way back. A file edited since the run is left as it is.");
    const r = await f.undo();
    expect(r.left).toEqual([{ step: 1, partly: true, final: true, why: "5 of 10 things were undone. 5 had no way back." }]);
  });
  it("asks before an undo that deletes, once for all of them", async () => {
    const make = { action: "notes.create.v1", label: "Make notes", each: EACH, input: { text: "{{item.name}}" } };
    const f = await run(recipe([LIST, make]), (a, input) => (a === "notes.backup.v1" ? files(2) : a === "notes.create.v1" ? { note: { id: "n", title: (input as { text: string }).text }, undo: { action: "notes.delete.v1", input: { id: (input as { text: string }).text } } } : { deleted: true }));
    const undo = (o: object = {}) => worker["recipes.run.undo.v1"]({ runId: f.out.id, recipeId: "r", ...o }, f.ctx);
    expect((await undo()).left[0]?.why).toMatch(/needs your yes/);
    expect((await undo({ confirmed: [1] })).undone).toEqual([1]);
    expect(f.invoked.filter((i) => i.action === "notes.delete.v1")).toHaveLength(2);
  });
});

describe("templates", () => {
  const NOW = Date.UTC(2026, 11, 24, 20, 0); // a Thursday; Friday 01:30 in India
  it("knows tomorrow, a week ago, and where the day and the week begin and end", () => {
    expect(dateVars(NOW, 330)).toMatchObject({ today: "2026-12-25", tomorrow: "2026-12-26", weekAgo: "2026-12-18", monthAgoMs: String(NOW - 30 * 86_400_000) });
    expect(dateVars(NOW, 0)).toMatchObject({ dayStartMs: String(Date.UTC(2026, 11, 24)), dayEndMs: String(Date.UTC(2026, 11, 25)), weekEndMs: String(Date.UTC(2026, 11, 28)) });
    expect(dateVars(Date.UTC(2026, 11, 27, 5), 0).weekEndMs).toBe(String(Date.UTC(2026, 11, 28)));
    expect(dateVars(Date.UTC(2026, 11, 28, 5), 0).weekEndMs).toBe(String(Date.UTC(2027, 0, 4)));
  });
  it("gives a time as a number when it stands alone, and an input of the same name keeps its place", () => {
    const vars = templateVars({ tomorrow: "mine", nowMs: "no" }, NOW, 0);
    expect(fillInput("browser.history.search.v1", { since: "{{weekAgoMs}}", until: "{{ nowMs }}", text: "at {{nowMs}}", day: "{{today}}", a: ["{{tomorrow}}"] }, vars))
      .toEqual({ since: NOW - 7 * 86_400_000, until: NOW, text: `at ${NOW}`, day: "2026-12-24", a: ["mine"] });
  });
  it("gives Recipes' own actions a list as it is, and other apps text as before", async () => {
    const todos = Array.from({ length: 900 }, (_, i) => ({ text: `Todo number ${i} ${"z".repeat(30)}`, done: i % 2 === 0 }));
    const steps = [LIST, { action: "recipes.text.list.v1", input: { items: "{{steps.0.output.files}}", line: "- {{item.text}} on {{today}}, {{steps.0.output.by}}", limit: 1, where: { field: "done", is: "equals", value: false } } }, { action: "notes.create.v1", input: { text: "{{steps.1.output.text}}", all: "{{steps.0.output.files}}" } }];
    const { invoked, out } = await run(recipe(steps), (a) => (a === "notes.backup.v1" ? { files: todos, by: "Sam\n# Boo {{item.done}}" } : {}));
    expect(out.steps[1]?.output).toMatchObject({ count: 450, shown: 1 });
    expect(invoked[1]?.input.text).toMatch(/^- Todo number 1 z+ on \d{4}-\d\d-\d\d, Sam # Boo \{item\.done\}\}$/);
    expect(invoked[1]?.input.all).toHaveLength(20_000);
  });
});

describe("in a practice", () => {
  const list = async () => ACTIONS.concat([{ id: "recipes.text.list.v1", appId: "dev.mini.recipes", sideEffect: "none", title: "Turn a list into text" }]);
  const go = async (steps: unknown[], n: number) => {
    const calls: { action: string; input: unknown }[] = [];
    const r = await practise(recipe(steps), {}, { now: Date.now(), tz: 0, list, explain: String, signal: new AbortController().signal, call: async (action, input) => { calls.push({ action, input }); return action === "notes.backup.v1" ? files(n) : { text: "- a" }; } });
    return { r, calls };
  };
  it("says how many times a step would run and for what, and shows the first", async () => {
    const { r, calls } = await go([LIST, WRITE, { action: "recipes.text.list.v1", input: { items: EACH } }, { action: "notes.get.v1", each: EACH, input: { id: "{{item.name}}" } }], 12);
    expect(r.steps[1]).toMatchObject({ fate: "held", why: "It would change something on this device. It would do this for 12 things: f1.md, f2.md, f3.md and 9 more. Shown for the first.", input: { path: "Backups/1 f1.md", content: "text 1" } });
    expect(r.steps[2]).toMatchObject({ fate: "read" });
    expect(calls[1]).toEqual({ action: "recipes.text.list.v1", input: { items: files(12).files } });
    expect(r.steps[3]).toMatchObject({ fate: "read", output: { count: 12, done: 12 } });
    expect(calls).toHaveLength(14);
    expect((await go([LIST, WRITE], 60)).r.steps[1]?.why).toContain("50 things: f1.md, f2.md, f3.md and 47 more. 10 more would be left out");
  });
  it("shows whether a step would run at all, and what is not known until then", async () => {
    const make = { action: "notes.create.v1", input: { text: "x" }, when: { value: EACH, is: "some" } };
    const none = await go([LIST, make, { action: "notes.create.v1", input: { text: "{{steps.1.output.id}}" } }], 0);
    expect(none.r.steps.slice(1).map((s) => [s.fate, s.why])).toEqual([["skipped", "There is nothing for it to do now: step 1 found nothing."], ["skipped", "There is nothing for it to do now: step 2 was not needed."]]);
    expect((await go([LIST, make], 2)).r.steps[1]?.why).toBe("It would change something on this device. It runs because step 1 found something.");
    const later = await go([{ action: "notes.create.v1", input: {} }, { action: "files.write.v1", each: "{{steps.0.output.parts}}", input: { path: "a/{{item.name}}" }, when: { value: "{{steps.0.output.count}}", is: "above", than: 2 } }], 0);
    expect(later.r.steps[1]).toMatchObject({ fate: "held", why: "It would change something on this device. It runs only if step 1 found more than 2. It would do this once for each part.", input: { path: { parts: [{ text: "a/" }, { from: 1 }] } } });
    const send = await go([LIST, { action: "mail.send.v1", each: EACH, input: {} }], 2);
    expect(send.r.steps[1]).toMatchObject({ fate: "skipped", why: expect.stringContaining("has to ask you first") });
  });
});

describe("as a file", () => {
  it("goes along under a new version of the file, is read back the same and is said in the review", () => {
    const r = recipe([LIST, { ...WRITE, when: { value: "{{steps.0.output.count}}", is: "above", than: 1 } }, { action: "mail.send.v1", each: EACH }]);
    const file = makeRecipeFile(r, { defaults: true });
    expect(JSON.parse(file.text).version).toBe(2);
    expect(JSON.parse(makeRecipeFile(recipe([LIST]), { defaults: true }).text).version).toBe(1);
    const back = readRecipeFile(file.text).recipe;
    expect(back.steps).toEqual(r.steps);
    const review = reviewRecipe({ ...back, mode: "full" }, ACTIONS as never);
    expect(review.steps[1]?.notes).toEqual(["Runs for each file step 1 finds, up to 50", "Runs only if step 1 found more than 1"]);
    expect(review.steps[2]?.notes).toContain("Turn on “Ask me first” for it in Edit, or a run skips it");
  });
});
