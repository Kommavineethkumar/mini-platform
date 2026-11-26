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

const { hostedIds } = await import("./toolbar");
const { bandOwner } = await import("@mini/types/toolbar");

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
  it("classic is bandOwner", () => {
    const cases: [ReturnType<typeof col>[], string | null, string | null, boolean][] = [
      [[col("a", true)], null, null, true],
      [[col("a", true), col("b", true)], "b", null, true],
      [[col("a", true), col("b", true)], null, "b", true],
      [[col("a", true), col("b", true)], "a", null, false],
      [[col("a", false), col("b", false)], null, null, true],
    ];
    for (const [cols, f, p, m] of cases) {
      const o = bandOwner(cols, f, p, m);
      expect(hostedIds("classic", cols, f, p, m)).toEqual(o ? [o] : []);
    }
  });
});
