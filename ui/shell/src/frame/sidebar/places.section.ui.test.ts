// @vitest-environment happy-dom
// Pins as places, the Places section (design hub sidebar.html#places, row 12): every pinned tab that keeps a place, with what
// it remembers, opened where the person was in one press and removed (unpinned) in one press. The Browser decides all of it and
// offers it as actions (apps/browser/src/core/place.spot.test.ts); the shell only reads them. Rides on Gravity's switch.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SbEntry } from "../../state/sidebarModel";

const state = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] }, folded: null as unknown as { value: ReadonlySet<string> } }));
vi.mock("../../state/sidebar", async () => {
  const { signal: sig } = await import("@preact/signals");
  state.entries = sig<SbEntry[]>([]);
  state.folded = sig<ReadonlySet<string>>(new Set());
  return {
    sidebarLayoutEntries: state.entries, folded: state.folded, now: sig(1_000_000), appName: (a: string) => a,
    toggleFold: (k: string) => { const s = new Set(state.folded.value); if (s.has(k)) s.delete(k); else s.add(k); state.folded.value = s; },
  };
});
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));

import { placeLabel, placeOf, placesOf, placeStatus } from "../../state/places";
import { labGravity } from "../../state/labSignals";
import { sidebarCommand } from "./commands";
import { PlacesSection } from "./Places";

const base = [{ id: "unpin", label: "Unpin tab" }, { id: "close", label: "Close tab", destructive: true }];
const tab = (id: string, extra: Partial<SbEntry> = {}, ...acts: { id: string; label: string }[]): SbEntry =>
  ({ appId: "browser", id, kind: "tab", title: `Page ${id}`, url: `https://${id}.example/`, pinned: true, actions: [...acts, ...base], ...extra });
const atPlace = (id: string) => tab(id, {}, { id: "spot", label: "Remember this spot" });
const kept = (id: string) => tab(id, { title: "Bulk API" }, { id: "place", label: "Back to where you were" }, { id: "spot", label: "Remember this spot" });
const away = (id: string) => tab(id, { title: "A forum thread", subtitle: "Away from Bulk API" }, { id: "home", label: "Back to Bulk API" }, { id: "rehome", label: "Pin this page instead" });
const moved = (id: string) => tab(id, { title: "Changelog", subtitle: "Your spot here moved" }, { id: "spot", label: "Remember this spot" }, { id: "forgetSpot", label: "Forget the moved spot" });

describe("reading a place", () => {
  it("says what it remembers and what opening it does", () => {
    expect(placeOf(kept("k"))).toMatchObject({ name: "Bulk API", away: false, spot: true, moved: false, open: "place", removable: true });
    expect(placeOf(away("w"))).toMatchObject({ name: "Bulk API", away: true, open: "home" });
    expect(placeOf(moved("m"))).toMatchObject({ name: "Changelog", moved: true, spot: false, open: null });
    expect(placeOf(atPlace("p"))).toMatchObject({ name: "Page p", spot: false, open: null });
    expect([kept("k"), away("w"), moved("m"), atPlace("p")].map((e) => placeStatus(placeOf(e)!))).toEqual(["Spot kept", "Away", "Spot moved", ""]);
    expect(placeLabel(placeOf(away("w"))!)).toBe("Open Bulk API, away, A forum thread is open now");
    expect(placeLabel(placeOf(atPlace("p"))!)).toBe("Open Page p");
  });

  it("is nothing for an unpinned tab, a tab the app keeps no place for, a placeholder or a private row", () => {
    expect(placeOf({ ...kept("k"), pinned: false })).toBeNull();
    expect(placeOf(tab("x"))).toBeNull();
    expect(placeOf({ ...kept("k"), redacted: true })).toBeNull();
    expect(placeOf({ ...kept("k"), private: true })).toBeNull();
    expect(placesOf([kept("k"), tab("x"), away("w")]).map((p) => p.entry.id)).toEqual(["k", "w"]);
  });
});

// Round thirteen: Notes publishes each pinned note as an `item` row with the same place action ids.
const note = (id: string, ...acts: { id: string; label: string }[]): SbEntry =>
  ({ appId: "dev.mini.notes", id, kind: "item", title: `Note ${id}`, actions: [...acts, { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }] });
const noteKept = (id: string) => note(id, { id: "place", label: "Back to where you were" });

describe("a pinned note as a place (Notes)", () => {
  it("reads the same actions on an app's item row, with no away", () => {
    expect(placeOf(noteKept("n_1"))).toMatchObject({ name: "Note n_1", away: false, spot: true, moved: false, open: "place", removable: true });
    expect(placeOf(note("n_2"))).toMatchObject({ spot: false, open: null });
    expect(placeOf({ ...note("n_3"), actions: [{ id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }, { id: "forgetSpot", label: "Forget the moved spot" }] })).toMatchObject({ moved: true, open: null });
    // An item with none of the place actions, or without a way to unpin, is no place; nor is a private or placeholder row.
    expect(placeOf({ ...note("n_4"), actions: [{ id: "unpin", label: "Unpin" }] })).toBeNull();
    expect(placeOf({ ...note("n_5"), actions: [{ id: "spot", label: "Remember this spot" }] })).toBeNull();
    expect(placeOf({ ...noteKept("n_6"), private: true })).toBeNull();
    expect(placeOf({ ...noteKept("n_7"), redacted: true })).toBeNull();
  });
});

describe("the Places section", () => {
  let root: HTMLElement;
  const show = () => act(() => { render(h(PlacesSection, {}), root); });
  const head = () => root.querySelector<HTMLButtonElement>(".sb-sechead");
  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    vi.mocked(sidebarCommand).mockClear(); labGravity.value = true; state.folded.value = new Set();
    state.entries.value = [kept("k"), away("w"), moved("m"), atPlace("p"), { ...tab("x"), pinned: false }];
  });
  afterEach(() => { render(null, root); root.remove(); });

  it("is folded at first, with the count, since the favourites already show the pins", async () => {
    await show();
    expect(head()!.textContent).toContain("Places");
    expect(head()!.textContent).toContain("4");
    expect(head()!.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector(".sb-place")).toBeNull();
    await act(async () => { head()!.click(); });
    expect([...root.querySelectorAll(".sb-place .t")].map((n) => n.textContent)).toEqual(["Bulk API", "Bulk API", "Changelog", "Page p"]);
    expect([...root.querySelectorAll(".sb-place-status")].map((n) => n.textContent)).toEqual(["Spot kept", "Away", "Spot moved"]);
    expect(root.querySelector('[data-moved] .sb-place-status')!.classList.contains("moved")).toBe(true);
  });

  it("opening a place shows the tab, then brings it back where the person was", async () => {
    state.folded.value = new Set(["open:places"]);
    await show();
    const rows = root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-r");
    await act(async () => { rows[0]!.click(); });
    await act(async () => { rows[1]!.click(); });
    await act(async () => { rows[2]!.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([
      [expect.objectContaining({ id: "k" }), "activate"], [expect.objectContaining({ id: "k" }), "action", { action: "place" }],
      [expect.objectContaining({ id: "w" }), "activate"], [expect.objectContaining({ id: "w" }), "action", { action: "home" }],
      [expect.objectContaining({ id: "m" }), "activate"], // moved: nothing to go back to, the tab is shown as it is
    ]);
  });

  it("removing a place unpins its tab, and only on its own press", async () => {
    state.folded.value = new Set(["open:places"]);
    await show();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    const x = root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-x")[1]!;
    expect(x.getAttribute("aria-label")).toBe("Remove Bulk API from places");
    await act(async () => { x.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([[expect.objectContaining({ id: "w" }), "action", { action: "unpin" }]]);
  });

  it("lists pinned notes after the pinned tabs, and opens one at its kept spot", async () => {
    state.folded.value = new Set(["open:places"]);
    state.entries.value = [kept("k"), noteKept("n_1"), note("n_2"), { ...note("n_3"), actions: [{ id: "open", label: "Open" }] }];
    await show();
    expect([...root.querySelectorAll(".sb-place .t")].map((n) => n.textContent)).toEqual(["Bulk API", "Note n_1", "Note n_2"]);
    const rows = root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-r");
    await act(async () => { rows[1]!.click(); });
    await act(async () => { rows[2]!.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([
      [expect.objectContaining({ id: "n_1" }), "activate"], [expect.objectContaining({ id: "n_1" }), "action", { action: "place" }],
      [expect.objectContaining({ id: "n_2" }), "activate"],
    ]);
    const x = root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-x")[1]!;
    expect(x.getAttribute("title")).toBe("Remove place (unpins it)");
    await act(async () => { x.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls.at(-1)).toEqual([expect.objectContaining({ id: "n_1" }), "action", { action: "unpin" }]);
  });

  it("lists pinned Agent chats after the others, and opens one at the message the person was reading", async () => {
    state.folded.value = new Set(["open:places"]);
    const chat = (id: string, ...acts: { id: string; label: string }[]): SbEntry =>
      ({ appId: "dev.mini.agent", id, kind: "chat", title: `Chat ${id}`, actions: [...acts, { id: "archive", label: "Archive" }] });
    state.entries.value = [
      noteKept("n_1"),
      chat("c1", { id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }),
      chat("c2", { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }, { id: "forgetSpot", label: "Forget the moved spot" }),
      chat("c3", { id: "pin", label: "Pin to top" }), // not pinned: no place
    ];
    await show();
    expect([...root.querySelectorAll(".sb-place .t")].map((n) => n.textContent)).toEqual(["Note n_1", "Chat c1", "Chat c2"]);
    expect([...root.querySelectorAll(".sb-place-status")].map((n) => n.textContent)).toEqual(["Spot kept", "Spot kept", "Spot moved"]);
    const rows = root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-r");
    const second = rows[1];
    if (!second) throw new Error("Expected a second place row");
    await act(async () => { second.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([
      [expect.objectContaining({ id: "c1" }), "activate"], [expect.objectContaining({ id: "c1" }), "action", { action: "place" }],
    ]);
  });

  it("shows nothing with Gravity off, or with no places", async () => {
    labGravity.value = false;
    await show();
    expect(root.innerHTML).toBe("");
    labGravity.value = true;
    state.entries.value = [tab("x"), { ...kept("k"), private: true }];
    await show();
    expect(root.innerHTML).toBe("");
  });
});
