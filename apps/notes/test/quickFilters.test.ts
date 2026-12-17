import { describe, expect, it } from "vitest";
import { hasOpenTasks, openTaskCount, matchesQuick, quickCounts, quickParam } from "../src/quickFilters";

const a = { pinned: true, text: "Plan\n- [x] done" };
const b = { pinned: false, text: "Shop\n- [ ] milk" };
const c = { pinned: false, text: "Code\n```\n- [ ] not a task\n```" };

describe("quick filters", () => {
  it("finds notes with a task still to do, not inside code", () => {
    expect(hasOpenTasks(a.text)).toBe(false);
    expect(hasOpenTasks(b.text)).toBe(true);
    expect(hasOpenTasks(c.text)).toBe(false);
  });
  it("filters and counts", () => {
    expect([a, b, c].filter((n) => matchesQuick(n, "pinned"))).toEqual([a]);
    expect([a, b, c].filter((n) => matchesQuick(n, "tasks"))).toEqual([b]);
    expect([a, b, c].filter((n) => matchesQuick(n, null))).toHaveLength(3);
    expect(quickCounts([a, b, c])).toEqual({ pinned: 1, tasks: 1 });
  });

  it("counts open tasks for a row", () => {
    expect(openTaskCount(a.text)).toBe(0);
    expect(openTaskCount("- [ ] one\n- [ ] two\n- [x] done")).toBe(2);
    expect(openTaskCount(c.text)).toBe(0);
  });

  it("reads a deep link's filter param", () => {
    expect(quickParam("pinned")).toBe("pinned");
    expect(quickParam("tasks")).toBe("tasks");
    expect(quickParam("all")).toBe(null);
    expect(quickParam(3)).toBe(null);
  });
});
