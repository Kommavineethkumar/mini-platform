// Pins as places, the spot marked on a small page (Labs `labs.gravity`): the Browser tells the shell how far down its page each
// kept spot is only while the shell says Gravity is on, again only when that changes, and once with nothing when the lab goes off.
import { describe, expect, it } from "vitest";
import { signal } from "@preact/signals";
import { watchPlaceMarks } from "./placeMarks";
import type { Spot } from "./core/place";
import { emptyTabs, tabsReducer as r, type TabAction } from "./core/tabs";
import type { TabsState } from "./core/types";

const MID: Spot = { x: 0, y: 2000, h: 4000, at: 1 };
const END: Spot = { x: 0, y: 3600, h: 4000, at: 2 };
const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const kept = (spot: Spot) => apply(emptyTabs(), { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1 }, { type: "pin", id: "a", pinned: true }, { type: "placeSpot", id: "a", spot });

describe("telling the shell where the kept spots are", () => {
  it("says nothing while the lab is off, then each change while it is on, and nothing once it is off", () => {
    const tabs = signal(kept(MID));
    const on = signal(false);
    const said: Record<string, unknown>[] = [];
    const stop = watchPlaceMarks({ tabs: () => tabs.value.tabs, on: () => on.value, post: (m) => { said.push(m); } });
    expect(said).toEqual([]);
    tabs.value = kept(END);
    expect(said).toEqual([]);

    on.value = true;
    expect(said).toEqual([{ type: "gravity.spots", marks: [{ row: "a", place: null, at: 0.9 }] }]);
    // A change elsewhere in the tab list that moves no spot says nothing again.
    tabs.value = apply(tabs.value, { type: "touch", id: "a", now: 9 });
    expect(said).toHaveLength(1);
    tabs.value = kept(MID);
    expect(said.at(-1)).toEqual({ type: "gravity.spots", marks: [{ row: "a", place: null, at: 0.5 }] });

    on.value = false;
    expect(said.at(-1)).toEqual({ type: "gravity.spots", marks: [] });
    const n = said.length;
    tabs.value = kept(END);
    expect(said).toHaveLength(n);
    stop();
    on.value = true;
    expect(said).toHaveLength(n);
  });
});
