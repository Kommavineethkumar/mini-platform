// @vitest-environment happy-dom
// Gravity, with Pins as places (design hub sidebar.html#places: "A pin opens in the focused pane, or in the pane that already
// shows its page"): The Reader tells the shell which pinned PDF this pane shows, its row id only, and only while the lab is on.
import { describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { placeTeller, useGravityPlace, type GravityWord } from "../src/placePane";

function lab(on = false) {
  const subs = new Set<(on: boolean) => void>();
  const word = {
    on,
    subscribe(fn: (on: boolean) => void) { subs.add(fn); return () => { subs.delete(fn); }; },
    set(next: boolean) { word.on = next; for (const fn of [...subs]) fn(next); },
  };
  return word as GravityWord & { set(next: boolean): void };
}

describe("telling the shell the pinned PDF shown", () => {
  it("tells only a change, starting from none", () => {
    const got: unknown[] = [];
    const tell = placeTeller((m) => got.push(m));
    tell(null);
    tell("papers/bulk.pdf");
    tell("papers/bulk.pdf");
    tell(null);
    expect(got).toEqual([{ type: "gravity.place", row: "papers/bulk.pdf" }, { type: "gravity.place", row: null }]);
  });

  it("tells while the lab is on, follows the shown item and the lab, and says none when the view goes", () => {
    const got: unknown[] = [];
    const word = lab(false);
    const root = document.createElement("div");
    const Pane = ({ id }: { id: string | null }) => { useGravityPlace(id, word, (m) => got.push(m)); return null; };
    act(() => { render(h(Pane, { id: "papers/bulk.pdf" }), root); });
    expect(got).toEqual([]);
    act(() => { word.set(true); });
    expect(got).toEqual([{ type: "gravity.place", row: "papers/bulk.pdf" }]);
    act(() => { render(h(Pane, { id: null }), root); });
    act(() => { render(h(Pane, { id: "papers/raft.pdf" }), root); });
    act(() => { word.set(false); });
    act(() => { word.set(true); });
    act(() => { render(null, root); });
    expect(got.map((m) => (m as { row: string | null }).row)).toEqual(["papers/bulk.pdf", null, "papers/raft.pdf", null, "papers/raft.pdf", null]);
  });
});
