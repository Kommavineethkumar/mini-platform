// @vitest-environment happy-dom
// Pins as places, the spot marked on a small page, for a pinned Agent chat (design hub sidebar.html#places: a place is a tile with
// a small page and the spot marked on it). The Agent says, in memory only, how far through each pinned chat its kept spots are
// (`gravity.spots`, apps/agent/src/core/placeMarks.ts); the Places section draws the same small page as for a note or a file,
// and says it in words for the first place. Nothing for a place whose message is gone, another app's word for the same id, a
// row that is not a chat, or with Gravity off. It only shows: a press does what it did.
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
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ done: true })) }));

import { labGravity } from "../../state/labSignals";
import { clearPlaceMarks, markOf, SPOTS_AGENT_APP, SPOTS_NOTES_APP, setPlaceMarks } from "../../state/gravitySpots";
import { placesOf } from "../../state/places";
import { sidebarCommand } from "./commands";
import { PlacesSection } from "./Places";

const chat = (extra: Partial<SbEntry> = {}): SbEntry => ({
  appId: SPOTS_AGENT_APP, id: "c1", kind: "chat", title: "Ring buffers",
  actions: [
    { id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" },
    { id: "addPlace", label: "Keep another place in this chat" },
    { id: "place:p1", label: "Back to Ring buffers, the reply to message 3" },
    { id: "movedPlace:p2", label: "Forget the moved place Ring buffers, a message now gone" },
    { id: "archive", label: "Archive" },
  ],
  ...extra,
});
const chatMarks = [{ row: "c1", place: null, at: 0.5 }, { row: "c1", place: "p1", at: 0.85 }, { row: "c1", place: "p2", at: 0.2 }];

describe("which Agent places get a mark", () => {
  afterEach(() => { clearPlaceMarks(); });

  it("a pinned chat's kept spot and another place in it, never one whose message is gone", () => {
    setPlaceMarks(chatMarks, SPOTS_AGENT_APP);
    expect(placesOf([chat()]).map((p) => markOf(p))).toEqual([0.5, 0.85, null]);
  });

  it("only the Agent's own word, only for a chat row, never a private or redacted one", () => {
    setPlaceMarks(chatMarks, SPOTS_NOTES_APP);
    expect(placesOf([chat()]).map((p) => markOf(p))).toEqual([null, null, null]);
    setPlaceMarks(chatMarks, SPOTS_AGENT_APP);
    expect(markOf({ entry: chat({ kind: "item" }), more: null, spot: true, moved: false, away: false })).toBeNull();
    expect(markOf({ entry: chat({ private: true }), more: null, spot: true, moved: false, away: false })).toBeNull();
    expect(markOf({ entry: chat({ redacted: true }), more: null, spot: true, moved: false, away: false })).toBeNull();
    expect(markOf({ entry: chat(), more: null, spot: true, moved: true, away: false })).toBeNull();
  });
});

describe("the Places section draws a pinned chat's spot", () => {
  let root: HTMLElement;
  const show = () => act(() => { render(h(PlacesSection, {}), root); });
  const pages = () => [...root.querySelectorAll(".sb-place")].map((n) => n.querySelector<HTMLElement>(".sb-place-page")?.dataset.at ?? null);
  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    vi.mocked(sidebarCommand).mockClear(); labGravity.value = true;
    state.entries.value = [chat()];
  });
  afterEach(() => { render(null, root); root.remove(); clearPlaceMarks(); labGravity.value = false; });

  it("draws no page until the Agent says where the spot is, then the small page and the words for the first place", async () => {
    await show();
    expect(pages()).toEqual([null, null, null]);
    await act(() => { setPlaceMarks(chatMarks, SPOTS_AGENT_APP); });
    expect(pages()).toEqual(["0.5", "0.85", null]);
    const first = must(root.querySelector<HTMLButtonElement>(".sb-place .sb-r"), "first row");
    expect(first.getAttribute("aria-label")).toContain("your spot is halfway down");
    expect(first.title).toBe("Ring buffers\nYour spot is halfway down");
  });

  it("still lists a chat that keeps a place after it folds into Earlier", async () => {
    const others = [1, 2, 3, 4, 5, 6].map((i) => ({ appId: SPOTS_AGENT_APP, id: `n${i}`, kind: "chat", title: `Newer ${i}`, lastActiveAt: 999_000 - i }) as SbEntry);
    state.entries.value = [chat({ lastActiveAt: 1 }), ...others];
    await show();
    expect(root.querySelectorAll(".sb-place")).toHaveLength(3);
  });

  it("only shows: a press still goes back to the place, and nothing shows with Gravity off", async () => {
    setPlaceMarks(chatMarks, SPOTS_AGENT_APP);
    await show();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".sb-place .sb-r"), "first row").click(); });
    expect(vi.mocked(sidebarCommand).mock.calls.at(-1)).toEqual([expect.objectContaining({ id: "c1" }), "action", { action: "place" }]);
    await act(() => { labGravity.value = false; });
    expect(root.querySelector(".sb-place")).toBeNull();
  });
});
