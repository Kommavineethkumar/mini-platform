// @vitest-environment happy-dom
// Taking a milestone or a sign-off of one's own out of Release gates, and putting it back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, cap, click, fake, LOCAL, mount, reset, root, settle, state } from "./labsHarness";
vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { key } from "../src/service";

const MS = key(LOCAL, "milestones"), SIGNS = key(LOCAL, "signoffs:m1");
const line = (id: string) => ({ id, title: `Line ${id}`, reviewedAt: null });
const mini = fake as unknown as { cap: unknown };
beforeEach(() => {
  state.store.set(MS, [{ id: "m1", title: "Beta" }, { id: "m2", title: "Launch" }]);
  state.store.set(SIGNS, [line("a"), line("b"), line("c")]);
});
afterEach(async () => { await reset(); mini.cap = cap; });
const titles = () => (state.store.get(MS) as { title: string }[]).map(m => m.title);
const lines = () => (state.store.get(SIGNS) as { id: string }[]).map(s => s.id);
const chosen = () => root.querySelector("select")?.value;

it("removes the milestone that is open, goes to the next, and Undo brings it back with its sign-offs", async () => {
  await mount(App);
  await click("Release gates");
  expect(chosen()).toBe("m1");
  await click("Remove this milestone");
  expect(titles()).toEqual(["Launch"]);
  expect(chosen()).toBe("m2");
  expect(root.querySelector(".gate-gone")?.textContent).toBe("Removed Beta. Undo");
  expect(document.activeElement).toBe(button("Undo"));
  await click("Undo");
  expect(titles()).toEqual(["Beta", "Launch"]);
  expect(chosen()).toBe("m1");
  expect(root.textContent).toContain("Line b");
  expect(root.querySelector(".gate-gone")).toBeNull();
});

it("says so when it could not be removed, and keeps it", async () => {
  await mount(App);
  await click("Release gates");
  mini.cap = async (name: string, op: string, a: never) => { if (op === "compareExchange") throw new Error("down"); return cap(name, op, a); };
  await click("Remove this milestone"); await settle();
  expect(titles()).toEqual(["Beta", "Launch"]);
  expect(chosen()).toBe("m1");
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm the change");
  expect(root.querySelector(".gate-gone")).toBeNull();
});

it("puts a sign-off back where it was, and forgets it when the view changes", async () => {
  await mount(App);
  await click("Release gates");
  await click("Remove Line b");
  expect(lines()).toEqual(["a", "c"]);
  await click("Undo");
  expect(lines()).toEqual(["a", "b", "c"]);
  await click("Remove Line c");
  await click("Check-ins"); await click("Release gates");
  expect(root.querySelector(".gate-gone")).toBeNull();
});
