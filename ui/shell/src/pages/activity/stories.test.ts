import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "@mini/types";
import { BREAK_MS, didWhat, isOpen, lengthOf, outcomeWords, runMarks, storiesOf, stripOf, toneOf, withOpen } from "./stories";
import { readView } from "./view";

const T = 1_800_000_000_000;
const you: ActivityEvent["actor"] = { kind: "user" }, run = (id: string): ActivityEvent["actor"] => ({ kind: "agent", runId: id, appId: "dev.mini.agent" });
let n = 0;
const firstJob = (events: ActivityEvent[]) => { const [job] = storiesOf(events); if (!job) throw new Error("no job"); return job; };
const ev = (ago: number, actor: ActivityEvent["actor"], appId: string, o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id: `e${++n}`, at: T - ago, actor, appId, kind: "action.invoke", summary: "Did it", result: "ok", detail: {}, ...o });

describe("the log as jobs", () => {
  it("keeps every event of a run together, whatever happened in between, with the person's answers to it", () => {
    const log = [ev(0, run("r1"), "notes"), ev(1000, you, "board"), ev(2000, you, "vault", { task: "r1", kind: "request.decided", detail: { decision: "deny" } }), ev(3 * BREAK_MS, run("r1"), "files"), ev(4 * BREAK_MS, run("r2"), "files")];
    const jobs = storiesOf(log);
    expect(jobs.map((j) => [j.task, j.events.length])).toEqual([["r1", 3], [undefined, 1], ["r2", 1]]);
    expect(jobs[0]?.actor).toEqual(run("r1"));
    expect(jobs[0]?.counts).toEqual({ ok: 2, asked: 0, denied: 1, failed: 0 });
    // Nothing of the log is left out.
    expect(jobs.reduce((a, j) => a + j.events.length, 0)).toBe(log.length);
  });
  it("splits what one did in one app where a long break is, and never by what others did meanwhile", () => {
    const jobs = storiesOf([ev(0, you, "notes"), ev(500, you, "board"), ev(BREAK_MS, you, "notes"), ev(2 * BREAK_MS + 1, you, "notes")]);
    expect(jobs.map((j) => [j.appId, j.events.length])).toEqual([["notes", 2], ["board", 1], ["notes", 1]]);
  });
  it("says how a step went: refused is not failed", () => {
    expect(toneOf(ev(0, you, "a", { result: "error" }))).toBe("failed");
    expect(toneOf(ev(0, you, "a", { result: "denied" }))).toBe("denied");
    expect(toneOf(ev(0, you, "a", { result: "ok", detail: { decision: "deny" } }))).toBe("denied");
    expect(outcomeWords({ ok: 9, asked: 0, denied: 1, failed: 2 }).map((o) => o.text)).toEqual(["2 did not work", "1 not allowed"]);
    expect(outcomeWords({ ok: 9, asked: 0, denied: 0, failed: 0 })).toEqual([]);
  });
  it("draws a long job's strip in a few marks, oldest first, and loses no failure", () => {
    const events = Array.from({ length: 500 }, (_, i) => ev(i, you, "a", i === 499 ? { result: "error" } : {}));
    const strip = stripOf(events, 48);
    expect(strip).toHaveLength(48);
    expect(strip[0]).toBe("failed");
    expect(strip.filter((t) => t !== "ok")).toHaveLength(1);
  });
  it("stays open while newer and older events of the same job arrive", () => {
    const a = ev(1000, you, "notes"), b = ev(2000, you, "notes");
    const open = withOpen(firstJob([a, b]), new Set(), true);
    const grown = firstJob([ev(0, you, "notes"), a, b, ev(3000, you, "notes")]);
    expect(isOpen(grown, open)).toBe(true);
    expect(isOpen(grown, withOpen(grown, open, false))).toBe(false);
  });
  it("sums up what was done and how long it took", () => {
    const events = [ev(0, you, "a", { summary: "B" }), ev(1, you, "a", { summary: "A" }), ev(2, you, "a", { summary: "A" }), ev(3, you, "a", { summary: "C" })];
    expect(didWhat(events, (e) => e.summary, 2)).toEqual({ shown: [{ line: "A", times: 2 }, { line: "C", times: 1 }], more: 1 });
    expect([lengthOf(2000), lengthOf(40_000), lengthOf(6 * 60_000), lengthOf(65 * 60_000), lengthOf(2 * 3_600_000)]).toEqual([undefined, "40 sec", "6 min", "1 h 5 min", "2 h"]);
  });
  it("takes only a title and a state from the Agent's answer", () => {
    const marks = runMarks({ runs: [{ id: "r1", title: " Plan \n the trip ", status: "running", prompt: "secret" }, { id: "r2", status: "nonsense" }, null, { title: "no id" }] });
    expect([...marks]).toEqual([["r1", { title: "Plan the trip", state: "going" }], ["r2", {}]]);
    expect(runMarks("no").size).toBe(0);
  });
  it("opens as the link says", () => { expect(readView("tasks")).toBe("tasks"); expect(readView("nonsense")).toBe("list"); });
});
