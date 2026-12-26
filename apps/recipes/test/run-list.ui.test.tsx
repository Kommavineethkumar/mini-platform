// @vitest-environment happy-dom
// "Run for a list" and "Use last answers" in a recipe's sheet: one run at a time through api.run, a row for each, Stop, trying
// the failed ones again, a table to copy, and the refusals. The rules are in run-list.test.ts and last-answers.test.ts.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Recipe, type RecipeInput, type RecipeStep, type RunOutput } from "../src/core";
import { answersToKeep } from "../src/lastAnswers";
import { api } from "../src/ui/api";
import { Detail } from "../src/ui/Detail";

const NOTES = "dev.mini.notes";
const PAGE: RecipeInput = { name: "url", label: "Page address", type: "url", required: true };
const SAVE: RecipeStep = { action: "notes.create.v1", label: "Save a note", input: { text: "{{url}}" } };
const RECIPE: Recipe = {
  id: "save-page", title: "Save a page", description: "", icon: "wand", category: "browser", prompt: "", createdAt: 1,
  inputs: [PAGE, { name: "tag", label: "Tag", type: "text" }],
  steps: [SAVE], apps: [NOTES], actions: ["notes.create.v1"], mode: "ask",
};
const out = (more: Partial<RunOutput> = {}): RunOutput => ({
  id: "r1", recipeId: RECIPE.id, at: 1, durationMs: 1, via: "manual", status: "ok", summary: "1/1 steps done",
  steps: [{ action: "notes.create.v1", label: "Save a note", status: "ok", output: { title: "Saved" }, ms: 1 }], ...more,
});
const LISTED = [{ id: "notes.create.v1", appId: NOTES, title: "Create note", sideEffect: "local" as const }];

let root: HTMLElement, store: Map<string, unknown>, toast: ReturnType<typeof vi.fn>, copied: string[], context: (() => void) | undefined, workspace: string;
let oldUi: PropertyDescriptor | undefined;
beforeEach(() => {
  store = new Map<string, unknown>([[KEY.recipe + RECIPE.id, RECIPE]]);
  copied = []; workspace = "w1";
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: () => void) => { if (ev === "context") context = cb; return () => {}; }) as never);
  vi.spyOn(mini, "context", "get").mockImplementation(() => ({ workspace }) as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => store.get(k)) as never);
  vi.spyOn(mini.kv, "set").mockImplementation(async (k, v) => { store.set(k, v); });
  vi.spyOn(mini.kv, "delete").mockImplementation(async (k) => { store.delete(k); });
  vi.spyOn(api, "actions").mockResolvedValue(LISTED);
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  toast = vi.fn();
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, toastError() {} } });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks();
});

const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const show = async (recipe = RECIPE, more: { onClose?: () => void; onHeld?: (h: boolean) => void } = {}) => {
  await act(() => render(<Detail recipe={recipe} installed={new Set([NOTES])} catalogue="checked" onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} {...more} />, root));
  await settle();
};
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t || b.getAttribute("aria-label") === t);
const press = async (t: string) => {
  const b = button(t);
  if (!b) throw new Error(`Missing ${t}`);
  await act(async () => { b.click(); });
  await settle();
};
const type = (el: HTMLInputElement | HTMLTextAreaElement | null, v: string) => act(() => {
  if (!el) throw new Error("No field");
  el.value = v; el.dispatchEvent(new Event("input", { bubbles: true }));
});
const area = () => root.querySelector("textarea");
const fields = () => [...root.querySelectorAll<HTMLInputElement>("input")];
const words = () => [...root.querySelectorAll(".rlist-word")].map((w) => w.textContent);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
/** Which of the list a run is: so that all of them can be undone together (list-runs.test.ts). */
const part = (n: number, name: string) => [[], [], { id: expect.stringMatching(/^list_/), n, name }] as const;
const line = () => root.querySelector(".rlist-line")?.textContent;
/** `api.run` that waits for the test to answer each call. */
function held() {
  const waiting: ((v: RunOutput | Error) => void)[] = [];
  const run = vi.spyOn(api, "run").mockImplementation(() => new Promise((ok, no) => { waiting.push((v) => (v instanceof Error ? no(v) : ok(v))); }));
  return { run, answer: async (v: RunOutput | Error = out()) => { must(waiting.shift())(v); await settle(); } };
}

it("runs once for each pasted value, one after another, with the other inputs the same", async () => {
  const { run, answer } = held();
  await show();
  await press("Run for a list…");
  expect(document.activeElement).toBe(area());
  await type(area(), "https://a.test\n\nb.test\nhttps://a.test\nhttps://c.test\n");
  expect(root.textContent).toContain("3 runs, one after another. Left out: 1 repeated, 1 blank line.");
  await type(must(fields().find((f) => f.type === "text")), "work");
  expect(run).not.toHaveBeenCalled();
  await press("Run 3 times");
  expect(run).toHaveBeenCalledExactlyOnceWith("save-page", { url: "https://a.test", tag: "work" }, false, ...part(0, "https://a.test"));
  expect(words()).toEqual(["Running", "Waiting", "Waiting"]);
  await answer();
  expect(run).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenLastCalledWith("save-page", { url: "https://b.test", tag: "work" }, false, ...part(1, "https://b.test"));
  expect(words()).toEqual(["Done", "Running", "Waiting"]);
  expect(root.querySelector(".rlist-at")?.textContent).toBe("1 of 3 run");
  await answer(new Error("The page did not load."));
  await answer();
  expect(words()).toEqual(["Done", "Failed", "Done"]);
  expect(line()).toBe("2 done, 1 failed");
  expect(root.textContent).toContain("The page did not load.");

  await press("Copy results");
  expect(copied[0]).toBe("Page address\tResult\tWhat happened\tWhat it gave\nhttps://a.test\tDone\t\tSaved\nhttps://b.test\tFailed\tThe page did not load.\t\nhttps://c.test\tDone\t\tSaved");

  // Only the failed one goes again.
  await press("Try the one that failed again");
  expect(run).toHaveBeenCalledTimes(4);
  // No run of it was kept, so the worker is told that the person said so (list-go-on.test.tsx).
  expect(run).toHaveBeenLastCalledWith("save-page", { url: "https://b.test", tag: "work" }, false, [], [], { id: expect.stringMatching(/^list_/), n: 1, name: "https://b.test", again: true });
  await answer();
  expect(line()).toBe("3 done");
  expect(store.has(KEY.last + RECIPE.id)).toBe(false); // a list is not a run by hand to repeat
});

it("Stop lets the run going on finish and leaves the rest, which can go on later", async () => {
  const { run, answer } = held();
  await show();
  await press("Run for a list…");
  await type(area(), "https://a.test\nhttps://b.test\nhttps://c.test");
  await press("Run 3 times");
  await press("Stop after this one");
  expect(button("Stopping…")).toBeTruthy();
  await answer();
  expect(run).toHaveBeenCalledTimes(1);
  expect(words()).toEqual(["Done", "Not run", "Not run"]);
  expect(line()).toBe("1 done, 2 not run");
  await press("Run the 2 left");
  await answer(); await answer();
  expect(run).toHaveBeenCalledTimes(3);
  expect(line()).toBe("3 done");
});

it("asks before the sheet closes on a list that is going, and starts no other run once it is closed", async () => {
  const { run, answer } = held();
  const onClose = vi.fn(), onHeld = vi.fn();
  await show(RECIPE, { onClose, onHeld });
  await press("Run for a list…");
  await type(area(), "https://a.test\nhttps://b.test\nhttps://c.test");
  expect(onHeld).toHaveBeenLastCalledWith(true);
  await press("Run 3 times");
  await press("Close");
  expect(onClose).not.toHaveBeenCalled();
  expect(root.textContent).toContain("Stop the list and close?");
  await press("Keep going");
  expect(root.textContent).not.toContain("Stop the list and close?");
  await press("Close");
  await press("Stop and close");
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(toast).toHaveBeenLastCalledWith("Stopped the list. 2 did not run.");
  await answer();
  expect(run).toHaveBeenCalledTimes(1);
});

it("starts no other run when the sheet goes away by itself, the workspace changes or the recipe does", async () => {
  const { run, answer } = held();
  await show();
  await press("Run for a list…");
  await type(area(), "https://a.test\nhttps://b.test");
  await press("Run 2 times");
  workspace = "w2";
  await answer();
  expect(run).toHaveBeenCalledTimes(1);
  expect(root.textContent).toContain("You moved to another workspace or project, so the rest did not run.");
  await press("Run the one left");
  expect(run).toHaveBeenCalledTimes(2);
  await answer();

  await press("Back to the list");
  await press("Run 2 times");
  await show({ ...RECIPE, mode: "full" });
  await answer();
  expect(run).toHaveBeenCalledTimes(3);
  expect(root.textContent).toContain("The recipe changed, so the rest did not run.");

  await press("Back to the list");
  await press("Run 2 times");
  await act(() => render(null, root));
  await answer();
  expect(run).toHaveBeenCalledTimes(4);
});

it("nothing runs when a step's app is not there, an input is missing or the list is too long", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(out());
  vi.mocked(api.actions).mockResolvedValue([]);
  await show({ ...RECIPE, inputs: [PAGE, { name: "tag", label: "Tag", type: "text", required: true }] });
  await press("Run for a list…");
  expect(must(button("Run")).disabled).toBe(true);
  await type(area(), Array.from({ length: 101 }, (_, i) => `https://a.test/${i}`).join("\n"));
  expect(must(button("Run")).disabled).toBe(true);
  expect(root.textContent).toContain("up to 100. Take 1 out.");
  await type(area(), "https://a.test");
  await press("Run 1 time");
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Tag is required.");
  await type(must(fields().find((f) => f.type === "text")), "work");
  await press("Run 1 time");
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("“Save a note” isn’t available in this workspace. Nothing ran.");
  expect(area()?.value).toBe("https://a.test");
  expect(run).not.toHaveBeenCalled();
});

it("is not offered where a step asks first, which is said, or where the agent does the rest", async () => {
  await show({ ...RECIPE, steps: [{ ...SAVE, ask: true }] });
  expect(button("Run for a list…")).toBeUndefined();
  expect(root.textContent).toContain("“Save a note” asks you first, at every run");
  await show({ ...RECIPE, id: "other", prompt: "Read {{url}}" });
  expect(button("Run for a list…")).toBeUndefined();
  expect(root.textContent).not.toContain("run for a list");
});

it("starts the list with the address already typed, and goes back to one run with the inputs as they were", async () => {
  await show();
  await type(must(fields().find((f) => f.type === "url")), "https://a.test");
  await press("Run for a list…");
  expect(area()?.value).toBe("https://a.test");
  await press("Run once");
  expect(area()).toBeNull();
  expect(must(fields().find((f) => f.type === "url")).value).toBe("https://a.test");
  expect(document.activeElement).toBe(button("Run for a list…"));
});

it("offers what was typed the last time it worked, fills it in, and takes it back", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(out());
  await show();
  expect(button("Use last answers")).toBeUndefined();
  await type(must(fields()[0]), "https://a.test/weekly");
  await type(must(fields()[1]), "password=hunter22");
  await press("Run");
  expect(run).toHaveBeenCalledTimes(1);
  expect(store.get(KEY.last + RECIPE.id)).toMatchObject({ values: { url: "https://a.test/weekly" } });
  expect(JSON.stringify([...store.values()])).not.toContain("hunter22");

  await act(() => render(null, root));
  await show();
  expect(fields().map((f) => f.value)).toEqual(["", ""]); // offered, not filled in by itself
  expect(root.textContent).toContain("Last time: https://a.test/weekly");
  await press("Use last answers");
  expect(must(fields()[0]).value).toBe("https://a.test/weekly");
  expect(document.activeElement).toBe(fields()[0]);
  await press("Clear");
  expect(must(fields()[0]).value).toBe("");
  await press("Forget");
  expect(button("Use last answers")).toBeUndefined();
  expect(store.has(KEY.last + RECIPE.id)).toBe(false);
});

it("does not remember a run that failed, or one whose recipe is gone by the time it ends", async () => {
  const { answer } = held();
  await show();
  await type(must(fields()[0]), "https://a.test");
  await press("Run");
  await answer(out({ status: "error", summary: "Failed", steps: [{ action: "notes.create.v1", status: "error", error: "no", ms: 1 }] }));
  expect(store.has(KEY.last + RECIPE.id)).toBe(false);
  await press("Run");
  store.delete(KEY.recipe + RECIPE.id);
  await answer();
  expect(store.has(KEY.last + RECIPE.id)).toBe(false);
});

it("reads them again for another workspace, and not for inputs that changed", async () => {
  store.set(KEY.last + RECIPE.id, answersToKeep(RECIPE, { url: "https://a.test/one" }));
  await show();
  expect(root.textContent).toContain("https://a.test/one");
  store.delete(KEY.last + RECIPE.id);
  await act(() => context?.());
  await settle();
  expect(root.textContent).not.toContain("https://a.test/one");
  store.set(KEY.last + RECIPE.id, answersToKeep(RECIPE, { url: "https://a.test/one" }));
  await show({ ...RECIPE, inputs: [{ ...PAGE, label: "Address" }] });
  expect(root.textContent).not.toContain("https://a.test/one");
});
