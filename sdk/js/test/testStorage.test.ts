// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

// What Node 25+ leaves a DOM test with: a `localStorage` global that is there but undefined.
function asNodeLeavesIt(key: "localStorage" | "sessionStorage") {
  Object.defineProperty(globalThis, key, { get: () => undefined, configurable: true, enumerable: true });
}

async function setup() {
  vi.resetModules();
  await import("@mini/types/testStorage.ts");
}

afterEach(async () => { await setup(); localStorage.clear(); sessionStorage.clear(); });

describe("the DOM storage test setup", () => {
  it("puts the window's storage back where Node's own global shadowed it", async () => {
    asNodeLeavesIt("localStorage");
    asNodeLeavesIt("sessionStorage");
    expect(globalThis.localStorage).toBeUndefined();
    await setup();
    expect(localStorage).not.toBe(sessionStorage);
    sessionStorage.setItem("s", "1");
    expect(localStorage.getItem("s")).toBeNull();
    localStorage.setItem("k", "v");
    expect(localStorage.getItem("k")).toBe("v");
    localStorage.clear();
    expect(localStorage.getItem("k")).toBeNull();
  });

  it("leaves a test free to replace the storage afterwards", async () => {
    await setup();
    const fake = { getItem: () => "stub" };
    vi.stubGlobal("localStorage", fake);
    expect(localStorage.getItem("k")).toBe("stub");
    vi.unstubAllGlobals();
    expect(localStorage.getItem("k")).toBeNull();
  });

  it("leaves a storage that already works alone", async () => {
    await setup();
    const before = localStorage;
    await setup();
    expect(localStorage).toBe(before);
  });
});
