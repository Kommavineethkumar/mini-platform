// A press on one of the Reader's messages in Mini comes back with the label alone, and several can be on screen at once.
import { afterEach, describe, expect, it, vi } from "vitest";

const said = vi.hoisted(() => [] as [string, string][]);
vi.mock("@mini/sdk", () => ({ mini: { ui: { toast: (text: string, action: string) => { said.push([text, action]); } } } }));
import { forgetToastActions, offerAction, toastPressed } from "../src/toastActions";

afterEach(() => { forgetToastActions(); said.length = 0; });
const label = (n: number) => said[n]?.[1] ?? "";

describe("the button on a message", () => {
  it("runs its own step once, and no other's, when two wear the same word", () => {
    const first = vi.fn(), second = vi.fn(), other = vi.fn();
    offerAction("Removed Map from the list", "Undo", first);
    offerAction("Added to Schedule", "Undo", second);
    offerAction("Added to Law", "Open", other);
    expect(label(0)).toBe("Undo");
    // The same word to a person, and to Mini, which reads it trimmed.
    expect([label(1).trim(), label(2)]).toEqual(["Undo", "Open"]);
    expect(label(1)).not.toBe(label(0));
    expect(toastPressed(label(0))).toBe(true);
    expect([first, second, other].map((f) => f.mock.calls.length)).toEqual([1, 0, 0]);
    expect(toastPressed(label(0))).toBe(false);
    expect(toastPressed(label(1))).toBe(true);
    expect([first, second, other].map((f) => f.mock.calls.length)).toEqual([1, 1, 0]);
  });
  it("is plain again once the other was pressed", () => {
    offerAction("a", "Undo", () => {});
    toastPressed("Undo");
    offerAction("b", "Undo", () => {});
    expect(label(1)).toBe("Undo");
  });
  it("does nothing once withdrawn, for a word nobody offered, or for what is no word", () => {
    const run = vi.fn(), withdraw = offerAction("a", "Undo", run);
    withdraw();
    for (const a of ["Undo", "Open", undefined, null, 4]) expect(toastPressed(a)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
  it("keeps the last few only, more than Mini shows at once, each told apart", () => {
    const runs = Array.from({ length: 9 }, () => vi.fn());
    for (const run of runs) offerAction("a", "Undo", run);
    const last = said.slice(-6).map(([, l]) => l);
    expect(new Set(last).size).toBe(6);
    for (const l of last) toastPressed(l);
    expect(runs.map((r) => r.mock.calls.length)).toEqual([0, 0, 0, 1, 1, 1, 1, 1, 1]);
  });
  it("may say something new from its own step", () => {
    offerAction("a", "Undo", () => { offerAction("b", "Undo", () => {}); });
    toastPressed("Undo");
    expect(label(1)).toBe("Undo");
  });
});
