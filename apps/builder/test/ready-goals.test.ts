// @vitest-environment happy-dom
// Goals, used by a person: how far something is that should go up, go down, or is nearly there.
import { expect, it } from "vitest";
import { desk } from "./readyDesk";

const quarter = () => { const d = new Date(); return `${d.getFullYear()} Q${Math.floor(d.getMonth() / 3) + 1}`; };

// Fewer complaints, 40 a week down to 10, stood at 100% from the first day, and a target of none at all could not be given.
it("goes down to a target from where it began", { timeout: 60_000 }, async () => {
  await desk("goals", async (by) => {
    const goal = by.kept.goals?.add({ goal: "Fewer complaints", quarter: quarter() }).id ?? "";
    await by.press("Key results");
    await by.press("New key result");
    await by.fill({ result: "Complaints a week", goal, now: "40", target: "10" });
    expect(by.kept.results?.all()).toEqual([]);
    expect(by.text("#editor")).toContain("If it should go down, write where it began.");
    await by.fill({ start: "40" });
    expect(by.text("main .list")).toContain("Complaints a week40, from 40 to 100%");
    const id = by.kept.results?.all()[0]?.id ?? "";
    by.kept.results?.update(id, { now: 25 });
    await by.press("Key results");
    expect(by.text("main .list")).toContain("25, from 40 to 1050%");
    // Worse than at the start is no way done.
    by.kept.results?.update(id, { now: 45 });
    await by.press("Key results");
    expect(by.text("main .list")).toContain("45, from 40 to 100%");
    await by.press("New key result");
    await by.fill({ result: "Accidents", goal, now: "4", target: "0" });
    expect(by.text("#editor")).toContain("write where it began if it should go down");
    await by.fill({ start: "4" });
    expect(by.kept.results?.all()).toHaveLength(2);
    // One that only goes up is what it was.
    await by.press("New key result");
    await by.fill({ result: "Letters", goal, now: "5", target: "10", unit: "letters" });
    expect(by.text("main .list")).toContain("Letters5 of 10 letters50%");
  });
});
// 199 of 200 said 100%, with the ring full, though one was still missing.
it("says 100% only once a target is reached", { timeout: 60_000 }, async () => {
  await desk("goals", async (by) => {
    const goal = by.kept.goals?.add({ goal: "Letters", quarter: quarter() }).id ?? "";
    const id = by.kept.results?.add({ result: "Letters sent", goal, now: 199, target: 200 }).id ?? "";
    await by.press("This quarter");
    expect(by.text(".ring")).toBe("99");
    expect(by.text("header")).toContain("99% so far");
    by.kept.results?.update(id, { now: 200 });
    await by.press("This quarter");
    expect(by.text(".ring.full")).toBe("100");
    expect(by.text("header")).toContain("100% so far");
  });
});
