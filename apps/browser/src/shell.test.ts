import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ standalone: false, mini: { cap: vi.fn(async () => ({})), ui: { occlude: (on: boolean) => window.parent.postMessage({ mini: 1, type: "occlude", on }, "*") } } }));
const sh = await import("./shell");

const posted: unknown[] = [];
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
beforeEach(() => {
  posted.length = 0;
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: (m: unknown) => posted.push(m) } });
});
afterEach(() => { if (realParent) Object.defineProperty(window, "parent", realParent); });

describe("occlude: the Browser's own popups over native pages", () => {
  it("tells the shell once when the first popup opens and once when the last closes", () => {
    const a = sh.occlude("menu");
    expect(posted).toEqual([{ mini: 1, type: "occlude", on: true }]);
    const b = sh.occlude("omnibox");
    expect(posted).toHaveLength(1);
    a(); a();
    expect(posted).toHaveLength(1);
    expect(sh.occlusionHolders()).toEqual(["omnibox"]);
    b();
    expect(posted.at(-1)).toEqual({ mini: 1, type: "occlude", on: false });
    expect(posted).toHaveLength(2);
  });
});

describe("occlude with the Browser's own step for its page", () => {
  it("tells the shell only after the page is out of the way, and readiness waits for it", async () => {
    let finish!: () => void;
    const local = vi.fn((on: boolean) => (on ? new Promise<void>((r) => { finish = r; }) : undefined));
    sh.setLocalOcclusion(local);
    const release = sh.occlude("menu");
    expect(local).toHaveBeenCalledWith(true);
    expect(posted).toHaveLength(0);
    const ready = sh.occlusionReady();
    expect(ready).toBeInstanceOf(Promise);
    finish();
    await ready;
    await Promise.resolve();
    expect(posted).toEqual([{ mini: 1, type: "occlude", on: true }]);
    release();
    expect(local).toHaveBeenLastCalledWith(false);
    expect(posted.at(-1)).toEqual({ mini: 1, type: "occlude", on: false });
    expect(sh.occlusionReady()).toBeNull();
    sh.setLocalOcclusion(null);
  });
});

