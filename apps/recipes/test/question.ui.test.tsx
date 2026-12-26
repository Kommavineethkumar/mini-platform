// @vitest-environment happy-dom
// "Ask me a question" on screen (src/ui/QuestionStep.tsx, RunQuestion.tsx): made in the editor, asked in the recipe's sheet
// after what the run found, answered with the keyboard, and opened from a routine's message.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, KEY, type Recipe, type RecipeStep, type RunOutput, type RunRecord } from "../src/core";
import type { Asked } from "../src/asking";
import { QUESTION } from "../src/question";
import { type ActionInfo, api } from "../src/ui/api";
import { App } from "../src/ui/App";
import { Detail } from "../src/ui/Detail";
import { Editor } from "../src/ui/Editor";

const data = vi.hoisted(() => ({ recipes: [] as unknown[], routines: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => ({
  ...await load<object>(),
  useData: () => ({ recipes: data.recipes, routines: data.routines, actions: ACTIONS, installed: new Set(), error: null, routineError: null, refresh: async () => {} }),
}));

const BOOKS = { type: "object", properties: { notebooks: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } } } } };
const ACTIONS: ActionInfo[] = [
  { id: "notes.books.v1", appId: "dev.mini.notes", appName: "Notes", title: "List notebooks", sideEffect: "none", output: BOOKS },
  { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create a note", sideEffect: "local", input: { type: "object", properties: { text: { type: "string" }, notebookId: { type: "string" } }, required: ["text", "notebookId"] } },
];
const FIND: RecipeStep = { action: "notes.books.v1", label: "Find notebooks", input: {} };
const ASK: RecipeStep = { action: QUESTION, label: "Which notebook?", input: { question: "Which notebook?", kind: "list", from: "{{steps.0.output.notebooks}}" } };
const SAVE: RecipeStep = { action: "notes.create.v1", label: "Save it", input: { text: "{{steps.1.output.answer}}" } };
const recipe = (steps: RecipeStep[]): Recipe => ({ id: "file-it", title: "File a note", description: "", icon: "wand", category: "notes", inputs: [], prompt: "", steps, apps: [], actions: ACTIONS.map((a) => a.id), mode: "ask" });

let root: HTMLElement;
let kept: Record<string, unknown>;
const toasts: string[] = [];
beforeEach(() => {
  kept = {}; toasts.length = 0; data.recipes = [recipe([FIND, ASK, SAVE]), ...BUILTIN]; data.routines = [];
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(mini, "settings", "get").mockImplementation(() => ({}));
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "cap").mockResolvedValue({ actions: ACTIONS } as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kept[k] ?? null) as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  vi.spyOn(mini, "ui", "get").mockReturnValue({ setTitle() {}, toast(t: string) { toasts.push(t); }, openView() {} } as never);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (text: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === text); if (!b) throw new Error(`No button ${text}`); return b; };
const press = async (text: string) => { await act(async () => { button(text).click(); }); await settle(); };
const key = async (name: string, o: object = {}) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...o })); }); await settle(); };
const type = (el: Element | null, v: string) => act(() => { (el as HTMLInputElement).value = v; el?.dispatchEvent(new Event("input", { bubbles: true })); });
const control = (label: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent === label || x.textContent === `${label} (required)`); if (!l) throw new Error(`No ${label}`); return document.getElementById(l.htmlFor) as HTMLSelectElement; };
const choose = (label: string, v: string) => act(() => { const c = control(label); c.value = v; c.dispatchEvent(new Event("change", { bubbles: true })); });
const question = () => document.querySelector(".rq-ask");

const waiting = (asked: Partial<Asked>, o: Partial<RunOutput> = {}): RunOutput => ({
  id: "run_1", recipeId: "file-it", at: Date.now(), durationMs: 5, via: "manual", status: "waiting", summary: "",
  steps: [{ action: FIND.action, label: "Find notebooks", status: "ok", output: { text: "Three notebooks" }, ms: 1 }],
  waiting: { step: 1, question: "Which notebook?", kind: "choice", choices: [{ label: "Work" }, { label: "Home" }, { label: "Garden" }], at: Date.now(), ...asked }, ...o,
});
const DONE: RunOutput = { id: "run_1", recipeId: "file-it", at: 1, durationMs: 9, via: "manual", status: "ok", summary: "3/3 steps done", steps: [] };
const sheet = async (r = recipe([FIND, ASK, SAVE])) => { await act(() => render(<Detail recipe={r} actions={ACTIONS} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root)); await settle(); };

it("shows what a step would be given before a yes to it", async () => {
  vi.spyOn(api, "run").mockResolvedValue(waiting({ kind: "yesno", choices: undefined, question: "Go ahead with “Send the summary”?", goAhead: true, given: { to: "me@example.org", text: "Rent" } } as never));
  const answer = vi.spyOn(api, "answer").mockResolvedValue(DONE);
  await sheet();
  await press("Run");
  expect(question()?.textContent).toContain("Go ahead with “Send the summary”?");
  expect(question()?.querySelector(".rq-given")?.textContent).toMatch(/me@example\.org[\s\S]*Rent/);
  await press("No");
  expect(answer.mock.calls[0]?.[1]).toEqual({ yes: false });
});

it("asks in the sheet after what was found, with the first answer focused, and Enter goes on", async () => {
  vi.spyOn(api, "run").mockResolvedValue(waiting({}));
  const answer = vi.spyOn(api, "answer").mockResolvedValue(DONE);
  await sheet();
  expect(root.textContent).toContain("Which notebook? · waits for your answer");
  await press("Run");
  expect(question()?.querySelector("legend")?.textContent).toBe("Which notebook?");
  expect(document.querySelector('[aria-label="What the run found so far"]')?.textContent).toContain("Three notebooks");
  expect((document.activeElement as HTMLInputElement).type).toBe("radio");
  expect(button("Run").className).not.toContain("primary");
  await key("Enter", { repeat: true }); // still held from Run
  expect(answer).not.toHaveBeenCalled();
  await act(() => { document.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]?.click(); });
  await key("Enter");
  expect(answer.mock.calls).toEqual([[expect.objectContaining({ id: "run_1" }), { choice: 1 }]]);
  expect(question()).toBeNull();
  expect(document.querySelector(".rc-result")?.textContent).toContain("Every step worked");
});

it("takes words and a yes or no, one question after the other, and says what is wrong", async () => {
  vi.spyOn(api, "run").mockResolvedValue(waiting({ kind: "words", question: "What name?", start: "Standup", choices: undefined }));
  const answer = vi.spyOn(api, "answer")
    .mockRejectedValueOnce(Object.assign(new Error("This recipe changed since the run stopped to ask, so it did not go on."), { code: "conflict" }))
    .mockResolvedValueOnce(waiting({ step: 2, kind: "yesno", question: "Share it?", choices: undefined }))
    .mockResolvedValueOnce({ ...DONE, status: "partial", summary: "Stopped at “Share it?”. 2 of 3 steps done." });
  await sheet();
  await press("Run");
  const input = () => document.querySelector('[aria-label="Your answer"]') as HTMLInputElement;
  expect([input().value, document.activeElement === input()]).toEqual(["Standup", true]);
  await type(input(), " ");
  await press("Go on");
  expect(answer).not.toHaveBeenCalled();
  expect(document.querySelector("[role=alert]")?.textContent).toBe("Write an answer first.");
  await type(input(), "Retro");
  await press("Go on");
  expect(document.querySelector("[role=alert]")?.textContent).toContain("This recipe changed");
  await press("Go on");
  expect(answer.mock.calls[1]?.[1]).toEqual({ text: "Retro" });
  expect(question()?.querySelector("legend")?.textContent).toBe("Share it?");
  expect(document.activeElement?.textContent).toBe("Yes");
  await press("Stop here");
  expect(answer.mock.calls[2]?.[1]).toBe("stop");
  expect(document.querySelector(".rc-result")?.textContent).toContain("Stopped at “Share it?”");
});

it("finds one of many by typing, moves with the arrows, and says how many more there were", async () => {
  vi.spyOn(api, "run").mockResolvedValue(waiting({ kind: "list", from: 0, more: 12, choices: Array.from({ length: 40 }, (_, i) => ({ label: `Book ${i + 1}`, ...(i === 30 ? { sub: "attic/old" } : {}) })) }));
  const answer = vi.spyOn(api, "answer").mockResolvedValue(DONE);
  await sheet();
  await press("Run");
  const field = document.activeElement as HTMLInputElement;
  expect([field.getAttribute("role"), field.placeholder]).toEqual(["combobox", "Find one of 40"]);
  expect(document.body.textContent).toContain("The first 40 are here, and 12 more were found.");
  const chosen = () => document.querySelector('[role="option"][aria-selected="true"]')?.textContent;
  await key("ArrowDown");
  expect(chosen()).toBe("Book 2");
  await type(field, "attic");
  expect(chosen()).toBe("Book 31attic/old");
  expect(document.getElementById(field.getAttribute("aria-activedescendant") ?? "")?.textContent).toBe("Book 31attic/old");
  await key("Enter");
  expect(answer.mock.calls[0]?.[1]).toEqual({ choice: 30 });
});

it("shows a run that still waits when its recipe is opened again, and not one that is over", async () => {
  kept[KEY.recent] = [waiting({}, { via: "agent" }) satisfies RunRecord];
  await sheet();
  expect(question()).not.toBeNull();
  expect(root.textContent).toContain("Waiting since today");
  expect(root.textContent).toContain("An agent started it.");
  await act(() => render(null, root));
  kept[KEY.recent] = [waiting({ at: Date.now() - 25 * 60 * 60_000 })];
  await sheet();
  expect(question()).toBeNull();
});

it("opens the question from a routine's message, and its row says it waits", async () => {
  const run = waiting({}, { id: "run_9", routineId: "rt1", via: "schedule" });
  data.routines = [{ id: "rt1", recipeId: "file-it", label: "Weekly filing", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [run] }];
  kept[`${KEY.history}rt1`] = [run];
  const answer = vi.spyOn(api, "answer").mockResolvedValue({ ...DONE, id: "run_9" });
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "t", slot: "full-page", params: { tab: "routines", routineId: "rt1", runId: "run_9", answer: true } });
  await act(() => render(<App />, root));
  await settle();
  expect(root.querySelector(".rc-row")?.textContent).toContain("Waiting for you");
  expect(button("Answer the question of Weekly filing")).toBeTruthy();
  expect(root.querySelector('[aria-label="What Weekly filing asks"]')?.textContent).toContain("Its other runs are skipped until you answer.");
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("Weekly filing");
  expect((document.activeElement as HTMLInputElement).type).toBe("radio");
  // A second press on "Answer" behind the open question gives the keys back to it.
  const again = button("Answer the question of Weekly filing") as HTMLButtonElement;
  again.focus();
  await act(() => again.click());
  expect((document.activeElement as HTMLInputElement).type).toBe("radio");
  await key("Enter");
  expect(answer.mock.calls[0]?.[1]).toEqual({ choice: 0 });
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Every step worked");
  await press("Close");
});

/** Choose a step from "Add a step", by what it does. */
const pickStep = async (says: string) => {
  await act(async () => { document.querySelector<HTMLButtonElement>("[data-add] button:last-of-type")?.click(); }); await settle();
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>(".pk-row")].find((b) => b.querySelector(".pk-t")?.textContent === says)?.click(); }); await settle();
};
it("makes a question in the editor, and a later step uses its answer by name", async () => {
  const save = vi.spyOn(api, "save").mockImplementation(async (r) => r);
  await act(() => render(<Editor recipe={recipe([FIND])} actions={ACTIONS} onClose={() => {}} onSaved={() => {}} />, root));
  expect([...document.querySelectorAll(".rc-checks label")].map((l) => l.textContent).join()).not.toContain("Ask me a question");
  await pickStep("Ask me a question");
  expect(document.querySelectorAll("[data-step]")[1]?.getAttribute("aria-label")).toBe("Step 2: Ask me: A question");
  await press("Save");
  expect(save).not.toHaveBeenCalled();
  expect(document.querySelector('[data-field="question"]')?.textContent).toContain("so write the question.");
  await type(control("What to ask you"), "Which notebook?");
  expect([...control("The answer is").options].map((o) => o.textContent)).toEqual(["Words I type", "Yes or no", "One of my own choices", "One of the things a step found"]);
  await choose("The answer is", "choice");
  await type(control("Choices, one on each line"), "Work\n\nHome\n");
  await choose("The answer is", "list");
  expect([...control("Choose from").options].map((o) => o.textContent)).toEqual(["Choose…", "The notebooks step 1 finds", "Something else…"]);
  await choose("Choose from", "{{steps.0.output.notebooks}}");
  await pickStep("Write a new note");
  await press("Insert into Notebook ID");
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "ID of the answer to step 2: Which notebook?")?.click(); });
  await settle();
  await type(control("Text"), "x");
  await press("Save");
  expect(save.mock.calls[0]?.[0].steps.slice(1)).toEqual([
    { action: QUESTION, label: "Which notebook?", input: { question: "Which notebook?", kind: "list", from: "{{steps.0.output.notebooks}}" } },
    { action: "notes.create.v1", label: "Write a new note", input: { notebookId: "{{steps.1.output.picked.id}}", text: "x" } },
  ]);
  expect(save.mock.calls[0]?.[0].actions).not.toContain(QUESTION);
});

it("offers the steps after a yes or no to run only on one of them, and no list to a question", async () => {
  await act(() => render(<Editor recipe={recipe([{ ...ASK, input: { question: "Share it?", kind: "yesno" } }, SAVE])} actions={ACTIONS} onClose={() => {}} onSaved={() => {}} />, root));
  expect([...control("Do step 2 only if…").options].map((o) => o.textContent)).toContain("You answered yes to step 1");
  expect(document.querySelector("[data-step]")?.textContent).not.toContain("Do step 1 for each");
});
