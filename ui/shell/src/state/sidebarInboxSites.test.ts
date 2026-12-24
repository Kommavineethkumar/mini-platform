import { describe, expect, it } from "vitest";
import { buildInbox, isLayout, type SbEntry } from "./sidebarModel";

const entry = (id: string, props: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...props });

describe("inbox layout", () => {
  it("recognizes saved layouts without accepting unknown values", () => {
    expect(["browser", "day", "stacks", "zero"].every(isLayout)).toBe(true);
    expect(isLayout("rail")).toBe(false);
    // A layout Mini had until 2026-12-24; whoever saved it gets Classic (sidebarLayoutGone.test.ts).
    expect(isLayout("sites")).toBe(false);
  });
  it("separates snoozed items without closing them and sorts by return time", () => {
    const open = entry("open"), later = entry("later", { snoozedUntil: 300 }), sooner = entry("sooner", { snoozedUntil: 200 });
    const model = buildInbox([later, open, sooner], 100);
    expect(model.open).toEqual([open]);
    expect(model.later).toEqual([sooner, later]);
    expect(buildInbox([later, open, sooner], 300).open).toHaveLength(3);
  });
});
