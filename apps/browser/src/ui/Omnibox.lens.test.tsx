// Engine as a lens (Labs) in the address field: with a lens the field wears the engine's ring and the ring's mark replaces the
// plain engine badge; it pulses once when the lens turns on the same tab; without one the field is as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { Tab } from "../core/types";
import type { LensView } from "../lens";

vi.mock("../state", () => ({ tabs: signal({ tabs: [], groups: [] }), history: signal([]), bookmarks: signal({ items: [], folders: [] }), settings: signal({ searchEngine: "web" }), searchChoice: signal("web") }));
vi.mock("../tabActions", () => ({ useOcclusion: vi.fn() }));
vi.mock("./common", () => ({ SiteTile: () => null }));
vi.mock("./AskMarks", () => ({ TaskMarks: () => null }));
vi.mock("./EngineLens", () => ({ LensRing: ({ view }: { view: LensView }) => h("button", { "data-testid": "lens-ring" }, view.name) }));
const { Omnibox } = await import("./Omnibox");

const noop = () => {};
const tab = { id: "a", url: "https://huddle.example/", title: "Huddle", lastActive: 1 } as unknown as Tab;
const view = (kind: LensView["kind"], name: string): LensView => ({ kind, name, here: name, why: "", only: false });
let root: HTMLDivElement;
const show = (lens?: LensView, t = tab) => act(async () => render(h(Omnibox, { tab: t, engineBadge: "Chromium", lens, onLens: noop, onGo: noop, onBeside: noop, onAsk: noop, onSwitch: noop, onSite: noop }), root));
const field = () => root.querySelector(".omni-field")!;

beforeEach(() => { vi.useFakeTimers(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); });

describe("Omnibox with the engine lens", () => {
  it("is unchanged without a lens: the plain badge, no ring", async () => {
    await show(undefined);
    expect(field().classList.contains("lens")).toBe(false);
    expect(root.querySelector(".omni-eng")?.textContent).toBe("Chromium");
    expect(root.querySelector("[data-testid=lens-ring]")).toBeNull();
  });

  it("wears the engine's ring and shows the ring's mark instead of the badge", async () => {
    await show(view("chromium", "Chromium"));
    expect(field().classList.contains("lens-chromium")).toBe(true);
    expect(root.querySelector("[data-testid=lens-ring]")?.textContent).toBe("Chromium");
    expect(root.querySelector(".omni-eng")).toBeNull();
  });

  it("pulses once when the lens turns on the same tab, not when another tab is shown", async () => {
    await show(view("builtin", "Built-in"));
    await show(view("chromium", "Chromium"));
    expect(field().classList.contains("lens-turn")).toBe(true);
    await act(async () => { vi.advanceTimersByTime(800); });
    expect(field().classList.contains("lens-turn")).toBe(false);
    await show(view("builtin", "Built-in"), { ...tab, id: "b" } as Tab);
    expect(field().classList.contains("lens-turn")).toBe(false);
  });
});
