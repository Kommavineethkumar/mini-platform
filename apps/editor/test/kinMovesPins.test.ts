// Kin, round ninety: a pin follows a file the person renamed (src/kinMoves.ts `pinsMoved`, `placesMoved`). Pure moves of the
// pinned rows kept with the places, with their spots, more places and the pin given up last for Undo.
import { describe, expect, it } from "vitest";
import { pinsMoved, placesMoved } from "../src/kinMoves";
import type { FileSpot, Places } from "../src/place";

const spot: FileSpot = { v: 1, line: 3, column: 1, before: "# Plan\n", after: "Ship it", sel: 0, at: 5 };

describe("a pin follows a renamed file", () => {
  it("moves the pinned file with its time, spot and more places, keeping its place in the list", () => {
    const places: Places = { v: 1, pins: [{ path: "a.md", at: 1 }, { path: "plan.md", at: 2, spot, more: [{ id: "m1", spot }] }, { path: "z.md", at: 3 }] };
    const next = pinsMoved(places, "plan.md", "roadmap.md");
    expect(next.pins).toEqual([{ path: "a.md", at: 1 }, { path: "roadmap.md", at: 2, spot, more: [{ id: "m1", spot }] }, { path: "z.md", at: 3 }]);
  });

  it("moves every pin under a renamed folder, not a look-alike sibling", () => {
    const places: Places = { v: 1, pins: [{ path: "notes/a.md", at: 1 }, { path: "notes/sub/b.md", at: 2 }, { path: "notes-old/c.md", at: 3 }] };
    expect(pinsMoved(places, "notes", "docs").pins.map((p) => p.path)).toEqual(["docs/a.md", "docs/sub/b.md", "notes-old/c.md"]);
  });

  it("a moved pin wins over a stale pin at the new path", () => {
    const places: Places = { v: 1, pins: [{ path: "roadmap.md", at: 1 }, { path: "plan.md", at: 2, spot }] };
    expect(pinsMoved(places, "plan.md", "roadmap.md").pins).toEqual([{ path: "roadmap.md", at: 2, spot }]);
  });

  it("moves the pin given up last, so Undo pins it again at the new path", () => {
    const places: Places = { v: 1, pins: [], given: { pin: { path: "plan.md", at: 2, spot }, at: 9 } };
    expect(pinsMoved(places, "plan.md", "roadmap.md").given).toEqual({ pin: { path: "roadmap.md", at: 2, spot }, at: 9 });
  });

  it("keeps a pin whose new path could not be a row where it was", () => {
    const places: Places = { v: 1, pins: [{ path: "a.md", at: 1 }] };
    expect(pinsMoved(places, "a.md", "x".repeat(300))).toBe(places);
  });

  it("returns the same places when no pin moved", () => {
    const places: Places = { v: 1, pins: [{ path: "a.md", at: 1 }], forks: [{ path: "b.md", from: "c.md", at: 1 }] };
    expect(pinsMoved(places, "other.md", "new.md")).toBe(places);
    expect(placesMoved(places, "other.md", "new.md")).toBe(places);
  });
});

describe("placesMoved", () => {
  it("moves the Copy links and the pins together", () => {
    const places: Places = { v: 1, pins: [{ path: "plan.md", at: 1 }, { path: "copy.md", at: 2 }], forks: [{ path: "copy.md", from: "plan.md", at: 1 }] };
    expect(placesMoved(places, "plan.md", "roadmap.md")).toEqual({ v: 1, pins: [{ path: "roadmap.md", at: 1 }, { path: "copy.md", at: 2 }], forks: [{ path: "copy.md", from: "roadmap.md", at: 1 }] });
  });
});
