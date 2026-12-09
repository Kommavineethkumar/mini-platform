// Visible hands (Labs): the layer follows the switch while it is mounted, both directions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
vi.mock("../agent", () => ({ pauseAgent: vi.fn(async () => {}) }));

const { HandsLayer } = await import("./HandsLayer");
const H = await import("../hands");

const tab = { id: "ag", url: "https://a.example/", title: "A", group: null, pinned: false, private: false, agent: true, control: "agent", paused: false } as unknown as Tab;
let root: HTMLElement;
const flip = async (on: boolean) => { await act(() => { settings.value = { ...DEFAULT_SETTINGS, labsHands: on }; }); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  settings.value = { ...DEFAULT_SETTINGS };
  H.handsTracks.value = {}; H.grabbedAt.value = {};
});
afterEach(() => { render(null, root); root.remove(); });

describe("flipping the switch with the layer mounted", () => {
  it("on: the cursor appears as a press target with an accessible name; off: it goes", async () => {
    await act(() => { render(h(HandsLayer, { tab, wvId: "wv1" }), root); });
    expect(root.querySelector("[data-testid=hands-layer]")).toBeNull();
    await flip(true);
    await act(() => { H.noteTarget("wv1", { x: 10, y: 10 }); H.noteTarget("wv1", { x: 80, y: 90 }); });
    expect(root.querySelector("button.hands-grab")?.getAttribute("aria-label")).toContain("pause the agent");
    expect(root.querySelectorAll(".hands-trail").length).toBeGreaterThan(0);
    await flip(false);
    expect(root.querySelector("[data-testid=hands-layer]")).toBeNull();
    expect(H.handsTracks.value).toEqual({});
  });

  it("off then on again: the old cursor does not come back", async () => {
    await flip(true);
    await act(() => { render(h(HandsLayer, { tab, wvId: "wv1" }), root); });
    await act(() => { H.noteTarget("wv1", { x: 10, y: 10 }); });
    expect(root.querySelector("button.hands-grab")).not.toBeNull();
    await flip(false);
    await flip(true);
    expect(root.querySelector("button.hands-grab")).toBeNull();
  });

  it("off: the hint of an earlier grab is gone and does not return when switched on", async () => {
    await flip(true);
    await act(() => { render(h(HandsLayer, { tab: { ...tab, paused: true, control: "person" } as Tab, wvId: "wv1" }), root); });
    await act(() => { H.markGrabbed("ag"); });
    expect(root.querySelector(".hands-hint")).not.toBeNull();
    await flip(false);
    expect(root.querySelector(".hands-hint")).toBeNull();
    await flip(true);
    expect(root.querySelector(".hands-hint")).toBeNull();
  });
});
