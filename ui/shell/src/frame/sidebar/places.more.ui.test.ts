// @vitest-environment happy-dom
// Pins as places, more places on one page (design hub sidebar.html#places: "Two pins on one page are two different places."):
// the Browser offers each other place it keeps on a pinned tab's page as `place:<id>` ("Back to Bulk API, halfway down"), or
// `movedPlace:<id>` when the page lost it (apps/browser/src/core/place.more.test.ts). The Places section lists each under its
// page's first place, opens it on a press, and forgets it on a press with Undo. Rides on Gravity's switch.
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
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ ok: true })) }));
vi.mock("../../state/store", async (orig) => ({
  ...(await orig<typeof import("../../state/store")>()),
  toast: vi.fn((text: string, o = {}) => { state.toasts.push({ text, o }); return state.toasts.length; }),
}));

import { morePlacesOf, opensPlace, placesOf, placeStatus } from "../../state/places";
import { labGravity } from "../../state/labSignals";
import { sidebarCommand } from "./commands";
import { PlacesSection } from "./Places";

const base = [{ id: "spot", label: "Remember this spot" }, { id: "unpin", label: "Unpin tab" }, { id: "close", label: "Close tab", destructive: true }];
const bulk = (...more: { id: string; label: string }[]): SbEntry => ({
  appId: "browser", id: "a", kind: "tab", title: "Bulk API", url: "https://docs.example/bulk", pinned: true,
  actions: [{ id: "place", label: "Back to where you were" }, ...base, ...more],
});
const two = () => bulk(
  { id: "place:p1", label: "Back to Bulk API, halfway down" },
  { id: "movedPlace:p2", label: "Forget the moved place Bulk API, near the end" },
);

describe("reading more places on one page", () => {
  it("lists each after its page's first place, with its own state, way back and way to forget", () => {
    const ps = placesOf([two()]);
    expect(ps.map((p) => [p.name, placeStatus(p), p.open, p.remove])).toEqual([
      ["Bulk API", "Spot kept", "place", "unpin"],
      ["Bulk API, halfway down", "Spot kept", "place:p1", "forgetPlace:p1"],
      ["Bulk API, near the end", "Spot moved", null, "forgetPlace:p2"],
    ]);
    expect(new Set(ps.map((p) => p.key)).size).toBe(3);
  });

  it("reads nothing from a private, placeholder or unpinned row, or a malformed or repeated id", () => {
    expect(morePlacesOf({ ...two(), private: true })).toEqual([]);
    expect(morePlacesOf({ ...two(), redacted: true })).toEqual([]);
    expect(morePlacesOf({ ...two(), pinned: false })).toEqual([]);
    expect(morePlacesOf(bulk({ id: "place:bad id", label: "Back to X" }), )).toEqual([]);
    expect(morePlacesOf(bulk({ id: "place:p1", label: "Back to X" }, { id: "place:p1", label: "Back to Y" })).map((p) => p.name)).toEqual(["X"]);
    expect(morePlacesOf(bulk({ id: "place:p1", label: "Back to " }))).toEqual([]);
  });

  it("knows which actions go back to a place, so the app is shown first", () => {
    expect(["place", "home", "place:p1"].map(opensPlace)).toEqual([true, true, true]);
    expect(["spot", "forgetPlace:p1", "place:", "place:a b", 3].map(opensPlace)).toEqual([false, false, false, false, false]);
  });
});

describe("the Places section with more places on one page", () => {
  let root: HTMLElement;
  const show = () => act(() => { render(h(PlacesSection, {}), root); });
  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    vi.mocked(sidebarCommand).mockClear(); labGravity.value = true; state.toasts.length = 0;
    state.entries.value = [two()];
  });
  afterEach(() => { render(null, root); root.remove(); });

  it("sets each in under its page and opens the one pressed", async () => {
    await show();
    expect([...root.querySelectorAll(".sb-place .t")].map((n) => n.textContent)).toEqual(["Bulk API", "Bulk API, halfway down", "Bulk API, near the end"]);
    expect([...root.querySelectorAll(".sb-place")].map((n) => n.classList.contains("sb-place-more"))).toEqual([false, true, true]);
    const rows = root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-r");
    await act(async () => { must(rows[1], "second row").click(); });
    await act(async () => { must(rows[2], "third row").click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([
      [expect.objectContaining({ id: "a" }), "activate"], [expect.objectContaining({ id: "a" }), "action", { action: "place:p1" }],
      [expect.objectContaining({ id: "a" }), "activate"], // moved: the tab is shown as it is
    ]);
  });

  it("forgets one on its own press, leaving the pin, with Undo that asks for it back", async () => {
    await show();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    const x = must(root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-x")[1], "second forget button");
    expect(x.getAttribute("aria-label")).toBe("Forget the place Bulk API, halfway down");
    await act(async () => { x.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([[expect.objectContaining({ id: "a" }), "action", { action: "forgetPlace:p1" }]]);
    expect(state.toasts).toHaveLength(1);
    expect(state.toasts[0]).toMatchObject({ text: "Forgot the place Bulk API, halfway down.", o: { action: "Undo", undo: true } });
    await act(async () => { must(must(state.toasts[0], "toast").o.onAction, "Undo action")(); });
    expect(vi.mocked(sidebarCommand).mock.calls.at(-1)).toEqual([expect.objectContaining({ id: "a" }), "action", { action: "restorePlace:p1" }]);
  });

  it("offers no Undo when the Browser refused, and removing the first place still unpins with no toast", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
    await show();
    const xs = root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-x");
    await act(async () => { must(xs[1], "second forget button").click(); });
    expect(state.toasts).toEqual([]);
    await act(async () => { must(xs[0], "first forget button").click(); });
    expect(vi.mocked(sidebarCommand).mock.calls.at(-1)).toEqual([expect.objectContaining({ id: "a" }), "action", { action: "unpin" }]);
    expect(state.toasts).toEqual([]);
  });
});

describe("more places in one pinned note (Notes offers the same ids)", () => {
  const note = (...more: { id: string; label: string }[]): SbEntry => ({
    appId: "notes", id: "n_1", kind: "item", title: "Queue notes",
    actions: [{ id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }, { id: "addPlace", label: "Keep another place in this note" }, ...more],
  });
  const notes = () => note(
    { id: "place:p1", label: "Back to Queue notes, under Durable queues" },
    { id: "movedPlace:p2", label: "Forget the moved place Queue notes, under Ring buffers" },
  );

  it("lists each after the note's first place, and reads none from a private row or an item that is not a place", () => {
    expect(placesOf([notes()]).map((p) => [p.name, placeStatus(p), p.open, p.remove])).toEqual([
      ["Queue notes", "Spot kept", "place", "unpin"],
      ["Queue notes, under Durable queues", "Spot kept", "place:p1", "forgetPlace:p1"],
      ["Queue notes, under Ring buffers", "Spot moved", null, "forgetPlace:p2"],
    ]);
    expect(morePlacesOf({ ...notes(), private: true })).toEqual([]);
    expect(morePlacesOf({ appId: "notes", id: "n_2", kind: "item", title: "Loose", actions: [{ id: "place:p1", label: "Back to Loose, near the top" }] })).toEqual([]);
  });

  it("the Places section opens one under the note, and forgets one with Undo", async () => {
    const root = document.createElement("div"); document.body.appendChild(root);
    vi.mocked(sidebarCommand).mockClear(); labGravity.value = true; state.toasts.length = 0;
    state.entries.value = [notes()];
    try {
      await act(() => { render(h(PlacesSection, {}), root); });
      expect([...root.querySelectorAll(".sb-place .t")].map((n) => n.textContent)).toEqual(["Queue notes", "Queue notes, under Durable queues", "Queue notes, under Ring buffers"]);
      await act(async () => { must(root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-r")[1], "second row").click(); });
      expect(vi.mocked(sidebarCommand).mock.calls).toEqual([[expect.objectContaining({ id: "n_1" }), "activate"], [expect.objectContaining({ id: "n_1" }), "action", { action: "place:p1" }]]);
      const x = must(root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-x")[1], "second forget button");
      expect(x.title).toBe("Forget this place (its other places stay)");
      await act(async () => { x.click(); });
      expect(state.toasts[0]).toMatchObject({ text: "Forgot the place Queue notes, under Durable queues.", o: { action: "Undo", undo: true } });
      await act(async () => { must(must(state.toasts[0], "toast").o.onAction, "Undo action")(); });
      expect(vi.mocked(sidebarCommand).mock.calls.at(-1)).toEqual([expect.objectContaining({ id: "n_1" }), "action", { action: "restorePlace:p1" }]);
      // Switch off: no Places section at all.
      labGravity.value = false;
      await act(() => { render(h(PlacesSection, {}), root); });
      expect(root.querySelector(".sb-place")).toBeNull();
    } finally { render(null, root); root.remove(); }
  });
});
