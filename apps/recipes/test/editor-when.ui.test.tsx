// @vitest-environment happy-dom
// "When" at the end of the recipe editor: the routine made with the recipe, by the same form and checks as its own sheet; what is
// said when it can't be made; and one Undo for both. Also the steps folded to one line each.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe, Routine } from "../src/core";
import { type ActionInfo, api } from "../src/ui/api";
import { Editor, type RecipeForm, type SavedMore } from "../src/ui/Editor";

const NOTE: ActionInfo = { id: "notes.create.v1", appId: "dev.mini.notes", title: "Create a note", sideEffect: "local", input: { type: "object", required: ["text"], properties: { text: { type: "string" } } } };
const ACTIONS: ActionInfo[] = [NOTE, { id: "platform.notify.v1", appId: "dev.mini.platform", title: "Tell", sideEffect: "local", input: { type: "object", required: ["text"], properties: { text: { type: "string" } } } },
  { id: "schedule.events.list.v1", appId: "dev.mini.schedule", title: "Read", sideEffect: "none", input: { type: "object", properties: {} } }];
const MINE: Recipe = { id: "mine", title: "Tidy up", description: "", icon: "wand", category: "other", inputs: [], prompt: "", apps: [], mode: "ask", actions: ["notes.create.v1", "platform.notify.v1"],
  steps: [{ action: "notes.create.v1", input: { text: "Bins out" }, label: "Write it down" }, { action: "platform.notify.v1", input: { text: "Done" }, label: "Tell me" }] };
let root: HTMLElement, toasts: unknown[][], order: string[], routines: Routine[];
let refuse: string | undefined, saved: { r: Recipe; more?: SavedMore | undefined }[], onlyMe: string, calls: string[];
beforeEach(() => {
  toasts = []; order = []; routines = []; refuse = undefined; saved = []; onlyMe = "shown"; calls = [];
  vi.spyOn(mini, "settings", "get").mockReturnValue({} as never);
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast: (...a: unknown[]) => { toasts.push(a); }, openView() {} } as never);
  vi.spyOn(mini, "call").mockImplementation((async (id: string) => { calls.push(id); if (id === "schedule.events.list.v1") return { onlyMe, events: [] }; return { deleted: true }; }) as never);
  vi.spyOn(api, "save").mockImplementation(async (r) => { order.push("save"); return r; });
  vi.spyOn(api, "replace").mockImplementation(async (r) => { order.push("recipe"); return { recipe: { ...r, id: "made" }, back: async () => { order.push("recipe back"); } }; });
  vi.spyOn(api, "saveRoutine").mockImplementation(async (r) => { order.push("routine"); if (refuse) throw new Error(refuse); routines.push(r); return undefined; });
  vi.spyOn(api, "removeRoutine").mockImplementation(async () => { order.push("routine gone"); });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const wait = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const open = async (o: Partial<Parameters<typeof Editor>[0]> = {}) => { await act(() => render(<Editor actions={ACTIONS} onClose={() => {}} onSaved={(r, more) => { saved.push({ r, more }); }} {...o} />, root)); await wait(); };
const all = <T extends HTMLElement = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const press = async (label: string) => {
  const b = all("button, summary, [role=radio]").find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label);
  if (!b) throw new Error(`no button ${label}: ${all("button").map((x) => x.textContent || x.getAttribute("aria-label")).join(" | ")}`);
  await act(() => { b.focus(); b.click(); }); await wait();
};
const row = () => document.querySelector<HTMLDetailsElement>(".rc-when");
const says = () => row()?.querySelector("summary")?.textContent;
const own = (o: Partial<Recipe> = {}) => ({ copyOf: { ...MINE, ...o } });

it("is one folded line that says by hand, and then saves only the recipe", async () => {
  await open(own());
  expect(row()?.open).toBe(false);
  expect(says()).toBe("When: by hand");
  await press("Save");
  expect(order).toEqual(["save"]);
  expect(toasts).toEqual([["Recipe created"]]);
});

it("makes the routine with the recipe from the time in its name, with one toast and one Undo for both", async () => {
  await open(own({ title: "Bins, every Friday" }));
  await press("At a time");
  expect(says()).toBe("When: every Friday at 08:30");
  await press("Save");
  expect(order).toEqual(["recipe", "routine"]);
  expect(routines[0]).toMatchObject({ recipeId: "made", label: "Bins, every Friday (my copy)", schedule: { kind: "days", days: [5], at: "08:30" }, enabled: true, allow: [], notify: "toast" });
  expect(toasts).toEqual([["Recipe created. It runs every Friday at 08:30", "Undo"]]);
  expect(await saved[0]?.more?.back?.()).toBe("“Bins, every Friday (my copy)” and its routine are taken back. Both are in Recently deleted, under More.");
  expect(order.slice(2)).toEqual(["routine gone", "recipe back"]);
});

it("never saves a new recipe over one with the same title", async () => {
  await open({ ...own(), recipes: [{ ...MINE, id: "tidy-up-my-copy" }] });
  await press("Save");
  expect(vi.mocked(api.save).mock.calls[0]?.[0].id).toBe("tidy-up-my-copy-2");
});

it("puts a changed recipe back as it was, together with taking its new routine away", async () => {
  await open({ recipe: MINE });
  await press("At a time");
  await press("Save");
  expect(toasts[0]?.[0]).toMatch(/^Recipe saved\. It runs every /);
  await saved[0]?.more?.back?.();
  expect(order).toEqual(["recipe", "routine", "routine gone", "recipe back"]);
});

it("keeps the recipe and gives the reason when the routine can't be made", async () => {
  refuse = "This version of Mini can't run routines.";
  await open(own());
  await press("At a time");
  await press("Save");
  expect(order).toEqual(["recipe", "routine"]);
  expect(saved[0]?.r.id).toBe("made");
  expect(saved[0]?.more).toEqual({ failed: "This version of Mini can't run routines." });
  expect(toasts).toEqual([]);
});

it("asks for what is missing before anything is saved, says what a run by itself leaves out, and asks about events only the person sees", async () => {
  onlyMe = "hidden";
  await open(own({ actions: ["schedule.events.list.v1", ...MINE.actions], steps: [{ action: "schedule.events.list.v1", input: {} }, { ...MINE.steps[0] as Recipe["steps"][0], ask: true }], inputs: [{ name: "place", label: "Which place", type: "text", required: true }] }));
  expect(calls).toEqual([]);
  await press("At a time");
  await wait(20);
  expect(row()?.textContent).toContain("Run by itself, it leaves out “Write it down”, because that asks you first.");
  expect(row()?.textContent).toContain("Events only you can see");
  await press("Save");
  expect(order).toEqual([]);
  expect(row()?.querySelector('[role="alert"]')?.textContent).toBe("Which place is required.");
  expect(document.activeElement).toBe(row()?.querySelector('[role="alert"]'));
  await press("When something happens");
  await press("Save");
  expect(order).toEqual([]);
  expect(row()?.querySelector('[role="alert"]')?.textContent).toBe("Pick what the routine waits for.");
});

it("keeps the time in the draft, and shows it again", async () => {
  let draft: RecipeForm | null = null;
  await open({ onDraft: (f) => { draft = f; }, starter: true, draft: { title: "Every Monday", steps: [] } as never });
  await press("At a time");
  expect(says()).toBe("When: every Monday at 08:30");
  const kept = JSON.parse(JSON.stringify(draft)) as RecipeForm;
  expect(kept.runs).toMatchObject({ by: "schedule", schedule: { kind: "days", days: [1] } });
  await act(() => render(null, root));
  await open({ draft: kept, onDraft: (f) => { draft = f; } });
  expect(says()).toBe("When: every Monday at 08:30");
  expect(row()?.open).toBe(true);
  await press("By hand");
  expect((draft as RecipeForm | null)?.runs).toBeUndefined();
});

it("leaves the routines there are to their own sheet, and a page watch to its lab", async () => {
  await open({ recipe: MINE, routines: [{ id: "rt", recipeId: "mine", label: "x", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [] }] });
  expect(row()).toBeNull();
  expect(document.body.textContent).toContain("When: every day at 09:00. Change it under Routines.");
  await act(() => render(null, root));
  await open(own({ actions: ["browser.page.compare.v1"], steps: [{ action: "browser.page.compare.v1", input: {} }] }));
  expect(row()).toBeNull();
  expect(document.body.textContent).toContain("Checking a page by itself is still being tried out");
});

it("folds the steps to a line each, opens one at a time, and goes through and moves them with the arrow keys", async () => {
  await open({ recipe: MINE });
  const heads = () => all(".rc-step-h"), bodies = () => all(".rc-step-in").map((b) => !b.hidden);
  const key = async (k: string, o: KeyboardEventInit = {}) => { await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await wait(); };
  expect(bodies()).toEqual([false, false]);
  expect(heads().map((h) => h.textContent)).toEqual(["1Write it downText: Bins out", "2Tell meText: Done"]);
  await act(() => { heads()[0]?.focus(); heads()[0]?.click(); });
  expect(bodies()).toEqual([true, false]);
  await key("ArrowDown");
  expect(document.activeElement).toBe(heads()[1]);
  await act(() => heads()[1]?.click());
  expect(bodies()).toEqual([false, true]);
  await act(() => heads()[1]?.click());
  await key("ArrowUp", { altKey: true });
  expect(all("[data-step]").map((c) => c.getAttribute("aria-label"))).toEqual(["Step 1: Tell me", "Step 2: Write it down"]);
  expect(document.activeElement).toBe(heads()[0]);
  expect(bodies()).toEqual([false, false]);
});

it("asks a question in the person's words: its name is made from them and stays once a step uses it", async () => {
  await open({ copyOf: { ...MINE, prompt: "x" } });
  await press("Add a question");
  const q = () => all<HTMLInputElement>("[data-ask] input");
  expect(document.activeElement).toBe(q()[0]);
  const type = async (el: HTMLInputElement | HTMLTextAreaElement | undefined, v: string) => { await act(() => { if (el) { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); } }); await wait(); };
  await type(q()[0], "Which page?");
  const name = () => all<HTMLInputElement>("[data-ask] details input").at(-1)?.value;
  expect(name()).toBe("whichPage");
  expect(all<HTMLSelectElement>("[data-ask] select")[0]?.options[1]?.textContent).toBe("A day");
  await type(all<HTMLTextAreaElement>("textarea").find((t) => t.value === "x"), "Read {{whichPage}}");
  await type(q()[0], "Which site?");
  expect(name()).toBe("whichPage");
  await press("Save");
  expect(vi.mocked(api.save).mock.calls[0]?.[0]).toMatchObject({ prompt: "Read {{whichPage}}", inputs: [{ name: "whichPage", label: "Which site?" }] });
});
