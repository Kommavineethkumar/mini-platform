// A team's first steps: what a list a teammate wrote may hold, whose ticks count, and whose Home it is on.
import { describe, expect, it } from "vitest";
import { DONE_KEPT_MS, LIST_ID, STEPS_MAX, STEPS_MS, cleanSteps, countDone, doneId, doneValue, doneWords, isOn, listValue, moveStep, oldDone, parseDone, parseList, parseStepsBook, putMine, sameSteps, ticked, walkers, type Step } from "./firstSteps";

const step = (id: string, text = id): Step => ({ id, text });
const entry = (id: string, value: unknown, by = "u_asha", at = 1000) => ({ id, value, by, at, seq: 3 });

describe("the list", () => {
  it("keeps each step with its item, and says who wrote it as the Portal does", () => {
    const steps: Step[] = [{ id: "a", text: "Read the brief", item: { app: "dev.mini.notes", key: "n1", title: "Atlas brief", view: "main" } }, step("b", "Say hello")];
    expect(parseList(entry(LIST_ID, listValue(steps, "Asha")))).toMatchObject({ steps, by: { id: "u_asha", name: "Asha" }, seq: 3 });
  });
  it("is one line each, with nothing hidden, nothing twice, and no more than it holds", () => {
    expect(cleanSteps([{ id: "a", text: "  Read\n the​ brief " }, { id: "a", text: "Again" }, { id: "b", text: " " }, { id: "../x", text: "No" }, null, "x"])).toEqual([{ id: "a", text: "Read the brief" }]);
    expect(cleanSteps([{ id: "a", text: "😀".repeat(200) }])[0].text).toBe("😀".repeat(120));
    expect(cleanSteps(Array.from({ length: 30 }, (_, i) => step(`s${i}`))).length).toBe(STEPS_MAX);
  });
  it("leaves out an item that is no address, and keeps the step", () => {
    for (const item of [{ app: "<b>", key: "k", title: "T" }, { app: "dev.mini.notes", title: "T" }, 5]) expect(cleanSteps([{ id: "a", text: "Read", item }])).toEqual([{ id: "a", text: "Read" }]);
  });
  it("is none when it is empty, of another version or under another id", () => {
    for (const e of [entry(LIST_ID, listValue([], "A")), entry(LIST_ID, { v: 2, steps: [step("a")] }), entry("place", listValue([step("a")], "A")), entry(LIST_ID, null)]) expect(parseList(e)).toBeNull();
  });
  it("moves one place, never out of the list, and knows when nothing changed", () => {
    expect(moveStep(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveStep(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(moveStep(["a", "b"], 1, 1)).toEqual(["a", "b"]);
    expect(sameSteps([step("a"), step("new", "")], [step("a")])).toBe(true);
    expect(sameSteps([step("a", "Other")], [step("a")])).toBe(false);
  });
});

describe("the ticks", () => {
  it("are only a person's own word", () => {
    expect(parseDone(entry(doneId("u_ben"), doneValue(["a", "a"], "Ben"), "u_ben"))).toMatchObject({ who: { id: "u_ben", name: "Ben" }, done: ["a"] });
    expect(parseDone(entry(doneId("u_ben"), doneValue(["a"], "Ben"), "u_asha"))).toBeNull();
  });
  it("count for the steps that are on the list now", () => {
    const steps = [step("a"), step("b"), step("c")];
    expect(countDone(steps, ["a", "gone", "c"])).toBe(2);
    expect(ticked(["a"], "b", true)).toEqual(["a", "b"]);
    expect(ticked(["a", "b"], "a", false)).toEqual(["b"]);
    expect([doneWords(0, 3), doneWords(2, 3), doneWords(3, 3), doneWords(1, 1)]).toEqual(["None done yet", "2 of 3 done", "All 3 done", "Done"]);
    const p = (id: string, done: string[], at: number) => ({ who: { id, name: id }, done, at });
    expect(walkers(steps, [p("x", ["a"], 1), p("y", ["gone"], 9), p("z", ["a", "b"], 5)]).map((w) => [w.who.id, w.n])).toEqual([["z", 2], ["x", 1]]);
  });
  it("from long ago go, and nothing else does", () => {
    const now = DONE_KEPT_MS + 5000;
    expect(oldDone([entry(doneId("u_a"), {}, "u_a", 10), entry(doneId("u_b"), {}, "u_b", now), entry(LIST_ID, {}, "u_a", 10), entry("hello-a~b", {}, "u_b", 10)], now).map((e) => e.id)).toEqual([doneId("u_a")]);
  });
});

describe("on whose Home", () => {
  const now = 100 * 864e5, begun = (at: number, done = ["a"]) => ({ who: { id: "u", name: "U" }, done, at });
  it("is whoever was given it here or began it elsewhere, until it is put away or a month has gone", () => {
    expect(isOn(undefined, undefined, now)).toBe(false);
    expect(isOn({ on: now - 1 }, undefined, now)).toBe(true);
    expect(isOn({ on: now - STEPS_MS }, undefined, now)).toBe(false);
    expect(isOn({ on: now, away: true }, begun(now), now)).toBe(false);
    expect(isOn(undefined, begun(now - 1), now)).toBe(true);
    expect(isOn(undefined, begun(now - 1, []), now)).toBe(false);
  });
  it("is remembered for each place, and what is broken is forgotten", () => {
    const book = putMine({}, "p", { on: 5, done: ["a"] });
    expect(parseStepsBook(JSON.parse(JSON.stringify(book)))).toEqual(book);
    expect(parseStepsBook({ p: 1, q: { on: "x" }, r: { on: 2, away: 1 } })).toEqual({ r: { on: 2 } });
    expect(parseStepsBook(null)).toEqual({});
  });
});
