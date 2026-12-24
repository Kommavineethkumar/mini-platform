// @vitest-environment happy-dom
// "Only if…" on screen (src/ui/OnlyIf.tsx, in StepMore.tsx): choosing it on a step, what stands in the way of saving, and where it is said before and after a run.
import { render } from "preact";
import { act } from "preact/test-utils";
import { type MockInstance, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { type Recipe, type RunOutput, validateRecipe } from "../src/core";
import { type ActionInfo, api } from "../src/ui/api";
import { Detail } from "../src/ui/Detail";
import { Editor } from "../src/ui/Editor";
import { RunResult, StepsPreview, stepsText } from "../src/ui/parts";
import { RunBody } from "../src/ui/RunDetail";

const ACTIONS: ActionInfo[] = [
  { id: "notes.list.v1", appId: "dev.mini.notes", appName: "Notes", title: "List notes", sideEffect: "none", input: { type: "object" }, output: { type: "object", properties: { ok: { type: "boolean" }, notes: { type: "array" }, total: { type: "integer" } } } },
  { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create a note", sideEffect: "local", input: { type: "object", required: ["text"], properties: { text: { type: "string" } } }, output: { type: "object", properties: { id: { type: "string" } } } },
] as ActionInfo[];
const LOOK = { action: "notes.list.v1", label: "List notes" };
const MAKE = { action: "notes.create.v1", label: "Write it", input: { text: "hello" } };
const recipe = (steps: unknown[], o: Record<string, unknown> = {}): Recipe => validateRecipe({ id: "r", title: "Weekly", mode: "ask", prompt: "", inputs: [], actions: ["notes.list.v1", "notes.create.v1"], steps, ...o });

let root: HTMLElement;
let save: MockInstance<typeof api.save>;
beforeEach(() => {
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {}, toastError() {} } as never);
  vi.spyOn(mini, "on").mockReturnValue(() => {});
  vi.spyOn(mini, "onActive").mockReturnValue(() => {});
  save = vi.spyOn(api, "save").mockImplementation(async (r) => r);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const edit = async (r: Recipe) => { await act(() => render(<Editor recipe={r} actions={ACTIONS} onClose={() => {}} onSaved={() => {}} />, root)); await settle(); };
const all = <T extends HTMLElement>(sel: string, in_: ParentNode = document) => [...in_.querySelectorAll<T>(sel)];
const card = (n: number) => all("[data-step]")[n - 1] as HTMLElement;
const tick = async (n: number) => { const l = all("label", card(n)).find((x) => x.textContent?.startsWith("Only if…")); await act(() => { l?.querySelector("input")?.click(); }); };
const look = (n: number) => card(n).querySelector<HTMLButtonElement>(".rc-only-of") as HTMLButtonElement;
const select = (n: number, label: string) => all<HTMLSelectElement>("select", card(n)).find((s) => s.getAttribute("aria-label") === label || document.querySelector(`label[for="${s.id}"]`)?.textContent === label) as HTMLSelectElement;
const pick = async (el: HTMLSelectElement, value: string) => { await act(() => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); }); };
const type = async (el: HTMLTextAreaElement, value: string) => { await act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const press = async (label: string) => {
  const b = all<HTMLButtonElement>("button, [role=menuitem]").find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label);
  if (!b) throw new Error(`no button ${label} among ${all("button").map((x) => x.textContent)}`);
  await act(() => { b.focus(); b.click(); });
  await settle();
};
const fold = (n: number) => all("summary", card(n)).pop()?.textContent;
const words = (n: number) => card(n).querySelector<HTMLTextAreaElement>('[data-field="when.than"] textarea') as HTMLTextAreaElement;

describe("in the editor", () => {
  it("fills in one sentence: what to look at, what must be so, the words, and what else happens", async () => {
    await edit(recipe([LOOK, MAKE], { inputs: [{ name: "word", label: "Word to look for", type: "text" }] }));
    expect(look(2)).toBeNull();
    await tick(2);
    expect(look(2).textContent).toBe("Notes from step 1: List notes");
    expect([...select(2, "What must be so").options].map((o) => o.textContent)).toEqual(["has something", "is empty", "contains", "does not contain", "is", "is more than", "is less than"]);
    expect(fold(2)).toBe("More for this step · Only if there are any");
    await pick(select(2, "What must be so"), "contains");
    await type(words(2), "In stock");
    await act(() => look(2).click());
    await press("Word to look for");
    expect(look(2).textContent).toBe("Word to look for");
    await pick(select(2, "Otherwise"), "stop");
    expect(fold(2)).toBe("More for this step · Only if “Word to look for” contains “In stock”, otherwise the run ends here");
    await press("Save");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(save.mock.calls[0]?.[0].steps[1]).toEqual({ ...MAKE, when: { value: "{{word}}", is: "contains", than: "In stock", otherwise: "stop" } });
    expect(save.mock.calls[0]?.[0].steps[0]).not.toHaveProperty("when");
  });

  it("is one condition for a step, beside doing it for each thing in a list", async () => {
    await edit(recipe([LOOK, { ...MAKE, when: { value: "{{steps.0.output.notes}}", is: "some" } }]));
    expect(all("label", card(2)).filter((l) => /only (if|when)/i.test(l.textContent ?? ""))).toHaveLength(1);
    expect(all("summary", card(2)).map((x) => x.textContent)).toContain("More for this step · Only if there are any");
    expect(select(2, "Do step 2 for each…")).toBeTruthy();
  });

  it("is not offered on a first step with nothing to look at, and is on one with an input", async () => {
    await edit(recipe([LOOK, MAKE]));
    expect([1, 2].map((n) => card(n).textContent?.includes("Only if…"))).toEqual([false, true]);
    await act(() => render(null, root));
    await edit(recipe([LOOK], { inputs: [{ name: "word", label: "Word", type: "text" }] }));
    await tick(1);
    expect(look(1).textContent).toBe("Word");
  });

  it("goes with its step when steps move, says when it can't have what it looks at, and won't be saved so", async () => {
    const when = { value: "{{steps.0.output.notes}}", is: "some" };
    await edit(recipe([LOOK, { ...LOOK, label: "Again" }, { ...MAKE, when }]));
    await press("Move step 1 down");
    expect(look(3).textContent).toBe("Notes from step 2: List notes");
    expect(all(".rc-step-refs")).toHaveLength(0);
    await press("Move step 3 up");
    await press("Move step 2 up");
    expect(card(1).querySelector(".rc-step-refs")?.textContent).toBe("Its “Only if…” uses the result of step 3, which runs after it.");
    expect(document.querySelector('.rc-group [role="status"].sr-only')?.textContent).toContain("Step 1 uses a result it can’t have.");
    await press("Save");
    expect(save).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Step 1, Write it: its “Only if…” uses the result of step 3, which runs after it.");
    expect(document.activeElement).toBe(look(1));
    await press("Remove step 3");
    expect(look(1).textContent).toContain("a step that was removed");
    await tick(1);
    await press("Save");
    expect(save.mock.calls[0]?.[0].steps[0]).toEqual(MAKE);
  });

  it("won't save without the words or the number, and goes there", async () => {
    await edit(recipe([LOOK, MAKE]));
    await tick(2);
    await pick(select(2, "What must be so"), "above");
    expect(card(2).textContent).toContain("It counts the things in the list.");
    await type(words(2), "a few");
    await press("Save");
    expect(save).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Step 2, Write it: “Only if… is more than” needs a number.");
    expect(document.activeElement).toBe(words(2));
    expect(words(2).getAttribute("aria-invalid")).toBe("true");
    await type(words(2), "3");
    await press("Save");
    expect(save.mock.calls[0]?.[0].steps[1]?.when).toEqual({ value: "{{steps.0.output.notes}}", is: "above", than: "3" });
  });

  it("saves conditions nobody touched as they were, and brings one back when it is ticked again", async () => {
    const r = recipe([{ ...LOOK, input: {}, when: { value: "{{gone}}", is: "none" } }, { ...MAKE, when: { value: "{{steps.0.output.notes}}", is: "above", than: 2 }, ask: true }, { ...MAKE, when: { value: "{{steps.0.output.notes}}{{steps.0.output.total}}", is: "some" } }]);
    await edit(r);
    expect(look(3).textContent).toBe("[Notes from step 1: List notes][Total from step 1: List notes]");
    expect(card(1).textContent).toContain("Its “Only if…” uses “gone”, which is not one of this recipe’s inputs.");
    await tick(2); await tick(2);
    await press("Save");
    expect(JSON.stringify(save.mock.calls[0]?.[0].steps)).toBe(JSON.stringify(r.steps));
  });
});

describe("before and after a run", () => {
  const WHEN = { value: "{{steps.0.output.notes}}", is: "contains", than: "Plan" };
  const WHY = "what step 1 found does not contain “Plan”";
  const RUN: RunOutput = { id: "run_1", recipeId: "r", at: 1, durationMs: 1, via: "manual", status: "ok", summary: `Nothing to do: ${WHY}`, steps: [
    { action: "notes.list.v1", label: "List notes", status: "ok", output: { notes: [] }, ms: 3 }, { action: "notes.create.v1", label: "Write it", status: "skipped", quiet: true, error: WHY, ms: 0 }] };

  it("says the condition in the list of steps, and why in the step's own row", async () => {
    const r = recipe([LOOK, { ...MAKE, when: WHEN }]);
    const ended = { ...RUN, steps: RUN.steps.map((s) => (s.quiet ? { ...s, ended: true as const } : s)) };
    await act(() => render(<><StepsPreview recipe={r} /><RunResult run={RUN} /><RunResult run={ended} /><RunBody run={ended} history={[]} tz={0} /></>, root));
    expect(all(".rc-steps li")[1]?.textContent).toBe("2Write it · Only if what step 1 found contains “Plan”");
    expect(stepsText(r)).toContain("2. Write it, only if what step 1 found contains “Plan”");
    expect(root.textContent).toContain(`Write it · Not needed: ${WHY}`);
    expect(root.textContent).toContain(`Write it · Ended here: ${WHY}`);
    expect(all(".pr-step .pr-fate").pop()?.textContent).toBe("Ended here");
    expect(document.querySelector(".rc-result")?.className).toContain("good");
  });

  const detail = async (r: Recipe) => { await act(() => render(<Detail recipe={r} actions={ACTIONS} installed={new Set(["dev.mini.notes"])} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root)); await settle(); };
  const field = (label: string) => document.getElementById(all<HTMLLabelElement>("label").find((l) => l.textContent?.startsWith(label))?.htmlFor ?? "") as HTMLInputElement;
  const INPUT = { inputs: [{ name: "word", label: "Word", type: "text" }] };
  it("does not ask about a step that is known not to be needed, and says of another that it may not be", async () => {
    vi.spyOn(api, "actions").mockResolvedValue(ACTIONS);
    const run = vi.spyOn(api, "run").mockResolvedValue(RUN);
    await detail(recipe([LOOK, { ...MAKE, ask: true, when: { value: "{{word}}", is: "some" } }, { ...MAKE, label: "Tell", ask: true, when: WHEN }], INPUT));
    await press("Run");
    const asked = () => all(".rc-ask li").map((l) => l.textContent);
    expect(asked()).toEqual(["Step 3: Tell · only if what step 1 found contains “Plan”, so it may not be needed"]);
    await press("Cancel");
    await act(() => { const el = field("Word"); el.value = "x"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Run");
    expect(asked()[0]).toBe("Step 2: Write it");
    await press("Run them too");
    expect(run).toHaveBeenCalledWith("r", { word: "x" }, false, [1, 2]);
  });
  it("asks nothing when no step that asks first will be done", async () => {
    vi.spyOn(api, "actions").mockResolvedValue(ACTIONS);
    const run = vi.spyOn(api, "run").mockResolvedValue(RUN);
    await detail(recipe([LOOK, { ...MAKE, ask: true, when: { value: "{{word}}", is: "some" } }], INPUT));
    await press("Run");
    expect(document.querySelector(".rc-ask")).toBeNull();
    expect(run).toHaveBeenCalledWith("r", { word: "" }, false);
  });
});
