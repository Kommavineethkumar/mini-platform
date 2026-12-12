// @vitest-environment happy-dom
// Pins as places, the spot marked on a small page (design hub sidebar.html#places: each place is a tile with a small page and the
// spot marked on it). The Browser says, in memory only, how far down its page each kept spot is (`gravity.spots`); the Places
// section draws a small page with a mark there, and says it in words for the first place. Nothing for a place whose spot moved,
// a place of another app, a place the Browser said nothing about, or with Gravity off. It only shows: a press does what it did.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SbEntry } from "../../state/sidebarModel";
import { must } from "../../testSupport";

const state = vi.hoisted(() => ({
  entries: null as unknown as { value: SbEntry[] }, folded: null as unknown as { value: ReadonlySet<string> },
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

import { labGravity } from "../../state/labSignals";
import { clearPlaceMarks, markOf, placeMarks, setPlaceMarks, whereOnPage } from "../../state/gravitySpots";
import { placesOf } from "../../state/places";
import { sidebarCommand } from "./commands";
import { PlacesSection } from "./Places";

const B = "dev.mini.browser";
const bulk = (extra: Partial<SbEntry> = {}): SbEntry => ({
  appId: B, id: "a", kind: "tab", title: "Bulk API", url: "https://docs.example/bulk", pinned: true,
  actions: [
    { id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin tab" }, { id: "spot", label: "Remember this spot" },
    { id: "place:p1", label: "Back to Bulk API, near the end" }, { id: "movedPlace:p2", label: "Forget the moved place Bulk API, halfway down" },
  ],
  ...extra,
});
const note: SbEntry = {
  appId: "dev.mini.notes", id: "a", kind: "item", title: "Queue notes",
  actions: [{ id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }],
};
const marks = [{ row: "a", place: null, at: 0.5 }, { row: "a", place: "p1", at: 0.9 }, { row: "a", place: "p2", at: 0.4 }];

describe("which places get a mark", () => {
  afterEach(() => { clearPlaceMarks(); });

  it("a Browser place's kept spot, the first and another one on the page, never one that moved", () => {
    setPlaceMarks(marks);
    const ps = placesOf([bulk()]);
    expect(ps.map((p) => markOf(p))).toEqual([0.5, 0.9, null]);
  });

  it("nothing for another app's place with the same id, a private row, or a place the Browser said nothing about", () => {
    setPlaceMarks(marks);
    expect(placesOf([note]).map((p) => markOf(p))).toEqual([null]);
    expect(markOf({ entry: bulk({ private: true }), more: null, spot: true, moved: false, away: false })).toBeNull();
    setPlaceMarks([{ row: "a", place: "p1", at: 0.9 }]);
    expect(placesOf([bulk()]).map((p) => markOf(p))).toEqual([null, 0.9, null]);
  });

  it("the newest word replaces the last, and the same word changes nothing", () => {
    setPlaceMarks(marks);
    const was = placeMarks.value;
    setPlaceMarks([...marks]);
    expect(placeMarks.value).toBe(was);
    setPlaceMarks([]);
    expect(placeMarks.value.size).toBe(0);
  });

  it("names where on the page as the Browser names another place", () => {
    expect([0, 0.25, 0.5, 0.75, 0.95].map(whereOnPage)).toEqual(["near the top", "a third of the way down", "halfway down", "further down", "near the end"]);
  });
});

describe("the Places section draws the spot", () => {
  let root: HTMLElement;
  const show = () => act(() => { render(h(PlacesSection, {}), root); });
  const pages = () => [...root.querySelectorAll(".sb-place")].map((n) => n.querySelector<HTMLElement>(".sb-place-page")?.dataset.at ?? null);
  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    vi.mocked(sidebarCommand).mockClear(); labGravity.value = true;
    state.entries.value = [bulk()];
  });
  afterEach(() => { render(null, root); root.remove(); clearPlaceMarks(); labGravity.value = false; });

  it("draws no page until the Browser says where the spot is, then a small page with the mark that far down", async () => {
    await show();
    expect(pages()).toEqual([null, null, null]);
    await act(() => { setPlaceMarks(marks); });
    expect(pages()).toEqual(["0.5", "0.9", null]);
    const page = must(root.querySelector<HTMLElement>(".sb-place-page"), "small page");
    expect(page.getAttribute("aria-hidden")).toBe("true");
    expect(page.style.getPropertyValue("--spot")).toBe("0.5");
    expect(page.querySelector(".sb-place-mark")).not.toBeNull();
  });

  it("says where the first place's spot is in its name and tooltip; another place already says it in its own name", async () => {
    setPlaceMarks(marks);
    await show();
    const rows = [...root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-r")];
    expect(rows.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Open Bulk API, back to where you were, your spot is halfway down",
      "Open Bulk API, near the end, back to where you were",
      "Open Bulk API, halfway down, the kept spot moved",
    ]);
    expect(must(rows[0], "first row").title).toBe("Bulk API\nYour spot is halfway down");
    expect(must(rows[1], "second row").title).toBe("Bulk API, near the end");
  });

  it("only shows: a press still goes back to the place, and nothing is sent until then", async () => {
    setPlaceMarks(marks);
    await show();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".sb-place .sb-r"), "first row").click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([[expect.objectContaining({ id: "a" }), "activate"], [expect.objectContaining({ id: "a" }), "action", { action: "place" }]]);
  });

  it("draws nothing once the spot moved or with Gravity off", async () => {
    setPlaceMarks(marks);
    state.entries.value = [bulk({ actions: [{ id: "unpin", label: "Unpin tab" }, { id: "spot", label: "Remember this spot" }, { id: "forgetSpot", label: "Forget the moved spot" }] })];
    await show();
    expect(pages()).toEqual([null]);
    await act(() => { labGravity.value = false; });
    expect(root.querySelector(".sb-place")).toBeNull();
  });
});
