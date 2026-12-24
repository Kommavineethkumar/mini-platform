import { describe, expect, it } from "vitest";
import { BUILTIN, type Recipe, type RecipeInput, type RunOutput, type StepResult, keepRuns } from "../src/core";
import { type ListRow, gave, likelyInput, listItems, listLine, listOffer, planLine, planList, resultsTable, rowAfter } from "../src/runList";

const PAGE: RecipeInput = { name: "url", label: "Page address", type: "url", required: true };
const WHO: RecipeInput = { name: "who", label: "Name", type: "text", required: true };
const FOLDER: RecipeInput = { name: "folder", label: "Folder", type: "path" };
const TONE: RecipeInput = { name: "tone", label: "Tone", type: "choice", options: ["short", "long"], required: true };
const recipe = (more: Partial<Recipe> = {}): Recipe => ({
  id: "save-page", title: "Save a page", description: "", icon: "wand", category: "browser", inputs: [PAGE], prompt: "",
  steps: [{ action: "notes.create.v1", label: "Save a note", input: { text: "{{url}}" } }], apps: [], actions: ["notes.create.v1"], mode: "ask", ...more,
});
const run = (steps: Partial<StepResult>[], status: RunOutput["status"] = "ok", summary = "1/1 steps done"): RunOutput =>
  ({ id: "r", recipeId: "save-page", at: 0, durationMs: 1, via: "manual", status, summary, steps: steps.map((s) => ({ action: "notes.create.v1", status: "ok", ms: 1, ...s })) });

describe("which recipes a list is offered for", () => {
  it("steps only, with something typed that can change", () => {
    expect(listOffer(recipe())).toEqual({ offered: true });
    expect(listOffer(recipe({ inputs: [TONE] }))).toEqual({ offered: false });
    expect(listOffer(recipe({ inputs: [] }))).toEqual({ offered: false });
  });
  it("not one with a prompt for the agent", () => {
    expect(listOffer(recipe({ prompt: "Summarise {{url}}" }))).toEqual({ offered: false });
  });
  it("refuses, and says why, when a step asks first at every run", () => {
    const o = listOffer(recipe({ steps: [{ action: "notes.create.v1", label: "Save a note", ask: true }] }));
    expect(o.offered).toBe(false);
    expect(o.why).toContain("“Save a note” asks you first, at every run");
  });
  it("refuses a page watch with a watch ID of its own, which belongs to one page; the ready-made one goes by the address", () => {
    const watch = BUILTIN.find((r) => r.id === "watch-page") ?? recipe();
    expect(listOffer(watch)).toEqual({ offered: true });
    expect(listOffer({ ...watch, steps: watch.steps.map((s) => ({ ...s, input: { ...s.input, watchId: "news" } })) })).toMatchObject({ offered: false, why: expect.stringContaining("short name of its own") });
  });
  it("is not offered for an input that is a list already", () => {
    expect(listOffer(BUILTIN.find((r) => r.id === "open-my-pages") ?? recipe())).toEqual({ offered: false });
  });
  it("starts with the address or path that must be filled in", () => {
    expect(likelyInput(recipe({ inputs: [WHO, FOLDER, PAGE] }))).toBe(PAGE);
    expect(likelyInput(recipe({ inputs: [FOLDER, WHO] }))).toBe(WHO);
    expect(likelyInput(recipe({ inputs: [TONE] }))).toBeUndefined();
  });
});

describe("reading the pasted list", () => {
  it("one value per line, with blank and repeated ones left out and counted", () => {
    const p = planList(WHO, "\nAna\r\n\r\n  Ben \nAna\nCy\n\n");
    expect(p).toMatchObject({ values: ["Ana", "Ben", "Cy"], blank: 1, repeated: 1, bad: [] });
    expect(planLine(p)).toBe("3 runs, one after another. Left out: 1 repeated, 1 blank line.");
  });
  it("nothing pasted says nothing", () => {
    for (const t of ["", "  \n \n"]) { const p = planList(WHO, t); expect(p).toMatchObject({ values: [], blank: 0 }); expect(planLine(p)).toBe(""); }
  });
  it("addresses: adds https, splits a line of several, knows the same page twice", () => {
    const p = planList(PAGE, "example.com/a\nhttps://Example.com/a\nhttps://b.test\nhttps://b.test/");
    expect(p).toMatchObject({ values: ["https://example.com/a", "https://b.test"], repeated: 2 });
    expect(planList(PAGE, "https://b.test, and https://c.test").bad).toHaveLength(1);
    expect(planList(PAGE, "https://b.test, https://c.test; d.test").values).toEqual(["https://b.test", "https://c.test", "https://d.test"]);
    expect(planList(PAGE, "https://b.test/1,2").values).toEqual(["https://b.test/1,2"]);
  });
  it("addresses: takes the only column that holds them", () => {
    expect(planList(PAGE, "Ana\thttps://a.test\nBen\thttps://b.test").values).toEqual(["https://a.test", "https://b.test"]);
  });
  it("addresses: says which line is not one", () => {
    const p = planList(PAGE, "https://a.test\nnot an address\njavascript:alert(1)");
    expect(p.values).toEqual(["https://a.test"]);
    expect(p.bad.map((b) => b.line)).toEqual([2, 3]);
    expect(p.bad[0]?.why).toContain("must be a web address");
    expect(planLine(p)).toBe("1 run. Left out: 2 that can’t be used.");
  });
  it("a path outside the workspace is left out", () => {
    expect(planList(FOLDER, "notes/a\n../../etc").bad).toMatchObject([{ line: 2, value: "../../etc" }]);
  });
  it("text: a copied row is split by its tabs, two columns are refused", () => {
    expect(planList(WHO, "Ana\tBen\tCy").values).toEqual(["Ana", "Ben", "Cy"]);
    expect(planList(WHO, "Ana\t\nBen\t").values).toEqual(["Ana", "Ben"]);
    const two = planList(WHO, "Ana\tParis\nBen\tOslo");
    expect(two.values).toEqual([]);
    expect(two.problem).toContain("more than one column");
  });
  it("text: commas are only offered, as a name can hold one", () => {
    const p = planList(WHO, "Smith, Ana");
    expect(p.values).toEqual(["Smith, Ana"]);
    expect(p.byCommas).toEqual(["Smith", "Ana"]);
    expect(planList(WHO, "Smith, Ana\nJones, Ben").byCommas).toBeUndefined();
  });
  it("says when there are too many, and reads no endless text", () => {
    const p = planList(WHO, Array.from({ length: 63 }, (_, i) => `n${i}`).join("\n"));
    expect(planLine(p)).toBe("63 values are too many: a list can make up to 50 runs. Take 13 out.");
    expect(planList(WHO, "x\n".repeat(200_000)).problem).toContain("more than a list can hold");
    expect(planList(WHO, "x".repeat(4001)).bad[0]?.why).toBe("Name is too long.");
  });
});

it("every run gets the inputs that stay the same, checked as a run checks them", () => {
  const r = recipe({ inputs: [PAGE, TONE] });
  expect(listItems(r, "url", { url: "ignored", tone: "short" }, ["https://a.test"])).toEqual([{ value: "https://a.test", inputs: { url: "https://a.test", tone: "short" } }]);
  expect(() => listItems(r, "url", {}, ["https://a.test"])).toThrow("Tone is required.");
});

describe("results", () => {
  const item = { value: "Ana", inputs: { who: "Ana" } };
  it("tells done, partly done and failed apart", () => {
    expect(rowAfter(item, run([{}])).state).toBe("done");
    expect(rowAfter(item, run([{}, { status: "skipped", error: "no" }], "partial", "Skipped it")).state).toBe("partly");
    expect(rowAfter(item, run([{}, { status: "denied", error: "no" }], "partial", "was not allowed"))).toMatchObject({ state: "failed", why: "was not allowed" });
  });
  it("counts them in one line", () => {
    const rows = (["done", "done", "failed", "left"] as const).map((state): ListRow => ({ ...item, state }));
    expect(listLine(rows)).toBe("2 done, 1 failed, 1 not run");
  });
  it("reads what a run gave, without ids and secrets", () => {
    expect(gave(run([{ output: { title: "Hello\n there" } }, { output: { id: "n_1" } }]))).toBe("Hello there");
    expect(gave(run([{ output: { id: "n_1", ok: true, count: 3 } }]))).toBe("Count: 3");
    expect(gave(run([{ output: { apiKey: "abc" } }]))).toBe("");
    expect(gave(run([{ output: "x".repeat(900) }])).length).toBe(500);
  });
  it("makes a table with no formula in it, and no empty column", () => {
    const rows: ListRow[] = [
      { ...item, value: "=HYPERLINK(1)", state: "done", run: run([{ output: { title: "+cmd|a\tb" } }]) },
      { ...item, value: "-5", state: "failed", why: "It\nfailed" },
    ];
    expect(resultsTable("Name", rows)).toBe("Name\tResult\tWhat happened\tWhat it gave\n'=HYPERLINK(1)\tDone\t\t'+cmd|a b\n-5\tFailed\tIt failed\t");
    expect(resultsTable("Name", [{ ...item, state: "done" }])).toBe("Name\tResult\nAna\tDone");
  });
});

it("a long list does not push the other recipes out of the runs kept", () => {
  const list = [...Array.from({ length: 25 }, () => ({ recipeId: "a" })), { recipeId: "b" }, { recipeId: "a" }, { recipeId: "c" }];
  const kept = keepRuns(list, 20);
  expect(kept).toHaveLength(20);
  expect(kept.slice(-2)).toEqual([{ recipeId: "b" }, { recipeId: "c" }]);
  const all = Array.from({ length: 21 }, (_, i) => ({ recipeId: `r${i}` }));
  expect(keepRuns(all, 20)).toEqual(all.slice(0, 20));
});

it("a row says what its run made or changed, by name", () => {
  expect(gave({ steps: [{ action: "notes.append.v1", status: "ok", ms: 1, output: { id: "n1", created: false, note: { id: "n1", title: "Daily log" } }, made: { name: "Daily log" } }] } as never)).toBe("Daily log");
});
