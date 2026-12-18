// A tab that opens in the background is revealed once; opening, restoring or switching scope never counts as "new".
import { describe, expect, it } from "vitest";
import { createNewRowTracker, type TrackedTab } from "./newRows";

const NOW = 1_000_000;
const t = (key: string, extra: Partial<TrackedTab> = {}): TrackedTab => ({ key, ...extra });
const call = (tr: ReturnType<typeof createNewRowTracker>, tabs: TrackedTab[], scopeKey = "w1", now = NOW) => tr.next({ tabs, scopeKey, now });

describe("createNewRowTracker", () => {
  it("only records the first list it sees", () => {
    const tr = createNewRowTracker();
    expect(call(tr, [t("a"), t("b")])).toEqual([]);
  });
  it("returns a key that was never seen, once", () => {
    const tr = createNewRowTracker();
    call(tr, [t("a")]);
    expect(call(tr, [t("a"), t("b")])).toEqual(["b"]);
    expect(call(tr, [t("a"), t("b")])).toEqual([]);
  });
  it("does not return a key that returns after being closed", () => {
    const tr = createNewRowTracker();
    call(tr, [t("a"), t("b")]);
    call(tr, [t("a")]);
    expect(call(tr, [t("a"), t("b")])).toEqual([]);
  });
  it("records a scope change as a new baseline", () => {
    const tr = createNewRowTracker();
    call(tr, [t("a")], "w1");
    expect(call(tr, [t("x"), t("y")], "w2")).toEqual([]);
    expect(call(tr, [t("x"), t("y"), t("z")], "w2")).toEqual(["z"]);
    expect(call(tr, [t("a"), t("x")], "w1")).toEqual([]);
  });
  it("ignores a selected tab and a snoozed tab, and does not offer them later", () => {
    const tr = createNewRowTracker();
    call(tr, [t("a")]);
    expect(call(tr, [t("a"), t("s", { selected: true }), t("z", { snoozed: true })])).toEqual([]);
    expect(call(tr, [t("a"), t("s"), t("z")])).toEqual([]);
  });
  it("ignores a tab with an old openedAt and accepts one without or with a recent one", () => {
    const tr = createNewRowTracker();
    call(tr, [t("a")]);
    expect(call(tr, [t("a"), t("old", { openedAt: NOW - 60_000 })])).toEqual([]);
    expect(call(tr, [t("a"), t("old"), t("fresh", { openedAt: NOW - 2_000 }), t("none")])).toEqual(["fresh", "none"]);
  });
  it("ignores a batch of more than three new tabs", () => {
    const tr = createNewRowTracker();
    call(tr, [t("a")]);
    expect(call(tr, [t("a"), t("b"), t("c"), t("d"), t("e")])).toEqual([]);
    const tr2 = createNewRowTracker();
    call(tr2, [t("a")]);
    expect(call(tr2, [t("a"), t("b"), t("c"), t("d")])).toEqual(["b", "c", "d"]);
  });
});
