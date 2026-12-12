// @vitest-environment happy-dom
// Pins as places (design hub sidebar.html#places, row 12 "Gravity, with Pins as places"): a favourite that is away from the page
// it was pinned on shows a corner button that takes it back in one press. The Browser decides "away" and offers the `home`
// action (apps/browser/src/core/place.test.ts); the shell only reads it. Pinned tabs never carry weight or sink under Gravity.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { placeAway } from "../../state/places";
import { GRAVITY, gravityEligible, sinks, type SbEntry } from "../../state/sidebarModel";
import { sidebarCommand } from "./commands";
import { PinButton } from "./Arc";
import { labGravity } from "../../state/labSignals";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));

const acts = (...extra: { id: string; label: string }[]) => [...extra, { id: "unpin", label: "Unpin tab" }, { id: "close", label: "Close tab", destructive: true }];
const pinned = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id: "t1", kind: "tab", title: "A forum thread", url: "https://forum.example/t/1", pinned: true, actions: acts(), ...extra });
const away = (extra: Partial<SbEntry> = {}) => pinned({ subtitle: "Away from Bulk API", actions: acts({ id: "home", label: "Back to Bulk API" }, { id: "rehome", label: "Pin this page instead" }), ...extra });

describe("placeAway", () => {
  it("reads the Browser's way back on a pinned tab", () => {
    expect(placeAway(away())).toEqual({ back: "Back to Bulk API", place: "Bulk API" });
  });
  it("is nothing for a tab at its place, an unpinned tab, another kind of row, a placeholder or a private row", () => {
    expect(placeAway(pinned())).toBeNull();
    expect(placeAway(away({ pinned: false }))).toBeNull();
    expect(placeAway(away({ kind: "item" }))).toBeNull();
    expect(placeAway(away({ redacted: true }))).toBeNull();
    expect(placeAway(away({ private: true }))).toBeNull();
  });
});

describe("Gravity leaves places alone", () => {
  it("a pinned tab away from its place carries no weight and never sinks", () => {
    const e = away();
    expect(gravityEligible(e, false)).toBe(false);
    expect(sinks(e, 0, 0, GRAVITY.sinkAfterMs * 10)).toBe(false);
  });
});

describe("the favourite tile", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); vi.mocked(sidebarCommand).mockClear(); labGravity.value = true; });
  afterEach(() => { render(null, root); root.remove(); });
  const show = (e: SbEntry) => act(() => { render(h(PinButton, { e }), root); });

  it("at its place it is the plain tile", () => {
    show(pinned());
    expect(root.querySelector(".sb-place-back")).toBeNull();
    expect(root.querySelector(".sb-pin")!.getAttribute("aria-label")).toBe("A forum thread");
  });

  it("away, the tile says so and opens the tab where it is now", async () => {
    show(away());
    const tile = root.querySelector<HTMLButtonElement>(".sb-pin")!;
    expect(tile.getAttribute("aria-label")).toBe("A forum thread, away from Bulk API");
    expect(tile.title).toBe("A forum thread\nAway from Bulk API");
    await act(async () => { tile.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([[expect.objectContaining({ id: "t1" }), "activate"]]);
  });

  it("the corner takes it back to its place in one press: show the tab, then load the place", async () => {
    show(away());
    const back = root.querySelector<HTMLButtonElement>(".sb-place-back")!;
    expect(back.getAttribute("aria-label")).toBe("Back to Bulk API");
    expect(back.closest(".sb-pin")).toBeNull(); // never a button inside the tile's button
    await act(async () => { back.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([
      [expect.objectContaining({ id: "t1" }), "activate"],
      [expect.objectContaining({ id: "t1" }), "action", { action: "home" }],
    ]);
  });
});
