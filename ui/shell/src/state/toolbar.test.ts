import { describe, expect, it, vi } from "vitest";

// toolbar.ts imports the store, which reads `location` when it loads; the tests run in node, so the store and its neighbours are stubbed.
vi.mock("./store", async () => {
  const { signal, computed } = await import("@preact/signals");
  return {
    appById: computed(() => new Map()), eventTaps: new Set(), focusedId: signal(null), isRuntimeWindow: false,
    layout: signal({ mode: 1, items: [] }), maxPanes: signal(3), sidebarMode: signal("full"), toast: () => {}, winW: signal(1200),
  };
});
vi.mock("../api/client", () => ({ api: {}, explain: (e: unknown) => String(e) }));
vi.mock("../frame/bridge", () => ({ callFrame: async () => ({}), frameById: () => undefined, tapFrameMessages: () => {} }));
vi.mock("./audience", async () => ({ lockedNow: (await import("@preact/signals")).signal(false) }));
vi.mock("./themePack", async () => {
  const { signal } = await import("@preact/signals");
  return { packFrame: signal("classic"), packFieldPlace: signal("top") };
});

const { frameTier, hostedIds } = await import("./toolbar");

const col = (id: string, hasState: boolean) => ({ id, hasState });

describe("hostedIds", () => {
  it("pane: two panes, one with a toolbar, hosts that one", () => {
    expect(hostedIds("pane", [col("a", true), col("b", false)], null, null)).toEqual(["a"]);
  });
  it("pane: three panes all with a toolbar host all three", () => {
    expect(hostedIds("pane", [col("a", true), col("b", true), col("c", true)], "b", null)).toEqual(["a", "b", "c"]);
  });
  it("focused: the focused pane when it has a toolbar", () => {
    expect(hostedIds("focused", [col("a", true), col("b", true)], "b", "a")).toEqual(["b"]);
  });
  it("focused: else the previous owner", () => {
    expect(hostedIds("focused", [col("a", true), col("b", true), col("c", false)], "c", "b")).toEqual(["b"]);
  });
  it("focused: else the first pane with a toolbar", () => {
    expect(hostedIds("focused", [col("a", false), col("b", true), col("c", true)], null, "gone")).toEqual(["b"]);
  });
  it("focused: nothing when no pane has a toolbar", () => {
    expect(hostedIds("focused", [col("a", false)], "a", null)).toEqual([]);
  });
  it("none hosts nothing", () => {
    expect(hostedIds("none", [col("a", true)], "a", "a")).toEqual([]);
  });
  it("classic: one pane with a toolbar owns the band", () => {
    expect(hostedIds("classic", [col("a", true)], null, null, true)).toEqual(["a"]);
  });
  it("classic: two panes with multipane off own nothing", () => {
    expect(hostedIds("classic", [col("a", true), col("b", true)], "a", null, false)).toEqual([]);
  });
  it("classic: two panes with multipane on, the focused one with a toolbar owns the band", () => {
    expect(hostedIds("classic", [col("a", true), col("b", true)], "b", null, true)).toEqual(["b"]);
  });
});

describe("frameTier", () => {
  it("turns off into the smallest tier and leaves the others alone", () => {
    expect(frameTier("off")).toBe("tight");
    expect(frameTier("tight")).toBe("tight");
    expect(frameTier("compact")).toBe("compact");
    expect(frameTier("full")).toBe("full");
  });
});
