// @vitest-environment happy-dom
// Pins as places on the favourite tile (design hub sidebar.html#places: a place is a tile with a small page and the spot marked
// on it; two pins on one page are two different places). Round sixty-six drew the small page only in the folded Places section.
// Now the favourite tile draws it too, with the page's other places as quieter marks, and says where the spot is in its name and
// tooltip. At the place the small page goes back to the spot on a press; away it only shows, and the corner pin is the way
// back. Nothing with Gravity off, for a spot that moved, a private row, another app's row or a spot the Browser said nothing of.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SbEntry } from "../../state/sidebarModel";
import { must } from "../../testSupport";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ ok: true })) }));

import { labGravity } from "../../state/labSignals";
import { clearPlaceMarks, setPlaceMarks } from "../../state/gravitySpots";
import { sidebarCommand } from "./commands";
import { PinButton } from "./Arc";
import { tileSpotOf } from "./PinSpot";

const B = "dev.mini.browser";
const atPlace = (extra: Partial<SbEntry> = {}): SbEntry => ({
  appId: B, id: "a", kind: "tab", title: "Bulk API", url: "https://docs.example/bulk", pinned: true,
  actions: [
    { id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin tab" }, { id: "spot", label: "Remember this spot" },
    { id: "place:p1", label: "Back to Bulk API, near the end" }, { id: "movedPlace:p2", label: "Forget the moved place Bulk API, halfway down" },
  ],
  ...extra,
});
const away = (extra: Partial<SbEntry> = {}): SbEntry => atPlace({
  title: "A forum thread",
  actions: [{ id: "home", label: "Back to Bulk API" }, { id: "rehome", label: "Pin this page instead" }, { id: "unpin", label: "Unpin tab" }],
  ...extra,
});
const marks = [{ row: "a", place: null, at: 0.5 }, { row: "a", place: "p1", at: 0.9 }, { row: "a", place: "p2", at: 0.4 }];

describe("what the tile reads", () => {
  afterEach(() => { clearPlaceMarks(); });

  it("the first place's spot, the page's other kept places, and a way back only at the place", () => {
    setPlaceMarks(marks);
    const s = must(tileSpotOf(atPlace()), "tile spot");
    expect(s.at).toBe(0.5);
    expect(s.others).toEqual([0.9]);
    expect(s.said).toBe("your spot is halfway down, 1 more place on this page");
    expect(s.line).toBe("Your spot is halfway down. 1 more place is kept on this page.");
    expect(s.back).toBe("Back to your spot in Bulk API, halfway down");
    const a = must(tileSpotOf(away()), "away tile spot");
    expect(a.back).toBeNull();
    expect(a.said).toBe("your spot is halfway down");
    expect(a.place.name).toBe("Bulk API");
  });

  it("nothing for a spot that moved, a private, unpinned or placeholder row, another app's tab or no word from the Browser", () => {
    setPlaceMarks(marks);
    expect(tileSpotOf(atPlace({ actions: [{ id: "unpin", label: "Unpin tab" }, { id: "forgetSpot", label: "Forget the moved spot" }] }))).toBeNull();
    expect(tileSpotOf(atPlace({ private: true }))).toBeNull();
    expect(tileSpotOf(atPlace({ redacted: true }))).toBeNull();
    expect(tileSpotOf(atPlace({ pinned: false }))).toBeNull();
    expect(tileSpotOf(atPlace({ appId: "dev.other.browser" }))).toBeNull();
    setPlaceMarks([{ row: "a", place: "p1", at: 0.9 }]);
    expect(tileSpotOf(atPlace())).toBeNull();
  });
});

describe("the favourite tile draws the spot", () => {
  let root: HTMLElement;
  const show = (e: SbEntry) => act(() => { render(h(PinButton, { e }), root); });
  const tile = () => must(root.querySelector<HTMLButtonElement>(".sb-pin"), "tile");
  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    vi.mocked(sidebarCommand).mockClear(); labGravity.value = true;
  });
  afterEach(() => { render(null, root); root.remove(); clearPlaceMarks(); labGravity.value = false; });

  it("is the plain tile until the Browser says where the spot is, then draws the page with both marks", async () => {
    await show(atPlace());
    expect(root.querySelector(".sb-pin-spot")).toBeNull();
    expect(tile().getAttribute("aria-label")).toBe("Bulk API");
    await act(() => { setPlaceMarks(marks); });
    const page = must(root.querySelector<HTMLElement>(".sb-pin-spot .sb-place-page"), "small page");
    expect(page.getAttribute("aria-hidden")).toBe("true");
    expect(page.dataset.at).toBe("0.5");
    const lit = [...page.querySelectorAll<HTMLElement>(".sb-place-mark")];
    expect(lit.map((m) => [m.classList.contains("sb-place-other"), m.style.getPropertyValue("--spot")])).toEqual([[true, "0.9"], [false, "0.5"]]);
    expect(tile().getAttribute("aria-label")).toBe("Bulk API, your spot is halfway down, 1 more place on this page");
    expect(tile().title).toBe("Bulk API\nYour spot is halfway down. 1 more place is kept on this page.");
  });

  it("at the place, the small page goes back to the spot only on a press; the tile still only shows the tab", async () => {
    setPlaceMarks(marks);
    await show(atPlace());
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    const back = must(root.querySelector<HTMLButtonElement>("button.sb-pin-spot"), "back to the spot");
    expect(back.getAttribute("aria-label")).toBe("Back to your spot in Bulk API, halfway down");
    await act(async () => { back.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([[expect.objectContaining({ id: "a" }), "activate"], [expect.objectContaining({ id: "a" }), "action", { action: "place" }]]);
    vi.mocked(sidebarCommand).mockClear();
    await act(async () => { tile().click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([[expect.objectContaining({ id: "a" }), "activate"]]);
  });

  it("away, the page only shows beside the corner pin, which still goes home", async () => {
    setPlaceMarks([{ row: "a", place: null, at: 0.25 }]);
    await show(away());
    expect(root.querySelector("button.sb-pin-spot")).toBeNull();
    expect(must(root.querySelector<HTMLElement>("span.sb-pin-spot .sb-place-page"), "small page").dataset.at).toBe("0.25");
    expect(tile().getAttribute("aria-label")).toBe("A forum thread, away from Bulk API, your spot is a third of the way down");
    expect(tile().title).toBe("A forum thread\nAway from Bulk API\nYour spot is a third of the way down.");
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".sb-place-back"), "corner pin").click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([[expect.objectContaining({ id: "a" }), "activate"], [expect.objectContaining({ id: "a" }), "action", { action: "home" }]]);
  });

  it("goes when the spot moves, the Browser's word goes, or Gravity goes off", async () => {
    setPlaceMarks(marks);
    await show(atPlace());
    expect(root.querySelector(".sb-pin-spot")).not.toBeNull();
    await act(() => { clearPlaceMarks(); });
    expect(root.querySelector(".sb-pin-spot")).toBeNull();
    await act(() => { setPlaceMarks(marks); });
    await act(() => { labGravity.value = false; });
    expect(root.querySelector(".sb-pin-spot")).toBeNull();
    expect(root.querySelector(".sb-pinw")).toBeNull();
    expect(tile().getAttribute("aria-label")).toBe("Bulk API");
    await act(() => { labGravity.value = true; });
    await show(atPlace({ actions: [{ id: "unpin", label: "Unpin tab" }, { id: "spot", label: "Remember this spot" }, { id: "forgetSpot", label: "Forget the moved spot" }] }));
    expect(root.querySelector(".sb-pin-spot")).toBeNull();
  });
});
