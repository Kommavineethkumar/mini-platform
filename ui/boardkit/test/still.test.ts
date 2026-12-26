import { describe, expect, it } from "vitest";
import type { BoardDoc, BoardKit } from "../src";
import { asImage, kitPicture, objectPicture } from "../src/still";

const BOARD: Omit<BoardDoc, "title"> = {
  goal: "Ship release 2.4 cleanly",
  picture: {
    parts: [
      { id: "a", kind: "goal", title: "Scope", note: "API and web", object: { is: "book" } },
      { id: "b", kind: "part", title: "Latency", value: "180 ms", object: { is: "dial", value: 180, max: 400, limit: 200, unit: "ms" } },
      { id: "c", kind: "check", title: "Sign-off", object: { is: "check" } },
    ],
    links: [["a", "b", "flow", "feeds"], ["b", "c", "flow"]],
  },
  decision: { title: "Ship today", note: "All checks green" },
  checks: { items: [{ id: "k1", title: "Tests pass", state: "pass" }] },
};

const KIT: BoardKit = {
  v: 1,
  id: "harbor-kit",
  name: "Harbor",
  colors: { blue: "#1d6fb8", sun: "#f4b942", leaf: "#2a9d8f" },
  words: { store: "Vault", limit: "Gate" },
  objects: [
    {
      name: "beacon",
      for: "Release beacon",
      face: "sun",
      shapes: [["circle", 90, 46, 22, "sun"]],
    },
  ],
};

describe("still board pictures", () => {
  it("renders a full board with spots for every part and honours goal: false", () => {
    const withGoal = kitPicture(BOARD, {});
    expect(withGoal.w).toBeGreaterThan(500);
    expect(withGoal.h).toBeGreaterThan(200);
    expect(withGoal.svg).toMatch(/^<svg /);
    expect(withGoal.svg).toContain("Ship release 2.4 cleanly");
    expect([...(withGoal.spots?.keys() ?? [])]).toEqual(["a", "b", "c"]);

    const noGoal = kitPicture(BOARD, {}, { goal: false });
    expect(noGoal.svg).not.toContain("Ship release 2.4 cleanly");
    expect(noGoal.h).toBeLessThan(withGoal.h);
  });

  it("applies custom kit colours, words, custom objects and dark mode", () => {
    const custom: Omit<BoardDoc, "title"> = {
      goal: "Watch beacon",
      picture: {
        parts: [
          { id: "x", kind: "store", title: "Archive", object: { is: "boxes" } },
          { id: "y", kind: "limit", title: "Launch", object: { is: "beacon" } },
        ],
      },
    };
    const light = kitPicture(custom, KIT, { goal: false });
    const dark = kitPicture(custom, KIT, { dark: true, goal: false });
    expect(light.svg).toContain("#1d6fb8");
    expect(light.svg).toContain("#f4b942");
    expect(light.svg).toMatch(/Vault|VAULT/);
    expect(dark.svg).not.toBe(light.svg);
    expect(asImage(light)).toMatch(/^data:image\/svg\+xml,%3Csvg/);
  });

  it("renders a single ready or custom object as an image", () => {
    const ready = objectPicture({ is: "dial" }, {});
    const made = objectPicture({ is: "beacon" }, KIT);
    expect(ready.w).toBe(88);
    expect(ready.h).toBe(92);
    expect(ready.svg).toMatch(/^<svg /);
    expect(made.svg).toContain("#f4b942");
  });
});
