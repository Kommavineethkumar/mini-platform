// @vitest-environment happy-dom
// "Sum up this week" as one person sees it. What the text says: week-summary.test.ts.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WayValue } from "../src/openBlockers";
import type { TalkValue } from "../src/replies";
import { body, button, click, fake, local, LOCAL, mount, must, post, request, reset, root, saveLocal, send, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

const NOW = local(2026, 12, 17, 15), DAY = 86_400_000;
const ben = { id: "u2", name: "Ben" }, me = { id: "me1", name: "Me" };
const feed = [post("b1", NOW - DAY, body("- Demo", "- Search", "- API keys"), ben, "at_risk"), post("b0", NOW - 8 * DAY, body("- Old", "", ""), ben)];
const mini = fake as unknown as Record<string, unknown>, writeText = vi.fn(async (_: string) => {});
const join = (viewer = false) => joinRooms([makeRoom<WayValue>("blockers", { viewer }), makeRoom<TalkValue>("replies", { viewer })]);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(state, { context: SHARED, updates: feed, people: [ben, me].map(p => ({ ...p, role: "member" })) });
  mini.kv = { get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); } };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: writeText.mockReset() } });
  join();
});
const usual = request.getMockImplementation();
afterEach(async () => { await reset(); if (usual) request.mockImplementation(usual); delete mini.collab; delete mini.kv; vi.useRealTimers(); });
const dialog = () => root.querySelector<HTMLElement>('[role="dialog"]') ?? document.querySelector<HTMLElement>('[role="dialog"]');
const area = () => must(dialog()?.querySelector("textarea"), "the text");
const write = async (text: string) => { await act(async () => { area().value = text; area().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const posts = () => request.mock.calls.filter(c => c[1] === "POST" && String(c[2]).endsWith("/updates"));

it("opens the week as text, and copies it as the person left it", async () => {
  await mount(App);
  await click("Sum up this week");
  expect(area().value).toContain("Completed\n- Demo (Ben)");
  expect(area().value).toContain("Not checked in yet\n- Me");
  await write("My words");
  await click("Copy");
  expect(writeText).toHaveBeenCalledWith("My words");
  expect(dialog()?.textContent).toContain("Copied.");
  expect(posts()).toEqual([]);
});

it("posts what is written, once however often it is pressed, after saying who can read it", async () => {
  await mount(App);
  await click("Sum up this week");
  expect(dialog()?.textContent).toContain("everyone in Launch can read it among the check-ins, with your name");
  await write("My words");
  const b = must(button("Post as a project update"), "Post");
  await act(async () => { b.click(); b.click(); }); await settle();
  expect(posts().map(c => c[3])).toEqual([{ health: "at_risk", title: expect.stringMatching(/^Summary of the check-ins, /), body: "My words", syncProjectHealth: false }]);
  expect(dialog()).toBeNull();
  expect(root.textContent).toContain("Summary posted. Everyone in Launch can read it among the check-ins.");
  expect(root.querySelector(".entry .body")?.textContent).toBe("My words");
});

it("keeps the words when it was refused, and when the page is closed", async () => {
  await mount(App);
  await click("Sum up this week");
  await write("My words");
  request.mockImplementation(async (a, method, path, b) => { if (method === "POST" && path.endsWith("/updates")) throw Object.assign(new Error("The project is archived."), { code: "forbidden" }); return usual?.(a, method, path, b); });
  await click("Post as a project update");
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Nothing was posted. The project is archived.");
  expect(area().value).toBe("My words");
  await click("Close");
  await click("Sum up this week");
  expect(area().value).toBe("My words");
});

it("never writes over the person’s words when a check-in comes in, and offers to begin again, with a way back", async () => {
  await mount(App);
  await click("Sum up this week");
  await write("My words");
  state.updates = [post("m1", NOW, body("- Mine", "", ""), me), ...feed];
  await send("portal.invalidate", {});
  expect(area().value).toBe("My words");
  await click("Put it together again");
  expect(area().value).toContain("- Mine (Me)");
  await click("Undo");
  expect(area().value).toBe("My words");
  expect(button("Put it together again")).toBeUndefined();
});

it("each week keeps its own words", async () => {
  await mount(App);
  await click("Sum up this week");
  await write("This one");
  const pick = async (name: string) => { await act(async () => { must([...dialog()?.querySelectorAll<HTMLElement>("[role=radio], button, [role=tab]") ?? []].find(b => b.textContent?.trim() === name), name).click(); }); await settle(); };
  await pick("Last week");
  expect(area().value).toContain("- Old (Ben)");
  await pick("This week");
  expect(area().value).toBe("This one");
});

it("a viewer copies and cannot post, and a personal workspace has none of it", async () => {
  join(true);
  await mount(App);
  await click("Sum up this week");
  expect(button("Post as a project update")).toBeUndefined();
  expect(dialog()?.textContent).toContain("view only, so you can copy this but not post it");
  await click("Copy");
  expect(writeText).toHaveBeenCalledTimes(1);
  await reset();
  Object.assign(state, { context: LOCAL }); saveLocal(feed);
  await mount(App);
  expect(button("Sum up this week")).toBeUndefined();
});
