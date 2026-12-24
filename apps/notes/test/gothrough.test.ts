// Go through a checklist (labs), the pure part: what is a step and what belongs to it, answers kept while the list changes, what the
// last times said, the result's words and where they go, and what storage may hold.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { KEEP } from "./gothrough.fixtures";
import { RUNS_MOST, answer, answersOn, atResult, begin, beforeWords, goKey, goTo, keptOf, lastTime, listOf, mayGo, nextOpen, placeOf, pressOf, resultNote, resultTitle, resultUnder, runOf, spentWords, tallyOf, tallyWords, tickDone, withRun, type Going, type Kept, type List, type Verdict } from "../src/gothrough/model";

const NOW = new Date(2026, 11, 24, 15, 0).getTime(), MIN = 60_000;
const LIST = "# Closing up\n\nBefore you go.\n\n## Kitchen\n\n- [ ] Turn off the oven\n  Both dials.\n  - [ ] Left\n  - [x] Right\n- [x] Clean the **grill**\n\n## Front\n\n- [ ] Lights off\n- [ ] Lock the door\n\nThank you.\n";
const run = (list: List, said: [Verdict, string?][], from = begin(NOW)): Going => said.reduce((g, [a, r], i) => answer(g, list, placeOf(list.steps, answersOn(list.steps, g.answers).by, g), a, r ?? "", NOW + (i + 1) * MIN), from);
const by = (l: List, g: Going) => answersOn(l.steps, g.answers).by.map((a) => a?.a ?? null);

describe("the steps", () => {
  it("are the to-dos, ticked or not, with their section and what is under them", () => {
    const l = listOf(LIST);
    expect(l.title).toBe("Closing up");
    expect(l.steps.map((s) => s.shown)).toEqual(["Turn off the oven", "Clean the grill", "Lights off", "Lock the door"]);
    expect(l.sections).toEqual([{ name: "Kitchen", first: 0, count: 2 }, { name: "Front", first: 2, count: 2 }]);
    expect(l.steps[0]?.details).toBe("Both dials.\n- Left\n- Right");
    expect(l.steps[3]?.details).toBe("");
  });
  it("never come from code, a result under the list, or a box with no words", () => {
    const l = listOf("List\n\n```\n- [ ] not me\n```\n- [ ] A\n\n    code\n- [ ] \n1. [ ] B\n   ~~~\n   - [ ] nor me\n   ~~~\n\n## Went through, 3 December 2026\n\n- [ ] Fix: A\n\n### Deeper\n\n- [ ] Nor this\n\n## More\n\n- [ ] C");
    expect(l.steps.map((s) => s.text)).toEqual(["A", "B", "C"]);
    expect(l.steps[0]?.details).toBe("code");
    expect(l.steps[1]?.details).toContain("- [ ] nor me");
    expect(l.steps[2]?.section).toBe(1);
  });
  it("take the paragraph right under them, and leave one after a blank line", () => {
    const l = listOf("- [ ] A\nright under\nand on\n\napart\n- [ ] B\n---\n- [ ] C");
    expect(l.steps.map((s) => s.details)).toEqual(["right under\nand on", "", ""]);
  });
  it("under a plain line of a list belong to that line", () => {
    expect(listOf("L\n- Kitchen\n  - [ ] A\n  - [ ] B\n- Bar\n  - [ ] C\n- [ ] D").sections.map((s) => [s.name, s.count])).toEqual([["Kitchen", 2], ["Bar", 1], ["", 1]]);
  });
  it("are there from three on, told quickly", () => {
    expect(mayGo("- [ ] a\n- [x] b")).toBe(false); expect(mayGo("- [ ] a\n- [x] b\n- [X] c")).toBe(true);
  });
  it("300 long steps are read and answered without a wait", () => {
    const text = `# Big\n\n${Array.from({ length: 300 }, (_, i) => `- [ ] Step ${i} ${"words ".repeat(60)}`).join("\n")}`, t = performance.now();
    let g = begin(NOW); const l = listOf(text);
    for (let i = 0; i < 300; i++) g = answer(g, l, i, "done", "", NOW);
    expect(performance.now() - t).toBeLessThan(4000);
    expect(atResult(g, answersOn(l.steps, g.answers).by)).toBe(true);
    expect(JSON.stringify(g).length).toBeLessThan(40_000);
  });
});

describe("going on", () => {
  it("moves to the next open step, then back to those left out, then to the result", () => {
    const l = listOf(LIST);
    let g = goTo(begin(NOW), l, 2, NOW);
    g = answer(g, l, 2, "done", "", NOW); g = answer(g, l, 3, "done", "", NOW);
    expect(placeOf(l.steps, answersOn(l.steps, g.answers).by, g)).toBe(0);
    expect(g.over).toBeUndefined();
    g = run(l, [["skip", "no time"], ["wrong", " it   smokes "]], g);
    expect(g.over).toBe("all");
    expect(by(l, g)).toEqual(["skip", "wrong", "done", "done"]);
    expect(g.answers.map((a) => a.r)).toEqual([undefined, undefined, "no time", "it smokes"]);
  });
  it("an answer changed later goes on to the next open one, and a done step has no remark", () => {
    const l = listOf(LIST); let g = run(l, [["wrong", "smoke"], ["done"]]);
    g = answer(g, l, 0, "done", "smoke", NOW);
    expect(by(l, g)).toEqual(["done", "done", null, null]); expect(g.answers[0]?.r).toBeUndefined();
    expect(placeOf(l.steps, answersOn(l.steps, g.answers).by, g)).toBe(2);
  });
  it("counts the time without the long pauses", () => {
    const l = listOf(LIST); let g = answer(begin(NOW), l, 0, "done", "", NOW + MIN);
    g = answer(g, l, 1, "done", "", NOW + 600 * MIN);
    expect(g.ms).toBe(11 * MIN); expect(spentWords(g.ms)).toBe("11 minutes"); expect(spentWords(20_000)).toBe(""); expect(spentWords(61 * MIN)).toBe("1 hour 1 minute");
  });
  it("nextOpen says when there is none", () => { expect(nextOpen([], -1)).toBe(-1); });
});

describe("a list that changes midway", () => {
  const l = listOf(LIST), g = run(l, [["done"], ["wrong", "smoke"], ["done"], ["done"]]);
  it("keeps what still reads the same, wherever it stands now", () => {
    const now = listOf("# Closing up\n\n- [ ] New first\n\n## Front\n\n- [ ] Lock the door\n- [ ] Lights off\n\n## Kitchen\n\n- [ ] Clean the grill\n- [ ] Turn off the oven");
    expect(by(now, g)).toEqual([null, "done", "done", "wrong", "done"]);
    expect(atResult(g, answersOn(now.steps, g.answers).by)).toBe(false);
  });
  it("asks a changed step again and does not lose what was said on it", () => {
    const now = listOf(LIST.replace("Clean the **grill**", "Clean the big grill")), { by: b, gone } = answersOn(now.steps, g.answers);
    expect(b[1]).toBeUndefined(); expect(gone).toMatchObject([{ a: "wrong", r: "smoke", w: "Clean the grill" }]);
    expect(resultNote(LIST, now, g, "T", { fix: true, link: true })).toContain("## Said before the list changed\n\n- Clean the grill: smoke");
  });
  it("steps with the same words are told apart by their section and their order", () => {
    const text = "L\n\n## A\n- [ ] Lights\n- [ ] Lights\n## B\n- [ ] Lights", same = listOf(text);
    const one = answer(begin(NOW), same, 1, "wrong", "dark", NOW);
    expect(by(same, one)).toEqual([null, "wrong", null]);
    expect(by(listOf(text.replace("## A", "## C")), one)).toEqual(["wrong", null, null]);
  });
});

describe("the last times", () => {
  const l = listOf(LIST), id = (i: number) => l.steps[i] ?? { k: "", s: "", n: 0 };
  const kept = (...runs: [number, [Verdict, string?][]][]): Kept => runs.reduce<Kept>((k, [at, said]) => withRun(k, runOf(l, run(l, said), at)), { v: 1, runs: [] });
  const said = (step: ReturnType<typeof id>, k: Kept) => { const b = lastTime(step, k.runs); return b && beforeWords(b, NOW); };
  const ago = (d: number) => NOW - d * 86_400_000;
  it("say what was wrong on this very step, and nothing once it went well", () => {
    const k = kept([ago(21), [["done"], ["wrong", "The lamp did not light"], ["done"], ["done"]]]);
    expect(said(id(1), k)).toEqual({ when: "Last time, 3 Dec", what: "The lamp did not light" });
    expect(lastTime(id(0), k.runs)).toBeNull();
    expect(lastTime(id(1), withRun(k, runOf(l, run(l, [["done"], ["done"], ["done"], ["done"]]), ago(2))).runs)).toBeNull();
  });
  it("look past a time the step was only skipped", () => {
    const k = kept([ago(21), [["wrong"], ["done"], ["done"], ["done"]]], [ago(2), [["skip"], ["skip", "no key"], ["done"], ["done"]]]);
    expect(said(id(0), k)).toEqual({ when: "On 3 Dec", what: "something was wrong" });
    expect(said(id(1), k)).toEqual({ when: "Last time, 22 Dec, skipped", what: "no key" });
  });
  it("are kept only so many, and small", () => {
    let k: Kept = { v: 1, runs: [] };
    const big = listOf(Array.from({ length: 300 }, (_, i) => `- [ ] Step ${i}`).join("\n"));
    let g = begin(NOW); for (let i = 0; i < 300; i++) g = answer(g, big, i, i < 250 ? "skip" : "wrong", "x".repeat(400), NOW);
    for (let i = 0; i < 30; i++) k = withRun(k, runOf(big, g, i));
    expect(k.runs).toHaveLength(RUNS_MOST); expect(k.runs[0]?.at).toBe(29);
    expect(k.runs[0]?.notes.filter((n) => n.a === "wrong")).toHaveLength(50);
    expect(JSON.stringify(k).length).toBeLessThan(400_000);
  });
});

describe("the result", () => {
  const l = listOf(LIST), g = { ...run(l, [["done"], ["wrong", "it smokes"], ["skip"]]), over: "early" as const };
  it("in its own note says how it went, links back and makes to-dos", () => {
    expect(resultNote(LIST, l, g, "Closing up, 24 December 2026", { fix: true, link: true })).toBe(KEEP);
    expect(listOf(resultNote(LIST, l, g, "T", { fix: true, link: true })).steps).toHaveLength(1);
  });
  it("has a title no other note has, short enough to link to", () => {
    expect(resultTitle("Closing up", NOW, [])).toBe("Closing up, 24 December 2026");
    expect(resultTitle("Closing up", NOW, ["closing up, 24 december 2026"])).toBe("Closing up, 24 December 2026, 15:00");
    expect(resultTitle("Closing up", NOW, ["closing up, 24 december 2026", "closing up, 24 december 2026, 15:00"])).toBe("Closing up, 24 December 2026, 15:00 (2)");
    expect(resultTitle("x".repeat(200), NOW, []).length).toBeLessThan(80);
  });
  it("under the list stands after its section, the newest first, and is no part of the list", () => {
    const once = resultUnder(LIST, g, NOW, true);
    expect(once.startsWith(LIST.trimEnd())).toBe(true); expect(once).toContain("\n\n## Went through, 24 December 2026\n\n1 done, 1 skipped");
    expect(listOf(once).steps).toHaveLength(4);
    const twice = resultUnder(once, g, NOW + 86_400_000, false);
    expect(twice.indexOf("25 December")).toBeLessThan(twice.indexOf("24 December")); expect(twice.match(/Went through/g)).toHaveLength(2);
    const amid = resultUnder("L\n\n## A\n- [ ] a\n- [ ] b\n- [ ] c\n\n## After\n\nwords", g, NOW, false);
    expect(amid.indexOf("Went through")).toBeLessThan(amid.indexOf("## After"));
  });
  it("keeps a note's own line ends", () => {
    const out = resultUnder(LIST.replace(/\n/g, "\r\n"), g, NOW, true);
    expect(out.replace(/\r\n/g, "")).not.toContain("\n"); expect(listOf(LIST.replace(/\n/g, "\r\n")).steps.map((s) => s.k)).toEqual(l.steps.map((s) => s.k));
  });
  it("can tick what was done instead, with what is under it, and nothing else", () => {
    expect(tickDone(LIST, g)).toBe(LIST.replace("- [ ] Turn", "- [x] Turn").replace("- [ ] Left", "- [x] Left"));
  });
  it("says only what there is", () => {
    expect(tallyWords(tallyOf(answersOn(l.steps, g.answers).by))).toBe("1 done, 1 skipped, 1 with something wrong, 1 not reached");
    expect(tallyWords({ total: 3, done: 3, skip: 0, wrong: 0, left: 0 })).toBe("3 done");
  });
});

it("storage is read with care", () => {
  for (const v of [null, 3, "x", [], { now: 1, runs: {} }, { now: { answers: 2 } }]) expect(keptOf(v)).toEqual({ v: 1, runs: [] });
  const l = listOf(LIST), g = run(l, [["done"], ["wrong", "smoke"]]), k: Kept = { ...withRun({ v: 1, runs: [] }, runOf(l, g, 5)), now: g, into: "under" };
  expect(keptOf(JSON.parse(JSON.stringify(k)))).toEqual(k);
  expect(keptOf({ now: { answers: [{ k: "a" }, { k: "a", s: "b", a: "maybe" }] }, runs: [null, { notes: [{}] }] })).toEqual({ v: 1, now: { started: 0, seen: 0, ms: 0, answers: [] }, runs: [{ at: 0, total: 0, done: 0, notes: [] }] });
});

it("keys are read by their letter, and by their place on a keyboard with other letters", () => {
  const k = (key: string, code = "") => pressOf({ key, code });
  expect([k("Enter"), k("d"), k("D"), k("s"), k("w"), k("ArrowLeft"), k("ArrowRight"), k("Escape")]).toEqual(["done", "done", "done", "skip", "wrong", "back", "on", "leave"]);
  expect(k("ц", "KeyW")).toBe("wrong"); expect(k("e", "KeyD")).toBeNull(); expect(k("x", "KeyX")).toBeNull(); expect(k("Tab", "Tab")).toBeNull();
});

it("a note deleted for good takes the times through its list with it; Trash keeps them", async () => {
  const f = fakeCtx(), run = worker as unknown as Record<string, (input: unknown, ctx: unknown) => Promise<{ id: string }>>;
  const call = (action: string, input: unknown) => (run[action] as (input: unknown, ctx: unknown) => Promise<{ id: string }>)(input, f.ctx);
  const { id } = await call("notes.create.v1", { text: LIST });
  f.store.set(goKey(id), { v: 1, runs: [] });
  await call("notes.delete.v1", { id });
  expect(f.store.has(goKey(id))).toBe(true);
  await call("notes.delete.v1", { id, permanent: true });
  expect(f.store.has(goKey(id))).toBe(false);
});
