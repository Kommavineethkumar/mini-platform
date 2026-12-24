import { describe, expect, it } from "vitest";
import { LATEST, THREAD_STEP, mountedOf, withBetween, withEarlier, withItem, type ThreadWindow } from "../src/ui/threadWindow";

const ids = (n: number, w: ThreadWindow) => { const m = mountedOf(n, w); return Array.from({ length: n }, (_, i) => i).filter((i) => m.has(i)); };

describe("the part of a chat that is mounted", () => {
  it("is all of a short chat and the end of a long one", () => {
    expect(ids(24, LATEST)).toHaveLength(24);
    expect(ids(100, LATEST)[0]).toBe(84);
    expect(mountedOf(100, LATEST)).toMatchObject({ first: 84, gap: null });
    expect(ids(100, withEarlier(100, LATEST))[0]).toBe(84 - THREAD_STEP);
  });

  it("goes a little way back in one piece, and far back as a part of its own", () => {
    expect(ids(600, withItem(600, LATEST, 570))[0]).toBe(570);
    const far = withItem(600, LATEST, 100);
    expect(mountedOf(600, far)).toMatchObject({ first: 100, gap: { from: 100 + THREAD_STEP, to: 584 } });
    expect(ids(600, far)).toHaveLength(THREAD_STEP + 16);
    // Another jump takes the place of the first; one to an item already there changes nothing.
    expect(ids(600, withItem(600, far, 300))).not.toContain(100);
    expect(withItem(600, far, 105)).toBe(far);
  });

  it("fills the gap from the side the person comes from, until it is one piece", () => {
    const gap = (w: ThreadWindow) => mountedOf(200, w).gap;
    let w = withItem(200, LATEST, 150);
    expect(gap(w)).toEqual({ from: 150 + THREAD_STEP, to: 184 });
    w = withBetween(200, w, true);
    expect(gap(w)).toEqual({ from: 150 + 2 * THREAD_STEP, to: 184 });
    w = withBetween(200, w, false);
    expect(gap(w)).toEqual({ from: 150 + 2 * THREAD_STEP, to: 184 - THREAD_STEP });
    for (let i = 0; i < 10 && gap(w); i++) w = withBetween(200, w, i % 2 === 0);
    expect(mountedOf(200, w)).toMatchObject({ first: 150, gap: null });
    expect(ids(200, w)).toHaveLength(50);
  });

  it("goes further back from an earlier part", () => {
    expect(mountedOf(600, withEarlier(600, withItem(600, LATEST, 100)))).toMatchObject({ first: 100 - THREAD_STEP, gap: { from: 100 + THREAD_STEP, to: 584 } });
    expect(mountedOf(600, withEarlier(600, withItem(600, LATEST, 5)))).toMatchObject({ first: 0 });
  });
});
