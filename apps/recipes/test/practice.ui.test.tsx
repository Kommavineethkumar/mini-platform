// @vitest-environment happy-dom
// "Practice" in a recipe's sheet (Labs, `labsPractice`): off, the sheet is as it was; on, a press reads what only reads and
// calls nothing else, can be stopped, and says when it is out of date.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { type Recipe, AGENT_APP } from "../src/core";
import { Detail } from "../src/ui/Detail";
import { api } from "../src/ui/api";

const RECIPE: Recipe = {
  id: "digest", title: "Digest", description: "", icon: "note", category: "notes",
  inputs: [{ name: "q", label: "About", type: "text", required: true, default: "plans" }],
  prompt: "Sum up {{steps.0.output.text}}",
  steps: [
    { action: "notes.search.v1", label: "Find notes", input: { query: "{{q}}" } },
    { action: "notes.create.v1", label: "Write a note", input: { title: "Digest of {{q}}", noteId: "n_1" } },
    { action: "notes.create.v1", label: "Link it", input: { text: "See {{steps.1.output.id}}" } },
  ],
  apps: ["dev.mini.notes"], actions: ["notes.search.v1", "notes.create.v1"], mode: "ask",
};
const ACTIONS = [{ id: "notes.search.v1", appId: "dev.mini.notes", title: "Search", sideEffect: "none" }, { id: "notes.create.v1", appId: "dev.mini.notes", title: "Create", sideEffect: "local" }];

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
let listeners: Map<string, Set<(v: unknown) => void>>;
let settings: Record<string, unknown>;
let list: { mockRejectedValue(e: unknown): unknown };
let call: ReturnType<typeof vi.fn>;
let kvSet: unknown;
beforeEach(() => {
  settings = { labsPractice: true };
  listeners = new Map();
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings);
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: (v: unknown) => void) => {
    const s = listeners.get(ev) ?? new Set(); s.add(cb); listeners.set(ev, s);
    return () => { s.delete(cb); };
  }) as never);
  list = vi.spyOn(mini, "cap").mockResolvedValue({ actions: ACTIONS } as never);
  call = vi.fn(async () => ({ text: "Two plans", items: [{ id: "n1", title: "Plan A", token: "abc12345" }] }));
  vi.spyOn(mini, "call").mockImplementation(call as never);
  kvSet = vi.spyOn(mini.kv, "set").mockResolvedValue();
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, openView() {} } });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks();
});
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const show = async (recipe = RECIPE) => { await act(() => render(<Detail recipe={recipe} installed={new Set(["dev.mini.notes", AGENT_APP])} catalogue="checked" onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root)); await settle(); };
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`No button ${text}`); await act(() => { b.click(); }); await settle(); };
const panel = () => document.querySelector<HTMLElement>('section[aria-label="Practice"]');
const set = async (v: Record<string, unknown>) => { settings = v; await act(() => { for (const cb of listeners.get("settings") ?? []) cb(v); }); await settle(); };
const type = async (v: string) => { const i = document.querySelector<HTMLInputElement>('.mini-sheet input[type="text"]'); if (!i) throw new Error("No input"); await act(() => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };

it("off, the sheet is as it was: no button, no wrapped footer, nothing asked of the host", async () => {
  settings = {};
  await show();
  expect(button("Practice")).toBeUndefined();
  expect(document.querySelector(".rc-foot")).toBeNull();
  expect([...document.querySelectorAll(".mini-sheet .df button")].map((b) => b.textContent?.trim())).toEqual(["Edit", "Keep in Notes", "Make it a routine", "Run"]);
  expect(document.querySelector(".mini-sheet .df")?.children).toHaveLength(5); // the four buttons and the space between them
  expect(list).not.toHaveBeenCalled();
});

it("reads the step that only reads, as this app, and shows the rest without running it", async () => {
  await show();
  expect(call).not.toHaveBeenCalled(); // only a press starts it
  await press("Practice");
  expect(call.mock.calls.map((c) => c.slice(0, 2))).toEqual([["notes.search.v1", { query: "plans" }]]);
  expect(kvSet).not.toHaveBeenCalled();
  const p = panel();
  expect([...(p?.querySelectorAll(".pr-fate") ?? [])].map((x) => x.textContent)).toEqual(["Read", "Not run", "Not run", "Not sent"]);
  const text = p?.textContent ?? "";
  expect(text).toContain("What it found");
  expect(text).toContain("Two plans");
  expect(text).toContain("Plan A");
  expect(text).not.toContain("abc12345");
  expect(text).toContain("Digest of plans");
  expect(text).toContain("See Comes from step 2 when it runs");
  expect(p?.querySelector(".rc-prompt")?.textContent).toContain("Sum up Two plans");
  expect(p?.querySelector(".pr-line")?.textContent).toBe("1 step read, 2 would change something, the agent part was not sent, nothing was changed.");
  // Run is still the one primary action, and ready.
  const primary = [...document.querySelectorAll<HTMLButtonElement>(".mini-sheet .btn.primary")];
  expect(primary.map((b) => [b.textContent?.trim(), b.disabled])).toEqual([["Run", false]]);
});

it("Stop ends it while a step waits; Run cannot overlap it; the focus stays on the one button", async () => {
  call.mockImplementation(() => new Promise(() => {}));
  await show();
  button("Practice")?.focus();
  await press("Practice");
  const stop = button("Stop");
  expect(document.activeElement).toBe(stop);
  expect(button("Run")?.disabled).toBe(true);
  expect(panel()?.querySelector(".pr-line")?.textContent).toBe("Reading step 1 of 3…");
  await press("Stop");
  expect(panel()?.querySelector(".pr-line")?.textContent).toContain("Practice stopped");
  expect(button("Practice")).toBe(stop);
  expect(button("Run")?.disabled).toBe(false);
});

it("is out of date once an input changes, during or after, and right again when it changes back", async () => {
  let finish: (v: unknown) => void = () => {};
  call.mockImplementation(() => new Promise((r) => { finish = r; }));
  await show();
  await press("Practice");
  await type("other");
  expect(panel()?.textContent).toContain("out of date");
  await act(() => { finish({ text: "Old" }); }); await settle();
  expect(panel()?.textContent).toContain("Digest of plans"); // still what it was started with
  expect(panel()?.textContent).toContain("Practice again");
  await type("plans");
  expect(panel()?.textContent).not.toContain("out of date");
  await show({ ...RECIPE, mode: "full" }); // edited since
  expect(panel()?.textContent).toContain("out of date");
});

it("an input that is missing says so and asks the host nothing", async () => {
  await show({ ...RECIPE, inputs: [{ name: "q", label: "About", type: "text", required: true }] });
  await press("Practice");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("About is required.");
  expect(list).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
});

it("a list that cannot be read runs nothing", async () => {
  list.mockRejectedValue(new Error("offline"));
  await show();
  await press("Practice");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("none of them ran");
  expect(call).not.toHaveBeenCalled();
});

it("turned off while it goes, it stops and goes; turned on again, the button is back with nothing shown", async () => {
  let signal: AbortSignal | undefined;
  call.mockImplementation((_a: string, _i: unknown, o: { signal: AbortSignal }) => { signal = o.signal; return new Promise(() => {}); });
  await show();
  await press("Practice");
  await set({ labsPractice: false });
  expect(signal?.aborted).toBe(true);
  expect(panel()).toBeNull();
  expect(button("Stop")).toBeUndefined();
  expect(button("Run")?.disabled).toBe(false);
  await set({ labsPractice: true });
  expect(button("Practice")).toBeTruthy();
  expect(panel()).toBeNull();
});

it("closing the sheet or changing workspace stops it, and a real run takes its place", async () => {
  const signals: AbortSignal[] = [];
  call.mockImplementation((_a: string, _i: unknown, o: { signal: AbortSignal }) => { signals.push(o.signal); return new Promise(() => {}); });
  await show();
  await press("Practice");
  await act(() => { for (const cb of listeners.get("context") ?? []) cb({}); }); await settle();
  expect(signals[0]?.aborted).toBe(true);
  expect(panel()).toBeNull();
  await press("Practice");
  await act(() => render(null, root));
  expect(signals[1]?.aborted).toBe(true);

  call.mockResolvedValue({ text: "x" });
  const run = vi.spyOn(api, "run").mockResolvedValue({ id: "1", recipeId: "digest", at: 1, durationMs: 1, via: "manual", status: "ok", summary: "Done", steps: [] });
  await show();
  await press("Practice");
  expect(panel()).toBeTruthy();
  await press("Run");
  expect(run).toHaveBeenCalledTimes(1);
  expect(panel()).toBeNull();
});
