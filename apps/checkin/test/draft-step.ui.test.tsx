// @vitest-environment happy-dom
// A button that fills or clears the check-in form never costs a person their words, and one press takes it back.
import { afterEach, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { SHARED, box, button, click, must, mount, reset, root, send, state, type } from "./labsHarness";
import { addLines, taskBase } from "../src/draftStep";
import { dayString } from "../src/days";

vi.mock("@mini/sdk", async () => {
  const { fake } = await import("./labsHarness");
  const kv = new Map<string, unknown>();
  return { mini: Object.assign(Object.create(null, Object.getOwnPropertyDescriptors(fake)), { kv: { get: async (k: string) => kv.get(k) ?? null, set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); }, all: kv } }) };
});
const { mini } = await import("@mini/sdk");
const { App } = await import("../src/App");
const kept = (mini.kv as unknown as { all: Map<string, unknown> }).all;

const task = (id: string, title: string, columnId = "todo") => ({ id, title, columnId, column: columnId, updatedAt: Date.now() });
/** Due today, so a draft lists it as next. */
const dueNow = (id: string, title: string) => ({ ...task(id, title), due: dayString(Date.now()) });
const health = () => must(root.querySelector<HTMLSelectElement>(".composer-foot select"), "health");
const setHealth = (v: string) => act(() => { health().value = v; health().dispatchEvent(new Event("change", { bubbles: true })); });
afterEach(async () => { await reset(); kept.clear(); });

it("adds your tasks after what you wrote, and Undo leaves only your words", async () => {
  state.tasks = [task("1", "Ship it", "done"), dueNow("2", "Plan the launch"), dueNow("3", "New task")];
  await mount(App);
  await type("Completed", "Fixed sign-in with Ana");
  await type("Up next", "* plan the launch");
  await click("Draft from my tasks");
  expect(box("Completed").value).toBe("Fixed sign-in with Ana\n- Ship it");
  expect(box("Up next").value).toBe("* plan the launch\n- New task");
  expect(root.querySelector(".kept-draft")?.textContent).toBe("Added 2 lines from your tasks in the last 7 days. Undo");
  await click("Undo");
  expect(box("Completed").value).toBe("Fixed sign-in with Ana");
  expect(box("Up next").value).toBe("* plan the launch");
  expect(button("Undo")).toBeUndefined();
  expect(document.activeElement).toBe(box("Completed"));
});

it("keeps the health you chose, and says so when there is nothing to add", async () => {
  state.tasks = [{ ...task("1", "Stuck"), blocked: true }];
  await mount(App);
  await setHealth("at_risk");
  await click("Draft from my tasks");
  expect(health().value).toBe("at_risk");
  await type("Blockers", "- Stuck");
  await click("Draft from my tasks");
  expect(root.textContent).toContain("Your tasks are already in this check-in.");
  state.tasks = [];
  await type("Blockers", "Mine");
  await click("Draft from my tasks");
  expect(root.textContent).toContain("You have no tasks on the Board to add.");
  expect(box("Blockers").value).toBe("Mine");
});

it("brings an untouched task draft up to date instead of listing a task twice", async () => {
  state.tasks = [dueNow("1", "Plan")];
  await mount(App);
  await type("Completed", "Mine");
  await click("Draft from my tasks");
  state.tasks = [task("1", "Plan", "done")];
  await click("Draft from my tasks");
  expect([box("Completed").value, box("Up next").value]).toEqual(["Mine\n- Plan", ""]);
  await click("Undo");
  expect([box("Completed").value, box("Up next").value]).toEqual(["Mine", ""]);
});

it("offers no Undo once you have written more, so it can take nothing newer away", async () => {
  state.tasks = [dueNow("1", "Plan")];
  await mount(App);
  await click("Draft from my tasks");
  await type("Up next", "- Plan\n- And this");
  expect(button("Undo")).toBeUndefined();
});

it("gives back a check-in cleared by Start over, but never in another project", async () => {
  kept.set("checkin:local:local%3Aone::draft", { done: "Long story", next: "", blockers: "", health: "at_risk", at: Date.now() });
  await mount(App);
  await click("Start over");
  expect(box("Completed").value).toBe("");
  await click("Undo");
  expect(box("Completed").value).toBe("Long story");
  expect(health().value).toBe("at_risk");
  await type("Completed", "");
  expect(button("Undo")).toBeUndefined();
});

it("forgets the cleared words when the project changes", async () => {
  kept.set("checkin:local:local%3Aone::draft", { done: "Private", next: "", blockers: "", health: "on_track", at: Date.now() });
  await mount(App);
  await click("Start over");
  expect(button("Undo")).toBeDefined();
  state.context = SHARED;
  await send("context", SHARED);
  expect(button("Undo")).toBeUndefined();
  expect(root.textContent).not.toContain("Private");
});

it("adds only lines a box does not say yet, and starts again only from an untouched draft", () => {
  const form = { done: "- A", next: "", blockers: "" }, more = { done: "* a.\n- B\n- b", next: " \n-", blockers: "" };
  expect(addLines(form, more)).toEqual({ words: { done: "- A\n- B", next: "", blockers: "" }, added: 1 });
  const step = { kind: "tasks" as const, before: { ...form, health: "on_track" as const }, after: { ...form, done: "- A\n- B", health: "on_track" as const }, said: "" };
  expect(taskBase(step.after, step)).toEqual(form);
  expect(taskBase({ ...form, done: "- A\n- B2" }, step).done).toBe("- A\n- B2");
  expect(taskBase(step.after, { ...step, kind: "picked" }).done).toBe("- A\n- B");
});

it("a task draft says nothing twice that another box says already", () => {
  const form = { done: "Mine\nb", next: "", blockers: "c." }, more = { done: "- A", next: "- B (was due Dec 20)\n- C", blockers: "" };
  expect(addLines(form, more, true)).toEqual({ words: { done: "Mine\nb\n- A", next: "", blockers: "c." }, added: 1 });
  expect(addLines(form, more).added).toBe(3);
});

it("suggests a health again for the next check-in after one is posted", async () => {
  await mount(App);
  await type("Completed", "Done");
  await setHealth("on_track");
  await click("Post check-in");
  state.tasks = [{ ...task("1", "Stuck"), blocked: true }];
  await click("Draft from my tasks");
  expect(health().value).toBe("off_track");
});

it("says what was added, or what is still missing, in a line that was there before", async () => {
  state.tasks = [task("1", "Ship it", "done"), dueNow("2", "Plan the launch")];
  await mount(App);
  const said = [...root.querySelectorAll('.composer > .sr-only[role="status"]')].at(-1);
  expect(said?.textContent).toBe("");
  await click("Post check-in");
  expect(said?.textContent).toBe("Write a line in one of the boxes, or choose how it is going. Nothing was posted.");
  await click("Draft from my tasks");
  expect(said?.textContent).toMatch(/^Added .* from your tasks/);
});
