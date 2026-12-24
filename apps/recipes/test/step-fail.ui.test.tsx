// @vitest-environment happy-dom
// "If step 1 fails" in the recipe editor (Labs, `labsStepRetry`): off, the editor doesn't show it and saving keeps it; on,
// "Try again" is offered only for a step the host lists as reading.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { type Recipe, type RunRecord, BOT_TRIGGER } from "../src/core";
import { type ActionInfo, api } from "../src/ui/api";
import { Editor } from "../src/ui/Editor";
import { RunResult } from "../src/ui/parts";

const RECIPE: Recipe = {
  id: "fixture", title: "Fixture", description: "", icon: "wand", category: "other", inputs: [], prompt: "",
  steps: [{ action: "notes.search.v1", input: {}, onFail: "retry" }, { action: "notes.create.v1", input: {} }, { action: BOT_TRIGGER, input: { botId: "b", event: "recipes.step" }, onFail: "carry" }],
  apps: ["dev.mini.notes"], actions: ["notes.search.v1", "notes.create.v1", BOT_TRIGGER], mode: "ask",
};
const ACTIONS: ActionInfo[] = [
  { id: "notes.search.v1", appId: "dev.mini.notes", appName: "Notes", title: "Search notes", sideEffect: "none" },
  { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create note", sideEffect: "local" },
];

let root: HTMLElement;
let settings: Record<string, unknown>;
let onSettings: Set<(v: unknown) => void>;
let save: { mock: { calls: [Recipe][] } };
beforeEach(() => {
  settings = { labsStepRetry: true };
  onSettings = new Set();
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings);
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: (v: unknown) => void) => { if (ev === "settings") onSettings.add(cb); return () => { onSettings.delete(cb); }; }) as never);
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {} } as never);
  vi.spyOn(api, "bots").mockResolvedValue([]);
  save = vi.spyOn(api, "save").mockImplementation(async (r) => r) as never;
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const show = async (actions = ACTIONS, recipe = RECIPE) => { await act(() => render(<Editor recipe={recipe} actions={actions} onClose={() => {}} onSaved={() => {}} />, root)); };
const pick = (n: number) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent === `If step ${n} fails`); return l ? document.getElementById(l.htmlFor) as HTMLSelectElement | null : null; };
const options = (n: number) => [...(pick(n)?.options ?? [])].map((o) => o.textContent);
const choose = async (n: number, v: string) => { const s = pick(n); if (!s) throw new Error("No choice"); await act(() => { s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); }); };
const press = async (text: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === text); await act(async () => { b?.click(); await new Promise((r) => setTimeout(r, 0)); }); };
const kept = () => save.mock.calls[0]?.[0].steps.map((s) => s.onFail);
const set = async (v: Record<string, unknown>) => { settings = v; await act(() => { for (const cb of [...onSettings]) cb(v); }); };

it("off, the editor doesn't show it, and saving does not drop it", async () => {
  settings = {};
  await show();
  expect(document.body.textContent).not.toMatch(/If step \d fails/);
  await press("Save");
  expect(kept()).toEqual(["retry", undefined, "carry"]);
});

it("offers Try again only for the step that just reads, and says why not for the others", async () => {
  await show();
  expect(options(1)).toEqual(["Stop", "Try again", "Carry on without it"]);
  expect(options(2)).toEqual(["Stop", "Carry on without it"]);
  expect(options(3)).toEqual(["Stop", "Carry on without it"]);
  expect([pick(1)?.value, pick(2)?.value, pick(3)?.value]).toEqual(["retry", "stop", "carry"]);
  const hint = (n: number) => document.getElementById(pick(n)?.getAttribute("aria-describedby") ?? "")?.textContent;
  expect(hint(1)).toBe("Up to 2 more times, after 2 and then 10 seconds. If it still fails, the run stops.");
  expect(hint(2)).toContain("repeating a change could do it twice");
  expect(hint(3)).toContain("partly done");
});

it("does not offer Try again for a step only its own app says just reads", async () => {
  const id = "orders.list.v1";
  await show([{ id, appId: "com.example.orders", title: "List orders", sideEffect: "none" }], { ...RECIPE, actions: [id], steps: [{ action: id, input: {}, onFail: "retry" }] });
  expect(options(1)).toEqual(["Stop", "Carry on without it"]);
  expect(pick(1)?.value).toBe("stop");
});

it("keeps what is chosen, and Stop is kept as nothing", async () => {
  await show();
  await choose(1, "stop");
  await choose(2, "carry");
  await press("Save");
  expect(kept()).toEqual([undefined, "carry", "carry"]);
  expect(save.mock.calls[0]?.[0].steps[0]).not.toHaveProperty("onFail");
});

it("a saved Try again on a step that changes things shows as what a run does: stop", async () => {
  await show(ACTIONS.map((a) => ({ ...a, sideEffect: "local" as const })));
  expect(pick(1)?.value).toBe("stop");
  expect(options(1)).toEqual(["Stop", "Carry on without it"]);
  await act(() => render(null, root));
  await show([]); // the list has not come yet: nothing is said about it
  expect(pick(1)?.value).toBe("retry");
});

it("turned on and off while the editor is open: it comes and goes, and what was chosen stays", async () => {
  await show();
  await choose(2, "carry");
  await set({});
  expect(pick(2)).toBeNull();
  await set({ labsStepRetry: true });
  expect(pick(2)?.value).toBe("carry");
});

it("a run's result says what happened to the step", async () => {
  const run: RunRecord = { id: "x", recipeId: "fixture", at: 1, durationMs: 1, via: "manual", status: "partial", summary: "Search failed, carried on (1/2 steps done)", steps: [
    { action: "notes.search.v1", label: "Search", status: "error", error: "Down", note: "Failed, carried on", passedOver: true, ms: 1 },
    { action: "notes.get.v1", label: "Read", status: "ok", note: "Tried 3 times, then worked", tries: 3, ms: 1 }] };
  await act(() => render(<RunResult run={run} />, root));
  expect(root.textContent).toContain("Partly done");
  expect(root.textContent).toContain("Search · Down · Failed, carried on");
  expect(root.textContent).toContain("Read · Tried 3 times, then worked");
});
