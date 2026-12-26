// @vitest-environment happy-dom
// Changing a check-in after it is posted: only one's own on this device, never another's, and never over a newer change.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { LOCAL, SHARED, body, button, cap, click, must, mount, post, reset, root, saveLocal, settle, state } from "./labsHarness";
import type { Update } from "../src/core";
import { boxesOf } from "../src/ownEdit";
import { key } from "../src/service";

vi.mock("@mini/sdk", async () => {
  const { fake } = await import("./labsHarness");
  const kv = new Map<string, unknown>();
  return { mini: Object.assign(Object.create(null, Object.getOwnPropertyDescriptors(fake)), { kv: { get: async (k: string) => kv.get(k) ?? null, set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); }, all: kv } }) };
});
const { mini } = await import("@mini/sdk");
const { App } = await import("../src/App");
const kept = (mini.kv as unknown as { all: Map<string, unknown> }).all;

const NOW = Date.now(), EDIT = "Edit this check-in";
const mine = [post("b", NOW - 1000, body("Shiped the form", "Write", "")), post("a", NOW - 9e7, body("Older", "", ""))];
const saved = () => state.store.get(key(LOCAL, "updates")) as Update[];
const editor = () => root.querySelector(".entry-edit");
const field = (i: number) => must(editor()?.querySelectorAll("textarea")[i], `box ${i}`);
const write = async (i: number, text: string) => { await act(() => { field(i).value = text; field(i).dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const swap = cap.getMockImplementation();
afterEach(async () => { await reset(); kept.clear(); if (swap) cap.mockImplementation(swap); });

it("fixes the words and the health of a posted check-in where it stands", async () => {
  saveLocal(mine);
  await mount(App);
  await click(EDIT);
  expect([field(0).value, field(1).value, field(2).value]).toEqual(["Shiped the form", "Write", ""]);
  expect(document.activeElement).toBe(field(0));
  await write(0, "Shipped the form");
  await act(() => { const s = must(editor()?.querySelector("select"), "health"); s.value = "at_risk"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Save changes");
  expect(saved()).toEqual([{ ...mine[0], body: body("Shipped the form", "Write", ""), health: "at_risk" }, mine[1]]);
  expect(editor()).toBeNull();
  expect(root.querySelector("article")?.textContent).toContain("Shipped the form");
  expect(root.textContent).toContain("Check-in changed.");
  expect(document.activeElement).toBe(button(EDIT));
});

it("Cancel changes nothing and keeps nothing", async () => {
  saveLocal(mine);
  await mount(App);
  await click(EDIT);
  await write(0, "Other words");
  await click("Cancel");
  await click(EDIT);
  expect(field(0).value).toBe("Shiped the form");
  expect(saved()).toEqual(mine);
  expect(kept.size).toBe(0);
});

it("brings unsaved changes back when the view was closed half way", async () => {
  saveLocal(mine);
  await mount(App);
  await click(EDIT);
  await write(0, "Half a thought");
  act(() => render(null, root));
  await mount(App);
  await click(EDIT);
  expect(field(0).value).toBe("Half a thought");
  expect(editor()?.textContent).toContain("Changes you had not saved are back.");
});

it("never writes over a newer change, and keeps the typed words on screen", async () => {
  saveLocal(mine);
  await mount(App);
  await click(EDIT);
  await write(0, "My version");
  const newer = [{ ...must(mine[0], "newest"), body: body("From the other window", "", "") }, ...mine.slice(1)];
  saveLocal(newer);
  await click("Save changes");
  expect(saved()).toEqual(newer);
  expect(editor()?.querySelector('[role="alert"]')?.textContent).toContain("This check-in was changed somewhere else.");
  expect(field(0).value).toBe("My version");
});

it("says so when the save is not confirmed", async () => {
  saveLocal(mine);
  await mount(App);
  await click(EDIT);
  await write(0, "My version");
  cap.mockImplementation(async (name, op, a) => { if (op === "compareExchange") throw new Error("disk"); return swap?.(name, op, a); });
  await click("Save changes");
  expect(editor()?.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm the change.");
  expect(field(0).value).toBe("My version");
});

it("cannot save an emptied check-in", async () => {
  saveLocal([must(mine[1], "older")]);
  await mount(App);
  await click(EDIT);
  await write(0, "  ");
  expect(button("Save changes")?.disabled).toBe(true);
});

it("is not offered in a shared project, not even on one's own", async () => {
  state.context = SHARED;
  state.updates = [post("x", NOW, body("Mine", "", ""), { id: "me1", name: "Me" })];
  await mount(App);
  expect(root.textContent).toContain("Mine");
  expect(button(EDIT)).toBeUndefined();
});

it("opens only a check-in it can write back exactly as it was", () => {
  expect(boxesOf(body("- A\n  more\n\n- B", "", "x"))).toEqual({ done: "- A\n  more\n\n- B", next: "", blockers: "x" });
  expect(boxesOf("Release snapshot captured.")).toBeNull();
  expect(boxesOf(`Intro\n${body("A", "", "")}`)).toBeNull();
  expect(boxesOf(body("A\n## Up next\nB", "C", ""))).toBeNull();
});
