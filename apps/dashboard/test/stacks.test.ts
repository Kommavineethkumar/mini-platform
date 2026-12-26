import { describe, expect, it } from "vitest";
import { placeFromCatalog, removeInstance, sanitizeDoc, setSize } from "../src/core/doc";
import { CHANGED_MS, ChangeLog, MAX_STACK, stackStanding, stripFor, autoFront, dataFacts, frontOf, moveInStack, pinInStack, setStackWhen, stackOf, stackTogether, tidyStacks, unstackAll, unstackOne, wholeOrder, type Facts } from "../src/core/stacks";
import type { Doc, Instance } from "../src/core/types";

const tile = (id: string, o: Partial<Instance> = {}): Instance => ({ id, ref: { t: "builtin", id: "clock" }, size: "m", ...o });
const doc = (...items: Instance[]): Doc => ({ v: 1, items, customs: {}, edited: true, seeded: [] });
const ids = (d: Doc) => d.items.map((i) => i.id);
const inStack = (d: Doc, id: string) => stackOf(d.items, id)?.map((i) => i.id) ?? null;
// 10:00 on a weekday, by this computer's clock: the morning.
const MORNING = new Date(2026, 5, 3, 10, 0).getTime(), EVENING = new Date(2026, 5, 3, 19, 0).getTime();
const content: Facts = { standing: "content" };
const all = (f: Record<string, Facts>) => (id: string) => f[id] ?? content;

describe("making and changing a stack", () => {
  it("puts one widget on another's spot, with its size, last in the stack", () => {
    const d = stackTogether(doc(tile("a", { size: "l" }), tile("b"), tile("c", { size: "s" })), "c", "a");
    expect(ids(d)).toEqual(["a", "c", "b"]);
    expect(inStack(d, "a")).toEqual(["a", "c"]);
    expect(d.items.find((i) => i.id === "c")?.size).toBe("l");
    expect(inStack(d, "b")).toBeNull();
  });
  it("adds to a stack that is there, and holds no more than fits", () => {
    let d = doc(...Array.from({ length: MAX_STACK + 1 }, (_, i) => tile(`t${i}`)));
    for (let i = 1; i < MAX_STACK; i++) d = stackTogether(d, `t${i}`, "t0");
    expect(inStack(d, "t0")).toHaveLength(MAX_STACK);
    expect(stackTogether(d, `t${MAX_STACK}`, "t0")).toBe(d);
  });
  it("takes one out, and a stack left with one widget is a widget again", () => {
    const three = stackTogether(stackTogether(doc(tile("a"), tile("b"), tile("c")), "b", "a"), "c", "a");
    const two = unstackOne(three, "b");
    expect(ids(two)).toEqual(["a", "c", "b"]);
    expect(inStack(two, "a")).toEqual(["a", "c"]);
    const none = unstackOne(two, "c");
    expect(none.items.every((i) => i.stack === undefined)).toBe(true);
    expect(unstackAll(three, "c").items.every((i) => i.stack === undefined)).toBe(true);
  });
  it("removing a widget tidies its stack, and a new size is the whole spot's", () => {
    const d = stackTogether(doc(tile("a"), tile("b")), "b", "a");
    expect(removeInstance(d, "b").items).toEqual([tile("a")]);
    expect(setSize(d, "b", "l").items.map((i) => i.size)).toEqual(["l", "l"]);
  });
  it("keeps one pin a stack, a part of the day for each widget, and an order", () => {
    let d = stackTogether(stackTogether(doc(tile("a"), tile("b"), tile("c")), "b", "a"), "c", "a");
    d = pinInStack(pinInStack(d, "a", true), "c", true);
    expect(d.items.filter((i) => i.stackPin).map((i) => i.id)).toEqual(["c"]);
    expect(pinInStack(d, "c", false).items.some((i) => i.stackPin)).toBe(false);
    expect(setStackWhen(d, "b", "evening").items.find((i) => i.id === "b")?.stackWhen).toBe("evening");
    expect(inStack(moveInStack(d, "c", -1), "a")).toEqual(["a", "c", "b"]);
    expect(moveInStack(d, "a", -1)).toBe(d);
  });
  it("moves a whole stack when the widget in front is moved", () => {
    const d = stackTogether(doc(tile("a"), tile("b"), tile("x"), tile("y")), "b", "a");
    expect(wholeOrder(d.items, ["x", "b", "y"])).toEqual(["x", "a", "b", "y"]);
  });
  it("puts a widget from the catalog on the cell it was dropped on, whatever waits behind a stack", () => {
    // Two spots in the first row: a stack of three (medium) and x. A drop on the second row's first cell goes after x.
    const three = stackTogether(stackTogether(doc(tile("a"), tile("b"), tile("c"), tile("x"), tile("y")), "b", "a"), "c", "a");
    const r = placeFromCatalog(three, { app: "dev.app", widget: "w", size: "m", cell: { col: 2, row: 0 }, cols: 4 });
    expect(r.placed && r.doc.items.map((i) => (i.ref.t === "app" ? "new" : i.id))).toEqual(["a", "b", "c", "new", "x", "y"]);
    const first = placeFromCatalog(three, { app: "dev.app", widget: "w", size: "m", cell: { col: 0, row: 0 }, cols: 4 });
    expect(first.placed && first.doc.items[0].ref.t).toBe("app");
  });
  it("reads back only what is valid, and survives a round trip", () => {
    const d = pinInStack(setStackWhen(stackTogether(doc(tile("a"), tile("b")), "b", "a"), "a", "morning"), "b", true);
    expect(sanitizeDoc(JSON.parse(JSON.stringify(d)))?.items).toEqual(d.items);
    const odd = sanitizeDoc({ items: [{ ...tile("a"), stack: "s 1", stackPin: true }, { ...tile("b"), stack: "lonely", stackWhen: "night" }] });
    expect(odd?.items).toEqual([tile("a"), tile("b")]);
    expect(tidyStacks([tile("a")])).toEqual([tile("a")]);
  });
});

describe("which widget is in front", () => {
  const members = [tile("a", { stack: "s" }), tile("b", { stack: "s" }), tile("c", { stack: "s" })];
  it("is the first when nothing sets them apart", () => {
    expect(autoFront(members, all({}), MORNING)).toEqual({ id: "a", why: "order" });
  });
  it("is one with something to show before one that is empty, loading or failed", () => {
    expect(autoFront(members, all({ a: { standing: "error" }, b: { standing: "empty" } }), MORNING)).toEqual({ id: "c", why: "content" });
    expect(autoFront(members, all({ a: { standing: "error" }, b: { standing: "empty" }, c: { standing: "loading" } }), MORNING).id).toBe("b");
  });
  it("is one with something due now, then one set for this part of the day, then one that just changed", () => {
    const timed = members.map((m) => (m.id === "b" ? { ...m, stackWhen: "evening" as const } : m));
    expect(autoFront(timed, all({ c: { standing: "content", changedAt: EVENING - 1000 } }), EVENING)).toEqual({ id: "b", why: "time" });
    expect(autoFront(timed, all({ c: { standing: "content", changedAt: MORNING - 1000 } }), MORNING)).toEqual({ id: "c", why: "changed" });
    expect(autoFront(timed, all({ c: { standing: "content", changedAt: MORNING - CHANGED_MS - 1 } }), MORNING).id).toBe("a");
    expect(autoFront(timed, all({ a: { standing: "content", now: true } }), EVENING)).toEqual({ id: "a", why: "now" });
    // Nothing to show: its part of the day does not bring an empty widget in front of a full one.
    expect(autoFront(timed, all({ b: { standing: "empty" } }), EVENING).id).toBe("a");
  });
  it("is the pinned one, whatever the others say", () => {
    const pinned = members.map((m) => (m.id === "c" ? { ...m, stackPin: true } : m));
    expect(autoFront(pinned, all({ a: { standing: "content", now: true }, c: { standing: "error" } }), MORNING)).toEqual({ id: "c", why: "pinned" });
  });
  it("stays on the one picked by hand until the stack has a new reason", () => {
    const flip = { id: "b", auto: "a" };
    expect(frontOf(members, all({}), MORNING, flip)).toEqual({ id: "b", why: "chosen", auto: "a" });
    expect(frontOf(members, all({ c: { standing: "content", now: true } }), MORNING, flip)).toEqual({ id: "c", why: "now", auto: "c" });
    expect(frontOf(members, all({}), MORNING, { id: "gone", auto: "a" }).id).toBe("a");
  });
});

describe("a stack as a whole", () => {
  const members = [tile("a", { stack: "s" }), tile("b", { stack: "s" })];
  it("keeps the widget the person is using in front, unless they flipped away from it", () => {
    const f = all({ a: { standing: "empty" } });
    expect(frontOf(members, f, MORNING).id).toBe("b");
    expect(frontOf(members, f, MORNING, null, "a")).toEqual({ id: "a", why: "held", auto: "b" });
    expect(frontOf(members, f, MORNING, { id: "b", auto: "b" }, "a").id).toBe("b");
    expect(frontOf(members, f, MORNING, null, "gone").id).toBe("b");
  });
  it("knows when all of it is loading, or empty", () => {
    expect(stackStanding(members, all({ a: { standing: "loading" }, b: { standing: "loading" } }))).toBe("loading");
    expect(stackStanding(members, all({ a: { standing: "empty" }, b: { standing: "empty" } }))).toBe("empty");
    expect(stackStanding(members, all({ a: { standing: "empty" }, b: { standing: "error" } }))).toBe("mixed");
  });
  it("gives the strip a layout for each size", () => {
    expect(stripFor("s")).toEqual({ arrows: false, pin: false, reason: false });
    expect(stripFor("m")).toEqual({ arrows: true, pin: true, reason: false });
    expect(stripFor("l").reason && stripFor("xl").reason).toBe(true);
  });
});

describe("what a widget's data says", () => {
  it("knows empty from full", () => {
    expect(dataFacts({ kind: "empty", empty: { text: "Nothing due" } }, MORNING).empty).toBe(true);
    expect(dataFacts({ kind: "list", items: [] }, MORNING).empty).toBe(true);
    expect(dataFacts({ kind: "list", items: [{ title: "Call" }] }, MORNING)).toEqual({ empty: false, now: false });
    expect(dataFacts({ kind: "metric", value: 0 }, MORNING).empty).toBe(false);
    expect(dataFacts(null, MORNING).empty).toBe(true);
  });
  it("knows what is due within the hour, running, or marked as needing care", () => {
    expect(dataFacts({ kind: "list", items: [{ title: "Call", endsAt: MORNING + 20 * 60_000 }] }, MORNING).now).toBe(true);
    expect(dataFacts({ kind: "list", items: [{ title: "Call", endsAt: MORNING + 3 * 3_600_000 }] }, MORNING).now).toBe(false);
    expect(dataFacts({ kind: "list", items: [{ title: "Timer", since: MORNING - 5000 }] }, MORNING).now).toBe(true);
    expect(dataFacts({ kind: "list", items: [{ title: "Late", tint: "danger" }] }, MORNING).now).toBe(true);
    expect(dataFacts({ kind: "metric", value: 3, endsAt: MORNING + 60_000 }, MORNING).now).toBe(true);
  });
  it("notices a change, but not the first sight or the same words read again", () => {
    const log = new ChangeLog();
    expect(log.note("a", { kind: "metric", value: 1, updatedAt: 1 }, 100)).toBeUndefined();
    expect(log.note("a", { kind: "metric", value: 1, updatedAt: 2 }, 200)).toBeUndefined();
    expect(log.note("a", { kind: "metric", value: 2, updatedAt: 3 }, 300)).toBe(300);
    expect(log.note("a", undefined, 400)).toBe(300);
  });
});
