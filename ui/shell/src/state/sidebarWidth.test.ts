// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => { localStorage.clear(); vi.resetModules(); });

it("retains the legacy 238 migration while preserving a newly chosen 238 after restart", async () => {
  localStorage.setItem("mini.sidebarWidth", "238");
  let store = await import("./store");
  expect(store.sidebarWidth.value).toBe(274);
  store.sidebarWidth.value = 238;
  expect(localStorage.getItem("mini.sidebarWidth")).toBe("238");
  vi.resetModules();
  store = await import("./store");
  expect(store.sidebarWidth.value).toBe(238);
});
