// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, button, cap, click, local, mount, must, post, request, reset, root, saveLocal, send, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";

const ON = { labsBlockersStay: true }, NOW = local(2026, 12, 16);
const ana = { id: "ana", name: "Ana" }, ben = { id: "ben", name: "Ben" };
const team = [
  post("a2", NOW - 1, body("", "", "- Waiting for keys\n- Slow builds"), ana), post("b1", local(2026, 12, 15), body("", "", "- No phone\n- No desk"), ben),
  post("a1", local(2026, 12, 14), body("", "", "- waiting for keys"), ana), post("a0", local(2026, 12, 13), body("", "", ""), ana),
];
const card = () => root.querySelector(".lab-card");
const row = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>(".standing-row")].find(b => b.textContent?.includes(text)), text);
const clipboard = vi.fn<(text: string) => Promise<void>>();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(state, { context: SHARED, updates: team });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard.mockReset().mockResolvedValue(undefined) } });
});
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("off: no trace of it, and on it asks for nothing more", async () => {
  await mount(App);
  expect(card()).toBeNull();
  expect(root.querySelector(".entry-marked, .entry[tabindex]")).toBeNull();
  const asked = request.mock.calls.length, stored = cap.mock.calls.length;
  await reset();
  Object.assign(state, { context: SHARED, updates: team });
  await mount(App, ON);
  expect(card()).not.toBeNull();
  expect([request.mock.calls.length, cap.mock.calls.length]).toEqual([asked, stored]);
});

it("lists what is in the way above the feed, folded to three, and says how it counts", async () => {
  await mount(App, ON);
  const monday = new Date(local(2026, 12, 14)).toLocaleDateString(undefined, { weekday: "long" });
  expect(card()?.textContent).toContain("Still in the way");
  expect(card()?.textContent).toContain("matched by its words");
  expect(card()?.compareDocumentPosition(must(root.querySelector(".feed-head"), "feed"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(row("Waiting for keys").textContent).toBe(`Waiting for keysAna · In 2 check-ins, since ${monday}`);
  expect(root.querySelectorAll(".standing-row")).toHaveLength(3);
  await click("Show 1 more");
  expect(row("Slow builds").textContent).toContain("Ana · Written once, today");
  await click("Show fewer");
  expect(root.querySelectorAll(".standing-row")).toHaveLength(3);
});

it("goes to the check-in it came from, also through a search, and unmarks it when focus leaves", async () => {
  await mount(App, ON);
  const search = must(root.querySelector<HTMLInputElement>('input[placeholder="Search check-ins"]'), "search");
  await act(() => { search.value = "phone"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.querySelectorAll(".entry")).toHaveLength(1);
  const keys = row("Waiting for keys");
  expect(keys.tagName).toBe("BUTTON");
  await act(() => keys.click());
  const marked = must(root.querySelector<HTMLElement>(".entry-marked"), "marked check-in");
  expect(marked.textContent).toContain("Slow builds");
  expect(document.activeElement).toBe(marked);
  expect(root.querySelectorAll(".entry")).toHaveLength(4);
  await act(() => row("No phone").click());
  expect(root.querySelectorAll(".entry-marked")).toHaveLength(1);
  expect(root.querySelector(".entry-marked")?.textContent).toContain("No desk");
  await act(() => row("No phone").focus());
  expect(root.querySelector(".entry-marked")).toBeNull();
});

it("copies the whole list, and says so when it cannot", async () => {
  await mount(App, ON);
  await click("Copy list");
  expect(clipboard.mock.calls[0]?.[0].split("\n")).toHaveLength(5);
  expect(root.textContent).toContain("Blockers copied.");
  clipboard.mockRejectedValueOnce(new Error("denied"));
  await click("Copy list");
  expect(root.textContent).toContain("Could not copy the blockers.");
});

it("turned off mid-use it takes its mark along", async () => {
  await mount(App, ON);
  await act(() => row("No phone").click());
  await send("settings", {});
  expect(card()).toBeNull();
  expect(root.querySelector(".entry-marked, .entry[tabindex]")).toBeNull();
  await send("settings", ON);
  expect(root.querySelector(".entry-marked")).toBeNull();
});

it("shows nothing with no blockers or while check-ins cannot be read, and speaks of one person in a personal list", async () => {
  state.updates = [post("a", NOW, body("- Done", "", "None"), ana)];
  await mount(App, ON);
  expect(card()).toBeNull();
  await reset();
  Object.assign(state, { context: SHARED, updates: "broken" });
  await mount(App, ON);
  expect(card()).toBeNull();
  await reset();
  saveLocal([post("l", NOW, body("", "", "- Keys"))]);
  await mount(App, ON);
  expect(card()?.textContent).toContain("Blockers from your latest check-in.");
  expect(row("Keys").textContent).toBe("KeysWritten once, today");
});

it("follows a blocker cleared by a new post", async () => {
  state.context = { workspace: "local:one" };
  saveLocal([post("l", local(2026, 12, 14), body("", "", "- Keys"))]);
  await mount(App, ON);
  expect(button("Copy list")).toBeDefined();
  await type("Completed", "Got the keys");
  await click("Post check-in");
  expect(card()).toBeNull();
});
