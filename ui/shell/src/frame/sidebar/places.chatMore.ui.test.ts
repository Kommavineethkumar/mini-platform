// @vitest-environment happy-dom
// Pins as places, more places in one pinned Agent chat (design hub sidebar.html#places: "Two pins on one page are two
// different places."): the Agent offers each other place it keeps in a pinned chat as `place:<id>` ("Back to Ring buffers, the
// reply to message 3"), or `movedPlace:<id>` when the message is gone (apps/agent/test/chat-place.more.test.tsx). The Places
// section lists each under the chat, opens it on a press, forgets it with Undo, and unpinning the chat offers Undo when the
// Agent kept the place. Rides on Gravity's switch.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SbEntry } from "../../state/sidebarModel";
import { must } from "../../testSupport";

const state = vi.hoisted(() => ({
  entries: null as unknown as { value: SbEntry[] }, folded: null as unknown as { value: ReadonlySet<string> },
  toasts: [] as { text: string; o: { action?: string; onAction?: () => void; undo?: boolean } }[],
}));
vi.mock("../../state/sidebar", async () => {
  const { signal: sig } = await import("@preact/signals");
  state.entries = sig<SbEntry[]>([]);
  state.folded = sig<ReadonlySet<string>>(new Set(["open:places"]));
  return {
    sidebarLayoutEntries: state.entries, folded: state.folded, now: sig(1_000_000), appName: (a: string) => a,
    toggleFold: (k: string) => { const s = new Set(state.folded.value); if (s.has(k)) s.delete(k); else s.add(k); state.folded.value = s; },
  };
});
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ done: true })) }));
vi.mock("../../state/store", async (orig) => ({
  ...(await orig<typeof import("../../state/store")>()),
  toast: vi.fn((text: string, o = {}) => { state.toasts.push({ text, o }); return state.toasts.length; }),
}));

import { placesOf, placeStatus } from "../../state/places";
import { labGravity } from "../../state/labSignals";
import { sidebarCommand } from "./commands";
import { PlacesSection } from "./Places";

const chat = (): SbEntry => ({
  appId: "dev.mini.agent", id: "c1", kind: "chat", title: "Ring buffers",
  actions: [
    { id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" },
    { id: "addPlace", label: "Keep another place in this chat" },
    { id: "place:p1", label: "Back to Ring buffers, the reply to message 3" },
    { id: "movedPlace:p2", label: "Forget the moved place Ring buffers, a message now gone" },
    { id: "archive", label: "Archive" },
  ],
});

describe("more places in one pinned chat", () => {
  let root: HTMLElement;
  const show = () => act(() => { render(h(PlacesSection, {}), root); });
  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    vi.mocked(sidebarCommand).mockClear(); labGravity.value = true; state.toasts.length = 0;
    state.entries.value = [chat()];
  });
  afterEach(() => { render(null, root); root.remove(); });

  it("lists each after the chat's first place, with its own state, way back and way to forget", () => {
    expect(placesOf([chat()]).map((p) => [p.name, placeStatus(p), p.open, p.remove])).toEqual([
      ["Ring buffers", "Spot kept", "place", "unpin"],
      ["Ring buffers, the reply to message 3", "Spot kept", "place:p1", "forgetPlace:p1"],
      ["Ring buffers, a message now gone", "Spot moved", null, "forgetPlace:p2"],
    ]);
    expect(placesOf([{ ...chat(), private: true }])).toEqual([]);
  });

  it("opens the one pressed, and forgets one only on its own press, with Undo", async () => {
    await show();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    const rows = root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-r");
    await act(async () => { must(rows[1], "second row").click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([
      [expect.objectContaining({ id: "c1" }), "activate"], [expect.objectContaining({ id: "c1" }), "action", { action: "place:p1" }],
    ]);
    const x = must(root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-x")[1], "second forget button");
    expect(x.getAttribute("title")).toBe("Forget this place (its other places stay)");
    await act(async () => { x.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls.at(-1)).toEqual([expect.objectContaining({ id: "c1" }), "action", { action: "forgetPlace:p1" }]);
    expect(state.toasts[0]).toMatchObject({ text: "Forgot the place Ring buffers, the reply to message 3.", o: { action: "Undo", undo: true } });
    await act(async () => { must(must(state.toasts[0], "toast").o.onAction, "Undo")(); });
    expect(vi.mocked(sidebarCommand).mock.calls.at(-1)).toEqual([expect.objectContaining({ id: "c1" }), "action", { action: "restorePlace:p1" }]);
  });

  it("unpinning the chat offers Undo when the Agent kept the place, and Undo asks for it back", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ done: true, undo: "undoPlace" });
    await show();
    await act(async () => { must(root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-x")[0], "first remove button").click(); });
    expect(vi.mocked(sidebarCommand).mock.calls.at(-1)).toEqual([expect.objectContaining({ id: "c1" }), "action", { action: "unpin" }]);
    expect(state.toasts[0]).toMatchObject({ text: "“Ring buffers” is no longer a place.", o: { action: "Undo", undo: true } });
    await act(async () => { must(must(state.toasts[0], "toast").o.onAction, "Undo")(); });
    expect(vi.mocked(sidebarCommand).mock.calls.at(-1)).toEqual([expect.objectContaining({ id: "c1" }), "action", { action: "undoPlace" }]);
    // Switched off with the toast up: Undo sends nothing more.
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ done: true, undo: "undoPlace" });
    await act(async () => { must(root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-x")[0], "first remove button").click(); });
    const calls = vi.mocked(sidebarCommand).mock.calls.length;
    labGravity.value = false;
    await act(async () => { must(must(state.toasts[1], "second toast").o.onAction, "Undo")(); });
    expect(vi.mocked(sidebarCommand).mock.calls.length).toBe(calls);
    labGravity.value = true;
  });
});
