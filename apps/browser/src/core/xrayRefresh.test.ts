// X-ray (Labs), round seventy-three: site information reads the page again once a load it was open for finishes.
import { describe, expect, it } from "vitest";
import { REFRESH_DONE, REFRESH_WAITING, loadFinished, refreshLine } from "./xrayRefresh";

describe("X-ray, following a reload while site information is open", () => {
  it("counts only a load that was under way and has now finished", () => {
    expect(loadFinished(true, false)).toBe(true);
    expect(loadFinished(false, false)).toBe(false);
    expect(loadFinished(false, true)).toBe(false);
    expect(loadFinished(true, true)).toBe(false);
  });

  it("says the figures will follow while loading, then that they did, and nothing before a read or while watching", () => {
    expect(refreshLine({ loading: true, read: true, refreshed: false, watching: false })).toBe(REFRESH_WAITING);
    expect(refreshLine({ loading: true, read: true, refreshed: true, watching: false })).toBe(REFRESH_WAITING);
    expect(refreshLine({ loading: false, read: true, refreshed: true, watching: false })).toBe(REFRESH_DONE);
    expect(refreshLine({ loading: false, read: true, refreshed: false, watching: false })).toBeNull();
    expect(refreshLine({ loading: true, read: false, refreshed: false, watching: false })).toBeNull();
    expect(refreshLine({ loading: true, read: true, refreshed: true, watching: true })).toBeNull();
    for (const line of [REFRESH_WAITING, REFRESH_DONE]) expect(line).not.toMatch(/—/);
  });
});
