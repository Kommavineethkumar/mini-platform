import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ standalone: false, mini: { cap: vi.fn(async () => ({})) } }));
const sh = await import("./shell");

const posted: any[] = [];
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
