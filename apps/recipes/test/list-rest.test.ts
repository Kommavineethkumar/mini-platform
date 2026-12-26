// Lists longer than one run or one list does: what is left is known, and goes on from there (src/eachRest.ts, runList.ts, forThings.ts).
import { describe, expect, it } from "vitest";
import { BUILTIN, KEY, type Recipe, type RunRecord } from "../src/core";
import { markOfThing, notSeen, restOf } from "../src/eachRest";
import { leftAfter, leftLine, readForThings, withMore } from "../src/forThings";
import { LIST_MAX, firstRows, listLine, planLine, rowsAgain } from "../src/runList";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PERSON = { kind: "user" } as never;
const ACTIONS = [{ id: "files.copy.v1", appId: "dev.mini.files", sideEffect: "local" }, { id: "files.trash.v1", appId: "dev.mini.files", sideEffect: "destructive" }];
const many = (n: number) => Array.from({ length: n }, (_, i) => `f${i}.md`).join("\n");

describe("a step that goes through a list of more than 50", () => {
  async function rig(actor = PERSON, onFail?: string) {
    const f = fakeCtx({ actor, actions: ACTIONS, invoke: (_a, input) => { if (input.path === "f3.md") throw new Error("It is gone."); return { path: `copies/${input.path}` }; } });
    await worker["recipes.save.v1"]({ recipe: { id: "c", title: "Copy", mode: "ask", actions: ["files.*", "recipes.text.lines.v1"], inputs: [{ name: "files", label: "Files", type: "text", multiline: true, required: true }],
      steps: [{ action: "recipes.text.lines.v1", input: { text: "{{files}}", limit: 1000 } }, { action: "files.copy.v1", input: { path: "{{item}}" }, each: "{{steps.0.output.items}}", ...(onFail ? { onFail } : {}) }] } as never }, f.ctx);
    const run = (files: string, next?: string) => worker["recipes.run.v1"]({ id: "c", inputs: { files }, ...(next ? { next } : {}) }, f.ctx);
    const did = () => { const p = f.invoked.map((i) => i.input.path as string); f.invoked.length = 0; return p; };
    return { ...f, run, did };
  }

  it("does the first 50, and a run that goes on from it does the ones it did not come to, once", async () => {
    const f = await rig(PERSON, "carry");
    const first = await f.run(many(60));
    expect(f.did()).toHaveLength(50);
    expect(restOf(first, 50)).toBe(10);
    // The list has a new one in front by now: it is new, and the ones tried stay out, also the one that failed.
    const second = await f.run(`new.md\n${many(60)}`, first.id);
    expect(f.did()).toEqual(["new.md", ...Array.from({ length: 10 }, (_, i) => `f${50 + i}.md`)]);
    expect(second.steps[1]).toMatchObject({ note: "Did 11 of 11", times: { done: 11, of: 11 } });
    expect(restOf(second, 50)).toBe(0);
    // Marks are kept only while something is left.
    const kept = f.store.get(KEY.recent) as RunRecord[];
    expect(kept.map((r) => !!r.steps[1]?.times?.seen)).toEqual([false, true]);
  });

  it("goes on again and again, and finds nothing left when there is nothing", async () => {
    const f = await rig(PERSON, "carry");
    const a = await f.run(many(120)), b = await f.run(many(120), a.id);
    expect([restOf(a, 50), restOf(b, 50)]).toEqual([50, 20]);
    f.did();
    await f.run(many(120), b.id);
    expect(f.did()).toHaveLength(20);
    const none = await f.run(many(50), a.id);
    expect(f.did()).toEqual([]);
    expect(none.steps[1]).toMatchObject({ status: "skipped", quiet: true });
  });

  it("offers nothing after a run that stopped at a failure, and only the person may go on", async () => {
    const f = await rig();
    const bad = await f.run(many(60));
    expect(bad.steps[1]?.status).toBe("error");
    expect(restOf(bad, 50)).toBe(0);
    await expect(f.run(many(60), "run_gone")).rejects.toMatchObject({ code: "not_found" });
    const agent = await rig({ kind: "agent", appId: "dev.mini.agent" } as never, "carry");
    const first = await agent.run(many(60));
    agent.did();
    await agent.run(many(60), first.id);
    expect(agent.did()[0]).toBe("f0.md");
  });

  it("puts the next files into the folder that the first run made", async () => {
    const f = fakeCtx({ actor: PERSON, actions: [...ACTIONS, { id: "files.folder.create.v1", appId: "dev.mini.files", sideEffect: "local" }], invoke: (a, input) => (a === "files.copy.v1" ? { path: `${input.to}/x` } : { path: `Copies ${f.invoked.length}` }) });
    const go = (next?: string) => worker["recipes.run.v1"]({ id: "files-to-folder", inputs: { files: many(60) }, ...(next ? { next } : {}) }, f.ctx);
    const first = await go();
    expect(first.steps[2]?.note).toContain("10 left out");
    const second = await go(first.id);
    expect(second.status).toBe("ok");
    expect(f.invoked.filter((i) => i.action === "files.folder.create.v1")).toHaveLength(1);
    expect(new Set(f.invoked.filter((i) => i.action === "files.copy.v1").map((i) => i.input.to)).size).toBe(1);
    expect(f.invoked).toHaveLength(61);
  });

  it("knows a thing by its id or path, and the same one twice as two", () => {
    expect(markOfThing({ path: "a", modifiedAt: 1 })).toBe(markOfThing({ path: "a", modifiedAt: 2 }));
    expect(notSeen(["a", "b", "a"], [markOfThing("a")])).toEqual(["b", "a"]);
    expect(markOfThing({ path: "secret name" })).not.toContain("secret");
  });
});

describe("a list of runs with more than 50", () => {
  const items = Array.from({ length: 60 }, (_, i) => ({ value: `v${i}`, inputs: {} }));
  it("starts the first 50, then the next 10 and no other", () => {
    const rows = firstRows(items);
    expect(rows.filter((r) => r.state === "waiting")).toHaveLength(LIST_MAX);
    const ran = rows.map((r) => (r.state === "waiting" ? { ...r, state: "done" as const } : r));
    expect(listLine(ran)).toBe("50 done, 10 not run yet");
    expect(rowsAgain(ran, "next").flatMap((r) => (r.state === "waiting" ? [r.value] : []))).toEqual(items.slice(50).map((x) => x.value));
  });
  it("says so before, and refuses more than it holds", () => {
    const line = (n: number) => planLine({ values: items.concat(items).slice(0, n).map((x) => x.value), blank: 0, repeated: 0, bad: [] });
    expect(line(60)).toBe("60 values. It runs for the first 50, then you can go on with the other 10.");
    expect(line(104)).toBe("104 values are too many: a list can hold up to 100. Take 4 out.");
  });
  it("takes the next ones another app sent along, only what the recipe takes, and says what is still left out", () => {
    const file = (i: number) => ({ kind: "file", path: `a/${i}.md`, title: `${i}.md` });
    const p = readForThings({ things: Array.from({ length: 50 }, (_, i) => file(i)), more: [file(3), file(50), file(51), { kind: "folder", path: "a", title: "a" }, 7], left: [{ why: "over", n: 5 }] });
    expect(p?.more?.map((t) => t.title)).toEqual(["50.md", "51.md", "a"]);
    const takes = { inputs: [{ name: "file", label: "File", type: "path", required: true }], steps: [], prompt: "" } as unknown as Recipe;
    const l = leftAfter(p as never, takes);
    expect([l.more?.length, l.next, leftLine(l.left)]).toEqual([2, "You picked 2 more. They can be run after these.", "3 more were picked. A recipe takes up to 50 at a time, so pick those again after this."]);
  });
});

describe("a run that takes the whole list", () => {
  const LIST = BUILTIN.find((r) => r.id === "files-list-note") as Recipe;
  const files = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: "file" as const, title: `f${i}`, value: `docs/f${i}.md` }));
  it("lists every file in the note, also past fifty", async () => {
    const f = fakeCtx({ actor: PERSON, actions: [{ id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" }], invoke: () => ({ id: "n_1" }) });
    const out = await worker["recipes.run.v1"]({ id: LIST.id, inputs: { files: many(420) } }, f.ctx);
    expect(out.status).toBe("ok");
    const text = String(f.invoked[0]?.input.text);
    expect(text.split("\n").filter((l) => l.startsWith("- [ ] "))).toHaveLength(420);
    expect(text).not.toContain("more.");
  });
  it("refuses a list that would lose its end, before anything runs, and says how to do all of it", async () => {
    const f = fakeCtx({ actor: PERSON, actions: [{ id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" }], invoke: () => ({ id: "n_1" }) });
    const run = async (files: string) => worker["recipes.run.v1"]({ id: LIST.id, inputs: { files } }, f.ctx);
    await expect(run(many(1200))).rejects.toThrow("Files: 1,200 lines are more than one run takes. Run it with the first 1,000, then with the other 200. Nothing ran.");
    const long = Array.from({ length: 200 }, (_, i) => `${"d".repeat(120)}/${i}.md`);
    await expect(run(long.join("\n"))).rejects.toThrow(/^Files: 200 lines .* first (\d+), then with the other \d+\./);
    const fit = Number(/first (\d+)/.exec(await run(long.join("\n")).then(() => "", (e: Error) => e.message))?.[1]);
    expect(f.invoked).toEqual([]);
    await run(long.slice(0, fit).join("\n"));
    expect(String(f.invoked[0]?.input.text).split("\n").filter((l) => l.startsWith("- [ ] "))).toHaveLength(fit); // what it says fits, does
  });
  it("takes the next ones another app handed over too, and only for a recipe that reads that many", () => {
    const picked = { things: files(50), more: files(80).slice(50), left: [{ why: "over" as const, n: 35 }, { why: "private" as const, n: 1 }] };
    const all = withMore(LIST, picked);
    expect(all.things).toHaveLength(80);
    expect(all.more).toBeUndefined();
    expect(all.left).toEqual([{ why: "over", n: 5 }, { why: "private", n: 1 }]);
    expect(leftLine(all.left, 80)).toBe("5 more were picked. A recipe takes up to 80 at a time, so pick those again after this. 1 is private, so it was left out.");
    const few: Recipe = { ...LIST, steps: LIST.steps.map((s) => ({ ...s, input: { ...s.input, limit: 50 } })) };
    expect(withMore(few, picked)).toBe(picked);
    expect(withMore({ ...LIST, inputs: LIST.inputs.map((i) => ({ ...i, multiline: undefined }) as never) }, picked)).toBe(picked); // once for each
  });
});
