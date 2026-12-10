import { describe, expect, it } from "vitest";
import { PEEK_DELAY_MS, edgeRevealBlock, peekEdge } from "./sidebarPeekModel";

const calm = { setting: true, locked: false, presenting: false, glance: false };

describe("edgeRevealBlock", () => {
  it("lets the pointer reveal the sidebar when nothing is in the way", () => {
    expect(edgeRevealBlock(calm)).toBeNull();
  });
  it("names each reason, the setting first", () => {
    expect(edgeRevealBlock({ ...calm, setting: false })).toBe("off");
    expect(edgeRevealBlock({ ...calm, locked: true })).toBe("locked");
    expect(edgeRevealBlock({ ...calm, presenting: true })).toBe("presenting");
    expect(edgeRevealBlock({ ...calm, glance: true })).toBe("glance");
    expect(edgeRevealBlock({ setting: false, locked: true, presenting: true, glance: true })).toBe("off");
    expect(edgeRevealBlock({ ...calm, locked: true, presenting: true })).toBe("locked");
  });
});

describe("peekEdge", () => {
  it("is the left edge unless the layout runs right to left", () => {
    expect(peekEdge("ltr")).toBe("left");
    expect(peekEdge("")).toBe("left");
    expect(peekEdge(null)).toBe("left");
    expect(peekEdge(undefined)).toBe("left");
    expect(peekEdge("auto")).toBe("left");
    expect(peekEdge("rtl")).toBe("right");
    expect(peekEdge(" RTL ")).toBe("right");
  });
});

it("waits a short moment before revealing", () => {
  expect(PEEK_DELAY_MS).toBeGreaterThan(0);
  expect(PEEK_DELAY_MS).toBeLessThanOrEqual(300);
});
