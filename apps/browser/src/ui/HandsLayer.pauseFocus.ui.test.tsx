// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { h, render, type ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Tab } from "../core/types";

const deny = vi.hoisted(() => vi.fn((): never => { throw new Error("Unexpected Hands composition action"); }));
const settings = signal({ labsHands: false });
const agentSteps = signal({});
const accessRequests = signal([]);
const grants = signal([]);
let parked = false;
vi.mock("../state", () => ({ settings }));
vi.mock("../live", () => ({ agentSteps }));
vi.mock("../access", () => ({
  accessRequests, grants, accessGranted: deny, answerAccess: deny, revokeAccess: deny,
}));
vi.mock("../mini", () => ({
  mini: {
    context: { workspace: "hands-fixture" },
    activeInterval: () => () => {}, // registering display age creates no actual timer
    ui: { toast: deny, toastError: deny },
  },
}));
vi.mock("../agent", () => ({ pauseAgent: deny, resume: deny, stopAgent: deny, takeOver: deny }));
vi.mock("@mini/sdk", () => { throw new Error("Unexpected SDK in Hands composition"); });
vi.mock("@mini/kit", () => ({
  Icon: () => null,
  Button: ({ onClick, disabled, children, class: css }: { onClick?: (ev: MouseEvent) => void; disabled?: boolean; children?: ComponentChildren; class?: string }) =>
    h("button", { type: "button", disabled, onClick, class: css }, children),
  onMotion: () => () => {}, reducedMotion: () => false, frameHidden: () => parked,
}));

const { HandsLayer } = await import("./HandsLayer");
const { ControlBar } = await import("./ControlBar");
const { handsTracks, noteTarget } = await import("../hands");

// Mirror candidate Main's single ref for these two same-visit siblings.
function Parent({ tab, view }: { tab: Tab; view: string }) {
  const pauseActions = useRef<HTMLDivElement>(null);
  return h("div", {}, [
    h(HandsLayer, { key: "surface", tab, wvId: view, pauseActions }),
    h(ControlBar, { key: "controls", tab, pauseActions }),
  ]);
}

const original: Tab = {
  id: "hands-a", url: "https://hands-a.example.invalid/", title: "Fixture A",
  pinned: false, private: false, agent: true, control: "agent", lastActive: 1,
};
const a = "hands-view-a";
const b = "hands-view-b";
let root: HTMLDivElement;
let outside: HTMLButtonElement;
const cursor = () => root.querySelector<HTMLButtonElement>("button.hands-grab");
const pause = () => [...root.querySelectorAll<HTMLButtonElement>(".agent-bar button")]
  .find(button => button.textContent?.trim() === "Pause");

beforeEach(() => {
  deny.mockClear();
  parked = false;
  vi.stubGlobal("fetch", deny);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  root = document.body.appendChild(document.createElement("div"));
  outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Deliberate outside focus";
});
afterEach(async () => {
  try {
    await act(() => render(null, root));
    settings.value = { labsHands: false };
    expect(deny).not.toHaveBeenCalled();
  } finally {
    root.remove();
    outside.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each(["same", "outside", "new view", "new tab", "parked", "disabled"] as const)(
  "retires the Visible Hands cursor without activating the actual ControlBar Pause (%s)",
  async (transition) => {
    await act(() => {
      settings.value = { labsHands: true };
      render(h(Parent, { tab: original, view: a }), root);
    });
    await act(() => { noteTarget(a, { x: 80, y: 90 }); });
    const old = cursor(), originalPause = pause();
    if (!old || !originalPause) throw new Error("Expected real cursor and actual ControlBar Pause");
    expect(originalPause.disabled).toBe(false);
    expect(originalPause.matches(".ab-actions button.ab-pause")).toBe(true);
    await act(() => old.focus());
    expect(document.activeElement).toBe(old);
    if (transition === "outside") {
      await act(() => outside.focus());
      expect(document.activeElement).toBe(outside);
    }

    const tab = transition === "new tab" ? { ...original, id: "hands-b", url: "https://hands-b.example.invalid/" } : original;
    const view = transition === "new view" ? b : a;
    await act(() => {
      parked = transition === "parked";
      if (transition === "disabled") originalPause.disabled = true;
      settings.value = { labsHands: false };
      if (tab !== original || view !== a) render(h(Parent, { tab, view }), root);
    });
    expect(old.isConnected).toBe(false);
    expect(cursor()).toBeNull();
    expect(handsTracks.value).toEqual({});
    const newPause = pause();
    expect(newPause?.isConnected).toBe(true); // still a real available bar, not just an absent target
    const afterOff = document.activeElement;
    if (transition === "same") {
      expect(newPause).toBe(originalPause);
      expect(afterOff).toBe(originalPause);
    } else if (transition === "outside") {
      expect(afterOff).toBe(outside);
    } else {
      expect(afterOff).not.toBe(newPause);
    }

    parked = false;
    await act(() => { settings.value = { labsHands: true }; });
    expect(cursor()).toBeNull();
    await act(() => { noteTarget(view, { x: 30, y: 40 }); });
    expect(cursor()).not.toBeNull();
    expect(document.activeElement).toBe(afterOff);
  },
);
