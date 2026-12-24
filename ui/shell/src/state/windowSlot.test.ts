// @vitest-environment happy-dom
// Two windows of Mini do not share a name at the host, and a window that is gone gives its name back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const held = new Set<string>();
const locks = {
  request: async (name: string, _o: unknown, run: (lock: object | null) => unknown) => {
    if (held.has(name)) { await run(null); return; }
    held.add(name);
    await run({ name });
    held.delete(name);
  },
};
const open = async () => { vi.resetModules(); const { windowSlot } = await import("./windowSlot"); await windowSlot(); return windowSlot; };
const have = (l: unknown) => Object.defineProperty(navigator, "locks", { configurable: true, value: l });
beforeEach(() => { held.clear(); have(locks); });
afterEach(() => { have(undefined); vi.restoreAllMocks(); });

it("gives each open window its own ending, and the first the plain name", async () => {
  const a = await open(), b = await open(), c = await open();
  expect([a(), b(), c()]).toEqual(["", "~2", "~3"]);
  held.delete("mini.window.2"); // that window was closed: the browser lets go of its lock
  expect((await open())()).toBe("~2");
});

it("is the plain name where there are no locks", async () => {
  have(undefined);
  expect((await open())()).toBe("");
});

it("keeps what each window shows apart at the host", async () => {
  held.add("mini.window.1");
  vi.resetModules();
  const { api } = await import("../api/client");
  const watch = vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 0 });
  vi.spyOn(api, "widgetRead").mockRejectedValue(new Error("not here"));
  const { watchWidgets, unwatchWidgets } = await import("./widgets");
  await watchWidgets("sidebar", [{ app: "a", widget: "w" }]);
  await unwatchWidgets("sidebar");
  expect(watch.mock.calls.map(([holder, list]) => [holder, list.length])).toEqual([["sidebar~2", 1], ["sidebar~2", 0]]);
}, 30_000); // it loads the whole state again
