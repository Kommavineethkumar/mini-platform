import { describe, expect, it } from "vitest";
import { asksAfter, cleanStep, finishedBy, NEXT_DAYS, NEXT_MAX, offered, parseSteps, STEP_MAX, takeStep, withoutStep, withStep, type NextStep } from "../src/nextSteps";

const NOW = Date.UTC(2026, 5, 3, 10), DAY = 86_400_000;
const step = (id: string, title: string, text: string, at = NOW): NextStep => ({ id, title, step: text, at });
const open = { edited: false, quiet: false, hidden: new Set<string>() };

describe("parseSteps", () => {
  it("keeps what is a step, oldest first, and drops the rest and what is past its days", () => {
    const good = step("a", "Spec", "draft it", NOW - DAY), older = step("b", "", "call", NOW - 3 * DAY);
    expect(parseSteps([good, older, { ...good }, null, 4, { id: "x" }, { ...good, id: "y", step: "  " }, { ...good, id: "z", at: "now" }, step("w", "Old", "gone", NOW - NEXT_DAYS * DAY)], NOW)).toEqual([older, good]);
    expect(parseSteps(undefined, NOW)).toEqual([]);
    expect(parseSteps({ a: 1 }, NOW)).toEqual([]);
    expect(parseSteps([step("l", "Last hour", "still here", NOW - NEXT_DAYS * DAY + 1)], NOW)).toHaveLength(1);
  });
  it("keeps the newest when there are too many", () => {
    const many = Array.from({ length: NEXT_MAX + 3 }, (_, i) => step(`s${i}`, `T${i}`, "x", NOW - 1000 + i));
    expect(parseSteps(many, NOW).map((s) => s.id)[0]).toBe("s3");
    expect(withStep(many.slice(0, NEXT_MAX), step("new", "New", "y"))).toHaveLength(NEXT_MAX);
  });
});

it("cleans a line without cutting a character in half", () => {
  expect(cleanStep("  a \n b ")).toBe("a b");
  expect(cleanStep(`${"a".repeat(STEP_MAX - 1)}😀`)).toBe("a".repeat(STEP_MAX - 1));
});

it("keeps one step for a title, and every one left after a block with none", () => {
  const list = withStep(withStep([], step("a", "Write spec", "one")), step("b", " write  SPEC ", "two"));
  expect(list.map((s) => s.step)).toEqual(["two"]);
  expect(withStep(withStep([], step("a", "", "one")), step("b", "", "two"))).toHaveLength(2);
  expect(withoutStep(list, "nope")).toBe(list);
});

describe("offered", () => {
  const list = [step("a", "Write spec", "draft the risks", NOW - 2), step("b", "Budget", "ask Finance", NOW - 1)];
  it("offers the newest on opening, and the one for the intention once there is one", () => {
    expect(offered(list, "", open)?.id).toBe("b");
    expect(offered(list, "write  spec", { ...open, edited: true })?.id).toBe("a");
    expect(offered(list, "Something else", { ...open, edited: true })).toBeUndefined();
    // The line an earlier block left behind is not the person's own typing.
    expect(offered(list, "Something else", open)?.id).toBe("b");
    expect(offered(list, "ask finance", open)).toBeUndefined();
  });
  it("holds back when quiet, but not the one for the intention, and never offers a hidden one", () => {
    expect(offered(list, "", { ...open, quiet: true })).toBeUndefined();
    expect(offered(list, "Budget", { ...open, quiet: true })?.id).toBe("b");
    expect(offered(list, "Budget", { edited: true, quiet: true, hidden: new Set(["b"]) })).toBeUndefined();
  });
});

describe("the block it goes with", () => {
  const block = { title: "Spec", startedAt: "2026-06-03T09:00:00.000Z", status: "completed", completedAt: new Date(NOW - 60_000).toISOString() };
  it("asks for an hour after a finished block, once", () => {
    expect(asksAfter([], block, NOW)).toBe(true);
    expect(asksAfter([], { ...block, status: "cancelled" }, NOW)).toBe(false);
    expect(asksAfter([], block, NOW + 60 * 60_000)).toBe(false);
    expect(asksAfter([step(block.startedAt, "Spec", "x")], block, NOW)).toBe(false);
    expect(asksAfter([], undefined, NOW)).toBe(false);
  });
  it("is over only when the block begun with it completes", () => {
    const list = takeStep([step("a", "Spec", "x")], "a", block.startedAt);
    expect(finishedBy(list, block)).toHaveLength(1);
    expect(finishedBy(list, { ...block, status: "cancelled" })).toEqual([]);
    expect(finishedBy(list, { ...block, startedAt: "2026-06-03T09:30:00.000Z" })).toEqual([]);
  });
});
