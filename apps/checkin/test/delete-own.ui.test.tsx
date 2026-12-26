// @vitest-environment happy-dom
// Deleting a check-in: only one's own on this device, with Undo where it was, and never over a newer change.
import { afterEach, expect, it, vi } from "vitest";
import { LOCAL, SHARED, body, button, cap, click, mount, post, reset, root, saveLocal, send, settle, state } from "./labsHarness";
import { act } from "preact/test-utils";
import type { Update } from "../src/core";
import { draftKey } from "../src/keptDraft";
import { withUpdate } from "../src/deleteOwn";
import { key } from "../src/service";

vi.mock("@mini/sdk", async () => {
  const { fake } = await import("./labsHarness");
  const kv = new Map<string, unknown>();
  return { mini: Object.assign(Object.create(null, Object.getOwnPropertyDescriptors(fake)), { kv: { get: async (k: string) => kv.get(k) ?? null, set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); }, all: kv } }) };
});
const { mini } = await import("@mini/sdk");
const { App } = await import("../src/App");
const kept = (mini.kv as unknown as { all: Map<string, unknown> }).all;

const NOW = Date.now(), DELETE = "Delete this check-in";
const mine = [post("c", NOW - 1000, body("Third", "", "")), post("b", NOW - 2000, body("Second", "", ""), { name: "You" }, "at_risk"), post("a", NOW - 9e7, body("First", "", ""))];
const saved = () => (state.store.get(key(LOCAL, "updates")) as Update[]).map(u => u.id);
const cards = () => [...root.querySelectorAll<HTMLElement>("article.entry")].map(e => e.dataset.row);
const line = () => root.querySelector(".entry-gone");
const remove = async (id: string) => { await act(async () => { root.querySelector<HTMLButtonElement>(`[data-delete="${id}"] button`)?.click(); }); await settle(); };
const swap = cap.getMockImplementation();
afterEach(async () => { await reset(); kept.clear(); if (swap) cap.mockImplementation(swap); });

it("deletes one, says so where it was, and Undo puts it back as it was", async () => {
  saveLocal(mine);
  kept.set(draftKey(LOCAL, "edit:b"), { done: "Second, half changed", next: "", blockers: "", health: "at_risk", at: NOW });
  await mount(App);
  await remove("b");
  expect(saved()).toEqual(["c", "a"]);
  expect(cards()).toEqual(["c", "a"]);
  expect(kept.size).toBe(0);
  expect(line()?.previousElementSibling?.getAttribute("data-row")).toBe("c");
  expect(line()?.querySelector("[role=status]")?.textContent).toBe("Check-in deleted.");
  expect(document.activeElement).toBe(button("Undo"));
  await click("Undo");
  expect(state.store.get(key(LOCAL, "updates"))).toEqual(mine);
  expect(cards()).toEqual(["c", "b", "a"]);
  expect(line()).toBeNull();
  expect(document.activeElement).toBe(root.querySelector('[data-delete="b"] button'));
});

it("deletes the only one, and closing the message leaves a first visit", async () => {
  saveLocal(mine.slice(0, 1));
  await mount(App);
  await remove("c");
  expect(saved()).toEqual([]);
  expect(root.textContent).toContain("No check-ins yet");
  await click("Close this message");
  expect(line()).toBeNull();
  expect((document.activeElement as HTMLElement | null)?.textContent).toBe("Recent check-ins");
});

it("leaves one that changed in another window, and says so under it", async () => {
  saveLocal(mine);
  await mount(App);
  saveLocal(mine.map(u => u.id === "b" ? { ...u, body: body("Newer words", "", "") } : u));
  await remove("b");
  expect(saved()).toEqual(["c", "b", "a"]);
  expect(cards()).toEqual(["c", "b", "a"]);
  expect(line()?.previousElementSibling?.getAttribute("data-row")).toBe("b");
  expect(line()?.querySelector("[role=alert]")?.textContent).toBe("This check-in was changed somewhere else. It was not deleted.");
  expect(button("Undo")).toBeUndefined();
});

it("keeps a check-in posted in another window at the same moment", async () => {
  saveLocal(mine);
  await mount(App);
  const other = post("d", NOW, body("From the other window", "", ""));
  let once = true;
  cap.mockImplementation(async (name, op, a) => {
    if (op === "compareExchange" && once) { once = false; saveLocal([other, ...mine]); return { swapped: false }; }
    return swap?.(name, op, a);
  });
  await remove("a");
  expect(saved()).toEqual(["d", "c", "b"]);
});

it("a delete that could not be confirmed changes nothing on screen", async () => {
  saveLocal(mine);
  await mount(App);
  cap.mockImplementation(async (name, op, a) => { if (op === "compareExchange") throw new Error("lost"); return swap?.(name, op, a); });
  await remove("c");
  expect(cards()).toEqual(["c", "b", "a"]);
  expect(line()?.textContent).toContain("Could not confirm the change.");
});

it("is not offered in a shared project, and its message stays behind in the workspace it was for", async () => {
  saveLocal(mine);
  await mount(App);
  await remove("b");
  state.updates = [post("s", NOW, body("Shared", "", ""), { id: "me1", name: "Me" })];
  state.context = SHARED;
  await send("context", SHARED);
  expect(cards()).toEqual(["s"]);
  expect(line()).toBeNull();
  expect(button(DELETE)).toBeUndefined();
  expect(button("More for this check-in")).toBeDefined();
});

it("puts one back where its time says, once", () => {
  const [c, b, a] = mine;
  if (!a || !b || !c) throw new Error("fixture");
  expect(withUpdate([c, b], a)).toEqual(mine);
  expect(withUpdate([b, a], c)).toEqual(mine);
  expect(withUpdate(mine, b)).toBe(mine);
});
