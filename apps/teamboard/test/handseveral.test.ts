import { expect, describe, it, vi } from "vitest";
import { handoverBody, takeBackBody, takeBody } from "@mini/briefs/handover";
import { countOf, endWords, factsOf, firstChoices, giveAll, groupsFor, inTurn, MOST, noteAgain, NOT_TRIED, passOne, placeCtx, sayOne, STOPPED, takers, toldOf, toldWords, workOf, type Pass, type Step } from "../src/handSeveral";
import type { MyTask } from "../src/core";
import { asha, ben, cy, refused, world } from "./hand-world";

const today = "2026-12-24";
const nameOf = (id: string) => ({ b: "Ben", c: "Cy" })[id] ?? "A teammate";
const pass = (id: string, more: Partial<Pass> = {}): Pass => ({ id, from: "a", to: "b", me: "a", body: handoverBody("b", { know: "Away" }), since: Date.now(), doneColumn: "done", ...more });

describe("what is offered", () => {
  const w = world(asha, { "w1/": {}, "w2/p": { people: [asha, cy] }, "w3/": { write: false } });
  const on = (id: string, more: Partial<MyTask> & { holder?: typeof ben } = {}) => w.add(id, { column: "todo", ...more });
  const tasks = [on("later", { due: "2027-06-01" }), on("idea"), on("begun", { column: "doing" }), on("soon", { due: "2027-01-06" }), on("late", { due: "2026-12-01" }), on("day15", { due: "2027-01-07" }),
    on("other", { workspaceId: "w2", projectId: "p", column: "doing" }), on("look", { workspaceId: "w3" }), on("gone", { workspaceId: "w4" }), on("done", { done: true }), on("bens", { holder: ben })];
  const boards = new Map(["w1/", "w2/p", "w3/"].map((p) => [p, factsOf(w.board(p))]));
  const work = workOf(tasks, boards, "a", today);
  it("lists my open tasks that I can change, and ticks what is under way or due soon", () => {
    expect(work.rows.map((r) => [r.task.id, r.first])).toEqual([["late", true], ["soon", true], ["day15", false], ["later", false], ["other", true], ["begun", true], ["idea", false]]);
    expect(work).toMatchObject({ lookOnly: 1, unread: 1 });
  });
  it("offers a task only to people who work on its board, and gives all to one person where that is possible", () => {
    expect(work.rows.find((r) => r.task.id === "other")?.people.map((p) => p.id)).toEqual(["c"]);
    expect(takers(work.rows).map((p) => p.id).sort()).toEqual(["b", "c"]);
    let choices = giveAll(work.rows, firstChoices(work.rows), "b");
    expect(toldOf(work.rows, choices)).toEqual({ people: [{ id: "b", n: 3 }], ticked: 4, open: 1 });
    choices = { ...choices, other: { on: true, to: "c", stands: "" } };
    expect(toldWords(toldOf(work.rows, choices), nameOf)).toBe("Ben will be told about 3 tasks, Cy about 1 task.");
    expect(toldWords(toldOf(work.rows, {}), nameOf)).toBe("");
  });
  it("never ticks more than one press takes", () => {
    const many = Array.from({ length: MOST + 5 }, (_, n) => on(`t${n}`, { column: "doing" }));
    expect(workOf(many, boards, "a", today).rows.filter((r) => r.first)).toHaveLength(MOST);
  });
  it("reaches each board through its own workspace and project", () => {
    expect(placeCtx({ account: "acct", org: "acct/o", workspace: "acct/w9", project: "x" }, "w2/p")).toEqual({ account: "acct", org: "o", workspace: "acct/w2", project: "p" });
    expect(placeCtx({ account: "acct", org: "o", workspace: "acct/w9", project: "x" }, "w1/")).toEqual({ account: "acct", org: "o", workspace: "acct/w1" });
  });
});

describe("one task, given once", () => {
  it("gives the task first and then its note", async () => {
    const w = world(asha); w.add("t");
    expect(await passOne(w.api, pass("t"), nameOf)).toEqual({ step: { at: "done" }, goOn: true });
    expect(w.writes()).toEqual([["give", "t", "user:b"], ["say", "t", "Handed over to @{b}.\nGood to know: Away"]]);
  });
  it("leaves a task that went to somebody else, was finished or is out of reach, and says which", async () => {
    const w = world(asha); w.add("cys", { holder: cy }); w.add("done", { column: "done" }); w.add("mine");
    const why = async (id: string) => { const { step } = await passOne(w.api, pass(id), nameOf); return step.at === "kept" ? [step.why, step.retry] : step.at; };
    expect(await why("cys")).toEqual(["Cy has this task now, so it was left as it is.", false]);
    expect(await why("done")).toEqual(["It is finished now, so it was left as it is.", false]);
    expect(await why("nowhere")).toEqual(["It is not there any more, or you can no longer see it.", false]);
    w.trouble.on = (c) => { if (c === "give") throw refused("forbidden", 403); return undefined; };
    expect(await why("mine")).toEqual(["You can no longer change it.", false]);
    expect(w.said("cys")).toEqual([]);
    expect(w.calls.some(([c]) => c === "say")).toBe(false);
  });
  it("does not undo a change made between reading and giving", async () => {
    const w = world(asha); w.add("t");
    w.trouble.on = (c, id) => { if (c === "give") w.give(id, cy, ben); return undefined; };
    expect((await passOne(w.api, pass("t"), nameOf)).step).toEqual({ at: "kept", why: "Cy has this task now, so it was left as it is.", retry: false });
    expect(w.said("t")).toEqual([]);
  });
  it("tells once when the same person's other window gave it to the same person in between", async () => {
    const w = world(asha); w.add("t");
    let other: Promise<unknown> | undefined;
    w.trouble.on = async (c) => { if (c === "give" && !other) { other = passOne(w.api, pass("t"), nameOf); await other; } return undefined; };
    expect((await passOne(w.api, pass("t"), nameOf)).step).toEqual({ at: "done" });
    expect(await other).toMatchObject({ step: { at: "done" } });
    expect(w.said("t")).toHaveLength(1);
  });
  it("looks before it says that a lost answer failed, and never gives or tells twice", async () => {
    const w = world(asha); w.add("t");
    w.trouble.on = (c) => (c === "give" || c === "say" ? "lost" : undefined);
    expect((await passOne(w.api, pass("t"), nameOf)).step).toEqual({ at: "done" });
    expect(w.writes()).toHaveLength(2);
    expect((await passOne(w.api, pass("t"), nameOf, true)).step).toEqual({ at: "done" });
    expect(w.writes()).toHaveLength(2);
  });
  it("can be tried again when nobody knows whether it went", async () => {
    const w = world(asha); w.add("t");
    const p = pass("t");
    let reads = 0;
    w.trouble.on = (c) => { if (c === "read" && ++reads === 2) throw refused("network_error", 0); return c === "give" ? "lost" : undefined; };
    const r = await passOne(w.api, p, nameOf);
    expect(r).toMatchObject({ step: { at: "kept", retry: true }, goOn: false });
    w.trouble.on = () => undefined;
    expect((await passOne(w.api, p, nameOf, true)).step).toEqual({ at: "done" });
    expect(w.writes().map(([c]) => c)).toEqual(["give", "say"]);
  });
  it("says that only the note is missing, sends it again, and not after the task moved on", async () => {
    const w = world(asha); w.add("t");
    w.trouble.on = (c) => { if (c === "say") throw refused("forbidden", 403); return undefined; };
    const { step } = await passOne(w.api, pass("t"), nameOf);
    expect(step).toMatchObject({ at: "unsent", unsure: false });
    if (step.at !== "unsent") return;
    w.trouble.on = () => undefined;
    expect(await noteAgain(w.api, pass("t"), step)).toEqual({ at: "done" });
    expect(w.said("t")).toHaveLength(1);
    w.give("t", cy, ben);
    expect(await noteAgain(w.api, pass("t"), step)).toMatchObject({ at: "unsent", gone: true });
    expect(w.said("t")).toHaveLength(1);
  });
  it("takes a task back only while it still may", async () => {
    const w = world(asha); w.add("t", { holder: ben, by: asha }); w.say("t", ben, takeBody("a"));
    const p = pass("t", { from: "b", to: "a", body: takeBackBody("b"), unless: (_, c) => (c.length ? "Answered" : null) });
    expect((await passOne(w.api, p, nameOf)).step).toEqual({ at: "kept", why: "Answered", retry: false });
    expect(w.writes()).toEqual([]);
  });
});

describe("one comment", () => {
  const say = (w: ReturnType<typeof world>, again = false) => sayOne(w.api, { id: "t", holder: "b", me: "b", body: takeBody("a"), since: Date.now(), again, there: (_, c) => c.some((x) => x.body === takeBody("a")) }, nameOf);
  it("is not posted when it is there already, or when the task is with somebody else", async () => {
    const w = world(ben); w.add("t", { by: asha });
    expect((await say(w)).step).toEqual({ at: "done" });
    expect((await say(w)).step).toEqual({ at: "done" });
    expect(w.said("t")).toHaveLength(1);
    w.give("t", cy, asha);
    expect((await say(w)).step).toMatchObject({ at: "kept", why: "Cy has this task now, so it was left as it is." });
  });
});

describe("one after another", () => {
  const run = async (one: (id: string) => Promise<{ step: Step; goOn: boolean }>, may = async () => true) => {
    const steps: Record<string, Step> = {}, order: string[] = [];
    await inTurn(["x", "y", "z"], (id) => { order.push(id); return one(id); }, (id, s) => { steps[id] = s; }, may);
    return { steps, order };
  };
  it("goes on after a task that was left, and stops when the next would fail the same way", async () => {
    expect((await run(async (id) => ({ step: id === "x" ? { at: "kept", why: "No", retry: false } : { at: "done" }, goOn: true }))).order).toEqual(["x", "y", "z"]);
    const { steps, order } = await run(async () => ({ step: { at: "kept", why: "Offline", retry: true }, goOn: false }));
    expect(order).toEqual(["x"]);
    expect(steps.y).toEqual({ at: "kept", why: NOT_TRIED, retry: true });
  });
  it("finishes the one that is on its way when it is stopped, and says that the rest were not tried", async () => {
    const may = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const { steps, order } = await run(async () => ({ step: { at: "done" }, goOn: true }), may);
    expect(order).toEqual(["x"]);
    expect([steps.x, steps.y, steps.z]).toEqual([{ at: "done" }, { at: "kept", why: STOPPED, retry: true }, { at: "kept", why: STOPPED, retry: true }]);
    expect(endWords(countOf(steps))).toBe("1 task handed over. 2 tasks were not changed.");
  });
  it("says plainly how it went", () => {
    const kept: Step = { at: "kept", why: "", retry: false }, unsent: Step = { at: "unsent", error: "", unsure: false };
    expect(endWords(countOf({ x: kept }))).toBe("Nothing was handed over.");
    expect(endWords(countOf({ x: unsent }))).toBe("1 task went without its note.");
    expect(endWords(countOf({ x: { at: "done" }, y: unsent, z: unsent }))).toBe("1 task handed over. 2 tasks went over without their notes.");
  });
});

it("looks for a group only among tasks that one person gave me lately, with something written on them", () => {
  const w = world(ben), now = Date.now();
  const t = (id: string, more: Parameters<typeof w.add>[1]) => w.add(id, { by: asha, commentCount: 1, ...more });
  const tasks = [t("x", {}), t("y", {}), t("bare", { commentCount: 0 }), t("old", { updatedAt: now - 40 * 86_400_000 }), t("own", { by: ben }), t("alone", { by: cy }), t("done", { done: true })];
  expect(groupsFor(tasks, "b", now).map((g) => g.map((x) => x.id))).toEqual([["x", "y"]]);
});
