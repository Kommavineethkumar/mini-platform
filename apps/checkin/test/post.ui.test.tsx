// @vitest-environment happy-dom
// Posting: an empty check-in is not sent, a press says that it is under way, and what went wrong is said beside the button. And
// the two small fields: Enter adds a milestone, Escape and "Clear search" leave the keyboard in the search box.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, cap, click, LOCAL, mount, must, post, request, reset, root, saveLocal, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { key } from "../src/service";

beforeEach(() => { state.context = LOCAL; });
afterEach(reset);
const ASK = "Write a line in one of the boxes, or choose how it is going. Nothing was posted.";
const posts = () => request.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/updates"));
const kept = () => (state.store.get(key(LOCAL, "updates")) as { health: string }[] | undefined) ?? [];
const field = (name: string) => must(root.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`) ?? [...root.querySelectorAll<HTMLInputElement>("input")].find(i => i.labels?.[0]?.textContent === name), name);
const fill = async (el: HTMLInputElement | HTMLSelectElement, value: string, event = "input") => { await act(() => { el.focus(); el.value = value; el.dispatchEvent(new Event(event, { bubbles: true })); }); await settle(); };
const press = async (el: Element, k: string) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); await act(async () => { el.dispatchEvent(e); }); await settle(); return e; };

it("does not post an empty check-in: it asks for a line and brings the keyboard to the first box", async () => {
  state.context = SHARED;
  await mount(App);
  await click("Post check-in");
  expect(posts()).toHaveLength(0);
  expect(root.textContent).toContain(ASK);
  expect(document.activeElement).toBe(root.querySelector(".composer textarea"));
  await type("Completed", "Sent the budget");
  expect(root.textContent).not.toContain(ASK);
  await click("Post check-in");
  expect(posts()).toHaveLength(1);
  // The form is empty again after a post, and that is no reason to ask.
  expect(root.textContent).not.toContain(ASK);
});

it("counts the words of a list, not its dashes", async () => {
  await mount(App);
  await type("Completed", "- Order flour\n- Print 200 menus");
  expect(root.querySelector(".composer-foot")?.textContent).toContain("5 words");
});

it("takes a check-in that only says how it is going, once somebody chose that", async () => {
  await mount(App);
  await click("Post check-in");
  expect(kept()).toHaveLength(0);
  const health = must([...root.querySelectorAll("select")].find(s => s.labels?.[0]?.textContent === "How is it going?"), "health");
  await fill(health, "at_risk", "change");
  expect(root.textContent).not.toContain(ASK);
  await click("Post check-in");
  expect(kept().map(u => u.health)).toEqual(["at_risk"]);
});

it("says that it is posting, and what went wrong beside the button", async () => {
  await mount(App);
  await type("Completed", "Sent the budget");
  const usual = must(cap.getMockImplementation(), "storage");
  let refuse = () => {};
  cap.mockImplementation((name, op, a) => (op === "compareExchange" ? new Promise((_done, no) => { refuse = () => no(new Error("The disk is full.")); }) : usual(name, op, a)));
  await click("Post check-in");
  expect(must(button("Posting…"), "the button while it posts").disabled).toBe(true);
  await act(async () => { refuse(); }); await settle();
  cap.mockImplementation(usual);
  const alerts = [...root.querySelectorAll('[role="alert"]')];
  expect(alerts).toHaveLength(1);
  expect(alerts[0]?.closest(".composer")).not.toBeNull();
  expect(button("Post check-in")?.disabled).toBe(false);
  await click("Post check-in");
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(kept()).toHaveLength(1);
});

it("adds a milestone with Enter", async () => {
  await mount(App);
  await click("Milestones");
  await press(field("Name"), "Enter");
  expect(root.textContent).toContain("No active milestones");
  await fill(field("Name"), "Spring release");
  await press(field("Name"), "Enter");
  expect(root.querySelector("h2")?.textContent).toBe("Readiness");
  expect((state.store.get(key(LOCAL, "milestones")) as { title: string }[]).map(m => m.title)).toEqual(["Spring release"]);
});

it("says how many check-ins a search finds, in a line that was there before", async () => {
  saveLocal(["One", "Two", "Three", "Four"].map((text, n) => post(`p${n}`, 1000 - n, text)));
  await mount(App);
  const lines = [...root.querySelectorAll('[role="status"]')], search = field("Search check-ins");
  await fill(search, "two");
  expect(lines.map(l => l.textContent)).toContain("1 check-in found");
  await fill(search, "nowhere");
  expect(lines.map(l => l.textContent)).toContain("No check-ins match");
  await fill(search, "");
  expect(lines.some(l => /found|match/.test(l.textContent ?? ""))).toBe(false);
});

it("clears the search with Escape or its button, and stays in the search box", async () => {
  saveLocal(["One", "Two", "Three", "Four"].map((text, n) => post(`p${n}`, 1000 - n, text)));
  await mount(App);
  const search = field("Search check-ins");
  await fill(search, "two");
  expect(root.querySelectorAll(".entry")).toHaveLength(1);
  expect((await press(search, "Escape")).defaultPrevented).toBe(true);
  expect(search.value).toBe("");
  expect(root.querySelectorAll(".entry")).toHaveLength(4);
  // With nothing to clear, Escape is left to Mini.
  expect((await press(search, "Escape")).defaultPrevented).toBe(false);
  await fill(search, "nowhere");
  const clear = must(button("Clear search"), "clear");
  await act(async () => { clear.focus(); clear.click(); }); await settle();
  expect(document.activeElement).toBe(search);
});
