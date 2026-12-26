// @vitest-environment happy-dom
// "In progress": the order, the layout of each kind and the words, without a page.
import { describe, expect, it } from "vitest";
import type { GlanceWork } from "../../state/glanceModel";
import type { ShownEntry } from "../../state/islandActivities";
import { withoutHidden, pinsFirst, pressing } from "../../state/inProgress";
import { cardsOf, figure, footOf, holdOrder, howEnded, layoutOf, ringLeft, sinceWords, stepNow, summary } from "./model";

const T = 1_790_000_000_000, MIN = 60_000;
let seq = 0;
const entry = (id: string, o: Partial<ShownEntry> = {}): ShownEntry => ({ key: `a.b/${id}`, id, appId: "a.b", appName: "Files", kind: "progress", title: id, priority: "normal", stale: false, seq: ++seq, startedSeenAt: T + seq, updatedAt: T, ...o } as ShownEntry);
const run = (key: string, waiting?: true): GlanceWork => ({ key, appId: "x.agent", appName: "Agent", title: key, line: "", canStop: true as const, ...(waiting ? { waiting } : {}) });
const ids = (list: readonly ShownEntry[]) => list.map((a) => a.id);

describe("the order", () => {
  it("is most pressing first: what matters, then what is over soonest; what is out of date and what ended come last", () => {
    const list = [entry("old", { stale: true, priority: "urgent" }), entry("over", { endedAt: T }), entry("late", { kind: "timer", endsAt: T + 9 * MIN }), entry("soon", { kind: "timer", endsAt: T + MIN }), entry("copy"), entry("low", { priority: "low" }), entry("now", { priority: "urgent" })];
    expect(ids(pressing(list, new Set()))).toEqual(["now", "soon", "late", "copy", "low", "old", "over"]);
    expect(ids(pressing(list, new Set(["a.b/low"])))[0]).toBe("low");
  });
  it("in the band something urgent still comes before a pin", () => {
    const list = [entry("now", { priority: "urgent" }), entry("a"), entry("b")];
    expect(ids(pinsFirst(list, new Set(["a.b/b"])))).toEqual(["now", "b", "a"]);
  });
  it("puts a run that waits for the person near the top, and says one app's run once", () => {
    const working = entry("@island", { appId: "x.agent", key: "x.agent/@island", legacy: { state: "working" } });
    const asks = entry("ask", { appId: "core.requests", key: "core.requests/@island", legacy: { state: "needs" } });
    const cards = cardsOf([entry("copy"), working, asks, entry("mine")], [run("r1"), run("r2", true)], new Set(["a.b/mine"]));
    expect(cards.map((c) => c.run?.key ?? c.entry?.id)).toEqual(["mine", "r2", "copy", "r1"]);
    expect(summary(cards)).toBe("4 things going on, 1 waits for you");
  });
  it("keeps the places while somebody is at a card, with new ones last", () => {
    const cards = cardsOf([entry("new"), entry("a"), entry("b")], [], new Set());
    expect(holdOrder(cards, ["a.b/b", "a.b/gone", "a.b/a"]).map((c) => c.key)).toEqual(["a.b/b", "a.b/a", "a.b/new"]);
  });
  it("leaves out an app that may not show any, and only that one", () => {
    const st = { seq: 2, dismissed: {}, items: { "a/x": { appId: "a" }, "b/y": { appId: "b" } } } as never;
    expect(Object.keys(withoutHidden(st, (id) => id !== "a").items)).toEqual(["b/y"]);
    expect(withoutHidden(st, () => true)).toBe(st);
  });
});

describe("a card", () => {
  it("has the layout of what it can show", () => {
    expect([
      entry("x", { progress: 0.4 }), entry("x"), entry("x", { progress: 0.5, steps: { total: 3, done: 1 } }), entry("x", { kind: "timer", endsAt: T }), entry("x", { kind: "timer", startedAt: T }),
      entry("x", { kind: "recording", startedAt: T }), entry("x", { kind: "generic" }), entry("x", { kind: "timer", compact: { text: "Paused" } }), entry("x", { endedAt: T, progress: 1 }),
    ].map(layoutOf)).toEqual(["bar", "bar", "steps", "ring", "clock", "clock", "words", "words", "ended"]);
  });
  it("counts down, and says it to a screen reader without the seconds", () => {
    const a = entry("t", { kind: "timer", startedAt: T, endsAt: T + 10 * MIN });
    expect(figure(a, T + 4 * MIN + 5_000)).toEqual({ text: "5:55", said: "6 minutes left" });
    expect(ringLeft(a, T + 5 * MIN)).toBe(0.5);
    expect([ringLeft(a, T + 11 * MIN), figure(a, T + 11 * MIN).said]).toEqual([0, "Time is up"]);
  });
  it("says how old its words are once they are out of date", () => {
    expect(footOf(entry("x", { stale: true }), T + 5 * MIN)).toBe("Last updated 5 min ago");
    expect([sinceWords(T, T + 20_000), sinceWords(T, T + 125 * MIN)]).toEqual(["just now", "2 h ago"]);
  });
  it("names the step that is going on", () => {
    expect(stepNow({ total: 3, done: 1, labels: ["Copy", "Check", "Tidy up"] })).toBe("Check");
    expect([stepNow({ total: 3, done: 1 }), stepNow({ total: 3, done: 3 })]).toEqual(["Step 2 of 3", "All steps done"]);
  });
});

it("what ended says how, in plain words", () => {
  const e = { key: "a/x", appId: "a", kind: "progress", title: "Copied", endedAt: T, how: "done" } as const;
  expect([e, { ...e, subtitle: "12 files" }, { ...e, tint: "danger" as const }, { ...e, how: "cut" as const }, { ...e, how: "lost" as const }, { ...e, how: "timeUp" as const }].map((x) => howEnded(x).text))
    .toEqual(["Finished", "12 files", "Did not finish", "Mini closed before it finished", "Stopped sending updates", "Time was up"]);
});
