import { describe, expect, it } from "vitest";
import { canBack, canForward, step, trailAt, visit } from "./trail";

describe("a frame tab's back/forward list", () => {
  it("starts at the tab's address with nothing either way", () => {
    const t = trailAt(undefined, "https://a/");
    expect([t.urls, t.i, canBack(t), canForward(t)]).toEqual([["https://a/"], 0, false, false]);
  });
  it("walks back and forward, and stops at the ends", () => {
    let t = trailAt(undefined, "https://a/");
    for (const u of ["https://b/", "https://c/"]) t = visit(t, u);
    t = step(step(t, "back"), "back");
    expect([t.urls[t.i], canBack(t), canForward(t)]).toEqual(["https://a/", false, true]);
    expect(step(t, "back")).toBe(t);
    t = step(step(t, "forward"), "forward");
    expect([t.urls[t.i], canForward(t)]).toEqual(["https://c/", false]);
    expect(step(t, "forward")).toBe(t);
  });
  it("drops what was ahead when going somewhere new, and does not repeat the page it is on", () => {
    let t = trailAt(undefined, "https://a/");
    for (const u of ["https://b/", "https://c/"]) t = visit(t, u);
    t = visit(step(step(t, "back"), "back"), "https://d/");
    expect(t.urls).toEqual(["https://a/", "https://d/"]);
    expect(visit(t, "https://d/")).toBe(t);
  });
  it("starts over when the tab is no longer at the address the list says", () => {
    const t = visit(trailAt(undefined, "https://a/"), "https://b/");
    expect(trailAt(t, "https://b/")).toBe(t);
    expect(trailAt(t, "https://z/").urls).toEqual(["https://z/"]);
  });
});
