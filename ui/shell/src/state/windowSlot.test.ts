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

it("a second window that opens in no project does not end the set of the project the first one is in", async () => {
  held.add("mini.window.1");
  vi.resetModules();
  const { api } = await import("../api/client");
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  const { mySets, sidebarLoaded, sidebarWidgets } = await import("./widgets");
  const { contexts } = await import("./store");
  const { labsKnown } = await import("./labSignals");
  const { askTheClock } = await import("./mySetsStore");
  const { windowSlot } = await import("./windowSlot");
  const w = (id: string) => ({ id, app: "a", widget: id });
  sidebarLoaded.value = true; labsKnown.value = true;
  contexts.value = { local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never;
  sidebarWidgets.value = [w("trip")];
  mySets.value = { sets: [{ id: "own", name: "Own", items: [w("mine")], one: false }, { id: "plan", name: "Plan", items: [w("trip")], one: false, project: "pj_aaaaaaaa" }], on: "plan", place: "plan@pj_aaaaaaaa", placeBack: "own" };
  askTheClock();
  expect(await windowSlot()).toBe("~2");
  askTheClock();
  expect(sidebarWidgets.value.map((x) => x.widget)).toEqual(["trip"]);
  expect(mySets.value.place).toBe("plan@pj_aaaaaaaa");
}, 30_000);
