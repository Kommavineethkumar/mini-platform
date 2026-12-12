// @vitest-environment happy-dom
// Pins as places, the spot marked on a small page, for a pinned Editor file and a pinned Reader PDF (design hub
// sidebar.html#places: "Works for Notes (a heading), Editor (a line) and PDFs (a page and rectangle) the same way", and a place
// is a tile with a small page and the spot marked on it). The Editor and the Reader say, in memory only, how far down each kept
// spot is (`gravity.spots`); the Places section draws the same small page as for a Browser place, and says it in words for the
// first place. Nothing for a place whose spot moved, a place of an app that said nothing, another app's word for the same id,
// or with Gravity off. It only shows: a press does what it did.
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
import { clearPlaceMarks, markOf, SPOTS_EDITOR_APP, SPOTS_NOTES_APP, SPOTS_READER_APP, setPlaceMarks } from "../../state/gravitySpots";
import { placesOf } from "../../state/places";
import { sidebarCommand } from "./commands";
import { PlacesSection } from "./Places";

const file = (extra: Partial<SbEntry> = {}): SbEntry => ({
  appId: SPOTS_EDITOR_APP, id: "src/util.ts", kind: "item", title: "util.ts",
  actions: [
    { id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" },
    { id: "place:p1", label: "Back to util.ts, line 120" }, { id: "movedPlace:p2", label: "Forget the moved place util.ts, line 40" },
  ],
  ...extra,
});
const pdf: SbEntry = {
  appId: SPOTS_READER_APP, id: "papers/spec.pdf", kind: "item", title: "Spec",
  actions: [{ id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }],
};
const note: SbEntry = {
  appId: "dev.mini.notes", id: "src/util.ts", kind: "item", title: "Queue notes",
  actions: [{ id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }],
};
const fileMarks = [{ row: "src/util.ts", place: null, at: 0.75 }, { row: "src/util.ts", place: "p1", at: 0.9 }, { row: "src/util.ts", place: "p2", at: 0.3 }];

describe("which Editor and Reader places get a mark", () => {
  afterEach(() => { clearPlaceMarks(); });

  it("a pinned file's kept spot, the first and another one in it, never one the file lost", () => {
    setPlaceMarks(fileMarks, SPOTS_EDITOR_APP);
    expect(placesOf([file()]).map((p) => markOf(p))).toEqual([0.75, 0.9, null]);
  });

  it("only the app's own word: not the Browser's, not another app's (a note from the Editor's), not a private row or a placeholder", () => {
    setPlaceMarks(fileMarks); // the Browser's word for a row with the same id
    expect(placesOf([file()]).map((p) => markOf(p))).toEqual([null, null, null]);
    setPlaceMarks(fileMarks, SPOTS_READER_APP);
    expect(placesOf([file()]).map((p) => markOf(p))).toEqual([null, null, null]);
    setPlaceMarks(fileMarks, SPOTS_EDITOR_APP);
    expect(placesOf([note]).map((p) => markOf(p))).toEqual([null]);
    expect(markOf({ entry: file({ private: true }), more: null, spot: true, moved: false, away: false })).toBeNull();
    expect(markOf({ entry: file({ redacted: true }), more: null, spot: true, moved: false, away: false })).toBeNull();
    setPlaceMarks(fileMarks, "dev.example.other");
    expect(markOf({ entry: { ...file(), appId: "dev.example.other" }, more: null, spot: true, moved: false, away: false })).toBeNull();
  });

  it("a pinned note's kept spot and its other places from Notes' own word", () => {
    const pinnedNote: SbEntry = { ...note, actions: [...(note.actions ?? []), { id: "place:p1", label: "Back to Queue notes, under Ring buffers" }, { id: "movedPlace:p2", label: "Forget the moved place Queue notes, near the end" }] };
    setPlaceMarks([{ row: "src/util.ts", place: null, at: 0.4 }, { row: "src/util.ts", place: "p1", at: 0.8 }, { row: "src/util.ts", place: "p2", at: 1 }], SPOTS_NOTES_APP);
    expect(placesOf([pinnedNote]).map((p) => markOf(p))).toEqual([0.4, 0.8, null]);
    // Notes' word is not the Editor's, even for a row with the same id.
    expect(placesOf([file()]).map((p) => markOf(p))).toEqual([null, null, null]);
  });

  it("a pinned PDF's kept spot from the Reader's word", () => {
    setPlaceMarks([{ row: "papers/spec.pdf", place: null, at: 0.5 }], SPOTS_READER_APP);
    expect(placesOf([pdf]).map((p) => markOf(p))).toEqual([0.5]);
  });
});

describe("the Places section draws a pinned file's and a pinned PDF's spot", () => {
  let root: HTMLElement;
  const show = () => act(() => { render(h(PlacesSection, {}), root); });
  const pages = () => [...root.querySelectorAll(".sb-place")].map((n) => n.querySelector<HTMLElement>(".sb-place-page")?.dataset.at ?? null);
  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    vi.mocked(sidebarCommand).mockClear(); labGravity.value = true;
    state.entries.value = [file(), pdf];
  });
  afterEach(() => { render(null, root); root.remove(); clearPlaceMarks(); labGravity.value = false; });

  it("draws no page until the app says where the spot is, then the small page with the mark that far down", async () => {
    await show();
    expect(pages()).toEqual([null, null, null, null]);
    await act(() => { setPlaceMarks(fileMarks, SPOTS_EDITOR_APP); });
    await act(() => { setPlaceMarks([{ row: "papers/spec.pdf", place: null, at: 0.5 }], SPOTS_READER_APP); });
    expect(pages()).toEqual(["0.75", "0.9", null, "0.5"]);
    const page = must(root.querySelector<HTMLElement>(".sb-place-page"), "small page");
    expect(page.getAttribute("aria-hidden")).toBe("true");
    expect(page.style.getPropertyValue("--spot")).toBe("0.75");
  });

  it("says where the first place's spot is in its name and tooltip", async () => {
    setPlaceMarks(fileMarks, SPOTS_EDITOR_APP);
    setPlaceMarks([{ row: "papers/spec.pdf", place: null, at: 0.5 }], SPOTS_READER_APP);
    await show();
    const rows = [...root.querySelectorAll<HTMLButtonElement>(".sb-place .sb-r")];
    expect(rows.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Open util.ts, back to where you were, your spot is further down",
      "Open util.ts, line 120, back to where you were",
      "Open util.ts, line 40, the kept spot moved",
      "Open Spec, back to where you were, your spot is halfway down",
    ]);
    expect(must(rows[0], "first row").title).toBe("util.ts\nYour spot is further down");
  });

  it("only shows: a press still goes back to the place", async () => {
    setPlaceMarks(fileMarks, SPOTS_EDITOR_APP);
    await show();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".sb-place .sb-r"), "first row").click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([[expect.objectContaining({ id: "src/util.ts" }), "activate"], [expect.objectContaining({ id: "src/util.ts" }), "action", { action: "place" }]]);
  });

  it("draws nothing once the file lost the spot, or with Gravity off", async () => {
    setPlaceMarks(fileMarks, SPOTS_EDITOR_APP);
    state.entries.value = [file({ actions: [{ id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }, { id: "forgetSpot", label: "Forget the moved spot" }] })];
    await show();
    expect(pages()).toEqual([null]);
    await act(() => { labGravity.value = false; });
    expect(root.querySelector(".sb-place")).toBeNull();
  });
});
